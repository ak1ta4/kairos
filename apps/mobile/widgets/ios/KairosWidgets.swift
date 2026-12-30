import WidgetKit
import SwiftUI

// MARK: - Shared App Group & Models

private let kAppGroupId = "group.com.akit4.kairos"
private let kServerUrlKey = "kairos_server_url"
private let kWidgetTokenKey = "kairos_widget_token"
private let kCacheKey = "kairos_widget_cache_v1"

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
        var id: String { "\(name)-\(next_charge_date)" }
        let name: String
        let amount_eur: Double
        let next_charge_date: String
        let days_until: Int
    }

    struct RemindersStats: Codable {
        let feed_text: String
        let pending_count: Int
        let items: [ReminderItem]
    }

    struct ReminderItem: Codable, Identifiable {
        let id: Int
        let text: String
        let due_at: String?
    }

    static let placeholder = WidgetPayload(
        updated_at: "",
        homelab: HomelabStats(
            online: true,
            cpu_load: 0.48,
            ram_pct: 54,
            ram_used_gb: 8.6,
            ram_total_gb: 16.0,
            gpu_temp_c: 42,
            gpu_util_pct: 8,
            docker_running: 18,
            docker_total: 18
        ),
        spending: SpendingStats(
            month: "2026-12",
            total_eur: 48.90,
            subs_count: 6,
            upcoming: [
                UpcomingCharge(name: "iCloud+", amount_eur: 2.99, next_charge_date: "2026-12-31", days_until: 1),
                UpcomingCharge(name: "Spotify", amount_eur: 10.99, next_charge_date: "2027-01-03", days_until: 4),
            ]
        ),
        reminders: RemindersStats(
            feed_text: "Revisar copias homelab · Renovar dominio",
            pending_count: 3,
            items: [
                ReminderItem(id: 1, text: "Revisar copias homelab", due_at: nil),
                ReminderItem(id: 2, text: "Renovar dominio akit4.com", due_at: nil),
            ]
        )
    )
}

struct KairosEntry: TimelineEntry {
    let date: Date
    let payload: WidgetPayload
    let configured: Bool
}

// MARK: - Network + Offline Cache Provider

struct KairosTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> KairosEntry {
        KairosEntry(date: Date(), payload: .placeholder, configured: true)
    }

    func getSnapshot(in context: Context, completion: @escaping (KairosEntry) -> Void) {
        let cached = loadCached() ?? .placeholder
        completion(KairosEntry(date: Date(), payload: cached, configured: hasCredentials()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<KairosEntry>) -> Void) {
        let nextRefresh = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
        guard let defaults = UserDefaults(suiteName: kAppGroupId),
              let token = defaults.string(forKey: kWidgetTokenKey), !token.isEmpty else {
            let entry = KairosEntry(date: Date(), payload: loadCached() ?? .placeholder, configured: false)
            completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
            return
        }

        let baseUrl = (defaults.string(forKey: kServerUrlKey) ?? "https://homelab.tail856851.ts.net:8443")
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: "\(baseUrl)/api/feed/widget") else {
            let entry = KairosEntry(date: Date(), payload: loadCached() ?? .placeholder, configured: true)
            completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
            return
        }

        var req = URLRequest(url: url, timeoutInterval: 8)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Accept")

        URLSession.shared.dataTask(with: req) { data, response, _ in
            if let http = response as? HTTPURLResponse, http.statusCode == 200,
               let data = data,
               let decoded = try? JSONDecoder().decode(WidgetPayload.self, from: data) {
                defaults.set(data, forKey: kCacheKey)
                let entry = KairosEntry(date: Date(), payload: decoded, configured: true)
                completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
            } else {
                let entry = KairosEntry(date: Date(), payload: loadCached() ?? .placeholder, configured: true)
                completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
            }
        }.resume()
    }

    private func hasCredentials() -> Bool {
        guard let defaults = UserDefaults(suiteName: kAppGroupId),
              let token = defaults.string(forKey: kWidgetTokenKey) else { return false }
        return !token.isEmpty
    }

    private func loadCached() -> WidgetPayload? {
        guard let defaults = UserDefaults(suiteName: kAppGroupId),
              let data = defaults.data(forKey: kCacheKey) else { return nil }
        return try? JSONDecoder().decode(WidgetPayload.self, from: data)
    }
}

// MARK: - Palette & Shared Background

