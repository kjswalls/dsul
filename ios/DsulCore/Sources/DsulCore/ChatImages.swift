import Foundation

// (Mobile overhaul R3) Pictures in Ask. Port of lib/chat-images.ts: the
// types, the count and size caps POST /api/chat checks (`sanitizeChatImages`),
// and the long edge a picture is shrunk to before it is attached
// (components/ai/chat-image-attach.ts re-encodes as JPEG at IMAGE_LONG_EDGE_PX).
// Sent, never stored: the turn save carries only how many there were
// (`TurnMessage.imageCount`), as the web's does.

public enum ChatImageLimits {
    /// lib/chat-images.ts `MAX_CHAT_IMAGES`.
    public static let count = 3
    /// `MAX_IMAGE_DATA_CHARS`: one picture's base64, at most.
    public static let dataChars = 1_000_000
    /// `IMAGE_LONG_EDGE_PX`.
    public static let longEdge = 1568
    /// `CHAT_IMAGE_TYPES`.
    public static let types: Set<String> = ["image/jpeg", "image/png", "image/webp", "image/gif"]

    /// The base64 length of `bytes` bytes (padded, as the route counts it).
    public static func base64Length(bytes: Int) -> Int { ((bytes + 2) / 3) * 4 }

    /// Do `bytes` of picture fit the cap once encoded?
    public static func fits(bytes: Int) -> Bool { bytes > 0 && base64Length(bytes: bytes) <= dataChars }

    /// A picture's size shrunk so its long edge is at most `longEdge`
    /// (never grown), whole pixels, at least 1.
    public static func scaled(width: Int, height: Int, longEdge edge: Int = longEdge) -> (width: Int, height: Int) {
        let long = max(width, height)
        guard long > edge, width > 0, height > 0 else { return (max(width, 1), max(height, 1)) }
        let ratio = Double(edge) / Double(long)
        return (max(1, Int((Double(width) * ratio).rounded())), max(1, Int((Double(height) * ratio).rounded())))
    }
}

/// One picture as /api/chat takes it: `{mediaType, data}`, base64 with no
/// `data:` prefix.
public struct ChatImage: Sendable, Hashable, Encodable {
    public var mediaType: String
    public var data: String

    public init(mediaType: String, data: String) {
        self.mediaType = mediaType
        self.data = data
    }

    /// A JPEG's bytes, encoded.
    public init(jpeg: Data) {
        self.init(mediaType: "image/jpeg", data: jpeg.base64EncodedString())
    }

    /// Would the route take it (a listed type, not empty, within the cap)?
    public var fits: Bool {
        ChatImageLimits.types.contains(mediaType) && !data.isEmpty && data.count <= ChatImageLimits.dataChars
            && data.count % 4 == 0
    }
}

/// "1 image", "2 images": lib/chat-images.ts `imageCountLabel`, the tile a
/// saved question shows for pictures that were not kept.
public func chatImageCountLabel(_ n: Int) -> String { n == 1 ? "1 image" : "\(n) images" }
