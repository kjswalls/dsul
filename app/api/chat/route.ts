import { NextResponse } from 'next/server'
import { NO_STORE, readJson, requireCaller } from '@/app/api/ai/_shared/guard'
import type { ChatErrorCode } from '@/lib/ai-types'
import { ROUTE_ERROR_COPY } from '@/lib/chat-errors'
import { UUID_RE } from '@/lib/conversation-types'
import { sanitizeChatImages } from '@/lib/chat-images'
import {
  clipText,
  composeChatSystem,
  MAX_CHAT_CONTEXT_CHARS,
  MAX_OUTPUT_TOKENS,
  sanitizeChatMessages,
} from '@/lib/ai-limits'
import {
  conversationSessionKey,
  GatewayConfigReadError,
  getGatewayConfig,
  streamGatewayChat,
  type GatewayConfig,
} from '@/lib/openclaw-gateway'
import { SSE_HEADERS } from '@/lib/sse'
import {
  AiDbError,
  openModelConnection,
  readAIHidden,
  setConnectionLimit,
  setConnectionStatus,
  type Opened,
} from '@/lib/ai-server/connections'
import {
  httpStatusFor,
  logProviderError,
  toChatErrorCode,
  toProviderError,
  USER_MESSAGES,
} from '@/lib/ai-server/errors'
import { getAdapter } from '@/lib/ai-server/providers'
import { anySignal, deltasToSse } from '@/lib/ai-server/stream'
import { supportsTools } from '@/lib/ai-server/tool-support'
import { makeLookups, type LookupSource } from '@/lib/ai-server/chat-lookups'
import { lookupLoop, withToolsPrompt, type LoopEvent } from '@/lib/ai-server/chat-loop'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isRejectedTokenError } from '@/lib/app-auth'
import { takeToken } from '@/lib/ai-server/rate-limit'
import { buildServerChatContext } from '@/lib/ai-server/planner-context'
import { fetchGoals, fetchItemEvents, fetchItems, fetchItemTypes, fetchProjects, fetchRoutines, fetchSeasons } from '@/lib/db'

/**
 * POST /api/chat: one chat turn, streamed as dsul's own SSE frames
 * (`{content}` deltas, at most one `{error, code}`, then `[DONE]`).
 *
 * Two answerers, both the user's own: the model they connected in Settings, or
 * their OpenClaw gateway. dsul has no key of its own, so there is no fallback
 * and nothing here reads one from the environment. Which answers is the body's
 * `target`; the key, the model and the base URL come from the server-side
 * connection, never from the body.
 *
 * Every failure before a stream exists answers JSON `{error, code}` with our
 * own copy (lib/chat-errors.ts, the one copy the transcript also renders). A
 * provider's text, a database error and the key never reach the response or
 * the logs.
 *
 * Lookups (AI step 3, build step 2): when the connected model can take tools
 * (lib/ai-server/tool-support.ts), it may search the planner while it answers
 * (lib/ai-server/chat-loop.ts). Each lookup reads through the SESSION client,
 * so RLS holds it to the user's own rows, and streams an `{action}` frame
 * before the reply, which then arrives as one `{content}` frame. Such a model
 * is sent only today's part of the planner (`context`) and looks up the rest;
 * a model that cannot take tools gets `contextBeyond` too and streams exactly
 * as before.
 *
 * Two callers, one pipeline (guard.ts `requireCaller`): a browser's cookie
 * session, or the iPhone app's Bearer token (mobile overhaul R2-4). Either way
 * every read of the user's planner here (the lookups, and the phone's
 * context) goes through a client acting as the caller, under RLS. For a
 * Bearer caller the server builds the planner context itself
 * (lib/ai-server/planner-context.ts) and ignores `context`, `contextBeyond`
 * and `typeNouns` in the body; `focusItemId` and `timeZone` steer that build.
 * The model connection and the gateway config are read as they are for a
 * browser, by the verified user id. A Bearer token PostgREST rejects partway
 * (PGRST301/303: it expired after Auth's check) is a 401, so the phone
 * refreshes once (lib/app-auth.ts dbErrorResponse).
 *
 * "No AI, thanks" (user_settings.ai_hidden, 060) holds here too, for both
 * callers: an account that said it gets the not_connected answer, read
 * through the caller's own client. The client gate already hides every
 * surface; this is the server's half, so a stale page or a phone that missed
 * the switch cannot chat past it. A missing 060 (null) hides nothing, as the
 * client gate reads it.
 *
 * Each account has a generous hourly bucket of turns (rate-limit.ts `chat`),
 * per instance, for both callers: it bounds a runaway client, not a person.
 *
 * Stateless: a turn names its saved conversation (`conversationId`) only so
 * the gateway path can key one OpenClaw session per conversation. Nothing here
 * reads or writes a conversation; the browser saves each finished turn itself
 * (/api/ai/conversations/[id]/turns), because the plugin path never reaches
 * this server.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Our own deadline, inside `maxDuration`, so a hung upstream ends in an error
 * frame rather than a platform-killed stream.
 */
