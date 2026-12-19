// AI-MODEL-2 (stale, idempotent, unlisted) and AI-MODEL-3 (schema missing) against real SQL.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { SupabaseAiUsageRepository } from '@/integrations/supabase/ai-usage-repository';
import { AiUsageService } from '@/application/ai-usage';

const actorHash = 'c'.repeat(64);
const usageSql = readFileSync('supabase/migrations/20261027000300_ai_usage.sql', 'utf8');
const modelSql = readFileSync('supabase/migrations/20261219000100_ai_model_choice.sql', 'utf8');

async function open(withModelMigration: boolean) {
  const pg = await PGlite.create();
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to anon, authenticated, service_role;');
  await pg.exec(usageSql);
  if (withModelMigration) { await pg.exec(modelSql); await pg.exec(modelSql); } // Reapplication must be safe.
  const repo = new SupabaseAiUsageRepository({ url: 'http://localhost:54321', serviceKey: 'synthetic-service-role-key-only', fetch: async (url, init) => {
    const fn = String(url).split('/rpc/')[1];
    const { p_action, p_data } = JSON.parse(String(init?.body));
    try {
      const result = await pg.transaction(async tx => {
        await tx.exec('set local role service_role');
        return (await tx.query<{ result: unknown }>(`select ${fn}($1,$2) result`, [p_action, p_data])).rows[0]!.result;
      });
      return Response.json(result);
    } catch (error) { return Response.json({ code: (error as { code: string }).code }, { status: 400 }); }
  } });
  return { pg, repo };
}
const set = (over = {}) => ({ operationId: randomUUID(), expectedVersion: 1, model: 'claude-sonnet-5-5' as const, actorHash, ...over });

let pg: PGlite; let repo: SupabaseAiUsageRepository;
beforeAll(async () => { ({ pg, repo } = await open(true)); });
beforeEach(async () => { await pg.exec('truncate content_studio_ai_model_operations; update content_studio_ai_budget set model=null, model_version=1, cap_micros=20000000, version=1;'); });
afterAll(async () => { await pg?.close(); });

