import SwiftUI
import UIKit

// Mobile overhaul phase 4 (mock #d-r19, #d-r18): an item or a container is a
// full page pushed on the tab's stack, never a sheet. Its top is the shell's
// (`shellTopChrome`): the K5 back key at the top left, the ⋯ key at the top
// right, content from 118pt, and the system bar hidden. A swipe from the left
// edge goes back, as on any pushed page (`PopGestureHook`, since hiding the
// system bar turns that swipe off). An item's page ends in its own foot
// (Item/ItemFoot.swift), with the page scrolling under it. The web's pages are app/item/[id] and app/<kind>/[id], drawn by
// components/ai/rail/*-head.tsx in a page frame.

/// An item's or a container's top line (Kirby's P1, 2026-12-29; web
/// components/mobile/phone-page.tsx): the kind's symbol, the kind, and the
/// page's name in grey after a dot, as Braindump's and Ask's titles.
struct PageLine: Equatable {
    var kind: String
    var symbol: String
    var place: String?
}

extension View {
    /// A pushed page's top: the back key, a title that shows once the page's
    /// own has scrolled under the keys (`title`, nil for none), and the
    /// trailing keys (⋯, Done, Edit). With `line`, Today's line instead: a
    /// bare ‹, the kind and the name on the left, bare keys on the right.
    @ViewBuilder
    func pageChrome<Trailing: View>(title: String? = nil, line: PageLine? = nil,
                                    @ViewBuilder trailing: () -> Trailing) -> some View {
        if let line {
            self
                .shellTopChrome(line: true) {
                    PageBackKey()
                        .environment(\.keysBare, true)
                } title: {
                    TabTitle(name: line.kind, place: line.place) {
                        Image(systemName: line.symbol)
                            .font(.system(size: 15))
                            .foregroundStyle(Color.primary)
                    }
                } trailing: {
                    // On the line alone, so the page's own keys keep theirs.
                    trailing()
                        .environment(\.keysBare, true)
                }
                .navigationBarBackButtonHidden(true)
                .background(PopGestureHook())
        } else {
            plainPageChrome(title: title, trailing: trailing)
        }
    }

    private func plainPageChrome<Trailing: View>(title: String?,
                                                 @ViewBuilder trailing: () -> Trailing) -> some View {
        self
            .shellTopChrome {
                PageBackKey()
            } title: {
                Text(title ?? "")
                    .font(.headline)
                    .foregroundStyle(Color.primary)
                    .lineLimit(1)
                    .opacity(title == nil ? 0 : 1)
                    .accessibilityHidden(title == nil)
            } trailing: {
                trailing()
            }
            .navigationBarBackButtonHidden(true)
            .background(PopGestureHook())
    }
}

/// The K5 back key: pops the page.
struct PageBackKey: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Button {
            dismiss()
        } label: {
            FrostKeyLabel {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.primary)
            }
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .accessibilityLabel("Back")
        .accessibilityShowsLargeContentViewer {
            Label("Back", systemImage: "chevron.left")
        }
    }
}

/// A K5 key's face around a symbol, for a trailing key (⋯, Done).
struct PageKeyLabel: View {
    var systemImage: String

    var body: some View {
        FrostKeyLabel {
            Image(systemName: systemImage)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Color.primary)
        }
    }
}

/// A K5 key's face around a word (Edit, Done on a container's page).
struct PageWordKeyLabel: View {
    var word: String

    var body: some View {
        FrostKeyLabel {
            Text(word)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.primary)
        }
    }
}

/// A frosted K5 face in any shape: the foot keys' (`ShellMetrics.bottomRowKey`,
/// whose outer bottom corners follow the display's). As `FrostKeyBackground`:
/// the frost tinted to the key colour at 62%, a hairline, and a thin skirt.
struct FrostShapeBackground<S: Shape>: View {
    var shape: S

    var body: some View {
        ZStack {
            shape.offset(y: 1.5).subtracting(shape)
                .fill(ShellColors.skirt.opacity(0.85))
            shape.fill(.ultraThinMaterial)
            shape.fill(ShellColors.key.opacity(0.62))
            shape.stroke(ShellColors.hairline, lineWidth: 0.5)
        }
    }
}

/// Hiding the system bar (the K5 keys stand in for it) turns off the stack's
/// swipe from the left edge. This puts it back on every pushed page: the
/// stack's edge-pan asks `PopGestureDelegate`, which lets it begin whenever
/// there is a page to go back to.
struct PopGestureHook: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> HookController { HookController() }
    func updateUIViewController(_ controller: HookController, context: Context) {}

    final class HookController: UIViewController {
        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            if let nav = navigationController { PopGestureDelegate.shared.attach(nav) }
        }
    }
}

@MainActor
private final class PopGestureDelegate: NSObject, UIGestureRecognizerDelegate {
    static let shared = PopGestureDelegate()
    /// Each stack's edge-pan, to its stack; weak both ways.
    private let stacks = NSMapTable<UIGestureRecognizer, UINavigationController>.weakToWeakObjects()

    func attach(_ nav: UINavigationController) {
        guard let pan = nav.interactivePopGestureRecognizer, pan.delegate !== self else { return }
        stacks.setObject(nav, forKey: pan)
        pan.delegate = self
        pan.isEnabled = true
    }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard let nav = stacks.object(forKey: gestureRecognizer) else { return false }
        return nav.viewControllers.count > 1 && nav.transitionCoordinator == nil
    }
}
