import DsulCore
import SwiftUI
import UIKit

// Mobile overhaul phase 3 on a Today row: the sorting swipe (mock #d-r17, G4)
// and the peek (mock #d-r19). What each offers is the planner's
// (`swipeMoves`, `peekMoves`, Model/RowMovesModel.swift); these only draw it.

extension View {
    /// A Today or Braindump row's sorting swipe and peek, acting on `day`. `surface` is
    /// what the row sits on, which the row carries as it slides so the word
    /// at the edge shows only in the space it leaves.
    func rowMoves(_ item: SampleItem, day: DayString, sheetDay: SheetDay = .selected,
                  surface: Color) -> some View {
        modifier(RowMoves(item: item, day: day, sheetDay: sheetDay, surface: surface))
    }

    /// A Schedule block's peek alone (mobile overhaul R2-1): the row's menu
    /// and card with no sideways swipe, which would fight the grid's scroll
    /// and the drag. `day` is the block's own day.
    func itemPeek(_ item: SampleItem, day: DayString, sheetDay: SheetDay = .selected) -> some View {
        modifier(ItemPeek(item: item, day: day, sheetDay: sheetDay))
    }

    /// A routine fold's peek: its rows in a card, then Open, Tick the next
    /// habit, Skip today and Pause routine.
    func routinePeek(_ section: ListSection, day: DayString) -> some View {
        modifier(RoutinePeekMenu(section: section, day: day))
    }
}

private struct RowMoves: ViewModifier {
    let item: SampleItem
    let day: DayString
    let sheetDay: SheetDay
    let surface: Color

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        let moves = planner.swipeMoves(for: item, on: day)
        content
            .modifier(SortingSwipe(moves: moves, surface: surface,
                                   word: { planner.swipeWord($0, for: item, on: day) },
                                   actionName: { planner.peekLabel($0, for: item, on: day) },
                                   onCommit: { run($0, undoable: true) }))
            .modifier(ItemPeek(item: item, day: day, sheetDay: sheetDay))
    }

    /// A swipe's move offers Undo (mobile overhaul R2-1).
    private func run(_ move: RowMove, undoable: Bool) {
        withAnimation(reduceMotion ? nil : .snappy) {
            planner.runMove(move, on: item.id, day: day, undoable: undoable)
        }
    }
}

/// The peek (mock #d-r19): a still hold lifts the item's card over the
/// blurred day with Open, then the moves that write (`peekMoves`): Tomorrow
/// or Skip today, Back to Braindump, Pick a day, Delete. A menu's move is
/// chosen, so it offers no Undo.
private struct ItemPeek: ViewModifier {
    let item: SampleItem
    let day: DayString
    let sheetDay: SheetDay

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .contextMenu {
                Button("Open", systemImage: "arrow.up.forward.square") {
                    planner.open(item.id, day: sheetDay)
                }
                ForEach(planner.peekMoves(for: item, on: day), id: \.self) { move in
                    if move == .delete { Divider() }
                    Button(planner.peekLabel(move, for: item, on: day),
                           systemImage: SamplePlanner.moveSymbol(move),
                           role: move == .delete ? .destructive : nil) {
                        withAnimation(reduceMotion ? nil : .snappy) {
                            planner.runMove(move, on: item.id, day: day)
                        }
                    }
                }
            } preview: {
                PeekCard(planner: planner, item: item, day: day)
            }
    }
}

/// The swipe itself (G4): no fill and no key, just the word with a fine icon
/// in the space the row leaves: Braindump with the tray at the left edge,
/// Tomorrow with its arrow at the right, Pick a day once pulled further. The
/// word is grey until the commit point, then ink, and the phone ticks there.
/// Done is not a swipe; it stays the row's box.
///
/// The pan is UIKit's (`HorizontalPan`), which only begins on a sideways
/// move, so a List's scroll, a tap on the box or the row, and a still hold's
/// peek all stay theirs.
private struct SortingSwipe: ViewModifier {
    let moves: SwipeMoves
    let surface: Color
    let word: (RowMove) -> String
    /// VoiceOver's name for a swipe's move: the peek's words ("Back to
    /// Braindump"), since the edge's one word alone says too little.
    let actionName: (RowMove) -> String
    let onCommit: (RowMove) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var dx: CGFloat = 0

