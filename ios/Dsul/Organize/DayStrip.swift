import DsulCore
import SwiftUI

/// "Last 14 days" (design §6.3): fourteen cells, oldest on the left and today
/// on the right, then the legend. What each cell is comes from the model
/// (`DayStrip`, ContainerPageModel.swift); this draws it.
///
/// - A past day with something done is a full-strength lime cell, whatever
///   share of the day that was. A day is never drawn as a fraction.
/// - A past day with only unrecorded occurrences is a neutral wash, never a
///   faded lime, and never "missed".
/// - A skipped day, or one with nothing on, is an empty outline.
/// - Today fills from the bottom, done over done and still due, at full
///   strength, inside a 1.5pt `.primary` outline. A tick raises it.
///
/// Lime is a mark here, never text: the legend's words are `.secondary`. No
/// cell sits inside anything faded. To VoiceOver the strip is fourteen
/// elements, one per day ("Oct 12, 2 done", "Today, 2 of 3 done"); the legend
/// says nothing the cells don't, so it is hidden.
struct DayStripView: View {
    let strip: DayStrip

    @ScaledMetric(relativeTo: .body) private var cellHeight: CGFloat = 22
    @ScaledMetric(relativeTo: .footnote) private var swatch: CGFloat = 9

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 3) {
                ForEach(strip.cells) { cell in
                    DayStripCell(mark: cell.mark, height: cellHeight)
                        .frame(maxWidth: .infinity)
                        .frame(height: cellHeight)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(Text(cell.spokenLabel))
                }
            }
            // On one line while it fits; at the largest sizes the three
            // parts stack, and the cells keep their columns.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    Text(strip.firstLabel)
                    Spacer(minLength: 8)
                    key
                    Spacer(minLength: 8)
                    Text(ContainerPageModel.legendToday)
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text(strip.firstLabel)
                    key
                    Text(ContainerPageModel.legendToday)
                }
            }
            .font(.footnote)
            .foregroundStyle(Color.secondary)
            .accessibilityHidden(true)
        }
        .padding(.vertical, 6)
    }

    /// "Done · Nothing recorded", each word after its swatch. The swatches
    /// are the cells' own fills; the words stay gray.
    private var key: some View {
        HStack(spacing: 5) {
            RoundedRectangle(cornerRadius: 2, style: .continuous)
                .fill(Color.accentColor)
                .frame(width: swatch, height: swatch)
            Text(ContainerPageModel.legendDone)
            Text(verbatim: "\u{00B7}")
            RoundedRectangle(cornerRadius: 2, style: .continuous)
                .fill(Color(.tertiarySystemFill))
                .frame(width: swatch, height: swatch)
            Text(ContainerPageModel.legendNothingRecorded)
        }
    }
}

/// One day's cell, drawn from its mark.
private struct DayStripCell: View {
    let mark: DayStrip.Cell.Mark
    /// The cell's height, which today's fill takes its share of.
    let height: CGFloat

    private let shape = RoundedRectangle(cornerRadius: 4, style: .continuous)

    var body: some View {
        switch mark {
        case .done:
            shape.fill(Color.accentColor)
        case .nothingRecorded:
            shape.fill(Color(.tertiarySystemFill))
        case .skipped, .nothingOn:
            shape.strokeBorder(Color(.separator), lineWidth: 1)
        case .today(let done, let of):
            // A height from the bottom, so a tick raises the fill. Never a
            // scale: nothing done is a zero scale, a singular transform that
            // Core Animation drops. The fill is the lime at full strength,
            // never an opacity.
            let fraction = of > 0 ? CGFloat(done) / CGFloat(of) : 0
            Rectangle()
                .fill(Color.accentColor)
                .frame(height: height * fraction)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                .clipShape(shape)
                .overlay {
                    shape.strokeBorder(Color.primary, lineWidth: 1.5)
                }
                .animation(.snappy, value: fraction)
        }
    }
}

/// (Mobile overhaul R2-2, mock #d-r18) A routine's "Last 4 weeks": 28 small
/// squares in one row at the page's foot, oldest on the left and today on the
/// right, 3pt apart with 2pt corners, as the mock draws them. Two looks only,
/// the mock's: a day the routine was done is a full-strength lime square,
/// every other day the neutral wash, never a faded lime and never "missed".
/// Today, not done yet, is a ring rather than the mock's faded square, as on
/// the web. The cells' marks are the strip's own (`DayStrip`,
/// ContainerPageModel.swift); this only draws them.
///
/// To VoiceOver the strip is one element, "Last 4 weeks", whose value counts
/// the days every habit was done ("Every habit done on 13 of 28 days"): 28 stops would
/// be a long walk for one line of colour.
struct FourWeekStripView: View {
    let strip: DayStrip

    var body: some View {
        HStack(spacing: 3) {
            ForEach(strip.cells) { cell in
                FourWeekCell(cell: cell)
                    .aspectRatio(1, contentMode: .fit)
                    .frame(maxWidth: .infinity)
            }
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(ContainerPageModel.routineStripTitle))
        .accessibilityValue(Text(Self.spokenValue(strip)))
    }

    /// The web's words (lib/routine-weeks.ts `routineStripSummary`, PR 801).
    static func spokenValue(_ strip: DayStrip) -> String {
        let done = strip.cells.filter(\.everyDone).count
        if done == 0 { return "No day with every habit done yet" }
        return "Every habit done on \(done) of \(strip.cells.count) days"
    }
}

/// One square of the four weeks, the web's states (lib/routine-weeks.ts,
/// PR 801): lime where every habit that day was done (or skipped, with one
/// done); today a ring until then, never a faded lime; a wash for a day
/// with habits not all done or all skipped; a lighter wash for a day with
/// no habit on.
private struct FourWeekCell: View {
    let cell: DayStrip.Cell

    private let shape = RoundedRectangle(cornerRadius: 2, style: .continuous)

    var body: some View {
        if cell.everyDone {
            // Its own fill at full strength, never under an opacity.
            shape.fill(Color.accentColor)
        } else if case .today = cell.mark {
            shape.fill(Color(.tertiarySystemFill))
                .overlay(shape.strokeBorder(Color.primary.opacity(0.35), lineWidth: 1.5))
        } else if case .nothingOn = cell.mark {
            shape.fill(Color(.quaternarySystemFill))
        } else {
            shape.fill(Color(.tertiarySystemFill))
        }
    }
}
