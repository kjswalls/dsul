import SwiftUI

/// The phone's look (Settings ▸ Look, mobile overhaul phase 5): Paper, Night,
/// or Match the phone, which follows the system's light and dark. The phone
/// draws Paper and Night only (the shell's colours, ShellColors); the web's
/// other looks are computer only, and the Settings page says so. Kept on this
/// device (`@AppStorage`), as the web keeps a look per browser.
enum AppLook: String, CaseIterable, Identifiable {
    case system, paper, night

    static let storageKey = "look.theme"

    var id: Self { self }

    /// What the window is held to; nil follows the phone.
    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .paper: .light
        case .night: .dark
        }
    }

    /// A tile's name.
    var title: String {
        switch self {
        case .system: "Match the phone"
        case .paper: "Paper"
        case .night: "Night"
        }
    }

    /// The tile a scheme draws as chosen: the stored look, or under Match
    /// the phone, the one the phone is showing.
    static func shown(_ look: AppLook, in scheme: ColorScheme) -> AppLook {
        look == .system ? (scheme == .dark ? .night : .paper) : look
    }
}

/// Holds the whole app to the stored look.
struct LookRoot<Content: View>: View {
    @AppStorage(AppLook.storageKey) private var lookRaw = AppLook.system.rawValue
    @ViewBuilder var content: Content

    var body: some View {
        content.preferredColorScheme((AppLook(rawValue: lookRaw) ?? .system).colorScheme)
    }
}
