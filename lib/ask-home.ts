/**
 * ask-home.ts: what Ask home says, worked out: the greeting, and what waits on
 * the user.
 *
 * Pure and client-safe (tests/unit/ai-server-boundary.test.ts): the caller
 * passes the clock and the stores' rows. The day's load line and the list of
 * AI activity it also worked out went when Ask home became a blank new chat
 * (Kirby, 2026-12-31).
 */

import { isTaskLike } from './item-verbs'
import type { Item } from './planner-types'

// ── Greeting ─────────────────────────────────────────────────────────────────

export type DayPart = 'morning' | 'afternoon' | 'evening'

/** 04:00–11:59 morning, 12:00–16:59 afternoon, otherwise evening. */
export function dayPart(minutes: number): DayPart {
  if (minutes >= 4 * 60 && minutes < 12 * 60) return 'morning'
  if (minutes >= 12 * 60 && minutes < 17 * 60) return 'afternoon'
  return 'evening'
}

const DAY_PART_WORD: Record<DayPart, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
}

/** Longer than this, a "first name" is a handle or an address, and is left out. */
const MAX_NAME_CHARS = 24

/**
 * The name a greeting uses: the first word of the account's display name. No
 * fallback to the email's local part: "Morning, itstoughbeingkirby" is worse
 * than "Morning".
 */
export function greetingName(displayName: string | null | undefined): string | null {
  const first = displayName?.trim().split(/\s+/)[0]
  return first && first.length <= MAX_NAME_CHARS ? first : null
}

/**
 * "Morning, Kirby"; "Morning" with no name; "Hello" before the clock is known
 * (only through hydration, which Ask never mounts during). The caller adds the
 * period the setup page's line carries; Ask's own blank page has none.
 */
export function greeting(minutes: number | null, displayName: string | null): string {
  const word = minutes === null ? 'Hello' : DAY_PART_WORD[dayPart(minutes)]
  const name = greetingName(displayName)
  return name ? `${word}, ${name}` : word
}

// ── Needs you ────────────────────────────────────────────────────────────────

/** An item an agent holds: task-shaped, with an assignee. */
export type AgentItem = Exclude<Item, { type: 'habit' }>

function stampOf(iso: string | undefined): number {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? t : 0
}

/**
 * The items an agent is waiting on the user for (`blocked`), longest-waiting
 * first. One with no stamp predates the stamp column, so it has waited longest
 * of all and leads.
 */
export function needsYou(items: readonly Item[]): AgentItem[] {
  return items
    .filter((item): item is AgentItem => isTaskLike(item) && !!item.assignee && item.aiStatus === 'blocked')
    .sort((a, b) => stampOf(a.aiStatusAt) - stampOf(b.aiStatusAt))
}
