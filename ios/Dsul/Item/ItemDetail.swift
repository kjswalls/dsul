import Accessibility
import DsulCore
import SwiftUI

/// One page of the item sheet: the item the sheet opened on, or a subtask
/// pushed from its Subtasks list. From the top:
/// - the eyebrow, the type (a custom type's own label) and the first routine
///   holding it ("HABIT · MORNING ROUTINE");
/// - the title, with the tick circle when the tick is offered, and under it
///   a counted habit's tally ("1/3") and the day the circle ticks when it
///   isn't today;
/// - the notes, four lines with Show all when they run longer, or "Notes"
///   where there are none and they may be added;
/// - the item's own pause ("Paused until Oct 8");
/// - the chips, in the web panel's order (ItemSheetModel.chips), with the
///   streak chip first for a type that keeps a streak while Streaks is on
///   (`showsStreak`), a button that opens this week and Reset streak
///   (`StreakPopover`). From 2c the priority and times per day chips are
///   menus and the reminder chip opens the Remind sheet, where the server
///   and the type take the edit, and "+ Add property" ends the row while one
///   of those is unset (`PropertyMenus`, `ReminderSheet`). From 2d the date
///   chip is a menu that moves the item (the bar's Reschedule, offered where
///   that verb is), and the time chip opens the Time sheet (`TimeSheet`).
///   From 2e the repeat chip is a menu whose Monthly… and Custom days… open
///   the Repeat sheet (`RepeatSheet`), and a one-off task's Add property
///   holds Repeat ▸. From 2f the project chip is a menu of the user's
///   projects, checked by folded name, whose pick files the item at once,
///   and an item with no project gets Project ▸ while the user has one. From
///   2f-b the routine and season chips are menus of toggles, each joining or
///   leaving one at once, and an item in no routine (or season) gets
///   Routine ▸ (Season ▸) while the user has one;
/// - the subtasks, each ticked in place, its title opening its own page, and
///   Delete in its context menu; then, where one may be added, "Add a
///   subtask", which swaps in a field (`SubtaskField`).
///
/// The verbs sit in a bar under the scroll (`VerbBar`), the rest of the
/// pause family (and a series' Reschedule) behind ⋯ in the toolbar, then,
/// from Week and blocks PR 3, Move to Braindump for a dated one-off task the
/// braindump doesn't list yet, then Delete, last. Which verbs, and in which
/// slots, is ItemSheetModel's, asked of what the planner offers
/// (`offeredVerbs`), so the sheet never shows a
/// verb the web's gates or the server refuse. Each one acts on the day the
/// sheet was opened with, read when it is tapped (`SamplePlanner.actingDay`),
/// and the planner asks its gate again before it writes.
///
/// **Typed fields** (part 2). The title (`TitleField`) and the notes
/// (`NotesEditor`) edit in place where the server takes the write. Each has a
/// draft (what it shows, in this page's state, never bound to the planner's
/// items, which a fetch replaces wholesale) and a seed (what it showed when
/// editing began). What leaving a field sends is ItemSheetModel's `commit`:
/// nothing while the draft is still the seed. A field commits when its
/// focus goes (Return on the title, the nav bar's Done, a drag down the
/// scroll, another field), when the page goes (`.onDisappear`: a swipe down,
/// Close, a pushed page popping) and when the scene goes inactive, keeping
/// focus there so typing can go on. While a field has focus, the sheet goes
/// to its large detent, the bar hides, and Done takes ⋯'s place. The new
/// subtask's field is a third, whose text adds subtasks rather than editing
/// anything: each Return adds one, and leaving it adds what is left, except
/// when the scene goes inactive, which leaves the text where it is.
///
/// **Delete** always confirms (the phone has no undo), on this page, in
/// ItemSheetModel's words. While the page leaves, the sheet sliding down or
/// a pushed page popping, it keeps drawing its last content
/// (`lastShown`), never a blank, and VoiceOver hears what went.
struct ItemDetail: View {
    let id: UUID
    let day: SheetDay
    /// The sheet's first page, which carries Close. A pushed subtask's page
    /// has the stack's back button instead.
    let isRoot: Bool
    /// (Mobile overhaul phase 4) Drawn as a full page on a tab's stack
    /// (`ItemPageView`) rather than in the sheet: the back key, the type and
    /// ⋯ on one line over the content in place of the toolbar and the
    /// eyebrow, a serif title, and `ItemFoot` in place of the verb bar.
    var asPage: Bool = false
    /// Pushes a subtask's page on the stack this page is on.
    let onOpen: (UUID) -> Void
    /// Takes this page, and any other whose item went, off the stack. Not
    /// called on the sheet's first page, which the planner closes itself.
    let onGone: () -> Void
    /// The sheet open over the stack (a day picker, the Remind sheet, the
    /// Time sheet, the Repeat sheet), the stack's, shared by every page.
    @Binding var editor: SheetEditor?
    /// The sheet's detent (`ItemSheetStack`'s), raised to large when a field
    /// takes focus, so the keyboard never leaves the field a sliver.
    @Binding var detent: PresentationDetent

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    /// The title's tick circle, drawn as a row's (22pt) at the default size
    /// and growing with the title's text.
    @ScaledMetric(relativeTo: .title2) private var circle: CGFloat = 22

    @FocusState private var focus: SheetField?
    @State private var titleDraft = ""
    @State private var titleSeed = ""
    @State private var notesDraft = ""
    @State private var notesSeed = ""
    /// The notes field is up in place of the text.
    @State private var editingNotes = false
    /// The item as last drawn, and its subtasks: what the page shows while it
    /// leaves once its item is gone.
    @State private var lastShown: SampleItem? = nil
    @State private var lastChildren: [SampleItem] = []
    /// The confirm last asked, kept once it closes (its title is read from
    /// it), and whether it is up.
    @State private var confirm: SheetConfirm? = nil
    @State private var confirming = false
    /// The streak chip's popover is up.
    @State private var showingStreak = false
    /// The item's History rows (`SamplePlanner.fetchItemHistory`), newest
    /// first; nil until the first read lands.
    @State private var history: [HistoryRow]? = nil
    /// The last read failed (the chip keeps what it had).
    @State private var historyFailed = false
    /// The History chip's popover is up.
    @State private var showingHistory = false
    /// The finished subtasks are open, over the open ones (D1).
    @State private var doneOpen = false
    /// The page's conversation about the item, its field's draft, and whether
    /// that field has the caret (`ItemFoot`).
    @State private var thread = AskThread()
    @State private var askText = ""
    @FocusState private var asking: Bool
    /// The moves' names have shown on this page (`ItemMovesRow`).
    @State private var moveNamesShown = false
    /// Something was asked here: the page follows its answer while its end is
    /// in sight.
    @State private var followsAnswer = false
    @State private var nearEnd = true
    /// The page's title has scrolled under the top line, which then says it.
    @State private var titlePassed = false
    @State private var titleHeight: CGFloat = 0
    /// The day the last step was ticked on, while the offer to tick the
    /// habit there is up.
    @State private var finishDay: DayString? = nil
    @State private var offeringFinish = false
    /// The subtask field is up in place of the "Add a subtask" row, and what
    /// it holds.
    @State private var addingSubtask = false
    /// Which picker Add photo or file opened (ItemFiles.swift).
    @State private var fileSource: FileSource? = nil
    @State private var subtaskDraft = ""
    /// Where VoiceOver goes as subtask entry starts and ends: to the field,
    /// then back to the row, rather than staying on a view that has gone.
    @AccessibilityFocusState private var subtaskVoiceOver: SubtaskEntry?
    /// Where VoiceOver goes once a chip's property has changed: its chip, or
    /// Add property when the chip went (`settleVoiceOver`).
    @AccessibilityFocusState private var chipVoiceOver: ChipFocus?

