import DsulCore
import SwiftUI
import UIKit

// Swiping between the tabs (Kirby, 2027-01-01; phone web's
// hooks/use-tab-swipe.ts): a sideways swipe on open space carries the page
// with the finger and brings its neighbour in the bar's row in beside it. Let
// go far enough, or with a flick, and it stays (DsulCore `tabSwipeCommits`).
// What keeps its own sideways swipe: a row (and anything else marked
// `keepsSideSwipe`), a view that can still scroll that way (Buckets' parts
// until the first or last), and a pushed page, whose swipe is Back.

/// A swipe between two tabs in flight, from the finger claiming it until the
/// pages have settled; both are drawn meanwhile. Only the pages' offsets read
/// `dx`, so a move redraws nothing else.
@Observable @MainActor
final class TabSwipe {
    struct Pair: Equatable {
        var from: AppTab
        var to: AppTab
        /// 1 when `to` is on the right.
        var dir: Int
    }

    private(set) var pair: Pair?
    private(set) var dx: CGFloat = 0
    /// Which swipe the settling animation belongs to.
    @ObservationIgnored private var run = 0

    func includes(_ tab: AppTab) -> Bool { pair?.from == tab || pair?.to == tab }

    /// Where `tab`'s page sits, `width` being the screen's.
    func offset(of tab: AppTab, width: CGFloat) -> CGFloat {
        guard let pair else { return 0 }
        if pair.from == tab { return dx }
        if pair.to == tab { return dx + CGFloat(pair.dir) * width }
        return 0
    }

    func begin(_ next: Pair) {
        finish()
        pair = next
    }

    /// Only toward the tab it set out for: back past the start stops there.
    func follow(_ translation: CGFloat) {
        guard let pair else { return }
        dx = pair.dir == 1 ? min(0, translation) : max(0, translation)
    }

    /// The finger lifted: the pages ride on to the new tab, or back.
    func settle(landed: Bool, width: CGFloat) {
        guard let pair else { return }
        let mine = run
        withAnimation(.snappy(duration: 0.3, extraBounce: 0)) {
            dx = landed ? -CGFloat(pair.dir) * width : 0
        } completion: {
            if self.run == mine { self.finish() }
        }
    }

    /// Over at once: nothing is left half way.
    func finish() {
        run += 1
        guard pair != nil || dx != 0 else { return }
        var still = Transaction()
        still.disablesAnimations = true
        withTransaction(still) {
            pair = nil
            dx = 0
        }
    }
}

/// A tab's page beside its neighbour while a swipe moves them.
struct TabSwipeOffset: ViewModifier {
    let swipe: TabSwipe
    let tab: AppTab
    let width: CGFloat

    func body(content: Content) -> some View {
        content.offset(x: swipe.offset(of: tab, width: width))
    }
}

/// The last touch that landed on something with a sideways swipe of its own.
@MainActor
enum SideSwipeKeeper {
    weak static var touch: UITouch?
}

extension View {
    /// A sideways swipe here is this view's own, never a change of tab.
    func keepsSideSwipe() -> some View { gesture(SideSwipeMark()) }
}

/// Only notes the touch; it never begins, so nothing else is held up.
private struct SideSwipeMark: UIGestureRecognizerRepresentable {
    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        return pan
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            SideSwipeKeeper.touch = touch
            return true
        }

        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool { false }
    }
}

/// The pages' pan: begins only on a sideways move that nothing under the
/// finger keeps and that has a tab to go to.
struct TabPan: UIGestureRecognizerRepresentable {
    /// Is there a tab that way (1 is a swipe left)?
    var allows: (Int) -> Bool
    var onBegin: (Int) -> Void
    var onChange: (CGFloat) -> Void
    /// The travel and its pace (points a second), or nil for a cancel.
    var onEnd: ((x: CGFloat, speed: CGFloat)?) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.maximumNumberOfTouches = 1
        pan.delegate = context.coordinator
        context.coordinator.allows = allows
        return pan
    }

    func updateUIGestureRecognizer(_ recognizer: UIPanGestureRecognizer, context: Context) {
        context.coordinator.allows = allows
    }

    func handleUIGestureRecognizerAction(_ recognizer: UIPanGestureRecognizer, context: Context) {
        switch recognizer.state {
        case .began:
            onBegin(context.coordinator.dir)
            // From here, so the page doesn't jump by the distance that told
            // the swipe from a scroll.
            recognizer.setTranslation(.zero, in: recognizer.view)
        case .changed:
            onChange(recognizer.translation(in: recognizer.view).x)
        case .ended:
            onEnd((recognizer.translation(in: recognizer.view).x, recognizer.velocity(in: recognizer.view).x))
        case .cancelled, .failed:
            onEnd(nil)
        default: break
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var allows: (Int) -> Bool = { _ in false }
        private(set) var dir = 1
        private weak var touch: UITouch?

        func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            self.touch = touch
            return true
        }

        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer, let touch else { return false }
            let velocity = pan.velocity(in: pan.view)
            guard abs(velocity.x) > abs(velocity.y) * 1.2 else { return false }
            dir = velocity.x < 0 ? 1 : -1
            guard touch !== SideSwipeKeeper.touch, !Self.isKept(under: touch.view, dir: dir) else { return false }
            return allows(dir)
        }

        /// A view under the finger that can still scroll that way, or a page
        /// pushed on its stack (its swipe is Back).
        private static func isKept(under view: UIView?, dir: Int) -> Bool {
            var responder: UIResponder? = view
            while let here = responder {
                if let scroll = here as? UIScrollView {
                    let left = -scroll.adjustedContentInset.left
                    let right = scroll.contentSize.width + scroll.adjustedContentInset.right - scroll.bounds.width
                    if right - left > 1,
                       dir == 1 ? scroll.contentOffset.x < right - 1 : scroll.contentOffset.x > left + 1 {
                        return true
                    }
                }
                if let stack = here as? UINavigationController, stack.viewControllers.count > 1 { return true }
                responder = here.next
            }
            return false
        }

        /// A sideways scroll view at its end waits for this to say no first,
        /// so Buckets' last part turns the tab rather than bouncing.
        func gestureRecognizer(_ recognizer: UIGestureRecognizer,
                               shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
            guard let scroll = other.view as? UIScrollView, other === scroll.panGestureRecognizer else { return false }
            return scroll.contentSize.width > scroll.bounds.width + 1
        }
    }
}
