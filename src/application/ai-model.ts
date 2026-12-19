import 'server-only';
import { isAiModelId, type AiModelView } from '@/domain/ai-usage';
import { DEFAULT_AI_MODEL } from '@/integrations/ai/anthropic-gateway';
import type { AiUsageService } from './ai-usage';

/**
 * CS-095. What the page and account menu show for the model: the stored choice when
 * there is a valid one, otherwise what setup (`AI_MODEL`) or the code default gives.
 * `available` is false when the setting cannot be stored yet (migration not applied).
 */
export async function aiModelView(usage: AiUsageService, env: Record<string, string | undefined> = process.env): Promise<AiModelView> {
  const setting = await usage.chosenModel();
  const chosen = setting && isAiModelId(setting.model) ? setting.model : null;
  const configured = env.CS_DATA_MODE === 'fake' || (env.AI_PROVIDER === 'anthropic' && Boolean(env.AI_API_KEY?.trim()));
  return {
    selected: chosen ?? (env.AI_MODEL?.trim() || DEFAULT_AI_MODEL),
    source: chosen ? 'chosen' : 'setup',
    version: setting?.version ?? null,
    available: setting !== null,
    configured,
  };
}
