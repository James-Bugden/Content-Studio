// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorWorkspace } from '@/components/editor/editor-workspace';
import type { EditorModel } from '@/domain/views';
import { resetDirtyStoreForTests } from '@/components/dirty-store';
import { ToastProvider } from '@/components/toaster';
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const model: EditorModel = { libraryId: 'SYN-L001', slug: 'Synthetic post', source: 'Synthetic', targetPlatform: 'LinkedIn',
  reviewStatus: 'Pending', contentProvider: 'db', sheet: { revision: 'a'.repeat(16), draft: 'Saved draft.', hook: 'A hook' },
  pesto: '', pestoOptions: [], hookAlternatives: '', markdown: { state: 'unavailable', reason: 'no_link', code: 'NOT_FOUND' },
  mismatch: false, visual: 'Text only', gates: { status: 'ready', blockers: [], warnings: [], next: null } };
afterEach(() => { cleanup(); resetDirtyStoreForTests(); vi.unstubAllGlobals(); });
it('reloads a clean editor after an image mutation, preserving a current revision for the next save', async () => {
  const fetcher = vi.fn(async () => Response.json({ ok: true, model: { ...model, sheet: { ...model.sheet, revision: 'b'.repeat(16), draft: 'Latest saved draft.' } } }));
  vi.stubGlobal('fetch', fetcher);
  render(<ToastProvider><EditorWorkspace model={model} canEdit ns="image-refresh" /></ToastProvider>);
  await act(async () => { window.dispatchEvent(new CustomEvent('cs:post-image-changed', { detail: { libraryId: model.libraryId } })); });
  await waitFor(() => expect((screen.getByRole('textbox', { name: /Post copy/ }) as HTMLTextAreaElement).value).toBe('Latest saved draft.'));
  expect(fetcher).toHaveBeenCalledOnce();
});
it('keeps an unsaved draft when an image mutation completes while the owner is typing', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  render(<ToastProvider><EditorWorkspace model={model} canEdit ns="image-refresh-dirty" /></ToastProvider>);
  const copy = screen.getByRole('textbox', { name: /Post copy/ });
  fireEvent.change(copy, { target: { value: 'My unsaved writing.' } });
  await act(async () => { window.dispatchEvent(new CustomEvent('cs:post-image-changed', { detail: { libraryId: model.libraryId } })); });
  expect(fetcher).not.toHaveBeenCalled();
  expect((copy as HTMLTextAreaElement).value).toBe('My unsaved writing.');
});

// UX-FLOW-2 (#258 item 2): the AI check records an image decision; the open panel's approve button must enable without reopening.
it('enables approve after the AI check records the image decision, without reopening the post', async () => {
  const blocker = { code: 'VISUAL_UNDECIDED', severity: 'hard', field: 'Visual Source', message: 'No visual decision yet.', nextAction: 'Choose Text only, Original graphic or a screenshot', human: true } as const;
  const undecided: EditorModel = { ...model, visual: 'Undecided', gates: { status: 'blocked', blockers: [blocker], warnings: [], next: null } };
  const decided: EditorModel = { ...model, visual: 'Text only', gates: { status: 'ready', blockers: [], warnings: [], next: null } };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/image-need')) return Response.json({ ok: true, verdict: 'no_image', reason: 'Plain text is enough.', draftHash: 'x', meta: {} });
    if (url.endsWith('/qa')) return Response.json({ ok: true, proposal: { id: 'q', draftHash: 'x', summary: 'Fine.', findings: [] } });
    if (url.endsWith('/hooks')) return Response.json({ ok: true, proposal: { alternatives: [] } });
    if (url.endsWith('/visual')) return Response.json({ ok: true, item: { revision: 'c'.repeat(16) }, replayed: false });
    if (url.endsWith('/editor')) return Response.json({ ok: true, model: decided });
    throw new Error(`unexpected ${url}`);
  }));
  render(<ToastProvider><EditorWorkspace model={undecided} canEdit reviewActions ns="ai-gates" /></ToastProvider>);
  const approve = () => screen.getAllByRole('button').find((b) => b.textContent === 'Approve and queue') as HTMLButtonElement | undefined;
  expect(screen.getByText(/No visual decision yet/)).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check with AI/ })); });
  await screen.findByText(/Recorded as Text only/);
  await waitFor(() => expect(screen.queryByText(/No visual decision yet/)).toBeNull());
  expect(approve()?.disabled).toBe(false);
});
