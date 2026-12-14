import Foundation
import Testing
@testable import DsulCore

/// The change card on the iPhone (Proposal.swift): the schema's shape, the
/// lines lib/proposal.ts `describeOperation` writes, which rows apply through
/// which intent (handoffs/iphone-chat.md), and lib/conversation-summary.ts
/// `tallyOperations`.
@Suite struct ProposalTests {
    static let dentist = UUID(uuidString: "00000000-0000-4000-8000-000000000001")!
    static let walk = UUID(uuidString: "00000000-0000-4000-8000-000000000002")!
    static let today = "2026-12-14"

    var world: ProposalWorld {
        ProposalWorld(
            items: [
                Item(id: Self.dentist, title: "Dentist", status: "pending", startDate: "2026-12-14"),
                Item(id: Self.walk, type: "habit", title: "Walk", status: "pending", repeatFrequency: "daily",
                     streak: 6),
            ],
            today: Self.today,
            typeLabels: ["errand": "Errand"],
            containers: ["project": ["p1": "Work"], "routine": ["r1": "Morning"], "season": ["s1": "Winter"],
                         "goal": ["g1": "Run a 10k"]],
            memberCounts: ["project:p1": 3])
    }

    private func draft(_ ops: String) -> ProposalDraft? {
        ProposalDraft.read(data: Data("{\"summary\":\"Plan\",\"operations\":[\(ops)]}".utf8))
    }

    private func op(_ json: String) -> ProposalOperation {
        draft(json)!.operations[0]
    }

    private var d: String { Self.dentist.uuidString.lowercased() }
    private var w: String { Self.walk.uuidString.lowercased() }

    @Test func theSchemaRefusesAMalformedCard() {
        #expect(draft("") == nil)
        #expect(ProposalDraft.read(data: Data("{\"operations\":[{\"kind\":\"resetStreak\",\"itemId\":\"x\"}]}".utf8)) == nil)
        #expect(draft("{\"kind\":\"create\",\"itemType\":\"task\"}") == nil)
        #expect(draft("{\"kind\":\"verb\",\"verb\":\"fly\",\"itemId\":\"x\"}") == nil)
        #expect(draft("{\"kind\":\"verb\",\"verb\":\"skip\",\"itemId\":\"x\",\"date\":\"Monday\"}") == nil)
        #expect(draft("{\"kind\":\"update\",\"itemId\":\"x\",\"priority\":\"urgent\"}") == nil)
        #expect(draft("{\"kind\":\"update\",\"itemId\":\"x\",\"timesPerDay\":true}") == nil)
        #expect(draft("{\"kind\":\"membership\",\"itemId\":\"x\",\"container\":\"project\",\"containerId\":\"p1\",\"member\":1}") == nil)
        let tooMany = Array(repeating: "{\"kind\":\"resetStreak\",\"itemId\":\"x\"}", count: 21).joined(separator: ",")
        #expect(draft(tooMany) == nil)
        #expect(draft("{\"kind\":\"resetStreak\",\"itemId\":\"x\"}")?.operations.count == 1)
    }

    @Test func anUpdateTellsAClearFromAnAbsentField() {
        guard case .update(let u) = op("{\"kind\":\"update\",\"itemId\":\"x\",\"startDate\":null,\"timeBucket\":\"morning\"}") else {
            Issue.record("not an update")
            return
        }
        #expect(u.startDate == .clear)
        #expect(u.timeBucket == .set("morning"))
        #expect(u.startTime == .absent)
    }

