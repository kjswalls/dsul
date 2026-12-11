import type { Project, RepeatFrequency } from './planner-types';

/**
 * A project's repeating time block, in the two forms the panes need — one
 * predicate and one label, so the chip and the week row cannot disagree.
 *
 * `hasTimeBlock` is lib/day-items.ts's own rule: a block renders only when
 * startTime, timeBucket AND repeatFrequency all hold. A legacy row missing the
 * repeat draws nowhere, so it must not read "Every day" anywhere either.
 */
export function hasTimeBlock(p: Pick<Project, 'startTime' | 'timeBucket' | 'repeatFrequency'>): boolean {
  return !!p.startTime && !!p.timeBucket && !!p.repeatFrequency;
}

/** "18:30" → minutes after midnight. */
export function minutesOfClock(time: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/** Minutes after midnight → "6:30pm", wrapping past midnight. */
export function clockLabel(mins: number): string {
  const t = ((mins % 1440) + 1440) % 1440;
  const h = Math.floor(t / 60);
  const m = t % 60;
  return `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

/** "6pm–7pm" — the block's hours, the end wrapping past midnight ("11pm–1am"). */
export function blockWhen(p: Pick<Project, 'startTime' | 'duration'>): string {
  const start = minutesOfClock(p.startTime ?? '00:00');
  return `${clockLabel(start)}–${clockLabel(start + (p.duration ?? 60))}`;
}

/**
 * The repeats a block can take, in the time block editor's order and words.
 * `none` is absent on purpose: a block with no repeat renders on no day
 * (lib/day-items.ts sends it to its `default` arm, which reads `repeatDays`),
 * so offering it would be an option that silently means "off".
 */
export const PROJECT_REPEATS: readonly { value: RepeatFrequency; label: string }[] = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'weekends', label: 'Weekends' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'custom', label: 'Chosen days' },
];

/**
 * "Every day · 6pm–7pm": the block in one line, for the console chip, the
 * project page and the iPhone's project page alike, so none words it
 * differently (moved out of components/planner/organize/project-time-block.tsx;
 * pinned for the phone by tests/fixtures/organize/look.json `blocks`).
 * Undefined when there is no block, by {@link hasTimeBlock}: a row missing its
 * repeat draws on no day, so it must not read "Every day". A repeat outside the
 * list (legacy free text like "weekly") is shown as stored.
 */
export function timeBlockSummary(
  project: Pick<Project, 'startTime' | 'timeBucket' | 'repeatFrequency' | 'duration'>,
): string | undefined {
  if (!hasTimeBlock(project)) return undefined;
  const repeat = PROJECT_REPEATS.find((r) => r.value === project.repeatFrequency)?.label ?? project.repeatFrequency;
  return `${repeat} · ${blockWhen(project)}`;
}

/**
 * The project's tasks that could be pulled into its block on `dateStr` (the
 * "more Writing tasks" ghost rows, Kirby's pick T3, 2026-12-10): open,
 * one-off, of the project, not already in a block, and not already on that
 * day (those are rows of the day, folded under the block anyway). Undated
 * tasks qualify, and so do ones dated before the day; a task dated later
 * stays out until its own day comes.
 *
 * Dated ones first, oldest first (they have been waiting longest), then the
 * undated in their own order.
 */
export function blockCandidates<T extends BlockCandidate>(
  items: readonly T[],
  project: Pick<Project, 'name'>,
  dateStr: string,
  sameProject: (a: string, b: string) => boolean,
): T[] {
  return items
    .filter(
      (t) =>
        t.type !== 'habit' &&
        !!t.project &&
        sameProject(t.project, project.name) &&
        t.status === 'pending' &&
        !t.inProjectBlock &&
        (!t.repeatFrequency || t.repeatFrequency === 'none') &&
        (!t.startDate || t.startDate < dateStr),
    )
    .sort((a, b) => {
      if (!!a.startDate !== !!b.startDate) return a.startDate ? -1 : 1;
      if (a.startDate && b.startDate && a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1;
      return (a.order ?? 0) - (b.order ?? 0);
    });
}

export interface BlockCandidate {
  type: string;
  project?: string;
  status?: string;
  inProjectBlock?: boolean;
  repeatFrequency?: string;
  startDate?: string;
  order?: number;
  duration?: number;
}

/**
 * Minutes still free in a block: its length less what its open tasks on the
 * day add up to (a task with no length counts the registry's default, passed
 * in). Never below zero.
 */
export function blockRoom(
  block: Pick<Project, 'duration'>,
  taskMinutes: readonly number[],
): number {
  return Math.max(0, (block.duration ?? 60) - taskMinutes.reduce((a, b) => a + b, 0));
}

/**
 * The two ghost rows under a block: those that fit the room left first (in
 * candidate order), then the rest. The picker lists every candidate.
 */
export function pickGhosts<T extends { duration?: number }>(
  candidates: readonly T[],
  room: number,
  defaultMinutes: number,
  n = 2,
): T[] {
  const len = (t: T) => t.duration ?? defaultMinutes;
  return [...candidates.filter((t) => len(t) <= room), ...candidates.filter((t) => len(t) > room)].slice(0, n);
}
