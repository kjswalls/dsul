import Foundation
import Testing
import DsulCore

/// The phone field's + menus (P2, A2): lib/add-details.ts and
/// lib/container-asks.ts, as the web's tests have them.
@Suite struct PlusMenuTests {
    @Test func anAddToTheBraindumpKeepsOnlyTheProject() {
        let d = AddDetails(startTime: "09:30", projectId: "p1", projectName: "Work", repeatFrequency: "daily")
        #expect(d.kept(dated: true) == d)
        #expect(d.kept(dated: false) == AddDetails(projectId: "p1", projectName: "Work"))
        #expect(AddDetails.none.isEmpty)
        #expect(!d.isEmpty)
        #expect(AddDetails(startTime: "09:30").kept(dated: false).isEmpty)
    }

    @Test func theRepeatsAreTheWebsInItsOrder() {
        #expect(addRepeats == ["daily", "weekdays", "weekends", "monthly"])
    }

    @Test func aProjectIsWrittenAsTheWebWritesIt() {
        #expect(projectAskText(name: " Work ", members: [])
            == "About my \u{201C}Work\u{201D} project. It's empty so far. ")
        #expect(projectAskText(name: "Work", members: ["A"])
            == "About my \u{201C}Work\u{201D} project. It has A. ")
        #expect(projectAskText(name: "Work", members: ["A", "B", "C"])
            == "About my \u{201C}Work\u{201D} project. It has A, B and C. ")
        let ten = (1...10).map { "T\($0)" }
        #expect(projectAskText(name: "Work", members: ten)
            == "About my \u{201C}Work\u{201D} project. It has T1, T2, T3, T4, T5, T6, T7, T8 and 2 more. ")
    }

    @Test func membersAreTheOpenTopLevelItemsFiledThere() {
        let items = [
            Item(id: UUID(), title: "By id", status: "pending", projectId: "p1"),
            Item(id: UUID(), title: "By name", status: "pending", project: "work"),
            Item(id: UUID(), title: "Done", status: "completed", projectId: "p1"),
            Item(id: UUID(), title: "Daily done", status: "completed", repeatFrequency: "daily", projectId: "p1"),
            Item(id: UUID(), type: "habit", title: "Habit", projectId: "p1"),
            Item(id: UUID(), title: "Step", status: "pending", projectId: "p1", parentItemId: "x"),
            Item(id: UUID(), title: "Elsewhere", status: "pending", projectId: "p2"),
            Item(id: UUID(), title: "Other id, same name", status: "pending", project: "Work", projectId: "p2"),
            Item(id: UUID(), title: "  ", status: "pending", projectId: "p1"),
        ]
        #expect(projectAskMembers(items, projectId: "p1", name: "Work")
            == ["By id", "By name", "Daily done", "Habit"])
    }
}
