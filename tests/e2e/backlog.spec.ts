import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { openFilters } from './support/filters';

/**
 * Backlog (Content Queue idea-stage rows), spreadsheet-style. Grouped by
 * source, each group a dense table with the hook edited in place and Approve /
 * Skip done in place; the row (or its Open link) opens the side panel via
 * `?queue=<Library ID>`. Every write goes through the same mutation envelope as
 * Review transitions. Runs against the synthetic fakes (2 sources, 5 ideas: see
 * src/fixtures/synthetic.ts syntheticQueueRows), at both 375 and 1280 px: the
 * wide table and the stacked phone list both carry `data-library-id`, so the
 * helpers below address whichever one is visible.
 */
async function signInAs(request: APIRequestContext, as: 'owner' | 'viewer') {
  expect((await request.post('/api/test-auth', { data: { as } })).status()).toBe(200);
}

function group(page: Page, source: string): Locator {
  // CS-097: the Filters disclosure also lists source names; idea groups are the ones with an idea count.
  return page.locator('details').filter({ hasText: source }).filter({ hasText: /\(\d+ ideas?\)/ });
}

async function openGroup(page: Page, source: string): Promise<Locator> {
  const g = group(page, source);
  await g.locator('summary').click();
  return g;
}

/** The visible row (table row from md up, stacked list item below) for one idea. */
function row(g: Locator, libraryId: string): Locator {
  return g.locator(`[data-library-id="${libraryId}"]:visible`);
}

test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'reset' } })).status()).toBe(200);
  await signInAs(page.request, 'owner');
});

test('the Backlog nav link is visible and opens the Backlog page', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Primary' });
  // CS-097: on phones Backlog sits under More.
  if ((page.viewportSize()?.width ?? 1280) <= 800) await nav.getByText('More', { exact: true }).click();
  const link = nav.getByRole('link', { name: 'Backlog' });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/backlog$/);
  await expect(page.getByRole('heading', { name: 'Backlog', level: 1 })).toBeVisible();
});

test('a throttled Library read offers recovery instead of a server error', async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'fail', provider: 'sheet', op: 'read', tab: 'Content Library', code: 'RATE_LIMITED' } })).status()).toBe(200);
  await page.goto('/backlog');
  await expect(page.getByText('Slow down requested')).toBeVisible();
  await page.getByRole('link', { name: 'Try again' }).click();
  await expect(page.getByRole('region', { name: 'Content Library posts' })).toBeVisible();
});

test('Content Library is the primary backlog with source, hooks, draft and safe next-post navigation', async ({ page }) => {
  await page.goto('/backlog');
  const table = page.getByRole('region', { name: 'Content Library posts' });
  await expect(table).toBeVisible();
  if (page.viewportSize()!.width >= 768) {
    // CS-097: hook columns are off by default and come back through the column control.
    await page.getByLabel('Show hook columns').check();
    for (const heading of ['Content Source', 'Hook Template', 'Hook Alternatives', 'Content', 'Status']) {
      await expect(table.getByRole('columnheader', { name: heading, exact: true })).toBeVisible();
    }
  }
  const first = table.locator('[data-backlog-id]:visible').first();
  const firstId = await first.getAttribute('data-backlog-id');
  await first.getByRole('link', { name: /^Edit / }).click();
  await expect(page).toHaveURL(new RegExp(`post=${firstId}`));
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page).not.toHaveURL(new RegExp(`post=${firstId}`));
});

