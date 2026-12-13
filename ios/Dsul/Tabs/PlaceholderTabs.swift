import DsulCore
import SwiftUI

/// Ask's home (mobile overhaul phase 5, mock #d-r2 "Ask, empty"): the AI's
/// mark and a short greeting by the user's clock and first name (DsulCore
/// `AskHome.greeting`, lib/ask-home.ts), with bar D's field asking "Ask
/// about your day". Shown only while the planner says chat is available
/// (`chatAvailable`); with nothing to answer, there is no Ask tab at all.
///
/// The phone can't send a question yet: chat runs on the web, whose routes
/// take a browser session. A question asked here is shown, copied, and the
/// web is one tap away; nothing is sent to a model from the phone. The
/// change card (C2) arrives with chat on the phone.
struct AskView: View {
    @Environment(SamplePlanner.self) private var planner
    @Environment(AuthStore.self) private var auth
    @Environment(\.openURL) private var openURL
    /// The last question typed in bar D's field on this tab, if any.
    var asked: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    TimelineView(.everyMinute) { context in
                        home(now: context.date)
                    }
                    if let asked {
                        handOff(asked)
                    }
                }
                .padding(.horizontal, 20)
                .frame(maxWidth: .infinity)
                .padding(.top, 120)
            }
            .scrollDismissesKeyboard(.immediately)
            .shellTopChrome {
                Color.clear.frame(width: ShellMetrics.keySize, height: ShellMetrics.keySize)
            } title: {
                Text("Ask").font(.headline)
            } trailing: {
                AvatarMenu(asKey: true)
            }
        }
    }

    private func home(now: Date) -> some View {
        VStack(spacing: 12) {
            AskMark()
                .frame(width: 28, height: 28)
                .accessibilityHidden(true)
            Text(greeting(now: now) + ".")
                .font(.system(.title2, design: .serif))
                .multilineTextAlignment(.center)
        }
        .accessibilityElement(children: .combine)
    }

    private func greeting(now: Date) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: planner.timeZoneID) ?? .current
        let parts = calendar.dateComponents([.hour, .minute], from: now)
        let minutes = (parts.hour ?? 12) * 60 + (parts.minute ?? 0)
        return AskHome.greeting(minutes: minutes, displayName: planner.isLive ? auth.session?.displayName : nil)
    }

    private func handOff(_ question: String) -> some View {
        VStack(alignment: .trailing, spacing: 12) {
            Text(question)
                .font(.callout)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(ShellColors.well))
                .frame(maxWidth: .infinity, alignment: .trailing)
            VStack(alignment: .leading, spacing: 8) {
                Text("The phone can\u{2019}t send questions yet. Yours is copied, so you can paste it into Ask on the web.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Open dsul on the web") {
                    if let url = AppConfig.endpoint("/", origin: AppConfig.apiOrigin) { openURL(url) }
                }
                .font(.subheadline.weight(.semibold))
                .tint(Color.primary)
                .accessibilityHint("Opens in Safari")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// The AI's mark, the aurora step (components/ai/ask-mark.tsx): a lime foot,
/// a middle tile 40% of the way to the ink, and an ink head, on a 16-unit
/// square. Drawn still; the lime is its own tile, never faded.
struct AskMark: View {
    var body: some View {
        Canvas { gc, size in
            let u = min(size.width, size.height) / 16
            func tile(_ x: Double, _ y: Double, _ side: Double, _ radius: Double) -> Path {
                Path(roundedRect: CGRect(x: x * u, y: y * u, width: side * u, height: side * u),
                     cornerRadius: radius * u, style: .continuous)
            }
            gc.fill(tile(0, 8, 8, 2), with: .color(.accentColor))
            gc.fill(tile(7, 3, 6, 1.5), with: .color(Color.accentColor.mix(with: .primary, by: 0.4)))
            gc.fill(tile(12, 0, 4, 1), with: .color(.primary))
        }
    }
}

/// Every item by title, subtasks included. A tap opens the item's page
/// (pushed on Search's own stack, RootView's `searchPath`) acting on TODAY: Search has no day of its own to act on. The query is
/// typed in bar D's field (RootView), which is Search's field on this tab.
/// No match says what was searched and offers to add it to today (mock
/// #d-r16, "Search, no match").
struct SearchView: View {
    @Environment(SamplePlanner.self) private var planner
    /// Search's page stack, RootView's: a result's page, and what it opens.
    @Binding var path: [OrganizeRoute]
    var query: String = ""
    /// Called once "Add <q> to today" has added it, so the field clears.
    var onAdded: () -> Void = {}

    private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var results: [SampleItem] {
        let all = planner.items
        guard !query.isEmpty else { return all }
        return all.filter { $0.title.localizedStandardContains(query) }
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if results.isEmpty && !trimmed.isEmpty {
                    noMatch
                } else {
                    ForEach(results) { item in
                        Button {
                            planner.open(item.id, day: .today)
                        } label: {
                            Text(item.title)
                        }
                        .accessibilityHint("Opens details")
                    }
                }
            }
            // A Button's title takes the tint, and the accent is lime, which
            // is a mark, never text.
            .tint(Color.primary)
            .scrollDismissesKeyboard(.immediately)
            .navigationTitle("Search")
            .navigationDestination(for: OrganizeRoute.self) { route in
                OrganizeDestination(route: route, path: $path)
            }
        }
    }
}

extension SearchView {
    /// "Nothing matches “dentst”." and the one thing to do about it.
    @ViewBuilder
    fileprivate var noMatch: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("Nothing matches \u{201C}\(trimmed)\u{201D}.")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
            Text("Search covers items and their subtasks, by title.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .listRowSeparator(.hidden)
        .accessibilityElement(children: .combine)
        Button {
            planner.captureToToday(trimmed)
            onAdded()
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "plus")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
                Text("Add \(Text(trimmed).bold()) to today")
                    .font(.callout)
            }
        }
        .accessibilityLabel("Add \(trimmed) to today")
    }
}
