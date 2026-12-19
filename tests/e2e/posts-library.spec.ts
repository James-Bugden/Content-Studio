import { expect, test, type Page } from '@playwright/test';
import { scanAxe } from './support/axe';

/**
 * CS-099 Posts library (T1), synthetic data only, at 375 and 1280 wide.
 * One page organised by source: sources column (a picker on phones), lane tabs,
 * one filter row, a table grouped by theme, 50 rows per page. The scale
 * journeys seed the fake store with the owner's size of library
 * (`seed_scale_library`: 16 sources, themes, LinkedIn/X pairs, mixed states).
 */
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) <= 800;
const rows = (page: Page) => page.locator('[data-post-id]:visible');
const lanes = (page: Page) => page.getByRole('navigation', { name: 'Post lanes' });
const sources = (page: Page) => page.getByRole('navigation', { name: 'Sources' });
const laneCount = async (page: Page, lane: string) => Number(await page.getByTestId(`lane-count-${lane}`).textContent());
const control = async (page: Page, data: Record<string, unknown>) => expect((await page.request.post('/api/test-control', { data })).status()).toBe(200);
const seed = (page: Page, total = 600) => control(page, { kind: 'seed_scale_library', total });
const open = (page: Page, id: string) => page.locator(`[data-post-id="${id}"]:visible a[aria-haspopup="dialog"]`).first().click();

/** On a phone the filter controls sit behind one Filters button. */
async function openFilters(page: Page) {
  await page.locator('#posts-search').waitFor();
  const button = page.getByRole('button', { name: /^Filters/ });
  if (!(await button.isVisible())) return;
  await expect(async () => {
    if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 });
  }).toPass();
}

async function expectNoSidewaysScroll(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

test.beforeEach(async ({ page }) => {
  await control(page, { kind: 'reset' });
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).status()).toBe(200);
});

