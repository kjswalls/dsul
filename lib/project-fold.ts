import { sameContainerName } from '@/lib/container-registry';
import { MIN_FOLD } from '@/lib/routine-fold';
import { isRowCompletedOn, isRowSkippedOn, type CompletedAs, type SortableRow } from '@/lib/sort-rows';
import type { Project } from '@/lib/planner-types';

/**
 * Day × List's Projects section with each project's rows folded into one row
 * (Display › On the planner › Projects; Kirby, 2026-12-09), the way a routine
 * folds among the habits (lib/routine-fold.ts). A VIEW, never a write.
 *
 * A project folds only with at least {@link MIN_FOLD} rows on the day; one row
 * stays a row. Rows keep the order they arrive in (orderRows already ran). A
 * fold sits after the open loose rows and before the settled ones, and a fold
 * whose every row is settled sinks to the very end, as a finished row does.
 */
export type ProjectFoldEntry<T extends SortableRow> =
  | { kind: 'row'; row: T }
  /** `block`: the project's time block lands on this day (lib/day-items.ts). */
  | { kind: 'project'; project: Project; rows: T[]; block?: boolean };

export interface FoldProjectsOptions {
  /**
   * Projects whose time block lands on the day (`DayItems.recurringProjects`).
   * A block always folds, with any number of rows, none included: the block is
   * time set aside, and it shows where it is even before anything is in it
   * (Kirby's pick E4, 2026-12-11).
   */
  blocks?: readonly Project[];
  /** Fold every project with {@link MIN_FOLD} rows (Display › On the planner › Projects). Default true. */
  foldAll?: boolean;
}

export function foldProjects<T extends SortableRow>(
  rows: readonly T[],
  projects: readonly Project[],
  dateStr: string | null,
  completedAs: CompletedAs = (row, d) => isRowCompletedOn(row, d) || isRowSkippedOn(row, d),
  { blocks = [], foldAll = true }: FoldProjectsOptions = {},
): ProjectFoldEntry<T>[] {
  const projectOf = (row: T) => {
    const name = (row.item as { project?: string | null }).project;
    return name ? projects.find((p) => sameContainerName('project', p.name, name)) : undefined;
  };
  const members = new Map<string, T[]>();
  for (const row of rows) {
    const p = projectOf(row);
    if (p) members.set(p.id, [...(members.get(p.id) ?? []), row]);
  }
  const blockIds = new Set(blocks.map((b) => b.id));
  // An empty block has no rows to be found by: it folds all the same.
  for (const b of blocks) if (!members.has(b.id)) members.set(b.id, []);
  const folding = new Set(
    [...members]
      .filter(([id, list]) => blockIds.has(id) || (foldAll && list.length >= MIN_FOLD))
      .map(([id]) => id),
  );
  if (folding.size === 0) return rows.map((row) => ({ kind: 'row', row }));

  const openLoose: T[] = [];
  const settledLoose: T[] = [];
  for (const row of rows) {
    const p = projectOf(row);
    if (p && folding.has(p.id)) continue;
    (completedAs(row, dateStr) ? settledLoose : openLoose).push(row);
  }
  const openFolds: ProjectFoldEntry<T>[] = [];
  const settledFolds: ProjectFoldEntry<T>[] = [];
  // In the order the projects first appear among the rows; an empty block after them.
  for (const [id, list] of members) {
    if (!folding.has(id)) continue;
    const project = projects.find((p) => p.id === id) ?? blocks.find((b) => b.id === id)!;
    const block = blockIds.has(id);
    const entry: ProjectFoldEntry<T> = { kind: 'project', project, rows: list, ...(block && { block }) };
    // An empty block is open time, never a finished one.
    (list.length > 0 && list.every((r) => completedAs(r, dateStr)) ? settledFolds : openFolds).push(entry);
  }
  const asRows = (list: T[]): ProjectFoldEntry<T>[] => list.map((row) => ({ kind: 'row', row }));
  return [...asRows(openLoose), ...openFolds, ...asRows(settledLoose), ...settledFolds];
}

/**
 * Time blocks folded into a list that has already folded something else (a
 * week day's routines, lib/routine-fold.ts): the loose rows of a project whose
 * block lands on the day gather under its block, and an empty block is added.
 * Other entries keep their places; the block folds sit after the open loose
 * rows, as {@link foldProjects} puts them.
 */
export function foldBlocks<T extends SortableRow, E extends { kind: string }>(
  entries: readonly (E | { kind: 'row'; row: T })[],
  projects: readonly Project[],
  blocks: readonly Project[],
  dateStr: string | null,
  completedAs?: CompletedAs,
): (E | ProjectFoldEntry<T>)[] {
  if (blocks.length === 0) return [...entries];
  const isRow = (e: E | { kind: 'row'; row: T }): e is { kind: 'row'; row: T } => e.kind === 'row';
  const rows = entries.filter(isRow).map((e) => e.row);
  const others = entries.filter((e): e is E => !isRow(e));
  const folded = foldProjects(rows, projects, dateStr, completedAs, { blocks, foldAll: false });
  const lead = folded.findIndex((e) => e.kind !== 'row' || (completedAs ?? defaultSettled)(e.row, dateStr));
  const cut = lead === -1 ? folded.length : lead;
  return [...folded.slice(0, cut), ...others, ...folded.slice(cut)];
}

const defaultSettled: CompletedAs = (row, d) => isRowCompletedOn(row, d) || isRowSkippedOn(row, d);