    /// The end of the page's conversation, which an answer scrolls to.
    private static let answerEnd = "item.answerEnd"

    /// Where the page is scrolled to, as far as its chrome cares.
    private struct PageSpot: Equatable {
        var titlePassed: Bool
        var nearEnd: Bool
    }

    var body: some View {
        // A habit's step is drawn with its tick read off the day the sheet
        // acts on (`drawn(_:on:)`): it resets on every day the habit falls on.
        let acting = planner.actingDay(day)
        let live = planner.item(id).map { planner.drawn($0, on: acting) }
        let liveChildren = planner.subtasks(of: id).filter { !$0.isHabit }.map { planner.drawn($0, on: acting) }
        let confirmTitle = confirm?.title ?? ""
        Group {
            if let item = live ?? lastShown {
                page(item, children: live == nil ? lastChildren : liveChildren, leaving: live == nil)
            } else {
                Color.clear
            }
        }
        // The item is gone (deleted here, or a fetch without it): the planner
        // clears the sheet slot, and the page keeps drawing what it last
        // showed while the sheet slides away. The slot knows only the first
        // page, so a pushed subtask's page takes itself, and any other gone
        // page, off the stack.
        .onChange(of: live, initial: true) { _, now in
            if let now {
                lastShown = now
            } else if !isRoot {
                onGone()
            }
        }
        // History, read on arrival and again a moment after the item
        // changes (a tick, a move, a rename), once the write has landed; a
        // newer change cancels the wait.
        .task(id: live) {
            guard planner.offersItemHistory else { return }
            if history != nil { try? await Task.sleep(for: .seconds(1.5)) }
            guard !Task.isCancelled else { return }
            let rows = await planner.fetchItemHistory(id)
            guard !Task.isCancelled else { return }
            historyFailed = rows == nil
            if let rows { history = rows }
        }
        // The item's saved conversation, shown under it.
        .task(id: planner.chatAvailable) {
            guard asPage, planner.chatAvailable, let item = planner.item(id) else { return }
            thread.focus(on: id, title: item.title, api: planner.chatAPI)
        }
        .onChange(of: liveChildren, initial: true) { _, now in
            // A delete takes the subtasks with the item: keep the last ones
            // drawn while it was there.
            if planner.item(id) != nil { lastChildren = now }
        }
        // The title field shows what is stored whenever it doesn't have
        // focus, so a fetch or a revert shows through; while it has focus,
        // what is typed stays.
        .onChange(of: live?.title, initial: true) { _, title in
            guard let title, focus != .title else { return }
            titleDraft = title
            titleSeed = title
        }
        .onChange(of: focus) { old, new in
            focusMoved(from: old, to: new)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .inactive || phase == .background { commitFields(leaving: false) }
        }
        .onDisappear {
            commitFields(leaving: true)
        }
        // A chip's sheet closing (the Remind, Time or Repeat sheet's Done,
        // No reminder, Cancel, a swipe; Pick a date…'s confirm or Cancel):
        // VoiceOver goes to that chip, or to Add property when there is none
        // now (Anytime takes the time chip). Only on the page whose item it
        // edited (`ItemSheetModel.chipKind`).
        .onChange(of: editor) { old, new in
            guard new == nil, let old, let kind = ItemSheetModel.chipKind(closing: old, on: id) else { return }
            settleVoiceOver(on: kind)
        }
        .filePickers($fileSource, maxCount: planner.files.room(id)) { picked in
            planner.files.add(id, picked)
        }
        .confirmationDialog(confirmTitle, isPresented: $confirming, titleVisibility: .visible,
                            presenting: confirm) { pending in
            Button("Delete", role: .destructive) { confirmed(pending) }
            Button("Cancel", role: .cancel) {}
        } message: { pending in
            Text(pending.message)
        }
    }

    /// The finish offer's question, for the day it was asked on.
    private var finishTitle: String {
        guard let finishDay, let item = planner.item(id) else { return "" }
        return StepCopy.finishOffer(item.title, today: finishDay == planner.today)
    }

    /// Ticks the habit on `finishOn`, through the planner, which asks the
    /// tick's gate again.
    private func finishHabit(on finishOn: DayString) {
        guard planner.offersFinish(id, on: finishOn) else { return }
        withAnimation(.snappy) { planner.toggle(id, on: finishOn) }
    }

