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

    /// The tabs in bar D's row, after the + key (Kirby's pick R2,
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

/// Bar D's row (Kirby's picks 2026-12-21, phone web's IconTabs): the + key,
/// then label-less icon tabs, grey outline glyphs, the current one a filled
/// glyph on a soft plate that slides across with a small overshoot. Each tab
/// has its own move as it becomes current: Braindump's tray drops, Today's
/// rays turn, Ask's sparkles ripple layer by layer. None under Reduce Motion.
/// A tap on the current tab calls `onReselect`. A finger dragged along the
/// row scrubs: the plate follows it tab by tab, and lifting there picks
/// that tab (T2). With `selection` nil (Organize's page is over the row's
/// tabs) no tab has the plate.
///
/// The + key stands at the front: a hairline ring at rest; while the field
/// is open, or on Ask, the ring melts away and the + goes bold (Q3, `addLit`).
struct ShellTabs: View {
    var tabs: [AppTab]
    var selection: AppTab?
    var onSelect: (AppTab) -> Void
    var onReselect: (AppTab) -> Void
    var onAdd: () -> Void
    /// The field is open (or Ask's is the + key's): the ring melts away.
    var addLit = false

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
            AddRingKey(lit: addLit, action: onAdd)
                .frame(maxWidth: .infinity)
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
    /// lifting picks the tab under the finger. Over the + key the plate
    /// rests on the nearest tab.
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

    /// The tab under `x`: the row is equal slots after 12pt of padding, the
    /// first the + key's.
    private func tabUnder(_ x: CGFloat) -> AppTab? {
        guard !tabs.isEmpty, rowWidth > 24 else { return nil }
        let slot = (rowWidth - 24) / CGFloat(tabs.count + 1)
        let index = Int(((x - 12) / slot).rounded(.down)) - 1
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

/// The row's + key (Kirby's picks: P5 hairline ring 2026-12-19, Q3
/// 2026-12-21; phone web's AddKey). At rest a hairline ring; lit (the field
/// open, or on Ask) the ring melts outward and away and the + goes bold, so
/// it reads as on without taking a tab's plate. No aurora on it: that light
/// means AI activity.
private struct AddRingKey: View {
    var lit = false
    var action: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        Button(action: action) {
            Image(systemName: "plus")
                .font(.system(size: lit ? 17 : 16, weight: lit ? .heavy : .semibold))
                .foregroundStyle(Color.primary)
                .frame(width: 32, height: 32)
                .overlay(shape.strokeBorder(Color.primary.opacity(lit ? 0 : 0.2), lineWidth: 1)
                    .scaleEffect(lit ? 1.25 : 1))
                .animation(.snappy(duration: 0.28), value: lit)
                .frame(width: ShellMetrics.tabWidth, height: ShellMetrics.tabHeight)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.92))
        .accessibilityLabel("Capture a thought")
        .accessibilityAddTraits(lit ? .isSelected : [])
    }
}

/// Bar D's field: 44pt tall with 16pt continuous corners, floating over the
/// tabs (mock #d-r3 "Squared", #d-r17). On the left a plain grey key with 9pt
/// corners; on the right, once something is typed, the square ↵ keycap on its
/// lime skirt. A real field, so typing happens in place and the bar rides up
/// with the keyboard. On Today and Braindump it adds to the tab it is
/// opened on, and says so ("Add to Today"); what's typed also finds things
/// (RootView's `FieldMatches` above it), so there is no Search tab.
struct ShellField: View {
    enum Mode {
        /// What's typed goes to the tab's own list: today on Today, the
        /// braindump on Braindump (`captureTo`). The + key opens the
        /// capture sheet.
        case capture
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
    /// (2026-12-21) Where a capture lands, for the placeholder.
    var captureTo: String = "Today"

    /// Ask's mic (2026-12-16): shown while the field is empty or listening.
    @State private var dictation = Dictation()

    private var placeholder: String {
        switch mode {
        case .capture: "Add to \(captureTo)"
        case .ask: "Ask about your day"
        }
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: ShellMetrics.fieldCorner, style: .continuous)
        HStack(spacing: 6) {
            Button(action: onLeftKey) {
                Image(systemName: "plus")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(mode == .ask && !attachEnabled ? Color.secondary : Color.primary)
                    .frame(width: ShellMetrics.fieldKey, height: ShellMetrics.fieldKey)
                    .background(RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
                        .fill(ShellColors.well))
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressScaleStyle(scale: 0.92))
            .disabled(mode == .ask && !attachEnabled)
            .accessibilityLabel(leftKeyLabel)
            .accessibilityHint(mode == .capture ? "Opens the capture sheet" : "Adds a picture to your question")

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
                ReturnKeycap(label: mode == .ask ? "Ask" : "Add", action: onSubmit)
                    .transition(.scale(scale: 0.8).combined(with: .opacity))
            }
        }
        .padding(.horizontal, ShellMetrics.fieldInset)
        // The field is 44pt; past the largest non-accessibility size its
        // text would clip, so it stops growing there.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .frame(height: ShellMetrics.fieldHeight)
        .background {
            shape.fill(ShellColors.face)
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
        case .ask: "Add a picture"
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
                .frame(width: 40, height: ShellMetrics.fieldKey - 2)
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
                .frame(width: 40, height: ShellMetrics.fieldKey - 2)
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
