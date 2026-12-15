import DsulCore
import SwiftUI

/// (Calm Today) The day's foot, after the web's skipped-shelf.tsx: a hairline,
/// then "Skipped" and its chips, then "Paused" and its chips, each line
/// wrapping. A chip is compact (27pt, 13pt words at the default text size,
/// both following the phone's Text Size): the title opens the item
/// (or a paused routine's or season's page), a small key on its right unskips
/// or resumes. The key is always shown, so the phone needs no hover. Neutral
/// inks only: lime is never spent on a decision already made.
///
/// To VoiceOver each chip is one element, "Call the bank, skipped", that opens
/// it, with the key as a named action ("Unskip", "Resume").
struct DayShelfView: View {
    var shelf: DayShelf
    var day: DayString

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if !shelf.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if !shelf.skipped.isEmpty {
                    line(DayShelf.skippedLabel, chips: shelf.skipped, mark: "forward.end")
                }
                if !shelf.paused.isEmpty {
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
                    Image(systemName: chip.keyWord == DayShelf.unskipWord ? "arrow.uturn.backward" : "play.fill")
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
        .accessibilityLabel(Text("\(chip.title), \(spokenState)"))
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