    @Test func linesSayWhereThingsLand() {
        let lines = [
            "{\"kind\":\"update\",\"itemId\":\"\(d)\",\"startDate\":\"2026-12-21\"}",
            "{\"kind\":\"update\",\"itemId\":\"\(d)\",\"startDate\":null,\"priority\":null}",
            "{\"kind\":\"create\",\"itemType\":\"task\",\"title\":\"Call mum\",\"startDate\":\"2026-12-17\"}",
            "{\"kind\":\"create\",\"itemType\":\"task\",\"title\":\"Book it\",\"parentItemId\":\"\(d)\"}",
            "{\"kind\":\"create\",\"itemType\":\"habit\",\"title\":\"Stretch\",\"repeatFrequency\":\"custom\",\"repeatDays\":[4,1]}",
            "{\"kind\":\"verb\",\"verb\":\"complete\",\"itemId\":\"\(d)\"}",
            "{\"kind\":\"verb\",\"verb\":\"skip\",\"itemId\":\"\(w)\",\"date\":\"2026-12-15\"}",
            "{\"kind\":\"membership\",\"itemId\":\"\(d)\",\"container\":\"project\",\"containerId\":\"p1\"}",
            "{\"kind\":\"container\",\"container\":\"routine\",\"name\":\"Evening\",\"itemIds\":[\"\(w)\"]}",
            "{\"kind\":\"container\",\"container\":\"routine\",\"containerId\":\"r1\",\"state\":\"paused\",\"until\":\"2026-12-20\"}",
        ].joined(separator: ",")
        let texts = proposalRows(draft(lines)!, world).map(\.text)
        #expect(texts == [
            "Dentist: move to Mon Dec 21",
            "Dentist: move to Braindump, clear priority",
            "New task: Call mum for Thu Dec 17",
            "Book it (under Dentist)",
            "New habit: Stretch, every Mon and Thu",
            "Dentist: mark done",
            "Walk: skip on Tue Dec 15",
            "Dentist: file under Work",
            "New routine: Evening, with Walk",
            "Morning (routine): pause until Sun Dec 20",
        ])
    }

    @Test func destructiveLinesSpellOutWhatGoes() {
        let rows = proposalRows(draft("{\"kind\":\"delete\",\"what\":\"project\",\"id\":\"p1\"}")!, world)
        #expect(rows[0].text == "Delete the project \"Work\". Its 3 items stay, in no project. It goes to the trash for 30 days.")
        #expect(proposalActionLabel(rows: rows, kept: [0]) == "Delete")
        let reset = proposalRows(draft("{\"kind\":\"resetStreak\",\"itemId\":\"\(w)\"}")!, world)
        #expect(reset[0].text.hasPrefix("Reset the streak on \"Walk\" from 6 days to 0."))
        #expect(proposalActionLabel(rows: reset, kept: [0]) == "Reset streak")
    }

    @Test func opsMapToTheAppIntents() {
        let move = proposalRows(draft("{\"kind\":\"update\",\"itemId\":\"\(d)\",\"startDate\":\"2026-12-21\",\"startTime\":\"09:30\",\"title\":\"Dentist at 9\"}")!, world)[0]
        #expect(move.apply == .item(Self.dentist, [.title("Dentist at 9"), .move("2026-12-21"),
                                                   .time(bucket: nil, startTime: .set("09:30"))]))
        let braindump = proposalRows(draft("{\"kind\":\"update\",\"itemId\":\"\(d)\",\"startDate\":null}")!, world)[0]
        #expect(braindump.apply == .item(Self.dentist, [.unschedule]))
        let status = proposalRows(draft("{\"kind\":\"update\",\"itemId\":\"\(d)\",\"status\":\"cancelled\"}")!, world)[0]
        #expect(status.apply == .item(Self.dentist, [.letGo]))
        let done = proposalRows(draft("{\"kind\":\"update\",\"itemId\":\"\(d)\",\"status\":\"completed\"}")!, world)[0]
        #expect(done.apply == .item(Self.dentist, [.complete(date: Self.today, done: true)]))
        let unskip = proposalRows(draft("{\"kind\":\"verb\",\"verb\":\"unskip\",\"itemId\":\"\(w)\"}")!, world)[0]
        #expect(unskip.apply == .item(Self.walk, [.skip(date: Self.today, skipped: false)]))
        let pause = proposalRows(draft("{\"kind\":\"verb\",\"verb\":\"pause\",\"itemId\":\"\(w)\",\"until\":\"2026-12-30\"}")!, world)[0]
        #expect(pause.apply == .item(Self.walk, [.pause(until: "2026-12-30")]))
        let create = proposalRows(draft("{\"kind\":\"create\",\"itemType\":\"task\",\"title\":\"Call mum\",\"startDate\":\"2026-12-17\",\"timeBucket\":\"evening\",\"priority\":\"high\",\"project\":\"work\"}")!, world)[0]
        #expect(create.apply == .createTask(title: "Call mum", date: "2026-12-17", steps: [
            .time(bucket: .set("evening"), startTime: nil), .priority("high"), .project(id: "p1", name: "Work"),
        ]))
        let unknownProject = proposalRows(draft("{\"kind\":\"create\",\"itemType\":\"task\",\"title\":\"x\",\"project\":\"Home\"}")!, world)[0]
        #expect(unknownProject.apply == .createTask(title: "x", date: nil, steps: []))
        let step = proposalRows(draft("{\"kind\":\"create\",\"itemType\":\"task\",\"title\":\"Book it\",\"parentItemId\":\"\(d)\"}")!, world)[0]
        #expect(step.apply == .subtask(parent: Self.dentist, title: "Book it"))
        let collect = proposalRows(draft("{\"kind\":\"membership\",\"itemId\":\"\(w)\",\"container\":\"routine\",\"containerId\":\"r1\",\"member\":false}")!, world)[0]
        #expect(collect.apply == .item(Self.walk, [.collect(kind: "routine", containerId: "r1", member: false)]))
        let unfile = proposalRows(draft("{\"kind\":\"membership\",\"itemId\":\"\(d)\",\"container\":\"project\",\"containerId\":\"p1\",\"member\":false}")!, world)[0]
        #expect(unfile.apply == .item(Self.dentist, [.project(id: nil, name: nil)]))
        let routine = proposalRows(draft("{\"kind\":\"container\",\"container\":\"routine\",\"name\":\"Evening\",\"usualTime\":\"20:00\",\"itemIds\":[\"\(w)\",\"missing\"]}")!, world)[0]
        #expect(routine.apply == .newContainer(kind: "routine", name: "Evening", steps: [.usualTime("20:00")], members: [Self.walk]))
        let season = proposalRows(draft("{\"kind\":\"container\",\"container\":\"season\",\"containerId\":\"s1\",\"endsOn\":\"2027-02-28\",\"state\":\"active\"}")!, world)[0]
        #expect(season.apply == .container(kind: "season", id: "s1", [.seasonDates(startsOn: nil, endsOn: "2027-02-28"), .seasonState("active")]))
        let delete = proposalRows(draft("{\"kind\":\"delete\",\"what\":\"item\",\"id\":\"\(d)\"}")!, world)[0]
        #expect(delete.apply == .item(Self.dentist, [.delete]))
    }

    @Test func rowsWithNoIntentHereWaitForTheComputer() {
        let ops = [
            "{\"kind\":\"create\",\"itemType\":\"habit\",\"title\":\"Stretch\"}",
            "{\"kind\":\"create\",\"itemType\":\"errand\",\"title\":\"Post office\"}",
            "{\"kind\":\"membership\",\"itemId\":\"\(d)\",\"container\":\"goal\",\"containerId\":\"g1\",\"role\":\"milestone\"}",
            "{\"kind\":\"container\",\"container\":\"goal\",\"name\":\"Swim\",\"itemIds\":[\"\(w)\"]}",
            "{\"kind\":\"update\",\"itemId\":\"00000000-0000-4000-8000-0000000000ff\",\"title\":\"x\"}",
        ].joined(separator: ",")
        let rows = proposalRows(draft(ops)!, world)
        #expect(rows.map(\.hold) == [.computerOnly, .computerOnly, .computerOnly, .computerOnly, .gone])
        #expect(rows.allSatisfy { !$0.canApply })
        #expect(rows[1].text == "New errand: Post office")
        #expect(rows[0].hold?.line == "Do this one on your computer")
    }

    @Test func theActionCountsWhatWillHappen() {
        let ops = [
            "{\"kind\":\"verb\",\"verb\":\"complete\",\"itemId\":\"\(d)\"}",
            "{\"kind\":\"verb\",\"verb\":\"skip\",\"itemId\":\"\(w)\"}",
            "{\"kind\":\"create\",\"itemType\":\"habit\",\"title\":\"Stretch\"}",
        ].joined(separator: ",")
        let rows = proposalRows(draft(ops)!, world)
        #expect(proposalActionLabel(rows: rows, kept: [0, 1]) == "Do all of it")
        #expect(proposalActionLabel(rows: rows, kept: [1]) == "Do just that one")
        #expect(proposalActionLabel(rows: rows, kept: []) == "Nothing selected")
    }

    @Test func theTallyCountsDistinctItemsAndMovedWins() {
        let ops = [
            "{\"kind\":\"create\",\"itemType\":\"task\",\"title\":\"a\"}",
            "{\"kind\":\"create\",\"itemType\":\"task\",\"title\":\"b\",\"parentItemId\":\"\(d)\"}",
            "{\"kind\":\"update\",\"itemId\":\"\(d)\",\"title\":\"x\"}",
            "{\"kind\":\"update\",\"itemId\":\"\(d)\",\"startDate\":null}",
            "{\"kind\":\"verb\",\"verb\":\"skip\",\"itemId\":\"\(w)\"}",
            "{\"kind\":\"verb\",\"verb\":\"pause\",\"itemId\":\"\(w)\"}",
            "{\"kind\":\"container\",\"container\":\"project\",\"name\":\"Home\"}",
            "{\"kind\":\"container\",\"container\":\"routine\",\"containerId\":\"r1\",\"notes\":\"n\"}",
        ].joined(separator: ",")
        let tally = tallyProposalOperations(draft(ops)!.operations)
        #expect(tally == ConversationChanges(added: 2, steps: 1, moved: 1, changed: 2))
    }
}