const CHAT_TIMEOUT_MS = 50_000

/**
 * 40 turns of 8k characters plus 60k of context, in UTF-8, and three images
 * at their cap (lib/chat-images.ts), under the platform's 4.5 MB request limit.
 */
const MAX_BODY_BYTES = 4_400_000

const RATE_LIMITED = "You've sent a lot of messages this hour. Try again later."

function jsonChatError(
  status: number,
  error: string,
  code: ChatErrorCode,
  extra?: Record<string, unknown>
): NextResponse {
  return NextResponse.json({ ...extra, error, code }, { status, headers: NO_STORE })
}

/** The system prompt for a turn, and what the tools path rebuilds it from. */
interface Prompt {
  context: string
  systemWith: (ctx: string) => string[]
  system: string[]
}

const STREAM_HEADERS = { ...SSE_HEADERS, 'Cache-Control': 'no-store' }

interface ChatBody {
  messages?: unknown
  context?: unknown
  contextBeyond?: unknown
  target?: unknown
  customInstructions?: unknown
  typeNouns?: unknown
  conversationId?: unknown
  images?: unknown
  /** Bearer callers only: the item an item conversation is about. */
  focusItemId?: unknown
  /** Bearer callers only: the device's zone, used when the account has none stored. */
  timeZone?: unknown
}

