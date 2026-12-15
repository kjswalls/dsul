import Foundation

// Chat on the iPhone (mobile overhaul R2-4): the wire around one turn.
//
// Port of lib/sse.ts (`parseSseLine` and `parseSseFrames`: one `data: <json>`
// line per frame, `data: [DONE]` ends it, anything unreadable is skipped), of
// lib/conversation-types.ts (`CHAT_LIMITS` and `cleanText`, the caps a turn is
// clipped to before it is sent or saved) and of lib/conversations-store.ts
// (`toTurn`, the body of one POST /api/ai/conversations/<id>/turns). The chat
// request is the shape the chat route reads from a Bearer caller
// (handoffs/iphone-chat.md): the server builds the planner context itself, so
// nothing here sends one.

/// lib/conversation-types.ts `CHAT_LIMITS`, the parts the phone sends against,
/// and the chat route's transcript caps (40 messages, 32,000 characters, the
/// newest kept).
public enum ChatLimits {
    /// One user message, in UTF-16 units.
    public static let userChars = 8_000
    /// One reply.
    public static let replyChars = 40_000
    /// A reply's action lines, at most, and each line's length.
    public static let actions = 16
    public static let actionChars = 200
    /// One PATCH `addChanges`'s counters, each at most.
    public static let changesPerCall = 20
    /// The chat request's transcript: messages, and characters in all.
    public static let messages = 40
    public static let transcriptChars = 32_000
}

/// lib/conversation-types.ts `cleanText`: at most `max` UTF-16 units, NULs
/// dropped, a lone surrogate never left at the cut. Swift strings hold no lone
/// surrogates, so the cut is by whole Characters (`clampUTF16`).
public func clipChatText(_ s: String, _ max: Int) -> String {
    guard max > 0 else { return "" }
    let t = s.contains("\u{0}") ? s.replacingOccurrences(of: "\u{0}", with: "") : s
    return clampUTF16(t, max)
}

/// One frame of the chat stream (lib/sse.ts `SseFrame`), as the phone reads
/// it. A frame may carry more than one key in future; each key read here is
/// its own event, in the order the web's store takes them.
public enum ChatFrame: Sendable, Equatable {
    /// A lookup the AI made, in dsul's words ("Looked for “dentist” (1 found)").
    case action(String)
    /// The change card (C2): the frame's `proposal`, read against the schema.
    /// A malformed one is nil: drawn as nothing.
    case proposal(ProposalDraft?)
    /// A piece of the reply; concatenate.
    case content(String)
    /// The turn failed: dsul's copy (shown, never stored) and the code
    /// (stored as the reply's `errorCode`).
    case error(message: String, code: String?)
    /// `data: [DONE]`: the stream is over.
    case done

    /// lib/sse.ts `parseSseLine`: nil for anything that is not a frame (a
    /// comment, a blank line, malformed JSON). One line may give several
    /// events (a frame with two keys), in the order action, proposal,
    /// content, error.
    public static func parse(line raw: String) -> [ChatFrame]? {
        var line = raw
        if line.hasSuffix("\r") { line.removeLast() }
        guard line.hasPrefix("data:") else { return nil }
        let payload = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
        if payload == "[DONE]" { return [.done] }
        guard !payload.isEmpty,
              let object = try? JSONSerialization.jsonObject(with: Data(payload.utf8), options: []),
              let json = object as? [String: Any]
        else { return nil }
        var frames: [ChatFrame] = []
        if let action = json["action"] as? String { frames.append(.action(action)) }
        if let proposal = json["proposal"], !(proposal is NSNull) {
            frames.append(.proposal(ProposalDraft.read(proposal)))
        }
        if let content = json["content"] as? String { frames.append(.content(content)) }
        if let error = json["error"] as? String {
            frames.append(.error(message: error, code: json["code"] as? String))
        }
        return frames
    }
}

/// lib/sse.ts `parseSseFrames`' buffer: bytes arrive in any split, a frame is
/// a whole line, and the tail is held until its newline. Events after
/// `[DONE]` are never given.
public struct ChatStreamReader: Sendable {
    private var buffer = ""
    public private(set) var isDone = false

