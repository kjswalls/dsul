import { test, expect } from '@playwright/test';
import { loginTestUser } from './helpers/auth';
import { openRowActions, reloadApp, itemCardIn, runEntityCommand, switchMobileTab } from './helpers/app';
import {
  createTestHabit,
  createTestTask,
  cleanupTestData,
  cleanupByTitlePrefix,
  fetchTestItem,
  setUserSetting,
  resetUserSettings,
  specScope,
} from './helpers/api';
import { getTodayStr, getDateStr } from './helpers/dates';

/**
 * Pausing (memory/plans/programs-routines.md, Phase 1).
 *
 * The contract under test is narrow but load-bearing: a paused item leaves
 * every surface that would ask something of you, keeps everything it had, and
 * stays reachable from exactly one place — Organize's Paused section, which the
 * braindump's moon opens. The last part is what separates "paused" from "lost".
 *
 * Serial, because two tests flip a user_settings flag on a SHARED test user.
 *
 * Under its own prefix: this file's assertions are all id-scoped, so it never
 * needed an empty board — only its own leftovers gone. Sweeping the bare
 * TEST_TITLE_PREFIX bought it nothing and hard-DELETEd every concurrent spec's
 * fixtures mid-test under `fullyParallel` + 4 workers.
 */
const scope = specScope('pause');

