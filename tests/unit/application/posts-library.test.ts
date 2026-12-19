import { describe, expect, it } from 'vitest';
import { loadPostsLibrary, laneOf, scheduleIndex, POSTS_READ_BUDGET } from '@/application/posts-library';
import type { ContentRepository } from '@/application/ports';
import { parsePostsUrl, POSTS_PAGE_SIZE } from '@/domain/posts-library';
import { FakeContentDb, syntheticContentDbSeed } from '@/integrations/supabase/fake-content-db';
import { SupabaseContentRepository } from '@/integrations/supabase/content-repository';
import { SCALE_SOURCES, scaleLibraryRows } from '@/fixtures/synthetic';

/** A repository that counts every call, so the request budget is a measured fact and not a comment. */
function counted(posts: number) {
  const repo = new SupabaseContentRepository(new FakeContentDb(syntheticContentDbSeed(posts)));
  const calls: string[] = [];
  const proxy = new Proxy(repo, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || typeof prop !== 'string') return value;
      return (...args: unknown[]) => { calls.push(prop); return (value as (...a: unknown[]) => unknown).apply(target, args); };
    },
  }) as ContentRepository;
  return { repo: proxy, calls };
}

describe('LIB-5: a 2,000-post library renders its first page from one bounded request', () => {
  // Stated budget: 3 repository reads (library, schedule, queue count), 50 rows built,
  // a page model under 60 KB, and under 1.5 s in process on the fake store.
  const BUDGET = { ...POSTS_READ_BUDGET, payloadBytes: 60_000, milliseconds: 1_500 };

  it('has the size the owner works at', () => {
    expect(scaleLibraryRows(2000).length - 1).toBe(2000);
    expect(new Set(scaleLibraryRows(2000).slice(1).map((r) => r.values[2])).size).toBe(16);
  });

  it('reads once, builds one page of rows and ships a small page model', async () => {
    const { repo, calls } = counted(2000);
    const started = performance.now();
    const page = await loadPostsLibrary(repo, parsePostsUrl({}));
    const elapsed = performance.now() - started;

    const reads = calls.filter((c) => c.startsWith('list') || c.startsWith('get'));
    expect(reads.sort()).toEqual(['listLibrary', 'listQueue', 'listSchedule']);
    expect(reads.length).toBeLessThanOrEqual(BUDGET.repositoryReads);
    expect(calls.filter((c) => c === 'listLibrary')).toHaveLength(1);
    expect(page.rows.length).toBeLessThanOrEqual(BUDGET.rowsRendered);
    expect(page.rows.length).toBe(POSTS_PAGE_SIZE);

    // What reaches the browser: the rows and the counts, never the library.
    const bytes = JSON.stringify({ rows: page.rows, sources: page.view.sources, laneCounts: page.view.laneCounts, groupTotals: page.view.groupTotals }).length;
    expect(bytes).toBeLessThan(BUDGET.payloadBytes);
    expect(elapsed).toBeLessThan(BUDGET.milliseconds);
  });

  it('shows all 16 sources with progress, lane counts that equal the rows, and pages through the lane', async () => {
    const { repo } = counted(2000);
    const first = await loadPostsLibrary(repo, parsePostsUrl({}));
    expect(SCALE_SOURCES.every((s) => first.view.sources.some((x) => x.label === s))).toBe(true);
    expect(first.view.sources.reduce((n, s) => n + s.total, 0)).toBeGreaterThanOrEqual(first.view.all.total); // a pair seen in two sources never double counts
    expect(first.view.total).toBe(first.view.laneCounts.review);
    expect(first.view.totalPages).toBe(Math.ceil(first.view.total / POSTS_PAGE_SIZE));

    const seen = new Set<string>();
    for (let page = 1; page <= first.view.totalPages; page += 1) {
      const { rows } = await loadPostsLibrary(repo, parsePostsUrl({ page: String(page) }));
      expect(rows.length).toBeLessThanOrEqual(POSTS_PAGE_SIZE);
      for (const r of rows) { expect(seen.has(r.key)).toBe(false); seen.add(r.key); }
    }
    expect(seen.size).toBe(first.view.total); // every row exactly once, none lost between pages
  });

  it('search and filters stay inside the same single read', async () => {
    const { repo, calls } = counted(2000);
    const page = await loadPostsLibrary(repo, parsePostsUrl({ source: SCALE_SOURCES[0]!, platform: 'X', q: 'synthetic hook 1', lane: 'approved' }));
    expect(calls.filter((c) => c === 'listLibrary')).toHaveLength(1);
    expect(page.view.total).toBe(page.view.laneCounts.approved);
    for (const row of page.rows) expect(row.versions.every((v) => v.platform === 'X')).toBe(true);
  });

  it('pairs share a row, and a version is in exactly one lane', async () => {
    const { repo } = counted(2000);
    const pages = async (lane: string, totalPages: number) => (await Promise.all(Array.from({ length: totalPages }, (_, i) => loadPostsLibrary(repo, parsePostsUrl({ lane, page: String(i + 1) }))))).flatMap((p) => p.rows);
    const review = await loadPostsLibrary(repo, parsePostsUrl({ lane: 'review' }));
    const approved = await loadPostsLibrary(repo, parsePostsUrl({ lane: 'approved' }));
    const reviewRows = await pages('review', review.view.totalPages);
    expect(reviewRows.some((r) => r.versions.length === 2)).toBe(true);
    const inReview = reviewRows.flatMap((r) => r.versions.map((v) => v.id));
    const inApproved = (await pages('approved', approved.view.totalPages)).flatMap((r) => r.versions.map((v) => v.id));
    expect(inReview.filter((id) => inApproved.includes(id))).toEqual([]);
    // Idea 46 is a pair whose X version was approved: its LinkedIn version is still to review.
    const ideas = await (async () => { const lib = await repo.listLibrary(); return lib.filter((r) => r.value.pairKey === 'syn-scale-46'); })();
    expect(ideas).toHaveLength(2);
    expect(ideas.map((r) => (inReview.includes(r.value.libraryId) ? 'review' : inApproved.includes(r.value.libraryId) ? 'approved' : '?')).sort()).toEqual(['approved', 'review']);
  });
});

