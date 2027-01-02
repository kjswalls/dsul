import SwiftUI

/// The phone shell's measures (mobile overhaul phase 1, the spec's Shell
/// table): the K5 top keys, bar D at the foot, the frosted tray and the
/// sunrise behind it. Points from the SCREEN's edges, not the safe area's,
/// so every iPhone draws the same frame; phone web uses the same numbers.
enum ShellMetrics {
    /// The top keys' top edge. They end at 92 (`keysTop + keySize`).
    static let keysTop: CGFloat = 50
    /// A K5 key: 42pt square, 12pt continuous corners.
    static let keySize: CGFloat = 42
    static let keyCorner: CGFloat = 12
    /// Where content starts: 26pt under the keys.
    static let contentTop: CGFloat = 118
    /// The top fade's height and how far it stays solid (mock #d-r15, K5).
    static let topFadeHeight: CGFloat = 128

    /// A bottom key row's inset from the screen's sides (and the bar's).
    static let bottomRowInset: CGFloat = 16
    /// The tab row's bottom edge above the screen's bottom edge.
    static let tabsBottom: CGFloat = 22
    /// The field above the keyboard while typing.
    static let fieldAboveKeyboard: CGFloat = 8
    /// The field: 46pt tall (Kirby, 2026-12-22, after trying 48), 16pt
    /// corners; a key inside sits 6pt in, so it is 34pt and its corners are 10 (16 - 6) and nest
    /// with the field's (phone web's --m-field-*).
    static let fieldHeight: CGFloat = 46
    static let fieldCorner: CGFloat = 16
    static let fieldInset: CGFloat = 6
    static let innerKeyCorner: CGFloat = 10
    static let fieldKey: CGFloat = fieldHeight - 2 * fieldInset
    /// The field with the caret in it: a text line over a line of keys, 20pt
    /// corners (phone web's --m-field-open-h and --m-field-open-radius).
    static let fieldOpenHeight: CGFloat = 88
    static let fieldOpenCorner: CGFloat = 20
    /// Its keys' inset (--m-field-open-pad), so their corners nest: 20 - 10.
    static let fieldOpenInset: CGFloat = 10
    /// The keyboard's curve, which the field grows on (--m-kb-dur, --m-kb-ease).
    static let fieldCurve = Animation.timingCurve(0.2, 0.8, 0.2, 1, duration: 0.32)
    /// Field to tabs: 12pt, the Claude app's gap.
    static let fieldToTabs: CGFloat = 12
    /// A tab's plate: 56 by 38, 12pt corners.
    static let tabWidth: CGFloat = 56
    static let tabHeight: CGFloat = 38
    static let tabCorner: CGFloat = 12

    /// Snug list rows (Kirby's S1 in the size audit, 2026-12-15; phone web's
    /// --m-row): 38pt, 14pt titles (`RowTitleFont`). A row's 30pt content
    /// takes 4pt above and below.
    static let snugRowHeight: CGFloat = 38
    static let snugRowInset: CGFloat = 4

    /// The frosted tray's height: the field's top sits at 116, and the tray
    /// is solid to 108 (just under the field's top), then fades to clear by
    /// 136, so above the field it only just shows (Kirby, 2026-12-16: don't
    /// wash out the end of the view). Phone web's .m-tray.
    static let trayHeight: CGFloat = 136
    static let traySolid: CGFloat = 108 / 136

    /// How far the shell's foot reaches up from the screen's bottom edge: the
    /// tabs, and the field over them when this tab has one.
    static func footHeight(hasField: Bool) -> CGFloat {
        tabsBottom + tabHeight + (hasField ? fieldToTabs + fieldHeight : 0)
    }

    /// A key in a bottom key row (the item page's foot keys, phase 4): 12pt
    /// corners, and the outer key's bottom outer corner concentric with the
    /// display's, which is the spec's "screen corner radius minus the 16pt
    /// inset". iOS has no public API for the display's corner radius as a
    /// number, but `ConcentricRectangle` (iOS 26) follows its container's
    /// shape, the window's corners at the screen's edge, so the corner comes
    /// out right on every iPhone. A container with no corners of its own gets
    /// the minimum, 12.
    static func bottomRowKey(_ position: BottomRowPosition) -> ConcentricRectangle {
        let fixed = Edge.Corner.Style.fixed(keyCorner)
        let outer = Edge.Corner.Style.concentric(minimum: .fixed(keyCorner))
        return ConcentricRectangle(topLeadingCorner: fixed, topTrailingCorner: fixed,
                                   bottomLeadingCorner: position == .leading ? outer : fixed,
                                   bottomTrailingCorner: position == .trailing ? outer : fixed)
    }

