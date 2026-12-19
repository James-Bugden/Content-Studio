import { describe, expect, it } from 'vitest';
import {
  NONE_VALUE, POSTS_PAGE_SIZE, computePostsLibrary, legacyToPostsUrl, parsePostsUrl, postsHref, serializePostsUrl,
  type PostFacts, type PostsQuery,
} from '@/domain/posts-library';

let n = 0;
function post(over: Partial<PostFacts> = {}): PostFacts {
  n += 1;
  return { id: `P${String(n).padStart(4, '0')}`, row: n, pairKey: '', source: 'Book A', theme: 'Offers', platform: 'LinkedIn', lane: 'review', hookScore: null, hook: `Hook ${n}`, copy: `Body ${n}`, pesto: '', template: '', ...over };
}
const query = (over: Partial<PostsQuery> = {}): PostsQuery => ({ lane: 'review', group: 'theme', sort: 'score', dir: 'desc', q: '', page: 1, ...over });

describe('LIB-3: lanes, filters, grouping, search and paging combine, and counts match the rows', () => {
  const facts = [
    post({ source: 'Book A', theme: 'Offers', hookScore: 8, lane: 'review', hook: 'Anchor the offer' }),
    post({ source: 'Book A', theme: 'Offers', hookScore: 9, lane: 'review', hook: 'Name your range' }),
    post({ source: 'Book A', theme: 'Timing', hookScore: 7, lane: 'approved' }),
    post({ source: 'Book A', theme: '', lane: 'review', platform: 'X' }),
    post({ source: 'Book B', theme: 'Offers', lane: 'published' }),
    post({ source: 'Book B', theme: 'Scope', lane: 'archived' }),
    post({ source: '', theme: 'Scope', lane: 'review' }),
  ];

  it('counts every lane for the selection, and the rows of a lane equal its count', () => {
    for (const lane of ['review', 'approved', 'published', 'archived', 'scheduled'] as const) {
      const v = computePostsLibrary(facts, query({ lane, source: 'Book A' }));
      expect(v.total).toBe(v.laneCounts[lane]);
    }
    const v = computePostsLibrary(facts, query({ source: 'Book A' }));
    expect(v.laneCounts).toEqual({ review: 3, approved: 1, scheduled: 0, published: 0, archived: 0 });
  });

  it('puts posts without a source in a No source bucket and without a theme in No theme (last)', () => {
    const none = computePostsLibrary(facts, query({ source: NONE_VALUE }));
    expect(none.rows).toHaveLength(1);
    expect(none.sources.find((s) => s.key === NONE_VALUE)?.label).toBe('No source');
    const a = computePostsLibrary(facts, query({ source: 'Book A' }));
    expect(a.rows.map((r) => r.group)).toEqual(['Offers', 'Offers', 'No theme']);
    expect(a.groupTotals).toEqual({ Offers: 2, 'No theme': 1 });
  });

  it('orders by hook score (best first, unscored last) inside a theme, then by existing order', () => {
    const a = computePostsLibrary(facts, query({ source: 'Book A', theme: 'Offers' }));
    expect(a.rows.map((r) => r.lead.hook)).toEqual(['Name your range', 'Anchor the offer']);
    const flipped = computePostsLibrary(facts, query({ source: 'Book A', theme: 'Offers', dir: 'asc' }));
    expect(flipped.rows.map((r) => r.lead.hook)).toEqual(['Anchor the offer', 'Name your range']);
  });

  it('filters by platform, theme and search over hook and copy together, inside the selection', () => {
    expect(computePostsLibrary(facts, query({ platform: 'X', source: 'Book A' })).total).toBe(1);
    expect(computePostsLibrary(facts, query({ theme: 'Offers', source: 'Book A' })).total).toBe(2);
    expect(computePostsLibrary(facts, query({ q: 'RANGE', source: 'Book A' })).rows.map((r) => r.lead.hook)).toEqual(['Name your range']);
    expect(computePostsLibrary(facts, query({ q: 'Body 4' })).total).toBe(1); // copy, not only hook
    const none = computePostsLibrary(facts, query({ q: 'no such words anywhere' }));
    expect(none.total).toBe(0);
    expect(none.laneCounts.review).toBe(0);
    // Search narrows the lane counts too, so the tabs always describe the rows.
    expect(computePostsLibrary(facts, query({ q: 'range' })).laneCounts).toMatchObject({ review: 1, approved: 0 });
  });

  it('reports progress per source and overall, biggest first', () => {
    const v = computePostsLibrary(facts, query());
    expect(v.sources.map((s) => [s.label, s.published, s.total])).toEqual([['Book A', 0, 4], ['Book B', 1, 2], ['No source', 0, 1]]);
    expect(v.all).toEqual({ total: 7, published: 1, toReview: 4 });
    expect(v.archived).toBe(1);
  });

  it('pages at 50, keeps group totals across pages and clamps a page past the end', () => {
    const many = Array.from({ length: 130 }, (_, i) => post({ theme: i < 70 ? 'Big' : 'Small', source: 'Book P' }));
    const p2 = computePostsLibrary(many, query({ source: 'Book P', page: 2 }));
    expect(p2.rows).toHaveLength(POSTS_PAGE_SIZE);
    expect(p2.totalPages).toBe(3);
    expect(p2.groupTotals).toEqual({ Big: 70, Small: 60 });
    expect(p2.rows[0]!.group).toBe('Big'); // Big continues onto page 2
    const past = computePostsLibrary(many, query({ source: 'Book P', page: 99 }));
    expect(past.page).toBe(3);
    expect(past.rows).toHaveLength(30);
  });

  it('start reviewing opens the first to-review post of the source in its own order', () => {
    const v = computePostsLibrary(facts, query({ source: 'Book A', lane: 'approved', q: 'zzz' }));
    expect(v.startCount).toBe(3); // ignores the lane tab and the filters the owner has set
    expect(v.startId).toBe(computePostsLibrary(facts, query({ source: 'Book A' })).rows[0]!.lead.id);
  });

  it('groups by another field, or not at all', () => {
    const none = computePostsLibrary(facts, query({ group: 'none', source: 'Book A' }));
    expect(none.rows.every((r) => r.group === '')).toBe(true);
    const platform = computePostsLibrary(facts, query({ group: 'platform', source: 'Book A' }));
    expect(new Set(platform.rows.map((r) => r.group))).toEqual(new Set(['LinkedIn', 'X']));
  });
});

