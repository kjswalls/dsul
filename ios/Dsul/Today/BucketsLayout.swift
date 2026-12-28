import DsulCore
import SwiftUI

/// One page of Buckets on the phone: the whole day (All) or one part of it.
enum BucketsPage: Hashable, Sendable {
    case all
    case part(DayBucket)

    /// The track's order and the pages' (mock #d-r8, S1): All, then the parts
    /// in the web's order, Anytime first (`bucketOrder`).
    static let order: [BucketsPage] = [.all] + bucketOrder.map { .part($0) }

    var title: String {
        switch self {
        case .all: "All"
        case .part(let bucket): bucket.label
        }
    }

    var systemImage: String {
        switch self {
        case .all: "line.3.horizontal"
        case .part(let bucket): bucket.systemImage
        }
    }

    /// Where Buckets opens (mock #d-r7, "Opens on now"): All when it was
    /// the last thing picked, or on any day but today; else the part of the
    /// day it is now (DsulCore `currentBucket`, hooks/use-current-bucket.ts).
    static func opening(isToday: Bool, nowMin: Int, prefersAll: Bool) -> BucketsPage {
        if prefersAll || !isToday { return .all }
        return .part(DayBucket(currentBucket(minute: nowMin)))
    }

    /// Where the now tick sits among a part's rows (mock #d-r7, B2): before
    /// the first timed row that starts after now, else after the last row.
    /// Rows come untimed first, then timed by time (`bucketDayRows`).
    static func nowSlot(startMins: [Int?], nowMin: Int) -> Int {
        return startMins.firstIndex { start in
            guard let start else { return false }
            return start > nowMin
        } ?? startMins.count
    }
}

extension DayBucket {
    var systemImage: String {
        switch self {
        case .anytime: "clock"
        case .morning: "sunrise"
        case .afternoon: "sun.max"
        case .evening: "moon"
        }
    }

    /// A part's heading on its page: "Morning, until noon", from
    /// lib/planner-types.ts `TIME_BUCKET_RANGES`.
    var caption: String {
        switch self {
        case .anytime: "Anytime"
        case .morning: "Morning, until noon"
        case .afternoon: "Afternoon, noon to 5"
        case .evening: "Evening, from 5"
        }
    }

    /// The part after this one in the day, nil after Evening.
    var nextInDay: DayBucket? {
        guard let i = bucketOrder.firstIndex(of: self), i + 1 < bucketOrder.count else { return nil }
        return bucketOrder[i + 1]
    }
}

extension PlannerFormat {
    /// A part's count: "3", or "2 of 5" once something is done; "Nothing
    /// yet" for an empty part.
    static func partCount(done: Int, total: Int) -> String {
        if total == 0 { return "Nothing yet" }
        return done > 0 ? "\(done) of \(total)" : "\(total)"
    }

    /// The Next card's line for tomorrow: "Wed, Dec 9 · 6 things".
    static func tomorrowLine(_ day: DayString, count: Int) -> String {
        let things = count == 0 ? "nothing yet" : count == 1 ? "1 thing" : "\(count) things"
        return shortDate(day) + " \u{00B7} " + things
    }
}

/// The Buckets layout on the phone (mobile overhaul spec, B3 + S1 + N3; mocks
/// #d-r6 to #d-r9): one part of the day at a time, and a sideways swipe pages
/// between them. The parts sit in an icon track pinned under the title: the
/// one you look at widens to show its name, and the part it is now wears the
/// lime skirt. All shows the whole day as one line of parts (B2), lime up to
/// now. Today opens on the part it is now, other days on All, and once All
/// is picked it is remembered. The rule that files each item is DsulCore's
/// `bucketDayRows`, the port of lib/day-items.ts; rows tick, open, swipe and
/// peek as on List (phase 3; a row's sideways pan wins, so a swipe off the
/// rows pages). A braindump row dragged up from the drawer lands in the part
/// whose page it is dropped on, under the glowing lime line, and held over a
/// part's stop on the track it jumps to that part. Signed in, a pull
/// refreshes each page. Today, once done (lib/day-done.ts), each page says
/// "That's the day." over the relay field's glow and folds its rows under
/// "Done · N", one fold for every page (mobile overhaul R2-1).
struct BucketsLayout: View {
    @Environment(SamplePlanner.self) private var planner
    var nowMin: Int

