import SwiftUI

/// The dot with eyes (components/primitives/mascot.tsx and mascot.css): the
/// lime square mark with a face, idling. The eyes and mouth glance left, right
/// and up on one slow cycle, the eyes blink on another, and the body breathes
/// from its foot. Still under Reduce Motion. Decoration: nothing to VoiceOver.
///
/// On the sign-in screen only: never on rows, never in Ask (it is not the
/// AI), never a nudge. Nothing here fades: the body is lime.
struct Mascot: View {
    var size: CGFloat = 60

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// mascot.css `--mascot-eye`.
    private static let eye = Color(red: 22 / 255, green: 36 / 255, blue: 13 / 255)

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: reduceMotion)) { context in
            let t = reduceMotion ? 0 : context.date.timeIntervalSinceReferenceDate
            let glance = Self.glance(at: t)
            let breath = (1 - cos(2 * .pi * t / 3.2)) / 2
            ZStack(alignment: .topLeading) {
                bodyShape
                    .scaleEffect(x: 1 + 0.015 * breath, y: 1 - 0.015 * breath, anchor: .bottom)
                face(blink: Self.blink(at: t))
                    .offset(x: size * glance.x, y: size * glance.y)
            }
            .frame(width: size, height: size)
        }
        .accessibilityHidden(true)
    }

    private var bodyShape: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.18, style: .continuous)
        let lime = Color.accentColor
        return ZStack {
            // The foot: a darker edge along the bottom, 6% of the width.
            shape.fill(lime.mix(with: .black, by: 0.22))
            shape.fill(LinearGradient(stops: [
                .init(color: lime.mix(with: .white, by: 0.14), location: 0),
                .init(color: lime, location: 0.35),
                .init(color: lime.mix(with: .black, by: 0.14), location: 1),
            ], startPoint: .top, endPoint: .bottom))
            .mask(shape.offset(y: -size * 0.06))
        }
        .shadow(color: lime.opacity(0.45), radius: size * 0.22)
    }

    private func face(blink: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            eye(blink: blink).offset(x: size * 0.135, y: size * 0.24)
            eye(blink: blink).offset(x: size * 0.635, y: size * 0.24)
            Smile()
                .stroke(Self.eye, style: StrokeStyle(lineWidth: size * 0.28 * 4.6 / 24, lineCap: .round))
                .frame(width: size * 0.28, height: size * 0.14)
                .offset(x: size * 0.36, y: size * 0.61)
        }
        .frame(width: size, height: size, alignment: .topLeading)
    }

    private func eye(blink: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: size * 0.095, style: .continuous)
            .fill(Self.eye)
            .frame(width: size * 0.23, height: size * 0.40)
            .scaleEffect(y: blink)
    }

    /// Rest, left, rest, right, rest, a peek up (`mascot-glance`, 9s), as
    /// fractions of the size.
    private static func glance(at t: TimeInterval) -> CGPoint {
        let p = (t / 9).truncatingRemainder(dividingBy: 1)
        func hold(_ from: Double, _ to: Double) -> CGFloat {
            // In over 4% of the cycle, held for 8%, out over 4%.
            if p < from || p > to { return 0 }
            let ramp = 0.04
            let s = min(1, min(p - from, to - p) / ramp)
            return CGFloat(s * s * (3 - 2 * s))
        }
        return CGPoint(x: 0.09 * (hold(0.44, 0.60) - hold(0.14, 0.30)), y: -0.05 * hold(0.74, 0.90))
    }

    /// `mascot-blink`, 4.6s: shut to 22% for a moment near the end.
    private static func blink(at t: TimeInterval) -> CGFloat {
        let p = (t / 4.6).truncatingRemainder(dividingBy: 1)
        guard p > 0.92 else { return 1 }
        let shut = p < 0.95 ? (p - 0.92) / 0.03 : (1 - p) / 0.05
        return CGFloat(1 - 0.78 * shut)
    }
}

/// The mouth: mascot.tsx's curve, in its 24 by 12 box.
private struct Smile: Shape {
    func path(in rect: CGRect) -> Path {
        let sx = rect.width / 24
        let sy = rect.height / 12
        var path = Path()
        path.move(to: CGPoint(x: rect.minX + 6 * sx, y: rect.minY + 3.6 * sy))
        path.addQuadCurve(to: CGPoint(x: rect.minX + 18 * sx, y: rect.minY + 3.6 * sy),
                          control: CGPoint(x: rect.minX + 12 * sx, y: rect.minY + 9.6 * sy))
        return path
    }
}
