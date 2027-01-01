import DsulCore
import Foundation

/// One HTTP exchange's outcome: the status and the body. Our own Sendable
/// value rather than `HTTPURLResponse`, so the transport crosses actors
/// cleanly and a test answers with one line.
struct HTTPResult: Sendable {
    var status: Int
    var data: Data
    /// The answer's `Retry-After`, when it sent one: a 503 with it is Auth
    /// that could not be asked (wait, never refresh); without it, the route's
    /// own "unavailable".
    var retryAfter: String? = nil

    init(status: Int, data: Data = Data(), retryAfter: String? = nil) {
        self.status = status
        self.data = data
        self.retryAfter = retryAfter
    }

    var isSuccess: Bool { (200..<300).contains(status) }
}

/// Sends one request. Injected everywhere, so tests answer without a network.
typealias Transport = @Sendable (URLRequest) async throws -> HTTPResult

enum HTTP {
    /// No cookie jar and no disk cache: every route the app calls is
    /// bearer-only (lib/app-auth.ts never reads a cookie), and what outlives
    /// the app on disk is PlannerKeep's to decide. (`nonisolated(unsafe)`
    /// only spells out what URLSession already is: safe to share.)
    nonisolated(unsafe) static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration)
    }()

    static let live: Transport = { request in
        let (data, response) = try await HTTP.session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return HTTPResult(status: http.statusCode, data: data, retryAfter: http.value(forHTTPHeaderField: "Retry-After"))
    }

    /// (R2-4) Chat's own session: a reply may take up to the route's 50
    /// seconds before its first byte (the tools path runs its rounds first),
    /// so the wait is longer than the writes'. Same rules otherwise: no
    /// cookies, nothing cached.
    nonisolated(unsafe) static let chatSession: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 75
        return URLSession(configuration: configuration)
    }()

    /// Opens POST /api/chat: a 200's body as lines, as they arrive (closing
    /// the stream, by cancelling the task reading it, closes the connection,
    /// which is how a reply is stopped); any other answer read whole.
    static let liveStream: StreamTransport = { request in
        let (bytes, response) = try await HTTP.chatSession.bytes(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        let retryAfter = http.value(forHTTPHeaderField: "Retry-After")
        guard http.statusCode == 200 else {
            var data = Data()
            for try await byte in bytes {
                data.append(byte)
                if data.count > 65_536 { break }
            }
            return ChatOpen(status: http.statusCode, body: data, retryAfter: retryAfter, lines: nil)
        }
        let lines = AsyncThrowingStream<String, Error> { continuation in
            let task = Task {
                do {
                    for try await line in bytes.lines { continuation.yield(line) }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
        return ChatOpen(status: 200, body: Data(), retryAfter: nil, lines: lines)
    }
}

/// (R2-4) POST /api/chat, opened: a 200 streams `lines`; anything else is a
/// status and a JSON body (`{error, code}`).
struct ChatOpen: Sendable {
    var status: Int
    var body: Data
    var retryAfter: String?
    var lines: AsyncThrowingStream<String, Error>?
}

/// Opens one streamed request. Injected, so tests answer without a network.
typealias StreamTransport = @Sendable (URLRequest) async throws -> ChatOpen

/// Where the API client gets a bearer token: AuthStore in the app, a fake in
/// tests.
@MainActor
protocol AccessTokenSource: AnyObject {
    /// A token that isn't about to expire. When `rejected` is the current
    /// token (the server just answered 401 to it), a refreshed one.
    func accessToken(rejecting rejected: String?) async throws -> String
}

/// What a call to /api/app can come back with, beyond success.
enum APIError: Error, Equatable, Sendable {
    /// No session, or Auth says it is gone. AuthStore has already moved to
    /// signed out; nothing to show.
    case signedOut
    /// Still 401 after one refresh and one retry.
    case unauthorized
    /// The server or the network is down (502-504, offline). Never a reason
    /// to sign out.
    case unavailable
    /// The route said no: 400, 404, 409 and the like, with its error code.
    case rejected(status: Int, code: String?)
    /// A success whose body couldn't be read.
    case badResponse
}

/// The app's writes and one read on /api/app (lib/app-api.ts), with a
/// Supabase access token as the bearer: capture, and the item writes (tick,
/// braindump row to an hour, skip, move, pause, and the item sheet's title,
/// notes, priority, times a day, reminder, time, repeat and project, Delete,
/// Add a subtask, Reset streak and its routine and season toggles, and from
/// Week and blocks PR 3 Move to Braindump). And
/// Delete account's two calls, on the account routes (lib/account-types.ts):
/// what the sheet says, and the deletion. And the Trash's two (from O14,
/// lib/app-containers.ts): the bin, and a restore, which PlannerSync sends
/// for the Trash page (views hold no client). And from O8a a container's own
/// fields (lib/app-containers.ts): a routine's pause and usual time, a
/// season's state and Runs, a goal's status and window, notes or a why, and
/// (O9) a rename, icon or colour; from O10 a container's delete, and from O11
/// a new one.
///
/// Writes are intents, never arrays: a tick or a skip sends the date and the
/// end state, never `completedDates` or `skippedDates`, because the phone reads
/// a 400-day window and an array written back from a window deletes what the
/// window didn't show.
@MainActor
final class APIClient {
    private let origin: URL
    private let tokens: any AccessTokenSource
    private let transport: Transport
    /// This install's registry id (DeviceIdentity), sent as `X-Dsul-Device`
    /// on every write so a later wake can skip the device that made the
    /// change. Nil sends no header.
    private let deviceId: String?
    /// (R2-4) How chat's stream is opened.
    private let stream: StreamTransport

    init(origin: URL, tokens: any AccessTokenSource, transport: @escaping Transport, deviceId: String? = nil,
         stream: @escaping StreamTransport = HTTP.liveStream) {
        self.origin = origin
        self.tokens = tokens
        self.transport = transport
        self.deviceId = deviceId
        self.stream = stream
    }

    // MARK: Chat (mobile overhaul R2-4, handoffs/iphone-chat.md)

    /// POST /api/chat with the app's Bearer token: one turn, streamed. A 401
    /// gets one refresh and one retry, as every call's does; a 503 (Auth
    /// could not be asked, or AI off here) never refreshes. The token is
    /// only ever a header: never logged, never kept here.
    func openChat(_ body: ChatRequestBody) async throws -> ChatOpen {
        let data = try Self.encode(body)
        let first = try await token(rejecting: nil)
        var open = try await openStream("/api/chat", body: data, token: first)
        if open.status == 401 {
            let second = try await token(rejecting: first)
            open = try await openStream("/api/chat", body: data, token: second)
            if open.status == 401 { throw APIError.unauthorized }
        }
        return open
    }

    /// POST /api/ai/conversations/<id>/turns: one finished turn, the web's
    /// exact body (DsulCore `TurnSaveBody`). The route's answer, read
    /// (`TurnSaveAnswer`): a 503 `auth_unavailable` (Auth could not be asked,
    /// with `Retry-After`) is a blip to retry later; only `unavailable`
    /// without `Retry-After` turns saving off.
    func saveTurn(conversation: UUID, _ body: TurnSaveBody) async throws -> TurnSaveAnswer {
        let path = "/api/ai/conversations/" + conversation.uuidString.lowercased() + "/turns"
        let result = try await exchangeAI("POST", path, body: try Self.encode(body))
        return TurnSaveAnswer.read(status: result.status, body: result.data, retryAfter: result.retryAfter)
    }

    /// PATCH /api/ai/conversations/<id> `{"addChanges":{…}}`: an accepted
    /// card's tally, sent once. An increment: the caller never re-sends one.
    func addChanges(conversation: UUID, _ changes: ConversationChanges) async throws {
        let path = "/api/ai/conversations/" + conversation.uuidString.lowercased()
        let data = try JSONSerialization.data(withJSONObject: changes.patchBody, options: [.sortedKeys])
        let result = try await exchangeAI("PATCH", path, body: data)
        guard result.isSuccess else { throw APIError.rejected(status: result.status, code: Self.errorCode(result.data)) }
    }

    // MARK: History (R3)

    /// GET /api/ai/conversations: one page of History, newest first (the
    /// first page with every starred row too).
    func conversations(cursor: String?) async throws -> ConversationPage {
        var path = "/api/ai/conversations?limit=30"
        if let cursor, let escaped = cursor.addingPercentEncoding(withAllowedCharacters: .alphanumerics) {
            path += "&cursor=" + escaped
        }
        return try await readAI(path, as: ConversationPage.self)
    }

    /// GET /api/ai/conversations/<id>: the thread, its newest 100 messages.
    func conversation(_ id: UUID) async throws -> ConversationThread {
        try await readAI("/api/ai/conversations/" + id.uuidString.lowercased(), as: ConversationThread.self)
    }

    /// GET /api/ai/conversations?itemId=: the item's one conversation, or nil.
    func conversation(forItem itemId: UUID) async throws -> ConversationSummary? {
        let answer = try await readAI("/api/ai/conversations?itemId=" + itemId.uuidString.lowercased(),
                                      as: ItemConversationAnswer.self)
        return answer.conversations.first
    }

    /// DELETE /api/ai/conversations/<id>: gone at once, messages and all. A
    /// 404 is already gone.
    func deleteConversation(_ id: UUID) async throws {
        let result = try await exchangeAI("DELETE", "/api/ai/conversations/" + id.uuidString.lowercased(), body: nil)
        guard result.isSuccess || result.status == 404 else {
            throw APIError.rejected(status: result.status, code: Self.errorCode(result.data))
        }
    }

    private func readAI<T: Decodable>(_ path: String, as: T.Type) async throws -> T {
        let result = try await exchangeAI("GET", path, body: nil)
        if result.status == 503 { throw APIError.unavailable }
        guard result.isSuccess else { throw APIError.rejected(status: result.status, code: Self.errorCode(result.data)) }
        do {
            return try JSONDecoder().decode(T.self, from: result.data)
        } catch {
            throw APIError.badResponse
        }
    }

    /// `exchange` without its 502 to 504 rule: the conversation routes say
    /// 503 for their own reasons, which the caller reads.
    private func exchangeAI(_ method: String, _ path: String, body: Data?) async throws -> HTTPResult {
        let first = try await token(rejecting: nil)
        var result = try await perform(method, path, body: body, token: first)
        if result.status == 401 {
            let second = try await token(rejecting: first)
            result = try await perform(method, path, body: body, token: second)
            if result.status == 401 { throw APIError.unauthorized }
        }
        return result
    }

    private func openStream(_ path: String, body: Data, token: String) async throws -> ChatOpen {
        guard let url = AppConfig.endpoint(path, origin: origin) else { throw APIError.badResponse }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        do {
            return try await stream(request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw APIError.unavailable
        }
    }

    /// GET /api/app/planner.
    func fetchPlanner() async throws -> PlannerPayload {
        return try await fetchPlannerAnswer().payload
    }

    /// The same, with the bytes it was read from, which PlannerKeep keeps.
    func fetchPlannerAnswer() async throws -> (payload: PlannerPayload, data: Data) {
        let result = try await send("GET", "/api/app/planner", body: nil)
        do {
            return (try JSONDecoder().decode(PlannerPayload.self, from: result.data), result.data)
        } catch {
            throw APIError.badResponse
        }
    }

    /// POST /api/app/items/:id `complete`: a tick on `date`, with a counted
    /// habit's new tally.
    func complete(id: UUID, date: String, done: Bool, count: Int?) async throws {
        let body = CompleteBody(date: date, done: done, count: count)
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(body))
    }

    /// POST /api/app/items/:id `schedule`: a braindump row dropped on an hour.
    func schedule(id: UUID, date: String, startTime: String) async throws {
        let body = ScheduleBody(date: date, startTime: startTime)
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(body))
    }

    /// POST /api/app/items/:id `skip`: Skip today (`skipped` true) or Unskip
    /// today on `date`.
    func skip(id: UUID, date: String, skipped: Bool) async throws {
        let body = SkipBody(date: date, skipped: skipped)
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(body))
    }

    /// POST /api/app/items/:id `move`: Tomorrow or Reschedule, to `date`.
    func move(id: UUID, date: String) async throws {
        let body = MoveBody(date: date)
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(body))
    }

    /// POST /api/app/items/:id `moveDay`: one turn of a repeating item, the one the
    /// repeat gave `from`, done on `to` instead; nil puts it back.
    /// `madeOn` is the day it was made, so one that waited past midnight still stands.
    func moveDay(id: UUID, from: String, to: String?, madeOn: String, timeZone: String?) async throws {
        let body = MoveDayBody(from: from, to: to, madeOn: madeOn, timeZone: timeZone)
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(body))
    }

    /// POST /api/app/items/:id `pause`: Pause (until `pausedUntil`, or with no
    /// end when nil) or Resume, with the zone the phone read today in.
    func pause(id: UUID, paused: Bool, pausedUntil: String?, timeZone: String?) async throws {
        let body = PauseBody(paused: paused, pausedUntil: pausedUntil, timeZone: timeZone)
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(body))
    }

    /// POST /api/app/items/:id `title`, `notes`, `priority`, `timesPerDay`,
    /// `reminder`, `time` or `repeat`: a typed edit, as its own action; or
    /// `project`, a project by its id, null for none. The body is DsulCore's
    /// `ItemWriteBody`, which sends a cleared field as `null`, never as a
    /// missing key, a reminder's anchor only when it changed, a time edit's
    /// keys only when they changed, a repeat's days only with Custom days and
    /// its day only with Monthly, and a project's id alone (the route reads
    /// the project's name itself).
    func edit(id: UUID, _ edit: ItemEdit) async throws {
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(ItemWriteBody.edit(edit)))
    }

    /// POST /api/app/items/:id `delete`: the item to the Trash, with its
    /// subtasks (a habit's steps too). A 404 `not_found` is thrown like any
    /// refusal; PlannerSync reads it as landed.
    func delete(id: UUID) async throws {
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(ItemWriteBody.delete))
    }

    /// POST /api/app/items/:parent `addSubtask`: a new subtask under `parent`,
    /// sent to the parent's route under the phone's own id for it, so a retry
    /// after a lost response is answered 200 for the same row. The route
    /// answers 201 for a new row. A 404 is the parent's: gone, or never
    /// committed.
    func addSubtask(parent: UUID, id: UUID, title: String) async throws {
        let body = ItemWriteBody.addSubtask(id: id, title: title)
        _ = try await send("POST", Self.itemPath(parent), body: try Self.encode(body))
    }

    /// POST /api/app/items/:id `resetStreak`: the streak counter to 0, the
    /// completion history kept. A streak already 0 is answered 200 with
    /// nothing written.
    func resetStreak(id: UUID) async throws {
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(ItemWriteBody.resetStreak))
    }

    /// POST /api/app/items/:id `unschedule` (Week and blocks PR 3): Move to
    /// Braindump, as DsulCore's `ItemWriteBody.unschedule` sends it,
    /// `{"action":"unschedule"}` and nothing beside it (the route is
    /// `.strict()`). The server writes the store's `UNSCHEDULE_TASK_PATCH`
    /// behind its own copy of the web's gate, and answers 409
    /// `not_unschedulable` for a row the gate refuses (a habit, a series, a
    /// subtask, a task in a project block, a finished one, an undated one, a
    /// milestone of a live goal); a row already in the braindump's shape is
    /// answered 200 with nothing written, so a retry lands. An older server
    /// answers 400 `invalid`; the sheet hides the verb until `writes` lists it.
    func unschedule(id: UUID) async throws {
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(ItemWriteBody.unschedule))
    }

    /// POST /api/app/items/:id `letGo` (ghost rows phase 3): Let it go, from
    /// the leftovers on Today, as DsulCore's `ItemWriteBody.letGo` sends it,
    /// `{"action":"letGo"}` and nothing beside it. The server writes
    /// `{status:'cancelled'}` behind the web's `letGoItems` gate and answers
    /// 409 `not_let_go` for a row it refuses (a habit, a series, a finished
    /// one); a row already let go is answered 200 with nothing written. An
    /// older server answers 400 `invalid`; the fold hides the verb until
    /// `writes` lists it.
    func letGo(id: UUID) async throws {
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(ItemWriteBody.letGo))
    }

    /// POST /api/app/items/:id `collect`: one membership row, the item added
    /// to one routine or season (last in a routine's order) or taken out of
    /// it, by the container's id. Never a list, so a toggle from another
    /// device in between is kept. Already so is answered 200 with nothing
    /// written; a routine or season gone or in the Trash is 409
    /// `container_gone`.
    func collect(id: UUID, kind: ContainerKind, containerId: String, member: Bool) async throws {
        let body = ItemWriteBody.collect(kind: kind, containerId: containerId, member: member)
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(body))
    }

    /// POST /api/app/items/:id `snooze`: a notification's Snooze, ringing
    /// again `minutes` from now, held to `date` in the stored zone, or in
    /// `timeZone` when the account stores none (lib/app-api.ts). The route
    /// answers the instant it stored, or null when that instant would be
    /// past `date`'s midnight and it stored nothing; a body that doesn't say
    /// is nil too.
    func snooze(id: UUID, date: String, minutes: Int, timeZone: String?) async throws -> String? {
        let body = SnoozeBody(date: date, minutes: minutes, timeZone: timeZone)
        let result = try await send("POST", Self.itemPath(id), body: try Self.encode(body))
        guard let object = try? JSONSerialization.jsonObject(with: result.data, options: []),
              let json = object as? [String: Any]
        else { return nil }
        return json["snoozedUntil"] as? String
    }

    /// POST /api/app/containers/:kind/:id (O8a, O8b, O9,
    /// lib/app-containers.ts): one field of one container, as DsulCore's
    /// `ContainerWriteBody` sends it (a routine's Pause, Pause until, Resume
    /// and usual time, a season's state and Runs, a goal's status and window,
    /// notes or a why, a rename, an icon, a colour, and from O10 the delete).
    /// The kind and the id are the path (`ContainerRoutes.write`, the id
    /// lowercased), never the body.
    /// A refusal throws `rejected` with the route's code (`pause_refused`,
    /// and a project rename's `name_taken` and `name_in_trash`), which
    /// PlannerSync words.
    func writeContainer(_ ref: ContainerRef, body: ContainerWriteBody) async throws {
        _ = try await send("POST", ContainerRoutes.write(ref), body: try Self.encode(body))
    }

    /// POST /api/app/containers/:kind/:id (O12, O13, lib/app-containers.ts):
    /// one membership of one container, as DsulCore's `MembershipWriteBody`
    /// sends it (a routine's step placed right after another step, or first;
    /// a season's routine put in or taken out). One membership, never a list,
    /// so a change from another device in between is kept. The kind and the id
    /// are the path (`ContainerRoutes.write`), never the body. A refusal
    /// throws `rejected` with the route's code (`member_gone`, `anchor_gone`,
    /// `container_gone`), which PlannerSync words.
    func writeMembership(_ ref: ContainerRef, body: MembershipWriteBody) async throws {
        _ = try await send("POST", ContainerRoutes.write(ref), body: try Self.encode(body))
    }

    /// POST /api/app/containers/routine/:id (mobile overhaul R2-2,
    /// lib/app-containers.ts `addHabit`): a new habit in the routine, as
    /// DsulCore's `RoutineHabitBody` sends it (the phone's own id, the title
    /// as cleaned, the days when fewer than seven). A retry is the same row.
    /// A refusal throws `rejected` with the route's code (`conflict`,
    /// `container_gone`), which PlannerSync words.
    func addRoutineHabit(_ ref: ContainerRef, body: RoutineHabitBody) async throws {
        _ = try await send("POST", ContainerRoutes.write(ref), body: try Self.encode(body))
    }

    /// POST /api/app/containers/:kind (O11, lib/app-containers.ts
    /// `postContainerCreate`): a new routine, season, goal or project, as
    /// DsulCore's `ContainerCreateBody` sends it (the phone's own id, the name
    /// as typed, the kind's starting glyph, a goal's first day). The kind is
    /// the path (`ContainerRoutes.create`), never the body. The answer,
    /// `{"ok":true,"id":…}`, names the id the phone sent, so nothing is read
    /// from it. A refusal throws `rejected` with the route's code (a
    /// project's `name_taken` and `name_in_trash`), which PlannerSync words.
    func createContainer(_ body: ContainerCreateBody) async throws {
        _ = try await send("POST", ContainerRoutes.create(body.kind), body: try Self.encode(body))
    }

    /// POST /api/app/devices: this iPhone in the device registry, once a
    /// launch (NotificationHub).
    func registerDevice(_ body: DeviceRegistrationBody) async throws {
        _ = try await send("POST", "/api/app/devices", body: try Self.encode(body))
    }

    /// DELETE /api/app/devices/:deviceId: the sign-out's release, sent
    /// before the GoTrue logout (AuthStore.signOut).
    func releaseDevice(_ deviceId: String) async throws {
        guard DeviceIdentity.isValid(deviceId) else { throw APIError.badResponse }
        _ = try await send("DELETE", "/api/app/devices/" + deviceId, body: nil)
    }

    /// POST /api/app/timezone: this iPhone's IANA zone, stored as the
    /// account's when it differs (the web's PATCH /api/user/timezone does
    /// the same for a browser).
    func saveTimeZone(_ timeZone: String) async throws {
        _ = try await send("POST", "/api/app/timezone", body: try Self.encode(TimeZoneBody(timezone: timeZone)))
    }

    /// POST /api/app/settings: the Settings page's switches (lib/app-api.ts
    /// `SETTINGS_WRITES`), only the keys set.
    func saveSettings(_ body: SettingsWriteBody) async throws {
        _ = try await send("POST", "/api/app/settings", body: try Self.encode(body))
    }

    /// POST /api/app/vacation: the trip started, changed or ended
    /// (lib/app-vacation.ts). Answers every trip.
    func saveVacation(_ body: VacationWriteBody) async throws -> [AwayPeriod] {
        let result = try await send("POST", "/api/app/vacation", body: try Self.encode(body))
        do {
            return try JSONDecoder().decode(VacationAnswer.self, from: result.data).awayPeriods
        } catch {
            throw APIError.badResponse
        }
    }

    /// POST /api/app/items: a capture, under the phone's own id, so a retry
    /// after a lost response is answered 200 for the same row.
    func capture(id: UUID, title: String) async throws {
        let body = CaptureBody(id: id.uuidString.lowercased(), title: title)
        _ = try await send("POST", "/api/app/items", body: try Self.encode(body))
    }

    /// (R3) POST /api/app/items for a habit or a custom-type item from a chat
    /// card (DsulCore `ItemCreateBody`), under the phone's own id. 400
    /// `unknown_type`: the account holds no such type.
    func createItem(_ body: ItemCreateBody) async throws {
        _ = try await send("POST", "/api/app/items", body: try Self.encode(body))
    }

    /// (R3) POST /api/app/items/:id `goal`: one goal membership or role.
    func goal(id: UUID, goalId: String, member: Bool, role: String?) async throws {
        let body = ItemWriteBody.goal(goalId: goalId, member: member, role: role)
        _ = try await send("POST", Self.itemPath(id), body: try Self.encode(body))
    }

    /// GET /api/app/account: what the Delete account sheet says (DsulCore
    /// `AccountFacts`). A body that isn't JSON, or has no `userId`, is
    /// `badResponse`. A 410 is `.rejected(status: 410, code: "gone")`, as any
    /// refusal is: the account is already deleted.
    func accountFacts() async throws -> AccountFacts {
        let result = try await send("GET", AccountDeletion.factsPath, body: nil)
        do {
            return try JSONDecoder().decode(AccountFacts.self, from: result.data)
        } catch {
            throw APIError.badResponse
        }
    }

    /// POST /api/app/account/delete: `{"account":…,"confirm":"DELETE"}`, with
    /// Apple's one-time code when there is one (DsulCore `AccountDeleteBody`).
    /// `account` is the facts' `userId`, a guard the route checks against the
    /// verified caller, never a target. Any 2xx is a deletion: its body only
    /// says what became of Sign in with Apple, and one that can't be read is
    /// `.unknown` (`AccountDeleted.read` never throws).
    func deleteAccount(account: String, appleCode: String?) async throws -> AccountDeleted {
        let body = AccountDeleteBody(account: account, appleCode: appleCode)
        let result = try await send("POST", AccountDeletion.deletePath, body: try Self.encode(body))
        return AccountDeleted.read(result.data)
    }

    /// GET /api/app/trash: the bin, newest first (DsulCore `TrashList`). An
    /// answer with no `entries` list is `badResponse`, so the page says it
    /// couldn't load the Trash and never shows an empty bin for a failure.
    func fetchTrash() async throws -> TrashList {
        let result = try await send("GET", TrashRoutes.list, body: nil)
        do {
            return try JSONDecoder().decode(TrashList.self, from: result.data)
        } catch {
            throw APIError.badResponse
        }
    }

    /// GET /api/app/items/<id>/history: the item's History, the web chip's
    /// rows, newest first (DsulCore `ItemHistoryAnswer`). An answer with no
    /// `rows` list is `badResponse`, so the chip stays hidden rather than
    /// saying nothing happened.
    func fetchItemHistory(_ id: UUID) async throws -> ItemHistoryAnswer {
        let result = try await send("GET", ItemHistoryRoutes.path(id), body: nil)
        do {
            return try JSONDecoder().decode(ItemHistoryAnswer.self, from: result.data)
        } catch {
            throw APIError.badResponse
        }
    }

    // MARK: Item files (lib/app-item-files.ts)

    /// GET /api/app/items/<id>/files: the ready files and the pictures' links.
    func listItemFiles(_ itemId: UUID) async throws -> ItemFileList {
        let result = try await send("GET", ItemFileRoutes.list(itemId), body: nil)
        do {
            return try JSONDecoder().decode(ItemFileList.self, from: result.data)
        } catch {
            throw APIError.badResponse
        }
    }

    /// One file onto an item: the row, the bytes straight into Storage with
    /// this session's token (a 10 MB file won't fit a function's body), then
    /// ready, which checks the bytes against the row. A failure after the row
    /// deletes it, best effort; one left behind is swept a day later.
    func addItemFile(_ itemId: UUID, name: String, mime: String, data: Data) async throws -> AppItemFile {
        let body = ItemFileStartBody(name: name, mime: mime, size: data.count)
        let started = try await send("POST", ItemFileRoutes.list(itemId), body: try Self.encode(body))
        guard let start = try? JSONDecoder().decode(ItemFileStart.self, from: started.data) else {
            throw APIError.badResponse
        }
        do {
            try await putBytes(start, mime: mime, data: data)
            let ready = try await send("POST", ItemFileRoutes.file(itemId, start.fileId),
                                       body: Data(#"{"action":"ready"}"#.utf8))
            guard let answer = try? JSONDecoder().decode(ItemFileReady.self, from: ready.data) else {
                throw APIError.badResponse
            }
            return answer.file
        } catch {
            if !(error is CancellationError) {
                _ = try? await send("DELETE", ItemFileRoutes.file(itemId, start.fileId), body: nil)
            }
            throw error
        }
    }

    /// GET …/files/<fileId>: a link good for a minute.
    func itemFileLink(_ itemId: UUID, fileId: String) async throws -> URL {
        let result = try await send("GET", ItemFileRoutes.file(itemId, fileId), body: nil)
        guard let link = try? JSONDecoder().decode(ItemFileLink.self, from: result.data) else {
            throw APIError.badResponse
        }
        return link.url
    }

    /// DELETE …/files/<fileId>: bytes, then the row.
    func deleteItemFile(_ itemId: UUID, fileId: String) async throws {
        _ = try await send("DELETE", ItemFileRoutes.file(itemId, fileId), body: nil)
    }

    /// The bytes, to the address the start answered: Storage's own write,
    /// which 073's policy lets in only at a not-ready row of this user's. A
    /// 401 gets one refresh and one retry, as every call's does.
    private func putBytes(_ start: ItemFileStart, mime: String, data: Data) async throws {
        func put(_ token: String) async throws -> HTTPResult {
            var request = URLRequest(url: start.upload.url)
            request.httpMethod = "POST"
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            request.setValue(start.upload.apikey, forHTTPHeaderField: "apikey")
            request.setValue(mime, forHTTPHeaderField: "Content-Type")
            request.setValue("false", forHTTPHeaderField: "x-upsert")
            request.httpBody = data
            do {
                return try await transport(request)
            } catch is CancellationError {
                throw CancellationError()
            } catch let error as URLError where error.code == .cancelled {
                throw CancellationError()
            } catch {
                throw APIError.unavailable
            }
        }
        let first = try await token(rejecting: nil)
        var result = try await put(first)
        if result.status == 401 || (result.status == 400 || result.status == 403) && Self.isExpiredJWT(result.data) {
            result = try await put(try await token(rejecting: first))
        }
        if result.isSuccess { return }
        if (500...599).contains(result.status) { throw APIError.unavailable }
        throw APIError.rejected(status: result.status, code: nil)
    }

    /// Storage answers an expired token with a 400 or 403 whose body says so.
    private static func isExpiredJWT(_ data: Data) -> Bool {
        let text = String(decoding: data, as: UTF8.self).lowercased()
        return text.contains("jwt") && text.contains("exp")
    }

    /// POST /api/app/trash/restore: one row of the bin back where it belongs
    /// (DsulCore `TrashRestoreBody`, `{"id":…,"kind":…}`). Any 2xx is
    /// restored, a row already live included. A refusal is answered rather
    /// than thrown, with its whole body read (`TrashRestoreRefusal`): a 409
    /// `name_taken` carries the live project whose name it folds to, which
    /// `APIError.rejected` would drop. Offline, a 502 to 504 and a second 401
    /// still throw, as every call's do.
    func restoreFromTrash(_ body: TrashRestoreBody) async throws -> TrashRestoreResult {
        let result = try await exchange("POST", TrashRoutes.restore, body: try Self.encode(body))
        if result.isSuccess { return .restored }
        return .refused(TrashRestoreRefusal.read(result.data))
    }

    /// Postgres stores uuids lowercase; `uuidString` is uppercase.
    static func itemPath(_ id: UUID) -> String {
        return "/api/app/items/" + id.uuidString.lowercased()
    }

    // MARK: Sending

    /// `exchange`, with any answer but a success thrown as the route's
    /// refusal and its code.
    private func send(_ method: String, _ path: String, body: Data?) async throws -> HTTPResult {
        let result = try await exchange(method, path, body: body)
        if result.isSuccess { return result }
        throw APIError.rejected(status: result.status, code: Self.errorCode(result.data))
    }

    /// One request, answered with whatever the route said. The token is
    /// refreshed ahead of expiry by the source. A 401 anyway gets one refresh
    /// and one retry; a second 401 is an error, not a sign-out. A 502 to 504
    /// is the server or an edge being down, never the route's answer.
    private func exchange(_ method: String, _ path: String, body: Data?) async throws -> HTTPResult {
        let first = try await token(rejecting: nil)
        var result = try await perform(method, path, body: body, token: first)
        if result.status == 401 {
            let second = try await token(rejecting: first)
            result = try await perform(method, path, body: body, token: second)
            if result.status == 401 { throw APIError.unauthorized }
        }
        if result.status == 502 || result.status == 503 || result.status == 504 { throw APIError.unavailable }
        return result
    }

    private func token(rejecting rejected: String?) async throws -> String {
        do {
            return try await tokens.accessToken(rejecting: rejected)
        } catch AuthError.signedOut {
            throw APIError.signedOut
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw APIError.unavailable
        }
    }

    private func perform(_ method: String, _ path: String, body: Data?, token: String) async throws -> HTTPResult {
        guard let url = AppConfig.endpoint(path, origin: origin) else { throw APIError.badResponse }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if method != "GET", let deviceId {
            request.setValue(deviceId, forHTTPHeaderField: "X-Dsul-Device")
        }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        do {
            return try await transport(request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw APIError.unavailable
        }
    }

    private static func encode<T: Encodable>(_ body: T) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(body)
    }

    /// The route's `{"error": "…"}`, never more: the server never sends a
    /// Postgres message, and the phone never shows one.
    private static func errorCode(_ data: Data) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: data, options: []),
              let json = object as? [String: Any]
        else { return nil }
        return json["error"] as? String
    }
}

