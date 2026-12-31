import DsulCore
import SwiftUI

/// The title menu (E2 with the card, Kirby's pick 2026-12-26; phone web's
/// `TitleMenu` in components/mobile/mobile-header.tsx): a tap on Today's
/// title raises the header into a card over the layout, holding the keys and
/// the title on its top row, then (round 8, 2026-12-27) a month line (the
/// month's name, which opens the month in place, and a Today chip while you
/// are away), the selected day's week as a strip that pages, scrubs and pulls
/// down into the month, and one line: Day | Week and the layouts as icons,
/// sharing the width. A tap on the title, or outside the card, folds it.
///
/// The card lies over the layout and moves nothing under it. Its top row is
/// empty room: the shell's own keys and title draw there, above it, and drop
/// their frost while it is out (`keysOnCard`), since the card is their face.
/// The iPhone has no Display or Rows setting, so there is no Display key.
struct TitleMenu: View {
    @Binding var layout: TodayLayout
    @Binding var scope: TodayScope
    /// A day picked from the month folds the whole card, as on the web.
    var onFold: () -> Void = {}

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

    /// The month opens in place, from the month line's name or the grabber
    /// under the strip (round 8, Kirby's pick 2026-12-27).
    @State private var monthOpen = false
    /// The open month's first day.
    @State private var shownMonth = DayString(year: 2026, month: 1, day: 1)!

    /// The month line's month: the open month, else the strip's (by its
    /// middle day, so a week across two months reads as the one it is mostly
    /// in).
    private var lineMonth: DayString {
        monthOpen ? shownMonth : MonthMath.first(of: planner.selectedWeek[3])
    }

    var body: some View {
        VStack(spacing: 4) {
            // The shell's keys and title row, drawn above the card.
            Color.clear.frame(height: ShellMetrics.keySize)
            monthLine
                .padding(.top, 4)
            if monthOpen {
                MonthGrid(month: $shownMonth) { day in
                    withAnimation(.snappy) {
                        planner.select(day)
                        monthOpen = false
                    }
                    onFold()
                }
                .transition(.opacity)
            } else {
                WeekStrip()
                    .transition(.opacity)
            }
            MonthGrabber(open: monthOpen) { setMonth(open: $0) }
            // R1 Fill (round 8): the two tracks share the width; the month
            // key is gone, since the strip opens the month.
            HStack(spacing: 8) {
                ScopeTrack(layout: $layout, scope: $scope)
                IconTrack(items: TodayLayout.shown(in: effectiveScope).map {
                              IconTrackItem(id: $0, title: $0.title, systemImage: $0.systemImage)
                          },
                          selection: $layout, label: "Layout", showsNames: false)
            }
        }
        // Room between the card's edge and its keys (Kirby, 2026-12-27):
        // 8pt at the sides and foot, the card's corners concentric with the
        // keys'; none above the title row (see the tray's top padding).
        .padding(.horizontal, 8)
        .padding(.bottom, 8)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .background(HeaderCard())
        .padding(4)
        .background(HeaderTray())
        .padding(.horizontal, ShellMetrics.bottomRowInset - 12)
        // G2 (Kirby, 2026-12-30/31): the tray floats under the status bar,
        // and the title row never moves as it opens: the card has no top pad
        // (the keys hold their glyphs off the edge), so the tray lifts only
        // its own 4pt rim.
        .padding(.top, ShellMetrics.keysTopEdge(safeTop: safeTop) - 4)
        .ignoresSafeArea(edges: .top)
    }