    @State private var page: BucketsPage?
    /// The page Buckets opened on, which alone holds Leftovers on Today:
    /// all five pages are drawn at once, and one fold is enough.
    @State private var openedOn: BucketsPage = .all
    /// All was the last page picked (a tap or a swipe), device-local.
    @AppStorage("today.buckets.all") private var prefersAll = false
    @Environment(ScheduleDrag.self) private var drag
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// (R2-1) The day done's fold is open, one state for every page.
    @State private var showsDoneRows = false

    var body: some View {
        // (Calm Today) Skipped rows leave their parts for the Skipped line at
        // the foot; the next row to do wears its length.
        let filed = planner.buckets()
        let buckets = filed.mapValues { rows in rows.filter { row in !planner.isSkipped(row) } }
        let skippedRows = bucketOrder.flatMap { part in (filed[part] ?? []).filter { row in planner.isSkipped(row) } }
        let shelf = planner.dayShelf(skipped: skippedRows, on: planner.selectedDay)
        let next = planner.nextUp(in: bucketOrder.flatMap { buckets[$0] ?? [] }, on: planner.selectedDay,
                                  nowMin: nowMin)
        // (R2-1) Today's day done (lib/day-done.ts), on All and every part's
        // page, as Day List shows it, while Display hides nothing.
        let dayDone = planner.isOnToday && !planner.display.narrows ? planner.dayDone : nil
        let nowPart: DayBucket? = planner.isOnToday ? DayBucket(currentBucket(minute: nowMin)) : nil
        GeometryReader { proxy in
            let insets = proxy.safeAreaInsets
            ZStack(alignment: .top) {
                ScrollView(.horizontal) {
                    HStack(spacing: 0) {
                        ForEach(BucketsPage.order, id: \.self) { item in
                            Group {
                                switch item {
                                case .all:
                                    DayLinePage(buckets: buckets, nowMin: nowMin, nowPart: nowPart, next: next,
                                                shelf: shelf,
                                                showsFold: openedOn == .all, dayDone: dayDone,
                                                showsDoneRows: $showsDoneRows) { bucket in
                                        pick(.part(bucket))
                                    }
                                case .part(let bucket):
                                    PartPage(bucket: bucket, items: buckets[bucket] ?? [], nowMin: nowMin,
                                             nowPart: nowPart, next: next,
                                             shelf: Self.partShelf(shelf, skipped: (filed[bucket] ?? []).map(\.id)),
                                             showsFold: openedOn == item, dayDone: dayDone,
                                             showsDoneRows: $showsDoneRows) { next in
                                        if let next { pick(.part(next)) } else { openTomorrow() }
                                    }
                                }
                            }
                            // Each page scrolls under the shell's top and foot,
                            // as every other layout does.
                            .safeAreaPadding(.top, insets.top + Self.trackRow)
                            .safeAreaPadding(.bottom, insets.bottom)
                            .containerRelativeFrame(.horizontal)
                            // All five pages are drawn at once and All holds
                            // every row the parts do: VoiceOver reads the page
                            // on screen alone and moves by the track.
                            .accessibilityHidden(item != (page ?? .all))
                            .id(item)
                        }
                    }
                    .scrollTargetLayout()
                }
                .scrollTargetBehavior(.paging)
                .scrollPosition(id: $page)
                .scrollIndicators(.hidden)
                .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
                .onScrollPhaseChange { old, new in
                    // A swipe that settles is a pick, as a tap on the track is;
                    // a move the app makes (opening a day) is not.
                    if old == .interacting || old == .decelerating, new == .idle, let page {
                        prefersAll = page == .all
                    }
                }
                track(nowPart: nowPart)
                    .padding(.top, insets.top)
            }
            // The reader keeps to the safe area, so its proxy reports the
            // insets (the shell's top, bar D); the pages inside reach the
            // screen's top and foot and pad themselves by those and the
            // track's row, so their rows scroll under all three. Container
            // only: a keyboard still moves them.
            .ignoresSafeArea(.container, edges: .vertical)
        }
        .onAppear { open() }
        .onChange(of: planner.selectedDay) { _, _ in open() }
        .onChange(of: planner.today) { _, _ in open() }
    }

