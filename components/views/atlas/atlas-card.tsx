'use client';

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, Crosshair, ExternalLink, Maximize2, Pin, PinOff } from 'lucide-react';
import { ContainerContextMenu } from '@/components/planner/container-context-menu';
import { ItemMenuRow } from '@/components/planner/item-context-menu';
import { AtlasRow } from '@/components/views/atlas/atlas-row';
import {
  AtlasGoalPath,
  AtlasProgressRing,
  AtlasRoutineWeek,
  AtlasSeasonMonths,
  AtlasSeasonRoutines,
  nextDateAfter,
  seasonChip,
} from '@/components/views/atlas/atlas-card-faces';
import { AtlasReason } from '@/components/views/atlas/atlas-reason';
import { AtlasCardDrop } from '@/components/views/atlas/atlas-card-drop';
import { MOMENTUM_BANDS, bandLabel } from '@/lib/atlas-momentum';
import type { AtlasBand } from '@/lib/atlas-positions';
import { useAtlasPointer } from '@/components/views/atlas/use-atlas-pointer';
import { ATLAS_COPY } from '@/lib/atlas-copy';
import { touchDay, type AtlasCard as AtlasCardModel, type AtlasMember } from '@/lib/atlas-model';
import { ATLAS_CARD_SIZES, atlasCardWidth, type AtlasCardSize } from '@/lib/atlas-seed';
import { formatDay } from '@/lib/active';
import { formatCueTime, type TimeFormat } from '@/lib/reminders/copy';
import { usePlannerStore } from '@/lib/planner-store';
import { usePlannerPreviewing, usePlannerSettled } from '@/lib/planner-ready';
import type { Point, Rect } from '@/lib/atlas-camera';
import { cn } from '@/lib/utils';
import {
  ATLAS_EASE_OUT,
  ATLAS_EASE_SPRING,
  ATLAS_FOLD_Y,
  ATLAS_GLIDE as GLIDE,
  ATLAS_MOTION,
  atlasPop,
  glideTransition,
  takePinSettle,
} from '@/lib/atlas-motion';

/** How long a ticked row stays where it was before the card re-picks. */
const TICK_HOLD_MS = 1500;
/** The view holds a computed layout this long after a tick (and while the pointer is on a card). */
export const ATLAS_TICK_HOLD_MS = TICK_HOLD_MS;

/**
 * The glide between layouts, and the spring back from a drop that meant
 * nothing: transform only, never opacity (D8). Off while dragging and under
 * reduced motion. Its numbers live in lib/atlas-motion.ts with the rest.
 */
export const ATLAS_GLIDE_MS = ATLAS_MOTION.glideMs;
export const ATLAS_GLIDE = GLIDE;
/** A card a filter hides scales down this long, then unmounts. */
export const ATLAS_LEAVE_MS = ATLAS_MOTION.leaveMs;

/** Momentum's part of a card: its column, the app's, and the stored pin. */
export interface AtlasCardMomentum {
  band: AtlasBand;
  appBand: AtlasBand;
  pinned: boolean;
}

/**
 * Card design A: a 9px square in the container's colour, the name and kind, a
 * tile strip, the next step as a row you can tick, and a footer.
 *
 * The accent never dims (design D8): a resting card's square is HOLLOW (a ring
 * in the container colour), never faded, and nothing on the card carries an
 * opacity. The footer's "resting" comes only from a known old touch or a known
 * pause; a card whose activity is unknown reads neutral (rule 13).
 *
 * ContainerContextMenu wraps the header only, so a row's ItemContextMenu is
 * never nested inside it and the body stays free for the position drag.
 */
