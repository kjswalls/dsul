import DsulCore
import SwiftUI

/// The Undo after a sorting swipe (mobile overhaul R2-1): one line just above
/// bar D's field, "Moved to Tomorrow · Undo", for about five seconds. One at a
/// time: a new move replaces it (`SamplePlanner.moveUndo`). Undo writes the
/// way back (`undoMove`); a tap on the words lets it go sooner.
///
/// VoiceOver says the line as it appears and reads it as one element whose
/// Undo is a named action (and its activation), and it stays up longer while
/// VoiceOver runs. Reduce Motion drops the slide (RootView's transition).
/// The same dark pill as the hints, with no lime: it is neither state nor
/// the screen's make action.
/// (R3) The same pill after a chat card's Do it, "Made 3 changes · Undo"
/// (`init(id:line:…)`, AskThread's `cardUndo`).
struct MoveUndoToastView: View {
    var id: UUID
    var line: String
    var onUndo: () -> Void
    var onDismiss: () -> Void

    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.colorScheme) private var colorScheme

    init(toast: MoveUndoToast, onUndo: @escaping () -> Void, onDismiss: @escaping () -> Void) {
        self.init(id: toast.id, line: toast.line, onUndo: onUndo, onDismiss: onDismiss)
    }

    init(id: UUID, line: String, onUndo: @escaping () -> Void, onDismiss: @escaping () -> Void) {
        self.id = id
        self.line = line
        self.onUndo = onUndo
        self.onDismiss = onDismiss
    }

    /// How long it stays up with no tap.
    static let showFor: Duration = .seconds(5)
    /// Under VoiceOver, time to hear it and reach the action.
    static let showForVoiceOver: Duration = .seconds(12)

    var body: some View {
        // Ink on Paper; in Night a lit tile, as HintPill.
        let face = colorScheme == .dark ? Color(white: 0.92) : Color(white: 0.11)
        let ink = colorScheme == .dark ? Color(white: 0.1) : Color.white
        HStack(spacing: 8) {
            Button(action: onDismiss) {
                Text(line)
                    .font(.subheadline)
                    .foregroundStyle(ink)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Text("\u{00B7}")
                .font(.subheadline)
                .foregroundStyle(ink.opacity(0.5))
            Button(action: onUndo) {
                Text(MoveUndoCopy.undo)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(ink)
                    .padding(.vertical, 4)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressScaleStyle(scale: 0.94))
            // One line, the words then their Undo: "Moved to Tomorrow · Undo".
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(face))
        .shadow(color: .black.opacity(0.18), radius: 10, y: 4)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(line)
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Double-tap to undo")
        .accessibilityAction { onUndo() }
        .accessibilityAction(named: Text(MoveUndoCopy.undo)) { onUndo() }
        .accessibilityAction(named: Text("Dismiss")) { onDismiss() }
        .onAppear {
            AccessibilityNotification.Announcement(MoveUndoCopy.toast(line)).post()
        }
        .onChange(of: id) { _, _ in
            AccessibilityNotification.Announcement(MoveUndoCopy.toast(line)).post()
        }
        .task(id: id) {
            try? await Task.sleep(for: voiceOver ? Self.showForVoiceOver : Self.showFor)
            guard !Task.isCancelled else { return }
            onDismiss()
        }
    }
}
