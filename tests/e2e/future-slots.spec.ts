import { expect, test, type Page } from '@playwright/test';

/**
 * CS-102 (#263): add future schedule slots from Calendar. Runs against the
 * database store only (the Sheet store has no way to create slots). The fake
 * clock puts Taipei today on 19 Dec 2026, after the last synthetic slot, and the
 * range runs over New Year so the day, weekday and picker are checked across the
 * year boundary.
 */
const today = '2026-12-19';
test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'reset' } })).status()).toBe(200);
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).status()).toBe(200);
  expect((await page.request.post('/api/test-control', { data: { kind: 'clock', today, time: '00:00' } })).status()).toBe(200);
});

const card = (page: Page, id: string) => page.locator(`[data-content-id="${id}"]`).filter({ visible: true });

async function addDefaultSlots(page: Page) {
  await page.goto('/schedule');
  await page.getByRole('button', { name: 'Add slots' }).click();
  await page.getByRole('button', { name: 'Add these slots' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Added 215 slots' })).toBeVisible();
}

test('SLOT-5: Add slots shows what it will create, creates on one confirm, and the picker offers the first new free slot', async ({ page }, info) => {
  await page.goto('/schedule');
  // The prompt line: the last synthetic slot was in October.
  await expect(page.locator('[data-slots-prompt]')).toHaveText('There are no future slots.');
  await page.getByRole('button', { name: 'Add slots' }).click();
  await expect(page.locator('[data-slots-preview]')).toHaveText('5 slots a day from 19 Dec 2026 to 30 Jan 2027, 215 slots');
  await page.screenshot({ path: info.outputPath('add-slots-preview.png'), fullPage: true });
  await page.getByRole('button', { name: 'Add these slots' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Added 215 slots, from 19 Dec 2026 to 30 Jan 2027.' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('add-slots-done.png'), fullPage: true });
  // Plenty of runway now: the prompt is gone after a reload.
  await page.reload();
  await expect(page.locator('[data-slots-prompt]')).toHaveCount(0);
  // The picker offers the first free LinkedIn slot after the fake time.
  await page.goto('/ready/SYN-L005/promote');
  const options = page.locator('a[href*="/promote?slot="]');
  await expect(options.first()).toContainText('2026-12-19 · Main · 21:00');
  await expect(options.first()).toContainText('2026-12-19-MAIN-LI');
});

test('SLOT-2: the days either side of New Year are the right days in Calendar, the picker and Next up', async ({ page }) => {
  await addDefaultSlots(page);
  // Phone width lists only days with an open slot to fill soon, so move the clock close to New Year.
  expect((await page.request.post('/api/test-control', { data: { kind: 'clock', today: '2026-12-29', time: '00:00' } })).status()).toBe(200);
  await page.goto('/schedule?view=week&week=2026-12-28');
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    const grid = page.getByTestId('week-grid');
    await expect(grid.locator('[data-day-header="2026-12-31"]')).toContainText('Thu');
    await expect(grid.locator('[data-day-header="2027-01-01"]')).toContainText('Fri');
    await expect(grid.locator('[data-day-header="2027-01-03"]')).toContainText('Sun');
    await expect(card(page, '2026-12-31-2ND-X')).toHaveCount(1);
    await expect(card(page, '2027-01-01-MAIN-X')).toHaveCount(1);
    await expect(card(page, '2027-01-01-MAIN-X')).toContainText('08:00');
  } else {
    // Phone width lists the days instead of the grid.
    await expect(page.getByTestId('day-list').locator('[data-date="2026-12-31"]')).toContainText('Thursday 31 December');
    await expect(page.getByTestId('day-list').locator('[data-date="2027-01-01"]')).toContainText('Friday 1 January');
    await expect(page.getByTestId('day-list').locator('[data-date="2027-01-03"]')).toContainText('Sunday 3 January');
  }
  // Month view across the boundary keeps both months in step.
  await page.goto('/schedule?view=month&month=2027-01');
  await expect(page.locator('[data-date="2027-01-01"]').first()).toBeVisible();
  // The picker, with the clock just after the last slot of 2026.
  expect((await page.request.post('/api/test-control', { data: { kind: 'clock', today: '2026-12-31', time: '21:30' } })).status()).toBe(200);
  await page.goto('/ready/SYN-L005/promote');
  await expect(page.locator('a[href*="/promote?slot="]').first()).toContainText('2027-01-01 · Main · 21:00');
  // Next up: the first open slot task is on 1 January, not a stale 2026 day.
  await page.goto('/');
  await expect(page.locator('[data-task]').filter({ hasText: 'Fri 1 Jan' }).first()).toBeVisible();
  await expect(page.locator('[data-task]').filter({ hasText: /Sat 2\d Dec|Thu 31 Dec 2025/ })).toHaveCount(0);
  await expect(page.locator('[data-slots-prompt]')).toHaveCount(0);
});

test('running it twice quickly creates nothing new: the second preview has nothing to add', async ({ page }) => {
  await addDefaultSlots(page);
  await page.goto('/schedule');
  await page.getByRole('button', { name: 'Add slots' }).click();
  await expect(page.locator('[data-slots-preview]')).toHaveText('No new slots are needed up to 30 Jan 2027.');
  await expect(page.getByRole('button', { name: 'Add these slots' })).toBeDisabled();
});

test('the same request key repeated, and a new key for the same range, creates nothing new', async ({ page }) => {
  await page.goto('/schedule');
  const send = (operationId: string) => page.evaluate(async (id) => {
    const res = await fetch('/api/schedule/slots', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operationId: id, from: '2026-12-28', to: '2027-01-03' }) });
    return { status: res.status, body: await res.json() };
  }, operationId);
  const first = await send('op_e2e_slots_0001');
  expect(first).toMatchObject({ status: 200, body: { ok: true, created: 35, replayed: false } });
  expect(await send('op_e2e_slots_0001')).toMatchObject({ status: 200, body: { ok: true, created: 35, replayed: true } });
  expect(await send('op_e2e_slots_0002')).toMatchObject({ status: 200, body: { ok: true, created: 0 } });
});

