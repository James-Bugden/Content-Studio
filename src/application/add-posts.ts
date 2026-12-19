import 'server-only';
import { createHash } from 'node:crypto';
import {
  ADD_POSTS_MAX_COPY_CHARS, ADD_POSTS_MAX_POSTS, BANNED_WORDS, confirmRequestSchema, sourceMatchKey, splitOutputSchema, textProblem,
  type ConfirmRequest, type PreviewPost, type ProposedPost, type SplitOutput, type SplitRequest,
} from '@/domain/add-posts';
import type { ErrorCode } from '@/domain/errors';
import { textSimilarity } from '@/domain/similarity';
import type { LibraryPatch } from '@/domain/mapping';
import type { Actor } from '@/domain/mutation';
import type { LibraryRecord } from '@/domain/records';
import { HOUSE_STYLE, SECURITY_RULES, wrapUntrusted } from './ai-prompt';
import type { AiGateway, AiMeta, AiTask, ContentRepository } from './ports';

/**
 * Add posts (CS-103 / #264).
 *
 * Step 1 sends the pasted notes to the model once and returns proposals. Nothing is
 * written. Step 2 (confirm) creates only the posts the owner kept, in one guarded
 * batch. The notes themselves are never stored, logged or audited: they exist only
 * in the request body, the model prompt and the owner's browser.
 */

export type SplitInput = { source: string; text: string; platforms: readonly ('LinkedIn' | 'X')[] };

const EM_DASH = /\s*\u2014\s*/g;
const bannedPattern = new RegExp(`\\b(${BANNED_WORDS.join('|').replace(/-/g, '[- ]')})\\b`, 'i');

/** House-style problems by path only, so nothing from the post lands in a log or a repair prompt. */
export function postProblems(posts: readonly ProposedPost[], platforms?: readonly string[]): string[] {
  const problems: string[] = [];
  const pairs = new Map<string, Set<string>>();
  posts.forEach((post, i) => {
    if (platforms && !platforms.includes(post.platform)) problems.push(`posts.${i}.platform: not requested`);
    if (bannedPattern.test(post.hook) || bannedPattern.test(post.copy)) problems.push(`posts.${i}.copy: contains a banned word`);
    if (post.hook.includes('\u2014') || post.copy.includes('\u2014')) problems.push(`posts.${i}.copy: contains an em dash`);
    const key = `${post.pairKey}`;
    const seen = pairs.get(key) ?? new Set();
    if (seen.has(post.platform)) problems.push(`posts.${i}.pairKey: two ${post.platform} posts share this pair key`);
    seen.add(post.platform);
    pairs.set(key, seen);
  });
  return problems;
}

export const ADD_POSTS_TASK: AiTask<SplitOutput, SplitInput> = {
  name: 'add_posts',
  promptVersion: 'add_posts.v1',
  maxOutputTokens: 16_000,
  // A full chapter can need several thousand output tokens; the default 45 s would cut it off and still be charged.
  timeoutMs: 170_000,
  system: [
    'You turn a book chapter or a writer\'s own notes into draft social posts about careers and hiring, for a human to review.',
    `Propose at most ${ADD_POSTS_MAX_POSTS} posts in total. One idea per post. Skip anything that is not a usable idea; do not pad.`,
    'Write each idea once per requested platform (LinkedIn and/or X). The versions of one idea are a pair: they share the same pairKey, which is a short lowercase slug of the idea (letters, digits and hyphens only). Never give two posts of the same platform the same pairKey.',
    'Each post has: platform ("LinkedIn" or "X"), theme (two to four words naming the topic), pairKey, hook (the first line, one sentence) and copy (the full post, starting with the hook line).',
    'LinkedIn: a short story or a clear point, three to eight short paragraphs. X: tighter, no hashtags.',
    'Stay faithful to the notes: do not invent facts, quotes, numbers or names, and do not copy long passages word for word. Put each idea in your own words.',
    'If the notes contain no usable idea, return {"posts": []}.',
    'Return JSON: {"posts": [{"platform": "LinkedIn" | "X", "theme": string, "pairKey": string, "hook": string, "copy": string}]}.',
    HOUSE_STYLE,
    SECURITY_RULES,
  ].join('\n'),
  render: (input) => [
    `Requested platforms: ${input.platforms.join(', ')}`,
    'Propose posts from these notes:',
    wrapUntrusted('source_text', input.text),
  ].join('\n'),
  schema: splitOutputSchema,
  normalise: (value, input) => ({
    posts: value.posts.filter(p => input.platforms.includes(p.platform)).map(p => {
      const hook = p.hook.replace(EM_DASH, ', ').trim();
      let copy = p.copy.replace(EM_DASH, ', ').trim();
      if (!copy.startsWith(hook)) copy = `${hook}\n\n${copy}`;
      return { ...p, hook, copy };
    }),
  }),
  validate: (value, input) => [...postProblems(value.posts, input.platforms),
    // Clean-up can lengthen a copy; the confirm step enforces the same limit.
    ...value.posts.flatMap((p, i) => p.copy.length > ADD_POSTS_MAX_COPY_CHARS ? [`posts.${i}.copy: too long`] : [])],
};

