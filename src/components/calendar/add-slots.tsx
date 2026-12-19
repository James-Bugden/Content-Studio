'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { dayLabel, previewLine, promptLine, type SlotPlan } from '@/domain/slot-pattern';
import { newOperationId, postJson } from '@/lib/client/api';
import { buttonClass } from '../button-styles';
import { InlineResult } from '../inline-result';

/**
 * "Add slots" (CS-102). One action: show what will be created, one confirm. The
 * idempotency key is made once per opened preview, so a double click or a retry
 * after a lost response is the same request and creates nothing twice.
 */
type Result =
  | { ok: true; created: number; from: string; to: string; replayed: boolean }
  | { ok: false; code: string; message?: string };

export function AddSlots({ plan, variant = 'action' }: { plan: SlotPlan; variant?: 'action' | 'prompt' }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [opId, setOpId] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  // The prompt variant is one line that only shows while slots are running out
  // (or while its own preview or result is on screen).
  if (variant === 'prompt' && !plan.low && !open && !result) return null;
  const begin = () => { setOpId(newOperationId('slots')); setResult(null); setOpen(true); };

  async function confirm() {
    setBusy(true);
    const res = await postJson<Result>('/api/schedule/slots', { operationId: opId, from: plan.from, to: plan.to });
    setBusy(false);
    setResult(res.body as Result);
    if (res.body && (res.body as Result).ok) { setOpen(false); router.refresh(); }
  }

  return (
    <section aria-label="Add slots" data-add-slots={variant} className="flex flex-col gap-2">
      {!open && !(result && result.ok) ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {plan.low ? <p data-slots-prompt>{promptLine(plan)}</p> : null}
          <button type="button" className={buttonClass('secondary', variant === 'prompt' ? 'sm' : 'md')} onClick={begin}>Add slots</button>
        </div>
      ) : null}
      {open ? (
        <div className="flex flex-col gap-3 rounded-lg border border-line bg-card p-4" role="group" aria-label="Add slots preview">
          <p className="text-sm" data-slots-preview>
            {plan.count > 0 ? previewLine(plan) : `No new slots are needed up to ${dayLabel(plan.to)}.`}
          </p>
          <div className="flex flex-wrap gap-3">
            <button type="button" className={buttonClass('primary')} disabled={busy || plan.count === 0} onClick={confirm}>
              {busy ? 'Adding…' : 'Add these slots'}
            </button>
            <button type="button" className={buttonClass('secondary')} disabled={busy} onClick={() => { setOpen(false); setResult(null); }}>Cancel</button>
          </div>
        </div>
      ) : null}
      {result ? (
        result.ok ? (
          <InlineResult tone="success">
            {result.created === 0
              ? 'Nothing new to add. Those slots already exist.'
              : `Added ${result.created} ${result.created === 1 ? 'slot' : 'slots'}, from ${dayLabel(result.from)} to ${dayLabel(result.to)}.`}
          </InlineResult>
        ) : (
          <InlineResult tone="error">{result.message ?? 'No slots were added.'} Nothing was changed.</InlineResult>
        )
      ) : null}
    </section>
  );
}
