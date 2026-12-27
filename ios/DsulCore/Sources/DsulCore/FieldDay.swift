import Foundation

// Port of lib/field-day.ts: the word the phone field and its chip say for the
// day an add lands on, which is the day the planner is showing (Kirby
// 2026-12-27). Today, Tomorrow or Yesterday; a weekday within six days of
// today either way; otherwise "Jan 5".

private let fieldWeekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

/// lib/field-day.ts `fieldDayWord`.
public func fieldDayWord(_ day: DayString, today: DayString) -> String {
    if day == today { return "Today" }
    if day == today.adding(days: 1) { return "Tomorrow" }
    if day == today.adding(days: -1) { return "Yesterday" }
    for n in 2...6 where day == today.adding(days: n) || day == today.adding(days: -n) {
        return fieldWeekdays[day.weekday]
    }
    return "\(monthLabels[day.month - 1]) \(day.day)"
}
