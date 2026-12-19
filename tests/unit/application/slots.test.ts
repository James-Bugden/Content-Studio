import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeContentDb } from '@/integrations/supabase/fake-content-db';
import { SupabaseContentRepository } from '@/integrations/supabase/content-repository';
import { loadBoard } from '@/application/board';
import { promotionContext } from '@/application/schedule';
import { createSlots, slotClock } from '@/application/slots';
import { generateSlots } from '@/domain/slot-pattern';
import type { Actor } from '@/domain/mutation';
import { databaseOnlyRepository } from '@/application/database-only';

const owner: Actor = { sub: 'synthetic-owner', role: 'owner' };
const viewer: Actor = { sub: 'synthetic-viewer', role: 'viewer' };
let db: FakeContentDb;
let repo: SupabaseContentRepository;
const setClock = (today: string, time = '00:00') => { process.env.CS_FAKE_TODAY = today; process.env.CS_FAKE_TIME = time; };

beforeEach(() => { setClock('2026-12-19', '10:00'); db = new FakeContentDb(); repo = new SupabaseContentRepository(db); });
afterEach(() => { delete process.env.CS_FAKE_TODAY; delete process.env.CS_FAKE_TIME; vi.restoreAllMocks(); });

const ids = async () => (await repo.listSchedule()).map((r) => r.value.contentId);
const request = (operationId: string, from = '2026-12-28', to = '2027-01-03') => ({ operationId, from, to });

describe('SLOT-1/SLOT-2 creating slots across the year boundary', () => {
  it('creates five slots a day from December into January, with the right day on the calendar', async () => {
    const before = (await ids()).length;
    const result = await createSlots(repo, owner, request('op_slots_00000001'), slotClock());
    expect(result).toEqual({ ok: true, created: 35, from: '2026-12-28', to: '2027-01-03', replayed: false });
    expect((await ids()).length).toBe(before + 35);
    const board = await loadBoard(repo, { from: '2026-12-28', days: 7, requireSchedule: true });
    expect([...new Set(board.slots.map((s) => s.isoDate))]).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    const jan1 = board.slots.filter((s) => s.isoDate === '2027-01-01');
    expect(jan1.map((s) => `${s.platform} ${s.slot} ${s.time}`).sort()).toEqual(
      ['LinkedIn Main 21:00', 'Threads 2nd 20:15', 'Threads Main 08:15', 'X 2nd 20:00', 'X Main 08:00']);
    expect(jan1.every((s) => s.empty)).toBe(true);
    expect(jan1.find((s) => s.contentId === '2027-01-01-MAIN-TH')!.parentContentId).toBe('2027-01-01-MAIN-X');
  });

  it('the slot picker offers the first new free slot on the right day after the year turns', async () => {
    await createSlots(repo, owner, request('op_slots_00000002', '2026-12-30', '2027-01-04'), slotClock());
    setClock('2026-12-31', '21:30');
    const ctx = await promotionContext(repo, 'SYN-L005', 21);
    const first = ctx.options.find((o) => o.ok);
    expect(first?.contentId).toBe('2027-01-01-MAIN-LI');
    expect(first?.isoDate).toBe('2027-01-01');
    expect(ctx.options.every((o) => o.isoDate >= '2026-12-31')).toBe(true);
  });

  it('Next up and the prompt see the new runway: low before, not low after a default fill', async () => {
    const before = await loadBoard(repo, { requireSchedule: true });
    expect(before.slotPlan).toMatchObject({ low: true, runwayDays: 0, from: '2026-12-19', to: '2027-01-30' });
    await createSlots(repo, owner, { operationId: 'op_slots_00000003', from: before.slotPlan!.from, to: before.slotPlan!.to }, slotClock());
    const after = await loadBoard(repo, { requireSchedule: true });
    expect(after.slotPlan).toMatchObject({ low: false, lastDay: '2027-01-30', count: 0 });
    expect(after.tasks.some((t) => 'slot' in t.target && t.target.slot.startsWith('2026-12-19-2ND'))).toBe(true);
  });

  it('never creates a slot in the past, even when asked for one', async () => {
    setClock('2026-12-19', '20:30');
    const result = await createSlots(repo, owner, request('op_slots_00000004', '2026-12-18', '2026-12-19'), slotClock());
    expect(result).toMatchObject({ ok: true, created: 1 });
    expect((await ids()).filter((id) => id.startsWith('2026-12-1')).sort()).toEqual(['2026-12-19-MAIN-LI']);
  });
});

