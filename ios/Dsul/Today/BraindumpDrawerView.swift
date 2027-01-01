import DsulCore
import SwiftUI

/// Braindump as a tab (Kirby's pick R2, 2026-12-21; phone web's
/// BraindumpSheet): a full page over Today, chosen from bar D's row, with
/// its own title and the avatar key at the top; no count anywhere. RootView
/// draws it over Today's page whenever `planner.drawer` isn't closed, so a
/// row can still be dragged onto the day.
///
/// Hold a row to drag it onto the day: the page sinks to a strip above the
/// bar so the day shows, the row lifts under the finger, and the day draws a
/// glowing lime line where it lands (an hour on Schedule, the day on List, a
/// part of day's card on Buckets). A cancelled drag puts the page back; a
/// drop leaves the strip, so the row shows where it landed, and a tap on the
/// strip opens the page again (a pull down on it goes back to Today). A tap
/// on a row opens its page.
///
/// Rows are as quiet as Today's and sort the same way (Kirby, 2026-12-30):
/// right is Today, left Tomorrow, further left Pick a day, and a hold that
/// stays still peeks with the same moves. Finished rows fold into one line
/// at the foot.
struct BraindumpDrawerView: View {
    @Environment(SamplePlanner.self) private var planner
    @Environment(ScheduleDrag.self) private var drag
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The screen's top inset, which the title row sits under.
    @Environment(\.shellSafeTop) private var safeTop
    /// The finished rows' fold, shut each time the page is made.
    @State private var showsDone = false
    /// The "From vacation" heading's fold: open, since it is news.
    @State private var showsVacation = true

    static let stripHeight: CGFloat = 54
    static let emptyCopy = "Nothing waiting. Anything you type with nowhere to go lands here."

    private var isStrip: Bool { planner.drawer == .strip }

    /// What still waits on a day, as the web counts it: open items, the
    /// habits set aside here left out.
    private var openCount: Int { planner.braindump.filter { !planner.isDone($0) }.count }

    /// The title row's top, as the shell's own top (ShellTopChrome).
    private var keysTop: CGFloat { max(ShellMetrics.keysTop, safeTop - 12) }

    var body: some View {
        // What waits, then the habits set aside here (Kirby, 2026-12-22).
        let rows = planner.braindump + planner.parkedHabits
        VStack(spacing: 0) {
            if isStrip {
                stripHeader(count: rows.count)
                    .contentShape(Rectangle())
                    .onTapGesture { setDrawer(.open) }
                    .gesture(pull)
            }
            list(rows)
                // The list stays in the hierarchy as a strip, so a drag that
                // began in it still hears its end; it is only cut to nothing.
                .frame(maxHeight: isStrip ? 0 : .infinity)
                .clipped()
                .accessibilityHidden(isStrip)
        }
        .safeAreaPadding(.top, isStrip ? 0 : max(0, keysTop + ShellMetrics.contentTop - ShellMetrics.keysTop - safeTop))
        .frame(height: isStrip ? Self.stripHeight : nil, alignment: .top)
        .frame(maxWidth: .infinity)
        .background {
            if isStrip {
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .fill(ShellColors.face)
                    .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .strokeBorder(ShellColors.hairline, lineWidth: 0.5))
                    .shadow(color: .black.opacity(0.10), radius: 16, y: -2)
                    .allowsHitTesting(false)
            } else {
                ShellColors.paper.ignoresSafeArea()
            }
        }
        .padding(.horizontal, isStrip ? 10 : 0)
        // A tap between rows is the page's, never the day's under it. Taken
        // before the full-height frame, so a strip catches taps only on
        // itself and the day above it stays live.
        .contentShape(Rectangle())
        .frame(maxHeight: .infinity, alignment: .bottom)
        .overlay(alignment: .top) {
            if !isStrip { titleRow }
        }
        .onGeometryChange(for: CGFloat.self) { proxy in
            proxy.frame(in: .global).maxY - (isStrip ? Self.stripHeight : proxy.size.height)
        } action: { top in
            drag.drawerTopGlobal = Double(top)
        }
        .onDisappear {
            drag.drawerTopGlobal = .infinity
            // Closed or swapped out mid-drag: `.ended` never reaches a list
            // that is gone, so the drag's hold on fetched data is let go.
            if drag.phase != "idle" { drag.reset() }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Braindump")
        .accessibilityAction(named: isStrip ? "Open" : "Back to Today") {
            setDrawer(isStrip ? .open : .closed)
        }
    }

