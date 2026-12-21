// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { partRows, restRows, restingRect } from '@/lib/dnd/part-rows';

/**
 * Rows part to show a reorder's landing (lib/dnd/part-rows.ts, Kirby's pick B):
 * the rows between the lifted row and its landing slide one slot, a faded copy
 * sits in the gap, and the hit tests keep reading where rows rest.
 */

const H = 30;
const GAP = 2;

function list(n: number, { gapAfter }: { gapAfter?: number } = {}) {
  const box = document.createElement('div');
  box.getBoundingClientRect = () => new DOMRect(0, 100, 300, n * (H + GAP));
  const rows = Array.from({ length: n }, (_, i) => {
    const el = document.createElement('div');
    el.dataset.itemId = `r${i}`;
    el.dataset.testid = 'item-card';
    el.textContent = `row ${i}`;
    // A header between two rows makes the run uneven.
    const extra = gapAfter !== undefined && i > gapAfter ? 20 : 0;
    const top = 100 + i * (H + GAP) + extra;
    el.getBoundingClientRect = () => {
      const dy = Number(el.dataset.partY ?? 0);
      return new DOMRect(0, top + dy, 300, H);
    };
    box.appendChild(el);
    return el;
  });
  document.body.appendChild(box);
  return { box, rows };
}

