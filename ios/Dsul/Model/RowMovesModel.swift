import DsulCore
import Foundation

// Mobile overhaul phase 3 (mock #d-r17, #d-r12, #d-r19): the moves a Today
// row offers to a sorting swipe and to a peek, the braindump drawer, and a
// drawer row dropped on the day. Every move is a write this planner already
// makes, behind the gate the item sheet asks (`offers`, the port of
// lib/item-verbs.ts's gates plus the server's own): Back to Braindump is
// `unschedule`, Tomorrow is `carry` to `nextDayOf`, Skip today is `skip`, Pick a
// day is `carry` to the day picked (a repeating item moves just that one), Delete is `deleteItem`. Done is not a move:
// it stays the row's box, as on the desktop.

/// Where the braindump drawer is (`SamplePlanner.drawer`).
enum BraindumpDrawer: Hashable, Sendable {
    case closed
    /// Half height above bar D's field; the field stays live.
    case open
    /// Sunk to its header while a row is dragged onto the day, and after a
    /// drop, so the day shows where the row landed. A tap opens it again.
    case strip
}

/// A move on a Today or Braindump row, from a sorting swipe or a peek.
enum RowMove: Hashable, Sendable, CaseIterable {
    /// Back to Braindump: off every day (`unschedule`).
    case braindump
    /// Today: a Braindump row onto today (`move`), where Back to Braindump
    /// would be on a dated one.
    case today
    /// Tomorrow (or "Next day", "Today": `nextDayOf`, as the sheet's bar).
    case nextDay
    /// Skip today: a habit's or a series' left swipe (it comes back on its own);
    /// its Tomorrow and Pick a day move just that one.
    case skip
    /// Pick a day: the day picker, then `move`.
    case pickDay
    /// Delete, after its confirm. A peek's only.
    case delete
}

/// What a row's sorting swipe does: right, left, and pulled further left.
/// A side with nothing doesn't move.
struct SwipeMoves: Hashable, Sendable {
    var right: RowMove?
    var left: RowMove?
    var farLeft: RowMove?

    static let none = SwipeMoves()

    /// Past this far the swipe counts (the commit point: the word turns
    /// from grey to ink and the phone ticks).
    static let commit: Double = 76
    /// Pulled this far left, Pick a day takes Tomorrow's place.
    static let far: Double = 170

    var isEmpty: Bool { right == nil && left == nil && farLeft == nil }

    /// The move a release at `dx` (points, right positive) runs, or nil
    /// short of the commit point.
    func committed(at dx: Double) -> RowMove? {
        if dx >= Self.commit { return right }
        if dx <= -Self.far, let farLeft { return farLeft }
        if dx <= -Self.commit { return left }
        return nil
    }

    /// The word the row's vacated edge shows at `dx`: the side's move, Pick
    /// a day once pulled past `far`.
    func showing(at dx: Double) -> RowMove? {
        if dx > 0 { return right }
        if dx < 0 { return dx <= -Self.far ? (farLeft ?? left) : (left ?? farLeft) }
        return nil
    }

    /// How far the row follows a finger at `dx`: not at all toward a side
    /// with nothing, and with resistance past the last point that counts.
    func follow(_ dx: Double) -> Double {
        if dx > 0 {
            guard right != nil else { return 0 }
            return dx <= Self.commit ? dx : Self.commit + (dx - Self.commit) * 0.35
        }
        if dx < 0 {
            guard left != nil || farLeft != nil else { return 0 }
            let end = farLeft != nil ? Self.far : Self.commit
            return -dx <= end ? dx : -(end + (-dx - end) * 0.35)
        }
        return 0
    }
}

/// (Mobile overhaul R2-1) The Undo toast after a sorting swipe: the line it
/// says ("Moved to Tomorrow") and the writes that put the row back
/// (DsulCore `moveUndoSteps`).
struct MoveUndoToast: Identifiable, Hashable, Sendable {
    let id = UUID()
    let itemId: UUID
    let line: String
    let steps: [MoveUndoStep]
}

