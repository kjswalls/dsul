import Foundation

/// Swiping between the phone's tabs: the port of lib/tab-swipe.ts
/// (`neighbourTab`, `tabSwipeCommits`).

/// Let go past this share of the width, and the next tab stays.
public let tabSwipeShare = 0.35
/// A flick this fast (points per millisecond) counts from any distance.
public let tabSwipeFlick = 0.4

/// The tab beside `from` in the bar's order, or nil at the end of the row.
/// `dir` is 1 for a swipe left (the tab on the right), -1 for a swipe right.
public func neighbourTab<Tab: Equatable>(_ from: Tab, dir: Int, in order: [Tab]) -> Tab? {
    guard let i = order.firstIndex(of: from), order.indices.contains(i + dir) else { return nil }
    return order[i + dir]
}

/// Whether letting go changes tabs. `along` is the travel toward the new tab
/// and `speed` its pace at the end, both negative when heading back.
public func tabSwipeCommits(along: Double, speed: Double, width: Double) -> Bool {
    if along <= 0 { return false }
    if speed >= tabSwipeFlick { return true }
    return along >= width * tabSwipeShare && speed > -tabSwipeFlick / 2
}
