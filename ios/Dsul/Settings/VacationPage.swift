import DsulCore
import SwiftUI

/// Vacation mode, behind Settings' Vacation row: the trip as a boarding pass
/// over one button (Kirby's "Ticket", 2026-12-30; phone web's
/// vacation-dialog.tsx). Both days are optional: no first day is today, no day
/// back is until you say so. Starting a trip tears the stub off, and the page
/// is then about the trip.
struct VacationPage: View {
    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Nil in either is a real answer: leaving today, and no day back yet.
    @State private var leaveOn: DayString?
    @State private var backOn: DayString?
    @State private var keep = AwayKeep()
    @State private var part: PassPart?
    @State private var torn = false
    @State private var sending = false
    @State private var tears = 0
    /// The routines and projects unfolded in the keep list.
    @State private var unfolded: Set<String> = []

    private var form: VacationForm {
        VacationForm(trip: planner.trip, today: planner.today, leaveOn: leaveOn, backOn: backOn, keep: keep)
    }

    var body: some View {
        let form = form
        SettingsScreen(title: form.title) {
            VacationPass(form: form, weekStart: planner.settings.weekStartDay, part: part, torn: torn,
                         keepLabel: keepLabel, onPart: open, onDay: pick) { keepList }
            Button { Task { await press(form) } } label: {
                Text(form.action.label)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Color.primary)
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .background(FrostKeyBackground(corner: 16))
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressScaleStyle(scale: 0.98))
            .disabled(sending)
            SettingsNote("Pauses your habits and dated tasks while you\u{2019}re away, then brings them back gently.")
        }
        .sensoryFeedback(.success, trigger: tears)
        .onAppear(perform: seed)
        // Changed on another device, or by the button below.
        .onChange(of: planner.trip) { if !sending { seed() } }
    }

    private func seed() {
        let trip = planner.trip
        let start = trip.flatMap { DayString($0.startsOn) }
        leaveOn = start.flatMap { $0 > planner.today ? $0 : nil }
        backOn = trip?.endsOn.flatMap { DayString($0) }
        keep = trip?.keep ?? AwayKeep(itemIds: suggestKeeps(planner.items, today: planner.today))
        part = nil
    }

    private func open(_ next: PassPart) {
        unfolded = []
        withAnimation(.snappy) { part = part == next ? nil : next }
    }

    /// A day tapped in the calendar; nil is "Leave open".
    private func pick(_ day: DayString?) {
        withAnimation(.snappy) {
            if part == .leave {
                leaveOn = day
                if let day, let back = backOn, back <= day { backOn = nil }
            } else {
                backOn = day
            }
            part = nil
        }
    }

    private func press(_ form: VacationForm) async {
        guard !sending else { return }
        sending = true
        withAnimation(.snappy) { part = nil }
        let landed: Bool
        switch form.action {
        case .back, .cancel:
            landed = await planner.endVacation()
        case .start, .schedule, .save:
            landed = await planner.startVacation(startsOn: form.startsOn, endsOn: form.endsOn, keep: keep)
        }
        // The page keeps the pass it was pressed on until the stub is off.
        if landed && form.trip == nil {
            tears += 1
            if !reduceMotion {
                withAnimation(.easeIn(duration: 0.5)) { torn = true }
                try? await Task.sleep(for: .milliseconds(520))
            }
        }
        sending = false
        guard landed else { return }
        withAnimation(reduceMotion ? nil : .snappy) {
            torn = false
            seed()
        }
    }

    // MARK: What doesn't pause

    /// "Take meds", "Morning +2", or "None".
    private var keepLabel: String {
        let names = keep.names(planner.items, routines: planner.routines)
        guard let first = names.first else { return "None" }
        return names.count == 1 ? first : "\(first) +\(names.count - 1)"
    }

    /// Routines and projects, each folded over its habits, then the habits in
    /// neither (phone web's vacation-keep-list.tsx).
    private var keepList: some View {
        let routines = planner.routines
        let (groups, loose) = keepGroups(planner.items, routines: routines)
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(groups) { group in
                let (kept, box) = keep.state(of: group, routines: routines)
                let isOpen = unfolded.contains(group.id)
                KeepRow(title: group.name, box: box,
                        hint: box == .some ? "\(kept) of \(group.items.count)" : group.routine == nil ? "Project" : "Routine",
                        isOpen: group.items.isEmpty ? nil : isOpen,
                        unfold: { withAnimation(.snappy) { unfolded.formSymmetricDifference([group.id]) } },
                        toggle: { keep.set(group, to: box != .on, routines: routines) })
                if isOpen {
                    ForEach(group.items) { habitRow($0, routines: routines).padding(.leading, 28) }
                }
            }
            ForEach(loose) { habitRow($0, routines: routines) }
            Text(groups.isEmpty && loose.isEmpty
                 ? "No habits yet. Everything pauses." : "Everything else pauses, then comes back gently.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 16)
                .padding(.top, 6)
                .padding(.bottom, 14)
        }
    }

    private func habitRow(_ habit: Item, routines: [Routine]) -> some View {
        let isOn = keep.holds(habit, routines: routines)
        return KeepRow(title: habit.title, box: isOn ? .on : .off,
                       toggle: { keep.set(habit.id, to: !isOn, routines: routines) })
    }
}

