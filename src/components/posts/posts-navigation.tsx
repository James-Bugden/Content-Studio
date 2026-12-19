'use client';

import { useCallback, useEffect } from 'react';
import { useBacklogNavigation, type BacklogNavigation } from '../backlog/backlog-navigation';
import { POSTS_PAGE_SIZE } from '@/domain/posts-library';

/**
 * Hands the open page of the library to the side panel, so Previous / Next, J / K
 * and Save & next walk the posts in the order shown (including across pages, one
 * bounded request for the neighbouring page). Renders nothing.
 */
export function PostsNavigation({ ids, page, totalPages, total, query, queue }: { ids: string[]; page: number; totalPages: number; total: number; query: string; queue?: BacklogNavigation['queue'] }) {
  const { setNavigation } = useBacklogNavigation();
  const adjacent = useCallback(async (id: string, direction: -1 | 1) => {
    const index = ids.indexOf(id);
    if (index < 0) throw new Error('This post is no longer in the current results. Close it and reopen a post from the list.');
    const inPage = ids[index + direction];
    if (inPage) return { id: inPage, page };
    const target = page + direction;
    if (target < 1 || target > totalPages) throw new Error('There is no further post in these results.');
    const params = new URLSearchParams(query);
    params.set('page', String(target));
    const response = await fetch(`/api/posts/ids?${params}`, { credentials: 'same-origin', cache: 'no-store' });
    const body = await response.json().catch(() => null) as { ok?: boolean; ids?: string[]; page?: number } | null;
    if (!response.ok || !body?.ok || !body.ids?.length || body.page !== target) throw new Error('The next page could not load. Try again.');
    const next = direction === 1 ? body.ids[0]! : body.ids.at(-1)!;
    return { id: next, page: target };
  }, [ids, page, totalPages, query]);

  useEffect(() => {
    setNavigation({ ids, page, totalPages, total, pageSize: POSTS_PAGE_SIZE, privateSearch: false, queue, adjacent });
    return () => setNavigation(null);
  }, [ids, page, totalPages, total, adjacent, queue, setNavigation]);
  return null;
}
