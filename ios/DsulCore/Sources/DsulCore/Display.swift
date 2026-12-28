import Foundation

// Display: how Today groups, orders and narrows its rows (phone web's
// sentence sheet, components/primitives/display-sheet.tsx, Kirby's pick
// 2026-12-27; brought to the iPhone 2026-12-28). On the web these are the
// device-local `dsul-view` settings (lib/view-store.ts: canvasGroupBy,
// canvasSortBy, typeFilter, canvasFilters, plannerShows.routines) and the
// planner store's local Show skipped / Show paused, so the phone keeps its
// own copy on the device too and nothing is sent to the server.

/// What the List layout sections its rows by. The web's Day × List draws its
/// `none` as Habits / Tasks / Projects; the iPhone's List has always drawn
/// one section per project, so Project is its default here and None is one
/// plain list.
public enum DisplayGroup: String, Codable, CaseIterable, Sendable {
    case project, type, priority, bucket
    case ungrouped = "none"

    /// The menu's row (lib/view-options.ts `CANVAS_GROUP_BY_OPTIONS`).
    public var label: String {
        switch self {
        case .project: "Project"
        case .type: "Type"
        case .priority: "Priority"
        case .bucket: "Time bucket"
        case .ungrouped: "None"
        }
    }

    /// The sentence's word: "Group by project", "Group by nothing".
    public var phrase: String { self == .ungrouped ? "nothing" : label.lowercased() }

    /// The row's second line.
    public var hint: String? {
        switch self {
        case .project: nil
        case .type: "Habits, Tasks"
        case .priority: "High, Medium, Low"
        case .bucket: "Anytime, Morning, Afternoon, Evening"
        case .ungrouped: "One list"
        }
    }
}

/// The order inside each section (lib/sort-rows.ts `SortBy`).
public enum DisplaySort: String, Codable, CaseIterable, Sendable {
    case `default`, priority, title

    public var label: String {
        switch self {
        case .default: "Default"
        case .priority: "Priority"
        case .title: "Title A\u{2013}Z"
        }
    }

    /// "in default order", "in A to Z order" (display-menu.tsx).
    public var phrase: String { self == .title ? "A to Z" : label.lowercased() }
}

/// The Type filter (lib/view-options.ts `TYPE_OPTIONS`).
public enum DisplayType: String, Codable, CaseIterable, Sendable {
    case all, tasks, habits

    public var label: String {
        switch self {
        case .all: "All"
        case .tasks: "Tasks"
        case .habits: "Habits"
        }
    }

    /// "Show everything", "Show tasks".
    public var phrase: String { self == .all ? "everything" : label.lowercased() }
}

/// A Priority filter value; `none` is the web's NO_PRIORITY.
public enum DisplayPriority: String, Codable, CaseIterable, Sendable {
    case high, medium, low
    case unset = "none"

    public var label: String {
        switch self {
        case .high: "High"
        case .medium: "Medium"
        case .low: "Low"
        case .unset: "No priority"
        }
    }

    /// What `item` is filed under: an unset or unknown priority is No priority.
    public static func of(_ item: Item) -> DisplayPriority {
        guard let raw = item.priority, let p = DisplayPriority(rawValue: raw), p != .unset else { return .unset }
        return p
    }

    fileprivate var rank: Int {
        switch self {
        case .high: 0
        case .medium: 1
        case .low: 2
        case .unset: 3
        }
    }
}

/// The Display settings, as the phone stores them.
public struct DisplayPrefs: Codable, Equatable, Sendable {
    public var group: DisplayGroup = .project
    public var sort: DisplaySort = .default
    public var type: DisplayType = .all
    /// In the order picked; `orderedPriorities` is the order to show them in.
    public var priorities: [DisplayPriority] = []
    /// Project names, compared folded (the project kind's `caseFold`).
    /// `noProject` ("") is No project.
    public var projects: [String] = []
    public var hideFinished = false
    /// Show skipped: off, a skipped row is hidden rather than gathered at
    /// the foot of the day.
    public var showSkipped = true
    /// Show paused: off, the day's Paused line is hidden.
    public var showPaused = true
    /// Fold each routine into one row (the web's `plannerShows.routines`).
    public var foldRoutines = true

