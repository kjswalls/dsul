// Port of lib/phone-moves.ts `itemPlace` and of the item page's share of
// lib/item-asks.ts: which of the page's moves an item is already in, and what
// its field offers to ask first (Kirby's F3 and N1, 2026-12-30).

import Foundation

/// Where an item page's foot says the item is now: the key whose place it is in.
public enum ItemPlace: Hashable, Sendable {
    case braindump, tomorrow, pick
}

/// lib/phone-moves.ts `itemPlace`: Braindump with no day, Tomorrow, or Pick a
/// day for any later one. Nil for today, an overdue one, and anything that
/// lives in no one place (a habit, a series, a subtask).
public func itemPlace(_ item: Item, today: DayString) -> ItemPlace? {
    if item.isHabit || isRecurring(item.rule) { return nil }
    if let parent = item.parentItemId, !parent.isEmpty { return nil }
    guard let day = item.startDate, !day.isEmpty else { return .braindump }
    let start = toDateOnly(day)
    if start <= today.description { return nil }
    return start == today.adding(days: 1).description ? .tomorrow : .pick
}

/// One thing to ask first, over the item page's field.
public struct ItemPageAsk: Hashable, Sendable, Identifiable {
    public enum ID: Hashable, Sendable { case breakdown, start, keep }
    public let id: ID
    public let label: String
    /// Sent into the item's conversation as the user's own words.
    public let prompt: String

    public init(id: ID, label: String, prompt: String) {
        self.id = id
        self.label = label
        self.prompt = prompt
    }
}

/// lib/item-asks.ts, the asks an item's own page answers, in its order and its
/// words. Two ways it differs from the web: the breakdown is a question whose
/// answer carries a change card, since the phone has no drafted rows, so it
/// is offered only where the answerer makes cards (`makesCards`); and "Find a
/// time", whose plan lives on Ask, is left out (the web's page leaves it out too).
/// `setAside`: paused, or off season, today.
public func itemPageAsks(_ item: Item, today: DayString, setAside: Bool, makesCards: Bool) -> [ItemPageAsk] {
    let config = caps(item.typeName)
    let repeats = item.isHabit || isRecurring(item.rule)
    let finished = !repeats && (item.status == config.doneStatus || item.status == "cancelled")
    let subtask = item.parentItemId.map { !$0.isEmpty } ?? false
    var asks: [ItemPageAsk] = []
    if makesCards && config.subtasks && !config.subtasksPerDay && !subtask && !finished {
        asks.append(ItemPageAsk(id: .breakdown, label: "Break this down into steps",
                                prompt: "Break this down into a few small steps, and offer to add them as its subtasks."))
    }
    if config.streakCounter {
        asks.append(ItemPageAsk(
            id: .keep, label: "Make this easier to do consistently",
            prompt: "Help me make this easier to do consistently. Could it be smaller, or tied to something I already do?"))
    } else if !finished {
        let sitting = !selectOverdue([item], today: today.description, inactiveIds: setAside ? [item.id] : []).isEmpty
        asks.append(sitting
            ? ItemPageAsk(id: .start, label: "Help me get unstuck",
                          prompt: "I'd like to get this moving. Help me figure out what's in the way, and one small step I could take now.")
            : ItemPageAsk(id: .start, label: "Help me start",
                          prompt: "Help me get started on this. What's the smallest first step I could take?"))
    }
    return asks
}
