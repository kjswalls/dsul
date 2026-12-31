import DsulCore
import SwiftUI

/// One of the item page's moves (RowMovesModel's `FootKeyModel`).
typealias FootKey = FootKeyModel

/// The item page's foot (Kirby's F3 and N1, 2026-12-30; web
/// components/mobile/item-foot.tsx): bar D's own field, asking about this
/// item, over the item's moves drawn as bar D's tabs.
///
/// While the field has the caret the moves fold away under it, as the tabs do,
/// and what to ask first shows over it. The answer lands on the page, under
/// the subtasks (`ItemAnswers`). With nothing that answers chat there is no
/// field, only the moves. What the app has to say for a moment (a move's
/// Undo, a write that didn't save) tucks behind the field, as on Today.
struct ItemFoot: View {
    let item: SampleItem
    let keys: [FootKey]
    let asks: [ItemPageAsk]
    var thread: AskThread
    /// The page's, so a question half typed outlives a rename of the title.
    @Binding var text: String
    var asking: FocusState<Bool>.Binding
    /// The names have shown on this page already (`ItemMovesRow`).
    @Binding var namesShown: Bool
    let onMove: (FootKey) -> Void
    /// A question went out: the page follows its answer.
    let onAsked: () -> Void

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var plusOpen = false
    @State private var photosOpen = false
    @State private var cameraOpen = false
    /// Sent while the item's saved chat was still being looked up: it goes
    /// once that answers.
    @State private var held: String? = nil

    private var typing: Bool { asking.wrappedValue }
    private var hasField: Bool { planner.chatAvailable }

    /// How far the foot reaches up from the page's bottom edge.
    static func height(hasField: Bool, hasMoves: Bool, typing: Bool) -> CGFloat {
        if typing { return ShellMetrics.fieldAboveKeyboard + ShellMetrics.fieldOpenHeight + ShellMetrics.fieldToTabs + 36 }
        if hasMoves { return ShellMetrics.footHeight(hasField: hasField) }
        // An item that takes no move: the field alone, or nothing at all.
        return hasField ? ShellMetrics.tabsBottom + ShellMetrics.fieldHeight : 0
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            if !typing && (hasField || !keys.isEmpty) {
                ShellBackdrop(height: Self.height(hasField: hasField, hasMoves: !keys.isEmpty, typing: false)
                                + ShellMetrics.trayHeight - ShellMetrics.footHeight(hasField: true))
                    .transition(.opacity)
            }
            bar
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        .animation(.snappy(duration: 0.25), value: typing)
        .askPictures(thread, photosOpen: $photosOpen, cameraOpen: $cameraOpen)
        .onChange(of: typing) { _, now in
            planner.barHasKeyboard = now
        }
        .onChange(of: thread.opening) { _, opening in
            guard !opening, let question = held else { return }
            held = nil
            if text == question { text = "" }
            send(question)
        }
        // An edit takes an early question back; its words stay in the field.
        .onChange(of: text) { _, now in
            if now != held { held = nil }
        }
        .onDisappear { planner.barHasKeyboard = false }
    }

