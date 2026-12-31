import Foundation

// Port of components/ai/ask/ask-blank.tsx's `band`: where the aurora tiles sit
// on a blank chat's page, how big each is and how strong its colour is.

/// One tile of the band. `t` runs from the accent (0) to its aurora partner
/// (1); `strength` is how much of that colour is mixed into the page.
public struct AskTile: Equatable, Sendable {
    public var x: Double
    public var y: Double
    public var size: Double
    public var t: Double
    public var strength: Double
}

public enum AskTiles {
    static let pitch = 20.0
    /// ask-blank.tsx `PHONE`.
    public static let width = 375.0
    public static let height = 380.0
    public static let phone: [AskTile] = band(width: width, height: height, rx: 108)

    /// A diagonal band, low left to high right, `rx` thick, paling at its
    /// edges, with a fixed jitter.
    static func band(width: Double, height: Double, rx: Double) -> [AskTile] {
        var tiles: [AskTile] = []
        var row = 0.0
        while row * pitch < height {
            var col = 0.0
            while col * pitch < width {
                if let made = tile(col: col, row: row, width: width, height: height, rx: rx) { tiles.append(made) }
                col += 1
            }
            row += 1
        }
        return tiles
    }

    private static func tile(col: Double, row: Double, width: Double, height: Double, rx: Double) -> AskTile? {
        let cx = col * pitch + pitch / 2
        let cy = row * pitch + pitch / 2
        let dx = cx - width / 2
        let dy = cy - height / 2
        let across = abs(dx * 0.72 + dy) / rx
        let along = abs(dx - dy * 0.72) / (width * 0.56)
        let noise = abs(sin(col * 12.9898 + row * 78.233) * 43758.5453)
        let grain = noise.truncatingRemainder(dividingBy: 1)
        let thick = max(0, 1 - across)
        let long = max(0, 1 - pow(along, 2.4))
        let v = thick * long * (0.45 + 0.55 * grain)
        guard v >= 0.05 else { return nil }
        let size = tenth(5 + 11 * v)
        return AskTile(x: tenth(cx - size / 2), y: tenth(cy - size / 2), size: size,
                       t: min(1, max(0, (cx / width - 0.24) / 0.52)), strength: min(1, v * 1.15))
    }

    private static func tenth(_ value: Double) -> Double { (value * 10).rounded() / 10 }
}
