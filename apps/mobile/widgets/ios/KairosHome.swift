import SwiftUI
import WidgetKit
import Foundation

// MARK: - Formatting and data helpers

private let kairosHomeMonthsShort = [
    "ene", "feb", "mar", "abr", "may", "jun",
    "jul", "ago", "sep", "oct", "nov", "dic"
]

private func kairosHomeUnit(_ value: Double) -> Double {
    guard value.isFinite else { return 0 }
    return min(1, max(0, value))
}

private func kairosHomeNumber(_ value: Double, digits: Int = 2) -> String {
    let safe = value.isFinite ? value : 0
    let formatter = NumberFormatter()
    formatter.locale = Locale(identifier: "es_ES")
    formatter.numberStyle = .decimal
    formatter.minimumFractionDigits = digits
    formatter.maximumFractionDigits = digits
    formatter.usesGroupingSeparator = true
    return formatter.string(from: NSNumber(value: safe)) ?? String(safe)
}

private func kairosHomeEur(_ value: Double) -> String {
    "\(kairosHomeNumber(value, digits: 2)) €"
}

private func kairosHomePct(_ value: Int) -> String {
    "\(value) %"
}

private func kairosHomeMonthLabel(_ raw: String) -> String {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    let parts = trimmed.split(separator: "-")
    if parts.count >= 2,
       let month = Int(parts[1]),
       (1...12).contains(month) {
        return "\(kairosHomeMonthsShort[month - 1]) \(parts[0])"
    }
    return trimmed.isEmpty ? "Este mes" : trimmed
}

private func kairosHomeChargeDue(_ days: Int) -> String {
    if days < 0 { return "Vencido" }
    if days == 0 { return "Hoy" }
    if days == 1 { return "Mañana" }
    return "en \(days) días"
}

private func kairosHomeChargeTint(_ days: Int) -> Color {
    days <= 1 ? Color.kairosOrange : Color.secondary
}

private func kairosHomeDayDifference(_ dueAt: String?, from now: Date = Date()) -> Int? {
    guard let dueAt, dueAt.count >= 10 else { return nil }
    let parts = dueAt.prefix(10).split(separator: "-")
    guard parts.count == 3,
          let year = Int(parts[0]),
          let month = Int(parts[1]),
          let day = Int(parts[2]) else {
        return nil
    }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .current
    guard let target = calendar.date(from: DateComponents(year: year, month: month, day: day)) else {
        return nil
    }
    let startTarget = calendar.startOfDay(for: target)
    let startNow = calendar.startOfDay(for: now)
    return calendar.dateComponents([.day], from: startNow, to: startTarget).day
}

private func kairosHomeReminderDue(_ dueAt: String?) -> (text: String, urgent: Bool)? {
    guard let days = kairosHomeDayDifference(dueAt) else { return nil }
    if days < 0 { return ("Vencido", true) }
    if days == 0 { return ("Hoy", true) }
    if days == 1 { return ("Mañana", false) }
    if days <= 6 { return ("en \(days) días", false) }
    guard let dueAt, dueAt.count >= 10 else { return nil }
    let parts = dueAt.prefix(10).split(separator: "-")
    guard parts.count == 3,
          let month = Int(parts[1]),
          (1...12).contains(month),
          let day = Int(parts[2]) else {
        return nil
    }
    return ("\(day) \(kairosHomeMonthsShort[month - 1])", false)
}

private func kairosHomeReminderBuckets(
    _ items: [WidgetPayload.ReminderItem]
) -> (urgent: Int, soon: Int, later: Int) {
    var urgent = 0
    var soon = 0
    var later = 0
    let now = Date()
    for item in items {
        if let days = kairosHomeDayDifference(item.due_at, from: now) {
            if days <= 0 {
                urgent += 1
            } else if days <= 7 {
                soon += 1
            } else {
                later += 1
            }
        } else {
            later += 1
        }
    }
    return (urgent, soon, later)
}

// MARK: - Shared editorial chart pieces

