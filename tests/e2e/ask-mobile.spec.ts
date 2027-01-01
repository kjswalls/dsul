import { test, expect } from '@playwright/test';
import { loginTestUser } from './helpers/auth';
import { createTestTask, cleanupByTitlePrefix, specScope } from './helpers/api';
import { getTodayStr } from './helpers/dates';
import { reloadApp, itemCard, omnibar, switchMobileTab } from './helpers/app';
import {
  gateAnswered,
  pasteInto,
  stubAIGate,
  stubConnectedModel,
  STUB_GOOD_KEY,
} from './helpers/ai';

/**
 * Ask on the phone: the third surface, named "Ask" whoever answers, holds its
 * own stack (components/mobile/ask-tab.tsx). What this pins that the unit
 * suite cannot: the real shell, the real mode sheet, and the openEditFor
 * interception, which pushes an item opened FROM Ask inline over it, while the
 * same item opened from Today opens as its page, because the interceptor
 * lives exactly as long as the Ask tab is mounted.
 *
 * The item is opened from its question: a blocked item is the one thing here
 * that only this test makes.
 *
 * The swipe that pops a view stays in ask-tab.test.tsx: there is no e2e
 * touch helper, and the shell's swipe handler does not track a mouse.
 */

const scope = specScope('ask-mobile');

test.describe('Ask on the phone @mobile', () => {
  test.beforeEach(async ({ page }) => {
    // Before the first load: the gate is asked once, at sign-in, and the
    // mode sheet lists Ask only once something can answer.
    await stubConnectedModel(page);
    const answered = gateAnswered(page);
    await loginTestUser(page);
    await answered;
  });

  test('Ask is the third surface: History pushes and pops, an item from Ask opens inline, from Today as its page', async ({
    page,
  }) => {
    const title = scope.title('blocked');
    const id = await createTestTask(page, {
      title,
      startDate: getTodayStr(),
      isScheduled: true,
      timeBucket: 'morning',
      assignee: 'openclaw',
      aiStatus: 'blocked',
      aiResult: 'Tue 3pm or Thu 10am?',
    });

    try {
      const answered = gateAnswered(page);
      await reloadApp(page);
      await answered;

      // 1. The icon tabs offer Ask (named, not labelled), and select it once there.
      const pill = page.getByTestId('mobile-tab-pill');
      const askKey = page.getByTestId('mobile-tab-chat');
      await expect(askKey).toHaveAccessibleName('Ask');
      await askKey.click();
      await expect(pill).toHaveAttribute('data-surface', 'chat');
      await expect(askKey).toHaveAttribute('aria-current', 'page');
      const tab = page.locator('[data-ask-tab]');
      const home = tab.locator('[data-ask-home]');
      await expect(home).toBeVisible();

      // 2. History pushes over home, and the visible ‹ pops it.
      await tab.getByTestId('ask-history').click();
      await expect(tab.locator('[data-ask-history]')).toBeVisible();
      // Its search field clears the line that floats over the page.
      const line = (await tab.getByTestId('ask-top').boundingBox())!;
      const search = (await tab.getByTestId('history-search').boundingBox())!;
      expect(search.y).toBeGreaterThanOrEqual(line.y + line.height);
      await tab.getByRole('button', { name: 'Back to Ask' }).click();
      await expect(tab.locator('[data-ask-history]')).toHaveCount(0);
      await expect(home).toBeVisible();

      // 3. The item, from the line about its question over the box: the sheet,
      //    then its title. Pushed inline over Ask, never a drawer, with the
      //    dock's box now about the item (and, since OpenClaw holds it with a
      //    question open, talking to OpenClaw). The account is shared, so the
      //    asker's card may open on another item's question: page to this one.
      await page.getByTestId('question-hint').click();
      const card = page.getByTestId('needs-you-inbox').locator('[data-testid="asker-card"][data-asker="openclaw"]');
      const about = card.getByTestId('asker-card-item');
      await expect(about).toBeVisible();
      for (let i = 0; i < 20 && (await about.textContent()) !== title; i++) {
        await card.getByRole('button', { name: 'Next question' }).click();
      }
      await expect(about).toHaveText(title);
      await about.click();
      await expect(page.getByTestId('needs-you-inbox')).toHaveCount(0);
      const inline = tab.getByTestId('ask-item');
      await expect(inline.getByTestId('item-dialog')).toBeVisible();
      await expect(inline.getByTestId('item-dialog-title-input')).toHaveValue(title);
      await expect(page.getByTestId('item-dialog')).toHaveCount(1);
      await expect(page.getByTestId('item-dialog')).not.toHaveAttribute('role', 'dialog');
      await expect(page.getByTestId('chat-dock-input')).toHaveAttribute(
        'placeholder',
        'Answer OpenClaw…'
      );
      await tab.getByRole('button', { name: 'Back to Ask' }).click();
      await expect(inline).toHaveCount(0);
      await expect(home).toBeVisible();

      // 4. The same item from Today: Ask is not mounted there, so nothing
      //    intercepts, and it opens as its page (mobile overhaul phase 4,
      //    lib/phone-pages.ts), not a drawer.
      await switchMobileTab(page, 'today');
      await expect(tab).toHaveCount(0);
      await itemCard(page, id).getByText(title, { exact: true }).click();
      await page.waitForURL(new RegExp(`/item/${id}$`));
      const itemPage = page.getByTestId('phone-item-page');
      await expect(itemPage.getByTestId('item-dialog')).toBeVisible();
      await expect(itemPage.getByTestId('item-dialog')).not.toHaveAttribute('role', 'dialog');
      await expect(itemPage.getByTestId('item-dialog-title-input')).toHaveValue(title);
    } finally {
      await cleanupByTitlePrefix(page, title);
    }
  });
});

