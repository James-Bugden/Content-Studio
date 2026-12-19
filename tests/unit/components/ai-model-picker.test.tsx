// @vitest-environment jsdom
// AI-MODEL-1 (page and account menu), AI-MODEL-2 (stale, conflict, unavailable states), AI-MODEL-6 (native labelled select).
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AiUsagePanel } from '@/components/ai-usage-panel';
import { AccountAiUsage } from '@/components/account-ai-usage';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const usage = (model: Record<string, unknown> | undefined) => ({ month: '2026-12', resetsAt: '2027-01-31T16:00:00.000Z', spentMicros: 0, capMicros: 20_000_000, version: 1, calls: [],
  ...(model ? { model } : {}) });
const view = (over = {}) => ({ selected: 'claude-opus-5', source: 'setup', version: 1, available: true, configured: true, ...over });
function stub(responses: Array<{ ok?: boolean; body: unknown }>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, ...(init ? { init } : {}) });
    const next = responses.length > 1 ? responses.shift()! : responses[0]!;
    return { ok: next.ok ?? true, json: async () => next.body } as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

it('is a native labelled select listing the four models cheapest first with prices, and shows the one in use', async () => {
  stub([{ body: usage(view({ selected: 'claude-sonnet-5-5', source: 'chosen' })) }]);
  render(<AiUsagePanel />);
  const select = await screen.findByLabelText('Model') as HTMLSelectElement;
  expect(select.tagName).toBe('SELECT');
  expect(select.value).toBe('claude-sonnet-5-5');
  const options = [...select.options].map(o => o.textContent);
  expect(options).toEqual([
    'Claude Haiku 5.5 · $0.10 in / $0.50 out per million tokens', 'Claude Sonnet 5.5 · $2.00 in / $10.00 out per million tokens',
    'Claude Opus 5.5 · $4.00 in / $20.00 out per million tokens', 'Claude Fable 5.2 · $8.00 in / $40.00 out per million tokens']);
});
it('a setup model outside the list is shown as current; Save stays off until a listed one is picked', async () => {
  stub([{ body: usage(view()) }]);
  render(<AiUsagePanel />);
  const select = await screen.findByLabelText('Model') as HTMLSelectElement;
  expect(select.value).toBe('claude-opus-5');
  expect((screen.getByRole('button', { name: 'Save model' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(select, { target: { value: 'claude-haiku-5-5' } });
  expect((screen.getByRole('button', { name: 'Save model' }) as HTMLButtonElement).disabled).toBe(false);
});
it('saves with version and an operation id, reuses the id on a retry, then shows the saved model', async () => {
  const calls = stub([{ body: usage(view()) }, { ok: false, body: { code: 'PROVIDER_UNAVAILABLE' } }, { body: { ok: true } },
    { body: usage(view({ selected: 'claude-haiku-5-5', source: 'chosen', version: 2 })) }]);
  render(<AiUsagePanel />);
  fireEvent.change(await screen.findByLabelText('Model'), { target: { value: 'claude-haiku-5-5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save model' }));
  await screen.findByText(/Model not saved|Try again/);
  fireEvent.click(screen.getByRole('button', { name: 'Save model' }));
  await screen.findByText('Model saved: Claude Haiku 5.5.');
  const patches = calls.filter(c => c.url === '/api/ai-usage/model').map(c => JSON.parse(String(c.init?.body)));
  expect(patches).toHaveLength(2);
  expect(patches[0]).toMatchObject({ expectedVersion: 1, model: 'claude-haiku-5-5' });
  expect(patches[1].operationId).toBe(patches[0].operationId);
});
it('a stale version shows the current value and says so', async () => {
  stub([{ body: usage(view()) }, { ok: false, body: { code: 'STALE_READ' } }, { body: usage(view({ selected: 'claude-fable-5-2', source: 'chosen', version: 5 })) }]);
  render(<AiUsagePanel />);
  fireEvent.change(await screen.findByLabelText('Model'), { target: { value: 'claude-haiku-5-5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save model' }));
  await screen.findByText(/changed elsewhere/);
  await waitFor(() => expect((screen.getByLabelText('Model') as HTMLSelectElement).value).toBe('claude-fable-5-2'));
});
it.each([
  ['AI is not set up', view({ configured: false }), /AI is not set up/],
  ['setting not stored yet', view({ available: false, version: null }), /not available yet/],
])('unavailable (%s): disabled with the reason as its description', async (_n, model, reason) => {
  stub([{ body: usage(model) }]);
  render(<AiUsagePanel />);
  const select = await screen.findByLabelText('Model') as HTMLSelectElement;
  expect(select.disabled).toBe(true);
  const note = await screen.findByText(reason);
  expect(select.getAttribute('aria-describedby')).toBe(note.id);
  expect((screen.getByRole('button', { name: 'Save model' }) as HTMLButtonElement).disabled).toBe(true);
});
it('account menu meter shows the selected model name as text', async () => {
  stub([{ body: usage(view({ selected: 'claude-fable-5-2', source: 'chosen' })) }]);
  render(<details open><summary>Account menu</summary><AccountAiUsage /></details>);
  fireEvent(document.querySelector('details')!, new Event('toggle', { bubbles: true }));
  const details = document.querySelector('details')!; details.classList.add('studio-account');
  fireEvent(details, new Event('toggle'));
  await screen.findByText('Model: Claude Fable 5.2');
});