export const AtlasCard = memo(function AtlasCard({
  card,
  at,
  expanded,
  todayStr,
  milestoneIds,
  onMove,
  onToggleExpanded,
  onCenter,
  onOpenSheet,
  glide = false,
  leaving = false,
  reason,
  momentumBand,
  momentumAppBand,
  pinned = false,
  onPin,
  onDrag,
  axis = null,
  diamond = false,
  dayAt,
  laneLabel,
  onTick,
  handoff,
  glideDelay = 0,
  size = 'm',
  onSize,
}: {
  card: AtlasCardModel;
  at: Point;
  expanded: boolean;
  todayStr: string;
  milestoneIds: ReadonlySet<string>;
  onMove: (key: string, to: Point) => void;
  onToggleExpanded: (key: string) => void;
  onCenter: (rect: Rect) => void;
  /** Open this card in the right rail (double-click, Enter, or Focus). */
  onOpenSheet: (key: string, el: HTMLElement) => void;
  /** Glide to a new place (a layout switch, a spring back). */
  glide?: boolean;
  /** Hidden by a filter: scales down, then the view unmounts it. */
  leaving?: boolean;
  /** The "why" line, in every layout but Your map. */
  reason?: string | null;
  /** Momentum only: the column it is drawn in and the app's own. */
  momentumBand?: AtlasBand;
  momentumAppBand?: AtlasBand;
  /** Momentum only: a pin is stored (Unpin is offered). */
  pinned?: boolean;
  /** Momentum only: pin to a column, or null to hand it back. */
  onPin?: (key: string, band: AtlasBand | null) => void;
  /** Where the card is while dragging (null at the end), to light a lane. */
  onDrag?: (key: string, pos: Point | null) => void;
  axis?: 'x' | null;
  /** Timeline: the goal's diamond above the header, at its target day. */
  diamond?: boolean;
  /** Timeline: the day under the diamond for a top-left x, while dragging. */
  dayAt?: (x: number) => string | null;
  /** The column or lane it is drawn in (computed layouts), for a screen reader. */
  laneLabel?: string;
  /** A row on this card was ticked (the view holds a computed layout). */
  onTick?: (key: string) => void;
  /**
   * In the far zoom's handoff (PR3, round 2): the card folds flat onto its
   * tile strip by the world's `--atlas-fold-x` / `--atlas-fold-y`, transform
   * only, no glide, while its tiles fly to the grid on the overlay.
   */
  handoff?: boolean;
  /** A layout switch's cascade: this card's glide starts this many ms late. */
  glideDelay?: number;
  /** The size it is drawn at (Your map keeps one per card; other layouts draw medium). */
  size?: AtlasCardSize;
  /** Your map only: pick this card's size (the hover bar's S M L). */
  onSize?: (key: string, size: AtlasCardSize) => void;
}) {
  const width = atlasCardWidth(size);
  const ref = useRef<HTMLElement>(null);
  const commit = useCallback((to: Point) => onMove(card.key, to), [onMove, card.key]);
  const drag = useCallback((pos: Point | null) => onDrag?.(card.key, pos), [onDrag, card.key]);
  const { pos, dragging, handlers } = useAtlasPointer({ at, onCommit: commit, onDrag: onDrag ? drag : undefined, axis });
  const momentum = !!momentumBand && !!onPin;

  const held = useTickHold(card);
  const holdRow = held.hold;
  const onRowTicked = useCallback(
    (id: string) => {
      holdRow(id);
      onTick?.(card.key);
    },
    [holdRow, onTick, card.key]
  );
  // Unpin removes its own chip and the card glides to the app's column: focus
  // goes to the card first, so a keyboard user is never dropped on <body>.
  const unpin = useCallback(() => {
    ref.current?.focus({ preventScroll: true });
    onPin?.(card.key, null);
  }, [onPin, card.key]);
  // What the card offers before it is expanded, by kind: a project its next
  // two steps (P2), a goal its next milestone (G1), a routine its next step
  // (R3), a season the routines it turns on instead of rows (S3).
  const collapsed = useMemo(() => collapsedRows(card, size), [card, size]);
  // Expanded: what the card offered, then every other open step.
  const all = useMemo(() => {
    const ids = new Set(collapsed.map((m) => m.item.id));
    return [...collapsed, ...card.openRows.filter((m) => !ids.has(m.item.id))];
  }, [collapsed, card.openRows]);
  const rows = useMemo(() => {
    const base = expanded ? all : collapsed;
    if (!held.member) return base;
    // The ticked row stays in its slot, drawn with its new state, so a second
    // click lands on it and never on the next item's box.
    const rest = base.filter((m) => m.item.id !== held.member!.item.id);
    const at = Math.min(held.index, rest.length);
    const out = [...rest.slice(0, at), held.member, ...rest.slice(at)];
    return expanded ? out : out.slice(0, Math.max(1, collapsed.length));
  }, [expanded, all, collapsed, held.member, held.index]);
  const rowIds = useMemo(() => rows.map((m) => m.item.id), [rows]);
  const shownIds = useMemo(() => new Set(rowIds), [rowIds]);
  const countLine =
    card.total > 0 || card.lit > 0 ? ATLAS_COPY.count(card.lit, card.total) : card.members.length === 0 ? ATLAS_COPY.noMembers : '';
  // The count rides in the header on a project (P2), so its footer says what
  // comes next instead.
  const footerLeft =
    card.kind === 'goal'
      ? [ATLAS_COPY.milestones(card.lit, card.total), ATLAS_COPY.feeds(card.feeds ?? 0)].join(' · ')
      : card.kind === 'project'
        ? (nextDateAfter(card, shownIds, todayStr) ?? '')
        : card.kind === 'routine'
          ? card.total > 0 || card.lit > 0
            ? ATLAS_COPY.todayCount(card.lit, card.total)
            : countLine
          : card.kind === 'season' && (card.routines?.length || card.ownItems)
            ? ATLAS_COPY.seasonHolds(card.routines?.length ?? 0, card.ownItems ?? 0)
            : countLine;
  const timeFormat = usePlannerStore((s) => s.timeFormat);
  // In Momentum the reason line says what the app read (with the server's
  // activity), so the footer keeps only a routine's usual time and never
  // contradicts it. A routine's usual time is its header chip (R3).
  const footerRight = touchLine(card, timeFormat, !momentumAppBand, card.kind !== 'routine');
  const chip =
    card.kind === 'goal'
      ? card.targetOn
        ? formatDay(card.targetOn)
        : null
      : card.kind === 'routine'
        ? card.usualTime
          ? formatCueTime(card.usualTime, timeFormat)
          : null
        : card.kind === 'season'
          ? seasonChip(card, todayStr)
          : null;
  const countEl = card.kind === 'project' ? 'header' : 'footer';
  // Momentum draws the square from its own band (the activity side channel
  // knows more than the store); every other layout from the store's touch.
  const resting = momentumAppBand ? momentumAppBand === 'resting' : card.resting;

  // The moments worth a little motion (lib/atlas-motion.ts): off under
  // reduced motion (the view passes `glide` false then), transform only.
  const still = !glide;
  // Only a change seen on a settled, fresh planner is news: the cached
  // preview giving way to the real load is not a receipt for every card.
  const settled = usePlannerSettled();
  const previewing = usePlannerPreviewing();
  const steady = settled && !previewing;
  // Pinned in Momentum: once its glide to the new column lands, the card
  // settles in with a breath of scale, added to its place (never replacing it).
  // Only for a pin made here (the view arms it as it writes): a card pinned
  // all along shows `pinned` only in Momentum, so a switch into Momentum, or
  // a pin caught up from another device, is not news and plays nothing.
  const wasPinned = useRef(pinned);
  useEffect(() => {
    const before = wasPinned.current;
    wasPinned.current = pinned;
    if (!pinned || before) return;
    if (!takePinSettle(card.key) || !steady) return;
    atlasPop(
      ref.current,
      [{ transform: 'scale(1)' }, { transform: 'scale(1.035)', offset: 0.35 }, { transform: 'scale(1)' }],
      {
        duration: ATLAS_MOTION.pinSettleMs,
        delay: Math.round(ATLAS_MOTION.glideMs * 0.8),
        easing: ATLAS_EASE_OUT,
        composite: 'add',
      },
      still
    );
  }, [pinned, still, steady, card.key]);
  // A receipt: the count pulses when the card gains a member (a row filed
  // into it) or a tick lights one. Never on the first draw, never going down.
  const countRef = useRef<HTMLSpanElement>(null);
  const lastCount = useRef({ lit: card.lit, total: card.total, steady });
  useLayoutEffect(() => {
    const prev = lastCount.current;
    lastCount.current = { lit: card.lit, total: card.total, steady };
    if (!prev.steady || !steady) return;
    if (card.total <= prev.total && card.lit <= prev.lit) return;
    atlasPop(
      countRef.current,
      [{ transform: 'scale(1)' }, { transform: 'scale(1.16)', offset: 0.4 }, { transform: 'scale(1)' }],
      { duration: ATLAS_MOTION.receiptMs, easing: ATLAS_EASE_SPRING },
      still
    );
  }, [card.lit, card.total, still, steady]);

  const openSheet = () => {
    if (ref.current) onOpenSheet(card.key, ref.current);
  };

  const center = () => {
    const h = ref.current?.offsetHeight ?? 0;
    onCenter({ x: at.x, y: at.y, w: width, h });
  };

  return (
    <article
      ref={ref}
      data-atlas-card={card.key}
      data-atlas-kind={card.kind}
      data-atlas-size={size}
      data-resting={resting ? 'true' : undefined}
      data-all-done={card.allDone ? 'true' : undefined}
      data-click-away-ignore=""
      role="group"
      tabIndex={0}
      aria-label={
        laneLabel
          ? ATLAS_COPY.cardInLane(ATLAS_COPY.cardLabel(card.name, card.kindLabel), laneLabel)
          : ATLAS_COPY.cardLabel(card.name, card.kindLabel)
      }
      {...handlers}
      onPointerEnter={held.onEnter}
      onPointerLeave={held.onLeave}
      onDoubleClick={(e) => {
        // A double-click on a row, the tick box or a control is theirs.
        const t = e.target as Element;
        if (t.closest?.('[data-testid="atlas-row"], button, a, input, [role="checkbox"]')) return;
        openSheet();
      }}
      className={cn(
        'group/card absolute left-0 top-0 flex flex-col rounded-2xl border bg-card text-card-foreground outline-none',
        'focus-visible:ring-2 focus-visible:ring-ring',
        card.allDone ? 'border-dashed border-muted-foreground/60' : 'border-border',
        // Seeding leaves room for a collapsed card; an expanded, hovered or
        // focused one is lifted so the card below never paints over it.
        dragging
          ? 'z-20 cursor-grabbing shadow-[var(--shadow-elev-panel)]'
          : cn('cursor-grab shadow-[var(--shadow-elev-sm)] hover:z-[5] focus-within:z-[5]', expanded && 'z-10')
      )}
      data-leaving={leaving ? 'true' : undefined}
      data-pinned={pinned ? 'true' : undefined}
      style={{
        width,
        transform: `translate(${pos.x}px, ${pos.y}px)${leaving ? ' scale(.96)' : handoff ? ' scale(var(--atlas-fold-x, 1), var(--atlas-fold-y, 1))' : ''}`,
        // Transform only (D8). A hidden card scales down quickly; the glide
        // carries a layout switch (with its cascade) or a spring back;
        // nothing animates mid-drag or in the handoff, which the zoom scrubs.
        transition:
          dragging || handoff
            ? 'none'
            : leaving
              ? `transform ${ATLAS_LEAVE_MS}ms ${ATLAS_EASE_OUT}`
              : glide
                ? glideTransition(glideDelay)
                : undefined,
        pointerEvents: leaving ? 'none' : undefined,
        // The handoff folds the card flat onto its tile strip, whose tiles
        // then fly to the grid (atlas-handoff-canvas.tsx), so it closes there.
        transformOrigin: handoff && !leaving ? `${width / 2}px ${ATLAS_FOLD_Y}px` : undefined,
      }}
    >
      {/* The drop target (PR4): a braindump row, or a row from another card,
          files into this card's container. */}
      <AtlasCardDrop kind={card.kind} id={card.id} name={card.name} disabled={leaving} />
      {diamond && (
        <span
          aria-hidden
          data-testid="atlas-card-diamond"
          className="pointer-events-none absolute -top-[15px] left-1/2 flex -translate-x-1/2 flex-col items-center"
        >
          <i className="size-[11px] rotate-45 rounded-[2px]" style={{ background: card.color }} />
          {dragging && dayAt && (
            <span className="absolute bottom-full mb-1 whitespace-nowrap rounded-md border border-border bg-card px-1.5 py-0.5 text-2xs tabular-nums text-foreground shadow-[var(--shadow-elev-sm)]" data-testid="atlas-drag-day">
              {(() => {
                const day = dayAt(pos.x);
                return day ? ATLAS_COPY.dragTarget(formatDay(day)) : null;
              })()}
            </span>
          )}
        </span>
      )}
      <ContainerContextMenu
        kind={card.kind}
        id={card.id}
        extra={
          <>
            <ItemMenuRow
              icon={<Crosshair className="size-3.5" />}
              label={ATLAS_COPY.centerHere}
              testId="container-menu-center"
              onSelect={center}
            />
            {momentum &&
              MOMENTUM_BANDS.filter((b) => b !== momentumBand).map((b) => (
                <ItemMenuRow
                  key={b}
                  icon={<Pin className="size-3.5" />}
                  label={ATLAS_COPY.pinTo(bandLabel(b))}
                  testId={`container-menu-pin-${b}`}
                  onSelect={() => onPin!(card.key, b === momentumAppBand ? null : b)}
                />
              ))}
            {momentum && pinned && (
              <ItemMenuRow
                icon={<PinOff className="size-3.5" />}
                label={ATLAS_COPY.unpin}
                testId="container-menu-unpin"
                onSelect={unpin}
              />
            )}
          </>
        }
      >
        <header className="flex items-center gap-2 pl-3.5 pr-2 pt-3" data-testid="atlas-card-header">
          {card.kind === 'project' ? (
            <AtlasProgressRing card={card} resting={resting} />
          ) : (
            <span
              aria-hidden
              data-testid="atlas-card-square"
              className={cn('size-[9px] flex-none', card.kind === 'goal' ? 'rotate-45 rounded-[2px]' : 'rounded-[3px]')}
              style={
                resting
                  ? { boxShadow: `inset 0 0 0 1.5px ${card.color}`, background: 'var(--card)' }
                  : { background: card.color }
              }
            />
          )}
          {card.kind === 'project' ? (
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[13px] font-semibold">{card.name}</span>
              <span className="truncate text-2xs text-muted-foreground">
                {card.kindLabel}
                {countLine && (
                  <>
                    {' · '}
                    <span ref={countRef} className="inline-block origin-left" data-testid="atlas-count">
                      {countLine}
                    </span>
                  </>
                )}
              </span>
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{card.name}</span>
          )}
          {card.kind !== 'project' &&
            (chip ? (
              <span
                className="flex-none rounded-md bg-accent px-1.5 py-px text-2xs tabular-nums text-foreground"
                data-testid="atlas-card-chip"
                title={card.kind === 'goal' && card.targetOn ? ATLAS_COPY.target(formatDay(card.targetOn)) : undefined}
              >
                {chip}
              </span>
            ) : (
              <span className="flex-none text-2xs text-muted-foreground">{card.kindLabel}</span>
            ))}
          {size !== 's' && all.length > collapsed.length && (
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={expanded ? ATLAS_COPY.collapse : ATLAS_COPY.expand}
              data-testid="atlas-card-expand"
              onClick={() => onToggleExpanded(card.key)}
              className="grid size-6 flex-none place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ChevronDown className={cn('size-3.5 transition-transform', expanded && 'rotate-180')} />
            </button>
          )}
        </header>
      </ContainerContextMenu>

      {/* The hover bar: shown on hover or focus within, by visibility, never
          by opacity. Its transparent `after:` block bridges the gap down to
          the card, so the pointer keeps the card hovered on its way up. */}
      <div
        data-testid="atlas-card-hoverbar"
        className="invisible absolute -top-8 right-1.5 flex gap-0.5 rounded-[10px] border border-border bg-card p-0.5 shadow-[var(--shadow-elev-sm)] after:absolute after:inset-x-0 after:top-full after:h-2 group-hover/card:visible group-focus-within/card:visible"
      >
        {onSize && (
          <span role="group" aria-label={ATLAS_COPY.cardSize} className="flex gap-px border-r border-border pr-0.5" data-testid="atlas-card-size">
            {ATLAS_CARD_SIZES.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={size === s}
                aria-label={ATLAS_COPY.sizeName(s)}
                title={ATLAS_COPY.sizeName(s)}
                data-size={s}
                onClick={() => onSize(card.key, s)}
                className={cn(
                  'grid h-6 min-w-6 place-items-center rounded-[7px] px-1 text-2xs font-medium',
                  size === s ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                {s === 's' ? ATLAS_COPY.sizeS : s === 'l' ? ATLAS_COPY.sizeL : ATLAS_COPY.sizeM}
              </button>
            ))}
          </span>
        )}
        <button
          type="button"
          data-testid="atlas-card-focus"
          aria-label={ATLAS_COPY.focusLabel(card.name)}
          onClick={openSheet}
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-[7px] px-2 py-1 text-2xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Maximize2 className="size-3" aria-hidden />
          {ATLAS_COPY.focus}
        </button>
        <Link
          href={`/${card.kind}/${card.id}`}
          data-testid="atlas-card-open-page"
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-[7px] px-2 py-1 text-2xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {ATLAS_COPY.open}
          <ExternalLink className="size-3" aria-hidden />
        </Link>
      </div>

      <div className="flex flex-col gap-2 px-3.5 pb-3 pt-2">
        {card.kind === 'goal' && <AtlasGoalPath card={card} />}
        {card.kind === 'routine' && <AtlasRoutineWeek card={card} todayStr={todayStr} compact={size === 's'} />}
        {card.kind === 'season' && <AtlasSeasonMonths card={card} todayStr={todayStr} compact={size === 's'} />}
        {card.kind === 'season' && !expanded && size !== 's' && (
          <AtlasSeasonRoutines card={card} max={size === 'l' ? 6 : 3} />
        )}
        {card.kind === 'goal' && !expanded && collapsed[0] && card.milestones?.some((m) => m.id === collapsed[0].item.id) && (
          <span className="text-(length:--text-2xs) uppercase tracking-[.04em] text-muted-foreground">
            {size === 'l' ? ATLAS_COPY.milestonePath : ATLAS_COPY.nextMilestone}
          </span>
        )}

        {rows.length > 0 ? (
          <div className="-mx-[7px] flex flex-col" data-testid="atlas-card-rows">
            {rows.map((m) => (
              <AtlasRow
                key={m.item.id}
                member={m}
                cardKey={card.key}
                cardRowIds={rowIds}
                todayStr={todayStr}
                milestoneIds={milestoneIds}
                onTicked={onRowTicked}
                drag={card.kind}
                containerId={card.id}
              />
            ))}
          </div>
        ) : (
          card.allDone && (
            <p
              data-testid="atlas-card-all-done"
              className="rounded-lg border border-dashed border-muted-foreground/60 px-2 py-1.5 text-xs text-muted-foreground"
            >
              {ATLAS_COPY.allDone}
            </p>
          )
        )}

        {reason !== undefined && (
          <AtlasReason
            text={reason}
            pinned={momentum && pinned}
            name={card.name}
            onUnpin={momentum ? unpin : undefined}
          />
        )}

        {size !== 's' && (footerLeft || footerRight) && (
          <footer data-testid="atlas-card-footer" className="flex justify-between gap-2 text-2xs text-muted-foreground">
            {countEl === 'footer' ? (
              <span ref={countRef} className="origin-left truncate" data-testid="atlas-count">
                {footerLeft}
              </span>
            ) : (
              <span className="truncate" data-testid="atlas-next-date">
                {footerLeft}
              </span>
            )}
            {footerRight && (
              <span className="flex-none" data-testid="atlas-touch">
                {footerRight}
              </span>
            )}
          </footer>
        )}
      </div>
    </article>
  );
});

