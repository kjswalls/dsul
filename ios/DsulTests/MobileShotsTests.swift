#if canImport(UIKit)
import DsulCore
import SwiftUI
import Testing
import UIKit
@testable import Dsul

/// Screenshots for calm Today (throwaway branch, never merged): quiet rows,
/// the leftovers line and its sheet, two-line rows, the day's Skipped and
/// Paused chips, Buckets, and Organize as a page.
@MainActor
@Suite struct MobileShotsTests {
    nonisolated static let dir = ProcessInfo.processInfo.environment["DSUL_SHOTS_DIR"]

    private func window(dark: Bool, height: CGFloat) -> UIWindow {
        let frame = CGRect(x: 0, y: 0, width: 402, height: height)
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: frame)
        window.frame = frame
        window.overrideUserInterfaceStyle = dark ? .dark : .light
        window.windowLevel = .alert + 1
        return window
    }

    private func shoot(_ name: String, dark: Bool = false, height: CGFloat = 874, wait: Int = 1500,
                       _ make: (SamplePlanner) -> some View) async {
        guard let dir = Self.dir else { return }
        let planner = SamplePlanner()
        let auth = AuthStore.makeLive()
        let window = window(dark: dark, height: height)
        window.rootViewController = UIHostingController(
            rootView: make(planner).environment(planner).environment(auth))
        window.isHidden = false
        window.makeKeyAndVisible()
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

    /// A long title that wraps, one loose row skipped and one paused, so the
    /// foot of the day has both lines.
    static func stage(_ planner: SamplePlanner) {
        let today = planner.today
        planner.items.append(Item(id: UUID(), type: "task",
                                  title: "Buy birthday gifts for Chris, Cass, Chan and Chen before the weekend",
                                  status: "pending", startDate: today.description, timeBucket: "afternoon",
                                  order: 90, isScheduled: false))
        let loose = planner.listSections(.all).filter { $0.kind != .routine }.flatMap(\.items)
        let skipped = loose.first { planner.offers(.skip, $0, planner.verbContext(for: $0, on: today)) }
        if let skipped { planner.skip(skipped.id, on: today) }
        if let paused = loose.first(where: { item in
            item.id != skipped?.id && planner.offers(.pause, item, planner.verbContext(for: item, on: today))
        }) {
            planner.pause(paused.id, until: nil)
        }
    }

    @Test(.enabled(if: MobileShotsTests.dir != nil)) func shots() async {
        let defaults = UserDefaults.standard
        defaults.set(TodayLayout.list.rawValue, forKey: TodayLayout.storageKey)
        defaults.set(TodayScope.day.rawValue, forKey: TodayScope.storageKey)
        await shoot("calm-01-today-list-dark", dark: true) { planner in
            Self.stage(planner)
            return RootView()
        }
        await shoot("calm-02-today-list-light") { planner in
            Self.stage(planner)
            return RootView()
        }
        // A tall window, so the whole day shows down to its foot.
        await shoot("calm-03-today-list-whole-dark", dark: true, height: 1900) { planner in
            Self.stage(planner)
            return RootView()
        }
        await shoot("calm-04-leftovers-sheet-dark", dark: true) { planner in
            Self.stage(planner)
            return LeftoversSheet()
        }
        await shoot("calm-05-organize-page-dark", dark: true) { _ in
            OrganizeView(path: .constant([]), onBack: {})
                .environment(\.shellSafeTop, 62)
        }
        defaults.set(TodayLayout.buckets.rawValue, forKey: TodayLayout.storageKey)
        defaults.set(true, forKey: "today.buckets.all")
        await shoot("calm-06-today-buckets-dark", dark: true) { planner in
            Self.stage(planner)
            return RootView()
        }
        defaults.set(TodayLayout.list.rawValue, forKey: TodayLayout.storageKey)
    }
}

#endif
