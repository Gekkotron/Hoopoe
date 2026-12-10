import { test, expect, type Locator, type Page } from '@playwright/test';
import { apiCreateAccount, fieldFor, loginOrRegister, runTag } from '../e2e-shared/helpers';
import { LAYOUT, statementPdf, type StatementRow } from './pdf-statement';

// PDF bank statements through /data/imports, against the real backend:
//  1. a layout the heuristic reads on its own imports straight away;
//  2. one it can't read (amounts carry a currency suffix) opens the template
//     wizard, where the user draws the header, table and column zones on the
//     rendered page; the template it saves then imports the rows.

type Tx = { date: string; amount: string; rawLabel: string | null };

async function transactionsOf(page: Page, accountId: number): Promise<Tx[]> {
  const res = await page.request.get(`/api/transactions?accountId=${accountId}&limit=50`);
  expect(res.ok(), `transactions status=${res.status()}`).toBeTruthy();
  return ((await res.json()) as { transactions: Tx[] }).transactions;
}

async function uploadPdf(page: Page, accountName: string, filename: string, pdf: Buffer) {
  // The imports-page tour would sit on top of the wizard.
  await page.request.post('/api/tips/dismiss', { data: { id: 'tour:imports' } });
  await page.goto('/data/imports');
  await page.locator('input[type="file"]').first().setInputFiles({
    name: filename,
    mimeType: 'application/pdf',
    buffer: pdf,
  });
  await page.getByRole('combobox', { name: 'Compte' }).selectOption({ label: accountName });
  await page.getByRole('button', { name: 'Importer', exact: true }).click();
}

// Drags a rectangle given in PDF points on the wizard's page canvas. The
// canvas maps mouse positions through its on-screen size (ZoneCanvas.tsx),
// so scaling by the rendered box lands on the same page coordinates.
async function drawZone(canvas: Locator, x: number, y: number, w: number, h: number) {
  const box = await canvas.boundingBox();
  if (!box) throw new Error('wizard canvas is not visible');
  const sx = box.width / LAYOUT.widthPt;
  const sy = box.height / LAYOUT.heightPt;
  const page = canvas.page();
  await page.mouse.move(box.x + x * sx, box.y + y * sy);
  await page.mouse.down();
  await page.mouse.move(box.x + (x + w / 2) * sx, box.y + (y + h / 2) * sy, { steps: 4 });
  await page.mouse.move(box.x + (x + w) * sx, box.y + (y + h) * sy, { steps: 4 });
  await page.mouse.up();
}

test('a statement the heuristic can read imports without the wizard', async ({ page }) => {
  await loginOrRegister(page);
  const tag = runTag();
  const accountName = `Compte PDF auto ${tag}`;
  const accountId = await apiCreateAccount(page, accountName);
  const rows: StatementRow[] = [
    { date: '15/01/2026', label: `CB PDFAUTO ${tag}`, amount: '-42,30' },
    { date: '17/01/2026', label: `SALAIRE PDFAUTO ${tag}`, amount: '1 200,00' },
  ];

  await uploadPdf(page, accountName, `auto-${tag}.pdf`, await statementPdf(`BANQUE AUTO ${tag}`, rows));

  await expect(page.getByText('Dernier import PDF')).toBeVisible();
  await expect(page.getByText('Définir le template PDF')).toHaveCount(0);
  const txs = await transactionsOf(page, accountId);
  expect(txs.map((t) => [t.date, t.amount]).sort()).toEqual([
    ['2026-01-15', '-42.30'],
    ['2026-01-17', '1200.00'],
  ]);
});

test('the template wizard maps an unknown layout and imports its rows', async ({ page }) => {
  await loginOrRegister(page);
  const tag = runTag();
  const accountName = `Compte PDF assistant ${tag}`;
  const accountId = await apiCreateAccount(page, accountName);
  // "EUR" after each amount: the template's amount parser strips it, the
  // heuristic's strict French-amount pattern doesn't match, so no auto-import.
  const rows: StatementRow[] = [
    { date: '03/02/2026', label: `PRLV ASSURANCE ${tag}`, amount: '-35,20 EUR' },
    { date: '09/02/2026', label: `VIR REMBOURSEMENT ${tag}`, amount: '80,00 EUR' },
    { date: '21/02/2026', label: `CB LIBRAIRIE ${tag}`, amount: '-18,75 EUR' },
  ];
  const pdf = await statementPdf(`BANQUE ASSISTANT ${tag}`, rows);

  await uploadPdf(page, accountName, `assistant-${tag}.pdf`, pdf);

  // The wizard is a fixed overlay (no dialog role); its page canvas is the
  // only canvas on the page.
  await expect(page.getByRole('heading', { name: 'Définir le template PDF' })).toBeVisible();
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible();
  const next = page.getByRole('button', { name: 'Suivant →' });
  const pill = (name: string) => page.getByRole('button', { name });

  const tableTop = LAYOUT.headerRowY - 5;
  const tableBottom = LAYOUT.firstRowY + rows.length * LAYOUT.rowStep;
  const tableH = tableBottom - tableTop;

  // 1. Header: the bank title block at the top of the page.
  await expect(pill('1. En-tête')).toHaveAttribute('aria-current', 'step');
  await drawZone(canvas, 30, 20, 300, 60);
  await next.click();
  // 2. Table: column headings included, as the step's hint asks.
  await expect(pill('2. Tableau')).toHaveAttribute('aria-current', 'step');
  await drawZone(canvas, 30, tableTop, 545, tableH);
  await next.click();
  // 3-4. Date and label columns; each step moves on once its band is drawn.
  await expect(pill('3. Date')).toHaveAttribute('aria-current', 'step');
  await drawZone(canvas, LAYOUT.dateX - 5, tableTop, 70, tableH);
  await expect(pill('4. Libellé')).toHaveAttribute('aria-current', 'step');
  await drawZone(canvas, LAYOUT.labelX - 5, tableTop, 340, tableH);
  await expect(pill('5. Montant')).toHaveAttribute('aria-current', 'step');

  // 5. Amount: one signed column, then name the template.
  await page.getByRole('radio', { name: /Une colonne/ }).check();
  await drawZone(page.locator('canvas').first(), LAYOUT.amountX - 10, tableTop, 105, tableH);
  await fieldFor(page, 'Nom du template').fill(`Assistant ${tag}`);
  // Two "Importer" buttons now: the upload form's and the wizard's (last).
  await page.getByRole('button', { name: 'Importer', exact: true }).last().click();

  await expect(page.getByText('Définir le template PDF')).toHaveCount(0);
  await expect(page.getByText('Dernier import PDF')).toBeVisible();
  const txs = await transactionsOf(page, accountId);
  expect(txs.map((t) => [t.date, t.amount]).sort()).toEqual([
    ['2026-02-03', '-35.20'],
    ['2026-02-09', '80.00'],
    ['2026-02-21', '-18.75'],
  ]);

  // The saved template is listed, and the same statement uploaded again goes
  // through it: no wizard, and every row deduplicated against the first run.
  await page.goto('/data/pdf-templates');
  await expect(page.getByText(`Assistant ${tag}`, { exact: true })).toBeVisible();
  await uploadPdf(page, accountName, `assistant-${tag}-again.pdf`, pdf);
  await expect(page.getByText('Dernier import PDF')).toBeVisible();
  await expect(page.getByText('Transactions lues mais dédupliquées')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Définir le template PDF' })).toHaveCount(0);
  expect(await transactionsOf(page, accountId)).toHaveLength(3);
});
