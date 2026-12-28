import DsulCore
import Foundation
import Testing
@testable import Dsul

@MainActor
@Suite struct SamplePlannerTests {
    /// A Thursday, so the weekday-only habit shows and the Sun/Wed one doesn't.
    /// The clock is noon UTC that day, so a pause, or a sheet opened from
    /// Search, reads the same day.
    private func makePlanner() -> SamplePlanner {
        SamplePlanner(todayString: "2026-10-01", now: { PlannerJSON.noon })
    }

    private func first(_ planner: SamplePlanner, _ title: String) -> SampleItem {
        planner.items.first { $0.title == title && $0.day != nil || $0.title == title && $0.isHabit }!
    }

    // MARK: The drag spike

    @Test func schedulingMovesAnItemOutOfTheBraindump() {
        let planner = makePlanner()
        let item = planner.braindump[0]
        let before = planner.scheduled.count
        planner.schedule(item.id, startMin: 9 * 60 + 15)
        #expect(!planner.braindump.contains { $0.id == item.id })
        #expect(planner.scheduled.count == before + 1)
        #expect(planner.item(item.id)?.startMin == 555)
        #expect(planner.isScheduled(item.id))
    }

    @Test func schedulingFilesTheItemUnderTheHoursBucket() {
        let planner = makePlanner()
        let item = planner.braindump[0]
        planner.schedule(item.id, startMin: 15 * 60)
        #expect(planner.buckets()[.afternoon]?.contains { $0.id == item.id } == true)
    }

    @Test func reschedulingMovesABlock() {
        let planner = makePlanner()
        let block = planner.scheduled[0]
        let count = planner.scheduled.count
        planner.schedule(block.id, startMin: 600)
        #expect(planner.item(block.id)?.startMin == 600)
        #expect(planner.scheduled.count == count)
    }

    /// The web's `addTask` appends (`order = tasks.length`), and the braindump
    /// is in stored order, so a capture lands at the end.
    @Test func captureAddsToTheEndAndIgnoresBlanks() {
        let planner = makePlanner()
        let count = planner.braindump.count
        planner.capture("  New thought ")
        planner.capture("   ")
        #expect(planner.braindump.count == count + 1)
        #expect(planner.braindump.last?.title == "New thought")
        #expect(planner.braindump.last?.day == nil)
    }

    /// (P2) The + menu's details ride the add: a time under its part of
    /// day, a project, and a repeat that starts on its first day.
    @Test func aTodayAddTakesTheMenusDetails() throws {
        let planner = makePlanner()
        let project = try #require(planner.projectRecords.first)
        let details = AddDetails(startTime: "18:30", projectId: project.id, projectName: project.name,
                                 repeatFrequency: "weekends")
        let id = try #require(planner.capture("Laundry", toToday: true, details: details))
        let item = try #require(planner.item(id))
        // 2026-10-01 is a Thursday: weekends start on Saturday.
        #expect(item.startDate == "2026-10-03")
        #expect(item.repeatFrequency == "weekends")
        #expect(item.startTime == "18:30")
        #expect(item.timeBucket == "evening")
        #expect(item.projectId == project.id)
    }

    /// A braindump add keeps only the project; no details is a plain add.
    @Test func aBraindumpAddKeepsOnlyTheProject() throws {
        let planner = makePlanner()
        let project = try #require(planner.projectRecords.first)
        let details = AddDetails(startTime: "09:00", projectId: project.id, projectName: project.name,
                                 repeatFrequency: "daily")
        let id = try #require(planner.capture("Idea", toToday: false, details: details))
        let item = try #require(planner.item(id))
        #expect(item.startDate == nil)
        #expect(item.startTime == nil)
        #expect(item.repeatFrequency == nil || item.repeatFrequency == "none")
        #expect(item.projectId == project.id)

        let plain = try #require(planner.capture("Plain", toToday: true, details: .none))
        #expect(planner.item(plain)?.startDate == "2026-10-01")
    }

    /// (2026-12-27) The field adds to the day the planner shows, and a
    /// repeat starts from that day.
    @Test func anAddLandsOnTheDayOnScreen() throws {
        let planner = makePlanner()
        let friday = try #require(DayString("2026-10-02"))
        let plain = try #require(planner.capture("Cake", toToday: true, onDay: friday, details: .none))
        #expect(planner.item(plain)?.startDate == "2026-10-02")

        let weekly = AddDetails(repeatFrequency: "weekends")
        let id = try #require(planner.capture("Market", toToday: true, onDay: friday, details: weekly))
        // From Friday 2026-10-02, weekends start on Saturday the 3rd.
        #expect(planner.item(id)?.startDate == "2026-10-03")

        planner.captureToToday("Stamps", on: friday)
        #expect(planner.items.last?.startDate == "2026-10-02")
        #expect(fieldDayWord(friday, today: planner.today) == "Tomorrow")
    }

    @Test func theSampleIsLoadedAndNeverSyncs() {
        let planner = makePlanner()
        #expect(!planner.isLive)
        #expect(planner.hasLoaded)
        #expect(planner.sync == nil)
        #expect(planner.userId == nil)
    }

    @Test func stressFillsTheDayToFortyBlocks() {
        let planner = makePlanner()
        planner.stress()
        #expect(planner.scheduled.count == 40)
        #expect(planner.scheduled.allSatisfy { ($0.startMin ?? -1) >= 0 })
    }

    @Test func stressOnTwoDaysNeverRepeatsAnId() {
        let planner = makePlanner()
        planner.stress()
        planner.shiftDay(by: 1)
        planner.stress()
        #expect(planner.scheduled.count == 40)
        #expect(Set(planner.items.map(\.id)).count == planner.items.count)
    }

    @Test func sampleIdsAreStable() {
        #expect(makePlanner().braindump[0].id == makePlanner().braindump[0].id)
    }

    @Test func dragStateSnapsTheGhost() {
        let drag = ScheduleDrag()
        drag.begin(itemID: nil, durationMin: 60, drawer: .open)
        drag.setContentY(712.5)  // 09:30 at 75pt an hour
        #expect(drag.ghostStartMin == 540)
        drag.reset()
        #expect(drag.ghostStartMin == nil)
        #expect(drag.phase == "idle")
    }

    // MARK: Days

    @Test func habitsShowByTheirRepeatAndTasksOnTheirDay() {
        let planner = makePlanner()
        let titles = Set(planner.dayItems.map(\.title))
        #expect(titles.contains("Meds"))
        #expect(titles.contains("Plan tomorrow"))       // weekdays, and it's Thursday
        #expect(!titles.contains("Water the plants"))   // Sun and Wed
        #expect(titles.contains("Call the dentist"))

        planner.shiftDay(by: -1)                          // Wednesday
        let wednesday = Set(planner.dayItems.map(\.title))
        #expect(wednesday.contains("Water the plants"))
        #expect(!wednesday.contains("Call the dentist"))
        #expect(planner.scheduled.isEmpty)

        planner.goToToday()
        #expect(planner.isOnToday)
        #expect(planner.selectedDayString == "2026-10-01")
    }

    @Test func refreshTodayCarriesASelectionThatWasOnToday() {
        let planner = makePlanner()
        planner.refreshToday(to: planner.today.adding(days: 1))
        #expect(planner.today.description == "2026-10-02")
        #expect(planner.selectedDayString == "2026-10-02")
        #expect(planner.isOnToday)
    }

    @Test func refreshTodayLeavesAPickedDayAlone() {
        let planner = makePlanner()
        planner.shiftDay(by: -3)
        planner.refreshToday(to: planner.today.adding(days: 1))
        #expect(planner.today.description == "2026-10-02")
        #expect(planner.selectedDayString == "2026-09-28")
        #expect(!planner.isOnToday)
    }

    @Test func refreshTodayOnTheSameDayChangesNothing() {
        let planner = makePlanner()
        planner.shiftDay(by: 2)
        planner.refreshToday(to: planner.today)
        #expect(planner.selectedDayString == "2026-10-03")
        #expect(planner.today.description == "2026-10-01")
    }

    @Test func refreshTodayReadsTheDeviceDayFromADate() {
        let planner = makePlanner()
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let noon = calendar.date(from: DateComponents(year: 2026, month: 10, day: 5, hour: 12))!
        planner.refreshToday(now: noon, calendar: calendar)
        #expect(planner.selectedDayString == "2026-10-05")
    }

    // MARK: Sheets

