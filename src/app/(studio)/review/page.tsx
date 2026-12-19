import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AddedNotice } from '@/components/add-posts/added-notice';
import { StatusBanner } from '@/components/shell-status';
import { getServices } from '@/application/container';
import { capabilities } from '@/application/capabilities';
import { loadPostsLibrary } from '@/application/posts-library';
import { CapabilityBanner, ErrorState, GuardedLink, PageHeader, StateView } from '@/components';
import { IdeasView } from '@/components/posts/ideas-view';
import { PostsNavigation } from '@/components/posts/posts-navigation';
import { PostsTable } from '@/components/posts/posts-table';
import { PostsToolbar } from '@/components/posts/posts-toolbar';
import { SourcePicker } from '@/components/posts/source-picker';
import { SourcesColumn, sourceOptions } from '@/components/posts/sources-column';
import { buttonClass } from '@/components/button-styles';
import { isAppError } from '@/domain/errors';
import {
  NONE_VALUE, POSTS_LANES, POSTS_LANE_LABEL, POSTS_PAGE_SIZE, legacyToPostsUrl, parsePostsUrl, postsHref, serializePostsUrl, sourceLabel, type PostsLane,
} from '@/domain/posts-library';
import { requireActor } from '@/lib/auth';
import { serverEnv } from '@/lib/env';

export const metadata: Metadata = { title: 'Posts | Content Studio' };
export const dynamic = 'force-dynamic';

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
/** Keys from the old Posts and Backlog pages. Their presence means the link needs translating. */
const LEGACY_KEYS = ['src', 'target', 'from', 'review', 'duplicate', 'layout', 'status', 'pesto'];

function isLegacy(params: Params): boolean {
  if (LEGACY_KEYS.some((k) => first(params[k]) !== undefined)) return true;
  const lane = first(params.lane);
  return lane !== undefined && !(POSTS_LANES as readonly string[]).includes(lane);
}

/**
 * Posts (CS-099): the whole library on one page, organised by source. The
 * Sources column shows progress per source; the selected source gets a header
 * with "Start reviewing", lane tabs with counts, one filter row and a table
 * grouped by theme. Everything is computed on the server in one pass over one
 * library read (see application/posts-library.ts for the request budget) and
 * only the 50 rows on the page reach the browser.
 */
