import Foundation

// Lock screen allowlist. Strictly up to two rows are rendered on the Lock Screen;
// optional backup fields only hold sanitized titles/dates/local references so
// completed rows can show a brief confirmation and promote the next row cleanly.
struct KairosSummary: Codable {
    static let filename = "kairos_widget_summary.json"
    let online: Bool
    let ramPercent: Int
    let subscriptions: Int
    let pending: Int
    let titles: [String]?
    let dates: [String?]?
    let actions: [String?]?
    let completedUntil: [Double?]?
    let backupTitles: [String]?
    let backupDates: [String?]?
    let backupActions: [String?]?

    init(
        online: Bool,
        ramPercent: Int,
        subscriptions: Int,
        pending: Int,
        titles: [String]?,
        dates: [String?]?,
        actions: [String?]?,
        completedUntil: [Double?]? = nil,
        backupTitles: [String]? = nil,
        backupDates: [String?]? = nil,
        backupActions: [String?]? = nil
    ) {
        self.online = online
        self.ramPercent = ramPercent
        self.subscriptions = subscriptions
        self.pending = pending
        self.titles = titles
        self.dates = dates
        self.actions = actions
        self.completedUntil = completedUntil
        self.backupTitles = backupTitles
        self.backupDates = backupDates
        self.backupActions = backupActions
    }

    init(_ payload: WidgetPayload, references: [String?]) {
        online = payload.homelab.online
        ramPercent = min(100, max(0, payload.homelab.ram_pct))
        subscriptions = max(0, payload.spending.subs_count)
        pending = max(0, payload.reminders.pending_count)
        let allRows = Array((payload.reminders.lock_rows ?? []).prefix(4))
        let allRefs = Array(references.prefix(allRows.count))
        let visible = Array(allRows.prefix(2))
        let visibleRefs = Array(allRefs.prefix(visible.count))
        let backup = Array(allRows.dropFirst(2))
        let backupRefs = Array(allRefs.dropFirst(visible.count))
        titles = visible.map { String($0.title.prefix(60)) }
        dates = visible.map { $0.due_at }
        actions = visibleRefs
        completedUntil = nil
        backupTitles = backup.isEmpty ? nil : backup.map { String($0.title.prefix(60)) }
        backupDates = backup.isEmpty ? nil : backup.map { $0.due_at }
        backupActions = backup.isEmpty ? nil : backupRefs
    }

    /// Returns the earliest future expiration time among rows showing the
    /// temporary completed confirmation state.
    func nextTransitionDate(after now: Date) -> Date? {
        guard let completedUntil else { return nil }
        let ts = now.timeIntervalSince1970
        let future = completedUntil.compactMap { $0 }.filter { $0 > ts }
        guard let earliest = future.min() else { return nil }
        return Date(timeIntervalSince1970: earliest)
    }

    /// Filters out completed rows whose confirmation window has elapsed and
    /// promotes backup rows so up to two active reminders stay displayed.
    func resolved(at now: Date) -> KairosSummary {
        guard let titles else { return self }
        let ts = now.timeIntervalSince1970
        var outTitles: [String] = []
        var outDates: [String?] = []
        var outActions: [String?] = []
        var outCompleted: [Double?] = []

        for index in titles.indices {
            let until: Double?
            if let completedUntil, completedUntil.indices.contains(index) {
                until = completedUntil[index]
            } else {
                until = nil
            }
            if let until, until <= ts {
                continue
            }
            let dateValue: String? = (dates?.indices.contains(index) == true) ? (dates?[index] ?? nil) : nil
            let actionValue: String? = (actions?.indices.contains(index) == true) ? (actions?[index] ?? nil) : nil
            outTitles.append(titles[index])
            outDates.append(dateValue)
            outActions.append(actionValue)
            outCompleted.append(until)
        }

        var nextBackupTitles = backupTitles ?? []
        var nextBackupDates = backupDates ?? []
        var nextBackupActions = backupActions ?? []
        while outTitles.count < 2 && !nextBackupTitles.isEmpty {
            let title = nextBackupTitles.removeFirst()
            let date = nextBackupDates.isEmpty ? nil : nextBackupDates.removeFirst()
            let action = nextBackupActions.isEmpty ? nil : nextBackupActions.removeFirst()
            outTitles.append(title)
            outDates.append(date)
            outActions.append(action)
            outCompleted.append(nil)
        }

        let hasAnyCompleted = outCompleted.contains { $0 != nil }
        return KairosSummary(
            online: online,
            ramPercent: ramPercent,
            subscriptions: subscriptions,
            pending: pending,
            titles: outTitles,
            dates: outDates,
            actions: outActions,
            completedUntil: hasAnyCompleted ? outCompleted : nil,
            backupTitles: nextBackupTitles.isEmpty ? nil : nextBackupTitles,
            backupDates: nextBackupTitles.isEmpty ? nil : nextBackupDates,
            backupActions: nextBackupTitles.isEmpty ? nil : nextBackupActions
        )
    }
}

struct WidgetPayload: Codable {
    let updated_at: String
    let homelab: HomelabStats
    let spending: SpendingStats
    var reminders: RemindersStats

    struct HomelabStats: Codable {
        let online: Bool
        let cpu_load: Double
        let ram_pct: Int
        let ram_used_gb: Double
        let ram_total_gb: Double
        let gpu_temp_c: Int?
        let gpu_util_pct: Int?
        let docker_running: Int
        let docker_total: Int
    }

    struct SpendingStats: Codable {
        let month: String
        let total_eur: Double
        let subs_count: Int
        let upcoming: [UpcomingCharge]
    }

    struct UpcomingCharge: Codable, Identifiable {
        var id: String { "\(name)-\(next_charge_date)-\(amount_eur)" }
        let name: String
        let amount_eur: Double
        let next_charge_date: String
        let days_until: Int
    }

    struct RemindersStats: Codable {
        let feed_text: String
        var pending_count: Int
        var lock_rows: [LockRow]?
        var items: [ReminderItem]
    }

    struct LockRow: Codable {
        let id: Int
        let title: String
        let due_at: String?
        let revision: String
    }

    struct ReminderItem: Codable, Identifiable {
        let id: Int
        let text: String
        let due_at: String?
    }
}
