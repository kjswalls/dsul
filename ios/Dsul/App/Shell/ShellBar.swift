import SwiftUI

enum AppTab: Hashable, CaseIterable, Identifiable {
    case today, ask, organize, search

    var id: Self { self }

    var title: String {
        switch self {
        case .today: "Today"
        case .ask: "Ask"
        case .organize: "Organize"
        case .search: "Search"
        }
    }

    var systemImage: String {
        switch self {
        case .today: "sun.max"
        case .ask: "sparkles"
        case .organize: "square.grid.2x2"
        case .search: "magnifyingglass"
        }
    }

    /// The tabs bar D shows. With nothing to answer chat the phone stays
    /// quiet: Today, Organize and Search, centered (the spec's Shell table).
    /// `chatAvailable` is the planner's (`/api/app/planner`'s `ai.chat`),
    /// false while unknown, so Ask never shows before the server says yes.
    static func shown(chatAvailable: Bool) -> [AppTab] {
        chatAvailable ? [.today, .ask, .organize, .search] : [.today, .organize, .search]
    }
}

/// Bar D's four (or three) label-less icon tabs, the current one on a soft
/// plate (mock #d-r17). A tap on the current tab calls `onReselect`, which
/// takes that tab back to its start, as the system tab bar did.
struct ShellTabs: View {
    var tabs: [AppTab]
    @Binding var selection: AppTab
    var onReselect: (AppTab) -> Void

    @Namespace private var plate

    var body: some View {
        HStack(spacing: tabs.count < 4 ? 34 : 0) {
            ForEach(tabs) { tab in
                button(tab)
                    .frame(maxWidth: tabs.count < 4 ? nil : .infinity)
            }
        }
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity)
        .sensoryFeedback(.selection, trigger: selection)
    }

    private func button(_ tab: AppTab) -> some View {
        let current = tab == selection
        return Button {
            if current {
                onReselect(tab)
            } else {
                withAnimation(.snappy(duration: 0.25)) { selection = tab }
            }
        } label: {
            Image(systemName: tab.systemImage)
                .font(.system(size: 19, weight: .medium))
                .foregroundStyle(current ? Color.primary : Color.secondary)
                .frame(width: ShellMetrics.tabWidth, height: ShellMetrics.tabHeight)
                .background {
                    if current {
                        RoundedRectangle(cornerRadius: ShellMetrics.tabCorner, style: .continuous)
                            .fill(ShellColors.well)
                            .matchedGeometryEffect(id: "plate", in: plate)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.94))
        .accessibilityLabel(tab.title)
        .accessibilityAddTraits(current ? .isSelected : [])
        // The icons don't grow with Dynamic Type (the bar is a fixed
        // height); a long press shows the tab's icon and name large.
        .accessibilityShowsLargeContentViewer {
            Label(tab.title, systemImage: tab.systemImage)
        }
    }
}

/// Bar D's field: 50pt tall with 16pt continuous corners, floating over the
/// tabs (mock #d-r3 "Squared", #d-r17). On the left a plain grey key with 9pt
/// corners; on the right, once something is typed, the square ↵ keycap on its
/// lime skirt. A real field, so typing happens in place and the bar rides up
/// with the keyboard. On Search it carries the relay field under thin frost,
/// brighter while typing (mock #d-r15, "Search, field glows").
struct ShellField: View {
    enum Mode {
        /// What's typed goes to the braindump, as the capture sheet does.
        /// The + key opens that sheet, today's capture.
        case capture
        /// Search's query; the key is the magnifier.
        case search
        /// Ask's question (mobile overhaul phase 5; sent since R2-4). The +
        /// key adds pictures to the question (R3), off while none can go
        /// (OpenClaw answers, or three are waiting).
        case ask
    }

    var mode: Mode
    @Binding var text: String
    var focused: FocusState<Bool>.Binding
    var onLeftKey: () -> Void
    var onSubmit: () -> Void
    /// (R2-4) A reply is coming on Ask: the right key is Stop, whatever is
    /// typed, and Return sends nothing.
    var streaming: Bool = false
    var onStop: () -> Void = {}
    /// (R3) Ask's + adds a picture.
    var attachEnabled: Bool = false

    /// Ask's mic (2026-12-16): shown while the field is empty or listening.
    @State private var dictation = Dictation()

