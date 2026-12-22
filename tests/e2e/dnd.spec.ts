import { test, expect } from '@playwright/test';
import { loginTestUser } from './helpers/auth';
import { TEST_TITLE_PREFIX } from './helpers/env';
import {
  createTestTask,
  createTestHabit,
  createTestRoutine,
  cleanupTestCollections,
  cleanupTestData,
  cleanupByTitlePrefix,
  fetchTestTask,
  testTitle,
} from './helpers/api';
import { getTodayStr } from './helpers/dates';
import { dragTo, dragItemToBucket, pressPoint } from './helpers/dnd';
import { reloadApp, itemCard, bucket } from './helpers/app';

/**
 * ACCEPTANCE GATE for the droppable-ID contract in lib/dnd/CONTRACT.md.
 *
 * The stable hooks these assert against:
 *   [data-dnd-bucket="{bucket}"]   bucket section container
 *   [data-dnd-id="{id}"]           every contract droppable, by its id
 *   [data-dnd-over="true"]         that droppable currently reporting hover
 *
 * Views may restyle and restructure freely but MUST keep these attributes on the
 * equivalent droppables. Do not change the id grammar without updating CONTRACT.md
 * and this spec together.
 *
 * `data-dnd-over` is new and load-bearing: it is what lets a drag wait for the app
 * to confirm the drop target instead of sleeping. See helpers/dnd.ts, which also
 * records why geometry aiming alone cannot be made reliable here.
 */