/// Which part of the pass is open in the stub's place.
enum PassPart: Hashable {
    case leave, back, keep
}

/// What the pass says for the days chosen, and what its button does
/// (vacation-dialog.tsx).
struct VacationForm {
    enum Action: Equatable {
        case start, schedule, save, cancel, back

        var label: String {
            switch self {
            case .start: "Start vacation"
            case .schedule: "Schedule vacation"
            case .save: "Save"
            case .cancel: "Cancel vacation"
            case .back: "I\u{2019}m back"
            }
        }
    }

    var trip: AwayPeriod?
    var today: DayString
    var leaveOn: DayString?
    var backOn: DayString?
    var keep: AwayKeep

    private var tripStart: DayString? { trip.flatMap { DayString($0.startsOn) } }
    /// A trip past its first day keeps it; only its end can move.
    var underWay: Bool { tripStart.map { $0 < today } ?? false }

    /// A day left behind by midnight, with the page open, is today or no day.
    var startsOn: DayString {
        if underWay, let tripStart { return tripStart }
        return max(leaveOn ?? today, today)
    }

    var endsOn: DayString? {
        backOn.flatMap { $0 > startsOn && $0 > today ? $0 : nil }
    }

    var onTrip: Bool { trip != nil && startsOn <= today }
    var title: String { tripStart.map { $0 <= today } == true ? "On vacation" : "Vacation mode" }

    var changed: Bool {
        guard let trip else { return false }
        return tripStart != startsOn || trip.endsOn.flatMap { DayString($0) } != endsOn
            || Set(trip.keep.itemIds) != Set(keep.itemIds) || Set(trip.keep.routineIds) != Set(keep.routineIds)
    }

    var action: Action {
        guard trip != nil else { return startsOn > today ? .schedule : .start }
        if changed { return .save }
        return tripStart.map { $0 > today } == true ? .cancel : .back
    }

    /// Whole days away: the day back is not one of them.
    var days: Int? { endsOn.map { Self.gap(startsOn, $0) } }
    var day: Int { Self.gap(startsOn, today) + 1 }

    var length: String {
        if onTrip { return days.map { "Day \(day) of \($0)" } ?? "Day \(day)" }
        return days.map { $0 == 1 ? "1 day" : "\($0) days" } ?? "Open ended"
    }

    /// How far along each half of the line the trip is, 0 to 1.
    var along: (first: Double, second: Double) {
        guard onTrip else { return (0, 0) }
        guard let days, days > 0 else { return (0.25, 0) }
        let share = min(1, Double(day) / Double(days)) * 2
        return (min(1, share), max(0, share - 1))
    }

    /// The first day that can be tapped for a half.
    func firstDay(for part: PassPart) -> DayString {
        part == .leave ? today : max(startsOn, today).adding(days: 1)
    }

    static func gap(_ a: DayString, _ b: DayString) -> Int {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(secondsFromGMT: 0) ?? .gmt
        return utc.dateComponents([.day], from: a.localDate(calendar: utc), to: b.localDate(calendar: utc)).day ?? 0
    }
}