    private var placeholder: String {
        switch mode {
        case .capture: "Get it out of your head"
        case .search: "Search"
        case .ask: "Ask about your day"
        }
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: ShellMetrics.fieldCorner, style: .continuous)
        HStack(spacing: 6) {
            Button(action: onLeftKey) {
                Image(systemName: mode == .search ? "magnifyingglass" : "plus")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(mode == .ask && !attachEnabled ? Color.secondary : Color.primary)
                    .frame(width: 36, height: 36)
                    .background(RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
                        .fill(ShellColors.well))
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressScaleStyle(scale: 0.92))
            .disabled(mode == .ask && !attachEnabled)
            .accessibilityLabel(leftKeyLabel)
            .accessibilityHint(mode == .capture ? "Opens the capture sheet" : mode == .ask ? "Adds a picture to your question" : "")

            TextField(placeholder, text: $text)
                .font(.callout)
                .focused(focused)
                .submitLabel(submitLabel)
                .onSubmit {
                    dictation.stop()
                    onSubmit()
                }
                .padding(.leading, 4)
                .frame(maxHeight: .infinity)
                .accessibilityLabel(fieldLabel)

            if streaming {
                StopKey(action: onStop)
                    .transition(.scale(scale: 0.8).combined(with: .opacity))
            } else if mode == .ask, text.isEmpty || dictation.listening {
                MicKey(listening: dictation.listening) {
                    dictation.toggle(base: text) { text = $0 }
                }
                .transition(.scale(scale: 0.8).combined(with: .opacity))
            } else if !text.isEmpty {
                switch mode {
                case .capture, .ask:
                    ReturnKeycap(label: mode == .ask ? "Ask" : "Add", action: onSubmit)
                        .transition(.scale(scale: 0.8).combined(with: .opacity))
                case .search:
                    Button {
                        text = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 17))
                            .foregroundStyle(Color.secondary)
                            .frame(width: 36, height: 36)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
                }
            }
        }
        .padding(.horizontal, ShellMetrics.fieldInset)
        // The field is 50pt; past the largest non-accessibility size its
        // text would clip, so it stops growing there.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .frame(height: ShellMetrics.fieldHeight)
        .background {
            ZStack {
                shape.fill(ShellColors.face)
                if mode == .search {
                    SearchGlow(lit: focused.wrappedValue || !text.isEmpty)
                        .clipShape(shape)
                }
            }
            .compositingGroup()
            .shadow(color: .black.opacity(0.08), radius: 9, y: 6)
        }
        .overlay(shape.strokeBorder(ShellColors.hairline, lineWidth: 0.5))
        .animation(.snappy(duration: 0.2), value: text.isEmpty)
        .animation(.snappy(duration: 0.2), value: streaming)
        .animation(.snappy(duration: 0.2), value: dictation.listening)
        .onDisappear { dictation.stop() }
    }

    private var leftKeyLabel: String {
        switch mode {
        case .capture: "Capture a thought"
        case .search: "Search"
        case .ask: "Add a picture"
        }
    }

    private var fieldLabel: String {
        switch mode {
        case .capture: "Capture"
        case .search: "Search"
        case .ask: "Ask"
        }
    }

    private var submitLabel: SubmitLabel {
        switch mode {
        case .capture: .return
        case .search: .search
        case .ask: .send
        }
    }
}

/// Search's field glow (mock #d-r15, "Search, field glows", Kirby's pick):
/// the relay field inside the field, strongest at its right end and gone by
/// the text's start, under thin frost (the field's face at 62% at rest, 40%
/// while typing, so it brightens as you type and settles when you stop). It
/// breathes slowly and never flares; under Reduce Motion it holds one still
/// frame (RelayField's own rule).
private struct SearchGlow: View {
    var lit: Bool

    var body: some View {
        ZStack {
            RelayField(focalX: 0.82, focalY: 0.5, pitch: 13, period: 8, level: lit ? 1 : 0.6)
                .blur(radius: 1.2)
            ShellColors.face.opacity(lit ? 0.4 : 0.62)
        }
        .mask {
            LinearGradient(stops: [
                .init(color: .clear, location: 0.18),
                .init(color: .black.opacity(0.55), location: 0.55),
                .init(color: .black, location: 1),
            ], startPoint: .leading, endPoint: .trailing)
        }
        .animation(.easeInOut(duration: 0.6), value: lit)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// (R2-4) Stop, in the ↵ keycap's place while a reply is coming: a plain
/// grey square key (no lime: it makes nothing), closing the reply's stream.
struct StopKey: View {
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "stop.fill")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color.primary)
                .frame(width: 40, height: 34)
                .background(RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
                    .fill(ShellColors.well))
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.92))
        .accessibilityLabel("Stop")
    }
}

/// The ↵ keycap (mock #d-r2, K5 "Square keycap"): desktop's keycap, a paper
/// face ringed in lime with a lime skirt under it, corners nested with the
/// field's. The lime is the key's own, never faded through a parent.
struct ReturnKeycap: View {
    var label: String = "Add"
    var action: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
        Button(action: action) {
            Image(systemName: "return")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Color.primary)
                .frame(width: 40, height: 34)
                .background {
                    ZStack {
                        shape.fill(Color.accentColor).offset(y: 2)
                        shape.fill(ShellColors.face)
                        shape.fill(LinearGradient(colors: [.clear, .black.opacity(0.04)],
                                                  startPoint: .top, endPoint: .bottom))
                        shape.strokeBorder(Color.accentColor.mix(with: ShellColors.face, by: 0.4), lineWidth: 1)
                    }
                    .shadow(color: .black.opacity(0.08), radius: 3, y: 3)
                }
                .padding(.bottom, 2)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.92))
        .accessibilityLabel(label)
    }
}