private extension Color {
    static let kairosBgTop = Color(red: 0.149, green: 0.149, blue: 0.169)      // #26262B
    static let kairosBgBottom = Color(red: 0.055, green: 0.055, blue: 0.067)   // #0E0E11
    static let kairosOrange = Color(red: 0.996, green: 0.502, blue: 0.098)     // #FE8019
    static let kairosAmber = Color(red: 0.980, green: 0.741, blue: 0.184)      // #FABD2F
    static let kairosGreen = Color(red: 0.204, green: 0.780, blue: 0.349)      // #34C759
    static let kairosCard = Color.white.opacity(0.06)
}

private extension View {
    @ViewBuilder
    func kairosWidgetBackground() -> some View {
        let gradient = LinearGradient(
            colors: [.kairosBgTop, .kairosBgBottom],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
        if #available(iOSApplicationExtension 17.0, *) {
            self.containerBackground(for: .widget) { gradient }
        } else {
            self.padding().background(gradient)
        }
    }
}

// MARK: - 1. Homelab Widget (ServerCat-style)

struct KairosHomelabView: View {
    @Environment(\.widgetFamily) var family
    let entry: KairosEntry

    var body: some View {
        let h = entry.payload.homelab
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Circle()
                    .fill(h.online ? Color.kairosGreen : Color.red)
                    .frame(width: 8, height: 8)
                Text("Homelab")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundColor(.white)
                Spacer()
                Text("Docker \(h.docker_running)/\(h.docker_total)")
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundColor(.white.opacity(0.7))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(Color.kairosCard)
                    .clipShape(Capsule())
            }

            if family == .systemMedium {
                HStack(spacing: 8) {
                    metricTile(title: "CPU LOAD", value: String(format: "%.2f", h.cpu_load), sub: "Debian", color: .kairosGreen)
                    metricTile(title: "RAM", value: "\(h.ram_pct)%", sub: String(format: "%.1f/%.0fG", h.ram_used_gb, h.ram_total_gb), color: .kairosAmber)
                    metricTile(title: "RTX 3050", value: h.gpu_temp_c.map { "\($0)°C" } ?? "—", sub: h.gpu_util_pct.map { "Uso \($0)%" } ?? "Libre", color: .kairosOrange)
                }
            } else {
                VStack(spacing: 6) {
                    metricRow(label: "CPU", value: String(format: "%.2f", h.cpu_load), pct: min(1.0, h.cpu_load / 4.0), color: .kairosGreen)
                    metricRow(label: "RAM", value: "\(h.ram_pct)%", pct: Double(h.ram_pct) / 100.0, color: .kairosAmber)
                    metricRow(label: "GPU", value: h.gpu_temp_c.map { "\($0)°C" } ?? "—", pct: Double(h.gpu_util_pct ?? 10) / 100.0, color: .kairosOrange)
                }
            }
        }
        .kairosWidgetBackground()
    }

    private func metricTile(title: String, value: String, sub: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title)
                .font(.system(size: 9, weight: .bold))
                .foregroundColor(.white.opacity(0.55))
            Text(value)
                .font(.system(size: 18, weight: .bold, design: .rounded))
                .foregroundColor(color)
            Text(sub)
                .font(.system(size: 10, weight: .medium))
                .foregroundColor(.white.opacity(0.65))
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(9)
        .background(Color.kairosCard)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func metricRow(label: String, value: String, pct: Double, color: Color) -> some View {
        VStack(spacing: 3) {
            HStack {
                Text(label).font(.system(size: 10, weight: .semibold)).foregroundColor(.white.opacity(0.65))
                Spacer()
                Text(value).font(.system(size: 11, weight: .bold, design: .monospaced)).foregroundColor(.white)
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.white.opacity(0.1))
                    Capsule().fill(color).frame(width: max(6, geo.size.width * CGFloat(min(1.0, max(0.04, pct)))))
                }
            }
            .frame(height: 5)
        }
    }
}

