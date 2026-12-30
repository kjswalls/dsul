import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DndContext } from '@dnd-kit/core';

/**
 * Week day-column emphasis: hovering one day recedes the other six, by a
 * transient opacity — and this suite exists to hold that exception to exactly
 * its stated shape.
 *
 * The history matters, because every previous shape of this feature was wrong
 * in a different way. Week × Schedule once rendered `!selected && 'opacity-60
 * hover:opacity-100'`, so six days out of seven were faded whether or not the
 * pointer was anywhere near the grid — a RESTING dim, keyed to selection, and
 * the thing PR #239 reverted. Its replacement, a `hover:bg-accent` wash on the
 * hovered column, read as a second selection mark beside the lime header pill.
 * The recede came back spelled in TOKENS — sixteen custom properties re-pointed
 * per non-hovered column so every lime mark kept its strength — which honoured
 * CLAUDE.md's accent rule and cost 245–309ms of main-thread recalc and repaint
 * per hover on a real 40-item week, against ~22ms for opacity. A custom
 * property change re-styles every node under six columns before a pixel moves;
 * ~50ms of that is pure recalc with nothing repainting at all.
 *
 * So it is an opacity, under a narrow exception written into the accent rule:
 * a transient pointer recede of the non-hovered week columns, and nothing else.
 * What this suite locks is the BOUNDARY of that exception —
 *
 *   - nothing dims at rest: the mounted views carry no opacity in markup above
 *     any lime mark (the resting-dim regression, asserted against the real tree
 *     with real lime, the only way that survives a rewrite of the mechanism);
 *   - the rule is keyed to `:hover`, never to selection or today;
 *   - it lives under the pointer guard, so a stuck touch `:hover` cannot dim;
 *   - it is a single opacity, and its only animation is a short opacity-only
 *     fade whose return to rest is held, off under reduced motion.
 */

