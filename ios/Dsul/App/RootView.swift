import Combine
import DsulCore
import SwiftUI

/// The phone shell (mobile overhaul phase 1; bar picks 2026-12-21): bar D's
/// row is Braindump, Today and Ask, with the frosted tray behind it
/// (ShellBackdrop). The field always stands above the tabs (Kirby,
/// 2026-12-21: no tuck, no + in the row) and adds to the tab it is on
/// (Today's day, or Braindump), finding matches as you type (`FieldMatches`); on Ask it asks. Organize is a key
/// at Today's top left and slides in as a page. Ask shows only while the
/// planner says chat is available (phase 5). The avatar opens Settings
/// as a full sheet. While it is being typed in, the tabs step aside and the field
/// rides on the keyboard; a tap on the screen above stops typing.
///
/// Each tab is built the first time it shows and then kept, hidden, as the
/// system tab view kept them; a tap on the current tab takes it back to its
/// start (Organize pops to its list).
///
/// Braindump is drawn as a page over Today while `planner.drawer` isn't
/// closed (the Braindump tab), so its rows drag onto the day through the
/// app's one `ScheduleDrag`, made here: the page sinks to a strip and the
/// day shows.
///
/// The capture, date, item, leftover, pick-a-day, and Settings sheets
/// are one `PlannerSheet` on the planner, which RootView presents, over the
/// drawer too. A peek's Delete asks its confirm here.
///
/// (Mobile overhaul phase 4) Items and containers open as full pages, pushed
/// on the stack of the tab on screen (Today's and Organize's paths live
/// here, so a page from anywhere lands on the right one:
/// `SamplePlanner.pageRequest`). Ask still opens an item's sheet.
/// An item's page has its own foot (`ItemFoot`: a field about the item over
/// its moves), so bar D and its tray step aside
/// while one is on top; a container's page keeps the bar (mock #d-r18, P1).
///
/// (Mobile overhaul phase 6) A new account first meets the F2 tour over all
/// of it (`FirstRunTour`, while `SamplePlanner.tourDue`), which ends on the
/// empty Today. After it, the one-time hints show one at a time above the
/// field on Today, each the first time it applies (`TuckedNotice`).
struct RootView: View {
    @Environment(SamplePlanner.self) private var planner
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var tab: AppTab = .today
    /// The tabs built so far.
    @State private var built: Set<AppTab> = [.today, .organize]
    /// Bumped by a tap on the current Organize tab: back to its list.
    @State private var organizeReset = 0
    /// (Calm Today) Organize is a page pushed over the tab it was opened
    /// from: that tab, which its back key and edge swipe return to, and
    /// which stays drawn beneath it while it slides in and out.
    @State private var organizeOpener: AppTab = .today
    /// (Phase 4) Today's and Organize's page stacks.
    @State private var todayPath: [OrganizeRoute] = []
    @State private var organizePath: [OrganizeRoute] = []
    /// A page opened from Braindump: once it is popped, Braindump comes back.
    @State private var braindumpReturn = false
    @State private var captureText = ""
    @State private var askText = ""
    /// (2026-12-23) How long Ask has been finding your AI (`AskWait`), the
    /// Try again count that restarts it, and an early question being held.
    @State private var askWaitStep: AskWait = .first
    @State private var askTries = 0
    @State private var askHeld = false
    /// (R2-4) Ask's thread: kept across tab switches, new for a new planner.
    @State private var ask = AskThread()
    /// (R3) Ask's + : the photo picker, the camera, and the choice between.
    @State private var photosOpen = false
    @State private var cameraOpen = false
    /// (2026-12-26) The field's + menu (PlusMenu.swift), and what it set for
    /// the next add on Today or Braindump (P2).
    @State private var plusOpen = false
    @State private var addDetails = AddDetails.none
    /// The photos and files the + menu picked for the next add, and the
    /// picker it opened (ItemFiles.swift).
    @State private var addFiles: [PickedFile] = []
    @State private var addSource: FileSource? = nil
    /// The open field's chip was tapped: this opening of the field adds to
    /// the other list.
    @State private var destFlipped = false
    @FocusState private var fieldFocused: Bool
    /// The keyboard up is the bar's: set as its field takes focus, cleared
    /// once the keyboard has gone, so the pages don't jump while it slides
    /// down.
    @State private var barKeyboard = false
    @State private var safeTop: CGFloat = 0
    @State private var safeBottom: CGFloat = 0
    /// (2027-01-01) A swipe between the tabs in flight (TabSwipe.swift).
    @State private var swipe = TabSwipe()
    /// Where the finger's swipe is going, until it lifts.
    @State private var swipeTo: TabSwipe.Pair? = nil
    /// The screen's width, which Organize slides in across.
    @State private var screenWidth: CGFloat = 400
    /// The drag state the drawer (the source) and the day (the targets) share.
    @State private var drag = ScheduleDrag()
    /// (Phase 6) The hint above the field, while one shows.
    @State private var shownHint: PhoneHint? = nil
    /// Today's layout and scope, which say whether its rows swipe (a hint).
    @AppStorage(TodayLayout.storageKey) private var todayLayout: TodayLayout = .list
    @AppStorage(TodayScope.storageKey) private var todayScope: TodayScope = .day
    @Environment(\.openURL) private var openURL