/// A peek's Delete, waiting on its confirm: the words are worked out when it
/// is asked, since by the time it is answered the item may be gone.
struct DeleteAsk: Identifiable, Hashable, Sendable {
    let id: UUID
    let title: String
    let message: String
}

/// A routine fold's peek: the habit Tick ticks next, the members Skip today
/// skips, and whether Pause routine may write.
struct RoutinePeek: Hashable, Sendable {
    let routineId: String
    let next: SampleItem?
    let skippable: [UUID]
    let canPause: Bool
}

/// The item page's four moves (Item/ItemFoot.swift), by id: each runs the Today row's move of the same name.
enum FootKeys {
    static let tomorrow = "tomorrow"
    static let braindump = "braindump"
    static let pickDay = "pickDay"
    static let skip = "skip"
    /// The fourth key on a day already skipped.
    static let unskip = "unskip"

    /// The row move a key runs; nil for Unskip, which is the bar's verb.
    static func move(_ id: String) -> RowMove? {
        switch id {
        case tomorrow: return .nextDay
        case braindump: return .braindump
        case pickDay: return .pickDay
        case skip: return .skip
        default: return nil
        }
    }
}

/// One foot key's words and state, Foundation only (the view draws it).
struct FootKeyModel: Hashable, Sendable {
    let id: String
    let word: String
    let systemImage: String
    let enabled: Bool
    /// The item lives where this move goes: the plate's key.
    var here = false
    /// What a press says when the move can't be taken; nil says its name.
    var why: String? = nil

    /// The bubble's words.
    var saying: String { enabled || here ? word : (why ?? word) }
}

extension SamplePlanner {
    // MARK: The item page's foot keys

    /// Does the foot's Pick a day move `item`? Where it carries (a one-off,
    /// one waiting in Braindump too), and on a repeating item whose turn can move, as a peek offers it.
    func footPicksDay(_ item: SampleItem, _ ctx: VerbContext) -> Bool {
        return (movesOneTurn(item) || carries(item, ctx)) && offers(.reschedule, item, ctx)
    }

    /// Does the foot's Tomorrow, tomorrow itself whatever day the page is on, move `item`?
    private func goesToTomorrow(_ item: SampleItem, _ ctx: VerbContext) -> Bool {
        guard movesOneTurn(item) else { return carries(item, ctx) }
        let tomorrow = today.adding(days: 1).description
        guard offers(.reschedule, item, ctx), let turn = occurrenceToMove(item, ctx) else { return false }
        return turn.on != tomorrow && turn.allows(tomorrow)
    }

    /// The item page's moves for `item` on `day`, only those its kind takes
    /// (Kirby 2026-12-30; lib/phone-moves.ts `itemMoves`): the three carries for
    /// a one-off, Skip for a habit or a series, with Tomorrow and Pick a day while
    /// that day's turn can move, none inside a project block. That is asked of the item as if it were still open, so ticking or
    /// skipping it dims its keys in place rather than taking them away. In one
    /// order (Braindump, Tomorrow, Pick a day, Skip, Kirby 2026-12-19: the
    /// swipes' order), each enabled only where its move writes now (the gates the
    /// swipes and the peek ask), with the one the item is in now marked
    /// (DsulCore `itemPlace`). Tomorrow is always tomorrow itself
    /// (`moveToTomorrow`). Skip turns to Unskip on a day already skipped, where
    /// that is offered, and says why where it can't be taken.
    func footKeyModels(for item: SampleItem, on day: DayString) -> [FootKeyModel] {
        let ctx = verbContext(for: item, on: day)
        let place = itemPlace(item, today: today)
        let skipped = isSkipped(item, on: day)
        let skipKey: FootKeyModel
        if skipped && offers(.unskip, item, ctx) {
            skipKey = FootKeyModel(id: FootKeys.unskip, word: "Unskip", systemImage: "arrow.uturn.backward",
                                   enabled: true)
        } else {
            let why = day == today ? "Nothing to skip today" : "Nothing to skip that day"
            skipKey = FootKeyModel(id: FootKeys.skip, word: "Skip", systemImage: Self.moveSymbol(.skip),
                                   enabled: !skipped && offers(.skip, item, ctx), why: why)
        }
        var unfinished = item
        unfinished.status = "pending"
        unfinished.completedDates = []
        unfinished.skippedDates = []
        let openCtx = verbContext(for: unfinished, on: day)
        let takes = [offers(.braindump, unfinished, openCtx), goesToTomorrow(unfinished, openCtx), footPicksDay(unfinished, openCtx),
                     isSkippable(unfinished) && !unfinished.isSubtask]
        guard takes.contains(true) else { return [] }
        let keys = [
            FootKeyModel(id: FootKeys.braindump, word: "Braindump", systemImage: Self.moveSymbol(.braindump),
                         enabled: offers(.braindump, item, ctx), here: place == .braindump),
            FootKeyModel(id: FootKeys.tomorrow, word: "Tomorrow", systemImage: Self.moveSymbol(.nextDay),
                         enabled: goesToTomorrow(item, ctx), here: place == .tomorrow),
            FootKeyModel(id: FootKeys.pickDay, word: "Pick a day", systemImage: Self.moveSymbol(.pickDay),
                         enabled: footPicksDay(item, ctx), here: place == .pick),
            skipKey,
        ]
        // The move the item is already in stays, to hold the mark.
        return zip(keys, takes).filter { key, taken in key.here || taken }.map { $0.0 }
    }

