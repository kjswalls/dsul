import DsulCore
import SwiftUI

/// Today: one day, or its week, in three layouts, List, Buckets and Schedule
/// (G board), inside the phone shell's top (mock #d-r15, K5): the Braindump
/// key at the top left, the avatar key at the top right, the title between.
/// The title is the day (or the week); a tap on it picks another day, and the
/// week is that day's. The layout is the title's second line ("· List ⌄"),
/// whose menu holds Day and Week. Schedule has no week form
/// yet, so there a stored Week draws Day (design W17). The planner's banner
/// ("Signed in as …", a write that didn't save) shows over the top for a few
/// seconds.
struct TodayView: View {
    @Environment(SamplePlanner.self) private var planner
    @AppStorage(TodayLayout.storageKey) private var layout: TodayLayout = .list
    /// Day or Week, device-local, never the web's `default_view`.
    @AppStorage(TodayScope.storageKey) private var scope: TodayScope = .day
    @State private var showProbe = false

    /// What Today draws: the stored scope where the layout has a week form,
    /// else Day. The title and the content read this one value.
    private var effectiveScope: TodayScope { layout.effectiveScope(scope) }

    var body: some View {
        NavigationStack {
            TimelineView(.everyMinute) { context in
                content(nowMin: planner.minuteOfDay(context.date))
            }
            // The banner over the top ("Signed in as …", a write that didn't
            // save), as on Organize.
            .plannerBanner()
            .shellTopChrome {
                BraindumpKey(count: planner.braindump.count, action: openTray)
            } title: {
                TodayTitle(layout: $layout, scope: $scope, effectiveScope: effectiveScope)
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
        .onChange(of: layout) { _, newLayout in
            // The braindump sheet belongs to Schedule; leaving it closes the sheet.
            if newLayout != .schedule {
                planner.showBraindumpSheet = false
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
        case (.buckets, .day):
            BucketsLayout(nowMin: nowMin)
        case (.buckets, .week):
            WeekBuckets(nowMin: nowMin, openDay: { openDay($0) })
        case (.schedule, _):
            ScheduleView(showProbe: showProbe, nowMin: nowMin)
        }
    }

    /// The Braindump key: Today, on Schedule, with the braindump sheet over
    /// it (the sheet belongs to Schedule).
    private func openTray() {
        layout = .schedule
        planner.showBraindumpSheet = true
    }

    /// A week day's heading: that day in Day, on the same layout (W7).
    private func openDay(_ day: DayString) {
        withAnimation(.snappy) {
            planner.select(day)
            scope = .day
        }
    }
}

/// "Today" (or the date) over "Tue, Sep 29 · List ⌄"; in Week, "This week"
/// (or "Week of Oct 26") over "Oct 19 – 25 · List ⌄". A tap on the title or
/// the date opens the date picker (a `PlannerSheet`, so it shows over the
/// braindump sheet too); the layout's name is the layout switcher. Off today,
/// or in Week off today's week, a Today button jumps back.
private struct TodayTitle: View {
    @Binding var layout: TodayLayout
    @Binding var scope: TodayScope
    /// The scope Today draws (`effectiveScope`), never the stored one.
    var effectiveScope: TodayScope

    @Environment(SamplePlanner.self) private var planner

    var body: some View {
        VStack(spacing: 1) {
            HStack(spacing: 8) {
                Button {
                    planner.activeSheet = .datePicker
                } label: {
                    Text(title)
                        .font(.headline)
                        .foregroundStyle(Color.primary)
                        .lineLimit(1)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(spokenTitle))
                .accessibilityHint("Picks another day")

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
            HStack(spacing: 4) {
                Button {
                    planner.activeSheet = .datePicker
                } label: {
                    Text(dateLine + " \u{00B7}")
                        .lineLimit(1)
                }
                .buttonStyle(.plain)
                // The title button already says the date.
                .accessibilityHidden(true)
                LayoutSwitcher(layout: $layout, scope: $scope, inline: true)
            }
            .font(.footnote)
            .foregroundStyle(Color.secondary)
        }
        // As wide as the room between the keys, never wider: a long week
        // title truncates instead of running under the keys.
        .fixedSize(horizontal: false, vertical: true)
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
            return PlannerFormat.weekTitle(start: weekStart, today: planner.today,
                                           weekStart: planner.settings.weekStartDay)
        }
    }

    /// The second line's date: "Tue, Sep 29", or Week's range.
    private var dateLine: String {
        switch effectiveScope {
        case .day:
            return PlannerFormat.shortDate(planner.selectedDay)
        case .week:
            return PlannerFormat.weekRange(start: weekStart, today: planner.today)
        }
    }

    /// The title as VoiceOver says it: "Today, Tue, Sep 29"; in Week, "This
    /// week, October 19 to 25". The layout is its own element after it.
    private var spokenTitle: String {
        switch effectiveScope {
        case .day:
            return title + ", " + dateLine
        case .week:
            return title + ", " + PlannerFormat.spokenWeekRange(start: weekStart, today: planner.today)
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

/// The Braindump key (K5, top left): the tray and how many are waiting.
private struct BraindumpKey: View {
    var count: Int
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            FrostKeyLabel {
                HStack(spacing: 6) {
                    Image(systemName: "tray")
                        .font(.system(size: 17, weight: .medium))
                    if count > 0 {
                        Text("\(count)")
                            .font(.subheadline.weight(.semibold).monospacedDigit())
                            .foregroundStyle(Color.secondary)
                    }
                }
                .foregroundStyle(Color.primary)
            }
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .accessibilityShowsLargeContentViewer {
            Label("Braindump, \(count)", systemImage: "tray")
        }
        .accessibilityLabel("Braindump, \(count) items")
        .accessibilityHint("Opens the braindump over the schedule")
    }
}