    /// The value No project is stored as (the web's NO_CONTAINER).
    public static let noProject = ""

    public init() {}

    public init(from decoder: Decoder) throws {
        // Every key optional, and a value this build doesn't know reads as
        // its default, so a newer or older blob never resets the rest.
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = DisplayPrefs()
        group = (try? c.decodeIfPresent(DisplayGroup.self, forKey: .group)) ?? d.group
        sort = (try? c.decodeIfPresent(DisplaySort.self, forKey: .sort)) ?? d.sort
        type = (try? c.decodeIfPresent(DisplayType.self, forKey: .type)) ?? d.type
        priorities = (try? c.decodeIfPresent([DisplayPriority].self, forKey: .priorities)) ?? d.priorities
        projects = (try? c.decodeIfPresent([String].self, forKey: .projects)) ?? d.projects
        hideFinished = (try? c.decodeIfPresent(Bool.self, forKey: .hideFinished)) ?? d.hideFinished
        showSkipped = (try? c.decodeIfPresent(Bool.self, forKey: .showSkipped)) ?? d.showSkipped
        showPaused = (try? c.decodeIfPresent(Bool.self, forKey: .showPaused)) ?? d.showPaused
        foldRoutines = (try? c.decodeIfPresent(Bool.self, forKey: .foldRoutines)) ?? d.foldRoutines
    }

    /// How many settings are away from their defaults: the header icon's lime
    /// square is lit while this is above zero (lib/display-summary.ts
    /// `activeCount`). Show skipped, Show paused and the routine fold are
    /// left out, as the web leaves them out: Reset doesn't touch them.
    public var activeCount: Int {
        (group != .project ? 1 : 0) + (sort != .default ? 1 : 0) + (type != .all ? 1 : 0)
            + priorities.count + projects.count + (hideFinished ? 1 : 0)
    }

    /// Can any row be hidden? False means `passes` keeps everything.
    public var narrows: Bool {
        type != .all || !priorities.isEmpty || !projects.isEmpty || hideFinished || !showSkipped
    }

    /// The picked priorities in the menu's order, High first.
    public var orderedPriorities: [DisplayPriority] {
        DisplayPriority.allCases.filter { priorities.contains($0) }
    }

    /// The Priority word: "any priority", "high or no priority", "3
    /// priorities" (display-menu.tsx `priorityPhrase`).
    public var priorityPhrase: String {
        let picked = orderedPriorities.map { $0 == .unset ? "no" : $0.label.lowercased() }
        let said = Self.eitherOf(picked, any: "any", many: "priorities")
        return picked.count > 2 ? said : "\(said) priority"
    }

    /// The Project word: "any project", "Work or no project", "3 projects"
    /// (`containerPhrase`).
    public func projectPhrase(noProjectLabel: String) -> String {
        let names = projects.map { $0 == Self.noProject ? noProjectLabel.lowercased() : $0 }
        return Self.eitherOf(names, any: "any project", many: "projects")
    }

    static func eitherOf(_ names: [String], any: String, many: String) -> String {
        if names.isEmpty { return any }
        return names.count > 2 ? "\(names.count) \(many)" : names.joined(separator: " or ")
    }

    /// Back to the defaults, keeping Show skipped, Show paused and the fold
    /// (lib/display-summary.ts `resetDisplay`).
    public mutating func reset() {
        let keep = (showSkipped, showPaused, foldRoutines)
        self = DisplayPrefs()
        (showSkipped, showPaused, foldRoutines) = keep
    }

    /// Is `name` one of the picked projects (folded)? Nil is No project.
    public func hasProject(_ name: String?) -> Bool {
        let key = Self.fold(name)
        return projects.contains { Self.fold($0) == key }
    }

    /// Ticks or unticks a project (folded, so "work" unticks "Work").
    public mutating func toggleProject(_ name: String?) {
        let key = Self.fold(name)
        if hasProject(name) {
            projects.removeAll { Self.fold($0) == key }
        } else {
            projects.append(name ?? Self.noProject)
        }
    }

