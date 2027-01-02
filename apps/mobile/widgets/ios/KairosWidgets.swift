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

private extension WidgetFamily {
    var isAccessory: Bool {
        switch self {
        case .accessoryInline, .accessoryCircular, .accessoryRectangular: return true
        default: return false
        }
    }
}

struct KairosEntry: TimelineEntry {
    let date: Date
    let payload: WidgetPayload?
    let summary: KairosSummary?

    init(date: Date = Date(), payload: WidgetPayload?, summary: KairosSummary?) {
        self.date = date
        self.payload = payload
        self.summary = summary
    }
}

struct KairosTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> KairosEntry {
        KairosEntry(payload: nil, summary: nil)
    }

    private func entry(in context: Context, at now: Date = Date()) -> KairosEntry {
        purgeLegacyWidgetDefaults()
        guard let url = widgetSnapshotURL() else { return placeholder(in: context) }
        let decoder = JSONDecoder()
        // WidgetKit can rebuild a Home timeline while the device is locked.
        // Keep private data under complete protection and use only counters then.
        if !context.family.isAccessory,
           let payload = try? decoder.decode(WidgetPayload.self, from: Data(contentsOf: url)) {
            return KairosEntry(date: now, payload: payload, summary: nil)
        }
        let file = url.deletingLastPathComponent().appendingPathComponent(KairosSummary.filename)
        let rawSummary = try? decoder.decode(KairosSummary.self, from: Data(contentsOf: file))
        let summary = rawSummary?.resolved(at: now)
        return KairosEntry(date: now, payload: nil, summary: summary)
    }

    func getSnapshot(in context: Context, completion: @escaping (KairosEntry) -> Void) {
        completion(entry(in: context))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<KairosEntry>) -> Void) {
        let now = Date()
        let current = entry(in: context, at: now)
        var entries: [KairosEntry] = [current]
        if context.family.isAccessory,
           let summary = current.summary,
           let hideAt = summary.nextTransitionDate(after: now) {
            entries.append(KairosEntry(date: hideAt, payload: nil, summary: summary.resolved(at: hideAt)))
        }
        let retry = !context.family.isAccessory && current.payload == nil
        completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(retry ? 300 : 900))))
    }
}

extension Color {
    static let kairosOrange = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 1, green: 0.76, blue: 0.43, alpha: 1)
            : UIColor(red: 0.59, green: 0.27, blue: 0.06, alpha: 1)
    })
}

private struct KairosWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme
    let topic: KairosTopic
    let entry: KairosEntry

    var body: some View {
        if #available(iOSApplicationExtension 17.0, *) {
            content.containerBackground(for: .widget) {
                if family.isAccessory { Color.clear } else { backdrop }
            }
        } else if family.isAccessory {
            content
        } else {
            content.padding(14).background(backdrop)
        }
    }

    private var backdrop: some View {
        ZStack {
            LinearGradient(
                colors: scheme == .dark
                    ? [Color(red: 0.11, green: 0.15, blue: 0.23), Color(red: 0.05, green: 0.08, blue: 0.14)]
                    : [Color(red: 1, green: 0.99, blue: 0.96), Color(red: 0.93, green: 0.95, blue: 0.98)],
                startPoint: .topLeading, endPoint: .bottomTrailing
            )
            RadialGradient(colors: [.orange.opacity(scheme == .dark ? 0.14 : 0.09), .clear],
                           center: .topLeading, startRadius: 0, endRadius: 145)
            RadialGradient(colors: [.blue.opacity(0.09), .clear],
                           center: .bottomTrailing, startRadius: 0, endRadius: 115)
        }
    }

    @ViewBuilder private var content: some View {
        if family.isAccessory {
            KairosAccessory(topic: topic, summary: entry.summary)
        } else {
            home.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .privacySensitive()
        }
    }

    @ViewBuilder private var home: some View {
        if let payload = entry.payload {
            switch topic {
            case .homelab: KairosHomelabHome(stats: payload.homelab)
            case .spending: KairosSpendingHome(stats: payload.spending)
            case .reminders: KairosRemindersHome(stats: payload.reminders)
            }
        } else if let summary = entry.summary {
            VStack(alignment: .leading, spacing: 4) {
                Group {
                    switch topic {
                    case .homelab: Label("Homelab", systemImage: "server.rack")
                    case .spending: Label("Suscripciones", systemImage: "creditcard.fill")
                    case .reminders: Label("Avisos", systemImage: "checklist")
                    }
                }
                .font(.subheadline.bold()).foregroundStyle(Color.kairosOrange)
                Spacer(minLength: 2)
                Group {
                    switch topic {
                    case .homelab: Text(summary.online ? "\(summary.ramPercent) % RAM" : "Sin conexión")
                    case .spending: Text("\(summary.subscriptions)")
                    case .reminders: Text("\(summary.pending)")
                    }
                }
                .font(.system(size: 32, weight: .bold, design: .rounded))
                .monospacedDigit().lineLimit(1).minimumScaleFactor(0.55)
                Label("Último resumen", systemImage: "clock")
                    .font(.caption).foregroundStyle(.secondary)
            }
        } else {
            VStack(alignment: .leading, spacing: 5) {
                Label("Avalon", systemImage: "arrow.triangle.2.circlepath")
                    .font(.subheadline.bold()).foregroundStyle(Color.kairosOrange)
                Spacer(minLength: 4)
                Text("Sin datos").font(.headline)
                Text("Desbloquea el iPhone y abre Avalon para actualizar.")
                    .font(.caption).foregroundStyle(.secondary).minimumScaleFactor(0.85)
            }
        }
    }
}

private func configuration(kind: String, topic: KairosTopic, title: String, detail: String) -> some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: KairosTimelineProvider()) { entry in
        KairosWidgetView(topic: topic, entry: entry)
            .widgetURL(topic == .reminders ? URL(string: "kairos://avisos") : nil)
    }
    .configurationDisplayName(Text(title))
    .description(Text(detail))
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryInline,
                        .accessoryCircular, .accessoryRectangular])
}

struct KairosHomelabWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(kind: "KairosHomelabWidget", topic: .homelab, title: "Avalon · Homelab",
                     detail: "Estado del servidor y uso de memoria.")
    }
}

struct KairosSpendingWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(kind: "KairosSpendingWidget", topic: .spending, title: "Avalon · Consumos",
                     detail: "Gasto y próximos cobros. En bloqueo solo se muestra el número de suscripciones.")
    }
}

struct KairosRemindersWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(kind: "KairosRemindersWidget", topic: .reminders, title: "Avalon · Recordatorios",
                     detail: "Avisos pendientes. El formato rectangular muestra dos títulos en bloqueo.")
    }
}

@main
struct KairosWidgetBundle: WidgetBundle {
    var body: some Widget {
        KairosHomelabWidget()
        KairosSpendingWidget()
        KairosRemindersWidget()
    }
}
