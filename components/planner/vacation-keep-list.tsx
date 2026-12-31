'use client';

import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';

import { Checkbox } from '@/components/ui/checkbox';
import type { AwayKeep } from '@/lib/away';
import { groupState, isKept, keepGroup, keepGroups, keepItem, type KeepGroup } from '@/lib/away-keep';
import type { Item, Routine } from '@/lib/planner-types';
import { cn } from '@/lib/utils';

/**
 * What a trip doesn't pause, open in the pass's stub (vacation-pass.tsx):
 * routines and projects, each folded over its habits, then the habits in
 * neither. A box ticks; the end of a routine's or project's row unfolds it.
 */
export function VacationKeepList({
  items,
  routines,
  keep,
  onKeep,
}: {
  items: readonly Item[];
  routines: readonly Routine[];
  keep: AwayKeep;
  onKeep: (keep: AwayKeep) => void;
}) {
  const { groups, loose } = useMemo(() => keepGroups(items, routines), [items, routines]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const unfold = (key: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const row = (item: Item, under?: KeepGroup) => (
    <KeepRow
      key={item.id}
      id={`keep-${under ? `${under.key}-` : ''}${item.id}`}
      label={item.title}
      checked={isKept(item, keep, routines)}
      onChange={(on) => onKeep(keepItem(keep, item.id, on, routines))}
    />
  );

  return (
    <div className="px-2 pb-3" data-testid="vacation-keep-picker">
      {/* Six and a half rows, seven and a half on a computer: a cut row says there is more. */}
      <div className="max-h-[260px] md:max-h-60 overflow-y-auto overscroll-contain">
        {groups.map((group) => {
          const { kept, state } = groupState(group, keep, routines);
          const kind = group.routine ? 'Routine' : 'Project';
          const isOpen = open.has(group.key);
          const hint = state === 'some' ? `${kept} of ${group.items.length}` : kind;
          return (
            <div key={group.key} data-testid={`keep-group-${group.key}`}>
              <KeepRow
                id={`keep-${group.key}`}
                label={group.name}
                checked={state === 'some' ? 'indeterminate' : state === 'on'}
                onChange={(on) => onKeep(keepGroup(keep, group, on, routines))}
                end={
                  group.items.length === 0 ? (
                    <span className="pr-7 text-xs text-muted-foreground">{hint}</span>
                  ) : (
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-label={`What’s in ${group.name}, ${hint}`}
                      onClick={() => unfold(group.key)}
                      className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-md pr-2 pl-4 text-xs text-muted-foreground tabular-nums md:min-h-8"
                    >
                      {hint}
                      <ChevronRight
                        aria-hidden
                        className={cn('size-3.5 shrink-0 transition-transform motion-reduce:transition-none', isOpen && 'rotate-90')}
                        strokeWidth={2}
                      />
                    </button>
                  )
                }
              />
              {isOpen && (
                <div role="group" aria-label={group.name} className="pl-6">
                  {group.items.map((i) => row(i, group))}
                </div>
              )}
            </div>
          );
        })}
        {loose.map((i) => row(i))}
        {groups.length === 0 && loose.length === 0 && (
          <p className="px-2 text-sm text-muted-foreground">No habits yet. Everything pauses.</p>
        )}
      </div>
      <p className="px-2 pt-2 text-xs text-muted-foreground">
        Everything else pauses, then comes back gently. Anything you add while you’re away doesn’t pause.
      </p>
    </div>
  );
}

function KeepRow({
  id,
  label,
  checked,
  onChange,
  end,
}: {
  id: string;
  label: string;
  checked: boolean | 'indeterminate';
  onChange: (on: boolean) => void;
  end?: React.ReactNode;
}) {
  return (
    <div className="hover-wash flex items-center rounded-md">
      <label htmlFor={id} className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 md:min-h-8">
        <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
        <span className="min-w-0 flex-1 truncate font-content text-sm text-foreground">{label}</span>
      </label>
      {end}
    </div>
  );
}
