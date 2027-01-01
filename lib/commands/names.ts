import type { CommandRow } from './match';

/**
 * The typed name a command row leads with in "/" mode ("today" for /today).
 * The one being typed when the query is on its way to a second name ("/inb"
 * shows /inbox, not /braindump), else the first. Commands on user-named things
 * have none on purpose (registry.ts).
 */
export function rowName(
  row: Pick<CommandRow, 'command' | 'arg'>,
  query: string,
): string | undefined {
  const names = row.arg ? row.arg.aliases : row.command.aliases;
  const q = query.trim().toLowerCase();
  return (q && names?.find((name) => name.startsWith(q))) || names?.[0];
}

/** How much of `name` the query has typed so far; 0 when it was found another way. */
export function typedLength(name: string, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  if (name.startsWith(q)) return q.length;
  return q.startsWith(`${name} `) ? name.length : 0;
}

/**
 * The rows whose name is being typed, then the rest, each in its own order.
 * The matcher ranks a label that starts with the query above a name that does,
 * so "/to" filled the phone's eight rows with "Toggle …" and never showed
 * /today or /tomorrow.
 */
export function typedNamesFirst(rows: CommandRow[], query: string): CommandRow[] {
  const typed = (row: CommandRow) => typedLength(rowName(row, query) ?? '', query) > 0;
  return [...rows.filter(typed), ...rows.filter((row) => !typed(row))];
}

export interface TypedName {
  /** Where the slash stands in the raw field text. */
  start: number;
  /** One past the last letter of the name. */
  end: number;
  /** A whole name, not the beginning of one. */
  whole: boolean;
}

/**
 * The stretch of the field that is a command's name, slash included, or null
 * when what is typed leads to no name that can run ("/" alone, or a command
 * found by its words). `rows` are the matches for that same text, uncapped.
 */
export function typedCommandName(text: string, rows: CommandRow[]): TypedName | null {
  const start = text.search(/\S/);
  if (start < 0 || text[start] !== '/') return null;
  const after = text.slice(start + 1);
  const query = after.trim().toLowerCase();
  if (!query) return null;

  let best: { length: number; whole: boolean } | null = null;
  for (const row of rows) {
    if (row.disabled) continue;
    const names = (row.arg ? row.arg.aliases : row.command.aliases) ?? [];
    for (const name of names) {
      // A value may follow the name only where the row reads it as one.
      if (row.inlineArg === undefined && !name.startsWith(query)) continue;
      const length = typedLength(name, query);
      if (!length) continue;
      const whole = length === name.length;
      if (!best || (whole && !best.whole)) best = { length, whole };
    }
  }
  if (!best) return null;
  const nameAt = start + 1 + after.search(/\S/);
  return { start, end: nameAt + best.length, whole: best.whole };
}
