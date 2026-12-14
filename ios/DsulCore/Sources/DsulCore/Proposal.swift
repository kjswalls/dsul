import Foundation

// The change card on the iPhone (C2, mobile overhaul R2-4): the AI's
// proposal, its rows, which rows the phone can apply, and the tally.
//
// Port of packages/types/src/schemas.ts `ProposalDraftSchema` (the card's
// shape; a card that does not parse is drawn as nothing), of lib/proposal.ts
// `describeOperation` (one line per change, the copy contract: where things
// land, never what was missed) and of lib/conversation-summary.ts
// `tallyOperations` (what an accepted card counts as). Which row runs through
// which /api/app intent is handoffs/iphone-chat.md's table ("Applying a card
// on the phone"): rows with no intent on the phone are drawn without a tick.
// From R3 a habit or a custom-type item is made with the create route's
// `itemType` and a goal membership is the item intent `goal` (ChatCardWrites.swift
// holds both bodies, the one place the server contract is spelled out), and
// CardUndo.swift works out the writes that take an applied card back.

// MARK: - The card

/// A field an update may set, clear (JSON null) or leave alone (absent).
public enum ProposalField<T: Sendable & Hashable>: Sendable, Hashable {
    case absent
    case clear
    case set(T)

    public var value: T? {
        if case .set(let v) = self { return v }
        return nil
    }

    public var isAbsent: Bool { self == .absent }
}

public struct ProposalCreateOp: Sendable, Hashable {
    public var itemType: String
    public var title: String
    public var startDate: String?
    public var startTime: String?
    public var timeBucket: String?
    public var priority: String?
    public var notes: String?
    public var project: String?
    public var parentItemId: String?
    public var repeatFrequency: String?
    public var repeatDays: [Int]?
    public var repeatMonthDay: Int?
    public var timesPerDay: Int?

    public init(itemType: String, title: String, startDate: String? = nil, startTime: String? = nil, timeBucket: String? = nil, priority: String? = nil, notes: String? = nil, project: String? = nil, parentItemId: String? = nil, repeatFrequency: String? = nil, repeatDays: [Int]? = nil, repeatMonthDay: Int? = nil, timesPerDay: Int? = nil) {
        self.itemType = itemType
        self.title = title
        self.startDate = startDate
        self.startTime = startTime
        self.timeBucket = timeBucket
        self.priority = priority
        self.notes = notes
        self.project = project
        self.parentItemId = parentItemId
        self.repeatFrequency = repeatFrequency
        self.repeatDays = repeatDays
        self.repeatMonthDay = repeatMonthDay
        self.timesPerDay = timesPerDay
    }
}

public struct ProposalUpdateOp: Sendable, Hashable {
    public var itemId: String
    public var title: String?
    public var notes: String?
    public var startDate: ProposalField<String>
    public var startTime: ProposalField<String>
    public var timeBucket: ProposalField<String>
    public var priority: ProposalField<String>
    public var status: String?
    public var repeatFrequency: String?
    public var repeatDays: [Int]?
    public var repeatMonthDay: Int?
    public var timesPerDay: Int?

    public init(itemId: String, title: String? = nil, notes: String? = nil, startDate: ProposalField<String> = .absent, startTime: ProposalField<String> = .absent, timeBucket: ProposalField<String> = .absent, priority: ProposalField<String> = .absent, status: String? = nil, repeatFrequency: String? = nil, repeatDays: [Int]? = nil, repeatMonthDay: Int? = nil, timesPerDay: Int? = nil) {
        self.itemId = itemId
        self.title = title
        self.notes = notes
        self.startDate = startDate
        self.startTime = startTime
        self.timeBucket = timeBucket
        self.priority = priority
        self.status = status
        self.repeatFrequency = repeatFrequency
        self.repeatDays = repeatDays
        self.repeatMonthDay = repeatMonthDay
        self.timesPerDay = timesPerDay
    }
}

public struct ProposalVerbOp: Sendable, Hashable {
    public var verb: String
    public var itemId: String
    public var date: String?
    public var until: String?

    public init(verb: String, itemId: String, date: String? = nil, until: String? = nil) {
        self.verb = verb
        self.itemId = itemId
        self.date = date
        self.until = until
    }
}

public struct ProposalContainerOp: Sendable, Hashable {
    public var container: String
    public var containerId: String?
    public var name: String?
    public var notes: String?
    public var why: String?
    public var usualTime: String?
    public var startsOn: String?
    public var endsOn: String?
    public var targetOn: String?
    public var itemIds: [String]?
    public var state: String?
    public var until: String?

    public init(container: String, containerId: String? = nil, name: String? = nil, notes: String? = nil, why: String? = nil, usualTime: String? = nil, startsOn: String? = nil, endsOn: String? = nil, targetOn: String? = nil, itemIds: [String]? = nil, state: String? = nil, until: String? = nil) {
        self.container = container
        self.containerId = containerId
        self.name = name
        self.notes = notes
        self.why = why
        self.usualTime = usualTime
        self.startsOn = startsOn
        self.endsOn = endsOn
        self.targetOn = targetOn
        self.itemIds = itemIds
        self.state = state
        self.until = until
    }
}

public struct ProposalMembershipOp: Sendable, Hashable {
    public var itemId: String
    public var container: String
    public var containerId: String
    public var member: Bool
    public var role: String?

    public init(itemId: String, container: String, containerId: String, member: Bool, role: String? = nil) {
        self.itemId = itemId
        self.container = container
        self.containerId = containerId
        self.member = member
        self.role = role
    }
}

