import Foundation

// Port of lib/organize-today.ts: the phone's Organize page, "G2 Today first"
// (the owner's pick, 2026-12-15; the shared folder's handoffs/organize-g2.md,
// mock frames "G2 Today first" and "G2 with ⋯ open"). Every live container
// sorts into one of two groups, "Moving today" (it has something on TODAY's
// day list) and "Everything else", and a kind's own tab
// filters both. On All a row is its name and its progress; its kind's tab
// adds one short fact (Kirby's B1, 2027-01-01). Keep in step: a change there
// without the same change here is drift, and the two phones say different
// things about the same planner. Pinned by OrganizeTodayTests.
//
// "On today's list" means what Today draws: `deriveDayItems` over the
// task/habit split with what is held back on the day left out
// (`inactiveItemIdsOn`), then `flattenDayRows`, exactly as the phone's Today
// derives a day (`organizeDayList`). Today's date in the account's zone, never
// the day Today has selected.
//
// Paused routines (paused, or held off by every season holding them), off
// seasons and ended goals are not listed: the Paused page is the paused
// ones' home. A season never moves. Seasons wear no trail. The words are fixed English, no locale, and
// carry no em dash; the block's range keeps `blockWhen`'s en dash.

/// The page's two groups, in the order drawn.
public enum OrganizeTodayGroup: String, Sendable, Hashable, CaseIterable {
    case moving, rest

    /// The group's head: "Moving today", "Everything else".
    public var title: String {
        switch self {
        case .moving: return OrganizeTodayCopy.moving
        case .rest: return OrganizeTodayCopy.rest
        }
    }
}

/// One container on the page, in its group, with its words.
public struct OrganizeTodayRow: Sendable, Hashable, Identifiable {
    public var kind: OrganizeKind
    /// The container's own id, never parsed as a UUID.
    public var containerId: String
    public var name: String
    public var group: OrganizeTodayGroup
    /// What moves it today ("Pimsleur"), a second line on its kind's tab;
    /// nil at rest.
    public var sub: String?
    /// One short fact at rest ("3 open", "Until Mar 20"), where the trail
    /// would be, on its kind's tab only; nil when it has none.
    public var fact: String?
    /// Progress ("0 of 4", "1 of 3", "2 today"), on the right on every tab;
    /// nil when none.
    public var trail: String?
    /// The trail as VoiceOver says it ("0 of 4 done", "1 of 3 milestones
    /// reached", "2 today"); nil with no trail.
    public var trailSpoken: String?
    /// Minutes after midnight the row sorts by in "Moving today": a
    /// routine's usual time, else the time of the item that moves it; nil
    /// untimed (last).
    public var minute: Int?

    public init(kind: OrganizeKind, containerId: String, name: String, group: OrganizeTodayGroup, sub: String? = nil,
                fact: String? = nil, trail: String? = nil, trailSpoken: String? = nil, minute: Int? = nil) {
        self.kind = kind
        self.containerId = containerId
        self.name = name
        self.group = group
        self.sub = sub
        self.fact = fact
        self.trail = trail
        self.trailSpoken = trailSpoken
        self.minute = minute
    }

    public var id: String { kind.rawValue + "/" + containerId }
}

/// The page: its two groups, each in order, and the kinds the track offers.
public struct OrganizeTodayList: Sendable, Hashable {
    public var moving: [OrganizeTodayRow]
    public var rest: [OrganizeTodayRow]

    public init(moving: [OrganizeTodayRow], rest: [OrganizeTodayRow]) {
        self.moving = moving
        self.rest = rest
    }

    /// The track's kinds after All, in `organizeTrackOrder`: only a kind
    /// with a row on the page, so a stop never leads to two empty groups.
    public var kinds: [OrganizeKind] {
        let present = Set((moving + rest).map(\.kind))
        return organizeTrackOrder.filter { present.contains($0) }
    }

    public var isEmpty: Bool { moving.isEmpty && rest.isEmpty }

    /// Both groups cut to `kind`; nil is All.
    public func filtered(_ kind: OrganizeKind?) -> OrganizeTodayList {
        guard let kind else { return self }
        return OrganizeTodayList(moving: moving.filter { $0.kind == kind }, rest: rest.filter { $0.kind == kind })
    }
}

