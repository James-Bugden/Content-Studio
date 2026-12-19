// AI-MODEL-1 / AI-MODEL-2: the model route is owner-only, same-origin, listed ids only.
import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ requireActor: vi.fn(), requireMutation: vi.fn(), setModel: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireActor: mocks.requireActor, requireMutation: mocks.requireMutation }));
vi.mock('@/application/ai-usage-container', () => ({ getAiUsage: () => ({ setModel: mocks.setModel }) }));
import { PATCH } from '@/app/api/ai-usage/model/route';
import { AppError } from '@/domain/errors';
beforeEach(() => { vi.resetAllMocks(); mocks.requireMutation.mockResolvedValue({ sub: 'synthetic-owner', role: 'owner' }); });
const request = (data: unknown) => new Request('http://localhost:3000/api/ai-usage/model', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' }, body: JSON.stringify(data) });
const change = { model: 'claude-haiku-5-5', expectedVersion: 1, operationId: '00000000-0000-4000-8000-000000000001' };
it('non-owner or cross-site requests are refused before storage is touched', async () => {
  mocks.requireMutation.mockRejectedValue(new AppError('FORBIDDEN'));
  expect((await PATCH(request(change))).status).toBe(403);
  expect(mocks.setModel).not.toHaveBeenCalled();
});
it.each([
  ['unlisted id', { ...change, model: 'claude-opus-5' }], ['dated id', { ...change, model: 'claude-opus-5-5-20260101' }],
  ['empty', {}], ['extra field', { ...change, capMicros: 0 }], ['missing version', { model: change.model, operationId: change.operationId }],
  ['bad operation id', { ...change, operationId: 'x' }], ['zero version', { ...change, expectedVersion: 0 }],
])('rejects %s with 400 and never calls storage', async (_name, body) => {
  expect((await PATCH(request(body))).status).toBe(400);
  expect(mocks.setModel).not.toHaveBeenCalled();
});
it('passes a listed id with a hashed actor, and maps a stale version to a conflict status', async () => {
  expect((await PATCH(request(change))).status).toBe(200);
  expect(mocks.setModel).toHaveBeenCalledWith({ ...change, actorHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(JSON.stringify(mocks.setModel.mock.calls[0])).not.toContain('synthetic-owner');
  mocks.setModel.mockRejectedValue(new AppError('STALE_READ'));
  const stale = await PATCH(request(change));
  expect(stale.status).toBeGreaterThanOrEqual(400);
  expect((await stale.json()).code).toBe('STALE_READ');
});
