'use client';

import { SlidersHorizontal } from 'lucide-react';
import { useViewStore } from '@/lib/view-store';
import { ATLAS_COPY } from '@/lib/atlas-copy';
import type { AtlasKind } from '@/lib/atlas-model';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

/**
 * Atlas's "Show" menu, at the end of the header pill where Display sits on Day
 * and Week: which kinds of card are drawn (any mix, Kirby 2026-12-02), and
 * whether finished and resting cards are. All of it is view-store state, inert
 * and remembered on this device, set once and left. The trigger counts what is
 * hidden, so a hidden card is never a mystery, and "Show everything" puts it
 * all back. A hidden card keeps its place and its pin; it only stops being drawn.
 *
 * A kind the account doesn't have on (goals off, no routines or seasons) has
 * no row and doesn't count, even if it was turned off before.
 */
export function AtlasShowMenu({
  goalsShown,
  collectionsShown,
}: {
  goalsShown: boolean;
  collectionsShown: boolean;
}) {
  const hideFinished = useViewStore((s) => s.atlasHideFinished);
  const hideResting = useViewStore((s) => s.atlasHideResting);
  const hiddenKinds = useViewStore((s) => s.atlasHiddenKinds);
  const setHideFinished = useViewStore((s) => s.setAtlasHideFinished);
  const setHideResting = useViewStore((s) => s.setAtlasHideResting);
  const setKindShown = useViewStore((s) => s.setAtlasKindShown);
  const showAll = useViewStore((s) => s.showAllAtlas);

  const kinds: AtlasKind[] = [
    'project',
    ...(goalsShown ? (['goal'] as const) : []),
    ...(collectionsShown ? (['routine', 'season'] as const) : []),
  ];
  const kindsOff = kinds.filter((k) => hiddenKinds.includes(k)).length;
  const hidden = kindsOff + (hideFinished ? 1 : 0) + (hideResting ? 1 : 0);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="atlas-show"
          aria-label={ATLAS_COPY.showLabel(hidden)}
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors hover:bg-accent hover:text-foreground',
            hidden > 0 ? 'text-foreground' : 'text-muted-foreground'
          )}
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden />
          <span data-narrow-sr="">{ATLAS_COPY.show}</span>
          {hidden > 0 && (
            <span
              data-testid="atlas-show-count"
              aria-hidden
              className="min-w-4 rounded-full bg-accent px-1 text-center text-(length:--text-xs) leading-4 tabular-nums text-foreground"
            >
              {hidden}
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[200px]" data-testid="atlas-show-menu">
        {/* One kind is no choice: the section shows only when there are two. */}
        {kinds.length > 1 && (
          <>
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              {ATLAS_COPY.showKinds}
            </DropdownMenuLabel>
            {kinds.map((k) => (
              <DropdownMenuCheckboxItem
                key={k}
                checked={!hiddenKinds.includes(k)}
                onCheckedChange={(on) => setKindShown(k, on)}
                onSelect={(e) => e.preventDefault()}
                data-testid={`atlas-show-kind-${k}`}
                className="text-sm"
              >
                {ATLAS_COPY.showKind[k]}
              </DropdownMenuCheckboxItem>
            ))}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {kinds.length > 1 ? ATLAS_COPY.showAlso : ATLAS_COPY.showHeading}
        </DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          checked={!hideFinished}
          onCheckedChange={(on) => setHideFinished(!on)}
          onSelect={(e) => e.preventDefault()}
          data-testid="atlas-show-finished"
          className="text-sm"
        >
          {ATLAS_COPY.showFinished}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={!hideResting}
          onCheckedChange={(on) => setHideResting(!on)}
          onSelect={(e) => e.preventDefault()}
          data-testid="atlas-show-resting"
          className="text-sm"
        >
          {ATLAS_COPY.showResting}
        </DropdownMenuCheckboxItem>
        {hidden > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => showAll()}
              data-testid="atlas-show-all"
              className="text-sm text-muted-foreground"
            >
              {ATLAS_COPY.showAll}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
