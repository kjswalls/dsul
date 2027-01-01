'use client';

import { Activity, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Braindump } from '@/components/sidebar/braindump';
import { BraindumpGlyph } from '@/components/mobile/tab-glyphs';
import { TabTitle } from '@/components/mobile/tab-title';
import { usePageHead } from '@/hooks/use-page-head';
import { SectionBoundary } from '@/components/primitives/section-boundary';
import { AvatarKey } from '@/components/mobile/mobile-header';
import { useDragStore } from '@/lib/drag-store';
import { tabPageDrawn, useMobileNavStore } from '@/lib/mobile-nav-store';
import { cn } from '@/lib/utils';

/** How long after Today is up the page behind the Braindump tab is made. */
const READY_MS = 1500;

/**
 * The braindump as a page of its own, the bar's Braindump tab (Kirby,
 * 2026-12-21, mock "Braindump as a tab" and field-keys round 3). Before, it
 * was a half-height drawer over Today that followed the finger; Kirby found
 * the list and the sheet fighting over each scroll, and asked for a tab.
 *
 * It is still `braindumpOpen` over Today rather than a tab of its own in the
 * store, so every door that opened the drawer opens the page: the tab, the
 * tour and `goto.braindump` (lib/mobile-nav-store.ts `showMobileSurface`).
 * Any tab change, Escape, or the Today tab closes it. Today stays mounted
 * under it, so going back costs nothing, and this page stays ready under
 * Today the same way (its scroll place kept).
 *
 * It fills the screen under the bar (z-20, the dock is z-30), with its own
 * top row (the title and the avatar key, as Today's header has), and keeps
 * the bar's height clear at its foot so its last row scrolls up above the
 * field. The field adds here while it is open (the dock's `addTo`).
 *
 * While a row is dragged out of it the page sinks to a strip just above the
 * field ("drop on the day", mock #d-r12), so the whole day is a drop target,
 * and comes back when the drag ends.
 *
 * It holds the real `<Braindump variant="mobile" drawer />`. Its top row is
 * Today's (Kirby, 2026-12-21: one title, no count, no Organize, Paused or Do
 * stuff keys): the Display menu as a frosted key at the top left, where Today
 * has Organize, the title, and the avatar key. Its rows take Today's size
 * (app/globals.css, the phone's list rows).
 */
function closeBraindump(): void {
  useMobileNavStore.getState().setBraindumpOpen(false);
}

export function BraindumpSheet() {
  const open = useMobileNavStore((s) => s.braindumpOpen);
  // On screen: open, or being swiped in or out beside Today (hooks/use-tab-swipe.ts).
  const shown = useMobileNavStore((s) => tabPageDrawn('braindump', s));
  const dragging = useDragStore((s) => s.activeId !== null);
  // Where the list's Display menu draws its key (Braindump's displaySlot).
  // Hiding the page lets go of the ref; the slot itself is still there, and
  // forgetting it drew the whole list a second time on the way back in.
  const [displaySlot, setDisplaySlot] = useState<HTMLSpanElement | null>(null);
  const keepSlot = useCallback((el: HTMLSpanElement | null) => {
    if (el) setDisplaySlot(el);
  }, []);
  // Where the list sends its open count, beside the title (I4).
  const [countSlot, setCountSlot] = useState<HTMLSpanElement | null>(null);
  const keepCount = useCallback((el: HTMLSpanElement | null) => {
    if (el) setCountSlot(el);
  }, []);
  // Where the list sends what Display has set, under the title.
  const [chipsSlot, setChipsSlot] = useState<HTMLDivElement | null>(null);
  const keepChips = useCallback((el: HTMLDivElement | null) => {
    if (el) setChipsSlot(el);
  }, []);
  const list = useMemo(
    () => (
      <Braindump variant="mobile" drawer displaySlot={displaySlot} countSlot={countSlot} chipsSlot={chipsSlot} />
    ),
    [displaySlot, countSlot, chipsSlot]
  );
  const rootRef = useRef<HTMLElement>(null);
  const headRef = useRef<HTMLDivElement>(null);


  /**
   * Made ready behind Today once the app has settled, and kept there: a long
   * braindump is a lot of rows to build, and built on the tap it was the
   * slowest thing in the bar. A hidden <Activity> is drawn when the browser is
   * free, listens to nothing, and only has to be shown.
   */
  const [ready, setReady] = useState(shown);
  if (shown && !ready) setReady(true);
  useEffect(() => {
    if (ready) return;
    const t = setTimeout(() => startTransition(() => setReady(true)), READY_MS);
    return () => clearTimeout(t);
  }, [ready]);

  // Escape closes it, unless something on top of it (a menu, a dialog) took
  // the key first.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) closeBraindump();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // `shown`, not `ready`: made ready behind Today, the page has no refs to
  // measure until it is shown.
  usePageHead(headRef, rootRef, shown);

  if (!ready) return null;

  return (
    <Activity mode={shown ? 'visible' : 'hidden'}>
      <section
        ref={rootRef}
        data-m-page=""
        data-tab-page="braindump"
        role="region"
        aria-label="Braindump"
        data-testid="braindump-sheet"
        data-peek={dragging ? 'true' : 'false'}
        className={cn(
          'absolute inset-y-0 z-20 flex flex-col pb-[var(--m-dock-h,132px)]',
          'bg-background',
          'transition-[transform,translate,left,right,border-radius] duration-200 ease-[var(--ease-out-soft)]',
          dragging
            ? // Sunk to a strip: the head and about two rows show above the
              // field, inset off the edges like a card.
              'inset-x-[10px] translate-y-[calc(100%-var(--m-dock-h,132px)-150px)] rounded-[22px] bg-[var(--paper-3,var(--card))] shadow-[0_-1px_0_var(--border),0_-12px_30px_rgb(0_0_0/12%)]'
            : 'inset-x-0'
        )}
      >
        {/* The top line floats over the list with Today's fade under it
            (Kirby, 2026-12-29), so rows pass beneath it; what Display has set
            rides under the title, as Today's chips do. */}
        <div ref={headRef} data-testid="braindump-head" className={cn('m-page-head', dragging && 'hidden')}>
          <span aria-hidden className="m-page-fade" />
        <div className="relative flex flex-none items-center gap-1 px-[var(--m-key-gutter)] pt-[var(--m-keys-top)] pb-1">
          {/* Today's line (round 9): the title on the left, small bare icons
              on the right, Display then your avatar. */}
          {/* I4 (Kirby, 2026-12-29): the tray, the name, and the list's open
              count in grey, which the list sends to the slot. */}
          <h2 className="min-w-0 flex-1">
            <TabTitle icon={<BraindumpGlyph />} name="Braindump" slot place={<span ref={keepCount} className="contents" />} />
          </h2>
          <span
            ref={keepSlot}
            data-testid="braindump-display-key"
            className="m-bar-key flex flex-none items-center justify-center text-foreground [&>button]:size-full [&>button]:rounded-[inherit] [&>button]:text-foreground [&_svg]:size-[18px] [&_svg]:stroke-[1.6] [&>button>span]:right-[9px] [&>button>span]:top-[10px] [&>button>span]:rounded-[2px]"
          />
          <AvatarKey href="/settings" bare />
        </div>
          <div ref={keepChips} data-m-chips="" className="relative px-[var(--m-key-gutter)] empty:hidden" />
        </div>
        <div data-m-rows="" className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <SectionBoundary label="braindump" resetKey={String(open)}>
            {list}
          </SectionBoundary>
        </div>
      </section>
    </Activity>
  );
}
