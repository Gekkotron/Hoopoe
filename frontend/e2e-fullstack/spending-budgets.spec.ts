import { test, expect, type Page } from '@playwright/test';
import { apiCreateAccount, loginOrRegister, runTag } from '../e2e-shared/helpers';

// Monthly budget caps (/budgets/caps) against the real backend: a cap set
// through the UI tracks the category's spending, then flags the overrun.
//
// The spending sits in a past month (June 2026): the current month projects
// spending to the month's end, which would make the status text depend on
// today's date.

const MONTH_URL = '/budgets/caps?period=monthly&month=2026-06';

async function addExpense(page: Page, accountId: number, categoryId: number, date: string, amount: string, label: string) {
  const res = await page.request.post('/api/transactions', {
    data: { accountId, categoryId, date, amount, rawLabel: label },
  });
  expect(res.status(), `create transaction ${label}: ${await res.text()}`).toBe(201);
}

test('a monthly cap shows what is left, then the overrun', async ({ page }) => {
  await loginOrRegister(page);
  const tag = runTag();
  const category = `Sorties budget ${tag}`;
  const accountId = await apiCreateAccount(page, `Compte budget ${tag}`);
  const cat = await page.request.post('/api/categories', { data: { name: category, kind: 'expense' } });
  expect(cat.status(), `create category: ${await cat.text()}`).toBe(201);
  const categoryId = ((await cat.json()) as { category: { id: number } }).category.id;

  await addExpense(page, accountId, categoryId, '2026-06-04', '-30.00', `CINEMA BUDGET ${tag}`);
  await addExpense(page, accountId, categoryId, '2026-06-18', '-15.90', `RESTAURANT BUDGET ${tag}`);
  // Outside the month: must not count.
  await addExpense(page, accountId, categoryId, '2026-07-02', '-99.00', `CONCERT BUDGET ${tag}`);

  await page.request.post('/api/tips/dismiss', { data: { id: 'tour:budgets' } });
  await page.goto(MONTH_URL);
  const form = page.locator('#budgets-add-form');
  await form.getByRole('combobox', { name: 'Catégorie' }).selectOption({ label: category });
  await form.getByLabel('Plafond mensuel').fill('100');
  await form.getByRole('button', { name: 'Ajouter' }).click();

  const row = page.locator('li[data-role="budget-row"]').filter({ hasText: category });
  await expect(row).toBeVisible();
  await expect(row).toContainText(/Reste 54,10\s€ sur 100,00\s€/);
  await expect(row.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '46');

  // One more expense in June pushes the category over its cap.
  await addExpense(page, accountId, categoryId, '2026-06-25', '-80.00', `SPECTACLE BUDGET ${tag}`);
  await page.reload();
  await expect(row).toContainText(/Dépassé de 25,90\s€/);
  await expect(row.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
});
