import DsulCore
import Foundation
import Testing
@testable import Dsul

/// Mobile overhaul phase 5: Ask shows only on the server's yes, the
/// Settings page's switches write through POST /api/app/settings (and only
/// the ones the server lists), and the look's tiles follow the phone.
@MainActor
@Suite struct SettingsAndAskTests {
    private let settingsRoute = "POST /api/app/settings"

    /// The planner payload with phase 5's two fields added.
    private func payload(settingsWrites: String?, ai: String?) -> String {
        var top = ""
        if let settingsWrites { top += "\"settingsWrites\":\(settingsWrites)," }
        if let ai { top += "\"ai\":\(ai)," }
        return PlannerJSON.payload(remindersEnabled: "false")
            .replacingOccurrences(of: "\"items\":[", with: top + "\"items\":[")
    }

    private func loaded(_ server: FakeServer) async -> SamplePlanner {
        let planner = makeLivePlanner(server)
        await planner.refresh()
        return planner
    }

    /// Waits (up to two seconds) for something a detached write does.
    private func eventually(_ check: @MainActor () async -> Bool) async -> Bool {
        for _ in 0..<200 {
            if await check() { return true }
            try? await Task.sleep(for: .milliseconds(10))
        }
        return false
    }

    // MARK: Tabs

    @Test func askShowsOnlyWhenChatIsAvailable() {
        #expect(AppTab.shown(chatAvailable: true) == [.braindump, .today, .ask])
        #expect(AppTab.shown(chatAvailable: false) == [.braindump, .today])
    }

