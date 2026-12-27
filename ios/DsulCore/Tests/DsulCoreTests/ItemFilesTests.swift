import Foundation
import Testing
import DsulCore

/// Files on an item: lib/item-files.ts's words and sums, and the answers of
/// lib/app-item-files.ts as tests/unit/app-item-files.test.ts has them.
@Suite struct ItemFilesTests {
    @Test func sizesReadAsTheWebsDo() {
        #expect(itemFileSizeLabel(820) == "820 B")
        #expect(itemFileSizeLabel(1024) == "1 KB")
        #expect(itemFileSizeLabel(1500) == "1 KB")
        #expect(itemFileSizeLabel(12_800) == "13 KB")
        #expect(itemFileSizeLabel(1024 * 1024) == "1 MB")
        #expect(itemFileSizeLabel(3_565_158) == "3.4 MB")
    }

    @Test func badgesAreTheExtensionOrPDFOrFILE() {
        #expect(itemFileBadge(name: "report.pdf", mime: "application/pdf") == "PDF")
        #expect(itemFileBadge(name: "notes.docx", mime: "application/octet-stream") == "DOCX")
        #expect(itemFileBadge(name: "archive.tar.gz", mime: "") == "GZ")
        #expect(itemFileBadge(name: "long.markdown", mime: "text/markdown") == "FILE")
        #expect(itemFileBadge(name: "scan", mime: "application/pdf") == "PDF")
        #expect(itemFileBadge(name: ".env", mime: "") == "FILE")
    }

    @Test func onlyRasterPicturesAreThumbnails() {
        #expect(itemFileIsThumbable("image/jpeg"))
        #expect(itemFileIsThumbable("image/webp"))
        #expect(!itemFileIsThumbable("image/svg+xml"))
        #expect(!itemFileIsThumbable("image/heic"))
        #expect(!itemFileIsThumbable("application/pdf"))
    }

    @Test func refusalsAreTheWebsWords() {
        #expect(ItemFileRefusal.check(size: 0) == .empty)
        #expect(ItemFileRefusal.check(size: ItemFileLimits.bytes + 1) == .tooBig)
        #expect(ItemFileRefusal.check(size: ItemFileLimits.bytes) == nil)
        #expect(ItemFileRefusal(code: "item_full") == .itemFull)
        #expect(ItemFileRefusal(code: "account_full") == .accountFull)
        #expect(ItemFileRefusal(code: "size_mismatch") == .failed)
        #expect(ItemFileRefusal.tooBig.sentence("a.mov") == "a.mov is over 10 MB, the most one file can be.")
        #expect(ItemFileRefusal.failed.sentence("a.png") == "Couldn\u{2019}t add a.png. Try again.")
    }

    @Test func routesUseLowercaseIds() {
        let item = UUID(uuidString: "11111111-0000-4000-8000-00000000000A")!
        #expect(ItemFileRoutes.list(item) == "/api/app/items/11111111-0000-4000-8000-00000000000a/files")
        #expect(ItemFileRoutes.file(item, "ABC") == "/api/app/items/11111111-0000-4000-8000-00000000000a/files/abc")
    }

    @Test func theRoutesAnswersDecode() throws {
        let list = try JSONDecoder().decode(ItemFileList.self, from: Data("""
        {"files":[{"id":"f1","name":"receipt.jpg","mime":"image/jpeg","size":1234,
        "createdAt":"2026-12-27T00:00:00Z","addedBy":null}],"thumbs":{"f1":"https://t/f1"},"available":true}
        """.utf8))
        #expect(list.files.first?.name == "receipt.jpg")
        #expect(list.files.first?.addedBy == nil)
        #expect(list.thumbs["f1"] == "https://t/f1")

        let start = try JSONDecoder().decode(ItemFileStart.self, from: Data("""
        {"fileId":"f1","bucket":"item-files","path":"u/f1",
        "upload":{"url":"https://ref.supabase.co/storage/v1/object/item-files/u/f1","apikey":"anon"}}
        """.utf8))
        #expect(start.fileId == "f1")
        #expect(start.upload.url.absoluteString == "https://ref.supabase.co/storage/v1/object/item-files/u/f1")

        let ready = try JSONDecoder().decode(ItemFileReady.self, from: Data("""
        {"file":{"id":"f1","name":"a","mime":"text/plain","size":1,"createdAt":"x","addedBy":"openclaw"}}
        """.utf8))
        #expect(ready.file.addedBy == "openclaw")
    }
}
