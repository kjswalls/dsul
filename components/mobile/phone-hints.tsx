'use client';

import { useEffect, useRef, useState } from 'react';

import { useToday } from '@/lib/collections';
import { subscribeModEvents } from '@/lib/mod-events';
import { useMobileNavStore } from '@/lib/mobile-nav-store';
import { phoneView } from '@/lib/phone-today';
import {
  PHONE_HINT_COPY,
  PHONE_HINT_DISMISS,
  PHONE_HINT_DRAWER,
  PHONE_HINT_MS,
  PHONE_HINT_SWIPE,
  PHONE_HINT_TICK,
  hintForCreated,
  swipeHintApplies,
  usePhoneHint,
  usePhoneHintSlot,
  type RowHintKey,
} from '@/lib/phone-hints';
import { usePlannerStore } from '@/lib/planner-store';
import { isRecurring } from '@/lib/recurrence';
import { useViewStore } from '@/lib/view-store';

/** A row on the phone's day that swipes (components/mobile/swipe-row.tsx). */
const SWIPE_ROWS = '[data-testid="view-root"] [data-phone-row][data-sink-row]';

/**
 * The phone's three one-time hints (lib/phone-hints.ts), one at a time, as a
 * dark line just above the bar (mock #d-r16 F1). Each is recorded as seen the
 * moment it shows, so a reload in its few seconds never shows it again; it
 * leaves after PHONE_HINT_MS or a tap. Mounted by the phone shell only.
 */
export function PhoneHints() {
  const tick = usePhoneHint(PHONE_HINT_TICK);
  const swipe = usePhoneHint(PHONE_HINT_SWIPE);
  const drawer = usePhoneHint(PHONE_HINT_DRAWER);
  const [showing, setShowing] = useState<RowHintKey | null>(null);
  const { todayStr } = useToday();

  // The latest answers, for the event listener below, which subscribes once.
  const live = useRef({ tick, drawer, todayStr, showing });
  useEffect(() => {
    live.current = { tick, drawer, todayStr, showing };
  });

  const show = (key: RowHintKey, markSeen: () => void) => {
    markSeen();
    setShowing(key);
  };

  // Tick and drawer: the user's own adds (the mod event bus raises only those).
  useEffect(
    () =>
      subscribeModEvents((e) => {
        if (e.kind !== 'item.created') return;
        const now = live.current;
        if (now.showing) return;
        const item = usePlannerStore.getState().items.find((i) => i.id === e.itemId);
        if (!item) return;
        const key = hintForCreated({ date: e.date ?? null, recurring: isRecurring(item) }, now.todayStr);
        if (key === PHONE_HINT_TICK && now.tick.due) show(key, now.tick.markSeen);
        else if (key === PHONE_HINT_DRAWER && now.drawer.due) show(key, now.drawer.markSeen);
      }),
    []
  );

  // Swipe: the first time two rows that swipe are on screen (a Buckets part
  // can hold none while the day holds many). Asked once a second, only while
  // the hint is still owed and the day is a list or buckets on Today.
  const todayTab = useMobileNavStore((s) => s.activeTab === 'today');
  const storedScope = useViewStore((s) => s.scope);
  const storedLayout = useViewStore((s) => s.layout);
  const { scope, layout } = phoneView(storedScope, storedLayout);
  const markSwipeSeen = swipe.markSeen;
  const watchSwipe = swipe.due && !showing && todayTab && scope === 'day';
  useEffect(() => {
    if (!watchSwipe) return;
    const t = window.setInterval(() => {
      const rows = document.querySelectorAll(SWIPE_ROWS).length;
      if (swipeHintApplies({ todayTab: true, scope: 'day', layout, rows })) {
        markSwipeSeen();
        setShowing(PHONE_HINT_SWIPE);
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [watchSwipe, layout, markSwipeSeen]);

  useEffect(() => {
    if (!showing) return;
    const t = window.setTimeout(() => setShowing(null), PHONE_HINT_MS);
    return () => window.clearTimeout(t);
  }, [showing]);

  // Published for the home-screen hint, which steps aside meanwhile.
  useEffect(() => {
    usePhoneHintSlot.getState().setShowing(showing);
    return () => usePhoneHintSlot.getState().setShowing(null);
  }, [showing]);

  if (!showing) return null;
  return (
    <div
      data-testid="phone-hint"
      data-hint={showing}
      role="status"
      onClick={() => setShowing(null)}
      className="m-pin absolute inset-x-[22px] bottom-[calc(var(--m-dock-h,132px)+12px)] z-40 flex items-center gap-2.5 rounded-[14px] bg-foreground px-3.5 py-[11px] text-left text-[14px] text-background shadow-[0_8px_22px_rgb(0_0_0/18%)] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-200"
    >
      <span className="min-w-0 flex-1">{PHONE_HINT_COPY[showing]}</span>
      <button type="button" className="flex-none text-[13px] text-background/60">
        {PHONE_HINT_DISMISS}
      </button>
    </div>
  );
}
