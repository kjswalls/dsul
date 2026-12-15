import Foundation

// (Mobile overhaul R3) The Undo after a chat card's "Do it": the writes that
// take every row the card applied back, as one step, and the pill's words
// ("Made 3 changes · Undo", MoveUndo.swift's pill).
//
// No TS twin: the web undoes an accepted card through its store's history,
// which the phone has no copy of. So, as MoveUndo.swift does for a swipe, the
// inverse is worked out here from what each row touched as it was just before
// that row ran, and every step is a write the phone already sends (the
// ProposalItemStep and ProposalContainerStep intents the card itself applies
// through, Proposal.swift). A row whose effect can't be put back (a delete, a
// streak reset, an item let go) means no Undo at all: never half an undo.
// The tally a card PATCHed is not sent again or taken back.

/// What one applied row did, with what it touched as it was just before.
public enum CardApplied: Sendable, Hashable {
    /// A new item (a task, a habit, a custom-type item, a subtask), by the id
    /// the phone made for it.
    case created(UUID)
    /// Steps on an existing item: the item before them, the routines and
    /// seasons it was in ("routine:<id>", "season:<id>"), and its goal roles
    /// (goal id to "member" | "milestone" | "checkin").
    case item(before: Item, memberships: Set<String>, goalRoles: [String: String], steps: [ProposalItemStep])
    /// A new container, and (a project's) the members it re-filed as they
    /// were before.
    case newContainer(kind: String, id: String, refiled: [Item])
    /// Steps on an existing container, which was `before`.
    case container(before: CardContainerBefore, steps: [ProposalContainerStep])
}

/// A container's fields a card can change, as they were before it.
public struct CardContainerBefore: Sendable, Hashable {
    public var kind: String
    public var id: String
    public var name: String
    public var notes: String?
    public var why: String?
    public var usualTime: String?
    /// A routine's pause: paused at all, and its exclusive end.
    public var paused: Bool
    public var pausedUntil: String?
    /// A season's or a goal's state.
    public var state: String?
    public var startsOn: String?
    public var endsOn: String?
    public var targetOn: String?

    public init(kind: String, id: String, name: String, notes: String? = nil, why: String? = nil,
                usualTime: String? = nil, paused: Bool = false, pausedUntil: String? = nil, state: String? = nil,
                startsOn: String? = nil, endsOn: String? = nil, targetOn: String? = nil) {
        self.kind = kind
        self.id = id
        self.name = name
        self.notes = notes
        self.why = why
        self.usualTime = usualTime
        self.paused = paused
        self.pausedUntil = pausedUntil
        self.state = state
        self.startsOn = startsOn
        self.endsOn = endsOn
        self.targetOn = targetOn
    }
}

/// One write of a card's Undo, in order.
public enum CardUndoStep: Sendable, Hashable {
    /// A row the card made, deleted (to the Trash, as any delete).
    case deleteItem(UUID)
    /// Steps putting an existing item back.
    case item(UUID, [ProposalItemStep])
    /// A container the card made, deleted.
    case deleteContainer(kind: String, id: String)
    /// Steps putting an existing container back.
    case container(kind: String, id: String, [ProposalContainerStep])
}

/// The writes that undo `applied` (in the order the rows ran), last row
/// first; nil when any row can't be put back. Rows that turn out to have
/// changed nothing add nothing, so the answer may be empty (then there is
/// nothing to offer).
public func cardUndoSteps(_ applied: [CardApplied]) -> [CardUndoStep]? {
    var out: [CardUndoStep] = []
    for row in applied.reversed() {
        guard let steps = undo(row) else { return nil }
        out.append(contentsOf: steps)
    }
    return out
}

private func undo(_ row: CardApplied) -> [CardUndoStep]? {
    switch row {
    case .created(let id):
        return [.deleteItem(id)]
    case .newContainer(let kind, let id, let refiled):
        // A project's members go back to the project each was in, before the
        // project goes; a routine's, a season's or a goal's memberships go
        // with the container.
        var steps: [CardUndoStep] = []
        if kind == "project" {
            for item in refiled where item.projectId?.lowercased() != id.lowercased() {
                steps.append(.item(item.id, [.project(id: item.projectId, name: item.project)]))
            }
        }
        steps.append(.deleteContainer(kind: kind, id: id))
        return steps
    case .item(let before, let memberships, let goalRoles, let steps):
        guard let back = undoItemSteps(steps, before: before, memberships: memberships, goalRoles: goalRoles)
        else { return nil }
        return back.isEmpty ? [] : [.item(before.id, back)]
    case .container(let before, let steps):
        guard let back = undoContainerSteps(steps, before: before) else { return nil }
        return back.isEmpty ? [] : [.container(kind: before.kind, id: before.id, back)]
    }
}

private func nonEmpty(_ s: String?) -> String? {
    guard let s, !s.isEmpty else { return nil }
    return s
}

