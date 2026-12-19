import { PLATFORMS, type Platform } from './enums';

/**
 * Posts library (CS-099): one page organised by source, built to stay usable at
 * 2,000 posts. Pure and client-safe. The server reduces every post to a small
 * `PostFacts` record in one pass (no per-post gates, no per-post schedule scans),
 * and everything here (counts, lanes, grouping, search, paging) works on those
 * facts, so a request never grows with the amount of copy it has to render.
 *
 * Counting rule, used everywhere on the page: the unit is one *post idea*. The
 * LinkedIn and X versions of one idea share a pair key and count once; an idea
 * whose versions sit in different lanes counts once in each lane it occupies.
 */

export const POSTS_LANES = ['review', 'approved', 'scheduled', 'published', 'archived'] as const;
export type PostsLane = (typeof POSTS_LANES)[number];
export const POSTS_LANE_LABEL: Record<PostsLane, string> = {
  review: 'To review', approved: 'Approved', scheduled: 'Scheduled', published: 'Published', archived: 'Archived',
};
/** Lower-case word used in group headers, "Theme · 12 to review". */
export const POSTS_LANE_WORD: Record<PostsLane, string> = {
  review: 'to review', approved: 'approved', scheduled: 'scheduled', published: 'published', archived: 'archived',
};
export const DEFAULT_LANE: PostsLane = 'review';

export const POSTS_PAGE_SIZE = 50;
/** URL value for "posts with no source / no theme". */
export const NONE_VALUE = '__none';
export const NO_SOURCE_LABEL = 'No source';
export const NO_THEME_LABEL = 'No theme';

export const POSTS_SORTS = ['score', 'order', 'hook', 'platform', 'pesto', 'template', 'status'] as const;
export type PostsSort = (typeof POSTS_SORTS)[number];
export const POSTS_SORT_LABEL: Record<PostsSort, string> = {
  score: 'Hook score', order: 'List order', hook: 'Hook (A to Z)', platform: 'Platform', pesto: 'PESTO', template: 'Hook template', status: 'Status',
};
export const POSTS_GROUPS = ['theme', 'source', 'platform', 'pesto', 'status', 'none'] as const;
export type PostsGroup = (typeof POSTS_GROUPS)[number];
export const POSTS_GROUP_LABEL: Record<PostsGroup, string> = {
  theme: 'Theme', source: 'Source', platform: 'Platform', pesto: 'PESTO', status: 'Status', none: 'None',
};
export type PostsDirection = 'asc' | 'desc';

/** What the list needs to know about one version of a post. No gates, no screenshots. */
export type PostFacts = {
  id: string;
  /** Sheet or database order, the "existing order". */
  row: number;
  pairKey: string;
  source: string;
  theme: string;
  platform: Platform | null;
  lane: PostsLane;
  hookScore: number | null;
  hook: string;
  /** Full draft copy: only read when a search is active. */
  copy: string;
  pesto: string;
  template: string;
};

export type PostsQuery = {
  /** Source name, `NONE_VALUE` for posts without one, undefined for all posts. */
  source?: string;
  lane: PostsLane;
  platform?: Platform;
  /** Theme name, `NONE_VALUE` for posts without one. */
  theme?: string;
  group: PostsGroup;
  sort: PostsSort;
  dir: PostsDirection;
  q: string;
  page: number;
};

export type SourceSummary = {
  /** Source name; `NONE_VALUE` for the "No source" bucket. */
  key: string;
  label: string;
  total: number;
  published: number;
  toReview: number;
};

export type PostsRow = {
  key: string;
  /** The version the row opens: matches the Platform filter, else the first. */
  lead: PostFacts;
  /** Every version of the idea that is in this selection (lane and filters). */
  versions: PostFacts[];
  group: string;
};

