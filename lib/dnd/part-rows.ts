/**
 * Rows part to show where a reorder will land (Kirby's pick B, 2026-12-20,
 * "Make rows part to show drop spot"; mock https://claude.ai/artifact/PUsnfsxaczepW6t5CNHwAc).
 *
 * While a row is dragged within its list, the rows between its old place and
 * its landing slide over by one slot: the list closes up behind the lifted row
 * and opens a gap where it will land. The gap holds a faded copy of the row
 * (the Braindump landing slot's `.drop-ghost` look), and the list's own lime
 * insertion line moves to the gap's top through `--part-line`.
 *
 * Imperative on purpose. It is asked on every pointer move of a drag and
 * touches only `transform` (and one absolutely placed ghost), so nothing
 * reflows and no row re-renders. The lime is never inside anything faded: the
 * line stays the list's own element, and only the copy is at `.drop-ghost`.
 *
 * The hit tests that decide the landing must read where a row RESTS, not where
 * it has slid to, or the gap would chase the pointer: `restingRect`.
 *
 * It parts a run of rows that sit evenly one under another, or rows of one
 * height with fixed rows among them (partRows). Anything else keeps the plain
 * line, which is what every list did before.
 */

const SHIFT = 'partY';
const SOURCE = 'data-part-source';
const ROW = 'part-row';
const GHOST = 'data-part-ghost';
/** How far two gaps between rows may differ and still count as one even run. */
const EVEN_PX = 3;

/**
 * What each list parted, so putting it back touches only its own rows. Lists
 * nest (a routine's or project's fold is a list inside the day's list), and a
 * search of the outer one's subtree would undo the fold's parting every time
 * the outer list, not being where the drag lands, put its own rows back.
 */
const parted = new WeakMap<HTMLElement, { rows: Set<HTMLElement>; source: HTMLElement | null }>();
function partedIn(container: HTMLElement) {
  let p = parted.get(container);
  if (!p) parted.set(container, (p = { rows: new Set(), source: null }));
  return p;
}

/**
 * How far `el` is moved off its place right now: a row this module slid
 * (mid-slide, where the transition has got to, not where it is going), or the
 * dragged row itself, which dnd-kit's transform carries along under the
 * pointer (task-row.tsx applies it). Read off the computed transform; where
 * there is none to read (a test's DOM), this module's target stands in.
 */
function slidBy(el: HTMLElement): { x: number; y: number } {
  const t = typeof getComputedStyle === 'function' ? getComputedStyle(el).transform : '';
  if (t === 'none') return { x: 0, y: 0 };
  const m = /^matrix(3d)?\(([^)]+)\)$/.exec(t ?? '');
  if (m) {
    const v = m[2].split(',').map(Number);
    const [x, y] = m[1] ? [v[12], v[13]] : [v[4], v[5]];
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  }
  return { x: 0, y: Number(el.dataset[SHIFT] ?? 0) };
}

/**
 * How far into a neighbour the dragged row must reach before the gap opens
 * past it: a third of the neighbour's height, measured from the side the row
 * comes from (Kirby, 2026-12-21: at the halfway mark a row could sit well on
 * top of its neighbour before the rows parted).
 */
export const PART_REACH = 1 / 3;

/**
 * Whether the dragged row, its box now spanning `top` to `bottom`, lands
 * before a neighbour resting at `r`. `above` says the neighbour sits above the
 * dragged row's own place: the row passes it once its top edge is a third of
 * the way up into it; a neighbour below is passed once the row's bottom edge
 * is a third of the way down into it.
 */
export function landsBefore(r: { top: number; height: number }, above: boolean, top: number, bottom: number): boolean {
  return above ? top < r.top + r.height * (1 - PART_REACH) : bottom < r.top + r.height * PART_REACH;
}

/** The box `el` has at rest, without the slide or drag that moved it. */
export function restingRect(el: HTMLElement): DOMRect {
  const r = el.getBoundingClientRect();
  const { x, y } = slidBy(el);
  return x || y ? new DOMRect(r.x - x, r.y - y, r.width, r.height) : r;
}

function slide(container: HTMLElement, el: HTMLElement, dy: number) {
  partedIn(container).rows.add(el);
  el.classList.add(ROW);
  if (dy) {
    el.dataset[SHIFT] = String(dy);
    el.style.transform = `translateY(${dy}px)`;
  } else {
    delete el.dataset[SHIFT];
    el.style.transform = '';
  }
}

/** A faded, inert copy of `source` for the gap: no ids, test ids or drag marks. */
function copyOf(source: HTMLElement): HTMLElement {
  const copy = source.cloneNode(true) as HTMLElement;
  copy.classList.remove('drag-source', ROW);
  copy.removeAttribute(SOURCE);
  copy.style.transform = '';
  for (const el of [copy, ...Array.from(copy.querySelectorAll<HTMLElement>('*'))]) {
    for (const a of ['id', 'data-testid', 'data-item-id', 'data-reorder-key', 'data-member-index', 'data-dragging', 'data-dnd-id', 'tabindex']) {
      el.removeAttribute(a);
    }
  }
  copy.classList.add('drop-ghost');
  return copy;
}

