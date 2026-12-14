import DsulCore
import Foundation
import Observation

/// One message on Ask's thread.
struct AskMessage: Identifiable, Hashable {
    enum Role: Hashable { case user, reply }
    enum Status: Hashable { case streaming, complete, stopped, failed }

    let id: UUID
    var role: Role
    var text: String
    var status: Status = .complete
    /// What a failed reply says on screen: the server's copy or ours. Never
    /// saved and never sent back to a model.
    var errorLine: String? = nil
    /// The chat code a failed reply is saved with.
    var errorCode: String? = nil
    /// What the AI looked up while answering.
    var actions: [String] = []
    /// The reply's change card, when it offered one.
    var card: AskCard? = nil
    /// The question this reply answers.
    var replyTo: UUID? = nil
}

/// A change card (C2) under a reply: its rows, which are ticked, and how it
/// ended.
struct AskCard: Hashable {
    enum State: Hashable { case open, applied(Int), dismissed }

    var draft: ProposalDraft
    var rows: [ProposalRow]
    /// Ticked rows, by index: every row that can apply, to start with (the
    /// web's "all in by default").
    var kept: Set<Int>
    var state: State = .open

    init(draft: ProposalDraft, world: ProposalWorld) {
        self.draft = draft
        rows = proposalRows(draft, world)
        kept = Set(rows.filter(\.canApply).map(\.index))
    }

    var actionLabel: String { proposalActionLabel(rows: rows, kept: kept) }
    var anyApplicable: Bool { rows.contains(where: \.canApply) }
}

/// Ask on the iPhone (mobile overhaul R2-4): one thread, sent to POST
/// /api/chat with the app's Bearer token and streamed in; each finished turn
/// saved once (POST /api/ai/conversations/<id>/turns); a reply's change card
/// applied row by row through the planner's own writes (PlannerSync, the
/// /api/app intents), and its tally PATCHed once. The conversation id is made
/// here, so a retry of a save lands once. The thread lives in memory only:
/// History on the phone is a follow-up (the list and thread routes are still
/// browser-only).
@Observable @MainActor
final class AskThread {
    private(set) var messages: [AskMessage] = []
    /// The conversation every turn of this thread saves into.
    private(set) var conversationId = UUID()
    /// The item Ask was opened from, when it was (an item conversation).
    private(set) var focusItem: UUID? = nil
    private(set) var focusTitle: String? = nil
    /// Has the conversation been written yet (`create` goes on the first).
    @ObservationIgnored private var created = false
    /// The turns route said 503 `unavailable` (no Retry-After): migration 057
    /// is missing, so saving is off for the session. An `auth_unavailable`
    /// blip never sets it.
    @ObservationIgnored private var savingOff = false
    /// How long a blipped save waits before its one retry.
    static let blipRetryDelay: Double = 5
    @ObservationIgnored private var streamTask: Task<Void, Never>? = nil

    var isStreaming: Bool { messages.last?.status == .streaming }
    var isEmpty: Bool { messages.isEmpty }

    init() {}

    /// A thread with messages already in it (the sample's and the shots').
    init(preview: [AskMessage]) {
        messages = preview
    }

    // MARK: Starting over

    /// A new conversation, for the same item or none.
    func startOver() {
        stop()
        messages = []
        conversationId = UUID()
        created = false
    }

    /// Ask opened from an item: a new conversation about it, unless this one
    /// already is.
    func focus(on item: UUID, title: String) {
        guard focusItem != item else { return }
        startOver()
        focusItem = item
        focusTitle = title
    }

    /// Back to Ask's home with no item.
    func clearFocus() {
        guard focusItem != nil else { return }
        startOver()
        focusItem = nil
        focusTitle = nil
    }

    // MARK: Sending