export type PostsView = {
  rows: PostsRow[];
  total: number;
  page: number;
  totalPages: number;
  /** Rows per group over the whole selection, so a group split across pages keeps its full count. */
  groupTotals: Record<string, number>;
  laneCounts: Record<PostsLane, number>;
  /** Everything outside lane/search/theme filters, for the sidebar. */
  sources: SourceSummary[];
  all: { total: number; published: number; toReview: number };
  archived: number;
  /** Themes available inside the current source, for the Theme filter. */
  themes: string[];
  hasNoTheme: boolean;
  /** First post to open for "Start reviewing", in the source's default order. */
  startId: string | null;
  startCount: number;
};

const itemKey = (f: PostFacts) => (f.pairKey ? `p:${f.pairKey}` : `i:${f.id}`);

const collator = new Intl.Collator('en-GB', { numeric: true, sensitivity: 'base' });

export const sourceLabel = (source: string) => source.trim() || NO_SOURCE_LABEL;
const themeOf = (f: PostFacts) => f.theme.trim();

function groupLabel(f: PostFacts, group: PostsGroup): string {
  switch (group) {
    case 'theme': return themeOf(f) || NO_THEME_LABEL;
    case 'source': return f.source.trim() || NO_SOURCE_LABEL;
    case 'platform': return f.platform ?? 'No platform';
    case 'pesto': return f.pesto.trim() || 'No PESTO';
    case 'status': return POSTS_LANE_LABEL[f.lane];
    case 'none': return '';
  }
}
const BLANK_GROUPS = new Set([NO_THEME_LABEL, NO_SOURCE_LABEL, 'No platform', 'No PESTO']);

function sortText(f: PostFacts, sort: PostsSort): string {
  switch (sort) {
    case 'hook': return f.hook.trim();
    case 'platform': return f.platform ?? '';
    case 'pesto': return f.pesto.trim();
    case 'template': return f.template.trim();
    case 'status': return POSTS_LANE_LABEL[f.lane];
    default: return '';
  }
}

export function defaultDirection(sort: PostsSort): PostsDirection {
  return sort === 'score' ? 'desc' : 'asc';
}

function compareRows(a: PostsRow, b: PostsRow, sort: PostsSort, dir: PostsDirection): number {
  if (sort === 'order') return (dir === 'desc' ? -1 : 1) * (a.lead.row - b.lead.row) || collator.compare(a.lead.id, b.lead.id);
  if (sort === 'score') {
    const x = a.lead.hookScore;
    const y = b.lead.hookScore;
    if (x === null || y === null) return x === y ? a.lead.row - b.lead.row : x === null ? 1 : -1; // no score sorts last either way
    return (dir === 'desc' ? y - x : x - y) || a.lead.row - b.lead.row;
  }
  const x = sortText(a.lead, sort);
  const y = sortText(b.lead, sort);
  if (!x || !y) return x === y ? a.lead.row - b.lead.row : x ? -1 : 1; // blanks last either way
  const order = collator.compare(x, y);
  return (dir === 'desc' ? -order : order) || a.lead.row - b.lead.row;
}

function searchMatches(f: PostFacts, needle: string): boolean {
  return f.hook.toLocaleLowerCase('en-GB').includes(needle) || f.copy.toLocaleLowerCase('en-GB').includes(needle);
}

/** Folds versions into one row per idea, in the order the versions arrive. */
function collapse(list: PostFacts[], platform: Platform | undefined, group: PostsGroup): PostsRow[] {
  const rows = new Map<string, PostsRow>();
  for (const f of list) {
    const key = itemKey(f);
    const existing = rows.get(key);
    if (existing) {
      existing.versions.push(f);
      if (platform && f.platform === platform && existing.lead.platform !== platform) existing.lead = f;
    } else rows.set(key, { key, lead: f, versions: [f], group: '' });
  }
  const out = [...rows.values()];
  for (const r of out) r.group = groupLabel(r.lead, group);
  return out;
}

