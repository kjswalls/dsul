import { callerRefused, jsonError, jsonOk, readJson, requireCaller } from '@/app/api/ai/_shared/guard'
import { convFailure, convThrew } from '@/app/api/ai/_shared/conversations'
import { parseSearch, searchConversations } from '@/lib/ai-server/conversations'
import { takeToken } from '@/lib/ai-server/rate-limit'
import type { SearchResponse } from '@/lib/conversation-types'

/**
 * POST /api/ai/conversations/search `{ q }` (2..100 code points after trim):
 * `{ results }`, at most 50, newest first, one per conversation.
 *
 * A POST, not a GET, so what the user searched for stays out of URLs and
 * request logs. The guard's same-origin check refuses a cross-site browser request.
 * Takes the browser's cookie session or the iPhone app's Bearer token
 * (guard.ts requireCaller), and searches only the caller's own rows (RLS).
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BYTES = 1_024

export async function POST(req: Request): Promise<Response> {
  const caller = await requireCaller(req)
  if (!caller.ok) return callerRefused(caller)
  const { user, db, via } = caller

  const read = await readJson<unknown>(req, MAX_BYTES)
  if (!read.ok) return jsonError(read.status, read.error)
  const q = parseSearch(read.body)
  if (q === null) return jsonError(400, 'invalid')
  if (!takeToken(user.id, 'conv_search')) return jsonError(429, 'busy')

  try {
    const hits = await searchConversations(db, user.id, q)
    if (!hits.ok) return convFailure(hits, via)
    const body: SearchResponse = { results: hits.value }
    return jsonOk(body)
  } catch (err) {
    return convThrew('search', err, via)
  }
}
