import SwiftUI

// The open field's parts (phone web's `[data-m-grow]`, `.m-field-chip` and
// `[data-m-enter]` in app/globals.css, and mobile-bottom-dock.tsx `DestChip`;
// Kirby's picks "Frost, lined up", E6 and C4, 2026-12-25 and 26). At rest the
// field is one 46pt line. With the caret it is 88pt of frosted glass: the
// words on top, and under them a row of keys and a chip, all 34pt tall.

/// The field's four parts, laid out at rest, open, or between the two: the
/// left key, the text, the chip (open only) and the right key, in that order.
/// One layout rather than two, so the text field keeps its identity, and its
/// caret, while the field grows.
struct FieldLayout: Layout {
    /// 0 at rest, 1 open.
    var progress: CGFloat
    /// What spoken words need past one line (VoiceField.swift `HeardWords`).
    var extra: CGFloat = 0

    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(progress, extra) }
        set {
            progress = newValue.first
            extra = newValue.second
        }
    }

    private static let gap: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        CGSize(width: proposal.replacingUnspecifiedDimensions(by: CGSize(width: 320, height: 0)).width,
               height: Self.height(progress) + extra * progress)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard subviews.count == 4 else { return }
        let inset = Self.mix(ShellMetrics.fieldInset, ShellMetrics.fieldOpenInset, progress)
        let key = ShellMetrics.fieldKey
        // The keys' row holds to the field's foot, so at rest it is the line.
        let rowMid = bounds.maxY - inset - key / 2

        let left = subviews[0].sizeThatFits(.unspecified)
        subviews[0].place(at: CGPoint(x: bounds.minX + inset, y: rowMid), anchor: .leading,
                          proposal: ProposedViewSize(left))
        let right = subviews[3].sizeThatFits(.unspecified)
        subviews[3].place(at: CGPoint(x: bounds.maxX - inset, y: rowMid), anchor: .trailing,
                          proposal: ProposedViewSize(right))

        let chipX = inset + left.width + Self.gap
        let chipRoom = max(0, bounds.width - chipX - inset - right.width - Self.gap)
        subviews[2].place(at: CGPoint(x: bounds.minX + chipX, y: rowMid), anchor: .leading,
                          proposal: ProposedViewSize(width: chipRoom, height: key))

        // At rest the text sits between the keys; open, over them, full width.
        let restX = chipX + 4
        let restWidth = bounds.width - restX - inset - (right.width > 0 ? right.width + Self.gap : 4)
        let openX: CGFloat = 14
        let x = Self.mix(restX, openX, progress)
        let width = Self.mix(max(0, restWidth), bounds.width - 2 * openX, progress)
        subviews[1].place(at: CGPoint(x: bounds.minX + x, y: bounds.minY - 2 * progress), anchor: .topLeading,
                          proposal: ProposedViewSize(width: width, height: ShellMetrics.fieldHeight + extra * progress))
    }

    static func height(_ progress: CGFloat) -> CGFloat {
        mix(ShellMetrics.fieldHeight, ShellMetrics.fieldOpenHeight, progress)
    }

    private static func mix(_ a: CGFloat, _ b: CGFloat, _ t: CGFloat) -> CGFloat { a + (b - a) * t }
}

/// The field's face: solid paper at rest; open, frosted glass (the face at
/// 40% over a blur), rounder, with a light along its top edge.
struct FieldFace: View {
    var open: Bool

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        let corner = open ? ShellMetrics.fieldOpenCorner : ShellMetrics.fieldCorner
        let shape = RoundedRectangle(cornerRadius: corner, style: .continuous)
        let dark = colorScheme == .dark
        ZStack {
            shape.fill(.ultraThinMaterial)
                .shadow(color: .black.opacity(0.08), radius: 9, y: 6)
            shape.fill(ShellColors.face.opacity(open && !reduceTransparency ? 0.4 : 1))
            shape.strokeBorder(LinearGradient(colors: [.white.opacity(dark ? 0.12 : 0.8), .white.opacity(0)],
                                              startPoint: .top, endPoint: .center), lineWidth: 1)
                .opacity(open ? 1 : 0)
            shape.strokeBorder(open ? ShellColors.frostRim : ShellColors.hairline, lineWidth: 0.5)
        }
    }
}

/// The face of a key in the field, and of the chip: the ink at 8%, which
/// reads the same on the field's paper and on its frost (`--m-frost-key`).
struct FrostFieldKeyFace: View {
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
        shape.fill(Color.primary.opacity(0.08))
    }
}

/// Where the open field adds: "Today" or "Braindump", and a tap for the
/// other one, which lasts until the field closes. The new icon spins in from
/// a quarter turn and lands with a little overshoot (C4); the word fades and
/// the chip eases to its width. Nothing turns when the chip first shows, or
/// under Reduce Motion.
struct DestChip: View {
    var toToday: Bool
    /// The planner's day, as the field names it.
    var dayWord: String = "Today"
    var action: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var word: String { toToday ? dayWord : "Braindump" }
    private var other: String { toToday ? "Braindump" : dayWord }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                ZStack {
                    Image(systemName: (toToday ? AppTab.today : .braindump).systemImage)
                        .font(.system(size: 13, weight: .medium))
                        .id(toToday)
                        .transition(ChipGlyphSpin())
                }
                .frame(width: 16, height: 16)
                .animation(reduceMotion ? nil : .spring(response: 0.36, dampingFraction: 0.6), value: toToday)
                Text(word)
                    .font(.system(size: 13, weight: .medium))
                    .lineLimit(1)
                    .contentTransition(.opacity)
                    .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: toToday)
            }
            .foregroundStyle(Color.primary)
            .padding(.horizontal, 12)
            .frame(height: ShellMetrics.fieldKey)
            .background(FrostFieldKeyFace())
            .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.95))
        .sensoryFeedback(.selection, trigger: toToday)
        .accessibilityLabel("Adds to \(word)")
        .accessibilityHint("Adds to \(other) instead")
    }
}

/// C4: in from a quarter turn, at under half its size.
private struct ChipGlyphSpin: Transition {
    func body(content: Content, phase: TransitionPhase) -> some View {
        content
            .rotationEffect(.degrees(phase == .willAppear ? 90 : 0))
            .scaleEffect(phase.isIdentity ? 1 : 0.4)
            .opacity(phase.isIdentity ? 1 : 0)
    }
}

/// Who answers, in Ask's open field: the connected model by name, or
/// OpenClaw (bound-composer.tsx `AnswererLabel`). Words, not a control.
struct AnswererName: View {
    var name: String

    var body: some View {
        Text(name)
            .font(.system(size: 13))
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .truncationMode(.tail)
            .padding(.leading, 4)
            .accessibilityLabel("\(name) answers")
    }
}

/// The ↵ key (Kirby's pick E6): the frost key, ringed in lime once there is
/// something to send, and quiet before that. The ring is its own element at
/// full strength: nothing above it fades.
struct EnterKey: View {
    var label: String
    var ready: Bool
    var action: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
        Button(action: action) {
            Image(systemName: "return")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(ready ? Color.primary : Color.secondary)
                .frame(width: 40, height: ShellMetrics.fieldKey)
                .background(FrostFieldKeyFace())
                .overlay {
                    if ready {
                        shape.strokeBorder(Color.accentColor, lineWidth: 1.5)
                            .transition(.identity)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.92))
        // Not `.disabled`, which would fade the key.
        .allowsHitTesting(ready)
        .accessibilityLabel(label)
        .accessibilityHidden(!ready)
    }
}
