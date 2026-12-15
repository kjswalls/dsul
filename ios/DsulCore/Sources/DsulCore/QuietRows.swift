import Foundation

// Calm Today on the phone (the owner's pick, 2026-12-15, mock "C1 Quiet rows"
// plus C3's leftovers line; handoffs/calm-today.md). A Today row is its box
// and its words. At most one quiet mark follows the words, and only on the one
// row that is next to do: its length. A routine folds to one row with "0 of 4".
// The leftovers fold to one muted line at the top of the day.
//
// The phone web draws the same rules (components/mobile, the calm-today PR);
// these are the rules alone, so the views only draw them.

/// One Today row as the quiet rules read it, in the order the layout draws it.
public struct QuietRow: Sendable, Hashable {
    public var id: UUID
    /// Not done and not skipped on the row's day.
    public var open: Bool
    /// Minutes after midnight, nil when untimed.
    public var startMin: Int?
    /// The block's length in minutes (the type's default when unset).
    public var durationMin: Int

    public init(id: UUID, open: Bool, startMin: Int?, durationMin: Int) {
        self.id = id
        self.open = open
        self.startMin = startMin
        self.durationMin = durationMin
    }
}

/// The row that is next to do on today, or nil when nothing is open: the
/// first open row whose time has not passed (an untimed row's never has, and a
/// running block's has not), in the order drawn; when every open row's time
/// has passed, the first open row. `nowMin` is minutes after midnight.
public func nextUpId(_ rows: [QuietRow], nowMin: Int) -> UUID? {
    let open = rows.filter(\.open)
    let ahead = open.first { row in
        guard let start = row.startMin else { return true }
        return start + max(row.durationMin, 0) > nowMin
    }
    return (ahead ?? open.first)?.id
}

/// The one mark the next row wears: its length ("30m", "1h 30m"), only when
/// the item has a length of its own. A type's default length is not news.
public func quietLength(_ duration: Int?) -> String? {
    guard let duration, duration > 0 else { return nil }
    return formatDuration(duration)
}

/// A folded routine's count: "0 of 4".
public func routineCountText(done: Int, total: Int) -> String {
    return "\(done) of \(total)"
}

/// The leftovers line's words before " · Sort": "5 left from earlier".
public func leftoversLineText(_ count: Int) -> String {
    return "\(count) left from earlier"
}

/// The leftovers line's one action.
public let leftoversSortWord = "Sort"

/// The leftovers line as VoiceOver hears it: "5 left from earlier, Sort".
public func leftoversLineSpoken(_ count: Int) -> String {
    return leftoversLineText(count) + ", " + leftoversSortWord
}