public enum ProposalOperation: Sendable, Hashable {
    case create(ProposalCreateOp)
    case update(ProposalUpdateOp)
    case verb(ProposalVerbOp)
    case container(ProposalContainerOp)
    case membership(ProposalMembershipOp)
    case delete(what: String, id: String)
    case resetStreak(itemId: String)

    public var isDestructive: Bool {
        switch self {
        case .delete, .resetStreak: true
        default: false
        }
    }
}

/// A `ProposalDraft`: the card's headline, an optional line under it, and
/// 1...20 operations.
public struct ProposalDraft: Sendable, Hashable {
    public var summary: String
    public var rationale: String?
    public var operations: [ProposalOperation]

    public init(summary: String, rationale: String? = nil, operations: [ProposalOperation]) {
        self.summary = summary
        self.rationale = rationale
        self.operations = operations
    }

    /// The frame's `proposal`, read against the schema: nil for anything the
    /// schema refuses (a missing summary, no operations, more than 20, an
    /// unknown kind, a field of the wrong type), so a malformed card is
    /// drawn as nothing.
    public static func read(_ raw: Any) -> ProposalDraft? {
        guard let json = raw as? [String: Any],
              let summary = json["summary"] as? String, !summary.isEmpty, summary.count <= 200,
              let rawOps = json["operations"] as? [Any], (1...20).contains(rawOps.count)
        else { return nil }
        var rationale: String? = nil
        if let r = json["rationale"], !(r is NSNull) {
            guard let s = r as? String, s.count <= 1000 else { return nil }
            rationale = s
        }
        var ops: [ProposalOperation] = []
        for raw in rawOps {
            guard let op = readOperation(raw) else { return nil }
            ops.append(op)
        }
        return ProposalDraft(summary: summary, rationale: rationale, operations: ops)
    }

    /// The same, from JSON bytes.
    public static func read(data: Data) -> ProposalDraft? {
        guard let object = try? JSONSerialization.jsonObject(with: data, options: []) else { return nil }
        return read(object)
    }
}

// MARK: Reading

private struct Bad: Error {}

private struct Fields {
    let json: [String: Any]

    func has(_ key: String) -> Bool { json[key] != nil }

    func string(_ key: String, max: Int = .max, min: Int = 0) throws -> String? {
        guard let raw = json[key] else { return nil }
        guard let s = raw as? String, s.count >= min, s.count <= max else { throw Bad() }
        return s
    }

    func required(_ key: String, max: Int = .max) throws -> String {
        guard let s = try string(key, max: max, min: 1) else { throw Bad() }
        return s
    }

    func day(_ key: String) throws -> String? {
        guard let s = try string(key) else { return nil }
        guard isDayString(s) else { throw Bad() }
        return s
    }

    func int(_ key: String, _ range: ClosedRange<Int>) throws -> Int? {
        guard let raw = json[key] else { return nil }
        guard let n = jsonInt(raw), range.contains(n) else { throw Bad() }
        return n
    }

    func bool(_ key: String) throws -> Bool? {
        guard let raw = json[key] else { return nil }
        guard let b = jsonBool(raw) else { throw Bad() }
        return b
    }

    func oneOf(_ key: String, _ allowed: Set<String>) throws -> String? {
        guard let s = try string(key) else { return nil }
        guard allowed.contains(s) else { throw Bad() }
        return s
    }

    /// Absent, null (a clear) or a value.
    func nullable(_ key: String, _ allowed: Set<String>? = nil) throws -> ProposalField<String> {
        guard let raw = json[key] else { return .absent }
        if raw is NSNull { return .clear }
        guard let s = raw as? String else { throw Bad() }
        if let allowed, !allowed.contains(s) { throw Bad() }
        return .set(s)
    }

    func days(_ key: String) throws -> [Int]? {
        guard let raw = json[key] else { return nil }
        guard let list = raw as? [Any], (1...7).contains(list.count) else { throw Bad() }
        return try list.map { item in
            guard let n = jsonInt(item), (0...6).contains(n) else { throw Bad() }
            return n
        }
    }

    func ids(_ key: String) throws -> [String]? {
        guard let raw = json[key] else { return nil }
        guard let list = raw as? [Any], (1...50).contains(list.count) else { throw Bad() }
        return try list.map { item in
            guard let s = item as? String, (1...200).contains(s.count) else { throw Bad() }
            return s
        }
    }
}

private let timeBuckets: Set<String> = ["anytime", "morning", "afternoon", "evening"]
private let priorities: Set<String> = ["low", "medium", "high"]
private let frequencies: Set<String> = ["none", "daily", "weekdays", "weekends", "monthly", "custom"]
private let containerKinds: Set<String> = ["project", "routine", "season", "goal"]

/// A JSON `true`/`false`, never a 1 or 0: JSONSerialization gives a Swift
/// Bool on Linux and an NSNumber whose type code is "c" on Apple's.
private func jsonBool(_ raw: Any) -> Bool? {
    if let b = raw as? Bool, type(of: raw) == Bool.self { return b }
    if let n = raw as? NSNumber, String(cString: n.objCType) == "c" { return n.boolValue }
    return nil
}

/// A JSON whole number, never a boolean or a fraction.
private func jsonInt(_ raw: Any) -> Int? {
    if jsonBool(raw) != nil { return nil }
    if let i = raw as? Int, type(of: raw) == Int.self { return i }
    let d: Double
    if let n = raw as? NSNumber { d = n.doubleValue } else if let x = raw as? Double { d = x } else { return nil }
    guard d == d.rounded(), abs(d) < 1e9 else { return nil }
    return Int(d)
}