/**
 * Part `run` (a list's movable rows, in order on screen) for the row at `from`
 * landing before index `to` (`run.length`: the end), inside `container` (the
 * list's positioned box). A landing where the row already is (`to` is `from`
 * or `from + 1`) parts nothing and puts the faded copy on the row's own place
 * (Kirby, 2026-12-21: hovering home should show the copy there too).
 *
 * The rows between slide over by one slot. Where rows that can't move sit
 * among the ones that can (a timed or ticked member of a routine, a task among
 * a fold's habits), the movable rows trade places slot for slot and the fixed
 * ones stay put, which is what the drop writes (routine-fold.tsx placeSubset);
 * that needs the moving rows to be of one height. False, with every row put
 * back, when neither fits, and the caller's line is then the only mark.
 */
export function partRows(container: HTMLElement, run: readonly HTMLElement[], from: number, to: number): boolean {
  const source = run[from];
  if (!source || to < 0 || to > run.length) {
    restRows(container, true);
    return false;
  }
  const rects = run.map(restingRect);
  const src = rects[from];
  const box = container.getBoundingClientRect();
  const y0 = box.top - container.scrollTop;

  let ghostTop: number;
  if (to === from || to === from + 1) {
    run.forEach((el, n) => {
      if (n !== from) slide(container, el, 0);
    });
    ghostTop = src.top - y0;
  } else {
    const lo = Math.min(from, to);
    const hi = Math.min(run.length - 1, Math.max(from, to));
    const gaps: number[] = [];
    for (let n = lo; n < hi; n++) gaps.push(rects[n + 1].top - rects[n].bottom);
    const even = !gaps.some((g) => g < -1 || Math.abs(g - gaps[0]) > EVEN_PX);
    if (even) {
      // One even column: the rows between slide one slot, whatever their heights.
      const slot = src.height + (gaps[0] ?? 0);
      run.forEach((el, n) => {
        if (n === from) return;
        if (to < from && n >= to && n < from) slide(container, el, slot);
        else if (to > from && n > from && n < to) slide(container, el, -slot);
        else slide(container, el, 0);
      });
      ghostTop = to < from ? rects[to].top - y0 : rects[to - 1].bottom - src.height - y0;
    } else if (
      gaps.every((g) => g > -1) &&
      rects.slice(lo, hi + 1).every((r) => Math.abs(r.height - src.height) <= EVEN_PX)
    ) {
      // Fixed rows between: each moving row takes the next one's place.
      const at = to < from ? to : to - 1;
      const order = run.map((_, n) => n).filter((n) => n !== from);
      order.splice(at, 0, from);
      order.forEach((n, slot) => {
        if (n !== from) slide(container, run[n], rects[slot].top - rects[n].top);
      });
      ghostTop = rects[at].top - y0;
    } else {
      restRows(container, true);
      return false;
    }
  }

  const mine = partedIn(container);
  if (mine.source && mine.source !== source) mine.source.removeAttribute(SOURCE);
  mine.source = source;
  source.setAttribute(SOURCE, '');
  container.setAttribute('data-parting', '');
  container.style.setProperty('--part-line', `${ghostTop}px`);

  let ghost = container.querySelector<HTMLElement>(`:scope > [${GHOST}]`);
  if (!ghost || ghost.dataset.from !== source.dataset.itemId + ':' + source.dataset.reorderKey) {
    ghost?.remove();
    ghost = document.createElement('div');
    ghost.setAttribute(GHOST, '');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.setAttribute('inert', '');
    ghost.dataset.from = source.dataset.itemId + ':' + source.dataset.reorderKey;
    ghost.appendChild(copyOf(source));
    container.appendChild(ghost);
    ghost.style.top = `${ghostTop}px`;
  }
  ghost.style.left = `${src.left - box.left}px`;
  ghost.style.width = `${src.width}px`;
  ghost.style.height = `${src.height}px`;
  ghost.style.top = `${ghostTop}px`;
  return true;
}

/**
 * Put every parted row in `container` back. `animate` slides them home (the
 * pointer left the list mid-drag); false snaps them, for a drag that ended,
 * whose rows the new order is about to redraw in place.
 */
export function restRows(container: HTMLElement | null, animate: boolean) {
  if (!container) return;
  container.querySelector(`:scope > [${GHOST}]`)?.remove();
  container.removeAttribute('data-parting');
  container.style.removeProperty('--part-line');
  const mine = parted.get(container);
  if (!mine) return;
  mine.source?.removeAttribute(SOURCE);
  mine.source = null;
  mine.rows.forEach((el) => {
    delete el.dataset[SHIFT];
    el.style.transform = '';
    if (!animate) {
      el.classList.remove(ROW);
      mine.rows.delete(el);
    }
  });
}
