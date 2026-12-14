import DsulCore
import Observation
import SwiftUI

/// Where Ask's stack goes (R3): History, pushed from the top corner key.
enum AskRoute: Hashable, Sendable {
    case history
}

/// (Mobile overhaul R3) History's rows: GET /api/ai/conversations, page by
/// page, newest first (DsulCore `historyRows`), and a delete.
@Observable @MainActor
final class HistoryModel {
    enum Load: Equatable { case idle, loading, loaded, failed }

    private(set) var rows: [ConversationSummary] = []
    private(set) var load: Load = .idle
    private(set) var nextCursor: String? = nil
    /// Why the last delete didn't go, shown over the list.
    var deleteError: String? = nil
    @ObservationIgnored private var pages: [ConversationPage] = []
    @ObservationIgnored private var loadingMore = false

    init() {}

    /// The shots' and the tests' rows, with no server.
    init(preview: [ConversationSummary]) {
        rows = preview
        load = .loaded
    }

    func refresh(api: APIClient?) async {
        guard let api else {
            if load == .idle { load = .loaded }
            return
        }
        if rows.isEmpty { load = .loading }
        do {
            let page = try await api.conversations(cursor: nil)
            pages = [page]
            rows = historyRows(pages)
            nextCursor = page.nextCursor
            load = .loaded
        } catch {
            load = rows.isEmpty ? .failed : .loaded
        }
    }

    /// The next page, once the last row shows.
    func more(api: APIClient?) async {
        guard let api, let cursor = nextCursor, !loadingMore else { return }
        loadingMore = true
        defer { loadingMore = false }
        guard let page = try? await api.conversations(cursor: cursor) else { return }
        pages.append(page)
        rows = historyRows(pages)
        nextCursor = page.nextCursor
    }

    /// Deleted for good on the server, then gone from the list. Answers
    /// whether it went.
    func delete(_ id: UUID, api: APIClient?) async -> Bool {
        if let api {
            do {
                try await api.deleteConversation(id)
            } catch {
                deleteError = HistoryCopy.deleteFailed
                return false
            }
        }
        deleteError = nil
        rows.removeAll { $0.id == id }
        for i in pages.indices {
            pages[i].conversations.removeAll { $0.id == id }
            pages[i].starred.removeAll { $0.id == id }
        }
        return true
    }
}

/// History (R3, mock #d-r2's quiet key): the saved chats, newest first, each
/// its title and when it last moved. A tap opens it on Ask, where the next
/// question continues it; a swipe deletes it, after a confirm.
struct HistoryPage: View {
    @Environment(SamplePlanner.self) private var planner
    var thread: AskThread
    var onOpened: () -> Void
    @State private var model: HistoryModel
    @State private var asking: ConversationSummary? = nil

    init(thread: AskThread, preview: [ConversationSummary]? = nil, onOpened: @escaping () -> Void) {
        self.thread = thread
        self.onOpened = onOpened
        _model = State(initialValue: preview.map { HistoryModel(preview: $0) } ?? HistoryModel())
    }

    var body: some View {
        List {
            if let error = model.deleteError {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .listRowSeparator(.hidden)
            }
            switch model.load {
            case .idle, .loading where model.rows.isEmpty:
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .listRowSeparator(.hidden)
                    .accessibilityLabel("Loading your chats")
            case .failed:
                note(HistoryCopy.failed)
            default:
                if model.rows.isEmpty {
                    note(planner.isLive ? HistoryCopy.empty : HistoryCopy.sample)
                }
                ForEach(model.rows) { row in
                    rowView(row)
                        .onAppear {
                            if row.id == model.rows.last?.id {
                                Task { await model.more(api: planner.chatAPI) }
                            }
                        }
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .tint(Color.primary)
        .refreshable { await model.refresh(api: planner.chatAPI) }
        .task { await model.refresh(api: planner.chatAPI) }
        .pageChrome(title: HistoryCopy.title) {
            Color.clear.frame(width: ShellMetrics.keySize, height: ShellMetrics.keySize)
        }
        .confirmationDialog(HistoryCopy.deleteTitle, isPresented: deleting, titleVisibility: .visible,
                            presenting: asking) { row in
            Button("Delete", role: .destructive) {
                Task {
                    if await model.delete(row.id, api: planner.chatAPI) { thread.forget(row.id) }
                }
            }
            Button("Cancel", role: .cancel) { asking = nil }
        } message: { _ in
            Text(HistoryCopy.deleteMessage)
        }
    }

    private var deleting: Binding<Bool> {
        Binding(get: { asking != nil }, set: { if !$0 { asking = nil } })
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 8)
            .listRowSeparator(.hidden)
    }

    private func title(of row: ConversationSummary) -> String {
        if let itemId = row.itemId, let item = planner.item(itemId) { return item.title }
        return row.title.isEmpty ? HistoryCopy.untitled : row.title
    }

    private func rowView(_ row: ConversationSummary) -> some View {
        let name = title(of: row)
        let when = row.lastAt.map { HistoryWhen.words($0, zone: planner.timeZoneID) } ?? ""
        return Button {
            thread.open(row, title: row.itemId.flatMap { planner.item($0)?.title }, api: planner.chatAPI)
            onOpened()
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                if row.itemId != nil {
                    Image(systemName: "text.bubble")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .accessibilityHidden(true)
                }
                Text(name)
                    .font(.callout)
                    .foregroundStyle(Color.primary)
                    .lineLimit(2)
                Spacer(minLength: 8)
                Text(when)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
            }
            .padding(.vertical, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(when.isEmpty ? name : "\(name), \(when)")
        .accessibilityHint("Opens this chat")
        .accessibilityAction(named: Text("Delete")) { asking = row }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button("Delete", role: .destructive) { asking = row }
        }
    }
}

/// When a chat last moved, in the user's zone: the time today, Yesterday,
/// the weekday this week, else the date.
enum HistoryWhen {
    static func words(_ date: Date, zone: String, now: Date = Date()) -> String {
        var calendar = Calendar(identifier: .gregorian)
        let tz = TimeZone(identifier: zone) ?? .current
        calendar.timeZone = tz
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date),
                                           to: calendar.startOfDay(for: now)).day ?? 0
        var style: Date.FormatStyle
        switch days {
        case ..<1: style = Date.FormatStyle(date: .omitted, time: .shortened)
        case 1: return "Yesterday"
        case 2..<7: style = Date.FormatStyle().weekday(.wide)
        default:
            style = calendar.component(.year, from: date) == calendar.component(.year, from: now)
                ? Date.FormatStyle().month(.abbreviated).day() : Date.FormatStyle(date: .abbreviated, time: .omitted)
        }
        style.timeZone = tz
        return date.formatted(style)
    }
}
