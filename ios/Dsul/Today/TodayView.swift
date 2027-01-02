import DsulCore
import SwiftUI

/// Today: one day, or its week, in three layouts, List, Buckets and Schedule,
/// inside the phone shell's top (mock #d-r15, K5): the Organize key at the
/// top left (Kirby's pick R2, 2026-12-21; Braindump is a tab now), the avatar key at the top right, the title between, on a
/// frost band. The title is one frosted key, the day ("Today  Sat, Dec 12 ⌄")
/// or the week ("Dec 6 to 12  Week ⌄"), with no layout word (E2, Kirby
/// 2026-12-26); a tap opens the title menu (`TitleMenu`) as a raised card
/// over the layout with the week strip, Day or Week, the layouts and the
/// month, and a second tap, or one outside it, folds it. A swipe across the title moves a day
/// (a week in Week). Week draws List alone on the phone (Week Buckets is
/// computer only, Schedule has no week form yet), so a stored Week draws Day
/// on those (W17). The planner's banner ("Signed in as …", a write that
/// didn't save) shows over the top for a few seconds.
struct TodayView: View {
    /// (Mobile overhaul phase 4) Today's page stack, RootView's: an item or
    /// container opened from a row, a fold or a peek is pushed here as a full
    /// page (`OrganizeDestination`), and pages stack on it.
    @Binding var path: [OrganizeRoute]
    @Environment(SamplePlanner.self) private var planner
    @AppStorage(TodayLayout.storageKey) private var layout: TodayLayout = .list
    /// Day or Week, device-local, never the web's `default_view`.
    @AppStorage(TodayScope.storageKey) private var scope: TodayScope = .day
    @State private var showProbe = false
    /// The title menu is open (E2).
    @State private var menuOpen = false
    /// Display's sheet is up.
    @State private var showsDisplay = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.openOrganize) private var openOrganizePage

    /// What Today draws: the stored scope where the layout has a week form,
    /// else Day. The title and the content read this one value.
    private var effectiveScope: TodayScope { layout.effectiveScope(scope) }

    var body: some View {
        NavigationStack(path: $path) {
            TimelineView(.everyMinute) { context in
                content(nowMin: planner.minuteOfDay(context.date))
                    .modifier(DayGlide(place: DayGlide.Place(
                        scope: effectiveScope,
                        day: effectiveScope == .week
                            ? weekStartOf(planner.selectedDay, planner.settings.weekStartDay)
                            : planner.selectedDay)))
                    // What Display has set, as chips under the top line
                    // (phone web's C1), on every layout; nothing while
                    // nothing is set. Outside the glide, as the title is: a new
                    // day moves the rows, not what sits over them.
                    .safeAreaBar(edge: .top) {
                        DisplayChips(fades: layout != .buckets, open: openDisplay)
                    }
            }
            .navigationDestination(for: OrganizeRoute.self) { route in
                OrganizeDestination(route: route, path: $path)
            }
            // E2's card (Kirby, 2026-12-26): the title menu opens over the
            // layout as a raised card behind the keys and the title, and a
            // tap outside it folds it; nothing under it moves.
            .overlay(alignment: .top) {
                if menuOpen {
                    ZStack(alignment: .top) {
                        Color.clear
                            .contentShape(Rectangle())
                            .ignoresSafeArea()
                            .onTapGesture { withAnimation(.snappy) { menuOpen = false } }
                            .accessibilityHidden(true)
                        TitleMenu(layout: $layout, scope: $scope) {
                            withAnimation(.snappy) { menuOpen = false }
                        }
                    }
                    .keepsSideSwipe()
                    // Reduce Motion: it fades in place, never grows.
                    .transition(reduceMotion ? .opacity
                                : .opacity.combined(with: .scale(scale: 0.97, anchor: .top)))
                }
            }
            .sheet(isPresented: $showsDisplay) {
                DisplaySheet(layout: layout)
            }
            .onAppear { planner.restoreDisplay() }
            // The banner over the top ("Signed in as …", a write that didn't
            // save), as on Organize.
            .plannerBanner()
            // Buckets draws its own frost, behind the title and its tabs.
            // The open card is the keys' face, so the band steps aside for it
            // (and, below, the keys drop their frost).
            // Round 9 (Kirby's L3 + D4s, 2026-12-28): one line like a
            // phone's own top bar. The date on the left as a small calendar
            // tile and the weekday, Display, Organize and the avatar as bare
            // icons on the right (Display came over 2026-12-28).
            // Chips bring the fade with them, down to their own foot.
            .shellTopChrome(band: menuOpen || layout == .buckets || planner.display.activeCount > 0 ? .none : .clear, line: true) {
                EmptyView()
            } title: {
                HStack(spacing: 0) {
                    TodayTitle(layout: $layout, scope: $scope, effectiveScope: effectiveScope,
                               menuOpen: $menuOpen)
                    // The trip's palm and its card (web's DayMessages key).
                    AwayKey()
                }
            } trailing: {
                HStack(spacing: 0) {
                    DisplayKey(isLit: planner.display.activeCount > 0, action: openDisplay)
                    OrganizeKey(action: openOrganize)
                    AvatarMenu(asKey: true) {
                        // The drag spike's switches. "Load 40 blocks" is
                        // sample only: its blocks exist nowhere on the server.
                        Section("Drag spike") {
                            Toggle(isOn: $showProbe) {
                                Label("Drag probe", systemImage: "waveform.path.ecg")
                            }
                            if !planner.isLive {
                                Button("Load 40 blocks", systemImage: "square.stack") {
                                    layout = .schedule
                                    planner.stress()
                                }
                            }
                        }
                    }
                }
                // Round 9: bare icons. Set here, on the line alone, so a
                // page pushed over Today keeps its own keys.
                .environment(\.keysBare, true)
            }
            .environment(\.keysOnCard, menuOpen)
        }
    }

    @ViewBuilder
    private func content(nowMin: Int) -> some View {
        switch (layout, effectiveScope) {
        case (.list, .day):
            ListLayout(nowMin: nowMin)
        case (.list, .week):
            WeekList(nowMin: nowMin, openDay: { openDay($0) })
        case (.buckets, _):
            BucketsLayout(nowMin: nowMin)
        case (.schedule, _):
            ScheduleView(showProbe: showProbe, nowMin: nowMin)
        }
    }

    /// The Organize key: Organize slides in over Today; the title menu folds.
    private func openOrganize() {
        withAnimation(.snappy(duration: 0.3)) { menuOpen = false }
        openOrganizePage()
    }

    /// The Display key or a chip: the title menu folds, then the sheet.
    private func openDisplay() {
        withAnimation(.snappy(duration: 0.3)) { menuOpen = false }
        showsDisplay = true
    }

    /// A week day's heading: that day in Day, on the same layout (W7).
    private func openDay(_ day: DayString) {
        withAnimation(.snappy) {
            planner.select(day)
            scope = .day
        }
    }
}

