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

/// What vin is doing (mascot round 13, Kirby 2027-01-02; mascot.tsx
/// `MascotMood`). The AI's work: thinking (eyes drift up, relay tiles pop),
/// pondering (a little hand rubs his chin), researching (a lens sweeps, the
/// eyes follow), writing (a pencil writes under him, top line first as he reads
/// it), forward (he hops a ticked card along). Everyday: brushing, workout,
/// coffee, sleeping. Asleep folds him into his power light, which grows into
/// today's breathing lime square.
enum MascotMood: String, CaseIterable {
    case thinking, pondering, researching, writing, forward, brushing, workout, coffee, sleeping, asleep
}

/// The frosted keycap over Ask's greeting (Kirby's pick M1, 2027-01-02;
/// mascot.css `[data-look='frost']`): grey and see-through like the phone's
/// frosted keys, its face on a sunken plate. It stands over the relay field's
/// own frost, so it needs no blur of its own. A tap makes it happy for a
/// moment: arched eyes, a wider smile, two hops, and the relay's colours
/// drifting underneath, the only colour it shows beside its little light, the
/// lime square that is its power light. A `mood` from outside wins over a tap.
/// Under 40pt the plate's detail goes (round 7's size tiers).
struct FrostMascot: View {
    var size: CGFloat = 60
    /// Out of sight: it holds still.
    var paused = false
    var mood: MascotMood? = nil
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme
    /// Counts taps, so a second one while happy starts the moment over.
    @State private var taps = 0
    @State private var tapHappy = false
    @State private var hops = 0