    private var bar: some View {
        VStack(spacing: ShellMetrics.fieldToTabs) {
            if hasField {
                if !thread.attachments.isEmpty {
                    AskAttachmentStrip(pictures: thread.attachments) { id in
                        withAnimation(reduceMotion ? nil : .snappy(duration: 0.2)) { thread.removeAttachment(id) }
                    }
                    .transition(.opacity)
                }
                if plusOpen {
                    plusMenu
                } else if typing, thread.isEmpty, !thread.opening, !asks.isEmpty {
                    askRow
                        .transition(.opacity)
                }
            }
            // No gap: the notice is tucked behind the field's top edge.
            VStack(spacing: 0) {
                notices
                if hasField { field }
            }
            if !typing && !keys.isEmpty {
                ItemMovesRow(keys: keys, namesShown: $namesShown, onMove: onMove)
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .bottom)))
            }
        }
        .padding(.horizontal, ShellMetrics.bottomRowInset)
        .padding(.bottom, typing ? ShellMetrics.fieldAboveKeyboard : ShellMetrics.tabsBottom)
        // As bar D: only its own field rides on the keyboard.
        .ignoresSafeArea(typing ? .container : [.container, .keyboard], edges: .bottom)
    }

    private var field: some View {
        ShellField(mode: .ask, text: $text, focused: asking,
                   onLeftKey: {
                       withAnimation(reduceMotion ? nil : .snappy(duration: 0.22)) { plusOpen.toggle() }
                   },
                   onSubmit: submit,
                   streaming: thread.isStreaming,
                   onStop: { thread.stop() },
                   attachEnabled: !thread.isStreaming,
                   answerer: planner.answererName,
                   plusOpen: plusOpen,
                   held: held != nil,
                   askPrompt: "Ask about this")
    }

    /// What to ask first: at most two, on one line that scrolls sideways where
    /// the words are longer than the phone is wide.
    private var askRow: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(asks) { ask in
                    Button {
                        asking.wrappedValue = false
                        send(ask.prompt)
                    } label: {
                        Text(ask.label)
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(Color.primary)
                            .padding(.horizontal, 12)
                            .frame(height: 34)
                            .background(.ultraThinMaterial,
                                        in: RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous))
                            .overlay {
                                RoundedRectangle(cornerRadius: ShellMetrics.innerKeyCorner, style: .continuous)
                                    .strokeBorder(ShellColors.frostRim, lineWidth: 0.5)
                            }
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(PressScaleStyle(scale: 0.95))
                }
            }
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .fixedSize(horizontal: false, vertical: true)
    }

    private var plusMenu: some View {
        AskPlusMenu(pictures: planner.aiTarget != .openclaw && thread.canAttachMore,
                    camera: CameraPicker.isAvailable,
                    items: planner.items,
                    projects: ItemSheetModel.projectChoices(planner.projectRecords),
                    onLibrary: {
                        closePlus()
                        asking.wrappedValue = false
                        photosOpen = true
                    },
                    onCamera: {
                        closePlus()
                        asking.wrappedValue = false
                        cameraOpen = true
                    },
                    onItem: { title in
                        closePlus()
                        let lead = text.isEmpty || text.last?.isWhitespace == true ? text : text + " "
                        text = lead + "@" + title + " "
                        asking.wrappedValue = true
                    },
                    onProject: { project in
                        closePlus()
                        let members = projectAskMembers(planner.items, projectId: project.id, name: project.name)
                        text = projectAskText(name: project.name, members: members) + text
                        asking.wrappedValue = true
                    })
    }

    private func closePlus() {
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.22)) { plusOpen = false }
    }

    private func submit() {
        let question = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !question.isEmpty, !thread.isStreaming else { return }
        if thread.opening {
            held = text
            return
        }
        if plusOpen { closePlus() }
        text = ""
        asking.wrappedValue = false
        send(question)
    }

    private func send(_ question: String) {
        guard planner.chatAvailable, !thread.isStreaming else { return }
        asking.wrappedValue = false
        thread.send(question, planner: planner)
        onAsked()
    }

    // MARK: Notices

    /// One at a time, as RootView's: a write that didn't save, this item's
    /// move with its Undo, then a card's Do it.
    private var notices: some View {
        ZStack(alignment: .bottom) {
            notice
        }
        .frame(maxWidth: .infinity)
        .clippedBehindTheField()
        .padding(.horizontal, 16)
        .animation(reduceMotion ? nil : .timingCurve(0.2, 0.8, 0.2, 1, duration: 0.42),
                   value: [planner.banner?.id, planner.moveUndo?.id, thread.cardUndo?.id])
    }

    /// A move alone: a fade would fade the lime line with it.
    private var slide: AnyTransition { reduceMotion ? .identity : .move(edge: .bottom) }

    @ViewBuilder private var notice: some View {
        if let banner = planner.banner {
            TuckedNotice(symbol: banner.isError ? "exclamationmark.circle" : "checkmark", text: banner.text,
                         tone: banner.isError ? .bad : .done, wraps: true, showForVoiceOver: nil, speaks: false,
                         onHold: { planner.heldBanner = $0 ? banner.id : nil },
                         onDismiss: { leave { planner.dismissBanner(banner.id) } })
                .id(banner.id)
                .transition(slide)
        } else if let toast = planner.moveUndo, toast.itemId == item.id {
            TuckedNotice(symbol: toast.line.hasPrefix("Skipped") ? "forward.end" : "arrow.right", text: toast.line,
                         action: MoveUndoCopy.undo,
                         onAction: { leave { planner.undoMove(toast) } },
                         onDismiss: { leave { planner.dismissMoveUndo(toast.id) } })
                .id(toast.id)
                .transition(slide)
        } else if let toast = thread.cardUndo {
            TuckedNotice(symbol: "checkmark", text: toast.line, tone: .done, action: MoveUndoCopy.undo,
                         onAction: { leave { thread.undoCard(toast, planner: planner) } },
                         onDismiss: { leave { thread.dismissCardUndo(toast.id) } })
                .id(toast.id)
                .transition(slide)
        }
    }

    private func leave(_ change: () -> Void) {
        withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy(duration: 0.3), change)
    }
}

