import Testing
@testable import DsulCore

@Suite struct TabSwipeTests {
    @Test func followsTheBarAndStopsAtItsEnds() {
        let order = ["braindump", "today", "ask"]
        #expect(neighbourTab("today", dir: 1, in: order) == "ask")
        #expect(neighbourTab("today", dir: -1, in: order) == "braindump")
        #expect(neighbourTab("ask", dir: 1, in: order) == nil)
        #expect(neighbourTab("braindump", dir: -1, in: order) == nil)
        #expect(neighbourTab("today", dir: 1, in: ["braindump", "today"]) == nil)
    }

    @Test func countsFarEnoughOrFastEnough() {
        #expect(tabSwipeCommits(along: 160, speed: 0, width: 400))
        #expect(!tabSwipeCommits(along: 100, speed: 0, width: 400))
        #expect(tabSwipeCommits(along: 40, speed: 0.6, width: 400))
        #expect(!tabSwipeCommits(along: 200, speed: -0.5, width: 400))
        #expect(!tabSwipeCommits(along: 0, speed: 1, width: 400))
    }
}