    private var happy: Bool { mood == nil && tapHappy }
    private var asleep: Bool { mood == .asleep }
    private var small: Bool { size < 40 }
    private var dark: Bool { colorScheme == .dark }
    private var eye: Color { dark ? Color(white: 0.95) : Color(red: 0.12, green: 0.13, blue: 0.16) }
    private var eyeGlow: Color { dark ? .white.opacity(0.3) : .clear }
    /// Where everything folds to when it sleeps: the power light.
    private static let lightAnchor = UnitPoint(x: 0.83, y: 0.80)
    private var fold: Animation? {
        reduceMotion ? nil : .timingCurve(0.6, 0, 0.3, 1, duration: 0.8).delay(asleep ? 0 : 0.6)
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: reduceMotion || paused)) { context in
            let t = reduceMotion ? 0 : context.date.timeIntervalSinceReferenceDate
            let pose = MascotPose(mood: mood, t: t)
            let glance = mood == nil ? Mascot.glance(at: t) : .zero
            let breath = (1 - cos(2 * .pi * t / pose.breathPeriod)) / 2
            ZStack(alignment: .topLeading) {
                glow(at: t)
                Group {
                    keycap
                        .scaleEffect(x: 1 + 0.015 * breath, y: 1 - 0.015 * breath, anchor: .bottom)
                    face(blink: Mascot.blink(at: t), pose: pose)
                        // The plate is smaller than the key, so the glance is too.
                        .offset(x: size * (glance.x * 0.73 + pose.face.x), y: size * (glance.y + pose.face.y))
                    MascotProps(mood: mood, t: t, size: size, eye: eye)
                }
                .scaleEffect(asleep ? 0.001 : 1, anchor: Self.lightAnchor)
                .animation(fold, value: asleep)
                light(at: t)
            }
            .scaleEffect(x: pose.squash.width, y: pose.squash.height, anchor: .bottom)
            .offset(y: size * pose.lift)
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
            if !reduceMotion && mood == nil { hops += 1 }
        }
        .task(id: taps) {
            guard taps > 0 else { return }
            tapHappy = true
            try? await Task.sleep(for: .seconds(2.4))
            if !Task.isCancelled { tapHappy = false }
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
            if !small {
                plate
                    .fill((dark ? Color.black.opacity(0.10) : Color.black.opacity(0.04))
                        .shadow(.inner(color: .black.opacity(0.22), radius: size * 0.015, y: size * 0.012)))
                    .frame(width: size * 0.74, height: size * 0.65)
                    .offset(x: size * 0.13, y: size * 0.10)
            }
        }
        .frame(width: size, height: size, alignment: .topLeading)
    }

    private func face(blink: CGFloat, pose: MascotPose) -> some View {
        ZStack(alignment: .topLeading) {
            ForEach([0.23, 0.60], id: \.self) { x in
                if happy {
                    Arch()
                        .stroke(eye, style: StrokeStyle(lineWidth: size * 0.04, lineCap: .round))
                        .frame(width: size * 0.16, height: size * 0.16)
                        .offset(x: size * (x + 0.005), y: size * 0.30)
                } else {
                    openEye
                        .scaleEffect(y: pose.eyes ?? blink * (pose.lids ?? 1))
                        .offset(x: size * x, y: size * 0.255)
                }
                if !small {
                    Ellipse()
                        .fill(Color(red: 0.94, green: 0.55, blue: 0.56).opacity(0.45))
                        .frame(width: size * 0.11, height: size * 0.05)
                        .blur(radius: size * 0.012)
                        .offset(x: size * (x + 0.03), y: size * 0.525)
                }
            }
            Smile()
                .stroke(eye, style: StrokeStyle(lineWidth: size * 0.04, lineCap: .round))
                .frame(width: size * 0.207, height: size * 0.103)
                .scaleEffect(happy ? 1.28 : pose.mouth)
                .rotationEffect(.degrees(pose.mouthTilt))
                .offset(x: size * 0.396, y: size * 0.495)
        }
        .frame(width: size, height: size, alignment: .topLeading)
        .shadow(color: eyeGlow, radius: size * 0.03)
    }

    private var openEye: some View {
        RoundedRectangle(cornerRadius: size * 0.07, style: .continuous)
            .fill(eye)
            .overlay(alignment: .topLeading) {
                if !small {
                    // The catchlight.
                    Ellipse()
                        .fill(.white.opacity(0.85))
                        .frame(width: size * 0.06, height: size * 0.052)
                        .offset(x: size * 0.02, y: size * 0.029)
                }
            }
            .frame(width: size * 0.17, height: size * 0.26)
    }

    /// The power light: today's lime square. Asleep, it slides to the middle
    /// and grows into the breathing dot; by size and scale alone, never faded.
    private func light(at t: TimeInterval) -> some View {
        let side = size * (asleep ? 0.20 : 0.045)
        let breathe = asleep ? 0.8 + 0.2 * (1 - cos(2 * .pi * t / 3.2)) / 2 : 1
        return RoundedRectangle(cornerRadius: side * 0.22, style: .continuous)
            .fill(Color.accentColor)
            .frame(width: side, height: side)
            .scaleEffect(breathe)
            .shadow(color: dark || asleep ? Color.accentColor.opacity(0.7) : .clear, radius: side * 0.35)
            .offset(x: size * (asleep ? 0.40 : 0.805), y: size * (asleep ? 0.40 : 0.775))
            .animation(reduceMotion ? nil : .timingCurve(0.6, 0, 0.3, 1, duration: 0.8).delay(asleep ? 0.7 : 0), value: asleep)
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
    static let relay: [Color] = [
        Color(red: 0.71, green: 0.89, blue: 0.20), Color(red: 0.23, green: 0.75, blue: 0.72),
        Color(red: 0.46, green: 0.58, blue: 0.97), Color(red: 0.93, green: 0.62, blue: 0.37),
        Color(red: 0.91, green: 0.73, blue: 0.35), Color(red: 0.71, green: 0.89, blue: 0.20),
    ]
}

/// Smoothstep on 0...1.
private func ease(_ x: Double) -> Double {
    let s = min(1, max(0, x))
    return s * s * (3 - 2 * s)
}

/// Where a mood puts the face and body at time `t` (mascot.css's keyframes, as
/// fractions of the size). `eyes` replaces the blink outright; `lids` lowers
/// it.
struct MascotPose {
    var face = CGPoint.zero
    var eyes: CGFloat? = nil
    var lids: CGFloat? = nil
    var mouth: CGFloat = 1
    var mouthTilt: Double = 0
    var lift: CGFloat = 0
    var squash = CGSize(width: 1, height: 1)
    var breathPeriod: Double = 3.2

