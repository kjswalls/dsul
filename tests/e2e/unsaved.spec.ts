import { test, expect, type Page } from '@playwright/test';
import { loginTestUser } from './helpers/auth';
import { completeButton, expectCompleted, gotoApp, itemCard } from './helpers/app';
import { cleanupByTitlePrefix, createTestTask, specScope } from './helpers/api';
import { getTodayStr } from './helpers/dates';

/**
 * A change the server never answered (lib/unsaved.ts), in a real browser: it
 * stays on screen through a reload, the header says it is saved on this device,
 * and it reaches the server once, by itself, when the server answers again.
 *
 * Only WRITES are cut off. Opening the app with no network at all is step 2 of
 * memory/plans/offline.md.
 */
const scope = specScope('unsaved');

const WRITES = /\/rest\/v1\/(items\b|rpc\/set_item_)/;

async function cutWrites(page: Page): Promise<() => Promise<void>> {
  await page.route(WRITES, (route) => {
    const method = route.request().method();
    return method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? route.fallback() : route.abort('internetdisconnected');
  });
  return () => page.unroute(WRITES);
}

test.afterEach(async ({ page }) => {
  await cleanupByTitlePrefix(page, scope.title(''));
});

test('a tick made with no connection survives a reload and syncs by itself', async ({ page }) => {
  await loginTestUser(page);
  const id = await createTestTask(page, {
    title: scope.title('tick'),
    startDate: getTodayStr(),
    isScheduled: true,
    timeBucket: 'morning',
  });
  await gotoApp(page);
  await expect(itemCard(page, id)).toBeVisible();

  const mend = await cutWrites(page);
  await completeButton(page, id).click();
  await expectCompleted(page, id, true);
  await expect(page.getByTestId('saved-here')).toHaveText('Saved on this device', { timeout: 20_000 });

  await page.reload();
  await expectCompleted(page, id, true);
  await expect(page.getByTestId('saved-here')).toHaveText('Saved on this device', { timeout: 20_000 });

  await mend();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByTestId('saved-here')).toHaveCount(0, { timeout: 30_000 });

  // A fresh load with nothing kept is the server's own answer.
  await page.reload();
  await expectCompleted(page, id, true);
  await expect(page.getByTestId('saved-here')).toHaveCount(0);
});
