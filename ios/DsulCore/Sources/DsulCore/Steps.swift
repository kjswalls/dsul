import Foundation

// A habit's steps: subtasks whose tick is per date, so they reset on every day
// the habit falls on. Port of lib/subtasks.ts `isSubtaskDone` /
// `subtaskProgress` / `STEP_COPY`, lib/item-registry.ts `subtaskTicksPerDay`,
// and the per-date branch lib/planner-store.ts `toggleTaskStatus` takes for a
// step (`isRecurring(task) || subtaskTicksPerDay(parent)`). The server's
// `complete` reads the date for a step the same way (lib/item-intents.ts
// `withStepDays`), so the phone sends the day it ticks on, as for any tick.
// A step's status is never read or written: a tick is its date in its own
// `completedDates`.

/// lib/item-registry.ts `subtaskTicksPerDay`: do `parent`'s subtasks tick per
/// date? Its type says so (`subtasksPerDay`: a habit). Nil (no parent) is no.
public func subtaskTicksPerDay(_ parent: Item?) -> Bool {
    guard let parent else { return false }
    return caps(parent.typeName).subtasksPerDay
}

/// lib/subtasks.ts `isSubtaskDone`: a per-date child reads the date, any other
/// child its status.
public func isSubtaskDone(_ child: Item, perDay: Bool, on dateStr: String) -> Bool {
    if perDay { return child.completedDates.contains(dateStr) }
    return child.status == "completed"
}

/// lib/subtasks.ts `subtaskProgress`: how many of `children` are done on
/// `dateStr`, and how many there are.
public func subtaskProgress(_ children: [Item], perDay: Bool, on dateStr: String) -> (done: Int, total: Int) {
    let done = children.filter { isSubtaskDone($0, perDay: perDay, on: dateStr) }.count
    return (done, children.count)
}

/// A step's tick on `day`: the date flips. Never refused (a step has no skips
/// of its own; a skipped date is refused as any row's is).
public func stepTickIntent(_ step: Item, on day: DayString) -> TickIntent? {
    if isRowSkipped(step, on: day) { return nil }
    return TickIntent(done: !isCompletedOnDate(step.completedDates, day))
}

/// The optimistic step for a step's tick: the date joins or leaves its
/// `completedDates`; its status is untouched.
public func applyingStep(_ intent: TickIntent, to step: Item, on day: DayString) -> Item {
    var next = step
    let key = day.description
    let already = isCompletedOnDate(step.completedDates, day)
    if intent.done && !already {
        next.completedDates.append(key)
    } else if !intent.done && already {
        next.completedDates.removeAll { $0 == key }
    }
    return next
}

/// lib/subtasks.ts `STEP_COPY`: the section's words under a habit.
public enum StepCopy {
    public static let heading = "Steps"
    public static let add = "Add a step"
    public static let finishYes = "Tick it"
    public static let finishNo = "Not now"

    /// After the last open step is ticked, on the day the sheet acts on.
    public static func finishOffer(_ title: String, today: Bool) -> String {
        return today ? "Last step done. Tick \(title) for today?" : "Last step done. Tick \(title) for that day?"
    }
}
