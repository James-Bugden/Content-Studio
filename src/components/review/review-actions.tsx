'use client';

import { useRef, useState } from 'react';
import { approvalBlockers } from '@/domain/approval';
import type { Gate } from '@/domain/gates';
import { newOperationId, postJson } from '@/lib/client/api';
import type { ReviewCard } from '@/domain/views';
import { buttonClass } from '../button-styles';
import { InlineResult } from '../inline-result';
import { ApprovalHelp } from './approval-help';

/**
 * Approve / request changes next to the editor (CS-049). The editor page used to
 * say "Review and approve" with no way to do it there; this uses the same guarded
 * transition API as the post panel and review cards, with the editor's current
 * Sheet revision, so a post that changed underneath is refused rather than
 * overwritten. Approval waits for unsaved edits to be saved first, because the
 * approval stamp covers the saved copy, not the text in the box.
 */
type Action = 'approve' | 'approve_and_queue' | 'request_changes';
type Outcome = { ok: true; card: ReviewCard } | { ok: false; code: string; message?: string; blockers?: Gate[] };

const DONE: Record<Action, string> = {
  approve: 'Approved.',
  approve_and_queue: 'Approved and queued for scheduling.',
  request_changes: 'Changes requested.',
};

export type SaveFirst = () => Promise<{ ok: true; revision: string } | { ok: false; message: string }>;

export function ReviewActions({ libraryId, reviewStatus, blockers, sheetRevision, dirty, onDone, imageHref, onShowQa, variant = 'section', saveFirst, getDirty, extra }: {
  /** Another action that belongs in the same row (the panel's Skip). */
  extra?: React.ReactNode;
  /** `band` is the row of buttons at the top of the panel; `section` is the boxed Review block. */
  variant?: 'section' | 'band';
  /** Saves unsaved edits through the editor's own guarded save and returns the new revision. Approve calls it first. */
  saveFirst?: SaveFirst;
  /** Read at click time, so an edit typed a moment ago is never missed. */
  getDirty?: () => boolean;
  imageHref?: string;
  onShowQa?: () => void;
  libraryId: string;
  reviewStatus: string;
  blockers: readonly Gate[];
  /** The revision the editor last loaded or saved; the server refuses a stale one. */
  sheetRevision: string;
  dirty: boolean;
  /** Called after any successful transition so the caller can reload its model. */
  onDone: (card: ReviewCard, message: string) => void;
}) {
  const [busy, setBusy] = useState<Action | null>(null);
  const lock = useRef(false);
  const [result, setResult] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const blocking = approvalBlockers(blockers);
  const approved = reviewStatus === 'Approved';

  async function run(action: Action) {
    // A ref, not state: two quick clicks must never send two approvals.
    if (lock.current) return;
    lock.current = true;
    setBusy(action);
    setResult(null);
    try {
      await go(action);
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  async function go(action: Action) {
    let expectedRevision = sheetRevision;
    if (action !== 'request_changes') {
      const unsaved = getDirty ? getDirty() : dirty;
      if (unsaved && saveFirst) {
        // Approve never writes around the guarded save: same revision and conflict checks, same conflict state.
        const saved = await saveFirst();
        if (!saved.ok) { setResult({ tone: 'warning', text: saved.message }); return; }
        expectedRevision = saved.revision;
      } else if (unsaved) {
        setResult({ tone: 'warning', text: 'Save or undo your changes first, then approve.' });
        return;
      }
    }
    const res = await postJson<Outcome>('/api/review/transition', { operationId: newOperationId('review'), libraryId, expectedRevision, action });
    const body = res.body as Outcome;
    if (body.ok) {
      setResult({ tone: 'success', text: DONE[action] });
      onDone(body.card, DONE[action]);
      return;
    }
    const why = body.blockers?.map((b) => b.message).join(' ');
    setResult({
      tone: body.code === 'STALE_READ' ? 'warning' : 'error',
      text: body.code === 'STALE_READ' ? 'This post changed. Reload it, check the latest version and try again.' : why || body.message || 'Not done. Nothing was written.',
    });
  }

  const noEditsBlock = busy !== null || blocking.length > 0;
  const buttons = (
    <div className="flex flex-wrap items-center gap-2">
      {!approved ? <>
        <button type="button" data-shortcut="approve-and-queue" aria-keyshortcuts="Control+Shift+Enter Meta+Shift+Enter" title="Approve and queue (Ctrl or Cmd + Shift + Enter)" className={buttonClass('approve')} disabled={noEditsBlock} onClick={() => void run('approve_and_queue')}>
          {busy === 'approve_and_queue' ? 'Approving…' : 'Approve and queue'}
        </button>
        {variant === 'band' ? <span className="hidden text-xs text-ink-soft min-[1280px]:inline" data-testid="approve-shortcut-hint"><kbd className="rounded border border-line bg-paper px-1 font-sans">Ctrl</kbd> + <kbd className="rounded border border-line bg-paper px-1 font-sans">Shift</kbd> + <kbd className="rounded border border-line bg-paper px-1 font-sans">Enter</kbd></span> : null}
        <button type="button" className={buttonClass('secondary')} disabled={noEditsBlock} onClick={() => void run('approve')}>
          {busy === 'approve' ? 'Approving…' : 'Approve only'}
        </button>
      </> : null}
      <button type="button" className={buttonClass('secondary')} disabled={busy !== null} onClick={() => void run('request_changes')}>
        {busy === 'request_changes' ? 'Saving…' : 'Request changes'}
      </button>
      {extra}
    </div>
  );
  const help = !approved ? <ApprovalHelp libraryId={libraryId} dirty={false} blockers={blocking} imageHref={imageHref} onShowQa={onShowQa} /> : null;
  const outcome = result ? <InlineResult tone={result.tone}>{result.text}</InlineResult> : null;
  if (variant === 'band') {
    return <div className="mt-3 flex flex-col gap-2 min-[1280px]:mt-0" data-review-actions="band">{buttons}{help}{outcome}</div>;
  }
  return (
    <section aria-labelledby={`review-actions-${libraryId}`} className="flex flex-col gap-2 rounded-lg border border-line bg-card p-3">
      <h2 id={`review-actions-${libraryId}`} className="text-sm font-semibold">
        Review
      </h2>
      {approved ? (
        <p className="text-sm">
          <span aria-hidden="true" className="font-semibold text-green">✓ </span>Approved.
        </p>
      ) : null}
      {buttons}
      {help}
      {outcome}
    </section>
  );
}
