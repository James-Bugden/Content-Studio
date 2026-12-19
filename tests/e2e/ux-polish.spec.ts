import { scanAxe } from './support/axe';
import { openFilters } from './support/filters';
import { expect, test, type Page, type TestInfo } from '@playwright/test';

async function checkAndCapture(page: Page, info: TestInfo, name: string) {
  await expect.poll(() => page.title(), { message: 'document title is set before layout checks' }).not.toBe('');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect((await scanAxe(page)).violations).toEqual([]);
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
}

async function openPostsFilters(page: Page) {
  await page.locator('#posts-search').waitFor();
  const button = page.getByRole('button', { name: /^Filters/ });
  if (!(await button.isVisible())) return;
  // Retry until the page has hydrated and the click has taken.
  await expect(async () => {
    if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 });
  }).toPass();
}

test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'reset' } })).status()).toBe(200);
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).status()).toBe(200);
});

test('CS-059c: scheduling previews the earliest open slot before the explicit confirm', async ({ page }, info) => {
  let writes = 0;
  let previewReads = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/schedule/promote') writes++;
    if (new URL(request.url()).pathname === '/api/schedule/promote/preview') previewReads++;
  });
  await page.goto('/review?post=SYN-L005');
  const panel = page.getByRole('dialog');
  await expect(panel.locator('[data-schedule-summary]')).toContainText('Thu 1 Oct \u00b7 21:00 \u00b7 LinkedIn');
  await expect(panel.getByRole('list', { name: 'Cells to write' })).toHaveCount(0);
  const confirm = panel.getByRole('button', { name: 'Save slot Thu 1 Oct \u00b7 21:00 and create the Typefully draft', exact: true });
  await expect(confirm).toBeVisible();
  expect(writes).toBe(0);
  expect(previewReads).toBe(0);
  await checkAndCapture(page, info, 'schedule-preview');
  await confirm.click();
  await expect(panel.getByText(/Scheduled for Thu 1 Oct, 21:00/)).toBeVisible();
  expect(writes).toBe(1);
});

test('CS-059c: at 21:30 Taipei a blank-time elapsed slot is absent, and exhausted slots show the no-slot state', async ({ page }, info) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'clock', today: '2026-10-01', time: '21:30' } })).status()).toBe(200);
  expect((await page.request.post('/api/test-control', { data: { kind: 'schedule_edit', contentId: '2026-10-01-MAIN-LI', header: 'Publish Time (Taipei)', value: '' } })).status()).toBe(200);
  await page.goto('/review?post=SYN-L005');
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('button', { name: 'Save slot Sat 3 Oct · 21:00 and create the Typefully draft', exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: /Thu 1 Oct/ })).toHaveCount(0);
  await checkAndCapture(page, info, 'past-slot');
  expect((await page.request.post('/api/test-control', { data: { kind: 'clock', today: '2026-10-03', time: '21:30' } })).status()).toBe(200);
  await page.reload();
  await expect(panel.getByText(/No free LinkedIn slots in the next three weeks/)).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Save slot/ })).toHaveCount(0);
  await page.goto('/ready/SYN-L005/promote?slot=2026-10-01-MAIN-LI');
  await expect(page.getByText('No available slot rows in the next three weeks. Add slots in the schedule first.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Schedule for/ })).toHaveCount(0);
});

test('CS-059c: a full-page slot outside the options falls back with an explanation', async ({ page }, info) => {
  await page.goto('/ready/SYN-L005/promote?slot=2026-12-01-MAIN-LI');
  await expect(page.getByText('Tue 1 Dec \u00b7 LinkedIn \u00b7 Main: This slot cannot be used. Choose another slot.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Schedule for Thu 1 Oct · 21:00', exact: true })).toBeVisible();
  await checkAndCapture(page, info, 'promote-fallback');
});

