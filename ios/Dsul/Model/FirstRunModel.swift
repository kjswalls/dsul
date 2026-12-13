import DsulCore
import Foundation

// The planner's side of the first run (mobile overhaul phase 6, mock #d-r16):
// whether the F2 tour is due and its end, the one-time hints (when one is
// due, and its write), and Today's day done. The rules are DsulCore's
// (FirstRun.swift, DayDone.swift); RootView, the tour and Today draw them.

extension SamplePlanner {
    /// Is the F2 tour due? Signed in, after the first read, while the account
    /// says not yet (the web's own flag) and that first read held no items
    /// (`freshAtFirstRead`: a new account, not one that has only ever used
    /// the iPhone); never again once it ended here.
    var tourDue: Bool {
        if samplePreview { return !tourEndedHere }
        return FirstRun.tourDue(settings, isLive: isLive, hasLoaded: hasLoaded, endedHere: tourEndedHere,
                                freshAccount: freshAtFirstRead == true)
    }

    /// The tour's last card or Skip: done on this planner at once, and on the
    /// account through POST /api/app/settings (onboarding_completed, the
    /// web's flag, so the web's tour never shows either). A write that fails
    /// is not retried and the tour stays away for this planner; the next
    /// launch asks the account again.
    func endTour() {
        tourEndedHere = true
        sendFirstRun(.onboardingCompleted)
    }

    /// The hint to show now, given what Today shows (`PhoneHint.due`).
    func dueHint(_ scene: PhoneHint.Scene) -> PhoneHint? {
        let dismissed: [String]? = samplePreview ? [] : settings.dismissedNudges
        return PhoneHint.due(dismissed: dismissed, shown: hintsShown, tourDone: !tourDue, scene: scene)
    }

    /// What the hints read off today: the hint the last add called for
    /// (`addedHint`), and its open rows, which on List and Buckets each swipe.
    func hintScene(swipes: Bool) -> PhoneHint.Scene {
        let open = swipes
            ? dayItems(on: today).filter { !isDone($0, on: today) && !isSkipped($0, on: today) }.count
            : 0
        return PhoneHint.Scene(added: addedHint, swipeableRows: open)
    }

    /// An add has landed (`capture`, `captureToToday`): the hint it calls for
    /// (`PhoneHint.forCreated`) waits until Today can show it.
    func noteAdded(date: String?, recurring: Bool = false) {
        guard let hint = PhoneHint.forCreated(date: date, recurring: recurring, today: today.description) else { return }
        addedHint = hint
    }

    /// A hint has shown: spent here at once, and joined to the account's
    /// dismissed set (dismissed_nudges, appended on the server), so neither
    /// this phone, another one nor the phone web shows it again.
    func markHintShown(_ hint: PhoneHint) {
        if addedHint == hint { addedHint = nil }
        guard hintsShown.insert(hint.id).inserted else { return }
        sendFirstRun(.dismissNudge(hint.id))
    }

    /// The tour's and the hints' writes: optimistic, never put back, never
    /// worded on the Settings page (nothing there changed). Sent only when
    /// the server lists the key; the sample keeps them in memory.
    private func sendFirstRun(_ change: SettingChange) {
        applyLocally(change)
        guard isLive, settingsWrites?.contains(change.key) == true, let sync else { return }
        Task { _ = await sync.saveSettings(change.body) }
    }

    /// The sample's walk-through: the tour from its first card, then the
    /// hints as Today earns them. Sample only.
    func previewFirstRun() {
        guard !isLive else { return }
        samplePreview = true
        tourEndedHere = false
        hintsShown = []
        addedHint = nil
    }

    // MARK: Day done

    /// Today's day done (lib/day-done.ts): how many things today was once
    /// nothing on it is still open and at least one was done, and how many
    /// wait on tomorrow so far. Nil while anything on today is open, on a day
    /// of only skips, and before the first read.
    var dayDone: (done: Int, tomorrow: Int)? {
        guard hasLoaded,
              let done = dayDoneCount(items, on: today, timeZone: timeZoneID, routines: routines,
                                      seasons: seasons, away: awayPeriods)
        else { return nil }
        let next = today.adding(days: 1)
        let tomorrow = dayItems(on: next).filter { !isDone($0, on: next) && !isSkipped($0, on: next) }.count
        return (done, tomorrow)
    }
}
