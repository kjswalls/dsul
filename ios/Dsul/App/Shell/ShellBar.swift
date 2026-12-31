import SwiftUI

enum AppTab: Hashable, CaseIterable, Identifiable {
    case braindump, today, ask, organize

    var id: Self { self }

    var title: String {
        switch self {
        case .braindump: "Braindump"
        case .today: "Today"
        case .ask: "Ask"
        case .organize: "Organize"
        }
    }

    var systemImage: String {
        switch self {
        case .braindump: "tray"
        case .today: "sun.max"
        case .ask: "sparkles"
        case .organize: "square.grid.2x2"
        }
    }

    /// The tabs in bar D's row (Kirby's pick R2,
    /// 2026-12-21; phone web's IconTabs): Braindump, Today and Ask, in
    /// desktop's left-to-right order. Organize is a key at Today's top left
    /// and slides in as a page; there is no Search tab, since the field
    /// finds things as you type. With nothing to answer chat, Ask goes.
    /// `chatAvailable` is the planner's (`/api/app/planner`'s `ai.chat`),
    /// false while unknown, so Ask never shows before the server says yes.
    static func shown(chatAvailable: Bool) -> [AppTab] {
        chatAvailable ? [.braindump, .today, .ask] : [.braindump, .today]
    }
}

/// Bar D's row (Kirby's picks 2026-12-21, phone web's IconTabs): label-less
/// icon tabs, grey outline glyphs, the current one a filled
/// glyph on a soft plate that slides across with a small overshoot. Each tab
/// has its own move as it becomes current: Braindump's tray drops, Today's
/// rays turn, Ask's sparkles ripple layer by layer. None under Reduce Motion.
/// A tap on the current tab calls `onReselect`. A finger dragged along the
/// row scrubs: the plate follows it tab by tab, and lifting there picks
/// that tab (T2). With `selection` nil (Organize's page is over the row's
/// tabs) no tab has the plate. There is no + key in the row: the field
/// always stands above it (Kirby, 2026-12-21).
struct ShellTabs: View {
    var tabs: [AppTab]
    var selection: AppTab?
    var onSelect: (AppTab) -> Void
    var onReselect: (AppTab) -> Void

    @Namespace private var plate
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Bumped per tab as it becomes current, to run its move once.
    @State private var moves: [AppTab: Int] = [:]
    /// The tab under a scrubbing finger, while one is down.
    @State private var scrubbed: AppTab? = nil
    @State private var rowWidth: CGFloat = 0

    /// The tab with the plate: under the finger, else the current one.
    private var plateTab: AppTab? { scrubbed ?? selection }

    var body: some View {
        HStack(spacing: 0) {
            ForEach(tabs) { tab in
                button(tab)
                    .frame(maxWidth: .infinity)
            }
        }
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { rowWidth = $0 }
        .simultaneousGesture(scrub)
        .sensoryFeedback(.selection, trigger: plateTab)
        .onChange(of: selection) { _, tab in
            guard !reduceMotion, let tab else { return }
            moves[tab, default: 0] += 1
        }
    }

    /// T2: a sideways drag along the row moves the plate from tab to tab;
    /// lifting snaps onto the tab under the finger (the plate is already
    /// there, so the lift only makes it current).
    private var scrub: some Gesture {
        DragGesture(minimumDistance: 10, coordinateSpace: .local)
            .onChanged { value in
                guard scrubbed != nil || abs(value.translation.width) > abs(value.translation.height) else { return }
                let tab = tabUnder(value.location.x)
                guard tab != scrubbed else { return }
                withAnimation(reduceMotion ? nil : .spring(response: 0.28, dampingFraction: 0.8)) { scrubbed = tab }
            }
            .onEnded { _ in
                guard let tab = scrubbed else { return }
                scrubbed = nil
                if tab != selection {
                    withAnimation(reduceMotion ? nil : .spring(response: 0.38, dampingFraction: 0.72)) { onSelect(tab) }
                }
            }
    }

    /// The tab under `x`: the row is equal slots after 12pt of padding;
    /// past either end, the nearest tab.
    private func tabUnder(_ x: CGFloat) -> AppTab? {
        guard !tabs.isEmpty, rowWidth > 24 else { return nil }
        let slot = (rowWidth - 24) / CGFloat(tabs.count)
        let index = Int(((x - 12) / slot).rounded(.down))
        return tabs[min(max(index, 0), tabs.count - 1)]
    }

