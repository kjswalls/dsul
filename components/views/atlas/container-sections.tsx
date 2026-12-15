'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AtlasRow } from '@/components/views/atlas/atlas-row';
import { atlasSheetSections, type AtlasCard, type AtlasMember } from '@/lib/atlas-model';
import { ATLAS_COPY } from '@/lib/atlas-copy';

/** How long a ticked row stays in its group before it moves. */
const TICK_HOLD_MS = 1500;
/** Done rows shown before "Show n more": a project keeps every one-off ever filed in it. */
const DONE_CAP = 20;

type Group = 'next' | 'later' | 'done' | 'milestones';

/** Organize's section for each card kind (lib/console-door.ts opens it). */
export const CONSOLE_SECTION: Record<AtlasCard['kind'], string> = {
  project: 'projects',
  routine: 'routines',
  season: 'seasons',
  goal: 'goals',
};

/**
 * A container's members in groups (Next up, Later, Milestones, Done), each row
 * Atlas's own AtlasRow, for the right rail's container panel
 * (components/ai/rail/container-rail.tsx). It was Atlas's focus sheet's body
 * until a card opened in the rail instead (Kirby, 2026-12-09).
 */
export function ContainerSections({
  card,
  todayStr,
  milestoneIds,
  hold,
}: {
  card: AtlasCard;
  todayStr: string;
  milestoneIds: ReadonlySet<string>;
  /** The caller's tick hold, when it needs the sections too; else this keeps one. */
  hold?: SheetHold;
}) {
  const [allDone, setAllDone] = useState(false);
  const own = useSheetHold();
  const held = hold ?? own;

  const sections = useMemo(() => held.apply(atlasSheetSections(card), card), [card, held]);
  const doneShown = allDone ? sections.done : sections.done.slice(0, DONE_CAP);
  const doneMore = sections.done.length - doneShown.length;

  // Every row here, in DOM order, subtasks under their parent, for Shift's range.
  const rowIds = useMemo(() => {
    const ids: string[] = [];
    const add = (m: AtlasMember) => {
      ids.push(m.item.id);
      for (const s of card.subtasks?.[m.item.id] ?? []) ids.push(s.item.id);
    };
    if (sections.next) add(sections.next);
    sections.later.forEach(add);
    sections.milestones.forEach(add);
    doneShown.forEach(add);
    return ids;
  }, [sections, doneShown, card.subtasks]);

  const next = sections.next;
  const rows = (list: readonly AtlasMember[], group: Group) =>
    list.map((m) => (
      <div key={m.item.id} className="flex flex-col">
        <AtlasRow
          member={m}
          cardKey={card.key}
          cardRowIds={rowIds}
          todayStr={todayStr}
          milestoneIds={milestoneIds}
          onTicked={(id) => held.hold(id, group, list.findIndex((x) => x.item.id === id))}
        />
        {(card.subtasks?.[m.item.id] ?? []).map((s) => (
          <div key={s.item.id} className="pl-6" data-atlas-subtask-of={m.item.id}>
            <AtlasRow
              member={s}
              cardKey={card.key}
              cardRowIds={rowIds}
              todayStr={todayStr}
              milestoneIds={milestoneIds}
            />
          </div>
        ))}
      </div>
    ));

  return (
    <>
      {/* No next step and nothing to say about it (an ended goal, a paused
          gate): no Next up at all; its members are in Later. */}
      {(next || card.allDone || card.members.length === 0) && (
        <SheetGroup title={ATLAS_COPY.nextUp} testId="atlas-sheet-next">
          {next ? (
            rows([next], 'next')
          ) : (
            <p className="px-[7px] py-1 text-xs text-muted-foreground">
              {card.allDone ? ATLAS_COPY.allDone : ATLAS_COPY.noMembers}
            </p>
          )}
        </SheetGroup>
      )}

      {sections.later.length > 0 && (
        <SheetGroup title={ATLAS_COPY.later} testId="atlas-sheet-later">
          {rows(sections.later, 'later')}
        </SheetGroup>
      )}

      {sections.milestones.length > 0 && (
        <SheetGroup title={ATLAS_COPY.milestonesHeading} testId="atlas-sheet-milestones">
          {rows(sections.milestones, 'milestones')}
        </SheetGroup>
      )}

      {sections.done.length > 0 && (
        <SheetGroup title={ATLAS_COPY.done} testId="atlas-sheet-done">
          {rows(doneShown, 'done')}
          {doneMore > 0 && (
            <button
              type="button"
              data-testid="atlas-sheet-more-done"
              onClick={() => setAllDone(true)}
              className="self-start rounded-md px-[7px] py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {ATLAS_COPY.showMoreDone(doneMore)}
            </button>
          )}
        </SheetGroup>
      )}

    </>
  );
}

export const SHEET_BUTTON =
  'inline-flex items-center gap-1.5 rounded-[9px] border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent';

function SheetGroup({ title, testId, children }: { title: string; testId: string; children: React.ReactNode }) {
  return (
    <section data-testid={testId} className="flex flex-col">
      <h3 className="mb-0.5 mt-1.5 text-(length:--text-xs) font-semibold uppercase tracking-[0.06em] text-muted-foreground">
        {title}
      </h3>
      <div className="-mx-[7px] flex flex-col">{children}</div>
    </section>
  );
}

/**
 * Holds a row ticked here in its group, at its place, for
 * TICK_HOLD_MS, so the row below never slides under a second click. The row
 * draws its new state from the card meanwhile.
 */
export type SheetHold = ReturnType<typeof useSheetHold>;

export function useSheetHold() {
  const [held, setHeld] = useState<{ id: string; group: Group; index: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  const hold = useCallback((id: string, group: Group, index: number) => {
    setHeld({ id, group, index: Math.max(0, index) });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHeld(null);
    }, TICK_HOLD_MS);
  }, []);
  const apply = useCallback(
    (s: ReturnType<typeof atlasSheetSections>, card: AtlasCard): ReturnType<typeof atlasSheetSections> => {
      if (!held) return s;
      const member = card.members.find((m) => m.item.id === held.id);
      if (!member) return s;
      const strip = (list: AtlasMember[]) => list.filter((m) => m.item.id !== held.id);
      const out = {
        next: s.next?.item.id === held.id ? null : s.next,
        later: strip(s.later),
        done: strip(s.done),
        milestones: strip(s.milestones),
      };
      if (held.group === 'next') {
        // The new next step waits at the head of Later until the hold ends.
        if (out.next) out.later = [out.next, ...out.later];
        out.next = member;
      } else {
        const list = out[held.group];
        out[held.group] = [...list.slice(0, held.index), member, ...list.slice(held.index)];
      }
      return out;
    },
    [held]
  );
  return useMemo(() => ({ hold, apply }), [hold, apply]);
}
