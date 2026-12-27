import DsulCore
import SwiftUI

/// A routine's page (O2, design §6.3): the header, its notes, the Usual time
/// and Status chips with the paused or held note under them, the seasons that
/// hold it, today's members in its own order with their ticks and the web's
/// empty and finished lines, the members on other days with their cadence,
/// and the last four weeks (R2-2, `FourWeekStripView`). What shows is
/// `ContainerPageModel.routinePage`.
///
/// From the mobile overhaul's R2-2, "Add habit…" under the habits makes a new
/// daily habit in the routine, with the day letters shown while it is in use
/// (`NewHabitRow`, the web's add row), beside "Add from your items…", which
/// links one that exists.
///
/// From O8a the Status chip is a menu where the server takes the write:
/// Pause, or Resume, and Pause until…, which opens the item sheet's day
/// picker (`DayPickSheet`) on this page, titled "Pause until". Nothing is
/// written until its button names the day; the planner steps and sends it
/// (`pauseRoutine`, `resumeRoutine`). From O8b the usual time chip opens its
/// wheel (`UsualTimeSheet`; "No usual time" where none is set) and the notes
/// open their sheet (`ContainerNotesSheet`); from O9 the bar's ⋯ menu renames
/// it and changes its look (the host's).
///
/// From O12 the steps themselves: the bar's Edit button puts one list of every
/// step, in the routine's own order, in place of Today and Other days, where a
/// drag or VoiceOver's Move up and Move down reorders them (`moveMember`,
/// whose anchor is the step it lands after, never an index). "Add from your
/// items…" opens the picker, whose pick is the item write an add is
/// (`collect`), and the resting rows swipe to Remove, which is that same write
/// the other way. The planner steps and sends each one; a refusal shows as the
/// banner and nothing moves.
struct RoutinePageView: View {
    let id: String
    @Binding var path: [OrganizeRoute]

    var body: some View {
        OrganizePageHost(route: .container(.routine, id: id), path: $path,
                         load: { $0.routinePage(id) }) { (page: RoutinePage) in
            RoutinePageRows(routineId: id, page: page)
        }
    }
}

private struct RoutinePageRows: View {
    /// The routine this page shows.
    let routineId: String
    let page: RoutinePage

    @Environment(SamplePlanner.self) private var planner
    /// (O12) The page's Edit mode, the host's, handed down: its one list of
    /// steps in place of Today and Other days.
    @Environment(\.editMode) private var editMode
    /// The sheet a chip opened (Pause until's day picker, the usual time),
    /// while it is up.
    @State private var chipSheet: ChipSheet? = nil
    /// The notes sheet, while it is up.
    @State private var editingNotes: NotesEdit? = nil
    /// (O12) "Add from your items…", while its sheet is up. What it holds is
    /// the picker as the row was tapped; the sheet reads the live one, so a
    /// picked item leaves the list.
    @State private var picking: StepPicker? = nil
    /// (Phase 4) "Not on today" unfolded.
    @State private var showsNotOnToday = false

    /// Edit mode, as the host handed it down.
    private var editing: Bool { editMode?.wrappedValue.isEditing ?? false }

