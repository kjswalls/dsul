import type { RepeatFrequency } from './planner-types';

/**
 * What the phone field's + menu has set for the next add (P2, Kirby
 * 2026-12-26): files to put on the new item, and the details that would
 * otherwise be set after adding (a time, a project, a repeat). Held by the
 * dock until ↵ files the item, then cleared. A time and a repeat need a day,
 * so they apply only to an add to Today; an add to the Braindump takes the
 * files and the project.
 */
export interface AddDetails {
  files: readonly File[];
  /** HH:mm */
  startTime?: string;
  /** The project's name, which is what an item stores (`projectId` follows it). */
  project?: string;
  repeat?: Exclude<RepeatFrequency, 'none' | 'custom'>;
}

export const NO_DETAILS: AddDetails = { files: [] };

/** The repeats the menu offers, in its order (custom days need the item panel). */
export const ADD_REPEATS = ['daily', 'weekdays', 'weekends', 'monthly'] as const;

/** The part of `d` an add to this place keeps: a time and a repeat need a day. */
export function detailsFor(d: AddDetails, dated: boolean): AddDetails {
  return dated ? d : { files: d.files, ...(d.project ? { project: d.project } : {}) };
}

export function hasDetails(d: AddDetails | null | undefined): d is AddDetails {
  return !!d && (d.files.length > 0 || !!d.startTime || !!d.project || !!d.repeat);
}
