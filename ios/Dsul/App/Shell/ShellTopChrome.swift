import SwiftUI

extension View {
    /// The shell's top (mock #d-r15 K5 and #d-r20): the system bar hidden, a
    /// K5 key at each top corner with the title between them, a page-coloured
    /// fade behind the title only (the corners stay clear so the keys' frost
    /// shows), and content starting 118pt from the screen's top. Rows scroll
    /// under the keys and blur through them.
    ///
    /// Today passes `.clear` (G4, Kirby 2026-12-27): the page colour fading
    /// to clear past the keys, and a title that may take the row between
    /// the keys (`titleFills`).
    ///
    /// `line` (round 9, Kirby 2026-12-28; web's header): one line like a
    /// phone's own top bar. `leading` (a back key, or nothing) then the title
    /// on the left, and `trailing` on the right; with it, set `keysBare`.
    func shellTopChrome<Leading: View, Title: View, Trailing: View>(
        band: ShellTopBand = .fade,
        titleFills: Bool = false,
        line: Bool = false,
        @ViewBuilder leading: () -> Leading,
        @ViewBuilder title: () -> Title,
        @ViewBuilder trailing: () -> Trailing
    ) -> some View {
        modifier(ShellTopChrome(band: band, titleFills: titleFills, line: line,
                                leading: leading(), title: title(), trailing: trailing()))
    }
}

/// What sits behind the shell's top keys.
enum ShellTopBand: Equatable {
    /// Page colour behind the title only, the corners clear (K5).
    case fade
    /// E2's frost band: 55% paper over a blur, right across, solid to the
    /// keys' foot plus a little and gone 28pt under that (phone web's
    /// `.m-top-band`).
    case frost
    /// G4's fade to clear (Kirby, 2026-12-27; phone web's `.m-head-fade`):
    /// the page colour thinning to nothing past the keys, no blur.
    case clear
    /// Nothing: something else draws behind the keys (the open title menu's
    /// card).
    case none
}

extension ShellMetrics {
    /// The top keys' top edge on a phone whose safe area top is `safeTop`:
    /// 50pt, or lower where the status bar reaches further down.
    static func keysTopEdge(safeTop: CGFloat) -> CGFloat { max(keysTop, safeTop - 12) }
}

extension EnvironmentValues {
    /// The screen's top safe area inset, as the shell's root reads it.
    @Entry var shellSafeTop: CGFloat = 0
}

private struct ShellTopChrome<Leading: View, Title: View, Trailing: View>: ViewModifier {
    var band: ShellTopBand
    var titleFills: Bool
    var line: Bool
    var leading: Leading
    var title: Title
    var trailing: Trailing

    /// The screen's safe area top, read once at the shell's root (RootView),
    /// where nothing pads it, so the padding here never feeds back into it.
    @Environment(\.shellSafeTop) private var safeTop

    /// The keys' top: 50pt from the screen's top, or lower on a phone whose
    /// status bar reaches further down.
    private var keysTop: CGFloat { ShellMetrics.keysTopEdge(safeTop: safeTop) }

    func body(content: Content) -> some View {
        content
            .toolbar(.hidden, for: .navigationBar)
            .safeAreaPadding(.top, max(0, keysTop + ShellMetrics.contentTop - ShellMetrics.keysTop - safeTop))
            .overlay(alignment: .top) {
                ZStack(alignment: .top) {
                    switch band {
                    case .fade:
                        TopFade(height: ShellMetrics.topFadeHeight + keysTop - ShellMetrics.keysTop)
                    case .frost:
                        FrostBand(height: keysTop + ShellMetrics.keySize + 12 + FrostBand.fade)
                            .transition(.opacity)
                    case .clear:
                        ClearFade(height: ClearFade.height(keysTop: keysTop))
                            .transition(.opacity)
                    case .none:
                        EmptyView()
                    }
                    Group {
                        if line {
                            HStack(alignment: .center, spacing: 2) {
                                leading
                                title
                                Spacer(minLength: 8)
                                trailing
                            }
                        } else {
                            ZStack {
                                title
                                    .frame(maxWidth: .infinity)
                                    .padding(.horizontal, ShellMetrics.keySize + (titleFills ? 8 : 24))
                                HStack(alignment: .center) {
                                    leading
                                    Spacer(minLength: 8)
                                    trailing
                                }
                            }
                        }
                    }
                    .frame(height: ShellMetrics.keySize)
                    // The keys and the title's two lines live in a 42pt row
                    // between fixed keys; past xxxLarge they would spill out
                    // of it and over the keys.
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .padding(.horizontal, ShellMetrics.bottomRowInset)
                    .padding(.top, keysTop)
                }
                .ignoresSafeArea(edges: .top)
            }
    }
}

