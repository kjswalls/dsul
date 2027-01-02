import SwiftUI

// A SwiftUI port of the web's relay field, components/primitives/relay-field.tsx
// (the grid of breathing squares behind the desktop dock and the day-done
// aurora): `buildSprite` (two nested rounded squares in light, painted over the
// paper; a glow and two squares in dark, added as light), `pulse` (bloom, decay,
// dim floor), the per-tile hash and the focal ripple, and `readPalette`'s
// colours: light is lib/relay-palettes.ts `RELAY_LIGHT_PALETTES.night` (what the
// dock paints in light), dark is `readPalette`'s dark fallbacks in its order
// (primary three times, accent-8, afternoon, accent-6, accent-2, accent-3,
// accent-1). The pitch, tile size and level follow the mobile mock's field
// (#d-r17). Under Reduce Motion it holds one still frame, as the web's does.

/// The relay field, drawn with Canvas. `focalX`/`focalY` are where the ripple
/// starts, as fractions of the grid (the sunrise's is just under the bottom
/// edge, so it rises). `period` is one breath; the shell's is slow.
struct RelayField: View {
    var focalX: Double = 0.5
    var focalY: Double = 0.42
    var pitch: Double = 18
    var period: Double = 7.2
    var level: Double = 1
    /// Holds the frame it is on, for a page kept built behind another.
    var paused = false

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled

    /// One still frame under Reduce Motion (as the web's) and in Low Power
    /// Mode.
    private var holdsStill: Bool { reduceMotion || lowPower }

    var body: some View {
        let dark = colorScheme == .dark
        let palette = dark ? RelayPalette.dark : RelayPalette.light
        let still = holdsStill
        // Paused, too, in the background, so the breathing never costs a
        // frame nobody sees.
        let holds = paused || still || scenePhase == .background
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: holds)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            Canvas(rendersAsynchronously: true) { gc, size in
                draw(in: &gc, size: size, t: t, dark: dark, still: still, palette: palette)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onReceive(NotificationCenter.default.publisher(for: .NSProcessInfoPowerStateDidChange)
            .receive(on: DispatchQueue.main)) { _ in
            lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
        }
    }

    private func draw(in gc: inout GraphicsContext, size: CGSize, t: Double, dark: Bool, still: Bool,
                      palette: [Color]) {
        guard size.width > 0, size.height > 0, !palette.isEmpty else { return }
        let cols = Int((size.width / pitch).rounded(.up)) + 1
        let rows = Int((size.height / pitch).rounded(.up)) + 1
        let fx = focalX * Double(cols)
        let fy = focalY * Double(rows)
        var maxD = 1.0
        for (x, y) in [(0.0, 0.0), (Double(cols), 0.0), (0.0, Double(rows)), (Double(cols), Double(rows))] {
            maxD = max(maxD, hypot(x - fx, y - fy))
        }
        let tile = pitch * (dark ? 1.7 : 1.05)
        if dark { gc.blendMode = .plusLighter }
        var k = 0
        for r in 0..<rows {
            for c in 0..<cols {
                defer { k += 1 }
                let d = hypot(Double(c) + 0.5 - fx, Double(r) + 0.5 - fy) / maxD
                let phase = d * 0.9 + 0.09 * Self.hash(k, 2)
                let peak = 0.55 + 0.45 * Self.hash(k, 3)
                let envelope = still ? 0.5 * peak : Self.pulse(phase, peak, t, period)
                let alpha = min(1, envelope * level * peak * 1.6)
                if alpha < 0.02 { continue }
                let color = palette[min(palette.count - 1, Int(Self.hash(k, 1) * Double(palette.count)))]
                let center = CGPoint(x: Double(c) * pitch, y: Double(r) * pitch)
                Self.drawTile(in: &gc, center: center, size: tile, color: color, alpha: alpha, dark: dark)
            }
        }
    }

