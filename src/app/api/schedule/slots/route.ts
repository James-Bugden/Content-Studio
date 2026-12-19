import { z } from 'zod';
import { getServices } from '@/application/container';
import { createSlots } from '@/application/slots';
import { AppError, ERROR_CATALOGUE } from '@/domain/errors';
import { operationIdSchema } from '@/domain/mutation';
import { requireMutation } from '@/lib/auth';
import { errorResponse, json } from '@/lib/http';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  operationId: operationIdSchema,
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).strict();

/** Owner-only creation of empty future slots from the daily pattern (CS-102). */
export async function POST(request: Request) {
  try {
    const actor = await requireMutation(request);
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError('VALIDATION_FAILED');
    const result = await createSlots(getServices().repo, actor, parsed.data);
    if (result.ok) return json(result);
    const entry = ERROR_CATALOGUE[result.code];
    return json({ ...result, message: entry.message, recovery: entry.recovery }, { status: entry.status });
  } catch (error) {
    return errorResponse(error);
  }
}