/// The day (or week) step (phone web's `.animate-slide-in-from-*`): the new
/// day comes in 14pt from the side it lies on over 0.26s, up from 15% in the
/// first 0.18s, and its rows are simply there, never shuffled in from the old
/// day's. That fade is CLAUDE.md's third exception to the lime rule, for the
/// step only. Under Reduce Motion the day just changes.
private struct DayGlide: ViewModifier {
    struct Place: Equatable {
        var scope: TodayScope
        var day: DayString
    }

    private struct Frame {
        var x: CGFloat = 0
        var opacity: Double = 1
    }

    let place: Place

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var steps = 0
    /// 1 when the new day lies to the right (later), -1 to the left.
    @State private var side: CGFloat = 1

    func body(content: Content) -> some View {
        content
            .transaction(value: place) { $0.animation = nil }
            .keyframeAnimator(initialValue: Frame(), trigger: steps) { view, frame in
                view
                    .offset(x: frame.x)
                    .opacity(frame.opacity)
            } keyframes: { _ in
                KeyframeTrack(\.x) {
                    MoveKeyframe(14 * side)
                    LinearKeyframe(0, duration: 0.26, timingCurve: .easeOut)
                }
                KeyframeTrack(\.opacity) {
                    MoveKeyframe(0.15)
                    LinearKeyframe(1, duration: 0.18, timingCurve: .easeOut)
                }
            }
            .onChange(of: place) { old, new in
                guard !reduceMotion, old.scope == new.scope else { return }
                side = new.day > old.day ? 1 : -1
                steps += 1
            }
    }
}

/// E2's title (Kirby, 2026-12-26) in G4's dress (2026-12-27): bare words
/// centred between the keys, no key behind them, "Today" then "Sat, Dec 26" muted, then ⌄; in Week,
/// "Dec 6 to 12" then "Week". No layout word: the layout shows itself. The
/// key opens and folds the title menu, its chevron turning up while open; a
/// swipe across moves a day, or a week in Week. Back to today lives in the
/// menu (phone web's). To VoiceOver it is one element: the title, the layout
/// as its value, swipe up or down to change the layout, and Show week / Show
/// day as actions.
private struct TodayTitle: View {
    @Binding var layout: TodayLayout
    @Binding var scope: TodayScope
    /// The scope Today draws (`effectiveScope`), never the stored one.
    var effectiveScope: TodayScope
    @Binding var menuOpen: Bool

