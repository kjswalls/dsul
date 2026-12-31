import DsulCore
import SwiftUI

/// A blank chat's page (Kirby, 2026-12-31; web components/ai/ask/ask-blank.tsx):
/// the app icon's band of tiles in the aurora, "Morning, Kirby" under it, and
/// nothing else. The suggestions and the field are the foot's.
struct AskBlank: View {
    var greeting: String

    /// Where the tiles and the greeting start, from the screen's top edge:
    /// the web's own offsets under its header line, which ends at 100.
    private static let tilesTop: CGFloat = 54
    private static let greetingTop: CGFloat = 362

    var body: some View {
        Text(greeting)
            .font(.system(.title, design: .serif))
            .multilineTextAlignment(.center)
            .accessibilityAddTraits(.isHeader)
            .padding(.top, Self.greetingTop)
            .frame(maxWidth: .infinity)
            .background(alignment: .top) {
                AskTilesView()
                    .frame(width: AskTiles.width, height: AskTiles.height)
                    .offset(y: Self.tilesTop)
            }
    }
}

/// The tiles, drawn still. Each is a solid mix of its colour with the page,
/// never a lime at half opacity.
private struct AskTilesView: View {
    @Environment(\.colorScheme) private var colorScheme

    /// The accent's aurora partner (web `--ask-icon-pair`, Paper and Night).
    private var pair: Color {
        colorScheme == .dark
            ? Color(red: 88 / 255, green: 227 / 255, blue: 220 / 255)
            : Color(red: 40 / 255, green: 159 / 255, blue: 159 / 255)
    }

    var body: some View {
        let far = pair
        Canvas { gc, _ in
            for tile in AskTiles.phone {
                let rect = CGRect(x: tile.x, y: tile.y, width: tile.size, height: tile.size)
                let colour = Color.accentColor.mix(with: far, by: tile.t)
                gc.fill(Path(roundedRect: rect, cornerRadius: tile.size * 0.26, style: .continuous),
                        with: .color(ShellColors.paper.mix(with: colour, by: tile.strength)))
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Two things to say, over Ask's field on a blank chat (web opener-chips.tsx):
/// quiet words on the left, starting where a tucked notice does. A tap sends.
struct AskOpenerChips: View {
    @Environment(SamplePlanner.self) private var planner
    var onPick: (ChatOpener) -> Void

    var body: some View {
        TimelineView(.everyMinute) { context in
            ChipFlow(spacing: 2) {
                ForEach(planner.askOpeners(now: context.date)) { opener in
                    Button {
                        onPick(opener)
                    } label: {
                        Text(opener.label)
                            .font(.system(size: size, weight: .medium))
                            .foregroundStyle(Color.secondary)
                            .lineLimit(1)
                            .padding(.horizontal, 8)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(PressScaleStyle(scale: 0.97))
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 8)
        // The 44pt to hit reaches into the gap over the field.
        .padding(.bottom, -10)
    }

    /// The tucked notice's text size.
    @ScaledMetric(relativeTo: .footnote) private var size: CGFloat = 12.5
}

extension SamplePlanner {
    /// The minutes past midnight on the user's clock.
    func minutesNow(_ now: Date) -> Int {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZoneID) ?? .current
        let parts = calendar.dateComponents([.hour, .minute], from: now)
        return (parts.hour ?? 12) * 60 + (parts.minute ?? 0)
    }

    /// Ask's suggestions for today at this hour (DsulCore `AskOpeners`).
    func askOpeners(now: Date) -> [ChatOpener] {
        let inactive = inactiveItemIdsOn(items: items, date: today, timeZone: timeZoneID, routines: routines,
                                         seasons: seasons, away: awayPeriods)
        return AskOpeners.build(items: items, today: today, inactiveIds: inactive, minutes: minutesNow(now))
    }
}
