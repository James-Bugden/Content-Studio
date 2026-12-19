'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { MarkdownImportPreview } from '@/domain/markdown-import';
import { buttonClass } from '../button-styles';
import { useActionsGate } from './actions-gate';

type Section = MarkdownImportPreview['sections'][number];
type Outcome = { ok: boolean; stale?: boolean; text: string };

/** Message for one section; the server code decides, never the section's text. */
async function sendOne(input: unknown): Promise<{ ok: true } | { ok: false; code: string }> {
  try {
    const response = await fetch('/api/markdown-import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    if (response.ok) return { ok: true };
    const result = await response.json().catch(() => ({})) as { code?: string };
    return { ok: false, code: result.code ?? 'UNKNOWN' };
  } catch { return { ok: false, code: 'UNKNOWN' }; }
}

/** `titles` maps Library ID to the post's hook, so sections read by title; the ID stays secondary. */
export function MarkdownImport({ titles = {} }: { titles?: Record<string, string> }) {
  const router = useRouter();
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState<MarkdownImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [results, setResults] = useState<Record<string, Outcome>>({});
  const keys = useRef(new Map<string, string>());
  // CS #250: applying writes the database; wait until every streamed check finished successfully.
  const gate = useActionsGate();
  const titleOf = (section: Section) => titles[section.libraryId]?.trim() || section.libraryId;
  async function send(input: unknown) {
    const response = await fetch('/api/markdown-import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.code === 'STALE_READ' ? 'The preview is out of date. Preview the master again.' : 'Import could not complete. Your saved database draft is kept.');
    return result;
  }
  async function load() {
    setBusy(true); setMessage(''); setPreview(null); setResults({});
    try { const result = await send({ action: 'preview', link }); keys.current.clear(); setPreview(result.preview); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Import failed.'); }
    finally { setBusy(false); }
  }
  /** The one guarded per-section write, used by the section buttons and by "all that differ". */
  function applyBody(section: Section, direction: 'markdown_to_db' | 'keep_db') {
    const key = `${section.libraryId}:${direction}`;
    if (!keys.current.has(key)) keys.current.set(key, crypto.randomUUID());
    return sendOne({ action: 'apply', section: { operationId: keys.current.get(key), libraryId: section.libraryId, fileId: preview!.fileId, fileRevision: preview!.fileRevision,
      expectedRevision: section.expectedRevision, sectionHash: section.sectionHash, markdownBody: section.markdownBody, direction } });
  }
  async function apply(section: Section, direction: 'markdown_to_db' | 'keep_db') {
    if (!preview || !gate.enabled) return;
    setBusy(true); setMessage('');
    try {
      const res = await applyBody(section, direction);
      if (!res.ok) throw new Error(res.code === 'STALE_READ' ? 'The preview is out of date. Preview the master again.' : 'Import could not complete. Your saved database draft is kept.');
      setResults(prev => ({ ...prev, [section.libraryId]: { ok: true, text: direction === 'keep_db' ? 'Database body kept.' : 'Imported.' } }));
      setMessage(direction === 'keep_db' ? 'Database body kept. Drive was not changed.' : !section.differs ? 'The database already holds this Markdown body.' : 'Markdown section imported into the database.');
      router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Import failed.'); }
    finally { setBusy(false); }
  }
  /** Each differing section goes through the same write with its own key and revision, so a stale one stops alone. */
  async function applyAll(differing: Section[]) {
    if (!preview || !gate.enabled) return;
    setBusy(true); setMessage('');
    const next: Record<string, Outcome> = {};
    let imported = 0;
    for (const section of differing) {
      const res = await applyBody(section, 'markdown_to_db');
      if (res.ok) { imported++; next[section.libraryId] = { ok: true, text: 'Imported.' }; }
      else if (res.code === 'STALE_READ') next[section.libraryId] = { ok: false, stale: true, text: 'Changed since the preview, so nothing was written. Preview again to compare.' };
      else next[section.libraryId] = { ok: false, text: 'Could not be imported. Your saved database draft is kept.' };
    }
    setResults(prev => ({ ...prev, ...next }));
    const left = differing.length - imported;
    setMessage(`${imported} of ${differing.length} sections imported.${left ? ` ${left} not imported, listed below.` : ''}`);
    router.refresh();
    setBusy(false);
  }
  const shown = preview?.sections.filter(section => section.differs) ?? [];
  const differing = shown.filter(section => !results[section.libraryId]?.ok);
  const matching = (preview?.sections.length ?? 0) - shown.length;
  return <section id="markdown-import" className="rounded-lg border border-line bg-card p-4" aria-labelledby="markdown-import-h">
    <h2 id="markdown-import-h" className="text-lg font-semibold">Import Markdown master</h2>
    <p className="text-sm">Preview sections matched by Library ID. Compare exact text, then choose a direction for each section. Unmatched sections are not imported.</p>
    <label htmlFor="markdown-master-link" className="mt-3 block text-sm font-medium">Drive master link</label>
    <input disabled={busy} id="markdown-master-link" className="mt-1 w-full rounded-md border border-line p-2" value={link} onChange={event => { setLink(event.target.value); setPreview(null); setResults({}); }} />
    <button type="button" className={buttonClass()} disabled={busy || !link.trim()} onClick={() => void load()}>Preview master</button>
    <p role="status" className="mt-2 text-sm">{busy ? 'Working…' : message}</p>
    {preview?.refused.length ? <p className="text-sm">Duplicate sections refused: {preview.refused.join(', ')}. Give each Library ID one section, then preview again.</p> : null}
    {preview ? <p className="mt-2 text-sm" data-testid="import-match-count">
      {matching === 0 ? 'No section already matches.' : `${matching} ${matching === 1 ? 'section matches' : 'sections match'} the database and ${matching === 1 ? 'was' : 'were'} skipped.`}
      {differing.length === 0 ? ' Nothing left to import.' : ` ${differing.length} ${differing.length === 1 ? 'section differs' : 'sections differ'}.`}
    </p> : null}
    {differing.length > 0 ? <div className="mt-2">
      <button type="button" className={buttonClass()} disabled={busy || !gate.enabled} onClick={() => void applyAll(differing)}>Use Markdown body for all that differ ({differing.length})</button>
    </div> : null}
    {shown.map(section => <article aria-label={`Import ${section.libraryId}`} key={section.libraryId} className="mt-4 min-w-0 border-t border-line pt-3">
      <h3 className="font-semibold break-words">{titleOf(section)}</h3>
      <p className="font-mono text-xs text-ink-soft break-all">{section.libraryId}</p>
      <p className="text-sm">{results[section.libraryId]?.ok ? 'Handled.' : 'Bodies differ; choose a direction'}</p>
      {results[section.libraryId] ? <p className={`mt-1 text-sm font-semibold ${results[section.libraryId]!.ok ? 'text-green' : 'text-attention'}`} data-testid="import-section-result">{results[section.libraryId]!.text}</p> : null}
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        <div className="min-w-0"><p>Database body</p><pre className="copy whitespace-pre-wrap break-words">{section.databaseBody}</pre></div>
        <div className="min-w-0"><p>Markdown body</p><pre className="copy whitespace-pre-wrap break-words">{section.markdownBody}</pre></div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2"><button type="button" className={buttonClass()} disabled={busy || !gate.enabled} onClick={() => void apply(section, 'markdown_to_db')}>Use Markdown body</button>
        <button type="button" className={buttonClass()} disabled={busy || !gate.enabled} onClick={() => void apply(section, 'keep_db')}>Keep database body</button></div>
      {gate.reason ? <p className="mt-1 text-sm text-ink-soft">{gate.reason}</p> : null}
    </article>)}
  </section>;
}
