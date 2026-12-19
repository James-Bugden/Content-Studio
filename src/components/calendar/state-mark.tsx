import { SLOT_STATES, SLOT_STATE_META, slotNote, slotState, type SlotState } from '@/domain/calendar';
import type { SlotSummary } from '@/domain/board';

/**
 * The four slot states (CS-101). Every mark is a glyph plus the state's words, so colour is
 * never the only signal. Tone only reinforces: published and scheduled are green, in slot is
 * amber, empty is plain.
 */
const TONE: Record<SlotState, string> = {
  empty: 'text-ink-soft',
  in_slot: 'text-attention',
  scheduled: 'text-green',
  published: 'text-green',
};

/**
 * The mark alone, for tight places such as Month. Drawn as a shape so it renders the same on
 * every machine: dashed ring (empty), ring with a dot (in slot), half-filled disc (scheduled),
 * solid disc with a tick (published). Hidden from assistive tech; the label carries the words.
 */
export function StateGlyph({ state }: { state: SlotState }) {
  return (
    <svg aria-hidden="true" focusable="false" data-state-mark={state} viewBox="0 0 16 16" className={`size-4 shrink-0 ${TONE[state]}`}>
      {state === 'empty' ? <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.5 2" /> : null}
      {state === 'in_slot' ? (
        <>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="8" cy="8" r="2" fill="currentColor" />
        </>
      ) : null}
      {state === 'scheduled' ? (
        <>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor" />
        </>
      ) : null}
      {state === 'published' ? (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path d="M4.8 8.2l2.2 2.2 4.2-4.4" fill="none" stroke="var(--color-card, #fff)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : null}
    </svg>
  );
}

/** Mark plus words, wrapping so a long label never truncates on a phone. */
export function StateLabel({ state }: { state: SlotState }) {
  return (
    <span data-state-label={state} className="inline-flex max-w-full items-start gap-1 text-xs font-semibold">
      <StateGlyph state={state} />
      <span className="min-w-0 break-words">{SLOT_STATE_META[state].label}</span>
    </span>
  );
}

/** Secondary line for a condition that is not one of the four states. */
export function StateNote({ slot }: { slot: SlotSummary }) {
  const note = slotNote(slot);
  const bad = slot.statusLabel === 'Error' || slot.statusLabel === 'Unrecognised';
  return note ? <span data-state-note className={`block break-words text-xs ${bad ? 'font-semibold text-block' : 'text-ink-soft'}`}>{bad ? <span aria-hidden="true">● </span> : null}{note}</span> : null;
}

/** The one legend above every calendar view. */
export function StateLegend({ className = '' }: { className?: string }) {
  return (
    <ul data-testid="status-legend" aria-label="What the marks mean" className={`flex flex-wrap gap-x-4 gap-y-1 ${className}`}>
      {SLOT_STATES.map((s) => (
        <li key={s}>
          <StateLabel state={s} />
        </li>
      ))}
    </ul>
  );
}

export { slotState };