/// E2's frost band (phone web's `.m-top-band`): 55% paper over the material,
/// solid to `fade` above its foot, then clear, so rows blur as they pass
/// under the keys and the title.
private struct FrostBand: View {
    static let fade: CGFloat = 28
    var height: CGFloat

    var body: some View {
        ZStack {
            Rectangle().fill(.ultraThinMaterial)
            Rectangle().fill(ShellColors.paper.opacity(0.55))
        }
        .frame(height: height)
        .mask {
            LinearGradient(stops: [
                .init(color: .black, location: 0),
                .init(color: .black, location: max(0, (height - Self.fade) / height)),
                .init(color: .clear, location: 1),
            ], startPoint: .top, endPoint: .bottom)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// G4's fade to clear: the page colour, solid at the top, 85% by 40% of the
/// way down, gone at the foot. No blur, so rows come into view sharp.
struct ClearFade: View {
    var height: CGFloat

    /// Its height behind keys whose top edge is `keysTop`.
    static func height(keysTop: CGFloat) -> CGFloat {
        keysTop + ShellMetrics.keySize + 12 + FrostBand.fade
    }

    var body: some View {
        LinearGradient(stops: [
            .init(color: ShellColors.paper, location: 0),
            .init(color: ShellColors.paper.opacity(0.85), location: 0.4),
            .init(color: ShellColors.paper.opacity(0), location: 1),
        ], startPoint: .top, endPoint: .bottom)
        .frame(height: height)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The same fade with Display's chips under the keys: near solid from the
/// screen's top to the chips' foot, and clear 18pt under it, so a row passing
/// between the title and the chips never reads clearly (Kirby, 2026-12-30;
/// phone web's `.m-head:has([data-testid='display-chips']) > .m-head-fade`).
/// Drawn behind the chips, which hang it from their own foot.
struct ChipsFade: View {
    /// Shorter than the keys' 28, so the list's first line at rest sits clear of it.
    private static let tail: CGFloat = 18

    var body: some View {
        VStack(spacing: 0) {
            LinearGradient(colors: [ShellColors.paper, ShellColors.paper.opacity(0.92)],
                           startPoint: .top, endPoint: .bottom)
            LinearGradient(colors: [ShellColors.paper.opacity(0.92), ShellColors.paper.opacity(0)],
                           startPoint: .top, endPoint: .bottom)
                .frame(height: Self.tail)
        }
        .padding(.bottom, -Self.tail)
        .ignoresSafeArea(edges: .top)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The page colour behind the title: solid to 80% of its height, then
/// clear; and across, clear at the corners (to 78pt from the left and from
/// 66pt off the right), solid from 128pt in on each side.
struct TopFade: View {
    var height: CGFloat

    var body: some View {
        LinearGradient(stops: [
            .init(color: ShellColors.paper, location: 0),
            .init(color: ShellColors.paper, location: 0.8),
            .init(color: ShellColors.paper.opacity(0), location: 1),
        ], startPoint: .top, endPoint: .bottom)
        .frame(height: height)
        .mask {
            GeometryReader { proxy in
                let w = max(proxy.size.width, 260)
                LinearGradient(stops: [
                    .init(color: .clear, location: 0),
                    .init(color: .clear, location: 78 / w),
                    .init(color: .black, location: 128 / w),
                    .init(color: .black, location: (w - 128) / w),
                    .init(color: .clear, location: (w - 66) / w),
                    .init(color: .clear, location: 1),
                ], startPoint: .leading, endPoint: .trailing)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
