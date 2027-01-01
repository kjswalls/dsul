/**
 * unsaved-clash: whose value stands when something waiting to be saved here was
 * also changed on another device meanwhile (memory/plans/offline.md, step 1c).
 *
 * Asked once per item, right before what waits for it is sent, with the row as
 * the server has it now. A part is in question only when the server holds a
 * value this browser has never known it to hold (`UnsavedEntry.known`):
 *
 *  - Days merge. A day ticked on either device is ticked; a count takes the
 *    higher of the two.
 *  - Notes keep both.
 *  - Anything else: ours, when it was made after the row last changed. That is
 *    the only time "newest" can be told, since the server dates a row and not
 *    its fields. Otherwise theirs, and the person is offered their own back.
 *
 * What was put back to how it was before (no change of ours after all) never
 * wins over a change of theirs. Pure: nothing here reads a store or the network.
 */
import { PLACE_FIELDS, type IntentWhat } from './preview-intents';
import type { Item } from './planner-types';
import type { UnsavedEntry } from './unsaved';

/** The device's clock and the server's can differ by this much before "after" means nothing. */
export const CLOCK_MARGIN_MS = 10_000;

/**
 * Fields that only make sense together: one of them changed elsewhere puts the
 * others in question, or a new time would land on the day another device moved
 * the item to. A length stands on its own.
 */
const GROUPS: readonly (readonly string[])[] = [
  PLACE_FIELDS.filter((k) => k !== 'duration'),
  ['project', 'projectId'],
  ['repeatFrequency', 'repeatDays', 'repeatMonthDay'],
  ['pausedAt', 'pausedUntil'],
  ['reminderTime', 'reminderAnchor'],
  ['assignee', 'aiStatus', 'aiResult', 'aiMode'],
];
/** Where theirs stands and nothing is said: not something the person would call their change. */
const QUIET: ReadonlySet<string> = new Set(['order', 'assignee', 'aiStatus', 'aiResult', 'aiMode']);
/** Bookkeeping that follows from something else, and is sent as it is. */
const NEVER_JUDGED: ReadonlySet<string> = new Set([
  'completedDates', 'skippedDates', 'movedDates', 'streak', 'currentDayCount', 'aiStatusAt', 'previousStartTime', 'previousStartDate',
]);

export const groupOf = (field: string): readonly string[] => GROUPS.find((g) => g.includes(field)) ?? [field];

/** The parts to be judged with `part`, itself included. */
export function kinOf(part: string): string[] {
  if (part.startsWith('field:')) return groupOf(part.slice('field:'.length)).map((k) => `field:${k}`);
  const day = /^(?:completed|skipped):(.+)$/.exec(part)?.[1];
  return day ? [`completed:${day}`, `skipped:${day}`] : [part];
}

/** What a row says for one part. The whole row for a type switch, which carries all of it. */
export function valueOf(row: Item, part: string): unknown {
  const fields = row as Item & Record<string, unknown>;
  if (part.startsWith('field:')) return fields[part.slice('field:'.length)] ?? null;
  if (part === 'type') return row;
  const at = part.indexOf(':');
  if (at < 0) return null;
  if (part.startsWith('moved:')) return (fields.movedDates as Record<string, string> | undefined)?.[part.slice(at + 1)] ?? null;
  const list = fields[part.startsWith('completed:') ? 'completedDates' : 'skippedDates'];
  return Array.isArray(list) && list.includes(part.slice(at + 1));
}

const MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/;

/**
 * One value read one way, whoever wrote it down: keys in order, a moment by the
 * moment (the server says +00:00 where we say Z), and every way of saying
 * "nothing here" the same.
 */
function said(v: unknown): string {
  if (v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && v.length === 0)) return 'null';
  if (typeof v === 'string' && MOMENT.test(v)) return new Date(v).toISOString();
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );
}
export const same = (a: unknown, b: unknown): boolean => said(a) === said(b);

export interface Lost {
  /** Ours, with what it was judged together with as that stood here: a time comes back with its day. */
  fields: Record<string, unknown>;
  what: IntentWhat;
}

export interface Verdict {
  /** Parts of ours not to send. */
  drop: string[];
  /** Values to send in place of, or beside, ours. */
  fields: Record<string, unknown>;
  days: Record<string, boolean>;
  /** Ours that gave way and that the person should hear of. Null when there are none. */
  lost: Lost | null;
  /** Whether any of it differs from simply sending what waits. */
  clash: boolean;
}

