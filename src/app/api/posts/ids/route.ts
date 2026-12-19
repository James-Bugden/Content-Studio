import { getServices } from '@/application/container';
import { loadPostsLibrary } from '@/application/posts-library';
import { parsePostsUrl } from '@/domain/posts-library';
import { requireActor } from '@/lib/auth';
import { errorResponse, json } from '@/lib/http';

export const dynamic = 'force-dynamic';

/**
 * The post ids on one page of the Posts library, in the order the table shows
 * them. The side panel uses it to step across a page boundary (Next / Previous).
 * Ids and numbers only: no copy leaves the server here.
 */
export async function GET(request: Request) {
  try {
    await requireActor('viewer');
    const state = parsePostsUrl(new URL(request.url).searchParams);
    const { view } = await loadPostsLibrary(getServices().repo, state);
    return json({ ok: true, page: view.page, totalPages: view.totalPages, total: view.total, ids: view.rows.map((r) => r.lead.id) });
  } catch (error) {
    return errorResponse(error);
  }
}
