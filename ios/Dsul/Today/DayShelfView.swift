import DsulCore
import SwiftUI

/// (Calm Today) The day's foot, after the web's skipped-shelf.tsx: a hairline,
/// then "Skipped" and its chips, "Moved" and its chips ("Gym → Sat"), then "Paused"
/// and its chips, each line wrapping. A chip is compact (27pt, 13pt words at the default text size,
/// both following the phone's Text Size): the title opens the item
/// (or a paused routine's or season's page), a small key on its right unskips,
/// puts back or resumes. The key is always shown, so the phone needs no hover. Neutral
/// inks only: lime is never spent on a decision already made.
///
/// On the phone both lines start folded into one counted line (Kirby's
/// Folded line, 2026-12-15); a tap opens them and the choice is kept.
///
/// To VoiceOver each chip is one element, "Call the bank, skipped", that opens
/// it, with the key as a named action ("Unskip", "Resume").
struct DayShelfView: View {
    var shelf: DayShelf
    var day: DayString

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Kirby's Folded line (2026-12-15, phone web's `phoneShelfOpen`): the
    /// two lines start folded into "2 skipped · 1 paused ›", a tap opens
    /// them, and the phone remembers which way they were left.
    @AppStorage("dsul.shelfOpen") private var open = false

    private var summary: String {
        [shelf.skipped.isEmpty ? nil : "\(shelf.skipped.count) skipped",
         shelf.moved.isEmpty ? nil : "\(shelf.moved.count) moved",
         shelf.paused.isEmpty ? nil : "\(shelf.paused.count) paused"]
            .compactMap { $0 }
            .joined(separator: " · ")
    }

    var body: some View {
        if !shelf.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Button {
                    withAnimation(reduceMotion ? nil : .snappy) { open.toggle() }
                } label: {
                    HStack(spacing: 4) {
                        Text(summary)
                        Image(systemName: open ? "chevron.down" : "chevron.right")
                            .imageScale(.small)
                    }
                    .font(.caption)
                    .foregroundStyle(Color.secondary)
                    .frame(minHeight: 28)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(Text(open ? "Open" : "Folded"))
                if open && !shelf.skipped.isEmpty {
                    line(DayShelf.skippedLabel, chips: shelf.skipped, mark: "forward.end")
                }
                if open && !shelf.moved.isEmpty {
                    line(DayShelf.movedLabel, chips: shelf.moved, mark: "calendar")
                }
                if open && !shelf.paused.isEmpty {
                    line(DayShelf.pausedLabel, chips: shelf.paused, mark: "moon")
                }
            }
            .padding(.top, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .top) {
                Rectangle()
                    .fill(Color(.separator))
                    .frame(height: 1 / 3)
            }
        }
    }

    private func line(_ label: String, chips: [ShelfChip], mark: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label)
                .font(.caption)
                .foregroundStyle(Color.secondary)
                .frame(minWidth: 50, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
            ChipFlow(spacing: 6, lineSpacing: 6) {
                ForEach(chips) { chip in
                    ShelfChipView(chip: chip, mark: mark, spokenState: label.lowercased(),
                                  onOpen: { planner.openShelfChip(chip, on: day) },
                                  onKey: {
                                      withAnimation(reduceMotion ? nil : .snappy) {
                                          planner.actOnShelfChip(chip, on: day)
                                      }
                                  })
                }
            }
        }
    }
}

/// One chip: title | hairline | key, 27pt tall. The title's hit area and the
/// key's each grow to 44pt tall without moving the chip.
private struct ShelfChipView: View {
    var chip: ShelfChip
    var mark: String
    var spokenState: String
    var onOpen: () -> Void
    var onKey: () -> Void

    @ScaledMetric(relativeTo: .footnote) private var height: CGFloat = 27
    @ScaledMetric(relativeTo: .footnote) private var keyWidth: CGFloat = 26

    var body: some View {
        HStack(spacing: 0) {
            Button(action: onOpen) {
                HStack(spacing: 5) {
                    Image(systemName: mark)
                        .font(.caption2.weight(.semibold))
                        .imageScale(.small)
                        .foregroundStyle(Color.secondary)
                    // .caption is 12pt at the default text size (S1, phone
                    // web's text-xs) and follows the phone's Text Size like
                    // the rows above it do.
                    Text(chip.title)
                        .font(.caption)
                        .foregroundStyle(Color.primary.opacity(0.8))
                        .lineLimit(1)
                    if let went = chip.went {
                        Text("\u{2192} " + went)
                            .font(.caption)
                            .foregroundStyle(Color.secondary)
                            .fixedSize()
                    }
                }
                .padding(.leading, 10)
                .padding(.trailing, chip.canAct ? 8 : 10)
                .frame(height: height)
                .padding(.vertical, 8)
                .contentShape(Rectangle())
                .padding(.vertical, -8)
            }
            .buttonStyle(PressScaleStyle(scale: 0.96))

            if chip.canAct {
                Rectangle()
                    .fill(Color(.separator))
                    .frame(width: 1 / 3, height: height * 0.55)
                Button(action: onKey) {
                    Image(systemName: chip.keyWord == DayShelf.resumeWord ? "play.fill" : "arrow.uturn.backward")
                        .font(.caption2.weight(.bold))
                        .imageScale(.small)
                        .foregroundStyle(Color.secondary)
                        .frame(width: keyWidth, height: height)
                        .padding(.vertical, 8)
                        .padding(.horizontal, 4)
                        .contentShape(Rectangle())
                        .padding(.vertical, -8)
                        .padding(.horizontal, -4)
                }
                .buttonStyle(PressScaleStyle(scale: 0.9))
            }
        }
        .background(Capsule().fill(Color(.tertiarySystemFill)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("\(chip.title), \(spokenState)" + (chip.went.map { " to " + $0 } ?? "")))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Opens details")
        .accessibilityAction { onOpen() }
        .accessibilityActions {
            if chip.canAct {
                Button(chip.keyWord, action: onKey)
            }
        }
    }
}