    public init() {}

    /// The events in a chunk of the body.
    public mutating func feed(_ chunk: String) -> [ChatFrame] {
        guard !isDone else { return [] }
        buffer += chunk
        var lines = buffer.components(separatedBy: "\n")
        buffer = lines.removeLast()
        return take(lines)
    }

    /// The stream ended: a last line with no newline is still a frame.
    public mutating func finish() -> [ChatFrame] {
        guard !isDone else { return [] }
        let tail = buffer
        buffer = ""
        return take([tail])
    }

    private mutating func take(_ lines: [String]) -> [ChatFrame] {
        var out: [ChatFrame] = []
        for line in lines {
            guard let frames = ChatFrame.parse(line: line) else { continue }
            for frame in frames {
                if frame == .done {
                    isDone = true
                    return out
                }
                out.append(frame)
            }
        }
        return out
    }
}

/// Who answers: `ai.target` from /api/app/planner, sent as the body's `target`.
public enum ChatTarget: String, Sendable, Codable, Hashable {
    case model
    case openclaw
}

/// One message of the transcript the phone sends.
public struct ChatWireMessage: Sendable, Codable, Hashable {
    public var role: String
    public var content: String

    public init(role: String, content: String) {
        self.role = role
        self.content = content
    }
}

/// POST /api/chat's body from a Bearer caller (handoffs/iphone-chat.md).
public struct ChatRequestBody: Sendable, Encodable, Hashable {
    public var messages: [ChatWireMessage]
    public var target: ChatTarget
    public var conversationId: String
    public var focusItemId: String?
    public var timeZone: String?
    /// (R3) The pictures sent with the last question, this turn only
    /// (lib/chat-images.ts): at most `ChatImageLimits.count`, each within the
    /// cap, and never to OpenClaw, whose transports carry words.
    public var images: [ChatImage]

    public init(messages: [ChatWireMessage], target: ChatTarget, conversationId: UUID, focusItemId: UUID?,
                timeZone: String?, images: [ChatImage] = []) {
        self.messages = ChatRequestBody.transcript(messages)
        self.target = target
        self.conversationId = conversationId.uuidString.lowercased()
        self.focusItemId = focusItemId?.uuidString.lowercased()
        self.timeZone = timeZone
        self.images = target == .model ? Array(images.filter(\.fits).prefix(ChatImageLimits.count)) : []
    }

    /// The transcript as sent: oldest first, each message clipped to the
    /// user cap, at most 40, and 32,000 characters in all with the newest
    /// kept (the route's own caps, so nothing it would cut is sent). Empty
    /// replies (a failed or stopped turn with nothing said) are left out, as
    /// the web's `outgoingTurns` leaves them.
    public static func transcript(_ messages: [ChatWireMessage]) -> [ChatWireMessage] {
        var kept: [ChatWireMessage] = []
        var room = ChatLimits.transcriptChars
        for m in messages.reversed() {
            guard kept.count < ChatLimits.messages, room > 0 else { break }
            let clipped = clipChatText(m.content, min(ChatLimits.userChars, room))
            if clipped.isEmpty { continue }
            room -= clipped.utf16.count
            kept.append(ChatWireMessage(role: m.role, content: clipped))
        }
        return kept.reversed()
    }

    enum CodingKeys: String, CodingKey {
        case messages, target, conversationId, focusItemId, timeZone, images
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(messages, forKey: .messages)
        try c.encode(target, forKey: .target)
        try c.encode(conversationId, forKey: .conversationId)
        try c.encodeIfPresent(focusItemId, forKey: .focusItemId)
        try c.encodeIfPresent(timeZone, forKey: .timeZone)
        if !images.isEmpty { try c.encode(images, forKey: .images) }
    }
}

/// How a reply ended (chat_messages.status).
public enum ReplyStatus: String, Sendable, Codable, Hashable {
    case complete
    case stopped
    case error
}

