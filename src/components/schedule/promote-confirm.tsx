'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Gate } from '@/domain/gates';
import { newOperationId, postJson } from '@/lib/client/api';
import { buttonClass } from '../button-styles';
import { GateChip } from '../status';
import { InlineResult } from '../inline-result';
import { ScheduledTypefully } from './scheduled-typefully';

/**
 * Explicit promotion confirmation (CS-014). The operation id is created once per
 * preview, so a double click or a retry after a lost response is the same
 * operation and cannot fill two slots.
 */
type Result = { ok: true; replayed: boolean; contentId: string } | { ok: false; code: string; message?: string; problems?: string[]; blockers?: Gate[] };

export type ScheduledInfo = { contentId: string; slotLabel: string; platform?: string; replayed: boolean };

/** The done message and the Typefully step that follows a successful slot write. */
export function ScheduledDone({ info }: { info: ScheduledInfo }) {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-3" data-testid="scheduled-done">
      <InlineResult tone="success">
        Scheduled for {info.slotLabel.replace(' \u00b7 ', ', ')}
        {info.platform ? ` (${info.platform})` : ''}
        {info.replayed ? ' (it was already there)' : ''}.{' '}
        <button type="button" className="underline" onClick={() => router.push('/schedule')}>
          Open the schedule
        </button>
      </InlineResult>
      <ScheduledTypefully contentId={info.contentId} />
    </div>
  );
}

export function PromoteConfirm(props: { libraryId: string; contentId: string; slotLabel: string; /** Shown in the result line, e.g. LinkedIn. */ platform?: string; libraryRevision: string; scheduleRevision: string; /** The slot was written; the host refreshes its own state and may take over the done message. */ onScheduled?: (info: ScheduledInfo) => void }) {
  const [opId] = useState(() => newOperationId('promote'));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function confirm() {
    setBusy(true);
    const res = await postJson<Result>('/api/schedule/promote', {
      operationId: opId,
      libraryId: props.libraryId,
      contentId: props.contentId,
      expectedLibraryRevision: props.libraryRevision,
      expectedScheduleRevision: props.scheduleRevision,
    });
    setBusy(false);
    const body = res.body as Result;
    setResult(body);
    if (body.ok) props.onScheduled?.({ contentId: body.contentId, slotLabel: props.slotLabel, platform: props.platform, replayed: body.replayed });
  }

  if (result?.ok) return <ScheduledDone info={{ contentId: result.contentId, slotLabel: props.slotLabel, platform: props.platform, replayed: result.replayed }} />;
  const elapsedSlot = result && !result.ok && result.code === 'VALIDATION_FAILED'
    && result.problems?.length === 1 && result.problems[0] === 'This slot cannot be used.';
  return (
    <div className="flex flex-col gap-3">
      {result && !result.ok ? (
        <InlineResult tone={result.code === 'STALE_READ' ? 'warning' : 'error'}>
          {result.problems?.join(' ') || result.message || 'Not scheduled. Nothing was written.'}
          {elapsedSlot && result.message ? ` ${result.message}` : ''}
          {elapsedSlot ? ' Choose another slot.' : ''}
          {result.code === 'STALE_READ' ? ' Reload this page to see the new preview.' : ''}
        </InlineResult>
      ) : null}
      {result && !result.ok && result.blockers?.length ? (
        <ul className="flex flex-col gap-1.5">
          {result.blockers.map((g, i) => (
            <li key={`${g.code}-${i}`}>
              <GateChip gate={g} />
            </li>
          ))}
        </ul>
      ) : null}
      <div>
        <button type="button" className={buttonClass('primary')} disabled={busy} onClick={() => void confirm()}>
          {busy ? 'Scheduling…' : `Schedule for ${props.slotLabel}`}
        </button>
      </div>
    </div>
  );
}
