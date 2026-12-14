import Foundation
import Testing
@testable import DsulCore

/// Chat on the iPhone (ChatWire.swift): the stream's frames as lib/sse.ts
/// reads them, the caps, and the turn save's body as
/// lib/conversations-store.ts `toTurn` sends it.
@Suite struct ChatWireTests {
    @Test func framesInOrderAndDoneEndsTheRead() {
        var reader = ChatStreamReader()
        var got = reader.feed("data: {\"action\":\"Looked for \\\"dentist\\\" (1 found)\"}\n\n")
        got += reader.feed("data: {\"content\":\"I can \"}\n\ndata: {\"conte")
        got += reader.feed("nt\":\"move it\"}\n\n: a comment\n\ndata: not json\n\ndata: [DONE]\n\ndata: {\"content\":\"late\"}\n\n")
        #expect(got == [.action("Looked for \"dentist\" (1 found)"), .content("I can "), .content("move it")])
        #expect(reader.isDone)
        #expect(reader.feed("data: {\"content\":\"more\"}\n").isEmpty)
    }

    @Test func aLastLineWithNoNewlineIsStillAFrame() {
        var reader = ChatStreamReader()
        #expect(reader.feed("data: {\"content\":\"hi\"}").isEmpty)
        #expect(reader.finish() == [.content("hi")])
    }

