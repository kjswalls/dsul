import Combine
import DsulCore
import PhotosUI
import SwiftUI

/// The phone shell (mobile overhaul phase 1): Today, Ask, Organize and Search
/// under bar D, a slim field floating over label-less icon tabs, with the
/// frosted tray behind them (ShellBackdrop); Today scrolled down folds the
/// field away into a + key in the tab row (slim tab bar). The field
/// captures on Today and Organize (what's typed goes to the braindump), is
/// the query on Search, and asks on Ask. Ask shows only while the planner
/// says chat is available (phase 5); otherwise three tabs, centered. The
/// avatar opens the Settings page over all of it. While it is being typed in, the tabs step aside and the field
/// rides on the keyboard; a tap on the screen above stops typing.
///
/// Each tab is built the first time it shows and then kept, hidden, as the
/// system tab view kept them; a tap on the current tab takes it back to its
/// start (Organize pops to its list).
///
/// On Today, the braindump drawer (mobile overhaul phase 3) sits in the bar's
/// stack just above the field, so the field stays live under it and it rides
/// up with the keyboard; its rows drag onto the day through the app's one
/// `ScheduleDrag`, made here.
///
/// The capture, date, item, leftover, pick-a-day and Delete account sheets
/// are one `PlannerSheet` on the planner, which RootView presents, over the
/// drawer too. A peek's Delete asks its confirm here.
///
/// (Mobile overhaul phase 4) Items and containers open as full pages, pushed
/// on the stack of the tab on screen (Today's, Organize's and, since phase 5,
/// Search's paths live here, so a page from anywhere lands on the right one:
/// `SamplePlanner.pageRequest`). Ask still opens an item's sheet.
/// An item's page has its own foot keys, so bar D and its tray step aside
/// while one is on top; a container's page keeps the bar (mock #d-r18, P1).
///
/// (Mobile overhaul phase 6) A new account first meets the F2 tour over all
/// of it (`FirstRunTour`, while `SamplePlanner.tourDue`), which ends on the
/// empty Today. After it, the one-time hints show one at a time above the
/// field on Today, each the first time it applies (`HintPill`).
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
    /// (Phase 5) Search's: a result opens as a page, as on Today.
    @State private var searchPath: [OrganizeRoute] = []
    @State private var captureText = ""
    @State private var searchText = ""
    @State private var askText = ""
    /// (R2-4) Ask's thread: kept across tab switches, new for a new planner.
    @State private var ask = AskThread()
    /// (R3) Ask's + : the photo picker, the camera, and the choice between.
    @State private var photosOpen = false
    @State private var photoPicks: [PhotosPickerItem] = []
    @State private var cameraOpen = false
    @State private var attachChoice = false
    /// The Settings page, over everything but the planner's sheets.
    @State private var settingsOpen = false
    @FocusState private var fieldFocused: Bool
    /// The keyboard up is the bar's: set as its field takes focus, cleared
    /// once the keyboard has gone, so the pages don't jump while it slides
    /// down.
    @State private var barKeyboard = false
    @State private var safeTop: CGFloat = 0
    @State private var safeBottom: CGFloat = 0
    @State private var screenHeight: CGFloat = 800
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

    /// Ask only while the planner says chat is available (false until it
    /// knows): with nothing to answer, three tabs.
    private var tabs: [AppTab] { AppTab.shown(chatAvailable: planner.chatAvailable) }

    /// (Phase 4) An item's page is on top of the tab on screen: its foot
    /// keys take the bar's place.
    private var itemPageOnTop: Bool {
        let top: OrganizeRoute?
        switch tab {
        case .today: top = todayPath.last
        case .organize: top = organizePath.last
        case .search: top = searchPath.last
        case .ask: top = nil
        }
        if case .item? = top { return true }
        return false
    }

    /// Does the tab push pages? Today, Organize and Search (phase 5); Ask
    /// still opens an item's sheet.
    private static func hostsPages(_ tab: AppTab) -> Bool {
        tab == .today || tab == .organize || tab == .search
    }

    private var fieldMode: ShellField.Mode? {
        if itemPageOnTop { return nil }
        switch tab {
        case .today, .organize: return .capture
        case .search: return .search
        case .ask: return .ask
        }
    }

    private func fieldText(_ mode: ShellField.Mode) -> Binding<String> {
        switch mode {
        case .capture: $captureText
        case .search: $searchText
        case .ask: $askText
        }
    }

    var body: some View {
        @Bindable var planner = planner
        ZStack(alignment: .bottom) {
            Group {
                pages
                if !fieldFocused && !itemPageOnTop {
                    ShellBackdrop(folded: barFoldShown)
                        .transition(.opacity)
                }
                if !itemPageOnTop {
                    bar
                        .transition(.opacity)
                }
            }
            .accessibilityHidden(settingsOpen || planner.tourDue)
            if settingsOpen {
                SettingsPage(onClose: closeSettings)
                    .transition(reduceMotion ? .opacity : .move(edge: .trailing))
                    .zIndex(10)
                    .accessibilityHidden(planner.tourDue)
            }
            if planner.tourDue {
                FirstRunTour(onFinish: finishTour)
                    .transition(.opacity)
                    .zIndex(20)
            }
        }
        .environment(\.openSettings, openSettingsPage)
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
                    proxy.size.height + proxy.safeAreaInsets.top + proxy.safeAreaInsets.bottom
                } action: { height in
                    screenHeight = height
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
            // Left empty, Today's field tucks back behind the + key.
            if !focused, captureText.isEmpty, !planner.barFolded {
                withAnimation(reduceMotion ? nil : .snappy(duration: 0.32)) { planner.barFolded = true }
            }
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
            // Each arrival on Today finds the field tucked away.
            if oldTab != newTab { planner.barFolded = true }
            if newTab == .organize && oldTab != .organize { organizeOpener = oldTab }
            shownHint = nil
            // An Undo is for the screen the move was made on.
            planner.moveUndo = nil
            ask.cardUndo = nil
            built.insert(newTab)
            fieldFocused = false
            planner.pagesHosted = Self.hostsPages(newTab)
        }
        // Chat went away (a model disconnected on the web): Ask goes with it.
        .onChange(of: planner.chatAvailable) { _, available in
            if !available {
                ask.stop()
                if tab == .ask { tab = .today }
            }
        }
        // (R2-4) Another account, or the sample: a thread of its own.
        .onChange(of: ObjectIdentifier(planner)) { _, _ in
            ask.stop()
            ask = AskThread()
        }
        // (R2-4) An item page's "Ask about this": Ask, about that item.
        .onChange(of: planner.askRequest) { _, request in
            guard let request else { return }
            planner.askRequest = nil
            guard planner.chatAvailable, let item = planner.item(request) else { return }
            ask.focus(on: item.id, title: item.title, api: planner.chatAPI)
            tab = .ask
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
                withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { planner.drawer = .closed }
            }
            switch tab {
            case .today: todayPath.append(request)
            case .organize: organizePath.append(request)
            case .search: searchPath.append(request)
            case .ask:
                // Not a page host: an item opens its sheet, as before.
                if case .item(let id, let day) = request { planner.activeSheet = .item(id, day: day) }
            }
        }
        // (R3) Ask's pictures: picked or taken, shrunk and encoded here, and
        // waiting above the field for the next question.
        .photosPicker(isPresented: $photosOpen, selection: $photoPicks,
                      maxSelectionCount: max(1, ChatImageLimits.count - ask.attachments.count),
                      matching: .images)
        .onChange(of: photoPicks) { _, picks in
            guard !picks.isEmpty else { return }
            photoPicks = []
            let thread = ask
            Task {
                for jpeg in await AskPictureEncoder.load(picks) { thread.attach(jpeg) }
            }
        }
        .fullScreenCover(isPresented: $cameraOpen) {
            CameraPicker { image in
                if let jpeg = AskPictureEncoder.jpeg(from: image) { ask.attach(jpeg) }
            }
            .ignoresSafeArea()
        }
        .confirmationDialog("Add a picture", isPresented: $attachChoice, titleVisibility: .hidden) {
            Button("Choose from photos") { photosOpen = true }
            Button("Take a photo") { cameraOpen = true }
            Button("Cancel", role: .cancel) {}
        }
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

    /// Every tab built so far, the current one on top. The bar's height is
    /// added to the bottom safe area, so lists end above it and scroll under
    /// it, blurring through the tray.
    private var pages: some View {
        ZStack {
            ForEach(tabs) { page in
                if built.contains(page) {
                    let current = page == tab
                    // (Calm Today) Organize slides in over the tab it was
                    // opened from, as a pushed page does, and back out; that
                    // tab stays drawn under it. Reduce Motion: it appears in
                    // place.
                    let beneath = tab == .organize && page == organizeOpener
                    let pushed = page == .organize
                    content(page)
                        .opacity(current || beneath || (pushed && !reduceMotion) ? 1 : 0)
                        .offset(x: pushed && !current && !reduceMotion ? screenWidth : 0)
                        .allowsHitTesting(current)
                        .accessibilityHidden(!current)
                        .zIndex(current ? (pushed ? 3 : 1) : (pushed ? 2 : 0))
                }
            }
            if fieldFocused && tab != .search {
                // A tap above the field stops typing; what's typed stays.
                // Search keeps its results tappable, and a scroll there puts
                // the keyboard away instead.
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
        case .ask: AskView(thread: ask)
        case .organize: OrganizeView(path: $organizePath, resetSignal: organizeReset, onBack: closeOrganize)
        case .search: SearchView(path: $searchPath, query: searchText, onAdded: { searchText = "" })
        }
    }

    /// A peek's Delete confirm, up while the planner holds one.
    private var deleteAsking: Binding<Bool> {
        Binding(get: { planner.deleteAsk != nil }, set: { if !$0 { planner.deleteAsk = nil } })
    }

    /// (Phase 6) May a hint show above the field? On Today's own screen, with
    /// nothing over it and the keyboard down.
    private var showsHint: Bool {
        tab == .today && todayPath.isEmpty && planner.drawer == .closed && !fieldFocused && !settingsOpen
            && planner.activeSheet == nil && !planner.tourDue && planner.moveUndo == nil
    }

    /// (R2-1) May the Undo toast show above the field? On Today's own
    /// screen, where the swipes are; a hint waits while it is up.
    private var showsMoveUndo: Bool {
        tab == .today && todayPath.isEmpty && !settingsOpen && !planner.tourDue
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
        settingsOpen = false
        planner.drawer = .closed
        planner.goToToday()
        if setUpAI, let url = AppConfig.endpoint("/settings/ai", origin: AppConfig.apiOrigin) {
            openURL(url)
        }
    }

    /// Is the braindump drawer drawn? On Today only, while it isn't closed.
    private var showsDrawer: Bool { tab == .today && todayPath.isEmpty && planner.drawer != .closed }

    /// The open drawer's height above the field: the panel, field and tabs
    /// take about half the screen; less while the keyboard is up, so the
    /// title and a few rows still show above it.
    private var drawerHeight: CGFloat {
        let open = screenHeight * 0.5 - ShellMetrics.footHeight(hasField: true)
        let typing = screenHeight * 0.26
        return max(160, fieldFocused ? min(open, typing) : open)
    }

    /// The field (when this tab has one) over the tabs, 16pt in from the
    /// screen's sides and 22pt up from its bottom edge; while typing, just
    /// the field, 8pt over the keyboard. On Today the braindump drawer sits
    /// above the field.
    private var bar: some View {
        VStack(spacing: ShellMetrics.fieldToTabs) {
            // (R2-1) The Undo after a sorting swipe, one at a time.
            if let toast = planner.moveUndo, showsMoveUndo {
                MoveUndoToastView(toast: toast, onUndo: {
                    withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy(duration: 0.3)) {
                        planner.undoMove(toast)
                    }
                }, onDismiss: {
                    withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy(duration: 0.3)) {
                        planner.dismissMoveUndo(toast.id)
                    }
                })
                .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            }
            // (R3) The Undo after a card's Do it, on Ask: the same pill.
            if let toast = ask.cardUndo, tab == .ask, !settingsOpen {
                MoveUndoToastView(id: toast.id, line: toast.line, onUndo: {
                    withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy(duration: 0.3)) {
                        ask.undoCard(toast, planner: planner)
                    }
                }, onDismiss: {
                    withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy(duration: 0.3)) {
                        ask.dismissCardUndo(toast.id)
                    }
                })
                .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            }
            // (R3) Pictures waiting for the next question.
            if fieldMode == .ask, !ask.attachments.isEmpty {
                AskAttachmentStrip(pictures: ask.attachments) { id in
                    withAnimation(reduceMotion ? nil : .snappy(duration: 0.2)) { ask.removeAttachment(id) }
                }
                .transition(.opacity)
            }
            if let shownHint, showsHint {
                HintPill(hint: shownHint) {
                    withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy(duration: 0.3)) {
                        self.shownHint = nil
                    }
                }
                .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            }
            if showsDrawer {
                BraindumpDrawerView(height: drawerHeight)
                    .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            }
            if let fieldMode, !barFoldShown {
                ShellField(mode: fieldMode, text: fieldText(fieldMode),
                           focused: $fieldFocused, onLeftKey: { leftKey(fieldMode) },
                           onSubmit: { submit(fieldMode) },
                           streaming: fieldMode == .ask && ask.isStreaming,
                           onStop: { ask.stop() },
                           attachEnabled: fieldMode == .ask && canAttach)
                    // A pull up on Today's field opens the drawer; typing
                    // goes on under it.
                    .simultaneousGesture(DragGesture(minimumDistance: 14).onEnded { value in
                        let dy = value.translation.height
                        guard tab == .today, planner.drawer != .open, dy < -30,
                              abs(dy) > abs(value.translation.width) else { return }
                        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { planner.drawer = .open }
                    })
            }
            if !fieldFocused {
                ShellTabs(tabs: tabs, selection: $tab, onReselect: reselect,
                          onAdd: addKey, addLit: !barFoldShown)
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .bottom)))
            }
        }
        .padding(.horizontal, ShellMetrics.bottomRowInset)
        .padding(.bottom, fieldFocused ? ShellMetrics.fieldAboveKeyboard : ShellMetrics.tabsBottom)
        // Only the bar's own field rides on the keyboard. A keyboard raised
        // by a field on a page covers the bar, as it covered the system tab
        // bar, rather than lifting the field and tabs over that page's field.
        .ignoresSafeArea(fieldFocused ? .container : [.container, .keyboard], edges: .bottom)
    }

    /// Bar D tucked (Kirby 2026-12-20): Today at rest, nothing typed, no
    /// caret, the drawer shut. The field is away and the + key stands in the
    /// tab row, the same at the top of the list as further down.
    private var barFoldShown: Bool {
        planner.barFolded && tab == .today && fieldMode == .capture
            && captureText.isEmpty && !fieldFocused && planner.drawer == .closed
    }

    /// The tab row's + key, on Today's capture bar whether the field is
    /// tucked or open (Kirby 2026-12-20: it stays, filled while open). Tucked,
    /// it opens the field; open and empty, it tucks it again; open with text,
    /// it puts the caret back. Typed out of the bar's body: the inline ternary
    /// there was more than the type checker would take.
    private var addKey: (() -> Void)? {
        guard tab == .today, fieldMode == .capture else { return nil }
        return {
            if barFoldShown {
                openFoldedField()
            } else if captureText.isEmpty, planner.drawer == .closed {
                withAnimation(reduceMotion ? nil : .snappy(duration: 0.32)) { planner.barFolded = true }
            } else {
                fieldFocused = true
            }
        }
    }

    /// The tucked row's + key: the field opens with the caret in it.
    private func openFoldedField() {
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.32)) { planner.barFolded = false }
        // The field joins the bar in this update; the caret goes in on the
        // next turn, once it is there to take it (a FocusState set on a view
        // not yet in the hierarchy is dropped).
        Task { @MainActor in fieldFocused = true }
    }

    /// + opens the capture sheet, today's capture; on Search the magnifier
    /// starts typing.
    private func leftKey(_ mode: ShellField.Mode) {
        switch mode {
        case .capture:
            fieldFocused = false
            planner.activeSheet = .capture
        case .search:
            fieldFocused = true
        case .ask:
            // (R3) A picture for the question: the library, or the camera
            // too when the phone has one.
            guard canAttach else { return }
            fieldFocused = false
            if CameraPicker.isAvailable { attachChoice = true } else { photosOpen = true }
        }
    }

    /// (R3) May a picture go with the next question? A model is shown
    /// pictures; OpenClaw's transports carry words. At most three.
    private var canAttach: Bool {
        planner.aiTarget != .openclaw && ask.canAttachMore && !ask.isStreaming
    }

    /// Return or ↵: capture, clear and keep typing, as the capture sheet
    /// does. On Search it only puts the keyboard away.
    private func submit(_ mode: ShellField.Mode) {
        switch mode {
        case .capture:
            let trimmed = captureText.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { planner.capture(trimmed) }
            captureText = ""
            fieldFocused = true
        case .search:
            fieldFocused = false
        case .ask:
            // (R2-4) Sent to POST /api/chat; the reply streams onto Ask's
            // thread. One at a time: while one is coming the key is Stop.
            let trimmed = askText.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, !ask.isStreaming else { return }
            ask.send(trimmed, planner: planner)
            askText = ""
            fieldFocused = false
        }
    }

    private func openSettingsPage() {
        fieldFocused = false
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { settingsOpen = true }
    }

    private func closeSettings() {
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { settingsOpen = false }
    }

    /// (Calm Today) Organize's back key and edge swipe: back to the tab it
    /// was opened from, sliding out as a page pops.
    private func closeOrganize() {
        let back = tabs.contains(organizeOpener) && organizeOpener != .organize ? organizeOpener : .today
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { tab = back }
    }

    private func reselect(_ page: AppTab) {
        switch page {
        case .organize: organizeReset += 1
        case .today: todayPath = []
        case .search:
            // Back to the results first; on the results, start typing.
            if searchPath.isEmpty { fieldFocused = true } else { searchPath = [] }
        case .ask: break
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
        case .capture:
            CaptureSheet()
        case .datePicker:
            DatePickerSheet()
        case .item(let id, let day):
            ItemSheet(id: id, day: day)
        case .ghost(let id):
            GhostSheet(id: id)
        case .deleteAccount:
            DeleteAccountSheet()
        case .pickDay(let id, let from):
            PickDaySheet(id: id, from: from)
        case .leftovers:
            LeftoversSheet()
        }
    }
}
