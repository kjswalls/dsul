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
        let open: (String) -> (SamplePlanner) -> Void = { title in
            { planner in
                if let item = planner.items.first(where: { $0.title == title }) {
                    planner.open(item.id, day: .selected)
                }
            }
        }
        for dark in [false, true] {
            let t = dark ? "-dark" : ""
            layout(.list)
            await shoot("01-today\(t)", dark: dark) { _ in RootView() }
            await shoot("02-field-empty\(t)", dark: dark, wait: 1500) { _ in ShotFrame(mode: .capture, text: "") }
            await shoot("03-field-typed\(t)", dark: dark, wait: 1500) { _ in ShotFrame(mode: .capture, text: "Book the dentist", toToday: false) }
            await shoot("04-field-ask\(t)", dark: dark, wait: 1500) { _ in ShotFrame(mode: .ask, text: "What can wait") }
            await shoot("05-sign-in\(t)", dark: dark, wait: 1500) { _ in SignInView() }
            await shoot("06-settings\(t)", dark: dark, wait: 2000, after: { $0.activeSheet = .settings }) { _ in RootView() }
            layout(.schedule)
            await shoot("07-schedule\(t)", dark: dark) { _ in RootView() }
        }
        layout(.list)
        await shoot("08-pick-day", wait: 2000, after: { planner in
            if let item = planner.items.first(where: { $0.title == "Draft Q4 roadmap" }) {
                planner.activeSheet = .pickDay(item.id, from: planner.today)
            }
        }) { _ in RootView() }
        await shoot("09-paused-item", wait: 1500, setup: { planner in
            if let item = planner.items.first(where: { $0.title == "Journal" }) { planner.pause(item.id, until: nil) }
        }, after: open("Journal")) { _ in RootView() }
        await shoot("10-braindump", wait: 1500, setup: { planner in
            if let item = planner.items.first(where: { $0.title == "Journal" }) { planner.pause(item.id, until: nil) }
        }, after: { $0.drawer = .open }) { _ in RootView() }
    }
}

/// Bar D's field with the caret in it, over Today, for a shot.
private struct ShotFrame: View {
    var mode: ShellField.Mode
    @State var text: String
    var toToday = true
    @FocusState private var focused: Bool

    init(mode: ShellField.Mode, text: String, toToday: Bool = true) {
        self.mode = mode
        self.toToday = toToday
        _text = State(initialValue: text)
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            TodayView(path: .constant([]))
            ShellField(mode: mode, text: $text, focused: $focused, onLeftKey: {}, onSubmit: {},
                       attachEnabled: true, toToday: toToday, answerer: "Claude Sonnet 4.5")
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
        }
        .environment(\.shellSafeTop, 62)
        .environment(ScheduleDrag())
        .onAppear { focused = true }
    }
}
#endif
