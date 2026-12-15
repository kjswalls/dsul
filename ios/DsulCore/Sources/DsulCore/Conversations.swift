import Foundation

// (Mobile overhaul R3) History on the iPhone: the saved conversations and one
// thread, as GET /api/ai/conversations and GET /api/ai/conversations/<id>
// answer them (lib/conversation-types.ts `ConversationListResponse`,
// `ThreadResponse`, `ConversationSummary`, `StoredMessage`; routes in
// app/api/ai/conversations/), read leniently: a row that can't be read is
// dropped rather than failing the list.

/// One History row.
public struct ConversationSummary: Sendable, Hashable, Identifiable, Decodable {
    public var id: UUID
    public var itemId: UUID?
    public var title: String
    public var starred: Bool
    public var messageCount: Int
    /// As Postgres wrote it; `lastAt` reads it.
    public var lastMessageAt: String

    public init(id: UUID, itemId: UUID? = nil, title: String, starred: Bool = false, messageCount: Int = 0,
                lastMessageAt: String) {
        self.id = id
        self.itemId = itemId
        self.title = title
        self.starred = starred
        self.messageCount = messageCount
        self.lastMessageAt = lastMessageAt
    }

    enum CodingKeys: String, CodingKey { case id, itemId, title, starred, messageCount, lastMessageAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let id = UUID(uuidString: try c.decode(String.self, forKey: .id)) else {
            throw DecodingError.dataCorruptedError(forKey: .id, in: c, debugDescription: "not a uuid")
        }
        self.id = id
        itemId = ((try? c.decodeIfPresent(String.self, forKey: .itemId)) ?? nil).flatMap { UUID(uuidString: $0) }
        title = ((try? c.decodeIfPresent(String.self, forKey: .title)) ?? nil) ?? ""
        starred = ((try? c.decodeIfPresent(Bool.self, forKey: .starred)) ?? nil) ?? false
        messageCount = ((try? c.decodeIfPresent(Int.self, forKey: .messageCount)) ?? nil) ?? 0
        lastMessageAt = ((try? c.decodeIfPresent(String.self, forKey: .lastMessageAt)) ?? nil) ?? ""
    }

    /// When the last message came, nil when unreadable.
    public var lastAt: Date? { parseTimestamp(lastMessageAt) }
}

/// A page of History (`starred` on the first page only).
public struct ConversationPage: Sendable, Hashable, Decodable {
    public var conversations: [ConversationSummary]
    public var starred: [ConversationSummary]
    public var nextCursor: String?

    public init(conversations: [ConversationSummary], starred: [ConversationSummary] = [], nextCursor: String? = nil) {
        self.conversations = conversations
        self.starred = starred
        self.nextCursor = nextCursor
    }

    enum CodingKeys: String, CodingKey { case conversations, starred, nextCursor }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        conversations = try c.decode([Lenient<ConversationSummary>].self, forKey: .conversations).compactMap(\.value)
        starred = ((try? c.decodeIfPresent([Lenient<ConversationSummary>].self, forKey: .starred)) ?? nil)?
            .compactMap(\.value) ?? []
        nextCursor = (try? c.decodeIfPresent(String.self, forKey: .nextCursor)) ?? nil
    }
}

/// One saved message (`StoredMessage`), the parts the phone draws.
public struct StoredChatMessage: Sendable, Hashable, Decodable {
    public var id: UUID
    public var role: String
    public var content: String
    /// "complete" | "stopped" | "error".
    public var status: String
    public var errorCode: String?
    public var replyTo: UUID?
    public var actions: [String]
    public var imageCount: Int

    public init(id: UUID, role: String, content: String, status: String = "complete", errorCode: String? = nil,
                replyTo: UUID? = nil, actions: [String] = [], imageCount: Int = 0) {
        self.id = id
        self.role = role
        self.content = content
        self.status = status
        self.errorCode = errorCode
        self.replyTo = replyTo
        self.actions = actions
        self.imageCount = imageCount
    }

