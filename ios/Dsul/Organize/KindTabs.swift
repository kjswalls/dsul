import SwiftUI

/// Organize's kind tabs (Kirby's B, 2026-12-31) and Buckets' parts of the day
/// (2027-01-01); web components/mobile/kind-tabs.tsx: bare icons across the page, the one you
/// are on named on a soft plate that slides to the next.
struct KindTabs<ID: Hashable>: View {
    var items: [IconTrackItem<ID>]
    @Binding var selection: ID
    /// What VoiceOver calls the tabs.
    var label: String
    /// Where it is now (a part of the day): a short lime rule under its icon,
    /// chosen or not.
    var nowID: ID? = nil
    /// Called after a tap, with what it picked.
    var onPick: (ID) -> Void = { _ in }
    /// Set where the tabs are drop targets (Buckets' parts), nil elsewhere.
    var drop: IconTrackDrop<ID>? = nil

    @Namespace private var plateSpace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var taps = 0

    var body: some View {
        HStack(spacing: 0) {
            ForEach(items) { item in
                if item.id != items.first?.id { Spacer(minLength: 0) }
                if let drop {
                    tab(item)
                        .dropDestination(for: ItemRef.self) { (refs: [ItemRef], _: DropSession) in
                            guard let ref = refs.first else { return }
                            drop.land(item.id, ref.id)
                        }
                        .onDropSessionUpdated { session in
                            switch session.phase {
                            case .entering, .active: drop.hover(item.id)
                            default: break
                            }
                        }
                } else {
                    tab(item)
                }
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
        let isNow = item.id == nowID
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
            .overlay(alignment: .bottom) {
                if isNow {
                    Capsule()
                        .fill(Color.accentColor)
                        .frame(width: 14, height: 2)
                        .padding(.bottom, 3)
                }
            }
            // Drawn 38pt tall, hit over 44.
            .padding(.vertical, 3)
            .contentShape(Rectangle())
            .padding(.vertical, -3)
        }
        .buttonStyle(PressScaleStyle(scale: 0.96))
        .accessibilityLabel(item.title)
        .accessibilityValue(isNow ? Text("Now") : Text(""))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityShowsLargeContentViewer {
            Label(item.title, systemImage: item.systemImage)
        }
    }
}

/// The tab bar's frost hung from the top of the screen (web `.m-page-tray`):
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