/// One message of a turn save (lib/conversations-store.ts `toTurn`).
public struct TurnMessage: Sendable, Encodable, Hashable {
    public var id: UUID
    public var role: String
    public var content: String
    public var status: ReplyStatus?
    public var errorCode: String?
    public var replyTo: UUID?
    public var answerer: ChatTarget?
    public var actions: [String]?
    /// (R3) A question's picture count, 1...3 (lib/conversation-types.ts
    /// `cleanImageCount`); never the pictures, which are not kept.
    public var imageCount: Int? = nil

    /// The user's message: itself, and how many pictures went with it.
    public static func user(id: UUID, content: String, imageCount: Int = 0) -> TurnMessage {
        var m = TurnMessage(id: id, role: "user", content: clipChatText(content, ChatLimits.userChars), status: nil,
                            errorCode: nil, replyTo: nil, answerer: nil, actions: nil)
        if imageCount >= 1 { m.imageCount = min(imageCount, ChatImageLimits.count) }
        return m
    }

    /// The reply. A failed one keeps its code (`^[a-z_]{1,32}$`, else
    /// "client") and never its copy; any other status carries no code.
    public static func reply(id: UUID, to userId: UUID, content: String, status: ReplyStatus, errorCode: String?,
                             answerer: ChatTarget, actions: [String]) -> TurnMessage {
        let cleanActions = actions.prefix(ChatLimits.actions).map { clipChatText($0, ChatLimits.actionChars) }
            .filter { !$0.isEmpty }
        return TurnMessage(id: id, role: "assistant", content: clipChatText(content, ChatLimits.replyChars),
                           status: status, errorCode: status == .error ? replyErrorCode(errorCode) : nil,
                           replyTo: userId, answerer: answerer, actions: cleanActions.isEmpty ? nil : Array(cleanActions))
    }

    /// lib/conversations-store.ts `replyErrorCode`: the chat code when it
    /// fits chat_messages' check, else "client".
    public static func replyErrorCode(_ code: String?) -> String {
        guard let code, (1...32).contains(code.count),
              code.unicodeScalars.allSatisfy({ ($0.value >= 97 && $0.value <= 122) || $0 == "_" })
        else { return "client" }
        return code
    }

    enum CodingKeys: String, CodingKey {
        case id, role, content, status, errorCode, replyTo, answerer, actions, imageCount
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id.uuidString.lowercased(), forKey: .id)
        try c.encode(role, forKey: .role)
        try c.encode(content, forKey: .content)
        guard role == "assistant" else {
            try c.encodeIfPresent(imageCount, forKey: .imageCount)
            return
        }
        try c.encode(status, forKey: .status)
        if let errorCode { try c.encode(errorCode, forKey: .errorCode) } else { try c.encodeNil(forKey: .errorCode) }
        try c.encodeIfPresent(replyTo?.uuidString.lowercased(), forKey: .replyTo)
        try c.encodeIfPresent(answerer, forKey: .answerer)
        try c.encodeIfPresent(actions, forKey: .actions)
    }
}

/// POST /api/ai/conversations/<id>/turns's body: the owner (the token's
/// user), `create` on the conversation's first write only, and the turn.
public struct TurnSaveBody: Sendable, Encodable, Hashable {
    public struct Create: Sendable, Encodable, Hashable {
        /// The item an item conversation is about, else nil.
        public var itemId: UUID?
        /// The item's title, or "" for the server's own from the first message.
        public var title: String

        public init(itemId: UUID?, title: String) {
            self.itemId = itemId
            self.title = title
        }

        enum CodingKeys: String, CodingKey { case itemId, title }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            if let itemId { try c.encode(itemId.uuidString.lowercased(), forKey: .itemId) } else { try c.encodeNil(forKey: .itemId) }
            try c.encode(title, forKey: .title)
        }
    }

    public var ownerId: UUID
    public var create: Create?
    public var messages: [TurnMessage]

    public init(ownerId: UUID, create: Create?, messages: [TurnMessage]) {
        self.ownerId = ownerId
        self.create = create
        self.messages = messages
    }

    enum CodingKeys: String, CodingKey { case ownerId, create, messages }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(ownerId.uuidString.lowercased(), forKey: .ownerId)
        try c.encodeIfPresent(create, forKey: .create)
        try c.encode(messages, forKey: .messages)
    }

    /// The messages one finished turn saves: the user's, and the reply unless
    /// it was stopped before anything came (then the user's alone).
    public static func turn(user: TurnMessage, reply: TurnMessage?) -> [TurnMessage] {
        guard let reply else { return [user] }
        if reply.status == .stopped && reply.content.isEmpty { return [user] }
        return [user, reply]
    }
}