private struct HomeSymbol: View {
    let name: String
    var body: some View {
        Image(systemName: name)
            .font(.system(size: 10, weight: .semibold))
            .foregroundStyle(Color.kairosOrange)
            .frame(width: 21, height: 18)
            .background(Color.kairosOrange.opacity(0.14), in: Capsule())
            .accessibilityHidden(true)
    }
}

private struct KairosHomeRing: View {
    let fraction: Double
    let tint: Color
    let value: String
    let label: String
    var size: CGFloat = 60
    var lineWidth: CGFloat = 4

    private var clamped: Double { kairosHomeUnit(fraction) }

    var body: some View {
        ZStack {
            Circle()
                .stroke(Color.primary.opacity(0.10), lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: CGFloat(clamped))
                .stroke(AngularGradient(colors: [tint.opacity(0.65), tint], center: .center), style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(-90))
            VStack(spacing: 0) {
                Text(value)
                    .font(.system(size: 11, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                Text(label)
                    .font(.system(size: 7.5, weight: .semibold))
                    .tracking(0.6)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            .padding(4)
        }
        .frame(width: size, height: size)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label) \(value)")
    }
}

private struct KairosHomeBars: View {
    let values: [Double]
    var height: CGFloat = 28
    var barWidth: CGFloat = 6
    var spacing: CGFloat = 4

    private var maxValue: Double {
        values.map { $0.isFinite ? max(0, $0) : 0 }.max() ?? 0
    }

    var body: some View {
        HStack(alignment: .bottom, spacing: spacing) {
            ForEach(values.indices, id: \.self) { index in
                RoundedRectangle(cornerRadius: barWidth / 2, style: .continuous)
                    .fill(index == 0 ? Color.kairosOrange : Color.kairosOrange.opacity(0.35))
                    .frame(width: barWidth, height: barHeight(for: values[index]))
            }
        }
        .frame(height: height, alignment: .bottom)
        .accessibilityHidden(true)
    }

    private func barHeight(for value: Double) -> CGFloat {
        let safe = value.isFinite ? max(0, value) : 0
        guard maxValue > 0 else { return 3 }
        return max(3, height * CGFloat(min(1, safe / maxValue)))
    }
}

private struct KairosHomeSegment {
    let value: Double
    let color: Color
}

private struct KairosHomeSegmentedBar: View {
    let segments: [KairosHomeSegment]
    var height: CGFloat = 4

    private var positive: [KairosHomeSegment] {
        segments.filter { $0.value.isFinite && $0.value > 0 }
    }

    private var total: Double {
        positive.reduce(0) { $0 + $1.value }
    }

    var body: some View {
        GeometryReader { geometry in
            HStack(spacing: 2) {
                ForEach(positive.indices, id: \.self) { index in
                    Capsule()
                        .fill(positive[index].color)
                        .frame(
                            width: segmentWidth(for: positive[index].value, totalWidth: geometry.size.width),
                            height: height
                        )
                }
            }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }

    private func segmentWidth(for value: Double, totalWidth: CGFloat) -> CGFloat {
        guard total > 0, positive.count > 0 else { return 0 }
        let gaps = CGFloat(max(0, positive.count - 1)) * 2
        let usable = max(0, totalWidth - gaps)
        return max(2, usable * CGFloat(value / total))
    }
}

private struct KairosHomeReminderRow: View {
    let item: WidgetPayload.ReminderItem

    private var due: (text: String, urgent: Bool)? {
        kairosHomeReminderDue(item.due_at)
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: "circle")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Color.kairosOrange)
                .accessibilityHidden(true)
            Text(item.text)
                .font(.system(size: 11, weight: .medium))
                .lineLimit(1)
            Spacer(minLength: 4)
            if let due {
                Text(due.text)
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(due.urgent ? Color.kairosOrange : Color.secondary)
                    .lineLimit(1)
            }
        }
    }
}

private struct KairosHomeChargeRow: View {
    let item: WidgetPayload.UpcomingCharge

