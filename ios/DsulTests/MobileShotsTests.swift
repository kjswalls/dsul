#if canImport(UIKit)
import DsulCore
import SwiftUI
import Testing
import UIKit
@testable import Dsul

/// Screenshots for round 3 (throwaway branch, never merged): the card's
/// Undo pill, History, an opened thread, and pictures in the field.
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

    private func shoot(_ name: String, dark: Bool = false, wait: Int = 1200,
                       _ make: (SamplePlanner) -> some View) async {
        guard let dir = Self.dir else { return }
        let planner = SamplePlanner()
        let auth = AuthStore.makeLive()
        let window = window(dark: dark)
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

    @Test(.enabled(if: MobileShotsTests.dir != nil)) func shots() async {
        for dark in [false, true] {
            await shoot(dark ? "fold-dark" : "fold-light", dark: dark) { planner in
                ListLayout(openRoutines: Set(planner.listSections(.all).prefix(1).map(\.id)), nowMin: 600)
                    .environment(ScheduleDrag())
            }
        }
        await shoot("fold-shut") { _ in ListLayout(nowMin: 600).environment(ScheduleDrag()) }
        await shoot("fold-finished") { planner in
            let first = planner.listSections(.all)[0]
            for item in first.items where !planner.isDone(item) { planner.toggle(item.id) }
            return ListLayout(openRoutines: [first.id], nowMin: 600).environment(ScheduleDrag())
        }
    }
}
#endif
