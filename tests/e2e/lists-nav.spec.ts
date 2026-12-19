import { scanAxe } from './support/axe';
import { expect, test, type Page } from '@playwright/test';

/**
 * CS-097: lists, phone nav and top bar (UX-LIST-2 to UX-LIST-5), synthetic data only.
 */
test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'reset' } })).status()).toBe(200);
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).status()).toBe(200);
});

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

test('UX-LIST-2: Posts shows a full post card on the first screen', async ({ page }) => {
  await page.goto('/review');
  await expect(page.getByRole('heading', { name: 'Posts', level: 1 })).toBeVisible();
  await expectFirstCardOnFirstScreen(page, phone(page) ? 'ul.md\\:hidden > li[data-library-id]' : 'tr[data-library-id]');
  await expectNoSidewaysScroll(page);
});

test('UX-LIST-2: Backlog shows a full post card on the first screen, hook columns off by default', async ({ page }) => {
  await page.goto('/backlog');
  await expect(page.getByRole('heading', { name: 'Backlog', level: 1 })).toBeVisible();
  await expectFirstCardOnFirstScreen(page, phone(page) ? 'ul.md\\:hidden > li[data-backlog-id]' : 'tr[data-backlog-id]');
  await expect(page.getByLabel('Show hook columns')).not.toBeChecked();
  await expect(page.getByRole('columnheader', { name: 'Hook Alternatives' })).toHaveCount(0);
  await page.getByLabel('Show hook columns').check();
  if (!phone(page)) await expect(page.getByRole('columnheader', { name: 'Hook Alternatives' })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('UX-LIST-1: Posts lanes scroll in one row and the Filters button keeps URL filters applied', async ({ page }) => {
  await page.goto('/review?target=LinkedIn&review=Pending');
  const tabs = page.getByRole('navigation', { name: 'Post tabs' }).getByRole('list');
  await expect(tabs.getByRole('link').first()).toBeVisible();
  const tops = await tabs.getByRole('link').evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
  expect(tops, 'all lanes on one row').toBe(1);
  const filters = page.locator('summary', { hasText: 'Filters' });
  await expect(filters).toContainText('(2 on)');
  await filters.click();
  await expect(page.getByRole('group', { name: 'Target platform' }).getByRole('button', { name: 'LinkedIn' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Review status' }).getByRole('button', { name: 'Not reviewed' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Clear filters', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(page).not.toHaveURL(/target=|review=/);
  await expect(filters).not.toContainText('on)');
});

test('UX-LIST-1: Backlog URL filters stay applied behind the Filters button', async ({ page }) => {
  await page.goto('/backlog?platform=LinkedIn');
  const filters = page.locator('summary', { hasText: 'Filters' });
  await expect(filters).toContainText('(1 on)');
  await filters.click();
  await expect(page.getByRole('group', { name: 'Platform', exact: true }).getByRole('button', { name: 'LinkedIn', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('UX-LIST-2: a phone card lists only what is still to do and the next step', async ({ page }) => {
  test.skip(!phone(page), 'phone cards only');
  await page.goto('/review');
  const cards = page.locator('ul.md\\:hidden > li[data-library-id]');
  await expect(cards.first()).toBeVisible();
  // The first synthetic post still has work to do, so it must list it (the test cannot pass on an absent list).
  await expect(cards.first().getByRole('list', { name: 'Still to do' }).getByRole('listitem').first()).toBeVisible();
  // Every list that is shown carries no finished step.
  for (const list of await page.getByRole('list', { name: 'Still to do' }).all()) {
    await expect(list).not.toContainText(/Done|Cleared|✓/);
  }
  const card = cards.first();
  await expect(card.getByRole('list', { name: 'Still to do' })).not.toContainText('Done');
  await expect(card.getByRole('list', { name: 'Still to do' })).not.toContainText('Cleared');
  expect(await card.getByText('Approved').count()).toBeLessThanOrEqual(1);
});

test('UX-LIST-7: Posts and Backlog use the same words for review states', async ({ page }) => {
  await page.goto('/review');
  await page.locator('summary', { hasText: 'Filters' }).click();
  const review = page.getByRole('group', { name: 'Review status' });
  for (const word of ['Not reviewed', 'Approved', 'Changes requested', 'Skipped']) await expect(review.getByRole('button', { name: word, exact: true })).toBeVisible();
  await page.goto('/backlog');
  await page.locator('summary', { hasText: 'Filters' }).click();
  const options = await page.getByLabel('Status', { exact: true }).locator('option').allTextContents();
  for (const old of ['Rejected', 'Needs changes', 'Needs review']) expect(options).not.toContain(old);
});

test('UX-LIST-3: no disabled placeholder control in the top bar on any page', async ({ page }) => {
  for (const path of ['/', '/review', '/backlog', '/schedule', '/published', '/reconcile', '/replies', '/ai-usage']) {
    await page.goto(path);
    const header = page.getByRole('banner');
    await expect(header).toBeVisible();
    expect(await header.locator('button:disabled, [aria-disabled="true"], input:not([type="hidden"])').count(), path).toBe(0);
    await expect(header.getByRole('button', { name: /New post|Notifications/ })).toHaveCount(0);
    await expect(header.getByLabel('Account menu')).toBeVisible();
  }
});

test('UX-LIST-4: phone bar shows Replies, Backlog is under More, active states are right', async ({ page }) => {
  test.skip(!phone(page), 'phone bar only');
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await page.goto('/replies');
  await expect(nav.getByRole('link')).toHaveText(['Next up', 'Posts', 'Calendar', 'Replies']);
  await expect(nav.getByRole('link', { name: 'Replies' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('summary')).toHaveAttribute('data-active', 'false');
  await nav.getByText('More', { exact: true }).click();
  await expect(nav.getByRole('link', { name: 'Backlog' })).toBeVisible();
  await nav.getByRole('link', { name: 'Backlog' }).click();
  await expect(page).toHaveURL(/\/backlog$/);
  await expect(page.getByRole('heading', { name: 'Backlog', level: 1 })).toBeVisible();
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
  for (const path of ['/review', '/backlog', '/backlog?view=ideas', '/reconcile']) {
    await page.goto(path);
    const violations = (await scanAxe(page)).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(violations.map((v) => v.id), path).toEqual([]);
    await expectNoSidewaysScroll(page);
  }
});