    var body: some View {
        Section {
            PageHeaderView(header: page.header, look: page.edits?.look)
                .pageTopRow()
            if page.notes != nil || page.edits?.notes != nil {
                PageNotesView(text: page.notes, edit: page.edits?.notes, onEdit: { editingNotes = page.edits?.notes })
                    .pageTopRow()
                    .sheet(item: $editingNotes) { edit in
                        ContainerNotesSheet(edit: edit)
                    }
            }
            PageChipsView(chips: page.chips, status: page.statusMenu, onStatus: { pick($0) },
                          onEdit: { edit($0) })
                .pageTopRow()
                .sheet(item: $chipSheet) { sheet in
                    switch sheet {
                    case .pauseUntil(let day):
                        // The earliest day moves at midnight while it is up.
                        DayPickSheet(words: ContainerPageModel.routinePauseUntilWords, initial: day.initial,
                                     earliest: page.statusMenu?.pauseUntil?.earliest ?? day.earliest) { picked in
                            withAnimation(.snappy) { planner.pauseRoutine(routineId, until: picked) }
                        }
                    case .usualTime(let edit):
                        UsualTimeSheet(routineId: routineId, edit: edit)
                    case .range(let edit):
                        // A season's or a goal's; a routine's chips never open it.
                        RangeSheet(edit: edit)
                    }
                }
            if let note = page.statusNote {
                PageQuietText(text: note)
                    .pageTopRow()
            }
        }

        Section {
            ForEach(page.heldBy) { row in
                ContainerLinkRow(row: row)
            }
            if let none = page.heldByEmpty {
                PageQuietText(text: none)
            }
        } header: {
            PageSectionHeader(title: ContainerPageModel.heldByTitle)
        }

        if editing, let steps = page.steps {
            // (O12) Edit mode: one list of every step in the routine's own
            // order, in place of Today and Other days, under the heading the
            // web's member list carries. A list being reordered says nothing
            // about today, so these rows carry no tick.
            Section {
                if steps.reorders {
                    ForEach(steps.rows) { row in
                        stepRow(row)
                    }
                    // The grips, which the List draws in Edit mode. Only this
                    // branch has them: a grip on a list the server won't
                    // reorder is a grip that does nothing.
                    .onMove { source, destination in
                        guard let move = ContainerEditModel.stepDrag(steps.rows.map(\.id), from: source,
                                                                     to: destination)
                        else { return }
                        send(move)
                    }
                } else {
                    ForEach(steps.rows) { row in
                        stepRow(row)
                    }
                }
            } header: {
                PageSectionHeader(title: ContainerPageModel.itemsTitle)
            }
        } else {
            // (Mobile overhaul phase 4, mock #d-r18; routine-habits.tsx) The
            // habits in ONE list, as the desktop's week table: today's first
            // in the routine's order with their boxes and "next", then the
            // rest folded under "Not on today"; each row ends in this week's
            // seven columns, today's in a well.
            if let today = page.today {
                Section {
                    if let week = page.week, !(today.rows.isEmpty && page.otherDays.isEmpty) {
                        WeekLettersRow(table: week)
                            .listRowSeparator(.hidden)
                    }
                    ForEach(today.rows) { row in
                        habitRow(row)
                    }
                    if let empty = today.empty {
                        PageQuietText(text: empty)
                    }
                    if !page.otherDays.isEmpty {
                        NotOnTodayRow(count: page.otherDays.count, open: $showsNotOnToday)
                        if showsNotOnToday {
                            ForEach(page.otherDays) { row in
                                habitRow(row)
                            }
                        }
                    }
                    if addsHabits {
                        NewHabitRow(routineId: routineId, weekStart: planner.settings.weekStartDay)
                    }
                } header: {
                    PageSectionHeader(title: ContainerPageModel.habitsTitle, trailing: today.summary)
                } footer: {
                    if let finished = today.finished {
                        Text(finished)
                    }
                }
            }
        }

        // (O12) The add row sits in its own section, under the steps and at
        // rest as well as in Edit mode, as the web's "Link existing" pill sits
        // beside its heading at all times. An empty routine says so first, in
        // the same section, so the page doesn't offer a list before it has
        // said there is none. One section for both, in one place: the first
        // pick into an empty routine takes the sentence away and leaves the
        // row where it was, so the picker it presents stays up. An empty
        // routine has no strip, so the sentence still ends its page.
        if page.empty != nil || page.steps?.add != nil || (page.today == nil && addsHabits && !editing) {
            Section {
                if let empty = page.empty {
                    PageQuietText(text: empty)
                }
                // (R2-2) An empty routine has no habits table to sit under,
                // so its add row is here, after the sentence.
                if page.today == nil && addsHabits && !editing {
                    NewHabitRow(routineId: routineId, weekStart: planner.settings.weekStartDay)
                }
                if page.steps?.add != nil {
                    PageAddRow(title: ContainerEditModel.addStepWord) { picking = page.steps?.add }
                        .sheet(item: $picking) { picker in
                            StepPickerSheet(routineId: picker.routineId, initial: picker)
                        }
                }
            }
        }

        if let strip = page.strip {
            Section {
                FourWeekStripView(strip: strip)
            } header: {
                PageSectionHeader(title: ContainerPageModel.routineStripTitle)
            }
        }
    }

    /// (R2-2) The add row shows where the server takes `addHabit` and
    /// Organize is on.
    private var addsHabits: Bool {
        planner.canWrite(kind: .routine, action: .addHabit)
    }

    /// (Phase 4) A habit's row in the table: Today's row and this week's
    /// marks.
    private func habitRow(_ row: MemberRow) -> some View {
        MemberRowView(row: row, onRemove: { remove(row.item.id) },
                      week: page.week?.marks[row.item.id], todayColumn: page.week?.todayIndex)
    }

    /// A Status pick: Pause and Resume at once, Pause until… by its picker.
    private func pick(_ action: StatusAction) {
        switch action {
        case .pause:
            withAnimation(.snappy) { planner.pauseRoutine(routineId, until: nil) }
        case .pauseUntil:
            chipSheet = page.statusMenu?.pauseUntil.map { ChipSheet.pauseUntil($0) }
        case .resume:
            withAnimation(.snappy) { planner.resumeRoutine(routineId) }
        case .state, .goalState:
            // A season's and a goal's; a routine's menu never offers them.
            break
        }
    }

