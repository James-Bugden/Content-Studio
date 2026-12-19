'use client';

import { useCallback, useRef, useState } from 'react';
import { newOperationId, postJson } from '@/lib/client/api';
import type { SlotPanelData } from '@/domain/board';
import type { TypefullyDetailView } from '@/domain/typefully-view';
import {
  readinessFrom, scheduleAndDraft, type CreateResult, type DraftReadiness, type Operations, type Outcome, type PromoteResult, type ScheduleAndDraftApi, type Target,
} from '@/lib/client/schedule-and-draft';

/** The browser side of the two existing guarded calls. Nothing here writes anywhere else. */
export const browserApi: ScheduleAndDraftApi = {
  async promote(input) {
    const res = await postJson<PromoteResult>('/api/schedule/promote', {
      operationId: input.operationId, libraryId: input.libraryId, contentId: input.contentId,
      expectedLibraryRevision: input.expectedLibraryRevision, expectedScheduleRevision: input.expectedScheduleRevision,
    });
    return res.body as PromoteResult;
  },
  async readDraftState(contentId): Promise<DraftReadiness | null> {
    const res = await fetch(`/api/panel/slot/${encodeURIComponent(contentId)}`, { credentials: 'same-origin' }).catch(() => null);
    const body = await res?.json().catch(() => null) as { ok: boolean; data?: SlotPanelData } | null;
    const view: TypefullyDetailView | null | undefined = body?.ok ? body.data?.typefully : null;
    return view ? readinessFrom(view) : null;
  },
  async createDraft(input) {
    const res = await postJson<CreateResult>(`/api/schedule/${encodeURIComponent(input.contentId)}/typefully/create`, {
      operationId: input.operationId, expectedRevision: input.expectedRevision, timing: 'plan',
    });
    return res.body as CreateResult;
  },
};

export type FlowState =
  | { phase: 'idle' }
  | { phase: 'working'; step: 'slot' | 'draft' }
  /** The slot is written and the draft call failed: the bar offers a retry of the draft only. */
  | { phase: 'draft_failed'; contentId: string; message: string }
  /** Slot written; the draft needs the existing Typefully panel. */
  | { phase: 'draft_attention'; contentId: string; reason: string }
  | { phase: 'slot_failed'; message: string; stale: boolean; /** The target the refusal was for; a changed target clears it. */ key: string }
  | { phase: 'done'; contentId: string; draft: 'created' | 'replayed' | 'already_linked' };

/**
 * Owns the combined "write the slot, then create the planned draft" press. One ref
 * lock stops a double press; operation ids live across retries (see schedule-and-draft).
 */
export function useScheduleFlow(opts: { target: Target | null; slotLabel: string; onSlotWritten: (contentId: string) => void; api?: ScheduleAndDraftApi }) {
  const [rawState, setState] = useState<FlowState>({ phase: 'idle' });
  const ops = useRef<Operations>({});
  const lock = useRef(false);
  const written = useRef<{ contentId: string } | null>(null);
  const { target, onSlotWritten, api = browserApi } = opts;
  const targetKey = target ? JSON.stringify([target.contentId, target.expectedLibraryRevision, target.expectedScheduleRevision]) : '';
  // A refusal is about one slot against one pair of revisions; once those change it no longer applies.
  const state: FlowState = rawState.phase === 'slot_failed' && rawState.key !== targetKey ? { phase: 'idle' } : rawState;

  const press = useCallback(async () => {
    if (lock.current) return;
    const slotDone = written.current;
    if (!slotDone && !target) return;
    lock.current = true;
    setState({ phase: 'working', step: slotDone ? 'draft' : 'slot' });
    try {
      const outcome: Outcome = await scheduleAndDraft(api, target, ops.current, newOperationId, slotDone);
      if (outcome.stage !== 'slot_failed' && !written.current) { written.current = { contentId: outcome.contentId }; onSlotWritten(outcome.contentId); }
      if (outcome.stage === 'slot_failed') setState({ phase: 'slot_failed', message: outcome.message, stale: outcome.code === 'STALE_READ', key: targetKey });
      else if (outcome.stage === 'draft_failed') setState({ phase: 'draft_failed', contentId: outcome.contentId, message: outcome.message });
      else if (outcome.stage === 'draft_needs_attention') setState({ phase: 'draft_attention', contentId: outcome.contentId, reason: outcome.reason });
      else { written.current = null; setState({ phase: 'done', contentId: outcome.contentId, draft: outcome.draft }); }
    } finally {
      lock.current = false;
    }
  }, [target, targetKey, onSlotWritten, api]);

  const reset = useCallback(() => { setState({ phase: 'idle' }); }, []);
  return { state, press, reset, slotLabel: opts.slotLabel };
}
