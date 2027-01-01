'use client';

import { Fragment, createContext, useContext, useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Bot,
  CalendarClock,
  CalendarDays,
  CornerUpLeft,
  Check,
  Copy,
  Flame,
  FolderTree,
  Footprints,
  Link2,
  ListOrdered,
  Maximize2,
  MessageSquare,
  PanelRight,
  Pause,
  Pencil,
  Play,
  Redo2,
  SkipForward,
  Split,
  Sprout,
  Trash2,
  Undo2,
  Unlink,
} from 'lucide-react';
import { AskMark } from '@/components/ai/ask-mark';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { MoveCalendar } from '@/components/primitives/move-calendar';
import {
  EligibleCount,
  MENU_ROW,
  MIXED,
  NONE,
  OptionBody,
  optionChecked,
  PANEL,
  RemindPane,
  RowSummary,
  sharedSummary,
  useEditModel,
  type OptionSpec,
  type PaneKey,
} from '@/components/shell/bulk-edit-menu';
import { useIsMobile } from '@/hooks/use-mobile';
import { useBraindumpArrows } from '@/hooks/use-braindump-arrows';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useCommandContext } from '@/hooks/use-command-context';
import { usePlannerStore } from '@/lib/planner-store';
import { useAwayStore } from '@/lib/away-store';
import { useSelectionStore } from '@/lib/selection-store';
import { openEditFor } from '@/lib/ui-store';
import { openContainer } from '@/lib/open-container';
import { useItemContainers } from '@/lib/use-item-containers';
import { accentColorForName } from '@/lib/accent-colors';
import { renameInPanel, startRename } from '@/lib/item-rename';
import { milestoneItemIds } from '@/lib/goals';
import { membershipSummary } from '@/lib/item-bands';
import { toDateStr } from '@/lib/recurrence';
import { addDaysStr, weekStartOf, type OccurrenceState } from '@/lib/container-schedule';
import { ITEM_VERBS, occurrenceToMove, drawnState, isDoneOn, type VerbContext, type VerbId } from '@/lib/item-verbs';
import { STATIC_COMMANDS, type Command } from '@/lib/commands';
import { useAICapabilities } from '@/lib/ai-connection-store';
import { useConversationsStore } from '@/lib/conversations-store';
import { inactiveItemIdsOn } from '@/lib/active';
import { canBreakDown, itemAsksFor, type ItemAsk, type ItemAskContext, type ItemAskId } from '@/lib/item-asks';
import { askAboutItem, breakDownItem, composeNew, proposeForItem } from '@/lib/open-chat';
import { SELECTION_ASK_LABEL, selectionAskText } from '@/lib/container-asks';
import { openFirstSteps } from '@/components/sidebar/first-steps';
import { useDoStuffEnabled } from '@/lib/extension-gates';
import { canHandOff, canTakeBack, delegateName, handOffItem, heldState, takeBackItem } from '@/lib/agent-handoff';
import { useAgentsStore, useHandOffTargets } from '@/lib/agents-store';
import { refreshAgentFreshness } from '@/hooks/use-agent-freshness';
import { agentStatusView } from '@/lib/agent-status';
import { assigneeLabel } from '@/lib/chat-utils';
import { dayWord } from '@/lib/row-moves';
import { cn } from '@/lib/utils';
import type { HabitItem, Item, Task } from '@/lib/planner-types';

/**
 * THE RIGHT-CLICK MENU ON AN ITEM — the grid's blocks, the list and bucket
 * rows, the braindump, the Organize console's member rows.
 *
 * It decides nothing. Every verb is a shared declaration (lib/item-verbs.ts)
 * acting on the day the row was DRAWN on, which is what a right-click means:
 * right-clicking Wednesday's column acts on Wednesday, not on the day the
 * header is browsing. The properties are the multiselect Edit menu's own
 * option lists (useEditModel), handed a selection of one.
 *
 * Right-clicking an item that is part of a multiselection acts on the whole
 * selection, through the ⌘K commands' batch versions (one ⌘Z each) and the
 * same Edit lists; right-clicking anything else makes it the selection first,
 * the way a file manager does, so what the menu acts on is always lit.
 *
 * "AI" is one row with the asks under it (lib/item-asks.ts declares them,
 * lib/open-chat.ts runs them) and the hand-off to the agent
 * (lib/agent-handoff.ts), so the AI adds a single line to the menu; it is not
 * there at all while nothing can answer, propose or take the item. A
 * multiselection's "AI ▸" holds one ask, "Ask about these…", which names the
 * selected items as @ mentions in a new conversation (lib/container-asks.ts).
 *
 * Pointer only. On touch a long-press already means drag (and, on phones, the
 * row swipe), so the trigger is disabled there and the row's own ⋯ / sheet
 * stays the way in. Everything inside mounts only while the menu is open, so a
 * week of rows pays for one Radix root each and nothing else.
 */

