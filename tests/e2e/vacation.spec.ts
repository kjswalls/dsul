import { test, expect } from '@playwright/test';
import { loginTestUser } from './helpers/auth';
import { reloadApp } from './helpers/app';
import { testUserId } from './helpers/api';

/**
 * A trip set on the pass is still there after a reload: the one thing only a
 * real database can say (it refused every start until 2026-12-30, and the unit
 * tests mock lib/db). Always weeks ahead, never today: a trip under way would
 * hide every other spec's habits, since they share the test user.
 */
async function trips(method: 'GET' | 'DELETE'): Promise<{ starts_on: string }[]> {
  const key = process.env.SUPABASE_SECRET_KEY!;
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL!}/rest/v1/away_periods?user_id=eq.${testUserId()}`,
    { method, headers: { apikey: key, Authorization: `Bearer ${key}` } }
  );
  if (!res.ok) throw new Error(`[away_periods] ${res.status} ${await res.text()}`);
  return method === 'GET' ? ((await res.json()) as { starts_on: string }[]) : [];
}

test.describe('vacation mode', () => {
  test.beforeEach(async () => void (await trips('DELETE')));
  test.afterEach(async () => void (await trips('DELETE')));

  test('a scheduled trip is saved and survives a reload', async ({ page }) => {
    await loginTestUser(page);
    await page.getByRole('button', { name: 'User menu' }).click();
    await page.getByTestId('vacation-menu-item').click();
    await page.getByTestId('vacation-leave-on').click();
    const days = page.getByTestId('vacation-days');
    await days.getByRole('button', { name: 'Later' }).click();
    await days.locator('[data-testid^="vacation-day-"]').last().click();
    await page.getByTestId('vacation-submit').click();
    await expect(page.getByTestId('vacation-pass')).toBeHidden();
    await expect.poll(async () => (await trips('GET')).length).toBe(1);

    await reloadApp(page);
    await page.getByRole('button', { name: 'User menu' }).click();
    await expect(page.getByTestId('vacation-menu-item')).toContainText('Vacation from');
  });
});