    var body: some View {
        HStack(alignment: .center, spacing: 7) {
            Circle()
                .fill(Color.kairosOrange)
                .frame(width: 5, height: 5)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(item.name)
                    .font(.system(size: 11, weight: .semibold))
                    .lineLimit(1)
                Text(kairosHomeChargeDue(item.days_until))
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(kairosHomeChargeTint(item.days_until))
                    .lineLimit(1)
            }
            Spacer(minLength: 4)
            Text(kairosHomeEur(item.amount_eur))
                .font(.system(size: 11, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.75)
        }
    }
}

// MARK: - Homelab

struct KairosHomelabHome: View {
    @Environment(\.widgetFamily) private var family
    let stats: WidgetPayload.HomelabStats

    var body: some View {
        Group {
            if !stats.online {
                VStack(alignment: .leading, spacing: 6) {
                    Label("Homelab", systemImage: "server.rack")
                        .foregroundStyle(Color.kairosOrange).font(.subheadline.bold())
                    Spacer(minLength: 4)
                    Image(systemName: "wifi.slash").font(.title2)
                    Text("Sin conexión").font(.headline).minimumScaleFactor(0.75)
                }
            } else if family == .systemMedium {
                mediumLayout
            } else {
                smallLayout
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var header: some View {
        HStack(spacing: 5) {
            HomeSymbol(name: "server.rack")
            Text("Homelab").font(.system(size: 14, weight: .bold))
            Spacer(minLength: 2)
            Circle().fill(Color.green).frame(width: 7, height: 7)
                .overlay(Circle().stroke(Color.green.opacity(0.22), lineWidth: 4))
                .accessibilityLabel("En línea")
        }
        .lineLimit(1)
    }

    private var docker: String {
        stats.docker_total > 0 ? "\(stats.docker_running)/\(stats.docker_total)" : "—"
    }

    private var temperature: String {
        stats.gpu_temp_c.map { "\($0) °C" } ?? "—"
    }

    @Environment(\.colorScheme) private var scheme
    private var healthy: Color {
        scheme == .dark ? .mint : Color(red: 0.04, green: 0.4, blue: 0.32)
    }
    private var dockerTint: Color {
        guard stats.docker_total > 0 else { return .secondary }
        return stats.docker_running == stats.docker_total ? healthy : .kairosOrange
    }
    private var gpuTint: Color {
        guard let degrees = stats.gpu_temp_c else { return .secondary }
        if degrees >= 80 { return scheme == .dark ? .orange : Color(red: 0.72, green: 0.15, blue: 0.09) }
        return degrees >= 65 ? .kairosOrange : healthy
    }

    private func metric(_ name: String, _ value: String, tint: Color = .primary) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(name).font(.system(size: 11, weight: .medium)).foregroundStyle(.secondary)
            Spacer(minLength: 0)
            Text(value).foregroundStyle(tint).font(.system(size: 17, weight: .bold, design: .rounded))
                .monospacedDigit().minimumScaleFactor(0.68)
        }
        .lineLimit(1)
    }

    private var smallLayout: some View {
        VStack(spacing: 3) {
            header
            Spacer(minLength: 2)
            metric("Docker", docker, tint: dockerTint)
            metric("RAM", kairosHomePct(stats.ram_pct))
            metric("GPU", temperature, tint: gpuTint)
        }
    }

    private var mediumLayout: some View {
        VStack(spacing: 6) {
            header
            Spacer(minLength: 0)
            HStack(spacing: 22) {
                KairosHomeRing(fraction: Double(stats.ram_pct) / 100, tint: .kairosOrange,
                               value: kairosHomePct(stats.ram_pct), label: "RAM", size: 72, lineWidth: 6)
                    .padding(.horizontal, 6)
                VStack(spacing: 3) {
                    metric("Docker", docker, tint: dockerTint)
                    metric("GPU", temperature, tint: gpuTint)
                    metric("RAM libre", kairosHomeNumber(max(0, stats.ram_total_gb - stats.ram_used_gb), digits: 1) + " GB")
                }
            }
            Spacer(minLength: 0)
        }
    }
}

// MARK: - Consumos

struct KairosSpendingHome: View {
    @Environment(\.widgetFamily) private var family
    let stats: WidgetPayload.SpendingStats