    func body(content: Content) -> some View {
        let armed = moves.committed(at: Double(dx))
        content
            .background(surface)
            .offset(x: dx)
            .background(alignment: dx >= 0 ? .leading : .trailing) {
                if dx != 0, let move = moves.showing(at: Double(dx)) {
                    Label {
                        Text(word(move))
                    } icon: {
                        Image(systemName: SamplePlanner.moveSymbol(move))
                    }
                    .labelStyle(.titleAndIcon)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(armed == move ? Color.primary : Color.secondary)
                    .lineLimit(1)
                    .padding(.horizontal, 4)
                    .frame(maxHeight: .infinity)
                    .accessibilityHidden(true)
                }
            }
            .gesture(HorizontalPan(allowsRight: moves.right != nil,
                                   allowsLeft: moves.left != nil || moves.farLeft != nil,
                                   onChange: { translation in
                dx = CGFloat(moves.follow(Double(translation)))
            }, onEnd: { translation in
                let move = moves.committed(at: moves.follow(Double(translation)))
                withAnimation(reduceMotion ? nil : .snappy(duration: 0.25)) { dx = 0 }
                if let move { onCommit(move) }
            }))
            .sensoryFeedback(trigger: armed) { _, new in
                new == nil ? nil : .impact(weight: .light)
            }
            .accessibilityActions {
                ForEach([moves.right, moves.left, moves.farLeft].compactMap { $0 }, id: \.self) { move in
                    Button(actionName(move)) { onCommit(move) }
                }
            }
    }
}

/// A pan that begins only when the finger moves more sideways than up or
/// down, toward a side the row has a move on, so a scroll view's vertical
/// pan, a tap and a long press go on as before. A horizontal scroll view
/// around the row (Buckets' paged parts) waits for it to fail: on a row a
/// sideways swipe sorts it, and off the rows, or toward a side with nothing,
/// it pages. Hands the horizontal translation along, and 0 on a cancel.
private struct HorizontalPan: UIGestureRecognizerRepresentable {
    var allowsRight: Bool
    var allowsLeft: Bool
    var onChange: (Double) -> Void
    var onEnd: (Double) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator {
        Coordinator()
    }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        context.coordinator.allowsRight = allowsRight
        context.coordinator.allowsLeft = allowsLeft
        return pan
    }

    func updateUIGestureRecognizer(_ recognizer: UIPanGestureRecognizer, context: Context) {
        context.coordinator.allowsRight = allowsRight
        context.coordinator.allowsLeft = allowsLeft
    }

    func handleUIGestureRecognizerAction(_ recognizer: UIPanGestureRecognizer, context: Context) {
        let dx = Double(recognizer.translation(in: recognizer.view).x)
        switch recognizer.state {
        case .began, .changed: onChange(dx)
        case .ended: onEnd(dx)
        case .cancelled, .failed: onEnd(0)
        default: break
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var allowsRight = false
        var allowsLeft = false

        /// The row's, either way it goes: a side with no move never turns
        /// the tab instead (TabSwipe.swift).
        func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            SideSwipeKeeper.touch = touch
            return true
        }

        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer else { return false }
            let velocity = pan.velocity(in: pan.view)
            guard abs(velocity.x) > abs(velocity.y) * 1.2 else { return false }
            return velocity.x > 0 ? allowsRight : allowsLeft
        }

        /// A sideways-scrolling scroll view's pan (Buckets' pages) waits for
        /// this row's swipe to fail; a vertical one (the List, a page's own
        /// scroll) never does, since this fails at once on an upright move.
        func gestureRecognizer(_ recognizer: UIGestureRecognizer,
                               shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
            guard let scroll = other.view as? UIScrollView, other === scroll.panGestureRecognizer else {
                return false
            }
            return scroll.contentSize.width > scroll.bounds.width + 1
        }
    }
}

/// A peek's card, matched to the web's (components/mobile/peek-overlay.tsx,
/// Kirby's pick of 2026-12-28): the box and the serif title, one quiet line
/// for when and the project, a repeating item's week, then its subtasks and
/// notes. The lift and the menu are the system's, and so is the size: a
/// preview can't scroll, so a long list says how many more there are.
/// Built from values, since a context menu's preview has no environment.
private struct PeekCard: View {
    let title: String
    let done: Bool
    let habit: Bool
    let when: [String]
    let project: (name: String, color: Color)?
    let week: [PeekWeek.Mark]
    let subtasks: [(title: String, done: Bool)]
    let notes: String?