    init(mood: MascotMood?, t: TimeInterval) {
        guard let mood else { return }
        switch mood {
        case .thinking:
            let p = (t / 5).truncatingRemainder(dividingBy: 1)
            let s = ease(p < 0.5 ? p / 0.45 : (1 - p) / 0.45)
            face = CGPoint(x: -0.04 + 0.08 * s, y: -0.04)
            mouth = 0.6
        case .pondering:
            face = CGPoint(x: 0.04, y: -0.04)
            lids = 0.82
            mouth = 0.7
            mouthTilt = -8
        case .researching:
            face = CGPoint(x: -0.06 + 0.12 * MascotProps.sweep(t), y: 0.0)
        case .writing:
            let p = (t / 3).truncatingRemainder(dividingBy: 1)
            // The eyes ride the pencil: right to left for us, along each line.
            face = CGPoint(x: 0.05 + 0.1 * MascotProps.pencil(p).x / 36, y: 0.065)
        case .forward:
            face = CGPoint(x: 0.06, y: 0)
            let p = (t / 0.8).truncatingRemainder(dividingBy: 1)
            lift = -0.09 * (p < 0.4 ? ease(p / 0.4) : ease(1 - (p - 0.4) / 0.6))
        case .brushing:
            face = CGPoint(x: 0.02, y: 0.02)
            eyes = 0.75
            mouth = 0.6
        case .workout:
            eyes = 0.55
            let s = (1 - cos(2 * .pi * t / 1.2)) / 2
            lift = 0.06 * s
            squash = CGSize(width: 1 + 0.04 * s, height: 1 - 0.08 * s)
        case .coffee:
            let p = (t / 4).truncatingRemainder(dividingBy: 1)
            eyes = 0.45 + 0.55 * ease((p - 0.45) / 0.15)
        case .sleeping:
            face = CGPoint(x: 0, y: 0.04)
            eyes = 0.14
            breathPeriod = 5
        case .asleep:
            break
        }
    }
}

/// Each mood's one prop, drawn in the key's own 100 by 100 box (reaching past
/// it), as mascot.tsx's `MascotProps`.
struct MascotProps: View {
    var mood: MascotMood?
    var t: TimeInterval
    var size: CGFloat
    var eye: Color

    /// The canvas reaches this far past the key on every side, in its units.
    private static let reach: CGFloat = 30

    var body: some View {
        let u = size / 100
        Canvas { ctx, _ in
            ctx.translateBy(x: Self.reach * u, y: Self.reach * u)
            ctx.scaleBy(x: u, y: u)
            draw(&ctx)
        }
        .frame(width: size + 2 * Self.reach * u, height: size + 2 * Self.reach * u)
        .offset(x: -Self.reach * u, y: -Self.reach * u)
        .allowsHitTesting(false)
    }

    private func draw(_ ctx: inout GraphicsContext) {
        guard let mood else { return }
        switch mood {
        case .thinking: thinking(&ctx)
        case .pondering: pondering(&ctx)
        case .researching: researching(&ctx)
        case .writing: writing(&ctx)
        case .forward: forward(&ctx)
        case .brushing: brushing(&ctx)
        case .workout: workout(&ctx)
        case .coffee: coffee(&ctx)
        default: break
        }
    }

    /// The lens's sweep, 0 to 1 and back, over 4s.
    static func sweep(_ t: TimeInterval) -> Double {
        let p = (t / 4).truncatingRemainder(dividingBy: 1)
        return ease(p < 0.5 ? p * 2 : 2 - p * 2)
    }

    /// The pencil's offset along its two lines, over one 3s pass (mascot-pencil).
    static func pencil(_ p: Double) -> CGPoint {
        if p < 0.4 { return CGPoint(x: -36 * p / 0.4, y: 0) }
        if p < 0.44 { return CGPoint(x: -36, y: 0) }
        if p < 0.48 { let k = (p - 0.44) / 0.04; return CGPoint(x: -36 + 36 * k, y: -7 * k) }
        if p < 0.78 { return CGPoint(x: -26 * (p - 0.48) / 0.3, y: -7) }
        if p < 0.96 { return CGPoint(x: -26, y: -7) }
        let k = (p - 0.96) / 0.04
        return CGPoint(x: -26 + 26 * k, y: -7 + 7 * k)
    }

