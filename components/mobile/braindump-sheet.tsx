'use client';

import { useEffect } from 'react';
import { useSwipeable } from 'react-swipeable';

import { Braindump } from '@/components/sidebar/braindump';
import { SectionBoundary } from '@/components/primitives/section-boundary';
import { useDragStore } from '@/lib/drag-store';
import { useMobileNavStore } from '@/lib/mobile-nav-store';
import { cn } from '@/lib/utils';

/**
 * The braindump, as a half-height drawer above the field (mobile overhaul
 * phase 3, mock #d-r2's "Drawer" and #d-r16's empty drawer). Opened by the
 * top-left Braindump key, a pull up from the bar
 * (components/mobile/mobile-bottom-dock.tsx), `goto.braindump` and the
 * onboarding tour (lib/mobile-nav-store.ts `showMobileSurface`); closed by its
 * handle, a swipe down on its top edge, Escape, the key again, or any tab
 * change.
 *
 * It rises from the bottom edge to about half the screen and runs on under
 * the bar, so the field and the tabs sit on top of its foot and stay live:
 * whatever is typed there with nowhere to go lands in this list. The day above
 * stays live too (no scrim), because the point of the drawer is dragging a
 * thought onto the day.
 *
 * While a row is dragged out of it the drawer sinks to a strip just above the
 * field ("drop on the day, or a tab", mock #d-r12), so the whole day is a drop
 * target, and comes back when the drag ends.
 *
 * It holds the real `<Braindump variant="mobile" drawer />`, Display menu and
 * shelf included, so nothing the old braindump tab could do is lost.
 */
function closeBraindump(): void {
  useMobileNavStore.getState().setBraindumpOpen(false);
}

export function BraindumpSheet() {
  const open = useMobileNavStore((s) => s.braindumpOpen);
  const dragging = useDragStore((s) => s.activeId !== null);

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

  const swipe = useSwipeable({
    onSwipedDown: closeBraindump,
    trackMouse: false,
    delta: 40,
    preventScrollOnSwipe: true,
  });

  if (!open) return null;

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-label="Braindump"
      data-testid="braindump-sheet"
      data-peek={dragging ? 'true' : 'false'}
      className={cn(
        // From about half the screen down to the bottom edge, under the bar
        // (z-30), whose height it keeps clear at its foot (`--m-dock-h`), so
        // its last row scrolls up above the field.
        'm-pin absolute bottom-0 z-20 flex flex-col pt-[9px] pb-[var(--m-dock-h,132px)]',
        'top-[max(calc(var(--m-content-top,118px)+40px),46%)]',
        'bg-[var(--paper-3,var(--card))] shadow-[0_-1px_0_var(--border),0_-12px_30px_rgb(0_0_0/12%)] dark:shadow-[0_-1px_0_var(--border),0_-12px_30px_rgb(0_0_0/45%)]',
        'animate-in slide-in-from-bottom duration-200',
        'transition-[transform,left,right,border-radius] duration-200 ease-[var(--ease-out-soft)]',
        dragging
          ? // Sunk to a strip: the head and about two rows show above the
            // field, inset off the edges like a card.
            'inset-x-[10px] translate-y-[calc(100%-var(--m-dock-h,132px)-150px)] rounded-[22px]'
          : 'inset-x-0 rounded-t-[26px]'
      )}
    >
      <div {...swipe} className="flex-none touch-none pb-1">
        <button
          type="button"
          onClick={closeBraindump}
          aria-label="Close braindump"
          data-testid="braindump-sheet-close"
          className="mx-auto flex h-4 w-16 items-start justify-center"
        >
          <span aria-hidden className="h-[5px] w-[38px] rounded-full bg-muted-foreground/30" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <SectionBoundary label="braindump">
          <Braindump variant="mobile" drawer />
        </SectionBoundary>
      </div>
    </section>
  );
}
