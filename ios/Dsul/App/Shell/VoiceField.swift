import DsulCore
import SwiftUI

// What Ask's field shows while it listens (Kirby's pick "Bars", 2026-12-31),
// phone web's components/ai/voice-field.tsx: the words fading in letter by
// letter in grey, bars that scroll in from the right with the newest ones
// lime, as the caret is, and a mic that turns into a stop square.

/// The words so far, wrapped, in the open field's text line. While it
/// listens they are grey after whatever was typed; then all of it is ink.
struct HeardWords: View {
    /// The field's text: what shows once the listening is over.
    var text: String
    var base: String
    var heard: String
    var listening: Bool

    @State private var letters = FadingLetters()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The field grows to this many lines; past them the newest stay in view.
    static let maxHeight: CGFloat = 132

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 60, paused: !listening || reduceMotion)) { context in
            Text(words(at: context.date.timeIntervalSinceReferenceDate))
                .font(.callout)
                .foregroundStyle(Color.primary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 12)
        .frame(maxHeight: Self.maxHeight, alignment: .bottom)
        // Its own height whatever it is offered, so it shrinks back too.
        .fixedSize(horizontal: false, vertical: true)
        .clipped()
        .onChange(of: heard, initial: true) { _, now in
            letters.update(now, at: Date.now.timeIntervalSinceReferenceDate)
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.35), value: listening)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func words(at now: TimeInterval) -> AttributedString {
        guard listening else { return AttributedString(text) }
        var out = AttributedString(base)
        if !letters.words.isEmpty, !base.isEmpty, base.last?.isWhitespace != true { out += AttributedString(" ") }
        var solid = ""
        func settle() {
            guard !solid.isEmpty else { return }
            var part = AttributedString(solid)
            part.foregroundColor = .secondary
            out += part
            solid = ""
        }
        for (index, word) in letters.words.enumerated() {
            if index > 0 { solid += " " }
            for (letter, start) in zip(word.letters, word.starts) {
                let opacity = reduceMotion ? 1 : FadingLetters.opacity(start: start, at: now)
                if opacity == 1 {
                    solid.append(letter)
                } else {
                    settle()
                    var part = AttributedString(String(letter))
                    part.foregroundColor = Color.secondary.opacity(opacity)
                    out += part
                }
            }
        }
        settle()
        return out
    }
}

/// The bars: how loud you are, about 18 a second. Dots while it is quiet.
struct VoiceBars: View {
    var feed: VoiceFeed

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let pitch = 6.0
    private static let bar = 3.0
    /// Lime for this many bars, then to ink over the next few.
    private static let limeBars = 7.0
    private static let limeFade = 5.0
    private static let quiet = 0.1
    /// Audio comes in lumps of up to a tenth of a second; drawing this far
    /// behind it keeps the scroll even.
    private static let behind: TimeInterval = 0.15

    var body: some View {
        // Under Reduce Motion the bars step along instead of gliding.
        TimelineView(.animation(minimumInterval: reduceMotion ? 0.5 : nil)) { context in
            Canvas { canvas, size in
                draw(&canvas, size, at: context.date)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityHidden(true)
    }

    private func draw(_ canvas: inout GraphicsContext, _ size: CGSize, at now: Date) {
        guard let (heights, began) = feed.bars else { return }
        let head = (now.timeIntervalSince(began) - Self.behind) / VoiceMeter.rate
        guard head > 0 else { return }
        let right = Double(size.width) - Self.bar
        let middle = Double(size.height) / 2
        var index = Int(head)
        while index >= 0 {
            let age = head - Double(index)
            let x = right - age * Self.pitch
            if x < 2 { break }
            let height = index < heights.count ? Double(heights[index]) : 0
            // In at the right and out at the left by size, never a fade.
            let edge: Double = min(1.0, min(age / 1.6, (x - 2) / 14))
            let width = Self.bar * edge
            let tall = max(width, (Self.bar + height * 21) * edge)
            let toInk: Double = min(1.0, max(0.0, (age - Self.limeBars) / Self.limeFade))
            var color = Color.accentColor.mix(with: .primary, by: toInk)
            if toInk == 1, height < Self.quiet { color = Color.primary.opacity(0.6) }
            let rect = CGRect(x: x - width / 2, y: middle - tall / 2, width: width, height: tall)
            canvas.fill(Path(roundedRect: rect, cornerRadius: width / 2), with: .color(color))
            index -= 1
        }
    }
}

/// The bars shrink flat as the listening ends: lime never fades.
private struct Flatten: ViewModifier {
    var amount: CGFloat
    func body(content: Content) -> some View { content.scaleEffect(x: 1, y: amount) }
}

extension AnyTransition {
    static var flatten: AnyTransition { .modifier(active: Flatten(amount: 0), identity: Flatten(amount: 1)) }
}

/// The mic key: a plain grey key like the +. While it listens it is a stop
/// square, which keeps the words.
struct MicKey: View {
    var listening: Bool
    /// There are words already: it adds to them.
    var more: Bool = false
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: listening ? "stop.fill" : "mic")
                .font(.system(size: listening ? 14 : 17, weight: .semibold))
                .foregroundStyle(Color.primary)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: ShellMetrics.fieldKey, height: ShellMetrics.fieldKey)
                .background(FrostFieldKeyFace())
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.92))
        .accessibilityLabel(listening ? "Stop listening" : more ? "Keep speaking" : "Speak your question")
        .accessibilityAddTraits(listening ? .isSelected : [])
    }
}
