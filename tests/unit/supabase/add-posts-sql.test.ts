// CS-103 / ADD-2, ADD-3, ADD-7: content_studio_insert_library_posts against real SQL (PGlite). Synthetic rows only.
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syntheticContentDbSeed } from '@/integrations/supabase/fake-content-db';

let pg: PGlite;
const hash = 'a'.repeat(64);
const other = 'b'.repeat(64);
const FILE = '20261219000300_add_posts_insert.sql';
const sql = readFileSync(`supabase/migrations/${FILE}`, 'utf8');
// Everything the content store needs, in order, up to (not including) the AI usage and later work.
const chain = readdirSync('supabase/migrations').filter(f => f >= '20261024' && f <= '20261027000200_zzz' && !/ai_usage|image_pipeline|bank/.test(f)).sort();

beforeAll(async () => {
  pg = await PGlite.create();
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to anon, authenticated, service_role;');
  for (const file of chain) await pg.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  await pg.exec(sql);
  await pg.exec(sql); // additive and replayable
  const row = syntheticContentDbSeed().posts.find(r => r.library_id === 'SYN-L001')!;
  const columns = Object.keys(row).map(k => `"${k}"`).join(',');
  await pg.query(`insert into content_studio_posts (${columns}) select ${columns} from jsonb_populate_record(null::content_studio_posts, $1)`, [row]);
}, 120_000);
afterAll(async () => { await pg?.close(); });

const data = (hook: string) => ({ content_source: 'Synthetic SQL Book', state: 'Editing', review_status: 'Not Reviewed', target_platform: 'LinkedIn', current_hook: hook, draft_content: `${hook}\n\nBody.`, queue_for_schedule: false });
type Result = { ok: boolean; code: string | null; steps: { state: string; reason?: string }[]; revision: number | null; ids?: string[]; replayed?: boolean };
async function insert(op: string, rows: { id: string; data: object }[], opts: { hash?: string; actor?: string; source?: string } = {}) {
  return (await pg.transaction(async tx => {
    await tx.exec('set local role service_role');
    return (await tx.query<{ r: Result }>('select content_studio_insert_library_posts($1,$2,$3,$4,$5) r', [op, opts.hash ?? hash, opts.actor ?? hash, opts.source ?? 'Synthetic SQL Book', JSON.stringify(rows)])).rows[0]!.r;
  }));
}
const count = async () => Number((await pg.query<{ n: string }>("select count(*) n from content_studio_posts where collection='library'")).rows[0]!.n);

