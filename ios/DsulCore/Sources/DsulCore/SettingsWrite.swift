import Foundation

// The phone's Settings page switches (mobile overhaul phase 5), as
// POST /api/app/settings takes them: lib/app-api.ts `SETTINGS_WRITES`,
// `SETTINGS_COLUMN` and `SettingsWriteSchema`. Each is the column the web's
// own reminder and morning stores write, so the payload's `PlannerSettings`
// field it sets reads back the same.

/// One switch, with the value it is set to.
public enum SettingChange: Sendable, Hashable {
    /// Habit reminders (habit_reminders_enabled).
    case reminders(Bool)
    /// The last call (habit_last_call_enabled).
    case lastCall(Bool)
    /// The last call's time, 'HH:mm' (habit_last_call_time).
    case lastCallTime(String)
    /// Leftovers on Today (morning_check_enabled).
    case leftovers(Bool)

    /// Its name in `settingsWrites`.
    public var key: String {
        switch self {
        case .reminders: "remindersEnabled"
        case .lastCall: "lastCallEnabled"
        case .lastCallTime: "lastCallTime"
        case .leftovers: "leftoversOnToday"
        }
    }

    /// The optimistic step: what the next read will say.
    public func apply(to settings: inout PlannerSettings) {
        switch self {
        case .reminders(let on): settings.remindersEnabled = on
        case .lastCall(let on): settings.lastCallEnabled = on
        case .lastCallTime(let time): settings.lastCallTime = time
        case .leftovers(let on): settings.leftoversOnToday = on
        }
    }

    /// A refused change's undo: this switch's field back to what `before`
    /// held, and nothing else, so another switch changed meanwhile keeps its
    /// value. Only while the field still holds this change's value: a newer
    /// change of the same switch (or a read that moved it) wins.
    public func revert(_ settings: inout PlannerSettings, to before: PlannerSettings) {
        switch self {
        case .reminders(let on):
            if settings.remindersEnabled == on { settings.remindersEnabled = before.remindersEnabled }
        case .lastCall(let on):
            if settings.lastCallEnabled == on { settings.lastCallEnabled = before.lastCallEnabled }
        case .lastCallTime(let time):
            if settings.lastCallTime == time { settings.lastCallTime = before.lastCallTime }
        case .leftovers(let on):
            if settings.leftoversOnToday == on { settings.leftoversOnToday = before.leftoversOnToday }
        }
    }

    /// The request body: this one key, nothing else.
    public var body: SettingsWriteBody {
        var body = SettingsWriteBody()
        switch self {
        case .reminders(let on): body.remindersEnabled = on
        case .lastCall(let on): body.lastCallEnabled = on
        case .lastCallTime(let time): body.lastCallTime = time
        case .leftovers(let on): body.leftoversOnToday = on
        }
        return body
    }

    /// 'HH:mm', 24-hour, as the route's TimeStrSchema takes it.
    public static func timeString(hour: Int, minute: Int) -> String {
        String(format: "%02d:%02d", max(0, min(23, hour)), max(0, min(59, minute)))
    }
}

/// POST /api/app/settings's body. A key left nil is not sent (the synthesized
/// encoder skips it), and the route refuses an empty body.
public struct SettingsWriteBody: Encodable, Sendable, Hashable {
    public var remindersEnabled: Bool?
    public var lastCallEnabled: Bool?
    public var lastCallTime: String?
    public var leftoversOnToday: Bool?

    public init() {}
}
