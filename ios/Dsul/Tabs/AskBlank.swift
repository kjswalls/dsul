import DsulCore
import SwiftUI

/// A blank chat's page (Kirby, 2026-12-31; web components/ai/ask/ask-blank.tsx):
/// the app icon's band of tiles in the aurora, moving slowly, "Morning, Kirby" under it, and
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

/// The tiles (web components/ai/ask/ask-tiles.tsx, DsulCore `AskTiles`): a slow
/// swell up the band, and one ripple each time Ask opens. Still under Reduce
/// Motion and in Low Power Mode, and stopped while Ask isn't on screen. Each is
/// a solid mix of its colour with the page, never a lime at half opacity.
private struct AskTilesView: View {
    @Environment(\.self) private var environment
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.pageShowing) private var showing
    @State private var lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
    /// When Ask last opened: the ripple starts here.
    @State private var opened = Date()

    /// The accent's aurora partner (web `--ask-icon-pair`, Paper and Night).
    private var pair: Color {
        colorScheme == .dark
            ? Color(red: 88 / 255, green: 227 / 255, blue: 220 / 255)
            : Color(red: 40 / 255, green: 159 / 255, blue: 159 / 255)
    }

    var body: some View {
        let still = reduceMotion || lowPower
        let paused = still || !showing || scenePhase == .background
        let shades = self.shades
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: paused)) { context in
            let time: Double = still ? 0 : max(0, context.date.timeIntervalSince(opened))
            Canvas { gc, _ in
                Self.draw(in: &gc, time: time, still: still, shades: shades)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onAppear { opened = Date() }
        .onChange(of: showing) { _, now in
            if now { opened = Date() }
        }
        .onReceive(NotificationCenter.default.publisher(for: .NSProcessInfoPowerStateDidChange)
            .receive(on: DispatchQueue.main)) { _ in
            lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
        }
    }

    private static func draw(in gc: inout GraphicsContext, time: Double, still: Bool, shades: [Int: [Color]]) {
        for tile in still ? AskTiles.rest : AskTiles.phone {
            guard let face = AskTiles.face(tile.weight(at: time)), let column = shades[tile.col] else { continue }
            let half = face.size / 2
            let rect = CGRect(x: tile.cx - half, y: tile.cy - half, width: face.size, height: face.size)
            let step = Int((face.strength * Double(AskTiles.shadeSteps)).rounded())
            gc.fill(Path(roundedRect: rect, cornerRadius: face.size * 0.26, style: .continuous),
                    with: .color(column[step]))
        }
    }

    /// Every shade of every column, mixed once per look rather than per frame.
    private var shades: [Int: [Color]] {
        let near = colour(.accentColor)
        let far = colour(pair)
        let ground = colour(ShellColors.paper)
        var made: [Int: [Color]] = [:]
        for tile in AskTiles.phone where made[tile.col] == nil {
            made[tile.col] = AskTiles.shades(near: near, far: far, ground: ground, t: tile.t).map {
                Color(.sRGB, red: $0.red, green: $0.green, blue: $0.blue)
            }
        }
        return made
    }

    private func colour(_ color: Color) -> AskTileColour {
        let resolved = color.resolve(in: environment)
        return AskTileColour(red: Double(resolved.red), green: Double(resolved.green), blue: Double(resolved.blue))
    }
}

extension EnvironmentValues {
    /// Whether the page is the tab in front. The shell keeps every opened tab
    /// built, so a page that moves asks before it spends a frame.
    @Entry var pageShowing: Bool = true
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