    @Environment(SamplePlanner.self) private var planner
    /// Counts the title's swipes, for their haptic alone (not midnight's move).
    @State private var swipes = 0

    var body: some View {
        Button {
            withAnimation(.snappy) { menuOpen.toggle() }
        } label: {
            // D4s (round 9): a small calendar tile (today's carries the
            // lime square), the short weekday or "Week", and the chevron on
            // a small frosted square.
            HStack(spacing: 6) {
                CalendarTile(day: tileDay.day, isToday: tileIsToday)
                if let saved = planner.savedHere {
                    // Changes that wait take the word's place: the words,
                    // then the sign.
                    Text(saved.text)
                        .font(.footnote)
                        .foregroundStyle(Color.secondary)
                        .contentTransition(.opacity)
                    Image(systemName: saved.symbol)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Color.secondary)
                } else {
                    Text(word)
                        .font(.subheadline)
                        .foregroundStyle(Color.primary)
                    FrostChevron(up: menuOpen)
                }
            }
            .lineLimit(1)
            .animation(.default, value: planner.savedHere)
            .padding(.horizontal, 6)
            .frame(minHeight: ShellMetrics.keySize, maxHeight: ShellMetrics.keySize)
            .contentShape(RoundedRectangle(cornerRadius: ShellMetrics.keyCorner, style: .continuous))
        }
        // G4: bare words, a soft plate only while pressed.
        .buttonStyle(TitlePressStyle())
        // High priority, so a swipe never also toggles the menu.
        .highPriorityGesture(DragGesture(minimumDistance: 24).onEnded { value in
            let dx = value.translation.width
            guard abs(dx) > 44, abs(dx) > abs(value.translation.height) else { return }
            move(by: dx < 0 ? 1 : -1)
        })
        .keepsSideSwipe()
        .sensoryFeedback(.selection, trigger: swipes)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(planner.savedHere.map { spokenTitle + ", " + $0.text } ?? spokenTitle))
        .accessibilityValue(Text(layout.spokenValue(scope)))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint(menuOpen ? "Folds the days and layouts" : "Shows the days and layouts")
        .accessibilityAction {
            withAnimation(.snappy) { menuOpen.toggle() }
        }
        .accessibilityActions {
            if layout.hasWeek && effectiveScope == .day {
                Button(TodayScope.week.showActionName) { show(.week) }
            }
            if effectiveScope == .week {
                Button(TodayScope.day.showActionName) { show(.day) }
            }
        }
        .accessibilityAdjustableAction { direction in
            let shown = TodayLayout.shown(in: effectiveScope)
            let i = shown.firstIndex(of: layout) ?? 0
            switch direction {
            case .increment:
                layout = shown[(i + 1) % shown.count]
            case .decrement:
                layout = shown[(i + shown.count - 1) % shown.count]
            @unknown default:
                break
            }
        }

}

    private func show(_ option: TodayScope) {
        withAnimation(.snappy) {
            scope = option
            if option == .week && !layout.hasWeek { layout = .list }
        }
    }

    /// A day, or a week in Week (the mock's swipe on the title).
    private func move(by steps: Int) {
        swipes += 1
        withAnimation(.snappy) {
            planner.shiftDay(by: effectiveScope == .week ? steps * 7 : steps)
        }
    }

    /// The tile's day: the day on screen, or in Week the week's first.
    private var tileDay: DayString { effectiveScope == .week ? weekStart : planner.selectedDay }

    /// The lime square: today on screen, or in Week a week that holds it.
    private var tileIsToday: Bool {
        effectiveScope == .week ? planner.isOnTodaysWeek : planner.isOnToday
    }

    /// The word beside the tile: "Mon", or "Week".
    private var word: String {
        effectiveScope == .week ? TodayScope.week.title : PlannerFormat.weekdayShort(planner.selectedDay)
    }

    /// The selected day's week's first day, by the user's Week starts on.
    private var weekStart: DayString {
        return weekStartOf(planner.selectedDay, planner.settings.weekStartDay)
    }

    private var title: String {
        switch effectiveScope {
        case .day:
            return PlannerFormat.headTitle(selected: planner.selectedDay, today: planner.today)
        case .week:
            return PlannerFormat.weekRangeTitle(start: weekStart, today: planner.today)
        }
    }

    /// The muted words after the title: "Tue, Sep 29" (or "Sep 29" after a
    /// weekday), or "Week".
    private var dateLine: String {
        switch effectiveScope {
        case .day:
            return PlannerFormat.headSubtitle(selected: planner.selectedDay, today: planner.today)
        case .week:
            return TodayScope.week.title
        }
    }

    /// The title as VoiceOver says it: "Today, Tue, Sep 29", or "Thursday,
    /// October 1" off the relative days; in Week, "This week, October 19 to
    /// 25". The layout is the element's value.
    private var spokenTitle: String {
        switch effectiveScope {
        case .day:
            return title == PlannerFormat.weekdayName(planner.selectedDay)
                ? PlannerFormat.spokenHeading(planner.selectedDay, isToday: false)
                : title + ", " + PlannerFormat.shortDate(planner.selectedDay)
        case .week:
            return PlannerFormat.weekTitle(start: weekStart, today: planner.today,
                                           weekStart: planner.settings.weekStartDay)
                + ", " + PlannerFormat.spokenWeekRange(start: weekStart, today: planner.today)
        }
    }
}

