import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NAV_DIRECTION_MS } from '@/lib/nav-commands';

/**
 * The day/week step (app/globals.css, "Day/week navigation"; goToDate in
 * lib/nav-commands.ts): a 14px glide plus a 0.18s fade from 15% (Kirby's pick
 * D, 2026-12-21). Read as text, the way planner-preview-css.test.ts reads its
 * section.
 *
 *  - The glide is short. The old 40px start read as a hop.
 *  - The fade is the accent rule's transient exception: it only ever rides the
 *    step classes, which goToDate takes off after NAV_DIRECTION_MS, so nothing
 *    dims at rest. Reduced motion turns both off.
 *  - Day × Schedule's hour labels ([data-nav-still]) play the opposite glide
 *    with the same timing, so they hold still.
 */

const src = readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8');
const start = src.indexOf('/* Day/week navigation');
const end = src.indexOf('/* A metadata figure turning over', start);
const rules = src.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');

describe('the day step', () => {
  it('glides 14px, not the old 40px hop', () => {
    expect(rules).toMatch(/slide-in-from-left\s*\{\s*from\s*\{\s*transform:\s*translateX\(-14px\)/);
    expect(rules).toMatch(/slide-in-from-right\s*\{\s*from\s*\{\s*transform:\s*translateX\(14px\)/);
    expect(rules).not.toMatch(/40px/);
  });

  it('fades in only on the step classes, and the classes outlast the motion', () => {
    expect(rules).toMatch(/\.animate-slide-in-from-left\s*\{[^}]*day-fade-in 0\.18s/);
    expect(rules).toMatch(/\.animate-slide-in-from-right\s*\{[^}]*day-fade-in 0\.18s/);
    // Only the keyframes carry an opacity; no resting rule does.
    expect(rules.replace(/@keyframes day-fade-in\s*\{[\s\S]*?\}\s*\}/, '')).not.toMatch(/opacity/);
    expect(NAV_DIRECTION_MS).toBeGreaterThan(260);
  });

  it('holds the schedule hour labels still with the opposite glide', () => {
    expect(rules).toMatch(/\.animate-slide-in-from-left \[data-nav-still\]\s*\{\s*animation:\s*slide-in-from-right 0\.26s/);
    expect(rules).toMatch(/\.animate-slide-in-from-right \[data-nav-still\]\s*\{\s*animation:\s*slide-in-from-left 0\.26s/);
  });

  it('turns everything off under reduced motion', () => {
    expect(rules).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*animate-slide-in-from-left[^}]*animation:\s*none/);
  });
});

describe('going back to today', () => {
  it('slides in from the side today lies on, and not at all from today', async () => {
    const { usePlannerStore } = await import('@/lib/planner-store');
    const { goToDay } = await import('@/lib/nav-commands');
    const today = new Date();
    const later = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3);
    const earlier = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 3);

    usePlannerStore.setState({ selectedDate: later, navDirection: null });
    goToDay(today);
    expect(usePlannerStore.getState().navDirection).toBe('right');

    usePlannerStore.setState({ selectedDate: earlier, navDirection: null });
    goToDay(today);
    expect(usePlannerStore.getState().navDirection).toBe('left');

    usePlannerStore.setState({ navDirection: null });
    goToDay(new Date());
    expect(usePlannerStore.getState().navDirection).toBeNull();
  });
});
