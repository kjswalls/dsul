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

    /// A new account's first read: no items at all.
    private let everyRow: Set<UUID> = [PlannerJSON.groceries, PlannerJSON.water, PlannerJSON.stretch, PlannerJSON.bank]

    @Test func theTourShowsOnlyOnTheAccountsNotYetAndEndsThere() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(onboarded: "false", dismissed: "[]", omitting: everyRow)))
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

    @Test func anAccountWithItemsNeverToursOnTheFlagAlone() async {
        // Only ever used on the iPhone: the column's default false, and rows.
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(onboarded: "false", dismissed: "[]")))
        let planner = makeLivePlanner(server)
        await planner.refresh()
        #expect(!planner.tourDue)
        // Decided on the first read: emptying the account later changes nothing.
        await server.on(plannerRoute, .status(200, payload(onboarded: "false", dismissed: "[]", omitting: everyRow)))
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
        await server.on(captureRoute, .status(200, "{\"ok\":true}"))
        let planner = makeLivePlanner(server)
        await planner.refresh()

        // Groceries and Water are open on today: rows alone teach nothing
        // but the swipe (as the web: tick and the drawer answer an add).
        #expect(planner.dueHint(planner.hintScene(swipes: false)) == nil)
        #expect(planner.dueHint(planner.hintScene(swipes: true)) == .swipe)

        // A capture lands in Braindump: the drawer's hint, ahead of the swipe.
        planner.capture("Renew passport")
        #expect(planner.hintScene(swipes: true).added == .drawer)
        #expect(planner.dueHint(planner.hintScene(swipes: true)) == .drawer)

        planner.markHintShown(.drawer)
        let sent = await eventually { await server.requests.contains { $0.route == settingsRoute } }
        #expect(sent)
        let post = await server.requests.first { $0.route == settingsRoute }
        #expect(bodyJSON(post)?["dismissNudges"] as? [String] == ["phone.hint.drawer"])
        #expect(planner.hintScene(swipes: true).added == nil)
        #expect(planner.dueHint(planner.hintScene(swipes: true)) == .swipe)

        // Search's add to today: the tick's.
        planner.captureToToday("Pay rent")
        #expect(planner.dueHint(planner.hintScene(swipes: false)) == .tick)

        // Marked twice, sent once.
        planner.markHintShown(.drawer)
        try? await Task.sleep(for: .milliseconds(50))
        let posts = await server.requests.filter { $0.route == settingsRoute }
        #expect(posts.count == 1)
    }

    @Test func noHintBeforeTheTourOrWithAnUnreadSet() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(onboarded: "false", dismissed: "[]", omitting: everyRow)))
        await server.on(captureRoute, .status(200, "{\"ok\":true}"))
        let planner = makeLivePlanner(server)
        await planner.refresh()
        #expect(planner.tourDue)
        planner.addedHint = .drawer
        #expect(planner.dueHint(planner.hintScene(swipes: true)) == nil)

        let unread = makeLivePlanner(server)
        await server.on(plannerRoute, .status(200, payload(onboarded: "true", dismissed: "null")))
        await unread.refresh()
        unread.addedHint = .drawer
        #expect(!unread.tourDue)
        #expect(unread.dueHint(unread.hintScene(swipes: true)) == nil)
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