    /// The page for `item`. `leaving`: its item is gone and this is its last
    /// content, drawn while the page goes, so nothing in it takes a tap and
    /// the bar is down.
    private func page(_ item: SampleItem, children: [SampleItem], leaving: Bool) -> some View {
        let ctx = planner.verbContext(for: item, day: day)
        let offered = planner.offeredVerbs(for: item, day: day)
        // The Date chip sets the item's own date, a series' start: not the verb's
        // question, which for a repeating item is that day's turn.
        let chipVerbs = offered.filter { $0 != .reschedule }
            + (planner.takesDate(item, on: planner.actingDay(day)) ? [.reschedule] : [])
        let verbs = ItemSheetModel.verbs(item, ctx, offered: offered)
        let caption = ItemSheetModel.dayCaption(item, ctx, bar: verbs.bar)
        let typeCaps = planner.caps(for: item)
        let showsBar = (verbs.notDue || !verbs.bar.isEmpty) && focus == nil && !leaving
        return ScrollViewReader { proxy in
            ScrollView {
                content(item, ctx, typeCaps: typeCaps, offered: offered, chipVerbs: chipVerbs, bar: verbs.bar, children: children)
                    .allowsHitTesting(!leaving)
            }
            // A drag down the content takes the keyboard with the finger,
            // which ends the edit and sends it.
            .scrollDismissesKeyboard(.interactively)
            .overlay {
                if asking {
                    // A tap above the field stops typing; what's typed stays.
                    Color.clear
                        .contentShape(Rectangle())
                        .onTapGesture { asking = false }
                        .accessibilityHidden(true)
                }
            }
            .onScrollGeometryChange(for: PageSpot.self) { g in
                let y = g.contentOffset.y + g.contentInsets.top
                let end = g.contentSize.height + g.contentInsets.top + g.contentInsets.bottom - g.containerSize.height
                return PageSpot(titlePassed: titleHeight > 0 && y > titleHeight, nearEnd: y >= end - 200)
            } action: { _, spot in
                titlePassed = spot.titlePassed
                nearEnd = spot.nearEnd
            }
            // A question brings its answer into view, and the page keeps up
            // with it as it comes, unless it was scrolled away.
            .onChange(of: thread.messages) { old, new in
                guard followsAnswer, new.count != old.count || nearEnd else { return }
                withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo(Self.answerEnd, anchor: .bottom) }
            }
            // The field that takes focus stays in view: the notes by their
            // end, where the caret is.
            .onChange(of: focus) { _, field in
                guard let field else { return }
                let anchor: UnitPoint? = field == .notes ? UnitPoint.bottom : nil
                withAnimation(.snappy) { proxy.scrollTo(field, anchor: anchor) }
            }
            // So does the subtask field as subtasks land above it: focus
            // stays put across a Return, and each new row pushes the field
            // toward the keyboard (a pasted list, far below it).
            .onChange(of: children.count) {
                guard focus == .subtask else { return }
                withAnimation(.snappy) { proxy.scrollTo(SheetField.subtask, anchor: .bottom) }
            }
            // Below the navigation bar, so it never covers Close: a write the
            // server refused says so over the sheet the verb was tapped in.
            .overlay(alignment: .top) {
                // A page's foot says it instead, while the foot is up.
                if let banner = planner.banner, !asPage || focus != nil {
                    // As tall as the sheet, so the move (which travels the view's
                    // own height) carries the banner past the top, never parking
                    // it under the bar. The spacer draws nothing and takes no taps.
                    VStack(spacing: 0) {
                        BannerView(banner: banner) {
                            planner.dismissBanner(banner.id)
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 4)
                        Spacer(minLength: 0)
                    }
                    // A move alone: an opacity transition would fade the lime
                    // check through the banner's own opacity.
                    .transition(.move(edge: .top))
                }
            }
            .animation(.snappy, value: planner.banner)
            .modifier(SheetOrPageChrome(asPage: asPage, title: item.title,
                                        line: PageLine(kind: typeCaps.label,
                                                       symbol: item.isHabit ? "repeat" : "checkmark.circle",
                                                       place: titlePassed ? item.title : nil),
                                        focused: focus != nil,
                                        footHeight: ItemFoot.height(
                                            hasField: planner.chatAvailable,
                                            hasMoves: !planner.footKeyModels(for: item, on: planner.actingDay(day)).isEmpty,
                                            typing: asking),
                                        sheetBar: {
                                            if showsBar {
                                                VerbBar(item: item, ctx: ctx, verbs: verbs, caption: caption,
                                                        onRun: { verb in run(verb) },
                                                        onReschedule: { choice in reschedule(choice) })
                                            }
                                        },
                                        sheetToolbar: {
                                            toolbarItems(item, ctx, verbs: verbs, typeCaps: typeCaps)
                                        },
                                        pageTrailing: {
                                            pageTrailingKey(item, ctx, verbs: verbs, typeCaps: typeCaps)
                                        },
                                        pageFoot: {
                                            if !leaving && focus == nil {
                                                pageFoot(item)
                                            }
                                        }))
        }
    }

    /// The page's foot: the field about this item over its moves.
    private func pageFoot(_ item: SampleItem) -> some View {
        let asks = itemPageAsks(item, today: planner.today, setAside: planner.suppression(of: item) != nil,
                                makesCards: planner.aiTarget != .openclaw)
        return ItemFoot(item: item, keys: planner.footKeyModels(for: item, on: planner.actingDay(day)), asks: asks,
                        thread: thread, text: $askText, asking: $asking, namesShown: $moveNamesShown,
                        onMove: { runFoot($0) }, onAsked: { followsAnswer = true })
    }

    /// (Phase 4) The page's top right: Done while a field has focus (which
    /// ends the edit and sends it), else ⋯ with what the foot keys don't
    /// hold (`ItemSheetModel.pageMenu`).
    @ViewBuilder
    private func pageTrailingKey(_ item: SampleItem, _ ctx: VerbContext, verbs: SheetVerbs,
                                 typeCaps: ItemCaps) -> some View {
        if focus != nil {
            Button {
                focus = nil
            } label: {
                PageKeyLabel(systemImage: "checkmark")
            }
            .buttonStyle(PressScaleStyle(scale: 0.94))
            .accessibilityLabel("Done")
        } else {
            let menu = ItemSheetModel.pageMenu(verbs, footPicksDay: planner.footPicksDay(item, ctx))
            if !menu.isEmpty {
                Menu {
                    ForEach(menu, id: \.self) { verb in
                        if verb == .delete, menu.first != SheetVerb.delete {
                            Divider()
                        }
                        menuEntry(verb, item, ctx, typeCaps: typeCaps)
                    }
                } label: {
                    PageKeyLabel(systemImage: "ellipsis")
                }
                .menuOrder(.fixed)
                .tint(Color.primary)
                .accessibilityLabel("More")
            }
        }
    }

    /// (Phase 4) A foot key: the Today row's move of the same name (phase 3,
    /// RowMovesModel), on the day this page acts on, with its Undo; Tomorrow is
    /// tomorrow itself; Unskip is the bar's.
    private func runFoot(_ key: FootKey) {
        guard let item = planner.item(id) else { return }
        let acting = planner.actingDay(day)
        if key.id == FootKeys.unskip {
            run(.unskip)
            return
        }
        guard let move = FootKeys.move(key.id) else { return }
        withAnimation(.snappy) {
            if move == .nextDay {
                planner.moveToTomorrow(item.id, day: acting)
            } else {
                planner.runMove(move, on: item.id, day: acting, undoable: true)
            }
        }
    }

    /// Close in the right corner of the first page, with ⋯ across from it (a
    /// page pushed over it has the system's Back there, so ⋯ goes right). While
    /// a field has focus ⋯ gives way to Done, beside Close, which ends the edit
    /// and so sends it. A nav-bar button rather
    /// than a keyboard toolbar, which SwiftUI repeats across a stack's pages.
    @ToolbarContentBuilder
    private func toolbarItems(_ item: SampleItem, _ ctx: VerbContext, verbs: SheetVerbs,
                              typeCaps: ItemCaps) -> some ToolbarContent {
        if focus != nil {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done", systemImage: "checkmark") { focus = nil }
                    .tint(Color.primary)
            }
        }
        if focus == nil && !verbs.menu.isEmpty {
            ToolbarItem(placement: isRoot ? .topBarLeading : .topBarTrailing) {
                moreMenu(item, ctx, verbs: verbs, typeCaps: typeCaps)
            }
        }
        if isRoot {
            ToolbarItem(placement: .topBarTrailing) {
                Button { dismiss() } label: { QuietKeyLabel(systemName: "xmark") }
                    .buttonStyle(PressScaleStyle(scale: 0.94))
                    .accessibilityLabel("Close")
            }
            .sharedBackgroundVisibility(.hidden)
        }
    }

    /// ⋯: the verbs the bar doesn't hold (Move to Braindump last among
    /// them), then, after a divider, Delete.
    private func moreMenu(_ item: SampleItem, _ ctx: VerbContext, verbs: SheetVerbs,
                          typeCaps: ItemCaps) -> some View {
        Menu {
            // The web panel's ⋯ "Attach a file", with the phone's three ways.
            if planner.files.offers, planner.files.room(item.id) > 0 {
                Menu("Add photo or file", systemImage: "paperclip") {
                    FileSourceButtons(choose: { fileSource = $0 })
                }
                Divider()
            }
            ForEach(verbs.menu, id: \.self) { verb in
                if verb == .delete, verbs.menu.first != SheetVerb.delete {
                    Divider()
                }
                menuEntry(verb, item, ctx, typeCaps: typeCaps)
            }
        } label: {
            Label("More", systemImage: "ellipsis")
        }
        .menuOrder(.fixed)
        .tint(Color.primary)
    }

    /// One ⋯ entry. Reschedule opens the bar's three choices as a submenu;
    /// Delete is named after the type ("Delete task") and drawn in the system
    /// red; every other verb runs when tapped.
    @ViewBuilder
    private func menuEntry(_ verb: SheetVerb, _ item: SampleItem, _ ctx: VerbContext,
                           typeCaps: ItemCaps) -> some View {
        if verb == .reschedule {
            Menu(ItemSheetModel.menuTitle(verb), systemImage: ItemSheetModel.symbol(verb, item, ctx)) {
                let acting = planner.actingDay(day)
                Button("Today", systemImage: "sun.max") { reschedule(.today) }
                    .disabled(planner.turnRefusal(id, to: planner.today, on: acting) != nil)
                Button("Next week", systemImage: "calendar.badge.plus") { reschedule(.nextWeek) }
                    .disabled(planner.turnRefusal(id, to: planner.nextWeekStart, on: acting) != nil)
                Button("Pick a date\u{2026}", systemImage: "calendar") { reschedule(.pick) }
            }
        } else if verb == .delete {
            Button(ItemSheetModel.deleteMenuTitle(typeLabel: typeCaps.label),
                   systemImage: ItemSheetModel.symbol(verb, item, ctx), role: .destructive) {
                run(verb)
            }
        } else {
            Button(ItemSheetModel.menuTitle(verb), systemImage: ItemSheetModel.symbol(verb, item, ctx)) {
                run(verb)
            }
        }
    }

    // MARK: Content

    private func content(_ item: SampleItem, _ ctx: VerbContext, typeCaps: ItemCaps, offered: [VerbID], chipVerbs: [VerbID],
                         bar: [SheetVerb], children: [SampleItem]) -> some View {
        let routines = planner.routineNames(for: item.id)
        let editsNotes = typeCaps.hasNotes && planner.canWrite("notes")
        // A page draws no empty line for notes: + adds them.
        let hidesNotes = asPage && editsNotes && !editingNotes
            && (item.notes ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return VStack(alignment: .leading, spacing: 14) {
            // A page says the type on its top line.
            if !asPage {
                Text(ItemSheetModel.eyebrow(typeLabel: typeCaps.label, routineNames: routines))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .textCase(.uppercase)
            }

            titleRow(item, ctx, typeCaps: typeCaps, offered: offered, bar: bar)
                // The page's title is the desktop panel's serif.
                .fontDesign(asPage ? .serif : nil)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { titleHeight = $0 }

            if !hidesNotes {
                NotesEditor(stored: item.notes, editable: editsNotes,
                            editing: editingNotes, draft: $notesDraft, focus: $focus,
                            onEdit: { startEditingNotes() })
                    .id(SheetField.notes)
            }

            chipRow(item, ctx, offered: chipVerbs, addsNotes: hidesNotes)

            // Under a habit, the steps: ticked per day (`subtasksPerDay`).
            if typeCaps.subtasks {
                subtaskSection(item, children: children)
            }

            // Files (the web's ItemFilesSection): nothing until there is one.
            if planner.files.offers {
                ItemFilesSection(itemId: item.id, onAdd: { fileSource = $0 })
            }

            if asPage {
                ItemAnswers(thread: thread)
                Color.clear.frame(height: 1).id(Self.answerEnd)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
        // A page's content starts at the shell's 118pt (`pageChrome`).
        .padding(.top, asPage ? 0 : 20)
        .padding(.bottom, 20)
    }

    /// The tick circle and the title, the circle centred on the title's first
    /// line. The circle draws at the row's size and is hit over at least 44pt
    /// square, the overhang reaching into the margin and the gap before the
    /// title, never over it, so its left edge lines up with the eyebrow's.
    /// The title is a field when the server takes `title` (`TitleField`),
    /// else text, as it is when stored longer than one request may carry,
    /// which a line under it says. Under it, a counted habit's tally ("1/3",
    /// which the circle's label already speaks) and the day the circle ticks
    /// when that isn't today and the bar doesn't hold the tick
    /// (`ItemSheetModel.titleNote`).
    private func titleRow(_ item: SampleItem, _ ctx: VerbContext, typeCaps: ItemCaps, offered: [VerbID],
                          bar: [SheetVerb]) -> some View {
        let hit = max(44, circle + 22)
        let inset = (hit - circle) / 2
        // Where a first line's middle sits above its baseline, near enough.
        let lift = circle * 0.35
        let tally = offered.contains(.tick) ? ItemSheetModel.tally(item, on: ctx.dateStr) : nil
        let dayNote = ItemSheetModel.titleDayNote(item, ctx, offered: offered, bar: bar)
        let note = ItemSheetModel.titleNote(tally: tally, dayNote: dayNote)
        let takesTitle = planner.canWrite("title")
        let editable = takesTitle && !ItemSheetModel.tooLongToEdit(item.title, kind: .title)
        return HStack(alignment: .firstTextBaseline, spacing: 12) {
            if offered.contains(.tick) {
                Button {
                    run(.tick)
                } label: {
                    TickBox(done: isDoneOn(item, on: ctx.dateStr), habit: item.isHabit, diameter: circle)
                        .frame(width: hit, height: hit)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressScaleStyle())
                .alignmentGuide(.firstTextBaseline) { d in d[VerticalAlignment.center] + lift }
                .padding(.horizontal, -inset)
                .accessibilityLabel(Text(ItemSheetModel.spokenLabel(.tick, item, ctx)))
            }
            VStack(alignment: .leading, spacing: 2) {
                if editable {
                    TitleField(draft: $titleDraft, stored: item.title, placeholder: typeCaps.titlePlaceholder,
                               focus: $focus)
                        .id(SheetField.title)
                } else {
                    Text(item.title)
                        .font(.title2.weight(.semibold))
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    if takesTitle {
                        Text(ItemSheetModel.tooLongNote)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
                if let note {
                    // Spoken as the day alone: the circle says the tally.
                    Text(note)
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .accessibilityLabel(Text(dayNote ?? ""))
                        .accessibilityHidden(dayNote == nil)
                }
            }
        }
    }

    /// The streak chip (a type that keeps a streak, while Streaks is on), the
    /// property chips, and "+ Add property" while a property is unset and
    /// editable (`ItemSheetModel.unsetProperties`), each in its slot
    /// (`chipSlot()`), so the lines sit 12pt apart. A chip whose edit the
    /// server and the type take is a control (`chipControl`); the rest are
    /// part 1's read-only chips. A page drawn as it leaves draws its row as it
    /// was, chevrons and seed included, and takes no taps (`page`).
    ///
    /// The flow gives the slots' outer 6pt back to the stack's 14pt spacing,
    /// so the capsules keep their distance from the notes above and the
    /// subtasks below. That 6pt never reaches a neighbour's hit area, with one
    /// exception, which now applies to any editable chip and to Add property:
    /// right under notes that run past four lines, Show all's 12pt overhang
    /// reaches into the same gap, and the 4pt they share go to the chip, drawn
    /// later, whose capsule is the nearer of the two.
    @ViewBuilder
    private func chipRow(_ item: SampleItem, _ ctx: VerbContext, offered: [VerbID],
                         addsNotes: Bool) -> some View {
        let chips = shownChips(item)
        let showsStreak = planner.showsStreak(for: item)
        let canEdit: (String) -> Bool = { planner.canEdit($0, item) }
        // The user's projects, once per folded name, for the project chip's
        // menu and Project ▸; and the container kinds the user has one of,
        // which Add property may offer.
        let projects = ItemSheetModel.projectChoices(planner.projectRecords)
        let containers = ItemSheetModel.ownedContainers(projects: projects.count, routines: planner.routines.count,
                                                        seasons: planner.seasons.count)
        let unset = ItemSheetModel.unsetProperties(item, shown: chips, offered: offered, canEdit: canEdit,
                                                   containers: containers)
        // The Date menu's days, as drawn now; a pick reads them again
        // (`setDate`).
        let dates = ItemSheetModel.dateOptions(today: planner.today, nextWeekStart: planner.nextWeekStart)
        // Repeat ▸'s rows: the type's frequencies but No repeat.
        let repeats = ItemSheetModel.repeatSeedChoices(allowed: planner.caps(for: item).allowedFrequencies)
        // Every routine and season, and whether the item is in it, for their
        // chips' menus and for Routine ▸ and Season ▸; worked out again each
        // time the page draws, so a toggle's check follows the write.
        let routines = ItemSheetModel.routineChoices(planner.routines, item: item.id)
        let seasons = ItemSheetModel.seasonChoices(planner.seasons, item: item.id)
        // Why it is on none of your days, first in the row (paused-chip.tsx).
        let held = planner.suppression(of: item)
        if held != nil || showsStreak || !chips.isEmpty || !unset.isEmpty || addsNotes || planner.offersItemHistory {
            let flow = ChipFlow()
            flow {
                if let held {
                    PausedChip(reason: held, onResume: offered.contains(.resume) ? {
                        withAnimation(.snappy) { planner.resume(id) }
                    } : nil)
                }
                if showsStreak {
                    streakChip(item, ctx, offered: offered)
                }
                ForEach(chips) { chip in
                    chipControl(chip, item, offered: offered, dates: dates, projects: projects,
                                routines: routines, seasons: seasons, canEdit: canEdit)
                }
                if planner.offersItemHistory {
                    historyChip()
                }
                if !unset.isEmpty || addsNotes {
                    AddPropertyMenu(kinds: unset,
                                    label: ItemSheetModel.seedLabel(rowHasOthers: showsStreak || !chips.isEmpty),
                                    dates: dates,
                                    repeats: repeats,
                                    projects: projects,
                                    routines: routines,
                                    seasons: seasons,
                                    projectColor: { planner.projectAccent(for: $0).color },
                                    onPriority: { pick(.priority($0), settling: .priority) },
                                    onDate: { setDate($0) },
                                    onTime: { editor = .time(item.id) },
                                    onTimes: { pick(.timesPerDay($0), settling: .timesPerDay) },
                                    onRepeat: { setRepeat($0) },
                                    onRemind: { editor = .reminder(item.id) },
                                    onProject: { pick(ItemSheetModel.projectEdit($0), settling: .project) },
                                    onJoin: { setMembership($0, member: true, closes: true) },
                                    onNotes: addsNotes ? { startEditingNotes() } : nil)
                        .accessibilityFocused($chipVoiceOver, equals: .seed)
                }
            }
            .padding(.vertical, -6)
        }
    }

    /// The property chips as the page draws them now (`ItemSheetModel.chips`),
    /// which the row lays out and VoiceOver's move after a change reads.
    private func shownChips(_ item: SampleItem) -> [SheetChip] {
        return ItemSheetModel.chips(item, today: planner.today, timeFormat: planner.settings.timeFormat,
                                    routineNames: planner.routineNames(for: item.id),
                                    seasonNames: planner.seasonNames(for: item.id))
    }

    /// One property chip. Where it edits (`ItemSheetModel.chipEditor`), a
    /// menu (priority, the date, times per day, the repeat, the project, the
    /// routines, the seasons) or a button that opens its sheet (the time, the
    /// reminder), labelled on the control itself, as the streak chip and the
    /// bar's Reschedule menu are, with the button trait and a hint, and with
    /// VoiceOver's focus bound to it so it can land there after a change.
    /// Otherwise part 1's read-only chip, in its slot.
    /// `offered` is the page's `offeredVerbs`, whose Reschedule gates the
    /// date; `dates` the Date menu's entries; `projects` the project menu's
    /// rows (`ItemSheetModel.projectChoices`); `routines` and `seasons` the
    /// membership menus' rows (`routineChoices`, `seasonChoices`).
    @ViewBuilder
    private func chipControl(_ chip: SheetChip, _ item: SampleItem, offered: [VerbID], dates: [DateOption],
                             projects: [ProjectChoice], routines: [MembershipChoice], seasons: [MembershipChoice],
                             canEdit: (String) -> Bool) -> some View {
        switch ItemSheetModel.chipEditor(chip.kind, item, offered: offered, canEdit: canEdit) {
        case .menu?:
            if chip.kind == .priority {
                PriorityChipMenu(chip: chip, item: item,
                                 onPick: { pick(.priority($0), settling: .priority) })
                    .accessibilityFocused($chipVoiceOver, equals: .chip(.priority))
            } else if chip.kind == .date {
                DateChipMenu(chip: chip, options: dates, onPick: { setDate($0) })
                    .accessibilityFocused($chipVoiceOver, equals: .chip(.date))
            } else if chip.kind == .timesPerDay {
                TimesChipMenu(chip: chip, item: item,
                              onPick: { pick(.timesPerDay($0), settling: .timesPerDay) })
                    .accessibilityFocused($chipVoiceOver, equals: .chip(.timesPerDay))
            } else if chip.kind == .repeats {
                RepeatChipMenu(chip: chip, item: item, caps: planner.caps(for: item),
                               onPick: { setRepeat($0) })
                    .accessibilityFocused($chipVoiceOver, equals: .chip(.repeats))
            } else if chip.kind == .project {
                ProjectChipMenu(chip: chip, item: item, choices: projects,
                                offersNone: ItemSheetModel.offersNoProject(planner.caps(for: item)),
                                color: { planner.projectAccent(for: $0).color },
                                onPick: { pick(ItemSheetModel.projectEdit($0), settling: .project) },
                                onOpen: openProject(chip.text))
                    .accessibilityFocused($chipVoiceOver, equals: .chip(.project))
            } else if let kind = ItemSheetModel.containerKind(chip.kind) {
                MembershipChipMenu(chip: chip, choices: kind == .routine ? routines : seasons,
                                   onToggle: { toggleMembership($0) },
                                   onRemove: { setMembership($0, member: false, closes: true) },
                                   onOpen: asPage ? { choice in
                                       planner.openContainer(choice.kind == .routine ? .routine : .season,
                                                             id: choice.id)
                                   } : nil)
                    .accessibilityFocused($chipVoiceOver, equals: .chip(chip.kind))
            } else {
                readOnlyChip(chip)
            }
        case .sheet(let sheet)?:
            Button {
                editor = sheet
            } label: {
                ChipView(chip: chip, editable: true)
                    .chipHit()
            }
            .buttonStyle(PressScaleStyle())
            .accessibilityLabel(Text(chip.spoken))
            .accessibilityHint(Text(ItemSheetModel.chipHint(chip.kind) ?? ""))
            .accessibilityFocused($chipVoiceOver, equals: .chip(chip.kind))
        case nil:
            readOnlyChip(chip)
        }
    }

    /// (Phase 4) On a page, the project chip's Open: that project's page,
    /// pushed on this stack. Nil in the sheet, or with no such project.
    private func openProject(_ name: String) -> (() -> Void)? {
        guard asPage, let projectId = planner.projectId(named: name) else { return nil }
        return { planner.openContainer(.project, id: projectId) }
    }

    /// Part 1's chip: no chevron, no trait, no hint; a project's wears its
    /// colour dot (`SamplePlanner.projectAccent`, as its menu's rows do).
    private func readOnlyChip(_ chip: SheetChip) -> some View {
        ChipView(chip: chip,
                 dot: chip.kind == .project ? planner.projectAccent(for: chip.text).color : nil)
            .chipSlot()
    }

    /// The stored streak, lit once wall-clock today is ticked, and this
    /// week's dots, as a button that opens them larger with the run's length
    /// and, when offered, Reset streak (`StreakPopover`). The capsule sits in
    /// its hit frame (`chipHit()`), at least 44pt square. It presses by
    /// scaling, never by fading.
    private func streakChip(_ item: SampleItem, _ ctx: VerbContext, offered: [VerbID]) -> some View {
        let streak = item.streak ?? 0
        let dots = ItemSheetModel.weekDots(item, today: planner.today, weekStartDay: planner.settings.weekStartDay)
        let lit = isDoneOn(item, on: planner.today.description)
        let spoken = ItemSheetModel.streakSpoken(streak: streak, dots: dots)
        let resetOffered = offered.contains(.resetStreak)
        return Button {
            showingStreak = true
        } label: {
            StreakChip(streak: streak, dots: dots, lit: lit, spoken: spoken)
                .chipHit()
        }
        .buttonStyle(PressScaleStyle())
        .accessibilityLabel(Text(spoken))
        .accessibilityHint(Text(ItemSheetModel.streakHint(resetOffered: resetOffered)))
        .popover(isPresented: $showingStreak) {
            StreakPopover(streak: streak, dots: dots, lit: lit, spoken: spoken,
                          resetLabel: resetOffered ? verbLabel(.resetStreak, item, ctx) : nil,
                          onReset: { resetStreak() })
        }
    }

    /// What changed on the item (Kirby's pick M2): a clock and the count, as a
    /// button that opens the two-week strip and the rows (`ItemHistoryPopover`).
    /// Always there on a signed-in page, so the chips beside it never move
    /// when the read lands (Kirby, 2026-12-21): until then the count's place
    /// is held by an invisible digit.
    private func historyChip() -> some View {
        Button {
            showingHistory = true
        } label: {
            ItemHistoryChipLabel(count: history?.count)
                .chipHit()
        }
        .buttonStyle(PressScaleStyle())
        .accessibilityLabel(Text(history.map { historyChipSpoken($0.count) } ?? "History"))
        .accessibilityHint(Text("Shows what changed"))
        .popover(isPresented: $showingHistory) {
            ItemHistoryPopover(rows: history, failed: historyFailed, timeFormat: planner.settings.timeFormat)
        }
    }

    /// Reset streak, confirmed in the popover: through the planner, which
    /// asks its gate again, and then the popover closes.
    private func resetStreak() {
        withAnimation(.snappy) {
            planner.resetStreak(id)
        }
        showingStreak = false
    }

    /// A pick in a chip's menu or an Add property submenu: written at once,
    /// through the planner, which asks its gate again; then VoiceOver goes to
    /// the property's chip, or to Add property when the pick emptied it.
    private func pick(_ edit: ItemEdit, settling kind: SheetChip.Kind) {
        withAnimation(.snappy) {
            planner.edit(id, edit)
        }
        settleVoiceOver(on: kind)
    }

    /// A toggle in a routine or season chip's menu: the membership read now,
    /// from the planner (`ItemSheetModel.liveMember`), and its opposite sent,
    /// as the web's toggle reads live store state (item-dialog.tsx
    /// `toggleRoutine`). Never the row's own `member`, which is what the menu
    /// showed when it was built: if iOS doesn't redraw an open menu, a second
    /// tap on the same row would send that stale value again, and the planner
    /// would drop it as unmoved. A container gone since the menu was built
    /// sends nothing.
    private func toggleMembership(_ choice: MembershipChoice) {
        guard let now = ItemSheetModel.liveMember(choice, routines: planner.routines,
                                                   seasons: planner.seasons, item: id) else { return }
        setMembership(choice, member: !now, closes: false)
    }

    /// A routine or season toggle, a Remove from row, or Add property's
    /// Routine ▸ or Season ▸: written at once, through the planner's
    /// `collect`, which asks its gate again. A row that closes the menu
    /// (`closes`: Remove from and the seed's) and a toggle that took the chip
    /// away (the last membership off, whose row closes the menu too:
    /// `toggleKeepsMenuOpen`) send VoiceOver to the chip or to Add property,
    /// as `pick` does. Any other toggle moves nothing: its menu is still open,
    /// and VoiceOver is in it.
    private func setMembership(_ choice: MembershipChoice, member: Bool, closes: Bool) {
        let chip: SheetChip.Kind = choice.kind == .routine ? .routine : .season
        withAnimation(.snappy) {
            planner.collect(id, kind: choice.kind, containerId: choice.id, member: member)
        }
        let gone = planner.item(id).map { now in !shownChips(now).contains { $0.kind == chip } } ?? false
        if closes || gone { settleVoiceOver(on: chip) }
    }

    /// A pick in the Date menu, the chip's or Add property's Date ▸: Today,
    /// Tomorrow or Next week moves the item at once, through the planner's
    /// `move` (the bar's Reschedule, which asks its gate again), on days read
    /// now, as `reschedule(_:)` reads them; then VoiceOver goes to the date
    /// chip. Pick a date… opens the sheet's day picker, titled "Date", whose
    /// closing sends VoiceOver there (`chipKind`).
    private func setDate(_ choice: DateChoice) {
        guard let target = ItemSheetModel.dateTarget(choice, today: planner.today,
                                                     nextWeekStart: planner.nextWeekStart) else {
            editor = .pickDate(id)
            return
        }
        withAnimation(.snappy) { planner.move(id, to: target.description) }
        settleVoiceOver(on: .date)
    }

    /// A pick in the Repeat menu, the chip's or Add property's Repeat ▸:
    /// Daily, Weekdays, Weekends and No repeat write at once, and VoiceOver
    /// goes to the repeat chip, or to Add property once No repeat took it;
    /// Monthly… and Custom days… open the Repeat sheet, whose closing sends
    /// VoiceOver there (`chipKind`).
    private func setRepeat(_ frequency: String) {
        switch ItemSheetModel.repeatPick(frequency) {
        case .write(let edit): pick(edit, settling: .repeats)
        case .open(let detail): editor = .repeatDetail(id, detail)
        }
    }

    /// Sends VoiceOver to `kind`'s chip, or to Add property when the chip went
    /// (`ItemSheetModel.voiceOverTarget`), once the screen has settled, as
    /// `announceSettled` waits: by then the menu or the sheet has closed, the
    /// target is drawn, and iOS has handed focus back to their source, which
    /// a pick may have taken away (a seed pick that set the last unset
    /// property; None, 1× a day, No reminder, Anytime, No project or the last
    /// routine or season toggled off taking its chip). Never in the same
    /// transaction as the edit. A gone item moves nothing. When nothing is
    /// left to offer, no seed is drawn (No project on a text-only name, for a
    /// user with no projects and every other property set): `.seed` then
    /// binds to no view, and VoiceOver stays where iOS puts it, as after a
    /// gone item.
    private func settleVoiceOver(on kind: SheetChip.Kind) {
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(600))
            guard let item = planner.item(id) else { return }
            chipVoiceOver = ItemSheetModel.voiceOverTarget(after: kind, shown: shownChips(item))
        }
    }

    // MARK: Subtasks

    /// "SUBTASKS 1/2" and the live children, in stored order. The count is the
    /// fold (Kirby's D1, 2026-12-30): a tap on it opens the finished ones over
    /// the open ones, so the add row is always last. Ticking never opens it,
    /// which would push the open rows down under the finger. As the web's
    /// SubtasksSection (item-detail-sections.tsx), which lists the items
    /// whose parent this is, habits aside. Then, where one may be added
    /// (`canAddSubtask`: a type with subtasks that isn't itself a subtask, and
    /// a server that takes `addSubtask`), "Add a subtask", or its field while
    /// one is being added. Shown with either; the heading is there whenever
    /// the section is, so VoiceOver's headings find it on a task with none
    /// yet, and the count only once there are some, as on the web.
    @ViewBuilder
    private func subtaskSection(_ item: SampleItem, children: [SampleItem]) -> some View {
        let canAdd = planner.canAddSubtask(to: item)
        let steps = planner.caps(for: item).subtasksPerDay
        if !children.isEmpty || canAdd {
            let acting = planner.actingDay(day)
            // The children come drawn for `acting` (`drawn(_:on:)`), so a
            // step's status already says that day.
            let finished = children.filter { isDoneOn($0, on: acting.description) }
            let open = children.filter { !isDoneOn($0, on: acting.description) }
            VStack(alignment: .leading, spacing: 0) {
                subtaskHeading(steps ? StepCopy.heading : "Subtasks", done: finished.count, of: children.count)
                    .padding(.bottom, 2)

                if doneOpen && !finished.isEmpty {
                    ForEach(finished) { child in
                        subtaskRow(child, acting: acting)
                    }
                    if !open.isEmpty {
                        Rectangle()
                            .fill(ShellColors.hairline)
                            .frame(height: 0.5)
                            .padding(.vertical, 4)
                            .accessibilityHidden(true)
                    }
                }
                ForEach(open) { child in
                    subtaskRow(child, acting: acting)
                }

                if canAdd {
                    addSubtaskRow(steps: steps)
                }
            }
            .padding(.top, 4)
            // The habit's last step ticked: offer the habit's own tick, never
            // take it (its streak is its own). On the day the step was ticked.
            .confirmationDialog(finishTitle, isPresented: $offeringFinish, titleVisibility: .visible,
                                presenting: finishDay) { finishOn in
                Button(StepCopy.finishYes) { finishHabit(on: finishOn) }
                Button(StepCopy.finishNo, role: .cancel) {}
            }
        }
    }

    /// The section's heading and its count, which is a button once anything is
    /// finished: hit over 44pt by an overhang, which the rows below, drawn
    /// later, win back.
    @ViewBuilder
    private func subtaskHeading(_ title: String, done: Int, of total: Int) -> some View {
        let words = HStack(spacing: 6) {
            Text(title)
                .textCase(.uppercase)
            if total > 0 {
                Text("\(done)/\(total)")
                    .monospacedDigit()
            }
            if done > 0 {
                Image(systemName: "chevron.down")
                    .font(.system(size: 9, weight: .semibold))
                    .rotationEffect(.degrees(doneOpen ? 180 : 0))
            }
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(.secondary)
        if done > 0 {
            Button {
                withAnimation(.snappy) { doneOpen.toggle() }
            } label: {
                words
                    .padding(.vertical, 14)
                    .padding(.trailing, 14)
                    .contentShape(Rectangle())
                    .padding(.vertical, -14)
            }
            .buttonStyle(PressScaleStyle(scale: 0.98))
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text("\(title), \(done) of \(total) done"))
            .accessibilityAddTraits([.isButton, .isHeader])
            .accessibilityHint(Text(doneOpen ? "Hides the finished ones" : "Shows the finished ones"))
            .accessibilityAction { withAnimation(.snappy) { doneOpen.toggle() } }
        } else {
            words
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(total > 0 ? "\(title), \(done) of \(total) done" : title))
                .accessibilityAddTraits(.isHeader)
        }
    }

    /// The section's last row: "Add a subtask", which swaps in the field and
    /// sends VoiceOver to it, or the field itself (`SubtaskField`). The row
    /// clears the draft first, so a late write from the last entry never
    /// shows.
    @ViewBuilder
    private func addSubtaskRow(steps: Bool) -> some View {
        if addingSubtask {
            SubtaskField(draft: $subtaskDraft, focus: $focus, steps: steps,
                         onAdd: { titles, capped in addSubtasks(titles, capped: capped) })
                .id(SheetField.subtask)
                .accessibilityFocused($subtaskVoiceOver, equals: .field)
                .onAppear { subtaskVoiceOver = .field }
        } else {
            Button {
                subtaskDraft = ""
                addingSubtask = true
            } label: {
                AddSubtaskLabel(steps: steps)
            }
            // The label is the row's height, so the fill bleeds no further.
            .buttonStyle(RowPressStyle(verticalBleed: 0))
            .accessibilityFocused($subtaskVoiceOver, equals: .row)
        }
    }

    /// A subtask: its circle ticks it (the web's subtask toggle, a one-off's
    /// complete, so the day doesn't matter), its title opens its page, and a
    /// long press offers Delete, confirmed as ⋯'s is (the web's ✕ deletes in
    /// one click, with an undo the phone doesn't have). No swipe actions,
    /// which a `ScrollView` doesn't take. To VoiceOver, one element, as a row
    /// on Today is, whose actions are the tick and Delete.
    private func subtaskRow(_ child: SampleItem, acting: DayString) -> some View {
        let childCtx = planner.verbContext(for: child, on: acting)
        let done = isDoneOn(child, on: childCtx.dateStr)
        let canTick = planner.offers(.tick, child, childCtx)
        let canDelete = planner.offers(.delete, child, childCtx)
        let childID = child.id
        return HStack(spacing: 12) {
            if canTick {
                Button {
                    tickSubtask(childID)
                } label: {
                    TickBox(done: done, habit: false)
                        .frame(width: 44, height: ShellMetrics.snugRowHeight)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressScaleStyle())
                .padding(.horizontal, -11)
            } else {
                TickBox(done: done, habit: false)
            }

            Button {
                onOpen(childID)
            } label: {
                HStack(spacing: 8) {
                    Text(child.title)
                        .rowTitleFont()
                        .strikethrough(done)
                        .foregroundStyle(done ? Color.secondary : Color.primary)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Spacer(minLength: 8)
                }
                .padding(.vertical, 4)
                // As tall as the row, so a tap above or below one line of
                // title still opens it. Not an overhang, as Today's rows
                // have: these rows are siblings in a stack, not List cells,
                // so an overhang would take taps from the row above.
                .frame(minHeight: ShellMetrics.snugRowHeight)
                .contentShape(Rectangle())
            }
            // The label is the row's height, so the fill bleeds no further.
            .buttonStyle(RowPressStyle(verticalBleed: 0))
        }
        // Today's row: 38pt, 14pt text, 12pt gap.
        .frame(minHeight: ShellMetrics.snugRowHeight)
        .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 10, style: .continuous))
        .contextMenu {
            if canDelete {
                Button("Delete", systemImage: "trash", role: .destructive) {
                    askDelete(childID)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(child.title))
        .accessibilityValue(Text(done ? "Done" : ""))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Opens details")
        .accessibilityAction { onOpen(childID) }
        .accessibilityActions {
            if canTick {
                Button(done ? "Mark not done" : "Mark done") {
                    tickSubtask(childID)
                }
            }
            if canDelete {
                Button("Delete") {
                    askDelete(childID)
                }
            }
        }
    }

    /// Ticks a subtask on the sheet's day. Under a habit, ticking its last
    /// open step there offers to tick the habit too (`offersFinish`).
    private func tickSubtask(_ childID: UUID) {
        let acting = planner.actingDay(day)
        let wasDone = planner.item(childID).map { isDoneOn(planner.drawn($0, on: acting), on: acting.description) } ?? true
        withAnimation(.snappy) {
            planner.toggle(childID, on: acting)
        }
        if !wasDone && planner.offersFinish(id, on: acting) {
            finishDay = acting
            offeringFinish = true
        }
    }

    // MARK: Typed fields

    /// The title's seed is what the field showed when focus arrived; any
    /// field taking focus raises the sheet to large; a field losing it sends,
    /// and the subtask field losing it adds what is left in it and ends
    /// entry, VoiceOver going back to the row unless focus went to another
    /// field.
    private func focusMoved(from old: SheetField?, to new: SheetField?) {
        if old == .title && new != .title { commitTitle(leaving: true) }
        if old == .notes && new != .notes { commitNotes(leaving: true) }
        if old == .subtask && new != .subtask { commitSubtask(toRow: new == nil) }
        if new == .title && old != .title { titleSeed = titleDraft }
        if new != nil { detent = .large }
    }

    /// A tap on the notes, or on "Notes": the draft and the seed are what is
    /// stored, verbatim, and the field swaps in, focusing itself.
    private func startEditingNotes() {
        guard let item = planner.item(id) else { return }
        notesDraft = item.notes ?? ""
        notesSeed = notesDraft
        editingNotes = true
    }

    /// Both fields, on the page going (`leaving`) or the scene going inactive
    /// (not leaving: focus, and what is typed, stay). The subtask field only
    /// as the page goes: a half-typed subtask is never added because the app
    /// was switched away from, and is still there on the way back.
    private func commitFields(leaving: Bool) {
        commitTitle(leaving: leaving)
        commitNotes(leaving: leaving)
        if leaving { commitSubtask(toRow: false) }
    }

    /// Sends the title if it changed (`ItemSheetModel.commit`), through the
    /// planner, which gates it again. Once focus has gone, the field shows
    /// what is stored, so a blank title comes back and a pasted line break is
    /// the space that was sent. Nothing once the item is gone.
    private func commitTitle(leaving: Bool) {
        guard let item = planner.item(id) else { return }
        if let edit = ItemSheetModel.commit(draft: titleDraft, seed: titleSeed, stored: item.title, kind: .title) {
            planner.edit(id, edit)
        }
        if leaving, let stored = planner.item(id)?.title { titleDraft = stored }
        titleSeed = titleDraft
    }

    /// Sends the notes if they changed. Once focus has gone, the text takes
    /// the field's place again, showing what is stored.
    private func commitNotes(leaving: Bool) {
        guard editingNotes, let item = planner.item(id) else { return }
        if let edit = ItemSheetModel.commit(draft: notesDraft, seed: notesSeed, stored: item.notes, kind: .notes) {
            planner.edit(id, edit)
        }
        notesSeed = notesDraft
        if leaving { editingNotes = false }
    }

    /// Ends subtask entry: what is left in the field, if it cleans to a title,
    /// is added (as Reminders does; nothing else would keep it), the field
    /// empties, and the "Add a subtask" row comes back, with VoiceOver on it
    /// when `toRow`. Nothing while no entry is up: a stray late write from an
    /// entry already ended is dropped, never added twice.
    private func commitSubtask(toRow: Bool) {
        let draft = subtaskDraft
        subtaskDraft = ""
        guard addingSubtask else { return }
        addingSubtask = false
        if let title = cleanTitle(draft, limit: EditLimits.newTitle) {
            addSubtasks([title], capped: false, ending: true)
        }
        if toRow { subtaskVoiceOver = .row }
    }

    /// Adds `titles` under this page's item, in order, through the planner,
    /// which gates and cleans each one again. A paste past `maxBulkItems`
    /// says so in the banner, aloud too; otherwise VoiceOver hears what was
    /// added ("Added Eggs"), since the new rows land away from its focus.
    /// From the field (a Return, a paste), said at once: the page stays, and
    /// so does VoiceOver. When `ending` entry (another field, Done, a drag
    /// down, Close, a swipe down, a subtask's page pushed over this one), said
    /// once the screen has settled, as Delete's is: the page going, or VoiceOver
    /// moving back to the row, would cut it off, and it is the only sign that
    /// text never Returned became a subtask.
    private func addSubtasks(_ titles: [String], capped: Bool, ending: Bool = false) {
        let added = withAnimation(.snappy) {
            titles.filter { planner.addSubtask(id, title: $0) != nil }
        }
        if capped {
            planner.show(EditCopy.subtaskPasteCapped, isError: false)
        } else if let spoken = ItemSheetModel.subtaskAddedAnnouncement(added) {
            if ending {
                announceSettled(spoken)
            } else {
                AccessibilityNotification.Announcement(AttributedString(spoken)).post()
            }
        }
    }

    /// Says `spoken` to VoiceOver once the screen has settled. Said at once,
    /// the screen change that follows (a page going, VoiceOver's focus
    /// moving) would cut it off.
    private func announceSettled(_ spoken: String) {
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(600))
            AccessibilityNotification.Announcement(AttributedString(spoken)).post()
        }
    }

    // MARK: Delete

    /// Asks before deleting `target` (this page's item, or a subtask from its
    /// row): "Delete task?", the type's words, and how many subtasks go with
    /// it, worked out now and kept with the confirm.
    private func askDelete(_ target: UUID) {
        guard let item = planner.item(target) else { return }
        let typeCaps = planner.caps(for: item)
        let childCount = ItemSheetModel.cascadeCount(item, in: planner.items)
        confirm = .delete(target,
                          title: ItemSheetModel.deleteConfirmTitle(typeLabel: typeCaps.label),
                          message: ItemSheetModel.deleteConfirmMessage(item, typeCaps, childCount: childCount))
        confirming = true
    }

    private func confirmed(_ pending: SheetConfirm) {
        switch pending {
        case .delete(let target, _, _):
            delete(target)
        }
    }

    /// Deletes `target` through the planner, which asks its gate again and
    /// closes the sheet when it was the sheet's item; this page's own pops
    /// from the stack when it was a pushed one (`body`'s `onChange`). Then
    /// VoiceOver hears "Task deleted", once the page has gone
    /// (`announceSettled`).
    private func delete(_ target: UUID) {
        guard let item = planner.item(target) else { return }
        let spoken = ItemSheetModel.deletedAnnouncement(typeLabel: planner.caps(for: item).label)
        withAnimation(.snappy) {
            planner.deleteItem(target)
        }
        guard planner.item(target) == nil else { return }
        announceSettled(spoken)
    }

    // MARK: Verbs

    /// Runs `verb` on the day the sheet acts on, read now, not when the sheet
    /// was drawn. Pause until (and Reschedule, which the bar shows as a menu)
    /// first asks for a day, in the sheet's own day picker; Delete asks to
    /// confirm.
    private func run(_ verb: SheetVerb) {
        let acting = planner.actingDay(day)
        switch verb {
        case .tick:
            withAnimation(.snappy) { planner.toggle(id, on: acting) }
        case .skip:
            withAnimation(.snappy) { planner.skip(id, on: acting) }
        case .unskip:
            withAnimation(.snappy) { planner.unskip(id, on: acting) }
        case .pause:
            withAnimation(.snappy) { planner.pause(id, until: nil) }
        case .pauseUntil:
            editor = .pauseUntil(id)
        case .resume:
            withAnimation(.snappy) { planner.resume(id) }
        case .nextDay:
            // Where the carry lands, worked out again off the item as it is
            // now (lib/item-verbs.ts `nextDayOf`).
            guard let item = planner.item(id) else { return }
            let target = nextDayOf(item, planner.verbContext(for: item, day: day))
            withAnimation(.snappy) { _ = planner.carry(id, to: target, on: acting) }
        case .reschedule:
            editor = .reschedule(id)
        case .braindump:
            // Off every day at once; the sheet stays up on the item, which is
            // now a braindump row (its date and time chips go, and the bar's
            // Reschedule reads Schedule).
            withAnimation(.snappy) { planner.unschedule(id, on: acting) }
        case .delete:
            askDelete(id)
        }
    }

    /// Reschedule's menu: wall-clock today, the first day of next week (by
    /// the user's Week starts on), or a day picked in the sheet's picker.
    private func reschedule(_ choice: RescheduleChoice) {
        switch choice {
        case .today:
            let target = planner.today.description
            withAnimation(.snappy) { _ = planner.carry(id, to: target, on: planner.actingDay(day)) }
        case .nextWeek:
            let target = planner.nextWeekStart.description
            withAnimation(.snappy) { _ = planner.carry(id, to: target, on: planner.actingDay(day)) }
        case .pick:
            editor = .reschedule(id)
        }
    }
}

/// What a page asks before it acts, in the words it asks in, worked out when
/// it asks: a confirm's title isn't handed the value it presents, and the
/// item may be gone by the time the dialog has closed. One case; Reset
/// streak's confirm belongs to the streak chip's popover (`StreakPopover`)
/// instead, since a view presenting a popover can't also present a dialog.
enum SheetConfirm: Hashable, Sendable {
    /// Delete the item with this id: the page's own, or a subtask from its
    /// row.
    case delete(UUID, title: String, message: String)

    var title: String {
        switch self {
        case .delete(_, let title, _): return title
        }
    }

    var message: String {
        switch self {
        case .delete(_, _, let message): return message
        }
    }
}

/// Where VoiceOver goes as subtask entry starts and ends.
private enum SubtaskEntry: Hashable {
    /// The new subtask's field, as it appears.
    case field
    /// The "Add a subtask" row, as it comes back.
    case row
}
