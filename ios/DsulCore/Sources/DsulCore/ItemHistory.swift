import Foundation

// An item's History on the phone (Kirby's pick M2, 2026-12-19; the iPhone
// round 2026-12-20): what GET /api/app/items/:id/history answers, grouped by
// the phone's own day, the two-week bead strip, and the words the chip and
// its popover say. Port of lib/app-history.ts `AppHistoryRow` and of
// lib/item-history.ts `happenedOnly`, `editCount`, `historyStrip` and
// components/planner/item-history.tsx `beadWords`. Keep in step: a change
// there without the same change here is drift. The rows' own words, icons and
// who did it are built on the server by the web's `buildHistory`, so they
// never drift; only the grouping by day happens here, because a server's day
// is UTC and the phone's is not. The route's answer is pinned by
// tests/fixtures/app/item-history-response.json, which
// tests/unit/app-history.test.ts writes and ItemHistoryTests decodes.
//
// Reading is lenient: a row with no key, no readable instant or no text is
// skipped; an icon the phone doesn't know draws as an edit. An answer with no
// `rows` list fails, so the chip stays hidden rather than claiming nothing
// happened.

/// lib/item-history.ts `HistoryIcon`: what a row's tile draws.
public enum HistoryIcon: String, Sendable, Hashable, CaseIterable {
    case added, deleted, done, reopened
    case letGo = "let-go"
    case paused, resumed, moved, braindump, handed, agent, said, edit
}

/// lib/app-history.ts `AppHistoryRow`.
public struct HistoryRow: Sendable, Hashable, Identifiable {
    public var key: String
    public var at: Date
    public var icon: HistoryIcon
    /// "Moved to Tue, Nov 3", capitalised and without its "it".
    public var text: String
    /// Who did it when it was not you ("AI", "OpenClaw", "A recipe"), else nil.
    public var by: String?
    /// 'you' | 'ai' | 'agent' | 'recipe'.
    public var actor: String
    /// False for your own small edits, which wait behind "Show all edits".
    public var happened: Bool

    public var id: String { key }
    /// Not you: the web draws these tiles with the aurora rim.
    public var notYou: Bool { actor != "you" }

    public init(key: String, at: Date, icon: HistoryIcon, text: String, by: String?, actor: String, happened: Bool) {
        self.key = key
        self.at = at
        self.icon = icon
        self.text = text
        self.by = by
        self.actor = actor
        self.happened = happened
    }
}

/// The route's whole answer: the rows, newest first.
public struct ItemHistoryAnswer: Decodable, Sendable {
    public var rows: [HistoryRow]
    /// Rows skipped as unreadable.
    public var dropped: Int

    private enum Keys: String, CodingKey { case rows }

    private struct Raw: Decodable {
        var key: String?
        var at: String?
        var icon: String?
        var text: String?
        var by: String?
        var actor: String?
        var happened: Bool?
    }

    /// A row that fails to decode at all, skipped.
    private struct Lenient: Decodable {
        var raw: Raw?
        init(from decoder: Decoder) throws {
            raw = try? Raw(from: decoder)
        }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let raws = try c.decode([Lenient].self, forKey: .rows)
        var rows: [HistoryRow] = []
        var dropped = 0
        for item in raws {
            guard let r = item.raw, let key = r.key, !key.isEmpty, let atText = r.at,
                  let at = parseTimestamp(atText), let text = r.text, !text.isEmpty
            else {
                dropped += 1
                continue
            }
            rows.append(HistoryRow(key: key, at: at, icon: r.icon.flatMap(HistoryIcon.init(rawValue:)) ?? .edit,
                                   text: text, by: r.by, actor: r.actor ?? "you", happened: r.happened ?? true))
        }
        self.rows = rows.sorted { $0.at > $1.at }
        self.dropped = dropped
    }
}

/// The route's path for an item (Postgres stores uuids lowercase).
public enum ItemHistoryRoutes {
    public static func path(_ id: UUID) -> String {
        return "/api/app/items/" + id.uuidString.lowercased() + "/history"
    }
}

/// lib/item-history.ts `HistoryDay`: one day of rows, newest row first.
public struct HistoryDay: Sendable, Hashable, Identifiable {
    /// yyyy-MM-dd on the phone's day.
    public var key: String
    /// "Today", "Yesterday", "Wed, Dec 17", or with the year when not this one.
    public var label: String
    public var rows: [HistoryRow]
    public var id: String { key }
}