test('CS-059c: failed automatic preview falls back without moving the tabs', async ({ page }, info) => {
  // Exercise the compatibility fallback when the initial snapshot has no preview.
  await page.route('**/api/panel/post/SYN-L005', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.data.initialPreview = null;
    await route.fulfill({ response, json: body });
  });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/schedule/promote/preview?**', async (route) => {
    if (new URL(route.request().url()).searchParams.get('contentId') === '2026-10-01-MAIN-LI') {
      await pending;
      await route.fulfill({ json: { ok: false, problems: ['This slot cannot be used.'] } });
    } else await route.continue();
  });
  await page.goto('/review?post=SYN-L005');
  const panel = page.getByRole('dialog');
  const tabs = panel.getByRole('tablist');
  try {
    await expect(panel.getByText('Loading the preview')).toBeVisible();
    const before = await tabs.boundingBox();
    release();
    await expect(panel.getByRole('button', { name: 'Save slot Sat 3 Oct · 21:00 and create the Typefully draft', exact: true })).toBeVisible();
    const after = await tabs.boundingBox();
    expect(after?.y).toBe(before?.y);
    await expect(panel.getByRole('button', { name: 'Thu 1 Oct · 21:00', exact: true })).toBeEnabled();
    await expect(panel.getByRole('status')).toContainText('Thu 1 Oct \u00b7 21:00: This slot cannot be used.');
    await checkAndCapture(page, info, 'preview-fallback');
  } finally { release(); }
});

test('CS-059c: Posts platform is one choice and filtered idea groups open automatically', async ({ page }, info) => {
  await page.goto('/review');
  await openPostsFilters(page);
  await page.getByLabel('Platform', { exact: true }).selectOption('LinkedIn');
  await expect(page).toHaveURL(/platform=LinkedIn/);
  await expect(page.getByLabel('Platform', { exact: true })).toHaveValue('LinkedIn');
  await checkAndCapture(page, info, 'posts-platform');
  await page.getByLabel('Platform', { exact: true }).selectOption('');
  await expect(page).not.toHaveURL(/platform=/);

  await page.goto('/review?view=ideas');
  const groups = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: /\(\d+ ideas?\)/ }) });
  // The synthetic Queue has two source groups, both targeting LinkedIn.
  // Assert the inventory so an empty collection cannot pass the open checks.
  await expect(groups).toHaveCount(2);
  await expect(groups.first()).not.toHaveAttribute('open');
  await openFilters(page);
  await page.getByRole('group', { name: 'Platform', exact: true }).getByRole('button', { name: 'LinkedIn', exact: true }).click();
  await expect(page).toHaveURL(/platform=LinkedIn/);
  await expect(groups).toHaveCount(2);
  await expect(groups.first()).toHaveAttribute('open', '');
  for (const group of await groups.all()) await expect(group).toHaveAttribute('open', '');
  await checkAndCapture(page, info, 'backlog-ideas-filtered');
});

test('CS-059c: Posts filters compose, even while a navigation is still in flight, and remain removable', async ({ page }, info) => {
  await page.goto('/review');
  await openPostsFilters(page);
  // Keep the first RSC navigation in flight: the second change must compose
  // with the pending selection, rather than with the previous committed URL.
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/review?**', async (route) => {
    const url = new URL(route.request().url());
    if (route.request().headers().rsc === '1' && url.searchParams.get('platform') === 'LinkedIn' && !url.searchParams.has('group')) await pending;
    await route.continue();
  });
  try {
    const firstNavigation = page.waitForRequest((request) => new URL(request.url()).searchParams.get('platform') === 'LinkedIn');
    await page.getByLabel('Platform', { exact: true }).selectOption('LinkedIn');
    await firstNavigation;
    await page.getByLabel('Group by').selectOption('status');
  } finally { release(); }
  await expect(page).toHaveURL(/platform=LinkedIn/);
  await expect(page).toHaveURL(/group=status/);
  await expect(page).toHaveTitle('Posts | Content Studio');
  await expect(page.getByTestId('result-count')).toContainText(/Showing 1 to \d+ of \d+/);
  await checkAndCapture(page, info, 'posts-filters');
  await page.getByLabel('Group by').selectOption('theme');
  await expect(page).not.toHaveURL(/group=/);
  await expect(page).toHaveURL(/platform=LinkedIn/);
  await page.getByRole('button', { name: /^Clear filters/ }).click();
  await expect(page).not.toHaveURL(/platform=/);
});

