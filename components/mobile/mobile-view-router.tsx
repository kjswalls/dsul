'use client';

import { DayList } from '@/components/views/day-list';
import { DaySchedule } from '@/components/views/day-schedule';
import { WeekList } from '@/components/views/week-list';
import { WeekSchedule } from '@/components/views/week-schedule';
import { PhoneBuckets } from '@/components/mobile/phone-buckets';
import { phoneView } from '@/lib/phone-today';
import { PlannerSkeleton } from '@/components/primitives/planner-skeleton';
import { useViewStore } from '@/lib/view-store';
import { useDragStore } from '@/lib/drag-store';
import { usePlannerPreviewEditable, usePlannerPreviewing, usePlannerSettled } from '@/lib/planner-ready';
import { installPreviewEditGate } from '@/lib/preview-edit-gate';
import { useDisplayDip } from '@/hooks/use-display-dip';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { prefersReducedMotion } from '@/lib/zen-transition';

/**
 * The Today tab's view. Mobile ships a clamped subset of the desktop matrix
 * (lib/phone-today.ts phoneView): Day in Buckets / List / Schedule, Week in
 * List / Schedule (Week Buckets is computer only, and Atlas draws Day). It
 * reuses the exact desktop view components + the shared derivation, except
 * Day × Buckets, which the phone draws one part at a time
 * (components/mobile/phone-buckets.tsx). It reads its own drag state (drop
 * hints) rather than threading it down from the shell.
 *
 * Skeleton until there is something to show, then the view — the look-only
 * preview or the fresh load, in one element tree that is never keyed on which.
 * See the desktop ViewRouter for both edges and why.
 */
export function MobileViewRouter() {
  const storedScope = useViewStore((s) => s.scope);
  const storedLayout = useViewStore((s) => s.layout);
  const { scope, layout } = phoneView(storedScope, storedLayout);
  const settled = usePlannerSettled();
  const previewing = usePlannerPreviewing();
  const visible = settled || previewing;
  const activeId = useDragStore((s) => s.activeId);
  // A Display change redraws the view from faint (hooks/use-display-dip.ts).
  const rootRef = useRef<HTMLDivElement>(null);
  useDisplayDip('canvas', rootRef, { children: true });
  useLayoutRise(rootRef, `${scope}:${layout}`, visible);
  // Ticks on the cached rows, as the desktop ViewRouter (lib/preview-edit-gate.ts).
  const editable = usePlannerPreviewEditable();
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!editable || !root) return;
    return installPreviewEditGate(root);
  }, [editable]);

  const view = (() => {
    if (scope === 'week') return layout === 'schedule' ? <WeekSchedule activeId={activeId} /> : <WeekList />;
    if (layout === 'list') return <DayList />;
    // No overlap-column prop here on purpose: DaySchedule measures its own field
    // and derives how many channels fit at MIN_CHANNEL_PX, so this shell's ~294px
    // gets two where the desktop's ~900px gets six. Neither shell has to know.
    if (layout === 'schedule') return <DaySchedule activeId={activeId} />;
    return <PhoneBuckets activeId={activeId} />;
  })();

  // Same marker the desktop ViewRouter carries, so one readiness check and one
  // set of view assertions work across both shells. The scope and layout are
  // the ones drawn, not the stored ones. `display: contents` keeps this out of layout.
  return (
    <div
      ref={rootRef}
      data-testid="view-root"
      data-view-scope={scope}
      data-view-layout={layout}
      data-shell="mobile"
      // See the desktop ViewRouter — one readiness contract (and one skeleton
      // swap) for both shells: data-loaded is FRESH only, data-preview and
      // inert mark the look-only state.
      data-loaded={settled ? 'true' : 'false'}
      data-preview={previewing ? 'true' : undefined}
      data-preview-edit={editable ? 'true' : undefined}
      data-settle-scope="canvas"
      inert={previewing && !editable}
      style={{ display: 'contents' }}
    >
      {visible ? view : <PlannerSkeleton variant={layout} scope={scope} />}
    </div>
  );
}

/** The new layout's rise: a short travel, no fade (today's lime stays whole). */
export const LAYOUT_RISE = { durationMs: 260, risePx: 14, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' } as const;

/**
 * Picking Day or Week, or a layout, in the title menu (Kirby, 2026-12-28):
 * the new view rises into place instead of appearing at once. Transform only,
 * so nothing is faded through (the accent rule), and nothing outlives the
 * animation. Not on the first draw, not while the skeleton shows, and off
 * under reduced motion. A Display change has its own dip
 * (hooks/use-display-dip.ts); a day step its own slide.
 */
function useLayoutRise(rootRef: RefObject<HTMLDivElement | null>, key: string, visible: boolean) {
  const last = useRef<string | null>(null);
  useLayoutEffect(() => {
    const previous = last.current;
    last.current = visible ? key : null;
    const root = rootRef.current;
    if (!visible || previous === null || previous === key || !root || prefersReducedMotion()) return;
    for (const el of Array.from(root.children) as HTMLElement[]) {
      if (typeof el.animate !== 'function') continue;
      el.animate([{ transform: `translateY(${LAYOUT_RISE.risePx}px)` }, { transform: 'none' }], {
        duration: LAYOUT_RISE.durationMs,
        easing: LAYOUT_RISE.easing,
      });
    }
  }, [rootRef, key, visible]);
}
