import SwiftUI
import WidgetKit

// Accesorios de pantalla de bloqueo para Kairos (iOS 16).
// Solo leen el resumen y hasta dos títulos de avisos. No usan importes,
// tokens ni URLs. El fondo y la configuración del widget los pone la app.

enum KairosTopic {
    case homelab, spending, reminders
}

struct KairosAccessory: View {
    @Environment(\.widgetFamily) private var family
    let topic: KairosTopic
    let summary: KairosSummary?

    var body: some View {
        switch family {
        case .accessoryInline:
            if let summary {
                Label(primaryText(summary), systemImage: symbolName(summary))
            } else {
                Label("Abre Kairos", systemImage: "iphone")
            }
        case .accessoryCircular:
            circularView
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(accessibilityText))
        case .accessoryRectangular where topic == .reminders && summary?.titles?.isEmpty == false:
            if let summary, let titles = summary.titles {
                VStack(alignment: .leading, spacing: 2) {
                    Text(primaryText(summary))
                        .font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary)
                    ForEach(Array(titles.prefix(2).enumerated()), id: \.offset) { index, title in
                        HStack(spacing: 5) {
                            Circle().stroke(lineWidth: 1.2).frame(width: 8, height: 8)
                                .widgetAccentable().accessibilityHidden(true)
                            Text(title).font(.system(size: 14, weight: index == 0 ? .semibold : .medium))
                                .lineLimit(titles.count == 1 ? 2 : 1).minimumScaleFactor(0.82)
                                .privacySensitive()
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        default:
            HStack(spacing: 8) {
                if let summary, topic == .homelab, summary.online {
                    circularView.frame(width: 48, height: 48)
                } else {
                    Image(systemName: summary.map(symbolName) ?? "iphone")
                        .font(.title2.weight(.semibold))
                        .widgetAccentable()
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(titleText).font(.caption.weight(.medium)).foregroundStyle(.secondary)
                    Text(summary.map(rectangularText) ?? "Abre Kairos")
                        .font(.subheadline.bold()).monospacedDigit()
                        .minimumScaleFactor(0.75)
                }
                .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(accessibilityText))
        }
    }

    @ViewBuilder private var circularView: some View {
        if let summary, topic == .homelab, summary.online {
            Gauge(value: Double(summary.ramPercent), in: 0...100) {
                Text("RAM")
            } currentValueLabel: {
                Text("\(summary.ramPercent)%").minimumScaleFactor(0.6)
            }
            .gaugeStyle(.accessoryCircular)
        } else {
            ZStack {
                AccessoryWidgetBackground()
                if let summary {
                    VStack(spacing: 1) {
                        Image(systemName: symbolName(summary)).font(.caption.bold())
                        if topic != .homelab {
                            Text("\(topic == .spending ? summary.subscriptions : summary.pending)")
                                .font(.system(size: 19, weight: .bold, design: .rounded))
                                .monospacedDigit().lineLimit(1).minimumScaleFactor(0.55)
                        }
                    }
                } else {
                    Image(systemName: "iphone")
                }
            }
        }
    }

    private var titleText: String {
        switch topic {
        case .homelab:
            return "Homelab"
        case .spending:
            return "Consumos"
        case .reminders:
            return "Recordatorios"
        }
    }

    private func symbolName(_ summary: KairosSummary) -> String {
        switch topic {
        case .homelab:
            return summary.online ? "server.rack" : "wifi.slash"
        case .spending:
            return "creditcard"
        case .reminders:
            return "checklist"
        }
    }

    private func rectangularText(_ summary: KairosSummary) -> String {
        if topic == .homelab && summary.online { return "En línea" }
        return primaryText(summary)
    }

    private func primaryText(_ summary: KairosSummary) -> String {
        switch topic {
        case .homelab:
            return summary.online ? "RAM al \(summary.ramPercent) %" : "Sin conexión"
        case .spending:
            return countText(summary.subscriptions, singular: "suscripción", plural: "suscripciones")
        case .reminders:
            return countText(summary.pending, singular: "aviso", plural: "avisos")
        }
    }

    private func countText(_ count: Int, singular: String, plural: String) -> String {
        "\(count) \(count == 1 ? singular : plural)"
    }

    private var accessibilityText: String {
        guard let summary = summary else {
            return "Abre Kairos"
        }
        switch topic {
        case .homelab:
            return summary.online
                ? "Homelab, RAM al \(summary.ramPercent) por ciento"
                : "Homelab, sin conexión"
        case .spending:
            return "Consumos, \(countText(summary.subscriptions, singular: "suscripción", plural: "suscripciones"))"
        case .reminders:
            return "Recordatorios, \(countText(summary.pending, singular: "pendiente", plural: "pendientes"))"
        }
    }
}
