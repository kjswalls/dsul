import SwiftUI
import UIKit

// Mobile overhaul phase 4 (mock #d-r19, #d-r18): an item or a container is a
// full page pushed on the tab's stack, never a sheet. Its top is the shell's
// (`shellTopChrome`): the K5 back key at the top left, the ⋯ key at the top
// right, content from 118pt, and the system bar hidden. A swipe from the left
// edge goes back, as on any pushed page (`PopGestureHook`, since hiding the
// system bar turns that swipe off). An item's page ends in its foot moves
// (`FootKeyRow`, bare on frost, folding to the middle as the page scrolls),
// with the page scrolling under them. The web's pages are app/item/[id] and app/<kind>/[id], drawn by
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

/// One foot move: an icon over a word (RowMovesModel's `FootKeyModel`).
typealias FootKey = FootKeyModel

/// The item page's foot moves, bare on frost (Kirby's F2, 2026-12-19,
/// replacing the V2 frosted keys; web components/mobile/phone-page.tsx
/// PhoneFootKeys): four moves, icon over word, spread across the width with no
/// key faces, under a hairline, on the shell's frosted tray. `folded` (the
/// page scrolled down, `FoldsFootKeys`) drops the words and gathers the icons
/// into a small row in the middle, as the tab row folds. A press lights the
/// tab plate behind the move.
struct FootKeyRow: View {
    let keys: [FootKey]
    var folded = false
    let onTap: (FootKey) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The row's height open: icon, word and their padding.
    static let height: CGFloat = 52
    /// And folded, icons alone.
    static let foldedHeight: CGFloat = 40
    /// The folded row's width, centred.
    static let foldedWidth: CGFloat = 200
    /// From the screen's bottom edge, and its sides.
    static let inset: CGFloat = ShellMetrics.bottomRowInset

    var body: some View {
        HStack(spacing: 0) {
            ForEach(keys, id: \.id) { key in
                Button {
                    onTap(key)
                } label: {
                    VStack(spacing: folded ? 0 : 4) {
                        Image(systemName: key.systemImage)
                            .font(.system(size: 17, weight: .medium))
                        if !folded {
                            Text(key.word)
                                .font(.caption2.weight(.medium))
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                                .transition(.opacity)
                        }
                    }
                    .foregroundStyle(key.enabled ? Color.primary : Color.secondary.opacity(0.6))
                    .frame(maxWidth: .infinity)
                    .frame(height: folded ? Self.foldedHeight : Self.height)
                    .contentShape(Rectangle())
                }
                .buttonStyle(FootPlateStyle())
                .disabled(!key.enabled)
                .accessibilityLabel(Text(key.word))
                .accessibilityShowsLargeContentViewer {
                    Label(key.word, systemImage: key.systemImage)
                }
            }
        }
        .frame(maxWidth: folded ? Self.foldedWidth : .infinity)
        .overlay(alignment: .top) {
            Rectangle()
                .fill(ShellColors.hairline)
                .frame(height: 0.5)
                .padding(.horizontal, 12)
                .offset(y: -6)
                .opacity(folded ? 0 : 1)
        }
        // The row is a fixed height; its words stop growing where they'd spill.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .padding(.horizontal, Self.inset)
        .padding(.bottom, Self.inset)
        .frame(maxWidth: .infinity)
        .background(alignment: .bottom) {
            // The tab bar's frost, rising from the screen's edge and fading
            // out 28pt above the row.
            Rectangle()
                .fill(.ultraThinMaterial)
                .overlay(ShellColors.paper.opacity(0.55))
                .padding(.top, -28)
                .mask(LinearGradient(stops: [
                    .init(color: .black, location: 0),
                    .init(color: .black, location: 0.6),
                    .init(color: .clear, location: 1),
                ], startPoint: .bottom, endPoint: .top))
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
        .animation(reduceMotion ? nil : .snappy(duration: 0.34), value: folded)
    }
}

/// A foot move's press: the tab plate behind it, the icon never fading.
private struct FootPlateStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(ShellColors.well)
                    .opacity(configuration.isPressed ? 1 : 0)
            }
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
}

/// Folds the item page's foot moves as its scroll view moves (web's
/// useFootFold, the thresholds the tab bar's scroll fold used): down a few points
/// folds; up a little, back near the top, or at the very end opens.
struct FoldsFootKeys: ViewModifier {
    @Binding var folded: Bool

    private struct Spot: Equatable {
        var y: CGFloat
        var atEnd: Bool
    }

    func body(content: Content) -> some View {
        content.onScrollGeometryChange(for: Spot.self) { g in
            let y = g.contentOffset.y + g.contentInsets.top
            let end = g.contentSize.height + g.contentInsets.top + g.contentInsets.bottom - g.containerSize.height
            return Spot(y: y, atEnd: y >= end - 4)
        } action: { old, new in
            let next: Bool
            if new.y < 12 || new.atEnd {
                next = false
            } else if new.y - old.y > 4 {
                next = true
            } else if old.y - new.y > 8 {
                next = false
            } else {
                return
            }
            if next != folded { folded = next }
        }
    }
}

extension View {
    func foldsFootKeys(_ folded: Binding<Bool>) -> some View { modifier(FoldsFootKeys(folded: folded)) }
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