/**
 * The same third surface while nothing answers (AI setup PR 5): the gate
 * offers to set AI up. The bar has no Ask tab then (three tabs, mobile
 * overhaul phase 1), and Settings' AI row opens the setup page on the chat tab, the desktop column's pieces
 * laid out as a tab (components/mobile/setup-tab.tsx). It is not Ask: the
 * dock keeps its omnibar there. A key that works turns the tab into Ask in
 * place, home first, with "It works.".
 *
 * The gate is stubbed statefully (helpers/ai.ts `stubAIGate`), as rail.spec
 * does: a real connect would save a key to the shared e2e account.
 */
test.describe('Set up AI on the phone @mobile', () => {
  test('nothing connected: no Ask tab, Set up AI\'s page takes a key, and the Ask tab appears', async ({
    page,
  }) => {
    const gate = await stubAIGate(page);
    const answered = gateAnswered(page);
    await loginTestUser(page);
    await answered;

    // 1. No model connected: the phone stays quiet, Braindump and Today
    //    after the + key and no Ask (bar picks 2026-12-21), and no command
    //    offers AI (phase 5).
    //    Settings holds Connect a model: the avatar key, then its AI row,
    //    which opens the setup page on the chat tab back home.
    const pill = page.getByTestId('mobile-tab-pill');
    const askKey = page.getByTestId('mobile-tab-chat');
    await expect(pill).toHaveAttribute('data-tabs', '2');
    await expect(askKey).toHaveCount(0);
    await page.getByTestId('mobile-avatar-key').click();
    const aiRow = page.getByTestId('phone-settings-ai');
    await expect(aiRow).toContainText('Connect a model');
    await aiRow.click();
    await expect(pill).toHaveAttribute('data-surface', 'chat');

    // 2. The setup page, not Ask: the word in its capsule, the key card, the
    //    foot at the end, nothing lime, and the dock's omnibar, no composer.
    const setup = page.locator('[data-setup-tab="invite"]');
    await expect(setup).toBeVisible();
    await expect(setup.getByRole('heading', { name: 'Set up AI', exact: true, level: 2 })).toBeVisible();
    await expect(page.locator('[data-ask-tab]')).toHaveCount(0);
    await expect(setup.locator('[data-setup-foot]')).toContainText(
      'AI is optional. dsul works fully without it.'
    );
    await expect(setup.locator('.bg-primary, [data-slot="button-key"]')).toHaveCount(0);
    await expect(omnibar(page)).toBeVisible();
    await expect(page.getByTestId('chat-dock-input')).toHaveCount(0);

    // 3. A Google key is checked the moment it lands (no question is kept),
    //    and the tab becomes Ask home, which says it works.
    const field = setup.getByTestId('connect-key-card').getByLabel('Your Gemini key');
    await pasteInto(field, STUB_GOOD_KEY);
    const tab = page.locator('[data-ask-tab]');
    const home = tab.locator('[data-ask-home]');
    await expect(home).toBeVisible();
    await expect(setup).toHaveCount(0);
    await expect(home.getByTestId('it-works').getByRole('heading', { name: 'It works.' })).toBeVisible();
    await expect(askKey).toHaveAccessibleName('Ask');
    // Ask's box replaces the omnibar, and the keyboard stays down over the card.
    const box = page.getByTestId('chat-dock-input');
    await expect(box).toBeVisible();
    await expect(box).not.toBeFocused();
    expect(gate.connects).toEqual([{ provider: 'gemini', accepted: true }]);
    expect(await page.content()).not.toContain(STUB_GOOD_KEY);
  });
});
