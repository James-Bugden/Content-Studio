import { currentStep, postSteps, type PostStepInput, type PostStepKey } from '@/domain/post-steps';

/**
 * The five-step line of screen 3 (CS-100): Approved, Slot, Typefully draft,
 * Scheduled in Typefully, Published. The current step is marked from real state;
 * the state is words and glyphs, never colour alone.
 */
export function StepLine({ input, notes = {} }: { input: PostStepInput; notes?: Partial<Record<PostStepKey, React.ReactNode>> }) {
  const steps = postSteps(input);
  const current = currentStep(steps);
  return (
    <ol aria-label="Progress after approval" data-testid="step-line" data-current-step={current ?? 'none'} className="flex flex-wrap items-start gap-x-1 gap-y-2 text-sm">
      {steps.map((step, index) => {
        const note = notes[step.key] ?? step.note;
        return (
          <li key={step.key} data-step={step.key} data-state={step.state} aria-current={step.state === 'current' ? 'step' : undefined} className="flex min-w-0 items-start gap-1">
            {index > 0 ? <span aria-hidden="true" className="mr-0.5 mt-0.5 text-ink-soft">›</span> : null}
            <span className="min-w-0">
              <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 ${step.state === 'current' ? 'border-ink bg-primary-soft font-semibold' : step.state === 'done' ? 'border-green bg-green-soft text-green' : 'border-line text-ink-soft'}`}>
                <span aria-hidden="true">{step.state === 'done' ? '✓' : step.state === 'current' ? '●' : '○'}</span>
                {step.label}
                <span className="sr-only">{step.state === 'done' ? ' (done)' : step.state === 'current' ? ' (current step)' : ' (not yet)'}</span>
              </span>
              {note ? <span className="mt-0.5 block text-xs text-ink-soft">{note}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