    /// The braindump is a drawer now (mobile overhaul phase 3), not a
    /// sheet: the one slot shows over it, whatever the drawer is doing.
    @Test func oneSheetShowsWhateverTheDrawerIsDoing() {
        let planner = makePlanner()
        planner.activeSheet = .leftovers
        #expect(planner.activeSheet == .leftovers)

        planner.drawer = .open
        planner.activeSheet = .datePicker
        #expect(planner.activeSheet == .datePicker)
        #expect(planner.drawer == .open)
    }

    @Test func anItemSheetIsOneSlotLikeTheOthers() {
        let planner = makePlanner()
        let roadmap = first(planner, "Draft Q4 roadmap")
        planner.open(roadmap.id, day: .selected)
        #expect(planner.activeSheet == .item(roadmap.id, day: .selected))
        #expect(planner.activeSheet?.id == "item-" + roadmap.id.uuidString.lowercased())
        planner.activeSheet = nil

        planner.open(UUID(), day: .selected)   // no such item
        #expect(planner.activeSheet == nil)
    }

    /// Search has no day of its own, so its sheet acts on today, whatever day
    /// Today is showing.
    @Test func searchOpensOnTodayWhateverDayIsSelected() {
        let planner = makePlanner()
        let journal = first(planner, "Journal")
        planner.shiftDay(by: 2)
        planner.open(journal.id, day: .today)
        #expect(planner.activeSheet == .item(journal.id, day: .today))
        #expect(planner.actingDay(.today).description == "2026-10-01")
        #expect(planner.actingDay(.selected).description == "2026-10-03")

        planner.toggle(journal.id, on: planner.actingDay(.today))
        let now = planner.item(journal.id)
        #expect(now?.completedDates.contains("2026-10-01") == true)
        #expect(now?.completedDates.contains("2026-10-03") == false)
        #expect(now?.streak == 4)
    }

    /// Opening from Search brings today up to the planner's clock first; a
    /// row's sheet acts on the day it was drawn on and moves nothing.
    @Test func openingFromSearchReadsTheClock() {
        let nextNoon = PlannerJSON.noon.addingTimeInterval(24 * 60 * 60)
        let planner = SamplePlanner(todayString: "2026-10-01", now: { nextNoon })
        let journal = first(planner, "Journal")

        planner.open(journal.id, day: .selected)
        #expect(planner.today.description == "2026-10-01")

        planner.open(journal.id, day: .today)
        #expect(planner.today.description == "2026-10-02")
        #expect(planner.actingDay(.today).description == "2026-10-02")
    }

    /// The sample sends nothing, but every verb still takes its optimistic
    /// step, as a signed-in one does before the server answers.
    @Test func theSampleTakesEveryVerbWithoutSending() throws {
        let planner = makePlanner()
        #expect(planner.sync == nil)
        #expect(planner.canWrite("skip"))
        #expect(planner.canWrite("move"))
        #expect(planner.canWrite("pause"))
        let today = planner.today

        let journal = first(planner, "Journal")
        #expect(planner.offeredVerbs(for: journal, day: .selected) == [.tick, .skip, .pause, .resetStreak, .delete])
        planner.skip(journal.id, on: today)
        #expect(planner.item(journal.id)?.skippedDates == ["2026-10-01"])
        #expect(planner.item(journal.id)?.status == "skipped")
        planner.unskip(journal.id, on: today)
        #expect(planner.item(journal.id)?.skippedDates.isEmpty == true)

        let groceries = first(planner, "Groceries")
        let target = nextDayOf(groceries, planner.verbContext(for: groceries, day: .selected))
        planner.move(groceries.id, to: target)
        #expect(planner.item(groceries.id)?.startDate == "2026-10-02")
        #expect(!planner.dayItems.contains { $0.id == groceries.id })

        let plan = first(planner, "Plan tomorrow")
        planner.pause(plan.id, until: nil)
        #expect(planner.item(plan.id)?.pausedAt == "2026-10-01T12:00:00.000Z")
        #expect(!planner.dayItems.contains { $0.id == plan.id })
        let paused = try #require(planner.item(plan.id))
        #expect(planner.offeredVerbs(for: paused, day: .selected).contains(.resume))
        planner.resume(plan.id)
        #expect(planner.item(plan.id)?.pausedUntil == "2026-10-01")
        #expect(planner.dayItems.contains { $0.id == plan.id })
    }

    /// The sample's title, notes and Delete take their steps and send
    /// nothing, as its verbs do. Delete takes the roadmap's two subtasks with
    /// it and closes its sheet; a habit goes alone.
    @Test func theSampleTakesEveryEditAndDeleteWithoutSending() throws {
        let planner = makePlanner()
        #expect(planner.sync == nil)
        #expect(planner.canWrite("title"))
        #expect(planner.canWrite("notes"))
        #expect(planner.canWrite("delete"))

        let roadmap = first(planner, "Draft Q4 roadmap")
        #expect(planner.caps(for: roadmap).label == "Task")
        #expect(planner.typeLabel(for: roadmap) == "Task")
        planner.edit(roadmap.id, .title("  Draft the Q4 roadmap "))
        #expect(planner.item(roadmap.id)?.title == "Draft the Q4 roadmap")
        planner.edit(roadmap.id, .notes(nil))
        #expect(planner.item(roadmap.id)?.notes == nil)
        planner.edit(roadmap.id, .notes("Bets first, then numbers"))
        #expect(planner.item(roadmap.id)?.notes == "Bets first, then numbers")

        let children = planner.subtasks(of: roadmap.id).map(\.id)
        #expect(children.count == 2)
        planner.open(roadmap.id, day: .selected)
        planner.deleteItem(roadmap.id)
        #expect(planner.item(roadmap.id) == nil)
        #expect(children.allSatisfy { planner.item($0) == nil })
        #expect(planner.activeSheet == nil)
        #expect(!planner.dayItems.contains { $0.id == roadmap.id })

        let journal = first(planner, "Journal")
        let count = planner.items.count
        planner.deleteItem(journal.id)
        #expect(planner.item(journal.id) == nil)
        #expect(planner.items.count == count - 1)
    }

    /// The sample adds a subtask and resets a streak too, sending nothing: a
    /// subtask under a task that had none (but not under it in turn; a
    /// habit takes one too, as a step), and Meds' 41 days to 0 with the days ticked kept.
    @Test func theSampleAddsASubtaskAndResetsAStreakWithoutSending() throws {
        let planner = makePlanner()
        #expect(planner.sync == nil)
        #expect(planner.canWrite("addSubtask"))
        #expect(planner.canWrite("resetStreak"))

        let dentist = first(planner, "Call the dentist")
        #expect(planner.subtasks(of: dentist.id).isEmpty)
        #expect(planner.canAddSubtask(to: dentist))
        let id = try #require(planner.addSubtask(dentist.id, title: "Ask about the crown"))
        #expect(planner.subtasks(of: dentist.id).map(\.title) == ["Ask about the crown"])
        #expect(!planner.dayItems.contains { $0.id == id })
        let child = try #require(planner.item(id))
        #expect(!planner.canAddSubtask(to: child))
        #expect(planner.addSubtask(id, title: "Bring the X-rays") == nil)

        let meds = first(planner, "Meds")
        #expect(planner.showsStreak(for: meds))
        #expect(planner.canAddSubtask(to: meds))
        #expect(planner.offeredVerbs(for: meds, day: .selected).contains(.resetStreak))
        planner.resetStreak(meds.id)
        let reset = try #require(planner.item(meds.id))
        #expect(reset.streak == 0)
        #expect(reset.completedDates == meds.completedDates)
        #expect(planner.isDone(reset))
        #expect(!planner.offeredVerbs(for: reset, day: .selected).contains(.resetStreak))
    }

