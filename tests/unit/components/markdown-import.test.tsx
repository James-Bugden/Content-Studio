// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { MarkdownImport } from '@/components/reconcile/markdown-import';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
beforeEach(() => router.refresh.mockReset());

const section = (id: string, differs: boolean) => ({
  libraryId: id, databaseBody: `db ${id}`, markdownBody: differs ? `md ${id}` : `db ${id}`,
  expectedRevision: `rev-${id}`, sectionHash: `hash-${id}`, differs,
});
const preview = { fileId: 'FILE1', fileRevision: 'frev', refused: [], sections: [section('SYN-A', true), section('SYN-B', false), section('SYN-C', true), section('SYN-D', true)] };

function stubFetch(stale: string[] = []) {
  const applies: { libraryId: string; direction: string; operationId: string; expectedRevision: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (body.action === 'preview') return Response.json({ ok: true, preview });
    applies.push(body.section);
    if (stale.includes(body.section.libraryId)) return Response.json({ ok: false, code: 'STALE_READ' }, { status: 409 });
    return Response.json({ ok: true });
  }));
  return applies;
}

async function open() {
  render(<MarkdownImport titles={{ 'SYN-A': 'Alpha title', 'SYN-C': 'Gamma title' }} />);
  await userEvent.type(screen.getByLabelText('Drive master link'), 'SYNTH_master');
  await userEvent.click(screen.getByRole('button', { name: 'Preview master' }));
  await screen.findByTestId('import-match-count');
}

it('skips matching sections and counts them in one line; sections read by title with the ID secondary', async () => {
  stubFetch();
  await open();
  expect(screen.getByTestId('import-match-count').textContent).toBe('1 section matches the database and was skipped. 3 sections differ.');
  expect(screen.queryByRole('article', { name: 'Import SYN-B' })).toBeNull();
  const a = screen.getByRole('article', { name: 'Import SYN-A' });
  expect(within(a).getByRole('heading', { name: 'Alpha title' })).toBeTruthy();
  expect(a.textContent).toContain('SYN-A');
  // No title known: the ID is the heading rather than nothing.
  expect(within(screen.getByRole('article', { name: 'Import SYN-D' })).getByRole('heading', { name: 'SYN-D' })).toBeTruthy();
});

it('"all that differ" uses the guarded per-section write for each differing section only, and a stale one stops alone', async () => {
  const applies = stubFetch(['SYN-C']);
  await open();
  await userEvent.click(screen.getByRole('button', { name: 'Use Markdown body for all that differ (3)' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('2 of 3 sections imported. 1 not imported'));
  expect(applies.map((s) => s.libraryId)).toEqual(['SYN-A', 'SYN-C', 'SYN-D']);
  // Same shape as the single-section write: its own key, the revision and hash from the preview, the direction.
  for (const s of applies) { expect(s.direction).toBe('markdown_to_db'); expect(s.expectedRevision).toBe(`rev-${s.libraryId}`); expect(s.operationId).toBeTruthy(); }
  expect(new Set(applies.map((s) => s.operationId)).size).toBe(3);
  const results = screen.getAllByTestId('import-section-result').map((n) => n.textContent);
  expect(results).toEqual(['Imported.', expect.stringContaining('Changed since the preview, so nothing was written'), 'Imported.']);
  expect(within(screen.getByRole('article', { name: 'Import SYN-C' })).getByTestId('import-section-result').textContent).toContain('Changed since the preview');
  expect(router.refresh).toHaveBeenCalledTimes(1);
  // Imported sections stop counting as differing; only the stale one is left.
  expect(screen.getByRole('button', { name: 'Use Markdown body for all that differ (1)' })).toBeTruthy();
  expect(screen.getByTestId('import-match-count').textContent).toContain('1 section differs.');
  expect(within(screen.getByRole('article', { name: 'Import SYN-A' })).getByText('Handled.')).toBeTruthy();
});

it('a single section button still writes one section and nothing else', async () => {
  const applies = stubFetch();
  await open();
  await userEvent.click(within(screen.getByRole('article', { name: 'Import SYN-D' })).getByRole('button', { name: 'Use Markdown body' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Markdown section imported into the database.'));
  expect(applies.map((s) => s.libraryId)).toEqual(['SYN-D']);
});
