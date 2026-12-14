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

    private func window(dark: Bool, height: CGFloat = 874) -> UIWindow {
        let frame = CGRect(x: 0, y: 0, width: 402, height: height)
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: frame)
        window.frame = frame
        window.overrideUserInterfaceStyle = dark ? .dark : .light
        window.windowLevel = .alert + 1
        return window
    }

    private func shoot(_ name: String, dark: Bool = false, wait: Int = 900, height: CGFloat = 874,
                       setup: (SamplePlanner) -> Void = { _ in },
                       after: (SamplePlanner) -> Void = { _ in },
                       _ make: (SamplePlanner) -> some View) async {
        guard let dir = Self.dir else { return }
        let planner = SamplePlanner()
        let auth = AuthStore.makeLive()
        let window = window(dark: dark, height: height)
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
        layout(.list)
        let routine: (SamplePlanner) -> Void = { $0.openRoutine("sample-morning-routine") }
        let goal: (SamplePlanner) -> Void = { $0.openContainer(.goal, id: "sample-half-marathon") }
        await shoot("08-routine-page", wait: 1500, after: routine) { _ in RootView() }
        await shoot("08b-routine-page-dark", dark: true, wait: 1500, after: routine) { _ in RootView() }
        await shoot("08c-routine-full", wait: 1500, height: 1800, after: routine) { _ in RootView() }
        await shoot("08d-routine-added", wait: 1500, height: 1800, after: { planner in
            routine(planner)
            planner.addHabit("sample-morning-routine", title: "Floss", days: [1, 3, 5])
        }) { _ in RootView() }
        await shoot("08e-routine-full-dark", dark: true, wait: 1500, height: 1800, after: routine) { _ in RootView() }
        await shoot("09-goal-page", wait: 1500, after: goal) { _ in RootView() }
        await shoot("09b-goal-page-dark", dark: true, wait: 1500, after: goal) { _ in RootView() }
        await shoot("09c-goal-full", wait: 1500, height: 1800, after: goal) { _ in RootView() }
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
