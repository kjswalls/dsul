'use client';

import { useRef } from 'react';
import { Target, X } from 'lucide-react';
import { ContainerSquare, PriorityDot, type DisplayMenuHandle } from '@/components/primitives/display-menu';
import {
  clauseText,
  removeDisplaySetting,
  useDisplaySummary,
  type DisplayClause,
  type DisplayGlyph,
  type DisplayRemoval,
  type DisplaySurface,
} from '@/lib/display-summary';
import { NO_PRIORITY } from '@/lib/filters';

/**
 * The phone's Display chips (E2, Kirby's pick 2026-12-26): under the header,
 * one frosted chip per thing the page's Display menu has set, and one per
 * value of a filter. A chip's words open Display; its ✕ takes just that one
 * off (`removeDisplaySetting`, the shelf's own). The desktop keeps the shelf's
 * paragraph (components/primitives/display-shelf.tsx); both read the one
 * summary in lib/display-summary.ts, so the chips show exactly when the Display
 * key's dot is lit and name exactly what it counts.
 *
 * One line that scrolls sideways when it outgrows the screen, rather than
 * wrapping into a second row that pushes the list down.
 *
 * Lime: a project square or the Low dot can be lime; they are data glyphs at
 * full strength, and nothing here fades them.
 */
export function DisplayChips({
  menu,
  fallback,
  surface = 'canvas',
}: {
  menu: React.RefObject<DisplayMenuHandle | null>;
  /** Where focus goes when the last ✕ takes the chips away. None: the menu's own key. */
  fallback?: React.RefObject<HTMLElement | null>;
  /** Whose Display menu this is: the planner's, or the Braindump page's. */
  surface?: DisplaySurface;
}) {
  const { clauses } = useDisplaySummary(surface);
  const rootRef = useRef<HTMLDivElement>(null);
  if (clauses.length === 0) return null;

  const chips = clauses.flatMap((c) => chipsOf(c));

  /**
   * Focus goes on before the chip unmounts: to the next chip's ✕, the one
   * before when this was the last, or the title when no chip is left.
   */
  const remove = (e: React.MouseEvent<HTMLButtonElement>, removal: DisplayRemoval) => {
    if (e.detail > 1) return;
    const all = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>('[data-chip-remove]') ?? []);
    const i = all.indexOf(e.currentTarget);
    const next = all[i + 1] ?? all[i - 1];
    if (next) next.focus({ preventScroll: true });
    else if (fallback) fallback.current?.focus({ preventScroll: true });
    else menu.current?.focus();
    removeDisplaySetting(surface, removal);
  };

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label="Display settings"
      data-testid="display-chips"
      className="m-chips pointer-events-auto -mx-[var(--m-key-gutter)] flex gap-1.5 overflow-x-auto px-[var(--m-key-gutter)] pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {chips.map((chip) => (
        <span key={chip.key} data-chip={chip.key} className="m-chip flex h-7 flex-none items-center rounded-[9px] text-[13px]">
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={`${chip.text}. Open Display`}
            onClick={(e) => {
              if (e.detail > 1) return;
              menu.current?.open(fallback);
            }}
            className="flex h-full items-center gap-1.5 pl-2.5 pr-1 text-muted-foreground"
          >
            {chip.glyph && <Glyph glyph={chip.glyph} />}
            {chip.lead && <span>{chip.lead}</span>}
            <span className="font-semibold text-foreground">{chip.label}</span>
          </button>
          <button
            type="button"
            data-chip-remove=""
            aria-label={`Remove ${chip.text}`}
            onClick={(e) => remove(e, chip.removal)}
            className="relative grid h-full w-7 place-items-center rounded-r-[9px] text-muted-foreground active:text-foreground"
          >
            <X className="size-3.5" strokeWidth={2} aria-hidden />
          </button>
        </span>
      ))}
    </div>
  );
}

interface Chip {
  key: string;
  lead?: string;
  label: string;
  glyph?: DisplayGlyph;
  /** What a screen reader hears for the chip. */
  text: string;
  removal: DisplayRemoval;
}

/** The short lead words a chip carries; the shelf's own ("Grouped by") would crowd a phone line. */
const LEAD = { group: 'By', sort: 'Sorted by', type: 'Showing' } as const;

function chipsOf(c: DisplayClause): Chip[] {
  switch (c.id) {
    case 'group':
    case 'sort':
    case 'type':
      return [{ key: c.id, lead: LEAD[c.id], label: c.label, text: clauseText(c), removal: { id: c.id } }];
    case 'hide-finished':
      return [{ key: c.id, label: clauseText(c), text: clauseText(c), removal: { id: c.id } }];
    case 'priority':
    case 'project':
    case 'goal':
      return c.values.map((v) => ({
        key: `${c.id}:${v.key}`,
        label: v.label,
        glyph: v.glyph,
        text: `${c.noun}: ${v.label}`,
        removal: { id: c.id, key: v.key },
      }));
  }
}

function Glyph({ glyph }: { glyph: DisplayGlyph }) {
  switch (glyph.kind) {
    case 'dot':
      return <PriorityDot value={glyph.value} />;
    case 'ring':
      return <PriorityDot value={NO_PRIORITY} />;
    case 'square':
      return <ContainerSquare color={glyph.color} />;
    case 'target':
      return <Target className="size-[11px] shrink-0 text-muted-foreground" aria-hidden />;
  }
}