test('CS-059c: Fix issues keeps health folded and the existing full-page fix action', async ({ page }, info) => {
  await page.goto('/reconcile');
  await expect(page.getByRole('heading', { name: 'Adapter health (this server instance)' })).toBeHidden();
  const diagnostics = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: /^Diagnostics$/ }) });
  await expect(diagnostics).not.toHaveAttribute('open');
  await checkAndCapture(page, info, 'fix-issues');
  const stale = page.getByRole('article').filter({ hasText: 'Approval no longer matches the copy' }).filter({ hasText: 'Post SYN-L006' });
  await expect(stale.getByRole('link', { name: /Review/ })).toHaveAttribute('href', '/review/SYN-L006');
});


test('CS-059g: Posts announces results once and clears every filter with one action', async ({ page }) => {
  await page.goto('/review?lane=approved&platform=Threads');
  await expect(page).toHaveTitle('Posts | Content Studio');
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: 'No posts here.' })).toHaveCount(1);
  await page.getByRole('link', { name: 'Clear filters', exact: true }).click();
  await expect(page).toHaveURL(/\/review\?lane=approved$/);
  await expect(page.getByRole('navigation', { name: 'Post lanes' }).getByRole('link', { name: /^Approved/ })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: /Showing 1 to/ })).toHaveCount(1);
});

test('CS-059j: equal no-match counts still announce a changed filter once', async ({ page }) => {
  await page.goto('/review?lane=archived&platform=Threads');
  const regions = page.getByRole('main').locator('[aria-live="polite"], [role="status"]:not([aria-live="off"])');
  await expect(regions).toHaveCount(1);
  const live = page.getByRole('main').locator('[aria-live="polite"]');
  await expect(live).toHaveText('No posts here.');
  await openPostsFilters(page);
  await page.getByLabel('Platform', { exact: true }).selectOption('X');
  await expect(page).toHaveURL(/platform=X/);
  await expect(regions).toHaveCount(1);
  await expect(live).toHaveText('No posts here.');
});

test('CS-059j: Posts announces only the committed result after a pending filter navigation', async ({ page }, info) => {
  await page.goto('/review');
  const live = page.getByRole('main').locator('[aria-live="polite"]');
  await expect(live).toContainText('Showing 1 to');
  const before = await live.textContent();
  await expect(live).toHaveAttribute('aria-live', 'polite');
  // Record every change to the announcement: nothing may change while a navigation is pending, and the committed text arrives once.
  await live.evaluate(region => {
    const events: string[] = [];
    (window as Window & { announcements?: string[] }).announcements = events;
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'childList') for (const node of record.addedNodes) events.push(`insert: ${node.textContent}`);
        if (record.type === 'characterData') events.push(`text: ${record.target.textContent}`);
      }
    }).observe(region, { childList: true, subtree: true, characterData: true });
  });
  const events = () => page.evaluate(() => (window as Window & { announcements?: string[] }).announcements);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/review?**', async route => {
    if (route.request().headers().rsc === '1' && new URL(route.request().url()).searchParams.get('platform') === 'X') await pending;
    await route.continue();
  });
  await openPostsFilters(page);
  try {
    const request = page.waitForRequest(request => request.headers().rsc === '1' && new URL(request.url()).searchParams.get('platform') === 'X');
    await page.getByLabel('Platform', { exact: true }).selectOption('X');
    await request;
    // Nothing is announced for a result that has not arrived.
    await expect(live).toHaveText(before!);
    expect(await events()).toEqual([]);
  } finally { release(); }
  await expect(page).toHaveURL(/platform=X/);
  await expect(live).not.toHaveText(before!);
  await expect(live).toHaveText('No posts here.');
  await expect.poll(events).toHaveLength(1);
  expect((await events())![0]).toContain('No posts here.');
  await checkAndCapture(page, info, 'posts-committed-announcement');
});
