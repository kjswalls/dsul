import DsulCore
import Foundation
import Testing
@testable import Dsul

/// A phone's disk: the two files, across launches, and one that is full.
@MainActor
private final class Disk {
    final class File: OutboxStorage {
        var data: Data?
        var isFull = false
        func read() -> Data? { data }
        func write(_ data: Data?) throws {
            if isFull && data != nil { throw CocoaError(.fileWriteOutOfSpace) }
            self.data = data
        }
    }

    let planner = File()
    let writes = File()

    func keep(_ userId: UUID = testUserID) -> PlannerKeep {
        return PlannerKeep(userId: userId, planner: planner, writes: writes)
    }
}

/// Offline use, step 3 (memory/plans/offline.md): what the phone keeps, and
/// how it goes out.
@MainActor
@Suite struct PlannerKeepTests {
    private let ok = "{\"ok\":true}"
    private let groceries = PlannerJSON.groceries
    private let water = PlannerJSON.water

    /// A launch: a planner on `disk`, before its first fetch.
    private func launch(_ server: FakeServer, _ disk: Disk, clock: TestClock? = nil) -> SamplePlanner {
        let api = APIClient(origin: URL(string: "https://dsul.test")!, tokens: FakeTokens(),
                            transport: server.transport)
        let time = clock ?? TestClock(PlannerJSON.noon)
        let planner = SamplePlanner(userId: testUserID, api: api, isDragging: { false },
                                    todayString: PlannerJSON.today, now: { time.now }, keep: disk.keep())
        planner.sync?.racePause = .milliseconds(5)
        planner.sync?.retryPauses = [.seconds(600)]
        return planner
    }

    private func opened(_ server: FakeServer, _ disk: Disk, clock: TestClock? = nil) async -> SamplePlanner {
        let planner = launch(server, disk, clock: clock)
        await planner.refresh(quiet: true)
        await planner.sync?.drain()
        return planner
    }

    /// The connection comes back.
    private func reconnect(_ planner: SamplePlanner) async {
        planner.networkReturned()
        await planner.sync?.drain()
    }

    private func bodies(_ server: FakeServer, _ route: String) async -> [[String: Any]] {
        return await server.requests.filter { $0.route == route }.compactMap { bodyJSON($0) }
    }

