import { describe, expect, it } from 'vitest';
import { currentStep, postSteps } from '@/domain/post-steps';

const states = (steps: ReturnType<typeof postSteps>) => steps.map((s) => s.state).join(',');

describe('post step line (WS-5)', () => {
  it('not approved: nothing done, Approved is current', () => {
    const steps = postSteps({ approved: false, slotted: false, typefully: null });
    expect(states(steps)).toBe('current,todo,todo,todo,todo');
    expect(currentStep(steps)).toBe('approved');
  });
  it('approved without a slot: Slot is current', () => {
    const steps = postSteps({ approved: true, slotted: false, typefully: null });
    expect(states(steps)).toBe('done,current,todo,todo,todo');
    expect(currentStep(steps)).toBe('slot');
  });
  it('slotted, nothing in Typefully yet: Typefully draft is current', () => {
    for (const typefully of ['Not Sent', null] as const) {
      expect(states(postSteps({ approved: true, slotted: true, typefully }))).toBe('done,done,current,todo,todo');
    }
  });
  it('a Typefully draft or planned draft exists: Scheduled in Typefully is current', () => {
    for (const typefully of ['Typefully Draft', 'Planned'] as const) {
      const steps = postSteps({ approved: true, slotted: true, typefully });
      expect(states(steps)).toBe('done,done,done,current,todo');
      expect(currentStep(steps)).toBe('scheduled');
    }
  });
  it('scheduled in Typefully: Published is current', () => {
    expect(states(postSteps({ approved: true, slotted: true, typefully: 'Scheduled' }))).toBe('done,done,done,done,current');
  });
  it('published: every step done, no current step', () => {
    const steps = postSteps({ approved: true, slotted: true, typefully: 'Published' });
    expect(states(steps)).toBe('done,done,done,done,done');
    expect(currentStep(steps)).toBeNull();
  });
  it('a slotted post counts as approved even if the review status moved on', () => {
    expect(states(postSteps({ approved: false, slotted: true, typefully: 'Not Sent' }))).toBe('done,done,current,todo,todo');
  });
  it('a Typefully error keeps the draft step current and says so', () => {
    const steps = postSteps({ approved: true, slotted: true, typefully: 'Error' });
    expect(states(steps)).toBe('done,done,current,todo,todo');
    expect(steps[2]!.note).toMatch(/error/i);
  });
  it('Typefully not read yet: Slot is done and nothing after it is claimed, no current step', () => {
    const steps = postSteps({ approved: true, slotted: true, typefully: null, typefullyKnown: false });
    expect(states(steps)).toBe('done,done,todo,todo,todo');
    expect(currentStep(steps)).toBeNull();
  });
});
