import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { apiCreateAccount, loginOrRegister, runTag } from '../e2e-shared/helpers';

// Backup and restore through /data/backup, against the real backend: export
// an encrypted backup, change the data, then restore the file. A wrong
// passphrase must be refused before anything is wiped.
//
// Restore replaces all of the user's data with the file's, so this spec only
// touches what it created: the backup is taken right before its own changes,
// and restoring it brings back the rest of the user's data unchanged.

const PASSPHRASE = 'e2e backup passphrase';

async function accountNames(page: Page): Promise<string[]> {
  const res = await page.request.get('/api/accounts');
  expect(res.ok(), `accounts status=${res.status()}`).toBeTruthy();
  return ((await res.json()) as { accounts: Array<{ name: string }> }).accounts.map((a) => a.name);
}

async function pickBackupFile(page: Page, path: string) {
  await page.locator('input[type="file"]').setInputFiles(path);
  const dialog = page.getByRole('dialog').filter({ hasText: 'Importer cette sauvegarde ?' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('an encrypted backup restores the data it was taken from', async ({ page }) => {
  await loginOrRegister(page);
  const tag = runTag();
  const kept = `Compte sauvegardé ${tag}`;
  const later = `Compte après sauvegarde ${tag}`;
  const keptId = await apiCreateAccount(page, kept);

  // Export.
  await page.goto('/data/backup');
  const exportButton = page.getByRole('button', { name: 'Exporter (JSON)' });
  await expect(exportButton).toBeDisabled();
  await page.getByLabel('Phrase secrète (obligatoire, 8 caractères min.)').fill(PASSPHRASE);
  const [download] = await Promise.all([page.waitForEvent('download'), exportButton.click()]);
  expect(download.suggestedFilename()).toMatch(/\.enc\.json$/);
  const backupPath = test.info().outputPath('backup.enc.json');
  await download.saveAs(backupPath);
  const raw = await readFile(backupPath, 'utf-8');
  expect(JSON.parse(raw)).toMatchObject({ v: 'enc1' });
  expect(raw, 'the backup is encrypted, so account names do not show').not.toContain(tag);

  // Change the data after the backup.
  const del = await page.request.delete(`/api/accounts/${keptId}`);
  expect(del.ok(), `delete account status=${del.status()}`).toBeTruthy();
  await apiCreateAccount(page, later);
  expect(await accountNames(page)).toEqual(expect.arrayContaining([later]));
  expect(await accountNames(page)).not.toContain(kept);

  // A wrong passphrase is refused and leaves the data alone.
  await page.reload();
  let dialog = await pickBackupFile(page, backupPath);
  await dialog.getByLabel('Phrase secrète de la sauvegarde').fill('not the right passphrase');
  await dialog.getByRole('button', { name: 'Effacer et restaurer' }).click();
  await expect(dialog.getByText(/wrong passphrase/i)).toBeVisible();
  await dialog.getByRole('button', { name: 'Annuler' }).click();
  await expect(dialog).toBeHidden();
  expect(await accountNames(page)).toContain(later);

  // The right one restores the backed-up state.
  await page.reload();
  dialog = await pickBackupFile(page, backupPath);
  await dialog.getByLabel('Phrase secrète de la sauvegarde').fill(PASSPHRASE);
  await dialog.getByRole('button', { name: 'Effacer et restaurer' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Sauvegarde restaurée')).toBeVisible();

  const names = await accountNames(page);
  expect(names).toContain(kept);
  expect(names).not.toContain(later);
  await page.goto('/accounts');
  await expect(page.getByText(kept)).toBeVisible();
});