    /// A part's page's foot: the day's Skipped chips from that part alone,
    /// and no Paused line (All holds it).
    static func partShelf(_ shelf: DayShelf, skipped ids: [UUID]) -> DayShelf {
        let mine = Set(ids)
        return DayShelf(skipped: shelf.skipped.filter { chip in
            if case .skipped(let id) = chip.kind { return mine.contains(id) }
            return false
        }, paused: [])
    }

    /// The track's row: the 38pt track and 6pt above and below it.
    private static let trackRow: CGFloat = 50

    /// The parts' track, pinned under the title (S1, N3) on a band of the
    /// page colour that fades out at its foot, so rows pass under it.
    private func track(nowPart: DayBucket?) -> some View {
        IconTrack(items: BucketsPage.order.map {
                      IconTrackItem(id: $0, title: $0.title, systemImage: $0.systemImage)
                  },
                  selection: Binding(get: { page ?? .all }, set: { page = $0 }),
                  nowID: nowPart.map { BucketsPage.part($0) },
                  label: "Part of the day",
                  onPick: { prefersAll = $0 == .all },
                  drop: IconTrackDrop(
                      // A drawer row held over a part's stop jumps to that
                      // part, so the drop can land on its page.
                      hover: { target in
                          drag.noteDropUpdate()
                          guard page != target else { return }
                          withAnimation(reduceMotion ? nil : .snappy) { page = target }
                      },
                      // Dropped on the stop itself: filed in that part.
                      land: { target, id in
                          let bucket: DayBucket?
                          if case .part(let part) = target { bucket = part } else { bucket = nil }
                          withAnimation(reduceMotion ? nil : .snappy) {
                              page = target
                              planner.placeOnDay(id, bucket: bucket)
                          }
                      }))
            .padding(.horizontal, 16)
            .frame(height: Self.trackRow)
            .background {
                LinearGradient(stops: [
                    .init(color: ShellColors.paper, location: 0),
                    .init(color: ShellColors.paper, location: 0.8),
                    .init(color: ShellColors.paper.opacity(0), location: 1),
                ], startPoint: .top, endPoint: .bottom)
                .padding(.bottom, -8)
                .allowsHitTesting(false)
            }
    }

    private func open() {
        let opening = BucketsPage.opening(isToday: planner.isOnToday, nowMin: nowMin, prefersAll: prefersAll)
        openedOn = opening
        page = opening
    }

    private func pick(_ next: BucketsPage) {
        withAnimation(reduceMotion ? nil : .snappy) { page = next }
        prefersAll = next == .all
    }

    /// Evening's Next card: tomorrow, which opens on All.
    private func openTomorrow() {
        withAnimation(.snappy) { planner.select(planner.selectedDay.adding(days: 1)) }
    }
}

/// One part's page: its heading and count, its rows (on today's now part,
/// the now tick among them), and a card for what comes next.
private struct PartPage: View {
    var bucket: DayBucket
    var items: [SampleItem]
    var nowMin: Int
    var nowPart: DayBucket?
    /// (Calm Today) The row next to do, which wears its length.
    var next: UUID?
    /// (Calm Today) The part's Skipped chips.
    var shelf: DayShelf
    /// Leftovers on Today sit at the top of the page Buckets opened on.
    var showsFold: Bool
    /// (R2-1) Today's day done, nil while anything is open.
    var dayDone: (done: Int, tomorrow: Int)?
    @Binding var showsDoneRows: Bool
    /// The Next card's tap: the next part, or nil for tomorrow.
    var onNext: (DayBucket?) -> Void

