import DsulCore
import Foundation
import Testing
@testable import Dsul

/// Mobile overhaul phase 4: items open as pages where the tab holds them,
/// the item page's V2 foot keys and its ⋯ (Model/RowMovesModel.swift,
/// Item/ItemSheetModel.swift, SamplePlanner.open).
@MainActor
@Suite struct ItemPageTests {
    /// A Thursday, as RowMovesTests uses.
    private func makePlanner() -> SamplePlanner {
        SamplePlanner(todayString: "2026-10-01", now: { PlannerJSON.noon })
    }

    private func named(_ planner: SamplePlanner, _ title: String) throws -> SampleItem {
        try #require(planner.items.first { $0.title == title })
    }

    @Test func openPushesAPageWhereTheTabHoldsPagesAndTheSheetElsewhere() throws {
        let planner = makePlanner()
        let roadmap = try named(planner, "Draft Q4 roadmap")
        planner.open(roadmap.id, day: .selected)
        #expect(planner.activeSheet == .item(roadmap.id, day: .selected))
        #expect(planner.pageRequest == nil)

        planner.activeSheet = nil
        planner.pagesHosted = true
        planner.open(roadmap.id, day: .selected)
        #expect(planner.activeSheet == nil)
        #expect(planner.pageRequest == .item(roadmap.id, day: .selected))
        #expect(!planner.isGone(.item(roadmap.id, day: .selected)))
        #expect(planner.isGone(.item(UUID(), day: .selected)))
    }

    @Test func aRoutinesOpenGoesOnTheTabsStackWhereItHoldsPages() {
        let planner = makePlanner()
        planner.pagesHosted = true
        planner.openRoutine("r1")
        #expect(planner.pageRequest == .container(.routine, id: "r1"))
        #expect(planner.organizeRequest == nil)
    }

    @Test func aOneOffsFootKeysAreTheFourMovesAllOn() throws {
        let planner = makePlanner()
        let roadmap = try named(planner, "Draft Q4 roadmap")
        let keys = planner.footKeyModels(for: roadmap, on: planner.today)
        #expect(keys.map(\.id) == [FootKeys.braindump, FootKeys.tomorrow, FootKeys.pickDay, FootKeys.skip])
        #expect(keys.map(\.word) == ["Braindump", "Tomorrow", "Pick a day", "Skip"])
        #expect(keys.prefix(3).allSatisfy { $0.enabled })
    }

    /// A habit comes back on its own: Skip is on, the carries are off.
    @Test func aHabitsFootKeysOfferSkipAlone() throws {
        let planner = makePlanner()
        let journal = try named(planner, "Journal")
        let keys = planner.footKeyModels(for: journal, on: planner.today)
        #expect(keys.count == 4)
        #expect(keys.map(\.enabled) == [false, false, false, true])
        #expect(FootKeys.move(keys[3].id) == .skip)
    }

    @Test func thePagesMoreMenuHoldsWhatTheFootKeysDont() {
        let verbs = SheetVerbs(bar: [.tick, .nextDay, .reschedule], menu: [.pause, .pauseUntil, .braindump, .delete],
                               notDue: false)
        #expect(ItemSheetModel.pageMenu(verbs, footPicksDay: true) == [.pause, .pauseUntil, .delete])
        // A series: Pick a day can't stand in for its Reschedule.
        let series = SheetVerbs(bar: [.tick, .skip, .pause], menu: [.pauseUntil, .reschedule, .delete],
                                notDue: false)
        #expect(ItemSheetModel.pageMenu(series, footPicksDay: false) == [.pause, .pauseUntil, .reschedule, .delete])
    }
}
