import Foundation
import Testing
@testable import DsulCore

/// History and pictures on the iPhone (Conversations.swift, ChatImages.swift).
@Suite struct ConversationsTests {
    @Test func aPageReadsLenientlyAndSortsNewestFirst() throws {
        let json = """
        {"conversations":[
          {"id":"00000000-0000-4000-8000-000000000001","itemId":null,"title":"Plan the week","renamed":false,
           "starred":false,"answerer":"model","openclawSeen":false,"changes":{"added":0,"steps":0,"moved":0,"changed":0},
           "messageCount":4,"lastMessageAt":"2026-12-13T10:00:00.123456+00:00","createdAt":"2026-12-13T09:00:00Z"},
          {"id":"not-a-uuid","title":"x"},
          {"id":"00000000-0000-4000-8000-000000000002","itemId":"00000000-0000-4000-8000-0000000000aa",
           "title":"Dentist","starred":false,"messageCount":2,"lastMessageAt":"2026-12-14T08:00:00Z"}
        ],
        "starred":[{"id":"00000000-0000-4000-8000-000000000003","title":"Old","starred":true,
                    "lastMessageAt":"2026-11-01T08:00:00Z"}],
        "nextCursor":"abc"}
        """
        let page = try JSONDecoder().decode(ConversationPage.self, from: Data(json.utf8))
        #expect(page.conversations.count == 2)
        #expect(page.nextCursor == "abc")
        #expect(page.conversations[1].itemId == UUID(uuidString: "00000000-0000-4000-8000-0000000000aa"))
        let rows = historyRows([page, page])
        #expect(rows.map(\.title) == ["Dentist", "Plan the week", "Old"])
    }

    @Test func aThreadReadsItsMessages() throws {
        let json = """
        {"conversation":{"id":"00000000-0000-4000-8000-000000000001","title":"t","lastMessageAt":"2026-12-13T10:00:00Z"},
         "messages":[
          {"id":"00000000-0000-4000-8000-000000000011","pos":1,"role":"user","content":"Hi","status":"complete",
           "errorCode":null,"replyTo":null,"answerer":null,"model":null,"createdAt":"x","imageCount":2},
          {"id":"00000000-0000-4000-8000-000000000012","pos":2,"role":"assistant","content":"","status":"error",
           "errorCode":"quota","replyTo":"00000000-0000-4000-8000-000000000011","actions":["Looked"]},
          {"id":"00000000-0000-4000-8000-000000000013","role":"system","content":"?"}
         ],"hasEarlier":true}
        """
        let thread = try JSONDecoder().decode(ConversationThread.self, from: Data(json.utf8))
        #expect(thread.messages.count == 2)
        #expect(thread.messages[0].imageCount == 2)
        #expect(thread.messages[1].errorCode == "quota")
        #expect(thread.messages[1].actions == ["Looked"])
        #expect(thread.messages[1].replyTo == thread.messages[0].id)
        #expect(thread.hasEarlier)
    }

    @Test func picturesKeepToTheWebsCaps() throws {
        #expect(ChatImageLimits.fits(bytes: 750_000))
        #expect(!ChatImageLimits.fits(bytes: 750_001))
        let big = ChatImageLimits.scaled(width: 4032, height: 3024)
        #expect(big.width == 1568 && big.height == 1176)
        let small = ChatImageLimits.scaled(width: 800, height: 600)
        #expect(small.width == 800 && small.height == 600)
        let picture = ChatImage(jpeg: Data([1, 2, 3, 4]))
        #expect(picture.fits && picture.mediaType == "image/jpeg")
        let id = UUID(uuidString: "00000000-0000-4000-8000-000000000001")!
        let four = Array(repeating: picture, count: 4)
        let body = ChatRequestBody(messages: [ChatWireMessage(role: "user", content: "What is this?")], target: .model,
                                   conversationId: id, focusItemId: nil, timeZone: nil, images: four)
        #expect(body.images.count == 3)
        let openclaw = ChatRequestBody(messages: [ChatWireMessage(role: "user", content: "x")], target: .openclaw,
                                       conversationId: id, focusItemId: nil, timeZone: nil, images: four)
        #expect(openclaw.images.isEmpty)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let user = String(decoding: try encoder.encode(TurnMessage.user(id: id, content: "x", imageCount: 2)), as: UTF8.self)
        #expect(user == "{\"content\":\"x\",\"id\":\"00000000-0000-4000-8000-000000000001\",\"imageCount\":2,\"role\":\"user\"}")
        let plain = String(decoding: try encoder.encode(TurnMessage.user(id: id, content: "x")), as: UTF8.self)
        #expect(!plain.contains("imageCount"))
        #expect(chatImageCountLabel(1) == "1 image")
    }
}
