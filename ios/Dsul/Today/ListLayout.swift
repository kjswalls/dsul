import DsulCore
import SwiftUI

/// The List layout (G board): one section per routine and then per
/// Display's grouping (a project each by default, its count), each
/// collapsible. Display (DisplaySheet.swift) narrows, groups and orders it. Since calm Today
/// (2026-12-15, mock C1) the rows are quiet (`ItemRow`: box and title, the
/// next row's length alone), a routine folds to one row, its progress box and
/// "0 of 4", until opened onto a rail of its habits (the web's
/// components/planner/routine-fold.tsx), nothing wears a dot, and the day ends in its Skipped and Paused
/// lines (`DayShelfView`), where a skipped loose row goes.
/// A row's circle ticks it on the selected day; the rest of the row opens its
/// sheet, acting on that day. A row swipes to sort it (right Braindump, left
/// Tomorrow, further Pick a day) and a still hold peeks it; a routine's fold
/// peeks too (mobile overhaul phase 3, `rowMoves`, `routinePeek`). A row
/// dragged up from the braindump drawer lands on the day, under a glowing
/// lime line that follows the finger. Signed in, a pull refreshes it.
///
/// (Mobile overhaul phase 6) An empty day says so in one line with one link
/// (`EmptyLine`). Today, once everything on it is done (lib/day-done.ts),
/// is the day done: the relay field glows behind "That's the day." and the
/// count, and the done rows fold under "Done · N".
struct ListLayout: View {
    @Environment(SamplePlanner.self) private var planner
    @State private var collapsed: Set<String> = []
    /// (Calm Today) A routine folds to one row with its count until opened:
    /// the routines opened here, by section id.
    @State private var openRoutines: Set<String> = []
    /// Where a drawer row hovering the list would land, while one does.
    @State private var dropY: CGFloat?
    @Environment(ScheduleDrag.self) private var drag
    /// The day done's fold is open.
    @State private var showsDoneRows = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var nowMin: Int

    /// Today's day done, on today while Display hides nothing.
    private var dayDone: (done: Int, tomorrow: Int)? {
        guard planner.isOnToday, !planner.display.narrows else { return nil }
        return planner.dayDone
    }

