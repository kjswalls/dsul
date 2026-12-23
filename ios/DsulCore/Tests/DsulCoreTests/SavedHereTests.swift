import Testing
@testable import DsulCore

/// hooks/use-saved-here.ts, step by step.
@Suite struct SavedHereTests {
    private func next(_ said: SavedHere?, waiting: Int, sending: Int = 0, due: Bool = true,
                      onDisk: Bool = true) -> SavedHere? {
        return SavedHere.next(said: said, waiting: waiting, sending: sending, due: due, onDisk: onDisk)
    }

    @Test func aShortWaitSaysNothing() {
        #expect(next(nil, waiting: 1, sending: 1, due: false) == nil)
        #expect(next(nil, waiting: 0, due: false) == nil)
    }

    @Test func aLongOneSaysWhereItIs() {
        #expect(next(nil, waiting: 2) == .saved)
        #expect(next(nil, waiting: 2, onDisk: false) == .open)
        #expect(next(.open, waiting: 2) == .saved)
    }

    @Test func syncingOnlyAfterSaved() {
        #expect(next(.saved, waiting: 3, sending: 3) == .syncing(3))
        #expect(next(.saved, waiting: 0) == .syncing(1))
        #expect(next(.syncing(3), waiting: 1, sending: 1) == .syncing(3))
        #expect(next(.syncing(3), waiting: 0) == .syncing(3))
        #expect(next(.syncing(3), waiting: 1) == .saved)
    }

    @Test func theWords() {
        #expect(SavedHere.saved.text == "Saved on this phone")
        #expect(SavedHere.syncing(1).text == "Syncing 1 change")
        #expect(SavedHere.syncing(2).text == "Syncing 2 changes")
        #expect(UnsentSignOutCopy.leave(1) == "Sign out and lose it")
        #expect(UnsentSignOutCopy.title(2) == "2 changes haven\u{2019}t synced yet")
    }
}
