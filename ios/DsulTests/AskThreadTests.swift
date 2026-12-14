import DsulCore
import Foundation
import Testing
@testable import Dsul

/// Ask on the iPhone (R2-4): a question streams a reply in, a change card's
/// ticked rows run through the planner's own writes, and a row the phone has
/// no write for is never applied.
@MainActor
@Suite struct AskThreadTests {
    private func sample() -> SamplePlanner {
        SamplePlanner(todayString: PlannerJSON.today, now: { PlannerJSON.noon })
    }

    @Test func theSampleAnswersWithAnExampleCard() throws {
        let planner = sample()
        let thread = AskThread()
        thread.send("Make today lighter", planner: planner)
        #expect(thread.messages.count == 2)
        #expect(thread.messages[0].role == .user)
        let reply = thread.messages[1]
        #expect(reply.status == .complete)
        let card = try #require(reply.card)
        // The habit row has no write on the phone: no tick, never kept.
        let held = try #require(card.rows.last)
        #expect(held.hold == .computerOnly)
        #expect(!card.kept.contains(held.index))
    }

    @Test func applyingRunsTheTickedRowsOnly() throws {
        let planner = sample()
        let thread = AskThread()
        thread.send("Make today lighter", planner: planner)
        let reply = thread.messages[1]
        let card = try #require(reply.card)
        let movable = card.rows.filter(\.canApply)
        try #require(movable.count >= 1)
        // Drop all but the first.
        for row in movable.dropFirst() { thread.toggleRow(row.index, in: reply.id) }
        guard case .item(let id, _)? = movable[0].apply else {
            Issue.record("not an item row")
            return
        }
        thread.applyCard(in: reply.id, planner: planner)
        let tomorrow = planner.today.adding(days: 1).description
        #expect(planner.item(id)?.startDate == tomorrow)
        #expect(thread.messages[1].card?.state == .applied(1))
        for row in movable.dropFirst() {
            if case .item(let other, _)? = row.apply { #expect(planner.item(other)?.startDate != tomorrow) }
        }
    }

    @Test func aNewTaskLandsOnItsDay() {
        let planner = sample()
        let before = planner.items.count
        let day = planner.today.adding(days: 2).description
        planner.applyProposal(.createTask(title: "Call mum", date: day, steps: [.priority("high")]))
        #expect(planner.items.count == before + 1)
        let made = planner.items.first { $0.title == "Call mum" }
        #expect(made?.startDate == day)
        #expect(made?.priority == "high")
    }

    @Test func focusStartsAConversationAboutTheItem() {
        let thread = AskThread()
        let first = thread.conversationId
        let id = UUID()
        thread.focus(on: id, title: "Dentist")
        #expect(thread.focusItem == id)
        #expect(thread.focusTitle == "Dentist")
        #expect(thread.conversationId != first)
        let second = thread.conversationId
        thread.focus(on: id, title: "Dentist")
        #expect(thread.conversationId == second)
    }
}