    /// Ask while the planner says chat is available, and while that answer is
    /// still on its way (`askTabShown`): with nothing to answer, Braindump and
    /// Today.
    private var tabs: [AppTab] { AppTab.shown(chatAvailable: planner.askTabShown) }

    /// The pages the shell draws: Today, Ask while it shows, and Organize
    /// (pushed over the tab it was opened from). Braindump is drawn over
    /// Today, not as a page of its own.
    private var pageTabs: [AppTab] {
        planner.askTabShown ? [.today, .ask, .organize] : [.today, .organize]
    }

    /// The tab with the plate in bar D's row: Braindump while its page is
    /// up, none while Organize is over the row's tabs.
    private var barSelection: AppTab? {
        switch tab {
        case .organize: nil
        case .today: showsDrawer ? .braindump : .today
        case .ask, .braindump: tab
        }
    }

    /// Where the field's capture lands: Braindump's page or Organize add
    /// to the braindump, Today to today, and the open field's chip swaps the
    /// two until the field closes.
    private var capturesToToday: Bool {
        (tab == .today && planner.drawer == .closed) != destFlipped
    }

    /// (2026-12-27) The day an add to the planner lands on: the one it is
    /// showing, named as the web's field names it (DsulCore `fieldDayWord`).
    private var captureDayWord: String {
        fieldDayWord(planner.selectedDay, today: planner.today)
    }

    /// (Phase 4) An item's page is on top of the tab on screen: its own
    /// foot takes the bar's place.
    private var itemPageOnTop: Bool {
        let top: OrganizeRoute?
        switch tab {
        case .today: top = todayPath.last
        case .organize: top = organizePath.last
        case .ask, .braindump: top = nil
        }
        if case .item? = top { return true }
        return false
    }

    /// Does the tab push pages? Today (Braindump too) and Organize; Ask
    /// still opens an item's sheet.
    private static func hostsPages(_ tab: AppTab) -> Bool {
        tab == .today || tab == .organize || tab == .braindump
    }

    /// What Ask says while the planner still owes an answer; nil once it has one.
    private var askWait: AskWait? {
        guard planner.chatPending else { return nil }
        return planner.loadError != nil ? .failed : askWaitStep
    }

    /// A new wait: another planner, a fetch started again, or Try again.
    private var askWaitKey: String {
        "\(ObjectIdentifier(planner).hashValue)-\(planner.chatPending)-\(planner.loadError == nil)-\(askTries)"
    }

    private func runAskWait() async {
        askWaitStep = .first
        guard planner.chatPending, planner.loadError == nil else { return }
        try? await Task.sleep(for: AskWait.stillAfter)
        if Task.isCancelled { return }
        askWaitStep = .still
        try? await Task.sleep(for: AskWait.failedAfter - AskWait.stillAfter)
        if !Task.isCancelled { askWaitStep = .failed }
    }

    private func retryAsk() {
        askTries += 1
        let live = planner
        Task { await live.refresh() }
    }

    private var fieldMode: ShellField.Mode? {
        if itemPageOnTop { return nil }
        switch tab {
        case .today, .organize, .braindump: return .capture
        case .ask: return .ask
        }
    }

    private func fieldText(_ mode: ShellField.Mode) -> Binding<String> {
        switch mode {
        case .capture: $captureText
        case .ask: $askText
        }
    }