    private func button(_ tab: AppTab) -> some View {
        let current = tab == selection
        return Button {
            if current {
                onReselect(tab)
            } else {
                withAnimation(reduceMotion ? nil : .spring(response: 0.38, dampingFraction: 0.72)) { onSelect(tab) }
            }
        } label: {
            glyph(tab, current: current)
                .frame(width: ShellMetrics.tabWidth, height: ShellMetrics.tabHeight)
                .background {
                    if tab == plateTab {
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

    /// The tab's glyph: outline and grey at rest, filled and white when
    /// current, with its own move on each arrival.
    @ViewBuilder
    private func glyph(_ tab: AppTab, current: Bool) -> some View {
        let trigger = moves[tab, default: 0]
        let image = Image(systemName: tab.systemImage)
            .symbolVariant(current ? .fill : .none)
            .font(.system(size: 18, weight: current ? .semibold : .regular))
            .foregroundStyle(current ? Color.primary : Color.secondary)
            .contentTransition(.symbolEffect(.replace))
        switch tab {
        case .braindump:
            image.symbolEffect(.bounce.down, options: .nonRepeating, value: trigger)
        case .today:
            image.symbolEffect(.rotate.byLayer, options: .nonRepeating, value: trigger)
        case .ask:
            image.symbolEffect(.bounce.byLayer, options: .nonRepeating, value: trigger)
        case .organize:
            image.symbolEffect(.rotate.clockwise, options: .nonRepeating, value: trigger)
        }
    }
}

/// Bar D's field: 46pt tall with 16pt continuous corners, floating over the
/// tabs (mock #d-r3 "Squared", #d-r17). On the left a plain grey key with
/// nested corners; on the right, once something is typed, the ↵ key ringed in
/// lime. With the caret it grows to two rows of frosted glass, as phone web's
/// does (`FieldLayout`, `FieldFace`): the words over the +, the chip that says
/// where it adds (`DestChip`; on Ask, who answers) and the ↵. A real field, so
/// typing happens in place and the bar rides up with the keyboard. On Today
/// and Braindump it adds to the tab it is opened on, and says so ("Add to
/// Today"); what's typed also finds things (RootView's `FieldMatches` above
/// it), so there is no Search tab.
struct ShellField: View {
    enum Mode {
        /// What's typed goes to the tab's own list: today on Today, the
        /// braindump on Braindump (`toToday`). The field's grey + key
        /// opens its menu: a time, a project, a repeat (P2).
        case capture
        /// Ask's question (mobile overhaul phase 5; sent since R2-4). The +
        /// key opens its menu (A2): pictures (R3) while one can go, and an
        /// item or a project.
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
    /// (A2) Ask's + menu: off only while a reply is coming.
    var attachEnabled: Bool = false
    /// (2026-12-21) Where a capture lands, for the placeholder and the chip.
    var toToday: Bool = true
    /// (2026-12-27) The planner's day, as the field names it ("Today",
    /// "Friday", "Jan 5"), for the placeholder and the chip.
    var dayWord: String = "Today"
    /// The chip's tap: the other list, for this opening of the field.
    var onFlipDest: () -> Void = {}
    /// Who answers on Ask, by name, in the open field; nil shows nothing.
    var answerer: String? = nil
    /// (K2) The +'s menu is open: the + is a ×.
    var plusOpen: Bool = false
    /// (2026-12-23) Ask is still finding your AI: the hint, with the hopping
    /// mark in the +'s place (`AskWait`).
    var finding: String? = nil
    /// An early question is waiting for the answer: no ↵ to press again.
    var held: Bool = false
    /// Ask's hint: about your day, or an item's page's "Ask about this".
    var askPrompt: String = "Ask about your day"

    /// Ask's mic (2026-12-16): shown while the field is empty, listening, or
    /// holding what was said.
    @State private var dictation = Dictation()
    /// (2026-12-31) The words in the field were spoken: it stays open on
    /// them after the listening stops, until they are sent or edited.
    @State private var spoke = false
    @State private var heardHeight: CGFloat = 0
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var listening: Bool { dictation.listening }
    /// Open with no caret in it: speaking, or what was just said.
    private var voiceOpen: Bool { mode == .ask && (listening || (spoke && hasWords)) }
    private var open: Bool { focused.wrappedValue || voiceOpen }
    /// The spoken words, wrapped, in the text field's place. With the caret
    /// and nothing listening the field shows its own.
    private var showsHeard: Bool { voiceOpen && (listening || !focused.wrappedValue) }
    private var heardExtra: CGFloat {
        showsHeard && !text.isEmpty ? max(0, heardHeight - ShellMetrics.fieldHeight) : 0
    }
    private var captureTo: String { toToday ? dayWord : "Braindump" }

    private var placeholder: String {
        switch mode {
        case .capture: "Add to \(captureTo) or search"
        case .ask: finding ?? askPrompt
        }
    }

    var body: some View {
        layout
            .onDisappear { dictation.cancel() }
            // Another tab's field is not the one being spoken to.
            .onChange(of: mode) {
                dictation.cancel()
                spoke = false
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .background { dictation.stop() }
            }
            .onChange(of: focused.wrappedValue) { _, now in
                if !now, !listening { spoke = false }
            }
            .onChange(of: text) { _, now in
                dictation.edited(now)
                if now.isEmpty, !listening { spoke = false }
            }
            .alert("dsul can’t hear you", isPresented: $dictation.refused) {
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
                Button("Not now", role: .cancel) {}
            } message: {
                Text("Turn on Microphone and Speech Recognition for dsul in Settings.")
            }
    }

    private var layout: some View {
        FieldLayout(progress: open ? 1 : 0, extra: heardExtra) {
            leftKey
            input
            // A ZStack each, so the layout always has its four parts.
            ZStack { chip }
            ZStack { rightKey }
        }
        // The field's lines are fixed heights; past the largest
        // non-accessibility size its text would clip, so it stops there.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .background { FieldFace(open: open) }
        .animation(reduceMotion ? nil : ShellMetrics.fieldCurve, value: open)
        .animation(.snappy(duration: 0.2), value: text.isEmpty)
        .animation(.snappy(duration: 0.2), value: streaming)
        .animation(reduceMotion ? nil : .snappy(duration: 0.28), value: listening)
        .animation(reduceMotion ? nil : .snappy(duration: 0.28), value: heardExtra)
    }

    /// (2026-12-26) The + opens its menu over the field (PlusMenu.swift)
    /// and turns into a × while it is open.
    private var leftKey: some View {
        PlusKey(open: plusOpen || listening, enabled: mode == .capture || attachEnabled || listening,
                finding: mode == .ask && finding != nil && !listening, label: leftKeyLabel) {
            // While it listens the same key, turned to a ×, drops what was said.
            guard listening else { return onLeftKey() }
            spoke = false
            dictation.discard()
        }
        .accessibilityHint(listening ? ""
                           : mode == .capture ? "Sets a time, a project or a repeat for the next add"
                                              : "Adds a picture, an item or a project to your question")
    }

    private var input: some View {
        TextField(placeholder, text: $text)
            .font(.callout)
            .focused(focused)
            .submitLabel(submitLabel)
            .onSubmit(submit)
            // Drawn by `HeardWords` meanwhile; still the field, for its
            // caret, its keyboard and VoiceOver.
            .foregroundStyle(showsHeard && !text.isEmpty ? Color.clear : Color.primary)
            .tint(showsHeard ? Color.clear : nil)
            .frame(height: ShellMetrics.fieldHeight)
            .frame(maxHeight: .infinity, alignment: .top)
            .overlay(alignment: .topLeading) {
                if showsHeard, !text.isEmpty {
                    HeardWords(text: text, base: dictation.base, heard: dictation.heard, listening: listening)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heardHeight = $0 }
                }
            }
            // The whole line takes the tap, not the words' height alone;
            // behind the field, so placing the caret stays the system's.
            .background {
                Color.clear
                    .contentShape(Rectangle())
                    .onTapGesture { focused.wrappedValue = true }
            }
            .accessibilityLabel(fieldLabel)
    }

    /// The open field's chip: where it adds, or who answers.
    @ViewBuilder private var chip: some View {
        if listening {
            VoiceBars(feed: dictation.feed)
                .transition(reduceMotion ? .identity : .flatten)
        } else if open {
            switch mode {
            case .capture:
                DestChip(toToday: toToday, dayWord: dayWord, action: onFlipDest)
                    .transition(.opacity)
            case .ask:
                if let answerer {
                    AnswererName(name: answerer)
                        .transition(.opacity)
                }
            }
        }
    }

    /// Stop while a reply comes, the mic on an empty Ask, else ↵: always in
    /// the open field, waiting for words; at rest only once there are some.
    /// While you speak, and on what you said, the mic and ↵ side by side: ↵
    /// sends without stopping first.
    @ViewBuilder private var rightKey: some View {
        if streaming {
            StopKey(action: onStop)
                .transition(.scale(scale: 0.8).combined(with: .opacity))
        } else {
            HStack(spacing: 6) {
                if mode == .ask, !held, text.isEmpty || voiceOpen {
                    MicKey(listening: listening, more: hasWords) {
                        if listening { return dictation.stop() }
                        spoke = true
                        dictation.start(into: $text)
                    }
                    .transition(.scale(scale: 0.8).combined(with: .opacity))
                }
                if mode == .ask ? !text.isEmpty || listening : open || !text.isEmpty, !held {
                    // A scale, never a fade: the ring is lime.
                    EnterKey(label: mode == .ask ? "Ask" : "Add", ready: hasWords, action: submit)
                        .transition(reduceMotion ? .identity : .scale(scale: 0.8))
                }
            }
        }
    }

    /// What was heard so far is what goes: nothing late may land after it.
    private func submit() {
        dictation.cancel()
        spoke = false
        onSubmit()
    }

    private var hasWords: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var leftKeyLabel: String {
        switch mode {
        case .capture: plusOpen ? "Close add options" : "Add options"
        case .ask: listening ? "Drop what you said" : plusOpen ? "Close" : "Add to your question"
        }
    }

    private var fieldLabel: String {
        switch mode {
        case .capture: "Add to \(captureTo)"
        case .ask: "Ask"
        }
    }

    private var submitLabel: SubmitLabel {
        switch mode {
        case .capture: .return
        case .ask: .send
        }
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
                .frame(width: 40, height: ShellMetrics.fieldKey)
                .background(FrostFieldKeyFace())
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.92))
        .accessibilityLabel("Stop")
    }
}
