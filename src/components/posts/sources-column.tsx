import { GuardedLink } from '../guarded-link';
import { postsHref, type PostsUrlState, type SourceSummary } from '@/domain/posts-library';

/**
 * Sources column (desktop, left): All posts, every source with published / total
 * and a thin progress bar (first 8 by size, then "Show N more sources"), then
 * Ideas and Archive. The selected source is `?source=` in the URL. Counts are in
 * post ideas: a LinkedIn and X pair counts once.
 */
const VISIBLE_SOURCES = 8;

function bar(done: number, total: number) {
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return <span aria-hidden="true" className="mt-1 block h-1 w-full overflow-hidden rounded-full bg-paper-alt"><span className="block h-full rounded-full bg-green" style={{ width: `${pct}%` }} /></span>;
}

export function SourcesColumn({ state, sources, all, ideas, archived }: {
  state: PostsUrlState;
  sources: SourceSummary[] | null;
  all: { total: number; published: number } | null;
  ideas: number | null;
  archived: number | null;
}) {
  const link = (change: Partial<PostsUrlState>) => postsHref({ ...state, theme: undefined, page: 1, q: state.q, ...change });
  const current = state.view === 'posts' && state.lane !== 'archived' ? state.source : undefined;
  const row = (active: boolean) => `block rounded-md px-3 py-2 text-sm ${active ? 'bg-primary-soft font-semibold' : 'hover:bg-paper-alt'}`;
  const selectedIndex = sources?.findIndex((s) => s.key === current) ?? -1;
  const visible = sources?.slice(0, VISIBLE_SOURCES) ?? [];
  const more = sources?.slice(VISIBLE_SOURCES) ?? [];
  const item = (s: SourceSummary) => (
    <li key={s.key}>
      <GuardedLink href={link({ source: s.key, lane: state.lane === 'archived' ? 'review' : state.lane })} aria-current={current === s.key ? 'page' : undefined} className={row(current === s.key)} data-source={s.key}>
        <span className="flex items-baseline justify-between gap-2"><span className="min-w-0 truncate">{s.label}</span><span className="shrink-0 text-xs tabular-nums text-ink-soft">{s.published} / {s.total}</span></span>
        {bar(s.published, s.total)}
      </GuardedLink>
    </li>
  );
  return (
    <nav aria-label="Sources" className={`${sources ? 'max-md:hidden ' : 'max-md:mb-4 '}md:sticky md:top-4 md:self-start`}>
      <ul className="space-y-0.5">
        <li>
          <GuardedLink href={link({ source: undefined, lane: state.lane === 'archived' ? 'review' : state.lane })} aria-current={state.view === 'posts' && !current && state.lane !== 'archived' ? 'page' : undefined} className={row(state.view === 'posts' && !current && state.lane !== 'archived')}>
            <span className="flex items-baseline justify-between gap-2"><span>All posts</span>{all ? <span className="text-xs tabular-nums text-ink-soft">{all.published} / {all.total}</span> : null}</span>
            {all ? bar(all.published, all.total) : null}
          </GuardedLink>
        </li>
        {visible.map(item)}
        {more.length > 0 ? (
          <li>
            <details open={selectedIndex >= VISIBLE_SOURCES}>
              <summary className="flex min-h-11 cursor-pointer items-center rounded-md px-3 text-sm font-medium text-ink-soft hover:bg-paper-alt">Show {more.length} more {more.length === 1 ? 'source' : 'sources'}</summary>
              <ul className="space-y-0.5">{more.map(item)}</ul>
            </details>
          </li>
        ) : null}
      </ul>
      <ul className="mt-3 space-y-0.5 border-t border-line pt-3">
        <li><GuardedLink href={postsHref({ view: 'ideas' })} aria-current={state.view === 'ideas' ? 'page' : undefined} className={row(state.view === 'ideas')}><span className="flex justify-between gap-2"><span>Ideas</span>{ideas !== null ? <span className="text-xs tabular-nums text-ink-soft">{ideas}</span> : null}</span></GuardedLink></li>
        {archived !== null ? <li><GuardedLink href={postsHref({ lane: 'archived' })} aria-current={state.view === 'posts' && state.lane === 'archived' ? 'page' : undefined} className={row(state.view === 'posts' && state.lane === 'archived')}><span className="flex justify-between gap-2"><span>Archive</span><span className="text-xs tabular-nums text-ink-soft">{archived}</span></span></GuardedLink></li> : null}
      </ul>
    </nav>
  );
}

export const sourceOptions = (sources: SourceSummary[]) => [{ value: '', label: 'All posts' }, ...sources.map((s) => ({ value: s.key, label: `${s.label} (${s.published} / ${s.total})` }))];