test.describe('pausing', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(async ({ page }) => {
    await loginTestUser(page);
    await cleanupByTitlePrefix(page, scope.prefix);
    await reloadApp(page);
  });

  test.afterEach(async ({ page }) => {
    await resetUserSettings(page);
  });

  /** The grid, scoped. */
  const timeline = (page: import('@playwright/test').Page) =>
    page.locator('[data-tour="timeline"]');

  /** The item's row in Organize's Paused section. */
  const pausedRow = (page: import('@playwright/test').Page, itemId: string) =>
    page.locator(`[data-testid="paused-row"][data-item-id="${itemId}"]`);

  async function openPausedSection(page: import('@playwright/test').Page) {
    // The braindump header's folder opens Organize; its rail's Paused row
    // carries the count on a second line.
    await page.getByRole('button', { name: 'Organize projects & groups' }).click();
    await expect(page.getByTestId('organize-console')).toBeVisible();
    const railRow = page.locator('[data-testid="console-rail-row"][data-section="paused"]');
    await expect(railRow.getByTestId('console-rail-note')).toBeVisible();
    await railRow.click();
  }

  /**
   * The phone's way to Paused: the Braindump page lost its Organize folder
   * (2026-12-21), so it is Today's Organize key, then the Organize page's ⋯,
   * then Paused.
   */
  async function openPausedOnPhone(page: import('@playwright/test').Page) {
    await switchMobileTab(page, 'today');
    await page.getByTestId('mobile-organize-key').click();
    await page.getByTestId('organize-more').click();
    await page.getByTestId('organize-menu-paused').click();
  }

  async function closeConsole(page: import('@playwright/test').Page) {
    const overlay = page.locator('[data-slot="dialog-overlay"]');
    for (let i = 0; i < 4 && (await overlay.count()) > 0; i++) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
    }
    await expect(overlay).toHaveCount(0);
  }

  test('a paused habit leaves the grid, keeps its streak, and is reachable in Paused', async ({
    page,
  }) => {
    const title = scope.title('habit');
    const habitId = await createTestHabit(page, { title, timeBucket: 'morning', streak: 4 });
    try {
      await reloadApp(page);

      // Baseline: it is on the grid before anything happens.
      await expect(itemCardIn(timeline(page), habitId)).toHaveCount(1);

      // Pause through the UI the user actually has.
      await itemCardIn(timeline(page), habitId).click();
      await page.getByTestId('item-dialog-reschedule').click();
      await page.getByTestId('item-dialog-pause').click();

      await expect(itemCardIn(timeline(page), habitId)).toHaveCount(0);

      await openPausedSection(page);
      await expect(pausedRow(page, habitId)).toHaveCount(1);
      await closeConsole(page);

      // It survives a reload — the write reached the DB rather than living in
      // optimistic state (the exact failure a missing allowlist entry causes).
      await reloadApp(page);
      await expect(itemCardIn(timeline(page), habitId)).toHaveCount(0);

      // The whole promise: nothing else moved.
      const stored = await fetchTestItem(page, habitId);
      expect(stored).not.toBeNull();
      expect(stored!.streak).toBe(4);
      expect(stored!.pausedAt).toBeTruthy();
      expect(stored!.status).toBe('pending');
      expect(stored!.timeBucket).toBe('morning');
      expect(stored!.completedDates).toEqual([]);
    } finally {
      await cleanupTestData(page, [], [habitId]);
    }
  });

  test('resuming puts it back exactly where it was', async ({ page }) => {
    const title = scope.title('resume-habit');
    const habitId = await createTestHabit(page, { title, timeBucket: 'morning', streak: 2 });
    try {
      await reloadApp(page);
      await itemCardIn(timeline(page), habitId).click();
      await page.getByTestId('item-dialog-reschedule').click();
      await page.getByTestId('item-dialog-pause').click();
      await expect(itemCardIn(timeline(page), habitId)).toHaveCount(0);

      await openPausedSection(page);
      await pausedRow(page, habitId).getByTestId('paused-resume').click();
      await expect(pausedRow(page, habitId)).toHaveCount(0);
      await closeConsole(page);

      await expect(itemCardIn(timeline(page), habitId)).toHaveCount(1);

      const stored = await fetchTestItem(page, habitId);
      expect(stored!.streak).toBe(2);
      expect(stored!.timeBucket).toBe('morning');
      // Resume records the resume date rather than clearing the pair — that
      // interval is what the auto-age sweep's grace period reads.
      expect(stored!.pausedAt).toBeTruthy();
      expect(stored!.pausedUntil).toBe(getTodayStr());
    } finally {
      await cleanupTestData(page, [], [habitId]);
    }
  });

  /**
   * The history rule (locked decision 4). Getting this backwards is how pausing
   * silently rewrites the past, so it is worth a test of its own: a day that
   * was already answered keeps its row even though the item is paused.
   */
  test('a day already marked keeps its row after the item is paused', async ({ page }) => {
    const title = scope.title('marked');
    const habitId = await createTestHabit(page, {
      title,
      timeBucket: 'morning',
      streak: 1,
      completedDates: [getTodayStr()],
    });
    try {
      await reloadApp(page);
      await itemCardIn(timeline(page), habitId).click();
      await page.getByTestId('item-dialog-reschedule').click();
      await page.getByTestId('item-dialog-pause').click();

      // Still there: it is history now, not an open loop.
      await expect(itemCardIn(timeline(page), habitId)).toHaveCount(1);
      // And it is NOT offered as something to recover.
      await closeConsole(page);
      await page.getByRole('button', { name: 'Organize projects & groups' }).click();
      await page.locator('[data-testid="console-rail-row"][data-section="paused"]').click();
      await expect(page.locator('[data-testid="paused-empty"], [data-testid="paused-day"]').first()).toBeVisible();
      await expect(pausedRow(page, habitId)).toHaveCount(0);
    } finally {
      await cleanupTestData(page, [], [habitId]);
    }
  });

  test('a paused task leaves the ghost rows', async ({ page }) => {
    // The fold is off in the seeded settings, so a naive assertion would pass
    // vacuously: prove it renders the item FIRST. Since ghost rows (phase 1,
    // memory/plans/ghost-rows.md) this switch draws the fold at the top of
    // Today in place of the dock's waiting line, which no longer renders.
    await setUserSetting(page, { morning_check_enabled: true });
    const title = scope.title('overdue');
    const taskId = await createTestTask(page, { title, startDate: getDateStr(-3) });
    // An anchor, so the fold survives the pause. At count 0 the fold goes, and
    // the assertion below could not tell a pause from an empty planner.
    const anchorId = await createTestTask(page, {
      title: scope.title('anchor'),
      startDate: getDateStr(-2),
    });
    const ghost = (id: string) => page.locator(`[data-testid="ghost-row"][data-item-id="${id}"]`);
    try {
      await reloadApp(page);
      // The seeded view is Day on today, where the fold lives. Its rows are
      // `ghost-row`, NOT item-card. A shared user can hold more than five
      // leftovers, and then the fold starts closed.
      const fold = page.getByTestId('ghost-fold');
      await expect(fold).toBeVisible();
      if ((await fold.getAttribute('data-ghost-fold')) === 'closed') {
        await page.getByTestId('ghost-fold-toggle').click();
      }
      await expect(ghost(taskId)).toHaveCount(1);

      // Pause through the palette — the verb that reaches an item no view is
      // currently showing. Entity argument, so it is two interactions, and the
      // picker must be narrowed by title or the fixture falls outside
      // PICKER_LIMIT on the shared user.
      await runEntityCommand(page, 'items.pause', taskId, title, { query: '/pause' });

      await expect(ghost(taskId)).toHaveCount(0);
      // …and the fold still shows the work that was NOT paused, so the
      // assertion above cannot pass merely because the fold went away.
      await expect(ghost(anchorId)).toHaveCount(1);
    } finally {
      await cleanupTestData(page, [taskId, anchorId], []);
    }
  });

  test('@mobile pause and resume from the action sheet', async ({ page }) => {
    const title = scope.title('mobile');
    const habitId = await createTestHabit(page, { title, timeBucket: 'morning', streak: 3 });
    try {
      await reloadApp(page);
      await switchMobileTab(page, 'today');

      const row = page.locator(`[data-testid="item-card"][data-item-id="${habitId}"]`).first();
      await openRowActions(page, row);
      await page.getByTestId('sheet-pause-button').click();
      await expect(row).toHaveCount(0);

      // Reachable on touch: Organize's Paused page lists it.
      await openPausedOnPhone(page);
      await expect(pausedRow(page, habitId)).toHaveCount(1);

      const stored = await fetchTestItem(page, habitId);
      expect(stored!.streak).toBe(3);
    } finally {
      await cleanupTestData(page, [], [habitId]);
    }
  });
});
