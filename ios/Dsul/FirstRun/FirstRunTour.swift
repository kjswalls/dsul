import DsulCore
import SwiftUI

/// The F2 tour (mobile overhaul phase 6, mock #d-r16 "F2, card 1" to "card
/// 3"): three cards over the relay field under frost (the page colour at 64%),
/// each with a sample on frosted glass, then Next and Skip; the last says
/// Start (and, with nothing connected, Set up AI, which opens the web's
/// Settings > AI). Any ending lands on the empty Today (RootView). Shown over
/// the whole app while `SamplePlanner.tourDue`; its end is the account's
/// onboarding_completed, the web's flag (`endTour`).
///
/// A sideways swipe moves between cards. Reduce Motion: the field holds
/// still and the cards cross-fade. VoiceOver reads each card as its heading
/// and words, then the buttons; the sample is one element, "Example".
struct FirstRunTour: View {
    /// Start or Skip: the tour is over. `setUpAI` is true for Set up AI.
    var onFinish: (_ setUpAI: Bool) -> Void

    @Environment(SamplePlanner.self) private var planner
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var index = 0
    /// Which way the last step went, for the slide.
    @State private var forward = true

    private var cards: [FirstRun.Card] { FirstRun.cards(chatAvailable: planner.chatAvailable) }

    var body: some View {
        let cards = self.cards
        let card = cards[min(index, cards.count - 1)]
        ZStack(alignment: .top) {
            ShellColors.paper.ignoresSafeArea()
            backdrop
            GeometryReader { geo in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    brand
                        .padding(.top, 78 - 50)
                    TourSample(sample: card.sample)
                        .id(index)
                        .transition(slide)
                        .padding(.top, 34)
                    Spacer(minLength: 40)
                    words(card, count: cards.count)
                        .id(index)
                        .transition(slide)
                    buttons(card)
                        .padding(.top, 22)
                }
                .padding(.horizontal, 28)
                .padding(.bottom, 44)
                // At least the screen, so the words sit at the foot; taller
                // under large type, and then it scrolls.
                .frame(maxWidth: .infinity, minHeight: geo.size.height, alignment: .topLeading)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollIndicators(.hidden)
            }
        }
        // Large type grows the words, never past what a card can hold.
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .contentShape(Rectangle())
        .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { value in
            let dx = value.translation.width
            guard abs(dx) > 60, abs(dx) > abs(value.translation.height) else { return }
            step(dx < 0 ? 1 : -1)
        })
        .accessibilityAction(named: "Skip") { onFinish(false) }
    }

    /// The relay field across the top under frost, fading out before the words.
    private var backdrop: some View {
        ZStack {
            RelayField(focalX: [0.3, 0.6, 0.45][min(index, 2)], focalY: 0.3, pitch: 18, period: 8)
                .blur(radius: 3)
            ShellColors.paper.opacity(0.64)
        }
        .frame(height: 520)
        .mask {
            LinearGradient(stops: [
                .init(color: .black, location: 0),
                .init(color: .black, location: 0.5),
                .init(color: .clear, location: 1),
            ], startPoint: .top, endPoint: .bottom)
        }
        .ignoresSafeArea(edges: .top)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.6), value: index)
    }

    private var brand: some View {
        HStack(spacing: 8) {
            AskMark()
                .frame(width: 20, height: 20)
            Text("dsul")
                .font(.system(.title3, design: .serif).weight(.semibold))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("dsul")
        .accessibilityAddTraits(.isHeader)
    }

    private func words(_ card: FirstRun.Card, count: Int) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 6) {
                ForEach(0..<count, id: \.self) { i in
                    Capsule()
                        .fill(i == index ? Color.primary : Color.primary.opacity(0.15))
                        .frame(width: 18, height: 3)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Card \(index + 1) of \(count)")
            .padding(.bottom, 6)
            Text(card.title)
                .font(.system(.title, design: .serif).weight(.semibold))
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text(card.body)
                .font(.callout)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func buttons(_ card: FirstRun.Card) -> some View {
        HStack(spacing: 18) {
            TourKeycap(title: card.isLast ? "Start" : "Next") {
                if card.isLast { onFinish(false) } else { step(1) }
            }
            if card.offersSetUp {
                Button("Set up AI") { onFinish(true) }
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(Color.primary)
                    .accessibilityHint("Opens Settings on the web")
            } else if !card.isLast {
                Button("Skip") { onFinish(false) }
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .accessibilityHint("Ends the tour")
            }
        }
        .buttonStyle(.plain)
    }

    private var slide: AnyTransition {
        if reduceMotion { return .opacity }
        return .asymmetric(insertion: .move(edge: forward ? .trailing : .leading).combined(with: .opacity),
                           removal: .move(edge: forward ? .leading : .trailing).combined(with: .opacity))
    }

    private func step(_ by: Int) {
        let next = index + by
        guard next >= 0, next < cards.count else { return }
        forward = by > 0
        withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .snappy(duration: 0.35)) { index = next }
    }
}