struct KairosHomelabWidget: Widget {
    let kind: String = "KairosHomelabWidget"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: KairosTimelineProvider()) { entry in
            KairosHomelabView(entry: entry)
        }
        .configurationDisplayName("Homelab · ServerCat")
        .description("CPU, RAM, GPU RTX 3050 y contenedores Docker en vivo.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

// MARK: - 2. Consumos / Suscripciones Widget

struct KairosSpendingView: View {
    @Environment(\.widgetFamily) var family
    let entry: KairosEntry

    var body: some View {
        let s = entry.payload.spending
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("CONSUMOS")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundColor(.kairosOrange)
                Spacer()
                Text("\(s.subs_count) subs")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundColor(.white.opacity(0.6))
            }

            Text(String(format: "%.2f €", s.total_eur))
                .font(.system(size: family == .systemSmall ? 24 : 26, weight: .bold, design: .rounded))
                .foregroundColor(.white)

            Spacer(minLength: 2)

            ForEach(s.upcoming.prefix(family == .systemSmall ? 2 : 3)) { item in
                HStack(spacing: 6) {
                    Circle().fill(Color.kairosOrange).frame(width: 5, height: 5)
                    Text(item.name)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundColor(.white.opacity(0.9))
                        .lineLimit(1)
                    Spacer()
                    Text(item.days_until == 0 ? "Hoy" : "\(item.days_until)d")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundColor(.white.opacity(0.55))
                    Text(String(format: "%.2f€", item.amount_eur))
                        .font(.system(size: 11, weight: .bold, design: .monospaced))
                        .foregroundColor(.kairosAmber)
                }
            }
        }
        .kairosWidgetBackground()
    }
}

struct KairosSpendingWidget: Widget {
    let kind: String = "KairosSpendingWidget"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: KairosTimelineProvider()) { entry in
            KairosSpendingView(entry: entry)
        }
        .configurationDisplayName("Kairos · Consumos")
        .description("Gasto mensual y próximos cobros de suscripciones.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

// MARK: - 3. Recordatorios Widget (Lock Screen + Home)

struct KairosRemindersView: View {
    @Environment(\.widgetFamily) var family
    let entry: KairosEntry

    var body: some View {
        let r = entry.payload.reminders
        switch family {
        case .accessoryInline:
            Text("Kairos (\(r.pending_count)): \(r.items.first?.text ?? "Sin avisos")")
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 1) {
                    Image(systemName: "bell.fill").font(.system(size: 11))
                    Text("\(r.pending_count)").font(.system(size: 15, weight: .bold, design: .rounded))
                }
            }
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Image(systemName: "checklist").font(.system(size: 10, weight: .bold))
                    Text("KAIROS · \(r.pending_count)")
                        .font(.system(size: 10, weight: .bold))
                }
                if r.items.isEmpty {
                    Text("Todo al día")
                        .font(.system(size: 12))
                        .foregroundColor(.secondary)
                } else {
                    ForEach(r.items.prefix(2)) { item in
                        Text("• \(item.text)")
                            .font(.system(size: 12, weight: .medium))
                            .lineLimit(1)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        default:
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("AVISOS")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundColor(.kairosOrange)
                    Spacer()
                    Text("\(r.pending_count)")
                        .font(.system(size: 11, weight: .bold, design: .monospaced))
                        .foregroundColor(.kairosOrange)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1)
                        .background(Color.kairosOrange.opacity(0.18))
                        .clipShape(Capsule())
                }
                if r.items.isEmpty {
                    Spacer()
                    Text("Sin avisos pendientes")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundColor(.white.opacity(0.6))
                    Spacer()
                } else {
                    ForEach(r.items.prefix(3)) { item in
                        HStack(spacing: 6) {
                            RoundedRectangle(cornerRadius: 3)
                                .stroke(Color.kairosOrange.opacity(0.8), lineWidth: 1.2)
                                .frame(width: 11, height: 11)
                            Text(item.text)
                                .font(.system(size: 11, weight: .medium))
                                .foregroundColor(.white.opacity(0.92))
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                }
            }
            .kairosWidgetBackground()
        }
    }
}

struct KairosRemindersWidget: Widget {
    let kind: String = "KairosRemindersWidget"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: KairosTimelineProvider()) { entry in
            KairosRemindersView(entry: entry)
        }
        .configurationDisplayName("Kairos · Recordatorios")
        .description("Avisos sincronizados para pantalla de bloqueo e inicio.")
        .supportedFamilies([.accessoryInline, .accessoryCircular, .accessoryRectangular, .systemSmall])
    }
}

// MARK: - Bundle Entrypoint

@main
struct KairosWidgetBundle: WidgetBundle {
    var body: some Widget {
        KairosHomelabWidget()
        KairosSpendingWidget()
        KairosRemindersWidget()
    }
}
