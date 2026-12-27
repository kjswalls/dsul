import Foundation
import Testing
@testable import DsulCore

/// The Settings page's writes (lib/app-api.ts SETTINGS_WRITES): one key a
/// body, named as the route names it, and the optimistic step sets the
/// field the planner read gives back.
@Suite struct SettingsWriteTests {
    private func json(_ body: SettingsWriteBody) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return String(decoding: try encoder.encode(body), as: UTF8.self)
    }

    @Test func eachChangeSendsOnlyItsOwnKey() throws {
        #expect(try json(SettingChange.reminders(true).body) == #"{"remindersEnabled":true}"#)
        #expect(try json(SettingChange.lastCall(false).body) == #"{"lastCallEnabled":false}"#)
        #expect(try json(SettingChange.lastCallTime("21:05").body) == #"{"lastCallTime":"21:05"}"#)
        #expect(try json(SettingChange.leftovers(false).body) == #"{"leftoversOnToday":false}"#)
        #expect(try json(SettingChange.weekStartDay(.monday).body) == #"{"weekStartDay":"monday"}"#)
        #expect(try json(SettingChange.timeFormat(.twentyFourHour).body) == #"{"timeFormat":"24h"}"#)
        #expect(try json(SettingChange.onboardingCompleted.body) == #"{"onboardingCompleted":true}"#)
        #expect(try json(SettingChange.dismissNudge("phone.hint.tick").body) == #"{"dismissNudges":["phone.hint.tick"]}"#)
    }

    @Test func theTourAndAHintStickAndAreNeverPutBack() {
        var settings = PlannerSettings(onboardingCompleted: false, dismissedNudges: ["streaks-on"])
        let before = settings
        SettingChange.onboardingCompleted.apply(to: &settings)
        SettingChange.dismissNudge("phone.hint.tick").apply(to: &settings)
        SettingChange.dismissNudge("phone.hint.tick").apply(to: &settings)
        #expect(settings.onboardingCompleted == true)
        #expect(settings.dismissedNudges == ["streaks-on", "phone.hint.tick"])
        SettingChange.onboardingCompleted.revert(&settings, to: before)
        SettingChange.dismissNudge("phone.hint.tick").revert(&settings, to: before)
        #expect(settings.onboardingCompleted == true)
        #expect(settings.dismissedNudges == ["streaks-on", "phone.hint.tick"])
    }

    @Test func anUnreadSetStaysUnread() {
        var settings = PlannerSettings(dismissedNudges: nil)
        SettingChange.dismissNudge("phone.hint.tick").apply(to: &settings)
        #expect(settings.dismissedNudges == nil)
    }

    @Test func theKeysAreTheRoutesList() {
        let keys = [SettingChange.reminders(true), .lastCall(true), .lastCallTime("09:00"), .leftovers(true),
                    .weekStartDay(.monday), .timeFormat(.twelveHour), .onboardingCompleted, .dismissNudge("phone.hint.tick")].map(\.key)
        #expect(keys == ["remindersEnabled", "lastCallEnabled", "lastCallTime", "leftoversOnToday",
                         "weekStartDay", "timeFormat", "onboardingCompleted", "dismissNudges"])
    }

    @Test func theOptimisticStepSetsThePayloadsField() {
        var settings = PlannerSettings()
        SettingChange.reminders(true).apply(to: &settings)
        SettingChange.lastCall(true).apply(to: &settings)
        SettingChange.lastCallTime("20:30").apply(to: &settings)
        SettingChange.leftovers(false).apply(to: &settings)
        SettingChange.weekStartDay(.saturday).apply(to: &settings)
        SettingChange.timeFormat(.twentyFourHour).apply(to: &settings)
        #expect(settings.weekStartDay == .saturday)
        #expect(settings.timeFormat == .twentyFourHour)
        SettingChange.timeFormat(.twentyFourHour).revert(&settings, to: PlannerSettings())
        #expect(settings.timeFormat == .twelveHour)
        #expect(settings.remindersEnabled == true)
        #expect(settings.lastCallEnabled == true)
        #expect(settings.lastCallTime == "20:30")
        #expect(settings.leftoversOnToday == false)
    }

    @Test func timesAreTwentyFourHourAndPadded() {
        #expect(SettingChange.timeString(hour: 9, minute: 5) == "09:05")
        #expect(SettingChange.timeString(hour: 23, minute: 59) == "23:59")
        #expect(SettingChange.timeString(hour: 30, minute: -2) == "23:00")
    }

    @Test func aRefusalPutsBackOnlyItsOwnSwitch() {
        var before = PlannerSettings()
        before.remindersEnabled = false
        before.leftoversOnToday = true
        var settings = before
        let reminders = SettingChange.reminders(true)
        reminders.apply(to: &settings)
        // Another switch changes while the first is in flight.
        SettingChange.leftovers(false).apply(to: &settings)
        reminders.revert(&settings, to: before)
        #expect(settings.remindersEnabled == false)
        #expect(settings.leftoversOnToday == false)
    }

    @Test func aRefusalLeavesANewerChangeOfTheSameSwitch() {
        var before = PlannerSettings()
        before.remindersEnabled = false
        var settings = before
        let first = SettingChange.reminders(true)
        first.apply(to: &settings)
        let second = SettingChange.reminders(false)
        second.apply(to: &settings)
        first.revert(&settings, to: before)
        #expect(settings.remindersEnabled == false)
        var later = settings
        SettingChange.lastCallTime("21:00").apply(to: &later)
        SettingChange.lastCallTime("22:00").apply(to: &later)
        SettingChange.lastCallTime("21:00").revert(&later, to: settings)
        #expect(later.lastCallTime == "22:00")
    }
}
