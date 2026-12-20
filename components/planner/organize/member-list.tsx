'use client';

import { Fragment, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Search, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { LinkExistingPill, OrganizerSection } from '@/components/primitives/organizer-chips';
import { CategoryIcon } from '@/lib/category-icons';
import { usePlannerStore } from '@/lib/planner-store';
import { useUIStore } from '@/lib/ui-store';
import { getItemTypeConfig, isCollectible, itemTypeName } from '@/lib/item-registry';
import { countLive, useLiveItemIds } from '@/lib/collections';
import { inActiveSection, useEscapeRung } from './escape-ladder';
import { MemberGrip, useMemberReorder } from './member-reorder';
import { cn } from '@/lib/utils';
import { cadenceLabel } from '@/lib/cadence';
import type { Item, Routine } from '@/lib/planner-types';

/**
 * The member lists inside the Organize console's detail pane.
 *
 * MOVED, NOT REWRITTEN (memory/plans/organize-console.md, Phase 2). Every
 * data-testid travels verbatim, because Phase 2's acceptance criterion is that
 * `tests/e2e/seasons.spec.ts` runs UNCHANGED. The
 * geometry is re-cut to console scale (30px rows, 5px radii, a reserved control
 * rail) but no behaviour changes here.
 *
 * Each list is a SECTION in the item edit pane's grammar (2026-09-25): one
 * heading, "Items · 3", with a "Link existing" pill beside it that opens the
 * picker, the rows, and then whatever the owner adds at the foot (a goal's
 * "Add milestone…"). An empty list is the heading and that foot — no "0 items"
 * eyebrow under a heading that already names the list, and no "Nothing in here
 * yet" block saying what the empty rows already say.
 */

/* ── the row's shared control rail ────────────────────────────────────── */

/**
 * Hidden until hover or focus above `md`, unconditionally visible below it.
 *
 * The console is a bottom SHEET on a phone, where there is no hover and no
 * prior focus — reordering was the one thing group-by-routine shipped to make
 * observable, and on a phone it was two invisible targets you had to guess at.
 *
 * 24px boxes with a gap, not bare 14px glyphs touching each other: two adjacent
 * sub-24px targets are a mis-tap away from swapping in the wrong direction, and
 * the write goes straight to the DB.
 */
function ControlRail({
  children,
  wide = false,
  float = false,
}: {
  children: React.ReactNode;
  wide?: boolean;
  float?: boolean;
}) {
  return (
    <div
      data-member-controls=""
      className={cn(
        'flex shrink-0 items-center justify-end gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100',
        // Sized for three 24px boxes (plus the ⋯ menu when wide). Reordering
        // moved to the grip in the left gutter, but the width stays: the week
        // dots' header is padded by MEMBER_ROW_TRAILING_PAD to line up with it.
        wide ? 'w-[102px]' : 'w-[76px]',
        // A roomy row (row.roomy) holds no column for it above md: it shows
        // over the row's right end on hover or focus, on the row's own wash.
        float &&
          'md:bg-accent md:pointer-events-none md:absolute md:top-1/2 md:right-[7px] md:w-auto md:-translate-y-1/2 md:gap-1 md:rounded-[5px] md:pl-1 md:group-hover:pointer-events-auto md:group-focus-within:pointer-events-auto'
      )}
    >
      {children}
    </div>
  );
}

function RailButton({
  onClick,
  label,
  testId,
  disabled,
  children,
}: {
  onClick: () => void;
  label: string;
  testId: string;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      // aria-disabled, NOT disabled. A real `disabled` at the end of the list
      // drops focus to the body the moment the last press lands it there, and
      // `focus-within` then fades the pair out — so a keyboard user walking a
      // member down loses their place and has to tab from the top of the plate.
      // The handler guards instead.
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onClick()}
      aria-label={label}
      data-testid={testId}
      className="text-muted-foreground hover:text-foreground hover:bg-accent flex h-6 w-6 items-center justify-center rounded-[4px] aria-disabled:pointer-events-none aria-disabled:opacity-30"
    >
      {children}
    </button>
  );
}

/* ── what a member row says about an item ─────────────────────────────── */

/**
 * The type glyph.
 *
 * A member row used to be a bare title, so two items called "Stretch" — one a
 * task, one a habit — were the same row twice, here AND in the add-search that
 * feeds it. Picking the wrong one is a silent write: it lands in the routine,
 * looks right, and only diverges later when the habit keeps recurring.
 *
 * The token comes off the REGISTRY rather than a `type === 'habit'` ternary, so
 * a user-defined type brings its own glyph with it and this component never
 * learns the type list.
 *
 * The fallback hashes the SLUG, not the label, and the distinction is real now
 * that Phase 3 made labels editable: `accentColorForName(def.name)` hashes the
 * slug, so hashing the label here would let a rename silently change a type's
 * glyph on every member row while its colour stayed put. One string decides
 * both.
 */
export function TypeGlyph({ item, className }: { item: Item; className?: string }) {
  const name = itemTypeName(item);
  const config = getItemTypeConfig(name);
  return (
    <span className="flex w-[18px] shrink-0 justify-center">
      <CategoryIcon glyph={config.glyph} name={name} className={cn('h-3.5 w-3.5', className)} />
    </span>
  );
}