/// The pass: the trip's length along the top, its two days in equal halves, a
/// dotted tear line, and a stub saying what doesn't pause. The days and the keep
/// list open in the stub's place, so the halves never move.
private struct VacationPass<KeepList: View>: View {
    var form: VacationForm
    var weekStart: WeekStartDay
    var part: PassPart?
    var torn: Bool
    var keepLabel: String
    var onPart: (PassPart) -> Void
    var onDay: (DayString?) -> Void
    @ViewBuilder var keepList: KeepList

    @ScaledMetric(relativeTo: .title) private var dayFont: CGFloat = 29

    private var picking: Bool { part == .leave || part == .back }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                PassRail(form: form)
                HStack(alignment: .top, spacing: 0) {
                    half(.leave, label: form.underWay ? "Left" : "Leaving", day: form.startsOn)
                    half(.back, label: "Back on", day: form.endsOn)
                }
            }
            .background { PassHalfFace(isTop: true) }

            low
                .background { PassHalfFace(isTop: false) }
                .overlay(alignment: .top) {
                    TearLine()
                        .stroke(ShellColors.hairline, style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
                        .frame(height: 1)
                        .padding(.horizontal, 14)
                }
                .rotationEffect(.degrees(torn ? 5 : 0), anchor: .topLeading)
                .offset(y: torn ? 34 : 0)
                // It carries no lime once a trip starts from it, so it may fade.
                .opacity(torn ? 0 : 1)
        }
    }

    @ViewBuilder
    private var low: some View {
        VStack(spacing: 0) {
            if let part, picking {
                PassDays(form: form, which: part, weekStart: weekStart, onDay: onDay)
                    .id(part)
            } else {
                Button { onPart(.keep) } label: {
                    HStack(spacing: 8) {
                        Text("Doesn\u{2019}t pause").foregroundStyle(.secondary)
                        Spacer(minLength: 8)
                        Text(keepLabel).fontWeight(.medium).lineLimit(1)
                        Image(systemName: "chevron.right")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .rotationEffect(.degrees(part == .keep ? 90 : 0))
                            .accessibilityHidden(true)
                    }
                    .font(.subheadline)
                    .padding(.horizontal, 16)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(part == .keep ? "Open" : "Closed")
                if part == .keep { keepList }
            }
        }
    }

    @ViewBuilder
    private func half(_ which: PassPart, label: String, day: DayString?) -> some View {
        let isToday = day == form.today
        let words = VStack(alignment: .leading, spacing: 1) {
            Text(label)
                .font(.footnote.weight(part == which ? .medium : .regular))
                .foregroundStyle(part == which ? .primary : .secondary)
            Text(day.map { isToday ? "Today" : Self.monthDay($0) } ?? "Open")
                .font(.system(size: dayFont, weight: day == nil ? .medium : .semibold))
                .tracking(-0.8)
                .monospacedDigit()
                .minimumScaleFactor(0.6)
                .foregroundStyle(day == nil || (picking && part != which) ? .secondary : .primary)
            Text(day.map { isToday ? PlannerFormat.shortDate($0) : Self.weekday($0) } ?? "Until you\u{2019}re back")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .lineLimit(1)
        .padding(which == .leave ? .leading : .trailing, 16)
        .padding(.top, 14)
        .padding(.bottom, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)

        if which == .leave && form.underWay {
            words
        } else {
            Button { onPart(which) } label: { words }
                .buttonStyle(.plain)
                .accessibilityHint(part == which ? "Closes the days" : "Pick a day")
        }
    }

    private static func monthDay(_ day: DayString) -> String {
        day.localDate().formatted(.dateTime.month(.abbreviated).day())
    }

    private static func weekday(_ day: DayString) -> String {
        day.localDate().formatted(.dateTime.weekday(.wide))
    }
}

/// The line along the pass's top, the trip's length between its two halves. On
/// a trip it fills with lime as the days go; with no day back its second half
/// is dotted.
private struct PassRail: View {
    var form: VacationForm

    var body: some View {
        HStack(spacing: 10) {
            line(share: form.along.first, dotted: false)
                .overlay(alignment: .leading) { stop(form.onTrip ? Color.accentColor : .primary) }
            Text(form.length)
                .font(.footnote.monospacedDigit())
                .foregroundStyle(.secondary)
                .fixedSize()
            line(share: form.along.second, dotted: form.endsOn == nil)
                .overlay(alignment: .trailing) { if form.endsOn != nil { stop(.primary) } }
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
    }

    private func stop(_ color: Color) -> some View {
        RoundedRectangle(cornerRadius: 2, style: .continuous).fill(color).frame(width: 7.5, height: 7.5)
    }

    private func line(share: Double, dotted: Bool) -> some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                TearLine()
                    .stroke(dotted ? Color.secondary.opacity(0.6) : ShellColors.hairline,
                            style: StrokeStyle(lineWidth: 1.5, dash: dotted ? [3, 4] : []))
                if share > 0 {
                    Capsule().fill(Color.accentColor).frame(width: geo.size.width * share, height: 1.5)
                }
            }
        }
        .frame(height: 8)
        .accessibilityHidden(true)
    }
}