/** The footer's right side: the touch line, or a routine's usual time. */
export function touchLine(card: AtlasCardModel, timeFormat: TimeFormat, withTouch = true, withUsual = true): string {
  const t = card.touch;
  const day = touchDay(t);
  const parts: string[] = [];
  const usual = withUsual && card.usualTime ? ATLAS_COPY.usually(formatCueTime(card.usualTime, timeFormat)) : '';
  if (!withTouch) return usual;
  if (t.kind === 'touched') parts.push(t.days === 0 ? ATLAS_COPY.touchedToday : ATLAS_COPY.touchedAgo(t.days));
  else if (t.kind === 'resting' && day) parts.push(ATLAS_COPY.restingSince(day));
  else if (t.kind === 'paused') parts.push(day ? ATLAS_COPY.pausedTill(day) : ATLAS_COPY.paused);
  else if (t.kind === 'ended') {
    if (t.reason === 'setAside') parts.push(ATLAS_COPY.setAside);
    else if (t.reason === 'achieved') parts.push(day ? ATLAS_COPY.achievedOn(day) : ATLAS_COPY.achieved);
    else if (day) parts.push(ATLAS_COPY.seasonEnded(day));
  }
  if (usual) parts.push(usual);
  return parts.join(' · ');
}

/** The rows a card shows before it is expanded (see the card's `collapsed`). */
export function collapsedRows(card: AtlasCardModel, size: AtlasCardSize = 'm'): AtlasMember[] {
  // Small is the shape alone (D's S): no rows.
  if (size === 's') return [];
  const large = size === 'l';
  if (card.kind === 'project') return card.openRows.slice(0, large ? 5 : 2);
  if (card.kind === 'season' && (card.routines?.length ?? 0) > 0) return [];
  if (card.kind === 'goal') {
    if (large) {
      // Every open milestone in path order, then the next feeder step.
      const open = (card.milestones ?? [])
        .filter((m) => !m.done)
        .map((m) => card.members.find((x) => x.item.id === m.id))
        .filter((m): m is AtlasMember => !!m)
        .slice(0, 4);
      const rest = card.next && !open.includes(card.next) ? [card.next] : [];
      if (open.length > 0) return [...open, ...rest];
    }
    const nextMs = card.milestones?.find((m) => m.next && !m.done);
    const member = nextMs ? card.members.find((m) => m.item.id === nextMs.id) : undefined;
    if (member) return [member];
  }
  if (large) return card.openRows.slice(0, 3);
  return card.next ? [card.next] : [];
}

/**
 * Holds a row ticked on this card in its slot until TICK_HOLD_MS has passed
 * and the pointer has left the card, whichever is later. The member is
 * re-resolved from the card's current members, so it draws its new state.
 */
function useTickHold(card: AtlasCardModel) {
  const [heldId, setHeldId] = useState<{ id: string; index: number } | null>(null);
  const inside = useRef(false);
  const timeUp = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const hold = useCallback(
    (id: string) => {
      const list = card.openRows;
      const at = Math.max(0, list.findIndex((m) => m.item.id === id));
      setHeldId({ id, index: at });
      timeUp.current = false;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        timeUp.current = true;
        if (!inside.current) setHeldId(null);
      }, TICK_HOLD_MS);
    },
    [card.openRows]
  );
  const onEnter = useCallback(() => {
    inside.current = true;
  }, []);
  const onLeave = useCallback(() => {
    inside.current = false;
    if (timeUp.current) setHeldId(null);
  }, []);

  const member: AtlasMember | null = heldId
    ? (card.members.find((m) => m.item.id === heldId.id) ?? null)
    : null;
  return { member, index: heldId?.index ?? 0, hold, onEnter, onLeave };
}