    /// relay-field.tsx `buildSprite`, scaled from its 64px sprite to `size`.
    private static func drawTile(in gc: inout GraphicsContext, center: CGPoint, size: Double, color: Color,
                                 alpha: Double, dark: Bool) {
        let unit = size / 64
        func square(_ side: Double, _ radius: Double) -> Path {
            let s = side * unit
            let rect = CGRect(x: center.x - s / 2, y: center.y - s / 2, width: s, height: s)
            return Path(roundedRect: rect, cornerRadius: radius * unit)
        }
        if !dark {
            gc.fill(square(46, 10), with: .color(color.opacity(0.6 * alpha)))
            gc.fill(square(30, 7), with: .color(color.opacity(alpha)))
            return
        }
        let halo = CGRect(x: center.x - size / 2, y: center.y - size / 2, width: size, height: size)
        gc.fill(Path(ellipseIn: halo), with: .radialGradient(
            Gradient(stops: [
                .init(color: color.opacity(0.28 * alpha), location: 0),
                .init(color: color.opacity(0.08 * alpha), location: 0.55),
                .init(color: color.opacity(0), location: 1),
            ]),
            center: center, startRadius: 0, endRadius: size / 2))
        gc.fill(square(32, 5.76), with: .color(color.opacity(0.16 * alpha)))
        gc.fill(square(17.92, 4.6592), with: .color(color.opacity(0.9 * alpha)))
    }

    /// relay-field.tsx `pulse`: a quick bloom, a decay, then the dim floor.
    static func pulse(_ phase: Double, _ peak: Double, _ t: Double, _ period: Double) -> Double {
        let x = t / period - phase
        let r = x - x.rounded(.down)
        if r < 0.12 { return 0.05 + (peak - 0.05) * (r / 0.12) }
        if r < 0.36 { return peak - (peak - 0.05) * ((r - 0.12) / 0.24) }
        return 0.05
    }

    /// The field's per-tile hash, in [0, 1).
    static func hash(_ i: Int, _ salt: Double) -> Double {
        let r = 43758.5453 * sin(Double(i + 1) * 12.9898 + 78.233 * salt)
        return r - r.rounded(.down)
    }
}

/// The field's colours, converted once from the TS's oklch strings.
enum RelayPalette {
    /// lib/relay-palettes.ts `RELAY_LIGHT_PALETTES.night.colors`.
    static let light: [Color] = lightValues.map(oklch)
    private static let lightValues: [(Double, Double, Double)] = [
        (0.88, 0.21, 126), (0.88, 0.21, 126), (0.88, 0.21, 126), (0.84, 0.17, 126),
        (0.76, 0.14, 55), (0.82, 0.13, 85), (0.76, 0.12, 190), (0.68, 0.14, 265), (0.76, 0.14, 140),
    ]

    /// relay-field.tsx `readPalette`'s dark fallbacks, in its order.
    static let dark: [Color] = darkValues.map(oklch)
    private static let darkValues: [(Double, Double, Double)] = [
        (0.84, 0.15, 125), (0.84, 0.15, 125), (0.84, 0.15, 125), (0.76, 0.13, 125),
        (0.66, 0.1, 55), (0.72, 0.1, 85), (0.66, 0.09, 190), (0.64, 0.11, 265), (0.66, 0.1, 140),
    ]

    /// oklch (lightness 0 to 1, chroma, hue in degrees) to sRGB, through
    /// OKLab, clamped to the gamut.
    static func oklch(_ value: (Double, Double, Double)) -> Color {
        let (l, c, h) = value
        let hr = h * .pi / 180
        let a = c * cos(hr)
        let b = c * sin(hr)
        let l1 = pow(l + 0.3963377774 * a + 0.2158037573 * b, 3)
        let m1 = pow(l - 0.1055613458 * a - 0.0638541728 * b, 3)
        let s1 = pow(l - 0.0894841775 * a - 1.2914855480 * b, 3)
        let red = 4.0767416621 * l1 - 3.3077115913 * m1 + 0.2309699292 * s1
        let green = -1.2684380046 * l1 + 2.6097574011 * m1 - 0.3413193965 * s1
        let blue = -0.0041960863 * l1 - 0.7034186147 * m1 + 1.7076147010 * s1
        func gamma(_ x: Double) -> Double {
            let v = min(1, max(0, x))
            return v <= 0.0031308 ? 12.92 * v : 1.055 * pow(v, 1 / 2.4) - 0.055
        }
        return Color(.sRGB, red: gamma(red), green: gamma(green), blue: gamma(blue))
    }
}