test('a database failure creates nothing, says so, and the next try works', async ({ page }) => {
  await page.goto('/schedule');
  await page.getByRole('button', { name: 'Add slots' }).click();
  expect((await page.request.post('/api/test-control', { data: { kind: 'db_fail_next', op: 'write', code: 'PROVIDER_UNAVAILABLE' } })).status()).toBe(200);
  await page.getByRole('button', { name: 'Add these slots' }).click();
  const error = page.getByRole('alert').filter({ hasText: 'Nothing was changed.' });
  await expect(error).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-slots-prompt]')).toHaveText('There are no future slots.');
  await page.getByRole('button', { name: 'Add slots' }).click();
  await page.getByRole('button', { name: 'Add these slots' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Added 215 slots' })).toBeVisible();
});

test('SLOT-4: a viewer sees no Add slots button and the route refuses a viewer and a cross-site request', async ({ page }) => {
  expect((await page.request.post('/api/test-auth', { data: { as: 'viewer' } })).status()).toBe(200);
  await page.goto('/schedule');
  await expect(page.getByRole('button', { name: 'Add slots' })).toHaveCount(0);
  const viewer = await page.evaluate(async () => (await fetch('/api/schedule/slots', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operationId: 'op_e2e_slots_0003', from: '2026-12-28', to: '2026-12-28' }) })).status);
  expect(viewer).toBe(403);
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).status()).toBe(200);
  const cross = await page.request.post('/api/schedule/slots', { headers: { Origin: 'https://evil.example' }, data: { operationId: 'op_e2e_slots_0004', from: '2026-12-28', to: '2026-12-28' } });
  expect(cross.status()).toBe(403);
});

test('Next up shows the one prompt line with the same action, and layout holds at phone and desktop widths', async ({ page }, info) => {
  await page.goto('/');
  const prompt = page.locator('[data-slots-prompt]');
  await expect(prompt).toHaveText('There are no future slots.');
  await page.getByRole('button', { name: 'Add slots' }).click();
  await expect(page.locator('[data-slots-preview]')).toContainText('5 slots a day from 19 Dec 2026 to 30 Jan 2027');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('next-up-prompt.png'), fullPage: true });
});
