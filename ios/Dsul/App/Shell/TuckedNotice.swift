import SwiftUI

/// The app's one passing notice (Kirby's pick, 2026-12-27; phone web's
/// components/notices/tucked-notice.tsx): a slim frosted tab tucked behind the
/// top edge of bar D's field, with a line along the seam that runs out as its
/// time does. The Undo after a sorting swipe or a chat card's Do it, the
/// planner's banner, a change another device got to first, and the one-time
/// hints all draw it, one at a time (RootView's `notices`).
///
/// - The line's colour is what happened: lime for done, red for something
///   wrong, grey for the rest. It only ever shrinks, and the tab only slides,
///   so nothing fades the lime. A notice that stays has no line.
/// - A finger held on it stops its time; a flick down sends it away, and so
///   does a tap on its words.
/// - VoiceOver says it as it appears (`speaks`) and reads it as one element
///   whose action is named; it stays up longer while VoiceOver runs. Reduce
///   Motion drops the slide and the running line.
///
/// Give each notice its own `.id`: the clock belongs to the view.
struct TuckedNotice: View {
    enum Tone { case done, bad, quiet }

    var symbol: String
    var text: String
    var tone: Tone = .quiet
    /// A sentence, read whole over a few lines, rather than one line.
    var wraps = false
    var action: String?
    /// Nil stays until it is answered.
    var showFor: Duration? = TuckedNotice.showFor
    /// Under VoiceOver, time to hear it and reach the action; nil stays.
    var showForVoiceOver: Duration? = TuckedNotice.showForVoiceOver
    /// False while a sheet or another app covers it: its time waits.
    var isSeen = true
    /// False for one that is said aloud where it is raised (the banner).
    var speaks = true
    var onHold: (Bool) -> Void = { _ in }
    var onAction: () -> Void = {}
    var onDismiss: () -> Void

    static let showFor: Duration = .seconds(5)
    static let showForVoiceOver: Duration = .seconds(12)
    /// Past this many points down, letting go sends it away.
    private static let flick: CGFloat = 18

    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme
    /// How far down a finger has it; nil with no finger on it.
    @GestureState private var pull: CGFloat? = nil
    @State private var spent: Duration = .zero
    /// The line's length, 1 as it appears.
    @State private var left: CGFloat = 1
    /// Flicked: a button under the lifting finger does nothing.
    @State private var gone = false

    private var held: Bool { pull != nil }
    private var time: Duration? {
        guard voiceOver, let showFor else { return showFor }
        return showForVoiceOver.map { max(showFor, $0) }
    }
    /// The words and the action, as VoiceOver says them when it appears.
    private var spoken: String { action.map { "\(text) \u{00B7} \($0)" } ?? text }

    var body: some View {
        HStack(spacing: 8) {
            Button { if !gone { onDismiss() } } label: {
                HStack(spacing: 8) {
                    Image(systemName: symbol)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(tone == .bad ? Color.red : Color.secondary)
                        .frame(width: 15)
                    Text(text)
                        .font(.footnote.weight(wraps ? .regular : .medium))
                        .foregroundStyle(Color.primary)
                        .lineLimit(wraps ? 4 : 1)
                        .truncationMode(.middle)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: wraps)
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            // Not `.plain`, whose press fades what it draws.
            .buttonStyle(PressScaleStyle(scale: 1))
            if let action {
                Button { if !gone { onAction() } } label: {
                    Text(action)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Color.primary)
                        .fixedSize()
                        .padding(.horizontal, 6)
                        .frame(minHeight: 31)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressScaleStyle(scale: 0.94))
            }
        }
        .padding(.vertical, wraps ? 7 : 0)
        .padding(.leading, 12)
        .padding(.trailing, action == nil ? 12 : 6)
        .frame(maxWidth: .infinity, minHeight: 31, alignment: .leading)
        .background { face }
        .overlay(alignment: .bottomLeading) { line }
        .offset(y: max(0, pull ?? 0))
        .clipShape(BehindTheField())
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .simultaneousGesture(
            DragGesture(minimumDistance: 0)
                .updating($pull) { value, pull, _ in pull = value.translation.height }
                .onEnded { value in
                    guard value.translation.height > Self.flick else { return }
                    gone = true
                    onDismiss()
                }
        )
        .onChange(of: held) { _, now in onHold(now) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(text)
        .accessibilityAddTraits(.isButton)
        .accessibilityHint(action.map { "Double-tap to \($0 == "Undo" ? "undo" : $0)" } ?? "Double-tap to dismiss")
        .accessibilityAction { if action == nil { onDismiss() } else { onAction() } }
        .accessibilityActions {
            if let action { Button(action, action: onAction) }
            Button("Dismiss", action: onDismiss)
        }
        .onAppear {
            if speaks { AccessibilityNotification.Announcement(spoken).post() }
        }
        .onDisappear { onHold(false) }
        .task(id: isSeen && !held) { await run() }
    }

    /// Runs what is left of its time, unless it is held or covered.
    private func run() async {
        guard let time, isSeen, !held else { return }
        let rest = max(.zero, time - spent)
        let from = ContinuousClock.now
        if !reduceMotion {
            withAnimation(.linear(duration: rest / .seconds(1))) { left = 0 }
        }
        try? await Task.sleep(for: rest)
        guard Task.isCancelled else { return onDismiss() }
        // Stopped part way: the line stops where it had got to.
        spent += ContinuousClock.now - from
        guard !reduceMotion else { return }
        var still = Transaction()
        still.disablesAnimations = true
        withTransaction(still) { left = CGFloat(max(0, 1 - spent / time)) }
    }

    private var face: some View {
        let shape = UnevenRoundedRectangle(topLeadingRadius: 12, topTrailingRadius: 12, style: .continuous)
        return ZStack {
            shape.fill(.ultraThinMaterial)
            shape.strokeBorder(Color.primary.opacity(colorScheme == .dark ? 0.16 : 0.12), lineWidth: 0.5)
        }
        .shadow(color: .black.opacity(0.06), radius: 8, y: -2)
    }

    @ViewBuilder private var line: some View {
        if time != nil {
            Rectangle()
                .fill(tone == .done ? Color.accentColor : tone == .bad ? Color.red : Color(uiColor: .systemGray))
                .frame(height: 1.5)
                .scaleEffect(x: left, anchor: .leading)
                .allowsHitTesting(false)
        }
    }
}

/// Everything above the field's top edge, with room at the sides and top for
/// the shadow: what slides past the edge goes behind the field.
private struct BehindTheField: Shape {
    func path(in rect: CGRect) -> Path {
        Path(CGRect(x: rect.minX - 24, y: rect.minY - 24, width: rect.width + 48, height: rect.height + 24))
    }
}

extension View {
    /// The clip a notice slides behind as it comes and goes, on its container.
    func clippedBehindTheField() -> some View {
        clipShape(BehindTheField())
    }
}
