'use client';

import { useSwipeable, type SwipeEventData } from 'react-swipeable';
import { DayBuckets } from '@/components/views/day-buckets';
import { usePhonePart } from '@/hooks/use-phone-part';
import { useDragStore } from '@/lib/drag-store';
import { stepPart } from '@/lib/phone-today';
import { rowSwipeActive } from '@/lib/row-swipe';

/**
 * Whether a swipe began inside something that scrolls sideways, which owns
 * that drag (the same test the shell's Back swipe makes).
 */
function startedInSideScroller(e: SwipeEventData): boolean {
  let el = e.event.target instanceof Element ? e.event.target : null;
  while (el && el !== document.body) {
    if (el.scrollWidth > el.clientWidth) {
      const x = getComputedStyle(el).overflowX;
      if (x === 'auto' || x === 'scroll') return true;
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * Day × Buckets on the phone (mobile overhaul phase 2, B3): one part of the
 * day at a time, or All as one line of parts, chosen on the part track in the
 * header (components/mobile/part-track.tsx). A sideways swipe walks the
 * track: left for the next part, right for the one before. At either end the
 * swipe changes tabs instead (hooks/use-tab-swipe.ts).
 *
 * A swipe that starts on a row is the row's own (its swipe actions stop the
 * event, and `rowSwipeActive` backs that up), and nothing moves during a drag.
 */
export function PhoneBuckets({ activeId }: { activeId: string | null }) {
  const { part, nowPart, pick } = usePhonePart();
  const swipe = (dir: 1 | -1) => (e: SwipeEventData) => {
    if (rowSwipeActive.current || useDragStore.getState().activeId || startedInSideScroller(e)) return;
    const next = stepPart(part, dir);
    if (next !== part) pick(next);
  };
  const handlers = useSwipeable({
    onSwipedLeft: swipe(1),
    onSwipedRight: swipe(-1),
    trackMouse: false,
    delta: 50,
    preventScrollOnSwipe: false,
  });
  // Past its first and last part a swipe is the tabs' (lib/tab-swipe.ts).
  const steps = ([1, -1] as const).filter((dir) => stepPart(part, dir) !== part).join(' ');
  return (
    <div data-testid="phone-buckets" data-part={part} data-swipe-steps={steps} data-preview-ok="swipe" className="flex min-h-0 flex-1 flex-col" {...handlers}>
      <DayBuckets activeId={activeId} phone={{ part, nowPart, onPick: pick }} />
    </div>
  );
}
