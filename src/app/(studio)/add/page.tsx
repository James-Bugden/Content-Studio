import { PageHeader } from '@/components/page-header';
import { ErrorState, GuardedLink } from '@/components';
import { AddPostsFlow } from '@/components/add-posts/add-posts-flow';
import { getServices } from '@/application/container';
import { requireActor } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Add posts (#264): paste or upload notes, AI proposes posts, the owner keeps the ones he wants.
 * Owner only. The page reads source names only (never post text); the notes never touch the server's storage.
 */
export default async function AddPostsPage() {
  // A viewer sees a forbidden state, not the generic route-error screen.
  const actor = await requireActor('viewer');
  if (actor.role !== 'owner') {
    return <>
      <PageHeader title="Not available" />
      <ErrorState code="FORBIDDEN" action={<GuardedLink href="/review" className="inline-flex min-h-11 items-center font-semibold underline">Back to Posts</GuardedLink>} />
    </>;
  }
  let sources: string[] = [];
  try {
    const library = await getServices().repo.listLibrary();
    sources = [...new Set(library.map(r => r.value.contentSource.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  } catch { /* The source picker is a convenience: typing a name still works. */ }
  return <>
    <PageHeader title="Add posts" description="Paste or upload a chapter or your own notes. AI proposes posts, you drop the ones you do not want, and the rest wait in Posts for you to review." />
    <AddPostsFlow sources={sources} />
  </>;
}
