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

    @Test(.enabled(if: MobileShotsTests.dir != nil)) func shots() async {
        await shoot("01-settings") { _ in SettingsPage(onClose: {}) }
        await shoot("01b-settings-dark", dark: true) { _ in SettingsPage(onClose: {}) }
        await shoot("02-ask-home") { _ in ShotFrame(mode: .ask, text: "") { AskView(asked: nil) } }
        await shoot("02b-ask-home-dark", dark: true) { _ in ShotFrame(mode: .ask, text: "") { AskView(asked: nil) } }
        await shoot("03-ask-asked") { _ in
            ShotFrame(mode: .ask, text: "") { AskView(asked: "What can I drop today?") }
        }
        await shoot("04-search-nomatch") { _ in
            ShotFrame(mode: .search, text: "dentst") { SearchView(query: "dentst") }
        }
        await shoot("04b-search-nomatch-dark", dark: true) { _ in
            ShotFrame(mode: .search, text: "dentst") { SearchView(query: "dentst") }
        }
        await shoot("05-search-rest") { _ in
            ShotFrame(mode: .search, text: "") { SearchView(query: "") }
        }
        await shoot("06-root-today") { _ in RootView() }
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