    /// Sends `text` as the next question, streaming the reply in. One at a
    /// time: a question while a reply is coming is refused (the field's key
    /// is Stop meanwhile).
    func send(_ raw: String, planner: SamplePlanner) {
        let text = clipChatText(raw.trimmingCharacters(in: .whitespacesAndNewlines), ChatLimits.userChars)
        guard !text.isEmpty, !isStreaming else { return }
        let user = AskMessage(id: UUID(), role: .user, text: text)
        let reply = AskMessage(id: UUID(), role: .reply, text: "", status: .streaming, replyTo: user.id)
        let transcript = outgoing() + [ChatWireMessage(role: "user", content: text)]
        messages.append(user)
        messages.append(reply)
        guard let api = planner.chatAPI, let owner = planner.userId, let target = planner.aiTarget else {
            sampleReply(to: reply.id, planner: planner)
            return
        }
        let body = ChatRequestBody(messages: transcript, target: target, conversationId: conversationId,
                                   focusItemId: focusItem, timeZone: TimeZone.current.identifier)
        streamTask = Task { [weak self] in
            await self?.run(body, replyId: reply.id, api: api, planner: planner)
            guard let self else { return }
            self.finish(replyId: reply.id, owner: owner, target: target, api: api)
        }
    }

    /// Stop: the connection closes (the server aborts the provider call),
    /// and what came so far stays as a stopped reply.
    func stop() {
        streamTask?.cancel()
        streamTask = nil
        if let i = messages.lastIndex(where: { $0.status == .streaming }) {
            messages[i].status = .stopped
        }
    }

    /// The transcript sent with the next question: what was said, never an
    /// error line (lib/conversations-store.ts `outgoingTurns`).
    private func outgoing() -> [ChatWireMessage] {
        messages.compactMap { m in
            guard !m.text.isEmpty else { return nil }
            return ChatWireMessage(role: m.role == .user ? "user" : "assistant", content: m.text)
        }
    }

    private func run(_ body: ChatRequestBody, replyId: UUID, api: APIClient, planner: SamplePlanner) async {
        do {
            let open = try await api.openChat(body)
            guard open.status == 200, let lines = open.lines else {
                fail(replyId, body: open.body, status: open.status)
                return
            }
            var reader = ChatStreamReader()
            for try await line in lines {
                if Task.isCancelled { return }
                for frame in reader.feed(line + "\n") { take(frame, replyId: replyId, planner: planner) }
                if reader.isDone { break }
            }
            if !reader.isDone {
                for frame in reader.finish() { take(frame, replyId: replyId, planner: planner) }
            }
            settle(replyId)
        } catch is CancellationError {
            return
        } catch {
            if Task.isCancelled { return }
            // Offline, or the server down: say so. Signed out or refused
            // twice: a plain failure.
            let offline = (error as? APIError).map { $0 == .unavailable } ?? true
            update(replyId) { m in
                m.status = .failed
                m.errorCode = "client"
                m.errorLine = offline ? ChatCopy.offline : ChatCopy.failed
            }
        }
    }

    private func take(_ frame: ChatFrame, replyId: UUID, planner: SamplePlanner) {
        update(replyId) { m in
            guard m.status == .streaming else { return }
            switch frame {
            case .action(let line): m.actions.append(line)
            case .content(let piece):
                m.text = clipChatText(m.text + piece, ChatLimits.replyChars)
            case .proposal(let draft):
                // Drawn as nothing when the card didn't parse, and one card a turn.
                if let draft, m.card == nil { m.card = AskCard(draft: draft, world: planner.proposalWorld) }
            case .error(let message, let code):
                m.status = .failed
                m.errorCode = code ?? "upstream"
                m.errorLine = message.isEmpty ? ChatCopy.line(for: code) : message
            case .done: break
            }
        }
    }

    /// The stream ended: a reply still marked streaming is complete, or, with
    /// nothing said and no card, an empty answer.
    private func settle(_ replyId: UUID) {
        update(replyId) { m in
            guard m.status == .streaming else { return }
            if m.text.isEmpty && m.card == nil {
                m.status = .failed
                m.errorCode = "empty"
                m.errorLine = ChatCopy.empty
            } else {
                m.status = .complete
            }
        }
    }

