import Combine
import SwiftUI

/// The phone shell (mobile overhaul phase 1): Today, Ask, Organize and Search
/// under bar D, a slim field floating over label-less icon tabs, with the
/// frosted tray and the sunrise behind them (ShellBackdrop). The field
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
struct RootView: View {
    @Environment(SamplePlanner.self) private var planner
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var tab: AppTab = .today
    /// The tabs built so far.
    @State private var built: Set<AppTab> = [.today]
    /// Bumped by a tap on the current Organize tab: back to its list.
    @State private var organizeReset = 0
    @State private var captureText = ""
    @State private var searchText = ""
    @State private var askText = ""
    /// The last question asked on Ask (it can't be sent from the phone yet).
    @State private var asked: String? = nil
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
    /// The drag state the drawer (the source) and the day (the targets) share.
    @State private var drag = ScheduleDrag()

    /// Ask only while the planner says chat is available (false until it
    /// knows): with nothing to answer, three tabs.
    private var tabs: [AppTab] { AppTab.shown(chatAvailable: planner.chatAvailable) }

    private var fieldMode: ShellField.Mode? {
        switch tab {
        case .today, .organize: .capture
        case .search: .search
        case .ask: .ask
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
                if !fieldFocused {
                    ShellBackdrop()
                        .transition(.opacity)
                }
                bar
            }
            .accessibilityHidden(settingsOpen)
            if settingsOpen {
                SettingsPage(onClose: closeSettings)
                    .transition(reduceMotion ? .opacity : .move(edge: .trailing))
                    .zIndex(10)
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
        }
        .environment(\.shellSafeTop, safeTop)
        .environment(drag)
        .animation(.snappy(duration: 0.25), value: fieldFocused)
        .onChange(of: fieldFocused) { _, focused in
            if focused { barKeyboard = true }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in
            if !fieldFocused { barKeyboard = false }
        }
        .onChange(of: tab) { _, newTab in
            built.insert(newTab)
            fieldFocused = false
        }
        // Chat went away (a model disconnected on the web): Ask goes with it.
        .onChange(of: planner.chatAvailable) { _, available in
            if !available && tab == .ask { tab = .today }
        }
        // A routine fold's peek ▸ Open: Organize shows the page.
        .onChange(of: planner.organizeRequest) { _, request in
            if request != nil { tab = .organize }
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
                    content(page)
                        .opacity(current ? 1 : 0)
                        .allowsHitTesting(current)
                        .accessibilityHidden(!current)
                        .zIndex(current ? 1 : 0)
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
        .safeAreaPadding(.bottom, max(0, ShellMetrics.footHeight(hasField: fieldMode != nil) + 6 - safeBottom))
        // While the bar's field is typed in, the pages stay put under the
        // keyboard; a field on a page (a routine's notes, a rename) still
        // gets the keyboard avoidance the system tab view gave it.
        .ignoresSafeArea(barKeyboard ? .keyboard : [], edges: .bottom)
    }

    @ViewBuilder
    private func content(_ page: AppTab) -> some View {
        switch page {
        case .today: TodayView()
        case .ask: AskView(asked: asked)
        case .organize: OrganizeView(resetSignal: organizeReset)
        case .search: SearchView(query: searchText, onAdded: { searchText = "" })
        }
    }

    /// A peek's Delete confirm, up while the planner holds one.
    private var deleteAsking: Binding<Bool> {
        Binding(get: { planner.deleteAsk != nil }, set: { if !$0 { planner.deleteAsk = nil } })
    }

    /// Is the braindump drawer drawn? On Today only, while it isn't closed.
    private var showsDrawer: Bool { tab == .today && planner.drawer != .closed }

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
            if showsDrawer {
                BraindumpDrawerView(height: drawerHeight)
                    .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            }
            if let fieldMode {
                ShellField(mode: fieldMode, text: fieldText(fieldMode),
                           focused: $fieldFocused, onLeftKey: { leftKey(fieldMode) },
                           onSubmit: { submit(fieldMode) })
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
                ShellTabs(tabs: tabs, selection: $tab, onReselect: reselect)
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
            break
        }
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
            // Nothing is sent from the phone yet: Ask shows the question and
            // copies it for the web (AskView).
            let trimmed = askText.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return }
            asked = trimmed
            UIPasteboard.general.string = trimmed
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

    private func reselect(_ page: AppTab) {
        switch page {
        case .organize: organizeReset += 1
        case .search: fieldFocused = true
        case .today, .ask: break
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
        }
    }
}
