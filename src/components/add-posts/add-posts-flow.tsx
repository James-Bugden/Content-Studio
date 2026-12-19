'use client';

import { useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ADD_PLATFORMS, ADD_POSTS_MAX_CHARS, ADD_POSTS_MAX_FILE_BYTES, ADD_POSTS_MAX_POSTS, ADD_POSTS_MIN_CHARS, sourceMatchKey, textProblem,
  type AddPlatform, type PreviewPost,
} from '@/domain/add-posts';
import { buttonClass } from '../button-styles';
import { InlineResult } from '../inline-result';
import { ModalDialog } from '../modal-dialog';
import { useDirtyGuard } from '../use-dirty-guard';

/**
 * Add posts (CS-103 / #264). Step 1: source, notes, platforms. Step 2: the proposals, one tick each.
 * Nothing is saved until "Add N posts to review". The notes live only in this component's state and
 * the request body; they are never written to storage, the URL or the console.
 */
type Proposal = { source: { name: string; existing: boolean }; posts: PreviewPost[] };
type Notice = { tone: 'error' | 'warning' | 'info'; text: string };

const fmt = (n: number) => n.toLocaleString('en-US');

const REASON_TEXT: Record<string, string> = {
  too_short: `These notes are too short to split. Paste at least ${ADD_POSTS_MIN_CHARS} characters.`,
  too_long: `These notes are over the ${fmt(ADD_POSTS_MAX_CHARS)} character limit. Split the text into smaller parts and add them one at a time.`,
  ai_limit: 'Monthly AI limit reached. Nothing was sent. Raise the limit on the AI usage page, or try again next month.',
  refused: 'The AI declined to work with this text. Nothing was saved. Try different notes.',
  invalid_output: 'The AI returned posts the app could not use. Nothing was saved. Try again.',
  ai_unavailable: 'AI is not available right now. Nothing was saved and your notes are still here. Try again shortly.',
};