private func isDayString(_ s: String) -> Bool {
    let parts = s.split(separator: "-", omittingEmptySubsequences: false)
    return parts.count == 3 && parts[0].count == 4 && parts[1].count == 2 && parts[2].count == 2
        && parts.allSatisfy { $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) }
}

private func readOperation(_ raw: Any) -> ProposalOperation? {
    guard let json = raw as? [String: Any], let kind = json["kind"] as? String else { return nil }
    let f = Fields(json: json)
    do {
        switch kind {
        case "create":
            return .create(ProposalCreateOp(
                itemType: try f.required("itemType", max: 100),
                title: try f.required("title", max: 500),
                startDate: try f.string("startDate"),
                startTime: try f.string("startTime"),
                timeBucket: try f.oneOf("timeBucket", timeBuckets),
                priority: try f.oneOf("priority", priorities),
                notes: try f.string("notes", max: 10_000),
                project: try f.string("project", max: 200),
                parentItemId: try f.string("parentItemId", min: 1),
                repeatFrequency: try f.oneOf("repeatFrequency", frequencies),
                repeatDays: try f.days("repeatDays"),
                repeatMonthDay: try f.int("repeatMonthDay", 1...31),
                timesPerDay: try f.int("timesPerDay", 1...100)))
        case "update":
            return .update(ProposalUpdateOp(
                itemId: try f.required("itemId", max: 200),
                title: try f.string("title", max: 500, min: 1),
                notes: try f.string("notes", max: 10_000),
                startDate: try f.nullable("startDate"),
                startTime: try f.nullable("startTime"),
                timeBucket: try f.nullable("timeBucket", timeBuckets),
                priority: try f.nullable("priority", priorities),
                status: try f.string("status"),
                repeatFrequency: try f.oneOf("repeatFrequency", frequencies),
                repeatDays: try f.days("repeatDays"),
                repeatMonthDay: try f.int("repeatMonthDay", 1...31),
                timesPerDay: try f.int("timesPerDay", 1...100)))
        case "verb":
            guard let verb = try f.oneOf("verb", ["complete", "skip", "unskip", "pause", "resume"]) else { return nil }
            return .verb(ProposalVerbOp(verb: verb, itemId: try f.required("itemId", max: 200),
                                        date: try f.day("date"), until: try f.day("until")))
        case "container":
            guard let container = try f.oneOf("container", containerKinds) else { return nil }
            if let t = try f.string("usualTime") {
                guard t.count == 5, t.dropFirst(2).first == ":" else { return nil }
            }
            return .container(ProposalContainerOp(
                container: container,
                containerId: try f.string("containerId", max: 200, min: 1),
                name: try f.string("name", max: 200, min: 1),
                notes: try f.string("notes", max: 10_000),
                why: try f.string("why", max: 2_000),
                usualTime: try f.string("usualTime"),
                startsOn: try f.day("startsOn"),
                endsOn: try f.day("endsOn"),
                targetOn: try f.day("targetOn"),
                itemIds: try f.ids("itemIds"),
                state: try f.oneOf("state", ["active", "paused", "auto", "achieved", "abandoned"]),
                until: try f.day("until")))
        case "membership":
            guard let container = try f.oneOf("container", containerKinds) else { return nil }
            return .membership(ProposalMembershipOp(
                itemId: try f.required("itemId", max: 200),
                container: container,
                containerId: try f.required("containerId", max: 200),
                member: try f.bool("member") ?? true,
                role: try f.oneOf("role", ["member", "milestone", "checkin"])))
        case "delete":
            guard let what = try f.oneOf("what", ["item", "project", "routine", "season", "goal"]) else { return nil }
            return .delete(what: what, id: try f.required("id", max: 200))
        case "resetStreak":
            return .resetStreak(itemId: try f.required("itemId", max: 200))
        default:
            return nil
        }
    } catch {
        return nil
    }
}

// MARK: - What the phone knows

/// What the card reads off the phone's planner: the items, today, the type
/// labels, and the containers by kind (id to name, and each one's member
/// count for a delete's line).
public struct ProposalWorld: Sendable {
    public var items: [Item]
    public var today: String
    /// A custom type's label, by slug.
    public var typeLabels: [String: String]
    /// "project" | "routine" | "season" | "goal" → id → name.
    public var containers: [String: [String: String]]
    /// "kind:id" → how many items are in it.
    public var memberCounts: [String: Int]
    /// Goal id → item id → role, for a membership line.
    public var goalRoles: [String: [String: String]]
    /// (R3) The item writes the server lists (`PlannerPayload.writes`); nil
    /// when unknown (the sample), which takes every write. A server that
    /// doesn't list `goal` leaves a goal row to the computer.
    public var writes: Set<String>? = nil

    public init(items: [Item], today: String, typeLabels: [String: String] = [:],
                containers: [String: [String: String]] = [:], memberCounts: [String: Int] = [:],
                goalRoles: [String: [String: String]] = [:]) {
        self.items = items
        self.today = today
        self.typeLabels = typeLabels
        self.containers = containers
        self.memberCounts = memberCounts
        self.goalRoles = goalRoles
    }

    public func item(_ id: String) -> Item? {
        guard let uuid = UUID(uuidString: id) else { return nil }
        return items.first { $0.id == uuid }
    }

