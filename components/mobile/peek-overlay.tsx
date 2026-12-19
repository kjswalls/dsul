'use client';

import { useEffect, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ArrowRight, Ban, CalendarDays, Check, Clock, Inbox, MoreHorizontal, Pause, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import { ItemTick } from '@/components/primitives/item-check';
import { ProgressBox } from '@/components/planner/routine-fold';
import { formatDuration } from '@/components/primitives/pills';
import { usePeekStore, usePickDayStore, type PeekTarget } from '@/lib/peek-store';
import { usePlannerStore } from '@/lib/planner-store';
import { ITEM_VERBS, isDoneOn } from '@/lib/item-verbs';
import { canBraindump, canPickDay, canTomorrow, moveWords, phoneVerbContext, runPhoneMove } from '@/lib/phone-moves';
import { getItemTypeConfig, itemTypeName } from '@/lib/item-registry';
import { openEditFor } from '@/lib/ui-store';
import { openContainer } from '@/lib/open-container';
import { setGateOn } from '@/lib/gate-toggle';
import { routineStandingOn } from '@/lib/active';
import { accentColorForName } from '@/lib/accent-colors';
import { formatClock } from '@/lib/time-text';
import { formatTargetDay } from '@/lib/row-moves';
import { addDaysStr } from '@/lib/container-schedule';
import { foldProgress } from '@/lib/routine-fold';
import { toDateStr } from '@/lib/recurrence';
import type { HabitItem, Item, Routine, Task } from '@/lib/planner-types';
import { cn } from '@/lib/utils';

/**
 * The peek (mobile overhaul phase 3, mock #d-r19): a still long-hold on a row
 * blurs the day and raises a preview card with a short menu under it. Tap the
 * card to open what it shows (the phone's item drawer or container sheet for
 * now; phase 4 makes them pages); tap anywhere else, or Escape, to close.
 *
 * Item: Open, Tomorrow, Back to Braindump, Pick a day, More (a day row's old
 * action sheet), Delete (a habit, which can't be carried, gets Skip today in
 * Tomorrow's place). Routine fold: Open,
 * Tick <next habit>, Skip today, Pause routine. Each row is offered only where
 * its item verb is (lib/item-verbs.ts, through lib/phone-moves.ts), and each
 * write re-reads the item from the store.
 *
 * Rows carry `data-peek-action`, so the finger that opened the peek can be
 * lifted straight onto one (hooks/use-peek-hold.ts).
 *
 * The blur is a backdrop filter on this layer, never an opacity on the day, so
 * the lime under it is never faded through a parent (it is blurred while the
 * peek is up, which is transient, like the hold that opened it).
 */
export function PeekOverlay() {
  const target = usePeekStore((s) => s.target);
  const close = usePeekStore((s) => s.close);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, close]);

  if (!target) return null;

  return (
    <div
      data-testid="peek-overlay"
      data-peek-kind={target.kind}
      className="m-pin absolute inset-0 z-[45]"
    >
      {/* The blurred day: tapping it closes the peek. */}
      <button
        type="button"
        aria-label="Close preview"
        data-testid="peek-backdrop"
        onClick={close}
        // The fade is the backdrop's own, never the layer's: the card's ticked
        // boxes are lime, and lime is never faded through a parent. No pan on
        // it: where Today scrolls the page, that would move the page beneath.
        className="absolute inset-0 touch-none bg-[color-mix(in_oklab,var(--background)_30%,transparent)] backdrop-blur-[14px] animate-in fade-in-0 duration-150 motion-reduce:animate-none"
      />
      <div className="pointer-events-none absolute inset-x-[22px] top-[calc(var(--m-keys-top,54px)+12px)] flex flex-col gap-3">
        {target.kind === 'item' ? <ItemPeek target={target} /> : <RoutinePeek target={target} />}
      </div>
    </div>
  );
}

/* ── shared parts ─────────────────────────────────────────────────────── */

function closePeek() {
  usePeekStore.getState().close();
}

