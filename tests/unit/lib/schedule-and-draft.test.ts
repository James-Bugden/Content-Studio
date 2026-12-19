import { describe, expect, it } from 'vitest';
import { scheduleAndDraft, type CreateInput, type DraftReadiness, type Operations, type PromoteInput, type ScheduleAndDraftApi, type Target } from '@/lib/client/schedule-and-draft';

/** A fake of the two guarded calls. It records every request so the tests can read the operation ids. */
function fakeApi(over: Partial<{
  promote: (input: PromoteInput, n: number) => ReturnType<ScheduleAndDraftApi['promote']>;
  readiness: DraftReadiness | null;
  create: (input: CreateInput, n: number) => ReturnType<ScheduleAndDraftApi['createDraft']>;
}> = {}) {
  const calls = { promote: [] as PromoteInput[], create: [] as CreateInput[], read: 0 };
  const api: ScheduleAndDraftApi = {
    promote: async (input) => { calls.promote.push(input); return (over.promote ?? (async () => ({ ok: true as const, replayed: false, contentId: 'SLOT-1' })))(input, calls.promote.length); },
    readDraftState: async () => { calls.read++; return over.readiness === undefined ? { kind: 'can_create', revision: 'r1', platform: 'LinkedIn' } : over.readiness; },
    createDraft: async (input) => { calls.create.push(input); return (over.create ?? (async () => ({ ok: true as const, replayed: false })))(input, calls.create.length); },
  };
  return { api, calls };
}

const target: Target = { libraryId: 'SYN-L001', contentId: 'SLOT-1', expectedLibraryRevision: 'lib-1', expectedScheduleRevision: 'sch-1' };
let counter = 0;
const newId = (kind: string) => `${kind}-${++counter}`;

describe('slot then Typefully draft (WS-4)', () => {
  it('writes the slot, then creates the planned draft, each with its own operation id', async () => {
    const { api, calls } = fakeApi();
    const outcome = await scheduleAndDraft(api, target, {}, newId);
    expect(outcome).toEqual({ stage: 'done', contentId: 'SLOT-1', draft: 'created' });
    expect(calls.promote).toHaveLength(1);
    expect(calls.create).toHaveLength(1);
    expect(calls.promote[0]!.operationId).toMatch(/^promote-/);
    expect(calls.create[0]!.operationId).toMatch(/^tfc-/);
    expect(calls.promote[0]!.operationId).not.toBe(calls.create[0]!.operationId);
    // The slot write carries both revisions it was shown; the draft carries the Typefully row's revision.
    expect(calls.promote[0]).toMatchObject({ expectedLibraryRevision: 'lib-1', expectedScheduleRevision: 'sch-1', libraryId: 'SYN-L001' });
    expect(calls.create[0]!.expectedRevision).toBe('r1');
  });

  it('a refused slot write stops: no draft is read or created; the same revisions keep the id, new revisions start a new operation', async () => {
    const { api, calls } = fakeApi({ promote: async () => ({ ok: false, code: 'STALE_READ' }) });
    const ops: Operations = {};
    const outcome = await scheduleAndDraft(api, target, ops, newId);
    expect(outcome).toMatchObject({ stage: 'slot_failed', code: 'STALE_READ' });
    expect(calls.read).toBe(0);
    expect(calls.create).toHaveLength(0);
    await scheduleAndDraft(api, target, ops, newId);
    expect(calls.promote[1]!.operationId).toBe(calls.promote[0]!.operationId);
    await scheduleAndDraft(api, { ...target, expectedScheduleRevision: 'sch-2' }, ops, newId);
    expect(calls.promote[2]!.operationId).not.toBe(calls.promote[0]!.operationId);
  });

  it('when the draft fails the slot stays done; retry runs only the draft call with the same operation id', async () => {
    const { api, calls } = fakeApi({ create: async (_i, n) => n === 1 ? { ok: false, code: 'PROVIDER_UNAVAILABLE' } : { ok: true, replayed: true } });
    const ops: Operations = {};
    const first = await scheduleAndDraft(api, target, ops, newId);
    expect(first).toMatchObject({ stage: 'draft_failed', contentId: 'SLOT-1', code: 'PROVIDER_UNAVAILABLE' });
    expect(calls.promote).toHaveLength(1);
    const retry = await scheduleAndDraft(api, target, ops, newId, { contentId: 'SLOT-1' });
    expect(retry).toEqual({ stage: 'done', contentId: 'SLOT-1', draft: 'replayed' });
    // The slot was not written a second time, and the draft retry reused its id.
    expect(calls.promote).toHaveLength(1);
    expect(calls.create).toHaveLength(2);
    expect(calls.create[1]!.operationId).toBe(calls.create[0]!.operationId);
  });

  it('a definitive draft refusal drops the id, so a later press is a new intent', async () => {
    const { api } = fakeApi({ create: async () => ({ ok: false, code: 'VALIDATION_FAILED' }) });
    const ops: Operations = {};
    const outcome = await scheduleAndDraft(api, target, ops, newId);
    expect(outcome).toMatchObject({ stage: 'draft_failed', code: 'VALIDATION_FAILED' });
    expect(ops.create).toBeUndefined();
  });

  it('a blocked gate (Chinese Threads version not approved) leaves the slot done and hands over to the Typefully panel', async () => {
    const { api, calls } = fakeApi({ create: async () => ({ ok: false, code: 'GATE_BLOCKED', details: { reason: 'zh_adaptation_not_approved', state: 'missing' } }) });
    const outcome = await scheduleAndDraft(api, target, {}, newId);
    expect(outcome).toMatchObject({ stage: 'draft_needs_attention', contentId: 'SLOT-1' });
    expect((outcome as { reason: string }).reason).toMatch(/Chinese adaptation/);
    expect(calls.promote).toHaveLength(1);
  });

  it('writes no draft when Typefully needs a choice, the Chinese version, or is unavailable; the slot stays done', async () => {
    for (const readiness of [{ kind: 'needs_attention', reason: 'x' }, null] as const) {
      const { api, calls } = fakeApi({ readiness });
      const outcome = await scheduleAndDraft(api, target, {}, newId);
      expect(outcome).toMatchObject({ stage: 'draft_needs_attention', contentId: 'SLOT-1' });
      expect(calls.promote).toHaveLength(1);
      expect(calls.create).toHaveLength(0);
    }
  });

  it('does not create a second draft when one is already linked', async () => {
    const { api, calls } = fakeApi({ readiness: { kind: 'already_linked' } });
    expect(await scheduleAndDraft(api, target, {}, newId)).toEqual({ stage: 'done', contentId: 'SLOT-1', draft: 'already_linked' });
    expect(calls.create).toHaveLength(0);
  });

  it('a lost answer to the slot write keeps its operation id, so pressing again cannot fill two slots', async () => {
    const seen: string[] = [];
    const { api } = fakeApi({ promote: async (input) => { seen.push(input.operationId); return seen.length === 1 ? { ok: false, code: 'PROVIDER_UNAVAILABLE' } : { ok: true, replayed: true, contentId: 'SLOT-1' }; } });
    const ops: Operations = {};
    expect(await scheduleAndDraft(api, target, ops, newId)).toMatchObject({ stage: 'slot_failed', code: 'PROVIDER_UNAVAILABLE' });
    expect(await scheduleAndDraft(api, target, ops, newId)).toMatchObject({ stage: 'done' });
    expect(seen[1]).toBe(seen[0]);
  });
});
