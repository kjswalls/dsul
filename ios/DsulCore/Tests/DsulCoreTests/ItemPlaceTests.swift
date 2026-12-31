import Foundation
import Testing
@testable import DsulCore

/// The item page's marked move and its asks (ItemPlace.swift).
@Suite struct ItemPlaceTests {
    private let today = DayString("2026-12-30")!

    private func task(_ day: String?, status: String = "pending", parent: String? = nil, repeats: String? = nil) -> Item {
        Item(id: UUID(), title: "Book flights", status: status, startDate: day, repeatFrequency: repeats,
             parentItemId: parent)
    }

    @Test func aOneOffIsWhereItsDayIs() {
        #expect(itemPlace(task(nil), today: today) == .braindump)
        #expect(itemPlace(task(""), today: today) == .braindump)
        #expect(itemPlace(task("2026-12-31"), today: today) == .tomorrow)
        #expect(itemPlace(task("2027-01-01"), today: today) == .pick)
        #expect(itemPlace(task("2026-12-30"), today: today) == nil)
        #expect(itemPlace(task("2026-12-01"), today: today) == nil)
    }

    @Test func whatLivesInNoOnePlaceHasNone() {
        #expect(itemPlace(task(nil, parent: "p"), today: today) == nil)
        #expect(itemPlace(task("2026-12-31", repeats: "daily"), today: today) == nil)
        #expect(itemPlace(Item(id: UUID(), type: "habit", title: "Stretch"), today: today) == nil)
    }

    @Test func theAsksFollowTheItem() {
        func ids(_ item: Item, setAside: Bool = false, cards: Bool = true) -> [ItemPageAsk.ID] {
            itemPageAsks(item, today: today, setAside: setAside, makesCards: cards).map(\.id)
        }
        #expect(ids(task(nil)) == [.breakdown, .start])
        #expect(ids(task(nil), cards: false) == [.start])
        #expect(ids(task(nil, parent: "p")) == [.start])
        #expect(ids(task(nil, status: "completed")).isEmpty)
        #expect(ids(Item(id: UUID(), type: "habit", title: "Stretch", repeatFrequency: "daily")) == [.keep])
        #expect(itemPageAsks(task("2026-12-01"), today: today, setAside: false, makesCards: false).map(\.label)
                == ["Help me get unstuck"])
        #expect(itemPageAsks(task("2026-12-01"), today: today, setAside: true, makesCards: false).map(\.label)
                == ["Help me start"])
    }
}