    var body: some View {
        // (Calm Today) A skipped loose row leaves its section for the day's
        // Skipped line at the foot; a routine's step keeps its fold.
        let lifted = Self.liftSkipped(planner.listSections(.all), skipped: { planner.isSkipped($0) })
        let sections = lifted.sections
        let dayDone = self.dayDone
        let next = planner.nextUp(in: sections.filter { $0.kind != .routine }.flatMap(\.items),
                                  on: planner.selectedDay, nowMin: nowMin)
        let shelf = dayDone == nil ? planner.dayShelf(skipped: lifted.skipped, on: planner.selectedDay) : DayShelf()
        List {
            // (Calm Today) Leftovers on Today: one thin muted line at the very
            // top, on today only, whatever the chip says; its rows and verbs
            // open in a sheet (`LeftoversLine`).
            if planner.isOnToday && !planner.ghostRows.isEmpty {
                Section {
                    LeftoversLine()
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                }
            }
            if sections.isEmpty && shelf.isEmpty {
                Section {
                    if !planner.hasLoaded {
                        PlannerLoadingRow()
                    } else if planner.display.narrows {
                        // Display may be what hides the day's rows.
                        Text(PlannerFormat.nothingMatches)
                            .foregroundStyle(.secondary)
                        if planner.display.activeCount > 0 {
                            Button("Reset Display") {
                                withAnimation(.snappy) { planner.display.reset() }
                            }
                        }
                    } else {
                        EmptyLine()
                            .listRowSeparator(.hidden)
                    }
                }
            }
            if let dayDone {
                Section {
                    DayDoneHeader(done: dayDone.done, tomorrow: dayDone.tomorrow)
                        .padding(.top, 10)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                    DayDoneFoldButton(done: dayDone.done, open: $showsDoneRows)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                }
            }
            ForEach(dayDone == nil || showsDoneRows ? sections : []) { section in
                Section {
                    if !isFolded(section) {
                        ForEach(section.items) { item in
                            ItemRow(item: item, done: planner.isDone(item), skipped: planner.isSkipped(item),
                                    isNow: planner.isOnToday && PlannerFormat.isNow(startMin: item.startMin,
                                                                                   durationMin: item.durationMin,
                                                                                   nowMin: nowMin),
                                    streaksEnabled: planner.settings.streaksEnabled,
                                    steps: planner.stepProgress(of: item, on: planner.selectedDay),
                                    meta: planner.quietMeta(item, next: next),
                                    cameFrom: planner.cameFrom(item, on: planner.selectedDay),
                                    onToggle: { toggle(item.id) },
                                    onOpen: { planner.open(item.id, day: .selected) })
                            .rowMoves(item, day: planner.selectedDay, surface: ShellColors.paper)
                            .modifier(RoutineRail(on: section.kind == .routine,
                                                  first: item.id == section.items.first?.id,
                                                  last: item.id == section.items.last?.id))
                            .listRowInsets(.vertical, ShellMetrics.snugRowInset)
                        }
                    }
                } header: {
                    // Display's None is one list with no heading.
                    if !section.title.isEmpty {
                        SectionHeader(section: section, through: through(section), collapsed: isFolded(section)) {
                            withAnimation(reduceMotion ? nil : .snappy) { toggleFold(section) }
                        }
                        .routinePeek(section, day: planner.selectedDay)
                    }
                }
            }
            // (Calm Today) The foot of the day: Skipped, then Paused.
            if !shelf.isEmpty {
                Section {
                    DayShelfView(shelf: shelf, day: planner.selectedDay)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 16))
                }
            }
        }
        .listStyle(.plain)
        // The day done glows from the top, behind the header and the fold.
        .scrollContentBackground(dayDone == nil ? .automatic : .hidden)
        .background(alignment: .top) {
            if dayDone != nil {
                ZStack(alignment: .top) {
                    ShellColors.paper.ignoresSafeArea()
                    DayDoneGlow()
                }
            }
        }
        // Snug rows (mobile overhaul, mock #d-r2): 40pt, 15pt text.
        .environment(\.defaultMinListRowHeight, ShellMetrics.snugRowHeight)
        .modifier(LiveRefresh(planner: planner))
        // A braindump row dragged up from the drawer lands on the day.
        .dropDestination(for: ItemRef.self) { (refs: [ItemRef], _: DropSession) in
            dropY = nil
            guard let ref = refs.first else { return }
            withAnimation(.snappy) { planner.placeOnDay(ref.id, bucket: nil) }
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

    private func toggle(_ id: UUID) {
        withAnimation(.snappy) { planner.toggle(id) }
    }

    /// How many of a section's rows the day is through with, done or skipped:
    /// what a routine's box and count show (lib/routine-fold.ts `foldProgress`).
    private func through(_ section: ListSection) -> Int {
        section.items.filter { planner.isDone($0) || planner.isSkipped($0) }.count
    }

    /// A routine is folded until opened; any other section until folded.
    private func isFolded(_ section: ListSection) -> Bool {
        section.kind == .routine ? !openRoutines.contains(section.id) : collapsed.contains(section.id)
    }

    private func toggleFold(_ section: ListSection) {
        if section.kind == .routine {
            if openRoutines.contains(section.id) { openRoutines.remove(section.id) } else { openRoutines.insert(section.id) }
        } else {
            if collapsed.contains(section.id) { collapsed.remove(section.id) } else { collapsed.insert(section.id) }
        }
    }

    /// The sections with each skipped row of a section that isn't a
    /// routine's taken out (and a section left empty dropped), and the rows
    /// taken, in the order drawn: the Skipped line's chips.
    static func liftSkipped(_ sections: [ListSection], skipped: (SampleItem) -> Bool)
        -> (sections: [ListSection], skipped: [SampleItem]) {
        var out: [ListSection] = []
        var lifted: [SampleItem] = []
        for section in sections {
            guard section.kind != .routine else {
                out.append(section)
                continue
            }
            let kept = section.items.filter { !skipped($0) }
            lifted += section.items.filter { skipped($0) }
            if kept.count == section.items.count {
                out.append(section)
            } else if !kept.isEmpty {
                out.append(ListSection(id: section.id, title: section.title, kind: section.kind, items: kept,
                                       doneCount: section.doneCount))
            }
        }
        return (out, lifted)
    }
}

