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

    private static func photo(_ hue: CGFloat) -> Data {
        let size = CGSize(width: 600, height: 450)
        let image = UIGraphicsImageRenderer(size: size).image { ctx in
            UIColor(hue: hue, saturation: 0.35, brightness: 0.85, alpha: 1).setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            UIColor(hue: hue, saturation: 0.6, brightness: 0.55, alpha: 1).setFill()
            ctx.cgContext.fillEllipse(in: CGRect(x: 160, y: 90, width: 280, height: 280))
        }
        return image.jpegData(compressionQuality: 0.8) ?? Data()
    }

    private static func iso(_ daysAgo: Int, hour: Int = 9) -> String {
        let date = Calendar.current.date(byAdding: .day, value: -daysAgo, to: Date())!
        let at = Calendar.current.date(bySettingHour: hour, minute: 12, second: 0, of: date)!
        return toISOString(at)
    }

    @Test(.enabled(if: MobileShotsTests.dir != nil)) func shots() async {
        await shoot("r3-01-card-undo") { planner in
            let thread = AskThread()
            thread.send("Can you make today lighter?", planner: planner)
            if let reply = thread.messages.last { thread.applyCard(in: reply.id, planner: planner) }
            return R3Frame(thread: thread, text: "")
        }
        await shoot("r3-02-history") { planner in
            let rows = [
                ConversationSummary(id: UUID(), title: "Make today lighter", messageCount: 4,
                                    lastMessageAt: Self.iso(0, hour: 10)),
                ConversationSummary(id: UUID(), itemId: planner.items.first?.id, title: "Dentist", messageCount: 2,
                                    lastMessageAt: Self.iso(1)),
                ConversationSummary(id: UUID(), title: "Plan the week around the trip", messageCount: 8,
                                    lastMessageAt: Self.iso(3)),
                ConversationSummary(id: UUID(), title: "What should I drop this month?", messageCount: 6,
                                    lastMessageAt: Self.iso(12)),
            ]
            return NavigationStack {
                HistoryPage(thread: AskThread(), preview: rows) {}
            }
            .environment(\.shellSafeTop, 62)
        }
        await shoot("r3-03-thread") { _ in
            let stored = [
                StoredChatMessage(id: UUID(), role: "user", content: "What is on this receipt? Should it be a task?",
                                  imageCount: 1),
                StoredChatMessage(id: UUID(), role: "assistant",
                                  content: "It is a repair bill due Friday. I can add a task for Thursday to pay it.",
                                  actions: ["Looked at Thursday (3 items)"]),
                StoredChatMessage(id: UUID(), role: "user", content: "Yes, and remind me in the evening"),
                StoredChatMessage(id: UUID(), role: "assistant", content: "", status: "error", errorCode: "rate_limit"),
            ]
            return R3Frame(thread: AskThread(preview: AskThread.messages(from: stored)), text: "")
        }
        await shoot("r3-04-pictures") { _ in
            let thread = AskThread()
            thread.attach(Self.photo(0.08))
            thread.attach(Self.photo(0.55))
            return R3Frame(thread: thread, text: "What should I do with these?")
        }
        await shoot("r3-05-card-undo-dark", dark: true) { planner in
            let thread = AskThread()
            thread.send("Can you make today lighter?", planner: planner)
            if let reply = thread.messages.last { thread.applyCard(in: reply.id, planner: planner) }
            return R3Frame(thread: thread, text: "")
        }
    }
}

/// Ask with bar D's pill, thumbnails and field over it, as RootView stacks them.
private struct R3Frame: View {
    var thread: AskThread
    @State var text: String
    @FocusState private var focused: Bool

    var body: some View {
        ZStack(alignment: .bottom) {
            AskView(thread: thread)
            VStack(spacing: 10) {
                if let toast = thread.cardUndo {
                    MoveUndoToastView(id: toast.id, line: toast.line, onUndo: {}, onDismiss: {})
                }
                if !thread.attachments.isEmpty {
                    AskAttachmentStrip(pictures: thread.attachments) { _ in }
                }
                ShellField(mode: .ask, text: $text, focused: $focused, onLeftKey: {}, onSubmit: {},
                           attachEnabled: true)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 84)
        }
        .environment(\.shellSafeTop, 62)
    }
}
#endif
