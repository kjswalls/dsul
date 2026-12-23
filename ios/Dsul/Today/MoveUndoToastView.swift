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
/// (Offline use, step 3b) And over a change another device got to first, with
/// "Use mine" for its action, or none when the item is gone. Its line is a
/// sentence, so it wraps, and it stays up longer.
struct MoveUndoToastView: View {
    var id: UUID
    var line: String
    var action: String?
    var showFor: Duration
    /// False while a sheet or another app covers it: its time waits.
    var isSeen: Bool
    var onUndo: () -> Void
    var onDismiss: () -> Void

    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.colorScheme) private var colorScheme

    init(toast: MoveUndoToast, onUndo: @escaping () -> Void, onDismiss: @escaping () -> Void) {
        self.init(id: toast.id, line: toast.line, onUndo: onUndo, onDismiss: onDismiss)
    }

    init(id: UUID, line: String, action: String? = MoveUndoCopy.undo, showFor: Duration = MoveUndoToastView.showFor,
         isSeen: Bool = true,
         onUndo: @escaping () -> Void, onDismiss: @escaping () -> Void) {
        self.id = id
        self.line = line
        self.action = action
        self.showFor = showFor
        self.isSeen = isSeen
        self.onUndo = onUndo
        self.onDismiss = onDismiss
    }

    /// What starts its time again.
    private struct Turn: Hashable {
        let id: UUID
        let isSeen: Bool
    }

    /// How long it stays up with no tap.
    static let showFor: Duration = .seconds(5)
    /// Under VoiceOver, time to hear it and reach the action.
    static let showForVoiceOver: Duration = .seconds(12)

    /// The line and its action, as VoiceOver says them when it appears.
    private var spoken: String { action.map { "\(line) \u{00B7} \($0)" } ?? line }
    private var hint: String {
        switch action {
        case nil: "Double-tap to dismiss"
        case MoveUndoCopy.undo: "Double-tap to undo"
        case .some(let action): "Double-tap for \(action)"
        }
    }

    var body: some View {
        // Ink on Paper; in Night a lit tile, as HintPill.
        let face = colorScheme == .dark ? Color(white: 0.92) : Color(white: 0.11)
        let ink = colorScheme == .dark ? Color(white: 0.1) : Color.white
        HStack(spacing: 8) {
            Button(action: onDismiss) {
                Text(line)
                    .font(.subheadline)
                    .foregroundStyle(ink)
                    .lineLimit(showFor > Self.showFor ? 4 : 1)
                    .truncationMode(.middle)
                    .multilineTextAlignment(.leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if let action {
                Text("\u{00B7}")
                    .font(.subheadline)
                    .foregroundStyle(ink.opacity(0.5))
                Button(action: onUndo) {
                    Text(action)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(ink)
                        .fixedSize()
                        .padding(.vertical, 4)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressScaleStyle(scale: 0.94))
            }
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
        .accessibilityHint(hint)
        .accessibilityAction { if action == nil { onDismiss() } else { onUndo() } }
        .accessibilityActions {
            if let action { Button(action, action: onUndo) }
            Button("Dismiss", action: onDismiss)
        }
        .onAppear {
            AccessibilityNotification.Announcement(spoken).post()
        }
        .onChange(of: id) { _, _ in
            AccessibilityNotification.Announcement(spoken).post()
        }
        .task(id: Turn(id: id, isSeen: isSeen)) {
            guard isSeen else { return }
            try? await Task.sleep(for: voiceOver ? max(showFor, Self.showForVoiceOver) : showFor)
            guard !Task.isCancelled else { return }
            onDismiss()
        }
    }
}