/// An open routine's habit: stepped in under the routine's name, on its own
/// stretch of a hairline rail that runs down from the middle of the routine's
/// box (the web's routine-fold.tsx, `data-fold-rail`). Between two habits the
/// stretches reach over the rows' insets and meet. Outside `rowMoves`, so a
/// swiped habit slides and the rail stays.
private struct RoutineRail: ViewModifier {
    var on: Bool
    var first: Bool
    var last: Bool

    /// The web's step, `pl-6`.
    static let indent: CGFloat = 24

    func body(content: Content) -> some View {
        content
            .padding(.leading, on ? Self.indent : 0)
            .background(alignment: .leading) {
                if on {
                    Rectangle()
                        .fill(Color(.separator))
                        .frame(width: 1)
                        .padding(.top, first ? 0 : -ShellMetrics.snugRowInset)
                        .padding(.bottom, last ? 0 : -ShellMetrics.snugRowInset)
                        .offset(x: (RoutineProgressBox.column - 1) / 2)
                        .accessibilityHidden(true)
                }
            }
    }
}

/// A routine's progress, never a button (the web's `ProgressBox`,
/// components/planner/routine-fold.tsx): the item checkbox's open box with an
/// ink line that runs round its edge as habits are ticked or skipped, and the
/// checkbox's own done look once none is left.
struct RoutineProgressBox: View {
    var through: Int
    var total: Int

    /// A row's checkbox column (`ItemRow`), so boxes and titles line up.
    static let column: CGFloat = 30
    private static let diameter: CGFloat = 22

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var share: CGFloat { total > 0 ? min(1, CGFloat(through) / CGFloat(total)) : 0 }

    var body: some View {
        let finished = total > 0 && through >= total
        // The box `TickBox` draws inside its diameter.
        let side = Self.diameter * 0.9
        ZStack {
            TickBox(done: finished, habit: true, diameter: Self.diameter)
            if !finished && share > 0 {
                BoxEdgeShape()
                    .trim(from: 0, to: share)
                    .stroke(Color.primary, style: StrokeStyle(lineWidth: side * 1.75 / 16, lineCap: .round))
                    .frame(width: side, height: side)
            }
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.5), value: share)
        .frame(width: Self.column, height: Self.column)
        .accessibilityHidden(true)
    }
}

/// The box's edge, clockwise from the top middle (the web's `EDGE`, on a
/// 16-unit box).
struct BoxEdgeShape: Shape {
    func path(in rect: CGRect) -> Path {
        let u = rect.width / 16
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * u, y: rect.minY + y * u) }
        let radius = 4.25 * u
        var p = Path()
        p.move(to: at(8, 0.75))
        p.addArc(tangent1End: at(15.25, 0.75), tangent2End: at(15.25, 8), radius: radius)
        p.addArc(tangent1End: at(15.25, 15.25), tangent2End: at(8, 15.25), radius: radius)
        p.addArc(tangent1End: at(0.75, 15.25), tangent2End: at(0.75, 8), radius: radius)
        p.addArc(tangent1End: at(0.75, 0.75), tangent2End: at(8, 0.75), radius: radius)
        p.closeSubpath()
        return p
    }
}

private struct SectionHeader: View {
    var section: ListSection
    /// Rows done or skipped on the day.
    var through: Int
    var collapsed: Bool
    var onToggle: () -> Void

    /// (Calm Today) A routine reads as one quiet row, its progress box, name
    /// and chevron, then "0 of 4" on the right, as the web's phone; any other section keeps its count beside its name. No dots.
    private var isRoutine: Bool { section.kind == .routine }

    private var countText: String {
        isRoutine ? routineCountText(done: through, total: section.items.count) : "\(section.items.count)"
    }

