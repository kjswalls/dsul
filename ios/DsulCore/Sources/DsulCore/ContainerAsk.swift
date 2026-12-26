import Foundation

// lib/container-asks.ts, the project arm of `CONTAINER_ASKS.ask.text` over
// `containerAskSubject('project', …)`: the words Ask's + menu writes into the
// field for a project (A2, Kirby 2026-12-26). The project goes in as words,
// as on the web, so nothing new reaches the AI's context.

/// lib/container-asks.ts `MAX_NAMED_MEMBERS`.
public let maxNamedMembers = 8

/// The open, top-level titles filed under the project (`containerAskSubject`):
/// by id, or by folded name when an item has no id; never a step; a one-off
/// finished or cancelled holds nothing left to plan, while a habit or a
/// repeating item never finishes as a whole.
public func projectAskMembers(_ items: [Item], projectId: String, name: String) -> [String] {
    items.filter { i in
        let filed = i.projectId == projectId
            || ((i.projectId ?? "").isEmpty && !(i.project ?? "").isEmpty
                && jsLowercased(i.project ?? "") == jsLowercased(name))
        guard filed, (i.parentItemId ?? "").isEmpty else { return false }
        let repeating = isRecurring(RepeatRule(frequency: i.repeatFrequency, days: i.repeatDays,
                                               monthDay: i.repeatMonthDay))
        let open = i.isHabit || repeating
            || (i.status != caps(i.typeName).doneStatus && i.status != "cancelled")
        return open && !i.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
    .map { $0.title.trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// `CONTAINER_ASKS.ask.text` for a project: “About my “Work” project. It has
/// A, B and C. ”, ending in a space for the question.
public func projectAskText(name: String, members: [String]) -> String {
    let named = "\u{201C}\(name.trimmingCharacters(in: .whitespacesAndNewlines))\u{201D} project"
    let holding: String
    if members.isEmpty {
        holding = "It's empty so far."
    } else {
        let shown = Array(members.prefix(maxNamedMembers))
        let rest = members.count - shown.count
        let list: String
        if rest > 0 {
            list = "\(shown.joined(separator: ", ")) and \(rest) more"
        } else if shown.count == 1 {
            list = shown[0]
        } else {
            list = "\(shown.dropLast().joined(separator: ", ")) and \(shown[shown.count - 1])"
        }
        holding = "It has \(list)."
    }
    return "About my \(named). \(holding) "
}
