import Foundation

// A routine's "Last 4 weeks" (lib/routine-weeks.ts, mobile overhaul R2-2): one
// square a day, lime where every habit that day was done (or skipped, with one
// done; schedule-views' `mergeOccurrences`). The calm Today PR (2026-12-15)
// adds one rule: a repeating member counts only from the day it was made, so
// a habit added this week does not turn the weeks before it into days "not
// all done". The day is the creation instant's calendar day in the user's
// zone. A member with no `createdAt` (an older server) counts on every day, as
// before.

/// The calendar day `item` was made, in `timeZone`, or nil when the server did
/// not say (or said something unreadable).
public func createdDay(_ item: Item, timeZone: String) -> DayString? {
    guard let raw = item.createdAt, let instant = parseTimestamp(raw) else { return nil }
    return toDateStr(instant, timeZone: timeZone)
}

/// `schedule` with each repeating member's occurrences before the day it was
/// made taken out. A one-off keeps its own date, whenever it was written: a
/// task planned for last Tuesday was planned for last Tuesday.
public func sinceCreated(_ schedule: ContainerSchedule, items: [Item], timeZone: String) -> ContainerSchedule {
    var born: [UUID: DayString] = [:]
    for item in items where isRecurring(item.rule) {
        if let day = createdDay(item, timeZone: timeZone) { born[item.id] = day }
    }
    guard !born.isEmpty else { return schedule }
    var out = schedule
    out.days = schedule.days.map { day in
        var d = day
        d.occurrences = day.occurrences.filter { o in
            guard let first = born[o.itemId] else { return true }
            return !(o.date < first)
        }
        return d
    }
    return out
}