test('Backlog editor moves across page 1/2 in either direction, with private search and dirty guard', async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'seed_library_pages' } })).status()).toBe(200);
  await page.goto('/backlog');
  await expect(page.getByText('57 posts · page 1 of 2')).toBeVisible();
  const table = page.getByRole('region', { name: 'Content Library posts' });
  const last = table.locator('[data-backlog-id]:visible').last();
  const lastId = await last.getAttribute('data-backlog-id');
  await last.getByRole('link', { name: /^Edit / }).click();
  const panel = page.getByRole('dialog').first();
  await expect(panel.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('57 posts · page 2 of 2')).toBeVisible();
  await expect(page).toHaveURL(/page=2/);
  const firstId = await table.locator('[data-backlog-id]:visible').first().getAttribute('data-backlog-id');
  await expect(page).toHaveURL(new RegExp(`post=${firstId}`));
  await panel.getByRole('button', { name: 'Previous' }).click();
  await expect(page.getByText('57 posts · page 1 of 2')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`post=${lastId}`));

  await page.route('**/api/backlog/search', async (route) => { await route.fulfill({ status: 429, contentType: 'application/json', body: '{"ok":false}' }); });
  await panel.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('The next page could not load');
  await expect(page.getByText('57 posts · page 1 of 2')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`post=${lastId}`));
  await page.unroute('**/api/backlog/search');
  await panel.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL(new RegExp(`post=${firstId}`));

  await panel.getByRole('button', { name: 'Close' }).click();
  await page.getByLabel('Find a post').fill('Synthetic body');
  await expect(page.getByText('45 posts · page 1 of 2')).toBeVisible();
  await openFilters(page);
  await page.getByLabel('Sort').selectOption('hook');
  await expect(page.getByText('45 posts · page 1 of 2')).toBeVisible();
  await expect(page.getByLabel('Find a post')).toHaveValue('Synthetic body');
  await table.locator('[data-backlog-id]:visible').last().getByRole('link', { name: /^Edit / }).click();
  await expect(page.getByLabel('Find a post')).toHaveValue('Synthetic body');
  const before = page.url();
  const copy = panel.getByRole('textbox', { name: /Post copy/ });
  await expect(copy).toBeVisible();
  await copy.fill('An unsaved synthetic draft');
  await panel.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('dialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Stay and keep editing' }).click();
  expect(page.url()).toBe(before);
  await expect(copy).toHaveValue('An unsaved synthetic draft');
  await panel.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('dialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Leave and discard changes' }).click();
  await expect(page.getByText('45 posts · page 2 of 2')).toBeVisible();
  await expect(page.getByLabel('Find a post')).toHaveValue('Synthetic body');
  expect(page.url()).not.toContain('Synthetic%20body');
  await panel.getByRole('button', { name: 'Previous' }).click();
  await expect(page.getByText('45 posts · page 1 of 2')).toBeVisible();
});