    var body: some View {
        @Bindable var planner = planner
        ZStack(alignment: .bottom) {
            Group {
                askWaitingPages
                if !fieldFocused && !itemPageOnTop {
                    ShellBackdrop()
                        .transition(.opacity)
                }
                if !itemPageOnTop {
                    bar
                        .transition(.opacity)
                }
            }
            .accessibilityHidden(planner.tourDue)
            if planner.tourDue {
                FirstRunTour(onFinish: finishTour)
                    .transition(.opacity)
                    .zIndex(20)
            }
        }
        .environment(\.openSettings, openSettings)
        .environment(\.openOrganize, openOrganizePage)
        // The screen's own insets, measured on a view that ignores the
        // keyboard, so a keyboard (the bar's, or a field's on a page) never
        // counts in the reserve under the pages.
        .background {
            Color.clear
                .ignoresSafeArea(.keyboard)
                .onGeometryChange(for: EdgeInsets.self) { $0.safeAreaInsets } action: { insets in
                    safeTop = insets.top
                    safeBottom = insets.bottom
                }
                .onGeometryChange(for: CGFloat.self) { proxy in
                    proxy.size.width + proxy.safeAreaInsets.leading + proxy.safeAreaInsets.trailing
                } action: { width in
                    screenWidth = width
                }
        }
        .environment(\.shellSafeTop, safeTop)
        .environment(drag)
        .animation(.snappy(duration: 0.25), value: fieldFocused)
        .animation(reduceMotion ? nil : .snappy(duration: 0.25), value: itemPageOnTop)
        .onChange(of: fieldFocused) { _, focused in
            if focused { barKeyboard = true }
            planner.barHasKeyboard = focused
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in
            if !fieldFocused { barKeyboard = false }
        }
        // A hint waits a moment after it applies (the tour's last card, a
        // row just landed), then shows once and is spent. Keyed on the pill
        // too, so the next hint due behind one waits out its own moment once
        // the pill goes, rather than until the candidate changes.
        .task(id: shownHint == nil ? hintCandidate : nil) {
            guard let candidate = hintCandidate, shownHint == nil else { return }
            try? await Task.sleep(for: .seconds(1.2))
            guard !Task.isCancelled, hintCandidate == candidate, shownHint == nil else { return }
            withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy(duration: 0.3)) { shownHint = candidate }
            planner.markHintShown(candidate)
        }
        .onChange(of: tab, initial: true) { oldTab, newTab in
            if newTab == .organize && oldTab != .organize { organizeOpener = oldTab }
            shownHint = nil
            destFlipped = false
            // An Undo is for the screen the move was made on.
            planner.moveUndo = nil
            ask.cardUndo = nil
            built.insert(newTab)
            fieldFocused = false
            askHeld = false
            plusOpen = false
            planner.pagesHosted = Self.hostsPages(newTab)
        }
        // The + menu belongs to the field it was opened on.
        .onChange(of: planner.drawer) { _, _ in plusOpen = false }
        // Chat went away (a model disconnected on the web), or the first fetch
        // answered that nothing answers after the tab was drawn: Ask goes.
        .onChange(of: planner.askTabShown) { _, available in
            if !available {
                ask.stop()
                if tab == .ask { tab = .today }
            }
        }
        // (R2-4) Another account, or the sample: a thread of its own.
        .onChange(of: ObjectIdentifier(planner)) { _, _ in
            ask.stop()
            ask = AskThread()
            askHeld = false
        }
        // A page another tab asked Organize to show: Organize shows it, over
        // its list.
        .onChange(of: planner.organizeRequest, initial: true) { _, request in
            guard let request else { return }
            tab = .organize
            organizePath = [request]
            planner.organizeRequest = nil
        }
        // (Phase 4) An item or a container opened on this tab: its page goes
        // on the tab's stack. The drawer and the keyboard step aside.
        .onChange(of: planner.pageRequest) { _, request in
            guard let request else { return }
            planner.pageRequest = nil
            fieldFocused = false
            if planner.drawer != .closed {
                // Opened from Braindump: back there once this page pops.
                braindumpReturn = tab == .today && todayPath.isEmpty
                withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { planner.drawer = .closed }
            }
            switch tab {
            case .today, .braindump: todayPath.append(request)
            case .organize: organizePath.append(request)
            case .ask:
                // Not a page host: an item opens its sheet, as before.
                if case .item(let id, let day) = request { planner.activeSheet = .item(id, day: day) }
            }
        }
        // Back from a page opened on Braindump: Braindump again.
        .onChange(of: todayPath.isEmpty) { _, empty in
            guard empty, braindumpReturn else { return }
            braindumpReturn = false
            if tab == .today { planner.drawer = .open }
        }
        // (R3) Ask's pictures: picked or taken, shrunk and encoded here, and
        // waiting above the field for the next question.
        .askPictures(ask, photosOpen: $photosOpen, cameraOpen: $cameraOpen)
        .sheet(item: $planner.activeSheet) { sheet in
            PlannerSheetContent(sheet: sheet)
                .environment(planner)
        }
        .confirmationDialog(planner.deleteAsk?.title ?? "", isPresented: deleteAsking,
                            titleVisibility: .visible, presenting: planner.deleteAsk) { ask in
            Button("Delete", role: .destructive) {
                withAnimation(.snappy) { planner.confirmDelete(ask) }
            }
            Button("Cancel", role: .cancel) { planner.deleteAsk = nil }
        } message: { ask in
            Text(ask.message)
        }
        // Today moves at midnight in the user's stored zone (the device's
        // when there is none) and when the app comes back to the front.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { planner.refreshToday() }
        }
        .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged)
            .receive(on: DispatchQueue.main)) { _ in
            planner.refreshToday()
        }
        // Keyed on the planner, so a new one (sign-in, the sample) gets its
        // own check.
        .task(id: ObjectIdentifier(planner)) {
            await keepTodayCurrent()
        }
    }

    /// The pages, keeping Ask's wait. Its own view: on `body` these three are
    /// more than the compiler can type-check in time.
    private var askWaitingPages: some View {
        pages
            .gesture(tabPan)
            .task(id: askWaitKey) { await runAskWait() }
            // The answer is in: a question sent early goes now. An edit, or
            // leaving Ask, takes it back, and its words stay in the field.
            .onChange(of: planner.chatAvailable) { _, available in
                guard askHeld else { return }
                askHeld = false
                if available, tab == .ask { submit(.ask) }
            }
            .onChange(of: askText) { _, _ in askHeld = false }
    }

    /// A sideways swipe on open space turns to the next tab in bar D's row,
    /// the two pages side by side under the finger; under Reduce Motion the
    /// tab changes as it lifts.
    private var tabPan: TabPan {
        TabPan(allows: { swipeTarget($0) != nil },
               onBegin: { dir in
            swipe.finish()
            guard let from = barSelection, let to = swipeTarget(dir) else { return }
            swipeTo = TabSwipe.Pair(from: from, to: to, dir: dir)
            guard !reduceMotion, let swipeTo else { return }
            built.insert(to)
            swipe.begin(swipeTo)
        }, onChange: { swipe.follow($0) }, onEnd: endSwipe)
    }

    /// The tab a swipe goes to, or nil where there is none to go to.
    private func swipeTarget(_ dir: Int) -> AppTab? {
        guard let from = barSelection, !fieldFocused, !planner.tourDue, planner.drawer != .strip,
              drag.phase == "idle", tab != .today || todayPath.isEmpty else { return nil }
        return neighbourTab(from, dir: dir, in: tabs)
    }

    private func endSwipe(_ end: (x: CGFloat, speed: CGFloat)?) {
        guard let pair = swipeTo else { return }
        swipeTo = nil
        let toward = -Double(pair.dir)
        let landed = end.map {
            tabSwipeCommits(along: Double($0.x) * toward, speed: Double($0.speed) / 1000 * toward,
                            width: Double(screenWidth))
        } ?? false
        swipe.settle(landed: landed, width: screenWidth)
        guard landed else { return }
        withAnimation(reduceMotion ? nil : .spring(response: 0.38, dampingFraction: 0.72)) { selectTab(pair.to) }
    }

    /// Every tab built so far, the current one on top. The bar's height is
    /// added to the bottom safe area, so lists end above it and scroll under
    /// it, blurring through the tray.
    private var pages: some View {
        ZStack {
            ForEach(pageTabs) { page in
                if built.contains(page) {
                    let current = page == tab
                    // (Calm Today) Organize slides in over the tab it was
                    // opened from, as a pushed page does, and back out; that
                    // tab stays drawn under it. Reduce Motion: it appears in
                    // place.
                    let beneath = tab == .organize && page == organizeOpener
                    let pushed = page == .organize
                    content(page)
                        .opacity(current || beneath || swipe.includes(page) || (pushed && !reduceMotion) ? 1 : 0)
                        .modifier(TabSwipeOffset(swipe: swipe, tab: page, width: screenWidth))
                        .offset(x: pushed && !current && !reduceMotion ? screenWidth : 0)
                        .allowsHitTesting(current)
                        .accessibilityHidden(!current)
                        .zIndex(current ? (pushed ? 3 : 1) : (pushed ? 2 : 0))
                }
            }
            // The Braindump tab: its page over Today (a strip above the bar
            // while a row is dragged onto the day).
            if showsDrawer || swipe.includes(.braindump) {
                BraindumpDrawerView()
                    .modifier(TabSwipeOffset(swipe: swipe, tab: .braindump, width: screenWidth))
                    .transition(.opacity)
                    .allowsHitTesting(showsDrawer)
                    .zIndex(1.5)
            }
            if fieldFocused {
                // A tap above the field stops typing; what's typed stays.
                Color.clear
                    .contentShape(Rectangle())
                    .onTapGesture { fieldFocused = false }
                    .accessibilityHidden(true)
                    .zIndex(2)
            }
        }
        .safeAreaPadding(.bottom, itemPageOnTop ? 0
                         : max(0, ShellMetrics.footHeight(hasField: fieldMode != nil) + 6 - safeBottom))
        // While the bar's field is typed in, the pages stay put under the
        // keyboard; a field on a page (a routine's notes, a rename) still
        // gets the keyboard avoidance the system tab view gave it.
        .ignoresSafeArea(barKeyboard ? .keyboard : [], edges: .bottom)
    }

    @ViewBuilder
    private func content(_ page: AppTab) -> some View {
        switch page {
        case .today: TodayView(path: $todayPath)
        case .ask: AskView(thread: ask).environment(\.pageShowing, tab == .ask)
        case .organize: OrganizeView(path: $organizePath, resetSignal: organizeReset, onBack: closeOrganize)
        case .braindump: EmptyView()
        }
    }

    /// A peek's Delete confirm, up while the planner holds one.
    private var deleteAsking: Binding<Bool> {
        Binding(get: { planner.deleteAsk != nil }, set: { if !$0 { planner.deleteAsk = nil } })
    }

    /// (Phase 6) May a hint show above the field? On Today's own screen, with
    /// nothing over it and the keyboard down.
    private var showsHint: Bool {
        tab == .today && todayPath.isEmpty && planner.drawer == .closed && !fieldFocused
            && planner.activeSheet == nil && !planner.tourDue && planner.moveUndo == nil
            && planner.notKept == nil && planner.banner == nil
    }

    /// (R2-1) May the Undo toast show above the field? On Today's own
    /// screen, where the swipes are; a hint waits while it is up.
    private var showsMoveUndo: Bool {
        tab == .today && todayPath.isEmpty && !planner.tourDue
    }

    /// (Phase 6) The hint due now (`PhoneHint.due`), on today only, never
    /// while one shows or anything covers Today.
    private var hintCandidate: PhoneHint? {
        guard showsHint, planner.hasLoaded, planner.isOnToday else { return nil }
        // Rows sort with a swipe on Day's List and on Buckets.
        let swipes = todayLayout != .schedule && todayLayout.effectiveScope(todayScope) == .day
        return planner.dueHint(planner.hintScene(swipes: swipes))
    }

    /// (Phase 6) The tour's Start, Skip or Set up AI: it is over on the
    /// account, and the app is on today's Today with nothing over it. Set up
    /// AI opens the web's Settings > AI, where a model is connected.
    private func finishTour(setUpAI: Bool) {
        planner.endTour()
        tab = .today
        todayPath = []
        if planner.activeSheet == .settings { planner.activeSheet = nil }
        planner.drawer = .closed
        planner.goToToday()
        if setUpAI, let url = AppConfig.endpoint("/settings/ai", origin: AppConfig.apiOrigin) {
            openURL(url)
        }
    }

    /// Is Braindump up? On Today's own screen, while the drawer isn't closed.
    private var showsDrawer: Bool { tab == .today && todayPath.isEmpty && planner.drawer != .closed }

    /// The field (when this tab has one) over the tabs, 16pt in from the
    /// screen's sides and 22pt up from its bottom edge; while typing, just
    /// the field, 8pt over the keyboard (K1: the tabs fold away as it
    /// rises). Once something is typed on Today or Braindump, what matches
    /// shows above the field (P1).
    private var bar: some View {
        VStack(spacing: ShellMetrics.fieldToTabs) {
            // (R3) Pictures waiting for the next question.
            if fieldMode == .ask, !ask.attachments.isEmpty {
                AskAttachmentStrip(pictures: ask.attachments) { id in
                    withAnimation(reduceMotion ? nil : .snappy(duration: 0.2)) { ask.removeAttachment(id) }
                }
                .transition(.opacity)
            }
            plusMenu
            if fieldMode == .capture, !addDetails.isEmpty || !addFiles.isEmpty {
                AddDetailsStrip(details: $addDetails, files: $addFiles, timeFormat: planner.settings.timeFormat)
                    .transition(.opacity)
            }
            if fieldMode == .capture, fieldFocused, !plusOpen,
               !captureText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                FieldMatches(query: captureText, toToday: capturesToToday, dayWord: captureDayWord,
                             onOpen: { id in
                                 fieldFocused = false
                                 captureText = ""
                                 planner.open(id, day: .today)
                             },
                             onAddOther: addToOtherTab)
                    .transition(.opacity)
            }
            askChips
            askWaitLine
            if let fieldMode {
                // No gap: the notice is tucked behind the field's top edge.
                VStack(spacing: 0) {
                    notices
                    ShellField(mode: fieldMode, text: fieldText(fieldMode),
                               focused: $fieldFocused, onLeftKey: { leftKey(fieldMode) },
                               onSubmit: { submit(fieldMode) },
                               streaming: fieldMode == .ask && ask.isStreaming,
                               onStop: { ask.stop() },
                               attachEnabled: fieldMode == .ask && !ask.isStreaming && askWait == nil,
                               toToday: capturesToToday,
                               dayWord: captureDayWord,
                               onFlipDest: { destFlipped.toggle() },
                               answerer: planner.answererName,
                               plusOpen: plusOpen,
                               finding: fieldMode == .ask ? askWait?.hint : nil,
                               held: fieldMode == .ask && askHeld)
                        .task(id: fieldFocused) { await settleDest() }
                }
            }
            if !fieldFocused {
                ShellTabs(tabs: tabs, selection: barSelection, onSelect: { swipe.finish(); selectTab($0) },
                          onReselect: reselect)
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .bottom)))
            }
        }
        .padding(.horizontal, ShellMetrics.bottomRowInset)
        .padding(.bottom, fieldFocused ? ShellMetrics.fieldAboveKeyboard : ShellMetrics.tabsBottom)
        // Only the bar's own field rides on the keyboard. A keyboard raised
        // by a field on a page covers the bar, as it covered the system tab
        // bar, rather than lifting the field and tabs over that page's field.
        .ignoresSafeArea(fieldFocused ? .container : [.container, .keyboard], edges: .bottom)
        // (2026-12-27) The + menu's Photo or file, held for the next add. On
        // the bar rather than the body, whose chain is already at the
        // type-checker's limit.
        .filePickers($addSource, maxCount: ItemFileLimits.perItem - addFiles.count) { picked in
            addFiles = Array((addFiles + picked).prefix(ItemFileLimits.perItem))
        }
    }

    /// What the app has to say for a moment, tucked behind the field's top
    /// edge, one at a time (`TuckedNotice`): the banner first (a write that
    /// didn't save), then an Undo, then a change that gave way to another
    /// device, then a hint. One that is covered waits, its time not running.
    private var notices: some View {
        ZStack(alignment: .bottom) {
            notice
        }
        .frame(maxWidth: .infinity)
        .clippedBehindTheField()
        .padding(.horizontal, 16)
        .animation(reduceMotion ? nil : .timingCurve(0.2, 0.8, 0.2, 1, duration: 0.42),
                   value: [planner.banner?.id, planner.moveUndo?.id, ask.cardUndo?.id, planner.notKept?.id])
    }

    /// A move alone: a fade would fade the lime line with it.
    private var slide: AnyTransition { reduceMotion ? .identity : .move(edge: .bottom) }

    @ViewBuilder private var notice: some View {
        if let banner = planner.banner, !planner.tourDue, !planner.isShowingItemSheet {
            // Its five seconds are the planner's (`SamplePlanner.show`), which
            // also has VoiceOver say it.
            TuckedNotice(symbol: banner.isError ? "exclamationmark.circle" : "checkmark", text: banner.text,
                         tone: banner.isError ? .bad : .done, wraps: true, showForVoiceOver: nil, speaks: false,
                         onHold: { planner.heldBanner = $0 ? banner.id : nil },
                         onDismiss: { leave { planner.dismissBanner(banner.id) } })
                .id(banner.id)
                .transition(slide)
        } else if let toast = planner.moveUndo, showsMoveUndo {
            // (R2-1) The Undo after a sorting swipe.
            TuckedNotice(symbol: toast.line.hasPrefix("Skipped") ? "forward.end" : "arrow.right", text: toast.line,
                         action: MoveUndoCopy.undo,
                         onAction: { leave { planner.undoMove(toast) } },
                         onDismiss: { leave { planner.dismissMoveUndo(toast.id) } })
                .id(toast.id)
                .transition(slide)
        } else if let toast = ask.cardUndo, tab == .ask {
            // (R3) The Undo after a card's Do it, on Ask.
            TuckedNotice(symbol: "checkmark", text: toast.line, tone: .done, action: MoveUndoCopy.undo,
                         onAction: { leave { ask.undoCard(toast, planner: planner) } },
                         onDismiss: { leave { ask.dismissCardUndo(toast.id) } })
                .id(toast.id)
                .transition(slide)
        } else if let toast = planner.notKept, !planner.tourDue {
            // What waited offline and gave way to another device, on any tab.
            TuckedNotice(symbol: "exclamationmark.circle", text: toast.line, tone: .bad, wraps: true,
                         action: toast.canUseMine ? NotKeptCopy.useMine : nil, showFor: .seconds(30),
                         isSeen: scenePhase == .active && planner.activeSheet == nil,
                         onAction: { leave { planner.useMine(toast) } },
                         onDismiss: { leave { planner.dismissNotKept(toast.id) } })
                .id(toast.id)
                .transition(slide)
        } else if let shownHint, showsHint {
            TuckedNotice(symbol: "lightbulb", text: shownHint.text, wraps: true, action: PhoneHint.dismissWord,
                         showFor: .seconds(6), showForVoiceOver: nil,
                         onAction: { leave { self.shownHint = nil } },
                         onDismiss: { leave { self.shownHint = nil } })
                .id(shownHint)
                .transition(slide)
        }
    }

    private func leave(_ change: () -> Void) {
        withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy(duration: 0.3), change)
    }

    /// The + menu over the field's left end, while it is open.
    @ViewBuilder private var plusMenu: some View {
        if plusOpen, let fieldMode {
            switch fieldMode {
            case .capture:
                CapturePlusMenu(details: $addDetails, dated: capturesToToday,
                                projects: ItemSheetModel.projectChoices(planner.projectRecords),
                                timeFormat: planner.settings.timeFormat,
                                files: planner.files.offers && addFiles.count < ItemFileLimits.perItem,
                                onFiles: { source in
                                    closePlus()
                                    fieldFocused = false
                                    addSource = source
                                },
                                onClose: closePlus)
            case .ask:
                AskPlusMenu(pictures: canAttach, camera: CameraPicker.isAvailable,
                            items: planner.items,
                            projects: ItemSheetModel.projectChoices(planner.projectRecords),
                            onLibrary: {
                                closePlus()
                                fieldFocused = false
                                photosOpen = true
                            },
                            onCamera: {
                                closePlus()
                                fieldFocused = false
                                cameraOpen = true
                            },
                            onItem: { title in
                                closePlus()
                                let lead = askText.isEmpty || askText.last?.isWhitespace == true ? askText : askText + " "
                                askText = lead + "@" + title + " "
                                fieldFocused = true
                            },
                            onProject: { project in
                                closePlus()
                                let members = projectAskMembers(planner.items, projectId: project.id, name: project.name)
                                askText = projectAskText(name: project.name, members: members) + askText
                                fieldFocused = true
                            })
            }
        }
    }

    private func closePlus() {
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.22)) { plusOpen = false }
    }

    /// Over Ask's field on a blank chat: two things to say (web Ask home's
    /// chips). None until something answers, and none about one item.
    @ViewBuilder private var askChips: some View {
        if fieldMode == .ask, askWait == nil, planner.chatAvailable, !plusOpen,
           ask.isEmpty, ask.focusTitle == nil, !ask.opening, ask.openError == nil,
           // Gone at the first letter, back when the keyboard is.
           askText.isEmpty || !fieldFocused {
            AskOpenerChips { opener in
                fieldFocused = false
                ask.send(opener.prompt, planner: planner)
            }
            .transition(.opacity)
        }
    }

    /// Over Ask's field: no answer, or an early question being held.
    @ViewBuilder private var askWaitLine: some View {
        if fieldMode == .ask, askWait == .failed {
            AskWaitFailedLine(onRetry: retryAsk)
                .transition(.opacity)
        } else if fieldMode == .ask, askHeld {
            Text(AskWait.heldLine)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 8)
                .transition(.opacity)
        }
    }

    /// A tap (or a scrub ending) on a tab in bar D's row. Braindump is a page
    /// over Today; Today puts it away.
    private func selectTab(_ next: AppTab) {
        switch next {
        case .braindump:
            todayPath = []
            braindumpReturn = false
            if tab != .today { tab = .today }
            planner.drawer = .open
        case .today:
            braindumpReturn = false
            planner.drawer = .closed
            if tab != .today { tab = .today }
        case .ask, .organize:
            planner.drawer = .closed
            tab = next
        }
    }

    /// The other tab's action under the field's matches: "Add to Braindump"
    /// on Today, "Add to Today" on Braindump; the field clears and keeps
    /// the caret.
    private func addToOtherTab() {
        let trimmed = captureText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if capturesToToday {
            _ = planner.capture(trimmed)
        } else {
            planner.captureToToday(trimmed, on: planner.selectedDay)
        }
        captureText = ""
        fieldFocused = true
    }

    /// (2026-12-26) + opens its menu over the field, and closes it again
    /// (it is a × meanwhile). The caret stays where it is.
    private func leftKey(_ mode: ShellField.Mode) {
        if mode == .ask, ask.isStreaming { return }
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.22)) { plusOpen.toggle() }
    }

    /// (R3) May a picture go with the next question? A model is shown
    /// pictures; OpenClaw's transports carry words. At most three.
    private var canAttach: Bool {
        planner.aiTarget != .openclaw && ask.canAttachMore && !ask.isStreaming
    }

    /// Return or ↵: add to the tab's own list (today on Today, the
    /// braindump on Braindump and Organize), clear and keep typing.
    private func submit(_ mode: ShellField.Mode) {
        switch mode {
        case .capture:
            let trimmed = captureText.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                // (P2) What the + menu set rides this add, then clears.
                let id = planner.capture(trimmed, toToday: capturesToToday, onDay: planner.selectedDay,
                                         details: addDetails)
                if let id, !addFiles.isEmpty { planner.files.add(id, addFiles) }
                addDetails = .none
                addFiles = []
                if plusOpen { closePlus() }
            }
            captureText = ""
            fieldFocused = true
        case .ask:
            // (R2-4) Sent to POST /api/chat; the reply streams onto Ask's
            // thread. One at a time: while one is coming the key is Stop.
            let trimmed = askText.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, !ask.isStreaming else { return }
            // Still finding your AI: held in the field, sent when it answers.
            if planner.chatPending { askHeld = true }
            guard planner.chatAvailable else { return }
            ask.send(trimmed, planner: planner)
            askText = ""
            fieldFocused = false
        }
    }

    /// The chip's swap ends with this opening of the field. Return drops the
    /// caret for a moment before `submit` puts it back, so the end waits that
    /// moment out.
    private func settleDest() async {
        guard !fieldFocused, destFlipped else { return }
        try? await Task.sleep(for: .milliseconds(250))
        if !Task.isCancelled { destFlipped = false }
    }

    private func openSettings() {
        fieldFocused = false
        planner.activeSheet = .settings
    }

    /// Today's top-left key: Organize slides in over Today.
    private func openOrganizePage() {
        fieldFocused = false
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { tab = .organize }
    }

    /// (Calm Today) Organize's back key and edge swipe: back to the tab it
    /// was opened from, sliding out as a page pops.
    private func closeOrganize() {
        let back = pageTabs.contains(organizeOpener) && organizeOpener != .organize ? organizeOpener : .today
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { tab = back }
    }

    private func reselect(_ page: AppTab) {
        switch page {
        case .organize: organizeReset += 1
        case .today: todayPath = []
        case .ask, .braindump: break
        }
    }

    /// `NSCalendarDayChanged` fires at the DEVICE's midnight, but the user's
    /// day turns at their stored zone's, which can be any hour here. A check
    /// a minute covers it: `refreshToday` does nothing until the day changes.
    /// Ends when the view goes or the planner changes (the task is cancelled
    /// and the sleep throws).
    private func keepTodayCurrent() async {
        while (try? await Task.sleep(for: .seconds(60))) != nil {
            planner.refreshToday()
        }
    }
}

/// A `PlannerSheet`'s content, for whichever host presents it.
struct PlannerSheetContent: View {
    var sheet: PlannerSheet

    var body: some View {
        switch sheet {
        case .datePicker:
            DatePickerSheet()
        case .item(let id, let day):
            ItemSheet(id: id, day: day)
        case .ghost(let id):
            GhostSheet(id: id)
        case .pickDay(let id, let from):
            PickDaySheet(id: id, from: from)
        case .leftovers:
            LeftoversSheet()
        case .settings:
            SettingsPage()
        }
    }
}
