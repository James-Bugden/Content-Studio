// CS-103 / #264: Add posts. Service level, fake provider, fake content database (synthetic data only).
import { describe, expect, it, vi } from 'vitest';
import { ADD_POSTS_TASK, canonicalSource, createPosts, duplicateOf, nextLibraryIds, postProblems, splitNotes } from '@/application/add-posts';
import { AiUsageService } from '@/application/ai-usage';
import { loadReviewQueue, parseReviewFilters, sourceKey } from '@/application/review';
import { ADD_POSTS_MAX_CHARS, type ConfirmRequest, type PreviewPost } from '@/domain/add-posts';
import { toLibraryItem } from '@/domain/mapping';
import { FakeAiGateway } from '@/integrations/ai/fake-gateway';
import { runTask } from '@/integrations/ai/pipeline';
import { FakeAiUsageRepository } from '@/integrations/supabase/fake-ai-usage';
import { SupabaseContentRepository } from '@/integrations/supabase/content-repository';
import { FakeDriveGateway } from '@/integrations/google/fake-drive';
import { MarkdownExporter } from '@/application/markdown-export';
import { FakeContentDb } from '@/integrations/supabase/fake-content-db';
import { validateContentRow } from '@/integrations/supabase/content-row-schema';
import * as events from '@/observability/events';

const owner = { sub: 'synthetic-owner', role: 'owner' as const };
const viewer = { sub: 'synthetic-viewer', role: 'viewer' as const };

const NOTES = [
  'Negotiating a salary starts before the interview: know your number and the range for the role.',
  'A counteroffer is information, not an insult. Ask what changed and then decide calmly.',
  'Short line.',
  'Silence after you state your number is a tool. Let the other side fill it before you speak again.',
].join('\n\n');

function setup(opts: { cap?: number } = {}) {
  const db = new FakeContentDb();
  const repo = new SupabaseContentRepository(db);
  const usageRepo = new FakeAiUsageRepository();
  const usage = new AiUsageService(usageRepo);
  const ai = new FakeAiGateway(usage);
  if (opts.cap === 0) usageRepo.setCap({ operationId: crypto.randomUUID(), expectedVersion: 1, capMicros: 0, actorHash: 'a'.repeat(64) });
  return { db, repo, usageRepo, ai };
}
const request = (over: Partial<{ source: string; text: string; platforms: ('LinkedIn' | 'X')[] }> = {}) =>
  ({ source: 'Synthetic Notes Book', text: NOTES, platforms: ['LinkedIn', 'X'] as ('LinkedIn' | 'X')[], ...over });
const confirmBody = (posts: PreviewPost[], over: Partial<ConfirmRequest> = {}): ConfirmRequest => ({
  operationId: 'synthetic-add-op-0001', source: 'Synthetic Notes Book',
  posts: posts.map(({ platform, theme, pairKey, hook, copy }) => ({ platform, theme, pairKey, hook, copy })), ...over,
});
/** SYN-L001 with one long paragraph, so the fake provider proposes it back as-is. */
async function longExisting(env: ReturnType<typeof setup>) {
  env.db.externalEdit('library', 'SYN-L001', { current_hook: 'Scope decides the salary band for the whole role.',
    draft_content: 'Scope decides the salary band for the whole role. Negotiate the scope of the job before you negotiate the number, because the band follows the scope.' });
  return (await env.repo.listLibrary()).find(r => r.value.libraryId === 'SYN-L001')!;
}
async function proposals(env = setup(), over = {}) {
  const out = await splitNotes({ ai: env.ai, repo: env.repo, actor: owner, request: request(over) });
  if (!out.ok) throw new Error(`split failed: ${out.code}`);
  return { ...env, out };
}

