'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Lightbulb } from 'lucide-react';

import { TuckedNotice, useLeaving } from '@/components/notices/tucked-notice';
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
import { useFootSlotStore } from '@/lib/foot-slot';
import { usePlannerStore } from '@/lib/planner-store';
import { isRecurring } from '@/lib/recurrence';
import { useViewStore } from '@/lib/view-store';

/** A row on the phone's day that swipes (components/mobile/swipe-row.tsx). */
const SWIPE_ROWS = '[data-testid="view-root"] [data-phone-row][data-sink-row]';

/**
 * The phone's three one-time hints (lib/phone-hints.ts), one at a time, as the
 * tucked notice on the field (components/notices/tucked-notice.tsx). Each is recorded as seen the
 * moment it shows, so a reload in its few seconds never shows it again; it
 * leaves after PHONE_HINT_MS or a tap. Mounted by the phone shell only.
 */
export function PhoneHints() {
  const tick = usePhoneHint(PHONE_HINT_TICK);
  const swipe = usePhoneHint(PHONE_HINT_SWIPE);
  const drawer = usePhoneHint(PHONE_HINT_DRAWER);
  const [showing, setShowing] = useState<RowHintKey | null>(null);
  // How much of its time has gone, for one that a newer notice covered.
  const [spent, setSpent] = useState(0);
  const { todayStr } = useToday();

  // The latest answers, for the event listener below, which subscribes once.
  const live = useRef({ tick, drawer, todayStr, showing });
  useEffect(() => {
    live.current = { tick, drawer, todayStr, showing };
  });

  const show = (key: RowHintKey, markSeen: () => void) => {
    markSeen();
    setSpent(0);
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
        setSpent(0);
        setShowing(PHONE_HINT_SWIPE);
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [watchSwipe, layout, markSwipeSeen]);

  // Published for the home-screen hint, which steps aside meanwhile.
  useEffect(() => {
    usePhoneHintSlot.getState().setShowing(showing);
    return () => usePhoneHintSlot.getState().setShowing(null);
  }, [showing]);

  const { shown, leaving } = useLeaving(useMemo(() => (showing ? { key: showing } : null), [showing]));
  // It waits while something is being said on the slot (an undo, a toast).
  const saying = useFootSlotStore((s) => s.up);
  const slot = useFootSlotStore((s) => s.slots.at(-1) ?? null);
  if (!shown || !slot || saying) return null;
  const done = () => setShowing(null);
  return createPortal(
    <TuckedNotice
      key={shown.key}
      icon={<Lightbulb />}
      word={PHONE_HINT_COPY[shown.key]}
      tone="quiet"
      wraps
      tapCloses
      actions={[{ label: PHONE_HINT_DISMISS, onPress: done }]}
      durationMs={PHONE_HINT_MS}
      spentMs={spent}
      onPause={setSpent}
      onExpire={done}
      onDismiss={done}
      leaving={leaving}
      attrs={{ 'data-testid': 'phone-hint', 'data-hint': shown.key }}
    />,
    slot
  );
}
