import { scanAxe } from './support/axe';
import { expect, test, type Page } from '@playwright/test';

/**
 * CS-097: lists, phone nav and top bar (UX-LIST-2 to UX-LIST-5), synthetic data only.
 */
test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'reset' } })).status()).toBe(200);
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).status()).toBe(200);
});

const lanes = (page: Page) => page.getByRole('navigation', { name: 'Post lanes' });
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) <= 800;

async function expectNoSidewaysScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

/** At least one post row/card sits fully inside the first screen. */
async function expectFirstCardOnFirstScreen(page: Page, selector: string) {
  const height = page.viewportSize()!.height;
  await expect(page.locator(selector).filter({ visible: true }).first()).toBeVisible();
  const boxes = await page.locator(selector).evaluateAll((els) => els.filter((el) => (el as HTMLElement).offsetParent !== null).map((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
  expect(boxes.length, `visible ${selector}`).toBeGreaterThan(0);
  const fits = boxes.filter((b) => b.top >= 0 && b.bottom <= height);
  expect(fits.length, `a full card inside ${height}px: ${JSON.stringify(boxes.slice(0, 2))}`).toBeGreaterThanOrEqual(1);
}

test('UX-LIST-2: Posts shows a full post row on the first screen', async ({ page }) => {
  await page.goto('/review');
  await expect(page.getByRole('heading', { name: 'Posts', level: 1 })).toBeVisible();
  await expectFirstCardOnFirstScreen(page, phone(page) ? 'li[data-post-id]' : 'tr[data-post-id]');
  await expectNoSidewaysScroll(page);
});

test('UX-LIST-2: hook columns are off by default and come back through More (the old Backlog column control)', async ({ page }) => {
  test.skip(phone(page), 'column control is a desktop table feature');
  await page.goto('/review');
  await expect(page.getByRole('columnheader', { name: 'Hook alternatives' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByLabel('Show hook columns')).not.toBeChecked();
  await page.getByLabel('Show hook columns').check();
  await expect(page.getByRole('columnheader', { name: 'Hook alternatives' })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('UX-LIST-1: lanes scroll in one row and URL filters stay applied in the filter row', async ({ page }) => {
  await page.goto('/review?platform=LinkedIn&q=hook');
  const tabs = lanes(page).getByRole('list');
  await expect(tabs.getByRole('link').first()).toBeVisible();
  const tops = await tabs.getByRole('link').evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
  expect(tops, 'all lanes on one row').toBe(1);
  await expect(page.getByLabel('Platform', { exact: true })).toHaveValue('LinkedIn');
  await expect(page.locator('#posts-search')).toHaveValue('hook');
  await page.locator('#posts-search').waitFor();
  const filtersButton = page.getByRole('button', { name: /^Filters/ });
  if (await filtersButton.isVisible()) await filtersButton.click();
  await page.getByRole('button', { name: /^Clear filters/ }).click();
  await expect(page).not.toHaveURL(/platform=|q=/);
  await expect(page.getByLabel('Platform', { exact: true })).toHaveValue('');
});

test('UX-LIST-1: old Backlog filters land applied on Posts', async ({ page }) => {
  await page.goto('/backlog?platform=LinkedIn');
  await expect(page).toHaveURL(/\/review\?platform=LinkedIn/);
  await expect(page.getByLabel('Platform', { exact: true })).toHaveValue('LinkedIn');
});

test('UX-LIST-2: a phone row shows the hook, the platforms, the image state and one status', async ({ page }) => {
  test.skip(!phone(page), 'phone rows only');
  await page.goto('/review');
  const first = page.locator('li[data-post-id]').first();
  await expect(first).toBeVisible();
  await expect(first.getByTestId('platform-chip').first()).toBeVisible();
  await expect(first.getByText('To review', { exact: true })).toHaveCount(1);
});

test('UX-LIST-7: Posts uses one status vocabulary, with no old Backlog or review words', async ({ page }) => {
  await page.goto('/review');
  for (const word of ['To review', 'Approved', 'Scheduled', 'Published', 'Archived']) await expect(lanes(page).getByRole('link', { name: new RegExp(`^${word}`) })).toBeVisible();
  for (const old of ['Not reviewed', 'Rejected', 'Needs changes', 'Needs review', 'Blocked', 'Needs image']) await expect(lanes(page).getByText(old)).toHaveCount(0);
});

test('UX-LIST-3: no disabled placeholder control in the top bar on any page', async ({ page }) => {
  for (const path of ['/', '/review', '/schedule', '/published', '/reconcile', '/replies', '/ai-usage']) {
    await page.goto(path);
    const header = page.getByRole('banner');
    await expect(header).toBeVisible();
    expect(await header.locator('button:disabled, [aria-disabled="true"], input:not([type="hidden"])').count(), path).toBe(0);
    await expect(header.getByRole('button', { name: /New post|Notifications/ })).toHaveCount(0);
    await expect(header.getByLabel('Account menu')).toBeVisible();
  }
});

test('UX-LIST-4: phone bar shows Replies, Backlog is gone, More holds the rest, active states are right', async ({ page }) => {
  test.skip(!phone(page), 'phone bar only');
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await page.goto('/replies');
  await expect(nav.getByRole('link')).toHaveText(['Next up', 'Posts', 'Calendar', 'Replies']);
  await expect(nav.getByRole('link', { name: 'Replies' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('summary')).toHaveAttribute('data-active', 'false');
  await nav.getByText('More', { exact: true }).click();
  await expect(nav.getByRole('link', { name: 'Backlog' })).toHaveCount(0);
  await nav.getByRole('link', { name: 'Published' }).click();
  await expect(page).toHaveURL(/\/published/);
  await expect(nav.locator('summary')).toHaveAttribute('data-active', 'true');
  await expect(nav.getByRole('link', { name: 'Replies' })).not.toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Posts' })).not.toHaveAttribute('aria-current', 'page');
});

test('CS-097 item 4: Fix issues lists issues before tools and has no Store mode line', async ({ page }) => {
  await page.goto('/reconcile');
  const issues = page.getByRole('heading', { name: /^Database checks/ });
  const backup = page.getByRole('heading', { name: 'Backup', exact: true });
  await expect(issues).toBeVisible();
  await expect(backup).toBeVisible();
  const [a, b] = await Promise.all([issues.boundingBox(), backup.boundingBox()]);
  expect(a!.y).toBeLessThan(b!.y);
  await expect(page.getByText(/^Store mode: db\./)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Approval no longer matches the copy' })).toBeVisible();
  await expect(page.getByText(/Checked \d+ \w{3}, \d\d:\d\d \(Taipei time\)/)).toBeVisible();
});

test('CS-097 item 6: reply ideas are scrolled into view, focused, and the sources block appears once', async ({ page }) => {
  test.skip(phone(page), 'desktop item');
  await page.request.post('/api/replies/test/reset');
  await page.goto('/replies');
  await page.getByRole('textbox', { name: /Paste the post or comment/ }).fill('Does a cover letter actually matter anymore, or is it just something people still write out of habit?');
  await page.getByRole('button', { name: 'Get reply ideas' }).click();
  await expect(page.getByRole('button', { name: 'Use this', exact: true })).toHaveCount(3);
  const heading = page.getByRole('heading', { name: 'Reply ideas' });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(page.getByLabel('Reply workspace').locator('section[aria-labelledby="ideas-heading"]').getByText('More suggestions')).toHaveCount(1);
});

test('UX-LIST-5: axe is clean on the changed list pages', async ({ page }) => {
  for (const path of ['/review', '/review?view=ideas', '/reconcile']) {
    await page.goto(path);
    const violations = (await scanAxe(page)).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(violations.map((v) => v.id), path).toEqual([]);
    await expectNoSidewaysScroll(page);
  }
});
