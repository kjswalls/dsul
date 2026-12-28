import Foundation
import Testing
@testable import DsulCore

/// Display on the iPhone: the web's rules (lib/display-summary.ts,
/// lib/sort-rows.ts, lib/day-items.ts filters) asked of the phone's copy.
@Suite struct DisplayTests {
    private func item(_ title: String, habit: Bool = false, priority: String? = nil, project: String? = nil) -> Item {
        var item = Item(id: UUID(), title: title, status: "pending")
        if habit { item.type = "habit" }
        item.priority = priority
        item.project = project
        return item
    }

    @Test func theDefaultsSetNothingAndHideNothing() {
        let prefs = DisplayPrefs()
        #expect(prefs.activeCount == 0)
        #expect(!prefs.narrows)
        #expect(prefs.passes(item("a"), done: true, skipped: true))
    }

    @Test func typeKeepsOnlyItsKind() {
        var prefs = DisplayPrefs()
        prefs.type = .habits
        #expect(prefs.passes(item("h", habit: true), done: false, skipped: false))
        #expect(!prefs.passes(item("t"), done: false, skipped: false))
        prefs.type = .tasks
        #expect(!prefs.passes(item("h", habit: true), done: false, skipped: false))
    }

    @Test func priorityLeavesHabitsAloneAndCountsUnsetAsNoPriority() {
        var prefs = DisplayPrefs()
        prefs.togglePriority(.high)
        #expect(prefs.passes(item("h", habit: true), done: false, skipped: false))
        #expect(prefs.passes(item("t", priority: "high"), done: false, skipped: false))
        #expect(!prefs.passes(item("t"), done: false, skipped: false))
        prefs.togglePriority(.unset)
        #expect(prefs.passes(item("t"), done: false, skipped: false))
        #expect(prefs.orderedPriorities == [.high, .unset])
        prefs.togglePriority(.high)
        #expect(prefs.priorities == [.unset])
    }

    @Test func projectsFoldCaseAndNoProjectIsAValue() {
        var prefs = DisplayPrefs()
        prefs.toggleProject("Work")
        #expect(prefs.passes(item("a", project: "work"), done: false, skipped: false))
        #expect(!prefs.passes(item("b"), done: false, skipped: false))
        prefs.toggleProject(nil)
        #expect(prefs.passes(item("b"), done: false, skipped: false))
        prefs.toggleProject("WORK")
        #expect(prefs.projects == [DisplayPrefs.noProject])
    }

    @Test func hideFinishedHidesDoneAndSkippedAndShowSkippedOnlySkipped() {
        var prefs = DisplayPrefs()
        prefs.hideFinished = true
        #expect(!prefs.passes(item("a"), done: true, skipped: false))
        #expect(!prefs.passes(item("a"), done: false, skipped: true))
        prefs.hideFinished = false
        prefs.showSkipped = false
        #expect(prefs.passes(item("a"), done: true, skipped: false))
        #expect(!prefs.passes(item("a"), done: false, skipped: true))
        #expect(prefs.activeCount == 0)
        #expect(prefs.narrows)
    }

    @Test func sortingIsStableAndHabitsRankAsNoPriority() {
        var prefs = DisplayPrefs()
        let rows = [item("b"), item("Task 10", priority: "low"), item("h", habit: true),
                    item("Task 2", priority: "high"), item("a", priority: "high")]
        #expect(prefs.sorted(rows).map(\.title) == rows.map(\.title))
        prefs.sort = .priority
        #expect(prefs.sorted(rows).map(\.title) == ["Task 2", "a", "Task 10", "b", "h"])
        prefs.sort = .title
        #expect(prefs.sorted(rows).map(\.title) == ["a", "b", "h", "Task 2", "Task 10"])
    }

    @Test func sectionsFollowTheGrouping() {
        var prefs = DisplayPrefs()
        let rows = [item("w", project: "work"), item("x"), item("h", habit: true, project: "Home"),
                    item("p", priority: "medium")]
        let bucket: (Item) -> DayBucket = { $0.isHabit ? .morning : .anytime }
        func titles() -> [String] {
            prefs.sections(rows, projects: ["Home", "Work"], noProjectTitle: "No project", bucket: bucket).map(\.title)
        }
        #expect(titles() == ["Home", "Work", "No project"])
        prefs.group = .type
        #expect(titles() == ["Habits", "Tasks"])
        prefs.group = .priority
        #expect(titles() == ["Medium", "No priority"])
        prefs.group = .bucket
        #expect(titles() == ["Anytime", "Morning"])
        prefs.group = .ungrouped
        let one = prefs.sections(rows, projects: [], noProjectTitle: "", bucket: bucket)
        #expect(one.count == 1 && one[0].items.count == 4 && one[0].title.isEmpty)
    }

    @Test func resetKeepsTheShowSwitches() {
        var prefs = DisplayPrefs()
        prefs.group = .ungrouped
        prefs.sort = .title
        prefs.hideFinished = true
        prefs.showPaused = false
        prefs.foldRoutines = false
        #expect(prefs.activeCount == 3)
        prefs.reset()
        #expect(prefs.activeCount == 0)
        #expect(!prefs.showPaused && !prefs.foldRoutines)
    }

    @Test func aStoredBlobSurvivesKeysItDoesNotKnow() throws {
        let json = #"{"group":"later","sort":"title","hideFinished":true,"somethingNew":1}"#
        let prefs = try JSONDecoder().decode(DisplayPrefs.self, from: Data(json.utf8))
        #expect(prefs.group == .project)
        #expect(prefs.sort == .title)
        #expect(prefs.hideFinished)
        let again = try JSONDecoder().decode(DisplayPrefs.self, from: JSONEncoder().encode(prefs))
        #expect(again == prefs)
    }

    @Test func theWordsReadAsTheWebsDo() {
        var prefs = DisplayPrefs()
        #expect(prefs.priorityPhrase == "any priority")
        #expect(prefs.projectPhrase(noProjectLabel: "No project") == "any project")
        prefs.togglePriority(.unset)
        prefs.togglePriority(.high)
        #expect(prefs.priorityPhrase == "high or no priority")
        prefs.togglePriority(.low)
        #expect(prefs.priorityPhrase == "3 priorities")
        prefs.toggleProject("Work")
        prefs.toggleProject(nil)
        #expect(prefs.projectPhrase(noProjectLabel: "No project") == "Work or no project")
        #expect(DisplayGroup.ungrouped.phrase == "nothing")
        #expect(DisplaySort.title.phrase == "A to Z")
        #expect(DisplayType.all.phrase == "everything")
    }
}
