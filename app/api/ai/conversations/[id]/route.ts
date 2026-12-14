import { callerRefused, isSameOrigin, jsonError, jsonOk, readJson, requireCaller, requireSession } from '@/app/api/ai/_shared/guard'
import { convFailure, convThrew } from '@/app/api/ai/_shared/conversations'
import {
  deleteConversation,
  getThread,
  parsePatch,
  patchConversation,
} from '@/lib/ai-server/conversations'
import { takeToken } from '@/lib/ai-server/rate-limit'
import { UUID_RE } from '@/lib/conversation-types'

/**
 * /api/ai/conversations/<id>: one saved conversation.
 *
 *   GET     ?before=<pos>  { conversation, messages (ascending, at most 100), hasEarlier }
 *   PATCH   { title?, starred? } | { addChanges } (a tally travels alone)  { conversation }
 *   DELETE  { ok: true }: gone at once, messages and all (no trash)
 *
 * 404 `not_found` for a conversation that is not this user's or no longer
 * exists; the two are the same answer on purpose. PATCH and DELETE are
 * same-origin only. PATCH alone also takes the iPhone app's Bearer token
 * (guard.ts requireCaller), and takes from it everything it takes from a
 * browser: a rename (`title`), a star (`starred`) or a tally (`addChanges`),
 * each only on the caller's own conversations, under RLS through the token's
 * client. Every response is `no-store`.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PATCH_MAX_BYTES = 4_096

type Params = { params: Promise<{ id: string }> }

export async function GET(req: Request, { params }: Params): Promise<Response> {
  const session = await requireSession()
  if (!session) return jsonError(401, 'unauthorized')
  const { user, db } = session

  const { id } = await params
  if (!UUID_RE.test(id)) return jsonError(400, 'invalid')
  const rawBefore = new URL(req.url).searchParams.get('before')
  let before: number | null = null
  if (rawBefore !== null) {
    if (!/^[1-9]\d{0,8}$/.test(rawBefore)) return jsonError(400, 'invalid')
    before = Number(rawBefore)
  }
  if (!takeToken(user.id, 'conv_read')) return jsonError(429, 'busy')

  try {
    const thread = await getThread(db, user.id, id, { before })
    return thread.ok ? jsonOk(thread.value) : convFailure(thread)
  } catch (err) {
    return convThrew('thread', err)
  }
}

export async function PATCH(req: Request, { params }: Params): Promise<Response> {
  // The one method here the iPhone app may call too: its Bearer token or the
  // browser's cookie session, guard.ts requireCaller. Either caller may send
  // any patch parsePatch accepts (title, starred, or addChanges, the tally the
  // phone sends after a card is accepted), on their own rows only: `db` runs as
  // the caller, under RLS. GET and DELETE stay cookie-only.
  const caller = await requireCaller(req)
  if (!caller.ok) return callerRefused(caller)
  const { user, db } = caller

  const read = await readJson<unknown>(req, PATCH_MAX_BYTES)
  if (!read.ok) return jsonError(read.status, read.error)
  const { id } = await params
  if (!UUID_RE.test(id)) return jsonError(400, 'invalid')
  const patch = parsePatch(read.body)
  if (!patch) return jsonError(400, 'invalid')
  if (!takeToken(user.id, 'conv_write')) return jsonError(429, 'busy')

  try {
    const done = await patchConversation(db, user.id, id, patch)
    return done.ok ? jsonOk({ conversation: done.value }) : convFailure(done, caller.via)
  } catch (err) {
    return convThrew('patch', err, caller.via)
  }
}

export async function DELETE(req: Request, { params }: Params): Promise<Response> {
  const session = await requireSession()
  if (!session) return jsonError(401, 'unauthorized')
  if (!isSameOrigin(req)) return jsonError(403, 'forbidden')
  const { user, db } = session

  const { id } = await params
  if (!UUID_RE.test(id)) return jsonError(400, 'invalid')
  if (!takeToken(user.id, 'conv_write')) return jsonError(429, 'busy')

  try {
    const done = await deleteConversation(db, user.id, id)
    return done.ok ? jsonOk({ ok: true }) : convFailure(done)
  } catch (err) {
    return convThrew('delete', err)
  }
}
