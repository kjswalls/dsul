import { test, expect, type Page } from '@playwright/test';
import { loginTestUser } from './helpers/auth';
import { completeButton, expectCompleted, gotoApp, itemCard, runCommand } from './helpers/app';
import {
  cleanupByTitlePrefix,
  cleanupTestCollections,
  cleanupTestLabels,
  createTestTask,
  fetchTestCollections,
  fetchTestTask,
  patchTestTask,
  specScope,
} from './helpers/api';
import { getTodayStr } from './helpers/dates';
import { testEnv } from './helpers/env';
import { passwordGrant, sessionCookies } from './helpers/session';

/**
 * dsul with no network at all (memory/plans/offline.md, step 2): the page opens
 * from the service worker, the planner from this browser's own copy, what is
 * done there is kept, and the server gets it when there is a network again.
 *
 * Needs a production build: `next dev` has no service worker (next.config.mjs),
 * so on a dev server these skip. CI builds; `E2E_BUILT=1` says a server you
 * started yourself is one.
 */
const scope = specScope('offline');

test.describe.configure({ mode: 'serial', timeout: 120_000 });

/** The worker in charge of the page, with the planner's own page kept. */
async function shellKept(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    if (!(await navigator.serviceWorker?.getRegistration())) {
      await navigator.serviceWorker?.register('/sw.js').catch(() => {});
    }
    const until = performance.now() + 20_000;
    while (performance.now() < until) {
      if (navigator.serviceWorker?.controller) {
        for (const name of await caches.keys()) {
          if (!name.startsWith('dsul-shell-')) continue;
          const cache = await caches.open(name);
          if ((await cache.match('/')) && (await cache.match('/item/_')) && (await cache.match('/settings?payload'))) return true;
        }
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return false;
  });
}

/** The planner written to this browser: the copy an offline opening is made from. */
async function copyKept(page: Page, title: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          (wanted) =>
            new Promise<boolean>((resolve) => {
              const open = indexedDB.open('dsul-planner-cache');
              open.onerror = () => resolve(false);
              open.onsuccess = () => {
                const db = open.result;
                if (!db.objectStoreNames.contains('snapshots')) {
                  db.close();
                  return resolve(false);
                }
                const all = db.transaction('snapshots').objectStore('snapshots').getAll();
                all.onsuccess = () => {
                  db.close();
                  resolve(JSON.stringify(all.result).includes(wanted));
                };
              };
            }),
          title
        ),
      { timeout: 20_000 }
    )
    .toBe(true);
}

test.beforeEach(() => {
  test.skip(!process.env.CI && process.env.E2E_BUILT !== '1', 'needs a production build');
});

test.afterEach(async ({ page }) => {
  await page.context().setOffline(false);
  await cleanupByTitlePrefix(page, scope.title(''));
  await cleanupTestLabels(scope.prefix);
  await cleanupTestCollections(scope.prefix);
});

async function seed(page: Page, name: string): Promise<{ id: string; title: string }> {
  await loginTestUser(page);
  const title = scope.title(name);
  const id = await createTestTask(page, { title, startDate: getTodayStr(), isScheduled: true, timeBucket: 'morning' });
  await gotoApp(page);
  await expect(itemCard(page, id)).toBeVisible();
  expect(await shellKept(page)).toBe(true);
  await copyKept(page, title);
  return { id, title };
}

test('opens with no network, keeps a tick, and syncs both ways when it is back', async ({ page, context }) => {
  const { id } = await seed(page, 'tick');
  const other = scope.title('other');
  const otherId = await createTestTask(page, {
    title: other,
    startDate: getTodayStr(),
    isScheduled: true,
    timeBucket: 'morning',
  });

  await context.setOffline(true);
  await page.reload();
  await expect(itemCard(page, id)).toBeVisible();
  await completeButton(page, id).click();
  await expectCompleted(page, id, true);
  await expect(page.getByTestId('saved-here')).toHaveText('Saved on this device', { timeout: 20_000 });

  // Again, with the tick only on this device.
  await page.reload();
  await expectCompleted(page, id, true);

  await context.setOffline(false);
  await expect(itemCard(page, otherId)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('saved-here')).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(async () => (await fetchTestTask(page, id))?.status, { timeout: 20_000 }).toBe('completed');
});

