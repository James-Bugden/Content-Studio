import { getServices } from '@/application/container';
import { createPosts } from '@/application/add-posts';
import { sourceKey } from '@/application/review';
import { confirmRequestSchema } from '@/domain/add-posts';
import { AppError } from '@/domain/errors';
import { requireMutation } from '@/lib/auth';
import { errorResponse, resultResponse } from '@/lib/http';

export const dynamic = 'force-dynamic';

/**
 * Add posts, step 2 (#264). Creates the posts the owner kept, as not reviewed, in one atomic batch.
 * Owner only, same origin, validated body, idempotent on `operationId` (a repeat creates nothing).
 */
export async function POST(request: Request) {
  try {
    const actor = await requireMutation(request);
    const parsed = confirmRequestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError('VALIDATION_FAILED');
    const outcome = await createPosts({ repo: getServices().repo, actor, request: parsed.data, sourceKey });
    return resultResponse(outcome);
  } catch (error) {
    return errorResponse(error);
  }
}