function ordered(rows: PostsRow[], group: PostsGroup, sort: PostsSort, dir: PostsDirection): PostsRow[] {
  return rows.sort((a, b) => {
    if (group !== 'none' && a.group !== b.group) {
      const blankA = BLANK_GROUPS.has(a.group);
      const blankB = BLANK_GROUPS.has(b.group);
      if (blankA !== blankB) return blankA ? 1 : -1; // "No theme" last
      return collator.compare(a.group, b.group);
    }
    return compareRows(a, b, sort, dir);
  });
}

function distinct(list: PostFacts[], pick: (f: PostFacts) => boolean): number {
  const keys = new Set<string>();
  for (const f of list) if (pick(f)) keys.add(itemKey(f));
  return keys.size;
}

/** An idea is published once every one of its versions is. */
function publishedCount(list: PostFacts[]): number {
  const state = new Map<string, boolean>();
  for (const f of list) {
    const k = itemKey(f);
    state.set(k, (state.get(k) ?? true) && f.lane === 'published');
  }
  let n = 0;
  for (const v of state.values()) if (v) n += 1;
  return n;
}

function summarise(list: PostFacts[]) {
  return { total: distinct(list, () => true), published: publishedCount(list), toReview: distinct(list, (f) => f.lane === 'review') };
}

const sourceMatches = (f: PostFacts, source: string | undefined) =>
  source === undefined || (source === NONE_VALUE ? f.source.trim() === '' : f.source.trim() === source);

/**
 * The whole page model for one request. One pass to group the sources, one pass
 * per filter stage, one sort of the (already filtered) rows, then a page slice.
 * Nothing here calls a repository.
 */
export function computePostsLibrary(facts: readonly PostFacts[], query: PostsQuery): PostsView {
  // Sidebar: every source with its progress, regardless of the current filters.
  const bySource = new Map<string, PostFacts[]>();
  for (const f of facts) {
    const key = f.source.trim() || NONE_VALUE;
    const list = bySource.get(key);
    if (list) list.push(f); else bySource.set(key, [f]);
  }
  const sources: SourceSummary[] = [...bySource.entries()].map(([key, list]) => ({ key, label: sourceLabel(key === NONE_VALUE ? '' : key), ...summarise(list) }))
    .sort((a, b) => (b.total - a.total) || collator.compare(a.label, b.label));
  const archived = distinct([...facts], (f) => f.lane === 'archived');

  const inSource = facts.filter((f) => sourceMatches(f, query.source));
  const themes = [...new Set(inSource.map(themeOf).filter(Boolean))].sort(collator.compare);
  const needle = query.q.trim().toLocaleLowerCase('en-GB');
  const selected = inSource.filter((f) =>
    (!query.platform || f.platform === query.platform) &&
    (!query.theme || (query.theme === NONE_VALUE ? themeOf(f) === '' : themeOf(f) === query.theme)) &&
    (!needle || searchMatches(f, needle)));

  const laneCounts = Object.fromEntries(POSTS_LANES.map((l) => [l, 0])) as Record<PostsLane, number>;
  const seen = new Set<string>();
  for (const f of selected) {
    const k = `${f.lane}|${itemKey(f)}`;
    if (!seen.has(k)) { seen.add(k); laneCounts[f.lane] += 1; }
  }

  const rows = ordered(collapse(selected.filter((f) => f.lane === query.lane), query.platform, query.group), query.group, query.sort, query.dir);
  const groupTotals: Record<string, number> = {};
  for (const r of rows) groupTotals[r.group] = (groupTotals[r.group] ?? 0) + 1;
  const totalPages = Math.max(1, Math.ceil(rows.length / POSTS_PAGE_SIZE));
  const page = Math.min(Math.max(query.page, 1), totalPages);

  // "Start reviewing": the source's own order (theme groups, best hook first), whatever the owner has filtered to.
  const startRows = ordered(collapse(inSource.filter((f) => f.lane === 'review'), undefined, 'theme'), 'theme', 'score', 'desc');

  const all = summarise([...facts]);
  return {
    rows: rows.slice((page - 1) * POSTS_PAGE_SIZE, page * POSTS_PAGE_SIZE),
    total: rows.length, page, totalPages, groupTotals, laneCounts, sources,
    all: { total: all.total, published: all.published, toReview: all.toReview },
    archived, themes, hasNoTheme: inSource.some((f) => themeOf(f) === ''),
    startId: startRows[0]?.lead.id ?? null,
    startCount: startRows.length,
  };
}

