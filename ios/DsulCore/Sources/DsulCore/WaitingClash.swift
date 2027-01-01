import Foundation

// Whose change stands when something that waited on the phone was also changed
// on another device meanwhile (memory/plans/offline.md, step 3b). The web's
// rules (lib/unsaved-clash.ts), asked of writes rather than fields, since the
// phone keeps what was done and not what came of it:
//
// - Days merge. Done on either device is done; a count takes the higher.
// - Notes keep both.
// - Anything else: ours, when it was made after the row last changed, which is
//   the only time "newest" can be told. Otherwise theirs, and the person is
//   offered their own back.
//
// What was put back to how it was before never wins over a change of theirs.

/// The phone's clock and the server's can differ by this much before "after"
/// means nothing.
public let clashClockMargin: TimeInterval = 10

/// One thing about an item that is judged whole: fields that only make sense
/// together are one part, or a new time would land on the day another device
/// moved the item to.
public enum ItemPart: Hashable, Sendable {
    case title, notes, status, place, duration, project, repeats, pause, reminder, priority, timesPerDay
    /// One date: done, skipped or neither, and its count.
    case day(String)
    /// Where the turn a repeat gave this date is done instead, if it was moved.
    case turn(String)
}

/// What to do with one item's waiting writes, each by its place among them.
public struct WaitingVerdict: Hashable, Sendable {
    /// Not to be sent.
    public var dropped: Set<Int> = []
    /// Those of `dropped` the person should hear of.
    public var lost: Set<Int> = []
    /// What "Use mine" plays again, in order: `lost`, and every later write
    /// about the same thing, or an older word of ours would go over a newer.
    public var again: [Int] = []
    /// Writes that go out behind an unskip of the date: the route refuses a
    /// tick on a day another device skipped.
    public var unskip: [Int: String] = [:]
    /// The notes write to send, with both devices' words.
    public var notes: [Int: String] = [:]
    /// The tick to send, with the count both devices come to.
    public var counts: [Int: Int] = [:]
}

/// `states` is the item as the server last had it here, then as each waiting
/// write left it; `at` is when each was made; `theirs` is the row now, on
/// `today`. Notes that come to more than `notesLimit` can't keep both.
public func judgeWaiting(_ states: [Item], at: [Date], theirs: Item, today: String,
                         notesLimit: Int = EditLimits.notes) -> WaitingVerdict {
    let said = { (part: ItemPart, item: Item) in reading(part, item, today) }
    var verdict = WaitingVerdict()
    guard let base = states.first, let ours = states.last, states.count == at.count + 1 else { return verdict }
    let touched = at.indices.map { changedParts(from: states[$0], to: states[$0 + 1], today: today) }
    let changedAt = theirs.updatedAt.flatMap(parseTimestamp)
    // Dropped for a part nobody need hear of: said all the same if the write
    // also did something else.
    var quiet: [Int: Set<ItemPart>] = [:]

    for part in touched.reduce(into: Set<ItemPart>(), { $0.formUnion($1) }) {
        let writers = at.indices.filter { touched[$0].contains(part) }
        if case .day = part, said(part, ours) == said(part, theirs) {
            // There already, and a step on the way may be one it refuses.
            for i in writers where touched[i] == [part] { verdict.dropped.insert(i) }
            continue
        }
        guard !states.contains(where: { said(part, $0) == said(part, theirs) }) else { continue }
        let last = writers[writers.count - 1]
        let isNewer = changedAt.map { at[last] > $0.addingTimeInterval(clashClockMargin) } ?? false
        let hush = { for i in writers { quiet[i, default: []].insert(part) } }

        if said(part, base) == said(part, ours) {
            hush()
        } else if case .day(let date) = part {
            let (was, mine, their) = (DayMark(base, date), DayMark(ours, date), DayMark(theirs, date))
            let count = isNewer || their.count == was.count ? mine.count : max(mine.count, their.count)
            if mine.isMarked(as: their) {
                if count == their.count { hush() } else { verdict.counts[last] = count }
            } else if !mine.isMarked(as: was),
                      isNewer || (mine.done && !their.done) || (!their.done && !their.skipped) {
                verdict.counts[last] = count
                if their.skipped, !mine.skipped { verdict.unskip[writers[0]] = date }
            } else {
                hush()
            }
        } else if part == .notes {
            let both = mergeNotes(base.notes ?? "", ours.notes ?? "", theirs.notes ?? "")
            if both.utf16.count > growthLimit(cap: notesLimit, stored: theirs.notes) {
                verdict.lost.formUnion(writers)
            } else {
                verdict.dropped.formUnion(writers.dropLast())
                verdict.notes[last] = both
            }
        } else if !isNewer {
            verdict.lost.formUnion(writers)
        }
    }
    for (i, parts) in quiet where parts != touched[i] { verdict.lost.insert(i) }
    verdict.dropped.formUnion(quiet.keys)
    verdict.dropped.formUnion(verdict.lost)
    var contested = Set<ItemPart>()
    for i in at.indices where verdict.lost.contains(i) || !touched[i].isDisjoint(with: contested) {
        verdict.again.append(i)
        contested.formUnion(touched[i])
    }
    return verdict
}

private struct DayMark {
    let done: Bool, skipped: Bool, count: Int

    init(_ item: Item, _ date: String) {
        done = item.completedDates.contains(date)
        skipped = item.skippedDates.contains(date)
        count = item.dailyCounts[date] ?? 0
    }

    func isMarked(as other: DayMark) -> Bool { done == other.done && skipped == other.skipped }
}

