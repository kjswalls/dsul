import DsulCore
import Foundation

// What the phone keeps on disk so dsul opens and saves with no connection
// (memory/plans/offline.md, step 3): the last planner the server answered, as
// it answered it, and the writes made since. One pair of files a user.
//
// - The planner is the route's own bytes, decoded again at the next launch,
//   so an app update that reads more of them reads more of the kept copy too.
// - The writes are intents (PlannerSync.Write), never items, so they can be
//   played on whatever the server answers later. A write that landed stays
//   until the next planner is kept: the kept one doesn't have it yet.
// - The stored form is read by every later version of the app. Adding a case
//   or an optional field is safe; renaming one loses what a phone was holding
//   (PlannerKeepTests pins the spelling).
// - Signing out deletes both. A session the server ended keeps the writes, for
//   the same person signing back in (AppGate).

/// One write the phone holds until the server has it and has answered with a
/// planner that shows it.
struct KeptWrite: Codable, Sendable, Hashable, Identifiable {
    let id: UUID
    var write: PlannerSync.Write
    /// When it was made here.
    let at: Date
    /// When it was sent, once the server took it.
    var landedAt: Date? = nil
    /// The item a create made, as it was shown.
    var created: Item? = nil
}

@MainActor
final class PlannerKeep {
    let userId: UUID
    private let planner: any OutboxStorage
    private let writes: any OutboxStorage
    /// In the order they were made.
    private(set) var entries: [KeptWrite]
    /// How many kept writes this version of the app could not read.
    private(set) var unreadable = 0
    /// Is everything in `entries` on disk? False while the phone won't take it.
    private(set) var isOnDisk = true

    /// A kept planner older than this is not opened (the web's OFFLINE_COPY_TTL_MS).
    static let copyLasts: TimeInterval = 30 * 24 * 60 * 60

    init(userId: UUID, planner: any OutboxStorage, writes: any OutboxStorage) {
        self.userId = userId
        self.planner = planner
        self.writes = writes
        entries = []
        guard let data = writes.read() else { return }
        guard let saved = try? JSONDecoder().decode([Readable].self, from: data) else {
            unreadable = 1
            return
        }
        entries = saved.compactMap(\.value)
        unreadable = saved.count - entries.count
    }

    /// One entry that may not decode, so one can't take the rest with it.
    private struct Readable: Decodable {
        let value: KeptWrite?

        init(from decoder: Decoder) throws {
            value = try? KeptWrite(from: decoder)
        }
    }

    // MARK: The planner

    /// The kept planner, unless there is none, it is another user's, too old,
    /// or in a shape this version can't read.
    func loadPlanner(now: Date) -> PlannerPayload? {
        guard let data = planner.read(), let mark = data.firstIndex(of: UInt8(ascii: "\n")),
              let at = String(data: data[..<mark], encoding: .utf8).flatMap(TimeInterval.init),
              now.timeIntervalSince1970 - at < Self.copyLasts,
              let payload = try? JSONDecoder().decode(PlannerPayload.self, from: data[(mark + 1)...]),
              payload.userId == userId
        else { return nil }
        return payload
    }

    /// Keeps the planner the server just answered, then `waiting`, the writes
    /// it doesn't have: in that order, so a crash between the two leaves a
    /// write that is played again and changes nothing, never one lost.
    func keep(_ answer: Data, at now: Date, waiting: [KeptWrite]) {
        var data = Data("\(now.timeIntervalSince1970)\n".utf8)
        data.append(answer)
        // A phone that won't take it keeps no older one either: the writes
        // that landed since are about to be forgotten.
        do { try planner.write(data) } catch { try? planner.write(nil) }
        guard entries != waiting else { return }
        entries = waiting
        persist()
    }

    // MARK: One planner at a time

    private var release: (() -> Void)?

    /// The planner about to use this one; the last to ask is stopped, so a
    /// background send and the app opening never both send from here.
    func claim(_ stop: @escaping () -> Void) {
        release?()
        release = stop
    }

    // MARK: The writes

    /// Those the server doesn't have yet.
    var unsent: [KeptWrite] { entries.filter { $0.landedAt == nil } }

    func append(_ entry: KeptWrite) {
        entries.append(entry)
        persist()
    }

    /// The server took it.
    func landed(_ id: UUID, at: Date) {
        guard let i = entries.firstIndex(where: { $0.id == id }) else { return }
        entries[i].landedAt = at
        persist()
    }

    func remove(_ id: UUID) {
        guard let i = entries.firstIndex(where: { $0.id == id }) else { return }
        entries.remove(at: i)
        persist()
    }

    private func persist() {
        guard !entries.isEmpty else {
            isOnDisk = true
            try? writes.write(nil)
            return
        }
        let encoder = JSONEncoder()
        encoder.userInfo[.keptOnPhone] = true
        do {
            try writes.write(encoder.encode(entries))
            isOnDisk = true
        } catch {
            isOnDisk = false
        }
    }

    // MARK: The files

    private static let directory = (FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        ?? FileManager.default.temporaryDirectory).appendingPathComponent("dsul-kept", isDirectory: true)

    private static func file(_ name: String, _ userId: UUID, in directory: URL) -> URL {
        return directory.appendingPathComponent("\(name)-\(userId.uuidString.lowercased()).json")
    }

    private static var current: PlannerKeep?

    /// The app's, one object a user however many planners ask.
    static func shared(for userId: UUID) -> PlannerKeep {
        if let current, current.userId == userId { return current }
        let opened = standard(for: userId)
        current = opened
        return opened
    }

    /// `userId`'s own, after deleting any other user's.
    static func standard(for userId: UUID, in directory: URL? = nil) -> PlannerKeep {
        let place = directory ?? Self.directory
        try? FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
        #if os(iOS)
        // The server has it all; a backup needn't.
        var excluded = place
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? excluded.setResourceValues(values)
        #endif
        let mine = [file("planner", userId, in: place), file("writes", userId, in: place)]
        let names = Set(mine.map(\.lastPathComponent))
        for name in (try? FileManager.default.contentsOfDirectory(atPath: place.path)) ?? [] where !names.contains(name) {
            try? FileManager.default.removeItem(at: place.appendingPathComponent(name))
        }
        return PlannerKeep(userId: userId, planner: FileOutboxStorage(url: mine[0]),
                           writes: FileOutboxStorage(url: mine[1]))
    }

    /// `userId` signed out: nothing of theirs stays, unless the server ended
    /// the session (`keepingWrites`), and then what they haven't sent does.
    static func forget(_ userId: UUID, keepingWrites: Bool, in directory: URL? = nil) {
        let place = directory ?? Self.directory
        if directory == nil, current?.userId == userId { current = nil }
        try? FileManager.default.removeItem(at: file("planner", userId, in: place))
        if !keepingWrites { try? FileManager.default.removeItem(at: file("writes", userId, in: place)) }
    }
}
