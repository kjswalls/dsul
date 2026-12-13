#if canImport(UIKit)
import DsulCore
import SwiftUI
import Testing
import UIKit
@testable import Dsul

/// Screenshots of the app's main screens on the sample planner, for design
/// reviews. Runs only when DSUL_SHOTS_DIR is set (the iOS shots workflow sets
/// it through TEST_RUNNER_DSUL_SHOTS_DIR); every other run skips it.
@MainActor
@Suite struct MobileShotsTests {
    nonisolated static let dir = ProcessInfo.processInfo.environment["DSUL_SHOTS_DIR"]

    private func window(dark: Bool) -> UIWindow {
        let frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: frame)
        window.frame = frame
        window.overrideUserInterfaceStyle = dark ? .dark : .light
        window.windowLevel = .alert + 1
        return window
    }

    private func shoot(_ name: String, dark: Bool = false, wait: Int = 900,
                       setup: (SamplePlanner) -> Void = { _ in },
                       after: (SamplePlanner) -> Void = { _ in },
                       _ make: (SamplePlanner) -> some View) async {
        guard let dir = Self.dir else { return }
        let planner = SamplePlanner()
        let auth = AuthStore.makeLive()
        let window = window(dark: dark)
        window.rootViewController = UIHostingController(
            rootView: make(planner).environment(planner).environment(auth))
        window.isHidden = false
        window.makeKeyAndVisible()
        setup(planner)
        for _ in 0..<12 {
            window.rootViewController?.view.layoutIfNeeded()
            try? await Task.sleep(for: .milliseconds(50))
        }
        after(planner)
        for _ in 0..<(wait / 50) {
            window.rootViewController?.view.layoutIfNeeded()
            try? await Task.sleep(for: .milliseconds(50))
        }
        let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
        let image = renderer.image { _ in
            _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        if let data = image.pngData() {
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
            try? data.write(to: URL(fileURLWithPath: dir).appendingPathComponent(name + ".png"))
        }
        window.isHidden = true
        window.rootViewController = nil
    }

    private func layout(_ layout: TodayLayout, _ scope: TodayScope = .day) {
        UserDefaults.standard.set(layout.rawValue, forKey: TodayLayout.storageKey)
        UserDefaults.standard.set(scope.rawValue, forKey: TodayScope.storageKey)
    }

    @Test(.enabled(if: MobileShotsTests.dir != nil)) func shots() async {
        let openItem: (SamplePlanner) -> Void = { planner in
            if let item = planner.items.first(where: { $0.title == "Draft Q4 roadmap" }) {
                planner.open(item.id, day: .selected)
            }
        }
        let doneDay: (SamplePlanner) -> Void = { planner in
            let waiting = Set(planner.braindump.map(\.id))
            planner.items = planner.items.filter { waiting.contains($0.id) } + (1...3).map { n in
                Item(id: UUID(), type: "task", title: "Done thing \(n)", status: "completed",
                     startDate: planner.today.description, timeBucket: "anytime", order: n, isScheduled: false)
            }
        }
        UserDefaults.standard.set(false, forKey: "today.buckets.all")
        layout(.list)
        await shoot("01-today-list") { _ in RootView() }
        await shoot("02-today-list-dark", dark: true) { _ in RootView() }
        layout(.buckets)
        await shoot("03-buckets-now", wait: 1500) { _ in RootView() }
        UserDefaults.standard.set(true, forKey: "today.buckets.all")
        await shoot("04-buckets-all", wait: 1500) { _ in RootView() }
        UserDefaults.standard.set(false, forKey: "today.buckets.all")
        layout(.list, .week)
        await shoot("05-week-list") { _ in RootView() }
        layout(.list)
        await shoot("06-item-page", wait: 1500, after: openItem) { _ in RootView() }
        await shoot("07-item-page-dark", dark: true, wait: 1500, after: openItem) { _ in RootView() }
        await shoot("08-routine-page", wait: 1500, after: { $0.openRoutine("sample-morning-routine") }) { _ in
            RootView()
        }
        await shoot("09-goal-page", wait: 1500,
                    after: { $0.openContainer(.goal, id: "sample-half-marathon") }) { _ in RootView() }
        await shoot("10-settings") { _ in SettingsPage(onClose: {}) }
        await shoot("11-ask-home") { _ in ShotFrame(mode: .ask, text: "") { AskView(asked: nil) } }
        await shoot("12-search-nomatch") { _ in
            ShotFrame(mode: .search, text: "dentst") { SearchView(path: .constant([]), query: "dentst") }
        }
        await shoot("13-tour-card1", wait: 1200, setup: { $0.previewFirstRun() }) { _ in RootView() }
        await shoot("14-day-done", setup: doneDay) { _ in RootView() }
        await shoot("15-day-done-dark", dark: true, setup: doneDay) { _ in RootView() }
    }
}
/// A page with bar D's field over it, for a shot.
private struct ShotFrame<Content: View>: View {
    var mode: ShellField.Mode
    @State var text: String
    @ViewBuilder var content: Content
    @FocusState private var focused: Bool

    init(mode: ShellField.Mode, text: String, @ViewBuilder content: () -> Content) {
        self.mode = mode
        _text = State(initialValue: text)
        self.content = content()
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            content
            ShellField(mode: mode, text: $text, focused: $focused, onLeftKey: {}, onSubmit: {})
                .padding(.horizontal, 16)
                .padding(.bottom, 84)
        }
        .environment(\.shellSafeTop, 62)
    }
}
#endif
