import { sameContainerName } from "@/lib/container-registry";
import { MIN_FOLD } from "@/lib/routine-fold";
import {
  isRowCompletedOn,
  isRowSkippedOn,
  type CompletedAs,
  type SortableRow,
} from "@/lib/sort-rows";
import type { Project } from "@/lib/planner-types";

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
  | { kind: "row"; row: T }
  | { kind: "project"; project: Project; rows: T[] };

export function foldProjects<T extends SortableRow>(
  rows: readonly T[],
  projects: readonly Project[],
  dateStr: string | null,
  completedAs: CompletedAs = (row, d) =>
    isRowCompletedOn(row, d) || isRowSkippedOn(row, d),
): ProjectFoldEntry<T>[] {
  const projectOf = (row: T) => {
    const name = (row.item as { project?: string | null }).project;
    return name
      ? projects.find((p) => sameContainerName("project", p.name, name))
      : undefined;
  };
  const members = new Map<string, T[]>();
  for (const row of rows) {
    const p = projectOf(row);
    if (p) members.set(p.id, [...(members.get(p.id) ?? []), row]);
  }
  const folding = new Set(
    [...members]
      .filter(([, list]) => list.length >= MIN_FOLD)
      .map(([id]) => id),
  );
  if (folding.size === 0) return rows.map((row) => ({ kind: "row", row }));

  const openLoose: T[] = [];
  const settledLoose: T[] = [];
  for (const row of rows) {
    const p = projectOf(row);
    if (p && folding.has(p.id)) continue;
    (completedAs(row, dateStr) ? settledLoose : openLoose).push(row);
  }
  const openFolds: ProjectFoldEntry<T>[] = [];
  const settledFolds: ProjectFoldEntry<T>[] = [];
  // In the order the projects first appear among the rows.
  for (const [id, list] of members) {
    if (!folding.has(id)) continue;
    const project = projects.find((p) => p.id === id)!;
    const entry: ProjectFoldEntry<T> = { kind: "project", project, rows: list };
    (list.every((r) => completedAs(r, dateStr))
      ? settledFolds
      : openFolds
    ).push(entry);
  }
  const asRows = (list: T[]): ProjectFoldEntry<T>[] =>
    list.map((row) => ({ kind: "row", row }));
  return [
    ...asRows(openLoose),
    ...openFolds,
    ...asRows(settledLoose),
    ...settledFolds,
  ];
}