    private func fail(_ replyId: UUID, body: Data, status: Int) {
        var message: String? = nil
        var code: String? = nil
        if let object = try? JSONSerialization.jsonObject(with: body, options: []),
           let json = object as? [String: Any] {
            message = json["error"] as? String
            code = json["code"] as? String
        }
        if status == 204 { code = "client" }
        update(replyId) { m in
            m.status = .failed
            m.errorCode = code ?? "server"
            m.errorLine = (message?.isEmpty == false ? message : nil) ?? ChatCopy.line(for: code)
        }
    }

    private func update(_ id: UUID, _ change: (inout AskMessage) -> Void) {
        guard let i = messages.firstIndex(where: { $0.id == id }) else { return }
        change(&messages[i])
    }

    // MARK: Saving

    /// Saves the finished turn once: the question and its reply, the code
    /// rather than the copy on a failed reply, the question alone when a
    /// stop came before any words.
    private func finish(replyId: UUID, owner: UUID, target: ChatTarget, api: APIClient) {
        streamTask = nil
        guard !savingOff,
              let reply = messages.first(where: { $0.id == replyId }),
              let userId = reply.replyTo,
              let user = messages.first(where: { $0.id == userId })
        else { return }
        let status: ReplyStatus = switch reply.status {
        case .failed: .error
        case .stopped, .streaming: .stopped
        case .complete: .complete
        }
        let turn = TurnSaveBody.turn(
            user: .user(id: user.id, content: user.text),
            reply: .reply(id: reply.id, to: user.id, content: reply.text, status: status, errorCode: reply.errorCode,
                          answerer: target, actions: reply.actions))
        let create = created ? nil : TurnSaveBody.Create(itemId: focusItem, title: focusItem == nil ? "" : (focusTitle ?? ""))
        let body = TurnSaveBody(ownerId: owner, create: create, messages: turn)
        let conversation = conversationId
        Task { [weak self] in
            await self?.save(body, to: conversation, api: api, retried: false)
        }
    }

    private func save(_ body: TurnSaveBody, to conversation: UUID, api: APIClient, retried: Bool,
                      blipRetried: Bool = false) async {
        guard let answer = try? await api.saveTurn(conversation: conversation, body) else { return }
        switch answer {
        case .saved:
            if conversation == conversationId { created = true }
        case .latchOff:
            savingOff = true
        case .dropped:
            break
        case .blip:
            // Auth could not be asked (`auth_unavailable`), or a bare 5xx:
            // try once more a little later. The ids are minted here, so a
            // second landing is `inserted: 0`. Never a latch.
            guard !blipRetried, !savingOff else { return }
            try? await Task.sleep(for: .seconds(Self.blipRetryDelay))
            guard !savingOff else { return }
            await save(body, to: conversation, api: api, retried: retried, blipRetried: true)
        case .rebind(let existing):
            // The item already has its conversation: this thread is that one
            // from now on, and the turn goes there, without a create.
            guard !retried, conversation == conversationId else { return }
            conversationId = existing
            created = true
            var again = body
            again.create = nil
            await save(again, to: existing, api: api, retried: true)
        }
    }

    // MARK: The change card

    func toggleRow(_ index: Int, in messageId: UUID) {
        update(messageId) { m in
            guard var card = m.card, card.state == .open,
                  card.rows.first(where: { $0.index == index })?.canApply == true
            else { return }
            if card.kept.contains(index) { card.kept.remove(index) } else { card.kept.insert(index) }
            m.card = card
        }
    }

    func dismissCard(in messageId: UUID) {
        update(messageId) { m in m.card?.state = .dismissed }
    }

    /// Do it: each ticked row through the planner's writes, in order,
    /// optimistically (PlannerSync sends and, on a refusal, reverts each),
    /// re-checked against the planner as it is now; then the tally, once.
    func applyCard(in messageId: UUID, planner: SamplePlanner) {
        guard let card = messages.first(where: { $0.id == messageId })?.card, card.state == .open else { return }
        // The planner may have moved on since the card landed: plan again.
        let fresh = proposalRows(card.draft, planner.proposalWorld)
        let ticked = fresh.filter { card.kept.contains($0.index) && $0.canApply }
        guard !ticked.isEmpty else { return }
        for row in ticked {
            if let apply = row.apply { planner.applyProposal(apply) }
        }
        update(messageId) { m in m.card?.state = .applied(ticked.count) }
        let tally = tallyProposalOperations(ticked.map(\.operation))
        guard !tally.isEmpty, created, let api = planner.chatAPI else { return }
        let conversation = conversationId
        // An increment: a PATCH that failed is never sent again.
        Task { try? await api.addChanges(conversation: conversation, tally) }
    }