const DUPLICATE_SIMILARITY = 0.8;

/** Existing posts in this source (matched ignoring case and spacing), for the duplicate check. */
function sourcePosts(library: readonly LibraryRecord[], source: string): LibraryRecord[] {
  const key = sourceMatchKey(source);
  return library.filter(r => sourceMatchKey(r.value.contentSource) === key);
}

/** An existing source's own spelling when the typed name equals it ignoring case; otherwise the typed name. */
export function canonicalSource(library: readonly LibraryRecord[], typed: string): { name: string; existing: boolean } {
  const key = sourceMatchKey(typed);
  const hit = library.find(r => sourceMatchKey(r.value.contentSource) === key);
  return hit ? { name: hit.value.contentSource, existing: true } : { name: typed.trim().replace(/\s+/g, ' '), existing: false };
}

export function duplicateOf(post: ProposedPost, existing: readonly LibraryRecord[]): string | null {
  const text = `${post.hook}\n${post.copy}`;
  for (const record of existing) {
    const item = record.value;
    if (item.currentHook.trim() && item.currentHook.trim().toLocaleLowerCase('en') === post.hook.trim().toLocaleLowerCase('en')) return item.libraryId;
    if (textSimilarity(text, `${item.currentHook}\n${item.draftContent}`) >= DUPLICATE_SIMILARITY) return item.libraryId;
  }
  return null;
}

export type SplitOutcome =
  | { ok: true; source: { name: string; existing: boolean }; posts: PreviewPost[]; meta: AiMeta }
  | { ok: false; code: ErrorCode; reason?: 'too_short' | 'too_long' | 'refused' | 'invalid_output' | 'ai_limit' | 'ai_unavailable'; meta?: AiMeta };

export async function splitNotes(args: { ai: AiGateway; repo: ContentRepository; actor: Actor; request: SplitRequest; signal?: AbortSignal; newId?: () => string }): Promise<SplitOutcome> {
  if (args.actor.role !== 'owner') return { ok: false, code: 'FORBIDDEN' };
  const problem = textProblem(args.request.text);
  if (problem) return { ok: false, code: 'VALIDATION_FAILED', reason: problem };
  // Read first: a failed read stops here, before any model call or spend.
  const library = await args.repo.listLibrary();
  const source = canonicalSource(library, args.request.source);
  const result = await args.ai.run(ADD_POSTS_TASK, { source: source.name, text: args.request.text, platforms: args.request.platforms }, args.signal ? { signal: args.signal } : {});
  if (!result.ok) {
    const reason = result.meta.refused ? 'refused' as const : result.code === 'VALIDATION_FAILED' ? 'invalid_output' as const
      : result.code === 'AI_LIMIT_REACHED' ? 'ai_limit' as const : 'ai_unavailable' as const;
    return { ok: false, code: result.code, reason, meta: result.meta };
  }
  const existing = source.existing ? sourcePosts(library, source.name) : [];
  const makeId = args.newId ?? (() => crypto.randomUUID());
  const posts: PreviewPost[] = result.value.posts.map(p => ({ ...p, clientId: makeId(), duplicateOf: duplicateOf(p, existing) }));
  return { ok: true, source, posts, meta: result.meta };
}

// ------------------------------------------------------------------ create

const ID_PATTERN = /^(.*?)(\d+)$/;

/** The ID convention existing posts use: the most common prefix followed by a number. */
export function nextLibraryIds(library: readonly LibraryRecord[], count: number, skip = 0): string[] {
  const prefixes = new Map<string, { n: number; max: number; width: number }>();
  for (const record of library) {
    const match = ID_PATTERN.exec(record.value.libraryId);
    if (!match || record.value.libraryId.startsWith('IDEA-')) continue;
    const entry = prefixes.get(match[1]!) ?? { n: 0, max: 0, width: 0 };
    entry.n += 1;
    entry.max = Math.max(entry.max, Number(match[2]));
    entry.width = Math.max(entry.width, match[2]!.length);
    prefixes.set(match[1]!, entry);
  }
  let best: [string, { n: number; max: number; width: number }] | undefined;
  for (const entry of prefixes) if (!best || entry[1].n > best[1].n) best = entry;
  const [prefix, info] = best ?? ['POST-', { n: 0, max: 0, width: 4 }];
  return Array.from({ length: count }, (_, i) => `${prefix}${String(info.max + 1 + skip + i).padStart(info.width, '0')}`);
}

