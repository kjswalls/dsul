import { isPausedOn } from './active';
import type { HabitItem } from './planner-types';

/**
 * Habits set aside in the braindump (Kirby's pick, 2026-12-22, "Show it in the
 * braindump"): a habit dropped on the braindump lands there as a habit row,
 * off every day until it is dragged back onto one.
 *
 * Under the hood it is the habit's own pause with no return date, which is
 * what the braindump drop has always written (lib/dnd/sidebar-drop.ts), so no
 * new column: a habit paused from its menu with no return date is the same
 * thing and sits here too. One paused until a day comes back by itself and is
 * not here; one held by a paused routine or season, or resting for a trip, is
 * that container's or trip's to bring back, and is not here either (its own
 * pausedAt is unset).
 *
 * Dragged onto a day, it resumes and takes the place it was dropped on
 * (components/shell/app-shell.tsx handleDragEnd).
 */
export function isParkedHabit(habit: Pick<HabitItem, 'pausedAt' | 'pausedUntil'>, todayStr: string, tz: string): boolean {
  return !habit.pausedUntil && isPausedOn(habit, todayStr, tz);
}

export function parkedHabits(habits: readonly HabitItem[], todayStr: string, tz: string): HabitItem[] {
  return habits.filter((h) => isParkedHabit(h, todayStr, tz));
}
