import Foundation

// Port of lib/ai-openers.ts's `buildChatOpeners`: the suggestions over Ask's
// box on a blank chat. The words, the order and the hour the day turns are the
// web's. "Help me start…" (a prefill) is not ported: the phone's blank chat is
// the web's Ask home, which has two suggestions and no prefill.

/// Something to say instead of a blank box: the chip's words, and what is sent.
public struct ChatOpener: Identifiable, Equatable, Sendable {
    public var id: String
    public var label: String
    public var prompt: String
}

public enum AskOpeners {
    /// lib/ai-openers.ts `HOME_OPENERS`.
    public static let home = 2
    /// lib/ai-openers.ts `EVENING_FROM_MIN`: from 16:00 the offers turn to tomorrow.
    public static let eveningFrom = 16 * 60
    /// lib/ai-openers.ts `BUSY_DAY_THRESHOLD`.
    public static let busyDay = 6

    /// lib/ai-openers.ts `openToday`: the open loops that land on `today`. A
    /// type with no date lands by its repeat; a dated one on its day, or on its
    /// series' day from its start on.
    static func openToday(_ items: [Item], today: DayString, inactiveIds: Set<UUID>) -> [Item] {
        let day = today.description
        return items.filter { item in
            if inactiveIds.contains(item.id) { return false }
            if let parent = item.parentItemId, !parent.isEmpty { return false }
            guard isOpenLoopOn(item, on: today) else { return false }
            let repeats = isRecurring(item.rule)
            if !caps(item.typeName).dateAnchored {
                return repeats && shouldShowOnDate(item.rule, on: today)
            }
            guard let startDate = item.startDate, !startDate.isEmpty else { return false }
            let start = toDateOnly(startDate)
            if repeats {
                return start <= day && (start == day || shouldShowOnDate(item.rule, on: today))
            }
            return start == day
        }
    }

    /// lib/ai-openers.ts `buildChatOpeners`: the first `max` that apply at
    /// `minutes` past midnight in the user's zone.
    public static func build(items: [Item], today: DayString, inactiveIds: Set<UUID>, minutes: Int,
                             max: Int = home) -> [ChatOpener] {
        var openers: [ChatOpener] = []
        let evening = minutes >= eveningFrom
        if evening {
            openers.append(planTomorrow)
        } else {
            let open = openToday(items, today: today, inactiveIds: inactiveIds).count
            openers.append(open >= busyDay ? triage : plan)
        }
        if !selectOverdue(items, today: today.description, inactiveIds: inactiveIds).isEmpty {
            openers.append(letGo)
        }
        if evening { openers.append(review) }
        openers.append(reflect)
        return Array(openers.prefix(Swift.max(0, max)))
    }

    static let triage = ChatOpener(
        id: "triage", label: "Today's a lot. What matters?",
        prompt: "Today has more on it than I'll get through. Help me work out what actually matters today and what can move.")
    static let plan = ChatOpener(
        id: "plan", label: "Plan my day",
        prompt: "Help me put together a realistic plan for today, small enough that I'll actually do it.")
    static let planTomorrow = ChatOpener(
        id: "plan-tomorrow", label: "Plan tomorrow",
        prompt: "Help me set up tomorrow: a realistic plan I'll actually want to start.")
    static let letGo = ChatOpener(
        id: "let-go", label: "What's been sitting?",
        prompt: "Some things have been sitting for a while. Which of them still matter, and which can I let go of?")
    static let review = ChatOpener(
        id: "review", label: "Review today",
        prompt: "Let's look back at today together: what got done, and what I want to carry into tomorrow.")
    static let reflect = ChatOpener(
        id: "reflect", label: "How's this week going?",
        prompt: "How's this week going? Give me an honest read. I'd rather hear it straight than be cheered on.")
}
