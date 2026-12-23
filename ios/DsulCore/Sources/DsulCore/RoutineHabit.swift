import Foundation

// A new habit from a routine's page (mobile overhaul R2-2): the web's add row,
// which makes a habit in the routine, daily unless the day letters shown while
// typing say otherwise (lib/repeat-days.ts, #776), in the routine's part of
// the day (lib/routine-fold.ts). The route is POST /api/app/containers/routine/:id
// with `{"action":"addHabit","itemId":…,"title":…,"days"?:[…]}`
// (lib/app-containers.ts `AddHabitIntent`), and the habit it inserts is
// `routineHabitRecord`'s, ported here as `routineHabitItem` so the phone shows
// the same row at once. Checked against the web by ContainerWritesFixtureTests
// (tests/fixtures/organize/container-writes.json `habits` and `habitInvalid`).

/// lib/repeat-days.ts `ALL_DAYS`: Sunday (0) to Saturday (6), as
/// `Date.getDay()` and `repeatDays` count.
public let allWeekDays = [0, 1, 2, 3, 4, 5, 6]

/// lib/routine-fold.ts `foldBucket`: the part of the day a routine's usual
/// time falls in (lib/planner-types.ts `TIME_BUCKET_RANGES`: Morning before
/// 12, Afternoon before 17, else Evening), or Anytime with none. The hour is
/// JavaScript's `Number(usualTime.slice(0, 2))`: a blank pair reads 0, and
/// anything else that is not a number is no hour.
public func routineFoldBucket(_ usualTime: String?) -> String {
    guard let time = usualTime, !time.isEmpty else { return "anytime" }
    let pair = jsTrim(String(time.prefix(2)))
    let hour: Double
    if pair.isEmpty {
        hour = 0
    } else if let n = Double(pair), n.isFinite, !pair.contains("e"), !pair.contains("E") {
        hour = n
    } else {
        return "anytime"
    }
    if hour < 12 { return "morning" }
    if hour < 17 { return "afternoon" }
    return "evening"
}

/// lib/repeat-days.ts `ruleFor`, with the add row's daily default: seven days
/// (or none given) is daily; Weekdays and Weekends by name; any other pick is
/// `custom` with its days, ascending.
public func newHabitRule(_ days: [Int]?) -> (frequency: String, days: [Int]?) {
    guard let days, Set(days).count < 7 else { return ("daily", nil) }
    let sorted = days.sorted()
    if sorted == [1, 2, 3, 4, 5] { return ("weekdays", nil) }
    if sorted == [0, 6] { return ("weekends", nil) }
    return ("custom", sorted)
}

/// lib/app-containers.ts `routineHabitRecord`: the habit a routine's add row
/// makes. A pending `habit`, in the routine's fold bucket, repeating by
/// `newHabitRule`, with a streak of 0, no completions, no project and at
/// `order` (one past the user's last habit's: the store's `nextOrder(habits)`).
/// `title` is already cleaned (`cleanTitle` with `EditLimits.newTitle`).
public func routineHabitItem(id: UUID, title: String, usualTime: String?, days: [Int]?, order: Int) -> Item {
    let rule = newHabitRule(days)
    return Item(
        id: id, type: "habit", title: title, status: "pending", timeBucket: routineFoldBucket(usualTime),
        repeatFrequency: rule.frequency, order: order, streak: 0, currentDayCount: 0, repeatDays: rule.days
    )
}

/// The order a new habit takes: one past the highest a habit holds, 0 with
/// none (lib/planner-store.ts `nextOrder(get().habits)`, which the route reads
/// as the user's highest live habit's).
public func nextHabitOrder(_ items: [Item]) -> Int {
    return items.filter(\.isHabit).reduce(-1) { max($0, $1.order ?? -1) } + 1
}

/// The body of a routine's `addHabit`. `days` is sent only when fewer than
/// seven are picked: all seven is the row's daily default, sent as no key, as
/// the web's row sends no rule then.
public struct RoutineHabitBody: Codable, Sendable, Hashable {
    public let itemId: UUID
    public let title: String
    public let days: [Int]?

    /// Nil where the route would answer 400: a blank title, or days that are
    /// empty, out of the week or repeated. The days are sent ascending.
    public init?(itemId: UUID, title: String, days: [Int]?) {
        guard !jsTrim(title).isEmpty else { return nil }
        if let days {
            guard !days.isEmpty, days.allSatisfy({ (0...6).contains($0) }), Set(days).count == days.count else {
                return nil
            }
        }
        self.itemId = itemId
        self.title = title
        self.days = days.flatMap { $0.count == 7 ? nil : $0.sorted() }
    }

    private enum Key: String, CodingKey {
        case action, itemId, title, days
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        try c.encode("addHabit", forKey: .action)
        try c.encode(itemId.uuidString.lowercased(), forKey: .itemId)
        try c.encode(title, forKey: .title)
        if let days { try c.encode(days, forKey: .days) }
    }

    /// Read back from the phone's kept writes (KeptWrite), which hold the wire body.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        let body = RoutineHabitBody(itemId: try c.decode(UUID.self, forKey: .itemId),
                                    title: try c.decode(String.self, forKey: .title),
                                    days: try c.decodeIfPresent([Int].self, forKey: .days))
        guard let body else {
            throw DecodingError.dataCorruptedError(forKey: .title, in: c, debugDescription: "not a habit the route takes")
        }
        self = body
    }
}

/// lib/repeat-days.ts `DAY_LETTER`, `DAY_SHORT` and `DAY_PLURAL`.
public let dayLetters = ["S", "M", "T", "W", "T", "F", "S"]
public let dayShortNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
public let dayPluralNames = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]

/// lib/repeat-days.ts `daysLabel`: a days pick in words, in the user's week
/// order: "Daily", "Weekdays", "Weekends", "Thu only", "Mon Wed Fri". The add
/// row shows it beside its letters once the pick is not daily.
public func daysLabel(_ days: [Int], order: [Int] = allWeekDays) -> String {
    // The week's own order is DsulCore `weekdayOrder` (lib/repeat-days.ts `weekOrder`).
    let sorted = Array(Set(days)).sorted()
    if sorted == allWeekDays { return "Daily" }
    if sorted == [1, 2, 3, 4, 5] { return "Weekdays" }
    if sorted == [0, 6] { return "Weekends" }
    let named = order.filter { days.contains($0) }.map { dayShortNames[$0] }
    return named.count == 1 ? "\(named[0]) only" : named.joined(separator: " ")
}

/// The add row's letter tap (components/planner/routine-habits.tsx
/// `NewHabitDays`): a day on turns off, a day off turns on, and the last day
/// on stays on, since a habit on no day is no habit.
public func togglingDay(_ days: [Int], _ day: Int) -> [Int] {
    if days.contains(day) {
        return days.count == 1 ? days : days.filter { $0 != day }
    }
    return days + [day]
}
