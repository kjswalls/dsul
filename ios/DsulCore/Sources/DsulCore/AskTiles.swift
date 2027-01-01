import Foundation

// Port of lib/ask-tiles.ts: where the aurora tiles sit on a blank chat's page,
// how they move (a slow swell, and one ripple when Ask opens), and their
// colours. Change one, change both.

/// One tile of the band. `t` runs from the accent (0) to its aurora partner
/// (1); `strength` is how much of that colour is mixed into the page at rest.
public struct AskTile: Equatable, Sendable {
    public var x: Double
    public var y: Double
    public var size: Double
    public var strength: Double
    public var t: Double
    public var col: Int
    /// What moves it: its centre, its weight in the band, its own jitter, how
    /// far up the band and how far from the middle it is.
    public var cx: Double
    public var cy: Double
    public var v: Double
    public var grain: Double
    public var along: Double
    public var dist: Double

    /// Its weight `time` seconds after Ask opened, which is when the ripple
    /// starts. At 0 it is the tile at rest.
    public func weight(at time: Double) -> Double {
        let turn: Double = time / AskTiles.wavePeriod - along * 0.55 - grain * 0.06
        let swell: Double = sin(2 * Double.pi * turn)
        let ease: Double = min(1, max(0, time / AskTiles.easeIn))
        let ripple: Double = AskTiles.pulse(time / AskTiles.ripplePeriod - dist * 0.3 - grain * 0.02)
        let lift: Double = ease * (0.36 * swell - 0.2) + 0.55 * ripple
        return min(1, v * (1 + lift))
    }
}

/// An sRGB colour, each channel 0 to 1.
public struct AskTileColour: Equatable, Sendable {
    public var red: Double
    public var green: Double
    public var blue: Double

    public init(red: Double, green: Double, blue: Double) {
        self.red = red
        self.green = green
        self.blue = blue
    }
}

public enum AskTiles {
    static let pitch = 20.0
    /// ask-blank.tsx `PHONE`.
    public static let width = 375.0
    public static let height = 380.0
    public static let phone: [AskTile] = band(width: width, height: height, rx: 108)
    /// The tiles drawn at rest.
    public static let rest: [AskTile] = phone.filter { $0.v >= 0.05 }

    static let wavePeriod = 9.0
    static let ripplePeriod = 7.2
    static let easeIn = 1.2

    /// A diagonal band, low left to high right, `rx` thick, paling at its
    /// edges, with a fixed jitter.
    static func band(width: Double, height: Double, rx: Double) -> [AskTile] {
        var tiles: [AskTile] = []
        var row = 0
        while Double(row) * pitch < height {
            var col = 0
            while Double(col) * pitch < width {
                if let made = tile(col: col, row: row, width: width, height: height, rx: rx) { tiles.append(made) }
                col += 1
            }
            row += 1
        }
        return tiles
    }

    private static func tile(col: Int, row: Int, width: Double, height: Double, rx: Double) -> AskTile? {
        let c = Double(col)
        let r = Double(row)
        let cx = c * pitch + pitch / 2
        let cy = r * pitch + pitch / 2
        let dx = cx - width / 2
        let dy = cy - height / 2
        let across = abs(dx * 0.72 + dy) / rx
        let along = (dx - dy * 0.72) / (width * 0.56)
        let noise = abs(sin(c * 12.9898 + r * 78.233) * 43758.5453)
        let grain = noise.truncatingRemainder(dividingBy: 1)
        let thick = max(0, 1 - across)
        let long = max(0, 1 - pow(abs(along), 2.4))
        let v = thick * long * (0.45 + 0.55 * grain)
        guard v >= 0.025 else { return nil }
        let size = tenth(5 + 11 * v)
        let t = min(1, max(0, (cx / width - 0.24) / 0.52))
        let dist = (dx * dx + dy * dy).squareRoot() / 260
        return AskTile(x: tenth(cx - size / 2), y: tenth(cy - size / 2), size: size, strength: min(1, v * 1.15),
                       t: t, col: col, cx: cx, cy: cy, v: v, grain: grain, along: along, dist: dist)
    }

