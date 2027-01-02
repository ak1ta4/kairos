import CryptoKit
import Foundation
import Security
import WidgetKit
#if canImport(UIKit)
import UIKit
#endif

// Compiled only into the host. Expo SecureStore uses the app's default access group.
private struct WidgetSession: Decodable, Equatable {
    let serverUrl: String
    let token: String

    static func current() -> Self? {
        let key = Data("kairos_session_v1".utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "app:no-auth",
            kSecAttrGeneric as String: key,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true
        ]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data,
              let session = try? JSONDecoder().decode(Self.self, from: data),
              !session.token.isEmpty, let base = URL(string: session.serverUrl),
              base.scheme == "https", base.host != nil, base.user == nil,
              base.password == nil, base.query == nil, base.fragment == nil else { return nil }
        return session
    }

    // Local row identity only. The API does not accept this as authorization.
    func reference(_ row: WidgetPayload.LockRow) -> String {
        let scope = "kairos.reminder.v1\n\(serverUrl)\n\(row.id)\n\(row.revision)"
        let tag = HMAC<SHA256>.authenticationCode(for: Data(scope.utf8), using: SymmetricKey(data: Data(token.utf8)))
        return Data(tag).base64EncodedString()
    }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private final class ActionTracker: @unchecked Sendable {
    private let lock = NSLock()
    private var settled = false
    private var task: Task<Void, Never>?

    func setTask(_ task: Task<Void, Never>) {
        lock.lock()
        let alreadySettled = settled
        if !alreadySettled {
            self.task = task
        }
        lock.unlock()
        if alreadySettled {
            task.cancel()
        }
    }

    func markSettled() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if settled { return false }
        settled = true
        task = nil
        return true
    }

    func cancelIfPending() -> Bool {
        lock.lock()
        if settled {
            lock.unlock()
            return false
        }
        settled = true
        let pending = task
        task = nil
        lock.unlock()
        pending?.cancel()
        return true
    }
}

private final class BackgroundGuard: @unchecked Sendable {
    private let lock = NSLock()
    #if canImport(UIKit)
    private var taskId: UIBackgroundTaskIdentifier = .invalid
    #endif
    private var finished = false

    @MainActor
    func start(name: String, onExpire: @escaping () -> Void) {
        #if canImport(UIKit)
        lock.lock()
        guard !finished else {
            lock.unlock()
            return
        }
        taskId = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
            onExpire()
            Task { @MainActor in
                self?.end()
            }
        }
        lock.unlock()
        #endif
    }

    @MainActor
    func end() {
        #if canImport(UIKit)
        lock.lock()
        guard !finished else {
            lock.unlock()
            return
        }
        finished = true
        let id = taskId
        taskId = .invalid
        lock.unlock()
        if id != .invalid {
            UIApplication.shared.endBackgroundTask(id)
        }
        #endif
    }
}

enum ReminderActions {
    static let lock = NSLock()

