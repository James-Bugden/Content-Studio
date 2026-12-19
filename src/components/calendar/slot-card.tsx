import type { SlotSummary } from '@/domain/board';
import { slotNote, slotState } from '@/domain/calendar';
import { OpenPanelLink } from '../panel/open-panel-link';
import { PillarTag } from '../pillar-tag';
import { PostThumb } from '../panel/post-thumb';
import { ListPlatform } from '../list-meta';
import { StateLabel, StateNote } from './state-mark';

/**
 * One schedule slot as a card (CS-101). The whole card is one link that opens the slot
 * panel (`?slot=<Content ID>`); the Content ID itself stays out of the visible text and
 * lives in `data-content-id`. State is one of four marks plus words (state-mark.tsx);
 * anything else shows as a note or an action line, never as a fifth state.
 */
export function hasStep(slot: SlotSummary): boolean {
  return slot.step.kind !== 'done' && slot.step.kind !== 'wait';
}

export function StatusLine({ slot }: { slot: SlotSummary }) {
  return (
    <>
      <StateLabel state={slotState(slot)} />
      <StateNote slot={slot} />
    </>
  );
}

function StepLine({ slot }: { slot: SlotSummary }) {
  if (!hasStep(slot) || slot.empty) return null;
  const urgent = slot.step.urgency === 'now';
  return (
    <span className={`mt-1 inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold ${urgent ? 'border border-block bg-block-soft text-block' : 'border border-attention-line bg-attention-soft text-attention'}`}>
      <span aria-hidden="true">→</span>{' '}
      <span className="truncate">{slot.step.action}</span>
    </span>
  );
}

function cardFrame(slot: SlotSummary, past: boolean): string {
  const urgent = slot.step.urgency === 'now' && hasStep(slot);
  if (slot.empty) return `border border-dashed border-line ${past ? 'bg-paper' : 'bg-card'}`;
  if (urgent) return 'border-2 border-block bg-card';
  return `border border-line ${past ? 'bg-paper' : 'bg-card'}`;
}

/** Compact card for a week grid cell. */
export function WeekSlotCard({ slot, past }: { slot: SlotSummary; past: boolean }) {
  return (
    <div data-content-id={slot.contentId} data-slot-state={slotState(slot)}>
      <OpenPanelLink target={{ slot: slot.contentId }} className={`block min-h-11 rounded-md p-2 text-left text-xs hover:border-ink ${cardFrame(slot, past)}`}>
        {slot.empty ? (
          <EmptyBody slot={slot} />
        ) : (
          <>
            <span className="flex min-w-0 flex-wrap items-center gap-1 text-[11px] text-ink-soft">
              <ListPlatform platform={slot.platform} compact /> <span className="tabular-nums">{slot.time}</span>
              {slot.expectedPillar ? <PillarTag value={slot.expectedPillar} /> : null}
            </span>
            <span className="mt-0.5 flex items-start gap-1.5">
              <span className="min-w-0 flex-1">
                <span className="line-clamp-3 break-words font-semibold text-ink">{slot.hook || 'No hook yet'}</span>
              </span>
              <PostThumbSmall slot={slot} />
            </span>
            <span className="mt-1 flex flex-col gap-0.5"><StatusLine slot={slot} /></span>
            <StepLine slot={slot} />
          </>
        )}
      </OpenPanelLink>
    </div>
  );
}

function PostThumbSmall({ slot }: { slot: SlotSummary }) {
  return (
    <span className="block w-8 shrink-0 [&_figure>div]:size-8">
      <PostThumb thumb={slot.thumb} size="sm" showLabel={false} imageOnly />
    </span>
  );
}

function EmptyBody({ slot }: { slot: SlotSummary }) {
  const note = slotNote(slot);
  const missed = note === 'Missed';
  return (
    <span className={`flex flex-col gap-0.5 ${missed ? 'text-block' : 'text-ink-soft'}`}>
      <span className="flex flex-wrap items-center gap-x-1">
        <span className="tabular-nums">{slot.time}</span>
        {slot.expectedPillar ? <PillarTag value={slot.expectedPillar} /> : null}
      </span>
      <StateLabel state="empty" />
      {note ? <span data-state-note>{missed ? <span aria-hidden="true">× </span> : null}{note}</span> : null}
      {slot.step.kind === 'fill_slot' ? <span className="font-semibold text-primary underline">Fill</span> : null}
    </span>
  );
}

/** Full-width card for the list view. */
export function ListSlotCard({ slot, past }: { slot: SlotSummary; past: boolean }) {
  return (
    <div data-content-id={slot.contentId} data-slot-state={slotState(slot)}>
      <OpenPanelLink
        target={{ slot: slot.contentId }}
        className={`flex min-h-11 items-start gap-3 rounded-md p-3 text-left text-sm hover:border-ink ${cardFrame(slot, past)}`}
      >
        {slot.empty ? null : <PostThumb thumb={slot.thumb} size="sm" showLabel={false} imageOnly />}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-xs text-ink-soft">
            <ListPlatform platform={slot.platform} /> · <span className="tabular-nums">{slot.time}</span>
          </span>
          {slot.expectedPillar ? <span className="mt-1 block"><PillarTag value={slot.expectedPillar} /></span> : null}
          {slot.empty ? (
            <span className="mt-1 flex flex-wrap items-center justify-between gap-2">
              <span className="flex flex-col gap-0.5"><StatusLine slot={slot} /></span>
              {slot.step.kind === 'fill_slot' ? <span className="font-semibold text-primary underline">Fill</span> : null}
            </span>
          ) : (
            <>
              <span className="mt-1.5 line-clamp-2 break-words font-semibold">{slot.hook || 'No hook yet'}</span>
              <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="flex flex-col gap-0.5"><StatusLine slot={slot} /></span>
                <StepLine slot={slot} />
              </span>
            </>
          )}
        </span>
      </OpenPanelLink>
    </div>
  );
}