it('nothing stored reads as null; a listed id is stored with a new version', async () => {
  expect(await repo.model()).toEqual({ model: null, version: 1 });
  await repo.setModel(set());
  expect(await repo.model()).toEqual({ model: 'claude-sonnet-5-5', version: 2 });
  expect(await new AiUsageService(repo).selectedModel()).toBe('claude-sonnet-5-5');
});
it('stale version is refused and does not change the model', async () => {
  await repo.setModel(set());
  await expect(repo.setModel(set({ model: 'claude-fable-5-2' }))).rejects.toMatchObject({ code: 'STALE_READ' });
  expect(await repo.model()).toEqual({ model: 'claude-sonnet-5-5', version: 2 });
});
it('a replayed key is idempotent, and a different body under the same key is a conflict', async () => {
  const change = set();
  await repo.setModel(change); await repo.setModel(change);
  expect((await repo.model()).version).toBe(2);
  expect((await pg.query('select * from content_studio_ai_model_operations')).rows).toHaveLength(1);
  await expect(repo.setModel({ ...change, model: 'claude-opus-5-5' })).rejects.toMatchObject({ code: 'CONFLICT' });
  expect((await repo.model()).model).toBe('claude-sonnet-5-5');
});
it('SQL refuses ids outside the list, bad actors and incomplete changes even when called directly', async () => {
  for (const bad of [{ ...set(), model: 'claude-opus-5' }, { ...set(), model: 'claude-opus-5-5-20260101' }, { ...set(), model: '' }, { ...set(), actorHash: 'nope' }])
    await expect(pg.query('select content_studio_ai_model($1,$2)', ['set', bad])).rejects.toMatchObject({ code: '22023' });
  const { model: _m, ...incomplete } = set();
  await expect(pg.query('select content_studio_ai_model($1,$2)', ['set', incomplete])).rejects.toMatchObject({ code: '22023' });
  await expect(pg.query('select content_studio_ai_model($1,$2)', ['bogus', {}])).rejects.toMatchObject({ code: '22023' });
  expect(await repo.model()).toEqual({ model: null, version: 1 });
});
it('the SQL allow-list is exactly the four app ids (no drift)', async () => {
  const { AI_MODELS } = await import('@/domain/ai-usage');
  const listed = /not in \(([^)]*)\)/.exec(modelSql)![1]!.match(/claude-[a-z0-9-]+/g);
  expect(listed).toEqual(AI_MODELS.map(m => m.id));
  for (const m of AI_MODELS) {
    await pg.exec('truncate content_studio_ai_model_operations; update content_studio_ai_budget set model=null, model_version=1;');
    await repo.setModel(set({ model: m.id }));
    expect((await repo.model()).model).toBe(m.id);
  }
});
it('reading the model does not take the budget row lock', async () => {
  expect(/'get' then\s+--[^\n]*\n\s+select \* into strict budget from public\.content_studio_ai_budget where singleton;/.test(modelSql)).toBe(true);
});
it('the cap and ledger are untouched by a model change (and vice versa)', async () => {
  await repo.setModel(set());
  expect(await repo.summary()).toMatchObject({ capMicros: 20_000_000, version: 1, spentMicros: 0 });
  await repo.setCap({ operationId: randomUUID(), expectedVersion: 1, capMicros: 5_000_000, actorHash });
  expect(await repo.model()).toEqual({ model: 'claude-sonnet-5-5', version: 2 });
});
it('RLS is on and neither public role can read, write or execute', async () => {
  for (const table of ['content_studio_ai_budget', 'content_studio_ai_model_operations']) {
    expect((await pg.query<{ relrowsecurity: boolean }>('select relrowsecurity from pg_class where relname=$1', [table])).rows[0]!.relrowsecurity).toBe(true);
    for (const role of ['anon', 'authenticated'])
      await expect(pg.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query(`select * from ${table}`); })).rejects.toThrow(/permission denied/);
  }
  for (const role of ['anon', 'authenticated']) {
    await expect(pg.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query("select content_studio_ai_model('get')"); })).rejects.toThrow(/permission denied/);
    await expect(pg.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query("update content_studio_ai_budget set model='claude-fable-5-2'"); })).rejects.toThrow(/permission denied/);
  }
});

it('AI-MODEL-3: with the migration NOT applied, usage keeps working and the choice falls back', async () => {
  const bare = await open(false);
  try {
    const service = new AiUsageService(bare.repo);
    expect(await bare.repo.summary()).toMatchObject({ capMicros: 20_000_000, version: 1 }); // existing RPC unaffected
    await expect(bare.repo.model()).rejects.toBeDefined();
    expect(await service.selectedModel()).toBeNull();
    expect(await service.chosenModel()).toBeNull();
    await expect(service.setModel(set() as never)).rejects.toBeDefined();
    // The ledger still admits and settles calls on the old schema.
    await service.track('hooks', 'claude-opus-5', 10, 10, async () => ({}), () => ({ model: 'claude-opus-5', inputTokens: 1, outputTokens: 1 }));
    expect((await bare.repo.summary()).calls).toHaveLength(1);
  } finally { await bare.pg.close(); }
});
it('applying the migration to a database that already has ledger rows keeps them', async () => {
  const both = await open(false);
  try {
    await new AiUsageService(both.repo).track('hooks', 'claude-opus-5', 10, 10, async () => ({}), () => ({ model: 'claude-opus-5', inputTokens: 1, outputTokens: 1 }));
    await both.pg.exec(modelSql);
    expect(await both.repo.model()).toEqual({ model: null, version: 1 });
    expect((await both.repo.summary()).calls).toHaveLength(1);
  } finally { await both.pg.close(); }
});
