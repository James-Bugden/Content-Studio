import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * CS-103 / #264 Add posts (ADD-1, ADD-4, ADD-8). Database store, fake AI provider, synthetic notes only.
 * The database store is the only one that can create posts, so this spec skips elsewhere.
 */
test.skip(process.env.CS_E2E_CONTENT_STORE !== 'db', 'Add posts creates posts in the database store.');

const NOTES = [
  'Negotiating a salary starts before the interview: know your number and the range for the role.',
  'A counteroffer is information, not an insult. Ask what changed and then decide calmly.',
  'Silence after you state your number is a tool. Let the other side fill it before you speak again.',
].join('\n\n');

test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'reset' } })).ok()).toBe(true);
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).ok()).toBe(true);
});

const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
async function fillStep1(page: Page, notes = NOTES) {
  await page.getByLabel('Source name').fill('Synthetic Notes Book');
  await page.getByLabel('Notes', { exact: true }).fill(notes);
}
/** Every post (both platform versions count), not the idea rows the library shows. */
async function libraryTotal(page: Page) {
  const body = await (await page.request.get('/api/backlog/totals')).json() as { totals: { total: number } };
  return body.totals.total;
}

test('ADD-1 ADD-8: paste, split, untick one, confirm, land on the source with the new posts', async ({ page }, info) => {
  const before = await libraryTotal(page);
  await page.goto('/review');
  await page.getByRole('link', { name: 'Add posts' }).click();
  await expect(page).toHaveURL(/\/add$/);
  await expect(page.getByRole('heading', { name: 'Add posts', level: 1 })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'LinkedIn' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'X', exact: true })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Split into posts' })).toBeDisabled();
  await fillStep1(page);
  await expect(page.getByText(/of 30,000 characters/)).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await noSidewaysScroll(page)).toBe(true);
  await page.screenshot({ path: `test-results/add-posts-step1-${info.project.name}.png`, fullPage: true });
  await page.getByRole('button', { name: 'Split into posts' }).click();

  await expect(page.getByText('Nothing is saved until you confirm.')).toBeVisible();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(6);
  await expect(page.getByRole('button', { name: 'Add 6 posts to review' })).toBeVisible();
  await page.getByRole('list', { name: 'Proposed posts' }).getByRole('listitem').first().getByText('Show copy').click();
  await page.getByRole('list', { name: 'Proposed posts' }).getByRole('checkbox').first().uncheck();
  await expect(page.getByRole('button', { name: 'Add 5 posts to review' })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await noSidewaysScroll(page)).toBe(true);
  await page.screenshot({ path: `test-results/add-posts-step2-${info.project.name}.png`, fullPage: true });
  // Nothing is written before confirm.
  const other = await page.context().newPage();
  expect(await libraryTotal(other)).toBe(before);
  await other.close();

  await page.goto('/add');
  await fillStep1(page);
  await page.getByRole('button', { name: 'Split into posts' }).click();
  await page.getByRole('list', { name: 'Proposed posts' }).getByRole('checkbox').first().uncheck();
  const confirm = page.getByRole('button', { name: 'Add 5 posts to review' });
  await confirm.dblclick();
  await expect(page).toHaveURL(/\/review\?source=/);
  await expect(page.getByText('5 posts added. They are in the To review lane.')).toBeVisible();
  await expect(page).not.toHaveURL(/added=/);
  await expect(page.getByRole('navigation', { name: 'Post lanes' }).getByRole('link', { name: /^To review/ })).toHaveAttribute('aria-current', 'page');
  // 5 posts are 3 ideas: the LinkedIn and X versions of one idea are one row, counted once.
  await expect(page.getByText(/^Showing 1 to 3 of 3/).first()).toBeVisible();
  await expect(page.locator('[data-post-id]:visible').getByTestId('platform-chip').filter({ visible: true })).toHaveCount(5);
  expect(await noSidewaysScroll(page)).toBe(true);
  await page.screenshot({ path: `test-results/add-posts-landing-${info.project.name}.png`, fullPage: true });
  // The double click created the posts once.
  expect(await libraryTotal(page)).toBe(before + 5);

  // A new post opens in the post panel like any other.
  await page.goto('/review/SYN-L013');
  await expect(page.getByLabel(/Post copy/)).toBeEditable();
});

