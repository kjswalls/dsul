/**
 * Doing one occurrence of a repeating item on another day: Thursday's gym on
 * Saturday, this week only. The series stays where it is.
 *
 * A move is kept as original day → new day on the item (`movedDates`, migration
 * 095), and lib/recurrence.ts folds it into the one rule for what day something
 * falls on. Everything that asks that rule follows: reminders, pledges, streak
 * cards, routines and day totals see the new day and nothing on the old one. So
 * a tick on the new day is a plain tick for that date, and the day it left is
 * neither missed nor skipped.
 *
 * What lives here is what a move may do, asked once for the web, the phone's API
 * and the iPhone (ios/DsulCore DayMoves.swift):
 * - only an occurrence still to do, today or later;
 * - never onto a day the item has already: one day holds one tick, so two
 *   occurrences there would be one. A day of the repeat counts even when its own
 *   occurrence was moved off it, so a put-back always has somewhere to land. An
 *   item that repeats every day therefore can't move, only skip;
 * - back to its own day always, while that day has not passed.
 *
 * Pure: nothing here reads a store.
 */
import { isSkippable, getItemTypeConfig, itemTypeName } from './item-registry';
import { anchoredRepeatsOn, isCompletedOnDate, isSkippedOnDate, orderedMoves, repeatsOn } from './recurrence';
import type { Item } from './planner-types';

/** A day on the calendar: `2027-02-30` would hide the occurrence on every day. */
const isDay = (day: string): boolean => {
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === day;
};

const startOf = (item: Item): string | undefined =>
  'startDate' in item && item.startDate ? item.startDate.slice(0, 10) : undefined;

/** Does the series itself fall on `day`, whatever was moved? */
export function seriesFallsOn(item: Item, day: string): boolean {
  if (!getItemTypeConfig(itemTypeName(item)).dateAnchored) return repeatsOn(item, day);
  const start = startOf(item);
  return !!start && anchoredRepeatsOn(item, start, day);
}

/**
 * The moves that count, by original day. One whose original day the series no
 * longer falls on, or whose new day it now does (the repeat was edited since),
 * says nothing anywhere.
 */
export function movesOf(item: Item): { from: string; to: string }[] {
  return Object.entries(orderedMoves(item.movedDates) ?? {})
    .filter(([from, to]) => seriesFallsOn(item, from) && !seriesFallsOn(item, to))
    .map(([from, to]) => ({ from, to }));
}

/**
 * The original day of the occurrence done on `day`: `day` itself when it was not
 * moved, null when the item does not fall on `day` at all.
 */
export function originalDayOf(item: Item, day: string): string | null {
  const moves = movesOf(item);
  const here = moves.find((m) => m.to === day);
  if (here) return here.from;
  return seriesFallsOn(item, day) && !moves.some((m) => m.from === day) ? day : null;
}

/** Where the occurrence of `day` went, or null when it was not moved. */
export function movedTo(item: Item, day: string): string | null {
  return movesOf(item).find((m) => m.from === day)?.to ?? null;
}

/**
 * Is `day` taken for the occurrence that belongs to `from`? True on any other day
 * of the series, where another moved occurrence already is, and on a day with
 * a tick or a skip of its own.
 */
export function isDayTaken(item: Item, from: string, day: string): boolean {
  if (day === from) return false;
  return (
    seriesFallsOn(item, day) ||
    movesOf(item).some((m) => m.to === day && m.from !== from) ||
    isCompletedOnDate(item, day) ||
    isSkippedOnDate(item, day)
  );
}

/** A repeat that leaves no day free to move to. */
function fillsEveryDay(item: Item): boolean {
  const rule = item as { repeatFrequency?: string; repeatDays?: number[] };
  if (rule.repeatFrequency === 'daily') return true;
  if (rule.repeatFrequency !== 'custom' && rule.repeatFrequency !== 'weekly') return false;
  return [0, 1, 2, 3, 4, 5, 6].every((d) => rule.repeatDays?.includes(d));
}

/** May the occurrence done on `day` be moved at all? */
export function canMoveDay(item: Item, day: string, todayStr: string): boolean {
  if (!isSkippable(item) || fillsEveryDay(item)) return false;
  // A step or a subtask has no day of its own, and a parked task shows in its block.
  if ('parentItemId' in item && item.parentItemId) return false;
  if ('inProjectBlock' in item && item.inProjectBlock) return false;
  if (item.status === 'cancelled') return false;
  if (day < todayStr || originalDayOf(item, day) === null) return false;
  return !isCompletedOnDate(item, day) && !isSkippedOnDate(item, day);
}

/**
 * May the occurrence that belongs to `from` be done on `to` instead (null, or
 * `from`: put back)? Asked of where it stands now, so a second move and a put-back
 * answer as the first did.
 */
export function canMoveDayTo(item: Item, from: string, to: string | null, todayStr: string): boolean {
  const target = to ?? from;
  if (!isDay(from) || !isDay(target) || !seriesFallsOn(item, from)) return false;
  if (!canMoveDay(item, movedTo(item, from) ?? from, todayStr)) return false;
  return target >= todayStr && !isDayTaken(item, from, target);
}