/// How a restore from the Trash ended, when the server answered.
enum TrashRestoreResult: Sendable, Equatable {
    /// Back where it belongs (or already live).
    case restored
    /// The route said no, with what it said.
    case refused(TrashRestoreRefusal)
}

/// `{"action":"complete","date":…,"done":…,"count"?:…}`. A nil count is left
/// out, not sent as null: the route's schema takes a number or nothing.
private struct CompleteBody: Encodable {
    var action = "complete"
    var date: String
    var done: Bool
    var count: Int?
}

/// `{"action":"schedule","date":…,"startTime":"HH:mm"}`.
private struct ScheduleBody: Encodable {
    var action = "schedule"
    var date: String
    var startTime: String
}

/// `{"id":…,"title":…}`.
private struct CaptureBody: Encodable {
    var id: String
    var title: String
}

/// `{"action":"skip","date":…,"skipped":…}`.
private struct SkipBody: Encodable {
    var action = "skip"
    var date: String
    var skipped: Bool
}

/// `{"action":"move","date":…}`.
private struct MoveBody: Encodable {
    var action = "move"
    var date: String
}

/// `{"action":"moveDay","from":…,"to":…,"madeOn":…,"timeZone"?:…}`. `to` is always sent, null
/// to put the turn back: the route requires the key. A nil zone is left out.
private struct MoveDayBody: Encodable {
    var from: String
    var to: String?
    var madeOn: String
    var timeZone: String?

    private enum CodingKeys: String, CodingKey { case action, from, to, madeOn, timeZone }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("moveDay", forKey: .action)
        try c.encode(from, forKey: .from)
        try c.encode(to, forKey: .to)
        try c.encode(madeOn, forKey: .madeOn)
        try c.encodeIfPresent(timeZone, forKey: .timeZone)
    }
}

/// `{"action":"pause","paused":…,"pausedUntil"?:…,"timeZone"?:…}`. A nil key
/// is left out, not sent as null: the route's schema takes a day or a zone,
/// or nothing.
private struct PauseBody: Encodable {
    var action = "pause"
    var paused: Bool
    var pausedUntil: String?
    var timeZone: String?
}

/// `{"action":"snooze","date":…,"minutes":…,"timeZone"?:…}`. A nil zone is
/// left out, not sent as null.
private struct SnoozeBody: Encodable {
    var action = "snooze"
    var date: String
    var minutes: Int
    var timeZone: String?
}

/// `{"timezone":…}`.
private struct TimeZoneBody: Encodable {
    var timezone: String
}
