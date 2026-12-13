import DsulCore
import SwiftUI

/// A one-time hint (mobile overhaul phase 6, mock #d-r16 "F1, after the
/// first add"): a dark pill just above bar D's field, its words and "Got it".
/// A tap anywhere on it closes it; it also goes by itself after a few
/// seconds, except while VoiceOver runs, which reads it as it appears and
/// leaves it until Got it.
struct HintPill: View {
    var hint: PhoneHint
    var onDismiss: () -> Void

    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.colorScheme) private var colorScheme

    /// How long a hint stays up with no tap.
    static let showFor: Duration = .seconds(6)

    var body: some View {
        // Ink on Paper; in Night a lit tile, so it still stands off the page.
        let face = colorScheme == .dark ? Color(white: 0.92) : Color(white: 0.11)
        let ink = colorScheme == .dark ? Color(white: 0.1) : Color.white
        Button(action: onDismiss) {
            HStack(spacing: 12) {
                Text(hint.text)
                    .font(.subheadline)
                    .foregroundStyle(ink)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                Text(PhoneHint.dismissWord)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(ink.opacity(0.6))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(face))
            .shadow(color: .black.opacity(0.18), radius: 10, y: 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.98))
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .accessibilityLabel(hint.text)
        .accessibilityHint("Double-tap to close")
        .onAppear {
            AccessibilityNotification.Announcement(hint.text).post()
        }
        .task(id: hint) {
            guard !voiceOver else { return }
            try? await Task.sleep(for: Self.showFor)
            guard !Task.isCancelled else { return }
            onDismiss()
        }
    }
}
