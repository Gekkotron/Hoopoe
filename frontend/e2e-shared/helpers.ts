import { expect, type Locator, type Page } from '@playwright/test';

// Helpers shared by the full-stack suite (e2e-fullstack/) and the
// installed-app smoke (e2e-installed/). Both drive the real backend through
// the built SPA, so they meet the same UI: the welcome tour on the
// dashboard, and forms whose labels are visual siblings of their inputs
// (no htmlFor wiring — see the fieldFor helper in the component tests).

// The dashboard tour renders on '/' for any user who hasn't dismissed it.
// Tolerant by design: if the dialog doesn't show up (already dismissed, or
// we never landed on the dashboard) this is a no-op, so callers can invoke
// it unconditionally after any navigation that may end on '/'.
export async function dismissWelcomeTour(page: Page): Promise<void> {
  const tour = page.getByRole('dialog', { name: /Solde global|Total balance/i });
  try {
    await tour.waitFor({ state: 'visible', timeout: 10_000 });
  } catch {
    return; // never appeared — nothing to dismiss
  }
  await page.keyboard.press('Escape');
  await tour.waitFor({ state: 'hidden' });
}

// Labels in this app are not associated to inputs via htmlFor/id, so
// getByLabel() can't resolve them. Every form renders
// `<div><label>…</label><input/></div>`, so the input is the label's next
// input sibling.
export function fieldFor(page: Page, label: string | RegExp): Locator {
  return page
    .locator('label', { hasText: label })
    .locator('xpath=following-sibling::input[1]');
}

// Creates a bank account through the /accounts UI and asserts it shows up
// in the list. openingBalance uses the app's French decimal format ("1234,56").
export async function createAccount(
  page: Page,
  name: string,
  openingBalance?: string,
): Promise<void> {
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Nouveau compte' }).click();
  await fieldFor(page, /^Nom$/).fill(name);
  if (openingBalance !== undefined) {
    await fieldFor(page, /Solde d.ouverture/).fill(openingBalance);
  }
  await page.getByRole('button', { name: 'Créer le compte' }).click();
  await expect(page.getByText(name)).toBeVisible();
}

// The full-stack suite's shared user. fullstack.spec.ts registers it on a
// fresh database (files run alphabetically, so it goes first); later specs
// log in as it, or register it when run on their own.
export const E2E_USER = { username: 'e2e-user', password: 'athena-e2e-password' };

// Logs in through /login, registering the user when the instance has none
// yet (the onboarding form shows two new-password fields then).
export async function loginOrRegister(
  page: Page,
  user: { username: string; password: string } = E2E_USER,
): Promise<void> {
  await page.goto('/login');
  await page.locator('input[autocomplete="username"]').fill(user.username);
  const newPasswords = page.locator('input[autocomplete="new-password"]');
  if ((await newPasswords.count()) === 2) {
    await newPasswords.nth(0).fill(user.password);
    await newPasswords.nth(1).fill(user.password);
    await page.getByRole('button', { name: 'Créer le compte' }).click();
  } else {
    await page.locator('input[autocomplete="current-password"]').fill(user.password);
    await page.getByRole('button', { name: 'Se connecter' }).click();
  }
  await expect(page).toHaveURL(/\/$/);
}

// Creates a checking account through the API and returns its id: for specs
// whose subject is not the accounts screen.
export async function apiCreateAccount(page: Page, name: string): Promise<number> {
  const res = await page.request.post('/api/accounts', {
    data: { name, type: 'checking', openingDate: '2026-01-01', openingBalance: '0' },
  });
  expect(res.status(), `create account ${name}: ${await res.text()}`).toBe(201);
  const { account } = (await res.json()) as { account: { id: number } };
  return account.id;
}

// A per-run suffix for names: outside CI the backend is reused between runs
// (reuseExistingServer), so fixed names would collide with the last run's.
export function runTag(): string {
  return Date.now().toString(36);
}