/// A straight line across the middle, for dashes.
private struct TearLine: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        return path
    }
}

/// One half of the ticket: round outer corners, and a quarter of a notch bitten
/// from each corner on the tear. The path stays open along the tear, so its
/// stroke draws no line there.
struct PassHalf: Shape {
    var isTop: Bool
    var radius: CGFloat = 20
    var notch: CGFloat = 7

    func path(in rect: CGRect) -> Path {
        let w = rect.width, h = rect.height
        let r = min(radius, w / 2, max(0, h - notch))
        var path = Path()
        path.move(to: CGPoint(x: notch, y: h))
        path.addRelativeArc(center: CGPoint(x: 0, y: h), radius: notch, startAngle: .degrees(0), delta: .degrees(-90))
        path.addLine(to: CGPoint(x: 0, y: r))
        path.addRelativeArc(center: CGPoint(x: r, y: r), radius: r, startAngle: .degrees(180), delta: .degrees(90))
        path.addLine(to: CGPoint(x: w - r, y: 0))
        path.addRelativeArc(center: CGPoint(x: w - r, y: r), radius: r, startAngle: .degrees(270), delta: .degrees(90))
        path.addLine(to: CGPoint(x: w, y: h - notch))
        path.addRelativeArc(center: CGPoint(x: w, y: h), radius: notch, startAngle: .degrees(-90), delta: .degrees(-90))
        let placed = isTop ? path : path.applying(CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: h))
        return placed.offsetBy(dx: rect.minX, dy: rect.minY)
    }
}

private struct PassHalfFace: View {
    var isTop: Bool

    var body: some View {
        ZStack {
            PassHalf(isTop: isTop).fill(ShellColors.face)
            PassHalf(isTop: isTop).stroke(ShellColors.hairline, lineWidth: 0.5)
        }
    }
}

/// Five weeks from this one, not a month, so a trip over New Year is one
/// stretch.
private struct PassDays: View {
    var form: VacationForm
    var which: PassPart
    var weekStart: WeekStartDay
    var onDay: (DayString?) -> Void

    private static let weeks = 5
    /// How far an arrow goes: one week stays in view.
    private static let step = 4
    @State private var week: Int

    init(form: VacationForm, which: PassPart, weekStart: WeekStartDay, onDay: @escaping (DayString?) -> Void) {
        self.form = form
        self.which = which
        self.weekStart = weekStart
        self.onDay = onDay
        let chosen = (which == .back ? form.endsOn : nil) ?? form.startsOn
        let ahead = VacationForm.gap(weekStartOf(form.today, weekStart), chosen) / 7
        _week = State(initialValue: ahead < Self.weeks ? 0 : ahead - 1)
    }