    enum BottomRowPosition {
        case leading, middle, trailing
    }
}

/// The shell's colours, Paper and Night from the mock (`.hp` / `.hp.dk`).
/// The page itself stays the system background, as every screen draws it.
enum ShellColors {
    /// The field's face (`--s3`).
    static let face = dynamic(light: (255, 255, 255, 1), dark: (31, 32, 36, 1))
    /// The + key and a tab's plate (`--wl`).
    static let well = dynamic(light: (239, 239, 236, 1), dark: (42, 43, 48, 1))
    /// A K5 key's colour, under its frost (`--key`).
    static let key = dynamic(light: (255, 255, 255, 1), dark: (90, 91, 96, 1))
    /// A K5 key's skirt (`--kb`).
    static let skirt = dynamic(light: (209, 211, 217, 1), dark: (44, 45, 49, 1))
    /// The hairline round a key or the field (`--hr`).
    static let hairline = dynamic(light: (30, 31, 36, 0.10), dark: (255, 255, 255, 0.10))
    /// The rim of the open, frosted field (`--m-frost-rim`).
    static let frostRim = dynamic(light: (30, 31, 36, 0.15), dark: (255, 255, 255, 0.14))
    /// What the fades and the frost fade to.
    static let paper = Color(.systemBackground)
    /// A grouped sheet's ground, a step back so its cards read as cards (web
    /// `.m-sheet-grouped`).
    static let sheetGround = dynamic(light: (242, 242, 239, 1), dark: (24, 24, 27, 1))

    private static func dynamic(light: (Int, Int, Int, Double), dark: (Int, Int, Int, Double)) -> Color {
        Color(uiColor: UIColor { traits in
            let value = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat(value.0) / 255, green: CGFloat(value.1) / 255,
                           blue: CGFloat(value.2) / 255, alpha: CGFloat(value.3))
        })
    }
}

/// A K5 key's body (mock #d-r15, "K5 Frosted keys"): a frosted face tinted
/// to the key colour at 62%, a hairline, and a thin skirt under its bottom
/// edge. Rows scroll under it and blur through. The skirt is the face's
/// shape moved down 1.5pt less the face, so it never shows through the glass.
struct FrostKeyBackground: View {
    var corner: CGFloat = ShellMetrics.keyCorner
    /// On the open title menu's card the keys lose their own frost: the card
    /// is their face (E2, phone web's `.m-head-card .m-frost-key`).
    @Environment(\.keysOnCard) private var onCard
    /// Today's header keys are clear glass (G4, Kirby 2026-12-27).
    @Environment(\.keysGlass) private var glass
    /// The tabs' top lines draw bare icons, no face at all (round 9).
    @Environment(\.keysBare) private var bare

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: corner, style: .continuous)
        ZStack {
            if bare {
                // Round 9: a bare icon; the press scale is its feedback.
                Color.clear
            } else if glass && !onCard {
                GlassKeyFace(shape: shape)
            } else if !onCard {
                shape.offset(y: 1.5).subtracting(shape)
                    .fill(ShellColors.skirt.opacity(0.85))
                shape.fill(.ultraThinMaterial)
                shape.fill(ShellColors.key.opacity(0.62))
                shape.strokeBorder(ShellColors.hairline, lineWidth: 0.5)
            }
        }
        .animation(.snappy, value: onCard)
    }
}

extension View {
    /// A sheet round a list: it opens at half while its rows fit there, and
    /// full once they don't (Kirby, 2026-12-27; web lib/phone-sheet.ts). Read
    /// once, as it opens, so the sheet never resizes itself as rows leave.
    func opensToFit(rows: Int) -> some View {
        modifier(OpensToFit(rows: rows))
    }
}

private struct OpensToFit: ViewModifier {
    /// About what half a phone shows under a sheet's bar.
    static let halfHolds = 6
    @State private var detent: PresentationDetent

    init(rows: Int) {
        _detent = State(initialValue: rows > Self.halfHolds ? .large : .medium)
    }

    func body(content: Content) -> some View {
        content.presentationDetents([.medium, .large], selection: $detent)
    }
}