describe('LIB-4: the LinkedIn and X versions of one idea are one row', () => {
  const li = post({ pairKey: 'idea-1', platform: 'LinkedIn', hook: 'LinkedIn hook' });
  const x = post({ pairKey: 'idea-1', platform: 'X', hook: 'X hook' });
  const single = post({ platform: 'X', pairKey: '' });

  it('shares one row with both versions and counts the idea once', () => {
    const v = computePostsLibrary([li, x, single], query());
    expect(v.total).toBe(2);
    expect(v.rows[0]!.versions.map((f) => f.platform).sort()).toEqual(['LinkedIn', 'X']);
    expect(v.laneCounts.review).toBe(2);
    expect(v.sources[0]!.total).toBe(2);
  });

  it('opens the version that matches the Platform filter, else the first', () => {
    expect(computePostsLibrary([li, x], query()).rows[0]!.lead.id).toBe(li.id);
    const filtered = computePostsLibrary([li, x], query({ platform: 'X' }));
    expect(filtered.rows).toHaveLength(1);
    expect(filtered.rows[0]!.lead.id).toBe(x.id);
    expect(filtered.rows[0]!.versions).toHaveLength(1); // the filter hides the other version
  });

  it('shows a pair whose versions are in different lanes in each lane, with only the versions there', () => {
    const approvedX = { ...x, lane: 'approved' as const };
    const review = computePostsLibrary([li, approvedX], query({ lane: 'review' }));
    const approved = computePostsLibrary([li, approvedX], query({ lane: 'approved' }));
    expect(review.rows.map((r) => r.versions.map((f) => f.id))).toEqual([[li.id]]);
    expect(approved.rows.map((r) => r.versions.map((f) => f.id))).toEqual([[approvedX.id]]);
    expect(review.laneCounts).toMatchObject({ review: 1, approved: 1 });
    expect(review.sources[0]).toMatchObject({ total: 1, published: 0, toReview: 1 });
  });
});