test('LIB-1: Backlog is gone from both navs and its old links land on the equivalent Posts view', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Primary' });
  if (phone(page)) await nav.getByText('More', { exact: true }).click();
  await expect(nav.getByRole('link', { name: 'Backlog' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Posts' })).toBeVisible();

  await page.goto('/backlog');
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByRole('heading', { name: 'Posts', level: 1 })).toBeVisible();

  await page.goto('/backlog?platform=LinkedIn&status=Skipped&sort=hookTemplate&group=pesto&page=3');
  await expect(page).toHaveURL(/\/review\?(?=.*lane=archived)(?=.*platform=LinkedIn)(?=.*sort=template)(?=.*group=pesto)/);
  expect(page.url()).not.toContain('page=');

  await page.goto('/backlog?view=ideas');
  await expect(page).toHaveURL(/\/review\?view=ideas/);
  await expect(page.getByRole('heading', { name: 'Ideas', level: 1 })).toBeVisible();

  // Old Posts links too: the retired lane names and the target filter.
  await page.goto('/review?lane=ready&target=LinkedIn&layout=cards');
  await expect(page).toHaveURL(/lane=approved/);
  await expect(page).toHaveURL(/platform=LinkedIn/);
  await expect(lanes(page).getByRole('link', { name: /^Approved/ })).toHaveAttribute('aria-current', 'page');
});

test('LIB-2: the sources column shows published / total per source, and the selection survives a reload', async ({ page }) => {
  await seed(page);
  await page.goto('/review');
  const header = page.getByTestId('source-summary');
  await expect(header).toContainText('published');
  const allPosts = await header.textContent();
  if (phone(page)) {
    // On a phone the column becomes a picker above the list.
    await expect(sources(page)).toBeHidden();
    const picker = page.getByLabel('Source', { exact: true });
    await expect(picker.locator('option').first()).toHaveText('All posts');
    const label = await picker.locator('option').nth(1).textContent();
    await picker.selectOption({ index: 1 });
    await expect(page).toHaveURL(/source=/);
    await page.reload();
    await expect(picker.locator('option:checked')).toHaveText(label!);
  } else {
    await expect(sources(page).getByRole('link', { name: /All posts/ })).toContainText(/\d+ \/ \d+/);
    const first = sources(page).getByRole('link', { name: /Synthetic Source 01/ });
    await expect(first).toContainText(/\d+ \/ \d+/);
    // The first 8 by size, then the rest behind one control.
    await expect(sources(page).locator('a[data-source]:visible')).toHaveCount(8);
    await sources(page).getByText(/^Show \d+ more sources$/).click();
    await expect(sources(page).locator('a[data-source]:visible')).toHaveCount(17);
    await expect(sources(page).getByRole('link', { name: /^Ideas/ })).toBeVisible();
    await expect(sources(page).getByRole('link', { name: /^Archive/ })).toBeVisible();
    await first.click();
    await expect(page).toHaveURL(/source=Synthetic\+Source\+01|source=Synthetic%20Source%2001/);
    await expect(first).toHaveAttribute('aria-current', 'page');
    await page.reload();
    await expect(sources(page).getByRole('link', { name: /Synthetic Source 01/ })).toHaveAttribute('aria-current', 'page');
  }
  await expect(page.getByTestId('source-summary')).not.toHaveText(allPosts!);
  await expect(page.getByRole('heading', { name: /Synthetic Source/, level: 2 })).toBeVisible();
});

test('LIB-3: lanes, filters, grouping, search and paging combine, and the counts match the rows', async ({ page }) => {
  await seed(page, 600);
  await page.goto('/review');
  const review = await laneCount(page, 'review');
  expect(review).toBeGreaterThan(50);
  await expect(page.getByTestId('result-count')).toHaveText(`Showing 1 to 50 of ${review} in To review`);
  await expect(rows(page)).toHaveCount(50);

  // Paging: page 2 continues, nothing repeats.
  const firstPage = await rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-post-id')));
  await page.getByRole('link', { name: 'Next page' }).click();
  await expect(page).toHaveURL(/page=2/);
  const secondPage = await rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-post-id')));
  expect(secondPage.length).toBeGreaterThan(0);
  expect(secondPage.filter((id) => firstPage.includes(id))).toEqual([]);

  // A lane tab switches the rows and resets the page; the tab count is the row count.
  await lanes(page).getByRole('link', { name: /^Approved/ }).click();
  await expect(page).toHaveURL(/lane=approved/);
  expect(page.url()).not.toContain('page=');
  const approved = await laneCount(page, 'approved');
  await expect(page.getByTestId('result-count')).toContainText(`of ${approved} in Approved`);

  // Platform + search + sort + group are in the URL and combine.
  await openFilters(page);
  await page.getByLabel('Platform', { exact: true }).selectOption('X');
  await page.getByLabel('Group by').selectOption('platform');
  await page.getByLabel('Sort', { exact: true }).selectOption('hook');
  await page.locator('#posts-search').fill('synthetic hook 1');
  await expect(page).toHaveURL(/platform=X/);
  await expect(page).toHaveURL(/group=platform/);
  await expect(page).toHaveURL(/sort=hook/);
  await expect(page).toHaveURL(/q=synthetic\+hook\+1|q=synthetic%20hook%201/);
  await expect(page.getByTestId('result-count')).toContainText('in Approved');
  const filtered = await laneCount(page, 'approved');
  expect(filtered).toBeLessThan(approved);
  const shown = await rows(page).count();
  expect(shown).toBe(Math.min(filtered, 50));
  // Every visible row is an X version whose hook or copy contains the search.
  for (const chip of await page.locator('table [data-testid="platform-chip"]:visible, ul [data-testid="platform-chip"]:visible').allTextContents()) expect(chip).toContain('X');
  await expect(page.locator('[data-testid="group-header"]').first()).toContainText('X');

  // A search with no results is a no-match screen with a way back.
  await page.locator('#posts-search').fill('zzz nothing matches this');
  await expect(page.locator('[data-state="no_match"]')).toBeVisible();
  await page.getByRole('link', { name: 'Clear filters' }).click();
  await expect(page).not.toHaveURL(/q=|platform=/);
  await expect(rows(page).first()).toBeVisible();
});

test('LIB-3: groups show their theme and count; posts with no theme are in No theme, last', async ({ page }) => {
  test.skip(phone(page), 'group headers are table rows on desktop');
  await seed(page, 600);
  await page.goto('/review?source=Synthetic+Source+01&lane=review');
  const headers = page.getByTestId('group-header');
  await expect(headers.first()).toContainText(/ · \d+ to review/);
  const texts = await headers.allTextContents();
  expect(texts.length).toBeGreaterThan(1);
  if (texts.some((t) => t.startsWith('No theme'))) expect(texts.at(-1)).toMatch(/^No theme/);
  await page.getByLabel('Group by').selectOption('none');
  await expect(headers).toHaveCount(0);
});

test('LIB-4: the LinkedIn and X versions of one idea are one row with both chips', async ({ page }) => {
  await seed(page, 600);
  // Idea 24 is a pair: one row, two platform chips, opened as the version matching the Platform filter.
  await page.goto('/review?q=synthetic+hook+24+on');
  await expect(rows(page)).toHaveCount(1);
  const row = rows(page).first();
  await expect(row.getByTestId('platform-chip').filter({ visible: true })).toHaveText([/LinkedIn/, /X/]);
  const linkedIn = await row.getAttribute('data-post-id');
  await page.goto('/review?q=synthetic+hook+24+on&platform=X');
  await expect(rows(page)).toHaveCount(1);
  expect(await rows(page).first().getAttribute('data-post-id')).not.toBe(linkedIn);
  await expect(rows(page).first().getByTestId('platform-chip').filter({ visible: true })).toHaveCount(1);
});

test('a pair whose versions are in different lanes shows in each lane, with only the versions there', async ({ page }) => {
  await seed(page, 600);
  // Idea 46: LinkedIn is still to review, X was approved.
  await page.goto('/review?q=synthetic+hook+46+on');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().getByTestId('platform-chip').filter({ visible: true })).toHaveText([/LinkedIn/]);
  await page.goto('/review?q=synthetic+hook+46+on&lane=approved');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().getByTestId('platform-chip').filter({ visible: true })).toHaveText([/X/]);
});