const shift = (el: HTMLElement) => Number(el.dataset.partY ?? 0);
const ghost = (box: HTMLElement) => box.querySelector<HTMLElement>(':scope > [data-part-ghost]');

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('partRows', () => {
  it('moving up: the rows from the landing to the source slide down one slot, the copy at the landing', () => {
    const { box, rows } = list(5);
    expect(partRows(box, rows, 3, 1)).toBe(true);
    expect(rows.map(shift)).toEqual([0, H + GAP, H + GAP, 0, 0]);
    expect(rows[3].hasAttribute('data-part-source')).toBe(true);
    expect(ghost(box)?.style.top).toBe(`${1 * (H + GAP)}px`);
    expect(box.style.getPropertyValue('--part-line')).toBe(`${1 * (H + GAP)}px`);
  });

  it('moving down: the rows after the source up to the landing slide up, the copy just above the landing', () => {
    const { box, rows } = list(5);
    expect(partRows(box, rows, 1, 4)).toBe(true);
    expect(rows.map(shift)).toEqual([0, 0, -(H + GAP), -(H + GAP), 0]);
    // Row 3's resting bottom, less the source's height: where row 3 sat.
    expect(ghost(box)?.style.top).toBe(`${3 * (H + GAP)}px`);
  });

  it('to the end of the list', () => {
    const { box, rows } = list(4);
    expect(partRows(box, rows, 0, 4)).toBe(true);
    expect(rows.map(shift)).toEqual([0, -(H + GAP), -(H + GAP), -(H + GAP)]);
    expect(ghost(box)?.style.top).toBe(`${3 * (H + GAP)}px`);
  });

  it('the copy is inert, faded, and carries no ids a test or the drag would find', () => {
    const { box, rows } = list(3);
    partRows(box, rows, 2, 0);
    const g = ghost(box)!;
    expect(g.hasAttribute('inert')).toBe(true);
    expect(g.getAttribute('aria-hidden')).toBe('true');
    expect(g.querySelector('[data-item-id], [data-testid]')).toBeNull();
    expect(g.firstElementChild?.classList.contains('drop-ghost')).toBe(true);
  });

  it('over its own place: nothing parts, and the faded copy sits on the row\'s own spot', () => {
    const { box, rows } = list(4);
    partRows(box, rows, 2, 0);
    for (const to of [2, 3]) {
      expect(partRows(box, rows, 2, to)).toBe(true);
      expect(rows.map(shift)).toEqual([0, 0, 0, 0]);
      expect(ghost(box)?.style.top).toBe(`${2 * (H + GAP)}px`);
      expect(box.style.getPropertyValue('--part-line')).toBe(`${2 * (H + GAP)}px`);
      expect(rows[2].hasAttribute('data-part-source')).toBe(true);
    }
  });

  it('fixed rows among the moving ones (a timed or ticked member) stay put, and the rest trade places slot for slot', () => {
    // r0 r1 | fixed row | r2 r3 r4: the peers' run has one wider gap in it.
    const { box, rows } = list(5, { gapAfter: 1 });
    const top = (n: number) => restingRect(rows[n]).top;
    const tops = rows.map((_, n) => top(n));
    expect(partRows(box, rows, 4, 0)).toBe(true);
    // Each row moves to the next one's place, over the fixed row where it must.
    expect(rows.slice(0, 4).map(shift)).toEqual([0, 1, 2, 3].map((n) => tops[n + 1] - tops[n]));
    expect(shift(rows[1])).toBe(H + GAP + 20);
    expect(ghost(box)?.style.top).toBe('0px');
    restRows(box, false);
    expect(partRows(box, rows, 0, 5)).toBe(true);
    expect(rows.slice(1).map(shift)).toEqual([1, 2, 3, 4].map((n) => tops[n - 1] - tops[n]));
    expect(ghost(box)?.style.top).toBe(`${tops[4] - 100}px`);
  });

  it('an uneven run of rows of different heights keeps the plain line', () => {
    const { box, rows } = list(5, { gapAfter: 1 });
    rows[2].getBoundingClientRect = () => new DOMRect(0, 184, 300, H * 2);
    expect(partRows(box, rows, 4, 0)).toBe(false);
    expect(rows.map(shift)).toEqual([0, 0, 0, 0, 0]);
  });

  it('restingRect reads where a slid row rests, so the landing never chases the pointer', () => {
    const { box, rows } = list(4);
    partRows(box, rows, 3, 0);
    expect(rows[0].getBoundingClientRect().top).toBe(100 + H + GAP);
    expect(restingRect(rows[0]).top).toBe(100);
  });

  it('restRows snaps every row home on a drop', () => {
    const { box, rows } = list(4);
    partRows(box, rows, 3, 0);
    restRows(box, false);
    expect(rows.map(shift)).toEqual([0, 0, 0, 0]);
    expect(rows.every((r) => r.style.transform === '' && !r.classList.contains('part-row'))).toBe(true);
    expect(ghost(box)).toBeNull();
  });

  it('a dragged row carried off its place by the drag (a dnd-kit transform) still parts the list', () => {
    const { box, rows } = list(5);
    // The source rides the pointer 70px down and 40px right, as task-row
    // applies dnd-kit's transform to it.
    const top = 100 + 3 * (H + GAP);
    rows[3].getBoundingClientRect = () => new DOMRect(40, top + 70, 300, H);
    const real = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, p) =>
      el === rows[3] ? ({ transform: 'matrix(1, 0, 0, 1, 40, 70)' } as CSSStyleDeclaration) : real(el, p)
    );
    expect(restingRect(rows[3]).top).toBe(top);
    expect(partRows(box, rows, 3, 1)).toBe(true);
    expect(rows.map(shift)).toEqual([0, H + GAP, H + GAP, 0, 0]);
    expect(ghost(box)?.style.left).toBe('0px');
  });

  it("a list inside another (a routine's fold in the day) keeps its parting when the outer list puts its own rows back", () => {
    const outer = document.createElement('div');
    const { box, rows } = list(4);
    outer.appendChild(box);
    document.body.appendChild(outer);
    expect(partRows(box, rows, 3, 0)).toBe(true);
    restRows(outer, true);
    expect(rows.map(shift)).toEqual([H + GAP, H + GAP, H + GAP, 0]);
    expect(rows[3].hasAttribute('data-part-source')).toBe(true);
    restRows(box, false);
    expect(rows.map(shift)).toEqual([0, 0, 0, 0]);
    expect(rows[3].hasAttribute('data-part-source')).toBe(false);
  });
});