    /// Kirby, 2026-12-22: the bar draws Ask before the first fetch answers,
    /// and drops it when the answer is no. A failed fetch is no answer, so Ask
    /// stays to offer Try again (2026-12-23).
    @Test func askIsDrawnWhileTheAnswerIsPendingAndGoesOnANo() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(settingsWrites: nil, ai: nil)))
        let planner = makeLivePlanner(server)
        #expect(planner.chatPending)
        #expect(planner.askTabShown)
        #expect(!planner.chatAvailable)
        await planner.refresh()
        #expect(!planner.chatPending)
        #expect(!planner.askTabShown)

        let failing = FakeServer()
        await failing.on(plannerRoute, .status(500, "{}"))
        let unread = makeLivePlanner(failing)
        await unread.refresh()
        #expect(unread.loadError != nil)
        #expect(unread.chatPending)
        #expect(unread.askTabShown)
        #expect(!unread.chatAvailable)

        #expect(!SamplePlanner().chatPending)
    }

    @Test func aLivePlannerHidesAskUntilTheServerSaysYes() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(settingsWrites: nil, ai: nil)))
        let planner = makeLivePlanner(server)
        #expect(!planner.chatAvailable)
        await planner.refresh()
        #expect(!planner.chatAvailable)

        // (R2-4) A yes with no one to answer is still no.
        await server.on(plannerRoute, .status(200, payload(settingsWrites: nil, ai: "{\"chat\":true}")))
        await planner.refresh()
        #expect(!planner.chatAvailable)

        await server.on(plannerRoute, .status(200, payload(settingsWrites: nil, ai: "{\"chat\":true,\"target\":\"openclaw\"}")))
        await planner.refresh()
        #expect(planner.chatAvailable)
        #expect(planner.aiTarget == .openclaw)
        #expect(planner.answererName == "OpenClaw")

        // The open field names the model, when the server sent a name.
        await server.on(plannerRoute, .status(200, payload(settingsWrites: nil, ai: "{\"chat\":true,\"target\":\"model\",\"model\":\"Gemini Flash\"}")))
        await planner.refresh()
        #expect(planner.answererName == "Gemini Flash")

        await server.on(plannerRoute, .status(200, payload(settingsWrites: nil, ai: "null")))
        await planner.refresh()
        #expect(!planner.chatAvailable)
        #expect(planner.aiTarget == nil)
        #expect(planner.answererName == nil)
    }

    @Test func theSampleShowsAsk() {
        #expect(SamplePlanner(todayString: PlannerJSON.today, now: { PlannerJSON.noon }).chatAvailable)
    }

    // MARK: Settings writes

    @Test func aSwitchTheServerTakesShowsAtOnceAndIsSent() async throws {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(settingsWrites: "[\"remindersEnabled\"]", ai: nil)))
        await server.on(settingsRoute, .status(200, "{\"ok\":true}"))
        let planner = await loaded(server)
        #expect(planner.settings.remindersEnabled == false)
        #expect(planner.takesSetting(.reminders(true)))
        #expect(!planner.takesSetting(.leftovers(false)))

        planner.change(.reminders(true))
        #expect(planner.settings.remindersEnabled == true)
        let sent = await eventually {
            await server.requests.contains { $0.route == settingsRoute }
        }
        #expect(sent)
        let post = await server.requests.first { $0.route == settingsRoute }
        #expect(bodyJSON(post) as? [String: Bool] == ["remindersEnabled": true])
    }

    @Test func aRefusedSwitchGoesBackAndSaysSo() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(settingsWrites: "[\"remindersEnabled\"]", ai: nil)))
        await server.on(settingsRoute, .status(500, "{\"error\":\"server\"}"))
        let planner = await loaded(server)

        planner.change(.reminders(true))
        #expect(planner.settings.remindersEnabled == true)
        let reverted = await eventually { planner.settingsError != nil }
        #expect(reverted)
        #expect(planner.settings.remindersEnabled == false)
    }

    @Test func aSwitchTheServerDoesNotListIsNotSent() async {
        let server = FakeServer()
        await server.on(plannerRoute, .status(200, payload(settingsWrites: nil, ai: nil)))
        let planner = await loaded(server)
        #expect(!planner.takesSetting(.reminders(true)))
        planner.change(.reminders(true))
        #expect(planner.settings.remindersEnabled == false)
        try? await Task.sleep(for: .milliseconds(50))
        let posts = await server.requests.filter { $0.route == settingsRoute }
        #expect(posts.isEmpty)
    }

    @Test func theSampleChangesLocally() {
        let planner = SamplePlanner(todayString: PlannerJSON.today, now: { PlannerJSON.noon })
        #expect(planner.takesSetting(.leftovers(false)))
        planner.change(.leftovers(false))
        #expect(planner.settings.leftoversOnToday == false)
    }

    @Test func theListSaysHowEachThingIsSet() {
        var settings = PlannerSettings()
        #expect(SettingsWords.reminders(settings) == nil)
        #expect(SettingsWords.day(settings) == "Sun, 12-hour")
        settings.remindersEnabled = false
        settings.lastCallEnabled = true
        #expect(SettingsWords.reminders(settings) == "Off")
        settings.remindersEnabled = true
        settings.lastCallTime = "20:30"
        settings.timeFormat = .twentyFourHour
        settings.weekStartDay = .monday
        #expect(SettingsWords.reminders(settings) == "On, last call 20:30")
        #expect(SettingsWords.day(settings) == "Mon, 24-hour")
        settings.lastCallEnabled = false
        #expect(SettingsWords.reminders(settings) == "On")
        #expect(SettingsWords.look("system") == "Auto")
        #expect(SettingsWords.look("night") == "Night")
    }

    // MARK: Search

    @Test func addToTodayCapturesOntoToday() {
        let planner = SamplePlanner(todayString: PlannerJSON.today, now: { PlannerJSON.noon })
        planner.captureToToday("  dentst ")
        let added = planner.items.first { $0.title == "dentst" }
        #expect(added?.startDate == PlannerJSON.today)
    }

    // MARK: Look

    @Test func underMatchThePhoneTheTileFollowsThePhone() {
        #expect(AppLook.shown(.system, in: .light) == .paper)
        #expect(AppLook.shown(.system, in: .dark) == .night)
        #expect(AppLook.shown(.night, in: .light) == .night)
        #expect(AppLook.system.colorScheme == nil)
        #expect(AppLook.paper.colorScheme == .light)
        #expect(AppLook.night.colorScheme == .dark)
    }
}
