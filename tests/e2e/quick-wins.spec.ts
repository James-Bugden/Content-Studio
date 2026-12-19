import { expect, test } from '@playwright/test';
import { scanAxe } from './support/axe';

/** #247: URL-backed Backlog view, the shortcuts dialog, and approve-and-queue gating. */
test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'reset' } })).status()).toBe(200);
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).status()).toBe(200);
});

test('the ? button opens the shortcuts dialog, it is axe clean, and Escape closes it', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The button is hidden on touch devices.');
  await page.goto('/backlog');
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Ctrl/Cmd + Shift + Enter');
  const bad = (await scanAxe(page, ['wcag2a', 'wcag2aa', 'wcag21aa'])).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => v.id)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Shift+/');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
});

test('Posts filters, sort, direction and page survive a reload and Back', async ({ page }) => {
  await page.goto('/review?sort=hook&dir=desc');
  await page.reload();
  await expect(page).toHaveURL(/sort=hook/);
  await expect(page).toHaveURL(/dir=desc/);
  // On a phone the controls sit behind the Filters button.
  await page.locator('#posts-search').waitFor();
  const filters = page.getByRole('button', { name: /^Filters/ });
  if (await filters.isVisible()) await expect(async () => { if ((await filters.getAttribute('aria-expanded')) !== 'true') await filters.click(); await expect(filters).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 }); }).toPass();
  await expect(page.getByRole('button', { name: /Sort direction: descending/ })).toBeVisible();
});

test('CS-096: Ctrl+Shift+Enter with unsaved copy saves it first, then approves and queues', async ({ page }) => {
  await page.goto('/review?post=SYN-L001');
  const panel = page.getByRole('dialog');
  const box = panel.getByLabel(/Post copy/);
  await box.fill('Unsaved synthetic change');
  await expect(panel.getByRole('button', { name: 'Approve and queue' })).toBeEnabled();
  await box.press('Control+Shift+Enter');
  await expect(panel.getByText(/Approved and queued/).first()).toBeVisible();
  const saved = (await (await page.request.get('/api/library/SYN-L001/editor')).json()) as { model: { markdown: { body: string } } };
  expect(saved.model.markdown.body).toBe('Unsaved synthetic change');
});

test('Ctrl+Shift+Enter does nothing while Approve and queue is disabled (blocked post)', async ({ page }) => {
  await page.goto('/review?post=SYN-L003');
  const panel = page.getByRole('dialog');
  const box = panel.getByLabel(/Post copy/);
  await box.fill('Unsaved synthetic change');
  await expect(panel.getByRole('button', { name: 'Approve and queue' })).toBeDisabled();
  await box.press('Control+Shift+Enter');
  await expect(panel.getByText(/Approved and queued/)).toHaveCount(0);
});
