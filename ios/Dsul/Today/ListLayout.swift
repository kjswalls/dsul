import DsulCore
import SwiftUI

/// The List layout (G board): filter chips, then one section per routine
/// and per project (its count), each collapsible. Since calm Today
/// (2026-12-15, mock C1) the rows are quiet (`ItemRow`: box and title, the
/// next row's length alone), a routine folds to one row with "0 of 4" until
/// opened, nothing wears a dot, and the day ends in its Skipped and Paused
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
    @State private var filter: ListFilter = .all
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

    /// Today's day done, on today under the All chip only.
    private var dayDone: (done: Int, tomorrow: Int)? {
        guard planner.isOnToday, filter == .all else { return nil }
        return planner.dayDone
    }

    var body: some View {
        // (Calm Today) A skipped loose row leaves its section for the day's
        // Skipped line at the foot; a routine's step keeps its fold.
        let lifted = Self.liftSkipped(planner.listSections(filter), skipped: { planner.isSkipped($0) })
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
            // An empty day shows no chips (Q1: the one line is all of it).
            if !planner.hasLoaded || filter != .all || planner.count(.all) > 0 {
                Section {
                    FilterChips(filter: $filter)
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                }
            }
            if sections.isEmpty && shelf.isEmpty {
                Section {
                    if !planner.hasLoaded {
                        PlannerLoadingRow()
                    } else if filter != .all && planner.count(.all) > 0 {
                        // The day has items; only the chip hides them.
                        Text("Nothing matches this filter")
                            .foregroundStyle(.secondary)
                        Button("Show all") {
                            withAnimation(.snappy) { filter = .all }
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
                                    onToggle: { toggle(item.id) },
                                    onOpen: { planner.open(item.id, day: .selected) })
                            .rowMoves(item, day: planner.selectedDay, surface: ShellColors.paper)
                            .listRowInsets(.vertical, ShellMetrics.snugRowInset)
                        }
                    }
                } header: {
                    SectionHeader(section: section, collapsed: isFolded(section)) {
                        withAnimation(reduceMotion ? nil : .snappy) { toggleFold(section) }
                    }
                    .routinePeek(section, day: planner.selectedDay)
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
        .foldsShellBar()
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
        .onChange(of: planner.dayProjects) { _, projects in
            // A project chip can vanish when the day changes; fall back to All.
            if case .project(let name) = filter, !projects.contains(name) {
                filter = .all
            }
        }
    }

    private func toggle(_ id: UUID) {
        withAnimation(.snappy) { planner.toggle(id) }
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

private struct SectionHeader: View {
    var section: ListSection
    var collapsed: Bool
    var onToggle: () -> Void

    /// (Calm Today) A routine reads as one quiet row, "Learn Chinese  0 of 4";
    /// any other section keeps its count beside its name. No dots.
    private var isRoutine: Bool { section.kind == .routine }

    private var countText: String {
        isRoutine ? routineCountText(done: section.doneCount, total: section.items.count) : "\(section.items.count)"
    }

    var body: some View {
        Button(action: onToggle) {
            if isRoutine {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(section.title)
                        .rowTitleFont(.medium)
                        .foregroundStyle(.primary)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Spacer(minLength: 8)
                    Text(countText)
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.semibold))
                        .rotationEffect(.degrees(collapsed ? 0 : 90))
                        .foregroundStyle(.tertiary)
                }
                .padding(.vertical, 5)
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

/// All, Tasks, Habits, then one chip per project on the day. Given `rows`
/// (Week's seven days of rows), it counts and lists those instead: every
/// occurrence counts, so a daily habit counts seven (design W16).
struct FilterChips: View {
    @Binding var filter: ListFilter
    /// The rows the chips count; nil counts the selected day's.
    var rows: [SampleItem]? = nil
    @Environment(SamplePlanner.self) private var planner

    var body: some View {
        let counted = rows ?? planner.dayItems
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                chip("All", .all, color: nil, in: counted)
                chip("Tasks", .tasks, color: nil, in: counted)
                chip("Habits", .habits, color: nil, in: counted)
                ForEach(planner.chipProjects(in: counted), id: \.self) { project in
                    // (Calm Today) No dot: the project shows on the item's page.
                    chip(project, .project(project), color: nil, in: counted, showCount: false)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
        .scrollIndicators(.hidden)
    }

    private func chip(_ title: String, _ value: ListFilter, color: Color?, in counted: [SampleItem],
                      showCount: Bool = true) -> some View {
        let selected = filter == value
        return Button {
            withAnimation(.snappy) { filter = value }
        } label: {
            HStack(spacing: 6) {
                if let color {
                    Circle().fill(color).frame(width: 7, height: 7)
                }
                Text(title)
                if showCount {
                    Text("\(planner.count(value, in: counted))")
                        .monospacedDigit()
                }
            }
            .font(.subheadline.weight(.medium))
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .foregroundStyle(selected ? Color(.systemBackground) : Color.primary)
            .background(Capsule().fill(selected ? Color.primary : Color(.secondarySystemFill)))
        }
        // Scales, never fades, as the item sheet's chips do: a project's dot
        // may be lime (O15).
        .buttonStyle(PressScaleStyle())
        .accessibilityAddTraits(selected ? .isSelected : [])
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