    var body: some View {
        Group {
            if family == .systemMedium {
                mediumLayout
            } else {
                smallLayout
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var monthLabel: String {
        kairosHomeMonthLabel(stats.month)
    }

    private var totalText: String {
        kairosHomeEur(stats.total_eur)
    }

    private var subsText: String {
        stats.subs_count == 1 ? "1 suscripción" : "\(stats.subs_count) suscripciones"
    }

    private var upcoming: [WidgetPayload.UpcomingCharge] {
        stats.upcoming
    }

    private var smallLayout: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 5) {
                HomeSymbol(name: "creditcard.fill")
                Text("Consumos").lineLimit(1).minimumScaleFactor(0.8)
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(0.2)
                    .foregroundStyle(.secondary)
                Spacer(minLength: 4)
                Text(monthLabel.uppercased())
                    .font(.system(size: 9, weight: .semibold))
                    .tracking(0.6)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            Spacer(minLength: 4)
            Text(totalText)
                .font(.system(size: 30, weight: .bold, design: .rounded))
                .monospacedDigit()
                .tracking(-0.8)
                .lineLimit(1)
                .minimumScaleFactor(0.55)
            Text(subsText)
                .font(.system(size: 9.5, weight: .medium))
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Spacer(minLength: 6)
            if let next = upcoming.first {
                HStack(alignment: .bottom, spacing: 8) {
                    KairosHomeBars(
                        values: Array(upcoming.prefix(4)).map { $0.amount_eur },
                        height: 24,
                        barWidth: 5,
                        spacing: 3
                    )
                    VStack(alignment: .leading, spacing: 1) {
                        Text("PRÓXIMO")
                            .font(.system(size: 8, weight: .semibold))
                            .tracking(0.9)
                            .foregroundStyle(.secondary)
                        Text(next.name)
                            .font(.system(size: 11, weight: .semibold))
                            .lineLimit(1)
                        Text("\(kairosHomeChargeDue(next.days_until)) · \(kairosHomeEur(next.amount_eur))")
                            .font(.system(size: 9, weight: .medium))
                            .foregroundStyle(kairosHomeChargeTint(next.days_until))
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                }
            } else {
                HStack(spacing: 5) {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Color.kairosOrange)
                    Text("Sin próximos cobros")
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                .padding(.bottom, 2)
            }
        }
    }

    private var mediumLayout: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(monthLabel.capitalized).font(.caption.bold()).foregroundStyle(Color.kairosOrange)
                Spacer(minLength: 2)
                Text("Total del mes").font(.caption).foregroundStyle(.secondary)
                Text(totalText).font(.system(size: 30, weight: .bold, design: .rounded))
                    .monospacedDigit().minimumScaleFactor(0.5)
                Spacer(minLength: 2)
                Text(subsText).font(.caption2).foregroundStyle(.secondary)
            }
            .frame(width: 106, alignment: .leading)
            Divider()
            VStack(alignment: .leading, spacing: 2) {
                Text("Próximos cobros").font(.caption.bold())
                if upcoming.isEmpty {
                    Spacer()
                    Label("Todo al día", systemImage: "checkmark.circle").font(.caption)
                }
                ForEach(Array(upcoming.prefix(3).enumerated()), id: \.offset) { _, item in
                    Spacer(minLength: 0)
                    KairosHomeChargeRow(item: item)
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .lineLimit(1).minimumScaleFactor(0.8)
    }
}

// MARK: - Reminders

struct KairosRemindersHome: View {
    @Environment(\.widgetFamily) private var family
    let stats: WidgetPayload.RemindersStats

    var body: some View {
        Group {
            if family == .systemMedium {
                mediumLayout
            } else {
                smallLayout
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var pendingWord: String {
        stats.pending_count == 1 ? "pendiente" : "pendientes"
    }

    private var buckets: (urgent: Int, soon: Int, later: Int) {
        kairosHomeReminderBuckets(stats.items)
    }

    private var reminderSegments: [KairosHomeSegment] {
        [
            KairosHomeSegment(value: Double(buckets.urgent), color: Color.kairosOrange),
            KairosHomeSegment(value: Double(buckets.soon), color: Color.kairosOrange.opacity(0.55)),
            KairosHomeSegment(value: Double(buckets.later), color: Color.primary.opacity(0.18))
        ]
    }

    private var bucketSummary: String {
        "Urgentes \(buckets.urgent) · 7 d \(buckets.soon) · Resto \(buckets.later)"
    }

    private var emptyTitle: String {
        stats.pending_count == 0 ? "Todo al día" : "Avisos sin detalle"
    }

    private var emptyDetail: String {
        stats.pending_count == 0 ? "Sin avisos pendientes." : "Abre Avalon para revisar."
    }

    private var emptyIcon: String {
        stats.pending_count == 0 ? "checkmark.circle.fill" : "bell.fill"
    }

    private var smallLayout: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 5) {
                HomeSymbol(name: "bell.fill")
                Text("RECORDATORIOS")
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(1.1)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Spacer(minLength: 0)
            }
            Spacer(minLength: 4)
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text("\(stats.pending_count)")
                    .font(.system(size: 32, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .tracking(-0.8)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                Text(pendingWord)
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            if stats.items.isEmpty {
                Spacer(minLength: 6)
                HStack(spacing: 5) {
                    Image(systemName: emptyIcon)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Color.kairosOrange)
                    Text(emptyTitle)
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            } else {
                if stats.items.count == stats.pending_count {
                    KairosHomeSegmentedBar(segments: reminderSegments, height: 4)
                        .padding(.top, 6)
                }
                VStack(alignment: .leading, spacing: 5) {
                    ForEach(Array(stats.items.prefix(2))) { item in
                        KairosHomeReminderRow(item: item)
                    }
                }
                .padding(.top, 8)
                Spacer(minLength: 0)
            }
        }
    }

    private var mediumLayout: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 5) {
                HomeSymbol(name: "bell.fill")
                Text("RECORDATORIOS")
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(1.1)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            HStack(alignment: .top, spacing: 14) {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Text("\(stats.pending_count)")
                            .font(.system(size: 36, weight: .bold, design: .rounded))
                            .monospacedDigit()
                            .tracking(-1)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                        Text(pendingWord)
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    if !stats.items.isEmpty && stats.items.count == stats.pending_count {
                        KairosHomeSegmentedBar(segments: reminderSegments, height: 4)
                            .padding(.top, 7)
                        Text(bucketSummary)
                            .font(.system(size: 8.5, weight: .medium))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .padding(.top, 5)
                    }
                    Spacer(minLength: 0)
                }
                .frame(width: 108, alignment: .leading)

                Rectangle()
                    .fill(Color.primary.opacity(0.10))
                    .frame(width: 1)
                    .padding(.vertical, 2)

                Group {
                    if stats.items.isEmpty {
                        VStack(alignment: .leading, spacing: 4) {
                            Image(systemName: emptyIcon)
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(Color.kairosOrange)
                            Text(emptyTitle)
                                .font(.system(size: 11.5, weight: .semibold))
                                .lineLimit(1)
                            Text(emptyDetail)
                                .font(.system(size: 9.5, weight: .medium))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    } else {
                        VStack(alignment: .leading, spacing: 5) {
                            ForEach(Array(stats.items.prefix(3))) { item in
                                KairosHomeReminderRow(item: item)
                            }
                            if stats.pending_count > min(stats.items.count, 3) {
                                Text("+\(stats.pending_count - min(stats.items.count, 3)) más")
                                    .font(.system(size: 9, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
    }
}
