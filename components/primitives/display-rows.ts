import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * What the Display menu contains, described once and drawn by both shells:
 * the dropdown (display-menu.tsx) and the phone's sheet (display-sheet.tsx).
 */

/**
 * One row, in either shell.
 *
 * `keepOpen` is the multi-select flag and it means the same thing on both: a
 * three-project selection is three taps, not three re-opens. Single-select
 * closes the dropdown, and on the phone the word's menu: the choice is
 * complete. The phone's sheet stays, with the day changing behind it.
 */
export type RowSpec = {
  key: string;
  label: string;
  checked: boolean;
  onToggle: () => void;
  keepOpen: boolean;
  leading?: ReactNode;
  icon?: LucideIcon;
  rail?: string;
  /**
   * A muted second line under the label — a couple of live examples of what this
   * option would produce ("Work, Personal…" beneath Project). Illustrative, not
   * exhaustive: it caps at two names so the row stays one glance, and it sits
   * BELOW the label rather than on the rail, which the canvas reach-notes own.
   */
  hint?: string;
  disabled?: boolean;
  /**
   * Marks a row that DOES something rather than holding a value — "Switch to
   * List" sits among the grouping options but selects none of them, and
   * deriving its role from close-behaviour announced it to a screen reader as a
   * sixth, unselected radio in the set.
   */
  action?: boolean;
  /**
   * The phone draws a switch as a chip under one of three headings. `flip`
   * says the opposite of the row, so a lit chip always means you see the thing
   * ("Hide finished" is the chip "Finished").
   */
  chip?: { under: 'show' | 'fold' | 'apart'; label: string; flip?: boolean };
};

/** A section's body is rows plus the furniture between them. */
export type Entry =
  | ({ kind: 'row' } & RowSpec)
  | { kind: 'sep'; key: string }
  | { kind: 'cap'; key: string; label: string }
  | { kind: 'note'; key: string; text: string };

export const rowEntry = (spec: RowSpec): Entry => ({ kind: 'row', ...spec });

/** A second tier: a dropdown submenu on pointer, a word in the phone's sentence. */
export type Section = {
  id: string;
  icon: LucideIcon;
  label: string;
  rail: string;
  /** The value as the phone's sentence says it: "any priority", "Work or Home". */
  phrase: string;
  /** Why the value in force does nothing, or only part, on this surface. */
  note?: string | null;
  set: boolean;
  entries: Entry[];
  /** Desktop submenu width. The sheet is always full-bleed. */
  width?: string;
  /** The body outgrows the panel; the dropdown scrolls it in place. */
  scroll?: boolean;
};

/**
 * The role is a property of the row, not of the shell it is drawn in — see the
 * header. Both renderers ask this so neither can answer it differently.
 */
export function roleOf(spec: RowSpec): 'menuitem' | 'menuitemcheckbox' | 'menuitemradio' {
  if (spec.action) return 'menuitem';
  return spec.keepOpen ? 'menuitemcheckbox' : 'menuitemradio';
}