describe('URL state', () => {
  it('round-trips, leaving defaults out so /review stays /review', () => {
    expect(postsHref({})).toBe('/review');
    const state = parsePostsUrl(new URLSearchParams('source=Book+A&lane=approved&platform=X&theme=Offers&group=platform&sort=hook&dir=desc&q=range&page=3'));
    expect(state).toMatchObject({ source: 'Book A', lane: 'approved', platform: 'X', theme: 'Offers', group: 'platform', sort: 'hook', dir: 'desc', q: 'range', page: 3 });
    expect(parsePostsUrl(serializePostsUrl(state))).toEqual(state);
  });

  it('drops unknown enum values and keeps unrelated params such as post', () => {
    expect(parsePostsUrl({ lane: 'nope', platform: 'Myspace', sort: 'x', group: 'y', page: '-2' })).toMatchObject({ lane: 'review', platform: undefined, group: 'theme', sort: 'score', dir: 'desc', page: 1 });
    expect(serializePostsUrl({ lane: 'review' }, new URLSearchParams('post=SYN-L001&page=4')).toString()).toBe('post=SYN-L001');
  });
});

describe('LIB-1: old Backlog and Posts links land on the equivalent view', () => {
  it('maps source, platform, status, sort and group', () => {
    const { state } = legacyToPostsUrl({ source: 'Book A', platform: 'X', status: 'Skipped', sort: 'hookTemplate', dir: 'desc', group: 'pesto' });
    expect(state).toMatchObject({ source: 'Book A', platform: 'X', lane: 'archived', sort: 'template', dir: 'desc', group: 'pesto' });
    expect(legacyToPostsUrl({ status: 'Schedule requested' }).state.lane).toBe('approved');
    expect(legacyToPostsUrl({ status: 'Drafting' }).state.lane).toBe('review');
  });

  it('keeps ?view=ideas as the Ideas view and a deep-linked post', () => {
    expect(legacyToPostsUrl({ view: 'ideas', source: 'Ideas A', approved: 'yes' })).toEqual({ state: { view: 'ideas', source: 'Ideas A', platform: undefined }, extra: { approved: 'yes' } });
    expect(legacyToPostsUrl({ post: 'SYN-L001', source: 'B' }).extra).toEqual({ post: 'SYN-L001' });
  });

  it('maps old Posts links: lane tabs, target platform and the hashed source key', () => {
    const { state } = legacyToPostsUrl({ lane: 'ready', target: 'LinkedIn', src: 'abcd1234' }, (k) => (k === 'abcd1234' ? 'Book A' : undefined));
    expect(state).toMatchObject({ lane: 'approved', platform: 'LinkedIn', source: 'Book A' });
    expect(legacyToPostsUrl({ lane: 'image' }).state.lane).toBe('review');
  });

  it('maps the old readiness statuses, keeps queue and slot panel links, and ignores prototype keys', () => {
    expect(legacyToPostsUrl({ status: 'Ready to schedule' }).state.lane).toBe('approved');
    expect(legacyToPostsUrl({ status: 'In schedule' }).state.lane).toBe('scheduled');
    expect(legacyToPostsUrl({ status: 'Published' }).state.lane).toBe('published');
    expect(legacyToPostsUrl({ view: 'ideas', queue: 'IDEA-BL-0001' }).extra).toEqual({ queue: 'IDEA-BL-0001' });
    expect(legacyToPostsUrl({ queue: '<script>' }).extra).toEqual({});
    const hostile = legacyToPostsUrl({ sort: 'constructor', group: 'toString', lane: '__proto__', status: 'hasOwnProperty' }).state;
    expect(hostile).toMatchObject({ sort: 'score', group: 'theme', lane: 'review' });
  });
});