// ---------------------------------------------------------------- URL state

type Source = URLSearchParams | Record<string, string | string[] | undefined>;
function read(source: Source, key: string): string | undefined {
  if (source instanceof URLSearchParams) return source.get(key) ?? undefined;
  const v = source[key];
  return typeof v === 'string' ? v : Array.isArray(v) ? v[0] : undefined;
}
const oneOf = <T extends string>(list: readonly string[], raw: string | undefined): T | undefined => (raw && list.includes(raw) ? (raw as T) : undefined);
const MAX_FREE = 120;
const free = (raw: string | undefined) => (raw && raw.length <= MAX_FREE ? raw : undefined);

export type PostsUrlState = {
  view: 'posts' | 'ideas';
  source?: string;
  lane: PostsLane;
  platform?: Platform;
  theme?: string;
  group: PostsGroup;
  sort: PostsSort;
  dir: PostsDirection;
  q: string;
  page: number;
};

export function parsePostsUrl(source: Source): PostsUrlState {
  const sort = oneOf<PostsSort>(POSTS_SORTS, read(source, 'sort')) ?? 'score';
  const page = Number(read(source, 'page'));
  const q = (read(source, 'q') ?? '').slice(0, 80);
  return {
    view: read(source, 'view') === 'ideas' ? 'ideas' : 'posts',
    source: free(read(source, 'source')),
    lane: oneOf<PostsLane>(POSTS_LANES, read(source, 'lane')) ?? DEFAULT_LANE,
    platform: oneOf<Platform>(PLATFORMS, read(source, 'platform')),
    theme: free(read(source, 'theme')),
    group: oneOf<PostsGroup>(POSTS_GROUPS, read(source, 'group')) ?? 'theme',
    sort,
    dir: oneOf<PostsDirection>(['asc', 'desc'], read(source, 'dir')) ?? defaultDirection(sort),
    q,
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

/** Defaults are left out so `/review` stays `/review`. Unrelated params (such as `post`) in `base` are kept. */
export function serializePostsUrl(state: Partial<PostsUrlState>, base: URLSearchParams = new URLSearchParams()): URLSearchParams {
  const out = new URLSearchParams(base.toString());
  for (const key of ['view', 'source', 'lane', 'platform', 'theme', 'group', 'sort', 'dir', 'q', 'page']) out.delete(key);
  if (state.view === 'ideas') out.set('view', 'ideas');
  if (state.source) out.set('source', state.source);
  if (state.lane && state.lane !== DEFAULT_LANE) out.set('lane', state.lane);
  if (state.platform) out.set('platform', state.platform);
  if (state.theme) out.set('theme', state.theme);
  if (state.group && state.group !== 'theme') out.set('group', state.group);
  const sort = state.sort ?? 'score';
  if (sort !== 'score') out.set('sort', sort);
  if (state.dir && state.dir !== defaultDirection(sort)) out.set('dir', state.dir);
  if (state.q?.trim()) out.set('q', state.q.trim().slice(0, 80));
  if (state.page && state.page > 1) out.set('page', String(state.page));
  return out;
}

export const postsHref = (state: Partial<PostsUrlState>, base?: URLSearchParams) => {
  const q = serializePostsUrl(state, base).toString();
  return q ? `/review?${q}` : '/review';
};

// ---------------------------------------------------------------- old links

const LEGACY_STATUS_LANE: Record<string, PostsLane> = {
  Approved: 'approved', 'Schedule requested': 'approved', 'Ready to schedule': 'approved', Skipped: 'archived',
  Scheduled: 'scheduled', 'In schedule': 'scheduled', 'Ready for Typefully': 'scheduled', Published: 'published',
};
const own = <T,>(map: Record<string, T>, key: string | undefined): T | undefined => (key !== undefined && Object.hasOwn(map, key) ? map[key] : undefined);
const LEGACY_SORT: Record<string, PostsSort> = {
  sheet: 'order', source: 'order', platform: 'platform', pesto: 'pesto', hookTemplate: 'template', hook: 'hook', status: 'status', approved: 'status',
};
const LEGACY_GROUP: Record<string, PostsGroup> = { source: 'source', platform: 'platform', pesto: 'pesto', status: 'status' };
/** Old `/review?lane=` tab names. Names that no longer exist land on To review. */
const LEGACY_LANE: Record<string, PostsLane> = {
  review: 'review', clean: 'review', image: 'review', blocked: 'review', duplicate: 'review',
  ready: 'approved', approved: 'approved', scheduled: 'scheduled', published: 'published',
};

/**
 * Old Backlog (`/backlog?source=&platform=&status=&sort=&dir=&group=&view=ideas&post=`) and old
 * Posts (`/review?lane=&target=&src=`) filters, as the equivalent Posts library state.
 * `sourceNames` resolves the old hashed `src=` value back to a source name.
 */
export function legacyToPostsUrl(params: Source, sourceByKey: (key: string) => string | undefined = () => undefined): { state: Partial<PostsUrlState>; extra: Record<string, string> } {
  const extra: Record<string, string> = {};
  for (const key of ['post', 'queue', 'slot']) {
    const value = read(params, key);
    if (value && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)) extra[key] = value;
  }
  if (read(params, 'view') === 'ideas') {
    const approved = read(params, 'approved');
    if (approved === 'yes' || approved === 'no') extra.approved = approved;
    return { state: { view: 'ideas', source: free(read(params, 'source')), platform: oneOf<Platform>(PLATFORMS, read(params, 'platform')) }, extra };
  }
  const src = read(params, 'src');
  const status = read(params, 'status');
  const laneRaw = read(params, 'lane');
  const sortRaw = read(params, 'sort');
  const sort = own(LEGACY_SORT, sortRaw);
  const dir = oneOf<PostsDirection>(['asc', 'desc'], read(params, 'dir'));
  const parsedLane = oneOf<PostsLane>(POSTS_LANES, laneRaw);
  return {
    state: {
      source: free(read(params, 'source')) ?? (src ? sourceByKey(src) : undefined),
      platform: oneOf<Platform>(PLATFORMS, read(params, 'platform') ?? read(params, 'target')),
      lane: parsedLane ?? own(LEGACY_LANE, laneRaw) ?? (status ? own(LEGACY_STATUS_LANE, status) ?? 'review' : DEFAULT_LANE),
      sort: sort ?? 'score',
      dir: sort && dir ? dir : undefined,
      group: own(LEGACY_GROUP, read(params, 'group')) ?? 'theme',
      q: '',
    },
    extra,
  };
}

// ---------------------------------------------------------------- what a row shows

/** Everything the table needs for one row. Built only for the 50 rows on the page. */
export type PostsRowView = {
  key: string;
  /** The version the row opens (`?post=`), and its revision for bulk image actions. */
  openId: string;
  revision: string;
  template: string;
  alternatives: string;
  group: string;
  hook: string;
  firstLine: string;
  hookScore: number | null;
  image: import('./next-steps').Thumb;
  /** One chip per version: platform and the lane that version is in. */
  versions: { id: string; platform: Platform | null; lane: PostsLane }[];
  lane: PostsLane;
  source: string;
};
