import Foundation

// The phone's first run and empty screens (mobile overhaul phase 6, the spec's
// "Settings, Search, first run, empty screens"; mock #d-r16): the F2 tour's
// cards, the one-time hints and when each is due, the Q1 empty lines and the
// day done's words. The tour's end is user_settings.onboarding_completed, the
// web's own flag; a hint seen joins user_settings.dismissed_nudges under the
// ids lib/app-api.ts `PHONE_HINT_NUDGES` names, which the phone web uses too,
// so a hint seen on one never shows on the other.

/// The F2 tour.
public enum FirstRun {
    /// Is the tour due? Signed in, after the first read, only while the
    /// account says it has not finished it (`onboardingCompleted == false`):
    /// an older server's nil, like the web's failed read, reads as done.
    /// `endedHere` is this planner's own latch, so a read that raced the
    /// write never brings the tour back.
    public static func tourDue(_ settings: PlannerSettings, isLive: Bool, hasLoaded: Bool, endedHere: Bool) -> Bool {
        return isLive && hasLoaded && !endedHere && settings.onboardingCompleted == false
    }

    /// One card: its heading, its words, and what it ends on.
    public struct Card: Sendable, Hashable {
        public enum Sample: Sendable, Hashable {
            /// Card 1: a leftover from earlier, today's row, the field typed in.
            case capture
            /// Card 2: three rows waiting in Braindump.
            case braindump
            /// Card 3 with chat: a question and the change it proposes.
            case ask
            /// Card 3 with nothing connected: who it works with.
            case providers
        }

        public let title: String
        public let body: String
        public let sample: Sample
        /// The last card says Start; the others Next, with Skip beside.
        public let isLast: Bool
        /// Set up AI, beside Start, on the no-model card only.
        public let offersSetUp: Bool
    }

    /// Who "Bring your own AI." names (the web's Settings > AI providers, and
    /// OpenClaw by its own name).
    public static let providers = ["OpenAI", "Anthropic", "Google Gemini", "OpenRouter", "OpenClaw"]

    /// The three cards. The third follows the planner's `ai.chat`.
    public static func cards(chatAvailable: Bool) -> [Card] {
        let third: Card = chatAvailable
            ? Card(title: "Ask about your day.",
                   body: "Ask can move things, break a task into steps or plan your week. Every change shows first, and can be undone.",
                   sample: .ask, isLast: true, offersSetUp: false)
            : Card(title: "Bring your own AI.",
                   body: "Connect the AI you already use and ask about your day. It\u{2019}s optional: dsul works the same without it, and you can set it up later in Settings.",
                   sample: .providers, isLast: true, offersSetUp: true)
        return [
            Card(title: "Get it out of your head.",
                 body: "Type anything in the field, half thoughts too. What doesn\u{2019}t get done waits at the top of tomorrow as From earlier, never as a pile of overdue.",
                 sample: .capture, isLast: false, offersSetUp: false),
            Card(title: "A place for the rest.",
                 body: "Things with no day yet wait in Braindump, the drawer behind the top left key. Drag one up when it\u{2019}s time.",
                 sample: .braindump, isLast: false, offersSetUp: false),
            third,
        ]
    }
}

/// A one-time hint, shown once per account, the first time it applies, and
/// never before the tour is done. The raw value is the permanent id stored in
/// dismissed_nudges: add, never rename.
public enum PhoneHint: String, CaseIterable, Sendable, Hashable {
    /// The first time Today shows a row with a box.
    case tick = "phone.hint.tick"
    /// The first time Today shows two rows that swipe.
    case swipe = "phone.hint.swipe"
    /// The first time something is waiting with no day.
    case drawer = "phone.hint.drawer"

    public var id: String { rawValue }

    public var text: String {
        switch self {
        case .tick: "Tap the box when it\u{2019}s done"
        case .swipe: "Swipe a row right for Braindump, left for tomorrow"
        case .drawer: "Things with no day wait in Braindump, behind the top left key"
        }
    }

    /// The hint's dismiss word.
    public static let dismissWord = "Got it"

    /// What Today shows right now, as the hints read it.
    public struct Scene: Sendable, Hashable {
        /// Rows on today with a box to tick.
        public var tickableRows: Int
        /// Rows on today that a sideways swipe sorts (List and Buckets).
        public var swipeableRows: Int
        /// Items waiting in Braindump.
        public var braindump: Int

        public init(tickableRows: Int, swipeableRows: Int, braindump: Int) {
            self.tickableRows = tickableRows
            self.swipeableRows = swipeableRows
            self.braindump = braindump
        }
    }

    /// The one hint to show, or nil. Nothing while the tour is still due or
    /// the dismissed set is unread (nil): a hint that can't prove it hasn't
    /// shown must not show, as on the web. `shown` is this planner's own set,
    /// so a hint written but not yet read back never repeats. One at a time,
    /// in declaration order.
    public static func due(dismissed: [String]?, shown: Set<String>, tourDone: Bool, scene: Scene) -> PhoneHint? {
        guard tourDone, let dismissed else { return nil }
        let spent = Set(dismissed).union(shown)
        for hint in allCases where !spent.contains(hint.id) {
            switch hint {
            case .tick where scene.tickableRows >= 1: return hint
            case .swipe where scene.swipeableRows >= 2: return hint
            case .drawer where scene.braindump >= 1: return hint
            default: continue
            }
        }
        return nil
    }
}

/// The Q1 empty screens: one plain line, and one thing to do as a link.
public enum EmptyLines {
    public static let nothingPlanned = "Nothing planned."
    public static let nothingThisWeek = "Nothing planned this week."

    /// The line under it, split so the link can be drawn as one: "Type below,
    /// or " + "bring 3 in from Braindump" + ".". With Braindump empty there is
    /// no link: "Type below.".
    public struct Tail: Sendable, Hashable {
        public let lead: String
        public let link: String?
        public let end: String
    }

    public static func tail(braindump: Int) -> Tail {
        guard braindump > 0 else { return Tail(lead: "Type below.", link: nil, end: "") }
        let n = min(3, braindump)
        let what = n == 1 ? "bring one in from Braindump" : "bring \(n) in from Braindump"
        return Tail(lead: "Type below, or ", link: what, end: ".")
    }
}

/// The day done (phone), mock #d-r16 "Day done".
public enum DayDoneCopy {
    public static let title = "That\u{2019}s the day."

    /// "All 9 done. Tomorrow has 4 so far."
    public static func countLine(done: Int, tomorrow: Int) -> String {
        let first = done == 1 ? "The one thing is done." : "All \(done) done."
        guard tomorrow > 0 else { return first }
        return first + " Tomorrow has \(tomorrow) so far."
    }

    /// The fold's head: "Done · 9".
    public static func foldTitle(_ done: Int) -> String {
        "Done \u{00B7} \(done)"
    }
}
