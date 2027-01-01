import SwiftUI

/// Organize's kind tabs (Kirby's B, 2026-12-31; web
/// components/mobile/kind-tabs.tsx): bare icons across the page, the one you
/// are on named on a soft plate that slides to the next.
struct KindTabs<ID: Hashable>: View {
    var items: [IconTrackItem<ID>]
    @Binding var selection: ID
    /// What VoiceOver calls the tabs.
    var label: String
    /// Called after a tap, with what it picked.
    var onPick: (ID) -> Void = { _ in }

    @Namespace private var plateSpace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var taps = 0

    var body: some View {
        HStack(spacing: 0) {
            ForEach(items) { item in
                if item.id != items.first?.id { Spacer(minLength: 0) }
                tab(item)
            }
        }
        .frame(height: ShellMetrics.tabHeight)
        // One fixed row: past xxxLarge the name would spill out of it.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .sensoryFeedback(.selection, trigger: taps)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }

    private func tab(_ item: IconTrackItem<ID>) -> some View {
        let selected = item.id == selection
        return Button {
            if !selected { taps += 1 }
            withAnimation(reduceMotion ? nil : .snappy) { selection = item.id }
            onPick(item.id)
        } label: {
            HStack(spacing: 6) {
                Image(systemName: item.systemImage)
                    .font(.system(size: 16))
                if selected {
                    Text(item.title)
                        .font(.subheadline)
                        .lineLimit(1)
                        .fixedSize()
                        .transition(.opacity)
                }
            }
            .foregroundStyle(selected ? Color.primary : Color.secondary)
            .padding(.horizontal, 13)
            .frame(minWidth: 44, maxHeight: .infinity)
            .background {
                if selected {
                    RoundedRectangle(cornerRadius: ShellMetrics.tabCorner, style: .continuous)
                        .fill(Color.primary.opacity(0.07))
                        .matchedGeometryEffect(id: "plate", in: plateSpace)
                }
            }
            // Drawn 38pt tall, hit over 44.
            .padding(.vertical, 3)
            .contentShape(Rectangle())
            .padding(.vertical, -3)
        }
        .buttonStyle(PressScaleStyle(scale: 0.96))
        .accessibilityLabel(item.title)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityShowsLargeContentViewer {
            Label(item.title, systemImage: item.systemImage)
        }
    }
}

/// The tab bar's frost hung from the top of the screen (web `.m-head-tray`):
/// the page colour at 55% over a blur, clear over its last 28pt. Behind a
/// page's line and the tabs pinned under it.
struct HeadTray: View {
    var body: some View {
        ZStack {
            Rectangle().fill(.ultraThinMaterial)
            Rectangle().fill(ShellColors.paper.opacity(0.55))
        }
        .mask {
            VStack(spacing: 0) {
                Rectangle()
                LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom)
                    .frame(height: 28)
            }
        }
        .ignoresSafeArea(edges: .top)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
