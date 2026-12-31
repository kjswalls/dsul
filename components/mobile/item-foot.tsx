'use client';

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

import { BoundComposer } from '@/components/ai/bound-composer';
import { M_TAB_KEY, useDockTyping } from '@/components/mobile/mobile-bottom-dock';
import { BraindumpGlyph, PickDayGlyph, SkipGlyph, TomorrowGlyph } from '@/components/mobile/tab-glyphs';
import { FootSlot } from '@/components/notices/tucked-notice';
import { ItemBoxAsks } from '@/components/planner/item-box-asks';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { itemChatPlaceholder } from '@/lib/chat-utils';
import { useToday } from '@/lib/collections';
import { ITEM_VERBS } from '@/lib/item-verbs';
import { usePickDayStore } from '@/lib/peek-store';
import {
  canBraindump,
  canPickDay,
  canTomorrow,
  itemMoves,
  itemPlace,
  type ItemMoveId,
  pageToTomorrow,
  phoneVerbContext,
  runPhoneMove,
} from '@/lib/phone-moves';
import type { ComposerBinding } from '@/lib/rail-store';
import type { Item } from '@/lib/planner-types';
import { cn } from '@/lib/utils';

/**
 * The item page's foot (Kirby's F3 and N1, 2026-12-30, mock
 * /mnt/project-files/mobile-overhaul/item-page-r3/): the main page's own field,
 * asking about this item, over its moves drawn as the main tab row.
 *
 * While the field has the caret the moves fold away under it, as the tabs do
 * (K1), and what to ask first shows over it. The answer lands on the page,
 * under the subtasks. With nothing connected that can answer there is no
 * field, only the moves.
 */
export function ItemFoot({ item }: { item: Item }) {
  const ref = useRef<HTMLDivElement>(null);
  const typing = useDockTyping(ref);
  const { canChat, target } = useAICapabilities();
  // The hand-off's own menu takes the caret: its row stays until it closes.
  const [menuOpen, setMenuOpen] = useState(false);
  const binding = useMemo<ComposerBinding>(() => ({ kind: 'item', itemId: item.id }), [item.id]);

  return (
    <div ref={ref} data-typing={typing ? '' : undefined} data-testid="item-foot">
      {canChat && (typing || menuOpen) && (
        <div
          // Over the notice too, while one is tucked on the field (32px of it).
          className="px-2 pb-2 has-[+[data-foot-slot]>*]:pb-10"
          // A press keeps the caret, or the row would go before the tap lands.
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
        >
          <ItemBoxAsks
            item={item}
            page
            onMenuOpenChange={setMenuOpen}
            // The answer is on the page: put the keyboard away to show it.
            onAsked={() => {
              if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            }}
          />
        </div>
      )}
      <FootSlot />
      {canChat && (
        <BoundComposer
          variant="dock"
          surface="phone"
          binding={binding}
          placeholder={target === 'openclaw' ? itemChatPlaceholder(target) : 'Ask about this'}
          label={false}
          labelInField
        />
      )}
      <ItemMoves item={item} />
    </div>
  );
}

type MoveId = ItemMoveId;

const MOVES: readonly { id: MoveId; label: string; glyph: ReactNode }[] = [
  { id: 'braindump', label: 'Braindump', glyph: <BraindumpGlyph className="size-5" /> },
  { id: 'tomorrow', label: 'Tomorrow', glyph: <TomorrowGlyph className="size-5" /> },
  { id: 'pick', label: 'Pick a day', glyph: <PickDayGlyph className="size-5" /> },
  { id: 'skip', label: 'Skip', glyph: <SkipGlyph className="size-5" /> },
];

/** How far above and below the row a finger may stray before the press is off. */
const REACH_UP = 50;
const REACH_DOWN = 30;
/** How far to either side of a key still counts as on it: few keys leave wide gaps. */
const REACH_SIDE = 60;
/** How long a move that can't be taken keeps its name up after the finger lifts. */
const WHY_MS = 1400;

