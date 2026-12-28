import SwiftUI

/// The avatar at the top right of Today, Ask and Organize: a tap opens the
/// Settings page (mobile overhaul phase 5), where the account lives (Sign
/// out, Delete account…, or on the sample a way back to the sign-in screen).
/// A long press shows whatever sections the tab adds (`extra`: Today's drag
/// spike switches; the others add none).
struct AvatarMenu<Extra: View>: View {
    private let extra: Extra
    private let hasExtra: Bool
    /// Drawn as the shell's K5 key (Today's top right) rather than the
    /// toolbar's small circle.
    private let asKey: Bool

    @Environment(SamplePlanner.self) private var planner
    @Environment(AuthStore.self) private var auth
    @Environment(\.openSettings) private var openSettings
    /// On the open title menu's card the key has no frost, so the initials
    /// keep a ring (Kirby, 2026-12-27; web's `.m-avatar`).
    @Environment(\.keysOnCard) private var onCard
    /// On a tab's top line (round 9) the avatar is small and bare, with a
    /// ring of its own so the initials read as a face.
    @Environment(\.keysBare) private var bare

    init(asKey: Bool = false, @ViewBuilder extra: () -> Extra) {
        self.asKey = asKey
        self.extra = extra()
        self.hasExtra = Extra.self != EmptyView.self
    }

    var body: some View {
        Button(action: openSettings) {
            let initials = Text(planner.isLive ? AccountFormat.initials(auth.email) : "KI")
            if asKey && bare {
                initials
                    .font(.system(size: 10, weight: .semibold))
                    .frame(width: 22, height: 22)
                    .overlay { Circle().strokeBorder(Color.primary, lineWidth: 1.25) }
                    .overlay {
                        if onCard {
                            Circle().strokeBorder(Color.primary.opacity(0.22), lineWidth: 1)
                                .padding(-3)
                        }
                    }
                    .frame(width: ShellMetrics.keySize, height: ShellMetrics.keySize)
                    .contentShape(Rectangle())
            } else if asKey {
                initials
                    .font(.subheadline.weight(.semibold))
                    .frame(width: 30, height: 30)
                    .overlay {
                        if onCard {
                            Circle().strokeBorder(Color.primary.opacity(0.22), lineWidth: 1)
                                .padding(-3)
                        }
                    }
                    .frame(width: ShellMetrics.keySize, height: ShellMetrics.keySize)
                    .background(FrostKeyBackground())
                    .contentShape(RoundedRectangle(cornerRadius: ShellMetrics.keyCorner, style: .continuous))
            } else {
                initials
                    .font(.caption.weight(.semibold))
                    .frame(width: 30, height: 30)
                    .background(Circle().fill(Color(.tertiarySystemFill)))
            }
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        // The initials are text, so they take the label colour (lime is a
        // mark, never text).
        .foregroundStyle(Color.primary)
        .contextMenu {
            if hasExtra { extra }
        }
        .accessibilityLabel("Settings")
        .accessibilityHint("Your account, look, reminders and more")
    }
}

extension EnvironmentValues {
    /// Opens the Settings page (RootView's). Nothing outside the shell.
    @Entry var openSettings: @MainActor () -> Void = {}
    /// (2026-12-21) Slides Organize in as a page (RootView's), from Today's
    /// top-left key.
    @Entry var openOrganize: @MainActor () -> Void = {}
}

extension AvatarMenu where Extra == EmptyView {
    /// The account alone, with no sections of the tab's own.
    init(asKey: Bool = false) {
        self.init(asKey: asKey) { EmptyView() }
    }
}

enum AccountFormat {
    /// "KF" for kirby.fox@…, "KI" for kirby@…: the first letters of the first
    /// two words of the address's local part, or its first two letters.
    static func initials(_ email: String?) -> String {
        guard let email, let local = email.split(separator: "@").first else { return "?" }
        let words = local.split(whereSeparator: { !$0.isLetter })
        let letters: [Character]
        if words.count >= 2 {
            letters = words.prefix(2).compactMap { $0.first }
        } else {
            letters = Array(local.filter { $0.isLetter }.prefix(2))
        }
        let text = String(letters).uppercased()
        return text.isEmpty ? "?" : text
    }
}
