import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

type Kept = { top: number; row: Element | null };

/**
 * Keeps a scroller's offset across the planner's keep-alive, for the phone's
 * Search page: a result opens as a page (lib/phone-pages.ts) and Search stays
 * open beneath it, query and results as they were, inside PlannerKeeper's
 * hidden <Activity>. Hidden is `display: none`, which throws the list's
 * scroll box away, so Back would land at the top of the results.
 *
 * `keep(row)` notes the offset, and the row that was opened, the moment the
 * open is taken. Coming back into view re-runs this layout effect (Activity
 * re-mounts effects on reveal, before paint), which puts the offset back and
 * brings the row into view if it is not. cmdk re-mounts its own effects on the
 * same reveal and scrolls its selected row "into view" from the top the hidden
 * list left it at, a render or two later but still before paint; so the
 * offset is put back once more on the next frame, after it has settled.
 *
 * A kept offset is used once: an unrelated reveal later starts where it is.
 * `drop()` forgets it, for an open that did not become a page after all.
 */
export function useKeptScroll(ref: RefObject<HTMLElement | null>): {
  keep: (row?: Element | null) => void;
  drop: () => void;
} {
  const kept = useRef<Kept | null>(null);

  const keep = useCallback(
    (row?: Element | null) => {
      const el = ref.current;
      kept.current = el ? { top: el.scrollTop, row: row ?? null } : null;
    },
    [ref],
  );
  const drop = useCallback(() => {
    kept.current = null;
  }, []);

  useLayoutEffect(() => {
    const k = kept.current;
    if (!k) return;
    kept.current = null;
    restore(ref.current, k);
    const frame = requestAnimationFrame(() => restore(ref.current, k));
    return () => cancelAnimationFrame(frame);
  }, [ref]);

  return { keep, drop };
}

function restore(el: HTMLElement | null, { top, row }: Kept): void {
  if (!el) return;
  el.scrollTop = top;
  if (!row || !el.contains(row)) return;
  const port = el.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  if (box.top < port.top || box.bottom > port.bottom) row.scrollIntoView({ block: 'nearest' });
}
