import Foundation

// Port of lib/day-done.ts: "is today cleared?", and how many things it was.
// Keep in step: a change there without the same change here is drift
// (tests/unit/ios-change-filter.test.ts). The phone asks it for Today's day
// done (mobile overhaul phase 6): the relay field under frost, "That's the
// day.", the count, the done rows folded. It decides nothing of its own: it
// composes `occursOn`, `isItemActiveOn` and `isOpenLoopOn`, the predicates
// the grid and the reminders ask, so Today never calls a day done while a row
// on it is still open.
//
// Two conditions, both load-bearing: nothing that occurs and is active on the
// day is still open, AND at least one of those was genuinely DONE. A skip or a
// cancellation discharges an item but never earns the day, so an empty day,
// or a day of nothing but skips, is not done.

/// lib/day-done.ts `isDayCleared`: `dayDoneCount` asked for a yes or no.
public func isDayCleared(
    _ items: [Item],
    on day: DayString,
    timeZone: String,
    routines: [Routine] = [],
    seasons: [Season] = [],
    away: [AwayPeriod] = []
) -> Bool {
    return dayDoneCount(items, on: day, timeZone: timeZone, routines: routines, seasons: seasons, away: away) != nil
}

/// lib/day-done.ts `dayDoneCount`: how many things the cleared day was (the
/// items that occur and are active on `day` and were done, not skipped or
/// cancelled), or nil while the day is not cleared. Subtasks are left to
/// their parent, the row the day draws; an overdue task and an undated
/// braindump task fall out through `occursOn`.
public func dayDoneCount(
    _ items: [Item],
    on day: DayString,
    timeZone: String,
    routines: [Routine] = [],
    seasons: [Season] = [],
    away: [AwayPeriod] = []
) -> Int? {
    let dateStr = day.description
    var done = 0
    for item in items {
        if let parent = item.parentItemId, !parent.isEmpty { continue }
        if !occursOn(item, on: dateStr, timeZone: timeZone) { continue }
        // Hidden from the day (paused, or held by a paused routine or season,
        // or a trip): neither holds it open nor counts towards it.
        if !isItemActiveOn(item, on: day, timeZone: timeZone, routines: routines, seasons: seasons, away: away) {
            continue
        }
        if isOpenLoopOn(item, on: day) { return nil }
        if wasDone(item, on: day) { done += 1 }
    }
    return done > 0 ? done : nil
}

/// lib/day-done.ts `wasDone`: discharged by a completion or a tally, not a
/// skip or a cancel. Asked only of an item `isOpenLoopOn` has closed, so "not
/// skipped" is enough for a recurring one; a one-off asks its type's
/// `doneStatus`, so a habit's one-off 'skipped' never earns the day.
private func wasDone(_ item: Item, on day: DayString) -> Bool {
    if isRecurring(item.rule) { return !isSkippedOnDate(item.skippedDates, day) }
    return item.status == caps(item.typeName).doneStatus
}
