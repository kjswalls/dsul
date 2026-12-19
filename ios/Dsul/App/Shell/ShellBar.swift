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

/// Bar D's four (or three) label-less icon tabs (slim tab bar, Kirby's picks
/// 2026-12-19, phone web's IconTabs): grey outline glyphs, the current one a
/// filled white glyph on a soft plate that slides across with a small
/// overshoot. Each tab has its own move as it becomes current: Today's rays
/// turn, Ask's sparkles ripple layer by layer, Organize's tiles turn, Search's
/// lens swings. None under Reduce Motion. A tap on the current tab calls
/// `onReselect`, which takes that tab back to its start, as the system tab
/// bar did. Folded (`onAdd` set), the + key stands at the front of the row.
struct ShellTabs: View {
    var tabs: [AppTab]
    @Binding var selection: AppTab
    var onReselect: (AppTab) -> Void
    /// The bar is folded: a ring + key at the front opens the field.
    var onAdd: (() -> Void)? = nil

    @Namespace private var plate
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Bumped per tab as it becomes current, to run its move once.
    @State private var moves: [AppTab: Int] = [:]

    var body: some View {
        HStack(spacing: tabs.count < 4 && onAdd == nil ? 34 : 0) {
            if let onAdd {
                AddRingKey(action: onAdd)
                    .frame(maxWidth: .infinity)
                    .transition(reduceMotion ? .opacity : .scale(scale: 0.6, anchor: .leading).combined(with: .opacity))
            }
            ForEach(tabs) { tab in
                button(tab)
                    .frame(maxWidth: tabs.count < 4 && onAdd == nil ? nil : .infinity)
            }
        }
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity)
        .sensoryFeedback(.selection, trigger: selection)
        .onChange(of: selection) { _, tab in
            guard !reduceMotion else { return }
            moves[tab, default: 0] += 1
        }
    }

    private func button(_ tab: AppTab) -> some View {
        let current = tab == selection
        return Button {
            if current {
                onReselect(tab)
            } else {
                withAnimation(reduceMotion ? nil : .spring(response: 0.38, dampingFraction: 0.72)) { selection = tab }
            }
        } label: {
            glyph(tab, current: current)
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
        case .today:
            image.symbolEffect(.rotate.byLayer, options: .nonRepeating, value: trigger)
        case .ask:
            image.symbolEffect(.bounce.byLayer, options: .nonRepeating, value: trigger)
        case .organize:
            image.symbolEffect(.rotate.clockwise, options: .nonRepeating, value: trigger)
        case .search:
            image.symbolEffect(.wiggle.counterClockwise, options: .nonRepeating, value: trigger)
        }
    }
}

/// The folded bar's + key (Kirby's pick, 2026-12-19: P5, a hairline ring,
/// where the field keeps its grey key; phone web's AddKey). A tap opens the
/// field with the caret in it and runs the aurora once round the ring, lime
/// into teal on the line, never a fill (A4's sweep, quick).
private struct AddRingKey: View {
    var action: () -> Void
    @State private var sweep: Double = -160
    @State private var sweeping = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        Button {
            if !reduceMotion {
                sweep = -160
                sweeping = true
                withAnimation(.easeInOut(duration: 0.38)) { sweep = 200 } completion: { sweeping = false }
            }
            action()
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Color.primary)
                .frame(width: 32, height: 32)
                .overlay(shape.strokeBorder(Color.primary.opacity(0.2), lineWidth: 1))
                .overlay {
                    if sweeping {
                        AngularGradient(stops: [
                            .init(color: .clear, location: 0),
                            .init(color: .accentColor, location: 0.11),
                            .init(color: ShellColors.auroraPair, location: 0.3),
                            .init(color: .clear, location: 0.45),
                        ], center: .center)
                        .rotationEffect(.degrees(sweep))
                        .mask(shape.strokeBorder(lineWidth: 1))
                        .allowsHitTesting(false)
                    }
                }
                .frame(width: ShellMetrics.tabWidth, height: ShellMetrics.tabHeight)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.92))
        .accessibilityLabel("Capture a thought")
        .accessibilityHint("Opens the field")
    }
}

/// Folds bar D as a Today view scrolls (phone web's useBarFold): down a few
/// points folds, up a little or back near the top opens. Apply to each Today
/// layout's own scroll view; RootView decides whether a fold may show (never
/// while the field holds text or the caret, never off Today).
struct FoldsShellBar: ViewModifier {
    @Environment(SamplePlanner.self) private var planner

    func body(content: Content) -> some View {
        content.onScrollGeometryChange(for: CGFloat.self) { geometry in
            geometry.contentOffset.y + geometry.contentInsets.top
        } action: { old, y in
            let folded: Bool
            if y < 12 {
                folded = false
            } else if y - old > 4 {
                folded = true
            } else if old - y > 8 {
                folded = false
            } else {
                return
            }
            guard folded != planner.barFolded else { return }
            withAnimation(.snappy(duration: 0.32)) { planner.barFolded = folded }
        }
    }
}

extension View {
    func foldsShellBar() -> some View { modifier(FoldsShellBar()) }
}

/// Bar D's field: 44pt tall with 16pt continuous corners, floating over the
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
                    .frame(width: ShellMetrics.fieldKey, height: ShellMetrics.fieldKey)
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
                            .frame(width: ShellMetrics.fieldKey, height: ShellMetrics.fieldKey)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
                }
            }
        }
        .padding(.horizontal, ShellMetrics.fieldInset)
        // The field is 44pt; past the largest non-accessibility size its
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
