import SwiftUI

/// What sits behind bar D, from the screen's bottom edge up (mock #d-r17,
/// "Sunrise, low", and #d-r20's tray):
///
/// - The frosted tray: frost (the page colour at 55% over a blur) from the
///   bottom edge up behind the field, solid to just under the field's top,
///   then fading to clear 20pt above it, so rows blur continuously behind
///   the field and the tabs with no gap and the view's end isn't washed out.
/// - The sunrise: the relay field rising from the bottom edge behind the
///   tabs, 96pt tall, under heavy frost (the page colour at 72%, 64% in dark),
///   solid to 35% and fading out above. The spec's frost blurs 13, but in the
///   mock (and in Chrome, where a masked parent keeps the backdrop blur off
///   the field) the squares stay crisp; a 13pt blur on 18pt tiles melts them
///   to nothing, so the field takes a light 2.5pt soften instead.
///
/// Never takes a touch, and VoiceOver never meets it.
struct ShellBackdrop: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        ZStack(alignment: .bottom) {
            tray
            sunrise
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
            .frame(height: ShellMetrics.trayHeight)
            .mask(Self.riseMask(solid: ShellMetrics.traySolid))
    }

    private var sunrise: some View {
        ZStack {
            RelayField(focalX: 0.5, focalY: 1.05)
                .blur(radius: 2.5)
            ShellColors.paper.opacity(colorScheme == .dark ? 0.64 : 0.72)
        }
        .frame(height: ShellMetrics.sunriseHeight)
        .clipped()
        .mask(Self.riseMask(solid: ShellMetrics.sunriseSolid))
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