private let weekdayWords = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

/// "Wed, Dec 17", as date-fns 'EEE, MMM d' says it.
func longDayWords(_ day: DayString) -> String {
    return "\(weekdayWords[day.weekday]), \(monthLabels[day.month - 1]) \(day.day)"
}

/// "Dec 17", the strip's date marks.
public func shortDayWords(_ day: DayString) -> String {
    return "\(monthLabels[day.month - 1]) \(day.day)"
}

/// lib/item-timeline.ts `dayLabel`.
func historyDayLabel(_ day: DayString, today: DayString) -> String {
    if day == today { return "Today" }
    if day == today.adding(days: -1) { return "Yesterday" }
    let words = longDayWords(day)
    return day.year == today.year ? words : "\(words), \(day.year)"
}

/// The rows grouped by the day they fell on in `timeZone` (an IANA id, the
/// phone's own), newest day first and newest row first, as the web's
/// `buildHistory` hands them out.
public func historyDays(_ rows: [HistoryRow], now: Date, timeZone: String) -> [HistoryDay] {
    guard let today = toDateStr(now, timeZone: timeZone) else { return [] }
    var out: [HistoryDay] = []
    for row in rows.sorted(by: { $0.at > $1.at }) {
        guard let day = toDateStr(row.at, timeZone: timeZone) else { continue }
        let key = day.description
        if let last = out.indices.last, out[last].key == key {
            out[last].rows.append(row)
        } else {
            out.append(HistoryDay(key: key, label: historyDayLabel(day, today: today), rows: [row]))
        }
    }
    return out
}

/// lib/item-history.ts `happenedOnly`: only what happened, empty days dropped.
public func happenedOnly(_ days: [HistoryDay]) -> [HistoryDay] {
    return days.compactMap { day in
        let rows = day.rows.filter(\.happened)
        return rows.isEmpty ? nil : HistoryDay(key: day.key, label: day.label, rows: rows)
    }
}

/// lib/item-history.ts `editCount`: your own edits "what happened" leaves out.
public func editCount(_ days: [HistoryDay]) -> Int {
    return days.reduce(0) { $0 + $1.rows.filter { !$0.happened }.count }
}

/// Every row, your own edits included: the chip's number.
public func historyCount(_ days: [HistoryDay]) -> Int {
    return days.reduce(0) { $0 + $1.rows.count }
}

/// lib/item-history.ts `HISTORY_STRIP_DAYS`.
public let historyStripDays = 14

/// lib/item-history.ts `StripDay`.
public struct StripDay: Sendable, Hashable {
    public var date: DayString
    public var count: Int
}

/// lib/item-history.ts `historyStrip`: rows a day for the last `length`
/// days, oldest first and today last. Every row counts.
public func historyStrip(_ days: [HistoryDay], today: DayString, length: Int = historyStripDays) -> [StripDay] {
    var byDay: [String: Int] = [:]
    for day in days { byDay[day.key] = day.rows.count }
    return (0..<length).map { i in
        let date = today.adding(days: -(length - 1 - i))
        return StripDay(date: date, count: byDay[date.description] ?? 0)
    }
}

/// "3 changes", "1 change".
public func changesWords(_ count: Int) -> String {
    return "\(count) \(count == 1 ? "change" : "changes")"
}

/// item-history.tsx `beadWords`: "Wed, Dec 17 · 2 changes", "Today · no changes".
public func beadWords(_ day: StripDay, isToday: Bool) -> String {
    let when = isToday ? "Today" : longDayWords(day.date)
    let what = day.count == 0 ? "no changes" : changesWords(day.count)
    return "\(when) · \(what)"
}

/// The strip's header count: "Nothing", or "11 changes".
public func stripTotalWords(_ strip: [StripDay]) -> String {
    let total = strip.reduce(0) { $0 + $1.count }
    return total == 0 ? "Nothing" : changesWords(total)
}

/// The chip's spoken words: "History, 3 changes".
public func historyChipSpoken(_ count: Int) -> String {
    return "History, \(changesWords(count))"
}

/// A bead's shade step, 0 to 3 (none, one, two or three, four or more),
/// the web's `bg-day-off/25`, `/25`, `/45`, `/75`.
public func beadLevel(_ count: Int) -> Int {
    if count <= 0 { return 0 }
    if count == 1 { return 1 }
    return count < 4 ? 2 : 3
}
