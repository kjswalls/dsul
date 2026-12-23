'use client';

import { CloudOff, RefreshCw } from 'lucide-react';
import { savedHereText, useSavedHere, type SavedHere } from '@/hooks/use-saved-here';
import { cn } from '@/lib/utils';

/**
 * The words, then the sign. A crossed-out cloud rather than a crossed-out wifi:
 * it is as true when the network is fine and the server is slow.
 */
export function SavedHereWords({
  state,
  where,
  wordsClassName,
}: {
  state: SavedHere;
  where: 'device' | 'phone';
  wordsClassName?: string;
}) {
  const Icon = state.kind === 'syncing' ? RefreshCw : CloudOff;
  return (
    <>
      <span className={cn('truncate', wordsClassName)}>{savedHereText(state, where)}</span>
      <Icon aria-hidden className="size-3.5 flex-none" strokeWidth={2} />
    </>
  );
}

/**
 * The desktop header's one sign that changes are waiting to reach the server
 * (Kirby's A, 2026-12-23; memory/plans/offline.md): a muted line on the empty
 * side of the row, level with the date. h-8 like its neighbours, so the row
 * never grows. Where the canvas has no room beside the capsule it is the sign
 * alone, with the words for a hover and a screen reader; on the narrowest it
 * leaves the row for the space above it. The phone's takes the date's place under the title
 * (components/mobile/mobile-header.tsx).
 */
export function SavedHereLine({ className, tight = false }: { className?: string; tight?: boolean }) {
  const state = useSavedHere();
  return (
    // Always there, so a screen reader hears it fill; out of the row while empty.
    <div role="status" className={cn(
        'flex shrink-0 empty:absolute @max-[480px]/canvas:absolute @max-[480px]/canvas:top-0 @max-[480px]/canvas:right-4 @max-[480px]/canvas:mt-0',
        className
      )}>
      {state && (
        <span
          data-testid="saved-here"
          data-kind={state.kind}
          title={savedHereText(state, 'device')}
          className="flex h-8 min-w-0 items-center gap-1.5 text-[12.5px] text-muted-foreground motion-safe:animate-in motion-safe:fade-in-0"
        >
          <SavedHereWords state={state} where="device" wordsClassName={tight ? '@max-[960px]/canvas:sr-only' : '@max-[640px]/canvas:sr-only'} />
        </span>
      )}
    </div>
  );
}
