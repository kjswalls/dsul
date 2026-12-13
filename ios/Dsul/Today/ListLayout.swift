import DsulCore
import SwiftUI

/// The List layout (G board): filter chips, then one section per routine
/// (done/total) and per project (coloured dot, count), each collapsible.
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
        let sections = planner.listSections(filter)
        let dayDone = self.dayDone
        List {
            // An empty day shows no chips (Q1: the one line is all of it).
            if !planner.hasLoaded || filter != .all || planner.count(.all) > 0 {
                Section {
                    FilterChips(filter: $filter)
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                }
            }
            // Leftovers on Today: the fold above the day's sections, on
            // today only, whatever the chip says.
            GhostFold(host: .list)
            if sections.isEmpty {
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
                    Button {
                        withAnimation(reduceMotion ? nil : .snappy) { showsDoneRows.toggle() }
                    } label: {
                        HStack {
                            Text(DayDoneCopy.foldTitle(dayDone.done))
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                            Spacer()
                            Image(systemName: "chevron.down")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                                .rotationEffect(.degrees(showsDoneRows ? 180 : 0))
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(RowPressStyle())
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .accessibilityValue(Text(showsDoneRows ? "Expanded" : "Collapsed"))
                }
            }
            ForEach(dayDone == nil || showsDoneRows ? sections : []) { section in
                Section {
                    if !collapsed.contains(section.id) {
                        ForEach(section.items) { item in
                            ItemRow(item: item, done: planner.isDone(item), skipped: planner.isSkipped(item),
                                    isNow: planner.isOnToday && PlannerFormat.isNow(startMin: item.startMin,
                                                                                   durationMin: item.durationMin,
                                                                                   nowMin: nowMin),
                                    streaksEnabled: planner.settings.streaksEnabled,
                                    steps: planner.stepProgress(of: item, on: planner.selectedDay),
                                    onToggle: { toggle(item.id) },
                                    onOpen: { planner.open(item.id, day: .selected) })
                            .rowMoves(item, day: planner.selectedDay, surface: ShellColors.paper)
                            .listRowInsets(.vertical, ShellMetrics.snugRowInset)
                        }
                    }
                } header: {
                    SectionHeader(section: section, collapsed: collapsed.contains(section.id),
                                  color: color(for: section)) {
                        withAnimation(.snappy) {
                            if collapsed.contains(section.id) {
                                collapsed.remove(section.id)
                            } else {
                                collapsed.insert(section.id)
                            }
                        }
                    }
                    .routinePeek(section, day: planner.selectedDay)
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

    /// A project section's dot, in the project's own colour
    /// (`SamplePlanner.projectAccent`); a routine's section and No project
    /// wear none.
    private func color(for section: ListSection) -> Color? {
        guard section.kind == .project else { return nil }
        return planner.projectAccent(for: section.title).color
    }
}

private struct SectionHeader: View {
    var section: ListSection
    var collapsed: Bool
    var color: Color?
    var onToggle: () -> Void

    private var countText: String {
        section.kind == .routine ? "\(section.doneCount)/\(section.items.count)" : "\(section.items.count)"
    }

    var body: some View {
        Button(action: onToggle) {
            HStack(spacing: 8) {
                Image(systemName: "chevron.down")
                    .font(.caption.weight(.semibold))
                    .rotationEffect(.degrees(collapsed ? -90 : 0))
                    .foregroundStyle(.secondary)
                if let color {
                    Circle().fill(color).frame(width: 8, height: 8)
                }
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
        // A press fills behind the label and never fades it: a project's dot
        // may be lime (O15), and `.plain` dims its label on every press.
        .buttonStyle(RowPressStyle())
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
                    chip(project, .project(project),
                         color: planner.projectAccent(for: project).color, in: counted,
                         showCount: false)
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

/// A signed-in planner before its first fetch lands: a spinner beside the
/// tab's own words (Today's "Loading your day…", Organize's "Loading…"), or
/// why the fetch failed and a way to try again.
struct PlannerLoadingRow: View {
    var loadingText: String = "Loading your day\u{2026}"

    @Environment(SamplePlanner.self) private var planner

    var body: some View {
        if let error = planner.loadError {
            VStack(alignment: .leading, spacing: 8) {
                Text(error)
                    .foregroundStyle(.secondary)
                Button("Try again") {
                    let live = self.planner
                    Task { await live.refresh() }
                }
                // A list row's button takes the tint, the lime accent, which
                // is a mark, never text.
                .tint(Color.primary)
            }
        } else {
            HStack(spacing: 10) {
                ProgressView()
                Text(loadingText)
                    .foregroundStyle(.secondary)
            }
        }
    }
}
