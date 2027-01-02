import DsulCore
import SwiftUI

/// Ask (mobile overhaul phase 5; R2-4 sends for real). A blank chat is the
/// frosted relay field (`AskGlow`) and a short greeting by the user's clock and first name
/// (`AskBlank`, DsulCore `AskHome.greeting`), with two suggestions over bar
/// D's field (`AskOpenerChips`, RootView's). Shown only while the planner says something answers
/// chat (`chatAvailable`); with nothing to answer, there is no Ask tab at all.
///
/// A question goes to POST /api/chat with the app's token (`AskThread`) and
/// the reply streams in under it: the question in a bubble, the reply as
/// plain text, what the AI looked up above it, a failure as one plain line.
/// A reply that offers changes carries the change card (C2, `ChangeCard`).
/// Bar D's ↵ keycap becomes Stop while a reply is coming. Opened from an
/// item ("Ask about this"), the thread is about that item (`focusItemId`).
struct AskView: View {
    @Environment(SamplePlanner.self) private var planner
    @Environment(AuthStore.self) private var auth
    var thread: AskThread
    /// (R3) Ask's stack: History.
    @State private var path: [AskRoute] = []
    /// (R3) The shots' History rows, with no server.
    var historyPreview: [ConversationSummary]? = nil

    var body: some View {
        NavigationStack(path: $path) {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 18) {
                        if blank {
                            TimelineView(.everyMinute) { context in
                                home(now: context.date)
                            }
                        } else {
                            if let title = thread.focusTitle {
                                aboutLine(title)
                                    .padding(.top, 112)
                            } else {
                                Color.clear.frame(height: 104)
                            }
                            if thread.hasEarlier {
                                Text(HistoryCopy.earlier)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            ForEach(thread.messages) { message in
                                AskMessageView(message: message, thread: thread)
                                    .id(message.id)
                            }
                            if thread.opening {
                                ProgressView()
                                    .accessibilityLabel("Opening the chat")
                            }
                            if let error = thread.openError {
                                Label(error, systemImage: "exclamationmark.circle")
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                            }
                            Color.clear.frame(height: 1).id(AskView.bottom)
                        }
                    }
                    .padding(.horizontal, 20)
                    .frame(maxWidth: .infinity)
                }
                .scrollDismissesKeyboard(.immediately)
                .onChange(of: thread.messages) { _, _ in
                    withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo(AskView.bottom, anchor: .bottom) }
                }
            }
            .navigationDestination(for: AskRoute.self) { route in
                switch route {
                case .history:
                    HistoryPage(thread: thread, preview: historyPreview) { path = [] }
                }
            }
            .background(alignment: .top) { if blank { AskGlow() } }
            // Today's line (round 9): "Ask" on the left, History, New chat
            // and the avatar as bare icons on the right.
            .shellTopChrome(band: blank ? .none : .fade, line: true) {
                EmptyView()
            } title: {
                // I4: the mark, "Ask", and where you are in grey.
                TabTitle(name: "Ask", place: thread.focusTitle) {
                    AskMark(ink: true)
                }
                .padding(.leading, 6)
            } trailing: {
                HStack(spacing: 0) {
                    // (R3) History, the quiet key: the saved chats.
                    Button {
                        path = [.history]
                    } label: {
                        PageKeyLabel(systemImage: "clock.arrow.circlepath")
                    }
                    .buttonStyle(PressScaleStyle(scale: 0.94))
                    .accessibilityLabel(HistoryCopy.title)
                    .accessibilityHint("Your saved chats")
                    .accessibilityShowsLargeContentViewer {
                        Label(HistoryCopy.title, systemImage: "clock.arrow.circlepath")
                    }
                    if !(thread.isEmpty && thread.focusTitle == nil) {
                        Button {
                            withAnimation(.snappy) {
                                thread.clearFocus()
                                thread.startOver()
                            }
                        } label: {
                            PageKeyLabel(systemImage: "square.and.pencil")
                        }
                        .buttonStyle(PressScaleStyle(scale: 0.94))
                        .accessibilityLabel("New chat")
                    }
                    AvatarMenu(asKey: true)
                }
                // On the line alone, so History's page keeps its own keys.
                .environment(\.keysBare, true)
            }
        }
    }

    /// Nothing asked and nothing coming: the blank page.
    private var blank: Bool { thread.isEmpty && !thread.opening && thread.openError == nil }

    private static let bottom = "ask.bottom"

    private func home(now: Date) -> some View {
        let name = planner.isLive ? auth.session?.displayName : nil
        return AskBlank(greeting: AskHome.greeting(minutes: planner.minutesNow(now), displayName: name))
    }

    /// "About Dentist": the item this conversation is about.
    private func aboutLine(_ title: String) -> some View {
        HStack(spacing: 6) {
            Image(systemName: "text.bubble")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            Text("About \(Text(title).bold())")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Capsule().fill(ShellColors.well))
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }
}