    // MARK: The sample

    /// The sample planner has no model behind it: Ask answers with an
    /// example of a change card over the sample's own rows, said plainly.
    private func sampleReply(to replyId: UUID, planner: SamplePlanner) {
        let world = planner.proposalWorld
        let tomorrow = planner.today.adding(days: 1)
        let open = planner.items.filter {
            !$0.isHabit && $0.parentItemId == nil && $0.startDate == planner.today.description
                && $0.status != "completed" && planner.offers(.reschedule, $0, planner.verbContext(for: $0, on: tomorrow))
        }
        var ops: [ProposalOperation] = open.prefix(2).map {
            .update(ProposalUpdateOp(itemId: $0.id.uuidString.lowercased(), title: nil, notes: nil,
                                     startDate: .set(tomorrow.description), startTime: .absent,
                                     timeBucket: .absent, priority: .absent, status: nil, repeatFrequency: nil,
                                     repeatDays: nil, repeatMonthDay: nil, timesPerDay: nil))
        }
        ops.append(.create(ProposalCreateOp(itemType: "habit", title: "Stretch", startDate: nil, startTime: nil,
                                            timeBucket: nil, priority: nil, notes: nil, project: nil,
                                            parentItemId: nil, repeatFrequency: "daily", repeatDays: nil,
                                            repeatMonthDay: nil, timesPerDay: nil)))
        update(replyId) { m in
            m.text = "This is the sample, so here is an example of what Ask offers: a lighter day, with the change shown first."
            m.status = .complete
            m.card = AskCard(draft: ProposalDraft(summary: "A lighter today", operations: ops), world: world)
        }
    }
}

// MARK: - The planner's side

