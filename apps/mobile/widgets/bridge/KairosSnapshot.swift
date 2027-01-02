import Foundation

// Lock screen allowlist. Two titles with dates and opaque local references.
struct KairosSummary: Codable {
    static let filename = "kairos_widget_summary.json"
    let online: Bool
    let ramPercent: Int
    let subscriptions: Int
    let pending: Int
    let titles: [String]?

    let dates: [String?]?
    let actions: [String?]?

    init(
        online: Bool,
        ramPercent: Int,
        subscriptions: Int,
        pending: Int,
        titles: [String]?,
        dates: [String?]?,
        actions: [String?]?
    ) {
        self.online = online
        self.ramPercent = ramPercent
        self.subscriptions = subscriptions
        self.pending = pending
        self.titles = titles
        self.dates = dates
        self.actions = actions
    }

    init(_ payload: WidgetPayload, references: [String?]) {
        online = payload.homelab.online
        ramPercent = min(100, max(0, payload.homelab.ram_pct))
        subscriptions = max(0, payload.spending.subs_count)
        pending = max(0, payload.reminders.pending_count)
        let rows = (payload.reminders.lock_rows ?? []).prefix(2)
        titles = rows.map { String($0.title.prefix(60)) }
        dates = rows.map { $0.due_at }
        actions = Array(references.prefix(rows.count))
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