beforeAll(() => {
  if (!window.matchMedia) {
    window.matchMedia = ((q: string) => ({
      matches: false,
      media: q,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof window.ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

vi.mock('@/lib/db', () => ({
  fetchItems: vi.fn(async () => []),
  fetchProjects: vi.fn(async () => []),
  fetchItemTypes: vi.fn(async () => []),
  createItem: vi.fn(async () => {}),
  updateItem: vi.fn(async () => {}),
  deleteItem: vi.fn(async () => {}),
  setItemCompletion: vi.fn(async () => {}),
  fetchRoutines: vi.fn(async () => []),
  fetchSeasons: vi.fn(async () => []),
  fetchGoals: vi.fn(async () => []),
}));
vi.mock('@/lib/settings-service', () => ({ saveSettings: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase', () => ({ createClient: vi.fn(() => ({})) }));

import { WeekBuckets } from '@/components/views/week-buckets';
import { WeekList } from '@/components/views/week-list';
import { WeekSchedule } from '@/components/views/week-schedule';
import { ViewRouter } from '@/components/views/view-router';
import { usePlannerStore } from '@/lib/planner-store';
import { useViewStore } from '@/lib/view-store';
import { EMPTY_VIEW_FILTERS } from '@/lib/filters';
import { toDateStr } from '@/lib/recurrence';
import type { Task } from '@/lib/planner-types';

const TZ = 'UTC';
/** A Thursday in a week that holds no "today", so every column is an ordinary one. */
const DATE_STR = '2026-08-13';
const DATE = new Date(`${DATE_STR}T12:00:00Z`);
/** Tuesday of the same week — neither the selected column nor today. */
const PLAIN_STR = '2026-08-11';

const task = (over: Partial<Task>): Task =>
  ({
    status: 'pending',
    isScheduled: true,
    order: 0,
    startDate: PLAIN_STR,
    timeBucket: 'morning',
    duration: 60,
    ...over,
  }) as Task;

/**
 * Everything lime an ordinary column can hold, all of it filed on PLAIN_STR:
 *   - a project-LESS timed task, whose block rail and start bead are
 *     `var(--primary)` (day-schedule's `accent` fallback);
 *   - a completed untimed task, whose checkbox is grey with a `text-check-tick`
 *     (lime) tick (an <svg>, components/primitives/item-check.tsx) inside it.
 * Neither needs a setting turned on beyond showCompletedTasks, which is on by
 * default.
 */
const limeTasks: Task[] = [
  task({ id: 'timed', title: 'Unfiled block', startTime: '09:00' }),
  task({ id: 'done', title: 'Finished thing', status: 'completed', isScheduled: false }),
];

type PlannerState = Parameters<typeof usePlannerStore.setState>[0];

function seed(over: Partial<PlannerState> = {}) {
  usePlannerStore.setState({
    userId: 'user-1',
    userTimezone: TZ,
    selectedDate: DATE,
    weekStartDay: 'sunday',
    navDirection: null,
    tasks: limeTasks,
    habits: [],
    items: limeTasks as never,
    projects: [],
    routines: [],
    seasons: [],
    showCompletedTasks: true,
    showPausedOnGrid: true,
    showCurrentTimeIndicator: false,
    ...over,
  });
  useViewStore.setState({
    canvasGroupBy: 'none',
    canvasSortBy: 'default',
    canvasFilters: EMPTY_VIEW_FILTERS,
    typeFilter: 'all',
    collapsedBuckets: [],
    bucketStyle: 'spine',
  });
}

const mount = (ui: React.ReactElement) => render(<DndContext>{ui}</DndContext>);

const columnViews = () => [
  ['Week × Schedule', <WeekSchedule key="ws" activeId={null} />] as const,
  ['Week × Buckets', <WeekBuckets key="wb" activeId={null} />] as const,
];

const columns = (root: ParentNode) =>
  [...root.querySelectorAll('[data-testid="week-column"]')] as HTMLElement[];

/**
 * Does this element paint an accent — lime (--primary / --success-text /
 * --check-tick, or the lime skirt and lit number the .picked-key and .day-today
 * classes draw from globals.css) or a
 * colour off the user-content ramp, one rung of which (--accent-8) IS lime?
 * Matches both the utility spelling and the `var()` spelling, in class names and
 * in inline styles, because the views use all four.
 */
const ACCENT =
  /(?:^|[\s:[(])(?:bg|text|border|ring|fill|stroke|shadow|from|via|to)-primary\b|var\(--primary\)|var\(--accent-\d|text-success-text|text-check-tick|--blk-mk|(?:^|\s)(?:picked-key|day-today|day-today-word)(?:\s|$)/;

// getAttribute, not className: an <svg>'s className is an SVGAnimatedString,
// and the item tick is an <svg>.
const paintsAccent = (el: Element) =>
  ACCENT.test(el.getAttribute('class') ?? '') || ACCENT.test(el.getAttribute('style') ?? '');

/**
 * The opacity this element applies to itself AND to everything under it.
 * `null` when it applies none. Covers the utility (`opacity-60`, and any variant
 * that can latch, e.g. `hover:opacity-60`), the arbitrary form
 * (`opacity-[0.6]`), and an inline style.
 */
function selfOpacity(el: HTMLElement): number | null {
  const cls = el.className || '';
  for (const m of cls.matchAll(/(?:^|[\s:])opacity-(?:\[([\d.]+)\]|(\d{1,3}))\b/g)) {
    const v = m[1] !== undefined ? Number(m[1]) : Number(m[2]) / 100;
    if (v < 1) return v;
  }
  const inline = el.style?.opacity;
  if (inline && Number(inline) < 1) return Number(inline);
  return null;
}

/**
 * Every STRICT ancestor of `el`, up to and including `root`.
 *
 * Strict because the rule is about a parent's opacity: an accent mark fading
 * ITSELF is how several of them are drawn — a block's multi-select registration
 * marks rest at `opacity-0` and are revealed by `group-hover/blk:opacity-100`,
 * which is a reveal, not a dim, and there is nothing above them to composite.
 */
function ancestors(el: HTMLElement, root: ParentNode): HTMLElement[] {
  const chain: HTMLElement[] = [];
  let cur = el.parentElement;
  while (cur) {
    chain.push(cur);
    if ((cur as ParentNode) === root) break;
    cur = cur.parentElement;
  }
  return chain;
}

afterEach(cleanup);
beforeEach(() => seed());

describe('nothing dims at REST — the exception is pointer-only', () => {
  /**
   * The boundary of the accent rule's one exception, and the regression #239
   * reverted: `!selected && opacity-60` faded six days with the pointer
   * nowhere near the grid. The recede's opacity lives in a stylesheet rule
   * under `:hover`; it must never appear in the markup, where it would apply
   * at rest. Asserted against the mounted views (which have no hover) rather
   * than against the stylesheet on purpose: a substring test passes just as
   * happily when a resting opacity has been moved onto a className.
   */
  it.each([
    ['Week × Schedule', () => <WeekSchedule activeId={null} />],
    ['Week × Buckets', () => <WeekBuckets activeId={null} />],
  ])('%s: at rest, nothing above a lime mark fades', (name, ui) => {
    const { container } = mount(ui());

    const marks = ([...container.querySelectorAll('*')] as HTMLElement[]).filter(paintsAccent);
    // Guard the guard: if the fixture stopped rendering lime this would pass
    // vacuously, which is exactly how the branch it replaces went green.
    expect(marks.length, `${name} rendered no accent marks to check`).toBeGreaterThan(1);

    const offenders = marks.flatMap((mark) =>
      ancestors(mark, container)
        .filter((a) => selfOpacity(a) !== null)
        .map((a) => `${a.tagName}.${a.className} @${selfOpacity(a)} over ${mark.className}`)
    );
    expect(offenders, name).toEqual([]);
  });

  /**
   * The look-only preview (lib/planner-snapshot.ts) is NOT a dim. It paints the
   * real view under an inert, display:contents root marked data-preview, and
   * says it is syncing with its own neutral line — never by fading the canvas,
   * which would composite every lime mark in it for the length of a load. So
   * the same walk as above, through ViewRouter in the preview state, all the
   * way up to <body>: the router's marker and anything around it count too.
   */
  it.each([
    ['Week × Schedule', 'schedule'],
    ['Week × Buckets', 'buckets'],
  ] as const)('%s: the preview fades nothing above a lime mark, up to <body>', (name, layout) => {
    useViewStore.setState({ scope: 'week', layout });
    usePlannerStore.setState({ isLoading: true, isPreview: true });
    try {
      mount(<ViewRouter />);
      const root = document.querySelector<HTMLElement>('[data-testid="view-root"]')!;
      // Guard the guard: it IS the preview, with the real view mounted.
      expect(root.dataset.preview, name).toBe('true');
      expect(root.dataset.loaded, name).toBe('false');

      const marks = ([...root.querySelectorAll('*')] as HTMLElement[]).filter(paintsAccent);
      expect(marks.length, `${name} rendered no accent marks to check`).toBeGreaterThan(1);

      const offenders = marks.flatMap((mark) =>
        ancestors(mark, document.body)
          .filter((a) => selfOpacity(a) !== null)
          .map((a) => `${a.tagName}.${a.className} @${selfOpacity(a)} over ${mark.className}`)
      );
      expect(offenders, name).toEqual([]);
    } finally {
      usePlannerStore.setState({ isLoading: false, isPreview: false });
    }
  });

  it('the lime is in an ORDINARY column — not the selected one, not today', () => {
    // The exclusions the reverted rule leaned on (`:not([data-selected])`,
    // `:not([data-today])`) would not have saved any of these.
    const { container } = mount(<WeekSchedule activeId={null} />);
    const plain = columns(container).find((c) => c.getAttribute('data-date') === PLAIN_STR)!;
    expect(plain.getAttribute('data-selected')).toBe('false');
    expect(plain.getAttribute('data-today')).toBe('false');
    expect(
      ([...plain.querySelectorAll('*')] as HTMLElement[]).filter(paintsAccent).length
    ).toBeGreaterThan(0);
  });
});

describe('the emphasis is a recede on the OTHER columns', () => {
  const css = () => readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8');
  const SELECTOR = '[data-week-cols]:has(> [data-week-col]:hover) > [data-week-col]:not(:hover)';

  /** The recede rule's body, comments stripped. */
  const recedeRule = () => {
    const src = css();
    const at = src.indexOf(SELECTOR);
    expect(at, 'the week recede rule is gone from globals.css').toBeGreaterThan(-1);
    const open = src.indexOf('{', at);
    return src
      .slice(open + 1, src.indexOf('}', open))
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim();
  };

  it('marks up both views with the hooks the rule selects on', () => {
    for (const [name, ui] of columnViews()) {
      const { container } = mount(ui);
      const cols = columns(container);
      expect(cols, name).toHaveLength(7);
      for (const col of cols) expect(col.hasAttribute('data-week-col'), name).toBe(true);

      // The rule is `> [data-week-col]` under the row, so the hook has to sit
      // on the columns' DIRECT parent or it selects nothing.
      const rows = new Set(cols.map((c) => c.parentElement!));
      expect(rows.size, name).toBe(1);
      for (const row of rows) expect(row.hasAttribute('data-week-cols'), name).toBe(true);
      cleanup();
    }
  });

  it('no longer marks the hovered column instead', () => {
    // The wash read as a selection highlight next to the lime header pill.
    // Removing it is the change; a column that lights up again is a revert.
    for (const [name, ui] of columnViews()) {
      const { container } = mount(ui);
      for (const col of columns(container)) {
        expect(col.className, name).not.toContain('hover:bg-accent');
      }
      cleanup();
    }
  });

  it('is one opacity and nothing else', () => {
    // The token version was correct and slow: 245–309ms a hover on a real
    // 40-item week, ~50ms of it pure style recalc before anything repainted.
    // Opacity is a compositor property, ~22ms. Anything that creeps back in
    // here — a token, a filter — is a main-thread cost again. (The fade lives
    // on the base column rule, not here.)
    expect(recedeRule()).toBe('opacity: var(--day-recede);');
  });

  it('is keyed to the pointer — never to selection or today', () => {
    // THE regression #239 reverted: `!selected && opacity-60` dimmed six days
    // at rest. The exception the accent rule grants is transient, and the
    // selector is what makes it so.
    expect(SELECTOR).toContain(':hover');
    const src = css();
    const at = src.indexOf(SELECTOR);
    // Nothing between the guard and the rule may widen it to a resting state.
    const region = src.slice(src.lastIndexOf('@media (hover: hover)', at), at);
    expect(region).not.toMatch(/data-selected|data-today|aria-selected/);
  });

  it('is guarded for touch, where :hover sticks after a tap', () => {
    // What would stick is six days dimmed until the next tap. Under the guard
    // a touch device gets no recede at all, which is right — it has no pointer
    // to echo.
    const src = css();
    const rule = src.indexOf(SELECTOR);
    const guard = src.lastIndexOf('@media (hover: hover) and (pointer: fine)', rule);
    expect(guard, 'the recede lost its pointer guard').toBeGreaterThan(-1);
    expect(guard).toBeLessThan(rule);
    // And the guard actually closes AFTER the rule, so the rule is inside it.
    const close = src.indexOf('\n}', rule);
    expect(src.slice(guard, close)).toContain(SELECTOR);
  });

  it('fades briefly, on opacity alone, holding the return to rest', () => {
    // Untransitioned, a sweep across the week flickered: the flex gap between
    // two columns hovers neither, so all seven snapped back to full and down
    // again at every boundary. A fade alone only softens that, so the return
    // to rest is also held: the destination state's transition applies, and
    // only "nothing hovered" carries the delay.
    const src = css();
    const region = src.slice(src.indexOf('--day-recede:'), src.indexOf('@layer base {\n  * {'));
    expect(region.length).toBeGreaterThan(100);

    // Every transition in the recede's region is opacity-only and short —
    // anything else is main-thread work again.
    const decls = [...region.matchAll(/^\s*(transition[a-z-]*)\s*:\s*([^;]+);/gm)];
    expect(decls.length, 'the recede lost its fade').toBe(2);
    const timing = decls.map(([, prop, value]) => {
      expect(prop).toBe('transition');
      const m = value.trim().match(/^opacity\s+(\d+)ms\s+[a-z-]+(?:\s+(\d+)ms)?$/);
      expect(m, `the fade must transition opacity alone, got "${value}"`).not.toBeNull();
      const ms = Number(m![1]);
      expect(ms).toBeGreaterThanOrEqual(80);
      expect(ms).toBeLessThanOrEqual(250);
      return { ms, delay: Number(m![2] ?? 0) };
    });

    // The fade lives in its own block, pointer-guarded AND reduced-motion
    // gated, so reduced motion keeps the one-frame recede without an
    // override that has to win on order or specificity.
    const fadeAt = src.indexOf(
      '@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)'
    );
    expect(fadeAt, 'the fade escaped its guards').toBeGreaterThan(-1);
    const fade = src.slice(fadeAt, src.indexOf('\n}', fadeAt));
    expect(fade.match(/transition\s*:/g)).toHaveLength(2);

    // Rest is held (a gap crossing must not outlast it); within the week it
    // is not, or the column the pointer lands on would lag.
    const rest = fade.indexOf('[data-week-cols] > [data-week-col] {');
    const within = fade.indexOf('[data-week-cols]:has(> [data-week-col]:hover) > [data-week-col] {');
    expect(rest, 'the held return to rest is gone').toBeGreaterThan(-1);
    expect(within, 'the undelayed within-week fade is gone').toBeGreaterThan(-1);
    const [restT, withinT] = rest < within ? timing : [timing[1], timing[0]];
    expect(restT.delay).toBeGreaterThanOrEqual(60);
    expect(restT.delay).toBeLessThanOrEqual(150);
    expect(withinT.delay).toBe(0);

    expect(src).not.toMatch(/\[data-week-col\]\s*\*\s*\{/);
  });

  it('has one dial, a bare number at :root', () => {
    const m = css().match(/--day-recede:\s*([\d.]+)\s*;/);
    expect(m, 'the --day-recede dial is gone').not.toBeNull();
    const v = Number(m![1]);
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(1);
  });
});

describe('the Buckets day header', () => {
  it('rests at full surface and ink strength', () => {
    // Its `bg-surface-2/60`, `text-muted-foreground/70` and `text-foreground/70`
    // were the resting dim wearing a different hat.
    const { container } = mount(<WeekBuckets activeId={null} />);
    const headers = [...container.querySelectorAll('[data-testid="week-column-header"]')];
    expect(headers).toHaveLength(7);

    const unselected = headers.filter(
      (h) => h.closest('[data-testid="week-column"]')?.getAttribute('data-selected') === 'false'
    );
    expect(unselected).toHaveLength(6);
    for (const h of unselected) {
      expect(h.className).toContain('bg-surface-2');
      for (const el of [h, ...h.querySelectorAll('*')]) {
        expect(el.className).not.toMatch(/(bg|text)-[a-z-]+\/\d/);
      }
    }
  });

  it('keeps a hover affordance, and one that can actually animate', () => {
    // `hover-wash` paints a background-image, which is not an interpolable
    // property — under `transition-colors` it popped where the old
    // `bg-surface-2/60 → bg-surface-2` faded. The wash is its own element
    // fading its own opacity instead.
    const { container } = mount(<WeekBuckets activeId={null} />);
    const unselected = [
      ...container.querySelectorAll('[data-testid="week-column-header"]'),
    ].filter(
      (h) => h.closest('[data-testid="week-column"]')?.getAttribute('data-selected') === 'false'
    ) as HTMLElement[];
    expect(unselected).toHaveLength(6);
    for (const h of unselected) {
      expect(h.className).not.toContain('hover-wash');
      expect(h.className).toContain('group/dayhdr');
      const wash = h.querySelector('[aria-hidden]');
      expect(wash, 'the header lost its hover wash element').not.toBeNull();
      expect(wash!.className).toContain('bg-accent');
      expect(wash!.className).toContain('transition-opacity');
      expect(wash!.className).toContain('group-hover/dayhdr:opacity-100');
      // The wash is absolutely positioned and comes first, so the labels have
      // to be positioned too or it would paint over today's lime date.
      for (const label of h.querySelectorAll('span:not([aria-hidden])')) {
        expect(label.className).toMatch(/(^|\s)relative(\s|$)/);
      }
    }
  });
});

describe('the now-marker and data-today agree', () => {
  afterEach(() => vi.useRealTimers());

  /**
   * `today` was date-fns `isToday`, which reads the MACHINE's calendar day,
   * while `nowY` is gated on `toDateStr(new Date(), userTimezone)`. One instant
   * spans 26 hours of offsets, so some timezone always disagrees with the
   * runner's — pick it rather than assuming the runner is UTC.
   */
  it('puts the marker in the column flagged data-today', () => {
    const instant = new Date('2026-08-26T21:00:00Z');
    vi.useFakeTimers();
    vi.setSystemTime(instant);

    const machineDay = toDateStr(instant, Intl.DateTimeFormat().resolvedOptions().timeZone);
    const tz = ['Pacific/Kiritimati', 'Pacific/Midway', 'UTC'].find(
      (z) => toDateStr(instant, z) !== machineDay
    )!;
    const userDay = toDateStr(instant, tz);

    seed({
      userTimezone: tz,
      selectedDate: instant,
      showCurrentTimeIndicator: true,
      tasks: [],
      items: [] as never,
    });

    const { container } = mount(<WeekSchedule activeId={null} />);
    const cols = columns(container);
    const marked = cols.filter((c) => c.querySelector('[class*="now-z"]'));
    const flagged = cols.filter((c) => c.getAttribute('data-today') === 'true');

    expect(marked, `no now-marker rendered for ${tz}`).toHaveLength(1);
    expect(flagged).toHaveLength(1);
    expect(flagged[0].getAttribute('data-date')).toBe(userDay);
    expect(marked[0]).toBe(flagged[0]);
  });
});

describe('Week × List is out of scope, and stays out', () => {
  it('has no day columns to emphasise', () => {
    // Same line lib/week-columns.ts draws with isScalableLayout: schedule and
    // buckets have day columns, list does not. There are no siblings in a
    // vertical agenda, and it dims nothing already.
    const { container } = mount(<WeekList />);
    expect(container.querySelectorAll('[data-testid="week-column"]')).toHaveLength(0);
  });
});