    public func containerName(_ kind: String, _ id: String?) -> String? {
        guard let id else { return nil }
        let names = containers[kind] ?? [:]
        return names[id] ?? names.first { $0.key.lowercased() == id.lowercased() }?.value
    }

    /// The project a name folds to (the kind's `caseFold`), its id and name.
    public func project(named name: String) -> (id: String, name: String)? {
        let folded = jsLowercased(jsTrim(name))
        guard !folded.isEmpty else { return nil }
        return (containers["project"] ?? [:]).first { jsLowercased($0.value) == folded }.map { ($0.key, $0.value) }
    }

    fileprivate func label(_ type: String) -> String {
        switch type {
        case "task": return "task"
        case "habit": return "habit"
        default: return (typeLabels[type] ?? type).lowercased()
        }
    }
}


// MARK: - Lines (lib/proposal.ts describeOperation)

private let dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
private let monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/// yyyy-MM-dd → "Thu Aug 6"; anything unparseable left alone.
public func proposalFriendlyDate(_ s: String) -> String {
    guard let day = DayString(String(s.prefix(10))) else { return s }
    return "\(dayNames[day.weekday]) \(monthNames[day.month - 1]) \(day.day)"
}

private func ordinal(_ n: Int) -> String {
    let tail = (11...13).contains(n % 100) ? "th" : (n % 10 < 4 ? ["th", "st", "nd", "rd"][n % 10] : "th")
    return "\(n)\(tail)"
}

private func repeatWords(_ frequency: String?, _ days: [Int]?, _ monthDay: Int?) -> String {
    switch frequency {
    case "daily": return "daily"
    case "weekdays": return "on weekdays"
    case "weekends": return "on weekends"
    case "monthly": return monthDay.map { "monthly on the \(ordinal($0))" } ?? "monthly"
    case "custom":
        let names = (days ?? []).sorted().compactMap { (0...6).contains($0) ? dayNames[$0] : nil }
        guard let last = names.last else { return "on set days" }
        return names.count > 1 ? "every \(names.dropLast().joined(separator: ", ")) and \(last)" : "every \(last)"
    default: return "repeating"
    }
}

private func count(_ n: Int, _ word: String) -> String { n == 1 ? "1 \(word)" : "\(n) \(word)s" }

private func joinNames(_ names: [String]) -> String {
    if names.count <= 1 { return names.first ?? "" }
    if names.count > 3 { return "\(names.prefix(2).joined(separator: ", ")) and \(names.count - 2) more" }
    return "\(names.dropLast().joined(separator: ", ")) and \(names.last!)"
}

private let rolePhrase = ["member": "a member", "milestone": "a milestone", "checkin": "a check-in"]

private func isRecurringItem(_ item: Item) -> Bool {
    guard let f = item.repeatFrequency else { return false }
    return !f.isEmpty && f != "none"
}

