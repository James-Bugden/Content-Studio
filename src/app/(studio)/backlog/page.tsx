import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { legacyToPostsUrl, serializePostsUrl } from '@/domain/posts-library';

export const metadata: Metadata = { title: 'Posts | Content Studio' };
export const dynamic = 'force-dynamic';

/**
 * Backlog is now the Posts library (CS-099). Old links keep working: the same
 * source, platform, status, sort and group land on the equivalent Posts view,
 * and `?view=ideas` stays the Ideas view.
 */
export default async function BacklogRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { state, extra } = legacyToPostsUrl(await searchParams);
  const q = serializePostsUrl(state);
  for (const [key, value] of Object.entries(extra)) q.set(key, value);
  redirect(q.size ? `/review?${q}` : '/review');
}
