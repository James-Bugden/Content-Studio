import type { TypefullyDetailView } from '@/domain/typefully-view';
import { reasonText, type Failure } from '@/components/typefully/reason-text';

/**
 * The "write the slot, then create the planned Typefully draft" button (CS-100).
 *
 * This is two existing guarded calls pressed in sequence, nothing more:
 *   1. POST /api/schedule/promote            (slot write, its own operation id)
 *   2. POST /api/schedule/<slot>/typefully/create  (planned draft, its own operation id)
 * If the second one fails the first stays done, and a retry runs only the second
 * with the same operation id, so a lost response can never make two drafts. The
 * app still never schedules or publishes in Typefully.
 */
export type PromoteInput = { operationId: string; libraryId: string; contentId: string; expectedLibraryRevision: string; expectedScheduleRevision: string };
export type PromoteResult = { ok: true; replayed: boolean; contentId: string } | { ok: false; code: string; message?: string; problems?: string[] };
export type CreateInput = { contentId: string; operationId: string; expectedRevision: string };
export type CreateResult = { ok: true; replayed: boolean } | Failure;
/** What the Typefully panel of the slot says about creating a draft right now. */
export type DraftReadiness =
  | { kind: 'can_create'; revision: string; platform: Parameters<typeof reasonText>[1] }
  /** Something needs the existing Typefully panel (a match to link, a Chinese version to approve, Typefully down). */
  | { kind: 'needs_attention'; reason: string }
  | { kind: 'already_linked' };

export type ScheduleAndDraftApi = {
  promote: (input: PromoteInput) => Promise<PromoteResult>;
  readDraftState: (contentId: string) => Promise<DraftReadiness | null>;
  createDraft: (input: CreateInput) => Promise<CreateResult>;
};

/** Operation ids kept by the caller for as long as the intent lasts, so a retry is the same operation. */
export type Operations = { promote?: string; /** The slot and revisions the promote id was made for; a different target is a different operation. */ promoteKey?: string; create?: string };

/** Failures where the first attempt may already have reached the server, so a retry must be the same operation. */
const SAME_OPERATION = new Set(['PROVIDER_UNAVAILABLE', 'PARTIAL_FAILURE', 'RATE_LIMITED', 'UNKNOWN']);

export type Target = Omit<PromoteInput, 'operationId'>;

export type Outcome =
  | { stage: 'done'; contentId: string; draft: 'created' | 'replayed' | 'already_linked' }
  /** Slot written. The draft needs the existing Typefully panel (no write was attempted). */
  | { stage: 'draft_needs_attention'; contentId: string; reason: string }
  | { stage: 'slot_failed'; code: string; message: string }
  /** Slot written; the draft call failed. The first step stays done; retry runs the second only. */
  | { stage: 'draft_failed'; contentId: string; message: string; code: string };

export function slotFailureMessage(r: Extract<PromoteResult, { ok: false }>): string {
  if (r.code === 'PROVIDER_UNAVAILABLE') return 'No clear answer, so the slot may or may not be written. Press the button again: it is the same request and cannot fill two slots.';
  if (r.code === 'STALE_READ') return 'This post or the schedule changed. Nothing was written. The latest version is loaded; check it and press the button again.';
  // A slot whose time has passed keeps the catalogue's safety message and says what to do next.
  const elapsed = r.code === 'VALIDATION_FAILED' && r.problems?.length === 1 && r.problems[0] === 'This slot cannot be used.';
  let text = r.problems?.join(' ') || r.message || 'Not scheduled. Nothing was written.';
  if (elapsed && r.message) text += ` ${r.message}`;
  if (elapsed) text += ' Choose another slot.';
  return text;
}

export async function scheduleAndDraft(
  api: ScheduleAndDraftApi,
  target: Target | null,
  ops: Operations,
  newId: (kind: 'promote' | 'tfc') => string,
  /** Set when the slot is already written (a retry of the second step only). */
  slotDone: { contentId: string } | null = null,
): Promise<Outcome> {
  let contentId: string;
  if (slotDone) contentId = slotDone.contentId;
  else {
    if (!target) throw new Error('A slot target is needed to write the slot.');
    // The same slot against the same revisions is the same operation, so a retry after a lost answer or a
    // refused press cannot fill two slots. Changed revisions or another slot start a new operation.
    const key = JSON.stringify([target.libraryId, target.contentId, target.expectedLibraryRevision, target.expectedScheduleRevision]);
    if (ops.promoteKey !== key || !ops.promote) { ops.promote = newId('promote'); ops.promoteKey = key; }
    const slot = await api.promote({ ...target, operationId: ops.promote });
    if (!slot.ok) return { stage: 'slot_failed', code: slot.code, message: slotFailureMessage(slot) };
    contentId = slot.contentId;
    delete ops.promote; delete ops.promoteKey;
  }
  const readiness = await api.readDraftState(contentId);
  if (!readiness) return { stage: 'draft_needs_attention', contentId, reason: 'Typefully could not be checked.' };
  if (readiness.kind === 'already_linked') return { stage: 'done', contentId, draft: 'already_linked' };
  if (readiness.kind === 'needs_attention') return { stage: 'draft_needs_attention', contentId, reason: readiness.reason };
  const operationId = (ops.create ??= newId('tfc'));
  const made = await api.createDraft({ contentId, operationId, expectedRevision: readiness.revision });
  if (made.ok) { delete ops.create; return { stage: 'done', contentId, draft: made.replayed ? 'replayed' : 'created' }; }
  // A blocked gate, a conflict or several matching drafts are not "try again": the existing Typefully panel
  // shows the reason and the action (approve the Chinese version, link a draft). The slot stays done.
  if (made.code === 'GATE_BLOCKED' || made.code === 'CONFLICT' || made.code === 'AMBIGUOUS_MATCH') {
    delete ops.create;
    return { stage: 'draft_needs_attention', contentId, reason: reasonText(made, readiness.platform) };
  }
  // Keep the id only where the same attempt may already have reached Typefully.
  if (!SAME_OPERATION.has(String(made.code))) delete ops.create;
  return { stage: 'draft_failed', contentId, code: String(made.code), message: reasonText(made, readiness.platform) };
}

/** Reads a slot panel's Typefully view into the one question this button asks. */
export function readinessFrom(view: TypefullyDetailView): DraftReadiness {
  const { panel, row } = view;
  if (panel.kind === 'linked') return { kind: 'already_linked' };
  if (panel.kind === 'no_match') {
    if (!panel.searched) return { kind: 'needs_attention', reason: 'This slot has no readable date or time, so a draft cannot be planned.' };
    if (row.zh && row.zh.state !== 'approved') return { kind: 'needs_attention', reason: 'The Chinese Threads version has to be approved first.' };
    return { kind: 'can_create', revision: row.revision, platform: row.platform };
  }
  if (panel.kind === 'single_match' || panel.kind === 'ambiguous') return { kind: 'needs_attention', reason: 'Typefully already has a draft that could match this slot. Choose which one to link.' };
  return { kind: 'needs_attention', reason: 'Typefully could not be checked.' };
}
