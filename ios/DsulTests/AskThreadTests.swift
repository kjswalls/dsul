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
        // (R3) A new habit applies on the phone now: ticked like the rest.
        let habit = try #require(card.rows.last)
        #expect(habit.canApply)
        #expect(card.kept.contains(habit.index))
    }

    @Test func undoTakesTheWholeCardBack() throws {
        let planner = sample()
        let thread = AskThread()
        let before = planner.items
        thread.send("Make today lighter", planner: planner)
        let reply = thread.messages[1]
        let card = try #require(reply.card)
        thread.applyCard(in: reply.id, planner: planner)
        let toast = try #require(thread.cardUndo)
        #expect(toast.line == CardUndoCopy.line(card.rows.filter(\.canApply).count))
        #expect(planner.items.contains { $0.title == "Stretch" && $0.isHabit })
        thread.undoCard(toast, planner: planner)
        #expect(thread.cardUndo == nil)
        #expect(thread.messages[1].card?.state == .undone)
        #expect(!planner.items.contains { $0.title == "Stretch" })
        for item in before {
            #expect(planner.item(item.id)?.startDate == item.startDate)
        }
    }

    @Test func aCardWithADeleteOffersNoUndo() throws {
        let planner = sample()
        let thread = AskThread()
        thread.send("Make today lighter", planner: planner)
        let reply = thread.messages[1]
        _ = try #require(reply.card)
        let target = try #require(planner.items.first { !$0.isHabit && $0.parentItemId == nil })
        // A delete can't be put back, so the pill never shows.
        let applied = planner.applyProposal(.item(target.id, [.delete]))
        #expect(cardUndoSteps(applied) == nil)
    }

    @Test func aSavedThreadOpensAndContinues() {
        let stored = [
            StoredChatMessage(id: UUID(), role: "user", content: "What's on?", imageCount: 1),
            StoredChatMessage(id: UUID(), role: "assistant", content: "", status: "error", errorCode: "quota"),
        ]
        let messages = AskThread.messages(from: stored)
        #expect(messages[0].role == .user && messages[0].imageCount == 1)
        #expect(messages[1].status == .failed && messages[1].errorCode == "quota")
        let thread = AskThread()
        let id = UUID()
        thread.open(ConversationSummary(id: id, title: "Plan", lastMessageAt: "2026-12-14T08:00:00Z"), title: nil,
                    api: nil)
        #expect(thread.conversationId == id)
        #expect(thread.focusItem == nil)
    }

    @Test func picturesGoWithTheNextQuestionOnly() {
        let planner = sample()
        let thread = AskThread()
        thread.attach(Data([0xFF, 0xD8, 0xFF]))
        thread.attach(Data([0xFF, 0xD8, 0xFF]))
        #expect(thread.attachments.count == 2)
        thread.removeAttachment(thread.attachments[0].id)
        thread.send("What is this?", planner: planner)
        #expect(thread.attachments.isEmpty)
        #expect(thread.messages[0].imageCount == 1)
        #expect(thread.messages[0].pictures.count == 1)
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
