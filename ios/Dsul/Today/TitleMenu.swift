import DsulCore
import SwiftUI

/// The title menu (mock #d-r11, E2 "Header grows"): a tap on Today's title
/// grows the header downward and pushes the day down, holding the selected
/// day's week as a strip (today's number in lime, the chosen day on a plate),
/// Day or Week as two words, and the layouts as the same icon track Buckets
/// draws its parts on. A tap on the title folds it again. A swipe along the
/// strip moves a week; the calendar key opens Go to date for far days.
///
/// Today hangs it in a top safe-area inset under the shell's top, so the
/// layout under it moves down as it opens and every scroll position holds.
/// Its paper reaches up behind the keys and the title, so the header reads as
/// one card that grew.
struct TitleMenu: View {
    @Binding var layout: TodayLayout
    @Binding var scope: TodayScope

    @Environment(SamplePlanner.self) private var planner

    private var effectiveScope: TodayScope { layout.effectiveScope(scope) }

    var body: some View {
        VStack(spacing: 12) {
            WeekStrip()
            HStack(spacing: 10) {
                ScopeWords(layout: $layout, scope: $scope)
                IconTrack(items: TodayLayout.shown(in: effectiveScope).map {
                              IconTrackItem(id: $0, title: $0.title, systemImage: $0.systemImage)
                          },
                          selection: $layout, label: "Layout")
                CalendarKey()
            }
        }
        .padding(.horizontal, 16)
        // Under the title's two lines, not a full gap below them.
        .padding(.top, -14)
        .padding(.bottom, 14)
        .background(alignment: .bottom) {
            HeaderCard()
                .ignoresSafeArea(edges: .top)
        }
    }
}

/// The grown header's paper: the page colour, so the top fade over it never
/// shows a seam, with rounded bottom corners, a soft shadow and a hairline
/// under it to part it from the rows.
private struct HeaderCard: View {
    var body: some View {
        let shape = UnevenRoundedRectangle(bottomLeadingRadius: 24, bottomTrailingRadius: 24,
                                           style: .continuous)
        shape
            .fill(ShellColors.paper)
            .shadow(color: .black.opacity(0.08), radius: 10, y: 4)
            .overlay(shape.stroke(ShellColors.hairline, lineWidth: 0.5))
            .accessibilityHidden(true)
    }
}

/// The selected day's week, seven columns of a one-letter weekday over the
/// day's number. Today's number is lime (the desktop calendar's mark, a
/// deeper lime on Paper so it reads); the selected day sits on a plate. A tap
/// picks a day (in Week, the week list scrolls to it); a swipe across moves a
/// week either way.
private struct WeekStrip: View {
    @Environment(SamplePlanner.self) private var planner
    /// Counts picks and week moves, for their haptic.
    @State private var moves = 0

    var body: some View {
        HStack(spacing: 0) {
            ForEach(planner.selectedWeek, id: \.self) { day in
                dayButton(day)
            }
        }
        .contentShape(Rectangle())
        // High priority, so a swipe that ends on a day doesn't also pick it.
        .highPriorityGesture(DragGesture(minimumDistance: 24).onEnded { value in
            let dx = value.translation.width
            guard abs(dx) > 44, abs(dx) > abs(value.translation.height) else { return }
            moves += 1
            withAnimation(.snappy) { planner.shiftDay(by: dx < 0 ? 7 : -7) }
        })
        .sensoryFeedback(.selection, trigger: moves)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Week")
        .accessibilityAction(named: "Next week") {
            planner.shiftDay(by: 7)
        }
        .accessibilityAction(named: "Previous week") {
            planner.shiftDay(by: -7)
        }
    }

    private func dayButton(_ day: DayString) -> some View {
        let selected = day == planner.selectedDay
        let isToday = day == planner.today
        let plate = RoundedRectangle(cornerRadius: 12, style: .continuous)
        return Button {
            if !selected { moves += 1 }
            withAnimation(.snappy) { planner.select(day) }
        } label: {
            VStack(spacing: 3) {
                Text(PlannerFormat.narrowWeekday(day))
                    .font(.caption2)
                    .foregroundStyle(Color.secondary)
                Text(PlannerFormat.dayNumber(day))
                    .font(.body.monospacedDigit().weight(isToday || selected ? .semibold : .regular))
                    .foregroundStyle(isToday ? TitleMenuColors.todayNumber : Color.primary)
            }
            .frame(width: 42, height: 50)
            .background {
                if selected {
                    ZStack {
                        plate.fill(ShellColors.face)
                            .shadow(color: .black.opacity(0.1), radius: 2, y: 1)
                        plate.strokeBorder(ShellColors.hairline, lineWidth: 0.5)
                    }
                }
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityLabel(PlannerFormat.spokenHeading(day, isToday: isToday))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// "Day" and "Week" as two words: the one Today draws in ink, the other in
/// the secondary ink. Week on a layout with no week form on the phone
/// (Buckets, Schedule) moves to List, the one that has one.
private struct ScopeWords: View {
    @Binding var layout: TodayLayout
    @Binding var scope: TodayScope
    /// Counts the picks that change what shows, for their haptic.
    @State private var picks = 0

    var body: some View {
        HStack(spacing: 2) {
            ForEach(TodayScope.allCases) { option in
                let on = layout.effectiveScope(scope) == option
                Button {
                    pick(option)
                } label: {
                    Text(option.title)
                        .font(.subheadline.weight(on ? .semibold : .regular))
                        .foregroundStyle(on ? Color.primary : Color.secondary)
                        .padding(.horizontal, 5)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressScaleStyle(scale: 0.94))
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .sensoryFeedback(.selection, trigger: picks)
    }

    private func pick(_ option: TodayScope) {
        if layout.effectiveScope(scope) != option { picks += 1 }
        withAnimation(.snappy) {
            scope = option
            if option == .week && !layout.hasWeek {
                layout = .list
            }
        }
    }
}

/// Go to date, for a day beyond the strip's week: the graphical picker.
private struct CalendarKey: View {
    @Environment(SamplePlanner.self) private var planner

    var body: some View {
        Button {
            planner.activeSheet = .datePicker
        } label: {
            Image(systemName: "calendar")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(Color.primary)
                .frame(width: 38, height: 38)
                .background(RoundedRectangle(cornerRadius: ShellMetrics.keyCorner, style: .continuous)
                    .fill(ShellColors.well))
                .padding(3)
                .contentShape(Rectangle())
                .padding(-3)
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .accessibilityLabel("Go to date")
    }
}

enum TitleMenuColors {
    /// Today's number in the strip: lime, a deeper one on Paper so it reads
    /// as a number (the mock's rgb(98, 146, 0)); Night takes the accent.
    static let todayNumber = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(named: "AccentColor") ?? UIColor(red: 195 / 255, green: 232 / 255, blue: 90 / 255, alpha: 1)
            : UIColor(red: 98 / 255, green: 146 / 255, blue: 0, alpha: 1)
    })
}