    /// The item page's Tomorrow (lib/phone-moves.ts `pageToTomorrow`): tomorrow
    /// itself, so one planned for next week comes back to tomorrow rather than
    /// going a day further out, as a row's carry would take it. With its Undo.
    func moveToTomorrow(_ id: UUID, day: DayString) {
        guard let item = item(id), goesToTomorrow(item, verbContext(for: item, on: day)) else { return }
        if let done = carry(id, to: today.adding(days: 1).description, on: day) { offerUndo(done, before: item) }
    }

    // MARK: Swipes and peeks

    /// A row's sorting swipe on `day` (mock #d-r17, G4): right is Back to
    /// Braindump where the item takes it, or Today for a row waiting there;
    /// left is Tomorrow, and pulled
    /// further, Pick a day, for a one-off that carries; a habit or a series
    /// swipes left to Skip today instead, and further to Pick a day while
    /// that turn can move (lib/phone-moves.ts `swipeSidesFor`).
    func swipeMoves(for item: SampleItem, on day: DayString) -> SwipeMoves {
        let ctx = verbContext(for: item, on: day)
        let right: RowMove? = offers(.braindump, item, ctx) ? .braindump : offersToday(item, ctx) ? .today : nil
        if carries(item, ctx) && !movesOneTurn(item) {
            return SwipeMoves(right: right, left: .nextDay,
                              farLeft: offers(.reschedule, item, ctx) ? .pickDay : nil)
        }
        let skips = offersSkip(item, ctx, on: day)
        return SwipeMoves(right: right, left: skips ? .skip : nil,
                          farLeft: footPicksDay(item, ctx) ? .pickDay : nil)
    }

    /// Does Today move `item`? One waiting in Braindump, with no day of its
    /// own, that a picked day would take (web's phone-moves.ts `canToday`).
    private func offersToday(_ item: SampleItem, _ ctx: VerbContext) -> Bool {
        return !item.isHabit && (item.startDate ?? "").isEmpty && offers(.reschedule, item, ctx)
    }

    /// Does Tomorrow move `item`? The carry, or for a row with no day to put
    /// off from, Pick a day with tomorrow picked (web's `tomorrowVerb`).
    private func carries(_ item: SampleItem, _ ctx: VerbContext) -> Bool {
        return offers(.nextDay, item, ctx) || offersToday(item, ctx)
    }

    /// Skip today, on a row not skipped yet. Never a habit set aside in
    /// Braindump: it is on no day to skip.
    private func offersSkip(_ item: SampleItem, _ ctx: VerbContext, on day: DayString) -> Bool {
        return offers(.skip, item, ctx) && !isSkipped(item, on: day)
            && !isParkedHabit(item, on: today, timeZone: timeZoneID)
    }

