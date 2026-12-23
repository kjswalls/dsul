'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { dismissLineNote, installReplayNotes, putMineBackOnLine, useReplayNotes, type LineNote } from '@/lib/preview-replay-notes';
import { usePlannerStore } from '@/lib/planner-store';
import { openEditFor } from '@/lib/ui-store';
import type { Task } from '@/lib/planner-types';
import { prefersReducedMotion } from '@/lib/zen-transition';
import { cn } from '@/lib/utils';

/** The out motion's length (app/globals.css, `.preview-replay-line`). */
const LINE_OUT_MS = 240;

/**
 * Kirby's B, as the fallback for A1 (memory/plans/interactive-preview.md): an
 * edit made on the cached planner that was not kept, said under the header
 * when no row on screen can say it (a deleted item, a row scrolled away, a
 * schedule block). One sentence, "Show" when it names one item that still
 * exists, ✕ to close; it goes by itself after about eight seconds.
 *
 * Mounted beside the sync line in each shell. It also starts the decider that
 * places every note (lib/preview-replay-notes.ts), counted, so two shells never
 * decide twice. Floats over the top of the canvas, so the list under it never
 * moves.
 */
export function PreviewReplayLine({ className }: { className?: string }) {
  useEffect(() => installReplayNotes(), []);
  const line = useReplayNotes((s) => s.line);
  const [shown, setShown] = useState<LineNote | null>(line);
  const [leaving, setLeaving] = useState<LineNote | null>(null);

  if (line !== shown) {
    if (line === null && shown !== null && !prefersReducedMotion()) setLeaving(shown);
    setShown(line);
  }

  useEffect(() => {
    if (leaving === null) return;
    const t = setTimeout(() => setLeaving(null), LINE_OUT_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  const note = line ?? leaving;
  if (!note) return null;
  const phase = line ? 'in' : 'out';

  const show = () => {
    const item = note.showId ? usePlannerStore.getState().items.find((i) => i.id === note.showId) : undefined;
    dismissLineNote(note.at);
    if (item) openEditFor(item as unknown as Task, item.type === 'habit' ? 'habit' : 'task');
  };

  return (
    <div className={cn('pointer-events-none flex justify-center px-4', className)}>
      <div
        role="status"
        data-testid="preview-replay-line"
        data-phase={phase}
        className="preview-replay-line flex max-w-full items-center gap-2.5 rounded-[8px] border border-border bg-popover/95 py-1 pl-3 pr-1 text-[12px] leading-5 text-muted-foreground shadow-[var(--shadow-elev-sm)] backdrop-blur"
      >
        <span className="min-w-0 truncate">{note.text}</span>
        {note.showId && (
          <button
            type="button"
            onClick={show}
            className="flex-shrink-0 text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground"
          >
            Show
          </button>
        )}
        {note.useMine && (
          <button
            type="button"
            onClick={putMineBackOnLine}
            className="flex-shrink-0 text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground"
          >
            Use mine
          </button>
        )}
        <button
          type="button"
          aria-label="Close"
          onClick={() => dismissLineNote(note.at)}
          className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-[4px] hover-wash hover:text-foreground"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