test.describe('Drag and drop flows', { tag: '@exclusive-dnd' }, () => {
  // Serial, on a CLEARED board.
  //
  // These are the geometry-sensitive tests. closestCenter resolves drops by
  // comparing rect CENTRES, and which zones exist at all is data-dependent:
  // scheduled:{bucket}:empty only renders when the bucket has no timed items, and
  // the height of unscheduled:{bucket} depends on how many untimed rows sit in it.
  // So leftovers from other specs silently move every centre on the board and a
  // drop lands one zone off. Sweeping the suite-prefixed fixtures first makes the
  // geometry a function of this test alone.
  //
  // THE SWEEP IS BARE ON PURPOSE, and it is the one place in the suite where that
  // is correct: this file needs an EMPTY board, not merely its own rows gone, so
  // a per-spec prefix would not buy it anything. What made it destructive was
  // running CONCURRENTLY with specs whose fixtures it was deleting. It no longer
  // does — the `@exclusive-dnd` tag puts this file in its own project, which
  // `dependencies` sequences after every other project has finished (see
  // playwright.config.ts). Nothing else is running when this sweep fires.
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(async ({ page }) => {
    await loginTestUser(page);
    await cleanupByTitlePrefix(page, TEST_TITLE_PREFIX);
    await reloadApp(page);
  });

  test('dragging a task to a neighbouring bucket reassigns it and persists', async ({ page }) => {
    const taskId = await createTestTask(page, {
      title: testTitle('dnd_bucket'),
      startDate: getTodayStr(),
      isScheduled: true,
      timeBucket: 'morning',
    });

    try {
      await reloadApp(page);
      await expect(itemCard(page, taskId)).toBeVisible();
      await expect(itemCard(page, taskId)).toHaveAttribute('data-bucket', 'morning');

      await dragItemToBucket(page, taskId, 'afternoon');

      await expect(itemCard(page, taskId)).toHaveAttribute('data-bucket', 'afternoon');
      await expect(bucket(page, 'afternoon').locator(`[data-item-id="${taskId}"]`)).toHaveCount(1);
      await expect(bucket(page, 'morning').locator(`[data-item-id="${taskId}"]`)).toHaveCount(0);

      // Persisted, not just optimistic.
      await reloadApp(page);
      await expect(itemCard(page, taskId)).toHaveAttribute('data-bucket', 'afternoon');
      const persisted = await fetchTestTask(page, taskId);
      expect(persisted?.timeBucket).toBe('afternoon');
    } finally {
      await cleanupTestData(page, [taskId]);
    }
  });

  test('dropping a task on a timed zone schedules it with a time', async ({ page }) => {
    // The two bucket droppables differ in what they WRITE, not in where the row
    // lands: unscheduled:{bucket} leaves startTime empty, scheduled:{bucket}:empty
    // fills it from inferDropTime. Invisible in the list, so it needs asserting.
    const taskId = await createTestTask(page, {
      title: testTitle('dnd_timed'),
      startDate: getTodayStr(),
      isScheduled: true,
      timeBucket: 'morning',
    });

    try {
      await reloadApp(page);
      await expect(itemCard(page, taskId)).toHaveAttribute('data-start-time', '');

      await dragItemToBucket(page, taskId, 'afternoon', 'timed');

      await expect(itemCard(page, taskId)).toHaveAttribute('data-bucket', 'afternoon');
      await expect(itemCard(page, taskId)).toHaveAttribute('data-start-time', /^\d{2}:\d{2}$/);

      const persisted = await fetchTestTask(page, taskId);
      expect(persisted?.startTime).toMatch(/^\d{2}:\d{2}$/);
      expect(persisted?.timeBucket).toBe('afternoon');
    } finally {
      await cleanupTestData(page, [taskId]);
    }
  });

  test('dragging a task to the braindump unschedules it', async ({ page }) => {
    const taskId = await createTestTask(page, {
      title: testTitle('dnd_unschedule'),
      startDate: getTodayStr(),
      isScheduled: true,
      timeBucket: 'morning',
    });

    try {
      await reloadApp(page);
      await expect(itemCard(page, taskId)).toBeVisible();

      await dragTo(page, itemCard(page, taskId), page.locator('[data-dnd-id="sidebar"]'), {
        scrollHint: page.getByTestId('braindump'),
      });

      await expect(bucket(page, 'morning').locator(`[data-item-id="${taskId}"]`)).toHaveCount(0);
      await expect(
        page.getByTestId('braindump').locator(`[data-item-id="${taskId}"]`)
      ).toHaveCount(1);

      // Same race as the scheduling drag below — poll the row before reloading,
      // or the reload can abort the unscheduling PATCH and re-read a task that
      // is still scheduled.
      await expect
        .poll(async () => (await fetchTestTask(page, taskId))?.isScheduled)
        .toBe(false);

      await reloadApp(page);
      const persisted = await fetchTestTask(page, taskId);
      expect(persisted?.isScheduled).toBe(false);
    } finally {
      await cleanupTestData(page, [taskId]);
    }
  });

  test('dragging a repeating task to the braindump leaves it where it is', async ({ page }) => {
    // The sidebar row of lib/dnd/CONTRACT.md: a task on the canvas goes back
    // only where Move to Braindump would take it (lib/block-moves.ts, the rule
    // the iPhone shares). A series' start date is its anchor, so it stays on
    // its day, and nothing is written.
    const today = getTodayStr();
    const taskId = await createTestTask(page, {
      title: testTitle('dnd_series_stays'),
      repeatFrequency: 'daily',
      startDate: today,
      isScheduled: true,
      timeBucket: 'morning',
    });

    try {
      await reloadApp(page);
      await expect(itemCard(page, taskId)).toHaveAttribute('data-bucket', 'morning');

      await dragTo(page, itemCard(page, taskId), page.locator('[data-dnd-id="sidebar"]'), {
        scrollHint: page.getByTestId('braindump'),
      });

      // The drag has ended (the zone no longer reports hover), so a write the
      // drop made would already be on screen.
      await expect(page.locator('[data-dnd-id="sidebar"]')).toHaveAttribute('data-dnd-over', 'false');
      await expect(bucket(page, 'morning').locator(`[data-item-id="${taskId}"]`)).toHaveCount(1);
      await expect(
        page.getByTestId('braindump').locator(`[data-item-id="${taskId}"]`)
      ).toHaveCount(0);

      // And nothing reaches the server: the row reads the same a few times
      // over, then after a reload.
      for (let i = 0; i < 3; i++) {
        await page.waitForTimeout(300);
        const stored = await fetchTestTask(page, taskId);
        expect(stored?.isScheduled).toBe(true);
        expect(stored?.startDate).toBe(today);
      }
      await reloadApp(page);
      await expect(itemCard(page, taskId)).toHaveAttribute('data-bucket', 'morning');
      const persisted = await fetchTestTask(page, taskId);
      expect(persisted?.timeBucket).toBe('morning');
      expect(persisted?.startDate).toBe(today);
    } finally {
      await cleanupTestData(page, [taskId]);
    }
  });

  test('dragging a braindump task into a bucket schedules it there', async ({ page }) => {
    const taskId = await createTestTask(page, {
      title: testTitle('dnd_schedule'),
      isScheduled: false,
    });

    try {
      await reloadApp(page);
      await expect(
        page.getByTestId('braindump').locator(`[data-item-id="${taskId}"]`)
      ).toHaveCount(1);

      await dragItemToBucket(page, taskId, 'morning');

      await expect(bucket(page, 'morning').locator(`[data-item-id="${taskId}"]`)).toHaveCount(1);
      await expect(
        page.getByTestId('braindump').locator(`[data-item-id="${taskId}"]`)
      ).toHaveCount(0);

      // The two assertions above prove the OPTIMISTIC render — dnd-kit's drop
      // handler calls updateItem, which sets the store and fires its PATCH
      // fire-and-forget (`.catch(console.error)`). Reloading straight after can
      // abort that request in flight, and the reload then re-reads the row the
      // drag never changed. Poll the stored value first, so the reload below is
      // proving durability rather than racing the write that creates it.
      await expect
        .poll(async () => (await fetchTestTask(page, taskId))?.isScheduled)
        .toBe(true);

      await reloadApp(page);
      const persisted = await fetchTestTask(page, taskId);
      expect(persisted?.isScheduled).toBe(true);
      expect(persisted?.timeBucket).toBe('morning');
      expect(persisted?.startDate).toBe(getTodayStr());
    } finally {
      await cleanupTestData(page, [taskId]);
    }
  });

  test('every contract droppable exists and reports its own hover state', async ({ page }) => {
    // Guards the DOM markers themselves, which CONTRACT.md nominates as the change
    // gate. Three contract droppables used to emit no attribute at all, so a drop
    // could silently resolve to one of them and no test could tell — and because
    // collision is closestCenter, that near-miss is the likely failure, not a rare
    // one.
    const taskId = await createTestTask(page, {
      title: testTitle('dnd_contract'),
      startDate: getTodayStr(),
      isScheduled: true,
      timeBucket: 'morning',
    });

    try {
      await reloadApp(page);
      const row = itemCard(page, taskId);
      await row.scrollIntoViewIfNeeded();
      const at = await pressPoint(row);

      // Start a drag so the drag-only droppables mount, then inventory them.
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      try {
        await page.mouse.move(at.x + 12, at.y, { steps: 3 });
        // Morning's own untimed section exists without a drag (it holds this
        // row), so wait on one that only a live drag mounts.
        await expect(page.locator('[data-dnd-id="unscheduled:evening"]')).toBeAttached();

        const ids = await page
          .locator('[data-dnd-id]')
          .evaluateAll((els) => els.map((e) => e.getAttribute('data-dnd-id')));

        for (const b of ['anytime', 'morning', 'afternoon', 'evening']) {
          expect(ids, `bare bucket droppable "${b}" missing`).toContain(b);
          expect(ids, `unscheduled:${b} missing`).toContain(`unscheduled:${b}`);
        }
        expect(ids, 'sidebar droppable missing').toContain('sidebar');

        // Every droppable must carry the hover marker, or a drag cannot wait on it.
        const withoutOver = await page
          .locator('[data-dnd-id]:not([data-dnd-over])')
          .evaluateAll((els) => els.map((e) => e.getAttribute('data-dnd-id')));
        expect(withoutOver, 'droppables missing data-dnd-over').toEqual([]);
      } finally {
        await page.mouse.up();
      }
    } finally {
      await cleanupTestData(page, [taskId]);
    }
  });

  test('dragging an untimed row above its neighbour reorders it and persists', async ({ page }) => {
    // Drag to reorder (lib/reorder.ts): inside the row's own section a drop
    // that changes its place writes `order`, and nothing else.
    const firstId = await createTestTask(page, {
      title: testTitle('reorder_first'),
      startDate: getTodayStr(),
      isScheduled: true,
      timeBucket: 'morning',
      order: 1,
    });
    const secondId = await createTestTask(page, {
      title: testTitle('reorder_second'),
      startDate: getTodayStr(),
      isScheduled: true,
      timeBucket: 'morning',
      order: 2,
    });

    try {
      await reloadApp(page);
      const first = itemCard(page, firstId);
      const second = itemCard(page, secondId);
      await expect(second).toBeVisible();
      const idsInMorning = () =>
        bucket(page, 'morning').locator('[data-testid="item-card"]').evaluateAll((els) =>
          els.map((el) => el.getAttribute('data-item-id'))
        );
      expect(await idsInMorning()).toEqual([firstId, secondId]);

      // Both rows are in the user's own order, so both carry the grip.
      await expect(first).toHaveAttribute('data-movable', 'true');
      await expect(second).toHaveAttribute('data-movable', 'true');

      // Pressed at the title's start: the row's middle holds its hover controls,
      // which swallow a press (helpers/dnd.ts pressPoint).
      const from = await pressPoint(second);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x, from.y - 8, { steps: 4 });
      // Measured AFTER activation: an empty bucket opens its drop slot the
      // moment a drag starts (CONTRACT.md), which moves every card below it.
      const to = (await first.boundingBox())!;
      await page.mouse.move(from.x, to.y + 4, { steps: 12 });
      await expect(page.getByTestId('reorder-line')).toBeVisible();
      await page.mouse.up();

      await expect.poll(idsInMorning).toEqual([secondId, firstId]);
      await reloadApp(page);
      await expect.poll(idsInMorning).toEqual([secondId, firstId]);
      // Still a morning row with no time: a reorder moves nothing else.
      const persisted = await fetchTestTask(page, secondId);
      expect(persisted?.timeBucket).toBe('morning');
      expect(persisted?.startTime ?? null).toBeNull();
    } finally {
      await cleanupTestData(page, [firstId, secondId]);
    }
  });

  test('rows part inside an open routine fold, a task member among habits included, and the copy shows at home', async ({ page }) => {
    // Kirby, 2026-12-21: a fold's rows stopped parting. A routine is one order
    // (its own), so a task member moves among the habits, and a row that
    // cannot move stays put while the others trade places (lib/dnd/part-rows.ts).
    const habit = (label: string) =>
      createTestHabit(page, { title: testTitle(label), timeBucket: 'morning' });
    const a = await habit('fold_a');
    const t = await createTestTask(page, {
      title: testTitle('fold_task'),
      startDate: getTodayStr(),
      isScheduled: true,
      timeBucket: 'morning',
    });
    const b = await habit('fold_b');
    const c = await habit('fold_c');
    await createTestRoutine(page, { name: testTitle('fold_routine'), itemIds: [a, t, b, c] });

    try {
      await reloadApp(page);
      const fold = page.getByTestId('routine-fold').first();
      await expect(fold).toBeVisible();
      if ((await fold.getAttribute('data-open')) !== 'true') await fold.getByTestId('routine-fold-head').click();
      const rowA = itemCard(page, a);
      await expect(itemCard(page, c)).toBeVisible();
      const slid = (id: string) =>
        itemCard(page, id).evaluate((el) => (el as HTMLElement).style.transform);

      const from = await pressPoint(rowA);
      const h = (await rowA.boundingBox())!.height;
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x, from.y + 8, { steps: 4 });
      // Back over its own place: nothing slides, the faded copy is there.
      await page.mouse.move(from.x, from.y + 1, { steps: 2 });
      await expect(fold.locator('[data-part-ghost]')).toHaveCount(1);
      expect(await slid(t)).toBe('');
      // Two rows down: the task and the next habit slide up a row each.
      await page.mouse.move(from.x, from.y + h * 1.6, { steps: 8 });
      await expect.poll(() => slid(t)).toBe(`translateY(-${h}px)`);
      await expect.poll(() => slid(b)).toBe(`translateY(-${h}px)`);
      expect(await slid(c)).toBe('');
      await page.mouse.up();

      const order = () =>
        fold.locator('[data-testid="item-card"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-item-id')));
      await expect.poll(order).toEqual([t, b, a, c]);
    } finally {
      await cleanupTestData(page, [a, t, b, c]);
      await cleanupTestCollections(TEST_TITLE_PREFIX);
    }
  });

  test('a list row carried onto the braindump lights only the braindump, and lands there', async ({ page }) => {
    // Kirby, 2026-12-21: grabbed near its right end, a row reached the
    // braindump while the pointer was still in the list's grip gutter, so the
    // list kept its reorder line and copy beside the braindump's landing line,
    // and the list's reorder won the drop.
    const ids: string[] = [];
    for (const n of ['a', 'b', 'c']) {
      ids.push(await createTestTask(page, { title: testTitle(`bd_${n}`), startDate: getTodayStr(), isScheduled: true, timeBucket: 'morning' }));
    }
    try {
      await reloadApp(page);
      await page.getByRole('button', { name: 'Layout', exact: true }).click();
      await page.getByRole('menuitem', { name: 'List' }).click();
      const row = itemCard(page, ids[1]);
      await expect(row).toBeVisible();
      const box = (await row.boundingBox())!;
      const from = { x: box.x + box.width - 260, y: box.y + box.height / 2 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 10, from.y, { steps: 3 });
      await page.mouse.move(box.x - 10, from.y, { steps: 20 });
      await expect(page.locator('[data-dnd-id="sidebar"][data-dnd-over="true"]')).toHaveCount(1);
      await expect(page.getByTestId('braindump-landing')).toHaveCount(1);
      await expect(page.getByTestId('reorder-line')).toHaveCount(0);
      await expect(page.locator('[data-part-ghost]')).toHaveCount(0);
      await page.mouse.up();
      await expect(page.getByTestId('braindump').locator(`[data-item-id="${ids[1]}"]`)).toHaveCount(1);
    } finally {
      await cleanupTestData(page, ids);
    }
  });

  test('a habit carried onto the braindump is set aside there, and comes back on a day', async ({ page }) => {
    // Kirby, 2026-12-22: a habit dropped on the braindump shows there as a
    // habit, off the days until it is dragged back onto one.
    const title = testTitle('bd_habit');
    const habitId = await createTestHabit(page, { title, repeatFrequency: 'daily', timeBucket: 'morning' });
    // The day's own Paused line names it too (#798), with a Resume key.
    const resumeKey = page.getByRole('button', { name: `Resume ${title}` });
    const ids = [habitId];
    try {
      await reloadApp(page);
      await page.getByRole('button', { name: 'Layout', exact: true }).click();
      await page.getByRole('menuitem', { name: 'List' }).click();
      const row = itemCard(page, habitId);
      await expect(row).toBeVisible();
      let box = (await row.boundingBox())!;
      let from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 10, from.y, { steps: 3 });
      const sidebar = (await page.getByTestId('sidebar-column').boundingBox())!;
      await page.mouse.move(sidebar.x + sidebar.width / 2, sidebar.y + sidebar.height / 2, { steps: 20 });
      await expect(page.getByTestId('braindump-landing')).toHaveText(title);
      await page.mouse.up();

      // A row of the list, no Paused heading (Display's Group paused is off).
      const parked = page.getByTestId('braindump').locator(`[data-item-id="${habitId}"]`);
      await expect(parked).toHaveCount(1);
      await expect(resumeKey).toHaveCount(1);

      // Back onto the day: it resumes, and leaves the braindump.
      box = (await parked.boundingBox())!;
      from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const day = (await page.locator('[data-dnd-id^="list:"]').first().boundingBox())!;
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 10, from.y, { steps: 3 });
      await page.mouse.move(day.x + day.width / 2, day.y + Math.min(day.height / 2, 200), { steps: 20 });
      await page.mouse.up();
      await expect(parked).toHaveCount(0);
      await expect(resumeKey).toHaveCount(0);
      await expect(itemCard(page, habitId)).toBeVisible();
    } finally {
      await cleanupTestData(page, ids);
    }
  });
});