    /// A tap on a chip that edits: the usual time opens its wheel.
    private func edit(_ kind: PageChip.Kind) {
        switch kind {
        case .usualTime:
            chipSheet = page.usualTime.map { ChipSheet.usualTime($0) }
        case .status, .runs, .window, .items, .timeBlock:
            break
        }
    }

    /// (O12) One row of Edit mode, with its moves and its Remove wired up.
    @ViewBuilder
    private func stepRow(_ row: StepEditRow) -> some View {
        StepRowView(row: row, onMove: { to in send(StepMove(item: row.item.id, to: to)) },
                    onRemove: { remove(row.item.id) })
    }

    /// (O12) One step's move, dragged or spoken. The write names the step it
    /// is to land after, never an index, so what the server does is what was
    /// asked for even where its list is longer than the one on screen.
    private func send(_ move: StepMove) {
        withAnimation(.snappy) { planner.moveMember(routineId, item: move.item, after: move.to.id) }
    }

    /// (O12) Remove, swiped or spoken: the step leaves the routine and the
    /// item itself stays where it is, which is the item write an add is, the
    /// other way round.
    private func remove(_ item: UUID) {
        withAnimation(.snappy) { planner.collect(item, kind: .routine, containerId: routineId, member: false) }
    }
}

/// A step's title with its meta under it, with no circle and no tick: Edit
/// mode's row, and the picker's. Nothing is struck through here, because a
/// list being reordered, and a pool being picked from, say nothing about
/// today.
private struct StepLabel: View {
    let row: MemberRow

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(row.item.title)
                .foregroundStyle(Color.primary)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            if let subline {
                Text(subline)
                    .font(.footnote)
                    .foregroundStyle(Color.secondary)
                    .multilineTextAlignment(.leading)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // The hit shape overhangs the label to the row's edges, as the member
        // rows' does, and leaves the layout alone.
        .padding(.vertical, 11)
        .contentShape(Rectangle())
        .padding(.vertical, -11)
    }

    /// The meta, then why it is held off, as one line, as the member rows
    /// join them.
    private var subline: String? {
        let parts = [row.meta, row.hiddenNote].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: OrganizeModel.separator)
    }
}

/// (O12) One row of a routine's Edit mode: the step, and the grip the List
/// draws beside it where the order may be written. To VoiceOver it is one
/// element whose named actions are Move up, Move down and Remove, in the
/// design's short words (§6.8), and it opens nothing: a row being reordered
/// is not a row to walk away from.
private struct StepRowView: View {
    let row: StepEditRow
    /// Where this step is to go: Move up's anchor or Move down's.
    let onMove: (StepAnchor) -> Void
    let onRemove: () -> Void

    var body: some View {
        StepLabel(row: row.row)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(row.row.spokenLabel))
            .accessibilityActions {
                if let up = row.moveUp {
                    Button(ContainerEditModel.moveUpWord) { onMove(up) }
                }
                if let down = row.moveDown {
                    Button(ContainerEditModel.moveDownWord) { onMove(down) }
                }
                if row.removable {
                    Button(ContainerEditModel.removeStepWord) { onRemove() }
                }
            }
            .accessibilityInputLabels([Text(row.item.title)])
    }
}

/// (O12) "Add from your items…": the items the routine may take, searched as
/// the web's member picker searches them (`ContainerEditModel.matching`, over
/// the title alone). A pick is the item write an add is (`collect`), which
/// lands the step last in the routine.
///
/// The list is the pool as the planner has it NOW, not the one the row was
/// tapped with: a picked item leaves the list at once and the sheet stays up,
/// as the web's picker does, so several can be added without reopening it. The
/// sheet closes itself once the routine is gone or the write is no longer
/// taken; a refusal shows as the page's banner, which the page shows once the
/// sheet has gone.
private struct StepPickerSheet: View {
    let routineId: String
    /// The pool as the row was tapped: what is drawn while the planner can no
    /// longer say, so the list never blinks empty on its way out.
    let initial: StepPicker

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        let found = live
        let picker = found ?? initial
        let rows = ContainerEditModel.matching(picker.candidates, query: query)
        NavigationStack {
            List {
                if let none = picker.empty {
                    PageQuietText(text: none)
                } else if rows.isEmpty {
                    PageQuietText(text: ContainerEditModel.noStepMatches(query))
                } else {
                    ForEach(rows) { row in
                        Button {
                            add(row.item.id)
                        } label: {
                            StepLabel(row: row)
                        }
                        .buttonStyle(RowPressStyle())
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(Text(row.spokenLabel))
                        .accessibilityAddTraits(.isButton)
                        .accessibilityInputLabels([Text(row.item.title)])
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle(picker.title)
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always),
                        prompt: Text(picker.placeholder))
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .tint(Color.primary)
                }
            }
        }
        .tint(Color.primary)
        // The search field takes about a row.
        .opensToFit(rows: initial.candidates.count + 1)
        .onChange(of: found == nil) { _, gone in
            if gone { dismiss() }
        }
    }

    /// The pool as the planner has it now; nil once the routine is gone, its
    /// switch is off, or the write is no longer taken. The planner builds the
    /// pool alone, not the page, since this is read on every keystroke.
    private var live: StepPicker? {
        return planner.stepPicker(routineId)
    }

    /// A pick: the step lands last in the routine and the row leaves the list.
    private func add(_ item: UUID) {
        withAnimation(.snappy) { planner.collect(item, kind: .routine, containerId: routineId, member: true) }
    }
}