test('an item page opens with no network, and what changed elsewhere lands after', async ({ page, context }) => {
  const { id, title } = await seed(page, 'page');
  await context.setOffline(true);
  await page.goto(`/item/${id}`);
  await expect(page.getByText(title).first().or(page.locator(`input[value="${title}"], textarea`).first())).toBeVisible();

  await context.setOffline(false);
  const renamed = scope.title('renamed elsewhere');
  await patchTestTask(page, id, { title: renamed });
  await page.goto('/');
  await expect(itemCard(page, id)).toContainText(renamed, { timeout: 30_000 });
});

test('moves between pages with no network without loading the app again', async ({ page, context }) => {
  const { id, title } = await seed(page, 'moves');
  await context.setOffline(true);
  await page.reload();
  await page.evaluate(() => Object.assign(window, { samePage: true }));
  const samePage = () => page.evaluate(() => 'samePage' in window);

  // What every link and button in the app comes down to.
  const move = (to: string) =>
    page.evaluate((path) => (window as unknown as { next: { router: { push(to: string): void } } }).next.router.push(path), to);

  await move('/settings');
  await expect(page).toHaveURL(/\/settings/);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(itemCard(page, id)).toBeVisible();
  expect(await samePage()).toBe(true);

  await move(`/item/${id}`);
  await expect(page).toHaveURL(new RegExp(`/item/${id}$`));
  // The planner is kept behind the page, hidden, with the same title in its row.
  await expect(page.getByTestId('item-dialog-title-input').filter({ visible: true })).toHaveValue(title);
  expect(await samePage()).toBe(true);
});

test('opens at once with a sign-in past its hour, which nothing can refresh', async ({ page, context }) => {
  const env = testEnv();
  const { id } = await seed(page, 'expired');
  const session = await passwordGrant(env.supabaseUrl, env.anonKey, env.email, env.password);
  const past = Math.floor(new Date().getTime() / 1000) - 3_600;
  await context.addCookies(sessionCookies(env.supabaseUrl, { ...session, expires_at: past }));

  await context.setOffline(true);
  await page.reload();
  await expect(itemCard(page, id)).toBeVisible({ timeout: 8_000 });
  await completeButton(page, id).click();
  await expectCompleted(page, id, true);
  // Long enough for the refresh to be given up on: nobody is sent to sign in.
  await page.waitForTimeout(35_000);
  await expectCompleted(page, id, true);

  await context.setOffline(false);
  await expect.poll(async () => (await fetchTestTask(page, id))?.status, { timeout: 60_000 }).toBe('completed');
});

test('a project and a routine made with no network outlive a reload and reach the server', async ({ page, context }) => {
  await seed(page, 'containers');
  const project = scope.title('Garden');
  const routine = scope.title('Evening');
  const pane = async (tab: string) => {
    await runCommand(page, 'app.categories', { query: '/projects' });
    await page.getByRole('tab', { name: tab }).click();
  };

  await context.setOffline(true);
  await page.reload();
  await pane('Projects');
  await page.getByTestId('project-new').click();
  await page.getByTestId('project-new-name').fill(project);
  await page.getByTestId('project-add').click();
  const id = await page.getByTestId('project-detail').getAttribute('data-project-id');
  await page.getByRole('tab', { name: 'Routines' }).click();
  await page.getByTestId('routine-new').click();
  await page.getByTestId('routine-new-name').fill(routine);
  await page.getByTestId('routine-add').click();
  await expect(page.getByTestId('routine-detail')).toBeVisible();

  // Only on this device, and still there.
  await expect(page.getByTestId('saved-here').first()).toBeAttached({ timeout: 20_000 });
  await page.reload();
  await pane('Projects');
  await expect(page.locator(`[data-testid="project-row"][data-project-id="${id}"]`)).toBeVisible();
  expect(await fetchTestCollections('routines', scope.prefix)).toEqual([]);

  await context.setOffline(false);
  await expect
    .poll(async () => (await fetchTestCollections('routines', scope.prefix)).map((r) => r.name), { timeout: 40_000 })
    .toEqual([routine]);
  await expect(page.getByTestId('saved-here')).toHaveCount(0, { timeout: 30_000 });
  await page.reload();
  await pane('Projects');
  await expect(page.locator(`[data-testid="project-row"][data-project-id="${id}"]`)).toBeVisible();
});
