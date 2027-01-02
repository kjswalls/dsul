import { test, expect, type CDPSession, type Page } from '@playwright/test';
import { loginTestUser } from './helpers/auth';
import { createTestTask, cleanupByTitlePrefix, specScope } from './helpers/api';
import { getTodayStr } from './helpers/dates';
import { itemCard, reloadApp } from './helpers/app';
import { gateAnswered, stubConnectedModel } from './helpers/ai';
import { holdPlannerLoad, waitForSnapshot } from './helpers/preview';

/**
 * Swiping between the phone's tabs (hooks/use-tab-swipe.ts) under real touch:
 * what the unit suite can't say is that the browser hands the swipe over (the
 * list under it scrolls), that a row's own swipe still wins, and that both
 * pages are really side by side while the finger is down.
 */

const scope = specScope('tab-swipe');

async function touches(page: Page): Promise<{
  down: (x: number, y: number) => Promise<void>;
  move: (x: number, y: number) => Promise<void>;
  up: () => Promise<void>;
}> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  return {
    down: async (x, y) => void (await send('touchStart', [{ x, y }])),
    move: async (x, y) => void (await send('touchMove', [{ x, y }])),
    up: async () => void (await send('touchEnd', [])),
  };
}

async function swipe(page: Page, from: number, to: number, y: number): Promise<void> {
  const t = await touches(page);
  await t.down(from, y);
  for (let i = 1; i <= 8; i++) await t.move(from + ((to - from) * i) / 8, y);
  await t.up();
}

test.describe('Swiping between tabs @mobile', () => {
  test.beforeEach(async ({ page }) => {
    await stubConnectedModel(page);
    const answered = gateAnswered(page);
    await loginTestUser(page);
    await answered;
  });

  test('open space changes tabs with both pages in view, and a row keeps its own swipe', async ({ page }) => {
    const title = scope.title('row');
    const id = await createTestTask(page, { title, startDate: getTodayStr(), isScheduled: true, timeBucket: 'morning' });
    try {
      const answered = gateAnswered(page);
      await reloadApp(page);
      await answered;
      // List, whose whole foot is open space (Buckets would walk its parts first).
      await page.getByTestId('header-date').click();
      await page.getByTestId('mobile-layout-list').click();
      await page.getByTestId('header-date').click();
      await expect(page.getByTestId('mobile-view-menu')).toHaveCount(0);
      await expect(itemCard(page, id)).toBeVisible();
      const pill = page.getByTestId('mobile-tab-pill');
      await expect(pill).toHaveAttribute('data-surface', 'today');
      const width = page.viewportSize()!.width;
      const open = 440;

      // Half way to Ask: Today has moved off by what Ask has come in by.
      const t = await touches(page);
      await t.down(300, open);
      for (const x of [280, 240, 200, 160]) await t.move(x, open);
      const today = page.locator('[data-tab-page="today"][data-testid="mobile-header"]');
      const ask = page.locator('[data-tab-page="chat"]');
      await expect(ask).toBeVisible();
      const [a, b] = [(await today.boundingBox())!, (await ask.boundingBox())!];
      expect(a.x).toBeLessThan(-50);
      expect(Math.abs(b.x - (a.x + width))).toBeLessThan(1);
      await t.move(140, open);
      await t.move(100, open);
      await t.up();
      await expect(pill).toHaveAttribute('data-surface', 'chat');
      await expect(today).toHaveCount(0);
      expect((await ask.boundingBox())!.x).toBe(0);

      // And back, then on to Braindump and back.
      await swipe(page, 90, 330, 300);
      await expect(pill).toHaveAttribute('data-surface', 'today');
      await expect(ask).toHaveCount(0);
      await swipe(page, 90, 330, open);
      await expect(pill).toHaveAttribute('data-surface', 'braindump');
      await expect(today).toHaveCount(0);
      await swipe(page, 330, 90, open);
      await expect(pill).toHaveAttribute('data-surface', 'today');
      await expect(page.getByTestId('braindump-sheet')).toBeHidden();

      // On the row, a short pull is the row's: no tab moves, and it springs back.
      const row = (await itemCard(page, id).boundingBox())!;
      await t.down(200, row.y + row.height / 2);
      for (const x of [185, 170, 155]) await t.move(x, row.y + row.height / 2);
      await expect(page.getByTestId('swipe-word')).toBeVisible();
      await expect(ask).toHaveCount(0);
      await t.up();
      await expect(pill).toHaveAttribute('data-surface', 'today');
      await expect(itemCard(page, id)).toBeVisible();
    } finally {
      await cleanupByTitlePrefix(page, title);
    }
  });

  for (const cached of [true, false]) {
    test(`works before the planner has loaded, over ${cached ? 'the cached planner' : 'the loading bars'}`, async ({ page }) => {
      const title = scope.title(`load-${cached}`);
      const id = await createTestTask(page, { title, startDate: getTodayStr(), isScheduled: true, timeBucket: 'morning' });
      try {
        // List, whose whole foot is open space.
        await page.getByTestId('header-date').click();
        await page.getByTestId('mobile-layout-list').click();
        await page.getByTestId('header-date').click();
        await reloadApp(page);
        await waitForSnapshot(page, (data) => data.items.some((item) => item.id === id), 'the snapshot never held the task');
        if (!cached) {
          // Nothing on disk to paint: the bars stay up until the load lands.
          await page.addInitScript(() => void indexedDB.deleteDatabase('dsul-planner-cache'));
        }
        const load = await holdPlannerLoad(page);
        const answered = gateAnswered(page);
        await page.reload();
        await load.requested;
        await answered;
        const root = page.getByTestId('view-root');
        await expect(root).toHaveAttribute('data-loaded', 'false');
        if (cached) await expect(root).toHaveAttribute('data-preview-edit', 'true');
        else await expect(page.locator('.planner-skeleton').first()).toBeVisible();

        const pill = page.getByTestId('mobile-tab-pill');
        await swipe(page, 300, 60, 440);
        await expect(pill).toHaveAttribute('data-surface', 'chat');
        await swipe(page, 90, 330, 300);
        await expect(pill).toHaveAttribute('data-surface', 'today');
        await swipe(page, 90, 330, 440);
        await expect(pill).toHaveAttribute('data-surface', 'braindump');
        await swipe(page, 330, 90, 440);
        await expect(pill).toHaveAttribute('data-surface', 'today');
        await expect(root).toHaveAttribute('data-loaded', 'false');
        load.release();
        await expect(root).toHaveAttribute('data-loaded', 'true');
      } finally {
        await cleanupByTitlePrefix(page, title);
      }
    });
  }
});