export interface ItemContextMenuProps {
  item: Item | Task | HabitItem;
  /**
   * The day the row is drawn on. Omitted: the day on screen. `'today'` is
   * resolved when the menu opens, for a surface that always means today and
   * may have been left open past midnight (the Organize console).
   */
  date?: Date | 'today';
  /**
   * What the surface knows about the item on that day, when it knows more than
   * "it is drawn there" — the console passes its week schedule's answer.
   */
  occurrence?: OccurrenceState | 'absent';
  /** Extra rows the surface owns (the console's "Remove from Mornings"). */
  extra?: ReactNode;
  /**
   * Rows the surface puts first, under the title: the ghost fold's own verbs
   * (Keep for today, Let it go), which say what the row is for.
   */
  lead?: ReactNode;
  /** Shared verbs the surface's `lead` rows already offer, left out below. */
  omit?: readonly VerbId[];
  /** Replaces "Open" — the console cannot host the item panel over itself. */
  openHref?: boolean;
  /**
   * The surface draws an editable title for this row (task-row.tsx), so Rename
   * renames in place. Otherwise Rename opens the panel with the title selected.
   */
  renameInPlace?: boolean;
  children: ReactElement;
}

export function ItemContextMenu({ item, date, occurrence, extra, lead, omit, openHref, renameInPlace, children }: ItemContextMenuProps) {
  const isMobile = useIsMobile();
  const coarse = useMediaQuery('(pointer: coarse)');
  // The panel's parts join on the first open: a week of rows carries only its triggers.
  const [used, setUsed] = useState(false);

  return (
    <ContextMenu
      onOpenChange={(next) => {
        if (!next) return;
        setUsed(true);
        noteMenuOpener();
        // Light what the menu will act on: an item outside the selection becomes it.
        const sel = useSelectionStore.getState();
        if (!sel.selectedIds.has(item.id)) sel.replace([item.id]);
      }}
    >
      <ContextMenuTrigger asChild disabled={isMobile || coarse}>
        {children}
      </ContextMenuTrigger>
      {/* Mounted only while open (Radix Presence), so the store reads below cost nothing at rest. */}
      {used && (
        <ContextMenuContent
          className={PANEL}
          data-testid="item-context-menu"
          data-item-id={item.id}
          onCloseAutoFocus={keepFocusTaken}
        >
          <MenuBody item={item as Item} date={date} occurrence={occurrence} extra={extra} lead={lead} omit={omit} openHref={openHref} renameInPlace={renameInPlace} />
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}

/**
 * Radix hands focus back to the row the menu opened from once its close
 * animation ends, whatever happened in between. A row that opened something
 * which took the focus (the item's conversation box, from "AI ▸"; a
 * dialog) keeps it there: the row gets it back only when it would otherwise
 * be lost, the item panel's own return rule (item-dialog.tsx returnFocusTo).
 * By now the menu is gone, so focus left inside it reads as <body>.
 */
function keepFocusTaken(e: Event) {
  // Rename waits for the menu to finish closing: started from onSelect, its
  // field would mount inside the menu's focus trap and lose the caret to it.
  if (pendingRename) {
    const { id, dateStr } = pendingRename;
    pendingRename = null;
    e.preventDefault();
    startRename(id, dateStr);
    return;
  }
  const active = document.activeElement;
  if (active && active !== document.body && active.isConnected) e.preventDefault();
}

/**
 * What held focus when the menu opened: the row (a right click's mousedown,
 * or Shift+F10 on it, leaves it focused). One menu is open at a time.
 */
let menuOpener: HTMLElement | null = null;

/** An in-place rename asked for from the menu, started once it has closed. */
let pendingRename: { id: string; dateStr: string } | null = null;

function queueRename(id: string, dateStr: string) {
  pendingRename = { id, dateStr };
}

function noteMenuOpener() {
  const active = document.activeElement;
  menuOpener = active instanceof HTMLElement && active !== document.body ? active : null;
}

/**
 * Hand focus back to that row BEFORE an ask opens anything, so whatever
 * records where to return focus records the row and not the menu item about
 * to vanish: the item panel (returnFocusTo, captured as it opens) and the
 * rail (rememberFocus on a summon, noteRailEntry as its box takes focus).
 * Closing either afterwards then lands on the row. The submenu's own focus
 * scope is not a trap, so nothing pulls the focus back into the menu.
 */
function returnFocusToOpener() {
  if (menuOpener?.isConnected) menuOpener.focus({ preventScroll: true });
}

/* ── the body: one item, or the selection it belongs to ────────────────── */

function MenuBody({ item, date, occurrence, extra, lead, omit, openHref, renameInPlace }: Omit<ItemContextMenuProps, 'children'>) {
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const items = usePlannerStore((s) => s.items);
  const many = selectedIds.size > 1 && selectedIds.has(item!.id);
  if (many) {
    const selected = items.filter((i) => selectedIds.has(i.id));
    return <SelectionBody selected={selected} />;
  }
  // Re-read: the row was painted from a snapshot, and may be a legacy projection.
  const live = items.find((i) => i.id === item!.id) ?? (item as Item);
  return <SingleBody item={live} date={date} occurrence={occurrence} extra={extra} lead={lead} omit={omit} openHref={openHref} renameInPlace={renameInPlace} />;
}

/**
 * The menu pieces the shared rows draw with. The right-click menu's by
 * default; the item panel's ⋯ (a dropdown) draws the same AI ▸ and Copy ▸
 * rows inside `DropdownRows`, so the two menus never word a verb twice. Only
 * the right-click menu hands focus back to the row it opened on: a dropdown
 * returns it to its own trigger.
 */
interface MenuKit {
  Item: typeof ContextMenuItem;
  Sub: typeof ContextMenuSub;
  SubTrigger: typeof ContextMenuSubTrigger;
  SubContent: typeof ContextMenuSubContent;
  Separator: typeof ContextMenuSeparator;
  returnFocus: () => void;
  /** The phone's ⋯: AI and Copy lay their rows out in the menu itself, no submenus. */
  flat?: boolean;
}
const CONTEXT_KIT: MenuKit = {
  Item: ContextMenuItem,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
  Separator: ContextMenuSeparator,
  returnFocus: () => returnFocusToOpener(),
};
const DROPDOWN_KIT = {
  Item: DropdownMenuItem,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
  Separator: DropdownMenuSeparator,
  returnFocus: () => {},
} as unknown as MenuKit;
const FLAT_DROPDOWN_KIT: MenuKit = { ...DROPDOWN_KIT, flat: true };
const MenuKitContext = createContext<MenuKit>(CONTEXT_KIT);

/** Draws the shared rows below with a dropdown's pieces (the item panel's ⋯). `flat`: the phone's, one level deep. */
export function DropdownRows({ flat = false, children }: { flat?: boolean; children: ReactNode }) {
  return <MenuKitContext.Provider value={flat ? FLAT_DROPDOWN_KIT : DROPDOWN_KIT}>{children}</MenuKitContext.Provider>;
}

/** Row class for the menu's own rows — the Edit menu's, so the two read as one. */
const ROW = cn(MENU_ROW, "[&_svg:not([class*='text-'])]:text-muted-foreground");

/** One plain row, for a surface's `extra` rows as much as the menu's own. */
export function ItemMenuRow(props: Parameters<typeof Row>[0]) {
  return <Row {...props} />;
}

function Row({
  icon,
  label,
  detail,
  testId,
  destructive,
  disabled,
  onSelect,
}: {
  icon: ReactNode;
  label: string;
  detail?: string;
  testId: string;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  const { Item } = useContext(MenuKitContext);
  return (
    <Item
      className={ROW}
      variant={destructive ? 'destructive' : 'default'}
      data-testid={testId}
      disabled={disabled}
      onSelect={onSelect}
    >
      <span data-menu-icon="" className="flex size-3.5 shrink-0 items-center justify-center">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {detail && <span className="text-muted-foreground shrink-0">{detail}</span>}
    </Item>
  );
}

/** A container's colour as a menu row's icon: a small rounded square, as Atlas draws one. */
function ContainerSwatch({ color }: { color: string }) {
  return <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: color }} />;
}

function SingleBody({
  item,
  date,
  occurrence,
  extra,
  lead,
  omit,
  openHref,
  renameInPlace,
}: {
  item: Item;
  date?: Date | 'today';
  occurrence?: OccurrenceState | 'absent';
  extra?: ReactNode;
  lead?: ReactNode;
  omit?: readonly VerbId[];
  openHref?: boolean;
  renameInPlace?: boolean;
}) {
  const { toBraindump: ToBraindump } = useBraindumpArrows();
  const router = useRouter();
  const containers = useItemContainers(item);
  const selectedDate = usePlannerStore((s) => s.selectedDate);
  const userTimezone = usePlannerStore((s) => s.userTimezone);
  const goals = usePlannerStore((s) => s.goals);
  const weekStartDay = usePlannerStore((s) => s.weekStartDay);
  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const day = date === 'today' ? new Date() : (date ?? selectedDate);
  const dateStr = toDateStr(day, tz);
  const todayStr = toDateStr(new Date(), tz);

  const ctx: VerbContext = {
    dateStr,
    date: day,
    todayStr,
    tz,
    milestoneIds: milestoneItemIds(goals ?? []),
    // Drawn on this day means it falls on it; the surface may know better.
    occurrence: occurrence ?? drawnState(item, dateStr, todayStr),
  };
  const can = (id: VerbId) => !omit?.includes(id) && ITEM_VERBS[id].eligible(item, ctx);
  const run = (id: VerbId, arg?: string) => () => ITEM_VERBS[id].run(item, ctx, arg);
  const label = (id: VerbId) => ITEM_VERBS[id].label(item, ctx);
  // "today" in a label is only true on today.
  const onDay = (text: string) => (dateStr === todayStr ? text : text.replace(/ today$/, ''));

  const edit = useEditModel([item]);
  const nextWeek = addDaysStr(weekStartOf(todayStr, weekStartDay), 7);
  const itemType = item.type === 'habit' ? 'habit' : 'task';

  const status: ReactNode[] = [];
  if (can('unskip')) {
    status.push(<Row key="unskip" icon={<Undo2 className="size-3.5" />} label={onDay(label('unskip'))} testId="item-menu-unskip" onSelect={run('unskip')} />);
  } else if (can('tick')) {
    const done = isDoneOn(item, dateStr);
    status.push(
      <Row
        key="tick"
        icon={
          done ? (
            <Undo2 className="size-3.5" />
          ) : (
            // The menu's one lime mark: a solid tile, its own opaque fill, so the
            // accent never shows through the glass behind it.
            <span className="bg-primary grid size-3.5 place-items-center rounded-[4px]">
              <Check className="text-primary-foreground size-2.5" strokeWidth={3} />
            </span>
          )
        }
        label={onDay(label('tick'))}
        testId="item-menu-tick"
        onSelect={run('tick')}
      />
    );
  }
  if (can('skip')) {
    status.push(<Row key="skip" icon={<SkipForward className="size-3.5" />} label={onDay(label('skip'))} testId="item-menu-skip" onSelect={run('skip')} />);
  }
  if (can('resume')) {
    status.push(<Row key="resume" icon={<Play className="size-3.5" />} label="Resume" testId="item-menu-resume" onSelect={run('resume')} />);
  } else if (can('pause')) {
    status.push(<Row key="pause" icon={<Pause className="size-3.5" />} label="Pause" testId="item-menu-pause" onSelect={run('pause')} />);
  }

  const when: ReactNode[] = [];
  if (can('nextDay')) {
    when.push(
      <Row
        key="next"
        icon={<Redo2 className="size-3.5" />}
        label={label('nextDay')}
        detail={ITEM_VERBS.nextDay.detail?.(item, ctx)}
        testId="item-menu-next-day"
        onSelect={run('nextDay')}
      />
    );
  }
  const turn = occurrenceToMove(item, ctx);
  if (can('reschedule')) {
    // A repeating item can't go to a day it already has, or where it stands.
    const off = (day: string) => !!turn && (day === turn.on || !turn.allows(day));
    const startDate = (item as { startDate?: string }).startDate;
    when.push(
      <ContextMenuSub key="reschedule">
        <ContextMenuSubTrigger className={ROW} data-testid="item-menu-reschedule">
          <span className="flex size-3.5 shrink-0 items-center justify-center">
            <CalendarDays className="size-3.5" />
          </span>
          <span className="flex-1">{label('reschedule')}</span>
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="p-0" data-testid="item-menu-reschedule-content">
          <div className="p-1">
            <Row icon={null} label="Today" testId="item-menu-reschedule-today" disabled={off(todayStr)} onSelect={run('reschedule', todayStr)} />
            <Row icon={null} label="Tomorrow" testId="item-menu-reschedule-tomorrow" disabled={off(addDaysStr(todayStr, 1))} onSelect={run('reschedule', addDaysStr(todayStr, 1))} />
            <Row icon={null} label="Next week" testId="item-menu-reschedule-next-week" disabled={off(nextWeek)} onSelect={run('reschedule', nextWeek)} />
          </div>
          <ContextMenuSeparator className="mx-0 my-0" />
          {/* The menu claims the arrows and Tab anywhere inside it, which would
              make the grid unusable from the keyboard. Escape still closes. */}
          <div onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}>
            <MoveCalendar
              value={startDate}
              todayStr={todayStr}
              move={turn}
              title={item.title}
              onPick={(picked) => {
                ITEM_VERBS.reschedule.run(item, ctx, picked);
                // Radix closes on an item select and a calendar pick is not one,
                // and a context menu's open state cannot be controlled — so the
                // pick dismisses it the way Escape does (its document listener).
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
              }}
            />
          </div>
        </ContextMenuSubContent>
      </ContextMenuSub>
    );
  }
  if (turn && turn.from !== turn.on && turn.allows(turn.from) && !omit?.includes('reschedule')) {
    when.push(
      <Row
        key="back"
        icon={<CornerUpLeft className="size-3.5" />}
        label={`Back to ${dayWord(turn.from, turn.on)}`}
        testId="item-menu-move-back"
        onSelect={run('reschedule', turn.from)}
      />
    );
  }
  if (can('braindump')) {
    when.push(<Row key="bd" icon={<ToBraindump className="size-3.5" />} label={label('braindump')} testId="item-menu-braindump" onSelect={run('braindump')} />);
  }
  if (can('leaveProjectBlock')) {
    when.push(<Row key="block" icon={<Unlink className="size-3.5" />} label={label('leaveProjectBlock')} testId="item-menu-leave-block" onSelect={run('leaveProjectBlock')} />);
  }

  return (
    <>
      <ContextMenuLabel className="text-muted-foreground max-w-60 truncate px-2 py-1 text-2xs font-normal">
        {item.title}
      </ContextMenuLabel>
      {lead}
      {lead && <ContextMenuSeparator />}
      {openHref ? (
        <Row icon={<Maximize2 className="size-3.5" />} label="Open item" testId="item-menu-open-page" onSelect={() => router.push(`/item/${item.id}`)} />
      ) : (
        <Row icon={<PanelRight className="size-3.5" />} label="Open" testId="item-menu-open" onSelect={() => openEditFor(item as unknown as Task, itemType, date && dateStr)} />
      )}
      {/* The containers it is in, each opening in the right rail
          (lib/open-container.ts). Not on the console's rows, a modal the rail
          would open behind. Three or more fold under one row. */}
      {!openHref && containers.length > 0 && containers.length <= 2 &&
        containers.map((c) => (
          <Row
            key={`${c.kind}:${c.id}`}
            icon={<ContainerSwatch color={c.color ?? accentColorForName(c.name)} />}
            label={`Open ${c.name}`}
            testId="item-menu-open-container"
            onSelect={() => openContainer({ kind: c.kind, id: c.id })}
          />
        ))}
      {!openHref && containers.length > 2 && (
        <ContextMenuSub>
          <ContextMenuSubTrigger className={ROW} data-testid="item-menu-open-containers">
            <span className="flex size-3.5 shrink-0 items-center justify-center">
              <ContainerSwatch color="var(--muted-foreground)" />
            </span>
            <span className="flex-1">Open container</span>
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="p-1">
            {containers.map((c) => (
              <Row
                key={`${c.kind}:${c.id}`}
                icon={<ContainerSwatch color={c.color ?? accentColorForName(c.name)} />}
                label={c.name}
                testId="item-menu-open-container"
                onSelect={() => openContainer({ kind: c.kind, id: c.id })}
              />
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
      )}
      {/* Not on the console's rows: it cannot host the panel the fallback opens. */}
      {!openHref && (
        <Row
          icon={<Pencil className="size-3.5" />}
          label="Rename"
          testId="item-menu-rename"
          onSelect={() => {
            if (renameInPlace) queueRename(item.id, dateStr);
            else renameInPanel(item);
          }}
        />
      )}
      <AskSection item={item} todayStr={todayStr} tz={tz} page={!!openHref} />
      {status.length > 0 && <ContextMenuSeparator />}
      {status}
      {when.length > 0 && <ContextMenuSeparator />}
      {when}
      <EditSection edit={edit} />
      <ContextMenuSeparator />
      <CopyRows item={item} />
      {extra}
      <ContextMenuSeparator />
      {/* Destructive and rare, so it waits down here with Delete. */}
      {can('resetStreak') && (
        <Row icon={<Flame className="size-3.5" />} label="Reset streak" testId="item-menu-reset-streak" onSelect={run('resetStreak')} />
      )}
      <Row icon={<Trash2 className="size-3.5" />} label="Delete…" destructive testId="item-menu-delete" onSelect={run('delete')} />
    </>
  );
}

/** "Copy ▸": the item's link and its title. */
export function CopyRows({ item }: { item: Item }) {
  const { Sub, SubTrigger, SubContent, flat } = useContext(MenuKitContext);
  const copy = (text: string, what: string) => () => {
    void navigator.clipboard?.writeText(text).then(
      () => toast(`${what} copied`),
      () => toast.error(`Couldn’t copy the ${what.toLowerCase()}`)
    );
  };
  const link = copy(`${window.location.origin}/item/${item.id}`, 'Link');
  const title = copy(item.title, 'Title');
  if (flat)
    return (
      <>
        <Row icon={<Link2 className="size-3.5" />} label="Copy link" testId="item-menu-copy-link" onSelect={link} />
        <Row icon={<Copy className="size-3.5" />} label="Copy title" testId="item-menu-copy-title" onSelect={title} />
      </>
    );
  return (
    <Sub>
      <SubTrigger className={cn(ROW, '[&>svg:last-child]:size-3.5')} data-testid="item-menu-copy">
        <span className="flex size-3.5 shrink-0 items-center justify-center">
          <Copy className="size-3.5" />
        </span>
        <span className="flex-1">Copy</span>
      </SubTrigger>
      <SubContent className={PANEL} data-testid="item-menu-copy-content">
        <Row icon={<Link2 className="size-3.5" />} label="Link" testId="item-menu-copy-link" onSelect={link} />
        <Row icon={<Copy className="size-3.5" />} label="Title" testId="item-menu-copy-title" onSelect={title} />
      </SubContent>
    </Sub>
  );
}

/* ── AI: the asks and the hand-off, under one row ─────────────────────── */

const ASK_ICON: Record<ItemAskId, ReactNode> = {
  ask: <MessageSquare className="size-3.5" />,
  breakdown: <Split className="size-3.5" />,
  start: <Footprints className="size-3.5" />,
  findTime: <CalendarClock className="size-3.5" />,
  keep: <Sprout className="size-3.5" />,
};

/**
 * "AI ▸": what can be asked of the AI about this item, then, under a line,
 * handing it to the agent. Each ask runs on the item as it is when picked, and
 * always about the item itself, whatever day it was drawn on. `page`: this
 * surface cannot host the item panel (the console), so the item goes to its
 * own page, as "Open item" does here. Two asks are not offered there: "Ask
 * about this…" would be "Open item" again (the page shows the conversation and
 * its box), and "Find a time" answers in Ask, which that page does not show.
 * The hand-off opens nothing, so it is offered there too. "First steps"
 * (do stuff's, components/sidebar/first-steps.tsx) follows Break it down where
 * do stuff is on, and not there either: it is a dialog over the planner.
 *
 * The hand-off row follows the item: "Hand off to OpenClaw" (and a row for
 * each connected app that may change the planner, "Hand off to Claude") while
 * the agent could take it (lib/agent-handoff.ts canHandOff, the agent's own queue
 * filter), "Take back from OpenClaw" with its status beside it while the agent
 * holds it. Taking back is never gated on the agent being paired.
 *
 * Opening the menu warms the conversation list (it never blocks), so "Continue
 * conversation" can be told apart from "Ask about this…" in a session that has
 * not opened Ask yet.
 */
export function AskSection({ item, todayStr, tz, page }: { item: Item; todayStr: string; tz: string; page: boolean }) {
  const { Separator, returnFocus, flat } = useContext(MenuKitContext);
  const router = useRouter();
  const pathname = usePathname();
  const isMobile = useIsMobile();
  const { canChat, canPropose } = useAICapabilities();
  const doStuff = useDoStuffEnabled();
  const hasConversation = useConversationsStore((s) => typeof s.itemIndex[item.id] === 'string');
  const routines = usePlannerStore((s) => s.routines);
  const seasons = usePlannerStore((s) => s.seasons);
  const away = useAwayStore((s) => s.periods);
  const goals = usePlannerStore((s) => s.goals);
  // The menu body mounts only while open, so the status beside "Take back"
  // reads the clock as of opening, which is all a glance needs.
  const [now] = useState(() => Date.now());
  useEffect(() => {
    if (canChat) void useConversationsStore.getState().ensureLoaded();
  }, [canChat]);
  // The store hears of the agent's own writes only through Ask home's
  // throttled read, and Ask starts closed: an item handed off an hour ago may
  // be done on the server while it still reads "Queued" here. Read the agent's
  // rows before offering to take it back (a finished report is not the menu's
  // to clear); the row re-renders as the newer state lands.
  const delegated = 'assignee' in item && !!item.assignee;
  useEffect(() => {
    if (delegated) void refreshAgentFreshness();
  }, [delegated]);
  // Who could take it: OpenClaw while paired, then every connected app and
  // agent key that may change the planner (lib/agents-store.ts). Asked once a
  // session, the first time a menu opens, if Do stuff has not asked already.
  const targets = useHandOffTargets();
  const agentsLoaded = useAgentsStore((s) => s.loaded);
  useEffect(() => {
    if (!agentsLoaded) void useAgentsStore.getState().load();
  }, [agentsLoaded]);

  const takeBack = canTakeBack(item);
  if (!canChat && !canPropose && targets.length === 0 && !takeBack) return null;
  const inactiveIds = inactiveItemIdsOn([item], todayStr, { userTimezone: tz, routines, seasons, away });
  const ctx: ItemAskContext = {
    todayStr,
    inactiveIds,
    milestoneIds: milestoneItemIds(goals ?? []),
    hasConversation,
    canChat,
    canPropose,
  };
  const asks = itemAsksFor(item, ctx).filter((a) => !(page && (a.kind === 'propose' || a.kind === 'compose')));
  const handOff = !takeBack && canHandOff(item, { canDelegate: targets.length > 0, todayStr, inactiveIds });
  const firstSteps = doStuff && !page && canBreakDown(item, canPropose);
  if (asks.length === 0 && !firstSteps && !handOff && !takeBack) return null;

  const run = (ask: ItemAsk) => () => {
    returnFocus();
    // Already on that page (its own ⋯): it answers where it is.
    if (page && pathname !== `/item/${item.id}`) router.push(`/item/${item.id}`);
    switch (ask.kind) {
      case 'compose':
        askAboutItem(item, { isMobile, page });
        return;
      case 'send':
        askAboutItem(item, { isMobile, page, text: ask.prompt!(item, ctx) });
        return;
      case 'breakdown':
        breakDownItem(item, { isMobile, page });
        return;
      case 'propose':
        proposeForItem(ask.prompt!(item, ctx), isMobile);
        return;
    }
  };
  const who = takeBack && 'assignee' in item && item.assignee ? assigneeLabel(item.assignee) : delegateName();

  return (
    <AiSubmenu testId="item-menu-ask">
      {asks.map((ask) => (
        <Row
          key={ask.id}
          icon={ASK_ICON[ask.id]}
          label={ask.label(item, ctx)}
          testId={`item-menu-ask-${ask.id}`}
          onSelect={run(ask)}
        />
      ))}
      {firstSteps && (
        <Row
          icon={<ListOrdered className="size-3.5" />}
          label="First steps"
          testId="item-menu-first-steps"
          onSelect={() => {
            returnFocus();
            openFirstSteps(item.id);
          }}
        />
      )}
      {!flat && (asks.length > 0 || firstSteps) && (handOff || takeBack) && <Separator />}
      {handOff &&
        targets.map((t) => (
          <Row
            key={t.assignee}
            icon={<Bot className="size-3.5" />}
            label={`Hand off to ${t.name}`}
            testId={targets.length === 1 ? 'item-menu-handoff' : `item-menu-handoff-${t.assignee}`}
            onSelect={() => {
              returnFocus();
              handOffItem(item, t.assignee);
            }}
          />
        ))}
      {takeBack && (
        <Row
          icon={<Undo2 className="size-3.5" />}
          label={`Take back from ${who}`}
          detail={agentStatusView(heldState(item), now)?.label}
          testId="item-menu-takeback"
          onSelect={() => {
            returnFocus();
            takeBackItem(item);
          }}
        />
      )}
    </AiSubmenu>
  );
}

/**
 * The "AI ▸" row and its submenu: an item's, a selection's and a container's
 * (container-context-menu.tsx), so all three read as one row.
 */
export function AiSubmenu({ testId, children }: { testId: string; children: ReactNode }) {
  const { Sub, SubTrigger, SubContent, Separator, flat } = useContext(MenuKitContext);
  if (flat)
    return (
      <>
        <Separator />
        <div role="group" aria-label="AI" data-testid={testId}>
          {children}
        </div>
      </>
    );
  return (
    <Sub>
      <SubTrigger className={cn(ROW, '[&>svg:last-child]:size-3.5')} data-testid={testId}>
        <span className="flex size-3.5 shrink-0 items-center justify-center">
          <AskMark className="size-3.5" />
        </span>
        <span className="flex-1 truncate">AI</span>
      </SubTrigger>
      {/* Sized to its rows, from the panel's width up: "Take back from OpenClaw"
          beside a status ("Couldn't finish") does not fit in 240px. */}
      <SubContent className={cn(PANEL, 'w-auto max-w-80 min-w-60')} data-testid={`${testId}-content`}>
        {children}
      </SubContent>
    </Sub>
  );
}

/* ── properties: the Edit menu's own lists ─────────────────────────────── */

/**
 * The rows that file the item into a container. They change rarely, so when
 * more than one applies they sit under one "Organize ▸" row instead of
 * lengthening the menu; a lone one stays a row of its own, since nesting it
 * would add a hop and save no line.
 */
const CONTAINER_PANES: ReadonlySet<PaneKey> = new Set(['project', 'routine', 'season', 'goal']);

type EditModel = ReturnType<typeof useEditModel>;

/**
 * What the Organize row previews, in the house "first +N" form: the first
 * container set and how many other kinds are, "Mixed" when the selection
 * disagrees on any of them, or "None".
 */
function organizeSummary(rows: EditModel['visibleRows']) {
  if (rows.some((r) => r.summary === MIXED)) return MIXED;
  return membershipSummary(rows.map((r) => r.summary).filter((s) => s !== NONE)) ?? NONE;
}

function EditSection({ edit }: { edit: EditModel }) {
  const [remindTime, setRemindTime] = useState('');
  if (edit.visibleRows.length === 0) return null;
  const containers = edit.visibleRows.filter((r) => CONTAINER_PANES.has(r.key));
  const grouped = containers.length > 1;
  const flat = grouped ? edit.visibleRows.filter((r) => !CONTAINER_PANES.has(r.key)) : edit.visibleRows;
  const ids = (list: readonly Item[]) => list.map((i) => i.id);
  const prefillRemind = () => {
    const shared = sharedSummary(edit.remindable, (i) => i.reminderTime || undefined);
    setRemindTime(shared && shared !== MIXED ? shared : '');
  };
  const pane = (r: EditModel['visibleRows'][number]) => (
    <ContextMenuSub key={r.key} onOpenChange={(o) => o && r.key === 'remind' && prefillRemind()}>
      <ContextMenuSubTrigger
        className={cn(ROW, '[&>svg:last-child]:size-3.5')}
        data-testid={`item-menu-edit-${r.key}`}
      >
        <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">{r.icon}</span>
        <span className="flex-1 truncate">
          {r.label} <EligibleCount n={r.eligible} of={edit.count} />
        </span>
        <RowSummary summary={r.summary} />
      </ContextMenuSubTrigger>
      <ContextMenuSubContent
        className={PANEL}
        onKeyDown={
          r.key === 'remind'
            ? (e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key !== 'ArrowDown' && e.key !== 'Home' && e.key !== 'Tab') return;
                e.preventDefault();
                e.currentTarget.querySelector<HTMLElement>('[data-testid="bulk-remind-time"]')?.focus();
              }
            : undefined
        }
      >
        {r.key === 'remind' ? (
          <RemindPane
            value={remindTime}
            undated={edit.undatedReminders}
            anySet={edit.remindable.some((i) => !!i.reminderTime)}
            onPick={(hhmm) => {
              setRemindTime(hhmm);
              edit.setItemsReminder(ids(edit.remindable), hhmm);
            }}
            onClear={() => edit.setItemsReminder(ids(edit.remindable), undefined)}
          />
        ) : (
          <div className="scrollbar-hide max-h-[min(20rem,60vh)] overflow-x-hidden overflow-y-auto">
            {edit.optionsFor(r.key).map((o: OptionSpec) => (
              <Fragment key={o.key}>
                {o.divider && <ContextMenuSeparator />}
                <ContextMenuItem
                  role={o.role}
                  aria-checked={optionChecked(o)}
                  data-testid={o.testId}
                  {...o.data}
                  className={cn(MENU_ROW, o.muted && 'text-muted-foreground')}
                  onSelect={(e) => {
                    if (o.keepOpen) e.preventDefault();
                    o.onSelect();
                  }}
                >
                  <OptionBody o={o} />
                </ContextMenuItem>
              </Fragment>
            ))}
          </div>
        )}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
  return (
    <>
      <ContextMenuSeparator />
      {flat.map(pane)}
      {grouped && (
        <ContextMenuSub>
          <ContextMenuSubTrigger
            className={cn(ROW, '[&>svg:last-child]:size-3.5')}
            data-testid="item-menu-edit-organize"
          >
            <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
              <FolderTree className="size-3.5" />
            </span>
            <span className="flex-1 truncate">Organize</span>
            <RowSummary summary={organizeSummary(containers)} />
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className={PANEL} data-testid="item-menu-organize-content">
            {containers.map(pane)}
          </ContextMenuSubContent>
        </ContextMenuSub>
      )}
    </>
  );
}

/* ── a multiselection: the ⌘K commands' batch versions ─────────────────── */

/**
 * The palette's item commands that take a selection, in menu order. Their
 * batches are one ⌘Z each and act on the day on screen, as the bulk bar does —
 * a selection can span a week's columns, so no one row's day is right for all.
 */
const BATCH: { id: string; icon: ReactNode; destructive?: boolean }[] = [
  { id: 'items.complete', icon: <Check className="size-3.5" /> },
  { id: 'items.skip', icon: <SkipForward className="size-3.5" /> },
  { id: 'items.snooze', icon: <Redo2 className="size-3.5" /> },
  { id: 'items.leaveProjectBlock', icon: <Unlink className="size-3.5" /> },
  { id: 'items.pause', icon: <Pause className="size-3.5" /> },
  { id: 'items.resume', icon: <Play className="size-3.5" /> },
  { id: 'items.resetStreak', icon: <Flame className="size-3.5" /> },
];

function entityArg(command: Command | undefined) {
  const arg = command?.argument;
  return arg?.kind === 'entity' && arg.runMany && arg.resolve ? arg : undefined;
}

function SelectionBody({ selected }: { selected: Item[] }) {
  const ctx = useCommandContext();
  const isMobile = useIsMobile();
  const { canChat } = useAICapabilities();
  const edit = useEditModel(selected);
  const ids = selected.map((i) => i.id);
  const byId = (id: string) => STATIC_COMMANDS.find((c) => c.id === id);

  const rows = BATCH.flatMap(({ id, icon }) => {
    const command = byId(id);
    const arg = entityArg(command);
    if (!command || !arg) return [];
    const n = arg.resolve!(ids, ctx).length;
    if (n === 0) return [];
    return [
      <ContextMenuItem
        key={id}
        className={ROW}
        data-testid={`item-menu-batch-${id.slice('items.'.length)}`}
        onSelect={() => arg.runMany!(ctx, ids)}
      >
        <span className="flex size-3.5 shrink-0 items-center justify-center">{icon}</span>
        <span className="flex-1 truncate">
          {command.label} <EligibleCount n={n} of={ids.length} />
        </span>
      </ContextMenuItem>,
    ];
  });
  const del = entityArg(byId('items.delete'));
  const askText = selectionAskText(selected, { canChat });

  return (
    <>
      <ContextMenuLabel className="text-muted-foreground px-2 py-1 text-2xs font-normal">
        {ids.length} items
      </ContextMenuLabel>
      {askText && (
        <AiSubmenu testId="item-menu-batch-ask">
          <Row
            icon={<MessageSquare className="size-3.5" />}
            label={SELECTION_ASK_LABEL}
            testId="item-menu-batch-ask-these"
            onSelect={() => {
              returnFocusToOpener();
              composeNew(askText, isMobile);
            }}
          />
        </AiSubmenu>
      )}
      {askText && rows.length > 0 && <ContextMenuSeparator />}
      {rows}
      <EditSection edit={edit} />
      {del && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            className={ROW}
            variant="destructive"
            data-testid="item-menu-batch-delete"
            onSelect={() => del.runMany!(ctx, ids)}
          >
            <span className="flex size-3.5 shrink-0 items-center justify-center">
              <Trash2 className="size-3.5" />
            </span>
            <span className="flex-1">Delete {ids.length} items…</span>
          </ContextMenuItem>
        </>
      )}
    </>
  );
}