    /// The page's top, Today's line (round 9): the tray, "Braindump" and its
    /// open count in grey on the left (I4), the avatar a bare icon on the
    /// right, over Today's fade so rows pass beneath it (Kirby, 2026-12-29).
    private var titleRow: some View {
        HStack {
            TabTitle(name: "Braindump", place: openCount > 0 ? "\(openCount)" : nil) {
                Image(systemName: AppTab.braindump.systemImage)
                    .font(.system(size: 15))
                    .foregroundStyle(Color.primary)
            }
            .padding(.leading, 6)
            Spacer(minLength: 8)
            AvatarMenu(asKey: true)
                .environment(\.keysBare, true)
        }
        .frame(height: ShellMetrics.keySize)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .padding(.horizontal, ShellMetrics.bottomRowInset)
        .padding(.top, keysTop)
        .frame(maxWidth: .infinity, alignment: .top)
        .background(alignment: .top) {
            TopFade(height: ShellMetrics.topFadeHeight + keysTop - ShellMetrics.keysTop)
        }
        .ignoresSafeArea(edges: .top)
    }

    /// The strip while a row is on its way to the day: the title, and a
    /// grabber to say it pulls.
    private func stripHeader(count: Int) -> some View {
        VStack(spacing: 0) {
            Capsule()
                .fill(Color(.tertiaryLabel))
                .frame(width: 36, height: 5)
                .padding(.top, 8)
                .padding(.bottom, 6)
                .accessibilityHidden(true)
            Text("Braindump")
                .font(.headline)
                .foregroundStyle(Color.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16)
        }
    }

    @ViewBuilder
    private func list(_ rows: [SampleItem]) -> some View {
        if rows.isEmpty {
            Text(Self.emptyCopy)
                .font(.subheadline)
                .foregroundStyle(Color.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .padding(.horizontal, 6)
                .padding(.top, 4)
        } else {
            // What the last trip moved here sits under its own heading, by the
            // day each was due (web's `FromVacationSection`).
            let days = vacationTasks(planner.awayPeriods, today: planner.today) ?? [:]
            let waiting = rows.filter { !planner.isDone($0) }
            let open = waiting.filter { days[$0.id] == nil }
            let vacation = waiting.filter { days[$0.id] != nil }
                .sorted { (days[$0.id] ?? "") < (days[$1.id] ?? "") }
            let done = rows.filter { planner.isDone($0) }
            List {
                if waiting.isEmpty {
                    Text(Self.emptyCopy)
                        .font(.subheadline)
                        .foregroundStyle(Color.secondary)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 4, leading: 6, bottom: 4, trailing: 6))
                }
                ForEach(open) { row($0, done: false) }
                if !vacation.isEmpty {
                    DrawerVacationHeading(count: vacation.count, open: $showsVacation)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: open.isEmpty ? 0 : 12, leading: 6, bottom: 0, trailing: 6))
                    if showsVacation {
                        ForEach(vacation) { row($0, done: false, was: days[$0.id]) }
                    }
                }
                if !done.isEmpty {
                    DrawerDoneFold(count: done.count, open: $showsDone)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 0, leading: 6, bottom: 0, trailing: 6))
                    if showsDone {
                        ForEach(done) { row($0, done: true) }
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .environment(\.defaultMinListRowHeight, ShellMetrics.snugRowHeight)
            .dragContainer(for: ItemRef.self) { ids in
                ids.map { ItemRef(id: $0) }
            }
            .onDragSessionUpdated { session in
                switch session.phase {
                case .initial:
                    let id = session.draggedItemIDs(for: UUID.self).first
                    drag.begin(itemID: id, durationMin: planner.item(id)?.durationMin ?? 30,
                               drawer: planner.drawer)
                case .active:
                    drag.noteMove()
                    // The drawer sinks to a strip so the day shows. Once the
                    // drag is under way, not on the lift: a hold that stays
                    // still is the row's peek, which leaves the page alone.
                    if planner.drawer == .open { setDrawer(.strip) }
                case .ended(let operation):
                    drag.note("ended \(operation)")
                    // A drop that landed leaves the strip, so the row shows
                    // where it went; a cancelled or refused one puts the
                    // drawer back. Decided from the operation, not from the
                    // planner: a drop handler can run after this callback.
                    switch operation {
                    case .cancel, .forbidden:
                        if let before = drag.drawerBeforeDrag { setDrawer(before) }
                    default:
                        break
                    }
                    drag.reset()
                default:
                    break
                }
            }
        }
    }

    /// One row: a tap opens it, a sideways swipe sorts it, a still hold peeks
    /// it, and a hold that moves drags it onto the day.
    private func row(_ item: SampleItem, done: Bool, was: String? = nil) -> some View {
        // A tap, not a Button: the long press that lifts the row for the
        // drag stays the system's alone.
        DrawerRow(item: item, done: done, was: was.flatMap(Self.monthDay), onTick: { tick(item.id) })
            .onTapGesture { planner.open(item.id, day: .selected) }
            // Braindump has no day of its own, so its moves count from today.
            .rowMoves(item, day: planner.today, surface: ShellColors.paper)
            .draggable(containerItemID: item.id)
            .accessibilityAction { planner.open(item.id, day: .selected) }
            .accessibilityAction(named: Text(done ? "Mark not done" : "Mark done")) { tick(item.id) }
            // The drag's VoiceOver way: onto the day shown, as a drop on
            // List does.
            .accessibilityAction(named: Text(addLabel)) {
                withAnimation(reduceMotion ? nil : .snappy) { planner.placeOnDay(item.id, bucket: nil) }
            }
            .accessibilityAction(named: "Schedule at 9:00") {
                planner.schedule(item.id, startMin: 9 * 60)
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 0, leading: 6, bottom: 0, trailing: 6))
    }

    /// A stored day as "Dec 31".
    private static func monthDay(_ day: String) -> String? {
        DayString(String(day.prefix(10)))?.localDate().formatted(.dateTime.month(.abbreviated).day())
    }

    /// The strip's pull: down goes back to Today, up opens the page again.
    private var pull: some Gesture {
        DragGesture(minimumDistance: 12)
            .onEnded { value in
                let dy = value.translation.height
                guard abs(dy) > abs(value.translation.width), abs(dy) > 30 else { return }
                if dy > 0 {
                    setDrawer(.closed)
                } else if isStrip {
                    setDrawer(.open)
                }
            }
    }

    /// "Add to today", or to the day shown ("Add to Tue, Sep 29").
    private var addLabel: String {
        planner.isOnToday ? "Add to today" : "Add to " + PlannerFormat.shortDate(planner.selectedDay)
    }

    private func tick(_ id: UUID) {
        withAnimation(reduceMotion ? nil : .snappy) { planner.toggle(id) }
    }

    private func setDrawer(_ state: BraindumpDrawer) {
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { planner.drawer = state }
    }
}

