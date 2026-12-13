import DsulCore
import Foundation
import Testing
@testable import Dsul

/// Mobile overhaul phase 6: the tour follows the account's own flag (the
/// web's onboarding_completed) and ends there through POST /api/app/settings;
/// the hints show once each, never before the tour, and are appended to
/// dismissed_nudges; Today's day done is lib/day-done.ts's answer.
@MainActor
@Suite struct FirstRunTests {
    private let settingsRoute = "POST /api/app/settings"

    /// The planner payload with phase 6's two settings and the writes.
    private func payload(onboarded: String?, dismissed: String?, groceriesDone: Bool = false,
                         omitting: Set<UUID> = []) -> String {
        var extra = ""
        if let onboarded { extra += ",\"onboardingCompleted\":\(onboarded)" }
        if let dismissed { extra += ",\"dismissedNudges\":\(dismissed)" }
        return PlannerJSON.payload(groceriesDone: groceriesDone, omitting: omitting)
            .replacingOccurrences(of: "\"showCompletedTasks\":true", with: "\"showCompletedTasks\":true" + extra)
            .replacingOccurrences(of: "\"items\":[",
                                  with: "\"settingsWrites\":[\"onboardingCompleted\",\"dismissNudges\"],\"items\":[")
    }

    private func eventually(_ check: @MainActor () async -> Bool) async -> Bool {
        for _ in 0..<200 {
            if await check() { return true }
            try? await Task.sleep(for: .milliseconds(10))
        }
        return false
    }

    // MARK: The tour

    @Test func theTourShowsOnlyOnTheAccountsNotYetAndEndsThere() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(onboarded: "false", dismissed: "[]")))
        await server.on(settingsRoute, .status(200, "{\"ok\":true}"))
        let planner = makeLivePlanner(server)
        #expect(!planner.tourDue)
        await planner.refresh()
        #expect(planner.tourDue)

        planner.endTour()
        #expect(!planner.tourDue)
        let sent = await eventually { await server.requests.contains { $0.route == settingsRoute } }
        #expect(sent)
        let post = await server.requests.first { $0.route == settingsRoute }
        #expect(bodyJSON(post) as? [String: Bool] == ["onboardingCompleted": true])

        // A read that raced the write still says false: the tour stays away.
        await planner.refresh()
        #expect(!planner.tourDue)
    }

    @Test func anAccountThatFinishedOrAnOlderServerNeverTours() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(onboarded: "true", dismissed: "[]")))
        let planner = makeLivePlanner(server)
        await planner.refresh()
        #expect(!planner.tourDue)

        await server.on(plannerRoute, .status(200, payload(onboarded: nil, dismissed: nil)))
        await planner.refresh()
        #expect(!planner.tourDue)
    }

    @Test func theSampleNeverToursUnlessAskedTo() {
        let planner = SamplePlanner(todayString: PlannerJSON.today, now: { PlannerJSON.noon })
        #expect(!planner.tourDue)
        planner.previewFirstRun()
        #expect(planner.tourDue)
        planner.endTour()
        #expect(!planner.tourDue)
    }

    // MARK: Hints

    @Test func hintsShowOnceEachAndJoinTheDismissedSet() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(onboarded: "true", dismissed: "[\"streaks-on\"]")))
        await server.on(settingsRoute, .status(200, "{\"ok\":true}"))
        let planner = makeLivePlanner(server)
        await planner.refresh()

        // Groceries and Water are open on today; Call the bank waits in Braindump.
        let scene = planner.hintScene(swipes: true)
        #expect(scene.tickableRows == 2)
        #expect(scene.braindump == 1)
        #expect(planner.dueHint(scene) == .tick)

        planner.markHintShown(.tick)
        let sent = await eventually { await server.requests.contains { $0.route == settingsRoute } }
        #expect(sent)
        let post = await server.requests.first { $0.route == settingsRoute }
        #expect(bodyJSON(post)?["dismissNudges"] as? [String] == ["phone.hint.tick"])
        #expect(planner.dueHint(planner.hintScene(swipes: true)) == .swipe)
        // Schedule's rows don't swipe: the drawer's hint is next there.
        #expect(planner.dueHint(planner.hintScene(swipes: false)) == .drawer)

        // Marked twice, sent once.
        planner.markHintShown(.tick)
        try? await Task.sleep(for: .milliseconds(50))
        let posts = await server.requests.filter { $0.route == settingsRoute }
        #expect(posts.count == 1)
    }

    @Test func noHintBeforeTheTourOrWithAnUnreadSet() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(onboarded: "false", dismissed: "[]")))
        let planner = makeLivePlanner(server)
        await planner.refresh()
        #expect(planner.dueHint(planner.hintScene(swipes: true)) == nil)

        await server.on(plannerRoute, .status(200, payload(onboarded: "true", dismissed: "null")))
        await planner.refresh()
        #expect(planner.dueHint(planner.hintScene(swipes: true)) == nil)
    }

    // MARK: Day done

    @Test func theDayIsDoneOnceNothingOnItIsOpen() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(onboarded: "true", dismissed: "[]")))
        let planner = makeLivePlanner(server)
        #expect(planner.dayDone == nil)
        await planner.refresh()
        // Groceries and Water still open.
        #expect(planner.dayDone == nil)

        // Groceries done, Water gone, Stretch skipped (a skip never earns
        // the day), Call the bank in Braindump (no day): done, one thing.
        await server.on(plannerRoute, .status(200, payload(onboarded: "true", dismissed: "[]", groceriesDone: true,
                                                         omitting: [PlannerJSON.water])))
        await planner.refresh()
        #expect(planner.dayDone?.done == 1)
        // Tomorrow so far: Stretch, a daily habit, is open there.
        #expect(planner.dayDone?.tomorrow == 1)
    }
}