    /// (Week and blocks PR 3) The sample knows its goals, so Move to
    /// Braindump is offered from the start, sending nothing: the roadmap goes
    /// off the day and to the top of the braindump (its place in the sample's
    /// order), keeping its length, notes, priority, project and subtasks, and
    /// its sheet stays up. A goal's milestone is never offered it, nor a habit.
    @Test func theSampleMovesATaskToTheBraindumpWithoutSending() throws {
        let planner = makePlanner()
        #expect(planner.sync == nil)
        #expect(planner.canWrite("unschedule"))
        #expect(planner.milestoneIds == Set((51...53).map(SampleData.uuid)))
        let today = planner.today

        let tenK = try #require(planner.item(SampleData.uuid(52)))
        #expect(tenK.title == "Run a 10K")
        #expect(!planner.offeredVerbs(for: tenK, day: .selected).contains(.braindump))
        let meds = first(planner, "Meds")
        #expect(!planner.offeredVerbs(for: meds, day: .selected).contains(.braindump))
        planner.unschedule(meds.id, on: today)
        #expect(planner.item(meds.id) == meds)

        let roadmap = first(planner, "Draft Q4 roadmap")
        #expect(planner.offeredVerbs(for: roadmap, day: .selected)
            == [.tick, .pause, .nextDay, .reschedule, .braindump, .delete])
        let braindump = planner.braindump.count
        planner.open(roadmap.id, day: .selected)
        planner.unschedule(roadmap.id, on: today)
        let moved = try #require(planner.item(roadmap.id))
        #expect(moved.isScheduled == false)
        #expect(moved.startDate == nil)
        #expect(moved.timeBucket == nil)
        #expect(moved.startTime == nil)
        #expect(moved.duration == 120)
        #expect(moved.notes == roadmap.notes)
        #expect(moved.priority == "high")
        #expect(moved.project == "Work")
        #expect(planner.subtasks(of: roadmap.id).count == 2)
        #expect(!planner.dayItems.contains { $0.id == roadmap.id })
        #expect(!planner.scheduled.contains { $0.id == roadmap.id })
        #expect(planner.braindump.count == braindump + 1)
        #expect(planner.braindump.first?.id == roadmap.id)
        #expect(planner.activeSheet == .item(roadmap.id, day: .selected))
        #expect(!planner.offeredVerbs(for: moved, day: .selected).contains(.braindump))

