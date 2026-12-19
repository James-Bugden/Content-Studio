import Link from 'next/link';
import { getServices } from '@/application/container';
import { loadBacklogOptions, loadBacklogGroups, paginateBacklogGroups, type BacklogFilters } from '@/application/backlog';
import { ErrorState, PageHeader, StateView } from '@/components';
import { BacklogGroupTable } from '@/components/backlog/backlog-group-table';
import { FilterBar } from '@/components/filter-bar';
import { parseBacklogUrl } from '@/domain/backlog-url';
import { isAppError, type ErrorCode } from '@/domain/errors';
import { requireActor } from '@/lib/auth';

type Params = Record<string, string | string[] | undefined>;
function one(params: Params, key: string): string | undefined { return typeof params[key] === 'string' ? params[key] : undefined; }
function safeErrorCode(error: unknown): ErrorCode {
  return isAppError(error) ? error.code : 'UNKNOWN';
}

/**
 * Ideas view (`/review?view=ideas`): ideas still in Content Queue, before they
 * become posts. Moved here from the old Backlog page unchanged; the Posts library
 * links to it from the sources column.
 */
export async function IdeasView({ params }: { params: Params }) {
  const { repo } = getServices();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
  }
  const retryHref = query.size ? `/review?${query}` : '/review';
  const urlState = parseBacklogUrl(params);
  const actor = await requireActor('viewer');
  // Ideas remain in Content Queue; read that tab once for rows and filters.
  let queue: Awaited<ReturnType<typeof repo.listQueue>>;
  try {
    queue = await repo.listQueue();
  } catch (error) {
    return <><PageHeader title="Ideas" description="Ideas, before they become posts." /><ErrorState code={safeErrorCode(error)} action={<a href={retryHref} className="inline-flex min-h-11 items-center font-semibold underline">Try again</a>} /></>;
  }
  const approvedRaw = one(params, 'approved');
  const filters: BacklogFilters = { source: urlState.source, platform: urlState.platform, approved: approvedRaw === 'yes' ? true : approvedRaw === 'no' ? false : undefined };
  const [groups, options] = await Promise.all([loadBacklogGroups(repo, filters, queue), loadBacklogOptions(repo, queue)]);
  const paged = paginateBacklogGroups(groups, urlState.page);
  const total = paged.total;
  const pageHref = (target: number) => {
    const next = new URLSearchParams(query);
    if (target > 1) next.set('page', String(target)); else next.delete('page');
    return `/review?${next}`;
  };
  return (
    <>
      <PageHeader title="Ideas" description="Ideas, before they become posts." />
      <nav aria-label="Posts views" className="mb-4 flex gap-3 text-sm"><Link className="text-primary underline" href="/review">Posts</Link><span aria-current="page" className="font-semibold">Ideas ({queue.length})</span></nav>
      <FilterBar filters={[
        { key: 'source', label: 'Content Source', options: options.sources.map((s) => ({ value: s, label: s })) },
        { key: 'platform', label: 'Platform', control: 'chips', options: options.platforms.map((p) => ({ value: p, label: p })) },
        { key: 'approved', label: 'Approved', options: [{ value: 'yes', label: 'Approved' }, { value: 'no', label: 'Not yet approved' }] },
      ]} variant="toolbar" collapseAll />
      {total === 0 ? <StateView kind={queue.length ? 'no_match' : 'empty'} detail={queue.length ? 'No ideas match these filters.' : 'No ideas yet.'} nextStep={queue.length ? undefined : null} /> :
        <ul className="flex flex-col gap-3">{paged.groups.map((group) => <li key={group.source}>
          <details key={`${group.source}-${filters.source ?? ''}-${filters.platform ?? ''}-${filters.approved ?? ''}`} open={Boolean(filters.source || filters.platform || filters.approved !== undefined)} className="group rounded-lg border border-line bg-card"><summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 px-4 py-2 text-sm marker:hidden [&::-webkit-details-marker]:hidden"><span aria-hidden="true" className="inline-block text-ink-soft transition-transform duration-150 group-open:rotate-90">▸</span><span className="font-semibold">{group.source}</span><span className="text-ink-soft">({group.total} {group.total === 1 ? 'idea' : 'ideas'})</span></summary>
            <BacklogGroupTable source={group.source} canEdit={actor.role === 'owner'} pestoOptions={options.pestoStages} hookTemplateOptions={options.hookTemplates} items={group.items.map((item) => ({ libraryId: item.libraryId, revision: item.revision, hook: item.hook, reviewStatus: item.reviewStatus, pesto: item.pesto, platform: item.platform, hookTemplate: item.hookTemplate, preview: item.draftContent.slice(0, 240) }))} />
          </details>
        </li>)}</ul>}
      {paged.totalPages > 1 ? <nav aria-label="Ideas pages" className="mt-3 flex items-center justify-between text-sm">
        {paged.page > 1 ? <a className="min-h-11 py-3 text-primary underline" href={pageHref(paged.page - 1)}>Previous page</a> : <span />}
        <span>Page {paged.page} / {paged.totalPages}</span>
        {paged.page < paged.totalPages ? <a className="min-h-11 py-3 text-primary underline" href={pageHref(paged.page + 1)}>Next page</a> : <span />}
      </nav> : null}
    </>
  );
}