test('LIB-5: with 2,000 posts the page stays one bounded request with 50 rows', async ({ page }) => {
  await seed(page, 2000);
  const started = Date.now();
  const response = await page.goto('/review');
  const elapsed = Date.now() - started;
  const html = await response!.text();
  await expect(rows(page)).toHaveCount(50);
  // Stated budget: 50 rows in the DOM, the server-rendered page under 600 KB and the first page in under 10 s on the fake store.
  expect(html.length).toBeLessThan(600_000);
  expect(elapsed).toBeLessThan(10_000);
  // The whole library is not in the page: a post from the last page is absent.
  const review = await laneCount(page, 'review');
  expect(review).toBeGreaterThan(900);
  await expect(page.getByTestId('result-count')).toHaveText(`Showing 1 to 50 of ${review} in To review`);
  await expect(page.getByText(new RegExp(`Page 1 of ${Math.ceil(review / 50)}`))).toBeVisible();
  // Search across the whole library finds a post by its copy: idea 774 is a LinkedIn and X pair, so one row.
  await page.locator('#posts-search').fill('Synthetic body 774, version');
  await expect(rows(page)).toHaveCount(1);
});

test('LIB-6: Previous / Next / Save & next walk the posts across pages, and nothing is lost behind More', async ({ page }) => {
  await seed(page, 600);
  await page.goto('/review?source=Synthetic+Source+01');
  const first = await rows(page).first().getAttribute('data-post-id');
  const second = await rows(page).nth(1).getAttribute('data-post-id');
  await open(page, first!);
  const panel = page.getByRole('dialog');
  await expect(panel.getByTestId('panel-position')).toHaveText(/^1 of \d+$/);
  await expect(panel.getByRole('button', { name: 'Previous' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`post=${second}`));
  await expect(panel.getByTestId('panel-position')).toHaveText(/^2 of \d+$/);
  await panel.getByRole('button', { name: 'Previous' }).click();
  await expect(page).toHaveURL(new RegExp(`post=${first}`));
  await expect(panel.getByRole('button', { name: /Save & next|Save/ }).first()).toBeVisible();
  await panel.getByRole('button', { name: 'Close' }).click();

  // The same walk crosses a page boundary in one bounded request for the other page.
  await page.goto('/review?source=Synthetic+Source+01&page=1');
  const total = await laneCount(page, 'review');
  test.skip(total <= 50, 'source has one page');
  const last = await rows(page).last().getAttribute('data-post-id');
  await open(page, last!);
  await expect(panel.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(/page=2/);
  // The list behind the panel follows, and the walk keeps working on the new page.
  await expect(page.getByTestId('result-count')).toContainText('Showing 51 to');
  await expect(panel.getByTestId('panel-position')).toHaveText(/^51 of \d+$/);
  const onSecond = new URL(page.url()).searchParams.get('post');
  await panel.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(panel.getByTestId('panel-position')).toHaveText(/^52 of \d+$/);
  expect(new URL(page.url()).searchParams.get('post')).not.toBe(onSecond);
  await panel.getByRole('button', { name: 'Previous' }).click();
  await expect(panel.getByTestId('panel-position')).toHaveText(/^51 of \d+$/);
  await panel.getByRole('button', { name: 'Previous' }).click();
  await expect(page).toHaveURL(new RegExp(`post=${last}`));
  await expect(page).toHaveURL(/page=1/);
  await expect(page.getByTestId('result-count')).toContainText('Showing 1 to 50');
});

test('LIB-6: hook columns and bulk image actions are behind More, off by default, and sort and group stay reachable', async ({ page }) => {
  test.skip(phone(page), 'column and bulk controls are desktop table features');
  await page.goto('/review');
  const table = page.getByRole('region', { name: 'Posts table' });
  await expect(table.getByRole('columnheader', { name: 'Hook template' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check images' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByLabel('Show hook columns').check();
  await expect(table.getByRole('columnheader', { name: 'Hook template' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Hook alternatives' })).toBeVisible();
  await page.getByLabel('Bulk image actions').check();
  await expect(page.getByRole('button', { name: 'Check images' })).toBeDisabled();
  await table.locator('tbody input[type="checkbox"]').first().check();
  await expect(page.getByRole('button', { name: 'Check images' })).toBeEnabled();
  await page.getByRole('button', { name: 'Check images' }).click();
  await expect(page.getByText(/\d+ completed, \d+ failed\./)).toBeVisible();

  // Sort (whole library, in the URL) and group.
  await page.getByLabel('Sort', { exact: true }).selectOption('order');
  await expect(page).toHaveURL(/sort=order/);
  await page.getByRole('button', { name: /Sort direction/ }).click();
  await expect(page).toHaveURL(/dir=desc/);
  await page.getByLabel('Group by').selectOption('status');
  await expect(page.getByTestId('group-header').first()).toContainText('To review');
});

test('review shortcuts: / focuses search, J/K move posts, Esc closes, Ctrl+Enter saves and moves on', async ({ page }) => {
  await page.goto('/review');
  const list = rows(page);
  await expect(list.nth(2)).toBeVisible();
  const [a, b, c] = await Promise.all([0, 1, 2].map((i) => list.nth(i).getAttribute('data-post-id')));
  await page.getByRole('heading', { name: 'Posts', level: 1 }).click();
  await page.keyboard.press('/');
  await expect(page.locator('#posts-search')).toBeFocused();
  await page.locator('#posts-search').fill('');
  await open(page, a!);
  const panel = page.getByRole('dialog').first();
  const copy = panel.getByRole('textbox', { name: /Post copy/ });
  await expect(copy).toBeVisible();
  const close = panel.getByRole('button', { name: 'Close' });
  await close.focus();
  await page.keyboard.press('j');
  await expect(page).toHaveURL(new RegExp(`post=${b}`));
  await expect(panel.getByTestId('panel-position')).toHaveText(/^2 of \d+$/);
  // The new post puts the cursor in its copy; wait for that before moving focus, or it is stolen back.
  await expect(copy).toBeFocused();
  await close.focus();
  await page.keyboard.press('k');
  await expect(page).toHaveURL(new RegExp(`post=${a}`));
  await expect(copy).toBeFocused();
  await copy.fill('A synthetic library draft');
  await copy.press('Control+Enter');
  await expect(page).toHaveURL(new RegExp(`post=${b}`));
  await expect(copy).toBeFocused();
  await panel.getByRole('button', { name: 'Save & next' }).click();
  await expect(page).toHaveURL(new RegExp(`post=${c}`));
  await close.focus();
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/post=/);
});

test('approving a post from the panel moves the lane counts when the panel closes', async ({ page }) => {
  await page.goto('/review');
  const before = { review: await laneCount(page, 'review'), approved: await laneCount(page, 'approved') };
  await open(page, 'SYN-L001');
  const panel = page.getByRole('dialog');
  await panel.getByRole('button', { name: 'Approve and queue' }).click();
  await expect(panel.getByText('Approved and queued for scheduling.')).toBeVisible();
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => laneCount(page, 'approved')).toBe(before.approved + 1);
  expect(await laneCount(page, 'review')).toBe(before.review - 1);
});

test('a viewer sees the library and can open a post read-only', async ({ page }) => {
  expect((await page.request.post('/api/test-auth', { data: { as: 'viewer' } })).status()).toBe(200);
  await page.goto('/review');
  await expect(rows(page).first()).toBeVisible();
  await open(page, 'SYN-L001');
  const panel = page.getByRole('dialog');
  // Wait for the post itself: asserting absence before the panel has loaded proves nothing.
  await expect(panel.getByTestId('panel-meta')).toBeVisible();
  await expect(panel.getByText('Read-only access.').first()).toBeVisible();
  // "Save & next" in the top bar only moves on when there is nothing to save; the viewer has no way to save a draft or approve.
  await expect(panel.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Approve and queue' })).toHaveCount(0);
});

test('an empty lane says so and points to the next lane that has posts', async ({ page }) => {
  await page.goto('/review?lane=scheduled');
  await expect(page.locator('[data-state="empty"]')).toContainText(/Nothing scheduled/i);
  await page.getByRole('link', { name: 'Show To review' }).click();
  await expect(page).not.toHaveURL(/lane=/);
  await expect(rows(page).first()).toBeVisible();
});

test('a failed library read shows the error state and the sources column stays usable', async ({ page }) => {
  await control(page, { kind: 'fail', provider: 'sheet', op: 'read', code: 'PROVIDER_UNAVAILABLE', tab: 'Content Library' });
  await page.goto('/review');
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page.locator('[data-state="no_match"], [data-state="empty"]')).toHaveCount(0);
  if (!phone(page)) {
    await sources(page).getByRole('link', { name: /^Ideas/ }).click();
    await expect(page.getByRole('heading', { name: 'Ideas', level: 1 })).toBeVisible();
  }
  await page.goto('/review');
  await expect(rows(page).first()).toBeVisible();
});

test('a throttled library read offers recovery instead of a server error', async ({ page }) => {
  await control(page, { kind: 'fail', provider: 'sheet', op: 'read', tab: 'Content Library', code: 'RATE_LIMITED' });
  await page.goto('/review');
  await expect(page.getByText('Slow down requested')).toBeVisible();
  await page.getByRole('link', { name: 'Try again' }).click();
  await expect(rows(page).first()).toBeVisible();
});

test('LIB-7: axe is clean and nothing scrolls sideways on the library at 2,000 posts', async ({ page }, testInfo) => {
  await seed(page, 2000);
  for (const path of ['/review', '/review?source=Synthetic+Source+02&lane=approved', '/review?view=ideas']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const violations = (await scanAxe(page)).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(violations.map((v) => v.id), path).toEqual([]);
    await expectNoSidewaysScroll(page);
  }
  await page.goto('/review');
  await page.screenshot({ path: testInfo.outputPath(`posts-library-${page.viewportSize()!.width}.png`) });
});