/// One message on Ask's thread: the user's question in a bubble on the
/// right; a reply as plain text on the left, what the AI looked up above it,
/// a failure as one plain line, and its change card under it.
struct AskMessageView: View {
    @Environment(SamplePlanner.self) private var planner
    var message: AskMessage
    var thread: AskThread

    var body: some View {
        switch message.role {
        case .user:
            VStack(alignment: .trailing, spacing: 6) {
                if message.imageCount > 0 || !message.pictures.isEmpty {
                    AskSentPictures(pictures: message.pictures, count: max(message.imageCount, message.pictures.count))
                        .padding(.leading, 48)
                }
                userBubble
            }
        case .reply:
            reply
        }
    }

    private var userBubble: some View {
            Text(message.text)
                .font(.callout)
                .textSelection(.enabled)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(ShellColors.well))
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.leading, 48)
                .accessibilityLabel("You: \(message.text)")
    }

    private var reply: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !message.actions.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(Array(message.actions.enumerated()), id: \.offset) { _, line in
                        Text(line)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            if !message.text.isEmpty {
                Text(message.text)
                    .font(.callout)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                if message.status == .streaming {
                    ReplyVin(mood: .writing)
                        .accessibilityHidden(true)
                }
            } else if message.status == .streaming {
                ReplyVin(mood: message.actions.isEmpty ? nil : .researching)
                    .accessibilityElement()
                    .accessibilityLabel("Answering")
            }
            if let line = message.errorLine, message.status == .failed {
                Label(line, systemImage: "exclamationmark.circle")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if message.status == .stopped {
                Text(ChatCopy.stopped)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            if let card = message.card, card.state != .dismissed {
                ChangeCard(card: card,
                           onToggle: { index in thread.toggleRow(index, in: message.id) },
                           onApply: { withAnimation(.snappy) { thread.applyCard(in: message.id, planner: planner) } },
                           onDismiss: { withAnimation(.snappy) { thread.dismissCard(in: message.id) } })
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The change card (C2, mock #d-r3 / #d-r2; the desktop proposal card's
/// `rows` look, components/ai/proposal-card.tsx): the mark and the summary,
/// one row per change with a tick each (ink when kept, a ring when dropped:
/// a choice, not a state), and a footer band with the one action (lime, the
/// screen's make action) and Not now. A row the phone has no write for shows
/// no tick and says "Do this one on your computer"; with no row it can
/// apply, the card offers only Not now.
struct ChangeCard: View {
    var card: AskCard
    var onToggle: (Int) -> Void
    var onApply: () -> Void
    var onDismiss: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        VStack(alignment: .leading, spacing: 0) {
            header
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
            ForEach(card.rows) { row in
                Divider()
                rowView(row)
            }
            Divider()
            foot
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(ShellColors.well.opacity(0.6))
        }
        .background(shape.fill(ShellColors.face))
        .clipShape(shape)
        .overlay(shape.strokeBorder(ShellColors.hairline, lineWidth: 0.5))
        .shadow(color: .black.opacity(0.05), radius: 6, y: 3)
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 8) {
            AskMark()
                .frame(width: 16, height: 16)
                .padding(.top, 2)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(card.draft.summary)
                    .font(.subheadline.weight(.semibold))
                if let rationale = card.draft.rationale, !rationale.isEmpty {
                    Text(rationale)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func rowView(_ row: ProposalRow) -> some View {
        let kept = card.kept.contains(row.index)
        let open = card.state == .open
        Button {
            onToggle(row.index)
        } label: {
            HStack(alignment: .center, spacing: 12) {
                tick(row: row, kept: kept)
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.text)
                        .font(.subheadline)
                        .foregroundStyle(row.canApply && kept ? Color.primary : Color.secondary)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    if let hold = row.hold {
                        Text(hold.line)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!row.canApply || !open)
        .accessibilityAddTraits(row.canApply && kept ? .isSelected : [])
        .accessibilityHint(row.canApply && open ? (kept ? "Leaves this one out" : "Puts this one back in") : "")
    }

    @ViewBuilder
    private func tick(row: ProposalRow, kept: Bool) -> some View {
        if row.canApply {
            ZStack {
                if kept {
                    Circle().fill(Color.primary)
                    Image(systemName: "checkmark")
                        .font(.system(size: 9, weight: .heavy))
                        .foregroundStyle(ShellColors.face)
                } else {
                    Circle().strokeBorder(Color.secondary.opacity(0.6), lineWidth: 1)
                }
            }
            .frame(width: 18, height: 18)
            .accessibilityHidden(true)
        } else {
            Color.clear.frame(width: 18, height: 18)
        }
    }

    @ViewBuilder
    private var foot: some View {
        switch card.state {
        case .undone:
            Text(CardUndoCopy.undone)
                .font(.footnote)
                .foregroundStyle(.secondary)
        case .applied(let n):
            HStack(spacing: 6) {
                Image(systemName: "checkmark")
                    .font(.footnote.weight(.bold))
                    .foregroundStyle(Color.accentColor)
                    .accessibilityHidden(true)
                Text(n == 1 ? "Done. 1 change made." : "Done. \(n) changes made.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
        default:
            HStack(spacing: 8) {
                if card.anyApplicable {
                    makeButton
                }
                Spacer(minLength: 0)
                Button("Not now", action: onDismiss)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .buttonStyle(.plain)
                    .frame(minHeight: 32)
            }
        }
    }

    private var makeButton: some View {
        let label = card.actionLabel
        let nothing = card.kept.isEmpty
        let destructive = card.rows.count == 1 && card.rows[0].operation.isDestructive
        let shape = RoundedRectangle(cornerRadius: 9, style: .continuous)
        return Button(action: onApply) {
            Text(label)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(nothing ? Color.secondary : (destructive ? Color.white : Color.black))
                .padding(.horizontal, 12)
                .frame(minHeight: 32)
                .background(shape.fill(nothing ? ShellColors.well : (destructive ? Color.red : Color.accentColor)))
        }
        .buttonStyle(PressScaleStyle(scale: 0.96))
        .disabled(nothing)
    }
}

/// The AI's mark, the aurora step (components/ai/ask-mark.tsx): a lime foot,
/// a middle tile 40% of the way to the ink, and an ink head, on a 16-unit
/// square. Drawn still; the lime is its own tile, never faded. Unlit (nothing
/// answers yet), it is three grey tiles with no lime at all.
struct AskMark: View {
    var lit = true
    /// One ink, the text colour round it (web AskMarkIcon), for a title.
    var ink = false
    /// How far each tile is lifted, in the mark's 16 units (`AskMarkHopping`).
    var lift: [Double] = [0, 0, 0]

    var body: some View {
        Canvas { gc, size in
            let u = min(size.width, size.height) / 16
            func tile(_ x: Double, _ y: Double, _ side: Double, _ radius: Double) -> Path {
                Path(roundedRect: CGRect(x: x * u, y: y * u, width: side * u, height: side * u),
                     cornerRadius: radius * u, style: .continuous)
            }
            let grey = Color.secondary
            if ink {
                for t in [tile(0, 8 - lift[0], 8, 2), tile(7, 3 - lift[1], 6, 1.5), tile(12, 0 - lift[2], 4, 1)] {
                    gc.fill(t, with: .color(.primary))
                }
                return
            }
            gc.fill(tile(0, 8 - lift[0], 8, 2), with: .color(lit ? .accentColor : grey))
            gc.fill(tile(7, 3 - lift[1], 6, 1.5),
                    with: .color(lit ? Color.accentColor.mix(with: .primary, by: 0.4) : grey))
            gc.fill(tile(12, 0 - lift[2], 4, 1), with: .color(lit ? .primary : grey))
        }
    }
}

/// The unlit mark while dsul finds your AI (app/globals.css `ask-mark-hop`):
/// its grey tiles hop up in turn. Still under Reduce Motion.
struct AskMarkHopping: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: reduceMotion)) { context in
            AskMark(lit: false, lift: reduceMotion ? [0, 0, 0] : Self.lift(at: context.date))
        }
    }

    /// One hop in the first 40% of a 1.5 second turn, each tile 0.16s after
    /// the one before it.
    private static func lift(at date: Date) -> [Double] {
        [0.0, 0.16, 0.32].map { delay in
            let turn = (date.timeIntervalSinceReferenceDate - delay).truncatingRemainder(dividingBy: 1.5) / 1.5
            return turn < 0.4 ? 2.5 * sin(turn / 0.4 * .pi) : 0
        }
    }
}

/// What Ask says while the planner still owes the answer to "does anything
/// answer chat" (lib/ask-wait.ts, Kirby's pick C, 2026-12-23): the field's own
/// hint, then a plain line over it when no answer came.
enum AskWait: Equatable {
    case first, still, failed

    static let stillAfter: Duration = .seconds(3)
    static let failedAfter: Duration = .seconds(15)
    static let failedLine = "Can\u{2019}t reach your AI right now."
    static let heldLine = "Sends once your AI is here"

    /// The field's hint, nil when it says what it always does.
    var hint: String? {
        switch self {
        case .first: "Finding your AI\u{2026}"
        case .still: "Still finding your AI\u{2026}"
        case .failed: nil
        }
    }
}

/// The line over Ask's field: no answer, with an underlined Try again.
struct AskWaitFailedLine: View {
    var onRetry: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Text(AskWait.failedLine)
            Button(action: onRetry) {
                Text("Try again")
                    .underline()
                    .padding(.vertical, 8)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Spacer(minLength: 0)
        }
        .font(.footnote)
        .foregroundStyle(Color.primary)
        .padding(.horizontal, 8)
    }
}

/// vin at work on a reply (mascot round 13, Kirby 2027-01-02; web
/// chat-transcript.tsx `ReplyVin`): thinking before a word arrives, his two
/// thinking moves taking turns every 5s (eyes drifting up, then a hand on his
/// chin); researching once the AI has looked something up; writing under the
/// words while they stream in. The padding is his props' room.
struct ReplyVin: View {
    /// Nil: thinking, in turns.
    var mood: MascotMood?

    var body: some View {
        TimelineView(.periodic(from: .now, by: 5)) { context in
            let turn = Int(context.date.timeIntervalSinceReferenceDate / 5) % 2
            FrostMascot(size: 28, mood: mood ?? (turn == 0 ? .thinking : .pondering))
        }
        .frame(width: 28, height: 28)
        .padding(.vertical, 8)
        .padding(.trailing, 8)
        .padding(.leading, 2)
    }
}
