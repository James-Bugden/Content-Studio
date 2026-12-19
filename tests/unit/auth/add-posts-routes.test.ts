import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCache } from '@/lib/env';

/** CS-103 / ADD-2: the Add posts routes. Owner only, same origin, validated bodies, nothing written by split. Fake mode, synthetic data. */
const mocks = vi.hoisted(() => ({ jar: new Map<string, string>() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (mocks.jar.has(name) ? { name, value: mocks.jar.get(name) } : undefined) }),
}));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));

const testAuth = await import('@/app/api/test-auth/route');
const split = await import('@/app/api/add-posts/split/route');
const confirm = await import('@/app/api/add-posts/confirm/route');
const { TEST_COOKIE_NAME } = await import('@/lib/auth/test-cookie');
const { getServices, resetServices } = await import('@/application/container');

const saved = { ...process.env };
const NOTES = [
  'Negotiating a salary starts before the interview: know your number and the range for the role.',
  'A counteroffer is information, not an insult. Ask what changed and then decide calmly.',
  'Silence after you state your number is a tool. Let the other side fill it before you speak again.',
].join('\n\n');

async function signInAs(as: string) {
  const res = await testAuth.POST(new Request('http://localhost:3000/api/test-auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ as }) }));
  const value = res.cookies.get(TEST_COOKIE_NAME)?.value ?? '';
  if (value) mocks.jar.set(TEST_COOKIE_NAME, value); else mocks.jar.delete(TEST_COOKIE_NAME);
}
const call = (handler: (r: Request) => Promise<Response>, path: string, body: unknown, headers: Record<string, string> = { origin: 'http://localhost:3000' }) =>
  handler(new Request(`http://localhost:3000${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const goodSplit = { source: 'Synthetic Route Book', text: NOTES, platforms: ['LinkedIn', 'X'] };

beforeEach(async () => {
  mocks.jar.clear();
  Object.assign(process.env, { CS_DATA_MODE: 'fake', CS_TEST_MODE: 'e2e', AUTH_SECRET: 'unit-only-auth-secret-not-a-real-value-0000000', CS_CONTENT_STORE: 'db' });
  for (const key of ['VERCEL_ENV', 'CS_OWNER_GOOGLE_SUB', 'CS_VIEWER_GOOGLE_SUBS', 'AUTH_GOOGLE_ID']) delete (process.env as Record<string, string | undefined>)[key];
  resetEnvCache();
  resetServices();
});
afterEach(() => { process.env = { ...saved }; resetEnvCache(); });

describe('split', () => {
  it('rejects anonymous, viewer and cross-site callers before any model call', async () => {
    const before = getServices().ai as unknown as { requests: unknown[] };
    expect((await call(split.POST, '/api/add-posts/split', goodSplit)).status).toBe(401);
    await signInAs('viewer');
    expect((await call(split.POST, '/api/add-posts/split', goodSplit)).status).toBe(403);
    await signInAs('owner');
    expect((await call(split.POST, '/api/add-posts/split', goodSplit, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call(split.POST, '/api/add-posts/split', goodSplit, {})).status).toBe(403);
    expect(before.requests).toHaveLength(0);
  });
  it('the owner gets proposals and nothing is written', async () => {
    await signInAs('owner');
    const { repo } = getServices();
    const count = (await repo.listLibrary()).length;
    const res = await call(split.POST, '/api/add-posts/split', goodSplit);
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; posts: { clientId: string }[]; source: { existing: boolean } };
    expect(body).toMatchObject({ ok: true, source: { existing: false } });
    expect(body.posts).toHaveLength(6);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect((await repo.listLibrary()).length).toBe(count);
  });
  it('refuses bad bodies: unknown keys, no platform, short, long and huge notes', async () => {
    await signInAs('owner');
    for (const body of [{ ...goodSplit, extra: 1 }, { ...goodSplit, platforms: [] }, { ...goodSplit, platforms: ['Threads'] }, { ...goodSplit, source: '  ' }, 'not json']) {
      expect((await call(split.POST, '/api/add-posts/split', body)).status).toBe(400);
    }
    const short = await call(split.POST, '/api/add-posts/split', { ...goodSplit, text: 'tiny' });
    expect(short.status).toBe(400);
    expect(await short.json()).toMatchObject({ code: 'VALIDATION_FAILED', reason: 'too_short' });
    const long = await call(split.POST, '/api/add-posts/split', { ...goodSplit, text: 'x'.repeat(30_001) });
    expect(await long.json()).toMatchObject({ code: 'VALIDATION_FAILED', reason: 'too_long' });
    expect((await call(split.POST, '/api/add-posts/split', { ...goodSplit, text: 'x'.repeat(400_000) })).status).toBe(400);
    expect((getServices().ai as unknown as { requests: unknown[] }).requests).toHaveLength(0);
  });
});

describe('confirm', () => {
  const post = { platform: 'LinkedIn', theme: 'Scope first', pairKey: 'scope-first', hook: 'Scope decides the band.', copy: 'Scope decides the band.\n\nAsk about scope before the number.' };
  const body = { operationId: 'route-op-00000001', source: 'Synthetic Route Book', posts: [post] };
  it('rejects anonymous, viewer and cross-site callers and creates nothing', async () => {
    const { repo } = getServices();
    const count = (await repo.listLibrary()).length;
    expect((await call(confirm.POST, '/api/add-posts/confirm', body)).status).toBe(401);
    await signInAs('viewer');
    expect((await call(confirm.POST, '/api/add-posts/confirm', body)).status).toBe(403);
    await signInAs('owner');
    expect((await call(confirm.POST, '/api/add-posts/confirm', body, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await repo.listLibrary()).length).toBe(count);
  });
  it('creates once and a repeat with the same key creates nothing new', async () => {
    await signInAs('owner');
    const { repo } = getServices();
    const count = (await repo.listLibrary()).length;
    const first = await call(confirm.POST, '/api/add-posts/confirm', body);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ ok: true, count: 1, replayed: false, source: 'Synthetic Route Book' });
    const again = await call(confirm.POST, '/api/add-posts/confirm', body);
    expect(await again.json()).toMatchObject({ ok: true, count: 1, replayed: true });
    expect((await repo.listLibrary()).length).toBe(count + 1);
  });
  it('refuses invalid bodies', async () => {
    await signInAs('owner');
    for (const bad of [{ ...body, posts: [] }, { ...body, operationId: 'x' }, { ...body, extra: true }, { ...body, posts: [{ ...post, platform: 'Threads' }] }]) {
      expect((await call(confirm.POST, '/api/add-posts/confirm', bad)).status).toBe(400);
    }
  });
});
