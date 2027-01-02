import DsulCore
import SwiftUI

/// A blank chat's page (Kirby, 2026-12-31; web components/ai/ask/ask-blank.tsx):
/// "Morning, Kirby" under the frosted relay field (`AskGlow`, which AskView
/// draws behind the scroll), the mascot standing over it (Kirby, 2027-01-02),
/// and nothing else. The suggestions and the field are the foot's. While the
/// keyboard is up the greeting and the mascot step out.
struct AskBlank: View {
    var greeting: String
    @Environment(\.pageShowing) private var showing
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var typing = false
    /// Left alone, vin dozes into his power light (round 13; web ask-blank.tsx
    /// `DOZE_MS`), and the next touch wakes him.
    @State private var dozing = false
    @State private var stirs = 0
    private static let doze: Duration = .seconds(120)

    /// Where the greeting starts, from the screen's top edge: the web's own
    /// offset under its header line, which ends at 100.
    private static let greetingTop: CGFloat = 362
    /// Sign-in's own size, and its gap over the greeting.
    private static let mascot: CGFloat = 60
    private static let mascotGap: CGFloat = 18

    var body: some View {
        Text(greeting)
            .font(.system(.title, design: .serif))
            .multilineTextAlignment(.center)
            .accessibilityAddTraits(.isHeader)
            .opacity(typing ? 0 : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: typing)
            .padding(.top, Self.greetingTop)
            .frame(maxWidth: .infinity)
            .overlay(alignment: .top) {
                // By size, never a fade: its light is lime.
                FrostMascot(size: Self.mascot, paused: typing || !showing, mood: dozing ? .asleep : nil)
                    .scaleEffect(typing ? 0.001 : 1)
                    .animation(reduceMotion ? nil : .easeOut(duration: 0.24), value: typing)
                    .padding(.top, Self.greetingTop - Self.mascot - Self.mascotGap)
            }
            .modifier(KeyboardUp(up: $typing, listening: showing))
            .simultaneousGesture(TapGesture().onEnded { stir() })
            .onChange(of: typing) { stir() }
            .onChange(of: showing) { stir() }
            .task(id: stirs) {
                try? await Task.sleep(for: Self.doze)
                if !Task.isCancelled && showing { dozing = true }
            }
    }

    private func stir() {
        dozing = false
        stirs += 1
    }
}

/// The relay field under frosted glass at the top of a blank chat, as on
/// Settings (Kirby, 2027-01-02; web components/ai/ask/ask-glow.tsx): from the
/// screen's top edge, behind the title, and gone by the greeting. Under the
/// keyboard the frost thickens, so it keeps moving at about half strength.
/// It stops while Ask isn't the tab in front.
struct AskGlow: View {
    @Environment(\.pageShowing) private var showing
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var typing = false

    var body: some View {
        RelayGlow(height: 380, ground: ShellColors.paper, frost: typing ? 0.84 : 0.7, paused: !showing)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.3), value: typing)
            .modifier(KeyboardUp(up: $typing, listening: showing))
    }
}

/// Whether the keyboard is up, for a page that is in front when it rises.
private struct KeyboardUp: ViewModifier {
    @Binding var up: Bool
    var listening: Bool

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
                if listening { up = true }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
                up = false
            }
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