/// One scannable line for one change: lib/proposal.ts `describeOperation`.
public func describeProposalOperation(_ operation: ProposalOperation, _ world: ProposalWorld) -> String {
    switch operation {
    case .create(let op):
        if let parentId = op.parentItemId {
            if let parent = world.item(parentId) { return "\(op.title) (under \(parent.title))" }
            return "Step: \(op.title)"
        }
        let when = op.startDate.map { " for \(proposalFriendlyDate($0))" } ?? ""
        let repeats = (op.repeatFrequency.map { $0 != "none" } ?? false)
            ? ", \(repeatWords(op.repeatFrequency, op.repeatDays, op.repeatMonthDay))" : ""
        let times = (op.timesPerDay ?? 0) > 1 ? ", \(op.timesPerDay!) times a day" : ""
        return "New \(world.label(op.itemType)): \(op.title)\(when)\(repeats)\(times)"

    case .verb(let op):
        let target = world.item(op.itemId)
        let title = target?.title ?? "this item"
        let day = op.date.flatMap { $0 != world.today ? " on \(proposalFriendlyDate($0))" : nil }
        switch op.verb {
        case "complete":
            if let target, !isRecurringItem(target), !target.isHabit { return "\(title): mark done" }
            return "\(title): done\(day ?? " today")"
        case "skip": return "\(title): skip\(day ?? " today")"
        case "unskip": return "\(title): unskip\(day ?? " today")"
        case "pause": return op.until.map { "\(title): pause until \(proposalFriendlyDate($0))" } ?? "\(title): pause"
        default: return "\(title): resume"
        }

    case .update(let op):
        let target = world.item(op.itemId)
        let title = target?.title ?? "this item"
        var parts: [String] = []
        if let t = op.title { parts.append("rename to \"\(t)\"") }
        switch op.startDate {
        case .clear: parts.append("move to Braindump")
        case .set(let d): parts.append("move to \(proposalFriendlyDate(d))")
        case .absent: break
        }
        switch op.startTime {
        case .clear: parts.append("clear the time")
        case .set(let t): parts.append("set \(t)")
        case .absent: break
        }
        if let bucket = op.timeBucket.value { parts.append(bucket) }
        if op.repeatFrequency == "none" {
            parts.append("stop repeating")
        } else if op.repeatFrequency != nil || op.repeatDays != nil || op.repeatMonthDay != nil {
            parts.append("repeat " + repeatWords(op.repeatFrequency ?? target?.repeatFrequency,
                                                  op.repeatDays ?? target?.repeatDays,
                                                  op.repeatMonthDay ?? target?.repeatMonthDay))
        }
        if let n = op.timesPerDay { parts.append("\(n) times a day") }
        switch op.priority {
        case .clear: parts.append("clear priority")
        case .set(let p): parts.append("\(p) priority")
        case .absent: break
        }
        if let status = op.status {
            let doneStatus = target?.isHabit == true ? "done" : "completed"
            parts.append(status == doneStatus ? "mark done" : "mark \(status)")
        }
        return parts.isEmpty ? title : "\(title): \(parts.joined(separator: ", "))"

    case .container(let op):
        let word = op.container
        var extras: [String] = []
        if let t = op.usualTime { extras.append("usually at \(t)") }
        if let s = op.startsOn, let e = op.endsOn {
            extras.append("\(proposalFriendlyDate(s)) to \(proposalFriendlyDate(e))")
        } else if let s = op.startsOn {
            extras.append("from \(proposalFriendlyDate(s))")
        } else if let e = op.endsOn {
            extras.append("until \(proposalFriendlyDate(e))")
        }
        if let t = op.targetOn { extras.append("by \(proposalFriendlyDate(t))") }
        let existing = world.containerName(op.container, op.containerId)
        if op.containerId == nil {
            let members = (op.itemIds ?? []).compactMap { world.item($0)?.title }
            if !members.isEmpty { extras.append("with \(joinNames(members))") }
            return "New \(word): \(op.name ?? "")\(extras.isEmpty ? "" : ", " + extras.joined(separator: ", "))"
        }
        var parts: [String] = []
        if let name = op.name, name != existing { parts.append("rename to \"\(name)\"") }
        parts.append(contentsOf: extras)
        if op.notes != nil { parts.append("new notes") }
        if op.why != nil { parts.append("new reason why") }
        if let state = op.state { parts.append(stateWords(op, state)) }
        let title = existing.map { "\($0) (\(word))" } ?? "This \(word)"
        return parts.isEmpty ? title : "\(title): \(parts.joined(separator: ", "))"

    case .membership(let op):
        let title = world.item(op.itemId)?.title ?? "This item"
        let where_ = world.containerName(op.container, op.containerId) ?? "the \(op.container)"
        if !op.member { return "\(title): take out of \(where_)" }
        if let role = op.role {
            let phrase = rolePhrase[role] ?? role
            let held = op.container == "goal" ? world.goalRoles[op.containerId]?[op.itemId.lowercased()] : nil
            return held != nil ? "\(title): make \(phrase) of \(where_)" : "\(title): add to \(where_) as \(phrase)"
        }
        return op.container == "project" ? "\(title): file under \(where_)" : "\(title): add to \(where_)"

    case .delete(let what, let id):
        let trash = "It goes to the trash for 30 days."
        if what == "item" {
            guard let item = world.item(id) else { return "Delete this item. \(trash)" }
            let steps = world.items.filter { $0.parentItemId?.lowercased() == item.id.uuidString.lowercased() }.count
            if item.isHabit {
                let streak = (item.streak ?? 0) > 0 ? ", its \(item.streak!)-day streak" : ""
                let withSteps = steps > 0 ? ", its \(count(steps, "step"))" : ""
                return "Delete the habit \"\(item.title)\"\(streak)\(withSteps) and its history. \(trash)"
            }
            return "Delete \"\(item.title)\"\(steps > 0 ? " and its \(count(steps, "step"))" : ""). \(trash)"
        }
        guard let name = world.containerName(what, id) else { return "Delete this \(what). \(trash)" }
        let n = world.memberCounts["\(what):\(id)"] ?? 0
        let verb = n == 1 ? "stays" : "stay"
        let stays: String
        if n == 0 {
            stays = ""
        } else {
            switch what {
            case "project": stays = " Its \(count(n, "item")) \(verb), in no project."
            case "season": stays = " Its \(count(n, "item")) \(verb), no longer waiting on the season."
            case "routine": stays = " Its \(count(n, "item")) \(verb), no longer paused together."
            default: stays = " Its \(count(n, "item")) \(verb)."
            }
        }
        return "Delete the \(what) \"\(name)\".\(stays) \(trash)"

    case .resetStreak(let itemId):
        let item = world.item(itemId)
        let from = (item?.streak ?? 0) > 0 ? " from \(count(item!.streak!, "day"))" : ""
        return "Reset the streak on \"\(item?.title ?? "this habit")\"\(from) to 0. Its history stays: days already ticked stay ticked."
    }
}

private func stateWords(_ op: ProposalContainerOp, _ state: String) -> String {
    switch state {
    case "paused": return op.until.map { "pause until \(proposalFriendlyDate($0))" } ?? "pause until you resume it"
    case "active": return op.container == "routine" ? "resume" : op.container == "season" ? "turn on" : "make active again"
    case "auto": return "follow its dates"
    case "achieved": return "mark achieved"
    case "abandoned": return "set aside"
    default: return ""
    }
}

// MARK: - Applying (handoffs/iphone-chat.md's table)

