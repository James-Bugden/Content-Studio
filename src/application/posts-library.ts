import 'server-only';
import type { LibraryRecord, ScheduleRecord } from '@/domain/records';
import { thumbFor } from '@/domain/next-steps';
import {
  computePostsLibrary, NONE_VALUE, type PostFacts, type PostsLane, type PostsQuery, type PostsRowView, type PostsUrlState, type PostsView,
} from '@/domain/posts-library';
import { sourceKey } from './review';
import { lineageLibraryId } from './lineage';
import type { ContentRepository } from './ports';

/**
 * Posts library read (CS-099).
 *
 * Request budget (asserted in tests/unit/application/posts-library.test.ts):
 *  - exactly three repository reads, all started together: Content Library,
 *    Schedule and Content Queue (for the Ideas count). No read per post.
 *  - one pass over the library to reduce it to `PostFacts`, one pass over the
 *    schedule to find which posts were scheduled or published.
 *  - at most `POSTS_PAGE_SIZE` (50) rows are turned into view models (image state,
 *    first line); every other post stays a small facts record on the server.
 * The browser never receives the library, only the page and the counts.
 */
export const POSTS_READ_BUDGET = { repositoryReads: 3, rowsRendered: 50 } as const;

export type PostsLibraryPage = {
  view: PostsView;
  rows: PostsRowView[];
  ideas: number | null;
  scheduleUnavailable: boolean;
  /** Source names by the old hashed `src=` key, so old Posts links still resolve. */
  sourceByKey: (key: string) => string | undefined;
};

type Scheduled = { allPublished: boolean };

/** Which posts the Schedule says were promoted, and whether all of those slots are published. One pass. */
export function scheduleIndex(schedule: readonly ScheduleRecord[]): Map<string, Scheduled> {
  const index = new Map<string, Scheduled>();
  for (const r of schedule) {
    const id = lineageLibraryId(r.value.sourceLink);
    if (!id) continue;
    const published = r.value.typefullyStatus.ok && r.value.typefullyStatus.value === 'Published';
    const current = index.get(id);
    index.set(id, { allPublished: (current?.allPublished ?? true) && published });
  }
  return index;
}

export function laneOf(record: LibraryRecord, scheduled: Map<string, Scheduled> | null): PostsLane {
  const item = record.value;
  const slot = scheduled?.get(item.libraryId);
  if (slot) return slot.allPublished ? 'published' : 'scheduled';
  const status = item.reviewStatus.ok ? item.reviewStatus.value : null;
  if (status === 'Skipped') return 'archived';
  if (status === 'Approved') return 'approved';
  return 'review';
}

export function postFacts(library: readonly LibraryRecord[], schedule: readonly ScheduleRecord[] | null): PostFacts[] {
  const scheduled = schedule ? scheduleIndex(schedule) : null;
  return library.map((record) => {
    const v = record.value;
    return {
      id: v.libraryId, row: record.row, pairKey: v.pairKey.trim(), source: v.contentSource, theme: v.sourceTheme,
      platform: v.targetPlatform.ok ? v.targetPlatform.value : null, lane: laneOf(record, scheduled),
      hookScore: v.hookScore, hook: v.currentHook, copy: v.draftContent, pesto: v.pesto, template: v.hookTemplate,
    };
  });
}

export function queryOf(state: PostsUrlState): PostsQuery {
  return { source: state.source, lane: state.lane, platform: state.platform, theme: state.theme, group: state.group, sort: state.sort, dir: state.dir, q: state.q, page: state.page };
}

function firstLine(copy: string, hook: string): string {
  const skip = hook.trim();
  for (const line of copy.split('\n')) {
    const t = line.trim();
    if (t && t !== skip) return t.length > 160 ? `${t.slice(0, 159)}…` : t;
  }
  return '';
}

export function rowViews(view: PostsView, records: ReadonlyMap<string, LibraryRecord>): PostsRowView[] {
  return view.rows.map((row) => {
    const lead = records.get(row.lead.id)!;
    return {
      key: row.key, openId: row.lead.id, revision: lead.revision, group: row.group,
      template: lead.value.hookTemplate.trim(), alternatives: lead.value.hookAlternatives.slice(0, 600),
      hook: lead.value.currentHook.trim(), firstLine: firstLine(lead.value.draftContent, lead.value.currentHook), hookScore: lead.value.hookScore,
      image: thumbFor(lead.value.libraryId, lead.value),
      versions: row.versions.map((f) => ({ id: f.id, platform: f.platform, lane: f.lane })),
      lane: row.lead.lane, source: row.lead.source.trim(),
    };
  });
}

export async function loadPostsLibrary(repo: ContentRepository, state: PostsUrlState): Promise<PostsLibraryPage> {
  const [library, schedule, queue] = await Promise.all([
    repo.listLibrary(),
    repo.listSchedule().catch(() => null),
    repo.listQueue().then((rows) => rows.length).catch(() => null),
  ]);
  const view = computePostsLibrary(postFacts(library, schedule), queryOf(state));
  const wanted = new Set(view.rows.map((r) => r.lead.id));
  const records = new Map(library.filter((r) => wanted.has(r.value.libraryId)).map((r) => [r.value.libraryId, r] as const));
  const names = new Map(view.sources.filter((s) => s.key !== NONE_VALUE).map((s) => [sourceKey(s.key), s.key] as const));
  return { view, rows: rowViews(view, records), ideas: queue, scheduleUnavailable: schedule === null, sourceByKey: (key) => names.get(key) };
}