        planner.unschedule(roadmap.id, on: today)
        #expect(planner.item(roadmap.id) == moved)
    }

    /// The sample takes every chip edit too, sending nothing: a priority, a
    /// habit's times a day, and a reminder's time alone, which keeps its cue
    /// words. It knows no Habit reminders switch and stores no zone, and isn't
    /// live, so the Remind sheet shows neither settings line over it.
    @Test func theSampleTakesEveryChipEditWithoutSending() throws {
        let planner = makePlanner()
        #expect(planner.sync == nil)
        #expect(!planner.isLive)
        #expect(planner.settings.remindersEnabled == nil)
        #expect(!planner.hasStoredZone)

        let dentist = first(planner, "Call the dentist")
        #expect(dentist.priority == "medium")
        #expect(planner.canEdit("priority", dentist))
        planner.edit(dentist.id, .priority("low"))
        #expect(planner.item(dentist.id)?.priority == "low")

        let meds = first(planner, "Meds")
        #expect(meds.timesPerDay == nil)
        #expect(planner.canEdit("timesPerDay", meds))
        #expect(!planner.canEdit("priority", meds))
        planner.edit(meds.id, .timesPerDay(3))
        #expect(planner.item(meds.id)?.timesPerDay == 3)

        #expect(planner.canEdit("reminder", meds))
        planner.edit(meds.id, .reminder(time: "07:30", anchor: nil))
        let retimed = try #require(planner.item(meds.id))
        #expect(retimed.reminderTime == "07:30")
        #expect(retimed.reminderAnchor == "I pour my coffee")
    }

    /// The sample takes the date and time chips' writes too, sending
    /// nothing: Call the bank dated today, which files it on Anytime; Draft
    /// Q4 roadmap's time moved to 3:00 pm, which files it in Afternoon; and
    /// Meds' part of day to Evening.
    @Test func theSampleTakesADateAndATimeWithoutSending() throws {
        let planner = makePlanner()
        #expect(planner.sync == nil)

        let bank = try #require(planner.items.first { $0.title == "Call the bank" })
        #expect(bank.startDate == nil)
        #expect(!planner.canEdit("time", bank))
        planner.move(bank.id, to: planner.today.description)
        let dated = try #require(planner.item(bank.id))
        #expect(dated.startDate == "2026-10-01")
        #expect(dated.timeBucket == "anytime")
        #expect(!planner.braindump.contains { $0.id == bank.id })
        #expect(planner.buckets()[.anytime]?.contains { $0.id == bank.id } == true)
        #expect(planner.canEdit("time", dated))

        let roadmap = first(planner, "Draft Q4 roadmap")
        #expect(roadmap.timeBucket == "morning")
        #expect(roadmap.startTime == "09:00")
        planner.edit(roadmap.id, .time(bucket: nil, startTime: .set("15:00"), duration: nil))
        let afternoon = try #require(planner.item(roadmap.id))
        #expect(afternoon.timeBucket == "afternoon")
        #expect(afternoon.startTime == "15:00")
        #expect(afternoon.duration == 120)
        #expect(planner.buckets()[.afternoon]?.contains { $0.id == roadmap.id } == true)

        let meds = first(planner, "Meds")
        #expect(meds.timeBucket == "morning")
        planner.edit(meds.id, .time(bucket: .set("evening"), startTime: nil, duration: nil))
        let evening = try #require(planner.item(meds.id))
        #expect(evening.timeBucket == "evening")
        #expect(evening.startTime == nil)
        #expect(planner.buckets()[.evening]?.contains { $0.id == meds.id } == true)
    }

    /// The sample takes the Repeat chip's writes too, sending nothing:
    /// Groceries made Weekdays, which keeps it on Thursday; Water the plants
    /// given Friday beside its Sunday and Wednesday; Pay rent moved to the
    /// 31st; and Call the bank made Daily, which leaves it undated in the
    /// braindump, as the web's panel does.
    @Test func theSampleTakesARepeatWithoutSending() throws {
        let planner = makePlanner()
        #expect(planner.sync == nil)

        let groceries = first(planner, "Groceries")
        #expect(groceries.repeatFrequency == nil)
        #expect(planner.canEdit("repeat", groceries))
        planner.edit(groceries.id, .repeats(frequency: "weekdays", days: nil, monthDay: nil))
        #expect(planner.item(groceries.id)?.repeatFrequency == "weekdays")
        #expect(planner.dayItems.contains { $0.id == groceries.id })

        let plants = first(planner, "Water the plants")
        #expect(plants.repeatDays == [0, 3])
        planner.edit(plants.id, .repeats(frequency: "custom", days: [0, 3, 5], monthDay: nil))
        let watered = try #require(planner.item(plants.id))
        #expect(watered.repeatDays == [0, 3, 5])
        #expect(cadenceLabel(watered) == "Sun, Wed, Fri")
        #expect(watered.streak == plants.streak)

        let rent = try #require(planner.item(SampleData.uuid(50)))
        planner.edit(rent.id, .repeats(frequency: "monthly", days: nil, monthDay: 31))
        let paid = try #require(planner.item(rent.id))
        #expect(paid.repeatMonthDay == 31)
        #expect(paid.startDate == nil)
        #expect(planner.braindump.last?.id == rent.id)

        let bank = try #require(planner.items.first { $0.title == "Call the bank" })
        #expect(bank.repeatFrequency == nil)
        planner.edit(bank.id, .repeats(frequency: "daily", days: nil, monthDay: nil))
        let daily = try #require(planner.item(bank.id))
        #expect(daily.repeatFrequency == "daily")
        #expect(daily.startDate == nil)
        #expect(planner.braindump.contains { $0.id == bank.id })
        #expect(!planner.dayItems.contains { $0.id == bank.id })
        #expect(planner.sync == nil)
    }

    /// The sample takes the project chip's write too, sending nothing: every
    /// row filed under a project carries its id, as a payload's row does, so
    /// Groceries (Home) moved to Work reads Work's name and id. Standup is
    /// filed "work" with no link, which the List layout already reads as
    /// Work; picking Work relinks it under Work's own name, and it stays in
    /// Work's section.
    @Test func theSampleTakesAProjectWithoutSending() throws {
        let planner = makePlanner()
        #expect(planner.sync == nil)
        #expect(first(planner, "Draft Q4 roadmap").projectId == "sample-work")

        let groceries = first(planner, "Groceries")
        #expect(groceries.project == "Home")
        #expect(groceries.projectId == "sample-home")
        #expect(planner.canEdit("project", groceries))
        planner.edit(groceries.id, .project(id: "sample-work", name: "Work"))
        let filed = try #require(planner.item(groceries.id))
        #expect(filed.project == "Work")
        #expect(filed.projectId == "sample-work")

        let standup = first(planner, "Standup")
        #expect(standup.project == "work")
        #expect(standup.projectId == nil)
        planner.edit(standup.id, .project(id: "sample-work", name: "Work"))
        let relinked = try #require(planner.item(standup.id))
        #expect(relinked.project == "Work")
        #expect(relinked.projectId == "sample-work")
        let work = try #require(planner.listSections(.all).first { $0.title == "Work" })
        #expect(work.items.contains { $0.id == standup.id })
        #expect(planner.sync == nil)
    }

    /// The sample has a second routine, Wind down, empty, after Morning
    /// routine, and one season, Autumn, holding Journal. Autumn follows no
    /// dates, so it hides nothing, and an empty routine forms no List group:
    /// the day, the boards and the sections read as they did without them.
    @Test func theSampleHasASeasonAndASecondRoutine() {
        let planner = makePlanner()
        #expect(planner.routines.map(\.name) == ["Morning routine", "Wind down"])
        #expect(planner.routines.last?.itemIds.isEmpty == true)
        #expect(planner.seasons.map(\.name) == ["Autumn"])
        let journal = first(planner, "Journal")
        #expect(planner.seasons.first?.itemIds == [journal.id])
        #expect(planner.seasonNames(for: journal.id) == ["Autumn"])
        #expect(planner.routineNames(for: journal.id) == ["Morning routine"])
        #expect(planner.dayItems.contains { $0.id == journal.id })
        #expect(!planner.listSections(.all).contains { $0.title == "Wind down" })
    }

    /// The sample takes the routine and season toggles too, sending nothing:
    /// Groceries into Wind down and out again, and Journal out of Autumn.
    @Test func theSampleTogglesAMembershipWithoutSending() throws {
        let planner = makePlanner()
        #expect(planner.sync == nil)
        let windDown = try #require(planner.routines.first { $0.name == "Wind down" })
        let autumn = try #require(planner.seasons.first)

        let groceries = first(planner, "Groceries")
        #expect(planner.canEdit("collect", groceries))
        planner.collect(groceries.id, kind: .routine, containerId: windDown.id, member: true)
        #expect(planner.routineNames(for: groceries.id) == ["Wind down"])
        #expect(planner.listSections(.all).contains { $0.title == "Wind down" && $0.kind == .routine })
        planner.collect(groceries.id, kind: .routine, containerId: windDown.id, member: false)
        #expect(planner.routineNames(for: groceries.id).isEmpty)
        #expect(planner.routines.first { $0.id == windDown.id }?.itemIds.isEmpty == true)

        let journal = first(planner, "Journal")
        planner.collect(journal.id, kind: .season, containerId: autumn.id, member: false)
        #expect(planner.seasonNames(for: journal.id).isEmpty)
        #expect(planner.seasons.first?.itemIds.isEmpty == true)
        #expect(planner.sync == nil)
    }

    @Test func nextWeekStartsOnTheUsersWeekStart() {
        let planner = makePlanner()
        // Thursday 2026-10-01; the sample's week starts on Sunday (the default).
        #expect(planner.nextWeekStart.description == "2026-10-04")
    }

    // MARK: The sample's details

    @Test func theSampleCarriesWhatTheSheetShows() {
        let planner = makePlanner()
        let roadmap = first(planner, "Draft Q4 roadmap")
        #expect(roadmap.notes?.isEmpty == false)
        #expect(roadmap.priority == "high")
        let meds = first(planner, "Meds")
        #expect(meds.reminderTime == "08:00")
        #expect(meds.reminderAnchor == "I pour my coffee")
        #expect(planner.routineNames(for: meds.id) == ["Morning routine"])
        #expect(planner.seasonNames(for: meds.id).isEmpty)

        let subtasks = planner.subtasks(of: roadmap.id)
        #expect(subtasks.map(\.title) == ["Pull the September numbers", "Write the three bets"])
        #expect(subtasks.allSatisfy { $0.isSubtask })
        #expect(!roadmap.isSubtask)
        // Only in their parent's sheet: never on a day or in the braindump.
        let ids = Set(subtasks.map(\.id))
        #expect(!planner.dayItems.contains { ids.contains($0.id) })
        #expect(!planner.braindump.contains { ids.contains($0.id) })
        #expect(subtasks.allSatisfy { planner.offeredVerbs(for: $0, day: .selected) == [.tick, .delete] })
    }

    /// Pay rent, made last so no other id moves: a task repeating monthly
    /// on the 1st with no day, the braindump's last row, and on no day, not
    /// even the 1st it repeats on (the sample's Thursday is October 1), since
    /// an undated task never shows on one.
    @Test func payRentRepeatsMonthlyAndWaitsInTheBraindump() throws {
        let planner = makePlanner()
        let rent = try #require(planner.item(SampleData.uuid(50)))
        #expect(rent.title == "Pay rent")
        #expect(rent.type == "task")
        #expect(rent.repeatFrequency == "monthly")
        #expect(rent.repeatMonthDay == 1)
        #expect(rent.startDate == nil)
        #expect(rent.timeBucket == nil)
        #expect(rent.isScheduled == false)
        #expect(planner.braindump.last?.id == rent.id)
        #expect(cadenceLabel(rent) == "Monthly \u{00B7} 1")
        #expect(!planner.scheduled.contains { $0.id == rent.id })
        #expect(!planner.dayItems.contains { $0.id == rent.id })
    }

    // MARK: Completion

    @Test func tickingATaskFlipsItsFlag() {
        let planner = makePlanner()
        let task = first(planner, "Groceries")
        #expect(!planner.isDone(task))
        planner.toggle(task.id)
        #expect(planner.isDone(planner.item(task.id)!))
        planner.toggle(task.id)
        #expect(!planner.isDone(planner.item(task.id)!))
    }

    @Test func tickingAHabitMovesItsStreakByOne() {
        let planner = makePlanner()
        let journal = first(planner, "Journal")
        #expect(!planner.isDone(journal))
        #expect(journal.streak == 3)

        planner.toggle(journal.id)
        var now = planner.item(journal.id)!
        #expect(planner.isDone(now))
        #expect(now.streak == 4)
        #expect(now.completedDates.contains("2026-10-01"))

        planner.toggle(journal.id)
        now = planner.item(journal.id)!
        #expect(!planner.isDone(now))
        #expect(now.streak == 3)
        #expect(!now.completedDates.contains("2026-10-01"))
    }

    @Test func aHabitIsDonePerDate() {
        let planner = makePlanner()
        let meds = first(planner, "Meds")
        #expect(planner.isDone(meds))        // done today
        planner.shiftDay(by: 5)
        #expect(!planner.isDone(meds))       // not on a later day
    }

    // MARK: List layout

    @Test func chipsCountTheDay() {
        let planner = makePlanner()
        let all = planner.count(.all)
        #expect(all == planner.count(.tasks) + planner.count(.habits))
        #expect(planner.count(.habits) == 4)  // three routine habits and Plan tomorrow
        #expect(planner.count(.project("Work")) == 4)
        #expect(planner.dayProjects.first == "Work")
    }

    @Test func listSectionsPutTheRoutineFirstWithDoneOverTotal() {
        let planner = makePlanner()
        let sections = planner.listSections(.all)
        let routine = sections[0]
        #expect(routine.kind == .routine)
        #expect(routine.title == "Morning routine")
        #expect(routine.items.map(\.title) == ["Meds", "Stretch 10 min", "Journal"])
        #expect(routine.doneCount == 2)
        #expect(sections[1].title == "Work")
        // Timed rows lead, then untimed by order.
        #expect(sections[1].items.map(\.title) == ["Draft Q4 roadmap", "Standup", "Reply to Avery about pricing",
                                                   "Review design PR"])
        #expect(sections.last?.kind == .loose)
        // Every day item lands in exactly one section.
        #expect(sections.reduce(0) { $0 + $1.items.count } == planner.count(.all))
    }

    /// Display (DisplaySheet.swift): its filters reach every layout through
    /// the day's rows; its grouping, order and fold shape the List.
    @Test func displayNarrowsGroupsAndFoldsTheList() {
        let planner = makePlanner()
        let all = planner.count(.all)
        planner.display.type = .habits
        #expect(planner.count(.all) == planner.count(.habits))
        #expect(planner.listSections(.all).allSatisfy { $0.items.allSatisfy(\.isHabit) })
        planner.display.type = .all
        #expect(planner.count(.all) == all)

        planner.display.foldRoutines = false
        #expect(!planner.listSections(.all).contains { $0.kind == .routine })
        planner.display.group = .ungrouped
        let one = planner.listSections(.all)
        #expect(one.count == 1 && one[0].title.isEmpty && one[0].items.count == all)

        planner.display.group = .type
        #expect(planner.listSections(.all).map(\.title) == ["Habits", "Tasks"])
        planner.display.sort = .title
        let tasks = planner.listSections(.all)[1].items.map(\.title)
        #expect(tasks == tasks.sorted { $0.compare($1, options: [.caseInsensitive, .numeric, .diacriticInsensitive]) == .orderedAscending })
    }

    /// Show paused off hides the day's Paused line.
    @Test func displayShowPausedHidesThePausedLine() {
        let planner = makePlanner()
        planner.display.showPaused = false
        #expect(planner.dayShelf(skipped: [], on: planner.selectedDay).paused.isEmpty)
    }

    @Test func filteringNarrowsTheSections() {
        let planner = makePlanner()
        #expect(planner.listSections(.habits).allSatisfy { $0.items.allSatisfy(\.isHabit) })
        let home = planner.listSections(.project("Home"))
        #expect(home.map(\.title) == ["Home"])
        #expect(planner.listSections(.tasks).allSatisfy { $0.kind != .routine })
    }

    // MARK: Buckets layout

    @Test func bucketsMatchTheBoards() {
        let planner = makePlanner()
        let buckets = planner.buckets()
        let morning = buckets[.morning]?.map(\.title) ?? []
        #expect(Array(morning.prefix(3)) == ["Meds", "Stretch 10 min", "Journal"])
        #expect(morning.contains("Draft Q4 roadmap"))
        #expect(buckets[.afternoon]?.contains { $0.title == "Call the dentist" } == true)
        #expect(buckets[.anytime]?.map(\.title) == ["Reply to Avery about pricing", "Review design PR", "Groceries"])
        #expect(buckets.values.reduce(0) { $0 + $1.count } == planner.count(.all))
    }

    // MARK: Organize

    /// Without signing in, Organize (G2) shows every kind on its track (Goals
    /// is on in the sample), "Moving today" first and "Everything else"
    /// after, each container with its own tile, glyph, second line and trail.
    @Test func theSampleShowsEveryOrganizeKind() throws {
        let planner = makePlanner()
        #expect(planner.settings.goalsEnabled)
        #expect(planner.settings.organizeEnabled)
        guard case .list(let page) = planner.organize else {
            Issue.record("The sample is loaded")
            return
        }
        #expect(page.kinds == [.routine, .goal, .project, .season])
        #expect(page.nothingYet == nil)
        #expect(page.switchedOff == nil)
        #expect(page.groups(nil).map(\.title) == ["Moving today", "Everything else"])
        #expect(page.groups(nil).map(\.count) == ["6", "3"])

        // Moving today by time of day, then name: Morning routine (7:00, its
        // usual time) and Writing (Morning pages at 7:00), Work (9:00), dsul
        // (1:30 pm), Home (3:00 pm), Health (5:30 pm).
        #expect(page.moving.map(\.title) == ["Morning routine", "Writing", "Work", "dsul", "Home", "Health"])
        #expect(page.moving.map(\.subtitle) == [
            "Next: Journal \u{00B7} 15 min", "Morning pages \u{00B7} 7:00 am", "Draft Q4 roadmap \u{00B7} 9:00 am",
            "Review PRs \u{00B7} 1:30 pm", "Call the dentist \u{00B7} 3:00 pm", "Gym \u{00B7} 5:30 pm",
        ])
        // Meds and Stretch are ticked today and Journal isn't; Work has four
        // open today (Standup's "work" included), Home three.
        #expect(page.moving.map(\.trailing) == ["2 of 3", nil, "4 today", nil, "3 today", nil])

        // Everything else by kind, then name.
        #expect(page.rest.map(\.title) == ["Wind down", "Run a half marathon", "Autumn"])
        #expect(page.rest.map(\.subtitle) == ["9:30 pm \u{00B7} Nothing in it yet", "Jan 29 \u{00B7} next: Run a 10K on Oct 11", "On"])
        #expect(page.rest.map(\.trailing) == [nil, "1 of 3", nil])

        let all = page.moving + page.rest
        func tile(_ title: String) throws -> OrganizeRow { try #require(all.first { $0.title == title }) }
        #expect(try tile("Morning routine").symbol == "sunrise")
        #expect(try tile("Morning routine").accent.token == "var(--accent-6)")
        #expect(try tile("Wind down").symbol == "moon")
        #expect(try tile("Wind down").accent.token == "var(--accent-4)")
        #expect(try tile("Autumn").symbol == "leaf")
        #expect(try tile("Autumn").accent.token == "var(--accent-1)")
        #expect(try tile("Run a half marathon").symbol == "target")
        #expect(try tile("Morning routine").spokenLabel
            == "Morning routine, routine, Next: Journal, 15 min, 2 of 3 done")
        #expect(all.filter { $0.kind == .project }.allSatisfy { $0.accent.source == .name })

        // The track's Projects stop keeps both groups to projects.
        #expect(page.groups(.project).flatMap(\.rows).map(\.title) == ["Writing", "Work", "dsul", "Home", "Health"])
    }

    /// The goal's own items were made after Pay rent and off the anchor day:
    /// no pinned id moves, nothing lands on the day or in the braindump.
    @Test func theSampleGoalsItemsStayOffTheDay() throws {
        let planner = makePlanner()
        let goal = try #require(planner.goals?.first)
        let own = Set(goal.milestoneIds + goal.checkinIds)
        #expect(own.count == 4)
        #expect(planner.item(SampleData.uuid(50))?.title == "Pay rent")
        #expect(own == Set((51...54).map(SampleData.uuid)))
        #expect(!planner.dayItems.contains { own.contains($0.id) })
        #expect(!planner.braindump.contains { own.contains($0.id) })
        #expect(!planner.scheduled.contains { own.contains($0.id) })
        #expect(goal.memberIds == [first(planner, "Gym").id])
        #expect(goalProgress(goal, items: planner.items) == GoalProgress(achieved: 1, total: 3, fraction: 1.0 / 3.0))
    }

    // MARK: Container writes (O8a)

    /// The sample takes every container write and sends nothing: a routine
    /// pauses until a day and resumes, a season switches state as picked,
    /// and Paused's Turn on now brings a switched-off season back the web's
    /// way, so Autumn, which follows no dates, goes back to Dates.
    @Test func theSampleSwitchesRoutinesAndSeasonsWithoutSending() throws {
        let planner = makePlanner()
        #expect(planner.sync == nil)
        #expect(planner.containerWrites == nil)
        #expect(planner.containerTakes == OrganizeModel.everyContainerWrite)
        #expect(planner.canWrite(kind: .routine, action: .pause))
        #expect(planner.canWrite(kind: .season, action: .state))
        let morning = "sample-morning-routine"
        let autumn = ContainerRef(kind: .season, id: "sample-autumn")
        let members = planner.routines.first { $0.id == morning }?.itemIds

        planner.pauseRoutine(morning, until: DayString("2026-10-08"))
        var routine = try #require(planner.routines.first { $0.id == morning })
        #expect(routine.pausedAt == "2026-10-01T12:00:00.000Z")
        #expect(routine.pausedUntil == "2026-10-08")
        #expect(routine.itemIds == members)
        guard case .page(let page)? = planner.routinePage(morning) else {
            Issue.record("the sample's routine has a page")
            return
        }
        #expect(page.chips.last?.text == "Paused until Oct 8")
        #expect(page.statusMenu?.choices.first?.action == .resume)

        // Journal is in Morning routine and in Autumn: with both off it is
        // set aside, and Paused offers its way back.
        planner.setSeasonState(autumn.id, .paused)
        #expect(planner.seasons.first?.state == "paused")
        let containers = planner.pausedPage.groups.flatMap(\.rows).filter { $0.container != nil }
        #expect(!containers.isEmpty)
        #expect(containers.allSatisfy { $0.resumable })

        planner.resumeRoutine(morning)
        routine = try #require(planner.routines.first { $0.id == morning })
        #expect(routine.pausedAt == "2026-10-01T12:00:00.000Z")
        #expect(routine.pausedUntil == "2026-10-01")

        planner.turnOn(autumn)
        #expect(planner.seasons.first?.state == "auto")
        // Already on: nothing to send, nothing changes.
        planner.turnOn(autumn)
        #expect(planner.seasons.first?.state == "auto")
        #expect(planner.pausedPage.empty == "Nothing is paused.")
    }

    /// A revert puts back a container's fields and never its member lists
    /// (`withMembership(of:)`); one that is gone comes back whole at its
    /// place; nil takes it away.
    @Test func restoringAContainerKeepsItsMembers() throws {
        let planner = makePlanner()
        let ref = ContainerRef(kind: .routine, id: "sample-morning-routine")
        let before = try #require(planner.container(ref))
        guard case .routine(var original) = before else {
            Issue.record("a routine's snapshot")
            return
        }
        planner.pauseRoutine(ref.id, until: nil)
        planner.collect(SampleData.uuid(50), kind: .routine, containerId: ref.id, member: true)
        let grown = try #require(planner.routines.first { $0.id == ref.id }?.itemIds)
        #expect(grown.last == SampleData.uuid(50))

        planner.restoreContainer(ref, to: before, index: 0)
        let back = try #require(planner.routines.first { $0.id == ref.id })
        #expect(back.pausedAt == nil)
        #expect(back.itemIds == grown)

        planner.restoreContainer(ref, to: nil, index: nil)
        #expect(planner.container(ref) == nil)
        #expect(planner.routines.map(\.id) == ["sample-wind-down"])

        original.itemIds = []
        planner.restoreContainer(ref, to: .routine(original), index: 0)
        #expect(planner.routines.map(\.id) == ["sample-morning-routine", "sample-wind-down"])
        #expect(planner.containerIndex(ref) == 0)
        #expect(planner.routines.first?.itemIds == [])
    }

    // MARK: Container edits (O8b, O9)

    /// The sample takes every O8b field and sends nothing, each on its page
    /// at once: a routine's usual time set and cleared, a season's Runs, a
    /// goal's window and Status (achieved twice, it keeps its first stamp;
    /// Set aside keeps it; Active clears it), the notes and the why.
    @Test func theSampleEditsEveryContainerFieldWithoutSending() throws {
        let clock = TestClock(PlannerJSON.noon)
        let planner = SamplePlanner(todayString: "2026-10-01", now: { clock.now })
        #expect(planner.sync == nil)
        let morning = "sample-morning-routine"
        let goalId = "sample-half-marathon"
        func routine() -> Routine? { planner.routines.first { $0.id == morning } }
        func goal() -> Goal? { planner.goals?.first { $0.id == goalId } }

        planner.setUsualTime(morning, "06:45")
        #expect(routine()?.usualTime == "06:45")
        guard case .page(let routinePage)? = planner.routinePage(morning) else {
            Issue.record("the sample's routine has a page")
            return
        }
        #expect(routinePage.chips.first?.text == "Usually 6:45 am")
        #expect(routinePage.chips.first?.edits == true)
        planner.setUsualTime(morning, nil)
        #expect(routine()?.usualTime == nil)

        planner.setSeasonDates("sample-autumn", startsOn: DayString("2026-09-22"), endsOn: DayString("2026-12-20"))
        #expect(planner.seasons.first?.startsOn == "2026-09-22")
        #expect(planner.seasons.first?.endsOn == "2026-12-20")
        guard case .page(let seasonPage)? = planner.seasonPage("sample-autumn") else {
            Issue.record("the sample's season has a page")
            return
        }
        #expect(seasonPage.chips.last?.text == "Sep 22 to Dec 20")
        #expect(seasonPage.runs?.end == DayString("2026-12-20"))

        planner.setGoalWindow(goalId, startsOn: nil, targetOn: DayString("2027-04-01"))
        #expect(goal()?.startsOn == nil)
        #expect(goal()?.targetOn == "2027-04-01")

        planner.setGoalState(goalId, .achieved)
        #expect(goal()?.state == "achieved")
        #expect(goal()?.achievedAt == "2026-10-01T12:00:00.000Z")
        clock.now = PlannerJSON.noon.addingTimeInterval(60 * 60)
        planner.setGoalState(goalId, .achieved)
        #expect(goal()?.achievedAt == "2026-10-01T12:00:00.000Z")
        guard case .page(let goalPage)? = planner.goalPage(goalId) else {
            Issue.record("the sample's goal has a page")
            return
        }
        #expect(goalPage.statusMenu?.selected == .goalState(.achieved))
        #expect(goalPage.chips.first?.text == "Achieved")
        #expect(goalPage.endedNote?.hasPrefix("Achieved on Oct 1.") == true)
        planner.setGoalState(goalId, .abandoned)
        #expect(goal()?.state == "abandoned")
        #expect(goal()?.achievedAt == "2026-10-01T12:00:00.000Z")
        planner.setGoalState(goalId, .active)
        #expect(goal()?.achievedAt == nil)

        planner.setNotes(ContainerRef(kind: .routine, id: morning), "  Kettle first. \n")
        #expect(routine()?.notes == "Kettle first.")
        planner.setNotes(ContainerRef(kind: .goal, id: goalId), "")
        #expect(goal()?.why == nil)
        #expect(planner.banner == nil)
    }

    /// Rename re-files a project's items by id at once, so the page and every
    /// row say the new name; Standup, filed "work" with no id, stays put, as on
    /// the server, and so leaves the page. A rename onto another project's
    /// name, folding case, is refused with the route's words and changes
    /// nothing. A routine renames and takes an icon and Auto; a
    /// project's icon is its emoji.
    @Test func theSampleRenamesAndRecoloursWithoutSending() throws {
        let planner = makePlanner()
        let work = ContainerRef(kind: .project, id: "sample-work")
        let filed = planner.items.filter { $0.projectId == "sample-work" }.map(\.id)
        #expect(filed.count == 3)
        #expect(planner.canWrite(kind: .project, action: .rename))

        planner.rename(work, to: " Office ")
        #expect(planner.projectRecords.first?.name == "Office")
        #expect(filed.allSatisfy { planner.item($0)?.project == "Office" })
        #expect(!planner.items.contains { $0.project == "Work" })
        #expect(first(planner, "Standup").project == "work")
        guard case .page(let page)? = planner.projectPage("sample-work") else {
            Issue.record("the renamed project keeps its page")
            return
        }
        #expect(page.header.title == "Office")
        #expect(page.items.count == 3)
        #expect(page.edits?.rename?.name == "Office")

        planner.rename(work, to: "HEALTH")
        #expect(planner.banner?.text == "You already have a project called \u{201C}HEALTH\u{201D}.")
        #expect(planner.projectRecords.first?.name == "Office")
        #expect(filed.allSatisfy { planner.item($0)?.project == "Office" })

        let morning = ContainerRef(kind: .routine, id: "sample-morning-routine")
        planner.rename(morning, to: "Mornings")
        planner.editContainer(morning, .icon("icon:Coffee"))
        planner.editContainer(morning, .color(nil))
        let routine = try #require(planner.routines.first)
        #expect(routine.name == "Mornings")
        #expect(routine.icon == "icon:Coffee")
        #expect(routine.color == nil)
        planner.editContainer(work, .icon("icon:Briefcase"))
        #expect(planner.projectRecords.first?.emoji == "icon:Briefcase")
        guard case .page(let routinePage)? = planner.routinePage(morning.id) else {
            Issue.record("the routine's page")
            return
        }
        #expect(routinePage.header.title == "Mornings")
        #expect(routinePage.header.symbol == ContainerLook.lucideToSymbol["Coffee"])
    }

    // MARK: Project colours (O15)

    /// Today's project dots, the item sheet's project chip and its menu rows
    /// wear the web's grid colour (`projectAccent`, planner-store
    /// `getProjectColor`), never a place in the project list. No sample
    /// project stores a colour, so each wears its folded name's ramp step,
    /// and Work the legacy `--habit-work`. A name in another case wears its
    /// project's (Standup is filed "work"), and a name no project holds has
    /// its own step, never gray: Fitness is Coral, Errands Lime.
    @Test func theSamplesProjectDotsAreTheWebsGridColours() {
        let planner = makePlanner()
        var tokens: [String: String] = [:]
        for name in planner.projects {
            let accent = planner.projectAccent(for: name)
            #expect(accent.source == .name, "\(name) stores no colour")
            tokens[name] = accent.token
        }
        #expect(tokens == ["Work": "var(--habit-work)", "Home": "var(--accent-2)", "Writing": "var(--accent-5)",
                           "dsul": "var(--accent-1)", "Health": "var(--accent-7)"])
        #expect(first(planner, "Standup").project == "work")
        #expect(planner.projectAccent(for: "work") == planner.projectAccent(for: "Work"))
        #expect(planner.projectAccent(for: "HOME") == planner.projectAccent(for: "Home"))
        #expect(planner.projectAccent(for: "Fitness").token == "var(--accent-5)")
        #expect(planner.projectAccent(for: "Errands").token == "var(--accent-8)")
        // DsulCore's rule over the records, colours and all.
        for name in planner.projects + ["work", "Fitness"] {
            #expect(planner.projectAccent(for: name) == projectAccent(name, projects: planner.projectRecords))
        }
    }

    /// A project coloured Teal (Icon and color…, or on the web) shows teal on
    /// Today at once, the same teal as its Organize tile in both themes; a
    /// stored colour beats Work's legacy token; Auto gives the name's own
    /// step back. With nothing stored the dot and the tile agree but for
    /// Work, which is `--habit-work` on Today and Plum on its tile, as on the
    /// web.
    @Test func aColouredProjectsDotIsItsTilesColour() throws {
        let planner = makePlanner()
        let teal = try #require(ContainerLook.token(css: "var(--accent-2)"))
        #expect(teal.swatch == "Teal")
        func tile(_ id: String) -> ContainerAccent? {
            guard case .list(let page) = planner.organize else { return nil }
            return (page.moving + page.rest).first { $0.kind == .project && $0.containerId == id }?.accent
        }
        for project in planner.projectRecords where project.name != "Work" {
            #expect(tile(project.id) != nil, "\(project.name) has a tile")
            #expect(planner.projectAccent(for: project.name).token == tile(project.id)?.token, "\(project.name)")
        }
        #expect(planner.projectAccent(for: "Work").token == "var(--habit-work)")
        #expect(tile("sample-work")?.token == "var(--accent-4)")

        let writing = ContainerRef(kind: .project, id: "sample-writing")
        planner.editContainer(writing, .color(teal.css))
        let dot = planner.projectAccent(for: "Writing")
        #expect(dot == ContainerAccent(source: .token, token: teal.css, light: teal.light.srgb, dark: teal.dark.srgb))
        #expect(dot == tile("sample-writing"))
        planner.editContainer(ContainerRef(kind: .project, id: "sample-work"), .color(teal.css))
        #expect(planner.projectAccent(for: "work") == dot)
        #expect(tile("sample-work") == dot)
        planner.editContainer(writing, .color(nil))
        #expect(planner.projectAccent(for: "Writing").token == "var(--accent-5)")
        #expect(planner.projectAccent(for: "Writing").source == .name)
    }

    /// Signed in, the dots follow the fetched projects' colours: a stored
    /// token; a stored hex, the same in both themes; and free text an agent
    /// stored (the payload fixture's Admin is "blue"), which the phone can't
    /// read, so it draws the grid's own answer for no colour, as "" is.
    @Test func theDotsFollowAFetchsColours() {
        let planner = makePlanner()
        planner.apply(PlannerPayload(userId: UUID(), fetchedAt: "colours", settings: planner.settings,
                                     items: planner.items,
                                     projects: [Project(id: "p-errands", name: "Errands", color: "var(--accent-2)"),
                                                Project(id: "p-garden", name: "Garden", color: "#3BACA6"),
                                                Project(id: "p-admin", name: "Admin", color: "blue"),
                                                Project(id: "p-work", name: "Work", color: "")]))
        let errands = planner.projectAccent(for: "errands")
        #expect(errands.source == .token)
        #expect(errands.token == "var(--accent-2)")
        let garden = planner.projectAccent(for: "Garden")
        #expect(garden.source == .hex)
        #expect(garden.light == garden.dark)
        #expect(garden.light == SRGBColor(hex: "#3baca6"))
        let admin = planner.projectAccent(for: "Admin")
        #expect(admin.source == .name)
        #expect(admin.token == "var(--accent-2)")
        #expect(planner.projectAccent(for: "Work").token == "var(--habit-work)")
    }

    // MARK: Layout and formatting

    @Test func layoutsStepAndWrap() {
        #expect(TodayLayout.list.next == .buckets)
        #expect(TodayLayout.schedule.next == .list)
        #expect(TodayLayout.list.previous == .schedule)
        #expect(TodayLayout.buckets.stepped(by: -4) == .list)
        #expect(TodayLayout.list.stepped(by: 5) == .schedule)
    }

    @Test func rowTimes() {
        #expect(PlannerFormat.rowTime(startMin: 15 * 60, durationMin: 15) == "3 PM")
        #expect(PlannerFormat.rowTime(startMin: 9 * 60, durationMin: 120) == "9\u{2013}11")
        #expect(PlannerFormat.rowTime(startMin: 11 * 60 + 15, durationMin: 15) == "11:15 AM")
        #expect(PlannerFormat.rowTime(startMin: 0, durationMin: 30) == "12 AM")
        #expect(PlannerFormat.rowTime(startMin: nil, durationMin: 30) == nil)
        #expect(PlannerFormat.isNow(startMin: 540, durationMin: 120, nowMin: 600))
        #expect(!PlannerFormat.isNow(startMin: 540, durationMin: 120, nowMin: 660))
    }

    @Test func titleSaysTodayOnlyOnToday() {
        let planner = makePlanner()
        #expect(PlannerFormat.title(selected: planner.selectedDay, today: planner.today) == "Today")
        planner.shiftDay(by: 1)
        #expect(PlannerFormat.title(selected: planner.selectedDay, today: planner.today) == "Tomorrow")
        planner.shiftDay(by: 3)
        #expect(PlannerFormat.title(selected: planner.selectedDay, today: planner.today) != "Today")
        #expect(PlannerFormat.subtitle(selected: planner.selectedDay, layout: .buckets).hasSuffix("\u{00B7} Buckets"))
    }

    // MARK: Week: the day-keyed twins (design §4.6, PR 1)

    private func day(_ s: String) -> DayString { DayString(s)! }

    /// The sample's week from Thursday 2026-10-01: Sunday Sep 27 to Saturday
    /// Oct 3, the sample keeping the default Week starts on.
    private var sampleWeek: [DayString] {
        return ["2026-09-27", "2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02",
                "2026-10-03"].map(day)
    }

    @Test func theSelectedWeekStartsOnTheUsersWeekStart() {
        let planner = makePlanner()
        #expect(planner.settings.weekStartDay == .sunday)
        #expect(planner.selectedWeek == sampleWeek)
        #expect(planner.isOnTodaysWeek)
        planner.shiftDay(by: 2)                           // Saturday, its last day
        #expect(planner.selectedWeek == sampleWeek)
        #expect(planner.isOnTodaysWeek)
        planner.shiftDay(by: 1)                           // Sunday, the next week
        #expect(!planner.isOnTodaysWeek)
        #expect(planner.selectedWeek.first == day("2026-10-04"))
        planner.shiftDay(by: -7)                          // Sunday Sep 27, its first day
        #expect(planner.isOnTodaysWeek)
        planner.shiftDay(by: -1)
        #expect(!planner.isOnTodaysWeek)
    }

    /// `week(of:)` is seven `derive(on:)`s over one split, and `weekRows(of:)`
    /// is each day's `dayItems(on:)`: a week can never say something a day
    /// wouldn't.
    @Test func aWeekIsSevenDaysEachAsItsDayDerivesIt() {
        let planner = makePlanner()
        let week = planner.week(of: planner.selectedDay)
        #expect(Set(week.keys) == Set(sampleWeek))
        for date in sampleWeek {
            #expect(week[date] == planner.derive(on: date), "\(date)")
        }
        // Any day of the week answers the same week.
        #expect(planner.week(of: day("2026-09-27")) == week)
        #expect(planner.week(of: day("2026-10-03")) == week)

        let rows = planner.weekRows(of: planner.selectedDay)
        #expect(rows.map(\.day) == sampleWeek)
        for date in rows {
            #expect(date.rows == planner.dayItems(on: date.day), "\(date.day)")
        }
    }

    /// The selected-day forms are their day-keyed twins at `selectedDay`, on
    /// every day of the week.
    @Test func theSelectedDaysFormsAreTheirTwins() {
        let planner = makePlanner()
        for date in sampleWeek {
            planner.select(date)
            #expect(planner.dayItems == planner.dayItems(on: date), "\(date)")
            #expect(planner.listSections(.all) == planner.listSections(.all, on: date), "\(date)")
            #expect(planner.listSections(.habits) == planner.listSections(.habits, rows: planner.dayItems,
                                                                          on: date), "\(date)")
            #expect(planner.buckets() == planner.buckets(on: date), "\(date)")
            #expect(planner.buckets() == planner.buckets(planner.dayItems(on: date)), "\(date)")
            #expect(planner.scheduled == planner.scheduled(on: date), "\(date)")
            #expect(planner.count(.habits) == planner.count(.habits, on: [date]), "\(date)")
            #expect(planner.count(.all) == planner.count(.all, in: planner.dayItems(on: date)), "\(date)")
            #expect(planner.dayProjects == planner.dayProjects(on: [date]), "\(date)")
        }
    }

    /// A twin reads its own day, never the selected one: from Thursday,
    /// Wednesday's rows have Water the plants and no blocks, and its routine
    /// counts Wednesday's ticks.
    @Test func aTwinReadsItsOwnDay() throws {
        let planner = makePlanner()
        let wednesday = day("2026-09-30")
        #expect(planner.selectedDay == day("2026-10-01"))
        #expect(planner.dayItems(on: wednesday).contains { $0.title == "Water the plants" })
        #expect(!planner.dayItems.contains { $0.title == "Water the plants" })
        #expect(planner.scheduled(on: wednesday).isEmpty)
        #expect(!planner.scheduled.isEmpty)
        let journal = first(planner, "Journal")
        #expect(planner.isDone(journal, on: wednesday))   // done one day back
        #expect(!planner.isDone(journal))
        // Wednesday: Meds, Stretch and Journal all done a day back.
        let routine = try #require(planner.listSections(.all, on: wednesday).first)
        #expect(routine.kind == .routine)
        #expect(routine.doneCount == 3)
        #expect(planner.listSections(.all).first?.doneCount == 2)
        #expect(planner.anytime(on: wednesday).map(\.title).contains("Water the plants"))
    }

    /// A week row's tick lands on its own day and no other.
    @Test func aRowTicksOnlyItsOwnDay() throws {
        let planner = makePlanner()
        let journal = first(planner, "Journal")
        let saturday = day("2026-10-03")
        planner.toggleRow(journal.id, on: saturday)
        let after = try #require(planner.item(journal.id))
        #expect(planner.isDone(after, on: saturday))
        #expect(!planner.isDone(after))                   // Thursday, the selected day
        #expect(!planner.isDone(after, on: day("2026-10-02")))
        #expect(after.completedDates.contains("2026-10-03"))
        #expect(!after.completedDates.contains("2026-10-01"))
        #expect(planner.selectedDay == day("2026-10-01"))
        planner.toggleRow(journal.id, on: saturday)
        #expect(try !planner.isDone(#require(planner.item(journal.id)), on: saturday))
        #expect(planner.sync == nil)
    }

    /// A sheet opened from a week row acts on that row's day (`SheetDay.on`),
    /// whatever Today has selected: its Skip skips that day alone.
    @Test func aSheetOpenedOnADayActsOnIt() throws {
        let planner = makePlanner()
        let meds = first(planner, "Meds")
        let friday = day("2026-10-02")
        planner.open(meds.id, day: .on(friday))
        #expect(planner.activeSheet == .item(meds.id, day: .on(friday)))
        #expect(planner.actingDay(.on(friday)) == friday)
        #expect(planner.actingDay(.selected) == planner.selectedDay)
        #expect(planner.verbContext(for: meds, day: .on(friday)) == planner.verbContext(for: meds, on: friday))
        planner.skip(meds.id, on: planner.actingDay(.on(friday)))
        let after = try #require(planner.item(meds.id))
        #expect(planner.isSkipped(after, on: friday))
        #expect(!planner.isSkipped(after))
        #expect(planner.isDone(after))                    // Thursday keeps its tick
        #expect(planner.selectedDay == day("2026-10-01"))
    }

    // MARK: Week: the sample's week (PR 2)

    /// The rest of the week's four tasks: made after every other id (55 to
    /// 58), none on the anchor or on Wednesday, all inside the anchor's week
    /// from Sunday or Monday.
    @Test func theSamplesRestOfTheWeek() throws {
        let planner = makePlanner()
        let titles = ["Pick up the dry cleaning", "Bike service", "Coffee with Priya", "Post the birthday card"]
        let days = ["2026-09-28", "2026-09-29", "2026-10-02", "2026-10-03"]
        for (n, (title, date)) in zip(55...58, zip(titles, days)) {
            let task = try #require(planner.item(SampleData.uuid(n)), "\(n)")
            #expect(task.title == title)
            #expect(task.type == "task")
            #expect(task.startDate == date)
            #expect(task.project == nil)
            #expect(planner.dayItems(on: day(date)).contains { $0.id == task.id }, "\(title)")
        }
        #expect(planner.item(SampleData.uuid(59)) == nil)
        let mondayWeek = weekDays(of: planner.selectedDay, .monday).map(\.description)
        #expect(days.allSatisfy { sampleWeek.map(\.description).contains($0) && mondayWeek.contains($0) })
        let own = Set((55...58).map(SampleData.uuid))
        #expect(!planner.dayItems.contains { own.contains($0.id) })
        #expect(!planner.dayItems(on: day("2026-09-30")).contains { own.contains($0.id) })
        #expect(!planner.braindump.contains { own.contains($0.id) })
        // Two afternoon blocks, a morning block, and one untimed.
        #expect(planner.scheduled(on: day("2026-09-28")).map(\.title) == ["Pick up the dry cleaning"])
        #expect(planner.buckets(on: day("2026-09-29"))[.afternoon]?.map(\.title) == ["Bike service"])
        #expect(planner.buckets(on: day("2026-10-02"))[.morning]?.map(\.title).contains("Coffee with Priya") == true)
        #expect(planner.anytime(on: day("2026-10-03")).map(\.title).contains("Post the birthday card"))
    }

    /// The chips over a week count every occurrence (design W16): a daily
    /// habit counts seven.
    @Test func theWeeksChipsCountEveryOccurrence() {
        let planner = makePlanner()
        let rows = planner.weekRows(of: planner.selectedDay).flatMap(\.rows)
        // Three daily routine habits, Plan tomorrow on the five weekdays,
        // Water the plants on Sunday and Wednesday.
        #expect(planner.count(.habits, in: rows) == 3 * 7 + 5 + 2)
        // Thursday's twelve, the four around it, and the run review, done
        // on Sunday.
        #expect(planner.count(.tasks, in: rows) == 12 + 4 + 1)
        #expect(planner.count(.all, in: rows) == 45)
        #expect(planner.weekRows(of: planner.selectedDay).map(\.rows.count) == [5, 5, 5, 5, 16, 5, 4])
        // Home: three of Thursday's tasks and Water the plants twice.
        #expect(planner.count(.project("Home"), in: rows) == 5)
        #expect(planner.count(.all, in: rows) == planner.count(.tasks, in: rows) + planner.count(.habits, in: rows))
        #expect(planner.count(.all, in: rows) == planner.count(.all, on: sampleWeek))
        #expect(planner.count(.project("Work"), in: rows) == planner.count(.project("Work")))
        #expect(planner.chipProjects(in: rows) == planner.dayProjects(on: sampleWeek))
        #expect(planner.chipProjects(in: rows).first == "Work")
        // From Monday the week is Sep 28 to Oct 4: the same habits (Water the
        // plants on Wednesday and on Sunday Oct 4), the four tasks still in
        // it, and the run review on its Sunday.
        let monday = weekDays(of: planner.selectedDay, .monday)
        #expect(monday.first == day("2026-09-28"))
        #expect(monday.last == day("2026-10-04"))
        #expect(planner.count(.habits, on: monday) == 3 * 7 + 5 + 2)
        #expect(planner.count(.all, on: monday) == 45)
        #expect(planner.dayItems(on: day("2026-10-04")).contains { $0.title == "Weekly run review" })
    }

    /// Week groups each day on its own, as Day does: Monday's one task is a
    /// No project section of one, and its routine counts Monday's ticks.
    @Test func aWeekDayGroupsAsItsDayDoes() throws {
        let planner = makePlanner()
        let week = planner.weekRows(of: planner.selectedDay)
        let monday = try #require(week.first { $0.day == day("2026-09-28") })
        let sections = planner.listSections(.all, rows: monday.rows, on: monday.day)
        #expect(sections == planner.listSections(.all, on: monday.day))
        #expect(sections.first?.kind == .routine)
        #expect(sections.first?.doneCount == 1)          // Journal, three days back
        #expect(sections.last?.kind == .loose)
        #expect(sections.last?.title == ContainerWords.noProject)
        #expect(sections.last?.items.map(\.title).contains("Pick up the dry cleaning") == true)
        #expect(planner.listSections(.tasks, rows: monday.rows, on: monday.day).flatMap(\.items).map(\.title)
            == ["Pick up the dry cleaning"])
        #expect(planner.listSections(.project("Home"), rows: monday.rows, on: monday.day).isEmpty)
    }
}