export async function POST(req: Request): Promise<Response> {
  const caller = await requireCaller(req)
  if (!caller.ok) {
    switch (caller.refused) {
      case 'auth_unavailable':
        // Auth could not be asked about a Bearer token: never a 401, which
        // the phone answers by refreshing (lib/app-auth.ts).
        return NextResponse.json(
          { error: USER_MESSAGES.upstream, code: 'server' satisfies ChatErrorCode },
          { status: 503, headers: { ...NO_STORE, 'Retry-After': '5' } }
        )
      case 'forbidden':
        return jsonChatError(403, ROUTE_ERROR_COPY.forbidden, 'forbidden')
      default:
        return jsonChatError(401, ROUTE_ERROR_COPY.unauthorized, 'unauthorized')
    }
  }
  const { user, db } = caller
  // A rejected token on the Bearer path is the phone's to refresh; anything
  // else (and every cookie-path failure) is the server's trouble.
  const readFailed = (err: unknown): Response =>
    caller.via === 'bearer' && isRejectedTokenError(err)
      ? jsonChatError(401, ROUTE_ERROR_COPY.unauthorized, 'unauthorized')
      : jsonChatError(503, USER_MESSAGES.upstream, 'server')

  const read = await readJson<ChatBody>(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.error === 'too_large'
      ? jsonChatError(413, ROUTE_ERROR_COPY.too_large, 'too_large')
      : jsonChatError(read.status, ROUTE_ERROR_COPY.invalid, 'invalid')
  }
  const body: ChatBody = read.body && typeof read.body === 'object' ? read.body : {}

  // `provider`, `apiKey`, `model` and `systemPrompt` are never read. A body
  // with no target is the model path.
  const target = body.target === 'openclaw' ? 'openclaw' : 'model'

  // Which saved conversation this turn belongs to: a UUID when present, on
  // either path. Only the gateway path uses it, and there it is required.
  const rawConversationId = body.conversationId
  const conversationId =
    typeof rawConversationId === 'string' && UUID_RE.test(rawConversationId) ? rawConversationId : null
  if (rawConversationId !== undefined && rawConversationId !== null && !conversationId) {
    return jsonChatError(400, ROUTE_ERROR_COPY.invalid, 'invalid')
  }

  const messages = sanitizeChatMessages(body.messages)
  if (messages.length === 0) return jsonChatError(400, ROUTE_ERROR_COPY.invalid, 'invalid')
  // Pictures ride the newest message, and only to the model (lib/chat-images.ts):
  // malformed ones are refused rather than dropped, since the words are about them.
  const images = sanitizeChatImages(body.images)
  if (images === null) return jsonChatError(400, ROUTE_ERROR_COPY.invalid, 'invalid')

  // After the shape checks, so a malformed body costs no token; before any
  // read, so a refused turn costs no query.
  if (!takeToken(user.id, 'chat')) {
    return NextResponse.json(
      { error: RATE_LIMITED, code: 'rate_limit' satisfies ChatErrorCode },
      { status: 429, headers: { ...NO_STORE, 'Retry-After': '60' } }
    )
  }

  // "No AI, thanks", through the caller's own client (RLS: their row only).
  let hidden: boolean | null
  try {
    hidden = await readAIHidden(user.id, db)
  } catch (err) {
    if (err instanceof AiDbError) console.warn('[ai] db', err.op, 'failed', err.code)
    else console.warn('[ai] chat hidden read failed')
    return readFailed(err)
  }
  if (hidden === true) {
    return target === 'openclaw'
      ? jsonChatError(409, ROUTE_ERROR_COPY.notConnectedGateway, 'not_connected')
      : jsonChatError(409, ROUTE_ERROR_COPY.notConnectedModel, 'not_connected')
  }
  // The planner in two parts (lib/ai-context.ts `buildDsulContextParts`):
  // today's, and the rest (Coming up and the Braindump). A model that can look
  // things up is sent only today's below; every other answerer gets both, in
  // one cap between them. An older client sends it all as `context`. A Bearer
  // caller (the iPhone) sends none: it is built here from their own rows, and
  // only once an answerer is known to exist, so a turn with nothing connected
  // costs no planner reads.
  const preparePrompt = async (): Promise<Prompt | Response> => {
    let given: Pick<ChatBody, 'context' | 'contextBeyond' | 'typeNouns'> = body
    if (caller.via === 'bearer') {
      try {
        given = await buildServerChatContext(user.id, db, {
          focusItemId:
            typeof body.focusItemId === 'string' && UUID_RE.test(body.focusItemId) ? body.focusItemId : null,
          message: messages[messages.length - 1].role === 'user' ? messages[messages.length - 1].content : '',
          deviceTimeZone: typeof body.timeZone === 'string' ? body.timeZone.slice(0, 100) : undefined,
        })
      } catch (err) {
        // A database error can carry row data: nothing of it is logged or sent.
        console.warn('[ai] chat context read failed')
        return readFailed(err)
      }
    }
    const context = clipText(given.context, MAX_CHAT_CONTEXT_CHARS)
    const beyond = clipText(given.contextBeyond, Math.max(0, MAX_CHAT_CONTEXT_CHARS - context.length - 2))
    const systemWith = (ctx: string) =>
      composeChatSystem({ typeNouns: given.typeNouns, customInstructions: body.customInstructions, context: ctx })
    return { context, systemWith, system: systemWith(beyond ? `${context}\n\n${beyond}` : context) }
  }

  // ── OpenClaw gateway ───────────────────────────────────────────────────────
  // Proxied here rather than called from the browser: the gateway token is full
  // operator access and stays server-side. No output cap: it is the user's own
  // agent.
  if (target === 'openclaw') {
    // Before the config read: a gateway turn with no conversation has no
    // session to be said in.
    if (!conversationId) return jsonChatError(400, ROUTE_ERROR_COPY.invalid, 'invalid')
    let config: GatewayConfig | null
    try {
      config = await getGatewayConfig(user.id)
    } catch (err) {
      console.warn('[ai] chat gateway config', err instanceof GatewayConfigReadError ? 'unreadable' : 'failed')
      return jsonChatError(503, USER_MESSAGES.upstream, 'server')
    }
    if (!config) return jsonChatError(409, ROUTE_ERROR_COPY.notConnectedGateway, 'not_connected')
    const prompt = await preparePrompt()
    if (prompt instanceof Response) return prompt
    const { system } = prompt

    try {
      const stream = await streamGatewayChat({
        config,
        // Built here from the authenticated user and the UUID checked above,
        // never taken from the body. The client names which CONVERSATION it
        // is; it cannot name another user's session or a reserved gateway
        // namespace. No ownership read: the uid prefix already scopes the key,
        // and a conversation's row does not exist before its first turn ends.
        sessionKey: conversationSessionKey(user.id, conversationId),
        messages: [{ role: 'system', content: system.join('\n\n') }, ...messages],
        signal: anySignal([req.signal, AbortSignal.timeout(CHAT_TIMEOUT_MS)]),
      })
      return new Response(stream, { headers: STREAM_HEADERS })
    } catch {
      return jsonChatError(502, ROUTE_ERROR_COPY.gatewayUnreachable, 'upstream')
    }
  }

  // ── The user's connected model ─────────────────────────────────────────────
  let conn: Opened
  try {
    conn = await openModelConnection(user.id)
  } catch (err) {
    if (err instanceof AiDbError) console.warn('[ai] db', err.op, 'failed', err.code)
    else console.warn('[ai] chat connection read failed')
    return jsonChatError(503, USER_MESSAGES.upstream, 'server')
  }
  if (!conn.ok) {
    switch (conn.reason) {
      case 'unavailable':
        return jsonChatError(503, ROUTE_ERROR_COPY.notConnectedModel, 'not_connected', { available: false })
      case 'blocked_url':
        return jsonChatError(400, USER_MESSAGES.blocked_url, 'blocked_url')
      default:
        return jsonChatError(409, ROUTE_ERROR_COPY.notConnectedModel, 'not_connected')
    }
  }

  const prompt = await preparePrompt()
  if (prompt instanceof Response) return prompt
  const { context, systemWith, system } = prompt

  const { row, creds, model } = conn
  const newest = messages.length - 1
  const turns =
    images.length > 0 && messages[newest].role === 'user'
      ? [...messages.slice(0, newest), { ...messages[newest], images }]
      : messages
  const abort = new AbortController()
  const signal = anySignal([req.signal, abort.signal, AbortSignal.timeout(CHAT_TIMEOUT_MS)])
  const adapter = getAdapter(creds.provider)
  const onFailure = async (err: unknown) => {
    const e = toProviderError(err, creds.provider, 'call')
    logProviderError('chat', creds.provider, e.kind, e.status)
    // Both writes are conditional on the ciphertext this request read: a key
    // replaced in the meantime is never marked for the old one's answer.
    if (e.kind === 'auth') {
      await setConnectionStatus(user.id, row.key_ciphertext, 'failing', 'key_rejected').catch(() => {})
    } else if (e.kind === 'daily_limit') {
      // The connection stays lit: it is connected, and comes back by itself.
      // The pill and the chat line read when from here.
      await setConnectionLimit(user.id, row.key_ciphertext, e.resetAt ?? null).catch(() => {})
    }
    return e
  }

  const request = {
    model,
    modelMeta: row.model_meta ?? {},
    system,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    signal,
  }

  if (await supportsTools(creds.provider, model, creds, signal).catch(() => false)) {
    const events = lookupLoop({
      adapter,
      creds,
      request: { ...request, system: withToolsPrompt(systemWith(context)) },
      messages: turns,
      lookups: makeLookups(sessionSource(user.id, db)),
    })
    // The first round runs before the response exists, so a refused key or a
    // bad model answers JSON exactly as the streamed path's first call does.
    let first: IteratorResult<LoopEvent>
    try {
      first = await events.next()
    } catch (err) {
      const e = await onFailure(err)
      if (e.kind === 'aborted') return new Response(null, { status: 204, headers: NO_STORE })
      return jsonChatError(httpStatusFor(e.kind), e.message, toChatErrorCode(e.kind))
    }
    const frames = (async function* () {
      let r = first
      while (!r.done) {
        const v = r.value
        yield 'action' in v ? { action: v.action } : 'proposal' in v ? { proposal: v.proposal } : v.content
        r = await events.next()
      }
    })()
    return new Response(
      deltasToSse(frames, {
        abort,
        onError: async (err) => {
          const e = await onFailure(err)
          return { error: e.message, code: toChatErrorCode(e.kind) }
        },
      }),
      { headers: STREAM_HEADERS }
    )
  }

  let source: AsyncIterable<string>
  try {
    source = await adapter.openStream(creds, {
      model,
      modelMeta: row.model_meta ?? {},
      system,
      messages: turns,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      signal,
    })
  } catch (err) {
    const e = await onFailure(err)
    if (e.kind === 'aborted') return new Response(null, { status: 204, headers: NO_STORE })
    return jsonChatError(httpStatusFor(e.kind), e.message, toChatErrorCode(e.kind))
  }

  return new Response(
    deltasToSse(source, {
      abort,
      onError: async (err) => {
        const e = await onFailure(err)
        return { error: e.message, code: toChatErrorCode(e.kind) }
      },
    }),
    { headers: STREAM_HEADERS }
  )
}

/** The planner as the caller sees it: their own client (cookie or Bearer), under RLS. */
function sessionSource(userId: string, db: SupabaseClient): LookupSource {
  return {
    items: () => fetchItems(userId, undefined, db),
    projects: () => fetchProjects(userId, db),
    routines: () => fetchRoutines(userId, db),
    seasons: () => fetchSeasons(userId, db),
    goals: () => fetchGoals(userId, db),
    events: (itemId) => fetchItemEvents(itemId, db),
    itemTypes: async () => (await fetchItemTypes(userId, db))?.map((t) => t.name) ?? null,
  }
}
