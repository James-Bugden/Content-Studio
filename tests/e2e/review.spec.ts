import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * CS-007 review journeys (T1), now reached from the Posts library (CS-099) against the synthetic fakes.
 * Every test starts from a fresh synthetic workbook.
 */
async function signInAs(request: APIRequestContext, as: 'owner' | 'viewer') {
  expect((await request.post('/api/test-auth', { data: { as } })).status()).toBe(200);
}
async function control(request: APIRequestContext, data: Record<string, unknown>) {
  expect((await request.post('/api/test-control', { data })).status()).toBe(200);
}
const panelOf = (page: Page) => page.getByRole('dialog');

test.beforeEach(async ({ page }) => {
  await control(page.request, { kind: 'reset' });
});

test('REV-03: lanes and filters are URL enums, unknown values are ignored, and old lane aliases still work', async ({ page }) => {
  await signInAs(page.request, 'owner');
  await page.goto('/review');
  await expect(page.getByRole('heading', { name: 'Posts', level: 1 })).toBeVisible();
  await page.getByRole('navigation', { name: 'Post lanes' }).getByRole('link', { name: /^Approved/ }).click();
  await expect(page).toHaveURL(/lane=approved/);
  await expect(page.locator('[data-post-id="SYN-L005"]:visible')).toHaveCount(1);
  await expect(page.locator('[data-post-id="SYN-L001"]:visible')).toHaveCount(0);
  // Old lane names land on the equivalent lane.
  await page.goto('/review?lane=duplicate');
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.locator('[data-post-id="SYN-L003"]:visible')).toHaveCount(1);
  await page.goto('/review?target=LinkedIn&review=Pending&lane=<script>');
  await expect(page).toHaveURL(/platform=LinkedIn/);
  expect(page.url()).not.toContain('script');
  await expect(page.locator('[data-post-id="SYN-L001"]:visible')).toHaveCount(1);
});

test('REV-05: no match and provider failure are distinct screens', async ({ page }) => {
  await signInAs(page.request, 'owner');
  await page.goto('/review?platform=Threads');
  await expect(page.locator('[data-state="no_match"]')).toBeVisible();
  await control(page.request, { kind: 'fail', provider: 'sheet', op: 'read', code: 'PROVIDER_UNAVAILABLE', tab: 'Content Library' });
  await page.goto('/review');
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page.locator('[data-state="no_match"], [data-state="empty"]')).toHaveCount(0);
});

test('REV-04: a possible duplicate cannot be approved from the panel, and a direct API call is refused too', async ({ page }) => {
  await signInAs(page.request, 'owner');
  await page.goto('/review?post=SYN-L003');
  const panel = panelOf(page);
  await expect(panel.getByText('A possible duplicate needs a decision.').first()).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Approve and queue' })).toBeDisabled();
  const res = await page.request.post('/api/review/transition', {
    headers: { origin: new URL(page.url()).origin },
    data: { operationId: 'op_e2e_bypass_01', libraryId: 'SYN-L003', expectedRevision: '0000000000000000', action: 'approve' },
  });
  expect([409, 422]).toContain(res.status());
});

test('REV-06: approve and queue from the panel writes the Sheet and moves the post to Approved', async ({ page }) => {
  await signInAs(page.request, 'owner');
  await page.goto('/review?post=SYN-L001');
  const panel = panelOf(page);
  await panel.getByRole('button', { name: 'Approve and queue' }).click();
  await expect(panel.getByText('Approved and queued for scheduling.')).toBeVisible();
  await panel.getByRole('button', { name: 'Close' }).click();
  await page.goto('/review?lane=approved');
  await expect(page.locator('[data-post-id="SYN-L001"]:visible')).toHaveCount(1);
});

test('cross-origin transition is refused', async ({ page }) => {
  await signInAs(page.request, 'owner');
  const res = await page.request.post('/api/review/transition', {
    headers: { origin: 'https://evil.example.com' },
    data: { operationId: 'op_e2e_cross_01', libraryId: 'SYN-L001', expectedRevision: '0000000000000000', action: 'approve' },
  });
  expect(res.status()).toBe(403);
});

test('viewer sees the library without review actions and cannot transition', async ({ page }) => {
  await signInAs(page.request, 'viewer');
  await page.goto('/review?post=SYN-L001');
  await expect(panelOf(page).getByRole('button', { name: 'Approve and queue' })).toHaveCount(0);
  const res = await page.request.post('/api/review/transition', {
    headers: { origin: new URL(page.url()).origin },
    data: { operationId: 'op_e2e_viewer_01', libraryId: 'SYN-L001', expectedRevision: '0000000000000000', action: 'approve' },
  });
  expect(res.status()).toBe(403);
});

test('UX-05: a CJK post is readable in the library at 200% zoom with no sideways scroll', async ({ page }) => {
  await signInAs(page.request, 'owner');
  await page.setViewportSize({ width: 640, height: 900 });
  await page.goto('/review');
  await expect(page.locator('[data-post-id="SYN-L008"]:visible').getByText('談薪水不是吵架 🙂').first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('UX-01: a row shows its hook, platform and one status, and opens the panel; no Library IDs on screen', async ({ page }) => {
  await signInAs(page.request, 'owner');
  await page.goto('/review');
  const row = page.locator('[data-post-id="SYN-L003"]:visible');
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId('platform-chip')).toHaveText(/LinkedIn/);
  await expect(row.getByText('To review', { exact: true })).toBeVisible();
  expect(await page.locator('main').innerText()).not.toContain('SYN-L0');
  await row.getByRole('link', { name: 'Anchor high.' }).first().click();
  await expect(page).toHaveURL(/[?&]post=SYN-L003/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('UX-01: approved posts are in the Approved lane and /ready keeps working', async ({ page }) => {
  await signInAs(page.request, 'owner');
  await page.goto('/review?lane=approved');
  await expect(page.locator('[data-post-id="SYN-L012"]:visible')).toHaveCount(1);
  await expect(page.locator('[data-post-id="SYN-L001"]:visible')).toHaveCount(0);
  const res = await page.goto('/ready');
  expect(res?.status()).toBe(200);
});
