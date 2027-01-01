import DsulCore
import Foundation

// A write made with no connection, played again on another copy of the
// planner (PlannerSync `openKept` and `resume`; memory/plans/offline.md, step
// 3): the kept one at launch, or the server's own before the write is sent.
// The steps the verbs take, without their gates: the user already did it, and
// the route has the last word.

extension SamplePlanner {
    /// A write as it goes out now, and each subject as it stood before it, for
    /// a revert.
    struct Replayed {
        var write: PlannerSync.Write
        var before: [PlannerSync.Subject: PlannerSync.Before]
    }

    /// `write`, made at `at`, played on this planner. Nil when it changes
    /// nothing here (the server has it already) or can't be done any more (its
    /// item or its container is gone, and stays gone). `created` is what a
    /// create made.
    func replay(_ write: PlannerSync.Write, at: Date, created: SampleItem?) -> Replayed? {
        switch write {
        case .complete(let id, _, _, _), .schedule(let id, _, _), .skip(let id, _, _), .move(let id, _),
             .moveDay(let id, _, _, _, _), .pause(let id, _, _, _), .edit(let id, _), .resetStreak(let id), .unschedule(let id), .letGo(let id):
            guard let item = item(id), let place = Place(of: id, in: items),
                  let after = sync?.replaying(write, on: item, at: at, timeZone: timeZoneID,
                                              today: today.description, perDay: ticksPerDay(item)),
                  after != item
            else { return nil }
            restore(.item(id), to: after, place: place)
            return Replayed(write: write, before: [.item(id): .item(item, place)])

        case .capture(let id, _):
            return replayCreate(write, id, created)
        case .createItem(let body):
            return replayCreate(write, body.id, created)
        case .addSubtask(let id, let parent, _):
            guard item(parent) != nil else { return nil }
            return replayCreate(write, id, created)
        case .addHabit(let routineId, let body):
            guard routines.contains(where: { $0.id == routineId }),
                  var replayed = replayCreate(write, body.itemId, created)
            else { return nil }
            restoreMembership(.routine, routineId, item: body.itemId, member: true, at: nil)
            replayed.before[.member(.routine, containerId: routineId, item: body.itemId)] = .member(index: nil)
            return replayed

        case .delete(let id, _, let cascades):
            let (_, removed) = deleting(id, from: items)
            guard !removed.isEmpty else { return nil }
            for placed in removed { restore(.item(placed.item.id), to: nil, place: nil) }
            return Replayed(write: .delete(id: id, removed: removed, cascades: cascades),
                            before: Dictionary(uniqueKeysWithValues: removed.map {
                                (.item($0.item.id), .item($0.item, $0.place))
                            }))

        case .collect(let id, let kind, let containerId, let member):
            let held = kind == .routine ? routines.first { $0.id == containerId }?.itemIds
                : seasons.first { $0.id == containerId }?.itemIds
            guard item(id) != nil, let held, held.contains(id) != member else { return nil }
            restoreMembership(kind, containerId, item: id, member: member, at: nil)
            return Replayed(write: write, before: [.member(kind, containerId: containerId, item: id):
                                                    .member(index: held.firstIndex(of: id))])
        case .moveMember(let routineId, let id, let after):
            guard let held = routines.first(where: { $0.id == routineId })?.itemIds,
                  case .members(let next) = memberMoveResult(held, item: id, after: after), next != held
            else { return nil }
            restoreMembership(.routine, routineId, item: id, after: after, at: nil)
            return Replayed(write: write, before: [.member(.routine, containerId: routineId, item: id):
                                                    .member(index: held.firstIndex(of: id))])
        case .holdRoutine(let seasonId, let routineId, let hold):
            guard let held = seasons.first(where: { $0.id == seasonId })?.routineIds,
                  case .members(let next) = routineHoldResult(held, routineId: routineId, hold: hold,
                                                              routineLive: routines.contains { $0.id == routineId }),
                  next != held
            else { return nil }
            restoreHold(seasonId, routineId: routineId, held: hold, at: nil)
            return Replayed(write: write, before: [.hold(seasonId: seasonId, routineId: routineId):
                                                    .hold(held: held.contains(routineId),
                                                          index: held.firstIndex(of: routineId))])

        case .goal(let id, let goalId, let member, let role):
            guard let item = item(id), let place = Place(of: id, in: items),
                  placeInGoal(id, goalId: goalId, member: member, role: role)
            else { return nil }
            return Replayed(write: write, before: [.item(id): .item(item, place)])

        case .createContainer(let body):
            guard container(body.ref) == nil else { return nil }
            let record = containerCreateRecord(body)
            restoreContainer(body.ref, to: record, index: nil)
            return Replayed(write: write, before: [.container(body.ref): .containerAbsent(created: record)])
        case .container(let ref, let intent, _):
            return replayContainer(ref, intent, at: at)

        case .snooze:
            // It never waits here.
            return nil
        }
    }

    private func replayCreate(_ write: PlannerSync.Write, _ id: UUID, _ created: SampleItem?) -> Replayed? {
        // Here already: the first send landed and its answer was lost.
        guard item(id) == nil, let created else { return nil }
        restore(.item(id), to: created, place: nil)
        return Replayed(write: write, before: [.item(id): .absent(created: created)])
    }

    private func replayContainer(_ ref: ContainerRef, _ intent: ContainerIntent, at: Date) -> Replayed? {
        guard let index = containerIndex(ref), let before = container(ref) else { return nil }
        let zone = pauseZone(stored: settings.timezone, device: intent.timeZone ?? timeZoneID)
        switch containerIntentPatch(intent, on: before, now: at, timeZone: zone, today: today.description) {
        case .refused:
            return nil
        case .removed:
            restoreContainer(ref, to: nil, index: nil)
            return Replayed(write: .container(ref, intent, refiled: []),
                            before: [.container(ref): .container(before, index: index)])
        case .patch(let patch):
            let after = patch.applied(to: before)
            guard after != before else { return nil }
            var befores: [PlannerSync.Subject: PlannerSync.Before] = [.container(ref): .container(before, index: index)]
            let refiled = refiledItems(intent, on: ref, items: items)
            for id in refiled {
                guard let item = item(id), let place = Place(of: id, in: items) else { continue }
                befores[.item(id)] = .item(item, place)
                restore(.item(id), to: refiling(item, by: intent, on: ref), place: place)
            }
            restoreContainer(ref, to: after, index: index)
            return Replayed(write: .container(ref, intent, refiled: refiled), before: befores)
        }
    }
}