    var body: some View {
        Button(action: onToggle) {
            if isRoutine {
                HStack(alignment: .top, spacing: 12) {
                    RoutineProgressBox(through: through, total: section.items.count)
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(section.title)
                            .rowTitleFont(.medium)
                            .foregroundStyle(through >= section.items.count ? Color.secondary : Color.primary)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                        // Color.secondary, not .secondary: a list header is
                        // already secondary, so the bare style dims twice.
                        Image(systemName: "chevron.right")
                            .font(.caption2.weight(.semibold))
                            .rotationEffect(.degrees(collapsed ? 0 : 90))
                            .foregroundStyle(Color.secondary)
                        Spacer(minLength: 8)
                        Text(countText)
                            .rowMetaFont()
                            .fixedSize()
                    }
                    .padding(.vertical, ItemRow.titlePad)
                }
                .contentShape(Rectangle())
            } else {
                HStack(spacing: 8) {
                    Image(systemName: "chevron.down")
                        .font(.caption.weight(.semibold))
                        .rotationEffect(.degrees(collapsed ? -90 : 0))
                        .foregroundStyle(.secondary)
                    Text(section.title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.primary)
                    Text(countText)
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(.secondary)
                    Spacer()
                }
                .contentShape(Rectangle())
            }
        }
        // A press fills behind the label and never fades it.
        .buttonStyle(RowPressStyle())
        .textCase(nil)
        .accessibilityLabel(Text("\(section.title), \(countText)"))
        .accessibilityValue(Text(collapsed ? "Collapsed" : "Expanded"))
    }
}

/// Pull to refresh, signed in only: the sample has nothing to fetch. Not on
/// the Schedule grid, whose scroll geometry the drag spike reads.
struct LiveRefresh: ViewModifier {
    var planner: SamplePlanner

    @ViewBuilder
    func body(content: Content) -> some View {
        let live = self.planner
        if live.isLive {
            content.refreshable {
                await live.refresh()
            }
        } else {
            content
        }
    }
}

/// A signed-in planner before its first fetch lands: quiet grey rows where
/// the day's rows will be (the web's PlannerSkeleton,
/// components/primitives/planner-skeleton.tsx), then, as there, "Still
/// fetching…" at 3s and at 12s "Taking longer than usual" with Try again.
/// Or why the fetch failed and a way to try again. `loadingText` names the
/// wait for VoiceOver (Today's "Loading your day…", Organize's "Loading…").
/// Bars are a neutral fill, never the lime accent, and the breathe is off
/// under Reduce Motion.
struct PlannerLoadingRow: View {
    var loadingText: String = "Loading your day\u{2026}"
    var slowText: String = "Still fetching your day\u{2026}"

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var waited: TimeInterval = 0
    @State private var breathe = false

    private static let widths: [CGFloat] = [0.62, 0.48, 0.71, 0.39]

    var body: some View {
        if let error = planner.loadError {
            VStack(alignment: .leading, spacing: 8) {
                Text(error)
                    .foregroundStyle(.secondary)
                tryAgain
            }
        } else {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 18) {
                    ForEach(Self.widths.indices, id: \.self) { i in
                        HStack(spacing: 12) {
                            Circle().frame(width: 16, height: 16)
                            GeometryReader { geo in
                                Capsule().frame(width: geo.size.width * Self.widths[i], height: 11)
                                    .frame(maxHeight: .infinity, alignment: .center)
                            }
                            .frame(height: 16)
                        }
                    }
                }
                .foregroundStyle(Color.secondary.opacity(0.18))
                .opacity(breathe ? 0.6 : 1)
                .accessibilityHidden(true)

                if waited >= 12 {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Taking longer than usual")
                        Text("Your planner hasn\u{2019}t come through yet. Trying again usually fixes it.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                        tryAgain
                    }
                } else if waited >= 3 {
                    Text(slowText)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .transition(.opacity)
                }
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(loadingText)
            .animation(.easeInOut(duration: 0.5), value: waited)
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) {
                    breathe = true
                }
            }
            .task {
                // Two steps, each a sleep, so a row that leaves early simply
                // stops (the task is cancelled with the view).
                try? await Task.sleep(for: .seconds(3))
                if Task.isCancelled { return }
                waited = 3
                try? await Task.sleep(for: .seconds(9))
                if !Task.isCancelled { waited = 12 }
            }
        }
    }

    private var tryAgain: some View {
        Button("Try again") {
            let live = self.planner
            Task { await live.refresh() }
        }
        // A list row's button takes the tint, the lime accent, which
        // is a mark, never text.
        .tint(Color.primary)
    }
}