/// One write to one existing item, as the phone's item intents send it.
public enum ProposalItemStep: Sendable, Hashable {
    case title(String)
    case notes(String?)
    case priority(String?)
    /// `move {date}`.
    case move(String)
    /// `unschedule`: back to Braindump.
    case unschedule
    /// `time {timeBucket?, startTime?}`: each nil when it didn't change.
    case time(bucket: ColumnWrite?, startTime: ColumnWrite?)
    /// `repeat {frequency, days?, monthDay?}`.
    case repeats(frequency: String, days: [Int]?, monthDay: Int?)
    case timesPerDay(Int)
    /// `complete {date, done}`.
    case complete(date: String, done: Bool)
    /// `skip {date, skipped}`.
    case skip(date: String, skipped: Bool)
    /// `pause {paused: true, pausedUntil?}`.
    case pause(until: String?)
    /// `pause {paused: false}`.
    case resume
    /// `letGo`: cancelled.
    case letGo
    /// `project {projectId}`; nil for no project.
    case project(id: String?, name: String?)
    /// `collect {kind, containerId, member}`.
    case collect(kind: String, containerId: String, member: Bool)
    /// (R3) `goal {goalId, member, role?}`: one goal membership, or its role.
    case goal(goalId: String, member: Bool, role: String?)
    /// (R3, an Undo only) `schedule {date, startTime}`: back on its day at
    /// its time, as a timed row was before the card moved it.
    case schedule(date: String, startTime: String)
    case delete
    case resetStreak
}

/// One write to one existing container.
public enum ProposalContainerStep: Sendable, Hashable {
    case rename(String)
    case notes(String?)
    case why(String?)
    /// "HH:mm", or nil to clear it (an Undo of a usual time that was unset).
    case usualTime(String?)
    case pause(until: String?)
    case resume
    case seasonState(String)
    /// Both ends, the other one as the planner holds it.
    case seasonDates(startsOn: String?, endsOn: String?)
    case goalState(String)
    case goalWindow(startsOn: String?, targetOn: String?)
    /// (R3, an Undo only) A season's Runs exactly as given, nil clearing an
    /// end: the dates as they were before the card.
    case seasonDatesExact(startsOn: String?, endsOn: String?)
    /// (R3, an Undo only) A goal's window exactly as given.
    case goalWindowExact(startsOn: String?, targetOn: String?)
    case delete
}

/// (R3) A new habit or custom-type item from a card: `POST /api/app/items`
/// with its `itemType` (ChatCardWrites.swift `ItemCreateBody`), then the
/// usual follow-up intents on it.
public struct ProposalNewItem: Sendable, Hashable {
    /// "habit", or a custom type's slug. Never "task", which is a capture.
    public var itemType: String
    public var title: String
    public var repeats: ItemCreateBody.Repeat?
    public var startDate: String?
    public var steps: [ProposalItemStep]

    public init(itemType: String, title: String, repeats: ItemCreateBody.Repeat? = nil, startDate: String? = nil,
                steps: [ProposalItemStep] = []) {
        self.itemType = itemType
        self.title = title
        self.repeats = repeats
        self.startDate = startDate
        self.steps = steps
    }
}

/// What one ticked row does on the phone.
public enum ProposalApply: Sendable, Hashable {
    /// `POST /api/app/items {id, title}`, then the steps on the new item.
    case createTask(title: String, date: String?, steps: [ProposalItemStep])
    /// (R3) A habit or a custom-type item: the create route with its type.
    case createItem(ProposalNewItem)
    /// The parent's `addSubtask`.
    case subtask(parent: UUID, title: String)
    /// Steps on an existing item.
    case item(UUID, [ProposalItemStep])
    /// `POST /api/app/containers/:kind {id, name}`, its fields, then each
    /// member (a project's re-filed, a routine's or season's collected, a
    /// goal's joined as a member through the `goal` intent).
    case newContainer(kind: String, name: String, steps: [ProposalContainerStep], members: [UUID])
    /// Steps on an existing container.
    case container(kind: String, id: String, [ProposalContainerStep])
}

/// Why a row has no tick.
public enum ProposalHold: Sendable, Hashable {
    /// No intent on the phone: "Do this one on your computer". Since R3 no
    /// operation the schema takes lands here; kept for one a later schema
    /// adds before the phone learns it.
    case computerOnly
    /// What it names is not in the phone's planner now.
    case gone

    public var line: String {
        switch self {
        case .computerOnly: ChatCopy.computerOnly
        case .gone: ChatCopy.gone
        }
    }
}

/// One row of the card.
public struct ProposalRow: Sendable, Hashable, Identifiable {
    public var id: Int { index }
    public var index: Int
    public var text: String
    public var operation: ProposalOperation
    public var apply: ProposalApply?
    public var hold: ProposalHold?

    public var canApply: Bool { apply != nil }
}

/// The card's rows, each with what it does here or why it can't.
public func proposalRows(_ draft: ProposalDraft, _ world: ProposalWorld) -> [ProposalRow] {
    draft.operations.enumerated().map { index, op in
        let plan = planOperation(op, world)
        return ProposalRow(index: index, text: describeProposalOperation(op, world), operation: op,
                           apply: plan.apply, hold: plan.hold)
    }
}

private struct Plan {
    var apply: ProposalApply?
    var hold: ProposalHold?
    static let computer = Plan(apply: nil, hold: .computerOnly)
    static let gone = Plan(apply: nil, hold: .gone)
    static func does(_ a: ProposalApply) -> Plan { Plan(apply: a, hold: nil) }
}

private func repeatStep(_ frequency: String?, _ days: [Int]?, _ monthDay: Int?, current: Item?) -> ProposalItemStep? {
    guard frequency != nil || days != nil || monthDay != nil else { return nil }
    guard let f = frequency ?? current?.repeatFrequency else { return nil }
    let d = f == "custom" ? (days ?? current?.repeatDays) : nil
    let m = f == "monthly" ? (monthDay ?? current?.repeatMonthDay) : nil
    return .repeats(frequency: f, days: d, monthDay: m)
}

