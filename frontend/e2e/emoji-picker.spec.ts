import { test, expect, type Page } from '@playwright/test';

// The emoji picker's tab row (quick picks + one tab per emoji group) must fit
// the popover: jsdom has no layout, so only a real browser can check it. When
// it overflowed, desktops with always-visible scrollbars clipped the Flags tab
// and showed a horizontal scrollbar.

async function openPicker(page: Page) {
  await page.goto('/#/rules/categories');
  await page.getByRole('button', { name: 'Emoji de la nouvelle catégorie' }).click();
  const dialog = page.getByRole('dialog', { name: 'Emoji de la nouvelle catégorie' });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 320, height: 640 }]) {
  test(`emoji picker tabs fit the popover at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const dialog = await openPicker(page);
    const first = dialog.getByRole('button', { name: 'Suggestions' });
    const last = dialog.getByRole('button', { name: 'Drapeaux' });
    const row = first.locator('..');

    const fit = await row.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(fit.scroll).toBeLessThanOrEqual(fit.client);

    const rowBox = (await row.boundingBox())!;
    const lastBox = (await last.boundingBox())!;
    expect(lastBox.x + lastBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
    // Still a usable tap target.
    expect(lastBox.width).toBeGreaterThanOrEqual(20);
  });
}
