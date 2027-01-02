import SwiftUI

/// The dot with eyes (components/primitives/mascot.tsx and mascot.css): the
/// lime square mark with a face, idling. The eyes and mouth glance left, right
/// and up on one slow cycle, the eyes blink on another, and the body breathes
/// from its foot. Still under Reduce Motion. Decoration: nothing to VoiceOver.
///
/// Lime on the sign-in screen; frosted over Ask's greeting (`FrostMascot`).
/// Never on rows, never a nudge. Nothing here fades: the body is lime.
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
    fileprivate static func glance(at t: TimeInterval) -> CGPoint {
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
    fileprivate static func blink(at t: TimeInterval) -> CGFloat {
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

/// The frosted keycap over Ask's greeting (Kirby's pick M1, 2027-01-02;
/// mascot.css `[data-look='frost']`): grey and see-through like the phone's
/// frosted keys, its face on a sunken plate. It stands over the relay field's
/// own frost, so it needs no blur of its own. A tap makes it happy for a
/// moment: arched eyes, a wider smile, two hops, and the relay's colours
/// drifting underneath, the only colour it shows beside its little light.
struct FrostMascot: View {
    var size: CGFloat = 60
    /// Out of sight: it holds still.
    var paused = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme
    /// Counts taps, so a second one while happy starts the moment over.
    @State private var taps = 0
    @State private var happy = false
    @State private var hops = 0

    private var dark: Bool { colorScheme == .dark }
    private var eye: Color { dark ? Color(white: 0.95) : Color(red: 0.12, green: 0.13, blue: 0.16) }
    private var eyeGlow: Color { dark ? .white.opacity(0.3) : .clear }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: reduceMotion || paused)) { context in
            let t = reduceMotion ? 0 : context.date.timeIntervalSinceReferenceDate
            let glance = Mascot.glance(at: t)
            let breath = (1 - cos(2 * .pi * t / 3.2)) / 2
            ZStack(alignment: .topLeading) {
                glow(at: t)
                keycap
                    .scaleEffect(x: 1 + 0.015 * breath, y: 1 - 0.015 * breath, anchor: .bottom)
                face(blink: Mascot.blink(at: t))
                    // The plate is smaller than the key, so the glance is too.
                    .offset(x: size * glance.x * 0.73, y: size * glance.y)
                light
            }
            .frame(width: size, height: size, alignment: .topLeading)
        }
        .keyframeAnimator(initialValue: CGFloat.zero, trigger: hops) { view, lift in
            view.offset(y: -size * lift)
        } keyframes: { _ in
            CubicKeyframe(0.09, duration: 0.22)
            CubicKeyframe(0, duration: 0.33)
            CubicKeyframe(0.09, duration: 0.22)
            CubicKeyframe(0, duration: 0.33)
        }
        .contentShape(Rectangle())
        .onTapGesture {
            taps += 1
            if !reduceMotion { hops += 1 }
        }
        .task(id: taps) {
            guard taps > 0 else { return }
            happy = true
            try? await Task.sleep(for: .seconds(2.4))
            if !Task.isCancelled { happy = false }
        }
        .accessibilityHidden(true)
    }

    private var keycap: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.18, style: .continuous)
        let plate = RoundedRectangle(cornerRadius: size * 0.14, style: .continuous)
        let ground = dark ? Color(red: 0.24, green: 0.24, blue: 0.25).opacity(0.58) : Color.white.opacity(0.6)
        return ZStack(alignment: .topLeading) {
            shape.fill(ground)
            // The lip: the key's foot, a tenth of its height.
            shape.fill(dark ? Color.white.opacity(0.10) : Color.black.opacity(0.14))
                .mask {
                    Rectangle()
                        .overlay { shape.offset(y: -size * 0.10).blendMode(.destinationOut) }
                        .compositingGroup()
                }
            shape.strokeBorder(dark ? Color.white.opacity(0.22) : Color.black.opacity(0.09), lineWidth: 0.5)
            plate
                .fill((dark ? Color.black.opacity(0.10) : Color.black.opacity(0.04))
                    .shadow(.inner(color: .black.opacity(0.22), radius: size * 0.015, y: size * 0.012)))
                .frame(width: size * 0.74, height: size * 0.65)
                .offset(x: size * 0.13, y: size * 0.10)
        }
        .frame(width: size, height: size, alignment: .topLeading)
    }

    private func face(blink: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            ForEach([0.23, 0.60], id: \.self) { x in
                if happy {
                    Arch()
                        .stroke(eye, style: StrokeStyle(lineWidth: size * 0.04, lineCap: .round))
                        .frame(width: size * 0.16, height: size * 0.16)
                        .offset(x: size * (x + 0.005), y: size * 0.30)
                } else {
                    openEye
                        .scaleEffect(y: blink)
                        .offset(x: size * x, y: size * 0.255)
                }
                Ellipse()
                    .fill(Color(red: 0.94, green: 0.55, blue: 0.56).opacity(0.45))
                    .frame(width: size * 0.11, height: size * 0.05)
                    .blur(radius: size * 0.012)
                    .offset(x: size * (x + 0.03), y: size * 0.525)
            }
            Smile()
                .stroke(eye, style: StrokeStyle(lineWidth: size * 0.04, lineCap: .round))
                .frame(width: size * 0.207, height: size * 0.103)
                .scaleEffect(happy ? 1.28 : 1)
                .offset(x: size * 0.396, y: size * 0.495)
        }
        .frame(width: size, height: size, alignment: .topLeading)
        .shadow(color: eyeGlow, radius: size * 0.03)
    }

    private var openEye: some View {
        RoundedRectangle(cornerRadius: size * 0.07, style: .continuous)
            .fill(eye)
            .overlay(alignment: .topLeading) {
                // The catchlight.
                Ellipse()
                    .fill(.white.opacity(0.85))
                    .frame(width: size * 0.06, height: size * 0.052)
                    .offset(x: size * 0.02, y: size * 0.029)
            }
            .frame(width: size * 0.17, height: size * 0.26)
    }

    private var light: some View {
        Circle()
            .fill(dark ? Color(red: 0.95, green: 1, blue: 0.85) : Color.accentColor)
            .frame(width: size * 0.035, height: size * 0.035)
            .shadow(color: dark ? Color.accentColor : .clear, radius: size * 0.03)
            .offset(x: size * 0.815, y: size * 0.78)
    }

    /// The relay's colours (`.mascot-glow`), three widths of them sliding by in
    /// 7s. It grows out from under the key and back, never faded.
    private func glow(at t: TimeInterval) -> some View {
        let width = size * 0.96
        let p = CGFloat((t / 7).truncatingRemainder(dividingBy: 1))
        return LinearGradient(colors: Self.relay + Self.relay.dropFirst(), startPoint: .leading, endPoint: .trailing)
            .frame(width: width * 6)
            .offset(x: -width * 3 * (1 - p))
            .frame(width: width, height: size * 0.30, alignment: .leading)
            .clipShape(RoundedRectangle(cornerRadius: size * 0.12, style: .continuous))
            .blur(radius: size * 0.07)
            .scaleEffect(happy ? 1 : 0.001)
            .offset(x: size * 0.02, y: size * 0.81)
            .animation(reduceMotion ? nil : .timingCurve(0.2, 0.8, 0.2, 1, duration: 0.45), value: happy)
    }

    /// Lime, teal, indigo, orange, honey, and lime again, so it loops.
    private static let relay: [Color] = [
        Color(red: 0.71, green: 0.89, blue: 0.20), Color(red: 0.23, green: 0.75, blue: 0.72),
        Color(red: 0.46, green: 0.58, blue: 0.97), Color(red: 0.93, green: 0.62, blue: 0.37),
        Color(red: 0.91, green: 0.73, blue: 0.35), Color(red: 0.71, green: 0.89, blue: 0.20),
    ]
}

/// A happy eye: mascot.tsx's arc, in its 24 by 24 box.
private struct Arch: Shape {
    func path(in rect: CGRect) -> Path {
        let s = rect.width / 24
        var path = Path()
        path.move(to: CGPoint(x: rect.minX + 3 * s, y: rect.minY + 18 * s))
        path.addQuadCurve(to: CGPoint(x: rect.minX + 21 * s, y: rect.minY + 18 * s),
                          control: CGPoint(x: rect.minX + 12 * s, y: rect.minY + 2 * s))
        return path
    }
}
