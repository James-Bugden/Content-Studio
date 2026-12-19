'use client';

import Link from 'next/link';
import type { FlowState } from './schedule-flow';
import { buttonClass } from '../button-styles';
import { InlineResult } from '../inline-result';
import { slotLabel as formatSlot } from '@/domain/slot-label';

/**
 * The after-approve Next bar, free slots and "What happens next" (CS-100, screen 3).
 * The one primary button states both effects. Nothing is written without that press, and
 * the app never schedules or publishes in Typefully.
 */
export function ScheduleBar({ platform, slotLabel, hasSlots, preview, previewProblem, dirty, flow, onPress, onRetry }: {
  platform: string;
  /** The selected slot, "Mon 22 Dec · 09:00". Null when there is none. */
  slotLabel: string | null;
  hasSlots: boolean;
  /** The selected slot has a usable preview (revisions to write against). */
  preview: boolean;
  previewProblem: string | null;
  dirty: boolean;
  flow: FlowState;
  onPress: () => void;
  onRetry: () => void;
}) {
  if (flow.phase === 'done' || flow.phase === 'draft_attention') return null;
  if (flow.phase === 'draft_failed') {
    return (
      <div className="mt-3 flex flex-col gap-2 min-[1280px]:mt-0 min-[1280px]:min-w-0 min-[1280px]:flex-1" data-schedule-bar="draft_failed">
        <p className="text-sm"><strong>The slot is saved.</strong> The Typefully draft was not created yet.</p>
        <InlineResult tone="warning">{flow.message}</InlineResult>
        <div><button type="button" className={buttonClass('primary')} onClick={onRetry}>Retry the Typefully draft</button></div>
      </div>
    );
  }
  if (!hasSlots) {
    return (
      <div className="mt-3 flex flex-col gap-2 min-[1280px]:mt-0 min-[1280px]:min-w-0 min-[1280px]:flex-1" data-schedule-bar="no_slot">
        <p className="text-sm"><strong>Approved.</strong> There is no free {platform} slot to use.</p>
        <p className="text-sm"><Link href="/schedule" className="inline-flex min-h-11 items-center font-semibold underline">Open the Calendar</Link> <span className="text-ink-soft">to see the schedule. New slots are created there.</span></p>
      </div>
    );
  }
  const working = flow.phase === 'working';
  return (
    <div className="mt-3 flex flex-col gap-2 min-[1280px]:mt-0 min-[1280px]:min-w-0 min-[1280px]:flex-1" data-schedule-bar="ready">
      <p className="text-sm" data-testid="next-slot">
        <strong>Approved.</strong> The next free {platform} slot is <strong>{slotLabel ?? '…'}</strong>
      </p>
      {!preview && !working ? (previewProblem ? <InlineResult tone="warning">{previewProblem}</InlineResult> : <p className="text-sm text-ink-soft" role="status">Loading the preview…</p>) : (
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          data-shortcut="schedule-and-draft"
          className={buttonClass('primary')}
          disabled={working || !preview || dirty || !slotLabel}
          aria-busy={working}
          onClick={onPress}
        >
          {working ? (flow.step === 'draft' ? 'Creating the Typefully draft…' : 'Saving the slot…') : `Save slot ${slotLabel ?? ''} and create the Typefully draft`}
        </button>
        <span className="text-xs text-ink-soft">One press does both. Nothing is scheduled or published in Typefully.</span>
      </div>)}
      {dirty ? <p className="text-sm text-ink-soft">Save the draft first. The slot and the Typefully draft use the saved copy.</p> : null}
      {flow.phase === 'slot_failed' ? <InlineResult tone={flow.stale ? 'warning' : 'error'}>{flow.message}</InlineResult> : null}
    </div>
  );
}

export function FreeSlots({ platform, slots, selected, onPick, disabled }: {
  platform: string;
  slots: { contentId: string; isoDate: string; time: string }[];
  selected: string | null;
  onPick: (contentId: string) => void;
  disabled: boolean;
}) {
  return (
    <section aria-labelledby="slots-h" className="rounded-lg border border-line bg-card p-3">
      <h3 id="slots-h" className="font-semibold">Free {platform} slots</h3>
      {slots.length === 0 ? (
        <p className="mt-1 text-sm text-ink-soft">No free {platform} slots in the next three weeks. <Link href="/schedule" className="underline">Open the Calendar</Link>.</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-2">
          {slots.map((o, i) => (
            <li key={o.contentId} className="flex items-center gap-1.5">
              <button type="button" aria-pressed={selected === o.contentId} disabled={disabled} className={buttonClass(selected === o.contentId ? 'primary' : 'secondary')} onClick={() => onPick(o.contentId)}>
                {formatSlot(o.isoDate, o.time)}
              </button>
              {i === 0 ? <span className="text-xs text-ink-soft">first free</span> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function WhatHappensNext() {
  return (
    <section aria-labelledby="next-h" className="rounded-lg border border-line bg-card p-3">
      <h3 id="next-h" className="font-semibold">What happens next</h3>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
        <li>The post is saved into the slot you chose.</li>
        <li>A planned draft is created in Typefully with this copy. A planned draft does not publish.</li>
        <li>You schedule it in Typefully yourself. This app never schedules or publishes there.</li>
        <li>Once it is published, track it on the <Link href="/schedule" className="underline">Calendar</Link>.</li>
      </ol>
    </section>
  );
}