/// What the turns route said, as the phone acts on it.
public enum TurnSaveAnswer: Sendable, Equatable {
    /// Saved (or already saved: a retry is `inserted: 0`).
    case saved
    /// 409 conflict: the item already has its conversation. Rebind and retry.
    case rebind(UUID)
    /// 503 `unavailable` with no `Retry-After`: migration 057 is missing, so
    /// saving is off for the session; chat goes on.
    case latchOff
    /// A 503 that is a blip: `auth_unavailable` (Auth could not be asked about
    /// the token), anything carrying `Retry-After`, or a bare platform 503.
    /// Retried once later (the ids make a retry land once), never a latch.
    case blip
    /// 403 (a foreign owner), 404, 400, 429: dropped.
    case dropped

    /// Reads a status, body and `Retry-After` (handoffs/iphone-chat.md,
    /// "Saving the turn"). Only the route's own `unavailable` word, sent
    /// without `Retry-After`, turns saving off: the web's rule
    /// (lib/conversations-store.ts latches on that word alone).
    public static func read(status: Int, body: Data, retryAfter: String? = nil) -> TurnSaveAnswer {
        if (200..<300).contains(status) { return .saved }
        let json = (try? JSONSerialization.jsonObject(with: body, options: [])) as? [String: Any]
        let error = json?["error"] as? String
        if status == 503 {
            return error == "unavailable" && retryAfter == nil ? .latchOff : .blip
        }
        if status == 409, error == "conflict",
           let raw = json?["conversationId"] as? String, let id = UUID(uuidString: raw) {
            return .rebind(id)
        }
        return .dropped
    }
}

/// lib/conversation-types.ts `ConversationChanges`: what accepted cards did,
/// counted (each 0...`ChatLimits.changesPerCall` in one PATCH).
public struct ConversationChanges: Sendable, Hashable, Codable {
    public var added: Int
    public var steps: Int
    public var moved: Int
    public var changed: Int

    public init(added: Int = 0, steps: Int = 0, moved: Int = 0, changed: Int = 0) {
        self.added = added
        self.steps = steps
        self.moved = moved
        self.changed = changed
    }

    public var isEmpty: Bool { added + steps + moved + changed == 0 }

    /// PATCH /api/ai/conversations/<id>'s body: `{"addChanges":{…}}`, the
    /// non-zero counters only.
    public var patchBody: [String: [String: Int]] {
        var parts: [String: Int] = [:]
        if added > 0 { parts["added"] = added }
        if steps > 0 { parts["steps"] = steps }
        if moved > 0 { parts["moved"] = moved }
        if changed > 0 { parts["changed"] = changed }
        return ["addChanges": parts]
    }
}

/// A chat error code (lib/ai-types.ts `ChatErrorCode`) as plain words, for
/// the failures the phone meets before any frame: an answer it could not
/// reach, or one with no copy of its own. The server's own copy is shown
/// when it sends one.
public enum ChatCopy {
    public static let offline = "Couldn\u{2019}t reach dsul. Check your connection and try again."
    public static let failed = "That didn\u{2019}t go through. Try again in a moment."
    public static let notConnected = "No model is connected. Connect one in Settings on your computer."
    public static let empty = "No answer came back. Try asking again."
    public static let stopped = "Stopped."
    public static let computerOnly = "Do this one on your computer"
    public static let gone = "Not in your planner now"

    /// The line for a code when the server sent no words.
    public static func line(for code: String?) -> String {
        switch code {
        case "not_connected": notConnected
        case "empty": empty
        case "offline": offline
        default: failed
        }
    }
}
