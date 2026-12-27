import DsulCore
import SwiftUI

/// The title menu (E2 with the card, Kirby's pick 2026-12-26; phone web's
/// `TitleMenu` in components/mobile/mobile-header.tsx): a tap on Today's
/// title raises the header into a card over the layout, holding the keys and
/// the title on its top row, then the selected day's week as a strip (today's
/// number in lime, the chosen day on a plate) and one line: Day | Week, the
/// layouts as icons, and the calendar key. Off today, Back to today sits
/// under it. A tap on the title, or outside the card, folds it. A swipe
/// along the strip moves a week.
///
/// The card lies over the layout and moves nothing under it. Its top row is
/// empty room: the shell's own keys and title draw there, above it, and drop
/// their frost while it is out (`keysOnCard`), since the card is their face.
/// The iPhone has no Display or Rows setting, so there is no Display key.
struct TitleMenu: View {
    @Binding var layout: TodayLayout
    @Binding var scope: TodayScope

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.shellSafeTop) private var safeTop

    private var effectiveScope: TodayScope { layout.effectiveScope(scope) }

    /// Off today in Day; in Week, only when the week doesn't hold today.
    private var showsToday: Bool {
        switch effectiveScope {
        case .day: return !planner.isOnToday
        case .week: return !planner.isOnTodaysWeek
        }
    }

    var body: some View {
        VStack(spacing: 10) {
            // The shell's keys and title row, drawn above the card.
            Color.clear.frame(height: ShellMetrics.keySize)
            WeekStrip()
            HStack(spacing: 8) {
                ScopeTrack(layout: $layout, scope: $scope)
                IconTrack(items: TodayLayout.shown(in: effectiveScope).map {
                              IconTrackItem(id: $0, title: $0.title, systemImage: $0.systemImage)
                          },
                          selection: $layout, label: "Layout", showsNames: false)
                    .fixedSize(horizontal: true, vertical: false)
                Spacer(minLength: 0)
                CalendarKey()
            }
            if showsToday {
                Button("Back to today") {
                    withAnimation(.snappy) { planner.goToToday() }
                }
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.primary)
                .buttonStyle(PressScaleStyle(scale: 0.96))
                .frame(minHeight: 32)
            }
        }
        // Room between the card's edge and its keys (Kirby, 2026-12-27):
        // 8pt all round, the card's corners concentric with the keys'.
        .padding(8)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .background(HeaderCard())
        .padding(4)
        .background(HeaderTray())
        .padding(.horizontal, ShellMetrics.bottomRowInset - 12)
        .padding(.top, ShellMetrics.keysTopEdge(safeTop: safeTop) - 12)
        .ignoresSafeArea(edges: .top)
    }
}

/// The card: the keys' face, a hairline and a thin skirt (phone web's
/// `.m-head-card` while open).
private struct HeaderCard: View {
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 20, style: .continuous)
        ZStack {
            shape.offset(y: 1.5).subtracting(shape)
                .fill(ShellColors.skirt.opacity(0.85))
            shape.fill(TitleMenuColors.card)
            shape.strokeBorder(ShellColors.hairline, lineWidth: 0.5)
        }
        .accessibilityHidden(true)
    }
}

/// The frosted plate the card is raised in (phone web's open `.m-head-tray`):
/// the well at 82% over the material, 20pt corners, and a soft shadow that
/// lifts it off the rows.
private struct HeaderTray: View {
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .continuous)
        ZStack {
            shape.fill(.ultraThinMaterial)
            shape.fill(ShellColors.well.opacity(0.82))
            shape.strokeBorder(ShellColors.hairline, lineWidth: 0.5)
        }
        .shadow(color: .black.opacity(0.12), radius: 17, y: 14)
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
                    // On the card's face, the well (web's --m-plate).
                    plate.fill(ShellColors.well)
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

/// T2 (Kirby, 2026-12-15): Day | Week as a track of two words, the same
/// height, well and plate as the layouts' track beside it, so the whole view
/// reads as one line. Week on a layout with no week form on the phone
/// (Buckets, Schedule) moves to List, the one that has one.
private struct ScopeTrack: View {
    @Binding var layout: TodayLayout
    @Binding var scope: TodayScope
    /// Counts the picks that change what shows, for their haptic.
    @State private var picks = 0
    @Namespace private var plateSpace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 2) {
            ForEach(TodayScope.allCases) { option in
                stop(option)
            }
        }
        .padding(3)
        .frame(width: 116, height: 38)
        .background(RoundedRectangle(cornerRadius: ShellMetrics.keyCorner, style: .continuous)
            .fill(ShellColors.well))
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .sensoryFeedback(.selection, trigger: picks)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Day or week")
    }

    private func stop(_ option: TodayScope) -> some View {
        let on = layout.effectiveScope(scope) == option
        let plate = RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
        return Button {
            pick(option)
        } label: {
            Text(option.title)
                .font(.footnote.weight(on ? .semibold : .regular))
                .lineLimit(1)
                .foregroundStyle(on ? Color.primary : Color.secondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background {
                    if on {
                        ZStack {
                            plate.fill(ShellColors.face)
                                .shadow(color: .black.opacity(0.08), radius: 1.5, y: 1)
                            plate.strokeBorder(ShellColors.hairline, lineWidth: 0.5)
                        }
                        .matchedGeometryEffect(id: "plate", in: plateSpace)
                    }
                }
                // Drawn 32pt tall, hit over 44.
                .padding(.vertical, 6)
                .contentShape(Rectangle())
                .padding(.vertical, -6)
        }
        .buttonStyle(PressScaleStyle(scale: 0.96))
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func pick(_ option: TodayScope) {
        if layout.effectiveScope(scope) != option { picks += 1 }
        withAnimation(reduceMotion ? nil : .snappy) {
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
    /// The open card's face: white on light, the keys' lifted grey on dark
    /// (phone web's --m-key-face, paper-3 with 16% white).
    static let card = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 56 / 255, green: 57 / 255, blue: 62 / 255, alpha: 1)
            : .white
    })

    /// Today's number in the strip: lime, a deeper one on Paper so it reads
    /// as a number (the mock's rgb(98, 146, 0)); Night takes the accent.
    static let todayNumber = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(named: "AccentColor") ?? UIColor(red: 195 / 255, green: 232 / 255, blue: 90 / 255, alpha: 1)
            : UIColor(red: 98 / 255, green: 146 / 255, blue: 0, alpha: 1)
    })
}
