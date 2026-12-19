import { test, expect } from '@playwright/test';
import { loginTestUser } from './helpers/auth';
import { cleanupByTitlePrefix, createTestTask, specScope } from './helpers/api';
import { getTodayStr } from './helpers/dates';
import { reloadApp } from './helpers/app';

/**
 * In a browser tab, Today scrolls the PAGE, so Edge and Safari can shrink
 * their own bars (lib/phone-page-scroll.ts). What this pins that the unit
 * suite cannot: real layout. The document grows past the screen, the view's
 * ScrollArea stops scrolling, the header and the bar stay on screen as the
 * page scrolls, and the bar still folds on that scroll.
 *
 * The mobile project is Chromium with iPhone metrics, never installed, so it
 * is the browser-tab case.
 */

const scope = specScope('page-scroll');

test.describe('Today scrolls the page in a browser tab @mobile', () => {
  test.afterEach(async ({ page }) => {
    await cleanupByTitlePrefix(page, scope.prefix);
  });

  test('the page scrolls, the header and bar stay put, and the bar folds', async ({ page }) => {
    await loginTestUser(page);
    const today = getTodayStr();
    for (let i = 0; i < 24; i++) {
      await createTestTask(page, {
        title: scope.title(`row ${String(i).padStart(2, '0')}`),
        startDate: today,
        isScheduled: true,
        timeBucket: 'morning',
      });
    }
    await reloadApp(page);

    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-m-page-scroll', '');

    const tall = await page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight);
    expect(tall).toBeGreaterThan(200);

    const dock = page.getByTestId('mobile-dock');
    const dockBefore = await dock.boundingBox();
    const viewportScrolls = () =>
      page.evaluate(() => {
        const port = document.querySelector<HTMLElement>('[data-m-view] [data-slot="scroll-area-viewport"]');
        return port ? port.scrollHeight > port.clientHeight + 1 : false;
      });
    expect(await viewportScrolls()).toBe(false);

    // A real wheel, not only scrollTo: scrollTo moves even a locked root.
    await page.mouse.move(195, 420);
    await page.mouse.wheel(0, 60);
    await page.waitForTimeout(50);
    await page.mouse.wheel(0, 180);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
    await expect(page.getByTestId('mobile-dock')).toHaveAttribute('data-folded', '');

    // Pinned: the bar's bottom edge is where it was before the page moved.
    const dockAfter = await dock.boundingBox();
    expect(Math.round(dockAfter!.y + dockAfter!.height)).toBe(Math.round(dockBefore!.y + dockBefore!.height));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);

    // Back to the top opens it again.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByTestId('mobile-dock')).not.toHaveAttribute('data-folded', '');
  });
});
