import AxeBuilder from '@axe-core/playwright';
import { openMoreChecks } from './support/more-checks';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'reset' } })).ok()).toBe(true);
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).ok()).toBe(true);
});

test('AI button records tokens, account meter opens history, owner cap pauses generation', async ({ page }, info) => {
  await page.goto('/review/SYN-L001');
  const draft = page.getByLabel(/Post copy/);
  await expect(draft).toBeEditable();
  await draft.fill('Synthetic color for the usage check.');
  await openMoreChecks(page);
  await page.getByRole('button', { name: 'Check English', exact: true }).click();
  await expect(page.locator('[data-finding]').first()).toBeVisible();
  await page.getByLabel('Account menu').click();
  await expect(page.getByRole('progressbar', { name: 'Monthly AI usage' })).toBeVisible();
  const recorded = await (await page.request.get('/api/ai-usage')).json();
  expect(recorded.calls).toHaveLength(1);
  expect(recorded.calls[0]).toMatchObject({ feature: 'english_qa', status: 'completed' });
  expect(recorded.calls[0].inputTokens).toBeGreaterThan(0);
  expect(recorded.calls[0].outputTokens).toBeGreaterThan(0);
  expect(recorded.spentMicros).toBeGreaterThan(0);
  await page.getByRole('link', { name: 'Usage and monthly limit' }).click();
  await expect(page.getByRole('heading', { name: 'AI usage', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Recent AI calls' })).toContainText('Check English');
  await page.getByLabel('Monthly limit (USD)').fill('0');
  await page.getByRole('button', { name: 'Save limit', exact: true }).click();
  await expect(page.getByText('Monthly limit saved.')).toBeVisible();
  await expect(page.getByText('Monthly AI limit reached', { exact: true }).last()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `test-results/ai-usage-${info.project.name}.png`, fullPage: true });
  await page.goto('/review/SYN-L001');
  await expect(draft).toBeEditable();
  const before = await draft.inputValue();
  await openMoreChecks(page);
  await page.getByRole('button', { name: 'Check English', exact: true }).click();
  await expect(page.getByText('Monthly AI limit reached', { exact: true })).toBeVisible();
  await expect(draft).toBeEditable(); await expect(draft).toHaveValue(before);
  const refused = await (await page.request.get('/api/ai-usage')).json();
  expect(refused.calls).toHaveLength(1); expect(refused.spentMicros).toBe(recorded.spentMicros);
});

test('account meter warns at 80% and private usage rejects viewers and cross-origin cap writes', async ({ page }) => {
  await page.goto('/review/SYN-L001');
  await expect(page.getByLabel(/Post copy/)).toBeEditable();
  await page.getByLabel(/Post copy/).fill('Synthetic color for the warning check.');
  await openMoreChecks(page);
  await page.getByRole('button', { name: 'Check English', exact: true }).click();
  await expect(page.locator('[data-finding]').first()).toBeVisible();
  const summary = await (await page.request.get('/api/ai-usage')).json();
  const origin = new URL(page.url()).origin;
  const change = { operationId: crypto.randomUUID(), expectedVersion: summary.version, capMicros: Math.floor(summary.spentMicros / 0.8) };
  expect((await page.request.patch('/api/ai-usage', { headers: { Origin: 'https://synthetic.invalid' }, data: change })).status()).toBe(403);
  expect((await page.request.patch('/api/ai-usage', { headers: { Origin: origin }, data: change })).ok()).toBe(true);
  await page.getByLabel('Account menu').click();
  await expect(page.getByText('80% of monthly AI limit used')).toBeVisible();
  await page.request.post('/api/test-auth', { data: { as: 'viewer' } });
  expect((await page.request.get('/api/ai-usage')).status()).toBe(403);
  expect((await page.request.patch('/api/ai-usage', { headers: { Origin: origin }, data: { ...change, operationId: crypto.randomUUID(), expectedVersion: summary.version + 1 } })).status()).toBe(403);
});

test('AI-MODEL-1 AI-MODEL-6 owner picks the model on /ai-usage; the next AI call and the account menu use it', async ({ page }, info) => {
  await page.goto('/ai-usage');
  const select = page.getByRole('combobox', { name: 'Model', exact: true });
  await expect(select).toBeEnabled();
  // Four listed models, plus the setup default shown as current until one is saved.
  await expect(select.locator('option')).toHaveCount(5);
  await expect(select.locator('option').first()).toContainText('current setup');
  await select.selectOption('claude-haiku-5-5');
  await page.getByRole('button', { name: 'Save model', exact: true }).click();
  await expect(page.getByText('Model saved: Claude Haiku 5.5.')).toBeVisible();
  await expect(select).toHaveValue('claude-haiku-5-5');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await select.focus(); await page.keyboard.press('ArrowDown');
  await expect(select).toHaveValue('claude-sonnet-5-5');
  await page.screenshot({ path: `test-results/ai-model-${info.project.name}.png`, fullPage: true });

  await page.goto('/review/SYN-L001');
  await expect(page.getByLabel(/Post copy/)).toBeEditable();
  await page.getByLabel(/Post copy/).fill('Synthetic color for the model check.');
  await openMoreChecks(page);
  await page.getByRole('button', { name: 'Check English', exact: true }).click();
  await expect(page.locator('[data-finding]').first()).toBeVisible();
  const summary = await (await page.request.get('/api/ai-usage')).json();
  expect(summary.calls[0]).toMatchObject({ feature: 'english_qa', model: 'claude-haiku-5-5', status: 'completed' });
  expect(summary.model).toMatchObject({ selected: 'claude-haiku-5-5', source: 'chosen', available: true });
  await page.getByLabel('Account menu').click();
  await expect(page.getByText('Model: Claude Haiku 5.5')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('AI-MODEL-2 stale version, replay, unlisted id, viewer and cross-site requests', async ({ page }) => {
  const origin = new URL((await page.goto('/ai-usage'))!.url()).origin;
  const { model } = await (await page.request.get('/api/ai-usage')).json();
  const change = { operationId: crypto.randomUUID(), expectedVersion: model.version, model: 'claude-opus-5-5' };
  const patch = (data: unknown, headers: Record<string, string> = { Origin: origin }) => page.request.patch('/api/ai-usage/model', { headers, data });
  expect((await patch(change, { Origin: 'https://synthetic.invalid' })).status()).toBe(403);
  expect((await patch({ ...change, operationId: crypto.randomUUID(), model: 'claude-opus-5' })).status()).toBe(400);
  expect((await patch({ ...change, operationId: crypto.randomUUID(), model: 'claude-opus-5-5-20260101' })).status()).toBe(400);
  expect((await patch(change)).ok()).toBe(true);
  expect((await patch(change)).ok()).toBe(true); // identical repeat
  expect((await (await page.request.get('/api/ai-usage')).json()).model).toMatchObject({ selected: 'claude-opus-5-5', version: model.version + 1 });
  const stale = await patch({ ...change, operationId: crypto.randomUUID(), model: 'claude-fable-5-2' });
  expect(stale.ok()).toBe(false); expect((await stale.json()).code).toBe('STALE_READ');
  expect((await patch({ ...change, model: 'claude-fable-5-2' })).ok()).toBe(false); // same key, different body
  expect((await (await page.request.get('/api/ai-usage')).json()).model.selected).toBe('claude-opus-5-5');
  await page.request.post('/api/test-auth', { data: { as: 'viewer' } });
  expect((await patch({ ...change, operationId: crypto.randomUUID(), expectedVersion: model.version + 1 })).status()).toBe(403);
});

test('AI-MODEL-2 UI: a change made elsewhere shows the current model', async ({ page }) => {
  const origin = new URL((await page.goto('/ai-usage'))!.url()).origin;
  const select = page.getByRole('combobox', { name: 'Model', exact: true });
  await expect(select).toBeEnabled();
  const { model } = await (await page.request.get('/api/ai-usage')).json();
  expect((await page.request.patch('/api/ai-usage/model', { headers: { Origin: origin }, data: { operationId: crypto.randomUUID(), expectedVersion: model.version, model: 'claude-fable-5-2' } })).ok()).toBe(true);
  await select.selectOption('claude-haiku-5-5');
  await page.getByRole('button', { name: 'Save model', exact: true }).click();
  await expect(page.getByText(/changed elsewhere/)).toBeVisible();
  await expect(select).toHaveValue('claude-fable-5-2');
});