    enum CodingKeys: String, CodingKey { case id, role, content, status, errorCode, replyTo, actions, imageCount }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let id = UUID(uuidString: try c.decode(String.self, forKey: .id)) else {
            throw DecodingError.dataCorruptedError(forKey: .id, in: c, debugDescription: "not a uuid")
        }
        let role = try c.decode(String.self, forKey: .role)
        guard role == "user" || role == "assistant" else {
            throw DecodingError.dataCorruptedError(forKey: .role, in: c, debugDescription: "unknown role")
        }
        self.id = id
        self.role = role
        content = ((try? c.decodeIfPresent(String.self, forKey: .content)) ?? nil) ?? ""
        status = ((try? c.decodeIfPresent(String.self, forKey: .status)) ?? nil) ?? "complete"
        errorCode = (try? c.decodeIfPresent(String.self, forKey: .errorCode)) ?? nil
        replyTo = ((try? c.decodeIfPresent(String.self, forKey: .replyTo)) ?? nil).flatMap { UUID(uuidString: $0) }
        actions = ((try? c.decodeIfPresent([String].self, forKey: .actions)) ?? nil) ?? []
        imageCount = min(max(((try? c.decodeIfPresent(Int.self, forKey: .imageCount)) ?? nil) ?? 0, 0),
                         ChatImageLimits.count)
    }
}

/// One thread: its summary and its messages, oldest first.
public struct ConversationThread: Sendable, Hashable, Decodable {
    public var conversation: ConversationSummary
    public var messages: [StoredChatMessage]
    public var hasEarlier: Bool

    public init(conversation: ConversationSummary, messages: [StoredChatMessage], hasEarlier: Bool = false) {
        self.conversation = conversation
        self.messages = messages
        self.hasEarlier = hasEarlier
    }

    enum CodingKeys: String, CodingKey { case conversation, messages, hasEarlier }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        conversation = try c.decode(ConversationSummary.self, forKey: .conversation)
        messages = try c.decode([Lenient<StoredChatMessage>].self, forKey: .messages).compactMap(\.value)
        hasEarlier = ((try? c.decodeIfPresent(Bool.self, forKey: .hasEarlier)) ?? nil) ?? false
    }
}

/// GET /api/ai/conversations?itemId=: the item's one conversation, or none.
public struct ItemConversationAnswer: Sendable, Hashable, Decodable {
    public var conversations: [ConversationSummary]

    enum CodingKeys: String, CodingKey { case conversations }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        conversations = try c.decode([Lenient<ConversationSummary>].self, forKey: .conversations).compactMap(\.value)
    }
}

/// An element that decodes to nil rather than failing its array.
struct Lenient<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: Decoder) throws { value = try? T(from: decoder) }
}

/// The History list: every row from `pages` (starred ones too) once, newest
/// last message first; a row whose time can't be read sorts last.
public func historyRows(_ pages: [ConversationPage]) -> [ConversationSummary] {
    var seen = Set<UUID>()
    var rows: [ConversationSummary] = []
    for page in pages {
        for row in page.starred + page.conversations where seen.insert(row.id).inserted { rows.append(row) }
    }
    return rows.enumerated().sorted { a, b in
        let x = a.element.lastAt, y = b.element.lastAt
        switch (x, y) {
        case let (x?, y?): return x != y ? x > y : a.offset < b.offset
        case (.some, nil): return true
        case (nil, .some): return false
        case (nil, nil): return a.offset < b.offset
        }
    }.map(\.element)
}

/// The words History and an opened thread use.
public enum HistoryCopy {
    public static let title = "History"
    public static let empty = "No saved chats yet."
    public static let failed = "Couldn\u{2019}t load your chats. Pull down to try again."
    public static let threadFailed = "Couldn\u{2019}t open that chat. Try again in a moment."
    public static let deleteFailed = "That chat wasn\u{2019}t deleted. Try again in a moment."
    public static let deleteTitle = "Delete this chat?"
    public static let deleteMessage = "It goes for good, on every device. Your planner is not changed."
    public static let sample = "Chats you have while signed in are saved here."
    public static let untitled = "New chat"
    public static let earlier = "Earlier messages are on your computer."
}
