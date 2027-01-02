import Foundation
import SwiftUI
import WidgetKit

// Accesorios de pantalla de bloqueo para Avalon (iOS 16).
// Solo leen el resumen y hasta dos avisos (título, fecha compacta y acción
// opcional). No usan importes, tokens ni URLs. La acción solo se entrega al
// intent de completar; nunca se muestra. El fondo y la configuración del
// widget los pone la app.

private let kairosAccessoryMonthsShort = [
    "ene", "feb", "mar", "abr", "may", "jun",
    "jul", "ago", "sep", "oct", "nov", "dic"
]

private func kairosAccessoryCalendar() -> Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .current
    return calendar
}

private func kairosAccessoryCompactDate(_ raw: String?) -> String? {
    guard let raw else { return nil }
    let calendar = kairosAccessoryCalendar()
    let target: Date
    if raw.count == 10 {
        let parts = raw.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3,
              let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])),
              calendar.component(.day, from: date) == parts[2] else { return nil }
        target = date
    } else {
        let iso = ISO8601DateFormatter()
        if raw.contains(".") { iso.formatOptions.insert(.withFractionalSeconds) }
        guard let date = iso.date(from: raw) else { return nil }
        target = date
    }
    if calendar.isDateInToday(target) { return "Hoy" }
    if calendar.isDateInTomorrow(target) { return "Mañana" }
    let month = calendar.component(.month, from: target)
    return "\(calendar.component(.day, from: target)) \(kairosAccessoryMonthsShort[month - 1])"
}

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
                Label("Abre Avalon", systemImage: "iphone")
            }
        case .accessoryCircular:
            circularView
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(accessibilityText))
        case .accessoryRectangular where topic == .reminders && !reminderRows.isEmpty:
            remindersRectangularView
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
                    Text(summary.map(rectangularText) ?? "Abre Avalon")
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

    private struct KairosReminderRowItem: Identifiable {
        let index: Int
        let title: String
        let date: String?
        let action: String?
        let isCompleted: Bool
        var id: String { "\(index)-\(title)-\(isCompleted ? "done" : "open")" }
    }

    private var reminderRows: [KairosReminderRowItem] {
        guard let summary, let titles = summary.titles else { return [] }
        var rows: [KairosReminderRowItem] = []
        for (index, title) in titles.prefix(2).enumerated() {
            let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !clean.isEmpty else { continue }
            let completed: Bool
            if let completedUntil = summary.completedUntil, completedUntil.indices.contains(index) {
                completed = completedUntil[index] != nil
            } else {
                completed = false
            }
            rows.append(KairosReminderRowItem(
                index: index,
                title: String(clean.prefix(60)),
                date: reminderDate(summary, at: index),
                action: completed ? nil : reminderAction(summary, at: index),
                isCompleted: completed
            ))
        }
        return rows
    }

    private func reminderDate(_ summary: KairosSummary, at index: Int) -> String? {
        guard let dates = summary.dates, dates.indices.contains(index) else { return nil }
        return kairosAccessoryCompactDate(dates[index])
    }

    private func reminderAction(_ summary: KairosSummary, at index: Int) -> String? {
        guard let actions = summary.actions, actions.indices.contains(index),
              let action = actions[index], !action.isEmpty else {
            return nil
        }
        return action
    }

    private var remindersRectangularView: some View {
        let singleRow = reminderRows.count == 1
        return VStack(alignment: .leading, spacing: 4) {
            ForEach(reminderRows) { item in
                reminderRow(item, allowsTwoLines: singleRow)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func completionCircle(completed: Bool) -> some View {
        Image(systemName: completed ? "checkmark.circle.fill" : "circle")
            .font(.system(size: completed ? 15 : 14, weight: completed ? .semibold : .regular))
            .widgetAccentable()
            .frame(width: 24, height: 24)
            .contentShape(Rectangle())
    }

    @ViewBuilder
    private func reminderRow(_ item: KairosReminderRowItem, allowsTwoLines: Bool) -> some View {
        let rowContent = HStack(spacing: 4) {
            if item.isCompleted {
                completionCircle(completed: true)
                    .accessibilityLabel(Text("Completado"))
            } else if #available(iOSApplicationExtension 17.0, *), let action = item.action {
                Button(intent: CompleteReminderIntent(action: action)) {
                    completionCircle(completed: false)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text("Completar aviso \(item.index + 1)"))
            } else {
                Image(systemName: "bell").accessibilityHidden(true)
            }
            Text(item.title)
                .font(.system(size: 15, weight: item.isCompleted ? .medium : .semibold))
                .strikethrough(item.isCompleted)
                .foregroundStyle(item.isCompleted ? .secondary : .primary)
                .lineLimit(allowsTwoLines ? 2 : 1)
                .minimumScaleFactor(0.9)
                .privacySensitive()
            Spacer(minLength: 4)
            if item.isCompleted {
                Text("Hecho")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(.secondary)
                    .widgetAccentable()
                    .lineLimit(1)
                    .layoutPriority(1)
            } else if let date = item.date {
                Text(date)
                    .font(.system(size: 11, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .layoutPriority(1)
                    .privacySensitive()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)

        if #available(iOSApplicationExtension 17.0, *) {
            rowContent.invalidatableContent()
        } else {
            rowContent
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
            return "Abre Avalon"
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
