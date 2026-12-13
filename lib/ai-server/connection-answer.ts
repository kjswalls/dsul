import { resolveAICapabilities } from '@/lib/ai-registry'
import type { AIConnectionResponse } from '@/lib/ai-types'
import {
  AiDbError,
  isReadable,
  readAIHidden,
  readModelConnection,
  readOpenClawStatus,
  toConnectionView,
  type RowRead,
} from './connections'
import { loadEncryptionKey } from './secret-box'

/**
 * The client's AI gate answer for one account: what is connected, whether
 * OpenClaw is, and whether the account said "No AI, thanks". GET
 * /api/ai/connection answers it to a browser; the iPhone's planner payload
 * reduces it to one yes or no (`phoneChatFrom`).
 *
 * The key never leaves here: an unreadable key (another deploy's encryption
 * key, say) shows as failing from memory, and the row is NEVER written: it may
 * be perfectly good to the deploy that sealed it. Throws AiDbError (or any
 * read's failure) for the caller to answer.
 */
export async function readConnectionAnswer(userId: string): Promise<AIConnectionResponse> {
  // OpenClaw needs no encryption key, so it is answered either way.
  const key = loadEncryptionKey()
  const noKey: RowRead = { kind: 'unavailable', reason: 'no_key' }
  const [openclaw, read, aiHidden] = await Promise.all([
    readOpenClawStatus(userId),
    key.ok ? readModelConnection(userId) : Promise.resolve(noKey),
    readAIHidden(userId),
  ])

  if (read.kind === 'unavailable') return { available: false, model: null, openclaw, aiHidden }
  if (read.kind === 'none') return { available: true, model: null, openclaw, aiHidden }
  return { available: true, model: toConnectionView(read.row, isReadable(read.row, userId)), openclaw, aiHidden }
}

/**
 * Does anything answer chat for this account? The one gate
 * (lib/ai-registry.ts `resolveAICapabilities`), asked with the device choice
 * that lets either answer ('model', which falls back to a paired gateway),
 * since the phone has no choice of its own. "No AI, thanks" answers no. A
 * browser's own OpenClaw pairing is that browser's, never the phone's.
 */
export function phoneChatFrom(answer: AIConnectionResponse): boolean {
  return resolveAICapabilities({
    phase: 'ready',
    available: answer.available,
    model: answer.model,
    openclaw: answer.openclaw,
    choice: 'model',
    aiHidden: answer.aiHidden,
  }).canChat
}

/**
 * The iPhone's AI answer for `/api/app/planner`: whether chat is available,
 * and nothing about the key or the provider. Null when it could not be read,
 * which the phone treats as no (the gate fails closed); a failed read never
 * fails the planner load.
 */
export async function readPhoneChat(userId: string): Promise<boolean | null> {
  try {
    return phoneChatFrom(await readConnectionAnswer(userId))
  } catch (err) {
    // A database error's details can carry the whole row: only the code.
    if (err instanceof AiDbError) console.warn('[app/planner] ai read', err.op, 'failed', err.code)
    else console.warn('[app/planner] ai read failed')
    return null
  }
}
