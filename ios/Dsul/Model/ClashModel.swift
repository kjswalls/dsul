import DsulCore
import Foundation

// What waited on the phone and was also changed on another device meanwhile
// (memory/plans/offline.md, step 3b): which of the waiting writes still go out
// (DsulCore `judgeWaiting`, the web's rules), the words over the field for one
// that doesn't, and its "Use mine".
//
// Items only. A container's own fields, and every membership, are played on
// the server's answer as they were made.

/// One item's changes that gave way.
struct NotKept: Hashable, Sendable {
    let title: String
    let kind: NotKeptKind
    /// The item was deleted on another device: there is nothing to put back on.
    var isGone = false
    /// Ours, to play again if asked.
    var writes: [PlannerSync.Write] = []
}

struct NotKeptToast: Identifiable, Hashable, Sendable {
    let id = UUID()
    let all: [NotKept]

    var line: String {
        if all.count == 1 { return NotKeptCopy.line(all[0].kind, title: all[0].title, gone: all[0].isGone) }
        return NotKeptCopy.line(count: all.count, allGone: all.allSatisfy(\.isGone))
    }
    var canUseMine: Bool { all.contains { !$0.writes.isEmpty } }
}

extension PlannerSync.Write {
    /// The item whose own fields this sets, one step from where it stands: the
    /// writes another device's change to that item is weighed against.
    var stepsItem: UUID? {
        switch self {
        case .complete(let id, _, _, _), .schedule(let id, _, _), .skip(let id, _, _), .move(let id, _),
             .moveDay(let id, _, _, _, _), .pause(let id, _, _, _), .edit(let id, _), .resetStreak(let id), .unschedule(let id), .letGo(let id):
            return id
        case .capture, .delete, .addSubtask, .collect, .snooze, .container, .createContainer, .moveMember,
             .holdRoutine, .addHabit, .createItem, .goal:
            return nil
        }
    }

    /// The item this makes.
    var madeItem: UUID? {
        switch self {
        case .capture(let id, _), .addSubtask(let id, _, _): return id
        case .createItem(let body): return body.id
        case .addHabit(_, let body): return body.itemId
        default: return nil
        }
    }

    /// What the person would call it.
    var kind: NotKeptKind {
        switch self {
        case .complete(_, _, let done, _): return done ? .tick : .untick
        case .schedule, .move, .moveDay, .unschedule: return .move
        case .edit(_, .title): return .rename
        case .edit(_, .time(let bucket, let startTime, _)): return bucket == nil && startTime == nil ? .resize : .move
        default: return .change
        }
    }
}