/// The parts a step moved. What only follows from something else (a streak,
/// where a task stood before its project's block) is not one, and nor is a
/// habit's own status, which is what the last tick on any day left behind.
func changedParts(from a: Item, to b: Item, today: String) -> Set<ItemPart> {
    var parts: Set<ItemPart> = [.title, .notes, .place, .duration, .project, .repeats, .pause, .reminder, .priority,
                                .timesPerDay]
    if !b.isHabit { parts.insert(.status) }
    let days = Set(a.completedDates).symmetricDifference(b.completedDates)
        .union(Set(a.skippedDates).symmetricDifference(b.skippedDates))
        .union(Set(a.dailyCounts.keys).union(b.dailyCounts.keys).filter { a.dailyCounts[$0] != b.dailyCounts[$0] })
    for day in days { parts.insert(.day(day)) }
    for day in Set(a.movedDates.keys).union(b.movedDates.keys) { parts.insert(.turn(day)) }
    return parts.filter { reading($0, a, today) != reading($0, b, today) }
}

/// One part's value, read one way whoever wrote it down: every way of saying
/// "nothing here" is the same.
private func reading(_ part: ItemPart, _ item: Item, _ today: String) -> [String] {
    let flag = { (on: Bool?) in on == true ? "1" : "" }
    let number = { (n: Int?) in n.map { String($0) } ?? "" }
    switch part {
    case .title: return [item.title]
    case .notes: return [item.notes ?? ""]
    case .status: return [item.status ?? ""]
    case .place:
        return [item.startDate ?? "", item.startTime ?? "", item.timeBucket ?? "", flag(item.isScheduled),
                flag(item.inProjectBlock)]
    case .duration: return [number(item.duration)]
    // By id where there is one: a project renamed elsewhere refiled nothing.
    case .project: return [item.projectId?.lowercased() ?? item.project ?? ""]
    case .repeats:
        let frequency = item.repeatFrequency == "none" ? "" : item.repeatFrequency ?? ""
        return [frequency, number(item.repeatMonthDay)] + (item.repeatDays ?? []).sorted().map { String($0) }
    case .pause:
        // Paused or not, and until when: the server stamps the instant itself,
        // and a resume writes the day it got there as the pause's end.
        let until = item.pausedUntil ?? ""
        guard item.pausedAt?.isEmpty == false, until.isEmpty || until > today else { return ["", ""] }
        return ["1", until]
    case .reminder: return [item.reminderTime ?? "", item.reminderAnchor ?? ""]
    case .priority: return [item.priority ?? ""]
    case .timesPerDay: return [number(item.timesPerDay)]
    case .turn(let date): return [item.movedDates[date] ?? ""]
    case .day(let date):
        let mark = DayMark(item, date)
        return [flag(mark.done), flag(mark.skipped), String(mark.count)]
    }
}

/// Both sets of words (lib/unsaved-clash.ts `mergeNotes`). Changes to
/// different places in the notes are both made; where they touch, theirs come
/// first and ours follow whole.
public func mergeNotes(_ base: String, _ ours: String, _ theirs: String) -> String {
    if ours == theirs || theirs == base { return ours }
    if ours == base { return theirs }
    let lines = { (s: String) in s.isEmpty ? [] : s.components(separatedBy: "\n") }
    let was = lines(base)
    let a = LineChange(from: was, to: lines(ours)), b = LineChange(from: was, to: lines(theirs))
    if a.adds && b.adds && a.from == b.from {
        // Two additions in one place are both kept, theirs first, unless one
        // has the other in it.
        if theirs.contains(ours) { return theirs }
        if ours.contains(theirs) { return ours }
    }
    let oursFirst = a.from < b.from || (a.from == b.from && a.adds && !b.adds)
    let (first, second) = oursFirst ? (a, b) : (b, a)
    if first.to < second.from || (first.to == second.from && (first.adds || second.adds)) {
        var merged = Array(was[..<first.from]) + first.put
        merged += Array(was[first.to..<second.from]) + second.put
        merged += Array(was[second.to...])
        return merged.joined(separator: "\n")
    }
    if ours.isEmpty || theirs.contains(ours) { return theirs }
    if theirs.isEmpty || ours.contains(theirs) { return ours }
    return theirs + "\n\n" + ours
}

/// The one run of lines `next` changed, and what it says there instead.
private struct LineChange {
    let from: Int, to: Int, put: [String]
    var adds: Bool { from == to }

    init(from was: [String], to next: [String]) {
        var head = 0
        while head < was.count, head < next.count, was[head] == next[head] { head += 1 }
        var tail = 0
        while tail < was.count - head, tail < next.count - head,
              was[was.count - 1 - tail] == next[next.count - 1 - tail] { tail += 1 }
        from = head
        to = was.count - tail
        put = Array(next[head..<(next.count - tail)])
    }
}

/// What a change that gave way was, in the words the note uses
/// (lib/preview-replay-notes.ts `NOUN`).
public enum NotKeptKind: String, Sendable, Hashable {
    case tick, untick, rename, move, resize, change
}

/// The words over the field when something that waited wasn't kept.
public enum NotKeptCopy {
    public static let useMine = "Use mine"

    public static func line(_ kind: NotKeptKind, title: String, gone: Bool) -> String {
        let on = kind == .rename || kind == .move || kind == .resize ? "of" : "on"
        let named = kind == .change ? "Your change to" : "Your \(kind.rawValue) \(on)"
        let why = gone ? "it was deleted on another device"
            : kind == .rename ? "it was renamed on another device" : "it changed on another device"
        return "\(named) \u{201C}\(title)\u{201D} wasn\u{2019}t kept: \(why)"
    }

    public static func line(count: Int, allGone: Bool) -> String {
        return "\(count) changes weren\u{2019}t kept: "
            + (allGone ? "they were deleted on another device" : "another device got to them first")
    }
}
