'use client';

import { useEffect, useState } from 'react';
import { useReplayNotes } from '@/lib/preview-replay-notes';
import { prefersReducedMotion } from '@/lib/zen-transition';

/** The out motion's length (app/globals.css: the note's fade, then the row closing behind it). */
export const ROW_NOTE_OUT_MS = 420;

export type RowNotePhase = 'in' | 'out';

/**
 * The A1 note for one row (lib/preview-replay-notes.ts): an edit made on the
 * cached planner that the fresh data did not keep. Returns the text and where
 * the motion is, or null when the row has nothing to say.
 *
 * 'in' while the note is up; 'out' for the length of the out motion after it
 * comes down, so the line fades before the row closes behind it.
 */
export function useRowReplayNote(itemId: string, settleKey: string): { text: string; phase: RowNotePhase } | null {
  const note = useReplayNotes((s) => {
    const n = s.rows[itemId];
    return n && n.settleKey === settleKey ? n.text : null;
  });
  const [leaving, setLeaving] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(note);

  // Adjusted during render, not in an effect, so the row never paints a frame
  // between the note going and the out motion starting.
  if (note !== shown) {
    if (note === null && shown !== null && !prefersReducedMotion()) setLeaving(shown);
    setShown(note);
  }

  useEffect(() => {
    if (leaving === null) return;
    const t = setTimeout(() => setLeaving(null), ROW_NOTE_OUT_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  if (note !== null) return { text: note, phase: 'in' };
  if (leaving !== null) return { text: leaving, phase: 'out' };
  return null;
}

/**
 * The line itself, under the title. Absolutely placed in the row's own box,
 * below its bottom edge, where the row's margin opens room for it
 * (`data-replay-note` on the row; the motion is in app/globals.css).
 */
export function RowReplayNote({ text, phase }: { text: string; phase: RowNotePhase }) {
  return (
    <span data-testid="row-replay-note" data-phase={phase} role="status" className="row-replay-note">
      {text}
    </span>
  );
}
