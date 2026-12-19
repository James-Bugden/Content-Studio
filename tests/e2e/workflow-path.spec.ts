import { scanAxe } from './support/axe';
import { expect, test, type Page } from '@playwright/test';

/**
 * CS-098: path fixes from the workflow review. Synthetic data only.
 */
test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'reset' } })).status()).toBe(200);
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).status()).toBe(200);
});

async function expectNoSidewaysScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

test('item 7: Calendar and Next up do not show unfinished posts as done, and say what the words mean', async ({ page }) => {
  await page.goto('/schedule?week=2026-09-28');
  await expect(page.getByTestId('status-legend').first()).toContainText('In slot, not in Typefully');
  const planned = page.locator('[data-content-id][data-slot-state="in_slot"]').filter({ visible: true });
  await expect(planned.first()).toBeVisible();
  await expect(planned.first()).toContainText('In slot, not in Typefully');
  // "Planned" alone is gone; nothing unfinished reads as Ready.
  await expect(page.locator('[data-content-id]').filter({ visible: true, hasText: /\bPlanned\b/ })).toHaveCount(0);
  await expect(page.locator('[data-slot-state="scheduled"]').filter({ visible: true }).first()).toContainText('Scheduled in Typefully');
  await expectNoSidewaysScroll(page);
  await page.goto('/');
  await expect(page.getByTestId('status-legend')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Coming up' }).getByText('Planned', { exact: true })).toHaveCount(0);
  await expectNoSidewaysScroll(page);
});

test('item 12: Published rows are headed by the hook with the ID secondary, and totals come after the posts', async ({ page }) => {
  await page.goto('/published');
  const first = page.getByRole('article').first();
  await expect(first.getByRole('heading').first()).not.toHaveText(/^\d{4}-\d{2}-\d{2}-/);
  await expect(first).toContainText(/\d{4}-\d{2}-\d{2}-[A-Z0-9]+-/);
  const order = await page.evaluate(() => {
    const totals = document.getElementById('totals-h')!;
    const card = document.querySelector('article')!;
    return !!(card.compareDocumentPosition(totals) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(order, 'totals are below the first post').toBe(true);
  await expectNoSidewaysScroll(page);
  await scanAxe(page);
});

test('item 11: Source is one tap away on Posts and survives in the URL', async ({ page }) => {
  await page.request.post('/api/test-control', { data: { kind: 'seed_scale_library', total: 200 } });
  await page.goto('/review');
  const phone = (page.viewportSize()?.width ?? 1280) <= 800;
  if (phone) {
    const picker = page.getByLabel('Source', { exact: true });
    await expect(picker).toBeVisible();
    expect(await picker.locator('option').count()).toBeGreaterThan(1);
    await picker.selectOption({ index: 1 });
  } else {
    await page.getByRole('navigation', { name: 'Sources' }).locator('a[data-source]:visible').first().click();
  }
  await expect(page).toHaveURL(/[?&]source=/);
  await page.reload();
  await expect(page).toHaveURL(/[?&]source=/);
  await expect(page.getByRole('heading', { level: 2 }).first()).not.toHaveText('All posts');
  await expectNoSidewaysScroll(page);
});

test('item 13 / UX-FLOW-5: owner-visible text never says Sheet or Content Queue on the main pages', async ({ page }) => {
  const pages = ['/', '/review', '/review?lane=approved', '/review?view=ideas', '/schedule?week=2026-09-28', '/schedule?view=list&week=2026-09-28', '/published', '/ready', '/visuals'];
  for (const path of pages) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    const text = await page.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('[aria-label],[title]')].map((e) => `${e.getAttribute('aria-label') ?? ''} ${e.getAttribute('title') ?? ''}`).join(' '));
    expect(text, path).not.toMatch(/\bSheet\b|Content Queue|Content Library/);
  }
});