    private static let shown = 8

    init(planner: SamplePlanner, item: SampleItem, day: DayString) {
        title = item.title
        done = planner.isDone(item, on: day)
        habit = item.isHabit
        let repeats = item.recurs
        var line: [String] = []
        if repeats {
            let words = cadenceLabel(item)
            line.append(words == "Daily" ? "Every day" : words)
        } else if let own = item.startDate, !own.isEmpty {
            line.append(day == planner.today ? "Today" : PlannerFormat.shortDate(day))
        }
        if let time = PlannerFormat.rowTime(startMin: item.startMin, durationMin: item.durationMin) {
            line.append(time)
        }
        when = line
        if let name = item.project, !name.isEmpty {
            project = (name, planner.projectAccent(for: name).color)
        } else {
            project = nil
        }
        week = repeats ? PeekWeek.marks(planner: planner, item: item, day: day) : []
        subtasks = planner.subtasks(of: item.id).map { ($0.title, planner.isDone($0, on: day)) }
        let words = item.notes?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        notes = words.isEmpty ? nil : words
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 10) {
                TickBox(done: done, habit: habit)
                VStack(alignment: .leading, spacing: 3) {
                    Text(title)
                        .font(.system(.title3, design: .serif).weight(.semibold))
                        .strikethrough(done)
                        .foregroundStyle(done ? Color.secondary : Color.primary)
                        .lineLimit(3)
                    HStack(spacing: 6) {
                        // A Braindump row has no day to say.
                        if !when.isEmpty {
                            Text(when.joined(separator: " \u{00B7} "))
                                .lineLimit(1)
                        }
                        if let project {
                            if !when.isEmpty { Text(verbatim: "\u{00B7}") }
                            RoundedRectangle(cornerRadius: 3, style: .continuous)
                                .fill(project.color)
                                .frame(width: 9, height: 9)
                            Text(project.name).lineLimit(1)
                        }
                    }
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                }
            }
            if !week.isEmpty { PeekWeek(marks: week) }
            if !subtasks.isEmpty {
                Divider()
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(subtasks.prefix(Self.shown).enumerated()), id: \.offset) { _, subtask in
                        PeekRow(title: subtask.title, done: subtask.done, habit: false)
                    }
                    if subtasks.count > Self.shown {
                        Text("\(subtasks.count - Self.shown) more")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .padding(.leading, 28)
                    }
                }
            }
            if let notes {
                Divider()
                Text(notes)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(6)
            }
        }
        .padding(18)
        .frame(width: 340, alignment: .leading)
        .background(Color(.systemBackground))
    }
}

/// One line of a peek's list: a subtask, or a routine's member.
private struct PeekRow: View {
    let title: String
    let done: Bool
    let habit: Bool

    var body: some View {
        HStack(spacing: 10) {
            TickBox(done: done, habit: habit, diameter: 18)
            Text(title)
                .font(.subheadline)
                .strikethrough(done)
                .foregroundStyle(done ? Color.secondary : Color.primary)
                .lineLimit(1)
        }
    }
}

/// The week round the held day, one mark a day the item falls on (the web's
/// `Week`). A day it doesn't repeat on, or one before it was made, has none:
/// an empty box there would read as missed.
private struct PeekWeek: View {
    struct Mark {
        let letter: String
        let state: Occurrence
        let here: Bool
    }

    let marks: [Mark]