/**
 * The 64px meta column: WHEN, in as few characters as possible.
 *
 * `numeric` drives `font-num` and is deliberately not "always on". Tabular
 * figures exist to make digits line up in a column; running a word like
 * `Anytime` through them buys nothing and reads as instrumentation. A clock
 * time is numeric, a bucket name is not.
 *
 * An unscheduled item says nothing rather than "unscheduled" — the column is
 * 64px, and most rows in a braindump-fed routine are unscheduled, so the word
 * would be the loudest repeated thing on the pane while carrying no signal.
 */
/** "Journal · Weekdays · Evening" — a row's title and timing, for its tooltip. */
function rowTip(item: Item): string {
  const bucket = item.timeBucket && item.timeBucket !== 'anytime' ? BUCKET_TEXT[item.timeBucket] : undefined;
  return [item.title, cadenceLabel(item as never), item.startTime ?? bucket].filter(Boolean).join(' · ');
}

export function memberMeta(item: Item): { text: string; numeric: boolean } {
  if (item.startTime) return { text: item.startTime, numeric: true };
  if (item.timeBucket && item.timeBucket !== 'anytime') {
    return { text: BUCKET_TEXT[item.timeBucket] ?? item.timeBucket, numeric: false };
  }
  return { text: '', numeric: false };
}

/**
 * How many rows the picker draws.
 *
 * A cap rather than the whole pool because browsing on an empty query means
 * this list is now unbounded by default — someone with 400 braindump items
 * would render 400 buttons to pick one. Eight is deliberately more than the six
 * the search-only version showed, and it is also the whole list: the picker
 * never scrolls inside the dialog's own scroll (that was a nested scrollbar),
 * so anything past eight is reached by narrowing, which the "N more" line says.
 */
const PICKER_LIMIT = 8;

const BUCKET_TEXT: Record<string, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  anytime: 'Anytime',
};

/* ── items ────────────────────────────────────────────────────────────── */

/** What a member row draws in its leading slot and meta column, when the owner knows better. */
export interface MemberRowParts {
  /** Replaces the type glyph — a milestone's checkbox, a check-in's repeat mark. */
  leading?: (item: Item) => ReactNode;
  /** Replaces the when-column — a milestone's date, a check-in's "last Sep 20". */
  meta?: (item: Item) => { text: string; numeric: boolean };
  /**
   * The meta column's width. 64px fits a clock time or a bucket; a list that
   * says CADENCE ("Mon, Wed, Fri · last Sep 21") and draws no week dots can
   * give it the dots' room instead.
   */
  metaWidth?: number;
  /**
   * Draw no meta column: the row's timing goes in the title's tooltip. For a
   * list whose rows already carry the week's dots — the words beside them made
   * every row twice as long to scan (Kirby, 2026-09-27).
   */
  metaInTooltip?: boolean;
  /** Done, not hidden: the title goes muted (never struck through). */
  done?: (item: Item) => boolean;
  /** After the meta column, before the controls — the week's dots (schedule-views.tsx). */
  trailing?: (item: Item) => ReactNode;
  /** Right after the title — a routine's "next". */
  badge?: (item: Item) => ReactNode;
  /**
   * The row's verbs (member-row-actions.tsx): a hover capsule laid over the
   * meta column above md, and a ⋯ menu in the rail on every width.
   */
  capsule?: (item: Item) => ReactNode;
  menu?: (item: Item) => ReactNode;
  /** Wraps the row in its right-click menu (components/planner/item-context-menu.tsx). */
  contextMenu?: (item: Item, row: ReactElement) => ReactElement;
  /**
   * For a narrow pane (the right rail's routine panel, Kirby 2026-12-10): the
   * title wraps to two lines rather than cutting off, and above md the control
   * rail floats over the row's right end on hover instead of holding an empty
   * column, so the trailing dots sit at the edge. Header pad:
   * MEMBER_ROW_TRAILING_PAD_ROOMY.
   */
  roomy?: boolean;
  /** A quiet second line under the title — a milestone's "Jan 10 · next, in 30 days". */
  sub?: (item: Item) => ReactNode;
  /**
   * Join the leading marks with one line down the list — a goal's milestone
   * path. Drawn per row (half above, half below the mark), so the first row's
   * starts at its mark and the last row's ends there.
   */
  path?: boolean;
}

/**
 * How far a row's trailing slot sits from the row's right edge: the control
 * rail (76px — ControlRail), the gap before it and the row's padding. A header
 * drawn over the trailing slots (WeekDotsHeader) pads by this much to line up.
 */
export const MEMBER_ROW_TRAILING_PAD = 76 + 9 + 7;
/** The same, for a list whose rail carries a ⋯ menu (`row.menu`). */
export const MEMBER_ROW_TRAILING_PAD_WITH_MENU = 102 + 9 + 7;
/** A roomy row (`row.roomy`) with a ⋯ menu: the rail's column below md, the row's padding alone above it. */
export const MEMBER_ROW_TRAILING_PAD_ROOMY = { base: MEMBER_ROW_TRAILING_PAD_WITH_MENU, md: 7 } as const;