/** How many item pages open with the names showing, and for how long. */
export const NAMES_OPENS = 3;
export const NAMES_MS = 2400;
const NAMES_KEY = 'dsul-item-move-names';

/** True once per page for this device's first few item pages; counts the open. */
function takeNamesOpen(): boolean {
  try {
    const seen = Number(localStorage.getItem(NAMES_KEY)) || 0;
    if (seen >= NAMES_OPENS) return false;
    localStorage.setItem(NAMES_KEY, String(seen + 1));
    return true;
  } catch {
    return false;
  }
}

/**
 * Braindump · Tomorrow · Pick a day · Skip, the row's sorting moves
 * (lib/phone-moves.ts) as icons on the main tab row's own keys and plate. The
 * plate and the solid icon mark where the item lives now, so a tap slides it
 * there. Only the moves this kind of item takes are drawn (`itemMoves`), and
 * an item that takes none (one inside a project block) has no row.
 *
 * Icons alone, so the name comes from the finger (N1): a press shows it in a
 * bubble over the key at once, sliding along the row reads the others, lifting
 * does the move and sliding off the row cancels. A move that is off for now (a
 * finished item, a day already skipped) says its name too, and does nothing. The names also show under the icons for
 * a moment on the first few items opened on this device.
 */
export function ItemMoves({ item }: { item: Item }) {
  const { todayStr } = useToday();
  const ctx = phoneVerbContext(item, null);
  const place = itemPlace(item, todayStr);
  const can: Record<MoveId, boolean> = {
    braindump: canBraindump(item, ctx),
    tomorrow: canTomorrow(item, ctx),
    pick: canPickDay(item, ctx),
    skip: ITEM_VERBS.skip.eligible(item, ctx),
  };

  const moves = itemMoves(item, todayStr);
  const shown = MOVES.filter((m) => moves.includes(m.id));
  const shownIds = moves.join(' ');
  const drawn = shown.length > 0;

  const rowRef = useRef<HTMLDivElement>(null);
  const plateRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  /** The key under the finger. */
  const [over, setOver] = useState<MoveId | null>(null);
  /** A move that couldn't be taken, still saying its name. */
  const [why, setWhy] = useState<MoveId | null>(null);
  const [names, setNames] = useState(false);
  const pointer = useRef<number | null>(null);
  /** A pointer already did this press's work: its click does nothing more. */
  const handled = useRef(false);

  useEffect(() => {
    if (!drawn || !takeNamesOpen()) return;
    setNames(true);
    const t = setTimeout(() => setNames(false), NAMES_MS);
    return () => clearTimeout(t);
  }, [drawn]);
  useEffect(() => {
    if (!why) return;
    const t = setTimeout(() => setWhy(null), WHY_MS);
    return () => clearTimeout(t);
  }, [why]);

  const keyOf = (id: MoveId | null) =>
    id ? (rowRef.current?.querySelector<HTMLElement>(`[data-move="${id}"]`) ?? null) : null;

  // The tab row's plate, under the key pressed or the one the item is in.
  const plated = over ?? place;
  useLayoutEffect(() => {
    const row = rowRef.current;
    const plate = plateRef.current;
    if (!row || !plate) return;
    const put = () => {
      const key = plated ? row.querySelector<HTMLElement>(`[data-move="${plated}"]`) : null;
      plate.style.opacity = key ? '' : '0';
      if (!key) return;
      plate.style.width = `${key.offsetWidth}px`;
      plate.style.height = `${key.offsetHeight}px`;
      plate.style.transform = `translate(${key.offsetLeft}px, ${key.offsetTop}px)`;
    };
    put();
    // Not sliding on the first frame: arrival is in place.
    const frame = requestAnimationFrame(() => plate.setAttribute('data-ready', ''));
    const ro = new ResizeObserver(put);
    ro.observe(row);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
    // The keys move when the set of them does (a repeat added in the sheet).
  }, [plated, shownIds]);

  // The bubble, centred over its key and kept inside the row.
  const said = over ?? why;
  useLayoutEffect(() => {
    const row = rowRef.current;
    const tip = tipRef.current;
    const key = keyOf(said);
    if (!row || !tip || !key) return;
    const left = key.offsetLeft + key.offsetWidth / 2 - tip.offsetWidth / 2;
    tip.style.left = `${Math.max(0, Math.min(row.offsetWidth - tip.offsetWidth, left))}px`;
  }, [said]);

  const words = (id: MoveId): string => {
    const label = MOVES.find((m) => m.id === id)!.label;
    return id === 'skip' && !can.skip ? 'Nothing to skip today' : label;
  };

  const run = (id: MoveId) => {
    // Already there. Pick a day still opens, to pick another.
    if (id === place && id !== 'pick') return;
    if (!can[id]) return setWhy(id);
    // Each re-reads the item and asks its gate again (lib/phone-moves.ts).
    if (id === 'tomorrow') pageToTomorrow(item.id);
    else if (id === 'pick') usePickDayStore.getState().open(item.id, null);
    else runPhoneMove(id, item.id, null);
  };

  const at = (e: ReactPointerEvent): MoveId | null => {
    const row = rowRef.current;
    if (!row) return null;
    const r = row.getBoundingClientRect();
    if (e.clientY < r.top - REACH_UP || e.clientY > r.bottom + REACH_DOWN) return null;
    let best: MoveId | null = null;
    let near = REACH_SIDE;
    for (const m of shown) {
      const k = keyOf(m.id)?.getBoundingClientRect();
      if (!k) continue;
      const d = Math.abs(e.clientX - k.left - k.width / 2);
      if (d < near) {
        near = d;
        best = m.id;
      }
    }
    return best;
  };

  if (!drawn) return null;

  return (
    <div
      ref={rowRef}
      role="toolbar"
      aria-label="Moves"
      data-testid="phone-foot-keys"
      data-names={names ? '' : undefined}
      className="m-tabs m-moves relative flex items-start justify-around px-3 select-none"
      onPointerDown={(e) => {
        handled.current = false;
        if (!e.isPrimary || e.button !== 0) return;
        const id = at(e);
        if (!id) return;
        pointer.current = e.pointerId;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // A pointer the browser has already let go of: nothing to capture.
        }
        setNames(false);
        setWhy(null);
        setOver(id);
      }}
      onPointerMove={(e) => {
        if (pointer.current === e.pointerId) setOver(at(e));
      }}
      onPointerUp={(e) => {
        if (pointer.current !== e.pointerId) return;
        pointer.current = null;
        handled.current = true;
        const id = at(e);
        setOver(null);
        if (id) run(id);
      }}
      onPointerCancel={() => {
        pointer.current = null;
        setOver(null);
      }}
      // A long press reads the name; it is never a menu here.
      onContextMenu={(e) => e.preventDefault()}
    >
      <span ref={plateRef} aria-hidden data-testid="item-move-plate" className="m-tab-plate" />
      <span ref={tipRef} aria-hidden data-testid="item-move-name" data-on={said ? '' : undefined} className="m-move-name">
        {said ? words(said) : null}
      </span>
      {shown.map((m) => {
        const here = m.id === place;
        const off = !can[m.id] && !here;
        return (
          <button
            key={m.id}
            type="button"
            data-move={m.id}
            data-testid={`phone-foot-${m.id}`}
            data-on={here ? '' : undefined}
            aria-label={m.label}
            aria-current={here ? 'true' : undefined}
            // Not `disabled`: a press still says what it is.
            aria-disabled={off || undefined}
            aria-description={off && m.id === 'skip' ? words('skip') : undefined}
            onClick={() => {
              // The keyboard's and a screen reader's press; a finger's was
              // done as it lifted.
              if (handled.current) {
                handled.current = false;
                return;
              }
              run(m.id);
            }}
            className={cn(
              M_TAB_KEY,
              here || over === m.id ? 'text-foreground' : 'text-muted-foreground',
              off && 'opacity-50'
            )}
          >
            {m.glyph}
            <span aria-hidden className="m-move-word">
              {m.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
