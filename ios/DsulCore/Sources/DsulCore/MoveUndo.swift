import Foundation

// Mobile overhaul round 2 (R2-1, "Moves everywhere"): the Undo after a sorting
// swipe, as the one-line toast above bar D's field says it ("Moved to Tomorrow
// · Undo") and the writes that put the row back.
//
// No TS twin: the phone web's toast (R2-1 web) undoes through the store's own
// history, which the iPhone has no copy of. So the inverse is worked out here
// from the item as it was before the move, and every step is a write the
// phone already sends (POST /api/app/items/:id `move`, `schedule`, `time`,
// `skip`, `unschedule`, `moveDay`), behind the same rebase rules as any other write (PlannerSync). The
// moves it inverts are VerbWrites.swift's `moving`, `unscheduling` and
// `skipping` (lib/planner-store.ts moveTaskToDate, unscheduleTask,
// setItemSkipped); keep the three in step.

/// A sorting move that took, as the toast and its Undo need it.
public enum SortingMoveDone: Hashable, Sendable {
    /// Back to Braindump (`unscheduling`).
    case braindump
    /// Today, Tomorrow, or a day picked (`moving` to `date`).
    case carried(to: String)
    /// Skip today on `date` (`skipping`).
    case skipped(on: String)
    /// One turn of a repeating item, the one the repeat gave `from`, off the day
    /// it was on (`was`) to another (`movingDay`).
    case turn(from: String, was: String, to: String)
}

/// One write of an Undo, in order.
public enum MoveUndoStep: Hashable, Sendable {
    /// `move` back to `date`: its start date again, its part of day kept.
    case move(date: String)
    /// `schedule` on `date` at `startTime` ("HH:mm"): the time, scheduled,
    /// and the hour's part of day.
    case schedule(date: String, startTime: String)
    /// A `time` edit putting the part of day back (a dated row's only key).
    case bucket(String)
    /// `skip` with `skipped: false` on `date`.
    case unskip(date: String)
    /// `unschedule`: off every day again, back in Braindump.
    case unschedule
    /// `moveDay`: the turn of `from` back on the day it was on; nil is its own.
    case moveDay(from: String, to: String?)
}

/// The writes that undo `move`, worked out from `before`, the item as it was
/// just before the move. Nil when there is nothing to put back to: a
/// braindump of a row with no start date, or a habit carried (`moving`
/// refuses habits, so nothing moved).
///
/// - Back to Braindump cleared the start date, part of day and time: a timed
///   row is scheduled again at its time on its day (which files it under
///   the hour's part, as every timed row is); an untimed one moves back to
///   its day, and a part other than Anytime is put back with a time edit.
/// - A carry moves back to the start date it had (its part was kept). One
///   out of Braindump, which had none, is unscheduled again; nil when it
///   carried a time or a part of day, which `unscheduling` would clear.
/// - A skip is unskipped on the same day. The skip gate refuses a done day,
///   so no completion went with it.
public func moveUndoSteps(_ move: SortingMoveDone, before: Item) -> [MoveUndoStep]? {
    switch move {
    case .skipped(let date):
        return [.unskip(date: date)]
    case .turn(let from, let was, _):
        return [.moveDay(from: from, to: was == from ? nil : was)]
    case .carried:
        guard !before.isHabit else { return nil }
        if let date = nonEmptyDate(before.startDate) { return [.move(date: date)] }
        let bucket = before.timeBucket ?? ""
        guard (before.startTime ?? "").isEmpty, bucket.isEmpty || bucket == DayBucket.anytime.rawValue else {
            return nil
        }
        return [.unschedule]
    case .braindump:
        guard !before.isHabit, let date = nonEmptyDate(before.startDate) else { return nil }
        if let stored = before.startTime, !stored.isEmpty {
            // The write takes "HH:mm"; a stored "HH:mm:ss" sends its first
            // five. Its part is the hour's, as the server files a timed row
            // (a time edit's part is corrected to its time's all the same).
            return [.schedule(date: date, startTime: String(stored.prefix(5)))]
        }
        var steps: [MoveUndoStep] = [.move(date: date)]
        if let bucket = before.timeBucket, !bucket.isEmpty, bucket != DayBucket.anytime.rawValue {
            steps.append(.bucket(bucket))
        }
        return steps
    }
}

private func nonEmptyDate(_ date: String?) -> String? {
    guard let date, !date.isEmpty else { return nil }
    return date
}

/// The toast's words.
public enum MoveUndoCopy {
    /// The toast's action, after a middle dot.
    public static let undo = "Undo"

    /// "Back in Braindump", "Moved to Tomorrow", "Moved to Today", "Moved to
    /// Wed, Dec 16", "Skipped today", "Skipped Thu, Dec 17". `dayName` words
    /// any other day (the app's short date).
    public static func line(_ move: SortingMoveDone, today: DayString,
                            dayName: (DayString) -> String) -> String {
        switch move {
        case .braindump:
            return "Back in Braindump"
        case .carried(let date), .turn(_, _, let date):
            guard let day = DayString(date) else { return "Moved" }
            if day == today { return "Moved to Today" }
            if day == today.adding(days: 1) { return "Moved to Tomorrow" }
            return "Moved to " + dayName(day)
        case .skipped(let date):
            guard let day = DayString(date) else { return "Skipped" }
            if day == today { return "Skipped today" }
            return "Skipped " + dayName(day)
        }
    }

    /// The whole toast as one line, and what VoiceOver says: "Moved to
    /// Tomorrow · Undo".
    public static func toast(_ line: String) -> String {
        return line + " \u{00B7} " + undo
    }
}