describe('SLOT-3 repeat, partial and failing requests', () => {
  it('the same key repeated creates nothing new and reports the first result', async () => {
    const first = await createSlots(repo, owner, request('op_slots_00000005'), slotClock());
    const count = (await ids()).length;
    const second = await createSlots(repo, owner, request('op_slots_00000005'), slotClock());
    expect(second).toMatchObject({ ok: true, created: 35, replayed: true });
    expect(first).toMatchObject({ created: 35, replayed: false });
    expect((await ids()).length).toBe(count);
  });

  it('a new key for the same range creates nothing (run twice quickly)', async () => {
    await createSlots(repo, owner, request('op_slots_00000006'), slotClock());
    const count = (await ids()).length;
    expect(await createSlots(repo, owner, request('op_slots_00000007'), slotClock())).toMatchObject({ ok: true, created: 0 });
    expect((await ids()).length).toBe(count);
  });

  it('two overlapping requests never duplicate a Content ID', async () => {
    const [a, b] = await Promise.all([
      createSlots(repo, owner, request('op_slots_00000008', '2026-12-28', '2027-01-02'), slotClock()),
      createSlots(repo, owner, request('op_slots_00000009', '2026-12-30', '2027-01-04'), slotClock()),
    ]);
    expect(a.ok && b.ok).toBe(true);
    const all = await ids();
    expect(new Set(all).size).toBe(all.length);
    expect(all.filter((id) => /^202[67]-(12-(2[89]|3)|01-0[1-4])/.test(id))).toHaveLength(35 + 5);
  });

  it('only the missing slots are created on a partly filled day', async () => {
    await createSlots(repo, owner, request('op_slots_00000010', '2026-12-28', '2026-12-28'), slotClock());
    db.externalEdit('schedule', '2026-12-28-2ND-X', { hook: 'kept' });
    const more = await createSlots(repo, owner, request('op_slots_00000011', '2026-12-28', '2026-12-29'), slotClock());
    expect(more).toMatchObject({ ok: true, created: 5 });
    expect((await repo.getSchedule('2026-12-28-2ND-X')).value.hook).toBe('kept');
  });

  it('a database failure creates nothing and says so; the same key then succeeds', async () => {
    const before = (await ids()).length;
    db.failNext({ op: 'write', code: 'PROVIDER_UNAVAILABLE' });
    expect(await createSlots(repo, owner, request('op_slots_00000012'), slotClock())).toEqual({ ok: false, code: 'PROVIDER_UNAVAILABLE' });
    expect((await ids()).length).toBe(before);
    expect(await createSlots(repo, owner, request('op_slots_00000012'), slotClock())).toMatchObject({ ok: true, created: 35, replayed: false });
  });

  it('the same key with a different range is a conflict, not a silent second write', async () => {
    await createSlots(repo, owner, request('op_slots_00000013'), slotClock());
    expect(await createSlots(repo, owner, request('op_slots_00000013', '2026-12-28', '2027-01-04'), slotClock())).toEqual({ ok: false, code: 'CONFLICT' });
  });

  it('writes one audit entry with the count and range, and a history row per slot', async () => {
    await createSlots(repo, owner, request('op_slots_00000014'), slotClock());
    const audit = db.audit.filter((a) => a.operation_id === 'op_slots_00000014');
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ target_kind: 'schedule', target_id: 'slots:2026-12-28..2027-01-03', changed_fields: ['created:35'], outcome: 'applied' });
    expect(audit[0]!.actor_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(audit)).not.toContain('synthetic-owner');
    expect(db.history.filter((h) => h.operation_id === 'op_slots_00000014')).toHaveLength(35);
  });
});

describe('SLOT-4 guards in the service', () => {
  it('refuses a viewer and writes nothing', async () => {
    const before = (await ids()).length;
    expect(await createSlots(repo, viewer, request('op_slots_00000015'), slotClock())).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect((await ids()).length).toBe(before);
  });

  it.each([
    ['backwards', '2027-01-03', '2026-12-28'], ['not a date', '2026-13-01', '2027-01-01'], ['too far ahead', '2026-12-28', '2028-12-28'],
  ])('rejects a %s range', async (_n, from, to) => {
    expect(await createSlots(repo, owner, request('op_slots_00000016', from, to), slotClock())).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
  });

  it('a frozen database (CS_CONTENT_WRITE_ENABLED=false) refuses and creates nothing', async () => {
    const frozen = databaseOnlyRepository(repo, false);
    const before = (await ids()).length;
    expect(await createSlots(frozen, owner, request('op_slots_00000017'), slotClock())).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect((await ids()).length).toBe(before);
  });

  it('the generated rows carry only the slot fields, so a post is never touched', () => {
    const rows = generateSlots({ from: '2026-12-28', to: '2026-12-28' }, new Set(), slotClock());
    expect(Object.keys(rows[0]!).sort()).toEqual(['content_id', 'date', 'parent_content_id', 'platform', 'posted', 'publish_time', 'slot']);
  });
});