    /// A row's peek on `day` (mock #d-r19), after Open: Today for a Braindump
    /// row, then Tomorrow, Skip today (anything that repeats), Back to Braindump, Pick a day, Delete,
    /// each only where it writes.
    func peekMoves(for item: SampleItem, on day: DayString) -> [RowMove] {
        let ctx = verbContext(for: item, on: day)
        var moves: [RowMove] = []
        let carries = self.carries(item, ctx)
        if offersToday(item, ctx) { moves.append(.today) }
        if carries { moves.append(.nextDay) }
        if !carries || movesOneTurn(item), offersSkip(item, ctx, on: day) { moves.append(.skip) }
        if offers(.braindump, item, ctx) { moves.append(.braindump) }
        if footPicksDay(item, ctx) { moves.append(.pickDay) }
        if offers(.delete, item, ctx) { moves.append(.delete) }
        return moves
    }

    /// The swipe's word at the row's edge: "Braindump", "Tomorrow" (the
    /// sheet's bar word, so "Today" or "Next day" where the carry lands
    /// there), "Skip today" ("Skip" off today), "Pick a day".
    func swipeWord(_ move: RowMove, for item: SampleItem, on day: DayString) -> String {
        switch move {
        case .braindump: return "Braindump"
        default: return peekLabel(move, for: item, on: day)
        }
    }

    /// A peek's menu words.
    func peekLabel(_ move: RowMove, for item: SampleItem, on day: DayString) -> String {
        let ctx = verbContext(for: item, on: day)
        switch move {
        case .braindump: return "Back to Braindump"
        case .today: return "Today"
        case .nextDay: return ItemSheetModel.barLabel(.nextDay, item, ctx)
        case .skip: return ItemSheetModel.barLabel(.skip, item, ctx)
        case .pickDay: return "Pick a day"
        case .delete: return "Delete"
        }
    }

    nonisolated static func moveSymbol(_ move: RowMove) -> String {
        switch move {
        case .braindump: return "tray"
        case .today: return "sun.max"
        case .nextDay: return "arrow.right"
        case .skip: return "forward.end"
        case .pickDay: return "calendar"
        case .delete: return "trash"
        }
    }

    /// Runs `move` on `id`, a row drawn on `day`, asked again here off the
    /// item as it is now. Pick a day opens the picker; Delete asks first.
    /// `undoable` (a sorting swipe's, mobile overhaul R2-1) puts the Undo
    /// toast up once the write took, replacing any toast up now; Pick a day
    /// carries it to the picker's move (`pickDay`).
    func runMove(_ move: RowMove, on id: UUID, day: DayString, undoable: Bool = false) {
        guard let item = item(id) else { return }
        let ctx = verbContext(for: item, on: day)
        switch move {
        case .braindump:
            unschedule(id, on: day)
            if undoable { offerUndo(.braindump, before: item) }
        case .today:
            guard offersToday(item, ctx) else { return }
            self.move(id, to: today.description)
            if undoable { offerUndo(.carried(to: today.description), before: item) }
        case .nextDay:
            guard carries(item, ctx) else { return }
            let done = carry(id, to: nextDayOf(item, ctx), on: day)
            if undoable, let done { offerUndo(done, before: item) }
        case .skip:
            skip(id, on: day)
            if undoable { offerUndo(.skipped(on: day.description), before: item) }
        case .pickDay:
            guard offers(.reschedule, item, ctx) else { return }
            pickDayFromSwipe = undoable
            activeSheet = .pickDay(id, from: day.adding(days: 1))
        case .delete:
            askDelete(id)
        }
    }

    /// The Pick a day sheet's move to `day` of the row drawn on `from` (the selected
    /// day unless said), with Undo when a swipe opened it.
    func pickDay(_ id: UUID, to day: DayString, from: DayString? = nil) {
        let before = item(id)
        let undoable = pickDayFromSwipe
        pickDayFromSwipe = false
        let done = carry(id, to: day.description, on: from ?? selectedDay)
        if undoable, let before, let done { offerUndo(done, before: before) }
    }

