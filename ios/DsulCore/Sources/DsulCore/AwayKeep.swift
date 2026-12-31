import Foundation

// Port of lib/away-keep.ts: vacation mode's "Doesn't pause" list. What it
// offers, grouped under the routines and projects that hold it, and what a
// tick writes. Keep in step.
//
// A ticked routine is stored as itself; a ticked project is only its habits,
// ticked together. The keep list has no "except", so unticking a habit under a
// ticked routine trades the routine for the rest of its members.

/// lib/away-keep.ts `KeepGroup`: a routine or a project, and what unfolds
/// under it.
public struct KeepGroup: Sendable, Identifiable {
    public var id: String
    public var name: String
    /// Set for a routine; a project has none.
    public var routine: Routine?
    public var items: [Item]
}

/// Whether a group's box is ticked, dashed or empty.
public enum KeepState: Sendable, Hashable {
    case on, some, off
}

/// lib/away-keep.ts `keepChoices`: the habits the list offers, by title.
public func keepChoices(_ items: [Item]) -> [Item] {
    return items
        .filter { isRecurring($0.rule) && ($0.parentItemId ?? "").isEmpty && $0.status != "cancelled" }
        .sorted { a, b in
            let order = a.title.localizedStandardCompare(b.title)
            return order == .orderedSame ? a.id.uuidString < b.id.uuidString : order == .orderedAscending
        }
}

/// lib/away-keep.ts `keepGroups`: every routine, then every project with a
/// habit, then the habits in neither. A habit in both shows under both.
public func keepGroups(_ items: [Item], routines: [Routine]) -> (groups: [KeepGroup], loose: [Item]) {
    let choices = keepChoices(items)
    var inRoutine = Set<UUID>()
    var groups: [KeepGroup] = []
    for routine in routines {
        let members = routine.itemIds.compactMap { id in choices.first { $0.id == id } }
        inRoutine.formUnion(members.map(\.id))
        groups.append(KeepGroup(id: "r-\(routine.id)", name: routine.name, routine: routine, items: members))
    }
    var projects: [String: KeepGroup] = [:]
    var loose: [Item] = []
    for item in choices {
        let name = (item.project ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if name.isEmpty {
            if !inRoutine.contains(item.id) { loose.append(item) }
            continue
        }
        let key = "p-\(name.lowercased())"
        projects[key, default: KeepGroup(id: key, name: name, routine: nil, items: [])].items.append(item)
    }
    groups += projects.values.sorted { a, b in
        let order = a.name.localizedStandardCompare(b.name)
        return order == .orderedSame ? a.id < b.id : order == .orderedAscending
    }
    return (groups, loose)
}

extension AwayKeep {
    /// lib/away-keep.ts `isKept`.
    public func holds(_ item: Item, routines: [Routine]) -> Bool {
        return isKeptOn(item, AwayPeriod(id: "", startsOn: "", keep: self), routines: routines)
    }

    /// lib/away-keep.ts `groupState`: how many of a group's habits are kept,
    /// and its box.
    public func state(of group: KeepGroup, routines: [Routine]) -> (kept: Int, box: KeepState) {
        let kept = group.items.filter { holds($0, routines: routines) }.count
        let listed = group.routine.map { routineIds.contains($0.id) } ?? false
        if listed || (kept > 0 && kept == group.items.count) { return (kept, .on) }
        return (kept, kept > 0 ? .some : .off)
    }

    /// lib/away-keep.ts `keepItem`: tick or untick one habit.
    public mutating func set(_ item: UUID, to on: Bool, routines: [Routine]) {
        if on { add([item]) } else { release([item], routines: routines) }
    }

    /// lib/away-keep.ts `keepGroup`: tick or untick a routine or project, and
    /// everything under it.
    public mutating func set(_ group: KeepGroup, to on: Bool, routines: [Routine]) {
        let ids = group.items.map(\.id)
        if !on {
            release(group.routine?.itemIds ?? ids, routines: routines, routineId: group.routine?.id)
        } else if let routine = group.routine {
            if !routineIds.contains(routine.id) { routineIds.append(routine.id) }
        } else {
            add(ids)
        }
    }

    /// lib/away-keep.ts `keepNames`: a routine or project kept whole goes by
    /// its own name, once it stands for more than one habit.
    public func names(_ items: [Item], routines: [Routine]) -> [String] {
        var names: [String] = []
        var said = Set<UUID>()
        for group in keepGroups(items, routines: routines).groups {
            let listed = group.routine.map { routineIds.contains($0.id) } ?? false
            let whole = group.items.count > 1 && state(of: group, routines: routines).box == .on
            if !listed && (!whole || group.items.allSatisfy { said.contains($0.id) }) { continue }
            names.append(group.name)
            said.formUnion(group.items.map(\.id))
        }
        let offered = Set(keepChoices(items).map(\.id))
        for item in items where offered.contains(item.id) && !said.contains(item.id) && holds(item, routines: routines) {
            names.append(item.title)
        }
        return names
    }

    private mutating func add(_ ids: [UUID]) {
        for id in ids where !itemIds.contains(id) { itemIds.append(id) }
    }

    /// Takes `ids` off the list. A kept routine holding one of them gives way
    /// to its other members.
    private mutating func release(_ ids: [UUID], routines: [Routine], routineId: String? = nil) {
        let gone = Set(ids)
        var listed: [String] = []
        for id in routineIds where id != routineId {
            let members = routines.first { $0.id == id }?.itemIds ?? []
            if members.contains(where: { gone.contains($0) }) { add(members) } else { listed.append(id) }
        }
        routineIds = listed
        itemIds.removeAll { gone.contains($0) }
    }
}
