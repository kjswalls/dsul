import DsulCore
import Foundation
import Testing
@testable import Dsul

/// Mobile overhaul phase 4: items open as pages where the tab holds them,
/// the item page's moves and its ⋯ (Model/RowMovesModel.swift,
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
        // Today is no key's place; Skip says why it can't be taken.
        #expect(!keys.contains { $0.here })
        #expect(!keys[3].enabled)
        #expect(keys[3].saying == "Skip is for repeating tasks")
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

    /// The plate follows the item: Tomorrow, Braindump, then Tomorrow from a
    /// day further out, which comes back to tomorrow itself, with an Undo.
    @Test func theMarkedMoveIsWhereTheItemIs() throws {
        let planner = makePlanner()
        let id = try named(planner, "Draft Q4 roadmap").id
        func here() throws -> String? {
            let item = try #require(planner.item(id))
            return planner.footKeyModels(for: item, on: planner.today).first(where: \.here)?.id
        }
        planner.moveToTomorrow(id, day: planner.today)
        #expect(planner.item(id)?.startDate == "2026-10-02")
        #expect(try here() == FootKeys.tomorrow)
        #expect(planner.moveUndo?.itemId == id)

        planner.runMove(.braindump, on: id, day: planner.today, undoable: true)
        #expect(try here() == FootKeys.braindump)

        planner.move(id, to: "2026-10-08")
        #expect(try here() == FootKeys.pickDay)
        planner.moveToTomorrow(id, day: planner.today)
        #expect(planner.item(id)?.startDate == "2026-10-02")
    }

    /// The finger's key: equal slots inside 12pt, and none once it strays.
    @Test func thePressFindsItsKeyAndLetsGoOffTheRow() {
        let size = CGSize(width: 344, height: 38)
        #expect(ItemMovesRow.slot(at: CGPoint(x: 20, y: 10), in: size, count: 4) == 0)
        #expect(ItemMovesRow.slot(at: CGPoint(x: 130, y: -40), in: size, count: 4) == 1)
        #expect(ItemMovesRow.slot(at: CGPoint(x: 340, y: 60), in: size, count: 4) == 3)
        #expect(ItemMovesRow.slot(at: CGPoint(x: 130, y: -51), in: size, count: 4) == nil)
        #expect(ItemMovesRow.slot(at: CGPoint(x: 130, y: 69), in: size, count: 4) == nil)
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