/// Braindump, Tomorrow, Pick a day and Skip as icons on bar D's own keys and
/// plate (`ShellTabs`). The plate and the filled icon mark where the item
/// lives now, so a tap slides it there.
///
/// Icons alone, so the name comes from the finger (N1): a press shows it in a
/// bubble over the key at once, sliding along the row reads the others,
/// lifting does the move and sliding off the row cancels. Only the moves this
/// kind of item takes are here (`footKeyModels`); one that is off for now says
/// why, and does nothing. The names also show under the icons
/// for a moment on the first few item pages opened on this phone.
struct ItemMovesRow: View {
    let keys: [FootKey]
    @Binding var namesShown: Bool
    let onMove: (FootKey) -> Void

    @Namespace private var plate
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage("dsul.itemMoveNames") private var opens = 0
    @State private var names = false
    /// The key a move couldn't be taken from, still saying why.
    @State private var why: String? = nil
    /// The finger on the row; the gesture clears it, cancelled or done.
    @GestureState private var finger: CGPoint? = nil
    @State private var size: CGSize = .zero

    /// How many item pages open with the names showing, and for how long.
    static let namesOpens = 3
    static let namesFor: Duration = .milliseconds(2400)
    /// How long a move that can't be taken keeps its name up.
    static let whyFor: Duration = .milliseconds(1400)
    /// How far above and below the row a finger may stray before the press is off.
    static let reachUp: CGFloat = 50
    static let reachDown: CGFloat = 30
    /// How far to either side of a key still counts as on it: few keys leave wide gaps.
    static let reachSide: CGFloat = 60

    private var over: FootKey? { finger.flatMap(key(at:)) }
    private var here: FootKey? { keys.first(where: \.here) }

