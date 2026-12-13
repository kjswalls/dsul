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
        await shoot("01-today-list") { _ in RootView() }
        await shoot("01b-today-list-dark", dark: true) { _ in RootView() }
        layout(.buckets)
        await shoot("02-today-buckets") { _ in RootView() }
        layout(.schedule)
        await shoot("03-today-schedule") { _ in RootView() }
        await shoot("04-today-schedule-dark", dark: true) { _ in RootView() }
        layout(.list, .week)
        await shoot("05-week-list") { _ in RootView() }
        layout(.schedule)
        await shoot("06-braindump-sheet", wait: 1500, setup: { $0.showBraindumpSheet = true }) { _ in RootView() }
        layout(.list)
        await shoot("07-item-sheet", wait: 1500, setup: { planner in
            let pick = planner.items.first { item in
                item.startTime != nil && !planner.braindump.contains { $0.id == item.id }
            } ?? planner.items[0]
            planner.open(pick.id, day: .today)
        }) { _ in RootView() }
        await shoot("08-organize") { _ in OrganizeView() }
        await shoot("09-ask") { _ in AskView() }
        await shoot("10-capture", wait: 1500, setup: { $0.activeSheet = .capture }) { _ in RootView() }
    }
}
#endif
