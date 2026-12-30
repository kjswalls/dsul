import SwiftUI

/// A tab's title on its top line (Kirby's I4, 2026-12-29; web
/// components/mobile/tab-title.tsx): the tab's own small icon, its name in
/// regular weight, then a grey second word for where you are inside it
/// ("· 12", "· New chat"). Built like Today's calendar tile and weekday:
/// the icon is the tile's 18pt, the gap and the type are the weekday's.
struct TabTitle<Icon: View>: View {
    var name: String
    var place: String?
    @ViewBuilder var icon: () -> Icon

    var body: some View {
        HStack(spacing: 6) {
            icon()
                .frame(width: 18, height: 18)
                .accessibilityHidden(true)
            Text(name)
                .font(.subheadline)
                .foregroundStyle(Color.primary)
                .layoutPriority(1)
            if let place, !place.isEmpty {
                Text("· \(place)")
                    .font(.subheadline)
                    .foregroundStyle(Color.secondary)
                    .truncationMode(.tail)
                    .transition(.opacity)
            }
        }
        .lineLimit(1)
        // An item's name arrives as its title scrolls under the line.
        .animation(.easeOut(duration: 0.2), value: place == nil)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}