/// A sheet's Close, always in the right corner, and Back on the left (Kirby's
/// pick, 2026-12-27; web `.m-sheet-key`): a quiet 36pt grey square with no
/// shadow, 44pt to tap, its outer corner rounded to run with the sheet's.
struct QuietKeyLabel: View {
    static let tapSize: CGFloat = 44
    static let faceSize: CGFloat = 36
    /// From the tap area's edge to the square's: pull a key out by this much
    /// to line its square up with the cards below.
    static let inset = (tapSize - faceSize) / 2
    var systemName: String
    /// The key is in the left corner, so that is the side that curves.
    var isLeading = false

    private var shape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(topLeadingRadius: isLeading ? 18 : 10, bottomLeadingRadius: 10,
                               bottomTrailingRadius: 10, topTrailingRadius: isLeading ? 10 : 18,
                               style: .continuous)
    }

    var body: some View {
        Image(systemName: systemName)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Color.secondary)
            .frame(width: Self.faceSize, height: Self.faceSize)
            .background(shape.fill(Color.primary.opacity(0.08)))
            .frame(width: Self.tapSize, height: Self.tapSize)
            .contentShape(Rectangle())
    }
}

extension EnvironmentValues {
    /// Closes the whole Settings sheet, from any of its pages.
    @Entry var closeSettings: DismissAction?
    /// The keys sit on the open title menu's card (E2), so they draw no frost.
    @Entry var keysOnCard: Bool = false
    /// The keys are clear glass rather than frost (G4, Today's header).
    @Entry var keysGlass: Bool = false
    /// The keys are bare icons on a tab's top line, like a phone's own top
    /// bar (round 9, Kirby's L3 + D4s, 2026-12-28; web `.m-bar-key`). Each
    /// keeps its full 42pt tap.
    @Entry var keysBare: Bool = false
}

/// G4's clear glass (phone web's `.m-head .m-frost-key`): barely tinted, the
/// material lifting what passes under it, a bright top rim and a faint sheen
/// at the foot.
private struct GlassKeyFace: View {
    var shape: RoundedRectangle
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ZStack {
            shape.fill(.ultraThinMaterial)
            shape.fill(LinearGradient(colors: [ShellColors.key.opacity(0.26), ShellColors.key.opacity(0.10)],
                                      startPoint: .top, endPoint: .bottom))
            shape.fill(LinearGradient(colors: [.clear, Color.primary.opacity(0.07)],
                                      startPoint: .center, endPoint: .bottom))
            shape.strokeBorder(Color.primary.opacity(0.10), lineWidth: 0.5)
            shape.strokeBorder(LinearGradient(colors: [.white.opacity(scheme == .dark ? 0.28 : 0.95), .clear],
                                              startPoint: .top, endPoint: .center),
                               lineWidth: 1)
        }
        .shadow(color: .black.opacity(0.10), radius: 9, y: 6)
    }
}

/// A K5 key around any label: at least 42pt square, wider for a count.
struct FrostKeyLabel<Label: View>: View {
    @ViewBuilder var label: Label

    var body: some View {
        label
            .padding(.horizontal, 11)
            .frame(minWidth: ShellMetrics.keySize, minHeight: ShellMetrics.keySize,
                   maxHeight: ShellMetrics.keySize)
            .background(FrostKeyBackground())
            .contentShape(RoundedRectangle(cornerRadius: ShellMetrics.keyCorner, style: .continuous))
    }
}

/// A list row's title (Kirby's S1, 2026-12-15): 14pt at the default text
/// size, phone web's Snug text-sm. No text style is 14pt, so it is the
/// subheadline's 15 less a point, scaled with it: the iPhone's own Text Size
/// still moves it.
struct RowTitleFont: ViewModifier {
    var weight: Font.Weight = .regular
    @ScaledMetric(relativeTo: .subheadline) private var size: CGFloat = 14
    func body(content: Content) -> some View {
        content.font(.system(size: size, weight: weight))
    }
}

extension View {
    /// The row title's 14pt (S1), scaled with the subheadline style.
    func rowTitleFont(_ weight: Font.Weight = .regular) -> some View {
        modifier(RowTitleFont(weight: weight))
    }

    /// The small words and figures on a row (a length, a day, "0 of 4"): one
    /// face, size and grey, as the web's ROW_META (components/primitives/pills.tsx).
    /// Color.secondary, not .secondary: inside a list header the bare style dims twice.
    func rowMetaFont() -> some View {
        font(.caption.monospacedDigit()).foregroundStyle(Color.secondary)
    }
}
