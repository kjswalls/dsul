'use client';

/**
 * The phone's Undo line after a move (mobile overhaul round 2, R2-1): a swipe,
 * a peek menu row or a Pick a day leaves one line above bar D's field, "Moved
 * to Tomorrow · Undo", for about five seconds.
 *
 * It is the undo strip every other planner action already raises
 * (components/notices/app-notices.tsx, hooks/use-undo-toast.ts), worded for the
 * phone. The phone's move writes its history entry as usual, and this file
 * remembers which entry it was and the words to say for it; the strip's hook
 * asks here first. So there is still one strip, one line at a time (a new move
 * replaces it), one timer, and Undo is the planner's own undo of that entry.
 *
 * The words are pure (phoneMoveLabel), so they are tested without a store.
 */
import { addDaysStr } from './container-schedule';
import { getActionLog } from './planner-store';
import { formatTargetDay } from './row-moves';

export type PhoneMoveKind = 'braindump' | 'moved' | 'skipped';

/** How long the line stays, in ms. */
export const PHONE_MOVE_TOAST_MS = 5000;

/**
 * The line's words. `day` is where a move landed, or the day a skip was for;
 * `todayStr` is today in the account's timezone.
 *
 *  · "Back in Braindump"
 *  · "Moved to Tomorrow", "Moved to Today", "Moved to Fri, Dec 18"
 *  · "Skipped today", "Skipped Thu, Dec 17"
 */
export function phoneMoveLabel(kind: PhoneMoveKind, day: string | null, todayStr: string): string {
  if (kind === 'braindump' || !day) return 'Back in Braindump';
  if (kind === 'skipped') return day === todayStr ? 'Skipped today' : `Skipped ${formatTargetDay(day)}`;
  if (day === todayStr) return 'Moved to Today';
  if (day === addDaysStr(todayStr, 1)) return 'Moved to Tomorrow';
  return `Moved to ${formatTargetDay(day)}`;
}

/** The history entry a phone move wrote, and its words. One at a time. */
let pending: { id: string; label: string } | null = null;

/**
 * Run a phone move's write and word the strip for it. `label` is asked after
 * the write, so it can name where the item actually landed. A write that made
 * no history entry (refused, or a no-op) says nothing.
 */
export function sayPhoneMove(write: () => void, label: () => string): void {
  const before = getActionLog()[0]?.id;
  write();
  const top = getActionLog()[0];
  if (!top || top.id === before) return;
  pending = { id: top.id, label: label() };
}

/**
 * The phone's words for this history entry, if a phone move wrote it. Taken
 * once: the strip's hook asks as the entry arrives.
 */
export function takePhoneMoveLabel(actionId: string): string | undefined {
  if (!pending || pending.id !== actionId) return undefined;
  const { label } = pending;
  pending = null;
  return label;
}
