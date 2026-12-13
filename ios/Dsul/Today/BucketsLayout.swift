import DsulCore
import SwiftUI

/// The Buckets layout (E and G boards): one card per bucket with its count,
/// or "Nothing yet" when it's empty. The rule that files each item is
/// DsulCore's `bucketDayRows`, the port of lib/day-items.ts. Rows tick and
/// open as on List, and swipe and peek as on List (mobile overhaul phase 3).
/// A row dragged up from the braindump drawer onto a card lands in that part
/// of the day, under a glowing lime line at the card's foot. Signed in, a pull
/// refreshes it.
struct BucketsLayout: View {
    @Environment(SamplePlanner.self) private var planner
    var nowMin: Int

    /// The boards' order, Anytime last. The web draws `bucketOrder`
    /// (Anytime first); the phone follows the design here.
    static let order: [DayBucket] = [.morning, .afternoon, .evening, .anytime]

    var body: some View {
        let buckets = planner.buckets()
        ScrollView {
            LazyVStack(spacing: 10) {
                if !planner.hasLoaded {
                    PlannerLoadingRow()
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 6)
                }
                // Leftovers on Today, above the buckets, on today only.
                GhostFold(host: .card)
                ForEach(Self.order, id: \.self) { bucket in
                    BucketCard(bucket: bucket, items: buckets[bucket] ?? [], nowMin: nowMin)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
        .modifier(LiveRefresh(planner: planner))
    }
}

private struct BucketCard: View {
    var bucket: DayBucket
    var items: [SampleItem]
    var nowMin: Int

    @Environment(SamplePlanner.self) private var planner
    @Environment(ScheduleDrag.self) private var drag
    /// A drawer row hovers this card.
    @State private var targeted = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: Self.icon(bucket))
                    .foregroundStyle(Self.tint(bucket))
                    .frame(width: 18)
                Text(bucket.label)
                    .font(.subheadline.weight(.semibold))
                Spacer()
                Text(items.isEmpty ? "Nothing yet" : "\(items.count)")
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)

            ForEach(items) { item in
                ItemRow(item: item, done: planner.isDone(item), skipped: planner.isSkipped(item),
                        isNow: planner.isOnToday && PlannerFormat.isNow(startMin: item.startMin,
                                                                       durationMin: item.durationMin,
                                                                       nowMin: nowMin),
                        streaksEnabled: planner.settings.streaksEnabled,
                        steps: planner.stepProgress(of: item, on: planner.selectedDay),
                        onToggle: {
                            withAnimation(.snappy) { planner.toggle(item.id) }
                        },
                        onOpen: { planner.open(item.id, day: .selected) })
                .rowMoves(item, day: planner.selectedDay, surface: Color(.secondarySystemBackground))
            }
            if targeted {
                DropLine(inset: 0)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous)
            .fill(Color(.secondarySystemBackground)))
        // A braindump row dragged up from the drawer lands in this part of
        // the day.
        .dropDestination(for: ItemRef.self) { (refs: [ItemRef], _: DropSession) in
            targeted = false
            guard let ref = refs.first else { return }
            withAnimation(.snappy) { planner.placeOnDay(ref.id, bucket: bucket) }
        }
        .onDropSessionUpdated { session in
            drag.noteDropUpdate()
            switch session.phase {
            case .entering, .active: targeted = true
            case .exiting, .ended: targeted = false
            default: break
            }
        }
        .sensoryFeedback(.selection, trigger: targeted)
        .animation(.snappy(duration: 0.2), value: targeted)
    }

    private static func icon(_ bucket: DayBucket) -> String {
        switch bucket {
        case .morning: "sunrise"
        case .afternoon: "sun.max"
        case .evening: "moon"
        case .anytime: "clock"
        }
    }

    private static func tint(_ bucket: DayBucket) -> Color {
        switch bucket {
        case .morning, .afternoon: .orange
        case .evening, .anytime: .secondary
        }
    }
}
