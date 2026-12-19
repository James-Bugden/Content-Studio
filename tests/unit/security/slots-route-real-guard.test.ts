// SLOT-4 with the real guard: viewer, anonymous and cross-site requests never reach the service.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ sub: null as string | null, createSlots: vi.fn() }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => (mock.sub ? { user: { id: mock.sub } } : null) }));
vi.mock('@/application/container', () => ({ getServices: () => ({ repo: {} }) }));
vi.mock('@/application/slots', () => ({ createSlots: mock.createSlots }));
import { POST } from '@/app/api/schedule/slots/route';
import { resetEnvCache } from '@/lib/env';

const env = { CS_DATA_MODE: 'live', CS_CONTENT_STORE: 'db', CS_CONTENT_READ_ENABLED: 'true', CS_CONTENT_DB_ENABLED: 'true', CS_CONTENT_WRITE_ENABLED: 'true',
  AUTH_SECRET: 'synthetic-owner-auth-secret-0000000000', AUTH_GOOGLE_ID: 'synthetic-client', AUTH_GOOGLE_SECRET: 'synthetic-google-secret',
  CS_OWNER_GOOGLE_SUB: '100000000000000000001', CS_VIEWER_GOOGLE_SUBS: '100000000000000000002', CS_COMMIT_SHA: 'a'.repeat(40), VERCEL_GIT_COMMIT_SHA: '',
  APP_BASE_URL: 'https://synthetic.example', CRON_SECRET: 'synthetic-cron-bearer',
  SUPABASE_READ_MODEL_URL: 'https://synthetic.supabase.co', SUPABASE_READ_MODEL_SERVICE_KEY: 'synthetic-service-key', SUPABASE_READ_MODEL_SOURCE_KEY: 'synthetic_source' };
const body = { operationId: 'op_slots_guard_01', from: '2027-01-01', to: '2027-01-07' };
const req = (headers: Record<string, string>) => new Request(`${env.APP_BASE_URL}/api/schedule/slots`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
beforeEach(() => {
  vi.clearAllMocks();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  resetEnvCache();
  mock.createSlots.mockResolvedValue({ ok: true, created: 0, from: body.from, to: body.to, replayed: false });
});
afterEach(() => { vi.unstubAllEnvs(); resetEnvCache(); });

it('a viewer is refused (403)', async () => {
  mock.sub = env.CS_VIEWER_GOOGLE_SUBS;
  expect((await POST(req({ origin: env.APP_BASE_URL }))).status).toBe(403);
  expect(mock.createSlots).not.toHaveBeenCalled();
});
it('a signed-out request is refused', async () => {
  mock.sub = null;
  expect((await POST(req({ origin: env.APP_BASE_URL }))).status).toBeGreaterThanOrEqual(401);
  expect(mock.createSlots).not.toHaveBeenCalled();
});
it.each([
  ['another origin', { origin: 'https://evil.example' }], ['null origin', { origin: 'null' }], ['no origin and no same-origin hint', {}], ['cross-site fetch', { 'sec-fetch-site': 'cross-site' }],
])('the owner on a cross-site request (%s) is refused', async (_n, headers) => {
  mock.sub = env.CS_OWNER_GOOGLE_SUB;
  expect((await POST(req(headers))).status).toBe(403);
  expect(mock.createSlots).not.toHaveBeenCalled();
});
it('the owner on the app origin reaches the service', async () => {
  mock.sub = env.CS_OWNER_GOOGLE_SUB;
  expect((await POST(req({ origin: env.APP_BASE_URL }))).status).toBe(200);
  expect(mock.createSlots).toHaveBeenCalledWith(expect.anything(), { sub: env.CS_OWNER_GOOGLE_SUB, role: 'owner' }, body);
});
it('a frozen database (CS_CONTENT_WRITE_ENABLED=false) is refused before the service', async () => {
  vi.stubEnv('CS_CONTENT_WRITE_ENABLED', 'false'); resetEnvCache();
  mock.sub = env.CS_OWNER_GOOGLE_SUB;
  expect((await POST(req({ origin: env.APP_BASE_URL }))).status).toBe(403);
  expect(mock.createSlots).not.toHaveBeenCalled();
});