export function AddPostsFlow({ sources }: { sources: string[] }) {
  const router = useRouter();
  const ids = { source: useId(), notes: useId(), file: useId(), list: useId() };
  const [source, setSource] = useState('');
  const [text, setText] = useState('');
  const [platforms, setPlatforms] = useState<AddPlatform[]>([...ADD_PLATFORMS]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [discarding, setDiscarding] = useState(false);
  const [done, setDone] = useState(false);
  // One key per exact selection: a double click or a retry repeats it and creates nothing new.
  const operation = useRef<{ key: string; id: string } | null>(null);
  const inFlight = useRef(false);
  useDirtyGuard(proposal !== null && !done);

  const existingSource = useMemo(() => sources.find(s => sourceMatchKey(s) === sourceMatchKey(source)), [sources, source]);
  const problem = textProblem(text);
  const tooLong = text.length > ADD_POSTS_MAX_CHARS;
  const canSplit = !busy && source.trim() !== '' && platforms.length > 0 && problem === null;

  async function readFile(file: File | undefined) {
    if (!file) return;
    setNotice(null);
    if (!/\.(md|txt)$/i.test(file.name)) { setNotice({ tone: 'error', text: 'Upload a .md or .txt file, or paste the notes instead.' }); return; }
    if (file.size > ADD_POSTS_MAX_FILE_BYTES) { setNotice({ tone: 'error', text: REASON_TEXT.too_long! }); return; }
    // Read in the browser. The file itself is never uploaded or stored.
    const content = await file.text();
    setText(content);
    if (content.length > ADD_POSTS_MAX_CHARS) setNotice({ tone: 'error', text: REASON_TEXT.too_long! });
  }

  async function split(event: React.FormEvent) {
    event.preventDefault();
    if (!canSplit || inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setNotice(null);
    try {
      const response = await fetch('/api/add-posts/split', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: source.trim(), text, platforms }) });
      const result = await response.json().catch(() => null) as { ok?: boolean; reason?: string; message?: string; source?: Proposal['source']; posts?: PreviewPost[] } | null;
      if (!response.ok || !result?.ok || !result.source || !result.posts) {
        setNotice({ tone: 'error', text: (result?.reason && REASON_TEXT[result.reason]) || result?.message || REASON_TEXT.ai_unavailable! });
        return;
      }
      if (result.posts.length === 0) {
        setNotice({ tone: 'info', text: 'No posts could be made from these notes. Nothing was saved. Try a longer passage with clear ideas.' });
        return;
      }
      operation.current = null;
      setProposal({ source: result.source, posts: result.posts });
      setTicked(new Set(result.posts.filter(p => !p.duplicateOf).map(p => p.clientId)));
    } catch {
      setNotice({ tone: 'error', text: REASON_TEXT.ai_unavailable! });
    } finally { inFlight.current = false; setBusy(false); }
  }

  async function confirm() {
    if (!proposal || busy || inFlight.current || ticked.size === 0) return;
    const chosen = proposal.posts.filter(p => ticked.has(p.clientId));
    const key = chosen.map(p => p.clientId).join('|');
    if (operation.current?.key !== key) operation.current = { key, id: crypto.randomUUID().replace(/-/g, '') };
    inFlight.current = true;
    setBusy(true); setNotice(null);
    try {
      const response = await fetch('/api/add-posts/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operationId: operation.current.id, source: proposal.source.name,
          posts: chosen.map(({ platform, theme, pairKey, hook, copy }) => ({ platform, theme, pairKey, hook, copy })) }) });
      const result = await response.json().catch(() => null) as { ok?: boolean; count?: number; blocked?: number; sourceKey?: string; message?: string; reason?: string } | null;
      if (!response.ok || !result?.ok || typeof result.count !== 'number' || !result.sourceKey) {
        setNotice({ tone: 'error', text: `${result?.message ?? 'The posts were not added.'} Your selection is kept. Try again.` });
        return;
      }
      setDone(true);
      router.push(`/review?src=${result.sourceKey}&lane=review&added=${result.count}${result.blocked ? `&held=${result.blocked}` : ''}`);
    } catch {
      setNotice({ tone: 'error', text: 'Could not confirm that the posts were added. Try again: the same request is safe to repeat.' });
    } finally { inFlight.current = false; setBusy(false); }
  }

  function toggle(clientId: string) {
    setTicked(prev => { const next = new Set(prev); if (!next.delete(clientId)) next.add(clientId); return next; });
  }

  const togglePlatform = (p: AddPlatform) => setPlatforms(prev => prev.includes(p) ? prev.filter(x => x !== p) : ADD_PLATFORMS.filter(x => x === p || prev.includes(x)));

  if (proposal) {
    const n = ticked.size;
    return <section aria-labelledby={`${ids.list}-h`} className="flex flex-col gap-4">
      <div>
        <h2 id={`${ids.list}-h`} className="text-lg font-semibold">Proposed posts</h2>
        <p className="mt-1 text-ink-soft">Nothing is saved until you confirm.</p>
        <p className="mt-1 text-sm text-ink-soft">Adding to <strong className="text-ink">{proposal.source.name}</strong> ({proposal.source.existing ? 'existing source' : 'new source'}). Untick any post you do not want.</p>
      </div>
      {notice ? <InlineResult tone={notice.tone}>{notice.text}</InlineResult> : null}
      <ul className="flex flex-col gap-3" aria-label="Proposed posts">
        {proposal.posts.map(post => {
          const checkId = `${ids.list}-${post.clientId}`;
          return <li key={post.clientId} className="min-w-0 rounded-lg border border-line bg-card p-4">
            <div className="flex items-start gap-3">
              <input id={checkId} type="checkbox" className="mt-1 size-5 shrink-0" checked={ticked.has(post.clientId)} onChange={() => toggle(post.clientId)} />
              <div className="min-w-0 flex-1">
                <label htmlFor={checkId} className="block break-words font-medium">{post.hook}</label>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full border border-line bg-paper px-2 py-0.5 font-semibold">{post.platform}</span>
                  <span className="text-ink-soft">{post.theme}</span>
                  {post.duplicateOf ? <span className="rounded-full border border-attention-line bg-attention-soft px-2 py-0.5 font-semibold text-attention">Looks like an existing post</span> : null}
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm text-ink-soft">Show copy</summary>
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm">{post.copy}</p>
                </details>
              </div>
            </div>
          </li>;
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={buttonClass('primary')} disabled={busy || n === 0} onClick={confirm}>
          {busy ? 'Adding…' : `Add ${n} ${n === 1 ? 'post' : 'posts'} to review`}
        </button>
        <button type="button" className={buttonClass('secondary')} disabled={busy} onClick={() => setDiscarding(true)}>Cancel</button>
        {n === 0 ? <p className="text-sm text-ink-soft">Tick at least one post to add.</p> : null}
      </div>
      <ModalDialog open={discarding} onClose={() => setDiscarding(false)} tone="warning" title="Discard these proposed posts?"
        description="Nothing has been saved. Your notes stay in the form, so you can split them again."
        footer={<>
          <button type="button" className={buttonClass('secondary')} onClick={() => setDiscarding(false)}>Keep reviewing</button>
          <button type="button" className={buttonClass('danger')} onClick={() => { setDiscarding(false); setProposal(null); setNotice(null); operation.current = null; }}>Discard proposals</button>
        </>} />
    </section>;
  }

  return <form onSubmit={split} className="flex max-w-3xl flex-col gap-5" aria-label="Add posts from notes">
    <div className="flex flex-col gap-1">
      <label htmlFor={ids.source} className="text-sm font-medium">Source name</label>
      <input id={ids.source} list={`${ids.source}-list`} className="min-h-11 rounded-md border border-line bg-card px-3" value={source} maxLength={120}
        autoComplete="off" onChange={e => setSource(e.target.value)} aria-describedby={`${ids.source}-hint`} required />
      <datalist id={`${ids.source}-list`}>{sources.map(s => <option key={s} value={s} />)}</datalist>
      <p id={`${ids.source}-hint`} className="text-sm text-ink-soft">
        {existingSource ? `Posts will be added to the existing source "${existingSource}".` : source.trim() ? 'This will be a new source.' : 'Pick an existing source or type a new one.'}
      </p>
    </div>
    <div className="flex flex-col gap-1">
      <label htmlFor={ids.notes} className="text-sm font-medium">Notes</label>
      <textarea id={ids.notes} className="min-h-56 rounded-md border border-line bg-card p-3 text-sm" value={text} onChange={e => setText(e.target.value)}
        aria-describedby={`${ids.notes}-hint`} placeholder="Paste a book chapter or your own notes here" />
      <p id={`${ids.notes}-hint`} className={`text-sm ${tooLong ? 'text-block' : 'text-ink-soft'}`}>
        {fmt(text.length)} of {fmt(ADD_POSTS_MAX_CHARS)} characters. {tooLong ? 'Over the limit: split the text into smaller parts.' : `Limit ${fmt(ADD_POSTS_MAX_CHARS)} characters, at most ${ADD_POSTS_MAX_POSTS} posts per run. The notes are sent to the AI and are not stored.`}
      </p>
    </div>
    <div className="flex flex-col gap-1">
      <label htmlFor={ids.file} className="text-sm font-medium">Or upload a file</label>
      <input id={ids.file} type="file" accept=".md,.txt,text/markdown,text/plain" className="text-sm" onChange={e => { void readFile(e.target.files?.[0]); e.target.value = ''; }} />
      <p className="text-sm text-ink-soft">One .md or .txt file. It is read in your browser and not stored.</p>
    </div>
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">Platforms to make</legend>
      <div className="flex flex-wrap gap-4">
        {ADD_PLATFORMS.map(p => <label key={p} className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={platforms.includes(p)} onChange={() => togglePlatform(p)} />{p}
        </label>)}
      </div>
      {platforms.length === 0 ? <p className="text-sm text-block">Choose at least one platform.</p> : null}
    </fieldset>
    {notice ? <InlineResult tone={notice.tone}>{notice.text}</InlineResult> : null}
    {problem === 'too_short' && text.trim() !== '' ? <p className="text-sm text-ink-soft">{REASON_TEXT.too_short}</p> : null}
    <div><button type="submit" className={buttonClass('primary')} disabled={!canSplit}>{busy ? 'Splitting…' : 'Split into posts'}</button></div>
  </form>;
}