test('Backlog status reasons are visible on tap and keyboard without changing posts', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/backlog');
  const rows = page.getByRole('region', { name: 'Content Library posts' }).locator('[data-backlog-id]:visible');
  const first = rows.first().locator('details');
  const second = rows.nth(1).locator('details');
  await expect(first.locator('p')).toBeHidden();
  await first.locator('summary').click();
  await expect(first.locator('p')).toBeVisible();
  await second.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(second.locator('p')).toBeVisible();
  await expect(first.locator('p')).toBeHidden();
  await expect(page).toHaveURL(/\/backlog$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('Content Source filter narrows Library rows and preserves idea view separately', async ({ page }) => {
  await page.goto('/backlog');
  await openFilters(page);
  const source = page.getByLabel('Source', { exact: true });
  const firstSource = await source.locator('option').nth(1).textContent();
  await source.selectOption({ label: firstSource! });
  const rows = page.getByRole('region', { name: 'Content Library posts' }).locator('[data-backlog-id]:visible');
  await expect(rows.first()).toContainText(firstSource!);
  await page.getByRole('link', { name: 'Ideas in Content Queue' }).click();
  await expect(page.getByRole('heading', { name: 'Backlog ideas' })).toBeVisible();
});

test('Backlog search, status, sort and column controls keep private search out of URL', async ({ page }) => {
  await page.goto('/backlog');
  const table = page.getByRole('region', { name: 'Content Library posts' });
  await page.getByLabel('Find a post').fill('Most people negotiate the salary');
  await expect(page.getByText('1 post · page 1 of 1')).toBeVisible();
  await expect(table.locator('[data-backlog-id]:visible')).toHaveCount(1);
  expect(page.url()).not.toContain('Most%20people');
  await openFilters(page);
  await page.getByRole('group', { name: 'Platform', exact: true }).getByRole('button', { name: 'LinkedIn', exact: true }).click();
  await expect(page.getByLabel('Find a post')).toHaveValue('Most people negotiate the salary');
  await expect(page.getByText('1 post · page 1 of 1')).toBeVisible();
  await page.getByLabel('Find a post').fill('');
  await openFilters(page);
  await page.getByLabel('Sort').selectOption('source');
  await expect(page).toHaveURL(/sort=source/);
  await page.getByRole('combobox', { name: 'Status' }).selectOption({ index: 1 });
  await expect(page).toHaveURL(/status=/);
  if (page.viewportSize()!.width >= 768) {
    await page.getByLabel('Show hook columns').uncheck();
    await expect(table.getByRole('columnheader', { name: 'Hook Template' })).toHaveCount(0);
    await page.getByLabel('Show hook columns').check();
    await expect(table.getByRole('columnheader', { name: 'Hook Template' })).toBeVisible();
  }
});

test('Backlog shows a visible title and finds the readable slug without putting it in the URL', async ({ page }) => {
  await page.goto('/backlog');
  const table = page.getByRole('region', { name: 'Content Library posts' });
  await expect(table.locator('[data-backlog-id]:visible').first().getByText('Negotiate scope first', { exact: true })).toBeVisible();
  await page.getByLabel('Find a post').fill('negotiate scope first');
  await expect(page.getByText('1 post · page 1 of 1')).toBeVisible();
  await expect(table.locator('[data-backlog-id]:visible')).toHaveCount(1);
  expect(page.url()).not.toContain('negotiate');
});

test('Backlog editor is focused and the post list fits a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/backlog');
  const region = page.getByRole('region', { name: 'Content Library posts' });
  await expect(region.locator('[data-backlog-id]:visible').first()).toBeVisible();
  await region.locator('[data-backlog-id]:visible').first().getByRole('link', { name: /^Edit / }).click();
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('textbox', { name: /Post copy/ })).toBeVisible();
  await expect(panel.locator('summary').filter({ hasText: 'English check' })).toBeVisible();
  await expect(panel.locator('summary').filter({ hasText: 'Hook review' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(panel.getByRole('textbox', { name: /Post copy/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('the page shows the 2 synthetic source groups, closed by default, with idea counts', async ({ page }) => {
  await page.goto('/backlog?view=ideas');
  // Scoped to the group heading, not the source also present as a Reference filter option.
  await expect(group(page, 'Synthetic Backlog Ideas').getByText('(3 ideas)')).toBeVisible();
  await expect(group(page, 'Synthetic Interview Prep').getByText('(2 ideas)')).toBeVisible();
  // Closed by default: rows are not visible until their group is opened.
  await expect(page.locator('[data-library-id="IDEA-BL-0001"]:visible')).toHaveCount(0);
});

test('an opened group is a numbered table: one row per idea with its hook and actions, no Library ID or duplicate Approved column (CS-097)', async ({ page }) => {
  await page.goto('/backlog?view=ideas');
  const g = await openGroup(page, 'Synthetic Backlog Ideas');
  await expect(g.locator('[data-library-id]:visible')).toHaveCount(3);
  const first = row(g, 'IDEA-BL-0001');
  await expect(first).toContainText('1');
  await expect(g.getByRole('columnheader', { name: 'Library ID' })).toHaveCount(0);
  await expect(g.getByRole('columnheader', { name: 'Approved', exact: true })).toHaveCount(0);
  await expect(first.getByRole('button', { name: /^Edit hook for IDEA-BL-0001/ })).toContainText('Remote roles hide a second negotiation.');
  await expect(first.getByRole('button', { name: 'Approve' })).toBeVisible();
  await expect(first.getByRole('button', { name: 'Skip' })).toBeVisible();
  await expect(first.getByRole('link', { name: 'Open IDEA-BL-0001 in the panel' })).toBeVisible();
  // Third row is numbered 3.
  await expect(row(g, 'IDEA-BL-0003').locator(':scope > *').first()).toHaveText(/^3/);
});

test('the Open link opens the side panel via the queue param', async ({ page }) => {
  await page.goto('/backlog?view=ideas');
  const g = await openGroup(page, 'Synthetic Backlog Ideas');
  await row(g, 'IDEA-BL-0001').getByRole('link', { name: 'Open IDEA-BL-0001 in the panel' }).click();
  await expect(page).toHaveURL(/queue=IDEA-BL-0001/);
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('heading', { name: /Remote roles hide a second negotiation/i })).toBeVisible();
  await expect(panel.getByLabel('Hook')).toHaveValue('Remote roles hide a second negotiation.');
});

test('clicking the row itself (not a control) also opens the panel', async ({ page }) => {
  await page.goto('/backlog?view=ideas');
  const g = await openGroup(page, 'Synthetic Backlog Ideas');
  // The row-number cell is plain text, so this click lands on the row, not on a control.
  await row(g, 'IDEA-BL-0002').getByText('2', { exact: true }).first().click();
  await expect(page).toHaveURL(/queue=IDEA-BL-0002/);
  await expect(page.getByRole('dialog').getByLabel('Hook')).toHaveValue('A slow counteroffer is still a counteroffer.');
});

test('editing a hook in place: Enter saves, and the new hook survives a reload', async ({ page }) => {
  await page.goto('/backlog?view=ideas');
  const g = await openGroup(page, 'Synthetic Backlog Ideas');
  const r = row(g, 'IDEA-BL-0002');
  await r.getByRole('button', { name: /^Edit hook for IDEA-BL-0002/ }).click();
  const input = r.getByRole('textbox', { name: 'Hook for IDEA-BL-0002' });
  await expect(input).toHaveValue('A slow counteroffer is still a counteroffer.');
  await input.fill('A slow counteroffer is still a counteroffer, act on it.');
  await input.press('Enter');
  await expect(r.getByRole('status')).toHaveText('Saved');
  await expect(r.getByRole('button', { name: /^Edit hook for IDEA-BL-0002/ })).toContainText('A slow counteroffer is still a counteroffer, act on it.');
  // No panel was involved.
  await expect(page).not.toHaveURL(/queue=/);

  await page.reload();
  const again = await openGroup(page, 'Synthetic Backlog Ideas');
  await expect(row(again, 'IDEA-BL-0002')).toContainText('A slow counteroffer is still a counteroffer, act on it.');
});

test('a second in-place edit after the first still saves (the row keeps the new revision)', async ({ page }) => {
  await page.goto('/backlog?view=ideas');
  const g = await openGroup(page, 'Synthetic Interview Prep');
  const r = row(g, 'IDEA-BL-0005');
  for (const text of ['First edit.', 'Second edit.']) {
    await r.getByRole('button', { name: /^Edit hook for IDEA-BL-0005/ }).click();
    const input = r.getByRole('textbox', { name: 'Hook for IDEA-BL-0005' });
    await input.fill(text);
    await input.press('Enter');
    await expect(r.getByRole('status')).toHaveText('Saved');
  }
  await page.reload();
  await expect(row(await openGroup(page, 'Synthetic Interview Prep'), 'IDEA-BL-0005')).toContainText('Second edit.');
});

test('Platform, PESTO and Hook template save in sequence and survive a reload', async ({ page }) => {
  await page.goto('/backlog?view=ideas');
  const g = await openGroup(page, 'Synthetic Backlog Ideas');
  const r = row(g, 'IDEA-BL-0001');

  const platformWrite = page.waitForRequest((req) => req.url().includes('/api/backlog/edit') && req.method() === 'POST');
  await r.getByRole('combobox', { name: 'Platform for IDEA-BL-0001' }).selectOption('X');
  expect(((await platformWrite).postDataJSON() as { patch: Record<string, string> }).patch).toEqual({ platform: 'X' });
  await expect(r.getByRole('status')).toHaveText('Saved');

  const pestoWrite = page.waitForRequest((req) => req.url().includes('/api/backlog/edit') && req.method() === 'POST');
  await r.getByRole('button', { name: /^Edit pesto stage for IDEA-BL-0001/ }).click();
  const pesto = r.getByRole('textbox', { name: 'PESTO stage for IDEA-BL-0001' });
  await pesto.fill('Opinions');
  await pesto.press('Enter');
  expect(((await pestoWrite).postDataJSON() as { patch: Record<string, string> }).patch).toEqual({ pesto: 'Opinions' });
  await expect(r.locator('[data-text-cell="PESTO stage"] [role="status"]')).toHaveText('Saved');
  await expect(r.locator('[data-pillar-tone="opinions"]')).toContainText('Opinions');

  const templateWrite = page.waitForRequest((req) => req.url().includes('/api/backlog/edit') && req.method() === 'POST');
  await r.getByRole('button', { name: /^Edit hook template for IDEA-BL-0001/ }).click();
  // A text input with a datalist has the accessibility role `combobox`.
  const template = r.getByRole('combobox', { name: 'Hook template for IDEA-BL-0001' });
  await expect(template).toHaveAttribute('list', /.+/);
  await template.fill('Story #7 - The day X changed how I Y');
  await template.press('Enter');
  expect(((await templateWrite).postDataJSON() as { patch: Record<string, string> }).patch).toEqual({ hookTemplate: 'Story #7 - The day X changed how I Y' });
  await expect(r.locator('[data-text-cell="Hook template"] [role="status"]')).toHaveText('Saved');
  await expect(page).not.toHaveURL(/queue=/);

  await page.reload();
  const saved = row(await openGroup(page, 'Synthetic Backlog Ideas'), 'IDEA-BL-0001');
  await expect(saved.getByRole('combobox', { name: 'Platform for IDEA-BL-0001' })).toHaveValue('X');
  await expect(saved.getByRole('button', { name: /^Edit pesto stage for IDEA-BL-0001/ })).toContainText('Opinions');
  await expect(saved.getByRole('button', { name: /^Edit hook template for IDEA-BL-0001/ })).toContainText('Story #7 - The day X changed how I Y');
});

test('new PESTO values become suggestions for another row and Escape does not write', async ({ page }) => {
  await page.goto('/backlog?view=ideas');
  let g = await openGroup(page, 'Synthetic Backlog Ideas');
  const first = row(g, 'IDEA-BL-0001');
  await first.getByRole('button', { name: /^Edit pesto stage for IDEA-BL-0001/ }).click();
  const firstPesto = first.getByRole('textbox', { name: 'PESTO stage for IDEA-BL-0001' });
  await firstPesto.fill('Opinions');
  await firstPesto.press('Enter');
  await expect(first.locator('[data-text-cell="PESTO stage"] [role="status"]')).toHaveText('Saved');

  await page.reload();
  g = await openGroup(page, 'Synthetic Backlog Ideas');
  const second = row(g, 'IDEA-BL-0002');
  await second.getByRole('button', { name: /^Edit pesto stage for IDEA-BL-0002/ }).click();
  const secondPesto = second.getByRole('combobox', { name: 'PESTO stage for IDEA-BL-0002' });
  const listId = await secondPesto.getAttribute('list');
  expect(listId).toBeTruthy();
  // Select by the option rather than interpolating React's opaque useId into
  // CSS; that id is allowed to contain selector punctuation.
  await expect(page.locator('datalist option[value="Opinions"]')).toHaveCount(1);

  let writes = 0;
  const countWrite = (req: { url(): string; method(): string }) => {
    if (req.url().includes('/api/backlog/edit') && req.method() === 'POST') writes += 1;
  };
  page.on('request', countWrite);
  await secondPesto.fill('Must not be saved');
  await secondPesto.press('Escape');
  await page.waitForTimeout(100);
  page.off('request', countWrite);
  expect(writes).toBe(0);
  await expect(second.getByRole('button', { name: /^Edit pesto stage for IDEA-BL-0002/ })).toContainText('No PESTO stage');
});

test('Escape reverts an in-progress hook edit without saving', async ({ page }) => {
  await page.goto('/backlog?view=ideas');
  const g = await openGroup(page, 'Synthetic Backlog Ideas');
  const r = row(g, 'IDEA-BL-0003');
  await r.getByRole('button', { name: /^Edit hook for IDEA-BL-0003/ }).click();
  const input = r.getByRole('textbox', { name: 'Hook for IDEA-BL-0003' });
  await input.fill('This must not be saved');
  await input.press('Escape');
  await expect(r.getByRole('button', { name: /^Edit hook for IDEA-BL-0003/ })).toContainText('Benefits are salary you forgot to count.');
  await expect(r.getByRole('status')).toHaveCount(0);

  await page.reload();
  const again = await openGroup(page, 'Synthetic Backlog Ideas');
  await expect(row(again, 'IDEA-BL-0003')).toContainText('Benefits are salary you forgot to count.');
  await expect(again.getByText('This must not be saved')).toHaveCount(0);
});

test('Approve writes the review status in place and the row reports it, no panel needed', async ({ page }) => {
  await page.goto('/backlog?view=ideas');
  const g = await openGroup(page, 'Synthetic Backlog Ideas');
  const r = row(g, 'IDEA-BL-0001');
  const write = page.waitForRequest((req) => req.url().includes('/api/backlog/edit') && req.method() === 'POST');
  await r.getByRole('button', { name: 'Approve' }).click();
  const body = (await write).postDataJSON() as { libraryId: string; patch: Record<string, string> };
  expect(body.libraryId).toBe('IDEA-BL-0001');
  expect(body.patch).toEqual({ reviewStatus: 'Approved' });
  await expect(r.locator('[data-decided="Approved"]')).toHaveText(/Approved/);
  await expect(r.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(r.getByRole('button', { name: 'Skip' })).toHaveCount(0);
  // Open is still offered for the full editor.
  await expect(r.getByRole('link', { name: 'Open IDEA-BL-0001 in the panel' })).toBeVisible();
  await expect(page).not.toHaveURL(/queue=/);
});

test('Skip writes the review status in place', async ({ page }) => {
  await page.goto('/backlog?view=ideas');
  const g = await openGroup(page, 'Synthetic Interview Prep');
  const r = row(g, 'IDEA-BL-0004');
  const write = page.waitForRequest((req) => req.url().includes('/api/backlog/edit') && req.method() === 'POST');
  await r.getByRole('button', { name: 'Skip' }).click();
  expect(((await write).postDataJSON() as { patch: Record<string, string> }).patch).toEqual({ reviewStatus: 'Skipped' });
  await expect(r.locator('[data-decided="Skipped"]')).toHaveText('Skipped');
});

test('editing the hook in the panel and saving updates the table row', async ({ page }) => {
  await page.goto('/backlog?view=ideas&queue=IDEA-BL-0002');
  const panel = page.getByRole('dialog');
  const hook = panel.getByLabel('Hook');
  await expect(hook).toHaveValue('A slow counteroffer is still a counteroffer.');
  await hook.fill('A slow counteroffer is still a counteroffer, act on it.');
  const save = panel.getByRole('button', { name: 'Save' });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(panel.getByText('Saved.')).toBeVisible();
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(page).not.toHaveURL(/queue=/);

  await page.reload();
  const g = await openGroup(page, 'Synthetic Backlog Ideas');
  await expect(row(g, 'IDEA-BL-0002')).toContainText('A slow counteroffer is still a counteroffer, act on it.');
});

test('a viewer sees Platform, PESTO, Hook template and Hook as plain text, with only Open actionable', async ({ page }) => {
  await signInAs(page.request, 'viewer');
  await page.goto('/backlog?view=ideas');
  const g = await openGroup(page, 'Synthetic Backlog Ideas');
  const r = row(g, 'IDEA-BL-0001');
  await expect(r).toContainText('LinkedIn');
  await expect(r).toContainText('No PESTO stage');
  await expect(r).toContainText('Contrarian #12 - Everyone says X, but Y');
  await expect(r).toContainText('Remote roles hide a second negotiation.');
  await expect(r.getByRole('button')).toHaveCount(0);
  await expect(r.getByRole('textbox')).toHaveCount(0);
  await expect(r.getByRole('combobox')).toHaveCount(0);
  await expect(r.getByRole('link', { name: 'Open IDEA-BL-0001 in the panel' })).toBeVisible();
});

test('a viewer cannot edit in the panel either: read-only with no Save button', async ({ page }) => {
  await signInAs(page.request, 'viewer');
  await page.goto('/backlog?view=ideas&queue=IDEA-BL-0003');
  const panel = page.getByRole('dialog');
  await expect(panel.getByText('Read-only access.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await expect(panel.getByLabel('Hook')).not.toBeEditable();
});

test('closing the panel with an unsaved edit asks first and staying keeps the edit (UX-04)', async ({ page }) => {
  await page.goto('/backlog?view=ideas&queue=IDEA-BL-0004');
  const panel = page.getByRole('dialog').first();
  const hook = panel.getByLabel('Hook');
  await expect(hook).toHaveValue(/./);
  await hook.fill('An unsaved backlog edit');
  await panel.getByRole('button', { name: 'Close' }).click();
  const confirm = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Stay and keep editing' }).click();
  await expect(confirm).toBeHidden();
  await expect(page).toHaveURL(/queue=IDEA-BL-0004/);
  await expect(hook).toHaveValue('An unsaved backlog edit');
});

test('Backlog headers sort the whole inventory and a second click reverses it (CS-043)', async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'seed_library_pages' } })).status()).toBe(200);
  await page.goto('/backlog');
  await expect(page.getByText('57 posts · page 1 of 2')).toBeVisible();
  const table = page.getByRole('region', { name: 'Content Library posts' });
  const rows = table.locator('[data-backlog-id]:visible');
  if (page.viewportSize()!.width >= 768) {
    const cellText = async (column: number) => (await rows.first().locator('td:not(:has(input[type=checkbox]))').nth(column).textContent()) ?? '';
    const number = table.getByRole('columnheader', { name: '#', exact: true });
    await expect(number).toHaveAttribute('aria-sort', 'ascending');
    const firstRow = Number(await cellText(0));
    await number.getByRole('button').click();
    await expect(page).toHaveURL(/dir=desc/);
    await expect(number).toHaveAttribute('aria-sort', 'descending');
    // Descending Sheet order starts from the end of the whole inventory, not page 1's last row.
    await expect.poll(async () => Number(await cellText(0))).toBeGreaterThan(firstRow + 40);

    const source = table.getByRole('columnheader', { name: 'Content Source', exact: true });
    await source.getByRole('button').click();
    await expect(page).toHaveURL(/sort=source/);
    await expect(page).not.toHaveURL(/dir=desc/);
    await expect(source).toHaveAttribute('aria-sort', 'ascending');
    await expect(number).not.toHaveAttribute('aria-sort', /./);
    const ascending = await cellText(1);
    await source.getByRole('button').click();
    await expect(page).toHaveURL(/dir=desc/);
    await expect(source).toHaveAttribute('aria-sort', 'descending');
    await expect.poll(async () => (await cellText(1)).localeCompare(ascending)).toBeGreaterThan(0);
  } else {
    // Phones: the same sort, direction and grouping through the filter controls.
    const firstCard = async () => (await rows.first().locator('span').first().textContent()) ?? '';
    await openFilters(page);
    await page.getByLabel('Sort').selectOption('source');
    await expect(page).toHaveURL(/sort=source/);
    const ascending = await firstCard();
    await page.getByRole('button', { name: /^Order: ascending/ }).click();
    await expect(page).toHaveURL(/dir=desc/);
    await expect.poll(async () => (await firstCard()).localeCompare(ascending)).toBeGreaterThan(0);
  }

  await openFilters(page);
  await expect(page.getByLabel('PESTO', { exact: true })).toBeVisible();
  await page.getByLabel('Group', { exact: true }).selectOption('platform');
  await expect(page).toHaveURL(/group=platform/);
  await expect(table.locator('[data-backlog-group]:visible').first()).toContainText(/\d+ posts?/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('keyboard review: / focuses search, J/K and arrows move posts, Ctrl+S saves, Esc closes with the guard (CS-043)', async ({ page }) => {
  await page.goto('/backlog');
  const table = page.getByRole('region', { name: 'Content Library posts' });
  const rows = table.locator('[data-backlog-id]:visible');
  await expect(rows.nth(1)).toBeVisible();
  const firstId = await rows.nth(0).getAttribute('data-backlog-id');
  const secondId = await rows.nth(1).getAttribute('data-backlog-id');

  await page.getByRole('heading', { name: 'Backlog', level: 1 }).click();
  await page.keyboard.press('/');
  const search = page.getByLabel('Find a post');
  await expect(search).toBeFocused();
  await page.keyboard.type('/');
  await expect(search).toHaveValue('/');
  await search.fill('');

  await rows.first().getByRole('link', { name: /^Edit / }).click();
  const panel = page.getByRole('dialog').first();
  const copy = panel.getByRole('textbox', { name: /Post copy/ });
  const close = panel.getByRole('button', { name: 'Close' });
  await expect(copy).toBeFocused();
  for (const [key, id, position] of [['j', secondId, 2], ['k', firstId, 1], ['ArrowDown', secondId, 2], ['ArrowUp', firstId, 1]] as const) {
    await close.focus();
    await page.keyboard.press(key);
    await expect(page).toHaveURL(new RegExp(`post=${id}`));
    // The URL can update while the previous editor is still visible. Wait for
    // the selected post and its mount-time focus before moving focus to Close.
    await expect(panel.getByText(new RegExp(`^${position} of \\d+ ·`))).toBeVisible();
    await expect(copy).toBeFocused();
  }

  // Typing never triggers single-key shortcuts.
  await copy.fill('A synthetic keyboard draft');
  await copy.press('End');
  await copy.press('j');
  await expect(copy).toHaveValue('A synthetic keyboard draftj');
  await expect(page).toHaveURL(new RegExp(`post=${firstId}`));

  // Esc closes through the dirty guard; J still asks before discarding.
  await copy.press('Escape');
  const confirm = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Stay and keep editing' }).click();
  await expect(copy).toHaveValue('A synthetic keyboard draftj');
  await close.focus();
  await page.keyboard.press('j');
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Stay and keep editing' }).click();
  await expect(page).toHaveURL(new RegExp(`post=${firstId}`));

  // Cmd/Ctrl+S saves from inside the textarea.
  await copy.press('Control+s');
  await expect(panel.getByText('Saved to the master Markdown and mirrored to the Sheet.')).toBeVisible();
  await close.focus();
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/post=/);
});

test('bulk pass: Save & next saves, opens the next post with the cursor in the copy, and Alt+arrows move while typing (CS-047)', async ({ page }) => {
  await page.goto('/backlog');
  const table = page.getByRole('region', { name: 'Content Library posts' });
  const rows = table.locator('[data-backlog-id]:visible');
  await expect(rows.nth(2)).toBeVisible();
  const [firstId, secondId, thirdId] = await Promise.all([0, 1, 2].map((i) => rows.nth(i).getAttribute('data-backlog-id')));

  await rows.first().getByRole('link', { name: /^Edit / }).click();
  const panel = page.getByRole('dialog').first();
  const copy = panel.getByRole('textbox', { name: /Post copy/ });
  await expect(copy).toBeFocused();
  await expect(panel.getByText(/^1 of \d+ ·/)).toBeVisible();

  // Edit, then Cmd/Ctrl+Enter from inside the copy: saved, and the next post opens ready to type.
  await copy.fill('A synthetic bulk-pass draft');
  await copy.press('Control+Enter');
  await expect(page).toHaveURL(new RegExp(`post=${secondId}`));
  await expect(copy).toBeFocused();
  await expect(copy).not.toHaveValue('A synthetic bulk-pass draft');
  await expect(panel.getByText(/^2 of \d+ ·/)).toBeVisible();

  // Nothing changed: Save & next just moves on, without a leave prompt.
  await panel.getByRole('button', { name: 'Save & next' }).click();
  await expect(page).toHaveURL(new RegExp(`post=${thirdId}`));
  await expect(page.getByRole('dialog', { name: 'Leave without saving?' })).toHaveCount(0);

  // Alt+arrows move even while the cursor is in the copy.
  await copy.press('Alt+ArrowUp');
  await expect(page).toHaveURL(new RegExp(`post=${secondId}`));
  await copy.press('Alt+ArrowUp');
  await expect(page).toHaveURL(new RegExp(`post=${firstId}`));

  // The first post kept the saved text.
  await expect(copy).toHaveValue('A synthetic bulk-pass draft');

  // A failed save stays on the post and keeps the text.
  expect((await page.request.post('/api/test-control', { data: { kind: 'fail', provider: 'drive', op: 'write', code: 'PROVIDER_UNAVAILABLE' } })).status()).toBe(200);
  await copy.fill('A synthetic draft that will not save');
  await copy.press('Control+Enter');
  await expect(page).toHaveURL(new RegExp(`post=${firstId}`));
  await expect(copy).toHaveValue('A synthetic draft that will not save');
});

test('PESTO is picked from a dropdown on a post in the Posts table and in the post editor (CS-054/055)', async ({ page }) => {
  const wide = (page.viewportSize()?.width ?? 0) >= 768;
  await page.goto('/backlog');
  const r = page.locator(`${wide ? 'tr' : 'li'}[data-backlog-id="SYN-L001"]`);
  const picker = r.getByRole('combobox', { name: 'PESTO stage for SYN-L001' });
  await expect(picker.locator('option')).toContainText(['No PESTO stage', 'Personal', 'Expertise', 'Social proof', 'Trending', 'Opinions']);
  const write = page.waitForRequest((req) => req.url().includes('/api/library/SYN-L001/fields') && req.method() === 'POST');
  await picker.selectOption('Trending');
  expect(((await write).postDataJSON() as { patch: Record<string, string> }).patch).toEqual({ pesto: 'Trending' });
  await expect(r.locator('[data-pesto-field] [role="status"]')).toHaveText('Saved');

  // The editor shows the saved stage and edits it against the new Sheet revision.
  await r.getByRole('link', { name: /^Edit / }).click();
  const panel = page.getByRole('dialog');
  const editorPicker = panel.getByRole('combobox', { name: 'PESTO stage for SYN-L001' });
  await expect(editorPicker).toHaveValue('Trending');
  await editorPicker.selectOption('Opinions');
  await expect(panel.getByRole('combobox', { name: 'PESTO stage for SYN-L001' })).toHaveValue('Opinions');

  await page.goto('/backlog');
  await expect(page.locator(`${wide ? 'tr' : 'li'}[data-backlog-id="SYN-L001"]`).getByRole('combobox', { name: 'PESTO stage for SYN-L001' })).toHaveValue('Opinions');
});

test('full post copy loads on demand in the guarded panel', async ({ page }) => {
  await page.goto('/backlog');
  const post = page.locator('[data-backlog-id="SYN-L008"]:visible');
  await post.getByRole('link', { name: 'Show full post', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('textbox', { name: /Post copy/ })).toHaveValue(/End with a question, not a demand\./);
});

test('the post editor saves a chosen hook to the Sheet under the hook alternatives (CS-056)', async ({ page }) => {
  await page.goto('/backlog?post=SYN-L001');
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('heading', { name: 'Hook alternatives' })).toBeVisible();
  const field = panel.getByLabel('Chosen hook');
  await expect(field).toHaveValue('Most people negotiate the salary.');
  await expect(panel.getByRole('button', { name: 'Save hook' })).toBeDisabled();
  await field.fill('Negotiate the scope before the salary.');
  const write = page.waitForRequest((req) => req.url().includes('/api/library/SYN-L001/fields') && req.method() === 'POST');
  await panel.getByRole('button', { name: 'Save hook' }).click();
  expect(((await write).postDataJSON() as { patch: Record<string, string> }).patch).toEqual({ currentHook: 'Negotiate the scope before the salary.' });
  await expect(panel.getByLabel('Chosen hook')).toHaveValue('Negotiate the scope before the salary.');

  await page.reload();
  await expect(page.getByRole('dialog').getByLabel('Chosen hook')).toHaveValue('Negotiate the scope before the salary.');
});

test('the Backlog shows approved and queued totals for the whole Library and they move when a post is approved and queued (CS-059)', async ({ page }) => {
  await page.goto('/backlog');
  const totals = page.getByRole('region', { name: 'Content totals' });
  const num = async (label: string) => Number((await totals.locator('div', { has: page.getByText(label, { exact: true }) }).locator('dd span').first().textContent())!.replace(/,/g, ''));
  const before = { approved: await num('Approved'), queued: await num('Queued for scheduling'), total: await num('Total posts') };
  expect(before.total).toBeGreaterThan(0);
  expect(before.approved).toBeLessThanOrEqual(before.total);
  expect(before.queued).toBeLessThanOrEqual(before.approved);
  // The nav count and the total agree.
  await expect(page.getByRole('navigation', { name: 'Backlog views' })).toContainText(`Posts (${before.total})`);

  const wide = (page.viewportSize()?.width ?? 0) >= 768;
  const row = page.locator(`${wide ? 'tr' : 'li'}[data-backlog-id="SYN-L001"]`);
  await row.getByRole('link', { name: /^Edit / }).click();
  const panel = page.getByRole('dialog');
  await panel.getByRole('button', { name: 'Approve and queue' }).click();
  await expect(panel.getByText('Approved and queued for scheduling.')).toBeVisible();

  // The totals move as soon as the approval lands, with the panel still open.
  await expect.poll(() => num('Approved')).toBe(before.approved + 1);
  expect(await num('Queued for scheduling')).toBe(before.queued + 1);
  expect(await num('Total posts')).toBe(before.total);

  await panel.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  expect(await num('Approved')).toBe(before.approved + 1);
  expect(await num('Queued for scheduling')).toBe(before.queued + 1);
});