describe('insert_library_posts', () => {
  it('creates all rows in one transaction as library posts, with history and one audit event (count and source, no text)', async () => {
    const before = await count();
    const result = await insert('sql-add-op-0001', [{ id: 'SQL-0001', data: data('First') }, { id: 'SQL-0002', data: data('Second') }]);
    expect(result).toMatchObject({ ok: true, code: null, revision: 2, ids: ['SQL-0001', 'SQL-0002'] });
    expect(await count()).toBe(before + 2);
    const rows = (await pg.query<{ collection: string; review_status: string; created_by_op: string; draft_content: string }>("select * from content_studio_posts where library_id like 'SQL-%' order by library_id")).rows;
    expect(rows.map(r => r.collection)).toEqual(['library', 'library']);
    expect(rows.map(r => r.review_status)).toEqual(['Not Reviewed', 'Not Reviewed']);
    expect(rows[0]!.created_by_op).toBe('sql-add-op-0001:1');
    const audit = (await pg.query<{ target_id: string; changed_fields: string[]; outcome: string }>("select * from content_studio_audit_events where operation_id='sql-add-op-0001' and target_kind='library_batch'")).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ target_id: 'add_posts:2:Synthetic SQL Book', changed_fields: ['add_posts'], outcome: 'applied' });
    expect(JSON.stringify(audit)).not.toContain('Body.');
    expect((await pg.query("select 1 from content_studio_row_history where operation_id like 'sql-add-op-0001:%'")).rows).toHaveLength(2);
  });
  it('a repeat with the same key and hash replays the stored result and writes nothing, whatever IDs the retry carries', async () => {
    const before = await count();
    const again = await insert('sql-add-op-0001', [{ id: 'SQL-0099', data: data('First') }, { id: 'SQL-0098', data: data('Second') }]);
    expect(again).toMatchObject({ ok: true, replayed: true, ids: ['SQL-0001', 'SQL-0002'] });
    expect(await count()).toBe(before);
    expect((await pg.query("select 1 from content_studio_posts where library_id in ('SQL-0099','SQL-0098')")).rows).toHaveLength(0);
  });
  it('the same key with another hash or another actor is a conflict and writes nothing', async () => {
    const before = await count();
    expect(await insert('sql-add-op-0001', [{ id: 'SQL-0003', data: data('x') }], { hash: other })).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await insert('sql-add-op-0001', [{ id: 'SQL-0003', data: data('x') }], { actor: other })).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await count()).toBe(before);
  });
  it('an ID that already exists rolls the whole batch back and consumes no key', async () => {
    const before = await count();
    const audits = Number((await pg.query<{ n: string }>('select count(*) n from content_studio_audit_events')).rows[0]!.n);
    const result = await insert('sql-add-op-0002', [{ id: 'SQL-0010', data: data('a') }, { id: 'SQL-0011', data: data('b') }, { id: 'SYN-L001', data: data('c') }], { hash: other });
    expect(result).toMatchObject({ ok: false, code: 'CONFLICT', steps: [{ state: 'conflict', reason: 'library_id_already_used' }] });
    expect(await count()).toBe(before);
    expect(Number((await pg.query<{ n: string }>('select count(*) n from content_studio_audit_events')).rows[0]!.n)).toBe(audits);
    expect((await pg.query("select 1 from content_studio_operations where operation_id like 'sql-add-op-0002%'")).rows).toHaveLength(0);
    // The key is free again: a retry with fresh IDs succeeds.
    expect(await insert('sql-add-op-0002', [{ id: 'SQL-0010', data: data('a') }], { hash: other })).toMatchObject({ ok: true });
  });
  it('refuses malformed envelopes, rows, protected columns and oversized batches', async () => {
    const run = (args: unknown[]) => pg.transaction(async tx => { await tx.exec('set local role service_role'); await tx.query('select content_studio_insert_library_posts($1,$2,$3,$4,$5)', args); });
    await expect(run(['short', hash, hash, 's', '[{"id":"A-1","data":{"current_hook":"h"}}]'])).rejects.toMatchObject({ code: '22023' });
    await expect(run(['sql-add-bad-0001', 'nope', hash, 's', '[{"id":"A-1","data":{"current_hook":"h"}}]'])).rejects.toMatchObject({ code: '22023' });
    await expect(run(['sql-add-bad-0002', hash, hash, 's', '[]'])).rejects.toMatchObject({ code: '22023' });
    await expect(run(['sql-add-bad-0003', hash, hash, 's', JSON.stringify(Array.from({ length: 41 }, (_, i) => ({ id: `B-${i}`, data: { current_hook: 'h' } })))])).rejects.toMatchObject({ code: '22023' });
    await expect(run(['sql-add-bad-0004', hash, hash, 's', '[{"id":"bad id","data":{"current_hook":"h"}}]'])).rejects.toMatchObject({ code: '22023' });
    await expect(run(['sql-add-bad-0005', hash, hash, 's', '[{"id":"A-1","data":{"row_version":9}}]'])).rejects.toMatchObject({ code: '22023' });
    expect((await pg.query("select 1 from content_studio_posts where library_id in ('A-1') or library_id like 'B-%'")).rows).toHaveLength(0);
  });
  it('is executable by the service role only, and RLS stays on for the tables it writes', async () => {
    for (const role of ['anon', 'authenticated']) {
      await expect(pg.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query('select content_studio_insert_library_posts($1,$2,$3,$4,$5)', ['sql-add-op-0099', hash, hash, 's', '[{"id":"Z-1","data":{"current_hook":"h"}}]']); })).rejects.toThrow(/permission denied/);
    }
    const rls = (await pg.query<{ relname: string; relrowsecurity: boolean }>("select relname, relrowsecurity from pg_class where relname in ('content_studio_posts','content_studio_operations','content_studio_audit_events','content_studio_row_history')")).rows;
    expect(rls).toHaveLength(4);
    expect(rls.every(r => r.relrowsecurity)).toBe(true);
    expect(sql).not.toMatch(/drop (table|column)|truncate|delete from/i);
  });
});
