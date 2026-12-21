import DsulCore
import SwiftUI

// An item's History on the phone (Kirby's pick M2, 2026-12-19, brought to the
// iPhone 2026-12-20): one more chip in the item page's row, a clock and the
// number of changes, as the web's HistoryChip
// (components/planner/item-history.tsx). It opens a popover with the last
// two weeks as a bead a day ("Last 2 weeks" and the count above, three date
// marks under) pinned on top, what happened newest first scrolling under it,
// and "Show all edits" pinned at the foot. A bead names its day when tapped
// and, when it has rows, jumps the list to them. The rows come from
// GET /api/app/items/<id>/history (DsulCore ItemHistory.swift), built on the
// server by the web's own `buildHistory`, so the words match the web's.
//
// Nothing here is lime but the aurora rim on a tile for something you didn't
// do (the AI, an agent, a recipe), the web's [data-ai-tile] rim: that light
// means AI activity.

/// The chip: a clock, the count, a chevron. A button's label; the page wraps
/// it in its hit frame and the button.
struct ItemHistoryChipLabel: View {
    /// Nil while the first read is out: a spinner holds its place.
    let count: Int?

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: "clock.arrow.circlepath")
                .foregroundStyle(.secondary)
            // Loading: a small spinner holds the count's place.
            Text("\(count ?? 0)")
                .monospacedDigit()
                .opacity(count == nil ? 0 : 1)
                .overlay {
                    if count == nil {
                        ProgressView().controlSize(.mini)
                    }
                }
            Image(systemName: "chevron.down")
                .imageScale(.small)
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
        }
        .foregroundStyle(Color.primary)
        .font(.subheadline)
        .chipBackground()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(count.map(historyChipSpoken) ?? "History"))
    }
}

/// What the chip opens.
struct ItemHistoryPopover: View {
    /// Nil until the first read lands.
    let rows: [HistoryRow]?
    /// The last read failed.
    let failed: Bool
    let timeFormat: TimeFormat

    @State private var all = false
    /// The bead whose day is named over the strip.
    @State private var picked: Int? = nil

    private var zone: String { TimeZone.current.identifier }

    var body: some View {
        let now = Date()
        let days = historyDays(rows ?? [], now: now, timeZone: zone)
        let today = toDateStr(now, timeZone: zone) ?? DayString("2000-01-01")!
        let strip = historyStrip(days, today: today)
        let edits = editCount(days)
        let shown = all ? days : happenedOnly(days)
        if rows == nil {
            // Before the first read lands: the title and a spinner, or what
            // went wrong.
            VStack(alignment: .leading, spacing: 12) {
                Text("History")
                    .font(.subheadline.weight(.semibold))
                HStack(spacing: 8) {
                    if !failed { ProgressView().controlSize(.small) }
                    Text(emptyWords)
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 20)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(width: 312)
            .presentationCompactAdaptation(.popover)
        } else {
        ScrollViewReader { proxy in
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 12) {
                    Text("History")
                        .font(.subheadline.weight(.semibold))
                    stripView(strip) { date in
                        // A day with only your own edits is hidden until
                        // "Show all edits".
                        if !shown.contains(where: { $0.key == date.description }) { all = true }
                        DispatchQueue.main.async {
                            withAnimation(.snappy) { proxy.scrollTo(date.description, anchor: .top) }
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                Divider()
                // Short, the list sits at its own height; long, it scrolls
                // between the pinned strip and the pinned foot.
                ViewThatFits(in: .vertical) {
                    list(shown)
                    ScrollView { list(shown) }
                }
                if edits > 0 {
                    Divider()
                    Button {
                        withAnimation(.snappy) { all.toggle() }
                    } label: {
                        HStack {
                            Text(all ? "Hide your edits" : "Show all edits")
                            Spacer()
                            Text("\(edits)").monospacedDigit()
                        }
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(all ? .isSelected : [])
                }
            }
        }
        .frame(width: 312)
        .frame(maxHeight: 460)
        .presentationCompactAdaptation(.popover)
        }
    }

    /// The days, newest first, each its label and rows.
    @ViewBuilder
    private func list(_ shown: [HistoryDay]) -> some View {
        if shown.isEmpty {
            Text(emptyWords)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
        } else {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(shown) { day in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(day.label)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                            .padding(.bottom, 4)
                        ForEach(day.rows) { row in
                            HistoryRowView(row: row, time: timeWords(row.at))
                        }
                    }
                    .id(day.key)
                }
            }
            .padding(14)
        }
    }

    /// What the list says with nothing to show.
    private var emptyWords: String {
        guard let rows else { return failed ? "Couldn't load the history." : "Loading history…" }
        return rows.isEmpty ? "Nothing recorded yet." : "Only your own small edits so far."
    }

    /// "6:34 pm", the row's time on the phone's clock.
    private func timeWords(_ at: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: at)
        return formatClock((c.hour ?? 0) * 60 + (c.minute ?? 0), timeFormat: timeFormat)
    }

