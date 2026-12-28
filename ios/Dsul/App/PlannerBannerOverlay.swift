import SwiftUI
import UIKit

/// The planner's banner ("Signed in as …", a write that didn't save) at the top
/// of a page while a field on that page has the keyboard up, which covers bar D.
/// Otherwise the banner is tucked behind the bar's field (RootView's `notices`),
/// so a refused write shows its sentence either way. Applied as
/// `.plannerBanner()` to a stack's root view. Not while an item's sheet is up:
/// the sheet draws the banner itself (ItemDetail), and at its medium detent
/// this copy would show too.
struct PlannerBannerOverlay: ViewModifier {
    @Environment(SamplePlanner.self) private var planner
    @State private var keyboardUp = false

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .top) {
                if let banner = planner.banner, !planner.isShowingItemSheet,
                   keyboardUp, !planner.barHasKeyboard {
                    // As tall as the screen, so the move (which travels the
                    // view's own height) carries the banner off the top,
                    // never parking it in the bar's band, which draws no
                    // background. The spacer draws nothing and takes no taps.
                    VStack(spacing: 0) {
                        BannerView(banner: banner) {
                            planner.dismissBanner(banner.id)
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 4)
                        Spacer(minLength: 0)
                    }
                    // A move alone: an opacity transition would fade the
                    // lime check through the banner's own opacity.
                    .transition(.move(edge: .top))
                }
            }
            .animation(.snappy, value: planner.banner)
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
                keyboardUp = true
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in
                keyboardUp = false
            }
    }
}

extension View {
    /// The planner's banner over this view (`PlannerBannerOverlay`).
    func plannerBanner() -> some View {
        modifier(PlannerBannerOverlay())
    }
}

/// The planner's banner: it goes by itself after a few seconds
/// (`SamplePlanner.show`, which also has VoiceOver say it), and a tap
/// dismisses it sooner. For where there is no field to tuck it behind
/// (`TuckedNotice`): a page with its own keyboard up (`PlannerBannerOverlay`),
/// or an item's page or sheet. In the tucked notice's words and colours.
struct BannerView: View {
    var banner: PlannerBanner
    var onDismiss: () -> Void

    var body: some View {
        Button(action: onDismiss) {
            HStack(spacing: 8) {
                Image(systemName: banner.isError ? "exclamationmark.circle" : "checkmark")
                    .foregroundStyle(banner.isError ? Color.red : Color.secondary)
                Text(banner.text)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Color.primary)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        // Not `.plain`, whose press fades the lime tick.
        .buttonStyle(PressScaleStyle(scale: 0.97))
        .accessibilityHint("Dismisses the message")
    }
}
