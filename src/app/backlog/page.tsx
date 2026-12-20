import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { legacyToPostsUrl, serializePostsUrl } from '@/domain/posts-library';

export const metadata: Metadata = { title: 'Posts | Content Studio' };
export const dynamic = 'force-dynamic';

/**
 * Backlog is now the Posts library (CS-099). Old links keep working: the same
 * source, platform, status, sort and group land on the equivalent Posts view,
 * and `?view=ideas` stays the Ideas view.
 *
 * Lives outside the (studio) group on purpose: that group's loading boundary
 * flushes a 200 shell first, so the redirect ran after streaming began and
 * hydration of the half-streamed page could fail (React #418) when the server
 * was slow. Here nothing is streamed before the redirect, so it is a plain 307.
 */
export default async function BacklogRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { state, extra } = legacyToPostsUrl(await searchParams);
  const q = serializePostsUrl(state);
  for (const [key, value] of Object.entries(extra)) q.set(key, value);
  redirect(q.size ? `/review?${q}` : '/review');
}
