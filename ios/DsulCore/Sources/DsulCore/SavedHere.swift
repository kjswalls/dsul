import Foundation

// hooks/use-saved-here.ts: what the line under Today's title says about
// changes the server has not had yet, or nothing, which is nearly always. It
// never says "Syncing" unless it had said "saved" first: a change that went
// through in a few seconds was never news.

public enum SavedHere: Sendable, Hashable {
    /// Waiting, and safe on this phone.
    case saved
    /// Waiting, and only while dsul runs: the phone would not keep it.
    case open
    /// On its way now.
    case syncing(Int)

    /// A change waits this long before anything is said (`SAVED_HERE_AFTER_MS`).
    public static let after: TimeInterval = 10
    /// "Syncing" is up for at least this long, or it would only flash (`SYNCING_MIN_MS`).
    public static let syncingAtLeast: TimeInterval = 1.2

    /// `savedHereText(state, 'phone')`.
    public var text: String {
        switch self {
        case .saved: return "Saved on this phone"
        case .open: return "Not saved yet. Keep dsul open."
        case .syncing(let count): return "Syncing \(count) \(count == 1 ? "change" : "changes")"
        }
    }

    public var symbol: String {
        if case .syncing = self { return "arrow.triangle.2.circlepath" }
        return "icloud.slash"
    }

    /// The hook's step from what was `said`: `waiting` changes unsent, of
    /// which `sending` are going out now, `due` once the oldest has waited
    /// `after`, `onDisk` when all of them are kept. It never takes "Syncing"
    /// down with nothing waiting: the caller does, after `syncingAtLeast`.
    public static func next(said: SavedHere?, waiting: Int, sending: Int, due: Bool, onDisk: Bool) -> SavedHere? {
        let kept: SavedHere = onDisk ? .saved : .open
        switch said {
        case .syncing?:
            return waiting > 0 && sending == 0 ? kept : said
        case .saved?, .open?:
            return sending > 0 || waiting == 0 ? .syncing(max(sending, 1)) : kept
        case nil:
            return waiting > 0 && due ? kept : nil
        }
    }
}

/// The question a sign-out asks while changes wait
/// (components/providers/unsaved-sign-out.tsx), in the phone's words.
public enum UnsentSignOutCopy {
    public static func title(_ count: Int) -> String {
        return count == 1 ? "1 change hasn\u{2019}t synced yet" : "\(count) changes haven\u{2019}t synced yet"
    }

    public static func message(_ count: Int) -> String {
        let one = count == 1
        return "\(one ? "It is" : "They are") only saved on this phone. If you sign out now, \(one ? "it" : "they") "
            + "will be lost. Stay signed in and \(one ? "it" : "they") will sync the next time you open dsul online."
    }

    public static let stay = "Stay signed in"

    public static func leave(_ count: Int) -> String {
        return "Sign out and lose \(count == 1 ? "it" : "them")"
    }
}