extension SamplePlanner {
    /// What a change card reads off the planner (DsulCore `ProposalWorld`).
    var proposalWorld: ProposalWorld {
        var containers: [String: [String: String]] = [:]
        var counts: [String: Int] = [:]
        containers["project"] = Dictionary(projectRecords.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        for project in projectRecords {
            counts["project:\(project.id)"] = items.filter { $0.projectId == project.id }.count
        }
        containers["routine"] = Dictionary(routines.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        for routine in routines { counts["routine:\(routine.id)"] = routine.itemIds.count }
        containers["season"] = Dictionary(seasons.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        for season in seasons { counts["season:\(season.id)"] = season.itemIds.count }
        var roles: [String: [String: String]] = [:]
        if let goals {
            containers["goal"] = Dictionary(goals.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
            for goal in goals {
                counts["goal:\(goal.id)"] = goal.memberIds.count + goal.milestoneIds.count + goal.checkinIds.count
                var held: [String: String] = [:]
                for id in goal.memberIds { held[id.uuidString.lowercased()] = "member" }
                for id in goal.milestoneIds { held[id.uuidString.lowercased()] = "milestone" }
                for id in goal.checkinIds { held[id.uuidString.lowercased()] = "checkin" }
                roles[goal.id] = held
            }
        }
        let labels = Dictionary((itemTypes ?? []).map { ($0.name, $0.label.isEmpty ? $0.name.capitalized : $0.label) },
                                uniquingKeysWith: { a, _ in a })
        return ProposalWorld(items: items, today: today.description, typeLabels: labels, containers: containers,
                             memberCounts: counts, goalRoles: roles)
    }

    /// One ticked row, through the writes the planner already has (each its
    /// own gate, optimistic, sent by PlannerSync as the /api/app intent
    /// handoffs/iphone-chat.md maps it to). A row a gate refuses writes
    /// nothing.
    func applyProposal(_ apply: ProposalApply) {
        switch apply {
        case .createTask(let title, let date, let steps):
            guard let id = capture(title) else { return }
            if let date { move(id, to: date) }
            for step in steps { applyItemStep(step, to: id) }
        case .subtask(let parent, let title):
            addSubtask(parent, title: title)
        case .item(let id, let steps):
            for step in steps { applyItemStep(step, to: id) }
        case .newContainer(let kind, let name, let steps, let members):
            guard let organize = OrganizeKind(rawValue: kind), let ref = createContainer(organize, name: name) else { return }
            for step in steps { applyContainerStep(step, to: ref) }
            for member in members {
                switch organize {
                case .project: edit(member, .project(id: ref.id, name: container(ref)?.name ?? name))
                case .routine: collect(member, kind: .routine, containerId: ref.id, member: true)
                case .season: collect(member, kind: .season, containerId: ref.id, member: true)
                case .goal: break
                }
            }
        case .container(let kind, let id, let steps):
            guard let organize = OrganizeKind(rawValue: kind) else { return }
            let ref = ContainerRef(kind: organize, id: id)
            for step in steps { applyContainerStep(step, to: ref) }
        }
    }

    private func applyItemStep(_ step: ProposalItemStep, to id: UUID) {
        switch step {
        case .title(let raw):
            if let title = cleanTitle(raw, limit: EditLimits.title) { edit(id, .title(title)) }
        case .notes(let raw):
            edit(id, .notes(raw.flatMap { cleanNotes($0, limit: EditLimits.notes) }))
        case .priority(let priority):
            edit(id, .priority(priority))
        case .move(let date):
            move(id, to: date)
        case .unschedule:
            unschedule(id, on: today)
        case .time(let bucket, let startTime):
            edit(id, .time(bucket: bucket, startTime: startTime, duration: nil))
        case .repeats(let frequency, let days, let monthDay):
            edit(id, .repeats(frequency: frequency, days: days, monthDay: monthDay))
        case .timesPerDay(let n):
            edit(id, .timesPerDay(min(n, EditLimits.timesPerDayMax)))
        case .complete(let date, let done):
            guard let day = DayString(date), let current = item(id), isDone(current, on: day) != done else { return }
            toggle(id, on: day)
        case .skip(let date, let skipped):
            guard let day = DayString(date) else { return }
            if skipped { skip(id, on: day) } else { unskip(id, on: day) }
        case .pause(let until):
            pause(id, until: until)
        case .resume:
            resume(id)
        case .letGo:
            letGo(id)
        case .project(let projectId, let name):
            edit(id, .project(id: projectId, name: name))
        case .collect(let kind, let containerId, let member):
            guard let kind = ContainerKind(rawValue: kind) else { return }
            collect(id, kind: kind, containerId: containerId, member: member)
        case .delete:
            deleteItem(id)
        case .resetStreak:
            resetStreak(id)
        }
    }

    private func applyContainerStep(_ step: ProposalContainerStep, to ref: ContainerRef) {
        switch step {
        case .rename(let name):
            rename(ref, to: name)
        case .notes(let notes), .why(let notes):
            setNotes(ref, notes ?? "")
        case .usualTime(let time):
            setUsualTime(ref.id, time)
        case .pause(let until):
            pauseRoutine(ref.id, until: until.flatMap { DayString($0) })
        case .resume:
            resumeRoutine(ref.id)
        case .seasonState(let raw):
            if let state = SeasonState(rawValue: raw) { setSeasonState(ref.id, state) }
        case .seasonDates(let startsOn, let endsOn):
            let season = seasons.first { $0.id == ref.id }
            setSeasonDates(ref.id, startsOn: (startsOn ?? season?.startsOn).flatMap { DayString($0) },
                           endsOn: (endsOn ?? season?.endsOn).flatMap { DayString($0) })
        case .goalState(let raw):
            if let state = GoalState(rawValue: raw) { setGoalState(ref.id, state) }
        case .goalWindow(let startsOn, let targetOn):
            let goal = goals?.first { $0.id == ref.id }
            setGoalWindow(ref.id, startsOn: (startsOn ?? goal?.startsOn).flatMap { DayString($0) },
                          targetOn: (targetOn ?? goal?.targetOn).flatMap { DayString($0) })
        case .delete:
            deleteContainer(ref)
        }
    }
}
