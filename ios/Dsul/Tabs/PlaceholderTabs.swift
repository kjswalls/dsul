import SwiftUI

struct AskView: View {
    var body: some View {
        NavigationStack {
            ContentUnavailableView("Ask arrives later", systemImage: "sparkles",
                                   description: Text("Chat with your own model about your day."))
                .navigationTitle("Ask")
        }
    }
}

/// Every item by title, subtasks included. A tap opens the item's sheet
/// acting on TODAY: Search has no day of its own to act on. The query is
/// typed in bar D's field (RootView), which is Search's field on this tab.
struct SearchView: View {
    @Environment(SamplePlanner.self) private var planner
    var query: String = ""

    private var results: [SampleItem] {
        let all = planner.items
        guard !query.isEmpty else { return all }
        return all.filter { $0.title.localizedStandardContains(query) }
    }

    var body: some View {
        NavigationStack {
            List(results) { item in
                Button {
                    planner.open(item.id, day: .today)
                } label: {
                    Text(item.title)
                }
                .accessibilityHint("Opens details")
            }
            // A Button's title takes the tint, and the accent is lime, which
            // is a mark, never text.
            .tint(Color.primary)
            .scrollDismissesKeyboard(.immediately)
            .navigationTitle("Search")
        }
    }
}
