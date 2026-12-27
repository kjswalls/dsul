import Foundation

// Files kept on an item, for the iPhone app (Kirby 2026-12-27): the words and
// sums of lib/item-files.ts (the caps, `sizeLabel`, `fileBadge`, `isThumbable`,
// `REFUSAL_COPY`) and the answers of lib/app-item-files.ts, the routes the
// phone calls. An upload is the route's three steps: the row, the bytes put
// straight into Storage with the phone's own token, then ready.

/// lib/item-files.ts `ITEM_FILE_LIMITS`: the caps 073 enforces, mirrored so
/// the phone can say no before uploading.
public enum ItemFileLimits {
    public static let bytes = 10 * 1024 * 1024
    public static let perItem = 20
}

/// lib/app-item-files.ts `AppItemFile`: a ready file on an item.
public struct AppItemFile: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var mime: String
    public var size: Int
    public var createdAt: String
    /// nil: you. Otherwise the agent that added it.
    public var addedBy: String?

    public init(id: String, name: String, mime: String, size: Int, createdAt: String, addedBy: String? = nil) {
        self.id = id
        self.name = name
        self.mime = mime
        self.size = size
        self.createdAt = createdAt
        self.addedBy = addedBy
    }
}

/// GET /api/app/items/:id/files: the item's files, oldest first, and a short
/// link for each picture. `available` is false before 073.
public struct ItemFileList: Decodable, Sendable, Equatable {
    public var files: [AppItemFile]
    public var thumbs: [String: String]
    public var available: Bool

    public init(files: [AppItemFile], thumbs: [String: String] = [:], available: Bool = true) {
        self.files = files
        self.thumbs = thumbs
        self.available = available
    }
}

/// POST /api/app/items/:id/files: the row, not ready, and where its bytes go.
public struct ItemFileStart: Decodable, Sendable, Equatable {
    public struct Upload: Decodable, Sendable, Equatable {
        /// `<supabase>/storage/v1/object/item-files/<user>/<file>`.
        public var url: URL
        /// The public anon key, which Supabase's gateway asks of every call.
        public var apikey: String
    }

    public var fileId: String
    public var path: String
    public var upload: Upload
}

/// `{"name":…,"mime":…,"size":…}`.
public struct ItemFileStartBody: Encodable, Sendable, Equatable {
    public var name: String
    public var mime: String
    public var size: Int

    public init(name: String, mime: String, size: Int) {
        self.name = name
        self.mime = mime
        self.size = size
    }
}

/// POST …/files/:fileId: `{ file }` once ready.
public struct ItemFileReady: Decodable, Sendable, Equatable {
    public var file: AppItemFile
}

/// GET …/files/:fileId: a 60-second link.
public struct ItemFileLink: Decodable, Sendable, Equatable {
    public var url: URL
}

public enum ItemFileRoutes {
    public static func list(_ itemId: UUID) -> String {
        return "/api/app/items/" + itemId.uuidString.lowercased() + "/files"
    }

    public static func file(_ itemId: UUID, _ fileId: String) -> String {
        return list(itemId) + "/" + fileId.lowercased()
    }
}

/// lib/item-files.ts `sizeLabel`: "820 B", "12 KB", "3.4 MB".
public func itemFileSizeLabel(_ bytes: Int) -> String {
    if bytes < 1024 { return "\(bytes) B" }
    if bytes < 1024 * 1024 { return "\(max(1, Int((Double(bytes) / 1024).rounded()))) KB" }
    var mb = String(format: "%.1f", Double(bytes) / (1024 * 1024))
    if mb.hasSuffix(".0") { mb.removeLast(2) }
    return "\(mb) MB"
}

/// lib/item-files.ts `fileBadge`: the extension, up to 4 letters, else "PDF"
/// for a PDF, else "FILE".
public func itemFileBadge(name: String, mime: String) -> String {
    if let dot = name.lastIndex(of: "."), dot > name.startIndex {
        let ext = name[name.index(after: dot)...]
        if (1...4).contains(ext.count), ext.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) }) {
            return ext.uppercased()
        }
    }
    return mime == "application/pdf" ? "PDF" : "FILE"
}

/// lib/item-files.ts `isThumbable`: a picture drawn as itself, never an SVG.
public func itemFileIsThumbable(_ mime: String) -> Bool {
    return ["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp", "image/avif"].contains(mime)
}

/// Why a file wasn't added, in the web's words (lib/item-files.ts
/// `REFUSAL_COPY`), from a check here or the route's code.
public enum ItemFileRefusal: String, Sendable, Equatable {
    case tooBig = "too_big"
    case empty
    case itemFull = "item_full"
    case accountFull = "account_full"
    case unavailable
    case failed

    /// The route's code for a refused start or ready; anything it doesn't
    /// name (`not_uploaded`, a mismatch, a 404) is a failure to try again.
    public init(code: String?) {
        switch code {
        case "item_full": self = .itemFull
        case "account_full": self = .accountFull
        default: self = .failed
        }
    }

    /// Checked before anything is sent.
    public static func check(size: Int) -> ItemFileRefusal? {
        if size <= 0 { return .empty }
        if size > ItemFileLimits.bytes { return .tooBig }
        return nil
    }

    public func sentence(_ name: String) -> String {
        switch self {
        case .tooBig: return "\(name) is over 10 MB, the most one file can be."
        case .empty: return "\(name) is empty."
        case .itemFull: return "This item has 20 files, the most it can hold."
        case .accountFull: return "Your files are full (200 files or 500 MB). Delete some to add more."
        case .unavailable: return "Files aren\u{2019}t available yet."
        case .failed: return "Couldn\u{2019}t add \(name). Try again."
        }
    }
}