    @Environment(SamplePlanner.self) private var planner

    var body: some View {
        let slot = bucket == nowPart
            ? BucketsPage.nowSlot(startMins: items.map(\.startMin), nowMin: nowMin) : nil
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if !planner.hasLoaded {
                    PlannerLoadingRow()
                        .padding(.vertical, 6)
                }
                if showsFold {
                    // (Calm Today) The leftovers as one thin line.
                    LeftoversLine()
                        .padding(.bottom, 2)
                }
                if let dayDone {
                    DayDoneTop(dayDone: dayDone, showsDoneRows: $showsDoneRows)
                }
                // The day done folds the part away, its Next card too, as
                // the web's phone Buckets folds the part's body.
                if dayDone == nil || showsDoneRows {
                    PartHeading(bucket: bucket, count: PlannerFormat.partCount(
                        done: items.filter { planner.isDone($0) }.count, total: items.count))
                    ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                        if slot == index {
                            NowTick(nowMin: nowMin)
                        }
                        PartRow(item: item, nowMin: nowMin, meta: planner.quietMeta(item, next: next))
                    }
                    if slot == items.count && !items.isEmpty {
                        NowTick(nowMin: nowMin)
                    }
                    DayShelfView(shelf: shelf, day: planner.selectedDay)
                        .padding(.top, 10)
                    NextCard(bucket: bucket, onTap: { onNext(bucket.nextInDay) })
                        .padding(.top, 14)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
        .modifier(DayDoneBackground(on: dayDone != nil))
        .modifier(LiveRefresh(planner: planner))
        // A braindump row dragged up from the drawer lands in this part.
        .modifier(PartDropTarget(bucket: bucket))
    }
}

/// (R2-1) The day done at the top of a Buckets page: "That's the day.", the
/// count and tomorrow's, then the fold over the page's rows.
private struct DayDoneTop: View {
    var dayDone: (done: Int, tomorrow: Int)
    @Binding var showsDoneRows: Bool

    var body: some View {
        DayDoneHeader(done: dayDone.done, tomorrow: dayDone.tomorrow)
            .padding(.top, 10)
            .padding(.bottom, 12)
        DayDoneFoldButton(done: dayDone.done, open: $showsDoneRows)
            .frame(minHeight: ShellMetrics.snugRowHeight)
            .padding(.bottom, 6)
    }
}

/// (R2-1) The day done's glow behind a page, from the screen's top, as
/// Day List draws it.
struct DayDoneBackground: ViewModifier {
    var on: Bool

    func body(content: Content) -> some View {
        content.background(alignment: .top) {
            if on {
                DayDoneGlow()
            }
        }
    }
}

/// A Buckets page as a drop target for a braindump row dragged up from the
/// drawer (mobile overhaul phase 3): the desktop's glowing lime line follows
/// the finger, and the drop carries the row to the selected day
/// (`placeOnDay`), filed in `bucket`, or, on All, in the part it already has
/// (Anytime when it has none).
private struct PartDropTarget: ViewModifier {
    var bucket: DayBucket?

    @Environment(SamplePlanner.self) private var planner
    @Environment(ScheduleDrag.self) private var drag
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Where a drawer row hovering the page would land, while one does.
    @State private var dropY: CGFloat?

    func body(content: Content) -> some View {
        content
            .dropDestination(for: ItemRef.self) { (refs: [ItemRef], _: DropSession) in
                dropY = nil
                guard let ref = refs.first else { return }
                withAnimation(reduceMotion ? nil : .snappy) { planner.placeOnDay(ref.id, bucket: bucket) }
            }
            .onDropSessionUpdated { session in
                drag.noteDropUpdate()
                switch session.phase {
                case .entering, .active: dropY = session.location.y
                case .exiting, .ended: dropY = nil
                default: break
                }
            }
            .overlay(alignment: .topLeading) {
                if let dropY {
                    DropLine()
                        .offset(y: dropY - DropLine.thickness / 2)
                }
            }
            .sensoryFeedback(.selection, trigger: dropY == nil)
    }
}

