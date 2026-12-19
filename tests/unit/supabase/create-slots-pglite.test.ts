import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../replies/support/db';
import { generateSlots, newSlotRow, DAILY_SLOT_PATTERN, type NewSlotRow } from '@/domain/slot-pattern';

/**
 * SLOT-3 / SLOT-4 / SLOT-6 against real Postgres (PGlite): one transaction, the
 * operation ID is the idempotency key, overlapping calls never duplicate, and the
 * function is service-role only. Dates are far in the future so the database's
 * own "no past day" guard never depends on the date the suite runs.
 */
let db: TestDatabase;
const FILE = 'supabase/migrations/20261219000200_content_create_slots.sql';
const ph = 'a'.repeat(64), ah = 'b'.repeat(64);
const clock = { today: '2090-01-01', now: '00:00' };
const rowsFor = (from: string, to: string): NewSlotRow[] => generateSlots({ from, to }, new Set(), clock);
const create = (op: string, from: string, to: string, rows: unknown[] = rowsFor(from, to), hash = ph, actor = ah) =>
  db.asService(async q => (await q.query<{ r: { ok: boolean; created: number; replayed?: boolean; code: string | null } }>(
    'select content_studio_create_slots($1,$2,$3,$4,$5,$6::jsonb) r', [op, hash, actor, from, to, JSON.stringify(rows)])).rows[0]!.r);
const ids = () => db.asService(async q => (await q.query<{ content_id: string }>('select content_id from content_studio_schedule order by content_id')).rows.map(r => r.content_id));

beforeAll(async () => {
  db = await createTestDatabase();
  for (const file of readdirSync('supabase/migrations').filter(f => /^\d+_content_.*\.sql$/.test(f)).sort()) await db.raw.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
}, 120_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.raw.exec('truncate content_studio_operations,content_studio_schedule,content_studio_audit_events,content_studio_row_history restart identity cascade');
});

