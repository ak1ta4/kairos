import WidgetKit
import SwiftUI

// MARK: - Shared App Group snapshot format

private let kAppGroupId = KairosGroup.identifier
private let kSnapshotFileName = "kairos_widget_snapshot.json"
private let kLegacyDefaultsKeys = [
    "kairos_widget_token",
    "kairos_widget_cache_v1",
    "kairos_server_url",
]

/// The widget only reads the snapshot written by the main app. It never keeps
/// tokens, server URLs or credentials in UserDefaults and never performs
/// network requests on its own.
private func purgeLegacyWidgetDefaults() {
    let suites: [UserDefaults?] = [
        UserDefaults.standard,
        kAppGroupId.flatMap { UserDefaults(suiteName: $0) },
    ]
    for defaults in suites.compactMap({ $0 }) {
        for key in kLegacyDefaultsKeys {
            defaults.removeObject(forKey: key)
        }
    }
}

private func widgetSnapshotURL() -> URL? {
    guard let kAppGroupId, let container = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: kAppGroupId
    ) else {
        return nil
    }
    return container.appendingPathComponent(kSnapshotFileName, isDirectory: false)
}

private func loadWidgetSnapshot() -> WidgetPayload? {
    purgeLegacyWidgetDefaults()
    guard let url = widgetSnapshotURL(),
          let data = try? Data(contentsOf: url) else {
        return nil
    }
    return try? JSONDecoder().decode(WidgetPayload.self, from: data)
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
        let items: [ReminderItem]
    }

    struct ReminderItem: Codable, Identifiable {
        let id: Int
        let text: String
        let due_at: String?
    }
}

struct KairosEntry: TimelineEntry {
    let date: Date
    let payload: WidgetPayload?

    var isConfigured: Bool { payload != nil }
}

// MARK: - Snapshot-only Timeline Provider

struct KairosTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> KairosEntry {
        // No fictitious metrics in the gallery: show the real unconfigured state.
        KairosEntry(date: Date(), payload: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (KairosEntry) -> Void) {
        completion(KairosEntry(date: Date(), payload: loadWidgetSnapshot()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<KairosEntry>) -> Void) {
        let entry = KairosEntry(date: Date(), payload: loadWidgetSnapshot())
        let nextRefresh = Calendar.current.date(byAdding: .minute, value: 15, to: Date())
            ?? Date().addingTimeInterval(900)
        completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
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

private func clampFraction(_ value: Double, over maximum: Double) -> Double {
    guard value.isFinite, maximum > 0 else { return 0 }
    return min(1.0, max(0.0, value / maximum))
}

// MARK: - Unconfigured State (no fictitious data)

struct KairosUnconfiguredView: View {
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryInline:
            Text("Kairos · Sin configurar")
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 1) {
                    Image(systemName: "iphone")
                        .font(.system(size: 11, weight: .semibold))
                    Text("Kairos")
                        .font(.system(size: 8, weight: .bold))
                }
            }
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                Text("KAIROS · SIN CONFIGURAR")
                    .font(.system(size: 10, weight: .bold))
                    .lineLimit(1)
                Text("Abre Kairos como admin para activar los widgets.")
                    .font(.system(size: 11))
                    .lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        default:
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Image(systemName: "iphone")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundColor(.kairosOrange)
                    Text("KAIROS")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundColor(.kairosOrange)
                }
                Spacer(minLength: 0)
                Text("Sin configurar")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundColor(.white)
                Text("Abre la app y refresca con tu cuenta admin.")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundColor(.white.opacity(0.65))
                    .lineLimit(2)
            }
            .kairosWidgetBackground()
        }
    }
}

// MARK: - 1. Homelab Widget (ServerCat-style)

struct KairosHomelabView: View {
    @Environment(\.widgetFamily) var family
    let entry: KairosEntry

    var body: some View {
        if let h = entry.payload?.homelab {
            content(h)
        } else {
            KairosUnconfiguredView()
        }
    }

    @ViewBuilder
    private func content(_ h: WidgetPayload.HomelabStats) -> some View {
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
                    metricTile(
                        title: "CPU LOAD",
                        value: String(format: "%.2f", h.cpu_load),
                        sub: "Debian",
                        color: .kairosGreen,
                        fraction: clampFraction(h.cpu_load, over: 4.0)
                    )
                    metricTile(
                        title: "RAM",
                        value: "\(h.ram_pct)%",
                        sub: String(format: "%.1f/%.0fG", h.ram_used_gb, h.ram_total_gb),
                        color: .kairosAmber,
                        fraction: clampFraction(Double(h.ram_pct), over: 100.0)
                    )
                    metricTile(
                        title: "RTX 3050",
                        value: h.gpu_temp_c.map { "\($0)°C" } ?? "—",
                        sub: h.gpu_util_pct.map { "Uso \($0)%" } ?? "Sin datos",
                        color: .kairosOrange,
                        fraction: h.gpu_util_pct.map { clampFraction(Double($0), over: 100.0) } ?? 0
                    )
                }
            } else {
                VStack(spacing: 6) {
                    metricRow(
                        label: "CPU",
                        value: String(format: "%.2f", h.cpu_load),
                        pct: clampFraction(h.cpu_load, over: 4.0),
                        color: .kairosGreen
                    )
                    metricRow(
                        label: "RAM",
                        value: "\(h.ram_pct)%",
                        pct: clampFraction(Double(h.ram_pct), over: 100.0),
                        color: .kairosAmber
                    )
                    metricRow(
                        label: "GPU",
                        value: h.gpu_temp_c.map { "\($0)°C" } ?? "—",
                        pct: h.gpu_util_pct.map { clampFraction(Double($0), over: 100.0) } ?? 0,
                        color: .kairosOrange
                    )
                }
            }
        }
        .kairosWidgetBackground()
    }

    private func metricTile(
        title: String,
        value: String,
        sub: String,
        color: Color,
        fraction: Double
    ) -> some View {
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
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.white.opacity(0.1))
                    Capsule()
                        .fill(color)
                        .frame(width: geo.size.width * CGFloat(fraction))
                }
            }
            .frame(height: 3)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(9)
        .background(Color.kairosCard)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func metricRow(label: String, value: String, pct: Double, color: Color) -> some View {
        VStack(spacing: 3) {
            HStack {
                Text(label)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundColor(.white.opacity(0.65))
                Spacer()
                Text(value)
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                    .foregroundColor(.white)
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.white.opacity(0.1))
                    Capsule()
                        .fill(color)
                        .frame(width: geo.size.width * CGFloat(min(1.0, max(0.0, pct))))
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
            KairosHomelabView(entry: entry).privacySensitive()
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
        if let s = entry.payload?.spending {
            content(s)
        } else {
            KairosUnconfiguredView()
        }
    }

    @ViewBuilder
    private func content(_ s: WidgetPayload.SpendingStats) -> some View {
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

            if s.upcoming.isEmpty {
                Text("Sin próximos cobros")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundColor(.white.opacity(0.6))
            } else {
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
        }
        .kairosWidgetBackground()
    }
}

struct KairosSpendingWidget: Widget {
    let kind: String = "KairosSpendingWidget"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: KairosTimelineProvider()) { entry in
            KairosSpendingView(entry: entry).privacySensitive()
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
        if let r = entry.payload?.reminders {
            content(r)
        } else {
            KairosUnconfiguredView()
        }
    }

    @ViewBuilder
    private func content(_ r: WidgetPayload.RemindersStats) -> some View {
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
            KairosRemindersView(entry: entry).privacySensitive()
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