/// The desktop keycap with its lime skirt (ShellBar's `ReturnKeycap`, wider,
/// with a word): the tour's one make action. The lime is its own fill, never
/// faded through a parent.
private struct TourKeycap: View {
    var title: String
    var action: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        Button(action: action) {
            Text(title)
                .font(.callout.weight(.semibold))
                .foregroundStyle(Color.primary)
                .padding(.horizontal, 22)
                .frame(minWidth: 80, minHeight: 44)
                .background {
                    ZStack {
                        shape.fill(Color.accentColor).offset(y: 3)
                        shape.fill(ShellColors.face)
                        shape.strokeBorder(Color.accentColor.mix(with: ShellColors.face, by: 0.4), lineWidth: 1)
                    }
                    .shadow(color: .black.opacity(0.08), radius: 3, y: 3)
                }
                .padding(.bottom, 3)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressScaleStyle(scale: 0.95))
    }
}

/// A card's sample on frosted glass: what the card is about, drawn with the
/// app's own rows. Decorative: VoiceOver hears "Example" and the card's words.
private struct TourSample: View {
    var sample: FirstRun.Card.Sample

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            content
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
            ZStack {
                shape.fill(.ultraThinMaterial)
                shape.fill(ShellColors.face.opacity(0.7))
                shape.strokeBorder(ShellColors.hairline, lineWidth: 0.5)
            }
            .shadow(color: .black.opacity(0.08), radius: 14, y: 6)
        }
        // A sample never grows with the type as far as the words do.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Example")
    }

    @ViewBuilder
    private var content: some View {
        switch sample {
        case .capture:
            label("From earlier \u{00B7} 1")
            row("Call the bank", trailing: "Fri", ghost: true)
            label("Today").padding(.top, 4)
            row("Pay rent")
            fieldSample.padding(.top, 6)
        case .braindump:
            label("Braindump \u{00B7} 3")
            row("Renew passport")
            row("Back up the laptop")
            row("Book a dentist cleaning")
        case .ask:
            label("Ask")
            Text("What can I drop today?")
                .font(.subheadline)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(ShellColors.well))
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.bottom, 8)
            label("Lighten today by two")
            change("Water the plants")
            change("Groceries")
        case .providers:
            label("Works with")
            FlowRow(items: FirstRun.providers)
                .padding(.top, 4)
        }
    }

    private func label(_ text: String) -> some View {
        Text(text)
            .font(.caption)
            .foregroundStyle(.secondary)
            .padding(.vertical, 4)
    }

    private func row(_ title: String, trailing: String? = nil, ghost: Bool = false) -> some View {
        HStack(spacing: 12) {
            RoundedRectangle(cornerRadius: 5, style: .continuous)
                .strokeBorder(Color.secondary.opacity(0.5),
                              style: StrokeStyle(lineWidth: 1.2, dash: ghost ? [3, 2] : []))
                .frame(width: 19, height: 19)
            Text(title)
                .font(.subheadline)
                .foregroundStyle(ghost ? Color.secondary : Color.primary)
            Spacer(minLength: 8)
            if let trailing {
                Text(trailing).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .frame(minHeight: 36)
    }

    private func change(_ title: String) -> some View {
        HStack {
            Text(title).font(.subheadline)
            Spacer(minLength: 8)
            Text("\u{2192} tomorrow").font(.footnote).foregroundStyle(.secondary)
        }
        .frame(minHeight: 32)
    }

    private var fieldSample: some View {
        HStack(spacing: 10) {
            Image(systemName: "plus")
                .font(.system(size: 13, weight: .semibold))
                .frame(width: 28, height: 28)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(ShellColors.well))
            Text("renew passport sometime")
                .font(.subheadline)
            Rectangle()
                .fill(Color.accentColor)
                .frame(width: 2, height: 16)
            Spacer(minLength: 0)
        }
        .padding(6)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(ShellColors.face))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(ShellColors.hairline, lineWidth: 0.5))
    }
}

/// Words in plain chips, wrapping onto as many lines as they need.
private struct FlowRow: View {
    var items: [String]

    var body: some View {
        FlowLayout(spacing: 8) {
            ForEach(items, id: \.self) { item in
                Text(item)
                    .font(.subheadline)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(Capsule().fill(ShellColors.well))
            }
        }
    }
}

/// A left-to-right wrapping layout.
private struct FlowLayout: Layout {
    var spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width {
                y += line + spacing
                x = 0
                line = 0
            }
            x += size.width + spacing
            line = max(line, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: min(widest, width), height: y + line)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, line: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > bounds.minX && x + size.width > bounds.maxX {
                y += line + spacing
                x = bounds.minX
                line = 0
            }
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            line = max(line, size.height)
        }
    }
}