    /// B2 (round 8): the month's name, which opens the month in place, its
    /// arrows while it is open, and Back to today at the end while you are
    /// away.
    private var monthLine: some View {
        HStack(spacing: 4) {
            Button {
                setMonth(open: !monthOpen)
            } label: {
                HStack(spacing: 4) {
                    Text(MonthMath.title(lineMonth))
                        .font(.footnote.weight(.semibold))
                    Image(systemName: "chevron.down")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Color.secondary)
                        .rotationEffect(.degrees(monthOpen ? 180 : 0))
                }
                .padding(.horizontal, 4)
                .frame(height: 30)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressScaleStyle(scale: 0.96))
            .foregroundStyle(Color.primary)
            .accessibilityHint(monthOpen ? "Folds the month" : "Opens the month")
            if monthOpen {
                monthArrow("chevron.left", label: "Previous month", by: -1)
                monthArrow("chevron.right", label: "Next month", by: 1)
            }
            Spacer(minLength: 0)
            if showsToday {
                Button {
                    withAnimation(.snappy) {
                        planner.goToToday()
                        if monthOpen { shownMonth = MonthMath.first(of: planner.today) }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "arrow.uturn.backward")
                            .font(.caption2.weight(.bold))
                        Text("Today")
                            .font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(Color.primary)
                    .padding(.horizontal, 10)
                    .frame(height: 26)
                    .background(Capsule().fill(ShellColors.well))
                    .contentShape(Capsule())
                }
                .buttonStyle(PressScaleStyle(scale: 0.94))
                .accessibilityLabel("Back to today")
            }
        }
        .padding(.horizontal, 2)
    }

    private func monthArrow(_ symbol: String, label: String, by months: Int) -> some View {
        Button {
            withAnimation(.snappy) { shownMonth = MonthMath.adding(months, to: shownMonth) }
        } label: {
            Image(systemName: symbol)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.secondary)
                .frame(width: 30, height: 30)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .accessibilityLabel(label)
    }

    private func setMonth(open: Bool) {
        if open { shownMonth = MonthMath.first(of: planner.selectedDay) }
        withAnimation(.snappy) { monthOpen = open }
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

/// The selected day's week (round 8, Kirby's pick 2026-12-27): seven columns
/// of a one-letter weekday over the day's number, today's number lime (a
/// deeper lime on Paper so it reads), the chosen day on the well.
///
/// - A sideways drag carries the week with the finger; let go far enough, or
///   flicked, it pages a whole week. The weeks either side are drawn, so the
///   new one is already there as it slides in.
/// - A press on the chosen day and a drag along the row scrubs: the pick
///   follows the finger day by day, a selection tick each.
/// - A tap picks a day.
private struct WeekStrip: View {
    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Counts picks, scrub steps and week moves, for their haptic.
    @State private var moves = 0
    @State private var dx: CGFloat = 0
    @State private var mode: Mode = .idle
    private enum Mode { case idle, page, scrub, ignore }

    var body: some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            HStack(spacing: 0) {
                ForEach([-7, 0, 7], id: \.self) { offset in
                    weekRow(weekDays(of: planner.selectedDay.adding(days: offset), planner.settings.weekStartDay),
                            live: offset == 0)
                        .frame(width: width)
                        .allowsHitTesting(offset == 0)
                        .accessibilityHidden(offset != 0)
                }
            }
            .offset(x: -width + dx)
            // The gesture reads the strip's own width (0 to `width`), not
            // the three weeks' wider row.
            .frame(width: width, alignment: .leading)
            .contentShape(Rectangle())
            .simultaneousGesture(drag(width: width))
        }
        .frame(height: 50)
        .clipped()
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

    private func column(_ x: CGFloat, width: CGFloat) -> Int {
        guard width > 0 else { return 0 }
        return min(6, max(0, Int(x / (width / 7))))
    }

    private func drag(width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 8)
            .onChanged { value in
                let week = planner.selectedWeek
                if mode == .idle {
                    let startDay = week[column(value.startLocation.x, width: width)]
                    if startDay == planner.selectedDay {
                        mode = .scrub
                    } else if abs(value.translation.width) > abs(value.translation.height) {
                        mode = .page
                    } else {
                        mode = .ignore
                    }
                }
                switch mode {
                case .scrub:
                    let day = week[column(value.location.x, width: width)]
                    if day != planner.selectedDay {
                        moves += 1
                        planner.select(day)
                    }
                case .page:
                    dx = value.translation.width
                default:
                    break
                }
            }
            .onEnded { value in
                defer { mode = .idle }
                guard mode == .page else { return }
                let moved = value.translation.width
                let flung = value.predictedEndTranslation.width
                guard abs(moved) >= 48 || abs(flung) >= width * 0.5 else {
                    withAnimation(reduceMotion ? nil : .snappy) { dx = 0 }
                    return
                }
                let delta = (abs(moved) >= 48 ? moved : flung) < 0 ? 1 : -1
                moves += 1
                // The new week is now the middle one: start it where the
                // finger left its neighbour, then glide it home.
                var still = Transaction()
                still.disablesAnimations = true
                withTransaction(still) {
                    planner.shiftDay(by: delta * 7)
                    dx = reduceMotion ? 0 : moved + CGFloat(delta) * width
                }
                withAnimation(reduceMotion ? nil : .snappy) { dx = 0 }
            }
    }

    private func weekRow(_ days: [DayString], live: Bool) -> some View {
        HStack(spacing: 0) {
            ForEach(days, id: \.self) { day in
                dayButton(day, live: live)
            }
        }
    }

    private func dayButton(_ day: DayString, live: Bool) -> some View {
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
                    // On the card's face, the well (web's --m-plate); ringed
                    // while a scrub carries it.
                    ZStack {
                        plate.fill(ShellColors.well)
                        if live && mode == .scrub {
                            plate.strokeBorder(Color.secondary, lineWidth: 1.5)
                        }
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

/// The month, opened in place from the strip (round 8): six weeks always,
/// so the card never changes height between months; today's number lime,
/// the chosen day on the well, other months' days muted. A sideways swipe
/// turns the month; a tap picks a day and folds back to its week.
private struct MonthGrid: View {
    @Binding var month: DayString
    var onPick: (DayString) -> Void

    @Environment(SamplePlanner.self) private var planner
    @State private var turns = 0

    var body: some View {
        let start = weekStartOf(month, planner.settings.weekStartDay)
        let days = (0..<42).map { start.adding(days: $0) }
        VStack(spacing: 2) {
            HStack(spacing: 0) {
                ForEach(0..<7, id: \.self) { i in
                    Text(PlannerFormat.narrowWeekday(days[i]))
                        .font(.caption2)
                        .foregroundStyle(Color.secondary)
                        .frame(maxWidth: .infinity)
                }
            }
            .frame(height: 18)
            .accessibilityHidden(true)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: 7), spacing: 2) {
                ForEach(days, id: \.self) { day in
                    cell(day)
                }
            }
        }
        .contentShape(Rectangle())
        .highPriorityGesture(DragGesture(minimumDistance: 24).onEnded { value in
            let dx = value.translation.width
            guard abs(dx) > 44, abs(dx) > abs(value.translation.height) else { return }
            turns += 1
            withAnimation(.snappy) { month = MonthMath.adding(dx < 0 ? 1 : -1, to: month) }
        })
        .sensoryFeedback(.selection, trigger: turns)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(MonthMath.title(month))
    }

    private func cell(_ day: DayString) -> some View {
        let selected = day == planner.selectedDay
        let isToday = day == planner.today
        let inMonth = day.month == month.month
        return Button {
            onPick(day)
        } label: {
            Text(PlannerFormat.dayNumber(day))
                .font(.callout.monospacedDigit().weight(isToday || selected ? .semibold : .regular))
                .foregroundStyle(isToday ? TitleMenuColors.todayNumber : inMonth ? Color.primary : Color.secondary)
                .frame(maxWidth: .infinity)
                .frame(height: 40)
                .background {
                    if selected {
                        RoundedRectangle(cornerRadius: 11, style: .continuous).fill(ShellColors.well)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .accessibilityLabel(PlannerFormat.spokenHeading(day, isToday: isToday))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// The grabber under the strip: pull down to open the month, up to fold it;
/// a tap toggles. A touch twin of the month line's name, which is the
/// control VoiceOver uses, so it is hidden from VoiceOver.
private struct MonthGrabber: View {
    var open: Bool
    var onOpen: (Bool) -> Void

    var body: some View {
        Capsule()
            .fill(Color.secondary.opacity(0.4))
            .frame(width: 34, height: 4)
            .frame(maxWidth: .infinity, minHeight: 16)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onEnded { value in
                let dy = value.translation.height
                if dy > 20 { onOpen(true) } else if dy < -20 { onOpen(false) } else if abs(dy) < 6 { onOpen(!open) }
            })
            .accessibilityHidden(true)
    }
}

/// Month arithmetic on `DayString`s for the title menu's month.
enum MonthMath {
    static func first(of day: DayString) -> DayString {
        DayString(year: day.year, month: day.month, day: 1) ?? day
    }

    static func adding(_ months: Int, to day: DayString) -> DayString {
        let index = day.year * 12 + (day.month - 1) + months
        return DayString(year: index / 12, month: index % 12 + 1, day: 1) ?? day
    }

    /// "December 2026", in the locale's words.
    static func title(_ day: DayString, locale: Locale = .autoupdatingCurrent) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let date = calendar.date(from: DateComponents(year: day.year, month: day.month, day: 15, hour: 12)) ?? Date()
        var style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
        style = style.month(.wide).year()
        return style.format(date)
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
        .frame(maxWidth: .infinity)
        .frame(height: 38)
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
