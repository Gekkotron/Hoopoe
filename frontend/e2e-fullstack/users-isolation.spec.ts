import { test, expect, type Page } from '@playwright/test';
import {
  E2E_USER,
  apiCreateAccount,
  createAccount,
  dismissWelcomeTour,
  loginOrRegister,
  runTag,
} from '../e2e-shared/helpers';

// Two users on one instance (session auth), against the real backend: a
// second user signs up from the login page and can neither see nor reach the
// first user's data, through the UI or the API. Every route scopes by the
// session's user, so another user's ids answer 404, never 403.

async function logout(page: Page) {
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(page).toHaveURL(/\/login/);
}

test("a second user never sees the first user's data", async ({ page }) => {
  const tag = runTag();
  const accountA = `Compte privé A ${tag}`;
  const accountB = `Compte privé B ${tag}`;
  const labelA = `VIR PRIVE A ${tag}`;

  // User A: an account with one transaction.
  await loginOrRegister(page);
  const accountAId = await apiCreateAccount(page, accountA);
  const txRes = await page.request.post('/api/transactions', {
    data: { accountId: accountAId, date: '2026-05-10', amount: '-12.34', rawLabel: labelA },
  });
  expect(txRes.status(), `create transaction: ${await txRes.text()}`).toBe(201);
  const txAId = ((await txRes.json()) as { transaction: { id: number } }).transaction.id;
  await page.goto('/');
  await dismissWelcomeTour(page);
  await logout(page);

  // User B signs up from the login page.
  const userB = { username: `e2e-other-${tag}`, password: 'other-e2e-password' };
  await page.getByRole('button', { name: 'Créer un compte' }).click();
  await page.locator('input[autocomplete="username"]').fill(userB.username);
  const newPasswords = page.locator('input[autocomplete="new-password"]');
  await newPasswords.nth(0).fill(userB.password);
  await newPasswords.nth(1).fill(userB.password);
  await page.getByRole('button', { name: 'Créer le compte' }).click();
  await expect(page).toHaveURL(/\/$/);
  await dismissWelcomeTour(page);
  const me = await page.request.get('/api/auth/me');
  expect(((await me.json()) as { user: { username: string } }).user.username).toBe(userB.username);

  // Nothing of A's in B's UI…
  await page.goto('/accounts');
  await expect(page.getByRole('button', { name: 'Nouveau compte' })).toBeVisible();
  await expect(page.getByText(accountA)).toHaveCount(0);
  await page.goto('/transactions');
  await expect(page.getByText(labelA)).toHaveCount(0);

  // …nor through the API, even by id.
  const accounts = (await (await page.request.get('/api/accounts')).json()) as {
    accounts: Array<{ name: string }>;
  };
  expect(accounts.accounts.map((a) => a.name)).not.toContain(accountA);
  expect((await page.request.get(`/api/accounts/${accountAId}`)).status()).toBe(404);
  expect((await page.request.get(`/api/transactions/${txAId}`)).status()).toBe(404);
  const filtered = (await (
    await page.request.get(`/api/transactions?accountId=${accountAId}`)
  ).json()) as { transactions: unknown[] };
  expect(filtered.transactions).toHaveLength(0);
  const write = await page.request.post('/api/transactions', {
    data: { accountId: accountAId, date: '2026-05-11', amount: '-1.00', rawLabel: 'INTRUSION' },
  });
  expect(write.status()).toBe(404);
  expect((await page.request.delete(`/api/accounts/${accountAId}`)).status()).toBe(404);

  // B's own data stays B's.
  await createAccount(page, accountB, '10,00');
  await logout(page);

  // Back as A: A's account and transaction are intact, B's account is unseen.
  await loginOrRegister(page, E2E_USER);
  await page.goto('/accounts');
  await expect(page.getByText(accountA)).toBeVisible();
  await expect(page.getByText(accountB)).toHaveCount(0);
  const own = (await (
    await page.request.get(`/api/transactions?accountId=${accountAId}`)
  ).json()) as { transactions: Array<{ rawLabel: string }> };
  expect(own.transactions.map((t) => t.rawLabel)).toEqual([labelA]);
});
