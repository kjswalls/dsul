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
        let asked: (SamplePlanner) -> AskThread = { planner in
            let thread = AskThread()
            thread.send("Can you make today lighter?", planner: planner)
            return thread
        }
        await shoot("01-ask-home") { _ in ShotFrame(mode: .ask, text: "") { AskView(thread: AskThread()) } }
        await shoot("02-ask-typing") { _ in
            ShotFrame(mode: .ask, text: "Move the dentist to Monday") { AskView(thread: AskThread()) }
        }
        await shoot("03-ask-card") { planner in ShotFrame(mode: .ask, text: "") { AskView(thread: asked(planner)) } }
        await shoot("04-ask-card-dark", dark: true) { planner in
            ShotFrame(mode: .ask, text: "") { AskView(thread: asked(planner)) }
        }
        await shoot("05-ask-applied") { planner in
            let thread = asked(planner)
            if let reply = thread.messages.last { thread.applyCard(in: reply.id, planner: planner) }
            return ShotFrame(mode: .ask, text: "") { AskView(thread: thread) }
        }
        await shoot("06-ask-streaming") { _ in
            let user = AskMessage(id: UUID(), role: .user, text: "What's on this afternoon?")
            let reply = AskMessage(id: UUID(), role: .reply, text: "You have the design review at 2 and two",
                                   status: .streaming, actions: ["Looked at today (6 items)"], replyTo: user.id)
            return ShotFrame(mode: .ask, text: "", streaming: true) { AskView(thread: AskThread(preview: [user, reply])) }
        }
        await shoot("07-ask-error-and-held") { planner in
            let user1 = AskMessage(id: UUID(), role: .user, text: "Plan my week")
            let failed = AskMessage(id: UUID(), role: .reply, text: "", status: .failed,
                                    errorLine: "That didn\u{2019}t go through. Try again in a moment.",
                                    errorCode: "upstream", replyTo: user1.id)
            let user2 = AskMessage(id: UUID(), role: .user, text: "Add a stretch habit and file the review under Work")
            let target = planner.items.first { !$0.isHabit && $0.parentItemId == nil }
            var ops: [ProposalOperation] = [
                .create(ProposalCreateOp(itemType: "habit", title: "Stretch", startDate: nil, startTime: nil,
                                         timeBucket: nil, priority: nil, notes: nil, project: nil, parentItemId: nil,
                                         repeatFrequency: "daily", repeatDays: nil, repeatMonthDay: nil,
                                         timesPerDay: nil)),
            ]
            if let target {
                ops.append(.verb(ProposalVerbOp(verb: "complete", itemId: target.id.uuidString.lowercased(),
                                                date: nil, until: nil)))
            }
            let draft = ProposalDraft(summary: "A stretch, and one thing done",
                                      rationale: "Mornings are already full, so the stretch has no time.",
                                      operations: ops)
            var reply = AskMessage(id: UUID(), role: .reply, text: "Here is what I can do.", replyTo: user2.id)
            reply.card = AskCard(draft: draft, world: planner.proposalWorld)
            return ShotFrame(mode: .ask, text: "") { AskView(thread: AskThread(preview: [user1, failed, user2, reply])) }
        }
    }
}
/// A page with bar D's field over it, for a shot.
private struct ShotFrame<Content: View>: View {
    var mode: ShellField.Mode
    @State var text: String
    var streaming = false
    @ViewBuilder var content: Content
    @FocusState private var focused: Bool

    init(mode: ShellField.Mode, text: String, streaming: Bool = false, @ViewBuilder content: () -> Content) {
        self.mode = mode
        _text = State(initialValue: text)
        self.streaming = streaming
        self.content = content()
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            content
            ShellField(mode: mode, text: $text, focused: $focused, onLeftKey: {}, onSubmit: {}, streaming: streaming)
                .padding(.horizontal, 16)
                .padding(.bottom, 84)
        }
        .environment(\.shellSafeTop, 62)
    }
}
#endif