/// A drawer row: the box and the title, nothing else, as Today's quiet rows.
/// The box ticks; the rest opens (the list's tap). One VoiceOver element.
private struct DrawerRow: View {
    var item: SampleItem
    var done: Bool
    /// The day a vacation task was due, said as "was Dec 31".
    var was: String? = nil
    var onTick: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            TickBox(done: done, habit: item.isHabit)
                .frame(width: 30, height: 30)
                .contentShape(Rectangle())
                .onTapGesture(perform: onTick)
            // Today's row size (Kirby, 2026-12-21: the two should match).
            Text(item.title)
                .rowTitleFont()
                .strikethrough(done)
                .foregroundStyle(done ? Color.secondary : Color.primary)
                .lineLimit(2)
            Spacer(minLength: 8)
            if let was {
                Text("was " + was)
                    .rowMetaFont()
                    .fixedSize()
            }
        }
        // Hit over the row's full height, laid out as before.
        .padding(.vertical, 5)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(item.title + (was.map { ", was due " + $0 } ?? "")))
        .accessibilityValue(Text(done ? "Done" : ""))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Opens details. Hold to drag onto the day.")
    }
}

/// "From vacation 2 ⌄": the heading over what came due while you were away
/// (web's `FromVacationSection`, components/sidebar/braindump.tsx).
private struct DrawerVacationHeading: View {
    var count: Int
    @Binding var open: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button {
            withAnimation(reduceMotion ? nil : .snappy) { open.toggle() }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "beach.umbrella")
                    .font(.caption.weight(.medium))
                    .accessibilityHidden(true)
                Text("From vacation").fontWeight(.medium)
                Text("\(count)").monospacedDigit()
                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .rotationEffect(.degrees(open ? 90 : 0))
                    .accessibilityHidden(true)
            }
            .font(.footnote)
            .foregroundStyle(Color.secondary)
            .padding(.leading, 5)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPressStyle(verticalBleed: 0))
        .accessibilityValue(Text(open ? "Expanded" : "Collapsed"))
    }
}

/// "2 done ›": the finished rows in one quiet line (web's `DoneFold`,
/// components/sidebar/braindump.tsx).
private struct DrawerDoneFold: View {
    var count: Int
    @Binding var open: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button {
            withAnimation(reduceMotion ? nil : .snappy) { open.toggle() }
        } label: {
            HStack(spacing: 4) {
                Text("\(count) done").monospacedDigit()
                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .rotationEffect(.degrees(open ? 90 : 0))
                    .accessibilityHidden(true)
            }
            .font(.footnote)
            .foregroundStyle(Color.secondary)
            .padding(.leading, 5)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPressStyle(verticalBleed: 0))
        .accessibilityValue(Text(open ? "Expanded" : "Collapsed"))
    }
}

/// The desktop's glowing lime drop line (mock #d-r12): where a dragged row
/// will land. Its own element at full strength, glowing by its shadow, never
/// faded through a parent.
struct DropLine: View {
    var inset: CGFloat = 12

    static let thickness: CGFloat = 3

    var body: some View {
        Capsule()
            .fill(Color.accentColor)
            .frame(height: Self.thickness)
            .shadow(color: Color.accentColor, radius: 5)
            .shadow(color: Color.accentColor.opacity(0.6), radius: 10)
            .padding(.horizontal, inset)
            .frame(maxWidth: .infinity, alignment: .leading)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}