export default async function PostsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const actor = await requireActor('viewer');
  const params = await searchParams;
  const { repo } = getServices();
  const state = parsePostsUrl(params);

  if (state.view === 'ideas' && !isLegacy(params)) {
    return (
      <div className="md:grid md:grid-cols-[300px_minmax(0,1fr)] md:gap-8">
        <SourcesColumn state={state} sources={null} all={null} ideas={null} archived={null} />
        <div className="min-w-0"><IdeasView params={params} /></div>
      </div>
    );
  }

  let page: Awaited<ReturnType<typeof loadPostsLibrary>>;
  try {
    page = await loadPostsLibrary(repo, state);
  } catch (error) {
    return (
      <>
        <PageHeader title="Posts" description="Check each post, then approve it or ask for changes." />
        <div className="md:grid md:grid-cols-[300px_minmax(0,1fr)] md:gap-8">
          <SourcesColumn state={state} sources={null} all={null} ideas={null} archived={null} />
          <ErrorState code={isAppError(error) ? error.code : 'UNKNOWN'} action={<GuardedLink href={postsHref(state)} className="inline-flex min-h-11 items-center font-semibold underline">Try again</GuardedLink>} />
        </div>
      </>
    );
  }

  // Old Backlog and Posts links: translate once, then the address is the canonical one.
  if (isLegacy(params)) {
    const { state: next, extra } = legacyToPostsUrl(params, page.sourceByKey);
    const q = serializePostsUrl(next);
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    for (const k of ['added', 'held']) { const v = first(params[k]); if (v) q.set(k, v); }
    redirect(q.size ? `/review?${q}` : '/review');
  }

  const { view, rows } = page;
  const sourceName = state.source === undefined ? null : state.source === NONE_VALUE ? '' : state.source;
  const selected = sourceName === null ? null : view.sources.find((s) => s.key === (state.source)) ?? null;
  const headerTotals = sourceName === null ? { total: view.all.total, published: view.all.published, toReview: view.all.toReview } : selected ?? { total: 0, published: 0, toReview: 0 };
  const title = sourceName === null ? 'All posts' : sourceLabel(sourceName);
  const addedParam = first(params.added);
  const added = addedParam && /^\d{1,2}$/.test(addedParam) ? Math.min(Number(addedParam), 40) : 0;
  const heldParam = first(params.held);
  const held = heldParam && /^\d{1,2}$/.test(heldParam) && Number(heldParam) < added ? Number(heldParam) : 0;
  const filtersActive = Boolean(state.platform || state.theme || state.q.trim());
  const laneHref = (lane: PostsLane) => postsHref({ ...state, lane, page: 1 }, new URLSearchParams());
  const pageHref = (n: number) => postsHref({ ...state, page: n }, new URLSearchParams());
  const startHref = view.startId ? postsHref({ source: state.source, lane: 'review' }, new URLSearchParams({ post: view.startId })) : null;
  const nextLane = POSTS_LANES.find((l) => l !== state.lane && view.laneCounts[l] > 0);
  const navQuery = serializePostsUrl(state).toString();
  const rangeStart = (view.page - 1) * POSTS_PAGE_SIZE;
  // What the post panel's queue column shows: this page, in the order of the table. Hook or first line only.
  const queue = {
    heading: POSTS_LANE_LABEL[state.lane],
    source: sourceName === null ? null : sourceLabel(sourceName),
    items: rows.map((r) => ({
      id: r.openId,
      title: r.hook || r.firstLine || r.openId,
      platforms: r.versions.flatMap((v) => (v.platform ? [v.platform] : [])),
      state: POSTS_LANE_LABEL[r.lane],
    })),
  };

  return (
    <>
      <PageHeader title="Posts" description={<span className="max-md:hidden">Every post, organised by source. Open one to edit it, approve it and slot it.</span>} />
      {added > 0 ? <div className="mb-4"><AddedNotice count={added} held={held} /></div> : null}
      <StatusBanner kind="capability"><CapabilityBanner capabilities={capabilities()} /></StatusBanner>
      <div className="mt-4 md:grid md:grid-cols-[300px_minmax(0,1fr)] md:gap-8">
        <SourcePicker options={sourceOptions(view.sources)} />
        <SourcesColumn state={state} sources={view.sources} all={view.all} ideas={page.ideas} archived={view.archived} />
        <div className="mt-4 flex min-w-0 flex-col gap-4 md:mt-0">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold md:text-xl">{state.lane === 'archived' && sourceName === null ? 'Archive' : title}</h2>
              <p className="text-sm text-ink-soft" data-testid="source-summary">
                {headerTotals.total} {headerTotals.total === 1 ? 'post' : 'posts'} · {headerTotals.published} published · {headerTotals.toReview} still to review
              </p>
            </div>
            {startHref && view.startCount > 0 ? <GuardedLink href={startHref} className={buttonClass('primary')}>Start reviewing ({view.startCount})</GuardedLink> : null}
          </header>

          {page.scheduleUnavailable ? (
            <StateView kind="provider_error" title="Content Schedule could not be read" detail="Scheduled and Published counts may be missing until it can be read." nextStep="Reload in a moment." />
          ) : null}

          <nav aria-label="Post lanes">
            <ul className="flex flex-nowrap gap-1.5 overflow-x-auto border-b border-line pb-2">
              {POSTS_LANES.map((l) => (
                <li key={l} className="shrink-0">
                  <GuardedLink href={laneHref(l)} aria-current={l === state.lane ? 'page' : undefined}
                    className={`inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm ${l === state.lane ? 'bg-primary-soft font-semibold text-primary underline decoration-2 underline-offset-4' : 'text-ink-soft hover:bg-card hover:text-ink'}`}>
                    {POSTS_LANE_LABEL[l]}
                    <span className="min-w-6 rounded-full border border-line bg-card px-1.5 text-center text-xs tabular-nums" data-testid={`lane-count-${l}`}>{view.laneCounts[l]}</span>
                  </GuardedLink>
                </li>
              ))}
            </ul>
          </nav>

          <PostsToolbar themes={view.themes} hasThemeNone={view.hasNoTheme} />

          <p className="text-sm text-ink-soft" aria-live="polite" data-testid="result-count">
            {view.total === 0 ? 'No posts here.' : `Showing ${rangeStart + 1} to ${Math.min(rangeStart + POSTS_PAGE_SIZE, view.total)} of ${view.total} in ${POSTS_LANE_LABEL[state.lane]}`}
          </p>

          {view.all.total === 0 ? (
            <StateView announce={false} kind="empty" title="There are no posts yet" detail="Add posts from notes or a chapter and they appear here." nextStep={null} />
          ) : view.total === 0 ? (
            <StateView announce={false} kind={filtersActive ? 'no_match' : 'empty'}
              title={filtersActive ? 'No posts match these filters' : `Nothing ${POSTS_LANE_LABEL[state.lane].toLowerCase()} in ${sourceName === null ? 'the library' : title}`}
              detail={filtersActive ? undefined : nextLane ? `There are ${view.laneCounts[nextLane]} in ${POSTS_LANE_LABEL[nextLane]}.` : undefined}
              nextStep={null}
              action={filtersActive
                ? <GuardedLink href={postsHref({ ...state, platform: undefined, theme: undefined, q: '', page: 1 }, new URLSearchParams())} className="inline-flex min-h-11 items-center font-semibold underline">Clear filters</GuardedLink>
                : nextLane ? <GuardedLink href={laneHref(nextLane)} className="inline-flex min-h-11 items-center font-semibold underline">Show {POSTS_LANE_LABEL[nextLane]}</GuardedLink> : undefined} />
          ) : (
            <>
              <PostsTable rows={rows} lane={state.lane} grouped={state.group !== 'none'} groupTotals={view.groupTotals} canEdit={actor.role === 'owner'} pageOffset={rangeStart} />
              <PostsNavigation ids={rows.map((r) => r.openId)} page={view.page} totalPages={view.totalPages} total={view.total} query={navQuery} queue={queue} />
              {view.totalPages > 1 ? (
                <nav aria-label="Pages" className="flex items-center justify-between gap-2 text-sm">
                  {view.page > 1 ? <GuardedLink href={pageHref(view.page - 1)} className="inline-flex min-h-11 items-center underline">Previous page</GuardedLink> : <span />}
                  <span>Page {view.page} of {view.totalPages}</span>
                  {view.page < view.totalPages ? <GuardedLink href={pageHref(view.page + 1)} className="inline-flex min-h-11 items-center underline">Next page</GuardedLink> : <span />}
                </nav>
              ) : null}
            </>
          )}
          {actor.role === 'owner' && serverEnv().CS_CONTENT_STORE === 'db' ? (
            <p className="text-sm">
              <GuardedLink href="/reconcile#markdown-import" className="underline">Import posts from a Markdown master</GuardedLink>
            </p>
          ) : null}
        </div>
      </div>
    </>
  );
}
