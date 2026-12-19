import 'server-only';
import { getAiUsage } from '@/application/ai-usage-container';
import { createGenerator } from './index';
import type { EnvSource } from '@/replies/lib/config/env';
import type { FakeBehaviour } from './providers/fake';
import type { ReplyGenerator } from './types';

/**
 * CS-095. The Replies generator for the next call: the owner's stored model choice
 * (a listed id) replaces `AI_MODEL`, with no redeploy. With nothing stored, or the
 * setting unreadable (migration not applied), this is exactly `createGenerator(env)`.
 */
export async function createSelectedGenerator(env: EnvSource = process.env, fakeBehaviour?: FakeBehaviour): Promise<ReplyGenerator | null> {
  let chosen: string | null = null;
  try { chosen = await getAiUsage().selectedModel(); } catch { chosen = null; }
  return createGenerator(chosen ? { ...env, AI_MODEL: chosen } : env, fakeBehaviour);
}
