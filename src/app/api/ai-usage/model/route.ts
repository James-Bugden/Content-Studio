import { createHash } from 'node:crypto';
import { getAiUsage } from '@/application/ai-usage-container';
import { aiModelChangeSchema } from '@/domain/ai-usage';
import { AppError } from '@/domain/errors';
import { requireMutation } from '@/lib/auth';
import { errorResponse, json } from '@/lib/http';

export const dynamic = 'force-dynamic';
/** CS-095. Owner-only, same-origin, listed ids only, idempotent by operationId, stale versions refused. */
export async function PATCH(request: Request) {
  try {
    const actor = await requireMutation(request);
    const body = aiModelChangeSchema.safeParse(await request.json().catch(() => null));
    if (!body.success) throw new AppError('VALIDATION_FAILED');
    await getAiUsage().setModel({ ...body.data, actorHash: createHash('sha256').update(actor.sub).digest('hex') });
    return json({ ok: true });
  } catch (error) { return errorResponse(error); }
}
