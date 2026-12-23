'use client';

import { useEffect } from 'react';
import { heldItemIds } from '@/hooks/use-planner-catch-up';
import { BACK_ONLINE_DELAYS_MS, isLockStolen, surelyOffline } from '@/lib/offline-mode';
import { catchUpPlanner, usePlannerStore } from '@/lib/planner-store';
import { createClient } from '@/lib/supabase';
import { adoptUnsaved, sendUnsaved, unsavedWritten, useUnsaved } from '@/lib/unsaved';

const itemPageId = (): string | null => /^\/item\/([^/]+)/.exec(window.location.pathname)?.[1] ?? null;

const isTyping = (): boolean => {
  const el = document.activeElement;
  return el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
};

/**
 * An item's own page is not `held` here as it is for an ordinary catch-up: it is
 * drawn from the copy, and nothing asks again once this has. So it waits for
 * the typing to stop instead, and the page takes the fresh row.
 */
const heldWhileOffline = (): ReadonlySet<string> => {
  const held = heldItemIds();
  const page = itemPageId();
  if (page) held.delete(page);
  return held;
};

const RELOADED_KEY = 'dsul-offline-reloaded';

/**
 * A page whose sign-in lock another tab took can never reach the server again
 * (isLockStolen), so it is loaded afresh: what was changed is on the disk, and
 * only when nothing is open or being typed. Once a minute at most.
 */
async function reloadIfCutOff(): Promise<void> {
  if (surelyOffline()) return;
  const err: unknown = await createClient().auth.getSession().then(() => null, (e: unknown) => e);
  if (!err || !isLockStolen(err) || isTyping() || heldWhileOffline().size > 0 || !useUnsaved.getState().onDisk) return;
  const last = Number(window.sessionStorage.getItem(RELOADED_KEY) ?? 0);
  if (Date.now() - last < 60_000) return;
  // Only once there is something to load: a page load that fails is worse than this one.
  if (!(await fetch('/manifest.json', { method: 'HEAD', cache: 'no-store' }).then((r) => r.ok, () => false))) return;
  await unsavedWritten();
  window.sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
  window.location.reload();
}

/**
 * While the planner is open from this browser's copy (planner-store's
 * `isOffline`), keep asking for the server. The first catch-up it answers ends
 * that, and what was waiting is sent.
 *
 * In the provider rather than AppShell, because a detail page opened offline
 * has no AppShell behind it. On a clock as well as on the browser's word:
 * `online` never comes when the machine was online and only the server was away.
 */
export function useBackOnline(): void {
  const isOffline = usePlannerStore((s) => s.isOffline);
  const userId = usePlannerStore((s) => s.userId);

  useEffect(() => {
    if (!isOffline || !userId) return;
    let tries = 0;
    let busy = false;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const later = () => {
      if (stopped) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void ask(), BACK_ONLINE_DELAYS_MS[Math.min(tries, BACK_ONLINE_DELAYS_MS.length - 1)]);
      tries += 1;
    };
    const ask = async () => {
      if (busy || stopped) return;
      if (itemPageId() && isTyping()) return later();
      busy = true;
      try {
        await adoptUnsaved(userId);
        await catchUpPlanner({ heldItemIds: heldWhileOffline });
        if (usePlannerStore.getState().isOffline) await reloadIfCutOff();
        else await sendUnsaved();
      } catch (err) {
        console.warn('[planner] still offline', err);
      } finally {
        busy = false;
        later();
      }
    };
    const now = () => {
      if (document.visibilityState !== 'visible') return;
      tries = 0;
      void ask();
    };

    later();
    window.addEventListener('online', now);
    window.addEventListener('focus', now);
    document.addEventListener('visibilitychange', now);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('online', now);
      window.removeEventListener('focus', now);
      document.removeEventListener('visibilitychange', now);
    };
  }, [isOffline, userId]);
}