describe('SLOT-3', () => {
  it('creates the slots with parent links, in one call, and records one audit entry with count and range', async () => {
    const r = await create('op_pg_slots_0001', '2090-12-30', '2091-01-02');
    expect(r).toMatchObject({ ok: true, created: 20 });
    const rows = await db.asService(async q => (await q.query<Record<string, unknown>>('select * from content_studio_schedule where content_id=$1', ['2091-01-01-MAIN-TH'])).rows);
    expect(rows[0]).toMatchObject({ parent_content_id: '2091-01-01-MAIN-X', platform: 'Threads', slot: 'Main', publish_time: '08:15', date: 'Mon 1 Jan', posted: false, post_type: '', hook: '', content: '', row_version: 1 });
    const audit = await db.asService(async q => (await q.query('select * from content_studio_audit_events')).rows);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ target_kind: 'schedule', target_id: 'slots:2090-12-30..2091-01-02', changed_fields: ['created:20'], outcome: 'applied', actor_hash: ah });
  });

  it('a repeat with the same key creates nothing new and replays the first result', async () => {
    await create('op_pg_slots_0002', '2090-12-30', '2091-01-02');
    const again = await create('op_pg_slots_0002', '2090-12-30', '2091-01-02', []);
    expect(again).toMatchObject({ ok: true, created: 20, replayed: true });
    expect(await ids()).toHaveLength(20);
    expect(await db.asService(async q => (await q.query('select 1 from content_studio_audit_events')).rows)).toHaveLength(1);
  });

  it('the same key with a different request is a conflict', async () => {
    await create('op_pg_slots_0003', '2090-12-30', '2091-01-02');
    expect(await create('op_pg_slots_0003', '2090-12-30', '2091-01-03')).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await create('op_pg_slots_0003', '2090-12-30', '2091-01-02', undefined, 'c'.repeat(64))).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await ids()).toHaveLength(20);
  });

  it('concurrent requests with different keys create no duplicates and together cover every slot once', async () => {
    const results = await Promise.all([
      create('op_pg_slots_0004', '2090-12-28', '2091-01-02'),
      create('op_pg_slots_0005', '2090-12-30', '2091-01-04'),
      create('op_pg_slots_0006', '2090-12-28', '2091-01-04'),
    ]);
    expect(results.every(r => r.ok)).toBe(true);
    const created = results.reduce((n, r) => n + r.created, 0);
    expect(created).toBe(40);
    const all = await ids();
    expect(all).toHaveLength(40);
    expect(new Set(all).size).toBe(40);
  });

  it('never overwrites an existing slot that already holds content', async () => {
    await create('op_pg_slots_0007', '2090-12-30', '2090-12-30');
    await db.raw.exec("update content_studio_schedule set hook='kept', posted=true where content_id='2090-12-30-MAIN-X'");
    expect(await create('op_pg_slots_0008', '2090-12-30', '2090-12-31')).toMatchObject({ ok: true, created: 5 });
    const row = await db.asService(async q => (await q.query<{ hook: string; posted: boolean; row_version: number }>("select hook,posted,row_version from content_studio_schedule where content_id='2090-12-30-MAIN-X'")).rows[0]!);
    expect(row).toMatchObject({ hook: 'kept', posted: true, row_version: 1 });
  });

  it('creates nothing when any row is invalid (one transaction), and the key stays unused', async () => {
    const good = rowsFor('2090-12-30', '2090-12-30');
    const bad = [...good, { ...newSlotRow('2090-12-31', DAILY_SLOT_PATTERN[0]!), platform: 'LinkedIn' }];
    await expect(create('op_pg_slots_0009', '2090-12-30', '2090-12-31', bad)).rejects.toThrow();
    expect(await ids()).toHaveLength(0);
    expect(await create('op_pg_slots_0009', '2090-12-30', '2090-12-31')).toMatchObject({ ok: true, created: 10 });
  });

  it.each([
    ['extra column', (r: Record<string, unknown>) => ({ ...r, hook: 'injected' })],
    ['posted true', (r: Record<string, unknown>) => ({ ...r, posted: true })],
    ['bad id', (r: Record<string, unknown>) => ({ ...r, content_id: '2090-12-30-3RD-X' })],
    ['wrong parent', (r: Record<string, unknown>) => ({ ...r, parent_content_id: '2090-12-30-2ND-X' })],
    ['bad time', (r: Record<string, unknown>) => ({ ...r, publish_time: '25:00' })],
    ['outside the range', (r: Record<string, unknown>) => ({ ...r, content_id: '2090-12-29-MAIN-X' })],
  ])('rejects a tampered row: %s', async (_name, tamper) => {
    const th = rowsFor('2090-12-30', '2090-12-30').find(r => r.content_id.endsWith('MAIN-TH'))!;
    await expect(create('op_pg_slots_0010', '2090-12-30', '2090-12-30', [tamper(th as unknown as Record<string, unknown>)])).rejects.toThrow();
    expect(await ids()).toHaveLength(0);
  });

  it('rejects a Threads slot whose X slot is neither stored nor in the request, and accepts it once the X slot exists', async () => {
    const th = rowsFor('2090-12-30', '2090-12-30').find(r => r.content_id.endsWith('MAIN-TH'))!;
    await expect(create('op_pg_slots_0014', '2090-12-30', '2090-12-30', [th])).rejects.toThrow();
    expect(await ids()).toHaveLength(0);
    await create('op_pg_slots_0015', '2090-12-30', '2090-12-30', rowsFor('2090-12-30', '2090-12-30').filter(r => r.content_id.endsWith('MAIN-X')));
    expect(await create('op_pg_slots_0016', '2090-12-30', '2090-12-30', [th])).toMatchObject({ ok: true, created: 1 });
  });

  it('refuses a day in the past according to Taipei time', async () => {
    await expect(create('op_pg_slots_0011', '2020-01-01', '2020-01-01', DAILY_SLOT_PATTERN.map(p => newSlotRow('2020-01-01', p)))).rejects.toThrow();
    expect(await ids()).toHaveLength(0);
  });
});

describe('SLOT-4 / SLOT-6 function and migration', () => {
  it('only the service role can run it; anon and signed-in users cannot', async () => {
    const call = (q: { query: (s: string, p?: unknown[]) => Promise<unknown> }) => q.query('select content_studio_create_slots($1,$2,$3,$4,$5,$6::jsonb)', ['op_pg_slots_0012', ph, ah, '2090-12-30', '2090-12-30', '[]']);
    await expect(db.asAnon(call)).rejects.toThrow(/permission denied/);
    await expect(db.asUser('22222222-2222-4222-8222-222222222222', call)).rejects.toThrow(/permission denied/);
    await expect(db.asService(call)).resolves.toBeDefined();
  });

  it('is additive and idempotent: applying it again changes nothing and keeps the data', async () => {
    await create('op_pg_slots_0013', '2090-12-30', '2090-12-30');
    const sql = readFileSync(FILE, 'utf8');
    await db.raw.exec(sql);
    await db.raw.exec(sql);
    expect(await ids()).toHaveLength(5);
    expect(sql).not.toMatch(/\b(drop|truncate|delete\s+from|alter\s+table|update\s+public)\b/i);
    expect(sql).toMatch(/create or replace function/);
    expect(sql).toMatch(/revoke all on function .* from public, anon, authenticated/);
    expect(sql).toMatch(/grant execute on function .* to service_role/);
  });

  it('leaves row level security on for the tables it writes to', async () => {
    const rows = await db.raw.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      "select relname, relrowsecurity, relforcerowsecurity from pg_class where relname in ('content_studio_schedule','content_studio_operations','content_studio_audit_events')");
    expect(rows.rows).toHaveLength(3);
    for (const r of rows.rows) expect(r).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
  });
});