    @MainActor
    static func marks(planner: SamplePlanner, item: SampleItem, day: DayString) -> [Mark] {
        let zone = planner.timeZoneID
        let made = createdDay(item, timeZone: zone)
        let letters = ["S", "M", "T", "W", "T", "F", "S"]
        return weekDays(of: day, planner.settings.weekStartDay).map { date in
            var state = occurrenceOn(item, on: date.description, today: planner.today.description,
                                     timeZone: zone) ?? .absent
            if let made, date < made, state != .done { state = .absent }
            return Mark(letter: letters[date.weekday], state: state, here: date == day)
        }
    }

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(marks.enumerated()), id: \.offset) { _, mark in
                VStack(spacing: 5) {
                    box(mark)
                    Text(mark.letter)
                        .font(.caption.weight(mark.here ? .semibold : .regular))
                        .foregroundStyle(mark.here ? Color.primary : Color.secondary)
                }
                .frame(maxWidth: .infinity)
            }
        }
    }

    private func box(_ mark: Mark) -> some View {
        let shape = RoundedRectangle(cornerRadius: 5, style: .continuous)
        return ZStack {
            if mark.state != .absent {
                if mark.here {
                    shape.strokeBorder(Color.secondary, lineWidth: 1)
                } else {
                    shape.fill(Color(.secondarySystemFill))
                }
            }
            if mark.state == .done {
                Image(systemName: "checkmark").font(.system(size: 9, weight: .bold))
            } else if mark.state == .skipped {
                Image(systemName: "forward.end").font(.system(size: 8)).foregroundStyle(.secondary)
            }
        }
        .frame(width: 18, height: 18)
    }
}

/// A routine fold's peek (mock #d-r19, "Peek a routine"): the fold's rows in
/// a card, then Open (its page in Organize), Tick <the next habit>, Skip
/// today and Pause routine, each only where it writes.
private struct RoutinePeekMenu: ViewModifier {
    let section: ListSection
    let day: DayString

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        if let peek = planner.routinePeek(section, on: day) {
            content
                .contextMenu {
                    Button("Open", systemImage: "arrow.up.forward.square") {
                        planner.openRoutine(peek.routineId)
                    }
                    if let next = peek.next {
                        Button("Tick \(next.title)", systemImage: "checkmark") {
                            animate { planner.toggleRow(next.id, on: day) }
                        }
                    }
                    if !peek.skippable.isEmpty {
                        Button("Skip today", systemImage: "forward.end") {
                            animate { planner.skipRoutine(peek, on: day) }
                        }
                    }
                    if peek.canPause {
                        Button("Pause routine", systemImage: "pause") {
                            animate { planner.pauseRoutine(peek.routineId, until: nil) }
                        }
                    }
                } preview: {
                    RoutinePeekCard(planner: planner, section: section, day: day)
                }
        } else {
            content
        }
    }

    private func animate(_ body: () -> Void) {
        withAnimation(reduceMotion ? nil : .snappy, body)
    }
}

private struct RoutinePeekCard: View {
    let name: String
    let count: String
    let rows: [(title: String, done: Bool, habit: Bool)]

    init(planner: SamplePlanner, section: ListSection, day: DayString) {
        name = section.title
        count = "\(section.doneCount)/\(section.items.count)"
        rows = section.items.prefix(8).map { ($0.title, planner.isDone($0, on: day), $0.isHabit) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text(name)
                    .font(.system(.title3, design: .serif).weight(.semibold))
                    .lineLimit(2)
                Spacer(minLength: 8)
                Text(count)
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    PeekRow(title: row.title, done: row.done, habit: row.habit)
                }
            }
        }
        .padding(18)
        .frame(width: 340, alignment: .leading)
        .background(Color(.systemBackground))
    }
}

/// Pick a day for a Today row (a pull further left, or a peek's Pick a day):
/// the item sheet's day picker, which moves the item to the day picked.
struct PickDaySheet: View {
    let id: UUID
    let from: DayString

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        // `from` is the day after the row's own, where the picker opens.
        let day = from.adding(days: -1)
        DayPickSheet(words: DayPickWords(title: "Pick a day", confirmVerb: "Move to", note: planner.turnNote(id)),
                     initial: planner.firstFreeDay(id, from: from, on: day), earliest: planner.turnNote(id) == nil ? nil : planner.today,
                     quick: [QuickDay(word: "Today", day: planner.today),
                             QuickDay(word: "Tomorrow", day: planner.today.adding(days: 1)),
                             QuickDay(word: "Next week", day: planner.nextWeekStart)],
                     refusal: { planner.turnRefusal(id, to: $0, on: day) }) { picked in
            withAnimation(reduceMotion ? nil : .snappy) { planner.pickDay(id, to: picked, from: day) }
        }
    }
}