export function judge(entry: UnsavedEntry, theirs: Item, updatedAt: number | null): Verdict {
  const out: Verdict = { drop: [], fields: {}, days: {}, lost: null, clash: false };
  const known = entry.known ?? {};
  const base = (part: string) => known[part]?.[0];
  const news = (part: string) => !!known[part] && !known[part].some((v) => same(v, valueOf(theirs, part)));
  const newer = (parts: readonly string[]) =>
    updatedAt !== null && Math.max(...parts.map((p) => entry.at[p] ?? 0)) > updatedAt + CLOCK_MARGIN_MS;

  const lostDays = judgeDays(entry, theirs, out, { base, news, newer });

  // A moved occurrence sits on one day, so the two cannot be merged: theirs
  // stands unless ours was made after it, and as with a day, nothing is said. One
  // done or skipped there meanwhile has nothing left to move, and a day another
  // occurrence was moved to there is taken.
  for (const [day, to] of Object.entries(entry.moves ?? {})) {
    const part = `moved:${day}`;
    const stands = (valueOf(theirs, part) as string | null) ?? day;
    const settled = [`completed:${stands}`, `skipped:${stands}`].some((d) => valueOf(theirs, d) && !(d in entry.dates));
    const taken =
      to !== null &&
      Object.entries({ ...theirs.movedDates, ...entry.moves }).some(([from, at]) => from !== day && at === to);
    if ((settled || taken) && !same(valueOf(theirs, part), to)) out.drop.push(part);
    else if (news(part) && !same(valueOf(theirs, part), to) && !(newer([part]) && !same(base(part), to))) out.drop.push(part);
  }

  const counts = entry.fields.dailyCounts;
  if (counts && news('field:dailyCounts')) {
    out.fields.dailyCounts = mergeCounts(
      base('field:dailyCounts'),
      counts,
      valueOf(theirs, 'field:dailyCounts'),
      newer(['field:dailyCounts']),
      lostDays,
    );
  }

  const seen = new Set<string>(['dailyCounts']);
  const kinds: IntentWhat[] = [];
  const lostFields: Record<string, unknown> = {};
  for (const field of Object.keys(entry.fields)) {
    if (seen.has(field) || NEVER_JUDGED.has(field)) continue;
    // A habit's own status is only what the last tick on any day left behind.
    if (field === 'status' && entry.type === 'habit') {
      if (lostDays.size > 0) out.drop.push('field:status', 'field:currentDayCount');
      continue;
    }
    const group = groupOf(field);
    for (const k of group) seen.add(k);
    const parts = group.map((k) => `field:${k}`);
    const mine = group.filter((k) => k in entry.fields);
    const oursAt = (part: string) => {
      const k = part.slice('field:'.length);
      return k in entry.fields ? entry.fields[k] : base(part);
    };
    const contested = parts.filter((p) => news(p) && !same(valueOf(theirs, p), oursAt(p)) && !renamedOnly(p, known, theirs));
    if (contested.length === 0) continue;
    const mineParts = mine.map((k) => `field:${k}`);
    if (mineParts.every((p) => known[p] && same(base(p), oursAt(p)))) {
      out.drop.push(...mineParts);
      continue;
    }
    if (field === 'notes') {
      out.fields.notes = mergeNotes(text(base('field:notes')), text(entry.fields.notes), text(valueOf(theirs, 'field:notes')));
      continue;
    }
    if (newer(mineParts)) {
      // The place as it stood here, not our half of it on theirs.
      for (const p of contested) {
        const k = p.slice('field:'.length);
        if (!(k in entry.fields)) out.fields[k] = base(p);
      }
      continue;
    }
    out.drop.push(...mineParts);
    if (mine.every((k) => QUIET.has(k))) continue;
    for (const p of parts) if (known[p]) lostFields[p.slice('field:'.length)] = oursAt(p) ?? undefined;
    kinds.push(whatOf(field, entry.fields[field]));
  }
  if (kinds.length > 0) out.lost = { fields: lostFields, what: kinds.length === 1 ? kinds[0] : 'change' };
  out.clash = out.drop.length > 0 || Object.keys(out.fields).length > 0 || Object.keys(out.days).length > 0;
  return out;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

function whatOf(field: string, value: unknown): IntentWhat {
  if (field === 'title') return 'rename';
  if (field === 'duration') return 'resize';
  if (field === 'status') return value === 'completed' ? 'tick' : 'untick';
  return (PLACE_FIELDS as readonly string[]).includes(field) ? 'move' : 'change';
}

/** The project an item is in was renamed elsewhere; the item was not refiled. */
function renamedOnly(part: string, known: Record<string, unknown[]>, theirs: Item): boolean {
  if (part !== 'field:project') return false;
  const id = valueOf(theirs, 'field:projectId');
  return !!id && !!known['field:projectId']?.some((v) => v === id);
}

interface Asked {
  base: (part: string) => unknown;
  news: (part: string) => boolean;
  newer: (parts: readonly string[]) => boolean;
}

/**
 * Each day as one thing: done, skipped or neither. Done beats skipped, either
 * beats neither, and only a provably later change of ours goes against that.
 * Returns the days where ours gave way.
 */
function judgeDays(entry: UnsavedEntry, theirs: Item, out: Verdict, { base, news, newer }: Asked): Set<string> {
  const lost = new Set<string>();
  for (const day of new Set(Object.keys(entry.dates).map((k) => k.slice(k.indexOf(':') + 1)))) {
    const [c, s] = kinOf(`completed:${day}`);
    if (!news(c) && !news(s)) continue;
    const ours = { c: entry.dates[c]?.on ?? base(c) === true, s: entry.dates[s]?.on ?? base(s) === true };
    const their = { c: valueOf(theirs, c) === true, s: valueOf(theirs, s) === true };
    if (ours.c === their.c && ours.s === their.s) continue;
    const mine = [c, s].filter((p) => p in entry.dates);
    const changed = ours.c !== (base(c) === true) || ours.s !== (base(s) === true);
    const wins = changed && (newer(mine) || (ours.c && !their.c) || (!their.c && !their.s));
    if (wins) Object.assign(out.days, { [c]: ours.c, [s]: ours.s });
    else {
      out.drop.push(...mine);
      lost.add(day);
    }
  }
  return lost;
}

function mergeCounts(was: unknown, ours: unknown, theirs: unknown, newer: boolean, lostDays: ReadonlySet<string>) {
  const [b, o, t] = [was, ours, theirs].map((v) => (v ?? {}) as Record<string, number>);
  const out: Record<string, number> = { ...t };
  for (const day of Object.keys(o)) {
    if (lostDays.has(day) || o[day] === b[day]) continue;
    out[day] = newer || t[day] === undefined || t[day] === b[day] ? o[day] : Math.max(o[day], t[day]);
  }
  return out;
}

/**
 * Both sets of words. Changes to different places in the notes are both made;
 * where they touch, theirs come first and ours follow whole.
 */
export function mergeNotes(base: string, ours: string, theirs: string): string {
  if (ours === theirs || theirs === base) return ours;
  if (ours === base) return theirs;
  const lines = (s: string) => (s ? s.split('\n') : []);
  const was = lines(base);
  const a = changeOf(was, lines(ours));
  const b = changeOf(was, lines(theirs));
  const adds = (c: typeof a) => c.from === c.to;
  if (adds(a) && adds(b) && a.from === b.from) {
    // Two additions in one place are both kept, theirs first, unless one has the other in it.
    if (theirs.includes(ours)) return theirs;
    if (ours.includes(theirs)) return ours;
  }
  const [first, second] = a.from < b.from || (a.from === b.from && adds(a) && !adds(b)) ? [a, b] : [b, a];
  if (first.to < second.from || (first.to === second.from && (first.from === first.to || second.from === second.to))) {
    return [
      ...was.slice(0, first.from), ...first.put,
      ...was.slice(first.to, second.from), ...second.put,
      ...was.slice(second.to),
    ].join('\n');
  }
  if (!ours || theirs.includes(ours)) return theirs;
  if (!theirs || ours.includes(theirs)) return ours;
  return `${theirs}\n\n${ours}`;
}

/** The one run of lines that `next` changed, and what it says there instead. */
function changeOf(was: string[], next: string[]): { from: number; to: number; put: string[] } {
  let head = 0;
  while (head < was.length && head < next.length && was[head] === next[head]) head++;
  let tail = 0;
  while (
    tail < was.length - head &&
    tail < next.length - head &&
    was[was.length - 1 - tail] === next[next.length - 1 - tail]
  ) tail++;
  return { from: head, to: was.length - tail, put: next.slice(head, next.length - tail) };
}