extension PlannerSync {
    /// What goes out of `queue`, as it goes out, and what gave way. `planner`
    /// holds the server's answer and nothing else.
    func judge(_ queue: [Queued], on planner: SamplePlanner) -> (left: [KeptWrite], notKept: [NotKept]) {
        // By number, what each comes to: nothing, itself, or two writes.
        var writes = Dictionary(uniqueKeysWithValues: queue.map { ($0.seq, [$0.write]) })
        var notKept: [NotKept] = []
        let made = Set(queue.compactMap(\.write.madeItem))
        let deleted = Set(queue.flatMap { queued -> [UUID] in
            guard case .delete(let id, let removed, _) = queued.write else { return [] }
            return [id] + removed.map(\.item.id)
        })
        var steps: [UUID: [Queued]] = [:]
        var order: [UUID] = []
        for queued in queue {
            guard let id = queued.write.stepsItem else { continue }
            if steps[id] == nil { order.append(id) }
            steps[id, default: []].append(queued)
        }
        for id in order {
            // The first with a word on it: one that changed nothing has none.
            let bases = steps[id]?.lazy.compactMap { queued -> Item? in
                guard case .item(let base, _)? = queued.before[.item(id)] else { return nil }
                return base
            }
            guard let mine = steps[id], let base = bases?.first else { continue }
            guard let theirs = planner.item(id) else {
                if !made.contains(id), !deleted.contains(id) {
                    notKept.append(NotKept(title: base.title, kind: mine.count == 1 ? mine[0].write.kind : .change,
                                           isGone: true))
                }
                continue
            }
            var states = [base]
            for queued in mine {
                let from = states[states.count - 1]
                states.append(replaying(queued.write, on: from, at: queued.kept.at, timeZone: planner.timeZoneID,
                                        today: planner.today.description, perDay: planner.ticksPerDay(from)) ?? from)
            }
            let verdict = judgeWaiting(states, at: mine.map(\.kept.at), theirs: theirs,
                                       today: planner.today.description)
            for (i, queued) in mine.enumerated() {
                if verdict.dropped.contains(i) {
                    writes[queued.seq] = []
                } else if let notes = verdict.notes[i] {
                    let limit = growthLimit(cap: EditLimits.notes, stored: theirs.notes)
                    writes[queued.seq] = [.edit(id: id, .notes(cleanNotes(notes, limit: limit)))]
                } else if let count = verdict.counts[i], case .complete(_, let date, let done, .some) = queued.write {
                    writes[queued.seq] = [.complete(id: id, date: date, done: done, count: count)]
                }
                if let date = verdict.unskip[i] {
                    writes[queued.seq, default: []].insert(.skip(id: id, date: date, skipped: false), at: 0)
                }
            }
            let lost = verdict.lost.sorted().map { mine[$0].write }
            guard !lost.isEmpty, !deleted.contains(id) else { continue }
            let kinds = Set(lost.map(\.kind))
            notKept.append(NotKept(title: theirs.title, kind: kinds.count == 1 ? lost[0].kind : .change,
                                   writes: verdict.again.map { mine[$0].write }))
        }
        var left: [KeptWrite] = []
        for queued in queue {
            for (i, write) in (writes[queued.seq] ?? []).enumerated() {
                var kept = queued.kept
                if i > 0 { kept = KeptWrite(id: UUID(), write: write, at: kept.at, created: kept.created) }
                kept.write = write
                left.append(standingAlone(kept, on: planner, made: made, deleted: deleted))
            }
        }
        return (left, notKept)
    }

    /// Something new, made under an item or in a routine that was deleted on
    /// another device: kept, on its own (the web's rule for a step).
    private func standingAlone(_ kept: KeptWrite, on planner: SamplePlanner, made: Set<UUID>,
                               deleted: Set<UUID>) -> KeptWrite {
        var kept = kept
        switch kept.write {
        case .addSubtask(let id, let parent, let title):
            guard planner.item(parent) == nil, !made.contains(parent), !deleted.contains(parent),
                  !deleted.contains(id) else { return kept }
            kept.write = .capture(id: id, title: title)
            kept.created?.parentItemId = nil
        case .addHabit(let routineId, let body):
            let isMade = queue.contains {
                if case .createContainer(let new) = $0.write { new.ref.id == routineId } else { false }
            }
            guard !planner.routines.contains(where: { $0.id == routineId }), !isMade,
                  !deleted.contains(body.itemId) else { return kept }
            let alone = ItemCreateBody(id: body.itemId, title: body.title, itemType: "habit",
                                       repeats: .init(frequency: body.days == nil ? "daily" : "custom", days: body.days))
            kept.write = .createItem(alone)
            kept.created = alone.optimisticItem(order: kept.created?.order ?? 0)
        default:
            break
        }
        return kept
    }
}

extension SamplePlanner {
    /// Joins what is up already, so neither is missed.
    func noteNotKept(_ more: [NotKept]) {
        guard !more.isEmpty else { return }
        notKept = NotKeptToast(all: (notKept?.all ?? []) + more)
    }

    func dismissNotKept(_ id: UUID) {
        if notKept?.id == id { notKept = nil }
    }

    /// "Use mine": ours again, on the item as it is now, each the planner's
    /// ordinary write.
    func useMine(_ toast: NotKeptToast) {
        dismissNotKept(toast.id)
        for write in toast.all.flatMap(\.writes) {
            guard let played = replay(write, at: now(), created: nil) else { continue }
            sync?.enqueue(played.write, before: played.before)
        }
    }
}