    var body: some View {
        let over = over
        let plated = (over ?? here)?.id
        let said = over?.id ?? why
        HStack(spacing: 0) {
            ForEach(Array(keys.enumerated()), id: \.element.id) { index, key in
                keyView(key, plated: plated == key.id, lit: key.here || over?.id == key.id)
                    .frame(maxWidth: .infinity)
                    .overlay(alignment: keys.count > 1 && index == keys.count - 1 && !key.enabled ? .topTrailing : .top) {
                        if said == key.id {
                            bubble(key.saying)
                                .alignmentGuide(.top) { $0[.bottom] + 8 }
                        }
                    }
                    .zIndex(said == key.id ? 1 : 0)
            }
        }
        .padding(.horizontal, 12)
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
        .gesture(press)
        .sensoryFeedback(.selection, trigger: over?.id) { _, now in now != nil }
        .animation(reduceMotion ? nil : .spring(response: 0.38, dampingFraction: 0.72), value: plated)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: said)
        .animation(.easeOut(duration: 0.25), value: names)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Moves")
        .task {
            guard !namesShown, opens < Self.namesOpens else { return }
            namesShown = true
            opens += 1
            names = true
            try? await Task.sleep(for: Self.namesFor)
            names = false
        }
        .task(id: why) {
            guard why != nil else { return }
            try? await Task.sleep(for: Self.whyFor)
            if !Task.isCancelled { why = nil }
        }
    }

    private func keyView(_ key: FootKey, plated: Bool, lit: Bool) -> some View {
        let off = !key.enabled && !key.here
        return VStack(spacing: 2) {
            Image(systemName: key.systemImage)
                .symbolVariant(key.here ? .fill : .none)
                .font(.system(size: names ? 15 : 18, weight: key.here ? .semibold : .regular))
            if names {
                Text(key.word)
                    .font(.system(size: 10, weight: .medium))
                    .lineLimit(1)
                    .fixedSize()
                    .transition(.opacity)
            }
        }
        .foregroundStyle(lit ? Color.primary : Color.secondary)
        .opacity(off ? 0.5 : 1)
        .frame(width: ShellMetrics.tabWidth, height: ShellMetrics.tabHeight)
        .background {
            if plated {
                RoundedRectangle(cornerRadius: ShellMetrics.tabCorner, style: .continuous)
                    .fill(ShellColors.well)
                    .matchedGeometryEffect(id: "plate", in: plate)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(key.word))
        .accessibilityAddTraits(key.here ? [.isButton, .isSelected] : .isButton)
        .accessibilityHint(Text(off ? (key.why ?? "Not for this one") : ""))
        .accessibilityAction { tap(key) }
    }

    /// The name, in ink over the finger.
    private func bubble(_ words: String) -> some View {
        Text(words)
            .font(.footnote.weight(.medium))
            .foregroundStyle(ShellColors.paper)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Color.primary))
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .transition(.opacity)
    }

    private var press: some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .local)
            .updating($finger) { value, finger, _ in finger = value.location }
            .onChanged { _ in
                if why != nil { why = nil }
                if names { names = false }
            }
            .onEnded { value in
                if let key = key(at: value.location) { tap(key) }
            }
    }

    private func key(at point: CGPoint) -> FootKey? {
        Self.slot(at: point, in: size, count: keys.count).map { keys[$0] }
    }

    /// The key under `point`: the row is equal slots after 12pt of padding,
    /// and nothing once the finger is off it or far from any key.
    static func slot(at point: CGPoint, in size: CGSize, count: Int) -> Int? {
        guard count > 0, size.width > 24, point.y >= -reachUp, point.y <= size.height + reachDown,
              point.x >= 0, point.x <= size.width else { return nil }
        let width = (size.width - 24) / CGFloat(count)
        let index = min(max(Int(((point.x - 12) / width).rounded(.down)), 0), count - 1)
        return abs(point.x - 12 - width * (CGFloat(index) + 0.5)) <= reachSide ? index : nil
    }

    private func tap(_ key: FootKey) {
        // Already there. Pick a day still opens, to pick another.
        if key.here && key.id != FootKeys.pickDay { return }
        if key.enabled { onMove(key) } else { why = key.id }
    }
}

/// The item's conversation on its page, under the subtasks: what was asked
/// before, and the answer to what is asked in the foot's field.
struct ItemAnswers: View {
    var thread: AskThread

    var body: some View {
        if !thread.isEmpty || thread.openError != nil {
            VStack(alignment: .leading, spacing: 18) {
                Rectangle()
                    .fill(ShellColors.hairline)
                    .frame(height: 0.5)
                    .accessibilityHidden(true)
                if thread.hasEarlier {
                    Text(HistoryCopy.earlier)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                ForEach(thread.messages) { message in
                    AskMessageView(message: message, thread: thread)
                }
                if let error = thread.openError {
                    Label(error, systemImage: "exclamationmark.circle")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.top, 6)
        }
    }
}
