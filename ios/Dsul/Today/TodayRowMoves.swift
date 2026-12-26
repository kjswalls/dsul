import DsulCore
import SwiftUI
import UIKit

// Mobile overhaul phase 3 on a Today row: the sorting swipe (mock #d-r17, G4)
// and the peek (mock #d-r19). What each offers is the planner's
// (`swipeMoves`, `peekMoves`, Model/RowMovesModel.swift); these only draw it.

extension View {
    /// A Today row's sorting swipe and peek, acting on `day`. `surface` is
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

    private var enabled: Bool { allowsRight || allowsLeft }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator {
        Coordinator()
    }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        pan.isEnabled = enabled
        context.coordinator.allowsRight = allowsRight
        context.coordinator.allowsLeft = allowsLeft
        return pan
    }

    func updateUIGestureRecognizer(_ recognizer: UIPanGestureRecognizer, context: Context) {
        recognizer.isEnabled = enabled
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

/// A peek's card (mock #d-r19, "Peek an item"): the item without its notes:
/// the box and the serif title, the day, time and project, and its subtasks.
/// Built from values, since a context menu's preview has no environment.
private struct PeekCard: View {
    let title: String
    let done: Bool
    let habit: Bool
    let dayLabel: String
    let time: String?
    let project: (name: String, color: Color)?
    let subtasks: [(title: String, done: Bool)]
    let typeLabel: String

    init(planner: SamplePlanner, item: SampleItem, day: DayString) {
        title = item.title
        done = planner.isDone(item, on: day)
        habit = item.isHabit
        dayLabel = day == planner.today ? "Today" : PlannerFormat.shortDate(day)
        time = PlannerFormat.rowTime(startMin: item.startMin, durationMin: item.durationMin)
        if let name = item.project, !name.isEmpty {
            project = (name, planner.projectAccent(for: name).color)
        } else {
            project = nil
        }
        subtasks = planner.subtasks(of: item.id).prefix(5).map { ($0.title, planner.isDone($0, on: day)) }
        typeLabel = planner.typeLabel(for: item)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(typeLabel)
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Capsule().fill(Color(.secondarySystemFill)))
            HStack(alignment: .center, spacing: 10) {
                TickBox(done: done, habit: habit)
                Text(title)
                    .font(.system(.title3, design: .serif).weight(.semibold))
                    .strikethrough(done)
                    .foregroundStyle(done ? Color.secondary : Color.primary)
                    .lineLimit(3)
            }
            HStack(spacing: 6) {
                chip(Text(dayLabel), symbol: "calendar")
                if let time { chip(Text(time), symbol: "clock") }
                if let project {
                    HStack(spacing: 5) {
                        Circle().fill(project.color).frame(width: 7, height: 7)
                        Text(project.name).lineLimit(1)
                    }
                    .modifier(PeekChipStyle())
                }
            }
            if !subtasks.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(subtasks.enumerated()), id: \.offset) { _, subtask in
                        HStack(spacing: 10) {
                            TickBox(done: subtask.done, habit: false, diameter: 18)
                            Text(subtask.title)
                                .font(.subheadline)
                                .strikethrough(subtask.done)
                                .foregroundStyle(subtask.done ? Color.secondary : Color.primary)
                                .lineLimit(1)
                        }
                    }
                }
            }
        }
        .padding(18)
        .frame(width: 320, alignment: .leading)
        .background(Color(.systemBackground))
    }

    private func chip(_ text: Text, symbol: String) -> some View {
        HStack(spacing: 4) {
            Image(systemName: symbol)
            text.lineLimit(1)
        }
        .modifier(PeekChipStyle())
    }
}

private struct PeekChipStyle: ViewModifier {
    func body(content: Content) -> some View {
        content
            .font(.caption)
            .foregroundStyle(.primary)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(Color(.secondarySystemFill)))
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
            Text("Routine")
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Capsule().fill(Color(.secondarySystemFill)))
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
                    HStack(spacing: 10) {
                        TickBox(done: row.done, habit: row.habit, diameter: 18)
                        Text(row.title)
                            .font(.subheadline)
                            .strikethrough(row.done)
                            .foregroundStyle(row.done ? Color.secondary : Color.primary)
                            .lineLimit(1)
                    }
                }
            }
        }
        .padding(18)
        .frame(width: 320, alignment: .leading)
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
        DayPickSheet(words: DayPickWords(title: "Pick a day", confirmVerb: "Move to", note: nil),
                     initial: from, earliest: nil,
                     quick: [QuickDay(word: "Today", day: planner.today),
                             QuickDay(word: "Tomorrow", day: planner.today.adding(days: 1)),
                             QuickDay(word: "Next week", day: planner.nextWeekStart)]) { day in
            withAnimation(reduceMotion ? nil : .snappy) { planner.pickDay(id, to: day) }
        }
    }
}
