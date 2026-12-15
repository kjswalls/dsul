import Foundation

// (Mobile overhaul R3) The two writes a chat card's rows needed that the
// phone had no intent for until round 3, spelled out in one place so a change
// on the server is a change here alone:
// - a habit, or an item of the user's own type, made by `POST /api/app/items`
//   with `{"id","title","itemType","repeat"?:{"frequency","days"?,"monthDay"?},
//   "startDate"?}` (the capture route, taught a type); a type the account
//   doesn't hold is 400 `unknown_type`, which the row's failure line words;
// - a goal membership or role, the item intent `{"action":"goal","goalId",
//   "member","role"?}` (ItemWriteBody `.goal`), enveloped as `collect` is.
// Everything after the create (a part of day, a priority, notes, times a day,
// a project) is the ordinary item intents, as a task's are.

/// `POST /api/app/items` for a new habit or custom-type item.
public struct ItemCreateBody: Encodable, Sendable, Hashable {
    /// `repeat {frequency, days?, monthDay?}`: days only with Custom, the
    /// month's day only with Monthly, never null.
    public struct Repeat: Encodable, Sendable, Hashable {
        public var frequency: String
        public var days: [Int]?
        public var monthDay: Int?

        public init(frequency: String, days: [Int]? = nil, monthDay: Int? = nil) {
            self.frequency = frequency
            self.days = days.map { Array(Set($0)).sorted() }
            self.monthDay = monthDay
        }

        enum CodingKeys: String, CodingKey { case frequency, days, monthDay }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(frequency, forKey: .frequency)
            if frequency == "custom", let days, !days.isEmpty { try c.encode(days, forKey: .days) }
            if frequency == "monthly", let monthDay { try c.encode(monthDay, forKey: .monthDay) }
        }
    }

    public var id: UUID
    public var title: String
    /// "habit" or a custom slug ("task" is a capture, with no type sent).
    public var itemType: String
    public var repeats: Repeat?
    public var startDate: String?

    public init(id: UUID, title: String, itemType: String, repeats: Repeat? = nil, startDate: String? = nil) {
        self.id = id
        self.title = title
        self.itemType = itemType
        self.repeats = repeats
        self.startDate = startDate
    }

    enum CodingKeys: String, CodingKey { case id, title, itemType, repeats = "repeat", startDate }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id.uuidString.lowercased(), forKey: .id)
        try c.encode(title, forKey: .title)
        try c.encode(itemType, forKey: .itemType)
        try c.encodeIfPresent(repeats, forKey: .repeats)
        try c.encodeIfPresent(startDate, forKey: .startDate)
    }

    /// The row the phone shows until the next fetch: pending, unscheduled,
    /// last among its kind (`order`), a habit with no streak yet, a custom
    /// type under the web's `{type:'custom', customType}` envelope. A habit
    /// with no repeat reads as daily, as the web's new habit does.
    public func optimisticItem(order: Int) -> Item {
        let habit = itemType == "habit"
        let frequency = repeats?.frequency ?? (habit ? "daily" : nil)
        return Item(
            id: id, type: habit ? "habit" : "custom", customType: habit ? nil : itemType, title: title,
            status: "pending", startDate: startDate, repeatFrequency: frequency, order: order,
            repeatMonthDay: repeats?.monthDay, streak: habit ? 0 : nil, currentDayCount: habit ? 0 : nil,
            isScheduled: false, repeatDays: repeats?.days)
    }
}

/// The words for a create the server refused because the type is not on the
/// account (400 `unknown_type`).
public enum ChatCardCopy {
    public static let unknownType = "That item type isn\u{2019}t on your account now, so it wasn\u{2019}t added."
}