describe('ADD-1/ADD-2 split', () => {
  it('proposes one post per requested platform per idea, paired by key, and writes nothing', async () => {
    const env = setup();
    const before = env.db.snapshot().posts.length;
    const { out } = await proposals(env);
    expect(out.posts).toHaveLength(6);
    expect(out.posts.map(p => p.platform)).toEqual(['LinkedIn', 'X', 'LinkedIn', 'X', 'LinkedIn', 'X']);
    expect(out.posts[0]!.pairKey).toBe(out.posts[1]!.pairKey);
    expect(out.posts[0]!.pairKey).not.toBe(out.posts[2]!.pairKey);
    expect(out.source).toEqual({ name: 'Synthetic Notes Book', existing: false });
    expect(env.db.snapshot().posts).toHaveLength(before);
    expect(env.db.audit).toHaveLength(0);
  });
  it('honours a single platform and caps the proposals at 40', async () => {
    const one = await proposals(setup(), { platforms: ['X'] });
    expect(one.out.posts.every(p => p.platform === 'X')).toBe(true);
    const many = Array.from({ length: 60 }, (_, i) => `Idea number ${i} is about negotiating scope before the money is discussed.`).join('\n\n');
    const big = await proposals(setup(), { text: many });
    expect(big.out.posts.length).toBeLessThanOrEqual(40);
  });
  it('a typed name equal to an existing source ignoring case and spacing uses the existing source', async () => {
    const env = setup();
    const library = await env.repo.listLibrary();
    const existing = library[0]!.value.contentSource;
    const { out } = await proposals(env, { source: `  ${existing.toUpperCase()}  ` });
    expect(out.source).toEqual({ name: existing, existing: true });
    expect(canonicalSource(library, 'a brand new source')).toEqual({ name: 'a brand new source', existing: false });
  });
  it('flags a proposal that looks like an existing post in that source', async () => {
    const env = setup();
    const existing = await longExisting(env);
    const item = existing.value;
    const text = `${item.draftContent}\n\nA different second idea about how to ask for the recruiter's scoring rubric politely, and why it matters.`;
    const { out } = await proposals(env, { source: item.contentSource, text, platforms: ['LinkedIn'] });
    const library = await env.repo.listLibrary();
    expect(out.posts.find(p => p.duplicateOf === 'SYN-L001')).toBeTruthy();
    expect(out.posts.some(p => p.duplicateOf === null)).toBe(true);
    expect(duplicateOf({ platform: 'X', theme: 't', pairKey: 'k', hook: 'Completely unrelated words here', copy: 'Nothing in common with any synthetic post at all' }, library)).toBeNull();
  });
});