    public mutating func togglePriority(_ value: DisplayPriority) {
        if let i = priorities.firstIndex(of: value) {
            priorities.remove(at: i)
        } else {
            priorities.append(value)
        }
    }

    static func fold(_ name: String?) -> String {
        (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    /// Does `item` stay on the day? `done` and `skipped` are at the day drawn.
    /// A habit carries no priority, so the Priority filter leaves it alone
    /// (the web's pass-through rule).
    public func passes(_ item: Item, done: Bool, skipped: Bool) -> Bool {
        switch type {
        case .all: break
        case .tasks: if item.isHabit { return false }
        case .habits: if !item.isHabit { return false }
        }
        if !priorities.isEmpty && !item.isHabit && !priorities.contains(DisplayPriority.of(item)) {
            return false
        }
        if !projects.isEmpty && !hasProject(item.project) { return false }
        if hideFinished && (done || skipped) { return false }
        if !showSkipped && skipped { return false }
        return true
    }

    /// `rows` in the picked order. Default keeps them as they are; the others
    /// are stable, so rows that tie keep the day's order (lib/sort-rows.ts
    /// `sortRows`). A habit ranks as no priority.
    public func sorted(_ rows: [Item]) -> [Item] {
        switch sort {
        case .default:
            return rows
        case .title:
            return stableSorted(rows) { a, b in
                a.title.compare(b.title, options: [.caseInsensitive, .numeric, .diacriticInsensitive])
                    == .orderedAscending
            }
        case .priority:
            return stableSorted(rows) { a, b in
                rank(a) < rank(b)
            }
        }
    }

    private func rank(_ item: Item) -> Int {
        item.isHabit ? DisplayPriority.unset.rank : DisplayPriority.of(item).rank
    }

    private func stableSorted(_ rows: [Item], by less: (Item, Item) -> Bool) -> [Item] {
        rows.enumerated()
            .sorted { a, b in
                if less(a.element, b.element) { return true }
                if less(b.element, a.element) { return false }
                return a.offset < b.offset
            }
            .map(\.element)
    }
}

/// One section the grouping makes: `loose` is the catch-all at the end
/// (No project, No priority, or the one list of None).
public struct DisplaySection: Equatable, Sendable {
    public var id: String
    public var title: String
    public var loose: Bool
    public var items: [Item]

    public init(id: String, title: String, loose: Bool, items: [Item]) {
        self.id = id
        self.title = title
        self.loose = loose
        self.items = items
    }
}

extension DisplayPrefs {
    /// `rows` (already in order) sectioned by `group`, empty sections left
    /// out. `projects` is the container order; `bucket` files a row under its
    /// part of the day. Project's catch-all is titled `noProjectTitle`.
    public func sections(_ rows: [Item], projects names: [String], noProjectTitle: String,
                         bucket: (Item) -> DayBucket) -> [DisplaySection] {
        var out: [DisplaySection] = []
        func add(_ id: String, _ title: String, loose: Bool = false, _ items: [Item]) {
            if !items.isEmpty { out.append(DisplaySection(id: id, title: title, loose: loose, items: items)) }
        }
        switch group {
        case .project:
            for name in names {
                add("project:\(name)", name, rows.filter { Self.fold($0.project) == Self.fold(name) })
            }
            let known = Set(names.map { Self.fold($0) })
            add("loose", noProjectTitle, loose: true,
                rows.filter { $0.project.map { !known.contains(Self.fold($0)) } ?? true })
        case .type:
            add("type:habits", "Habits", rows.filter(\.isHabit))
            add("type:tasks", "Tasks", rows.filter { !$0.isHabit })
        case .priority:
            for p in DisplayPriority.allCases where p != .unset {
                add("priority:\(p.rawValue)", p.label, rows.filter { !$0.isHabit && DisplayPriority.of($0) == p })
            }
            add("priority:none", DisplayPriority.unset.label, loose: true,
                rows.filter { $0.isHabit || DisplayPriority.of($0) == .unset })
        case .bucket:
            for b in bucketOrder {
                add("bucket:\(b.rawValue)", b.label, rows.filter { bucket($0) == b })
            }
        case .ungrouped:
            add("all", "", loose: true, rows)
        }
        return out
    }
}
