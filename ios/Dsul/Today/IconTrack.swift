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

/// The phone's one way of choosing between a few things (mock #d-r8, S1):
/// a soft track of icons, the chosen one on a paper plate that widens to show
/// its name, with no counts. Buckets' parts and the title menu's layouts both
/// draw it. `nowID` takes the lime skirt (mock #d-r9, N3): a thin lime base
/// along the plate when it is the chosen one, a short lime rule under the
/// icon alone when it is not, so the part you look at and the part it is
/// now stay two marks.
struct IconTrack<ID: Hashable>: View {
    var items: [IconTrackItem<ID>]
    @Binding var selection: ID
    var nowID: ID? = nil
    /// What VoiceOver calls the track, "Layout" or "Part of the day".
    var label: String
    /// Called after a tap picks a stop (not when `selection` changes from
    /// outside), so a caller can tell a choice from a swipe.
    var onPick: (ID) -> Void = { _ in }
    /// Set where the stops are drop targets (Buckets' parts), nil elsewhere.
    var drop: IconTrackDrop<ID>? = nil
    /// False draws icons alone, the chosen one on its plate with no name
    /// (the title menu's layouts, E2 2026-12-26; web's `labels="none"`). The
    /// names stay VoiceOver's.
    var showsNames: Bool = true

    @Namespace private var plateSpace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var taps = 0

    private static var height: CGFloat { 38 }
    private static var inset: CGFloat { 3 }

    var body: some View {
        HStack(spacing: 2) {
            ForEach(items) { item in
                if let drop {
                    stop(item)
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
                    stop(item)
                }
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
        let isNow = item.id == nowID
        let plate = RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
        return Button {
            if !selected { taps += 1 }
            // Reduce Motion: the plate moves at once instead of sliding.
            withAnimation(reduceMotion ? nil : .snappy) { selection = item.id }
            onPick(item.id)
        } label: {
            HStack(spacing: 5) {
                Image(systemName: item.systemImage)
                    .font(.system(size: 13, weight: .medium))
                    .overlay(alignment: .bottom) {
                        // N3 off the plate: a short lime rule under the icon.
                        if isNow && !selected {
                            Capsule()
                                .fill(Color.accentColor)
                                .frame(width: 14, height: 2)
                                .offset(y: 7)
                        }
                    }
                if selected && showsNames {
                    Text(item.title)
                        .font(.footnote.weight(.semibold))
                        .lineLimit(1)
                        .fixedSize()
                        .transition(.opacity)
                }
            }
            .foregroundStyle(selected ? Color.primary : Color.secondary)
            .padding(.horizontal, selected && showsNames ? 12 : 0)
            .frame(minWidth: showsNames ? (selected ? 92 : nil) : 36,
                   maxWidth: showsNames ? (selected ? nil : .infinity) : .infinity,
                   maxHeight: .infinity)
            .background {
                if selected {
                    ZStack {
                        // N3 on the plate: the plate's own shape, 2pt lower,
                        // less the plate: a lime skirt, the keycap language.
                        if isNow {
                            plate.offset(y: 2).subtracting(plate)
                                .fill(Color.accentColor)
                        }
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
        .accessibilityValue(isNow ? Text("Now") : Text(""))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityShowsLargeContentViewer {
            Label(item.title, systemImage: item.systemImage)
        }
    }
}