    @Test func errorFramesCarryTheCodeAndUnknownKeysAreSkipped() {
        #expect(ChatFrame.parse(line: "data: {\"error\":\"Your key was turned down.\",\"code\":\"auth\"}")
            == [.error(message: "Your key was turned down.", code: "auth")])
        #expect(ChatFrame.parse(line: "data: {\"something\":1}") == [])
        #expect(ChatFrame.parse(line: "event: x") == nil)
        #expect(ChatFrame.parse(line: "data: {\"content\":\"a\"}\r") == [.content("a")])
    }

    @Test func aProposalFrameIsReadOrDrawnAsNothing() {
        let good = "data: {\"proposal\":{\"summary\":\"Dentist moved\",\"operations\":[{\"kind\":\"update\",\"itemId\":\"9a1b\",\"startDate\":\"2026-12-21\"}]}}"
        guard case .proposal(let draft)? = ChatFrame.parse(line: good)?.first else {
            Issue.record("no proposal frame")
            return
        }
        #expect(draft?.summary == "Dentist moved")
        let bad = "data: {\"proposal\":{\"summary\":\"x\",\"operations\":[{\"kind\":\"teleport\"}]}}"
        #expect(ChatFrame.parse(line: bad) == [.proposal(nil)])
    }

    @Test func clippingIsByUTF16AndKeepsWholeCharacters() {
        #expect(clipChatText("abc\u{0}def", 4) == "abcd")
        #expect(clipChatText("ab\u{1F600}", 3) == "ab")
        #expect(clipChatText(String(repeating: "x", count: 9_000), ChatLimits.userChars).utf16.count == 8_000)
    }

    @Test func theTranscriptKeepsTheNewestWithinTheCaps() {
        let many = (0..<50).map { ChatWireMessage(role: $0 % 2 == 0 ? "user" : "assistant", content: "m\($0)") }
        let kept = ChatRequestBody.transcript(many)
        #expect(kept.count == 40)
        #expect(kept.last?.content == "m49")
        let long = [ChatWireMessage(role: "user", content: String(repeating: "a", count: 8_000)),
                    ChatWireMessage(role: "assistant", content: ""),
                    ChatWireMessage(role: "user", content: String(repeating: "b", count: 8_000)),
                    ChatWireMessage(role: "assistant", content: String(repeating: "c", count: 8_000)),
                    ChatWireMessage(role: "user", content: String(repeating: "d", count: 8_000)),
                    ChatWireMessage(role: "user", content: String(repeating: "e", count: 9_000))]
        let clipped = ChatRequestBody.transcript(long)
        #expect(clipped.map(\.content.first) == ["b", "c", "d", "e"])
        #expect(clipped.reduce(0) { $0 + $1.content.utf16.count } == 32_000)
    }

    @Test func theChatBodySendsLowercaseIdsAndNoContext() throws {
        let conv = UUID(uuidString: "3F0C0000-0000-4000-8000-000000000001")!
        let item = UUID(uuidString: "9A1B0000-0000-4000-8000-000000000002")!
        let body = ChatRequestBody(messages: [ChatWireMessage(role: "user", content: "What's on today?")],
                                   target: .model, conversationId: conv, focusItemId: item, timeZone: "Europe/London")
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as! [String: Any]
        #expect(json["conversationId"] as? String == "3f0c0000-0000-4000-8000-000000000001")
        #expect(json["focusItemId"] as? String == "9a1b0000-0000-4000-8000-000000000002")
        #expect(json["target"] as? String == "model")
        #expect(json["context"] == nil)
        let none = ChatRequestBody(messages: [], target: .openclaw, conversationId: conv, focusItemId: nil, timeZone: nil)
        let bare = try JSONSerialization.jsonObject(with: JSONEncoder().encode(none)) as! [String: Any]
        #expect(bare["focusItemId"] == nil)
        #expect(bare["target"] as? String == "openclaw")
    }

    @Test func aFailedReplySavesItsCodeNeverItsCopy() throws {
        let owner = UUID(), userId = UUID(), replyId = UUID()
        let user = TurnMessage.user(id: userId, content: "Move the dentist")
        let failed = TurnMessage.reply(id: replyId, to: userId, content: "", status: .error, errorCode: "upstream",
                                       answerer: .model, actions: [])
        let body = TurnSaveBody(ownerId: owner, create: .init(itemId: nil, title: ""),
                                messages: TurnSaveBody.turn(user: user, reply: failed))
        let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as! [String: Any]
        #expect(json["ownerId"] as? String == owner.uuidString.lowercased())
        let create = json["create"] as! [String: Any]
        #expect(create["itemId"] is NSNull)
        #expect(create["title"] as? String == "")
        let messages = json["messages"] as! [[String: Any]]
        #expect(messages.count == 2)
        #expect(messages[0]["status"] == nil)
        #expect(messages[0]["role"] as? String == "user")
        #expect(messages[1]["status"] as? String == "error")
        #expect(messages[1]["errorCode"] as? String == "upstream")
        #expect(messages[1]["content"] as? String == "")
        #expect(messages[1]["replyTo"] as? String == userId.uuidString.lowercased())
        #expect(messages[1]["answerer"] as? String == "model")
        #expect(TurnMessage.replyErrorCode("Bad Code!") == "client")
        #expect(TurnMessage.replyErrorCode(nil) == "client")
    }

    @Test func aStoppedReplyWithNothingSavesTheQuestionAlone() {
        let userId = UUID()
        let user = TurnMessage.user(id: userId, content: "Hi")
        let stopped = TurnMessage.reply(id: UUID(), to: userId, content: "", status: .stopped, errorCode: "x",
                                        answerer: .model, actions: [])
        #expect(TurnSaveBody.turn(user: user, reply: stopped) == [user])
        #expect(stopped.errorCode == nil)
        let partial = TurnMessage.reply(id: UUID(), to: userId, content: "I can", status: .stopped, errorCode: nil,
                                        answerer: .model, actions: [])
        #expect(TurnSaveBody.turn(user: user, reply: partial).count == 2)
    }

    @Test func repliesAndActionsAreClippedToTheCaps() {
        let actions = (0..<20).map { _ in String(repeating: "a", count: 300) }
        let reply = TurnMessage.reply(id: UUID(), to: UUID(), content: String(repeating: "r", count: 41_000),
                                      status: .complete, errorCode: nil, answerer: .model, actions: actions)
        #expect(reply.content.utf16.count == 40_000)
        #expect(reply.actions?.count == 16)
        #expect(reply.actions?.first?.count == 200)
        #expect(TurnMessage.user(id: UUID(), content: String(repeating: "u", count: 9_000)).content.count == 8_000)
    }

    @Test func theTurnsRoutesAnswers() {
        let other = UUID()
        let conflict = Data("{\"error\":\"conflict\",\"conversationId\":\"\(other.uuidString.lowercased())\"}".utf8)
        #expect(TurnSaveAnswer.read(status: 200, body: Data()) == .saved)
        #expect(TurnSaveAnswer.read(status: 409, body: conflict) == .rebind(other))
        // Only the route's own `unavailable`, without Retry-After, is the
        // missing migration that turns saving off.
        let missing = Data("{\"error\":\"unavailable\"}".utf8)
        #expect(TurnSaveAnswer.read(status: 503, body: missing) == .latchOff)
        // Auth that could not be asked about the token is a blip, never a latch.
        let blip = Data("{\"error\":\"auth_unavailable\"}".utf8)
        #expect(TurnSaveAnswer.read(status: 503, body: blip, retryAfter: "5") == .blip)
        #expect(TurnSaveAnswer.read(status: 503, body: blip) == .blip)
        // An older server's blip said `unavailable` with Retry-After.
        #expect(TurnSaveAnswer.read(status: 503, body: missing, retryAfter: "5") == .blip)
        // A bare platform 503 is a 5xx, as on the web.
        #expect(TurnSaveAnswer.read(status: 503, body: Data()) == .blip)
        #expect(TurnSaveAnswer.read(status: 403, body: Data()) == .dropped)
        #expect(TurnSaveAnswer.read(status: 429, body: Data()) == .dropped)
    }

    @Test func theTallyPatchSendsOnlyNonZeroCounters() {
        #expect(ConversationChanges(added: 1, moved: 2).patchBody == ["addChanges": ["added": 1, "moved": 2]])
        #expect(ConversationChanges().isEmpty)
    }

    @Test func noCopyHasAnEmDashOrAName() {
        for line in [ChatCopy.offline, ChatCopy.failed, ChatCopy.notConnected, ChatCopy.empty, ChatCopy.stopped,
                     ChatCopy.computerOnly, ChatCopy.gone] {
            #expect(!line.contains("\u{2014}"))
            #expect(!line.contains("Beacon"))
        }
    }
}
