import DsulCore
import SwiftUI

/// What bar D's field finds as you type on Today or Braindump (Kirby's picks
/// 2026-12-21: P1, nothing until you type; the field is the omnibar, so there
/// is no Search tab; phone web's omnibar panel). A frosted card above the
/// field: up to four items whose title holds what's typed (a tap opens the
/// item's page), then the other tab's add, "Add to Braindump" on Today and
/// "Add to Today" on Braindump. Return adds to the tab the field is on.
struct FieldMatches: View {
    var query: String
    /// The field is Today's: Return adds to today, the other action to the
    /// braindump.
    var toToday: Bool
    /// The planner's day, as the field names it.
    var dayWord: String = "Today"
    var onOpen: (UUID) -> Void
    var onAddOther: () -> Void

    @Environment(SamplePlanner.self) private var planner

    private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var matches: [SampleItem] {
        Array(planner.items.filter { $0.title.localizedStandardContains(trimmed) }.prefix(4))
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: ShellMetrics.fieldCorner, style: .continuous)
        VStack(alignment: .leading, spacing: 0) {
            ForEach(matches) { item in
                Button {
                    onOpen(item.id)
                } label: {
                    row(icon: "magnifyingglass", text: Text(item.title))
                }
                .buttonStyle(PressScaleStyle(scale: 0.98))
                .accessibilityHint("Opens details")
            }
            Button(action: onAddOther) {
                row(icon: toToday ? "tray" : "sun.max",
                    text: Text("Add to \(toToday ? "Braindump" : dayWord) \(Text("\u{201C}\(trimmed)\u{201D}").foregroundStyle(Color.secondary))"))
            }
            .buttonStyle(PressScaleStyle(scale: 0.98))
            .accessibilityLabel("Add \(trimmed) to \(toToday ? "Braindump" : dayWord)")
        }
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(shape.fill(.regularMaterial))
        .overlay(shape.strokeBorder(ShellColors.hairline, lineWidth: 0.5))
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private func row(icon: String, text: Text) -> some View {
        HStack(spacing: 10) {
            Image(systemName: icon)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Color.secondary)
                .frame(width: 20)
                .accessibilityHidden(true)
            text
                .font(.callout)
                .foregroundStyle(Color.primary)
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 40)
        .contentShape(Rectangle())
    }
}