/** The card: tapping it opens what it shows. */
function Card({ onOpen, label, children }: { onOpen: () => void; label: string; children: ReactNode }) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={label}
      data-testid="peek-card"
      onClick={() => {
        closePeek();
        onOpen();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          closePeek();
          onOpen();
        }
      }}
      className="pointer-events-auto rounded-[18px] bg-[var(--paper-3,var(--card))] px-5 pt-3.5 pb-2.5 text-left shadow-[0_0_0_0.5px_var(--border),0_18px_44px_rgb(0_0_0/18%)] animate-in zoom-in-95 duration-150 motion-reduce:animate-none dark:shadow-[0_0_0_0.5px_var(--border),0_18px_44px_rgb(0_0_0/50%)]"
    >
      {children}
    </div>
  );
}

function Chip({ color, children }: { color?: string; children: ReactNode }) {
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-[7px] bg-muted px-2 text-[12.5px] font-medium text-muted-foreground">
      {color && <i aria-hidden className="size-[9px] rounded-[3px]" style={{ background: color }} />}
      {children}
    </span>
  );
}

/** A read-only box, drawn as the row's checkbox (item-check.tsx). */
function Box({ done }: { done: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'relative flex size-[18px] flex-shrink-0 overflow-hidden rounded-[5px] inset-ring',
        done ? 'inset-ring-check-fill bg-check-fill shadow-[var(--check-shadow)]' : 'inset-ring-muted-foreground/45 bg-surface-3'
      )}
    >
      {done && <ItemTick />}
    </span>
  );
}

interface MenuRow {
  id: string;
  label: string;
  icon: ReactNode;
  run: () => void;
  destructive?: boolean;
}

function Menu({ rows }: { rows: MenuRow[] }) {
  return (
    <div
      role="menu"
      data-testid="peek-menu"
      className="pointer-events-auto w-[250px] overflow-hidden rounded-[14px] bg-[color-mix(in_oklab,var(--paper-3,var(--card))_88%,transparent)] shadow-[0_0_0_0.5px_var(--border),0_12px_30px_rgb(0_0_0/14%)] backdrop-blur-[16px] animate-in fade-in-0 slide-in-from-top-1 duration-150 motion-reduce:animate-none"
    >
      {rows.map((r, i) => (
        <button
          key={r.id}
          type="button"
          role="menuitem"
          data-peek-action={r.id}
          data-testid={`peek-${r.id}`}
          onClick={() => {
            closePeek();
            r.run();
          }}
          className={cn(
            'flex h-11 w-full items-center justify-between px-4 text-[15.5px]',
            i > 0 && 'border-t-[0.5px] border-border',
            r.destructive ? 'text-destructive' : 'text-foreground'
          )}
        >
          {r.label}
          <span className={cn('flex size-[18px] items-center justify-center', r.destructive ? 'text-destructive' : 'text-muted-foreground')}>
            {r.icon}
          </span>
        </button>
      ))}
    </div>
  );
}

const ICON = 'size-[17px]';

/* ── item ─────────────────────────────────────────────────────────────── */

