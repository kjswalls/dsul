'use client';

import type { ReactNode, Ref } from 'react';
import { Pencil } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The parts of every question card (Kirby's "One box", 2026-12-31): roomy
 * lettered rows on a grey ground (`q-ground`), the picked one a white card,
 * and a white box for your own words with the send key inside it. One look
 * for chat's (chat-options-card.tsx), an agent's (needs-you/asker-card.tsx)
 * and your AI's (sidebar/prep-pack.tsx QuestionBody). Sizes, phone and
 * desktop, are in globals.css under "Question cards".
 */

/**
 * A choice. The picked row's letter stands up as a slim key on a lime skirt
 * (.picked-key), never a lime row. `live` false greys it out.
 *
 * No colour transition: the wash follows the pointer at once, as a menu's
 * rows do. A 150ms fade left two rows half-lit while the pointer crossed
 * them, which read as lag and flicker (Kirby, 2026-10-25).
 */
export function optionRowClass(on: boolean, live = true): string {
  return cn('q-row', on && 'q-row-on', live && 'q-row-live', !on && !live && 'text-muted-foreground');
}

/** The choice's letter key (A to H). */
export function optionKeyClass(on: boolean): string {
  return cn('q-key', on ? 'picked-key' : 'text-muted-foreground');
}

/** The question's own words, above its rows. */
export const QUESTION_TEXT = 'q-text';

/** The bare field inside an OwnWords box. */
export const OWN_WORDS_FIELD =
  'q-field min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground';

/** The white box: a pencil, the field, and the send key where it is the card's last box. */
export function OwnWords({ children, send }: { children: ReactNode; send?: ReactNode }) {
  return (
    <div className="q-own" data-sends={send ? '' : undefined}>
      <Pencil className="size-3.5 shrink-0 text-muted-foreground max-md:size-[17px]" aria-hidden />
      {children}
      {send}
    </div>
  );
}

/** ↵: grey until there is an answer, then lime, as Ask's own send. */
export function SendAnswer({
  ready,
  label = 'Send answer',
  testId,
  onClick,
  ref,
}: {
  ready: boolean;
  label?: string;
  testId: string;
  /** Absent inside a form, which it submits. */
  onClick?: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type={onClick ? 'button' : 'submit'}
      aria-label={label}
      title={label}
      data-testid={testId}
      disabled={!ready}
      onClick={onClick}
      className="q-send"
    >
      <span aria-hidden>↵</span>
    </button>
  );
}
