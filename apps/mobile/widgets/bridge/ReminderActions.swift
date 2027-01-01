import CryptoKit
import Foundation
import Security
import WidgetKit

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

enum ReminderActions {
    static let lock = NSLock()

    // An app refresh may already be in flight when PATCH succeeds. Bind the
    // short-lived suppression list to exact revisions, never just reminder IDs.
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

    private static func resolve(_ action: String, at url: URL) throws -> (WidgetSession, WidgetPayload, Int) {
        guard let session = WidgetSession.current() else { throw URLError(.userAuthenticationRequired) }
        let snapshot = try JSONDecoder().decode(WidgetPayload.self, from: Data(contentsOf: url))
        let summaryURL = url.deletingLastPathComponent().appendingPathComponent(KairosSummary.filename)
        let summary = try JSONDecoder().decode(KairosSummary.self, from: Data(contentsOf: summaryURL))
        guard summary.actions?.contains(action) == true,
              let row = snapshot.reminders.lock_rows?.prefix(2).first(where: { session.reference($0) == action }),
              row.id > 0 else { throw URLError(.resourceUnavailable) }
        return (session, snapshot, row.id)
    }

    private struct Reply: Decodable {
        struct Item: Decodable { let id: Int; let done: Bool }
        let reminder: Item
    }

    static func complete(_ action: String) async throws {
        guard let group = KairosGroup.identifier,
              let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
        else { throw URLError(.fileDoesNotExist) }
        let file = root.appendingPathComponent("kairos_widget_snapshot.json")
        let (session, _, id) = try lock.withLock { try resolve(action, at: file) }
        guard let url = URL(string: "\(session.serverUrl)/api/reminders/\(id)") else { throw URLError(.badURL) }
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.httpMethod = "PATCH"
        request.setValue("Bearer \(session.token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(#"{"done":true}"#.utf8)
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        let client = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
        defer { client.finishTasksAndInvalidate() }
        let (data, response) = try await client.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let reply = try? JSONDecoder().decode(Reply.self, from: data),
              reply.reminder.id == id, reply.reminder.done else { throw URLError(.badServerResponse) }

        // Re-read after the network round trip to avoid resurrecting a cleared account.
        try lock.withLock {
            let (current, latest, target) = try resolve(action, at: file)
            guard current == session, target == id else { throw URLError(.cancelled) }
            var updated = latest
            updated.removeCompleted(id)
            completed = Array((completed + [action]).suffix(16))
            try write(updated, at: file, session: current)
        }
        WidgetCenter.shared.reloadTimelines(ofKind: "KairosRemindersWidget")
    }
}

private extension WidgetPayload {
    mutating func removeCompleted(_ id: Int) {
        reminders.lock_rows?.removeAll { $0.id == id }
        reminders.items.removeAll { $0.id == id }
        reminders.pending_count = max(0, reminders.pending_count - 1)
    }
}