describe('ADD-4 failure states save nothing', () => {
  it('too short and too long notes are refused before any AI call', async () => {
    const env = setup();
    expect(await splitNotes({ ai: env.ai, repo: env.repo, actor: owner, request: request({ text: 'too short' }) })).toMatchObject({ ok: false, reason: 'too_short' });
    expect(await splitNotes({ ai: env.ai, repo: env.repo, actor: owner, request: request({ text: 'x'.repeat(ADD_POSTS_MAX_CHARS + 1) }) })).toMatchObject({ ok: false, reason: 'too_long' });
    expect(env.ai.requests).toHaveLength(0);
    expect(env.usageRepo.calls).toHaveLength(0);
  });
  it('a viewer cannot split', async () => {
    const env = setup();
    expect(await splitNotes({ ai: env.ai, repo: env.repo, actor: viewer, request: request() })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(env.ai.requests).toHaveLength(0);
  });
  it('AI failure is a clear state', async () => {
    const env = setup();
    env.ai.failNext('PROVIDER_UNAVAILABLE');
    expect(await splitNotes({ ai: env.ai, repo: env.repo, actor: owner, request: request() })).toMatchObject({ ok: false, code: 'PROVIDER_UNAVAILABLE', reason: 'ai_unavailable' });
    expect(env.db.audit).toHaveLength(0);
  });
  it('monthly cap reached: nothing is sent to the model', async () => {
    const env = setup({ cap: 0 });
    const out = await splitNotes({ ai: env.ai, repo: env.repo, actor: owner, request: request() });
    expect(out).toMatchObject({ ok: false, code: 'AI_LIMIT_REACHED', reason: 'ai_limit' });
    expect(env.ai.requests).toHaveLength(0);
  });
  it('output that fails validation twice is an error, never a partial result', async () => {
    const env = setup();
    env.ai.malformedNext(2);
    expect(await splitNotes({ ai: env.ai, repo: env.repo, actor: owner, request: request() })).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', reason: 'invalid_output' });
    expect(env.db.snapshot().posts.length).toBe(new FakeContentDb().snapshot().posts.length);
  });
  it('a model refusal is reported as a refusal', async () => {
    const result = await runTask({ provider: 'fake', model: 'm' }, ADD_POSTS_TASK, { source: 's', text: NOTES, platforms: ['LinkedIn'] },
      async () => ({ stopReason: 'refusal', text: null, model: 'm' }));
    expect(result).toMatchObject({ ok: false, code: 'PROVIDER_UNAVAILABLE', meta: { refused: true } });
  });
  it('zero posts proposed is an ok result with no posts', async () => {
    const env = setup();
    const { out } = await proposals(env, { text: Array.from({ length: 80 }, () => 'tiny line').join('\n\n') });
    expect(out.posts).toEqual([]);
  });
  it('house style: an em dash is normalised away and banned words fail validation', () => {
    const task = ADD_POSTS_TASK;
    const normalised = task.normalise!({ posts: [{ platform: 'X', theme: 't', pairKey: 'k', hook: 'One \u2014 two', copy: 'One \u2014 two\n\nBody' }] }, { source: 's', text: '', platforms: ['X'] });
    expect(JSON.stringify(normalised)).not.toContain('\u2014');
    expect(postProblems([{ platform: 'X', theme: 't', pairKey: 'k', hook: 'Leverage it', copy: 'Leverage it' }])).toEqual(['posts.0.copy: contains a banned word']);
    expect(postProblems([{ platform: 'X', theme: 't', pairKey: 'k', hook: 'a', copy: 'a' }, { platform: 'X', theme: 't', pairKey: 'k', hook: 'b', copy: 'b' }])).toHaveLength(1);
  });
});

describe('ADD-5 AI ledger', () => {
  it('records the call under add_posts and counts it against the cap', async () => {
    const env = setup();
    await proposals(env);
    expect(env.usageRepo.calls).toHaveLength(1);
    expect(env.usageRepo.calls[0]).toMatchObject({ feature: 'add_posts', status: 'completed' });
    expect((await env.usageRepo.summary()).spentMicros).toBeGreaterThan(0);
  });
});

describe('ADD-2/ADD-3 create', () => {
  it('creates posts as not reviewed, in the source, with valid shapes and the existing ID convention', async () => {
    const { repo, db, out } = await proposals();
    const result = await createPosts({ repo, actor: owner, request: confirmBody(out.posts), sourceKey });
    expect(result).toMatchObject({ ok: true, count: 6, source: 'Synthetic Notes Book', replayed: false });
    const library = await repo.listLibrary();
    const created = library.filter(r => r.value.contentSource === 'Synthetic Notes Book');
    expect(created).toHaveLength(6);
    expect(created.map(r => r.value.libraryId)).toEqual(expect.arrayContaining(['SYN-L013', 'SYN-L018']));
    for (const record of created) {
      const item = record.value;
      expect(item.reviewStatus).toMatchObject({ ok: true, value: 'Pending' });
      expect(item.queueForSchedule).toBe(false);
      expect(item.draftContent.startsWith(item.currentHook)).toBe(true);
      expect(item.pairKey).toMatch(/^synthetic-notes-book-idea-/);
      expect(toLibraryItem(record.cells).libraryId).toBe(item.libraryId);
    }
    for (const row of db.snapshot().posts.filter(r => r.content_source === 'Synthetic Notes Book')) {
      expect(row.collection).toBe('library');
      expect(() => validateContentRow(row)).not.toThrow();
      expect(row.source_markdown_url).toBe('');
    }
    // They land where the owner is sent: that source's To review lane, with a plain-text master file and no invented link.
    const queue = await loadReviewQueue(repo, parseReviewFilters({ lane: 'review', src: sourceKey('Synthetic Notes Book') }));
    expect(queue.total).toBe(6);
    expect(queue.cards.every(card => card.step.kind === 'review' && card.source === 'Synthetic Notes Book')).toBe(true);
    // Pairs share a key, ideas do not.
    const keys = created.map(r => r.value.pairKey);
    expect(new Set(keys).size).toBe(3);
  });
  it('a repeat with the same key creates nothing new, even after the library changed', async () => {
    const { repo, db, out } = await proposals();
    const body = confirmBody(out.posts);
    const first = await createPosts({ repo, actor: owner, request: body, sourceKey });
    const count = db.snapshot().posts.length;
    const again = await createPosts({ repo, actor: owner, request: body, sourceKey });
    expect(first).toMatchObject({ ok: true, replayed: false });
    expect(again).toMatchObject({ ok: true, count: 6, replayed: true });
    expect(db.snapshot().posts).toHaveLength(count);
  });
  it('the same key with different content is a conflict and writes nothing', async () => {
    const { repo, db, out } = await proposals();
    await createPosts({ repo, actor: owner, request: confirmBody(out.posts), sourceKey });
    const count = db.snapshot().posts.length;
    const other = await createPosts({ repo, actor: owner, request: confirmBody(out.posts.slice(0, 2)), sourceKey });
    expect(other).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(db.snapshot().posts).toHaveLength(count);
  });
  it('a viewer is refused and nothing is written', async () => {
    const { repo, db, out } = await proposals();
    const count = db.snapshot().posts.length;
    expect(await createPosts({ repo, actor: viewer, request: confirmBody(out.posts), sourceKey })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await repo.createLibraryPosts!({ operationId: 'synthetic-add-op-0009', actor: viewer, source: 's', contentHash: 'a'.repeat(64), rows: [{ id: 'X-1', cells: { currentHook: 'h' } }] })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(db.snapshot().posts).toHaveLength(count);
  });
  it('the repository refuses fields a new post may not set', async () => {
    const { repo, db } = setup();
    const count = db.snapshot().posts.length;
    for (const cells of [{ hookScore: '9' }, { sourceMarkdown: 'https://example.invalid/x' }, { libraryId: 'X-9' }, {}] as Record<string, string>[]) {
      expect(await repo.createLibraryPosts!({ operationId: 'synthetic-add-op-0010', actor: owner, source: 's', contentHash: 'b'.repeat(64), rows: [{ id: 'NEW-1', cells }] })).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
    }
    expect(db.snapshot().posts).toHaveLength(count);
  });
  it('an invalid or house-style-breaking body is refused', async () => {
    const { repo } = setup();
    const bad = { ...confirmBody([]), posts: [{ platform: 'X', theme: 't', pairKey: 'k', hook: 'Delve', copy: 'Delve into it' }] } as ConfirmRequest;
    expect(await createPosts({ repo, actor: owner, request: bad, sourceKey })).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
    expect(await createPosts({ repo, actor: owner, request: { ...bad, posts: [] }, sourceKey })).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
  });
  it('a ticked duplicate is created with the duplicate gate set, so it must be decided by hand', async () => {
    const env = setup();
    const item = (await longExisting(env)).value;
    const { out } = await proposals(env, { source: item.contentSource, text: `${item.draftContent}\n\nAnother idea that is long enough to be proposed on its own merits, with plenty of words.`, platforms: ['LinkedIn'] });
    const dup = out.posts.find(p => p.duplicateOf)!;
    const result = await createPosts({ repo: env.repo, actor: owner, request: confirmBody([dup], { source: item.contentSource }), sourceKey });
    expect(result.ok).toBe(true);
    const made = (await env.repo.listLibrary()).find(r => r.value.currentHook === dup.hook && r.value.libraryId !== 'SYN-L001')!;
    expect(made.value.duplicateQa).toMatchObject({ ok: true, value: 'CHECK' });
  });
  it('allocates past an ID taken concurrently and writes all rows or none', async () => {
    const env = setup();
    const { out } = await proposals(env);
    // A stale listing hides SYN-L013 (taken by another writer): the first attempt conflicts, the second allocates past it.
    const real = env.repo.listLibrary.bind(env.repo);
    let calls = 0;
    env.db.externalEdit('library', 'SYN-L001', {});
    vi.spyOn(env.repo, 'listLibrary').mockImplementation(async () => {
      calls += 1;
      const all = await real();
      return calls === 1 ? all.filter(r => !['SYN-L012'].includes(r.value.libraryId)) : all;
    });
    const result = await createPosts({ repo: env.repo, actor: owner, request: confirmBody(out.posts), sourceKey });
    expect(result).toMatchObject({ ok: true, count: 6 });
    const ids = (await real()).filter(r => r.value.contentSource === 'Synthetic Notes Book').map(r => r.value.libraryId);
    expect(new Set(ids).size).toBe(6);
    expect(ids).not.toContain('SYN-L012');
  });
  it('a failing batch leaves nothing behind', async () => {
    const { repo, db, out } = await proposals();
    const count = db.snapshot().posts.length;
    const history = db.history.length;
    const audit = db.audit.length;
    // Rows 1..2 are free, row 3 collides: the batch must roll back entirely.
    const result = await repo.createLibraryPosts!({ operationId: 'synthetic-add-op-0020', actor: owner, source: 'Synthetic Notes Book', contentHash: 'c'.repeat(64),
      rows: [{ id: 'NEW-1', cells: { currentHook: 'one' } }, { id: 'NEW-2', cells: { currentHook: 'two' } }, { id: 'SYN-L001', cells: { currentHook: 'three' } }] });
    expect(result).toMatchObject({ ok: false, code: 'CONFLICT', details: { reason: 'library_id_already_used' } });
    expect(db.snapshot().posts).toHaveLength(count);
    expect(db.history).toHaveLength(history);
    expect(db.audit).toHaveLength(audit);
    expect(out.posts.length).toBeGreaterThan(0);
  });
  it('writes one audit entry with the count and source, and the backup snapshot carries the new posts', async () => {
    const { repo, db, out } = await proposals();
    await createPosts({ repo, actor: owner, request: confirmBody(out.posts), sourceKey });
    const batch = db.audit.filter(a => a.target_kind === ('library_batch' as never));
    expect(batch).toHaveLength(1);
    expect(batch[0]).toMatchObject({ target_id: 'add_posts:6:Synthetic Notes Book', changed_fields: ['add_posts'], outcome: 'applied' });
    const backup = await db.backupSnapshot();
    expect(backup.posts.filter(p => p.content_source === 'Synthetic Notes Book')).toHaveLength(6);
    expect(backup.audit_events.some(a => a.target_id === 'add_posts:6:Synthetic Notes Book')).toBe(true);
  });
  it('a created post can be edited like any other', async () => {
    const { repo, out } = await proposals();
    await createPosts({ repo, actor: owner, request: confirmBody(out.posts), sourceKey });
    const record = (await repo.listLibrary()).find(r => r.value.contentSource === 'Synthetic Notes Book')!;
    const fresh = await repo.getLibrary(record.value.libraryId);
    const edited = await repo.updateLibrary({ operationId: 'synthetic-edit-op-0001', actor: owner, target: { libraryId: record.value.libraryId }, expectedRevision: fresh.revision, patch: { currentHook: 'Edited hook' } });
    expect(edited).toMatchObject({ ok: true });
  });
  it('Markdown export treats an edited new post like any unlinked post: it saves, and export reports a missing Drive link', async () => {
    const { repo, db, out } = await proposals();
    await createPosts({ repo, actor: owner, request: confirmBody(out.posts), sourceKey });
    const record = (await repo.listLibrary()).find(r => r.value.contentSource === 'Synthetic Notes Book')!;
    await repo.updateLibrary({ operationId: 'synthetic-edit-op-0002', actor: owner, target: { libraryId: record.value.libraryId }, expectedRevision: record.revision, patch: { draftContent: 'Edited body of the new post.' } });
    expect(await db.pendingMarkdownExports()).toEqual([]);
    const exporter = new MarkdownExporter(repo, new FakeDriveGateway(), db);
    await expect(exporter.run()).resolves.not.toThrow();
    // Same outcome as any existing post with no Drive link: the edit is saved; export names the missing link.
    const link = await db.getPost('library', record.value.libraryId);
    expect(link).toMatchObject({ source_markdown_url: '', source_master_file_url: '' });
    expect(await exporter.status()).toMatchObject([{ libraryId: record.value.libraryId, reason: 'markdown_missing', recovery: 'restore_markdown_link' }]);
  });
  it('a ticked duplicate is reported as held back, and lands outside To review', async () => {
    const env = setup();
    const item = (await longExisting(env)).value;
    const { out } = await proposals(env, { source: item.contentSource, text: `${item.draftContent}\n\nAnother idea that is long enough to be proposed on its own merits, with plenty of words.`, platforms: ['LinkedIn'] });
    const result = await createPosts({ repo: env.repo, actor: owner, request: confirmBody(out.posts, { source: item.contentSource }), sourceKey });
    expect(result).toMatchObject({ ok: true, blocked: 1 });
    const dup = out.posts.find(p => p.duplicateOf)!;
    const fresh = out.posts.find(p => !p.duplicateOf)!;
    const queue = await loadReviewQueue(env.repo, parseReviewFilters({ lane: 'review', src: sourceKey(item.contentSource) }));
    const hooks = queue.cards.filter(c => c.libraryId !== 'SYN-L001').map(c => c.hook);
    expect(hooks).toContain(fresh.hook);
    expect(hooks.filter(h => h === dup.hook)).toHaveLength(0);
  });
  it('a read-only repository refuses to create', async () => {
    const db = new FakeContentDb();
    const repo = new SupabaseContentRepository(db, 'db-read');
    expect(await repo.createLibraryPosts!({ operationId: 'synthetic-add-op-0030', actor: owner, source: 's', contentHash: 'd'.repeat(64), rows: [{ id: 'NEW-1', cells: { currentHook: 'h' } }] })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });
});

describe('ID convention', () => {
  it('continues the most common prefix and width', async () => {
    const { repo } = setup();
    const library = await repo.listLibrary();
    expect(nextLibraryIds(library, 3)).toEqual(['SYN-L013', 'SYN-L014', 'SYN-L015']);
    expect(nextLibraryIds(library, 1, 50)).toEqual(['SYN-L063']);
    expect(nextLibraryIds([], 2)).toEqual(['POST-0001', 'POST-0002']);
  });
});

describe('ADD-6 the notes are not persisted or logged', () => {
  it('a marker in skipped note text reaches the model but no store, ledger, audit, history or telemetry', async () => {
    const marker = 'PRIVATE-MARKER-4471';
    const sink: unknown[] = [];
    const spy = vi.spyOn(events, 'emit').mockImplementation(e => { sink.push(e); });
    const logs = [vi.spyOn(console, 'log').mockImplementation(() => undefined), vi.spyOn(console, 'error').mockImplementation(() => undefined), vi.spyOn(console, 'warn').mockImplementation(() => undefined)];
    try {
      const env = setup();
      const text = `${marker}\n\n${NOTES}`;
      const { out } = await proposals(env, { text });
      expect(out.posts.length).toBeGreaterThan(0);
      expect(env.ai.requests.some(r => r.messages.some(m => m.content.includes(marker)))).toBe(true);
      await createPosts({ repo: env.repo, actor: owner, request: confirmBody(out.posts), sourceKey });
      const everything = JSON.stringify([await env.db.backupSnapshot(), env.usageRepo.calls, await env.usageRepo.summary(), sink, logs.map(l => l.mock.calls)]);
      expect(everything).not.toContain(marker);
      // The notes' other text is only present as the confirmed posts themselves, never as one stored blob.
      expect(everything).not.toContain('Short line.');
    } finally { spy.mockRestore(); logs.forEach(l => l.mockRestore()); }
  });
});
