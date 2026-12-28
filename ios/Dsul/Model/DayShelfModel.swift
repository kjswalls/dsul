import DsulCore
import Foundation

// Calm Today (2026-12-15): the foot of the day, as the web's
// components/planner/skipped-shelf.tsx draws it. A skip is a decision already
// made, so the day stops spending a row on it: a skipped LOOSE row (not a
// routine's step, which keeps its place in its fold and its count) leaves its
// section for a small chip in the Skipped line. Under it, the Paused line:
// everything paused that would have landed on the day (DsulCore `pausedOn`),
// each a chip that brings it back. Nothing here writes until a key is pressed.

/// One chip on the day's foot.
struct ShelfChip: Identifiable, Hashable {
    enum Kind: Hashable {
        /// A skipped row: the title opens the item, the key unskips.
        case skipped(UUID)
        /// An item paused on its own: the title opens it, the key resumes.
        case pausedItem(UUID)
        /// A paused routine or an off season: the title opens its page, the
        /// key turns it back on.
        case pausedContainer(ContainerRef)
    }

    let kind: Kind
    let title: String
    /// The key's word, as VoiceOver names it ("Unskip", "Resume").
    let keyWord: String
    /// False when the server doesn't take the write: the chip has no key.
    let canAct: Bool

    var id: String {
        switch kind {
        case .skipped(let id): return "skipped-" + id.uuidString
        case .pausedItem(let id): return "paused-" + id.uuidString
        case .pausedContainer(let ref): return "paused-\(ref.kind.rawValue)-\(ref.id)"
        }
    }
}

/// The day's foot: the Skipped line, then the Paused line. Either may be
/// empty; both empty draws nothing.
struct DayShelf: Hashable {
    var skipped: [ShelfChip] = []
    var paused: [ShelfChip] = []

    var isEmpty: Bool { skipped.isEmpty && paused.isEmpty }

    static let skippedLabel = "Skipped"
    static let pausedLabel = "Paused"
    static let unskipWord = "Unskip"
    static let resumeWord = "Resume"
}

extension SamplePlanner {
    /// The day's foot on `day`, from the skipped rows a layout lifted out of
    /// its sections (in the order drawn) and the day's Paused line.
    func dayShelf(skipped rows: [SampleItem], on day: DayString) -> DayShelf {
        var shelf = DayShelf()
        shelf.skipped = rows.map { item in
            ShelfChip(kind: .skipped(item.id), title: item.title, keyWord: DayShelf.unskipWord,
                      canAct: offers(.unskip, item, verbContext(for: item, on: day)))
        }
        // Display's Show paused: off, the line is hidden everywhere.
        if display.showPaused, let paused = pausedLine(on: day) {
            shelf.paused = paused.items.map { item in
                ShelfChip(kind: .pausedItem(item.id), title: item.title, keyWord: DayShelf.resumeWord,
                          canAct: offers(.resume, item, verbContext(for: item, on: day)))
            } + paused.routines.map { routine in
                ShelfChip(kind: .pausedContainer(ContainerRef(kind: .routine, id: routine.id)), title: routine.name,
                          keyWord: DayShelf.resumeWord, canAct: canWrite(kind: .routine, action: .pause))
            } + paused.seasons.map { season in
                ShelfChip(kind: .pausedContainer(ContainerRef(kind: .season, id: season.id)), title: season.name,
                          keyWord: DayShelf.resumeWord, canAct: canWrite(kind: .season, action: .state))
            }
        }
        return shelf
    }

    /// What is paused on `day` and would have had a row there (DsulCore
    /// `pausedOn`, lib/day-items.ts), or nil.
    func pausedLine(on day: DayString) -> PausedOnDay? {
        let split = DsulCore.project(items)
        let zone = timeZoneID
        let inactive = inactiveItemIdsOn(items: items, date: day, timeZone: zone, routines: routines,
                                         seasons: seasons, away: awayPeriods)
        return pausedOn(tasks: split.tasks, habits: split.habits, projects: projectRecords, date: day,
                        timeZone: zone, showCompletedTasks: settings.showCompletedTasks, inactive: inactive,
                        routines: routines, seasons: seasons, away: awayPeriods)
    }

    /// A chip's title: the item's page, or the container's.
    func openShelfChip(_ chip: ShelfChip, on day: DayString) {
        switch chip.kind {
        case .skipped(let id), .pausedItem(let id):
            open(id, day: day == selectedDay ? .selected : .on(day))
        case .pausedContainer(let ref):
            openContainer(ref.kind, id: ref.id)
        }
    }

    /// A chip's key: Unskip, or Resume (an item's pause ends today; a routine
    /// resumes and a season comes back on, lib/gate-toggle.ts).
    func actOnShelfChip(_ chip: ShelfChip, on day: DayString) {
        guard chip.canAct else { return }
        switch chip.kind {
        case .skipped(let id): unskip(id, on: day)
        case .pausedItem(let id): resume(id)
        case .pausedContainer(let ref): turnOn(ref)
        }
    }
}