    // Reuse one hardened ephemeral session so repeated lock-screen taps skip
    // cold TLS setup while still blocking redirects, cookies, and disk cache.
    private static let httpSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 6
        config.timeoutIntervalForResource = 6
        return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }()

    // An app refresh may already be in flight when PATCH succeeds or while an
    // optimistic lock-screen completion is being sent. Bind suppression to exact
    // revisions, never just reminder IDs.
    private static var completed: [String] = []

    static func publish(_ payload: WidgetPayload, at url: URL, session: String, origin: String) throws {
        lock.lock()
        defer { lock.unlock() }
        let stored = WidgetSession.current()
        let matched = stored?.token == session && stored?.serverUrl == origin
        var latest = payload
        if matched, let stored {
            for row in payload.reminders.lock_rows ?? [] where completed.contains(stored.reference(row)) {
                latest.removeCompleted(row.id)
            }
        }
        try write(latest, at: url, session: matched ? stored : nil)
    }

    private static func write(_ payload: WidgetPayload, at url: URL, session: WidgetSession?) throws {
        let rows = (payload.reminders.lock_rows ?? []).prefix(2)
        let summary = KairosSummary(payload, references: rows.map { session?.reference($0) })
        let summaryURL = url.deletingLastPathComponent().appendingPathComponent(KairosSummary.filename)
        let encoder = JSONEncoder()
        try encoder.encode(payload).write(to: url, options: [.atomic, .completeFileProtection])
        try encoder.encode(summary).write(to: summaryURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private static func resolve(_ action: String, at url: URL) throws -> (WidgetSession, WidgetPayload, WidgetPayload.LockRow, Int) {
        guard let session = WidgetSession.current() else { throw URLError(.userAuthenticationRequired) }
        let snapshot = try JSONDecoder().decode(WidgetPayload.self, from: Data(contentsOf: url))
        let summaryURL = url.deletingLastPathComponent().appendingPathComponent(KairosSummary.filename)
        let summary = try JSONDecoder().decode(KairosSummary.self, from: Data(contentsOf: summaryURL))
        guard summary.actions?.contains(action) == true,
              let rows = snapshot.reminders.lock_rows,
              let rowIndex = rows.prefix(2).firstIndex(where: { session.reference($0) == action }),
              rows[rowIndex].id > 0 else { throw URLError(.resourceUnavailable) }
        return (session, snapshot, rows[rowIndex], rowIndex)
    }

    private struct Reply: Decodable {
        struct Item: Decodable { let id: Int; let done: Bool }
        let reminder: Item
    }

    private static func rollback(
        action: String,
        row: WidgetPayload.LockRow,
        item: WidgetPayload.ReminderItem?,
        rowIndex: Int,
        session: WidgetSession,
        file: URL
    ) {
        let summaryURL = file.deletingLastPathComponent().appendingPathComponent(KairosSummary.filename)
        lock.withLock {
            completed.removeAll { $0 == action }
            // Verify session has not changed before restoring any row.
            guard let current = WidgetSession.current(), current == session else { return }
            if var latest = try? JSONDecoder().decode(WidgetPayload.self, from: Data(contentsOf: file)) {
                latest.restore(row: row, item: item, at: rowIndex)
                try? write(latest, at: file, session: current)
                return
            }
            // If the device re-locked, restore the lock-screen summary only.
            if let summary = try? JSONDecoder().decode(KairosSummary.self, from: Data(contentsOf: summaryURL)) {
                var titles = summary.titles ?? []
                var dates = summary.dates ?? []
                var actions = summary.actions ?? []
                if !actions.contains(action) {
                    let insertAt = min(rowIndex, titles.count)
                    titles.insert(String(row.title.prefix(60)), at: insertAt)
                    dates.insert(row.due_at, at: min(insertAt, dates.count))
                    actions.insert(action, at: min(insertAt, actions.count))
                    let restored = KairosSummary(
                        online: summary.online,
                        ramPercent: summary.ramPercent,
                        subscriptions: summary.subscriptions,
                        pending: summary.pending + 1,
                        titles: Array(titles.prefix(2)),
                        dates: Array(dates.prefix(2)),
                        actions: Array(actions.prefix(2))
                    )
                    try? JSONEncoder().encode(restored).write(
                        to: summaryURL,
                        options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
                    )
                }
            }
        }
        WidgetCenter.shared.reloadTimelines(ofKind: "KairosRemindersWidget")
    }

    static func complete(_ action: String) async throws {
        guard let group = KairosGroup.identifier,
              let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
        else { throw URLError(.fileDoesNotExist) }
        let file = root.appendingPathComponent("kairos_widget_snapshot.json")

        let (session, row, removedItem, rowIndex) = try lock.withLock { () -> (WidgetSession, WidgetPayload.LockRow, WidgetPayload.ReminderItem?, Int) in
            let (session, snapshot, row, rowIndex) = try resolve(action, at: file)
            let removedItem = snapshot.reminders.items.first { $0.id == row.id }
            var optimistic = snapshot
            optimistic.removeCompleted(row.id)
            completed = Array((completed + [action]).suffix(16))
            try write(optimistic, at: file, session: session)
            return (session, row, removedItem, rowIndex)
        }

        // Push the optimistic update immediately so WidgetKit reflects the tap
        // without blocking on the HTTPS round trip.
        WidgetCenter.shared.reloadTimelines(ofKind: "KairosRemindersWidget")

        guard let url = URL(string: "\(session.serverUrl)/api/reminders/\(row.id)") else {
            rollback(action: action, row: row, item: removedItem, rowIndex: rowIndex, session: session, file: file)
            throw URLError(.badURL)
        }

        var request = URLRequest(url: url, timeoutInterval: 6)
        request.httpMethod = "PATCH"
        request.setValue("Bearer \(session.token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(#"{"done":true}"#.utf8)

        let bg = BackgroundGuard()
        let tracker = ActionTracker()
        await bg.start(name: "AvalonCompleteReminder") {
            if tracker.cancelIfPending() {
                rollback(action: action, row: row, item: removedItem, rowIndex: rowIndex, session: session, file: file)
            }
        }

        let networkTask = Task.detached(priority: .userInitiated) {
            defer {
                Task { @MainActor in
                    bg.end()
                }
            }
            do {
                let (data, response) = try await httpSession.data(for: request)
                let ok = (response as? HTTPURLResponse)?.statusCode == 200
                let reply = try? JSONDecoder().decode(Reply.self, from: data)
                if ok, let reply, reply.reminder.id == row.id, reply.reminder.done {
                    _ = tracker.markSettled()
                    return
                }
                if tracker.markSettled() {
                    rollback(action: action, row: row, item: removedItem, rowIndex: rowIndex, session: session, file: file)
                }
            } catch {
                if tracker.markSettled() {
                    rollback(action: action, row: row, item: removedItem, rowIndex: rowIndex, session: session, file: file)
                }
            }
        }
        tracker.setTask(networkTask)
    }
}

private extension WidgetPayload {
    mutating func removeCompleted(_ id: Int) {
        reminders.lock_rows?.removeAll { $0.id == id }
        reminders.items.removeAll { $0.id == id }
        reminders.pending_count = max(0, reminders.pending_count - 1)
    }

    mutating func restore(row: LockRow, item: ReminderItem?, at rowIndex: Int) {
        var rows = reminders.lock_rows ?? []
        if !rows.contains(where: { $0.id == row.id }) {
            rows.insert(row, at: min(rowIndex, rows.count))
            reminders.lock_rows = rows
            reminders.pending_count += 1
        }
        if let item, !reminders.items.contains(where: { $0.id == item.id }) {
            reminders.items.insert(item, at: min(rowIndex, reminders.items.count))
        }
    }
}