function ItemPeek({ target }: { target: Extract<PeekTarget, { kind: 'item' }> }) {
  const { items, projects, timeFormat, userTimezone } = usePlannerStore(
    useShallow((s) => ({ items: s.items, projects: s.projects, timeFormat: s.timeFormat, userTimezone: s.userTimezone }))
  );
  const item = items.find((i) => i.id === target.id);
  // Gone under the peek (deleted elsewhere, a catch-up): nothing to show.
  useEffect(() => {
    if (!item) closePeek();
  }, [item]);
  if (!item) return null;

  const ctx = phoneVerbContext(item, target.dateStr);
  const typeName = itemTypeName(item);
  const config = getItemTypeConfig(typeName);
  const itemType = item.type === 'habit' ? 'habit' : 'task';
  const done = isDoneOn(item, ctx.dateStr);
  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = toDateStr(new Date(), tz);

  const task = item.type !== 'habit' ? (item as Task) : null;
  const startDate = task?.startDate;
  const dayChip = startDate
    ? startDate === today
      ? 'Today'
      : startDate === addDaysStr(today, 1)
        ? 'Tomorrow'
        : formatTargetDay(startDate)
    : null;
  const time = item.startTime ? formatClock(item.startTime, timeFormat) : null;
  const duration = item.duration ? formatDuration(item.duration) : null;
  const projectName = (item as { project?: string }).project;
  const project = projectName ? projects.find((p) => p.name.toLowerCase() === projectName.toLowerCase()) : undefined;
  const subtasks = items.filter((i) => (i as { parentItemId?: string }).parentItemId === item.id);
  const subDone = subtasks.filter((s) => isDoneOn(s, ctx.dateStr)).length;

  const open = () => openEditFor(item as Task | HabitItem, itemType);

  // Re-read at click time: the peek may have been open a while.
  const fresh = (): Item | undefined => usePlannerStore.getState().items.find((i) => i.id === target.id);
  const words = moveWords(item, ctx);
  const rows: MenuRow[] = [{ id: 'open', label: 'Open', icon: <SquareArrowOutUpRight className={ICON} />, run: open }];
  if (canTomorrow(item, ctx)) {
    rows.push({
      id: 'tomorrow',
      label: words.tomorrow,
      icon: <ArrowRight className={ICON} />,
      // Re-gated in the write, which leaves the Undo line above bar D.
      run: () => runPhoneMove('tomorrow', target.id, target.dateStr),
    });
  } else if (ITEM_VERBS.skip.eligible(item, ctx)) {
    rows.push({
      id: 'skip',
      label: words.skip,
      icon: <Ban className={ICON} />,
      run: () => runPhoneMove('skip', target.id, target.dateStr),
    });
  }
  if (canBraindump(item, ctx)) {
    rows.push({
      id: 'braindump',
      label: 'Back to Braindump',
      icon: <Inbox className={ICON} />,
      run: () => runPhoneMove('braindump', target.id, target.dateStr),
    });
  }
  if (canPickDay(item, ctx)) {
    rows.push({
      id: 'pick',
      label: 'Pick a day',
      icon: <CalendarDays className={ICON} />,
      run: () => usePickDayStore.getState().open(item.id, target.dateStr),
    });
  }
  // The rest of what the row's old ⋯ sheet held (its part of the day, Select,
  // Pause, Move up and down): the phone's day rows carry no ⋯ key (C1 Quiet
  // rows, 2026-12-15), so the peek is their way to it.
  const more = target.more;
  if (more) {
    rows.push({ id: 'more', label: 'More', icon: <MoreHorizontal className={ICON} />, run: more });
  }
  rows.push({
    id: 'delete',
    label: 'Delete',
    icon: <Trash2 className={ICON} />,
    destructive: true,
    run: () => {
      const it = fresh();
      if (it) ITEM_VERBS.delete.run(it, phoneVerbContext(it, target.dateStr));
    },
  });

  return (
    <>
      <Card onOpen={open} label={`Open ${item.title}`}>
        <Chip color={project?.color ?? undefined}>{config.label}</Chip>
        <div className="mt-2.5 flex items-start gap-3">
          <span className="mt-[5px]">
            <Box done={done} />
          </span>
          <b className={cn('font-serif text-[21px] font-medium leading-snug', done && 'text-muted-foreground line-through')}>
            {item.title}
          </b>
        </div>
        {(dayChip || time || projectName) && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {dayChip && (
              <Chip>
                <CalendarDays className="size-3" /> {dayChip}
              </Chip>
            )}
            {time && (
              <Chip>
                <Clock className="size-3" /> <span className="font-num">{time}</span>
                {duration && <span> · {duration}</span>}
              </Chip>
            )}
            {projectName && <Chip color={project?.color ?? accentColorForName(projectName)}>{project?.name ?? projectName}</Chip>}
          </div>
        )}
        {subtasks.length > 0 && (
          <div className="mt-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
              Subtasks <small className="ml-1 font-normal normal-case tracking-normal">{subDone} of {subtasks.length}</small>
            </div>
            {subtasks.slice(0, 4).map((s) => {
              const sDone = isDoneOn(s, ctx.dateStr);
              return (
                <div key={s.id} className="flex h-10 items-center gap-3 text-(length:--text-sm)">
                  <Box done={sDone} />
                  <span className={cn('truncate', sDone && 'text-muted-foreground line-through')}>{s.title}</span>
                </div>
              );
            })}
          </div>
        )}
      </Card>
      <Menu rows={rows} />
    </>
  );
}

