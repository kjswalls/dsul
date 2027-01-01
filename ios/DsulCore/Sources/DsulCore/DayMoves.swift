import Foundation

// Port of lib/day-moves.ts: one occurrence of a repeating item done on another
// day, and what such a move may do. Keep in step: a change there without the
// same change here is drift, and the phone offers a day the server refuses.
// Checked against the web by DayMovesFixtureTests (tests/fixtures/day/day-moves.json).
//
// Days stay yyyy-MM-dd strings, compared as strings, as on the web.

/// lib/day-moves.ts `seriesFallsOn`: does the series itself fall on `day`,
/// whatever was moved?
func seriesFallsOn(_ item: Item, _ day: String) -> Bool {
    if !caps(item.typeName).dateAnchored {
        return DayString(day).map { repeatsOn(item.rule, on: $0) } ?? false
    }
    guard let start = item.startDate, !start.isEmpty else { return false }
    return anchoredRepeatsOn(item.rule, start: String(start.prefix(10)), on: day)
}

/// lib/day-moves.ts `movesOf`: the moves that count, by original day.
public func movesOf(_ item: Item) -> [(from: String, to: String)] {
    return item.movedDates.sorted { $0.key < $1.key }
        .filter { seriesFallsOn(item, $0.key) && !seriesFallsOn(item, $0.value) }
        .map { (from: $0.key, to: $0.value) }
}

/// lib/day-moves.ts `originalDayOf`: the original day of the occurrence done on
/// `day`; nil when the item does not fall on `day` at all.
public func originalDayOf(_ item: Item, _ day: String) -> String? {
    let moves = movesOf(item)
    if let here = moves.first(where: { $0.to == day }) { return here.from }
    return seriesFallsOn(item, day) && !moves.contains { $0.from == day } ? day : nil
}

/// lib/day-moves.ts `movedTo`: where the occurrence of `day` went, or nil.
public func movedTo(_ item: Item, _ day: String) -> String? {
    return movesOf(item).first { $0.from == day }?.to
}

/// lib/day-moves.ts `isDayTaken`: is `day` taken for the occurrence of `from`?
public func isDayTaken(_ item: Item, from: String, day: String) -> Bool {
    if day == from { return false }
    return seriesFallsOn(item, day)
        || movesOf(item).contains { $0.to == day && $0.from != from }
        || item.completedDates.contains(day)
        || item.skippedDates.contains(day)
}

/// lib/day-moves.ts `fillsEveryDay`: a repeat that leaves no day free.
private func fillsEveryDay(_ item: Item) -> Bool {
    if item.repeatFrequency == "daily" { return true }
    guard item.repeatFrequency == "custom" || item.repeatFrequency == "weekly" else { return false }
    return Set(item.repeatDays ?? []).isSuperset(of: 0...6)
}

/// lib/day-moves.ts `canMoveDay`: may the occurrence done on `day` be moved at all?
public func canMoveDay(_ item: Item, day: String, today: String) -> Bool {
    if !isSkippable(item) || fillsEveryDay(item) { return false }
    if let parent = item.parentItemId, !parent.isEmpty { return false }
    if item.inProjectBlock == true || item.status == "cancelled" { return false }
    if day < today || originalDayOf(item, day) == nil { return false }
    return !item.completedDates.contains(day) && !item.skippedDates.contains(day)
}

/// lib/day-moves.ts `canMoveDayTo`: may the occurrence of `from` be done on `to`
/// instead (nil, or `from`: put back)?
public func canMoveDayTo(_ item: Item, from: String, to: String?, today: String) -> Bool {
    let target = to ?? from
    guard DayString(from) != nil, DayString(target) != nil, seriesFallsOn(item, from) else { return false }
    guard canMoveDay(item, day: movedTo(item, from) ?? from, today: today) else { return false }
    return target >= today && !isDayTaken(item, from: from, day: target)
}
