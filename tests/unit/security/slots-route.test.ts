// SLOT-4: the slots route is owner-only and same-origin, validates its body, and never reaches storage otherwise.
import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ requireMutation: vi.fn(), createSlots: vi.fn(), repo: {} }));
vi.mock('@/lib/auth', () => ({ requireMutation: mocks.requireMutation }));
vi.mock('@/application/container', () => ({ getServices: () => ({ repo: mocks.repo }) }));
vi.mock('@/application/slots', () => ({ createSlots: mocks.createSlots }));
import { POST } from '@/app/api/schedule/slots/route';
import { AppError } from '@/domain/errors';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireMutation.mockResolvedValue({ sub: 'synthetic-owner', role: 'owner' });
  mocks.createSlots.mockResolvedValue({ ok: true, created: 5, from: '2027-01-01', to: '2027-01-01', replayed: false });
});
const request = (data: unknown, headers: Record<string, string> = {}) => new Request('http://localhost:3000/api/schedule/slots', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000', ...headers }, body: typeof data === 'string' ? data : JSON.stringify(data) });
const body = { operationId: 'op_slots_route_01', from: '2027-01-01', to: '2027-01-01' };

it('a non-owner or cross-site request is refused before anything is created', async () => {
  mocks.requireMutation.mockRejectedValue(new AppError('FORBIDDEN'));
  const res = await POST(request(body, { Origin: 'https://evil.example' }));
  expect(res.status).toBe(403);
  expect((await res.json()).code).toBe('FORBIDDEN');
  expect(mocks.createSlots).not.toHaveBeenCalled();
});

it('the guard is called with the request itself, so origin and owner are checked on the real request', async () => {
  const req = request(body);
  await POST(req);
  expect(mocks.requireMutation).toHaveBeenCalledWith(req);
});

it.each([
  ['missing key', { from: '2027-01-01', to: '2027-01-01' }], ['short key', { ...body, operationId: 'x' }], ['not a date', { ...body, from: 'tomorrow' }],
  ['extra field', { ...body, rows: [] }], ['empty', {}], ['not json', 'not json'],
])('rejects %s with 400 and never calls the service', async (_n, data) => {
  expect((await POST(request(data))).status).toBe(400);
  expect(mocks.createSlots).not.toHaveBeenCalled();
});

it('passes the owner and the exact request to the service and returns its result', async () => {
  const res = await POST(request(body));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ ok: true, created: 5 });
  expect(mocks.createSlots).toHaveBeenCalledWith(mocks.repo, { sub: 'synthetic-owner', role: 'owner' }, body);
});

it('maps a service failure to its catalogue status and says nothing was created', async () => {
  mocks.createSlots.mockResolvedValue({ ok: false, code: 'PROVIDER_UNAVAILABLE' });
  const res = await POST(request(body));
  expect(res.status).toBeGreaterThanOrEqual(500);
  expect(await res.json()).toMatchObject({ ok: false, code: 'PROVIDER_UNAVAILABLE', message: expect.any(String) });
});