/// "☼ Morning, until noon" and "2 of 5", quiet, in the secondary ink.
private struct PartHeading: View {
    var bucket: DayBucket
    var count: String

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: bucket.systemImage)
                .font(.caption.weight(.medium))
            Text(bucket.caption)
            Spacer(minLength: 8)
            Text(count)
                .monospacedDigit()
        }
        .font(.footnote)
        .foregroundStyle(Color.secondary)
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// A Snug row in Buckets, ticking and opening on the selected day.
private struct PartRow: View {
    var item: SampleItem
    var nowMin: Int
    /// (Calm Today) The row's one quiet mark, if it is next.
    var meta: String? = nil

    @Environment(SamplePlanner.self) private var planner

    var body: some View {
        ItemRow(item: item, done: planner.isDone(item), skipped: planner.isSkipped(item),
                isNow: planner.isOnToday && PlannerFormat.isNow(startMin: item.startMin,
                                                               durationMin: item.durationMin,
                                                               nowMin: nowMin),
                streaksEnabled: planner.settings.streaksEnabled,
                steps: planner.stepProgress(of: item, on: planner.selectedDay),
                meta: meta,
                onToggle: {
                    withAnimation(.snappy) { planner.toggle(item.id) }
                },
                onOpen: { planner.open(item.id, day: .selected) })
            // (Calm Today) Padded, not a minimum height, so a title that
            // wraps keeps the same gap to its neighbours as one that doesn't.
            .padding(.vertical, ShellMetrics.snugRowInset)
            // The sorting swipe and the peek, as on List (mobile overhaul
            // phase 3). A row's sideways pan wins over the pages' paging,
            // so a swipe off the rows walks the parts.
            .rowMoves(item, day: planner.selectedDay, surface: ShellColors.paper)
    }
}

/// Now, between two rows: a lime dot, a dotted rule and the time ("9:40").
/// The dot is the lime; the rule stays in the secondary ink.
private struct NowTick: View {
    var nowMin: Int

    var body: some View {
        HStack(spacing: 6) {
            Circle()
                .fill(Color.accentColor)
                .frame(width: 7, height: 7)
            Line()
                .stroke(Color.secondary.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [2, 3]))
                .frame(height: 1)
            Text(PlannerFormat.clock(nowMin, meridiem: false))
                .font(.caption2.weight(.semibold).monospacedDigit())
                .foregroundStyle(Color.primary)
        }
        .frame(height: 14)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Now, \(PlannerFormat.clock(nowMin))")
    }
}

private struct Line: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: rect.minX, y: rect.midY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        return p
    }
}

/// What comes after this part (mock #d-r8): "Next: Afternoon" over its first
/// row and how many more, "Lunch with Priya 12:30, +2"; after Evening,
/// "Next: Tomorrow" over "Wed, Dec 9 · 6 things". A tap goes there.
private struct NextCard: View {
    var bucket: DayBucket
    var onTap: () -> Void

    @Environment(SamplePlanner.self) private var planner

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Next: " + (bucket.nextInDay?.label ?? "Tomorrow"))
                    .font(.footnote)
                    .foregroundStyle(Color.primary)
                Text(detail)
                    .font(.caption)
                    .foregroundStyle(Color.secondary)
                    .lineLimit(1)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background {
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(Color.secondary.opacity(0.3), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
            }
            .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(PressScaleStyle(scale: 0.98))
        .accessibilityHint(bucket.nextInDay == nil ? "Opens tomorrow" : "Shows this part")
    }

