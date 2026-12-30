import DsulCore
import Foundation
import Testing
@testable import Dsul

/// Settings' vacation pass: what it says for the days chosen, and its write.
@MainActor
@Suite struct VacationPassTests {
    private let route = "POST /api/app/vacation"
    private let today = DayString("2026-10-01")!

    private func form(trip: AwayPeriod? = nil, leave: String? = nil, back: String? = nil) -> VacationForm {
        VacationForm(trip: trip, today: today, leaveOn: leave.flatMap { DayString($0) },
                     backOn: back.flatMap { DayString($0) }, keep: trip?.keep ?? AwayKeep())
    }

    @Test func bothDaysAreOptional() {
        let empty = form()
        #expect(empty.startsOn == today)
        #expect(empty.endsOn == nil)
        #expect(empty.length == "Open ended")
        #expect(empty.action == .start)
        #expect(form(back: "2026-10-08").length == "7 days")
        #expect(form(leave: "2026-10-05", back: "2026-10-06").length == "1 day")
        #expect(form(leave: "2026-10-05").action == .schedule)
        // A day back that isn't after the first day is no day back.
        #expect(form(leave: "2026-10-05", back: "2026-10-05").endsOn == nil)
    }

    @Test func aTripUnderWayFillsTheLineAndEndsWithImBack() {
        let trip = AwayPeriod(id: "p", startsOn: "2026-09-28", endsOn: "2026-10-06")
        let same = form(trip: trip, back: "2026-10-06")
        #expect(same.title == "On vacation")
        #expect(same.underWay)
        #expect(same.length == "Day 4 of 8")
        #expect(same.along.first == 1)
        #expect(same.along.second == 0)
        #expect(same.action == .back)
        #expect(form(trip: trip, back: "2026-10-09").action == .save)
        #expect(form(trip: trip).length == "Day 4")
        let coming = AwayPeriod(id: "p", startsOn: "2026-10-05")
        #expect(form(trip: coming, leave: "2026-10-05").action == .cancel)
        #expect(form(trip: coming, leave: "2026-10-05").title == "Vacation mode")
    }

    private func loaded(_ server: FakeServer, takes: Bool = true) async -> SamplePlanner {
        let body = PlannerJSON.payload()
            .replacingOccurrences(of: "\"items\":[", with: (takes ? "\"takesVacation\":true," : "") + "\"items\":[")
        await server.on(plannerRoute, .status(200, body))
        let planner = makeLivePlanner(server)
        await planner.refresh()
        return planner
    }

    @Test func anOlderServerTakesNoTrips() async {
        let planner = await loaded(FakeServer(), takes: false)
        #expect(!planner.takesVacation)
    }

    @Test func startingShowsTheServersTrips() async {
        let server = FakeServer()
        let planner = await loaded(server)
        #expect(planner.takesVacation)
        await server.on(route, .status(200, "{\"awayPeriods\":[{\"id\":\"p\",\"startsOn\":\"2026-10-01\"}]}"))
        let landed = await planner.startVacation(startsOn: today, endsOn: nil,
                                                 keep: AwayKeep(itemIds: [PlannerJSON.stretch]))
        #expect(landed)
        #expect(planner.trip?.id == "p")
        let sent = bodyJSON(await server.requests.last { $0.route == route })
        #expect(sent?["action"] as? String == "start")
        #expect(sent?["startsOn"] as? String == "2026-10-01")
        #expect(sent?["endsOn"] == nil)
    }

    @Test func aFailureKeepsTheTripAndSaysSo() async {
        let server = FakeServer()
        let planner = await loaded(server)
        await server.on(route, .status(500, "{}"))
        let landed = await planner.startVacation(startsOn: today, endsOn: nil, keep: AwayKeep())
        #expect(!landed)
        #expect(planner.trip == nil)
        #expect(planner.settingsError != nil)
    }

    @Test func theSampleStartsAndEndsOnItsOwn() async {
        let planner = SamplePlanner(todayString: PlannerJSON.today, now: { PlannerJSON.noon })
        #expect(planner.takesVacation)
        #expect(await planner.startVacation(startsOn: today, endsOn: nil, keep: AwayKeep()))
        #expect(planner.trip?.startsOn == PlannerJSON.today)
        #expect(await planner.endVacation())
        #expect(planner.trip == nil)
    }
}
