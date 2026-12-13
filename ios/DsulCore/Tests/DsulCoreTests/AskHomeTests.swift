import Foundation
import Testing
@testable import DsulCore

/// lib/ask-home.ts's greeting, as tests/unit/ask-home.test.ts pins it.
@Suite struct AskHomeTests {
    @Test func thePartsOfTheDayTurnAtFourNoonAndFive() {
        #expect(AskHome.dayPart(minutes: 3 * 60 + 59) == .evening)
        #expect(AskHome.dayPart(minutes: 4 * 60) == .morning)
        #expect(AskHome.dayPart(minutes: 11 * 60 + 59) == .morning)
        #expect(AskHome.dayPart(minutes: 12 * 60) == .afternoon)
        #expect(AskHome.dayPart(minutes: 16 * 60 + 59) == .afternoon)
        #expect(AskHome.dayPart(minutes: 17 * 60) == .evening)
    }

    @Test func theGreetingTakesTheFirstNameOnly() {
        #expect(AskHome.greeting(minutes: 9 * 60, displayName: "Kirby Fox") == "Morning, Kirby")
        #expect(AskHome.greeting(minutes: 13 * 60, displayName: "  Kirby\tFox ") == "Afternoon, Kirby")
        #expect(AskHome.greeting(minutes: 20 * 60, displayName: nil) == "Evening")
        #expect(AskHome.greeting(minutes: 20 * 60, displayName: "   ") == "Evening")
        #expect(AskHome.greeting(minutes: nil, displayName: "Kirby") == "Hello, Kirby")
    }

    @Test func aHandleTooLongForANameIsLeftOut() {
        #expect(AskHome.greetingName(String(repeating: "a", count: 24)) == String(repeating: "a", count: 24))
        #expect(AskHome.greetingName(String(repeating: "a", count: 25)) == nil)
    }

    /// The name and the provider the greeting and Settings' account row read
    /// come from the access token's own claims.
    @Test func theSessionReadsItsNameAndProviderFromTheToken() throws {
        func b64(_ object: [String: Any]) throws -> String {
            try JSONSerialization.data(withJSONObject: object).base64EncodedString()
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
        }
        func session(_ claims: [String: Any]) throws -> Session {
            let token = try [b64(["alg": "HS256"]), b64(claims), "sig"].joined(separator: ".")
            return Session(accessToken: token, refreshToken: "r", expiresAt: Date(), userId: UUID(), email: "k@x.y")
        }
        let google = try session(["user_metadata": ["full_name": " Kirby Fox ", "name": "KF"],
                                  "app_metadata": ["provider": "google"]])
        #expect(google.displayName == "Kirby Fox")
        #expect(google.provider == "google")
        #expect(try session(["user_metadata": ["full_name": "", "name": "Kirby"]]).displayName == "Kirby")
        let bare = try session([:])
        #expect(bare.displayName == nil)
        #expect(bare.provider == nil)
        let junk = Session(accessToken: "not-a-jwt", refreshToken: "r", expiresAt: Date(), userId: UUID(), email: nil)
        #expect(junk.displayName == nil)
    }
}
