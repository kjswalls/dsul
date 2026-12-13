import Foundation

// Port of lib/ask-home.ts's greeting: `dayPart`, `greetingName` and
// `greeting` ("Morning, Kirby"), which Ask home says under the AI's mark. The
// day's load and the line under the greeting are not ported: the phone's Ask
// home says only the greeting (mobile overhaul phase 5).

public enum AskHome {
    public enum DayPart: String, Sendable {
        case morning, afternoon, evening
    }

    /// 04:00 to 11:59 morning, 12:00 to 16:59 afternoon, otherwise evening.
    public static func dayPart(minutes: Int) -> DayPart {
        if minutes >= 4 * 60 && minutes < 12 * 60 { return .morning }
        if minutes >= 12 * 60 && minutes < 17 * 60 { return .afternoon }
        return .evening
    }

    /// Longer than this, a "first name" is a handle or an address, and is left out.
    static let maxNameChars = 24

    /// The first word of the account's display name, or nil. No fallback to
    /// the email's local part. Counted in UTF-16 units, as JS's `length` is.
    public static func greetingName(_ displayName: String?) -> String? {
        guard let displayName else { return nil }
        let first = jsTrim(displayName)
            .split(whereSeparator: { $0.unicodeScalars.allSatisfy { isJSWhitespace($0) } })
            .first.map(String.init)
        guard let first, !first.isEmpty, first.utf16.count <= maxNameChars else { return nil }
        return first
    }

    /// "Morning, Kirby"; "Morning" with no name; "Hello" before the clock is
    /// known. The caller adds the period Ask home's line carries.
    public static func greeting(minutes: Int?, displayName: String?) -> String {
        let word: String
        if let minutes {
            switch dayPart(minutes: minutes) {
            case .morning: word = "Morning"
            case .afternoon: word = "Afternoon"
            case .evening: word = "Evening"
            }
        } else {
            word = "Hello"
        }
        guard let name = greetingName(displayName) else { return word }
        return "\(word), \(name)"
    }

    /// JS's `\s`, the characters `split(/\s+/)` splits on.
    private static func isJSWhitespace(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF:
            return true
        default:
            return false
        }
    }
}
