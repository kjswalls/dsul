'use client';

import { useEffect, useState } from 'react';
import { useUnsaved } from '@/lib/unsaved';

/** A change waits this long before anything is said, so a short drop in signal says nothing. */
export const SAVED_HERE_AFTER_MS = 10_000;
/** "Syncing" is up for at least this long, or it would only flash. */
export const SYNCING_MIN_MS = 1_200;

export type SavedHere =
  /** Waiting, and safe on this device. */
  | { kind: 'saved' }
  /** Waiting, and only in this tab: the device would not keep it. */
  | { kind: 'open' }
  /** On its way now. */
  | { kind: 'syncing'; count: number };

/**
 * What the header says about changes the server has not had yet
 * (lib/unsaved.ts), or null, which is nearly always. It never says "Syncing"
 * unless it had said "saved" first: a change that went through in a few seconds
 * was never news.
 */
export function useSavedHere(): SavedHere | null {
  const { waiting, since, sending, onDisk } = useUnsaved();
  /** The `since` that has waited long enough. */
  const [dueSince, setDueSince] = useState<number | null>(null);
  const [said, setSaid] = useState<SavedHere | null>(null);

  const due = since !== null && dueSince === since;
  useEffect(() => {
    if (since === null || due) return;
    const t = setTimeout(() => setDueSince(since), Math.max(0, since + SAVED_HERE_AFTER_MS - Date.now()));
    return () => clearTimeout(t);
  }, [since, due]);

  let next: SavedHere | null = said;
  if (said?.kind === 'syncing') {
    // It leaves by the timer below, or goes back if the pass was cut short.
    if (waiting > 0 && sending === 0) next = onDisk ? { kind: 'saved' } : { kind: 'open' };
  } else if (said && (sending > 0 || waiting === 0)) {
    next = { kind: 'syncing', count: Math.max(sending, 1) };
  } else if (waiting > 0 && (due || said)) {
    next = onDisk ? { kind: 'saved' } : { kind: 'open' };
  }
  if (next?.kind !== said?.kind) setSaid(next);

  const finished = said?.kind === 'syncing' && waiting === 0;
  useEffect(() => {
    if (!finished) return;
    const t = setTimeout(() => setSaid(null), SYNCING_MIN_MS);
    return () => clearTimeout(t);
  }, [finished]);

  return next;
}

/** The words, for "device" on the desktop and "phone" on the phone. */
export function savedHereText(state: SavedHere, where: 'device' | 'phone'): string {
  switch (state.kind) {
    case 'saved':
      return `Saved on this ${where}`;
    case 'open':
      return 'Not saved yet. Keep dsul open.';
    case 'syncing':
      return `Syncing ${state.count} ${state.count === 1 ? 'change' : 'changes'}`;
  }
}