private func planOperation(_ operation: ProposalOperation, _ world: ProposalWorld) -> Plan {
    switch operation {
    case .create(let op):
        if let parentId = op.parentItemId {
            guard let parent = world.item(parentId), parent.parentItemId == nil else { return .gone }
            return .does(.subtask(parent: parent.id, title: op.title))
        }
        guard op.itemType == "task" else { return planNewItem(op, world) }
        var steps: [ProposalItemStep] = []
        if op.startTime != nil || op.timeBucket != nil {
            if op.startDate != nil {
                steps.append(.time(bucket: op.timeBucket.map { .set($0) }, startTime: op.startTime.map { .set($0) }))
            }
        }
        if let p = op.priority { steps.append(.priority(p)) }
        if let n = op.notes, !jsTrim(n).isEmpty { steps.append(.notes(n)) }
        if let r = repeatStep(op.repeatFrequency, op.repeatDays, op.repeatMonthDay, current: nil),
           op.repeatFrequency != "none" {
            steps.append(r)
        }
        if let name = op.project, let project = world.project(named: name) {
            steps.append(.project(id: project.id, name: project.name))
        }
        return .does(.createTask(title: op.title, date: op.startDate, steps: steps))

    case .update(let op):
        guard let item = world.item(op.itemId) else { return .gone }
        var steps: [ProposalItemStep] = []
        if let t = op.title { steps.append(.title(t)) }
        if let n = op.notes { steps.append(.notes(jsTrim(n).isEmpty ? nil : n)) }
        switch op.priority {
        case .clear: steps.append(.priority(nil))
        case .set(let p): steps.append(.priority(p))
        case .absent: break
        }
        switch op.startDate {
        case .clear: steps.append(.unschedule)
        case .set(let d): steps.append(.move(d))
        case .absent: break
        }
        let bucket: ColumnWrite? = switch op.timeBucket {
        case .clear: .clear
        case .set(let b): .set(b)
        case .absent: nil
        }
        let time: ColumnWrite? = switch op.startTime {
        case .clear: .clear
        case .set(let t): .set(t)
        case .absent: nil
        }
        if bucket != nil || time != nil { steps.append(.time(bucket: bucket, startTime: time)) }
        if let r = repeatStep(op.repeatFrequency, op.repeatDays, op.repeatMonthDay, current: item) { steps.append(r) }
        if let n = op.timesPerDay { steps.append(.timesPerDay(n)) }
        switch op.status {
        case "completed"?, "done"?: steps.append(.complete(date: world.today, done: true))
        case "pending"?: steps.append(.complete(date: world.today, done: false))
        case "cancelled"?: steps.append(.letGo)
        default: break
        }
        return steps.isEmpty ? .gone : .does(.item(item.id, steps))

    case .verb(let op):
        guard let item = world.item(op.itemId) else { return .gone }
        let date = op.date ?? world.today
        let step: ProposalItemStep = switch op.verb {
        case "complete": .complete(date: date, done: true)
        case "skip": .skip(date: date, skipped: true)
        case "unskip": .skip(date: date, skipped: false)
        case "pause": .pause(until: op.until)
        default: .resume
        }
        return .does(.item(item.id, [step]))

    case .container(let op):
        var steps: [ProposalContainerStep] = []
        if let id = op.containerId {
            guard let existing = world.containerName(op.container, id) else { return .gone }
            if let name = op.name, name != existing { steps.append(.rename(name)) }
            if let n = op.notes, op.container != "goal" { steps.append(.notes(jsTrim(n).isEmpty ? nil : n)) }
            if let w = op.why, op.container == "goal" { steps.append(.why(jsTrim(w).isEmpty ? nil : w)) }
            if let t = op.usualTime, op.container == "routine" { steps.append(.usualTime(t)) }
            if op.container == "season", op.startsOn != nil || op.endsOn != nil {
                steps.append(.seasonDates(startsOn: op.startsOn, endsOn: op.endsOn))
            }
            if op.container == "goal", op.startsOn != nil || op.targetOn != nil {
                steps.append(.goalWindow(startsOn: op.startsOn, targetOn: op.targetOn))
            }
            if let state = op.state {
                switch (op.container, state) {
                case ("routine", "paused"): steps.append(.pause(until: op.until))
                case ("routine", "active"): steps.append(.resume)
                case ("season", _): steps.append(.seasonState(state))
                case ("goal", _): steps.append(.goalState(state))
                default: return .gone
                }
            }
            return steps.isEmpty ? .gone : .does(.container(kind: op.container, id: id, steps))
        }
        guard let name = op.name, !jsTrim(name).isEmpty else { return .gone }
        if let n = op.notes, op.container != "goal", !jsTrim(n).isEmpty { steps.append(.notes(n)) }
        if let w = op.why, op.container == "goal", !jsTrim(w).isEmpty { steps.append(.why(w)) }
        if let t = op.usualTime, op.container == "routine" { steps.append(.usualTime(t)) }
        if op.container == "season", op.startsOn != nil || op.endsOn != nil {
            steps.append(.seasonDates(startsOn: op.startsOn, endsOn: op.endsOn))
        }
        if op.container == "goal", op.startsOn != nil || op.targetOn != nil {
            steps.append(.goalWindow(startsOn: op.startsOn, targetOn: op.targetOn))
        }
        let members = (op.itemIds ?? []).compactMap { world.item($0)?.id }
        if op.container == "goal", !members.isEmpty, let writes = world.writes, !writes.contains("goal") {
            return .computer
        }
        return .does(.newContainer(kind: op.container, name: name, steps: steps, members: members))

    case .membership(let op):
        guard let item = world.item(op.itemId),
              let name = world.containerName(op.container, op.containerId)
        else { return .gone }
        if op.container == "goal" {
            if let writes = world.writes, !writes.contains("goal") { return .computer }
            return .does(.item(item.id, [.goal(goalId: op.containerId, member: op.member,
                                               role: op.member ? op.role : nil)]))
        }
        if op.container == "project" {
            return .does(.item(item.id, [op.member ? .project(id: op.containerId, name: name) : .project(id: nil, name: nil)]))
        }
        return .does(.item(item.id, [.collect(kind: op.container, containerId: op.containerId, member: op.member)]))

    case .delete(let what, let id):
        if what == "item" {
            guard let item = world.item(id) else { return .gone }
            return .does(.item(item.id, [.delete]))
        }
        guard world.containerName(what, id) != nil else { return .gone }
        return .does(.container(kind: what, id: id, [.delete]))

    case .resetStreak(let itemId):
        guard let item = world.item(itemId) else { return .gone }
        return .does(.item(item.id, [.resetStreak]))
    }
}

