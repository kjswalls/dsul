import Combine
import SwiftUI

/// The phone shell (mobile overhaul phase 1): Today, Ask, Organize and Search
/// under bar D, a slim field floating over label-less icon tabs, with the
/// frosted tray and the sunrise behind them (ShellBackdrop). The field
/// captures on Today and Organize (what's typed goes to the braindump), is
/// the query on Search, and is absent on Ask, whose composer will take its
/// place. While it is being typed in, the tabs step aside and the field
/// rides on the keyboard; a tap on the screen above stops typing.
///
/// Each tab is built the first time it shows and then kept, hidden, as the
/// system tab view kept them; a tap on the current tab takes it back to its
/// start (Organize pops to its list).
///
/// The capture, date, item, leftover and Delete account sheets are one `PlannerSheet`
/// on the planner. RootView presents it unless the braindump sheet is up; then
/// the braindump sheet presents it, stacked (ScheduleView), because nothing
/// under a sheet can present another one.
struct RootView: View {
    @Environment(SamplePlanner.self) private var planner
    @Environment(\.scenePhase) private var scenePhase
    @State private var tab: AppTab = .today
    /// The tabs built so far.
    @State private var built: Set<AppTab> = [.today]
    /// Bumped by a tap on the current Organize tab: back to its list.
    @State private var organizeReset = 0
    @State private var captureText = ""
    @State private var searchText = ""
    @FocusState private var fieldFocused: Bool
    @State private var safeTop: CGFloat = 0
    @State private var safeBottom: CGFloat = 0

    /// Not known on the phone yet (see `AppTab.shown`), so Ask shows.
    private var tabs: [AppTab] { AppTab.shown(modelConnected: nil) }

    private var fieldMode: ShellField.Mode? {
        switch tab {
        case .today, .organize: .capture
        case .search: .search
        case .ask: nil
        }
    }

    var body: some View {
        @Bindable var planner = planner
        ZStack(alignment: .bottom) {
            pages
            if !fieldFocused {
                ShellBackdrop()
                    .transition(.opacity)
            }
            bar
        }
        .onGeometryChange(for: EdgeInsets.self) { $0.safeAreaInsets } action: { insets in
            safeTop = insets.top
            // The keyboard's height counts here while it is up; the
            // reserve under the pages is only for the bar at rest.
            if !fieldFocused { safeBottom = insets.bottom }
        }
        .environment(\.shellSafeTop, safeTop)
        .animation(.snappy(duration: 0.25), value: fieldFocused)
        .onChange(of: tab) { _, newTab in
            built.insert(newTab)
            fieldFocused = false
        }
        .sheet(item: $planner.sheetOverApp) { sheet in
            PlannerSheetContent(sheet: sheet)
                .environment(planner)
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
        .ignoresSafeArea(.keyboard)
    }

    @ViewBuilder
    private func content(_ page: AppTab) -> some View {
        switch page {
        case .today: TodayView()
        case .ask: AskView()
        case .organize: OrganizeView(resetSignal: organizeReset)
        case .search: SearchView(query: searchText)
        }
    }

    /// The field (when this tab has one) over the tabs, 16pt in from the
    /// screen's sides and 22pt up from its bottom edge; while typing, just
    /// the field, 8pt over the keyboard.
    private var bar: some View {
        VStack(spacing: ShellMetrics.fieldToTabs) {
            if let fieldMode {
                ShellField(mode: fieldMode, text: fieldMode == .search ? $searchText : $captureText,
                           focused: $fieldFocused, onLeftKey: { leftKey(fieldMode) },
                           onSubmit: { submit(fieldMode) })
            }
            if !fieldFocused {
                ShellTabs(tabs: tabs, selection: $tab, onReselect: reselect)
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
        }
        .padding(.horizontal, ShellMetrics.bottomRowInset)
        .padding(.bottom, fieldFocused ? ShellMetrics.fieldAboveKeyboard : ShellMetrics.tabsBottom)
        .ignoresSafeArea(.container, edges: .bottom)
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
        }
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
        }
    }
}
