/**
 * Day done on the phone (mobile overhaul phase 6; mock #d-r16 "Day done"):
 * when today is cleared (lib/day-done.ts, the same answer as the lime tab icon
 * and the aurora), Today on the phone says so in place, under the relay field:
 * "That's the day.", the count, and the done rows folded away.
 *
 * Pure, so the words and the tomorrow count are tested without a screen.
 */

import { isItemActiveOn, type ActivationContext } from './active'
import { occursOn } from './reminders/due'
import type { Item } from './planner-types'

export const PHONE_DAY_DONE_TITLE = "That's the day."

/**
 * How many things tomorrow holds so far: what occurs and is active on it, the
 * day's own rows (subtasks are their parent's). The same two predicates
 * dayDoneCount composes, so this never counts a row the grid hides.
 */
export function dayItemCount(items: readonly Item[], dateStr: string, ctx: ActivationContext): number {
  let n = 0
  for (const item of items) {
    if ('parentItemId' in item && item.parentItemId) continue
    if (!occursOn(item, dateStr, ctx.userTimezone)) continue
    if (!isItemActiveOn(item, dateStr, ctx)) continue
    n++
  }
  return n
}

/** "All 9 done. Tomorrow has 4 so far." */
export function phoneDayDoneLine(done: number, tomorrow: number): string {
  const lead = done === 1 ? 'The one thing is done.' : `All ${done} done.`
  const next =
    tomorrow === 0 ? 'Nothing on tomorrow yet.' : `Tomorrow has ${tomorrow} so far.`
  return `${lead} ${next}`
}

/** The fold's label over the done rows. */
export function phoneDayDoneFold(done: number): string {
  return `Done · ${done}`
}