export function ItemMemberList({
  label,
  count,
  lead,
  footer,
  pickerHint,
  row,
  ownerId,
  ownerName,
  memberIds,
  members,
  hiddenIds,
  testPrefix,
  orderable = false,
  eligible,
  emptyPoolLabel,
  emptyHint,
  removable,
  openItems = false,
  onOpenItem,
  picker = 'well',
  removeIcon = 'trash',
  divider,
  capped = true,
  band = false,
  onChange,
}: {
  /** The section heading — "Items", "Milestones". */
  label: string;
  /** After the dot. Defaults to the member count; omitted entirely when empty. */
  count?: ReactNode;
  /** Directly under the heading, above the rows — a goal's progress track. */
  lead?: ReactNode;
  /** The section's foot — an InlineAddRow that makes a new member. */
  footer?: ReactNode;
  /** One muted line at the top of the open picker saying who qualifies. */
  pickerHint?: string;
  row?: MemberRowParts;
  /** Only used to disarm the search when the selection changes. */
  ownerId: string;
  ownerName: string;
  memberIds: string[];
  members: Item[];
  /**
   * The members NOT on the user's day right now — the resolver's own per-item
   * answer, never the owning container's state.
   *
   * This was a single boolean, and that was wrong in both directions. A routine
   * held off by a season greyed an item that a SECOND routine was still
   * carrying, and a live routine drew an item at full contrast while the item's
   * own pause kept it off the grid. The container's state is not the item's:
   * the whole point of the disjunctive rule is that an item can have another
   * way onto the day.
   */
  hiddenIds: ReadonlySet<string>;
  testPrefix: string;
  /**
   * Routines only, and not a taste call: `routine_items` carries a `sort_order`
   * column (written from the array index by reconcileMembership) and
   * `season_items` does not. Offering the controls on a season would let the
   * user arrange an order that survives until the next fetch and then silently
   * reshuffles.
   */
  orderable?: boolean;
  /**
   * Each title opens its item (/item/[id]). Off in a create form, where
   * leaving would drop the unsaved draft. Out of the console it LEAVES the
   * console — the item panel cannot sit over it — so it closes the dialog on
   * navigate (onNavigate, so a ⌘-click to a new tab keeps this one open).
   */
  openItems?: boolean;
  /**
   * With `openItems`, where a plain click on a title goes instead of the
   * item's page: the right rail's container panel opens the item over itself.
   * A modified click (new tab, new window) still follows the link.
   */
  onOpenItem?: (item: Item) => void;
  /**
   * Which items may be added, when plain collectibility is not the question.
   *
   * Goals need it: a milestone must additionally be one-shot and a check-in
   * must be recurring, so the picker for those lists is narrower than the one
   * for plain members. Defaults to `isCollectible`, which is what every
   * container asked before and what routines and seasons still ask.
   */
  eligible?: (item: Item) => boolean;
  /**
   * What to say when the pool is empty for a reason other than "you already
   * added everything".
   *
   * The default copy — "Everything is already in here." — was true while the
   * pool was always `isCollectible`. With a narrower `eligible` it can be empty
   * because NOTHING the user owns qualifies, and telling someone with no
   * one-shot tasks that every one of them is already a milestone is the kind of
   * confident wrong answer a picker should never give.
   */
  emptyPoolLabel?: string;
  /**
   * One muted line in place of rows while the list is empty — what belongs
   * here, by example. The create forms use it so a new container's empty
   * sections read as prompts rather than a blank form.
   */
  emptyHint?: string;
  /**
   * Whether a member may leave. Absent = always. A project cannot release a
   * habit (its container is REQUIRED — canBulkClearProject), so its bin would
   * be a button that silently does nothing.
   */
  removable?: (item: Item) => boolean;
  /**
   * Where "Link existing" opens its search: an inset `well` inside the section
   * (the detail panes), or a `popover` anchored to the pill (the create forms,
   * Kirby 2026-10-03), so a form never grows a list inside itself.
   */
  picker?: 'well' | 'popover';
  /**
   * The remove button's glyph. A bin in the panes, where leaving is a write; an
   * × in a create form, where nothing exists yet and the row is only unlinked —
   * and where the NEW rows beside it already wear one.
   */
  removeIcon?: 'trash' | 'x';
  /** A quiet line drawn above one row — a routine's "Not on today". */
  divider?: { beforeId: string; label: string };
  /**
   * Cap the rows at about six and scroll past it. Off for a list that IS the
   * page's main thing (a routine's habits), where a scroll box inside the
   * page's own scroll hides the routine's tail.
   */
  capped?: boolean;
  /**
   * The rail's container panel: the heading in the item panel's band dress
   * and "Link existing" as a bare icon beside it (OrganizerSection `band`).
   */
  band?: boolean;
  onChange: (ids: string[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // The two-pane layout never remounts this component — it swaps the props
  // under it — so without this an open search box AND its typed query survive a
  // click on a different container, and Enter adds the top match to whichever
  // one is selected NOW. A silent write to the wrong owner. The picker's own
  // query and cursor go with it: it is keyed on the owner below.
  //
  // Adjusted during render, not in an effect: an effect paints one frame with
  // the PREVIOUS owner's picker still open.
  const [lastOwnerId, setLastOwnerId] = useState(ownerId);
  if (ownerId !== lastOwnerId) {
    setLastOwnerId(ownerId);
    setAdding(false);
  }

  // Rung: close the search before the plate. The active-section guard is
  // belt-and-braces — see inActiveSection for why it is worth keeping even
  // though Radix does not mount inactive panels today. A popover picker is its
  // own Radix layer and takes Escape before the dialog sees it.
  useEscapeRung(() => {
    if (!adding || picker === 'popover' || !inActiveSection(rootRef.current)) return false;
    setAdding(false);
    return true;
  });

  const closePicker = () => setAdding(false);

  const { listRef: reorderListRef, draggingId, lineY: dropLineY, onGripDown, onRowPointerDown, onRowContextMenu, onRowKey } = useMemberReorder({ members, memberIds, divider, onChange, enabled: orderable });

  const pickerProps = {
    testPrefix,
    memberIds,
    eligible,
    emptyPoolLabel,
    pickerHint,
    // STAYS OPEN across adds — see MemberPicker.
    onPick: (id: string) => onChange([...memberIds, id]),
  };

  const pill = (
    <LinkExistingPill
      testId={`${testPrefix}-member-add`}
      compact={band}
      aria-expanded={adding}
      onClick={
        picker === 'popover'
          ? undefined
          : () => setAdding((a) => !a)
      }
    />
  );

  /** A row's title: a link to the item where rows open, else plain words. */
  const title = (item: Item, done: boolean) =>
    openItems ? (
      <Link
        href={`/item/${item.id}`}
        onNavigate={() => useUIStore.getState().closeDialog()}
        onClick={
          onOpenItem
            ? (e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                onOpenItem(item);
              }
            : undefined
        }
        title={row?.metaInTooltip ? rowTip(item) : item.title}
        data-testid={`${testPrefix}-member-open`}
        // Held, the title lifts its row: no native link drag to take it.
        draggable={false}
        className={cn(
          '[-webkit-user-drag:none] font-content text-content min-w-0 flex-1 underline-offset-2 hover:underline',
          row?.roomy ? 'line-clamp-2 break-words' : 'truncate',
          hiddenIds.has(item.id) || done ? 'text-muted-foreground' : 'text-foreground'
        )}
      >
        {item.title}
      </Link>
    ) : (
      <span
        title={row?.metaInTooltip ? rowTip(item) : item.title}
        className={cn(
          'font-content text-content min-w-0 flex-1',
          row?.roomy ? 'line-clamp-2 break-words' : 'truncate',
          hiddenIds.has(item.id) || done ? 'text-muted-foreground' : 'text-foreground'
        )}
      >
        {item.title}
      </span>
    );

  return (
    <div ref={rootRef}>
      <OrganizerSection
        label={label}
        band={band}
        count={members.length > 0 ? (count ?? members.length) : undefined}
        testId={`${testPrefix}-members`}
        hint={members.length === 0 && !adding ? emptyHint : undefined}
        hintTestId={`${testPrefix}-empty-hint`}
        action={
          picker === 'popover' ? (
            <PickerPopover open={adding} onOpenChange={setAdding} trigger={pill} testId={`${testPrefix}-member-popover`}>
              <MemberPicker key={ownerId} {...pickerProps} variant="popover" />
            </PickerPopover>
          ) : (
            pill
          )
        }
      >
        {lead}

        {members.length > 0 && (
          /* Plain overflow-y-auto: <ScrollArea> silently drops max-h. */
          <div
            ref={reorderListRef}
            data-testid={`${testPrefix}-member-rows`}
            className={cn(
              'relative space-y-px',
              capped && 'max-h-44 overflow-y-auto',
              // Room for the grip in the gutter, inside the scroll box so its
              // clip never cuts the grip off.
              // (Not on the phone, which draws no grip: the row is held.)
              orderable && 'md:-ml-3.5 md:pl-3.5',
              // With week dots, the header above must line up with the rows —
              // so the scrollbar's gutter is reserved in both (WeekDotsHeader).
              row?.trailing && '[scrollbar-gutter:stable]'
            )}
          >
            {members.map((item, i) => {
              const meta = (row?.meta ?? memberMeta)(item);
              const done = row?.done?.(item) ?? false;
              const rowEl = (
                <div
                  data-testid={`${testPrefix}-member`}
                  data-item-id={item.id}
                  data-member-index={i}
                  data-done={done || undefined}
                  data-dragging={draggingId === item.id || undefined}
                  onKeyDown={orderable ? (e) => onRowKey(e, item.id) : undefined}
                  onPointerDown={orderable ? (e) => onRowPointerDown(e, item.id) : undefined}
                  onContextMenu={orderable ? onRowContextMenu : undefined}
                  className={cn(
                    'hover:bg-accent group relative flex items-center gap-[9px] rounded-[5px] px-[7px] data-[dragging]:opacity-50',
                    // Held to lift on touch: no callout or text selection.
                    orderable && 'select-none [-webkit-touch-callout:none]',
                    row?.roomy ? 'min-h-[30px] py-[5px]' : 'h-[30px]'
                  )}
                >
                  {orderable && (
                    <MemberGrip
                      label={`Reorder ${item.title} in ${ownerName}`}
                      testId={`${testPrefix}-member-grip`}
                      onPointerDown={(e) => onGripDown(e, item.id)}
                      rowHolds
                    />
                  )}
                  {row?.leading ? (
                    <span className={cn('relative flex w-[18px] shrink-0 justify-center', row.sub && 'items-start self-stretch pt-[3px]')}>
                      {row.path && members.length > 1 && (
                        <span
                          aria-hidden
                          data-testid={`${testPrefix}-member-path`}
                          className="bg-border absolute left-1/2 w-[1.5px] -translate-x-1/2"
                          // The row's 5px padding and the list's 1px gap reach
                          // the next row; 12px is the mark's centre.
                          style={{
                            top: i === 0 ? 12 : -6,
                            bottom: i === members.length - 1 ? undefined : -6,
                            height: i === members.length - 1 ? 18 : undefined,
                          }}
                        />
                      )}
                      <span className="relative">{row.leading(item)}</span>
                    </span>
                  ) : (
                    <TypeGlyph item={item} />
                  )}

                  {/* Greyed while the container is off, NOT struck through —
                      struck through means done, and this isn't done, it's set
                      aside. A DONE milestone is muted the same way and for the
                      mirror reason: its check already says done, and a strike
                      on top would say it twice. */}
                  {row?.sub ? (
                    <span className="flex min-w-0 flex-1 flex-col">
                      {title(item, done)}
                      <span data-testid={`${testPrefix}-member-sub`} className="text-muted-foreground truncate text-2xs">
                        {row.sub(item)}
                      </span>
                    </span>
                  ) : (
                    title(item, done)
                  )}
                  {row?.badge?.(item)}

                  <span
                    data-testid={`${testPrefix}-member-meta`}
                    data-meta-tip={row?.metaInTooltip ? '' : undefined}
                    className={cn(
                      'text-muted-foreground shrink-0 truncate text-right text-2xs',
                      // In the tooltip from sm up, where the dots show; kept on a
                      // phone, where they are hidden and this is the only "when".
                      row?.metaInTooltip && 'sm:hidden',
                      meta.numeric && 'font-num'
                    )}
                    style={{ width: row?.metaWidth ?? 64 }}
                    title={meta.text || undefined}
                  >
                    {meta.text}
                  </span>

                  {row?.roomy ? (
                    // The floating rail covers the dots on hover; hide them
                    // under it, so nothing shows through.
                    <span className="flex shrink-0 md:group-focus-within:invisible md:group-hover:invisible">
                      {row.trailing?.(item)}
                    </span>
                  ) : (
                    row?.trailing?.(item)
                  )}
                  {!row?.roomy && row?.capsule?.(item)}

                  <ControlRail wide={!!row?.menu} float={row?.roomy}>
                    {row?.roomy && row.capsule?.(item)}
                    {(removable?.(item) ?? true) && <RailButton
                      onClick={() => onChange(memberIds.filter((m) => m !== item.id))}
                      label={`Remove ${item.title} from ${ownerName}`}
                      testId={`${testPrefix}-member-remove`}
                    >
                      {removeIcon === 'x' ? <X className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                    </RailButton>}
                    {row?.menu?.(item)}
                  </ControlRail>
                </div>
              );
              // Keyed outside the wrapper: a right-click root renders no DOM of its own.
              return (
                <Fragment key={item.id}>
                  {divider?.beforeId === item.id && (
                    <p
                      data-testid={`${testPrefix}-member-divider`}
                      className="text-muted-foreground px-[7px] pt-2.5 pb-0.5 text-2xs"
                    >
                      {divider.label}
                    </p>
                  )}
                  {row?.contextMenu ? row.contextMenu(item, rowEl) : rowEl}
                </Fragment>
              );
            })}
            {dropLineY !== null && (
              <div
                aria-hidden
                data-testid={`${testPrefix}-member-drop-line`}
                data-part-line
                className="bg-primary pointer-events-none absolute inset-x-1 z-10 h-0.5 -translate-y-1/2 rounded-full"
                style={{ top: dropLineY }}
              >
                <span className="bg-primary absolute -left-1 top-1/2 size-2 -translate-y-1/2 rounded-full" />
              </div>
            )}
          </div>
        )}

        {/* The well: the picker opened inside the section, for the detail
            panes. The create forms float it instead (picker="popover"). */}
        {adding && picker === 'well' && (
          <div className="bg-surface-3 mt-1 rounded-lg p-1.5">
            <MemberPicker key={ownerId} {...pickerProps} variant="well" onDone={closePicker} />
          </div>
        )}

        {/* px-2, not the rows' 7px: the add row's plus is 16px to the glyph
            column's 18, and 8px puts the two on one centre line. */}
        {footer && <div className="px-2">{footer}</div>}
      </OrganizerSection>
    </div>
  );
}

/* ── the picker ───────────────────────────────────────────────────────── */

/**
 * How many rows the popover draws. Fewer than the well's eight: it floats over
 * the form, and five rows plus the search is about the height of the form's
 * own fields, so it never reaches past the dialog. The rest is reached by
 * narrowing, which the count in the field ("6 of 24") says.
 */
const POPOVER_LIMIT = 5;

/**
 * "Link existing", anchored to its pill. A Radix popover, so it is its own
 * dismiss layer: Escape and an outside click close it before the dialog under
 * it hears either, and nothing in the form moves when it opens.
 */
export function PickerPopover({
  open,
  onOpenChange,
  trigger,
  testId,
  focusFirst = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactElement;
  testId?: string;
  /** Let Radix focus the first control — for a list with no search field of its own. */
  focusFirst?: boolean;
  children: ReactNode;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        collisionPadding={12}
        data-testid={testId}
        // Focus goes to the search field, from HERE: Radix's own first-focus
        // would pick the first tabbable (a goal's role switch), and the input's
        // autoFocus fires while the dialog's focus trap is still the active one,
        // which pulls focus straight back to the trigger (the content is
        // portalled out of the dialog's DOM).
        onOpenAutoFocus={
          focusFirst
            ? undefined
            : (e) => {
                e.preventDefault();
                (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[role="combobox"]')?.focus();
              }
        }
        // bg-popover, not the dialog's bg-modal: in dark mode the two were one
        // surface with a hairline between them.
        className="w-[min(320px,calc(100vw-2rem))] rounded-lg p-1.5 shadow-lg"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The search over the items that may join, with the whole keyboard contract.
 * One body for the detail panes' inset well and the create forms' popover.
 */
export function MemberPicker({
  testPrefix,
  memberIds,
  eligible,
  emptyPoolLabel,
  pickerHint,
  onPick,
  variant,
  onDone,
}: {
  testPrefix: string;
  /** Already in — never offered again. */
  memberIds: readonly string[];
  eligible?: (item: Item) => boolean;
  emptyPoolLabel?: string;
  pickerHint?: string;
  onPick: (id: string) => void;
  variant: 'well' | 'popover';
  /** The well's way out. The popover has its own (Escape, a click outside). */
  onDone?: () => void;
}) {
  const items = usePlannerStore((s) => s.items);
  const [query, setQuery] = useState('');
  /** Index into `candidates` of the highlighted row. See the keyboard block. */
  const [cursor, setCursor] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  /**
   * STAYS OPEN. Collecting is almost never a single act — a routine is built by
   * adding four things in a row — and closing after each one made that four
   * round trips through a button that is 30px away and re-focuses the field
   * each time. The query clears instead, which drops back to the browse list
   * with the item just added removed from it, so the next one is one ↓↵ away.
   *
   * The cursor goes home rather than staying put: the list underneath has
   * changed completely (a cleared query re-shows the whole pool), so holding an
   * index would leave the highlight on an unrelated row.
   */
  const add = (id: string) => {
    onPick(id);
    setQuery('');
    setCursor(0);
    searchRef.current?.focus();
  };

  /**
   * BROWSES ON AN EMPTY QUERY. The old picker showed nothing until you typed,
   * which quietly required you to already know the title of the thing you were
   * looking for — in a console whose entire job is finding one of thirty
   * objects you have half-forgotten. An empty query now means "everything
   * eligible", and typing narrows it.
   *
   * `isCollectible` is the registry's answer, not a type check, so a
   * user-defined type joins routines the day it is created.
   */
  const q = query.trim().toLowerCase();
  const admits = eligible ?? isCollectible;
  const pool = items.filter((i) => admits(i) && !memberIds.includes(i.id));
  const matches = q ? pool.filter((i) => i.title.toLowerCase().includes(q)) : pool;
  const candidates = matches.slice(0, variant === 'popover' ? POPOVER_LIMIT : PICKER_LIMIT);
  const overflow = matches.length - candidates.length;

  /**
   * Clamped during render, not in an effect, and at BOTH ends.
   *
   * The top clamp is for the list shrinking underneath the cursor — an item
   * deleted in another tab, an agent write, a redo — which the picker staying
   * open across adds made a much longer window.
   *
   * The bottom clamp is for ↓ on an EMPTY list: `Math.min(active + 1,
   * candidates.length - 1)` is `Math.min(1, -1)` there, so one press parks the
   * cursor at -1 and it stays there when the list refills.
   */
  const active = Math.max(0, Math.min(cursor, candidates.length - 1));

  // Keep the highlight on screen. `nearest` so it never scrolls when it doesn't
  // have to, which is what keeps the list from lurching on every keystroke.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [active, query]);

  return (
    <div className="flex flex-col gap-1">
      {/* The field is borderless (a box inside a menu crowds it), so the row
          carries its focus: a hairline under it firms toward ink and the
          magnifier darkens, the same move a bordered `.field` makes. */}
      <div className="group/find flex items-center gap-1.5 border-b border-transparent pl-[7px] transition-colors has-[:focus-visible]:border-[color-mix(in_oklab,var(--input),var(--foreground)_55%)]">
        <Search
          className="text-muted-foreground group-has-[:focus-visible]/find:text-foreground size-3.5 shrink-0 transition-colors"
          aria-hidden
        />
        <Input
          ref={searchRef}
          autoFocus
          placeholder="Find an item…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            // Home on every keystroke: the list under the cursor is a
            // different list now, so the old index points at nothing the user
            // chose.
            setCursor(0);
          }}
          /**
           * The whole keyboard contract, on the input rather than the rows.
           *
           * The rows are buttons and could take focus themselves, but then ↓
           * from the field moves focus OUT of it and the next character typed
           * goes nowhere. This is the combobox pattern for exactly that
           * reason: focus never leaves the input, `aria-activedescendant`
           * tells a screen reader which row is current, and the highlight is
           * ours to draw.
           */
          role="combobox"
          aria-expanded
          aria-controls={`${testPrefix}-member-candidates`}
          aria-activedescendant={
            candidates[active] ? `${testPrefix}-cand-${candidates[active].id}` : undefined
          }
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setCursor(Math.min(active + 1, candidates.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setCursor(Math.max(active - 1, 0));
            } else if (e.key === 'Enter') {
              // Guarded on the row existing, not on the list being non-empty:
              // Enter on "Nothing matches" must do nothing, not add whatever
              // happens to be at index 0 of a stale render.
              if (candidates[active]) {
                e.preventDefault();
                add(candidates[active].id);
              }
            }
          }}
          className="h-8 flex-1 border-0 bg-transparent px-1 shadow-none dark:bg-transparent"
          data-testid={`${testPrefix}-member-search`}
        />
        {/* The popover says how many more a narrower query finds in the field
            itself, so the list ends at its last row with no line under it. */}
        {variant === 'popover' && overflow > 0 && (
          <span
            className="text-muted-foreground font-num shrink-0 pr-1.5 text-(length:--text-xs)"
            data-testid={`${testPrefix}-member-more`}
          >
            {candidates.length} of {matches.length}
          </span>
        )}
        {/* THE WAY OUT for the well, and it became load-bearing when the picker
            started staying open across adds: the console is a vaul bottom SHEET
            below `md`, where there is no Escape key at all. */}
        {onDone && (
          <button
            type="button"
            onClick={onDone}
            className="text-muted-foreground hover:text-foreground hover:bg-accent flex h-7 shrink-0 items-center rounded-[5px] px-2 text-xs font-medium"
            data-testid={`${testPrefix}-member-add-done`}
          >
            Done
          </button>
        )}
      </div>
      {pickerHint && variant === 'well' && (
        <p className="text-muted-foreground px-[7px] text-(length:--text-xs)" data-testid={`${testPrefix}-member-hint`}>
          {pickerHint}
        </p>
      )}

      <div id={`${testPrefix}-member-candidates`} role="listbox" className="space-y-px">
        {candidates.map((item, i) => (
          <button
            key={item.id}
            ref={i === active ? activeRef : undefined}
            type="button"
            role="option"
            id={`${testPrefix}-cand-${item.id}`}
            aria-selected={i === active}
            // Pointer and keyboard drive the SAME cursor, so moving the
            // mouse over a row and pressing Enter does what the highlight
            // says. Two independent "current" notions is the classic way a
            // picker adds the wrong thing.
            onMouseMove={() => i !== active && setCursor(i)}
            onClick={() => add(item.id)}
            data-testid={`${testPrefix}-member-candidate`}
            data-item-id={item.id}
            data-active={i === active || undefined}
            className={cn(
              'flex h-8 w-full items-center gap-[9px] rounded-[5px] px-[7px] text-left text-sm',
              i === active && (variant === 'popover' ? 'bg-accent' : 'bg-background')
            )}
          >
            {/* The same glyph as the row it will become. Without it, choosing
                between two same-titled items is a coin flip — and this is the
                half where getting it wrong is a write. */}
            <TypeGlyph item={item} />
            <span className="min-w-0 flex-1 truncate">{item.title}</span>
          </button>
        ))}

        {/* Inside the list, never a replacement screen, so ↑/↓/↵ keep meaning
            something and the field keeps focus. Two different empties: one
            is a query that found nothing, the other is a pool with nothing
            left in it, and telling someone to refine a search that cannot
            succeed is the worse of the two wrong answers. */}
        {candidates.length === 0 && (
          <p className="text-muted-foreground px-[7px] py-1 text-xs" data-testid={`${testPrefix}-member-none`}>
            {pool.length === 0
              ? (emptyPoolLabel ?? 'Everything is already in here.')
              : `Nothing matches “${query.trim()}”.`}
          </p>
        )}
      </div>
      {variant === 'well' && overflow > 0 && (
        <p className="text-muted-foreground/70 px-[7px] py-1 text-(length:--text-xs)" data-testid={`${testPrefix}-member-more`}>
          {overflow} more. Type to narrow.
        </p>
      )}
      {/* Who qualifies, as the popover's quiet foot rather than a line above
          the results: it is the answer to "why isn't my item here?", read
          after looking, not before. */}
      {pickerHint && variant === 'popover' && (
        <p
          className="text-muted-foreground border-t px-[7px] pt-1.5 pb-0.5 text-(length:--text-xs)"
          data-testid={`${testPrefix}-member-hint`}
        >
          {pickerHint}
        </p>
      )}
    </div>
  );
}

/* ── routines held by a season ───────────────────────────────────────── */

/**
 * The routines a season holds.
 *
 * Attaching is the one membership write in the app with a NON-OBVIOUS
 * consequence, so it is the one that confirms first — the caller owns that
 * dialog and passes `onRequestAttach`, because the `wouldHideAttaching`
 * simulation (lib/organize.ts) needs the whole store and does not belong in a
 * list component.
 */
export function RoutineMemberList({
  season,
  live,
  members,
  candidates,
  onRequestAttach,
  onRemove,
  testPrefix = 'season',
  emptyHint,
  picker = 'well',
  openOnMount = false,
  removeIcon = 'trash',
}: {
  season: { id: string; name: string };
  live: boolean;
  members: Routine[];
  candidates: Routine[];
  onRequestAttach: (routine: Routine) => void;
  onRemove: (routineId: string) => void;
  /** `season` in the detail pane (its testids predate this prop); the create forms pass their own. */
  testPrefix?: string;
  /** See ItemMemberList's `emptyHint`. */
  emptyHint?: string;
  /** See ItemMemberList's `picker`. */
  picker?: 'well' | 'popover';
  /** Open the picker at once — the create form's "Routines" adder, which has no add row to focus. */
  openOnMount?: boolean;
  /** See ItemMemberList's `removeIcon`. */
  removeIcon?: 'trash' | 'x';
}) {
  const liveIds = useLiveItemIds();
  const [adding, setAdding] = useState(openOnMount);
  const rootRef = useRef<HTMLDivElement>(null);

  // Same render-phase reset as ItemMemberList, and for the same reason: above
  // `md` this component is never remounted, so an open candidate list would
  // survive a click on a different season and stay pointed at the one you left.
  const [lastSeasonId, setLastSeasonId] = useState(season.id);
  if (season.id !== lastSeasonId) {
    setLastSeasonId(season.id);
    setAdding(false);
  }

  // Escape closes the candidate list before it closes the plate.
  //
  // This USED to be a capture-phase listener on the document, on the theory
  // that Radix binds in the bubble phase. It does not — `useEscapeKeydown` binds
  // on the document with `{ capture: true }`, so it wins on registration order
  // and that handler never got in front of anything. The ladder goes through
  // Radix's own `onEscapeKeyDown` instead.
  useEscapeRung(() => {
    if (!adding || picker === 'popover' || !inActiveSection(rootRef.current)) return false;
    setAdding(false);
    return true;
  });

  const none = candidates.length === 0;
  // Nothing left to pick closes the picker rather than leaving it armed: with
  // `open={adding && !none}` a stale `adding` would spring it open unasked the
  // moment a routine became available again.
  if (none && adding) setAdding(false);

  const pill = (
    <LinkExistingPill
      testId={`${testPrefix}-routine-add`}
      aria-expanded={adding && !none}
      // Disabled with its reason on hover, rather than hidden: a missing
      // pill reads as "seasons cannot hold routines".
      disabled={none}
      title={none ? 'Every routine is already here' : undefined}
      className="disabled:pointer-events-none disabled:opacity-50"
      onClick={picker === 'popover' ? undefined : () => setAdding((a) => !a)}
    />
  );

  return (
    <div ref={rootRef}>
      <OrganizerSection
        label="Routines"
        count={members.length > 0 ? members.length : undefined}
        testId={`${testPrefix}-routines`}
        hint={members.length === 0 && !adding ? emptyHint : undefined}
        hintTestId={`${testPrefix}-routines-empty-hint`}
        action={
          picker === 'popover' ? (
            <PickerPopover
              open={adding && !none}
              onOpenChange={setAdding}
              trigger={pill}
              testId={`${testPrefix}-routine-popover`}
              focusFirst
            >
              <div className="flex flex-col gap-px">
                {candidates.map((routine) => (
                  <button
                    key={routine.id}
                    type="button"
                    onClick={() => {
                      setAdding(false);
                      onRequestAttach(routine);
                    }}
                    data-testid={`${testPrefix}-routine-candidate`}
                    data-routine-id={routine.id}
                    className="hover:bg-accent focus:bg-accent flex h-8 items-center gap-2 rounded-[5px] px-[7px] text-left text-sm outline-none"
                  >
                    <CategoryIcon glyph={routine.icon} name={routine.name} className="h-3.5 w-3.5" />
                    <span className="truncate">{routine.name}</span>
                  </button>
                ))}
              </div>
            </PickerPopover>
          ) : (
            pill
          )
        }
      >
        {members.length > 0 && (
          <div className="max-h-32 space-y-px overflow-y-auto">
            {members.map((routine) => (
              <div
                key={routine.id}
                data-testid={`${testPrefix}-routine-member`}
                data-routine-id={routine.id}
                className="hover:bg-accent group flex h-[30px] items-center gap-[9px] rounded-[5px] px-[7px]"
              >
                <span className="flex w-[18px] shrink-0 justify-center">
                  <CategoryIcon glyph={routine.icon} name={routine.name} className="h-3.5 w-3.5" />
                </span>
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-sm',
                    live ? 'text-foreground' : 'text-muted-foreground'
                  )}
                >
                  {routine.name}
                </span>
                <span className="text-muted-foreground font-num w-[22px] shrink-0 text-right text-2xs">
                  {countLive(routine.itemIds, liveIds)}
                </span>
                <ControlRail>
                  <RailButton
                    onClick={() => onRemove(routine.id)}
                    label={`Remove ${routine.name} from ${season.name}`}
                    testId={`${testPrefix}-routine-remove`}
                  >
                    {removeIcon === 'x' ? <X className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                  </RailButton>
                </ControlRail>
              </div>
            ))}
          </div>
        )}

        {adding && !none && picker === 'well' && (
          <div className="flex flex-col gap-1">
            {candidates.map((routine) => (
              <button
                key={routine.id}
                type="button"
                onClick={() => {
                  setAdding(false);
                  onRequestAttach(routine);
                }}
                data-testid={`${testPrefix}-routine-candidate`}
                data-routine-id={routine.id}
                className="hover:bg-accent flex h-8 items-center gap-2 rounded-[5px] px-[7px] text-left text-sm"
              >
                <CategoryIcon glyph={routine.icon} name={routine.name} className="h-3.5 w-3.5" />
                <span className="truncate">{routine.name}</span>
              </button>
            ))}
            {/* The way out. Without it the only exits are attaching a routine you
                may not have wanted, or closing the whole console. */}
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="text-muted-foreground hover:text-foreground hover:bg-accent flex h-8 items-center rounded-[5px] px-[7px] text-left text-sm"
              data-testid={`${testPrefix}-routine-add-cancel`}
            >
              Cancel
            </button>
          </div>
        )}
      </OrganizerSection>
    </div>
  );
}