/// (Phase 4) The habits table's fold: "Not on today" and how many, a tap
/// unfolding the habits on other days (routine-habits.tsx's divider).
private struct NotOnTodayRow: View {
    let count: Int
    @Binding var open: Bool

    var body: some View {
        Button {
            withAnimation(.snappy) { open.toggle() }
        } label: {
            HStack(spacing: 6) {
                Text(ContainerPageModel.notOnTodayTitle)
                Text("\(count)")
                    .monospacedDigit()
                Spacer(minLength: 8)
                Image(systemName: "chevron.down")
                    .imageScale(.small)
                    .rotationEffect(.degrees(open ? 180 : 0))
            }
            .font(.footnote)
            .foregroundStyle(Color.secondary)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text("\(ContainerPageModel.notOnTodayTitle), \(count)"))
        .accessibilityValue(Text(open ? "Shown" : "Folded"))
        .accessibilityHint(Text(open ? "Folds them" : "Shows them"))
    }
}

/// (Mobile overhaul R2-2) "Add habit…": a new habit in this routine, the
/// web's add row (components/planner/routine-habits.tsx `addNew` and
/// `NewHabitDays`). Daily unless the day letters, shown only while the row is
/// in use, say otherwise; the pick goes back to every day after each add, so
/// it never lingers into the next one. Return adds it and keeps the keyboard
/// up for the next. The habit lands at once, last in the routine, in the
/// routine's part of the day (`SamplePlanner.addHabit`).
///
/// A letter on is a soft plate with a hairline, a letter off is faint, and the
/// last letter on stays on; neither is lime, which here would say done. Once
/// the pick is not daily its words follow the letters ("Mon Wed Fri"). To
/// VoiceOver each letter is a toggle named by its day ("Mondays").
private struct NewHabitRow: View {
    let routineId: String
    let weekStart: WeekStartDay

    @Environment(SamplePlanner.self) private var planner
    @State private var text = ""
    @State private var days = allWeekDays
    @FocusState private var focused: Bool
    @ScaledMetric(relativeTo: .body) private var box: CGFloat = 22

    /// The letters show while the row is in use.
    private var inUse: Bool { focused || !text.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                Image(systemName: "plus")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color.secondary)
                    .frame(width: box, height: box)
                    .overlay {
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .strokeBorder(Color(.separator), lineWidth: 1)
                    }
                    .accessibilityHidden(true)
                TextField(ContainerPageModel.addHabitPlaceholder, text: $text)
                    .focused($focused)
                    .submitLabel(.done)
                    .onSubmit(add)
            }
            if inUse {
                HStack(spacing: 8) {
                    HStack(spacing: 3) {
                        ForEach(weekdayOrder(weekStart), id: \.self) { day in
                            letter(day)
                        }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel(Text(ContainerPageModel.repeatsOnLabel))
                    if days.count < 7 {
                        Text(daysLabel(days, order: weekdayOrder(weekStart)))
                            .font(.footnote)
                            .foregroundStyle(Color.secondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.leading, box + 12)
                .transition(.opacity)
            }
        }
        .padding(.vertical, 4)
        .animation(.snappy, value: inUse)
    }

    private func letter(_ day: Int) -> some View {
        let on = days.contains(day)
        return Button {
            days = togglingDay(days, day)
        } label: {
            Text(dayLetters[day])
                .font(.caption2.weight(.semibold))
                .foregroundStyle(on ? Color.primary : Color(.tertiaryLabel))
                .frame(width: 24, height: 26)
                .background {
                    if on {
                        RoundedRectangle(cornerRadius: 5, style: .continuous)
                            .fill(Color(.tertiarySystemFill))
                            .overlay {
                                RoundedRectangle(cornerRadius: 5, style: .continuous)
                                    .strokeBorder(Color(.separator), lineWidth: 0.5)
                            }
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .accessibilityLabel(Text(dayPluralNames[day]))
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityHint(Text(on ? "Turns it off" : "Turns it on"))
    }

    /// Return: the habit in, the row cleared for the next, the days back to
    /// every day.
    private func add() {
        let picked = days
        withAnimation(.snappy) {
            _ = planner.addHabit(routineId, title: text, days: picked.count == 7 ? nil : picked)
        }
        text = ""
        days = allWeekDays
        focused = true
    }
}