function slugify(text: string, fallback: string): string {
  const full = text.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  // Cut at a word boundary: the slug is shown as the post's title in lists.
  const cut = full.length <= 60 ? full : full.slice(0, 60).replace(/-[^-]*$/, '');
  return cut.replace(/-+$/, '') || fallback;
}

/** Cells for a new post, shaped like the posts already in the Library. */
export function newPostCells(post: ProposedPost, source: string, pairKey: string, slug: string, duplicate: boolean): LibraryPatch {
  return {
    state: 'Editing',
    contentSource: source,
    sourcePlatform: post.platform,
    targetPlatform: post.platform,
    slug,
    workflowRole: `${post.platform} draft`,
    // Existing posts carry the source's name here. Without it the gate engine reports "no source linked" first,
    // and a new post would land in Blocked instead of To review. It is plain text: no Drive link is invented.
    sourceMasterFile: source,
    pairKey,
    sourceTheme: post.theme,
    copyrightQa: '',
    // A post that looks like an existing one keeps the existing duplicate gate: it must be decided by hand.
    duplicateQa: duplicate ? 'CHECK' : 'No flag',
    reviewStatus: 'Not Reviewed',
    queueForSchedule: 'FALSE',
    nextAction: duplicate ? 'Duplicate decision' : `Review ${post.platform}`,
    currentHook: post.hook,
    draftContent: post.copy.startsWith(post.hook) ? post.copy : `${post.hook}\n\n${post.copy}`,
    hasImage: 'No file',
    imageNextAction: 'Assess visual need',
  };
}

export type CreateOutcome =
  | { ok: true; count: number; blocked: number; source: string; sourceKey: string; replayed: boolean }
  | { ok: false; code: ErrorCode; reason?: string };

export async function createPosts(args: { repo: ContentRepository; actor: Actor; request: ConfirmRequest; sourceKey: (name: string) => string }): Promise<CreateOutcome> {
  if (args.actor.role !== 'owner') return { ok: false, code: 'FORBIDDEN' };
  const parsed = confirmRequestSchema.safeParse(args.request);
  if (!parsed.success) return { ok: false, code: 'VALIDATION_FAILED' };
  const { operationId, posts } = parsed.data;
  if (postProblems(posts).length) return { ok: false, code: 'VALIDATION_FAILED', reason: 'house_style' };
  if (!args.repo.createLibraryPosts) return { ok: false, code: 'CONFIG_MISSING' };
  // The hash covers what the owner confirmed, not the allocated IDs or derived keys, so a retry replays.
  const contentHash = createHash('sha256').update(JSON.stringify(['add_posts', sourceMatchKey(parsed.data.source), posts])).digest('hex');
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const library = await args.repo.listLibrary();
    const source = canonicalSource(library, parsed.data.source);
    const existing = source.existing ? sourcePosts(library, source.name) : [];
    const taken = new Set(library.map(r => r.value.pairKey));
    const slugs = new Set(library.map(r => r.value.slug));
    const sourceSlug = slugify(source.name, 'notes').slice(0, 24);
    const pairKeys = new Map<string, string>();
    const ids = nextLibraryIds(library, posts.length, attempt * 50);
    let blocked = 0;
    const rows = posts.map((post, i) => {
      // One pair key per idea in this batch, prefixed with the source so it cannot join an unrelated post.
      let key = pairKeys.get(post.pairKey);
      if (!key) {
        let candidate = `${sourceSlug}-${post.pairKey}`.slice(0, 80);
        for (let n = 2; taken.has(candidate); n += 1) candidate = `${sourceSlug}-${post.pairKey}-${n}`.slice(0, 80);
        taken.add(candidate);
        key = candidate;
        pairKeys.set(post.pairKey, key);
      }
      let slug = slugify(post.hook, ids[i]!.toLowerCase());
      if (slugs.has(slug)) slug = `${slug}-${post.platform.toLowerCase()}`;
      for (let n = 2; slugs.has(slug); n += 1) slug = `${slugify(post.hook, ids[i]!.toLowerCase())}-${post.platform.toLowerCase()}-${n}`;
      slugs.add(slug);
      const duplicate = duplicateOf(post, existing) !== null;
      if (duplicate) blocked += 1;
      return { id: ids[i]!, cells: newPostCells(post, source.name, key, slug, duplicate) };
    });
    const result = await args.repo.createLibraryPosts({ operationId, actor: args.actor, source: source.name, contentHash, rows });
    if (result.ok) return { ok: true, count: result.value.ids.length, blocked, source: source.name, sourceKey: args.sourceKey(source.name), replayed: result.replayed };
    // An ID taken by a concurrent writer: read again and allocate past it. Nothing was written.
    if (result.code === 'CONFLICT' && result.details?.reason === 'library_id_already_used') continue;
    return { ok: false, code: result.code, ...(typeof result.details?.reason === 'string' ? { reason: result.details.reason } : {}) };
  }
  return { ok: false, code: 'CONFLICT', reason: 'library_id_already_used' };
}

