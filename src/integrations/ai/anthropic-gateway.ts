import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { Capability } from '@/domain/capability';
import { AppError, type ErrorCode } from '@/domain/errors';
import { isAiModelId } from '@/domain/ai-usage';
import type { AiGateway, AiResult, AiTask, AiTaskName } from '@/application/ports';
import { AiCancelled, runTask, type ModelCaller, type ModelReply } from './pipeline';
import type { AiUsageService } from '@/application/ai-usage';

/**
 * Anthropic adapter (CS-009). Official SDK, structured JSON output, adaptive
 * thinking, server-side refusal fallbacks, no tools. The model receives only the
 * task prompt and untrusted data; it never sees a secret (SEC-12).
 */
export const DEFAULT_AI_MODEL = 'claude-opus-5';

/**
 * Output effort is set explicitly for every feature: the default differs by model
 * (Opus 5.5 and Haiku 5.5 default to medium). Depth is controlled here, never with
 * budget_tokens, forced tool_choice or sampling parameters, which these models reject.
 */
const EFFORT: Record<AiTaskName, 'low' | 'medium' | 'high'> = {
  image_check: 'medium', ascii_sketch: 'medium', image_render: 'medium', image_need: 'medium', bank_image_tags: 'medium',
  english_qa: 'medium', hooks: 'medium', zh_tw: 'medium', zh_qa: 'medium', add_posts: 'medium',
};
export function effortFor(task: AiTaskName): 'low' | 'medium' | 'high' { return EFFORT[task]; }

/** The one SDK surface this adapter uses, so tests can inject a fake. */
export type MessagesApi = {
  create(body: MessageCreateParamsNonStreaming, options?: { signal?: AbortSignal; timeout?: number }): PromiseLike<BetaMessage>;
};

export function mapProviderError(error: unknown): ErrorCode | 'cancelled' {
  if (error instanceof Anthropic.APIUserAbortError) return 'cancelled';
  if (error instanceof Anthropic.RateLimitError) return 'RATE_LIMITED';
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return 'CONFIG_MISSING';
  if (error instanceof Anthropic.APIConnectionError) return 'PROVIDER_UNAVAILABLE';
  if (error instanceof Anthropic.APIError && typeof error.status === 'number' && error.status >= 500) return 'PROVIDER_UNAVAILABLE';
  return 'UNKNOWN';
}

export class AnthropicAiGateway implements AiGateway {
  private readonly messages: MessagesApi;
  readonly model: string;

  constructor(private readonly options: { apiKey: string; model?: string; messages?: MessagesApi; usage?: AiUsageService; selectModel?: () => Promise<string | null> }) {
    this.model = options.model?.trim() || DEFAULT_AI_MODEL;
    this.messages = options.messages ?? new Anthropic({ apiKey: options.apiKey, timeout: 45_000, maxRetries: 0 }).beta.messages;
  }

  capability(): Capability {
    return { provider: 'ai', mode: 'live', state: 'ready' };
  }

  run<T, I>(task: AiTask<T, I>, input: I, opts: { signal?: AbortSignal } = {}): Promise<AiResult<T>> {
    return this.runWith(task, input, opts);
  }

  /** CS-095: the owner's stored choice (listed ids only) wins for this run; otherwise AI_MODEL / the default, as before. */
  private async currentModel(): Promise<string> {
    try {
      const chosen = await this.options.selectModel?.();
      if (isAiModelId(chosen)) return chosen;
    } catch { /* a missing or failing setting must never stop AI */ }
    return this.model;
  }

  private async runWith<T, I>(task: AiTask<T, I>, input: I, opts: { signal?: AbortSignal }): Promise<AiResult<T>> {
    const model = await this.currentModel();
    const format = zodOutputFormat(task.schema);
    const call: ModelCaller = async (req, signal) => {
      let res: BetaMessage;
      try {
        res = await this.messages.create(
          {
            model,
            max_tokens: req.maxOutputTokens,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            thinking: { type: 'adaptive' },
            output_config: { effort: effortFor(task.name), format: { type: 'json_schema', schema: format.schema } },
            system: req.system,
            messages: req.messages,
          },
          signal || task.timeoutMs ? { ...(signal ? { signal } : {}), ...(task.timeoutMs ? { timeout: task.timeoutMs } : {}) } : undefined,
        );
      } catch (error) {
        const mapped = mapProviderError(error);
        if (mapped === 'cancelled') throw new AiCancelled();
        throw new AppError(mapped, { provider: 'ai' });
      }
      const stop = res.stop_reason;
      const texts = stop === 'refusal' ? [] : res.content.flatMap((b) => (b.type === 'text' ? [b.text] : []));
      const reply: ModelReply = {
        stopReason: stop === 'end_turn' || stop === 'max_tokens' || stop === 'refusal' ? stop : 'other',
        text: texts.length ? texts.join('') : null,
        model: res.model,
        inputTokens: res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0),
        outputTokens: res.usage.output_tokens,
        cacheCreationInputTokens: res.usage.cache_creation_input_tokens ?? 0,
      };
      return reply;
    };
    return runTask({ provider: 'anthropic', model }, task, input, call, opts, this.options.usage);
  }
}