    // MARK: One turn of a repeating item

    /// The note under a picker that moves one turn of `id`; nil for an item whose
    /// own date moves.
    func turnNote(_ id: UUID) -> String? {
        return item(id).map(movesOneTurn) == true ? ItemSheetModel.justThisOne : nil
    }

    /// Why the turn of `id` drawn on `day` can't go to `target`, in the picker's
    /// words; nil when it can, and for an item whose own date moves.
    func turnRefusal(_ id: UUID, to target: DayString, on day: DayString) -> String? {
        guard let item = item(id), movesOneTurn(item) else { return nil }
        guard let turn = occurrenceToMove(item, verbContext(for: item, on: day)) else { return "Can\u{2019}t move this one" }
        let date = target.description
        if date == turn.on { return "Already on " + formatTargetDay(date) }
        if turn.allows(date) { return nil }
        return date < today.description ? "That day has gone by" : "Already has " + item.title
    }

    /// Where the picker opens: the first day from `from` the turn can go to, within
    /// the month; `from` itself for an item whose own date moves.
    func firstFreeDay(_ id: UUID, from: DayString, on day: DayString) -> DayString {
        let start = turnNote(id) == nil ? from : max(from, today)
        return (0..<31).lazy.map { start.adding(days: $0) }.first { self.turnRefusal(id, to: $0, on: day) == nil } ?? start
    }

    /// The day the turn of `item` on `day` was moved from ("Fri"), or nil.
    func cameFrom(_ item: SampleItem, on day: DayString) -> String? {
        return movedFrom(item, on: day.description).map { dayWord($0, beside: day.description) }
    }

    // MARK: Undo (mobile overhaul R2-1)

    /// Puts the Undo toast up for `done`, if the write took (the item moved
    /// off `before`) and DsulCore finds a way back (`moveUndoSteps`). A move
    /// that wrote nothing leaves any toast up now alone.
    private func offerUndo(_ done: SortingMoveDone, before: SampleItem) {
        guard let after = item(before.id), after != before,
              let steps = moveUndoSteps(done, before: before) else { return }
        // Back to Braindump is a write of its own, with a gate of its own (a
        // series or a milestone can't go back).
        if steps.contains(.unschedule), !offers(.braindump, after, verbContext(for: after, on: today)) { return }
        let line = MoveUndoCopy.line(done, today: today, dayName: { PlannerFormat.shortDate($0) })
        moveUndo = MoveUndoToast(itemId: before.id, line: line, steps: steps)
    }

    /// The toast's Undo: its writes in order, each the planner's ordinary
    /// write (an optimistic step, then PlannerSync's queue and its rebase
    /// rules), so a refusal puts the row back and says so as any write does.
    /// The move back is not asked the carry's gate again (a day the row came
    /// from may be behind today); the server asks its own.
    func undoMove(_ toast: MoveUndoToast) {
        if moveUndo?.id == toast.id { moveUndo = nil }
        for step in toast.steps {
            guard let i = items.firstIndex(where: { $0.id == toast.itemId }) else { return }
            let before = items[i]
            switch step {
            case .move(let date):
                let after = moving(before, to: date)
                guard after != before else { continue }
                items[i] = after
                sync?.enqueue(.move(id: before.id, date: date), snapshot: before)
            case .schedule(let date, let startTime):
                let after = placing(before, on: date, startMin: minutesOfClock(startTime))
                guard after != before else { continue }
                items[i] = after
                sync?.enqueue(.schedule(id: before.id, date: date, startTime: startTime), snapshot: before)
            case .bucket(let bucket):
                edit(before.id, .time(bucket: .set(bucket), startTime: nil, duration: nil))
            case .unskip(let date):
                guard let day = DayString(date) else { continue }
                unskip(before.id, on: day)
            case .unschedule:
                unschedule(before.id, on: today)
            case .moveDay(let from, let to):
                moveTurn(before.id, from: from, to: to)
            }
        }
    }