    @Test func aTickMadeOfflineStaysAndGoesOutOnce() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(groceries), .offline, .status(200, ok))
        let planner = await opened(server, disk)

        planner.toggle(groceries)
        await planner.sync?.drain()
        #expect(planner.item(groceries)?.status == "completed")
        #expect(planner.banner == nil)
        #expect(planner.unsentCount == 1)
        #expect(planner.sync?.waiting == true)
        #expect(disk.keep().unsent.count == 1)

        // What is done meanwhile waits behind it.
        planner.edit(PlannerJSON.bank, .title("Ring the bank"))
        await planner.sync?.drain()
        #expect(await server.count(itemRoute(PlannerJSON.bank)) == 0)

        await server.on(itemRoute(PlannerJSON.bank), .status(200, ok))
        await reconnect(planner)
        #expect(planner.unsentCount == 0)
        #expect(planner.item(groceries)?.status == "completed")
        #expect(planner.item(PlannerJSON.bank)?.title == "Ring the bank")
        #expect(await server.count(itemRoute(groceries)) == 2)
        #expect(await server.count(itemRoute(PlannerJSON.bank)) == 1)
        #expect(disk.keep().unsent.isEmpty)
    }

    /// Closed and opened again with no connection: the planner is there, with
    /// what the server took since it was kept and what it never got.
    @Test func openingOfflineShowsEverythingDone() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()), .offline)
        await server.on(itemRoute(groceries), .status(200, ok))
        await server.on(captureRoute, .offline)
        let first = await opened(server, disk)
        first.toggle(groceries)          // lands
        first.capture("Buy milk")        // doesn't
        await first.sync?.drain()
        first.stopSync()

        let planner = launch(server, disk)
        #expect(planner.hasLoaded)
        #expect(planner.item(groceries)?.status == "completed")
        #expect(planner.braindump.last?.title == "Buy milk")
        #expect(planner.unsentCount == 1)
        #expect(planner.freshAtFirstRead == nil)

        await planner.refresh(quiet: true)
        #expect(planner.hasLoaded && planner.loadError == nil)
        #expect(planner.banner?.isError == false)
        // The new row takes edits before it exists anywhere else.
        let milk = planner.braindump.last!.id
        planner.edit(milk, .title("Buy oat milk"))

        await server.on(plannerRoute, .status(200, PlannerJSON.payload(groceriesDone: true)))
        await server.on(captureRoute, .status(200, ok))
        await server.on(itemRoute(milk), .status(200, ok))
        await reconnect(planner)
        #expect(planner.unsentCount == 0)
        #expect(planner.braindump.last?.title == "Buy oat milk")
        #expect(await bodies(server, captureRoute).last?["title"] as? String == "Buy milk")
        // The tick that had landed isn't sent again.
        #expect(await server.count(itemRoute(groceries)) == 1)
    }

    /// Played on what the server holds now: what it has already, and what is
    /// about something gone, is dropped, and the rest is a step from there.
    @Test func whatNoLongerAppliesIsDropped() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()), .offline)
        let first = await opened(server, disk)
        await server.on(itemRoute(groceries), .offline)
        first.toggle(groceries)
        await first.sync?.drain()
        first.edit(PlannerJSON.bank, .title("Ring the bank"))
        first.skip(water, on: first.today)
        first.stopSync()

        // Ticked on the Mac too, the bank deleted there, Water untouched.
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(groceriesDone: true,
                                                                      omitting: [PlannerJSON.bank])))
        await server.on(itemRoute(water), .status(200, ok))
        let planner = await opened(server, disk)
        #expect(planner.unsentCount == 0)
        #expect(planner.item(PlannerJSON.bank) == nil)
        #expect(planner.item(water)?.skippedDates == [PlannerJSON.today])
        #expect(await server.count(itemRoute(groceries)) == 1)
        #expect(await server.count(itemRoute(PlannerJSON.bank)) == 0)
        #expect(await server.count(itemRoute(water)) == 1)
        #expect(planner.banner == nil)
    }

    /// One the server refuses once it hears it goes back, and says so; the
    /// ones behind it still go.
    @Test func aRefusalAfterTheWaitIsUndone() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(groceries), .offline, .status(409, "{\"error\":\"conflict\"}"))
        await server.on(itemRoute(water), .status(200, ok))
        let planner = await opened(server, disk)
        planner.move(groceries, to: "2026-10-02")
        await planner.sync?.drain()
        planner.toggle(water)
        await reconnect(planner)
        #expect(planner.item(groceries)?.startDate == PlannerJSON.today)
        #expect(planner.banner?.isError == true)
        #expect(await server.count(itemRoute(water)) == 1)
        #expect(disk.keep().unsent.isEmpty)
    }

    /// A server that answers every fetch and never takes one write doesn't
    /// hold the rest back for good.
    @Test func aWriteTheServerNeverTakesIsGivenUp() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(groceries), .status(503, "{}"))
        await server.on(itemRoute(water), .status(200, ok))
        let planner = await opened(server, disk)
        planner.toggle(groceries)
        planner.toggle(water)
        await planner.sync?.drain()
        for _ in 0..<PlannerSync.giveUpAfter { await reconnect(planner) }
        #expect(planner.unsentCount == 0)
        #expect(planner.item(groceries)?.status == "pending")
        #expect(await server.count(itemRoute(groceries)) == PlannerSync.giveUpAfter)
        #expect(await server.count(itemRoute(water)) == 1)
    }

    /// A planner route that answers with an error doesn't keep the writes
    /// from their own routes.
    @Test func writesGoOutThoughThePlannerCannotBeRead() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()), .status(500, "{}"))
        await server.on(itemRoute(groceries), .offline, .status(200, ok))
        let planner = await opened(server, disk)
        planner.toggle(groceries)
        await planner.sync?.drain()
        await reconnect(planner)
        #expect(planner.unsentCount == 0)
        #expect(planner.item(groceries)?.status == "completed")
        #expect(await server.count(itemRoute(groceries)) == 2)
    }

    /// A broken deploy, or a firewall's page, on every route: no answer about
    /// any change, so none is lost however long it lasts.
    @Test func aBrokenServerLosesNothing() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()), .status(500, "<html>"))
        await server.on(itemRoute(groceries), .offline, .status(403, "<html>"))
        await server.on(captureRoute, .status(500, "{\"error\":\"internal\"}"))
        let planner = await opened(server, disk)
        planner.toggle(groceries)
        planner.capture("Buy milk")
        await planner.sync?.drain()
        for _ in 0...PlannerSync.giveUpAfter { await reconnect(planner) }
        #expect(disk.keep().unsent.count == 2)
        #expect(planner.braindump.last?.title == "Buy milk")
    }

    /// The first failure came while an older fetch was out, and its retry only
    /// joined that fetch: the fetch failing tries again itself.
    @Test func aFetchAlreadyOutThatFailsIsTriedAgain() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()), .offline,
                        .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(groceries), .offline, .status(200, ok))
        let planner = await opened(server, disk)
        planner.sync?.retryPauses = [.milliseconds(20)]
        await server.close(plannerRoute)
        let out = Task { await planner.refresh() }
        #expect(await waitUntil { await server.count(plannerRoute) == 2 })
        planner.toggle(groceries)
        #expect(await waitUntil { planner.sync?.waiting == true })
        try? await Task.sleep(for: .milliseconds(80))
        await server.open(plannerRoute)
        await out.value
        #expect(await waitUntil { planner.unsentCount == 0 })
    }

    /// Containers and memberships wait like the rest, and one built on
    /// another made offline still finds it.
    @Test func containersWaitToo() async throws {
        let server = FakeServer(), disk = Disk()
        let payload = PlannerJSON.payload(extra: [PlannerJSON.parkedJSON], projects: [PlannerJSON.workJSON],
                                          routines: [PlannerJSON.routineJSON(PlannerJSON.morning, "Morning", [water])],
                                          seasons: [PlannerJSON.seasonJSON(PlannerJSON.autumn, "Autumn", [])],
                                          goals: [PlannerJSON.goalJSON(PlannerJSON.launch, "Launch")],
                                          containerWrites: PlannerJSON.allContainerWrites)
        await server.on(plannerRoute, .status(200, payload), .offline)
        await server.setFallback(.offline)
        let first = await opened(server, disk)
        let evening = try #require(first.createContainer(.routine, name: "Evening"))
        first.collect(groceries, kind: .routine, containerId: evening.id, member: true)
        let pages = try #require(first.addHabit(evening.id, title: "Read a page"))
        first.moveMember(evening.id, item: pages, after: nil)
        first.holdRoutine(PlannerJSON.autumn, routineId: evening.id, hold: true)
        first.rename(ContainerRef(kind: .project, id: PlannerJSON.work), to: "Office")
        first.setGoalMembership(PlannerJSON.bank, goalId: PlannerJSON.launch, member: true, role: "milestone")
        first.deleteContainer(ContainerRef(kind: .routine, id: PlannerJSON.morning))
        first.addSubtask(groceries, title: "Bags")
        first.deleteItem(water)
        await first.sync?.drain()
        first.stopSync()

        func check(_ planner: SamplePlanner) {
            #expect(planner.routines.map(\.name) == ["Evening"])
            #expect(planner.routines.first?.itemIds == [pages, groceries])
            #expect(planner.seasons.first?.routineIds == [evening.id])
            #expect(planner.projects == ["Office"])
            #expect(planner.item(PlannerJSON.parked)?.project == "Office")
            #expect(planner.goals?.first?.milestoneIds == [PlannerJSON.bank])
            #expect(planner.items.contains { $0.title == "Bags" })
            #expect(planner.item(water) == nil)
            #expect(planner.item(pages)?.title == "Read a page")
        }
        let planner = launch(server, disk)
        check(planner)
        #expect(planner.unsentCount == 10)
        await server.on(plannerRoute, .status(200, payload))
        await server.setFallback(.status(200, ok))
        await reconnect(planner)
        check(planner)
        #expect(planner.unsentCount == 0)
        #expect(planner.banner == nil)
        #expect(await server.count("POST /api/app/containers/routine") == 2)
    }

    /// The session ended on its own: the copy goes, the changes stay, and the
    /// same person signing back in gets them sent.
    @Test func changesOutliveALostSession() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(groceries), .offline, .status(200, ok))
        let first = await opened(server, disk)
        first.toggle(groceries)
        await first.sync?.drain()
        first.stopSync()
        disk.planner.data = nil

        let planner = launch(server, disk)
        #expect(!planner.hasLoaded && planner.unsentCount == 1)
        await planner.refresh(quiet: true)
        await planner.sync?.drain()
        #expect(planner.item(groceries)?.status == "completed")
        #expect(await server.count(itemRoute(groceries)) == 2)
    }

    /// Another planner on the same files stops the first, so nothing is sent
    /// from both.
    @Test func theLastPlannerToOpenIsTheOneThatSends() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        let kept = disk.keep()
        let api = APIClient(origin: URL(string: "https://dsul.test")!, tokens: FakeTokens(),
                            transport: server.transport)
        let first = SamplePlanner(userId: testUserID, api: api, isDragging: { false }, keep: kept)
        let second = SamplePlanner(userId: testUserID, api: api, isDragging: { false }, keep: kept)
        await first.refresh()
        #expect(!first.hasLoaded)
        await second.refresh()
        #expect(second.hasLoaded)
    }

    @Test func aFullDiskKeepsTheChangeWhileDsulRuns() async {
        let server = FakeServer(), disk = Disk(), clock = TestClock(PlannerJSON.noon)
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(groceries), .offline, .status(200, ok))
        let planner = await opened(server, disk, clock: clock)
        disk.writes.isFull = true
        planner.toggle(groceries)
        await planner.sync?.drain()
        #expect(planner.savedHere == nil)
        clock.now += SavedHere.after
        planner.edit(PlannerJSON.bank, .title("Ring the bank"))
        #expect(planner.savedHere == .open)
        disk.writes.isFull = false
        planner.skip(water, on: planner.today)
        #expect(planner.savedHere == .saved)
        await server.setFallback(.status(200, ok))
        await reconnect(planner)
        #expect(planner.unsentCount == 0)
        #expect(planner.savedHere == .syncing(3))
        #expect(await waitUntil { planner.savedHere == nil })
    }

    @Test func aSnoozeNeverWaits() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()), .offline)
        await server.on(itemRoute(water), .offline)
        let planner = await opened(server, disk)
        var heard: [PlannerSync.Settled] = []
        #expect(planner.notificationDone(water, on: PlannerJSON.today, timeZone: "UTC") { heard.append($0) })
        #expect(planner.notificationSnooze(water, on: PlannerJSON.today, minutes: 10, timeZone: "UTC") {
            heard.append($0)
        })
        await planner.sync?.drain()
        // Done is the queue's to send now; the snooze is the outbox's again.
        #expect(heard == [.kept, .unsent])
        #expect(planner.unsentCount == 1)
        _ = planner.notificationSnooze(water, on: PlannerJSON.today, minutes: 9, timeZone: "UTC") { heard.append($0) }
        #expect(heard == [.kept, .unsent, .unsent])
        #expect(planner.unsentCount == 1)
    }

    // MARK: The files

    // MARK: Another device changed it too (step 3b)

    /// The planner with one row of it changed elsewhere, a minute after noon
    /// unless `at` says otherwise.
    private func elsewhere(_ was: String, _ now: String, at: String = "2026-10-01T12:01:00+00:00",
                           in json: String = PlannerJSON.payload()) -> String {
        #expect(json.contains(was))
        return json.replacingOccurrences(of: was, with: now + ",\"updatedAt\":\"\(at)\"")
    }

    @Test func aNewerNameElsewhereStandsUntilUseMine() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(PlannerJSON.bank), .offline)
        let first = await opened(server, disk)
        let name = first.item(PlannerJSON.bank)!.title
        first.edit(PlannerJSON.bank, .title("Ring the bank"))
        await first.sync?.drain()
        first.stopSync()

        // The next launch still knows what it was changed from.
        await server.on(plannerRoute, .status(200, elsewhere("\"title\":\"\(name)\"", "\"title\":\"Visit the bank\"")))
        await server.on(itemRoute(PlannerJSON.bank), .status(200, ok))
        let planner = launch(server, disk)
        #expect(planner.item(PlannerJSON.bank)?.title == "Ring the bank")
        await planner.refresh(quiet: true)
        await planner.sync?.drain()
        #expect(planner.item(PlannerJSON.bank)?.title == "Visit the bank")
        #expect(planner.unsentCount == 0 && disk.keep().unsent.isEmpty)
        #expect(await server.count(itemRoute(PlannerJSON.bank)) == 1)
        #expect(planner.notKept?.line == "Your rename of \u{201C}Visit the bank\u{201D} wasn\u{2019}t kept: "
            + "it was renamed on another device")

        planner.useMine(planner.notKept!)
        #expect(planner.notKept == nil)
        #expect(planner.item(PlannerJSON.bank)?.title == "Ring the bank")
        await planner.sync?.drain()
        #expect(await bodies(server, itemRoute(PlannerJSON.bank)).last?["title"] as? String == "Ring the bank")
    }

    @Test func anOlderNameElsewhereGivesWay() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(PlannerJSON.bank), .offline, .status(200, ok))
        let planner = await opened(server, disk)
        let name = planner.item(PlannerJSON.bank)!.title
        planner.edit(PlannerJSON.bank, .title("Ring the bank"))
        await planner.sync?.drain()
        await server.on(plannerRoute, .status(200, elsewhere("\"title\":\"\(name)\"", "\"title\":\"Visit the bank\"",
                                                             at: "2026-10-01T11:00:00+00:00")))
        await reconnect(planner)
        #expect(planner.notKept == nil)
        #expect(planner.item(PlannerJSON.bank)?.title == "Ring the bank")
        #expect(await server.count(itemRoute(PlannerJSON.bank)) == 2)
    }

    @Test func notesOfBothGoOut() async {
        let server = FakeServer(), disk = Disk()
        let name = "\"title\":\"Groceries\""
        let before = PlannerJSON.payload().replacingOccurrences(of: name, with: name + ",\"notes\":\"milk\"")
        await server.on(plannerRoute, .status(200, before))
        await server.on(itemRoute(groceries), .offline, .status(200, ok))
        let planner = await opened(server, disk)
        planner.edit(groceries, .notes("milk\neggs"))
        await planner.sync?.drain()
        await server.on(plannerRoute, .status(200, elsewhere("\"notes\":\"milk\"", "\"notes\":\"milk\\nbread\"", in: before)))
        await reconnect(planner)
        #expect(planner.item(groceries)?.notes == "milk\nbread\neggs")
        #expect(await bodies(server, itemRoute(groceries)).last?["notes"] as? String == "milk\nbread\neggs")
        #expect(planner.notKept == nil)
    }

    @Test func deletedElsewhereStaysDeletedAndIsSaid() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(PlannerJSON.bank), .offline)
        let planner = await opened(server, disk)
        planner.edit(PlannerJSON.bank, .title("Ring the bank"))
        await planner.sync?.drain()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(omitting: [PlannerJSON.bank])))
        await reconnect(planner)
        #expect(planner.item(PlannerJSON.bank) == nil && planner.unsentCount == 0)
        #expect(planner.notKept?.all.first?.isGone == true)
        #expect(planner.notKept?.canUseMine == false)
    }

    /// The route refuses a tick on a skipped day, so it is unskipped first.
    @Test func aTickStandsOverTheirSkip() async {
        let server = FakeServer(), disk = Disk()
        let plants = PlannerJSON.plants, was = PlannerJSON.payload(extra: [PlannerJSON.plantsJSON])
        await server.on(plannerRoute, .status(200, was))
        await server.on(itemRoute(plants), .offline, .status(200, ok))
        let planner = await opened(server, disk)
        planner.toggle(plants)
        await planner.sync?.drain()
        let row = PlannerJSON.plantsJSON.replacingOccurrences(of: "\"skippedDates\":[]",
                                                              with: "\"skippedDates\":[\"\(PlannerJSON.today)\"]")
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(extra: [row])))
        await reconnect(planner)
        #expect(planner.item(plants)?.completedDates == [PlannerJSON.today])
        #expect(planner.item(plants)?.skippedDates == [])
        #expect(planner.unsentCount == 0 && planner.notKept == nil && disk.keep().unsent.isEmpty)
        let sent = await bodies(server, itemRoute(plants)).map { $0["action"] as? String }
        #expect(sent == ["complete", "skip", "complete"])
    }

    /// Its parent was deleted elsewhere: the step is kept, as a task.
    @Test func aStepOutlivesItsParent() async throws {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(groceries), .offline)
        let planner = await opened(server, disk)
        planner.addSubtask(groceries, title: "Bring the passport")
        let step = try #require(planner.items.first { $0.title == "Bring the passport" }).id
        planner.edit(step, .notes("top drawer"))
        await planner.sync?.drain()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload(omitting: [groceries])))
        await server.on(captureRoute, .status(200, ok))
        await server.on(itemRoute(step), .status(200, ok))
        await reconnect(planner)
        #expect(planner.item(step)?.parentItemId == nil && planner.item(step)?.notes == "top drawer")
        #expect(await bodies(server, captureRoute).last?["title"] as? String == "Bring the passport")
        #expect(planner.unsentCount == 0)
    }

    /// With nobody looking, it all goes on waiting for the app to say so.
    @Test func aClashWaitsForSomeoneToSeeIt() async {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        await server.on(itemRoute(PlannerJSON.bank), .offline)
        let first = await opened(server, disk)
        let name = first.item(PlannerJSON.bank)!.title
        first.edit(PlannerJSON.bank, .title("Ring the bank"))
        await first.sync?.drain()
        first.stopSync()
        await server.on(plannerRoute, .status(200, elsewhere("\"title\":\"\(name)\"", "\"title\":\"Visit the bank\"")))

        let headless = launch(server, disk)
        headless.sync?.isUnattended = true
        await headless.refresh(quiet: true)
        await headless.sync?.drain()
        #expect(disk.keep().unsent.count == 1)
        #expect(headless.item(PlannerJSON.bank)?.title == "Ring the bank")
        headless.stopSync()

        let planner = await opened(server, disk)
        #expect(planner.notKept != nil && planner.unsentCount == 0)
    }

    @Test func aCopyIsOpenedOnlyForItsOwnerAndForAMonth() {
        let disk = Disk()
        let answer = Data(PlannerJSON.payload().utf8)
        disk.keep().keep(answer, at: PlannerJSON.noon, waiting: [])
        #expect(disk.keep().loadPlanner(now: PlannerJSON.noon)?.items.isEmpty == false)
        #expect(disk.keep(UUID()).loadPlanner(now: PlannerJSON.noon) == nil)
        #expect(disk.keep().loadPlanner(now: PlannerJSON.noon + PlannerKeep.copyLasts) == nil)
        disk.planner.data = Data("nonsense".utf8)
        #expect(disk.keep().loadPlanner(now: PlannerJSON.noon) == nil)
    }

    @Test func signingOutTakesTheFiles() throws {
        let place = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: place) }
        func names() -> [String] {
            return ((try? FileManager.default.contentsOfDirectory(atPath: place.path)) ?? []).sorted()
        }
        func fill(_ user: UUID) {
            let keep = PlannerKeep.standard(for: user, in: place)
            keep.append(KeptWrite(id: UUID(), write: .resetStreak(id: water), at: PlannerJSON.noon))
            keep.keep(Data(PlannerJSON.payload().utf8), at: PlannerJSON.noon, waiting: keep.entries)
        }
        fill(testUserID)
        #expect(names().count == 2)
        PlannerKeep.forget(testUserID, keepingWrites: true, in: place)
        #expect(names() == ["writes-\(lowerID(testUserID)).json"])
        fill(testUserID)
        PlannerKeep.forget(testUserID, keepingWrites: false, in: place)
        #expect(names().isEmpty)
        // Someone else signing in clears what the last user left.
        fill(testUserID)
        _ = PlannerKeep.standard(for: UUID(), in: place)
        #expect(names().isEmpty)
    }

    /// Every write as a phone in someone's pocket holds it. A later version
    /// must read each line here: a new line is fine, a changed one loses what
    /// was waiting.
    @Test func theStoredSpelling() throws {
        let id = "0d000000-0000-4000-8000-000000000001".uppercased()
        let lines = [
            #"{"complete":{"count":2,"date":"2026-10-01","done":true,"id":"ID"}}"#,
            #"{"schedule":{"date":"2026-10-01","id":"ID","startTime":"09:00"}}"#,
            #"{"capture":{"id":"ID","title":"Milk"}}"#,
            #"{"skip":{"date":"2026-10-01","id":"ID","skipped":true}}"#,
            #"{"move":{"date":"2026-10-02","id":"ID"}}"#,
            #"{"moveDay":{"from":"2026-10-01","id":"ID","madeOn":"2026-10-01","timeZone":"UTC","to":"2026-10-03"}}"#,
            #"{"moveDay":{"from":"2026-10-01","id":"ID","madeOn":"2026-10-01","timeZone":"UTC"}}"#,
            #"{"pause":{"id":"ID","paused":true,"pausedUntil":"2026-10-09","timeZone":"UTC"}}"#,
            #"{"edit":{"_1":{"title":{"_0":"Bread"}},"id":"ID"}}"#,
            #"{"edit":{"_1":{"notes":{}},"id":"ID"}}"#,
            #"{"edit":{"_1":{"priority":{"_0":"high"}},"id":"ID"}}"#,
            #"{"edit":{"_1":{"timesPerDay":{"_0":3}},"id":"ID"}}"#,
            #"{"edit":{"_1":{"reminder":{"anchor":{"set":{"_0":"I wake"}},"time":"07:30"}},"id":"ID"}}"#,
            #"{"edit":{"_1":{"time":{"bucket":{"clear":{}},"duration":30}},"id":"ID"}}"#,
            #"{"edit":{"_1":{"repeats":{"days":[1,3],"frequency":"custom"}},"id":"ID"}}"#,
            #"{"edit":{"_1":{"project":{"id":"p","name":"Work"}},"id":"ID"}}"#,
            #"{"delete":{"cascades":true,"id":"ID","removed":[]}}"#,
            #"{"addSubtask":{"id":"ID","parent":"ID","title":"Bags"}}"#,
            #"{"resetStreak":{"id":"ID"}}"#,
            #"{"unschedule":{"id":"ID"}}"#,
            #"{"letGo":{"id":"ID"}}"#,
            #"{"collect":{"containerId":"r","id":"ID","kind":"routine","member":true}}"#,
            #"{"container":{"_0":{"id":"r","kind":"routine"},"_1":{"pause":{"until":"2026-10-09"}},"refiled":[]}}"#,
            #"{"container":{"_0":{"id":"s","kind":"season"},"_1":{"state":{"_0":"active"}},"refiled":[]}}"#,
            #"{"container":{"_0":{"id":"g","kind":"goal"},"_1":{"goalState":{"_0":"achieved"}},"refiled":[]}}"#,
            #"{"container":{"_0":{"id":"p","kind":"project"},"_1":{"rename":{"_0":"Office"}},"refiled":["ID"]}}"#,
            #"{"container":{"_0":{"id":"p","kind":"project"},"_1":{"delete":{}},"refiled":[]}}"#,
            #"{"createContainer":{"_0":{"icon":"icon:Target","id":"0d000000-0000-4000-8000-000000000014","#
                + #""kind":"goal","name":"Launch","startsOn":"2026-10-01"}}}"#,
            #"{"moveMember":{"item":"ID","routineId":"r"}}"#,
            #"{"holdRoutine":{"hold":true,"routineId":"r","seasonId":"s"}}"#,
            #"{"addHabit":{"body":{"action":"addHabit","days":[1],"itemId":"0d000000-0000-4000-8000-000000000001","#
                + #""title":"Read"},"routineId":"r"}}"#,
            #"{"createItem":{"_0":{"id":"0d000000-0000-4000-8000-000000000001","itemType":"habit","#
                + #""repeat":{"days":[1],"frequency":"custom"},"title":"Read"}}}"#,
            #"{"goal":{"goalId":"g","id":"ID","member":true,"role":"milestone"}}"#,
        ].map { $0.replacingOccurrences(of: "ID", with: id) }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        encoder.userInfo[.keptOnPhone] = true
        for line in lines {
            let write = try JSONDecoder().decode(PlannerSync.Write.self, from: Data(line.utf8))
            #expect(String(decoding: try encoder.encode(write), as: UTF8.self) == line)
        }
    }

    /// One entry this version can't read takes only itself.
    @Test func oneBadEntryIsLeftOutAndSaid() async throws {
        let server = FakeServer(), disk = Disk()
        await server.on(plannerRoute, .status(200, PlannerJSON.payload()))
        disk.keep().append(KeptWrite(id: UUID(), write: .skip(id: water, date: PlannerJSON.today, skipped: true),
                                     at: PlannerJSON.noon))
        var stored = try #require(JSONSerialization.jsonObject(with: disk.writes.data ?? Data()) as? [Any])
        stored.insert(["write": ["teleport": [:]]], at: 0)
        disk.writes.data = try JSONSerialization.data(withJSONObject: stored)
        let planner = launch(server, disk)
        #expect(planner.unsentCount == 1)
        #expect(planner.banner?.isError == true)
    }
}