/* ── routine fold ─────────────────────────────────────────────────────── */

function RoutinePeek({ target }: { target: Extract<PeekTarget, { kind: 'routine' }> }) {
  const { routines, seasons, items, timeFormat, userTimezone } = usePlannerStore(
    useShallow((s) => ({ routines: s.routines, seasons: s.seasons, items: s.items, timeFormat: s.timeFormat, userTimezone: s.userTimezone }))
  );
  const routine: Routine | undefined = routines.find((r) => r.id === target.id);
  useEffect(() => {
    if (!routine) closePeek();
  }, [routine]);
  if (!routine) return null;

  const tz = userTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = toDateStr(new Date(), tz);
  const byId = new Map(items.map((i) => [i.id, i]));
  const rows = target.memberIds.flatMap((id) => {
    const it = byId.get(id);
    return it ? [{ itemType: it.type === 'habit' ? ('habit' as const) : ('task' as const), item: it as Task | HabitItem }] : [];
  });
  const progress = foldProgress(rows, target.dateStr);
  const next = progress.next?.item as Item | undefined;
  const color = routine.color ?? accentColorForName(routine.name);
  const usual = routine.usualTime ? formatClock(routine.usualTime, timeFormat) : null;
  const on = routineStandingOn(routine, seasons, today, tz).localOn;

  const open = () => openContainer({ kind: 'routine', id: routine.id });
  const freshItem = (id: string) => usePlannerStore.getState().items.find((i) => i.id === id);

  const menu: MenuRow[] = [{ id: 'open', label: 'Open', icon: <SquareArrowOutUpRight className={ICON} />, run: open }];
  if (next && ITEM_VERBS.tick.eligible(next, phoneVerbContext(next, target.dateStr))) {
    menu.push({
      id: 'tick',
      label: `Tick ${next.title}`,
      icon: <Check className={ICON} />,
      run: () => {
        const it = freshItem(next.id);
        if (!it) return;
        const c = phoneVerbContext(it, target.dateStr);
        if (ITEM_VERBS.tick.eligible(it, c) && !isDoneOn(it, c.dateStr)) ITEM_VERBS.tick.run(it, c);
      },
    });
  }
  // Skip today: every member still open today that can take a skip.
  const skippable = rows.filter((r) => ITEM_VERBS.skip.eligible(r.item as Item, phoneVerbContext(r.item as Item, target.dateStr)));
  if (skippable.length > 0) {
    menu.push({
      id: 'skip',
      label: 'Skip today',
      icon: <Ban className={ICON} />,
      run: () => {
        for (const r of skippable) {
          const it = freshItem(r.item.id);
          if (!it) continue;
          const c = phoneVerbContext(it, target.dateStr);
          if (ITEM_VERBS.skip.eligible(it, c)) ITEM_VERBS.skip.run(it, c);
        }
      },
    });
  }
  if (on) {
    menu.push({
      id: 'pause',
      label: 'Pause routine',
      icon: <Pause className={ICON} />,
      run: () => setGateOn('routine', routine.id, false),
    });
  }

  return (
    <>
      <Card onOpen={open} label={`Open ${routine.name}`}>
        <Chip color={color}>Routine</Chip>
        <div className="mt-2.5 flex items-center gap-3">
          <ProgressBox done={progress.done + progress.skipped} total={progress.total} finished={progress.finished} />
          <b className="font-serif text-[21px] font-medium leading-snug">{routine.name}</b>
        </div>
        {usual && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <Chip>
              Usually at <span className="font-num">{usual}</span>
            </Chip>
          </div>
        )}
        <div className="mt-2.5">
          {rows.slice(0, 6).map((r) => {
            const d = isDoneOn(r.item as Item, target.dateStr);
            return (
              <div key={r.item.id} className="flex h-10 items-center gap-3 text-(length:--text-sm)">
                <Box done={d} />
                <span className={cn('min-w-0 flex-1 truncate', d && 'text-muted-foreground line-through')}>{r.item.title}</span>
                {next?.id === r.item.id && <em className="text-[12.5px] not-italic text-muted-foreground">next</em>}
              </div>
            );
          })}
        </div>
      </Card>
      <Menu rows={menu} />
    </>
  );
}