    /// The toast going by itself, or a tap off it: only the one still up.
    func dismissMoveUndo(_ id: UUID) {
        if moveUndo?.id == id { moveUndo = nil }
    }

    /// Delete's confirm: "Delete task?", the type's words and how many
    /// subtasks go with it, as the item sheet asks it.
    func askDelete(_ id: UUID) {
        guard let item = item(id), canWrite(.delete) else { return }
        let typeCaps = caps(for: item)
        let childCount = ItemSheetModel.cascadeCount(item, in: items)
        deleteAsk = DeleteAsk(id: id, title: ItemSheetModel.deleteConfirmTitle(typeLabel: typeCaps.label),
                              message: ItemSheetModel.deleteConfirmMessage(item, typeCaps, childCount: childCount))
    }

    /// The confirm's Delete.
    func confirmDelete(_ ask: DeleteAsk) {
        deleteAsk = nil
        deleteItem(ask.id)
    }

    // MARK: A routine fold's peek

    /// The routine id behind a List section ("routine:<id>"), or nil.
    nonisolated static func routineId(of section: ListSection) -> String? {
        guard section.kind == .routine, section.id.hasPrefix("routine:") else { return nil }
        return String(section.id.dropFirst("routine:".count))
    }

    /// A routine fold's peek on `day`: the first member still open that the
    /// tick takes (in the fold's order), every open member Skip today takes,
    /// and Pause routine where the server takes it.
    func routinePeek(_ section: ListSection, on day: DayString) -> RoutinePeek? {
        guard let routineId = Self.routineId(of: section) else { return nil }
        let open = section.items.filter { !isDone($0, on: day) && !isSkipped($0, on: day) }
        let next = open.first { offers(.tick, $0, verbContext(for: $0, on: day)) }
        let skippable = open.filter { offers(.skip, $0, verbContext(for: $0, on: day)) }.map(\.id)
        return RoutinePeek(routineId: routineId, next: next, skippable: skippable,
                           canPause: canWrite(kind: .routine, action: .pause))
    }

    /// Skip today on a routine: each open member that takes it, one write
    /// each, as the phone has no bulk item route.
    func skipRoutine(_ peek: RoutinePeek, on day: DayString) {
        for id in peek.skippable { skip(id, on: day) }
    }

    /// Open on a routine fold: the routine's page, pushed on Today's stack
    /// (phase 4), or shown by Organize where the tab holds no pages.
    func openRoutine(_ routineId: String) {
        openContainer(.routine, id: routineId)
    }

    // MARK: The drawer

    /// Today's top-left key: the drawer opens, or closes when it is up.
    func toggleDrawer() {
        drawer = drawer == .closed ? .open : .closed
    }

    /// A drawer row dropped on the selected day in List or Buckets: carried
    /// to that day (`move`, as the sheet's Schedule ▸ a day, Anytime when it
    /// had no part of day), then, dropped on a part of day's page or its stop
    /// on the track, filed there (the Time chip's write). Ends the drag's hold on fetched data:
    /// the drop has landed.
    func placeOnDay(_ id: UUID, bucket: DayBucket?) {
        DragHold.shared.releaseNow()
        guard let dropped = item(id) else { return }
        if dropped.isHabit {
            bringBack(dropped, at: bucket.map { .time(bucket: .set($0.rawValue), startTime: .clear, duration: nil) })
            return
        }
        move(id, to: selectedDay.description)
        // Filed in the part dropped on unless it is there already. Anytime
        // too: `moving` keeps a part the row still carries, so a row dropped
        // on Anytime would otherwise land in its old part.
        guard let bucket, let moved = item(id),
              DayString(moved.startDate ?? "") == selectedDay,
              moved.timeBucket != bucket.rawValue else { return }
        let edit = ItemEdit.time(bucket: .set(bucket.rawValue), startTime: nil, duration: nil)
        if canEdit(edit, moved) { self.edit(id, edit) }
    }
}
