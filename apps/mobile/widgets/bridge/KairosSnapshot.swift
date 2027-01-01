import Foundation

// Lock screen allowlist. Only two short reminder titles may accompany counters.
struct KairosSummary: Codable {
    static let filename = "kairos_widget_summary.json"
    let online: Bool
    let ramPercent: Int
    let subscriptions: Int
    let pending: Int
    let titles: [String]?

    init(_ payload: WidgetPayload) {
        online = payload.homelab.online
        ramPercent = min(100, max(0, payload.homelab.ram_pct))
        subscriptions = max(0, payload.spending.subs_count)
        pending = max(0, payload.reminders.pending_count)
        titles = payload.reminders.lock_titles?.prefix(2).map { String($0.prefix(60)) }
    }
}

struct WidgetPayload: Codable {
    let updated_at: String
    let homelab: HomelabStats
    let spending: SpendingStats
    let reminders: RemindersStats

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
        let pending_count: Int
        let lock_titles: [String]?
        let items: [ReminderItem]
    }

    struct ReminderItem: Codable, Identifiable {
        let id: Int
        let text: String
        let due_at: String?
    }
}
