import DsulCore
import Foundation
import Testing
@testable import Dsul

/// The item sheet's verbs on a signed-in planner, against PlannerSyncTests'
/// fake server and its Thursday 2026-10-01 payload: each verb's optimistic
/// step and the body it sends, the gates that refuse (sending nothing), an
/// older server's shorter list of writes, and the sheet's one slot.
@MainActor
@Suite struct ItemVerbsTests {
    private let ok = "{\"ok\":true}"

    private func loaded(_ server: FakeServer) async -> SamplePlanner {
        let planner = makeLivePlanner(server)
        await planner.refresh()
        return planner
    }

    private func drain(_ planner: SamplePlanner) async {
        if let sync = planner.sync { await sync.drain() }
    }

    /// The first POST to `id`'s route, as JSON.
    private func sentBody(_ server: FakeServer, _ id: UUID) async -> [String: Any]? {
        let requests = await server.requests
        return bodyJSON(requests.first { $0.route == itemRoute(id) })
    }

    private func postCount(_ server: FakeServer) async -> Int {
        let requests = await server.requests
        return requests.filter { $0.route.hasPrefix("POST") }.count
    }

    // MARK: Tick

    @Test func theSheetsTickActsOnTheDayItIsHanded() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(PlannerJSON.water), .status(200, ok))
        let planner = await loaded(server)
        let wednesday = planner.today.adding(days: -1)

        planner.toggle(PlannerJSON.water, on: wednesday)   // 0 of 3 → 1 of 3 that day
        #expect(planner.item(PlannerJSON.water)?.dailyCounts["2026-09-30"] == 1)
        #expect(planner.item(PlannerJSON.water)?.dailyCounts[PlannerJSON.today] == 1)
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.water)
        #expect(body?["action"] as? String == "complete")
        #expect(body?["date"] as? String == "2026-09-30")
        #expect(body?["done"] as? Bool == false)
        #expect(body?["count"] as? Int == 1)
    }

    @Test func theSheetsTickRefusesADayTheItemDoesNotFallOn() async throws {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(extra: [PlannerJSON.plantsJSON])))
        let planner = await loaded(server)
        let before = try #require(planner.item(PlannerJSON.plants))
        // The series starts on September 1.
        let august31 = try #require(DayString("2026-08-31"))
        #expect(planner.verbContext(for: before, on: august31).occurrence == .absent)

        planner.toggle(PlannerJSON.plants, on: august31)
        #expect(planner.item(PlannerJSON.plants) == before)
        #expect(planner.sync?.pending == 0)
        await drain(planner)
        let posts = await postCount(server)
        #expect(posts == 0)
    }

    // MARK: Skip and unskip

    @Test func skipTodaySkipsAHabitAtOnceAndSendsTheDay() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(PlannerJSON.water), .status(200, ok))
        let planner = await loaded(server)

        planner.skip(PlannerJSON.water, on: planner.today)
        let water = planner.item(PlannerJSON.water)
        #expect(water?.skippedDates == [PlannerJSON.today])
        #expect(water?.status == "skipped")
        #expect(water?.dailyCounts[PlannerJSON.today] == 1)   // the tally stays
        #expect(water.map { planner.isSkipped($0) } == true)
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.water)
        #expect(body?["action"] as? String == "skip")
        #expect(body?["date"] as? String == PlannerJSON.today)
        #expect(body?["skipped"] as? Bool == true)
        #expect(body?.count == 3)
        #expect(planner.banner == nil)
    }

    @Test func unskipTodayOpensTheDayAgain() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(PlannerJSON.stretch), .status(200, ok))
        let planner = await loaded(server)

        planner.unskip(PlannerJSON.stretch, on: planner.today)
        let stretch = planner.item(PlannerJSON.stretch)
        #expect(stretch?.skippedDates.isEmpty == true)
        #expect(stretch?.status == "pending")
        #expect(stretch.map { planner.isSkipped($0) } == false)
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.stretch)
        #expect(body?["action"] as? String == "skip")
        #expect(body?["date"] as? String == PlannerJSON.today)
        #expect(body?["skipped"] as? Bool == false)
        #expect(body?.count == 3)
    }

    /// The task status words are an external contract with no skip in them.
    @Test func skippingARecurringTaskLeavesItsStatusAlone() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(extra: [PlannerJSON.plantsJSON])))
        await server.on(itemRoute(PlannerJSON.plants), .status(200, ok))
        let planner = await loaded(server)

        planner.skip(PlannerJSON.plants, on: planner.today)
        let plants = planner.item(PlannerJSON.plants)
        #expect(plants?.skippedDates == [PlannerJSON.today])
        #expect(plants?.status == "pending")
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.plants)
        #expect(body?["action"] as? String == "skip")
        #expect(body?["skipped"] as? Bool == true)
    }

    // MARK: Tomorrow and Reschedule

    @Test func tomorrowCarriesAOneOffAndSendsTheDay() async throws {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(PlannerJSON.groceries), .status(200, ok))
        let planner = await loaded(server)
        let groceries = try #require(planner.item(PlannerJSON.groceries))
        let ctx = planner.verbContext(for: groceries, day: .selected)
        #expect(planner.offeredVerbs(for: groceries, day: .selected)
            == [.tick, .pause, .nextDay, .reschedule, .delete])
        let target = nextDayOf(groceries, ctx)
        #expect(target == "2026-10-02")
        #expect(verbLabel(.nextDay, groceries, ctx) == "Move to tomorrow")

        planner.move(PlannerJSON.groceries, to: target)
        let moved = planner.item(PlannerJSON.groceries)
        #expect(moved?.startDate == "2026-10-02")
        #expect(moved?.timeBucket == "anytime")
        #expect(moved?.isScheduled == true)
        #expect(!planner.dayItems.contains { $0.id == PlannerJSON.groceries })
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.groceries)
        #expect(body?["action"] as? String == "move")
        #expect(body?["date"] as? String == "2026-10-02")
        #expect(body?.count == 2)
    }

    @Test func rescheduleGivesAnUndatedItemADay() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(PlannerJSON.bank), .status(200, ok))
        let planner = await loaded(server)

        planner.move(PlannerJSON.bank, to: "2026-10-05")
        let bank = planner.item(PlannerJSON.bank)
        #expect(bank?.startDate == "2026-10-05")
        #expect(bank?.timeBucket == "anytime")    // a day view lists only rows with a bucket
        #expect(bank?.isScheduled == false)
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.bank)
        #expect(body?["action"] as? String == "move")
        #expect(body?["date"] as? String == "2026-10-05")
    }

    /// Something on every day has no free day to move to: no Tomorrow and no
    /// Reschedule. Its Date chip still sets the series' start (`takesDate`).
    @Test func theDateChipMovesASeriesStart() async throws {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(extra: [PlannerJSON.plantsJSON])))
        await server.on(itemRoute(PlannerJSON.plants), .status(200, ok))
        let planner = await loaded(server)
        let plants = try #require(planner.item(PlannerJSON.plants))
        let ctx = planner.verbContext(for: plants, day: .selected)
        let offered = planner.offeredVerbs(for: plants, day: .selected)
        #expect(offered == [.tick, .skip, .pause, .delete])
        let verbs = ItemSheetModel.verbs(plants, ctx, offered: offered)
        #expect(verbs.bar == [.tick, .skip, .pause])
        #expect(verbs.menu == [.pauseUntil, .delete])
        #expect(planner.takesDate(plants, on: planner.today))

        planner.move(PlannerJSON.plants, to: "2026-10-05")
        let moved = planner.item(PlannerJSON.plants)
        #expect(moved?.startDate == "2026-10-05")
        #expect(moved?.timeBucket == "morning")
        #expect(moved?.repeatFrequency == "daily")
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.plants)
        #expect(body?["action"] as? String == "move")
        #expect(body?["date"] as? String == "2026-10-05")
    }

    /// Tomorrow on a weekly task (Kirby, 2027-01-01): just this one goes, as its own
    /// write, and a put-back says so with a null.
    @Test func aRepeatingItemMovesJustThatTurn() async throws {
        let weekly = PlannerJSON.plantsJSON.replacingOccurrences(
            of: "\"repeatFrequency\":\"daily\"", with: "\"repeatFrequency\":\"custom\",\"repeatDays\":[4]")
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(extra: [weekly])))
        await server.on(itemRoute(PlannerJSON.plants), .status(200, ok))
        let planner = await loaded(server)
        let plants = try #require(planner.item(PlannerJSON.plants))
        #expect(planner.offeredVerbs(for: plants, day: .selected)
            == [.tick, .skip, .pause, .nextDay, .reschedule, .delete])

        // Its own next Thursday is taken; tomorrow is free.
        #expect(planner.carry(PlannerJSON.plants, to: "2026-10-08", on: planner.today) == nil)
        #expect(planner.carry(PlannerJSON.plants, to: "2026-10-02", on: planner.today)
            == .turn(from: "2026-10-01", was: "2026-10-01", to: "2026-10-02"))
        let moved = try #require(planner.item(PlannerJSON.plants))
        #expect(moved.startDate == "2026-09-01")
        #expect(moved.movedDates == ["2026-10-01": "2026-10-02"])
        #expect(!planner.offeredVerbs(for: moved, day: .selected).contains(.skip))
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.plants)
        #expect(body?["action"] as? String == "moveDay")
        #expect(body?["from"] as? String == "2026-10-01")
        #expect(body?["to"] as? String == "2026-10-02")
        #expect(body?["madeOn"] as? String == PlannerJSON.today)

        #expect(planner.moveTurn(PlannerJSON.plants, from: "2026-10-01", to: nil))
        await drain(planner)
        let last = await server.requests.last { $0.route == itemRoute(PlannerJSON.plants) }
        #expect(bodyJSON(last)?["to"] is NSNull)
    }

    /// A server older than `moveDay` offers no Tomorrow on a repeating item.
    @Test func anOlderServerMovesNoTurn() async throws {
        let weekly = PlannerJSON.plantsJSON.replacingOccurrences(
            of: "\"repeatFrequency\":\"daily\"", with: "\"repeatFrequency\":\"custom\",\"repeatDays\":[4]")
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(writes: ["complete", "schedule", "skip", "move"],
                                                                       extra: [weekly])))
        let planner = await loaded(server)
        let plants = try #require(planner.item(PlannerJSON.plants))
        #expect(planner.offeredVerbs(for: plants, day: .selected) == [.tick, .skip])
        #expect(planner.carry(PlannerJSON.plants, to: "2026-10-02", on: planner.today) == nil)
    }

    // MARK: Move to Braindump (Week and blocks PR 3)

    /// Offered only once the goals are read: a payload with no `goals` leaves
    /// the milestones unknown, and then the verb is offered nowhere and the
    /// step sends nothing. With them read (none here), Groceries is offered
    /// it after Reschedule, and the sheet puts it behind ⋯, before Delete.
    @Test func moveToBraindumpWaitsForTheGoals() async throws {
        let unread = FakeServer()
        await unread.on(plannerRoute, .status(200, PlannerJSON.payload()))
        let waiting = await loaded(unread)
        #expect(waiting.milestoneIds == nil)
        let shown = try #require(waiting.item(PlannerJSON.groceries))
        #expect(!waiting.offeredVerbs(for: shown, day: .selected).contains(.braindump))
        waiting.unschedule(PlannerJSON.groceries, on: waiting.today)
        #expect(waiting.item(PlannerJSON.groceries) == shown)
        #expect(waiting.sync?.pending == 0)
        let sent = await postCount(unread)
        #expect(sent == 0)

        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(goals: [])))
        let planner = await loaded(server)
        #expect(planner.milestoneIds == Set<UUID>())
        let groceries = try #require(planner.item(PlannerJSON.groceries))
        let ctx = planner.verbContext(for: groceries, day: .selected)
        let offered = planner.offeredVerbs(for: groceries, day: .selected)
        #expect(offered == [.tick, .pause, .nextDay, .reschedule, .braindump, .delete])
        #expect(verbLabel(.braindump, groceries, ctx) == "Move to Braindump")
        #expect(verbDetail(.braindump, groceries, ctx) == nil)
        let verbs = ItemSheetModel.verbs(groceries, ctx, offered: offered)
        #expect(verbs.bar == [.tick, .nextDay, .reschedule])
        #expect(verbs.menu == [.pause, .pauseUntil, .braindump, .delete])
    }

    /// A goal's milestone keeps its date, which is the goal's target, so it
    /// is never offered, whatever the goal's state: reached or set aside, it
    /// is still that goal's milestone, as the web reads it. Another goal's
    /// milestone leaves Groceries free.
    @Test func aMilestoneIsNeverSentToTheBraindump() async throws {
        for state in ["active", "achieved", "abandoned"] {
            let server = FakeServer()
            let launch = PlannerJSON.goalJSON(PlannerJSON.launch, "Launch", milestones: [PlannerJSON.groceries],
                                              state: state)
            await server.on(plannerRoute, .status(200, PlannerJSON.payload(goals: [launch])))
            let planner = await loaded(server)
            #expect(planner.milestoneIds == Set([PlannerJSON.groceries]), "\(state)")
            let groceries = try #require(planner.item(PlannerJSON.groceries))
            let ctx = planner.verbContext(for: groceries, day: .selected)
            #expect(!verbEligible(.braindump, groceries, ctx), "\(state)")
            #expect(!planner.offeredVerbs(for: groceries, day: .selected).contains(.braindump), "\(state)")
            planner.unschedule(PlannerJSON.groceries, on: planner.today)
            #expect(planner.item(PlannerJSON.groceries) == groceries, "\(state)")
            #expect(planner.sync?.pending == 0, "\(state)")
        }

        let server = FakeServer()
        let other = PlannerJSON.goalJSON(PlannerJSON.launch, "Launch", milestones: [PlannerJSON.bank])
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(goals: [other])))
        let planner = await loaded(server)
        #expect(planner.milestoneIds == Set([PlannerJSON.bank]))
        let groceries = try #require(planner.item(PlannerJSON.groceries))
        #expect(planner.offeredVerbs(for: groceries, day: .selected).contains(.braindump))
    }

    /// The web's gate takes only an open, dated, one-off task, and the step
    /// asks it again: a series (Water the plants), a habit (Water), a task
    /// parked in a project's block (Review PRs), an undated task (Call the
    /// bank) and Groceries ticked done change nothing and send nothing.
    @Test func moveToBraindumpTakesOnlyAnOpenDatedOneOff() async throws {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(
            groceriesDone: true, extra: [PlannerJSON.plantsJSON, PlannerJSON.parkedJSON], goals: [])))
        let planner = await loaded(server)
        let before = planner.items

        let refused = [PlannerJSON.plants, PlannerJSON.water, PlannerJSON.parked, PlannerJSON.bank,
                       PlannerJSON.groceries]
        for id in refused {
            let item = try #require(planner.item(id))
            #expect(!planner.offeredVerbs(for: item, day: .selected).contains(.braindump), "\(item.title)")
            planner.unschedule(id, on: planner.today)
        }
        #expect(planner.items == before)
        #expect(planner.sync?.pending == 0)
        await drain(planner)
        let posts = await postCount(server)
        #expect(posts == 0)
    }

    /// The surfaces' own rule (design B24): a row the braindump already lists
    /// is never offered it, though the web's gate would take it. Renew
    /// passport is dated today with no part of day and not scheduled, so the
    /// braindump lists it and no day does. Nor is a dated subtask, which the
    /// server refuses: it shows only in its parent's sheet.
    @Test func aBraindumpRowAndASubtaskAreNeverOffered() async throws {
        let passport = UUID(uuidString: "0d000000-0000-4000-8000-0000000000b0")!
        let coolBag = UUID(uuidString: "0d000000-0000-4000-8000-0000000000b1")!
        let passportJSON = "{\"id\":\"\(lowerID(passport))\",\"type\":\"task\",\"title\":\"Renew passport\","
            + "\"status\":\"pending\",\"startDate\":\"\(PlannerJSON.today)\",\"isScheduled\":false,\"order\":9,"
            + "\"completedDates\":[],\"skippedDates\":[],\"dailyCounts\":{}}"
        let coolBagJSON = "{\"id\":\"\(lowerID(coolBag))\",\"type\":\"task\",\"title\":\"Pack the cool bag\","
            + "\"status\":\"pending\",\"startDate\":\"\(PlannerJSON.today)\",\"timeBucket\":\"morning\","
            + "\"isScheduled\":true,\"order\":10,\"parentItemId\":\"\(lowerID(PlannerJSON.groceries))\","
            + "\"completedDates\":[],\"skippedDates\":[],\"dailyCounts\":{}}"
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(extra: [passportJSON, coolBagJSON],
                                                                       goals: [])))
        let planner = await loaded(server)
        let before = planner.items

        let renew = try #require(planner.item(passport))
        #expect(planner.braindump.contains { $0.id == passport })
        #expect(verbEligible(.braindump, renew, planner.verbContext(for: renew, day: .selected)))
        #expect(!planner.offeredVerbs(for: renew, day: .selected).contains(.braindump))
        let bag = try #require(planner.item(coolBag))
        #expect(bag.isSubtask)
        #expect(verbEligible(.braindump, bag, planner.verbContext(for: bag, day: .selected)))
        #expect(!planner.offeredVerbs(for: bag, day: .selected).contains(.braindump))

        planner.unschedule(passport, on: planner.today)
        planner.unschedule(coolBag, on: planner.today)
        #expect(planner.items == before)
        #expect(planner.sync?.pending == 0)
        await drain(planner)
        let posts = await postCount(server)
        #expect(posts == 0)
    }

    /// A server older than `unschedule` (its `writes` without it) offers no
    /// Move to Braindump, and the step sends nothing.
    @Test func aServerWithoutUnscheduleOffersNoMoveToBraindump() async throws {
        let server = FakeServer()
        let older = PlannerJSON.allWrites.filter { $0 != "unschedule" }
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(writes: older, goals: [])))
        let planner = await loaded(server)
        #expect(!planner.canWrite("unschedule"))
        let groceries = try #require(planner.item(PlannerJSON.groceries))
        #expect(planner.offeredVerbs(for: groceries, day: .selected)
            == [.tick, .pause, .nextDay, .reschedule, .delete])

        planner.unschedule(PlannerJSON.groceries, on: planner.today)
        #expect(planner.item(PlannerJSON.groceries) == groceries)
        #expect(planner.sync?.pending == 0)
        let posts = await postCount(server)
        #expect(posts == 0)
    }

    // MARK: Pause and resume

    /// The stored zone is given, so today and the stamp don't depend on the
    /// simulator's zone.
    @Test func pauseStampsTheClockAndHidesTheItemToday() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(timezone: "America/New_York")))
        await server.on(itemRoute(PlannerJSON.water), .status(200, ok))
        let planner = await loaded(server)
        #expect(planner.timeZoneID == "America/New_York")
        #expect(planner.today.description == PlannerJSON.today)

        planner.pause(PlannerJSON.water, until: nil)
        let water = planner.item(PlannerJSON.water)
        #expect(water?.pausedAt == "2026-10-01T12:00:00.000Z")
        #expect(water?.pausedUntil == nil)
        #expect(!planner.dayItems.contains { $0.id == PlannerJSON.water })
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.water)
        #expect(body?["action"] as? String == "pause")
        #expect(body?["paused"] as? Bool == true)
        #expect(body?["timeZone"] as? String == "America/New_York")
        #expect(body?["pausedUntil"] == nil)
        #expect(body?.count == 3)
    }

    @Test func pauseUntilSendsTheResumeDay() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(timezone: "America/New_York")))
        await server.on(itemRoute(PlannerJSON.groceries), .status(200, ok))
        let planner = await loaded(server)

        planner.pause(PlannerJSON.groceries, until: "2026-10-08")
        let groceries = planner.item(PlannerJSON.groceries)
        #expect(groceries?.pausedAt == "2026-10-01T12:00:00.000Z")
        #expect(groceries?.pausedUntil == "2026-10-08")
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.groceries)
        #expect(body?["action"] as? String == "pause")
        #expect(body?["paused"] as? Bool == true)
        #expect(body?["pausedUntil"] as? String == "2026-10-08")
        #expect(body?["timeZone"] as? String == "America/New_York")
        #expect(body?.count == 4)
    }

    @Test func resumeEndsThePauseTodayAndKeepsWhenItBegan() async throws {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(timezone: "America/New_York",
                                                                       extra: [PlannerJSON.readingJSON])))
        await server.on(itemRoute(PlannerJSON.reading), .status(200, ok))
        let planner = await loaded(server)
        let reading = try #require(planner.item(PlannerJSON.reading))
        #expect(planner.offeredVerbs(for: reading, day: .selected).contains(.resume))
        #expect(!planner.offeredVerbs(for: reading, day: .selected).contains(.pause))
        #expect(!planner.dayItems.contains { $0.id == PlannerJSON.reading })

        planner.resume(PlannerJSON.reading)
        let resumed = planner.item(PlannerJSON.reading)
        #expect(resumed?.pausedUntil == PlannerJSON.today)
        #expect(resumed?.pausedAt == "2026-09-20T15:00:00+00:00")
        #expect(planner.dayItems.contains { $0.id == PlannerJSON.reading })
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.reading)
        #expect(body?["action"] as? String == "pause")
        #expect(body?["paused"] as? Bool == false)
        #expect(body?["timeZone"] as? String == "America/New_York")
        #expect(body?["pausedUntil"] == nil)
        #expect(body?.count == 3)
    }

    // MARK: Refusals

    @Test func aVerbItsGateRefusesChangesNothingAndSendsNothing() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(
            timezone: "America/New_York", extra: [PlannerJSON.plantsJSON, PlannerJSON.bagsJSON])))
        let planner = await loaded(server)
        let before = planner.items
        let today = planner.today

        planner.skip(PlannerJSON.groceries, on: today)          // a one-off has no occurrence to skip
        planner.unskip(PlannerJSON.water, on: today)            // not skipped
        planner.skip(PlannerJSON.stretch, on: today)            // already skipped
        planner.move(PlannerJSON.water, to: "2026-10-02")       // a habit has no day
        planner.move(PlannerJSON.bags, to: "2026-10-02")        // a subtask shows only in its parent
        planner.pause(PlannerJSON.bags, until: nil)             // and isn't paused on its own
        planner.resume(PlannerJSON.water)                       // not paused
        planner.pause(PlannerJSON.groceries, until: "2026-10-01")  // a pause over before it starts
        planner.pause(PlannerJSON.groceries, until: "someday")
        planner.move(PlannerJSON.groceries, to: "someday")

        #expect(planner.items == before)
        #expect(planner.sync?.pending == 0)
        await drain(planner)
        let posts = await postCount(server)
        #expect(posts == 0)
    }

    /// Delete too: a subtask may be deleted from its own page (and its row).
    @Test func aSubtaskOffersTheTickAloneAndTicksAsAOneOff() async throws {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(extra: [PlannerJSON.bagsJSON])))
        await server.on(itemRoute(PlannerJSON.bags), .status(200, ok))
        let planner = await loaded(server)
        let bags = try #require(planner.item(PlannerJSON.bags))
        #expect(planner.subtasks(of: PlannerJSON.groceries).map(\.id) == [PlannerJSON.bags])
        #expect(planner.offeredVerbs(for: bags, day: .selected) == [.tick, .delete])

        planner.toggle(PlannerJSON.bags, on: planner.actingDay(.selected))
        #expect(planner.item(PlannerJSON.bags)?.status == "completed")
        await drain(planner)

        let body = await sentBody(server, PlannerJSON.bags)
        #expect(body?["action"] as? String == "complete")
        #expect(body?["done"] as? Bool == true)
    }

    // MARK: An older server

    @Test func anOlderServerOffersTheTickAloneAndTakesNothingElse() async throws {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(writes: nil)))
        let planner = await loaded(server)
        #expect(planner.writes == nil)
        #expect(planner.canWrite("complete"))
        #expect(planner.canWrite("schedule"))
        #expect(!planner.canWrite("skip"))
        #expect(!planner.canWrite("move"))
        #expect(!planner.canWrite("pause"))
        #expect(!planner.canWrite("delete"))
        let water = try #require(planner.item(PlannerJSON.water))
        let groceries = try #require(planner.item(PlannerJSON.groceries))
        #expect(planner.offeredVerbs(for: water, day: .selected) == [.tick])
        #expect(planner.offeredVerbs(for: groceries, day: .selected) == [.tick])

        planner.skip(PlannerJSON.water, on: planner.today)
        planner.pause(PlannerJSON.water, until: nil)
        planner.move(PlannerJSON.groceries, to: "2026-10-02")
        #expect(planner.item(PlannerJSON.water) == water)
        #expect(planner.item(PlannerJSON.groceries) == groceries)
        #expect(planner.sync?.pending == 0)
        let posts = await postCount(server)
        #expect(posts == 0)
    }

    /// Water is on a two-day streak, so Reset streak is offered too, in the
    /// web's order: just before Delete.
    @Test func theCurrentServerListsEveryWrite() async throws {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        let planner = await loaded(server)
        #expect(planner.writes == PlannerJSON.allWrites)
        let water = try #require(planner.item(PlannerJSON.water))
        #expect(planner.offeredVerbs(for: water, day: .selected) == [.tick, .skip, .pause, .resetStreak, .delete])
    }

    // MARK: The sheet

    @Test func aRefusedVerbShowsTheBannerOverTheOpenSheetAndTakesTheServersAnswer() async {
        let server = FakeServer()
        await server.on(plannerRoute,
                        .status(200, PlannerJSON.payload(fetchedAt: "fetch-1")),
                        .status(200, PlannerJSON.payload(fetchedAt: "fetch-2")))
        await server.on(itemRoute(PlannerJSON.groceries), .status(409, "{\"error\":\"not_movable\"}"))
        let planner = await loaded(server)

        planner.open(PlannerJSON.groceries, day: .selected)
        #expect(planner.activeSheet == .item(PlannerJSON.groceries, day: .selected))
        planner.move(PlannerJSON.groceries, to: "2026-10-02")
        #expect(planner.item(PlannerJSON.groceries)?.startDate == "2026-10-02")   // optimistic
        await drain(planner)

        #expect(planner.banner?.isError == true)
        #expect(planner.banner?.text == "That change didn't save. Checking with the server…")
        #expect(planner.activeSheet == .item(PlannerJSON.groceries, day: .selected))
        #expect(planner.sync?.lastAppliedFetchedAt == "fetch-2")
        #expect(planner.item(PlannerJSON.groceries)?.startDate == PlannerJSON.today)   // the server's answer
    }

    @Test func theSheetClosesWhenAFetchNoLongerHasItsItem() async {
        let server = FakeServer()
        await server.on(plannerRoute,
                        .status(200, PlannerJSON.payload(fetchedAt: "fetch-1")),
                        .status(200, PlannerJSON.payload(fetchedAt: "fetch-2")),
                        .status(200, PlannerJSON.payload(fetchedAt: "fetch-3", omitting: [PlannerJSON.bank])))
        let planner = await loaded(server)

        planner.open(PlannerJSON.groceries, day: .selected)
        await planner.refresh()
        #expect(planner.activeSheet == .item(PlannerJSON.groceries, day: .selected))   // still there

        planner.open(PlannerJSON.bank, day: .selected)
        #expect(planner.activeSheet == .item(PlannerJSON.bank, day: .selected))
        await planner.refresh()
        #expect(planner.sync?.lastAppliedFetchedAt == "fetch-3")
        #expect(planner.item(PlannerJSON.bank) == nil)
        #expect(planner.activeSheet == nil)
    }

    @Test func theSheetClosesWhenACaptureIsUndone() async throws {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()), .offline)
        await server.on(captureRoute, .offline)
        let planner = await loaded(server)

        planner.capture("Buy milk")
        let id = try #require(planner.braindump.last?.id)
        planner.open(id, day: .selected)
        #expect(planner.activeSheet == .item(id, day: .selected))
        await drain(planner)

        #expect(planner.item(id) == nil)
        #expect(planner.activeSheet == nil)
    }

    @Test func aMissingItemOpensNothing() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        let planner = await loaded(server)
        planner.open(PlannerJSON.plants, day: .selected)
        #expect(planner.activeSheet == nil)
    }

    /// While an item's sheet is up it draws the banner, and Today leaves it
    /// to it. The date picker is not an item's sheet.
    @Test func anItemSheetIsUpOnlyWhileTheSlotHoldsAnItem() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        let planner = await loaded(server)
        #expect(!planner.isShowingItemSheet)

        planner.activeSheet = .datePicker
        #expect(!planner.isShowingItemSheet)
        planner.open(PlannerJSON.groceries, day: .today)
        #expect(planner.isShowingItemSheet)
        planner.activeSheet = nil
        #expect(!planner.isShowingItemSheet)
    }

    // MARK: The clock

    /// A stored zone arriving with the first fetch moves today by the planner's
    /// clock, not the simulator's: noon UTC on October 1 is already October 2
    /// in Auckland.
    @Test func todayIsReadOffThePlannersClock() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(timezone: "Pacific/Auckland")))
        let planner = await loaded(server)
        #expect(planner.now() == PlannerJSON.noon)
        #expect(planner.today.description == "2026-10-02")
        #expect(planner.selectedDayString == "2026-10-02")
    }
}
