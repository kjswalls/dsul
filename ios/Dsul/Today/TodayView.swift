import DsulCore
import SwiftUI

/// Today: one day, or its week, in three layouts, List, Buckets and Schedule,
/// inside the phone shell's top (mock #d-r15, K5): the Organize key at the
/// top left (Kirby's pick R2, 2026-12-21; Braindump is a tab now), the avatar key at the top right, the title between. The title
/// is the day ("Today" over "Sat, Dec 12 · List ⌄") or the week ("Dec 6 to
/// 12" over "Week · List ⌄"); a tap opens the title menu (E2, `TitleMenu`),
/// which grows the header downward with the week strip, Day or Week and the
/// layouts, and a second tap folds it. A swipe across the title moves a day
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
            }
            .navigationDestination(for: OrganizeRoute.self) { route in
                OrganizeDestination(route: route, path: $path)
            }
            // The title menu pushes the layout down rather than covering it.
            .safeAreaInset(edge: .top, spacing: 0) {
                if menuOpen {
                    TitleMenu(layout: $layout, scope: $scope)
                        // Reduce Motion: it fades in place, never slides.
                        .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
                }
            }
            // The banner over the top ("Signed in as …", a write that didn't
            // save), as on Organize.
            .plannerBanner()
            .shellTopChrome {
                OrganizeKey(action: openOrganize)
            } title: {
                TodayTitle(layout: $layout, scope: $scope, effectiveScope: effectiveScope,
                           menuOpen: $menuOpen)
            } trailing: {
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

/// "Today" (or the date) over "Tue, Sep 29 · List ⌄"; in Week, the range,
/// "Dec 6 to 12", over "Week · List ⌄". The two lines are one button that
/// opens and folds the title menu; the chevron turns up while it is open. A
/// swipe across moves a day, or a week in Week. Off today, or in Week off
/// today's week, a Today button beside it jumps back. To VoiceOver it is one
/// element: the title, the layout as its value, swipe up or down to change
/// the layout, and Show week / Show day as actions.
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
        HStack(spacing: 8) {
            Button {
                withAnimation(.snappy) { menuOpen.toggle() }
            } label: {
                VStack(spacing: 1) {
                    Text(title)
                        .font(.headline)
                        .foregroundStyle(Color.primary)
                        .lineLimit(1)
                    HStack(spacing: 3) {
                        // Changes that wait take the date's place: the words,
                        // then the sign.
                        Text(planner.savedHere?.text ?? dateLine + " \u{00B7} " + layout.title)
                            .lineLimit(1)
                            .contentTransition(.opacity)
                        Image(systemName: planner.savedHere?.symbol ?? "chevron.down")
                            .font(.caption2.weight(.semibold))
                            .rotationEffect(.degrees(menuOpen && planner.savedHere == nil ? 180 : 0))
                    }
                    .animation(.default, value: planner.savedHere)
                    .font(.footnote)
                    .foregroundStyle(Color.secondary)
                }
                .padding(.vertical, 2)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressScaleStyle(scale: 0.97))
            // High priority, so a swipe never also toggles the menu.
            .highPriorityGesture(DragGesture(minimumDistance: 24).onEnded { value in
                let dx = value.translation.width
                guard abs(dx) > 44, abs(dx) > abs(value.translation.height) else { return }
                move(by: dx < 0 ? 1 : -1)
            })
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

            if showsToday {
                Button("Today") {
                    withAnimation(.snappy) { planner.goToToday() }
                }
                .font(.caption.weight(.semibold))
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                .controlSize(.mini)
                // A bordered button takes the tint for its words and fill,
                // and the tint is the lime accent, which is a mark, never text.
                .tint(Color.primary)
            }
        }
        // As wide as the room between the keys, never wider: a long week
        // title truncates instead of running under the keys.
        .fixedSize(horizontal: false, vertical: true)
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

    /// The selected day's week's first day, by the user's Week starts on.
    private var weekStart: DayString {
        return weekStartOf(planner.selectedDay, planner.settings.weekStartDay)
    }

    private var title: String {
        switch effectiveScope {
        case .day:
            return PlannerFormat.title(selected: planner.selectedDay, today: planner.today)
        case .week:
            return PlannerFormat.weekRangeTitle(start: weekStart, today: planner.today)
        }
    }

    /// The second line's lead: "Tue, Sep 29", or "Week".
    private var dateLine: String {
        switch effectiveScope {
        case .day:
            return PlannerFormat.shortDate(planner.selectedDay)
        case .week:
            return TodayScope.week.title
        }
    }

    /// The title as VoiceOver says it: "Today, Tue, Sep 29"; in Week, "This
    /// week, October 19 to 25". The layout is the element's value.
    private var spokenTitle: String {
        switch effectiveScope {
        case .day:
            return title + ", " + PlannerFormat.shortDate(planner.selectedDay)
        case .week:
            return PlannerFormat.weekTitle(start: weekStart, today: planner.today,
                                           weekStart: planner.settings.weekStartDay)
                + ", " + PlannerFormat.spokenWeekRange(start: weekStart, today: planner.today)
        }
    }

    /// Off today in Day; in Week, only when the week doesn't hold today.
    private var showsToday: Bool {
        switch effectiveScope {
        case .day: return !planner.isOnToday
        case .week: return !planner.isOnTodaysWeek
        }
    }
}

/// The Organize key (K5, top left; Kirby's pick R2, 2026-12-21): Organize's
/// four tiles on a frosted key, opening Organize as a page.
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
