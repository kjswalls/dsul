import SwiftUI

extension View {
    /// The shell's top (mock #d-r15 K5 and #d-r20): the system bar hidden, a
    /// K5 key at each top corner with the title between them, a page-coloured
    /// fade behind the title only (the corners stay clear so the keys' frost
    /// shows), and content starting 118pt from the screen's top. Rows scroll
    /// under the keys and blur through them.
    func shellTopChrome<Leading: View, Title: View, Trailing: View>(
        @ViewBuilder leading: () -> Leading,
        @ViewBuilder title: () -> Title,
        @ViewBuilder trailing: () -> Trailing
    ) -> some View {
        modifier(ShellTopChrome(leading: leading(), title: title(), trailing: trailing()))
    }
}

extension EnvironmentValues {
    /// The screen's top safe area inset, as the shell's root reads it.
    @Entry var shellSafeTop: CGFloat = 0
}

private struct ShellTopChrome<Leading: View, Title: View, Trailing: View>: ViewModifier {
    var leading: Leading
    var title: Title
    var trailing: Trailing

    /// The screen's safe area top, read once at the shell's root (RootView),
    /// where nothing pads it, so the padding here never feeds back into it.
    @Environment(\.shellSafeTop) private var safeTop

    /// The keys' top: 50pt from the screen's top, or lower on a phone whose
    /// status bar reaches further down.
    private var keysTop: CGFloat { max(ShellMetrics.keysTop, safeTop - 12) }

    func body(content: Content) -> some View {
        content
            .toolbar(.hidden, for: .navigationBar)
            .safeAreaPadding(.top, max(0, keysTop + ShellMetrics.contentTop - ShellMetrics.keysTop - safeTop))
            .overlay(alignment: .top) {
                ZStack(alignment: .top) {
                    TopFade(height: ShellMetrics.topFadeHeight + keysTop - ShellMetrics.keysTop)
                    ZStack {
                        title
                            .frame(maxWidth: .infinity)
                            .padding(.horizontal, ShellMetrics.keySize + 24)
                        HStack(alignment: .center) {
                            leading
                            Spacer(minLength: 8)
                            trailing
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

/// The page colour behind the title: solid to 80% of its height, then
/// clear; and across, clear at the corners (to 78pt from the left and from
/// 66pt off the right), solid from 128pt in on each side.
private struct TopFade: View {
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