/// The track's order after All, and "Everything else"'s order by kind:
/// Routines, Goals, Projects, Seasons.
public let organizeTrackOrder: [OrganizeKind] = [.routine, .goal, .project, .season]

/// Everything the page reads.
public struct OrganizeTodayInput: Sendable {
    /// Today in the account's zone (never the selected day).
    public var today: DayString
    public var timeZone: String
    public var timeFormat: TimeFormat
    /// Every live item, subtasks included.
    public var items: [Item]
    /// Today's day list, as Today derives it (`organizeDayList`).
    public var day: DayItems
    public var routines: [Routine]
    public var seasons: [Season]
    /// Nil when Goals is off or the goals are unknown: no goal is listed.
    public var goals: [Goal]?
    public var projects: [Project]
    /// Organize's switch: off lists no routine, season or project.
    public var organizeOn: Bool
    /// The user's trips: an item a trip holds off today is not "open" on a
    /// project's rest line.
    public var away: [AwayPeriod]

    public init(today: DayString, timeZone: String, timeFormat: TimeFormat = .twelveHour, items: [Item],
                day: DayItems, routines: [Routine] = [], seasons: [Season] = [], goals: [Goal]? = nil,
                projects: [Project] = [], organizeOn: Bool = true, away: [AwayPeriod] = []) {
        self.today = today
        self.timeZone = timeZone
        self.timeFormat = timeFormat
        self.items = items
        self.day = day
        self.routines = routines
        self.seasons = seasons
        self.goals = goals
        self.projects = projects
        self.organizeOn = organizeOn
        self.away = away
    }
}

/// Today's day list as the phone's Today derives it (SamplePlanner
/// `derive(on:)`): what is held back on `date` left out, then
/// `deriveDayItems` over the task/habit split, no filters.
public func organizeDayList(items: [Item], projects: [Project], routines: [Routine], seasons: [Season],
                            away: [AwayPeriod] = [], date: DayString, timeZone: String,
                            showCompletedTasks: Bool) -> DayItems {
    let inactive = inactiveItemIdsOn(items: items, date: date, timeZone: timeZone, routines: routines,
                                     seasons: seasons, away: away)
    let split = project(items)
    return deriveDayItems(tasks: split.tasks, habits: split.habits, projects: projects, date: date,
                          timeZone: timeZone, showCompletedTasks: showCompletedTasks, inactive: inactive)
}

