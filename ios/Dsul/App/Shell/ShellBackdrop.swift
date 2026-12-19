import SwiftUI

/// What sits behind bar D, from the screen's bottom edge up (#d-r20's
/// tray): frost (the page colour at 55% over a blur) from the bottom edge up
/// behind the field, solid to just under the field's top, then fading to
/// clear above it, so rows blur continuously behind the field and the tabs
/// with no gap and the view's end isn't washed out. The sunrise that rose
/// behind the tabs is gone (slim tab bar, Kirby 2026-12-19: Claude-app calm).
/// Folded (`folded`), it is only as tall as the tab row needs.
///
/// Never takes a touch, and VoiceOver never meets it.
struct ShellBackdrop: View {
    var folded = false

    var body: some View {
        ZStack(alignment: .bottom) {
            tray
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private var tray: some View {
        Rectangle()
            .fill(.ultraThinMaterial)
            .overlay(ShellColors.paper.opacity(0.55))
            .frame(height: folded ? ShellMetrics.foldedTrayHeight : ShellMetrics.trayHeight)
            .mask(Self.riseMask(solid: ShellMetrics.traySolid))
    }

    /// Opaque from the bottom up to `solid` of the height, then fading to
    /// clear at the top (`linear-gradient(to top, #000 0 N%, transparent)`).
    private static func riseMask(solid: CGFloat) -> LinearGradient {
        LinearGradient(stops: [
            .init(color: .black, location: 0),
            .init(color: .black, location: solid),
            .init(color: .clear, location: 1),
        ], startPoint: .bottom, endPoint: .top)
    }
}