describe('lanes come from the review status and the Schedule, with no gate evaluation', () => {
  it('maps Approved, Skipped and everything else to a lane', async () => {
    const repo = new SupabaseContentRepository(new FakeContentDb());
    const library = await repo.listLibrary();
    const lanes = library.map((r) => laneOf(r, null));
    expect(lanes.every((l) => ['review', 'approved', 'archived'].includes(l))).toBe(true);
    expect(new Set(lanes).size).toBeGreaterThan(1);
  });

  it('lets the Schedule win: scheduled until every promoted slot is published', async () => {
    const repo = new SupabaseContentRepository(new FakeContentDb());
    const [library, schedule] = await Promise.all([repo.listLibrary(), repo.listSchedule()]);
    const target = library.find((r) => r.value.reviewStatus.ok && r.value.reviewStatus.value === 'Pending')!;
    const published = schedule.find((r) => r.value.typefullyStatus.ok && r.value.typefullyStatus.value === 'Published')!;
    const planned = schedule.find((r) => !(r.value.typefullyStatus.ok && r.value.typefullyStatus.value === 'Published'))!;
    const lineage = (s: typeof published) => ({ ...s, value: { ...s.value, sourceLink: `https://example.test/x#lib=${target.value.libraryId}` } });
    expect(laneOf(target, scheduleIndex([]))).toBe('review');
    expect(laneOf(target, scheduleIndex([lineage(planned)]))).toBe('scheduled');
    expect(laneOf(target, scheduleIndex([lineage(published)]))).toBe('published');
    expect(laneOf(target, scheduleIndex([lineage(published), lineage(planned)]))).toBe('scheduled');
  });
});