/// lib/organize-today.ts `organizeToday`: every listed container, sorted into
/// its group with its words. "Moving today" by time of day (untimed last),
/// then name; "Everything else" by kind (`organizeTrackOrder`), then name.
///
/// Today's rows are Today's own, less any skipped today (a skip is a
/// decision, not work: neither due nor done), and "still wants doing" is
/// `isOpenLoopOn`, never re-derived.
public func organizeToday(_ input: OrganizeTodayInput) -> OrganizeTodayList {
    let today = input.today
    let byId = Dictionary(input.items.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
    let rows = flattenDayRows(input.day).filter { !isSkippedOnDate($0.skippedDates, today) }
    let rowById = Dictionary(rows.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let order = Dictionary(rows.enumerated().map { ($0.element.id, $0.offset) }, uniquingKeysWith: { a, _ in a })
    let blocksToday = Set(input.day.recurringProjects.map(\.id))
    let inactive = inactiveItemIdsOn(items: input.items, date: today, timeZone: input.timeZone,
                                     routines: input.routines, seasons: input.seasons, away: input.away)
    func wants(_ item: Item) -> Bool { isOpenLoopOn(item, on: today) }
    /// Timed first by time, then untimed in the list's own order.
    func byTime(_ items: [Item]) -> [Item] {
        return items.sorted { a, b in
            let ma = clockMinute(a.startTime)
            let mb = clockMinute(b.startTime)
            if ma != mb {
                guard let ma else { return false }
                guard let mb else { return true }
                return ma < mb
            }
            return (order[a.id] ?? Int.max) < (order[b.id] ?? Int.max)
        }
    }

    var out: [OrganizeTodayRow] = []

    // Routines: listed only while they stand on today (a paused one, or one
    // an off season holds, is on the Paused page).
    if input.organizeOn {
        for routine in input.routines {
            guard routineStandingOn(routine, seasons: input.seasons, on: today, timeZone: input.timeZone).effectiveOn
            else { continue }
            let members = routine.itemIds.compactMap { byId[$0] }.filter { item in
                (item.parentItemId ?? "").isEmpty && item.status != "cancelled"
            }
            // Due today, in the routine's own order.
            let due = routine.itemIds.compactMap { rowById[$0] }
            if let next = due.first(where: wants) {
                let done = due.filter { !wants($0) }.count
                out.append(OrganizeTodayRow(kind: .routine, containerId: routine.id, name: routine.name,
                                            group: .moving, sub: next.title,
                                            trail: "\(done) of \(due.count)",
                                            trailSpoken: "\(done) of \(due.count) done",
                                            minute: clockMinute(routine.usualTime) ?? clockMinute(next.startTime)))
            } else if !due.isEmpty {
                out.append(OrganizeTodayRow(kind: .routine, containerId: routine.id, name: routine.name,
                                            group: .rest, fact: OrganizeTodayCopy.doneToday))
            } else {
                let usual = routine.usualTime.flatMap { $0.isEmpty ? nil : formatCueTime($0, timeFormat: input.timeFormat) }
                out.append(OrganizeTodayRow(kind: .routine, containerId: routine.id, name: routine.name,
                                            group: .rest, fact: routineRestFact(usual: usual, members: members)))
            }
        }
    }

    // Goals: live ones only. Moving when a milestone or check-in is on
    // today's list and still wants doing.
    for goal in input.goals ?? [] where isGoalActive(goal) {
        let progress = goalProgress(goal, itemsById: byId)
        let trail = progress.total > 0 ? "\(progress.achieved) of \(progress.total)" : nil
        let trailSpoken = progress.total > 0 ? "\(progress.achieved) of \(progress.total) milestones reached" : nil
        let marks = Set(goal.milestoneIds + goal.checkinIds)
        if let first = byTime(rows.filter { marks.contains($0.id) && wants($0) }).first {
            out.append(OrganizeTodayRow(kind: .goal, containerId: goal.id, name: goal.name, group: .moving,
                                        sub: first.title, trail: trail, trailSpoken: trailSpoken,
                                        minute: clockMinute(first.startTime)))
        } else {
            // One with milestones says how far along it is; one with none, its date.
            out.append(OrganizeTodayRow(kind: .goal, containerId: goal.id, name: goal.name, group: .rest,
                                        fact: goal.targetOn.flatMap { $0.isEmpty ? nil : formatDay($0) },
                                        trail: trail, trailSpoken: trailSpoken))
        }
    }

    if input.organizeOn {
        // Projects: moving when an open member is on today's list, or its
        // block lands today. Members by folded name. At rest, "3 open"
        // counts the one-offs still pending (a recurring item is open on a
        // DAY, never in the abstract), less any held off today.
        func key(_ name: String) -> [UInt16] { Array(jsLowercased(name).utf16) }
        var openOneOffs: [[UInt16]: Int] = [:]
        for item in input.items {
            guard let name = item.project, !name.isEmpty, (item.parentItemId ?? "").isEmpty else { continue }
            if isRecurring(item.rule) || item.isHabit || inactive.contains(item.id) || !wants(item) { continue }
            openOneOffs[key(name), default: 0] += 1
        }
        var openRows: [[UInt16]: [Item]] = [:]
        for row in rows {
            guard let name = row.project, !name.isEmpty, wants(row) else { continue }
            openRows[key(name), default: []].append(row)
        }
        for project in input.projects {
            let k = key(project.name)
            let blockToday = blocksToday.contains(project.id)
            let openToday = project.name.isEmpty ? [] : byTime(openRows[k] ?? [])
            if let first = openToday.first {
                let trail = openToday.count > 1 ? "\(openToday.count) today" : nil
                out.append(OrganizeTodayRow(kind: .project, containerId: project.id, name: project.name,
                                            group: .moving, sub: first.title, trail: trail,
                                            trailSpoken: trail,
                                            minute: clockMinute(first.startTime)
                                                ?? (blockToday ? clockMinute(project.startTime) : nil)))
            } else if blockToday {
                out.append(OrganizeTodayRow(kind: .project, containerId: project.id, name: project.name,
                                            group: .moving, sub: "Block " + blockWhen(project),
                                            minute: clockMinute(project.startTime)))
            } else {
                let n = project.name.isEmpty ? 0 : (openOneOffs[k] ?? 0)
                out.append(OrganizeTodayRow(kind: .project, containerId: project.id, name: project.name,
                                            group: .rest, fact: projectRestFact(n)))
            }
        }

        // Seasons: never moving. An off season is on the Paused page or
        // over; one still ahead says when.
        for season in input.seasons {
            guard let fact = seasonFact(season, today: today) else { continue }
            out.append(OrganizeTodayRow(kind: .season, containerId: season.id, name: season.name, group: .rest,
                                        fact: fact))
        }
    }

    let moving = out.filter { $0.group == .moving }.sorted { a, b in
        if a.minute != b.minute {
            guard let ma = a.minute else { return false }
            guard let mb = b.minute else { return true }
            return ma < mb
        }
        return nameBefore(a, b)
    }
    let rank = Dictionary(organizeTrackOrder.enumerated().map { ($0.element, $0.offset) },
                          uniquingKeysWith: { a, _ in a })
    let rest = out.filter { $0.group == .rest }.sorted { a, b in
        let ra = rank[a.kind] ?? 0
        let rb = rank[b.kind] ?? 0
        if ra != rb { return ra < rb }
        return nameBefore(a, b)
    }
    return OrganizeTodayList(moving: moving, rest: rest)
}

/// lib/organize-today.ts `ORGANIZE_TODAY_COPY`: the page's own words.
public enum OrganizeTodayCopy {
    public static let moving = "Moving today"
    public static let rest = "Everything else"
    public static let empty = "Nothing to organize yet."
    public static let newAction = "New\u{2026}"
    public static let doneToday = "Done today"
    public static let nothingInIt = "Nothing in it yet"
    public static let seasonOn = "On"
    public static let all = "All"
}

/// lib/organize-today.ts `routineRestFact`: a routine with nothing due today:
/// "Nothing in it yet" at none, else its usual time, else "4 habits" ("items"
/// unless every member is a habit).
public func routineRestFact(usual: String?, members: [Item]) -> String {
    if members.isEmpty { return OrganizeTodayCopy.nothingInIt }
    if let usual { return usual }
    let n = members.count
    let habits = members.allSatisfy(\.isHabit)
    return "\(n) " + (habits ? (n == 1 ? "habit" : "habits") : (n == 1 ? "item" : "items"))
}

/// lib/organize-today.ts `projectRestFact`: "3 open", or nothing to say.
public func projectRestFact(_ open: Int) -> String? {
    return open == 0 ? nil : "\(open) open"
}

/// lib/organize-today.ts `seasonFact`, with the listing rule folded in: nil
/// for an off season (switched off, or an auto one past its last day), which
/// is not listed; "Starts Jan 5" for an auto one still ahead; "Until Mar
/// 20" for an auto one with an end; else "On".
public func seasonFact(_ season: Season, today: DayString) -> String? {
    let d = today.description
    if season.state == "paused" { return nil }
    if season.state == "auto", let starts = season.startsOn, !starts.isEmpty, d < toDateOnly(starts) {
        return "Starts " + formatDay(starts)
    }
    guard isSeasonActiveOn(season, on: today) else { return nil }
    if season.state == "auto", let ends = season.endsOn, !ends.isEmpty { return "Until " + formatDay(ends) }
    return OrganizeTodayCopy.seasonOn
}

/// "HH:mm" (or "H:mm", seconds ignored) as minutes after midnight; nil for
/// nothing or anything that isn't a clock time.
func clockMinute(_ time: String?) -> Int? {
    guard let time, !time.isEmpty else { return nil }
    let parts = time.split(separator: ":", omittingEmptySubsequences: false)
    guard parts.count >= 2, let h = Int(parts[0]), let m = Int(parts[1].prefix(2)), (0..<24).contains(h),
          (0..<60).contains(m)
    else { return nil }
    return h * 60 + m
}

/// Name order: folded, then as written, then by id so equal names keep a
/// fixed order.
private func nameBefore(_ a: OrganizeTodayRow, _ b: OrganizeTodayRow) -> Bool {
    let fa = jsLowercased(a.name)
    let fb = jsLowercased(b.name)
    if fa != fb { return Array(fa.utf16).lexicographicallyPrecedes(Array(fb.utf16)) }
    if a.name != b.name { return Array(a.name.utf16).lexicographicallyPrecedes(Array(b.name.utf16)) }
    return a.containerId < b.containerId
}