    private var detail: String {
        guard let next = bucket.nextInDay else {
            let tomorrow = planner.selectedDay.adding(days: 1)
            let count = planner.buckets(on: tomorrow).values.reduce(0) { $0 + $1.count }
            return PlannerFormat.tomorrowLine(tomorrow, count: count)
        }
        let rows = planner.buckets()[next] ?? []
        guard let first = rows.first else { return "Nothing yet" }
        var line = first.title
        if let start = first.startMin {
            line += " " + PlannerFormat.clock(start, meridiem: false)
        }
        if rows.count > 1 {
            line += ", +\(rows.count - 1)"
        }
        return line
    }
}

/// All (mock #d-r7, B2 "Day line"): the whole day as one line of parts. A
/// thin line runs down the left with a mark at each part, the rows hanging
/// off it; on today it is lime up to now, where the now tick sits between
/// two rows, and the part it is now has a lime ring. A part's heading opens
/// that part.
private struct DayLinePage: View {
    var buckets: [DayBucket: [SampleItem]]
    var nowMin: Int
    var nowPart: DayBucket?
    /// (Calm Today) The row next to do, and the day's foot.
    var next: UUID?
    var shelf: DayShelf
    var showsFold: Bool
    /// (R2-1) Today's day done, nil while anything is open.
    var dayDone: (done: Int, tomorrow: Int)?
    @Binding var showsDoneRows: Bool
    var openPart: (DayBucket) -> Void

    @Environment(SamplePlanner.self) private var planner

    var body: some View {
        let nowIndex = nowPart.flatMap { bucketOrder.firstIndex(of: $0) }
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if !planner.hasLoaded {
                    PlannerLoadingRow()
                        .padding(.vertical, 6)
                }
                if showsFold {
                    // (Calm Today) The leftovers as one thin line.
                    LeftoversLine()
                        .padding(.bottom, 2)
                }
                // (Phase 6, Q1) Nothing on the day: one line, one link.
                if planner.hasLoaded && buckets.values.allSatisfy(\.isEmpty) && shelf.isEmpty {
                    EmptyLine()
                        .padding(.vertical, 8)
                }
                if let dayDone {
                    DayDoneTop(dayDone: dayDone, showsDoneRows: $showsDoneRows)
                }
                ForEach(Array((dayDone == nil || showsDoneRows ? bucketOrder : []).enumerated()),
                        id: \.element) { index, bucket in
                    DayLinePart(bucket: bucket, items: buckets[bucket] ?? [], nowMin: nowMin, next: next,
                                isFirst: index == 0,
                                partPast: nowIndex.map { index < $0 } ?? false,
                                isNowPart: bucket == nowPart,
                                openPart: openPart)
                }
                if dayDone == nil {
                    DayShelfView(shelf: shelf, day: planner.selectedDay)
                        .padding(.top, 14)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
        .modifier(DayDoneBackground(on: dayDone != nil))
        .modifier(LiveRefresh(planner: planner))
        // A braindump row dropped on All keeps its own part of the day.
        .modifier(PartDropTarget(bucket: nil))
    }
}

/// One part on the day line: its stop, then its rows, the now tick among
/// them on the part it is now. The rail beside a row is lime when the row is
/// before now: every row of a part above the now part, and the now part's
/// rows above the tick.
private struct DayLinePart: View {
    var bucket: DayBucket
    var items: [SampleItem]
    var nowMin: Int
    var next: UUID?
    var isFirst: Bool
    var partPast: Bool
    var isNowPart: Bool
    var openPart: (DayBucket) -> Void

    @Environment(SamplePlanner.self) private var planner