    private func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat, scale: CGFloat = 1) -> Path {
        let c = CGPoint(x: x + w / 2, y: y + h / 2)
        let sw = w * scale, sh = h * scale
        return Path(roundedRect: CGRect(x: c.x - sw / 2, y: c.y - sh / 2, width: sw, height: sh), cornerRadius: r * scale)
    }

    private func circle(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> Path {
        Path(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r))
    }

    private func thinking(_ ctx: inout GraphicsContext) {
        let tiles: [(CGFloat, CGFloat, CGFloat, Double)] = [(80, 8, 6, 0), (88, -1, 8, 0.25), (98, -12, 10, 0.5)]
        for (i, tile) in tiles.enumerated() {
            let p = ((t - tile.3) / 2.4).truncatingRemainder(dividingBy: 1)
            let q = p < 0 ? p + 1 : p
            let s = CGFloat(q < 0.12 ? 0 : q < 0.25 ? ease((q - 0.12) / 0.13) : q < 0.8 ? 1 : 1 - ease((q - 0.8) / 0.2))
            let fill = i == 2 ? Color.accentColor : eye
            ctx.fill(rect(tile.0, tile.1, tile.2, tile.2, tile.2 * 0.26, scale: s), with: .color(fill))
        }
    }

    private func pondering(_ ctx: inout GraphicsContext) {
        let p = (t / 1.8).truncatingRemainder(dividingBy: 1)
        let dx = CGFloat(p < 0.6 ? 1.4 * sin(p / 0.6 * 4 * .pi) : 0)
        ctx.translateBy(x: dx, y: -dx * 0.35)
        ctx.fill(rect(53, 62, 11, 8, 3.6), with: .color(eye))
        ctx.fill(rect(51, 60.2, 4.4, 5.2, 2.2), with: .color(eye))
    }

    private func researching(_ ctx: inout GraphicsContext) {
        ctx.translateBy(x: CGFloat(36 * Self.sweep(t)), y: 0)
        var handle = Path()
        handle.move(to: CGPoint(x: 40, y: 47))
        handle.addLine(to: CGPoint(x: 50, y: 60))
        ctx.stroke(handle, with: .color(eye.opacity(0.7)), style: StrokeStyle(lineWidth: 5, lineCap: .round))
        ctx.fill(circle(31, 37, 12), with: .color(.white.opacity(0.14)))
        ctx.stroke(circle(31, 37, 12), with: .color(eye), lineWidth: 3.4)
    }

    private func writing(_ ctx: inout GraphicsContext) {
        let p = (t / 3).truncatingRemainder(dividingBy: 1)
        // Top line first as he reads it: the far one, so the lower for us.
        let first = CGFloat(p < 0.4 ? p / 0.4 : p < 0.96 ? 1 : 0)
        let second = CGFloat(p < 0.48 ? 0 : p < 0.78 ? (p - 0.48) / 0.3 : p < 0.96 ? 1 : 0)
        let ink = GraphicsContext.Shading.color(eye.opacity(0.55))
        for (y, length, drawn) in [(CGFloat(113), CGFloat(36), first), (CGFloat(106), CGFloat(26), second)] where drawn > 0 {
            var line = Path()
            line.move(to: CGPoint(x: 96, y: y))
            line.addLine(to: CGPoint(x: 96 - length * drawn, y: y))
            ctx.stroke(line, with: ink, style: StrokeStyle(lineWidth: 2.2, lineCap: .round))
        }
        let at = Self.pencil(p)
        ctx.translateBy(x: at.x - 1.5, y: at.y - 3.5)
        var wood = Path()
        wood.move(to: CGPoint(x: 99, y: 109))
        wood.addLine(to: CGPoint(x: 115, y: 93))
        wood.addLine(to: CGPoint(x: 120, y: 98))
        wood.addLine(to: CGPoint(x: 104, y: 114))
        wood.closeSubpath()
        ctx.fill(wood, with: .color(Color(red: 0.93, green: 0.78, blue: 0.35)))
        var tip = Path()
        tip.move(to: CGPoint(x: 99, y: 109))
        tip.addLine(to: CGPoint(x: 97.5, y: 115.5))
        tip.addLine(to: CGPoint(x: 104, y: 114))
        tip.closeSubpath()
        ctx.fill(tip, with: .color(Color(white: 0.2)))
    }

    private func forward(_ ctx: inout GraphicsContext) {
        let p = (t / 2.1).truncatingRemainder(dividingBy: 1)
        let x = CGFloat(p < 0.75 ? -4 + 20 * p / 0.75 : 16 + 6 * (p - 0.75) / 0.25)
        let s = CGFloat(p < 0.15 ? p / 0.15 : p < 0.75 ? 1 : 1 - (p - 0.75) / 0.25)
        ctx.translateBy(x: x, y: 0)
        let card = rect(90, 56, 20, 16, 3, scale: s)
        ctx.fill(card, with: .color(Color(white: 0.99)))
        ctx.stroke(card, with: .color(.black.opacity(0.14)), lineWidth: 0.8)
        guard s > 0.5 else { return }
        var tick = Path()
        tick.move(to: CGPoint(x: 95, y: 64))
        tick.addLine(to: CGPoint(x: 99, y: 68))
        tick.addLine(to: CGPoint(x: 106, y: 60))
        ctx.stroke(tick, with: .color(Color(red: 0.27, green: 0.36, blue: 0.13)),
                   style: StrokeStyle(lineWidth: 2.6, lineCap: .round, lineJoin: .round))
    }

    private func brushing(_ ctx: inout GraphicsContext) {
        let foam: [(CGFloat, CGFloat, CGFloat, Double)] = [(40, 50, 2.4, 0), (36, 56, 1.7, 0.5), (42, 61, 2, 0), (56, 48, 1.5, 0.5)]
        for f in foam {
            let s = CGFloat(0.4 + 0.7 * (1 - cos(2 * .pi * (t - f.3) / 1.4)) / 2)
            ctx.fill(circle(f.0, f.1, f.2 * s), with: .color(.white.opacity(0.9)))
        }
        ctx.translateBy(x: CGFloat(4 * sin(2 * .pi * t / 0.52)), y: 0)
        ctx.fill(rect(51, 52.2, 44, 4.6, 2.3), with: .color(Color(red: 0.35, green: 0.78, blue: 0.78)))
        ctx.fill(rect(43, 51, 10, 7, 1.8), with: .color(Color(white: 0.97)))
    }

    private func workout(_ ctx: inout GraphicsContext) {
        ctx.fill(rect(8, -12, 84, 4, 2), with: .color(Color(white: 0.55)))
        ctx.fill(rect(2, -19, 8, 18, 2), with: .color(Color(white: 0.35)))
        ctx.fill(rect(90, -19, 8, 18, 2), with: .color(Color(white: 0.35)))
    }

    private func coffee(_ ctx: inout GraphicsContext) {
        for (x, delay) in [(CGFloat(104), 0.0), (CGFloat(112), 1.1)] {
            let p = ((t - delay) / 2.2).truncatingRemainder(dividingBy: 1)
            let q = CGFloat(p < 0 ? p + 1 : p)
            var steam = Path()
            let y = 4 - 12 * q
            steam.move(to: CGPoint(x: x, y: 64 + y))
            steam.addQuadCurve(to: CGPoint(x: x, y: 53 + y), control: CGPoint(x: x + 3, y: 58 + y))
            steam.addQuadCurve(to: CGPoint(x: x, y: 43 + y), control: CGPoint(x: x - 3, y: 48 + y))
            ctx.stroke(steam, with: .color(eye.opacity(0.55 * (1 - q))), style: StrokeStyle(lineWidth: 2, lineCap: .round))
        }
        ctx.fill(rect(98, 66, 20, 22, 4), with: .color(eye))
        var handle = Path()
        handle.move(to: CGPoint(x: 118, y: 71))
        handle.addQuadCurve(to: CGPoint(x: 118, y: 85), control: CGPoint(x: 128, y: 78))
        ctx.stroke(handle, with: .color(eye), lineWidth: 3)
    }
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
