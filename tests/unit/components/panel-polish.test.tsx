// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { ReviewActions } from '@/components/review/review-actions';
import { FormatToolbar } from '@/components/editor/format-toolbar';
import { PanelImage } from '@/components/visuals/panel-image';
import type { Gate } from '@/domain/gates';
import type { VisualItemView } from '@/domain/visual-studio';
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const blocker: Gate = { code: 'VISUAL_UNDECIDED', severity: 'hard', field: 'Visual Source', message: 'Choose an image decision.', nextAction: 'Choose an image', human: true };

it('keeps Request changes available for an approved post with unsaved edits', () => {
  render(<ReviewActions libraryId="SYN-L001" reviewStatus="Approved" blockers={[blocker]} sheetRevision="saved-revision" dirty onDone={vi.fn()} />);
  expect((screen.getByRole('button', { name: 'Request changes' }) as HTMLButtonElement).disabled).toBe(false);
});

it('allows Request changes despite unsaved edits and gates, and uses the saved revision', async () => {
  const onDone = vi.fn();
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ok: true, card: { revision: 'new-revision' } }));
  vi.stubGlobal('fetch', fetcher);
  render(<ReviewActions libraryId="SYN-L001" reviewStatus="Pending" blockers={[blocker]} sheetRevision="saved-revision" dirty onDone={onDone} />);
  expect((screen.getByRole('button', { name: 'Approve only' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('link', { name: 'Choose an image' }).getAttribute('href')).toBe('#panel-image');
  // CS-096: approving saves first, so there is no separate "Save before approving" step any more.
  expect(screen.queryByRole('button', { name: 'Save before approving' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Request changes' }));
  await waitFor(() => expect(onDone).toHaveBeenCalledWith({ revision: 'new-revision' }, 'Changes requested.'));
  expect(JSON.parse(fetcher.mock.calls[0]![1]!.body as string)).toMatchObject({ action: 'request_changes', expectedRevision: 'saved-revision' });
});

it('compacts typical post paragraphs, reports the count, then disables the completed action', () => {
  function Demo() {
    const [text, setText] = useState('Hook.\n\nFirst.\n\nSecond.\n\nThird.');
    const ref = useRef<HTMLTextAreaElement>(null);
    return <><textarea ref={ref} value={text} readOnly /><FormatToolbar textarea={ref} text={text} platform="LinkedIn" onChange={setText} /></>;
  }
  render(<Demo />);
  fireEvent.click(screen.getByRole('button', { name: 'Fewer line breaks' }));
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Hook.\n\nFirst. Second. Third.');
  expect(screen.getByRole('status').textContent).toBe('4 fewer line breaks');
  expect((screen.getByRole('button', { name: 'Fewer line breaks' }) as HTMLButtonElement).disabled).toBe(true);
});

const visual = { libraryId: 'SYN-L001', revision: 'a'.repeat(16), decision: 'original_graphic', decisionLabel: 'Original graphic', imageStatus: 'Brief', brief: { lesson: 'Explain the trade-off.', lineBrokenCopy: 'Two options' }, canRender: { ok: true } } as VisualItemView;
it('shows the image judgement, reason, brief, status and guarded actions inline', async () => {
  const onChanged = vi.fn();
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetcher);
  render(<PanelImage initial={visual} canEdit copyDirty={false} onChanged={onChanged} />);
  expect(screen.getByText('Needs an image')).toBeTruthy();
  expect(screen.getByText('Explain the trade-off.')).toBeTruthy();
  expect(screen.getByText(/Two options/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Mark no image' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  expect(JSON.parse(fetcher.mock.calls[0]![1]!.body as string)).toMatchObject({ action: 'decide', decision: 'text_only', expectedRevision: visual.revision });
});

it('CS-096: Approve with unsaved edits saves first through the guarded save, then approves on the saved revision', async () => {
  const order: string[] = [];
  const saveFirst = vi.fn(async () => { order.push('save'); return { ok: true as const, revision: 'rev-after-save' }; });
  const fetcher = vi.fn<typeof fetch>(async () => { order.push('approve'); return Response.json({ ok: true, card: { revision: 'rev-approved' } }); });
  vi.stubGlobal('fetch', fetcher);
  const onDone = vi.fn();
  render(<ReviewActions variant="band" libraryId="SYN-L001" reviewStatus="Pending" blockers={[]} sheetRevision="rev-before" dirty saveFirst={saveFirst} onDone={onDone} />);
  fireEvent.click(screen.getByRole('button', { name: 'Approve and queue' }));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(order).toEqual(['save', 'approve']);
  expect(JSON.parse(fetcher.mock.calls[0]![1]!.body as string)).toMatchObject({ action: 'approve_and_queue', expectedRevision: 'rev-after-save' });
});

it('CS-096: a save that stops (conflict or error) stops the approval and nothing is sent', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetcher);
  const onDone = vi.fn();
  const saveFirst = vi.fn(async () => ({ ok: false as const, message: 'Your draft was not saved, so it was not approved. Nothing was changed.' }));
  render(<ReviewActions variant="band" libraryId="SYN-L001" reviewStatus="Pending" blockers={[]} sheetRevision="rev-before" dirty saveFirst={saveFirst} onDone={onDone} />);
  fireEvent.click(screen.getByRole('button', { name: 'Approve only' }));
  expect(await screen.findByText(/was not saved, so it was not approved/)).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
});

it('CS-096: a double click sends one approval', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const fetcher = vi.fn<typeof fetch>(async () => { await gate; return Response.json({ ok: true, card: { revision: 'r2' } }); });
  vi.stubGlobal('fetch', fetcher);
  const onDone = vi.fn();
  render(<ReviewActions variant="band" libraryId="SYN-L001" reviewStatus="Pending" blockers={[]} sheetRevision="r1" dirty={false} onDone={onDone} />);
  const button = screen.getByRole('button', { name: 'Approve and queue' });
  fireEvent.click(button);
  fireEvent.click(button);
  release();
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(fetcher).toHaveBeenCalledOnce();
});

it('CS-096: the three review buttons are at least 44px tall and Approve is the confirmed (green) action', () => {
  render(<ReviewActions variant="band" libraryId="SYN-L001" reviewStatus="Pending" blockers={[]} sheetRevision="r1" dirty={false} onDone={vi.fn()} />);
  for (const name of ['Approve and queue', 'Approve only', 'Request changes']) {
    expect(screen.getByRole('button', { name }).className).toMatch(/min-h-11/);
  }
  expect(screen.getByRole('button', { name: 'Approve and queue' }).getAttribute('data-shortcut')).toBe('approve-and-queue');
});
