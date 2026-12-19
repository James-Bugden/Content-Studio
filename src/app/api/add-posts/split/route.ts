import { getServices } from '@/application/container';
import { splitNotes } from '@/application/add-posts';
import { ADD_POSTS_MAX_CHARS, splitRequestSchema } from '@/domain/add-posts';
import { AppError } from '@/domain/errors';
import { requireMutation } from '@/lib/auth';
import { errorResponse, resultResponse } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 300; // the call (170 s) and one repair call

/**
 * Add posts, step 1 (#264). Sends the pasted notes to the model once and returns proposals.
 * Writes nothing. The notes are read from the body, passed to the model and dropped: they are
 * never stored, logged or echoed back. Owner only, same origin (requireMutation).
 */
export async function POST(request: Request) {
  try {
    const actor = await requireMutation(request);
    // A hard bound before parsing: a few multi-byte characters per limit character, plus the envelope.
    const raw = await request.text();
    if (raw.length > ADD_POSTS_MAX_CHARS * 6 + 2_000) throw new AppError('VALIDATION_FAILED', { reason: 'too_long' });
    let body: unknown = null;
    try { body = JSON.parse(raw); } catch { body = null; }
    const parsed = splitRequestSchema.safeParse(body);
    if (!parsed.success) {
      const text = typeof (body as { text?: unknown } | null)?.text === 'string' ? (body as { text: string }).text : '';
      throw new AppError('VALIDATION_FAILED', text.length > ADD_POSTS_MAX_CHARS ? { reason: 'too_long' } : undefined);
    }
    const { repo, ai } = getServices();
    const outcome = await splitNotes({ ai, repo, actor, request: parsed.data, signal: request.signal });
    if (!outcome.ok) {
      // Failures carry a code, a reason and the call's metadata (never the notes or the model's reply).
      return resultResponse({ ok: false as const, code: outcome.code, ...(outcome.reason ? { reason: outcome.reason } : {}) });
    }
    return resultResponse({ ok: true as const, source: outcome.source, posts: outcome.posts });
  } catch (error) {
    return errorResponse(error);
  }
}
