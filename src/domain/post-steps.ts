import type { TypefullyStatus } from './enums';

/**
 * The five steps a post walks after review (CS-100, screen 3): Approved, Slot,
 * Typefully draft, Scheduled in Typefully, Published. The line is computed from
 * real state only, never from what the owner just clicked, so a refresh always
 * shows the same answer.
 */
export const POST_STEP_KEYS = ['approved', 'slot', 'draft', 'scheduled', 'published'] as const;
export type PostStepKey = (typeof POST_STEP_KEYS)[number];
export const POST_STEP_LABEL: Record<PostStepKey, string> = {
  approved: 'Approved', slot: 'Slot', draft: 'Typefully draft', scheduled: 'Scheduled in Typefully', published: 'Published',
};
export type PostStepState = 'done' | 'current' | 'todo';
export type PostStep = { key: PostStepKey; label: string; state: PostStepState; note?: string };

export type PostStepInput = {
  /** Review status is Approved (or the post is further along than approval). */
  approved: boolean;
  /** The post sits in a schedule slot. */
  slotted: boolean;
  /** The Typefully status of that slot, when known. `null` means unknown or not read. */
  typefully: TypefullyStatus | null;
  /** False while Typefully has not been read (loading or unavailable): the steps after Slot are then unknown, not "not done". Default true. */
  typefullyKnown?: boolean;
};

/** How far along the five steps this post really is: the count of finished steps. */
function finished(input: PostStepInput): number {
  if (!input.approved && !input.slotted) return 0;
  if (!input.slotted) return 1;
  switch (input.typefully) {
    case 'Published': return 5;
    case 'Scheduled': return 4;
    case 'Typefully Draft': case 'Planned': return 3;
    default: return 2;
  }
}

export function postSteps(input: PostStepInput): PostStep[] {
  const unknown = input.slotted && input.typefullyKnown === false;
  const done = unknown ? 2 : finished(input);
  return POST_STEP_KEYS.map((key, index): PostStep => {
    const state: PostStepState = index < done ? 'done' : index === done && !unknown ? 'current' : 'todo';
    const step: PostStep = { key, label: POST_STEP_LABEL[key], state };
    if (key === 'draft' && input.typefully === 'Error') step.note = 'Typefully reported an error';
    return step;
  });
}

/** The step the owner has to act on next, or null when the post is published. */
export function currentStep(steps: readonly PostStep[]): PostStepKey | null {
  return steps.find((s) => s.state === 'current')?.key ?? null;
}