    var body: some View {
        let from = weekStartOf(form.today, weekStart).adding(days: week * 7)
        let days = (0..<(Self.weeks * 7)).map { from.adding(days: $0) }
        let last = days[days.count - 1]
        let oneMonth = from.month == last.month
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Text(oneMonth ? from.localDate().formatted(.dateTime.month(.wide))
                     : "\(Self.month(from)) to \(Self.month(last))")
                    .font(.subheadline.weight(.semibold))
                Spacer(minLength: 8)
                if which == .back {
                    Button { onDay(nil) } label: {
                        Text("Leave open")
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(form.endsOn == nil ? .primary : .secondary)
                            .padding(.horizontal, 10)
                            .frame(height: 32)
                            .background {
                                if form.endsOn == nil {
                                    RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Self.wash)
                                }
                            }
                            .frame(height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(form.endsOn == nil ? .isSelected : [])
                }
                arrow("chevron.left", label: "Earlier", enabled: week > 0) { week = max(0, week - Self.step) }
                arrow("chevron.right", label: "Later", enabled: true) { week += Self.step }
            }
            .padding(.leading, 6)
            HStack(spacing: 0) {
                ForEach(0..<7, id: \.self) { i in
                    Text(PlannerFormat.narrowWeekday(days[i]))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(.bottom, 3)
            .accessibilityHidden(true)
            ForEach(0..<Self.weeks, id: \.self) { row in
                HStack(spacing: 0) {
                    ForEach(0..<7, id: \.self) { column in
                        let index = row * 7 + column
                        let day = days[index]
                        cell(day, column: column, named: day.day == 1 || (index == 0 && !oneMonth))
                    }
                }
            }
        }
        .padding(.horizontal, 10)
        .padding(.bottom, 10)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }

    private static let wash = Color.primary.opacity(0.07)

    private static func month(_ day: DayString) -> String {
        day.localDate().formatted(.dateTime.month(.abbreviated))
    }

    private func arrow(_ symbol: String, label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
                .frame(width: 40, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.3)
        .accessibilityLabel(label)
    }

    private func cell(_ day: DayString, column: Int, named: Bool) -> some View {
        let isStart = day == form.startsOn
        let isEnd = day == form.endsOn
        let chosen = isStart || isEnd
        let enabled = day >= form.firstDay(for: which)
        let inside = form.endsOn.map { day > form.startsOn && day < $0 } ?? false
        return Button { onDay(day) } label: {
            VStack(spacing: -1) {
                if named { Text(Self.month(day)).font(.system(size: 10)) }
                Text(PlannerFormat.dayNumber(day))
                    .font(.callout.monospacedDigit().weight(chosen ? .semibold : .regular))
            }
            .foregroundStyle(chosen && enabled ? Color(.systemBackground) : Color.primary)
            .opacity(enabled || chosen ? 1 : 0.3)
            .frame(width: 36, height: 36)
            .background {
                if chosen {
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(enabled ? Color.primary : Color.primary.opacity(0.1))
                }
            }
            .frame(maxWidth: .infinity, minHeight: 42)
            .background {
                // The stretch between the two days, meeting each at its middle.
                HStack(spacing: 0) {
                    Rectangle().fill(inside || (isEnd && column > 0) ? Self.wash : .clear)
                    Rectangle().fill(inside || (isStart && form.endsOn != nil && column < 6) ? Self.wash : .clear)
                }
                .frame(height: 34)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(PlannerFormat.spokenHeading(day, isToday: day == form.today))
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}

/// One thing the trip can leave unpaused: a habit, or a routine or project
/// whose row ends in the key that unfolds it.
private struct KeepRow: View {
    var title: String
    var box: KeepState
    var hint: String?
    /// Nil when there is nothing to unfold.
    var isOpen: Bool?
    var unfold: () -> Void = {}
    var toggle: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Button(action: toggle) {
                HStack(spacing: 10) {
                    RoundedRectangle(cornerRadius: 5, style: .continuous)
                        .fill(box == .on ? Color.accentColor : .clear)
                        .strokeBorder(box == .on ? Color.clear : Color.secondary.opacity(0.5), lineWidth: 1)
                        .overlay {
                            if box != .off {
                                Image(systemName: box == .on ? "checkmark" : "minus")
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(box == .on ? Color.black : Color.primary)
                            }
                        }
                        .frame(width: 18, height: 18)
                    Text(title).font(.subheadline).lineLimit(1)
                    Spacer(minLength: 8)
                }
                .padding(.leading, 16)
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(box == .on ? .isSelected : [])
            .accessibilityValue(box == .some ? hint ?? "" : "")
            if let hint {
                if let isOpen {
                    Button(action: unfold) {
                        HStack(spacing: 6) {
                            Text(hint).font(.footnote.monospacedDigit())
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold))
                                .rotationEffect(.degrees(isOpen ? 90 : 0))
                        }
                        .foregroundStyle(.secondary)
                        .padding(.leading, 16)
                        .padding(.trailing, 16)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("What\u{2019}s in \(title), \(hint)")
                    .accessibilityValue(isOpen ? "Open" : "Closed")
                } else {
                    Text(hint).font(.footnote).foregroundStyle(.secondary).padding(.trailing, 30)
                }
            }
        }
    }
}