/// The item's own steps, put back: each field to what it was; its day, part
/// of day and time together, once, after the rest.
func undoItemSteps(_ steps: [ProposalItemStep], before: Item, memberships: Set<String>,
                   goalRoles: [String: String]) -> [ProposalItemStep]? {
    var out: [ProposalItemStep] = []
    var touchedDate = false
    var touchedTime = false
    func add(_ step: ProposalItemStep) { if !out.contains(step) { out.append(step) } }
    for step in steps {
        switch step {
        case .title:
            add(.title(before.title))
        case .notes:
            add(.notes(before.notes))
        case .priority:
            add(.priority(before.priority))
        case .move, .unschedule:
            touchedDate = true
        case .schedule:
            touchedDate = true
            touchedTime = true
        case .time:
            touchedTime = true
        case .repeats:
            let f = nonEmpty(before.repeatFrequency) ?? "none"
            add(.repeats(frequency: f, days: f == "custom" ? before.repeatDays : nil,
                         monthDay: f == "monthly" ? before.repeatMonthDay : nil))
        case .timesPerDay:
            add(.timesPerDay(before.timesPerDay ?? 1))
        case .complete(let date, let done):
            guard let day = DayString(date) else { continue }
            let was = isRowDone(before, on: day)
            if was != done { add(.complete(date: date, done: was)) }
        case .skip(let date, let skipped):
            guard let day = DayString(date) else { continue }
            let was = isRowSkipped(before, on: day)
            if was != skipped { add(.skip(date: date, skipped: was)) }
        case .pause, .resume:
            if before.pausedAt != nil {
                add(.pause(until: before.pausedUntil))
            } else if case .pause = step {
                add(.resume)
            }
        case .project:
            add(.project(id: before.projectId, name: before.project))
        case .collect(let kind, let containerId, let member):
            let was = memberships.contains("\(kind):\(containerId)")
            if was != member { add(.collect(kind: kind, containerId: containerId, member: was)) }
        case .goal(let goalId, let member, let role):
            let held = goalRoles[goalId] ?? goalRoles.first { $0.key.lowercased() == goalId.lowercased() }?.value
            if member {
                if let held {
                    // A role changed (none sent is a plain member, as the
                    // server reads it): the one it had. The same: nothing.
                    if (role ?? "member") != held { add(.goal(goalId: goalId, member: true, role: held)) }
                } else {
                    add(.goal(goalId: goalId, member: false, role: nil))
                }
            } else if let held {
                add(.goal(goalId: goalId, member: true, role: held))
            }
        case .letGo:
            // Nothing puts a let-go item back to open: no undo.
            if before.status != "cancelled" { return nil }
        case .delete, .resetStreak:
            return nil
        }
    }
    let bucket: ColumnWrite = nonEmpty(before.timeBucket).map { .set($0) } ?? .clear
    let time = nonEmpty(before.startTime).map { String($0.prefix(5)) }
    if touchedDate {
        if let date = nonEmpty(before.startDate) {
            if let time {
                out.append(.schedule(date: date, startTime: time))
            } else {
                out.append(.move(date))
                // Unscheduling clears the bucket too, so a bucketed item gets it back
                // even when the card never touched its time.
                if touchedTime || nonEmpty(before.timeBucket) != nil {
                    out.append(.time(bucket: bucket, startTime: .clear))
                }
            }
        } else {
            out.append(.unschedule)
        }
    } else if touchedTime {
        out.append(.time(bucket: bucket, startTime: time.map { .set($0) } ?? .clear))
    }
    return out
}

/// A container's steps, put back.
func undoContainerSteps(_ steps: [ProposalContainerStep], before: CardContainerBefore) -> [ProposalContainerStep]? {
    var out: [ProposalContainerStep] = []
    func add(_ step: ProposalContainerStep) { if !out.contains(step) { out.append(step) } }
    for step in steps {
        switch step {
        case .rename:
            add(.rename(before.name))
        case .notes:
            add(.notes(before.notes))
        case .why:
            add(.why(before.why))
        case .usualTime:
            add(.usualTime(before.usualTime))
        case .pause, .resume:
            if before.paused {
                add(.pause(until: before.pausedUntil))
            } else if case .pause = step {
                add(.resume)
            }
        case .seasonState:
            add(.seasonState(before.state ?? "auto"))
        case .seasonDates, .seasonDatesExact:
            add(.seasonDatesExact(startsOn: before.startsOn, endsOn: before.endsOn))
        case .goalState:
            add(.goalState(before.state ?? "active"))
        case .goalWindow, .goalWindowExact:
            add(.goalWindowExact(startsOn: before.startsOn, targetOn: before.targetOn))
        case .delete:
            return nil
        }
    }
    return out
}

/// The pill's words.
public enum CardUndoCopy {
    /// "Made 1 change", "Made 3 changes".
    public static func line(_ changes: Int) -> String {
        changes == 1 ? "Made 1 change" : "Made \(changes) changes"
    }

    /// What the card's foot says once its changes were taken back.
    public static let undone = "Undone. Nothing from this card is left."
}