/// G4's title press: a soft plate behind the words while held, and the
/// shell's small press scale.
private struct TitlePressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background {
                RoundedRectangle(cornerRadius: ShellMetrics.keyCorner, style: .continuous)
                    .fill(Color.primary.opacity(configuration.isPressed ? 0.07 : 0))
            }
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
}

/// The Organize key (Kirby's pick R2, 2026-12-21): Organize's four tiles,
/// opening Organize as a page. A bare icon on the line since round 9.
private struct OrganizeKey: View {
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            FrostKeyLabel {
                Image(systemName: "square.grid.2x2")
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(Color.primary)
            }
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .accessibilityShowsLargeContentViewer {
            Label("Organize", systemImage: "square.grid.2x2")
        }
        .accessibilityLabel("Organize")
        .accessibilityHint("Opens your projects, routines and goals")
    }
}

/// D4s's date icon (round 9, Kirby's pick 2026-12-28; web's CalendarTile):
/// a tiny calendar page at the bar icons' size, a solid band across the top
/// and the day's number under it, as the system's own calendar symbol draws
/// it at this size. On today a lime square sits on its corner, as in the
/// dsul wordmark, at full strength.
private struct CalendarTile: View {
    var day: Int
    var isToday: Bool

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 4.5, style: .continuous)
        VStack(spacing: 1.5) {
            UnevenRoundedRectangle(topLeadingRadius: 4.5, topTrailingRadius: 4.5, style: .continuous)
                .fill(Color.primary)
                .frame(height: 4.5)
            Text("\(day)")
                .font(.system(size: 8.5, weight: .bold))
                .monospacedDigit()
                .tracking(-0.3)
                .foregroundStyle(Color.primary)
                .fixedSize()
            Spacer(minLength: 0)
        }
        .frame(width: 18, height: 18)
        .overlay { shape.strokeBorder(Color.primary, lineWidth: 1.5) }
        .overlay(alignment: .bottomTrailing) {
            if isToday {
                RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                    .fill(Color.accentColor)
                    .frame(width: 5, height: 5)
                    .padding(1.5)
                    .background(RoundedRectangle(cornerRadius: 2.5).fill(ShellColors.paper))
                    .offset(x: 3.5, y: 3.5)
            }
        }
        .accessibilityHidden(true)
    }
}

/// The title's chevron on a small frosted square (round 9): what says the
/// short date opens the menu.
private struct FrostChevron: View {
    var up: Bool
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 5, style: .continuous)
        Image(systemName: "chevron.down")
            .font(.system(size: 8, weight: .bold))
            .foregroundStyle(Color.secondary)
            .rotationEffect(.degrees(up ? 180 : 0))
            .frame(width: 16, height: 16)
            .background {
                ZStack {
                    shape.fill(.ultraThinMaterial)
                    shape.fill(ShellColors.key.opacity(0.3))
                    shape.strokeBorder(Color.primary.opacity(0.14), lineWidth: 0.5)
                    shape.strokeBorder(LinearGradient(colors: [.white.opacity(scheme == .dark ? 0.28 : 0.95), .clear],
                                                      startPoint: .top, endPoint: .center),
                                       lineWidth: 1)
                }
                .shadow(color: .black.opacity(0.10), radius: 3, y: 2)
            }
            .accessibilityHidden(true)
    }
}