    /// The beads, the named day over the one tapped, and the date marks.
    private func stripView(_ strip: [StripDay], onPick: @escaping (DayString) -> Void) -> some View {
        let last = strip.count - 1
        let mid = last / 2
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(picked.map { beadWords(strip[$0], isToday: $0 == last) } ?? "Last 2 weeks")
                    .contentTransition(.opacity)
                Spacer()
                Text(stripTotalWords(strip)).monospacedDigit()
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            HStack(spacing: 0) {
                ForEach(Array(strip.enumerated()), id: \.offset) { index, day in
                    Button {
                        picked = index
                        if day.count > 0 { onPick(day.date) }
                    } label: {
                        BeadView(level: beadLevel(day.count), today: index == last, picked: picked == index)
                            .frame(maxWidth: .infinity, minHeight: 24)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text(beadWords(day, isToday: index == last)))
                }
            }
            HStack {
                Text(shortDayWords(strip[0].date))
                Spacer()
                Text(shortDayWords(strip[mid].date))
                Spacer()
                Text("Today")
            }
            .font(.caption2.monospaced())
            .foregroundStyle(.secondary)
            .accessibilityHidden(true)
        }
    }
}

/// One day's bead: darker the more happened, today ringed, the tapped one
/// ringed in full ink.
private struct BeadView: View {
    let level: Int
    let today: Bool
    let picked: Bool

    @ScaledMetric(relativeTo: .caption) private var side: CGFloat = 9

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 2.5, style: .continuous)
        shape
            .fill(fill)
            .frame(width: side, height: side)
            .overlay {
                if today || picked {
                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                        .strokeBorder(Color.primary.opacity(picked ? 1 : 0.45), lineWidth: 1)
                        .padding(-3)
                }
            }
    }

    private var fill: Color {
        switch level {
        case 0: return Color(.quaternarySystemFill)
        case 1: return Color.primary.opacity(0.25)
        case 2: return Color.primary.opacity(0.45)
        default: return Color.primary.opacity(0.75)
        }
    }
}

/// One row: its tile, the sentence, who did it when it wasn't you, the time.
private struct HistoryRowView: View {
    let row: HistoryRow
    let time: String

    /// The aurora's teal end (oklch(0.84 0.12 190), the web's --ask-icon-pair).
    private static let teal = Color(red: 0.33, green: 0.85, blue: 0.81)

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            let tile = RoundedRectangle(cornerRadius: 6, style: .continuous)
            Image(systemName: Self.symbol(row.icon))
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
                .frame(width: 22, height: 22)
                .background(tile.fill(Color(.tertiarySystemFill)))
                .overlay {
                    if row.notYou {
                        tile.strokeBorder(
                            LinearGradient(colors: [Color.accentColor, Self.teal],
                                           startPoint: .bottomLeading, endPoint: .topTrailing),
                            lineWidth: 1.25)
                    }
                }
            VStack(alignment: .leading, spacing: 1) {
                Text(row.text)
                    .font(.footnote)
                    .foregroundStyle(.primary)
                    .fixedSize(horizontal: false, vertical: true)
                if let by = row.by {
                    Text(by)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 4)
            Text(time)
                .font(.caption2)
                .monospacedDigit()
                .foregroundStyle(.secondary)
                .padding(.top, 2)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    /// The web's lucide icons, in SF Symbols.
    static func symbol(_ icon: HistoryIcon) -> String {
        switch icon {
        case .added: return "plus"
        case .deleted: return "trash"
        case .done: return "checkmark"
        case .reopened: return "arrow.counterclockwise"
        case .letGo: return "nosign"
        case .paused: return "pause"
        case .resumed: return "play"
        case .moved: return "arrow.uturn.right"
        case .braindump: return "arrow.left.to.line"
        case .handed: return "paperplane"
        case .agent: return "waveform.path.ecg"
        case .said: return "message"
        case .edit: return "pencil"
        }
    }
}