/// (R3) A habit or a custom-type item: made with its type, its repeat and
/// its day in the create body, then its part of day or time (a habit's
/// needs no day; another type's only with one, as a task's), priority, notes,
/// times a day and project as follow-up intents.
private func planNewItem(_ op: ProposalCreateOp, _ world: ProposalWorld) -> Plan {
    // POST /api/app/items with an itemType shipped with the server's "goal" write
    // (R3). A server whose writes list lacks it would file the row as a plain task,
    // so the row waits for the computer there. An unknown list (sample data) applies.
    if let writes = world.writes, !writes.contains("goal") { return .computer }
    let isHabit = op.itemType == "habit"
    var repeats: ItemCreateBody.Repeat? = nil
    if let f = op.repeatFrequency, f != "none" {
        repeats = ItemCreateBody.Repeat(frequency: f, days: f == "custom" ? op.repeatDays : nil,
                                        monthDay: f == "monthly" ? op.repeatMonthDay : nil)
    }
    var steps: [ProposalItemStep] = []
    if (op.startTime != nil || op.timeBucket != nil) && (isHabit || op.startDate != nil) {
        steps.append(.time(bucket: op.timeBucket.map { .set($0) }, startTime: op.startTime.map { .set($0) }))
    }
    if let p = op.priority { steps.append(.priority(p)) }
    if let n = op.notes, !jsTrim(n).isEmpty { steps.append(.notes(n)) }
    if let n = op.timesPerDay, n > 1 { steps.append(.timesPerDay(n)) }
    if let name = op.project, let project = world.project(named: name) {
        steps.append(.project(id: project.id, name: project.name))
    }
    return .does(.createItem(ProposalNewItem(itemType: op.itemType, title: op.title, repeats: repeats,
                                             startDate: op.startDate, steps: steps)))
}

// MARK: - The make action's words and the tally

/// The card's one action, counting what will happen: components/ai/proposal-card.tsx
/// `acceptLabel` over the rows that can apply.
public func proposalActionLabel(rows: [ProposalRow], kept: Set<Int>) -> String {
    let applicable = rows.filter(\.canApply)
    if rows.count == 1, rows[0].operation.isDestructive {
        if case .delete = rows[0].operation { return "Delete" }
        return "Reset streak"
    }
    let keeping = applicable.filter { kept.contains($0.index) }.count
    if keeping == 0 { return "Nothing selected" }
    if keeping == applicable.count { return keeping == 1 ? "Do it" : "Do all of it" }
    return keeping == 1 ? "Do just that one" : "Do these \(keeping)"
}

/// lib/conversation-summary.ts `tallyOperations`: distinct items per bucket;
/// a step is a create under a parent, any other create (or a new container)
/// is added, an update touching the date, part of day or time moved its
/// item, anything else changed it; moved wins over changed; each counter
/// held to `ChatLimits.changesPerCall`.
public func tallyProposalOperations(_ ops: [ProposalOperation]) -> ConversationChanges {
    var added = 0
    var steps = 0
    var moved: [String] = []
    var changed: [String] = []
    func add(_ list: inout [String], _ key: String) { if !list.contains(key) { list.append(key) } }
    for op in ops {
        switch op {
        case .create(let c):
            if c.parentItemId != nil { steps += 1 } else { added += 1 }
        case .delete(let what, let id):
            add(&changed, "\(what):\(id)")
        case .verb(let v):
            add(&changed, v.itemId)
        case .membership(let m):
            add(&changed, m.itemId)
        case .resetStreak(let id):
            add(&changed, id)
        case .container(let c):
            if let id = c.containerId { add(&changed, "container:\(id)") } else { added += 1 }
        case .update(let u):
            if !u.startDate.isAbsent || !u.timeBucket.isAbsent || !u.startTime.isAbsent {
                add(&moved, u.itemId)
            } else {
                add(&changed, u.itemId)
            }
        }
    }
    changed.removeAll { moved.contains($0) }
    let cap = { (n: Int) in min(n, ChatLimits.changesPerCall) }
    return ConversationChanges(added: cap(added), steps: cap(steps), moved: cap(moved.count), changed: cap(changed.count))
}