test('ADD-4: AI failure, invalid output and the monthly cap each show a clear state and save nothing', async ({ page }) => {
  const before = await libraryTotal(page);
  await page.goto('/add');
  await fillStep1(page);
  expect((await page.request.post('/api/test-control', { data: { kind: 'ai_fail', code: 'PROVIDER_UNAVAILABLE' } })).ok()).toBe(true);
  await page.getByRole('button', { name: 'Split into posts' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Error:' })).toContainText('AI is not available right now');
  await expect(page.getByLabel('Notes', { exact: true })).toHaveValue(NOTES);

  expect((await page.request.post('/api/test-control', { data: { kind: 'ai_fail', malformed: 2 } })).ok()).toBe(true);
  await page.getByRole('button', { name: 'Split into posts' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Error:' })).toContainText('could not use');

  const summary = await (await page.request.get('/api/ai-usage')).json();
  const origin = new URL(page.url()).origin;
  expect((await page.request.patch('/api/ai-usage', { headers: { Origin: origin }, data: { operationId: crypto.randomUUID(), expectedVersion: summary.version, capMicros: 0 } })).ok()).toBe(true);
  const callsBefore = (await (await page.request.get('/api/ai-usage')).json()).calls.length;
  await page.getByRole('button', { name: 'Split into posts' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Error:' })).toContainText('Monthly AI limit reached');
  expect((await (await page.request.get('/api/ai-usage')).json()).calls.length).toBe(callsBefore);
  await expect(page.getByLabel('Notes', { exact: true })).toHaveValue(NOTES);
  expect(await libraryTotal(page)).toBe(before);
});

test('limits and edge states: too short, over the limit, upload, nothing ticked, discard', async ({ page }) => {
  await page.goto('/add');
  await page.getByLabel('Source name').fill('Synthetic Notes Book');
  await page.getByLabel('Notes', { exact: true }).fill('Too short to split.');
  await expect(page.getByRole('button', { name: 'Split into posts' })).toBeDisabled();
  await page.getByLabel('Notes', { exact: true }).fill('x'.repeat(30_001));
  await expect(page.getByText('Over the limit: split the text into smaller parts.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Split into posts' })).toBeDisabled();
  // A .md file is read in the browser.
  await page.getByLabel('Or upload a file').setInputFiles({ name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from(NOTES) });
  await expect(page.getByLabel('Notes', { exact: true })).toHaveValue(NOTES);
  await page.getByLabel('Or upload a file').setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') });
  await expect(page.getByRole('alert').filter({ hasText: 'Error:' })).toContainText('Upload a .md or .txt file');
  await page.getByRole('checkbox', { name: 'LinkedIn' }).uncheck();
  await page.getByRole('checkbox', { name: 'X', exact: true }).uncheck();
  await expect(page.getByRole('button', { name: 'Split into posts' })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'LinkedIn' }).check();
  await page.getByRole('button', { name: 'Split into posts' }).click();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(3);
  for (const box of await page.getByRole('list', { name: 'Proposed posts' }).getByRole('checkbox').all()) await box.uncheck();
  await expect(page.getByRole('button', { name: /^Add 0 posts to review$/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog', { name: 'Discard these proposed posts?' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep reviewing' }).click();
  await expect(page.getByText('Nothing is saved until you confirm.')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Discard proposals' }).click();
  await expect(page.getByLabel('Notes', { exact: true })).toHaveValue(NOTES);
});

test('a viewer cannot reach Add posts', async ({ page }) => {
  expect((await page.request.post('/api/test-auth', { data: { as: 'viewer' } })).ok()).toBe(true);
  const res = await page.goto('/add');
  expect(res?.status() === 403 || (await page.getByRole('heading', { name: 'Add posts', level: 1 }).count()) === 0).toBe(true);
  // A viewer gets the designated forbidden state, not the generic route-error screen.
  await expect(page.locator('[data-state="forbidden"]')).toBeVisible();
  await expect(page.getByLabel('Notes', { exact: true })).toHaveCount(0);
});
