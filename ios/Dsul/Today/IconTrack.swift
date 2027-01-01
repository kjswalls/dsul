import SwiftUI

/// One stop on an `IconTrack`: what it is called, and its icon.
struct IconTrackItem<ID: Hashable>: Identifiable {
    var id: ID
    var title: String
    var systemImage: String
}

/// A track whose stops take a braindump row dragged up from the drawer
/// (mobile overhaul phase 3): `hover` while one is held over a stop (Buckets
/// jumps to that part), `land` when it is let go there.
struct IconTrackDrop<ID: Hashable> {
    var hover: (ID) -> Void
    var land: (ID, UUID) -> Void
}

/// The title menu's layouts: a soft track of icons, the chosen one on a paper
/// plate (E2 2026-12-26; web's `IconTrack labels="none"`). The names stay
/// VoiceOver's. Tabs across a page's top are `KindTabs`.
struct IconTrack<ID: Hashable>: View {
    var items: [IconTrackItem<ID>]
    @Binding var selection: ID
    /// What VoiceOver calls the track, "Layout".
    var label: String

    @Namespace private var plateSpace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var taps = 0

    private static var height: CGFloat { 38 }
    private static var inset: CGFloat { 3 }

    var body: some View {
        HStack(spacing: 2) {
            ForEach(items) { item in
                stop(item)
            }
        }
        .padding(Self.inset)
        .frame(height: Self.height)
        .background(RoundedRectangle(cornerRadius: ShellMetrics.keyCorner, style: .continuous)
            .fill(ShellColors.well))
        // A fixed 38pt row: past xxxLarge the names would spill out of it.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        // A tap's haptic alone: a page that settles after a swipe, or one
        // the app opens, changes `selection` without one.
        .sensoryFeedback(.selection, trigger: taps)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }

    private func stop(_ item: IconTrackItem<ID>) -> some View {
        let selected = item.id == selection
        let plate = RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
        return Button {
            if !selected { taps += 1 }
            // Reduce Motion: the plate moves at once instead of sliding.
            withAnimation(reduceMotion ? nil : .snappy) { selection = item.id }
        } label: {
            Image(systemName: item.systemImage)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(selected ? Color.primary : Color.secondary)
                .frame(minWidth: 36, maxWidth: .infinity, maxHeight: .infinity)
            .background {
                if selected {
                    ZStack {
                        plate.fill(ShellColors.face)
                            .shadow(color: .black.opacity(0.08), radius: 1.5, y: 1)
                        plate.strokeBorder(ShellColors.hairline, lineWidth: 0.5)
                    }
                    .matchedGeometryEffect(id: "plate", in: plateSpace)
                }
            }
            // Drawn 32pt tall, hit over 44: the overhang grows the hit
            // shape and leaves the layout alone.
            .padding(.vertical, 6)
            .contentShape(Rectangle())
            .padding(.vertical, -6)
        }
        .buttonStyle(PressScaleStyle(scale: 0.96))
        .layoutPriority(selected ? 1 : 0)
        .accessibilityLabel(item.title)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityShowsLargeContentViewer {
            Label(item.title, systemImage: item.systemImage)
        }
    }
}