    private static func tenth(_ value: Double) -> Double { (value * 10).rounded() / 10 }

    /// The ripple on one tile: a quick rise, a slower fall, then nothing.
    static func pulse(_ r: Double) -> Double {
        guard r > 0, r < 0.5 else { return 0 }
        if r < 0.14 {
            let u = r / 0.14
            return u * u * (3 - 2 * u)
        }
        let u = 1 - (r - 0.14) / 0.36
        return u * u
    }

    /// A weight as what is drawn: the side, and how much colour. Nil under the
    /// floor; it pales in over it, never pops.
    public static func face(_ weight: Double) -> (size: Double, strength: Double)? {
        let over = weight - 0.04
        guard over > 0 else { return nil }
        return (5 + 11 * weight, min(1, weight * 1.15) * min(1, over / 0.01))
    }

    /// How much of their colour the tiles keep while someone types.
    public static let quietStrength = 0.55
    /// Over how much height above the page's cut edge they thin out.
    static let quietFall = 100.0

    /// A tile as drawn while someone types under it: paler, and thinned to
    /// nothing before `edge`, where the foot covers the page. `quiet` runs
    /// from 0 (the page at rest) to 1.
    public static func quietFace(_ tile: AskTile, weight: Double, quiet: Double,
                                 edge: Double) -> (size: Double, strength: Double)? {
        let u = min(1, max(0, (tile.cy - (edge - quietFall)) / (quietFall - 10)))
        let thin: Double = 1 - quiet * u * u * (3 - 2 * u)
        guard let drawn = face(weight * thin) else { return nil }
        return (drawn.size, drawn.strength * (1 - quiet * (1 - quietStrength)))
    }

    // MARK: Colours

    /// Steps from the page (0) to a tile's full colour.
    public static let shadeSteps = 48

    /// Every shade of the tiles at `t`, page first: the accent to its partner
    /// the short way round in oklch, then into the page in oklab. Solid
    /// colours, so a lime is never see-through.
    public static func shades(near: AskTileColour, far: AskTileColour, ground: AskTileColour,
                              t: Double) -> [AskTileColour] {
        let a = oklab(near)
        let b = oklab(far)
        let page = oklab(ground)
        let h1 = atan2(a.z, a.y)
        var turn = atan2(b.z, b.y) - h1
        if turn > Double.pi { turn -= 2 * Double.pi }
        if turn < -Double.pi { turn += 2 * Double.pi }
        let c1 = (a.y * a.y + a.z * a.z).squareRoot()
        let c2 = (b.y * b.y + b.z * b.z).squareRoot()
        let chroma = c1 + (c2 - c1) * t
        let hue = h1 + turn * t
        let full = SIMD3<Double>(a.x + (b.x - a.x) * t, chroma * cos(hue), chroma * sin(hue))
        return (0...shadeSteps).map { step in
            let k = Double(step) / Double(shadeSteps)
            return srgb(page + (full - page) * k)
        }
    }

    private static func linear(_ c: Double) -> Double {
        c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
    }

    private static func gamma(_ c: Double) -> Double {
        let v = min(1, max(0, c))
        return v <= 0.0031308 ? 12.92 * v : 1.055 * pow(v, 1 / 2.4) - 0.055
    }

    private static func oklab(_ colour: AskTileColour) -> SIMD3<Double> {
        let r = linear(colour.red)
        let g = linear(colour.green)
        let b = linear(colour.blue)
        let l: Double = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        let m: Double = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        let s: Double = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        let lightness: Double = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
        let green: Double = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
        let blue: Double = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
        return SIMD3<Double>(lightness, green, blue)
    }

    private static func srgb(_ lab: SIMD3<Double>) -> AskTileColour {
        let l0: Double = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z
        let m0: Double = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z
        let s0: Double = lab.x - 0.0894841775 * lab.y - 1.291485548 * lab.z
        let l = l0 * l0 * l0
        let m = m0 * m0 * m0
        let s = s0 * s0 * s0
        let r: Double = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
        let g: Double = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
        let b: Double = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
        return AskTileColour(red: gamma(r), green: gamma(g), blue: gamma(b))
    }
}