    var body: some View {
        let slot = isNowPart ? BucketsPage.nowSlot(startMins: items.map(\.startMin), nowMin: nowMin) : -1
        let done = items.filter { planner.isDone($0) }.count
        DayLineHeading(bucket: bucket, count: PlannerFormat.partCount(done: done, total: items.count),
                       isNow: isNowPart, lineAbove: !isFirst, past: partPast || isNowPart,
                       lineBelowPast: partPast || (isNowPart && slot > 0),
                       onTap: { openPart(bucket) })
        ForEach(Array(items.enumerated()), id: \.element.id) { row, item in
            if row == slot {
                DayLineTick(nowMin: nowMin)
            }
            PartRow(item: item, nowMin: nowMin, meta: planner.quietMeta(item, next: next))
                .padding(.leading, DayLineRail.indent)
                .background(alignment: .leading) {
                    DayLineRail(lime: partPast || row < slot)
                }
        }
        if isNowPart && slot == items.count {
            DayLineTick(nowMin: nowMin)
        }
    }
}

/// The rail's column: 22pt wide, the line down its middle, as tall as what
/// it sits behind.
private struct DayLineRail: View {
    var lime: Bool

    /// A row's lead past the rail: its column and the gap after it.
    static let indent: CGFloat = 30
    static let width: CGFloat = 22

    var body: some View {
        Rectangle()
            .fill(lime ? Color.accentColor : Color(.separator))
            .frame(width: lime ? 2 : 1.5)
            .frame(width: Self.width)
            .frame(maxHeight: .infinity)
            .accessibilityHidden(true)
    }
}

/// Two rails stacked, above and below a mark in the middle.
private struct SplitRail: View {
    var above: Bool?
    var below: Bool

    var body: some View {
        VStack(spacing: 0) {
            DayLineRail(lime: above ?? false).opacity(above == nil ? 0 : 1)
            DayLineRail(lime: below)
        }
    }
}

/// A part's stop on the line: its icon in a ring (lime on the part it is
/// now), the name and the count. A tap opens the part.
private struct DayLineHeading: View {
    var bucket: DayBucket
    var count: String
    var isNow: Bool
    var lineAbove: Bool
    /// The rail above the node is before now.
    var past: Bool
    /// The rail below the node is before now.
    var lineBelowPast: Bool
    var onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: 8) {
                Text(bucket.label)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Color.primary)
                Spacer(minLength: 8)
                Text(count)
                    .font(.footnote.monospacedDigit())
                    .foregroundStyle(Color.secondary)
            }
            .frame(minHeight: 36)
            .padding(.leading, DayLineRail.indent)
            .background(alignment: .leading) {
                SplitRail(above: lineAbove ? past : nil, below: lineBelowPast)
            }
            .overlay(alignment: .leading) {
                ZStack {
                    Circle()
                        .fill(ShellColors.paper)
                    Circle()
                        .strokeBorder(isNow ? Color.accentColor : Color(.separator),
                                      lineWidth: isNow ? 1.5 : 1)
                    Image(systemName: bucket.systemImage)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(Color.secondary)
                }
                .frame(width: DayLineRail.width, height: DayLineRail.width)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPressStyle(verticalBleed: 0))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text("\(bucket.label), \(count)" + (isNow ? ", now" : "")))
        .accessibilityAddTraits([.isHeader, .isButton])
        .accessibilityHint("Shows this part")
    }
}

/// The now tick on the line: a lime dot on the rail, the dotted rule and the
/// time across the rows' column.
private struct DayLineTick: View {
    var nowMin: Int

    var body: some View {
        HStack(spacing: 6) {
            Line()
                .stroke(Color.secondary.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [2, 3]))
                .frame(height: 1)
            Text(PlannerFormat.clock(nowMin, meridiem: false))
                .font(.caption2.weight(.semibold).monospacedDigit())
                .foregroundStyle(Color.primary)
        }
        .frame(height: 16)
        .padding(.leading, DayLineRail.indent)
        .background(alignment: .leading) {
            SplitRail(above: true, below: false)
        }
        .overlay(alignment: .leading) {
            Circle()
                .fill(Color.accentColor)
                .frame(width: 8, height: 8)
                .frame(width: DayLineRail.width)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Now, \(PlannerFormat.clock(nowMin))")
    }
}
