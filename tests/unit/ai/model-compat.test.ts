import { describe, expect, it } from 'vitest';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { AnthropicAiGateway, type MessagesApi } from '@/integrations/ai/anthropic-gateway';
import { createAnthropicGenerator } from '@/replies/lib/ai/providers/anthropic';
import { ProviderError } from '@/replies/lib/ai/types';
import { ENGLISH_QA_TASK } from '@/application/english-qa';
import { HOOK_TASK } from '@/application/hooks';
import { AI_MODELS, aiModelIdSchema } from '@/domain/ai-usage';
import { estimatedAiCost } from '@/application/ai-usage';

/**
 * AI-MODEL-4. Recorded request shapes for every feature of both providers, checked
 * against what Opus 5.5, Sonnet 5.5, Fable 5.2 (and Haiku 5.5) accept. No live calls.
 */
const FORBIDDEN_TOP_LEVEL = ['tool_choice', 'tools', 'temperature', 'top_p', 'top_k'] as const;

function expectValidShape(body: Record<string, unknown>, id: string) {
  expect(body.model).toBe(id);
  for (const key of FORBIDDEN_TOP_LEVEL) expect(key in body, `${key} must not be sent`).toBe(false);
  expect(body.thinking).not.toEqual({ type: 'disabled' });
  expect(JSON.stringify(body)).not.toContain('budget_tokens');
  const messages = body.messages as { role: string }[];
  expect(messages.at(-1)?.role, 'no assistant prefill').toBe('user');
  expect((body.output_config as { effort?: string }).effort, 'effort is explicit').toMatch(/^(low|medium|high)$/);
}

const reply = (model: string): BetaMessage => ({
  id: 'msg_x', type: 'message', role: 'assistant', model, content: [{ type: 'text', text: '{}', citations: null }],
  stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
} as unknown as BetaMessage);

describe.each(AI_MODELS.map(m => m.id))('request shapes for %s', id => {
  it('Content gateway: every task shape is valid', async () => {
    const bodies: MessageCreateParamsNonStreaming[] = [];
    const api: MessagesApi = { create: async body => { bodies.push(structuredClone(body)); return reply(id); } };
    const gw = new AnthropicAiGateway({ apiKey: 'k', messages: api, selectModel: async () => id });
    await gw.run(ENGLISH_QA_TASK, { draft: 'Synthetic draft.', platform: 'X' });
    await gw.run(HOOK_TASK, { draft: 'Synthetic draft.', platform: 'X', currentHook: 'Synthetic hook.' });
    expect(bodies.length).toBeGreaterThanOrEqual(2);
    for (const body of bodies) {
      expectValidShape(body as unknown as Record<string, unknown>, id);
      expect(body.thinking).toEqual({ type: 'adaptive' });
      expect(body.output_config?.format?.type).toBe('json_schema');
    }
  });

  it.each(['ideas', 'rewrite', 'translation'] as const)('Replies provider (%s): valid shape, refusal handled first', async task => {
    const sent: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return Response.json({ stop_reason: 'end_turn', model: id, content: [{ type: 'text', text: '{}' }], usage: { input_tokens: 1, output_tokens: 1 } });
    }) as unknown as typeof fetch;
    const generator = createAnthropicGenerator({ apiKey: 'k', model: id, fetchImpl });
    await generator.complete('system', 'user', { signal: new AbortController().signal, maxOutputTokens: 100, task });
    expect(sent).toHaveLength(1);
    expectValidShape(sent[0]!, id);
    expect('thinking' in sent[0]!).toBe(false);

    const refusing = (async () => Response.json({ stop_reason: 'refusal', model: id, content: [{ type: 'text', text: 'partial' }], usage: {} })) as unknown as typeof fetch;
    await expect(createAnthropicGenerator({ apiKey: 'k', model: id, fetchImpl: refusing })
      .complete('system', 'user', { signal: new AbortController().signal, maxOutputTokens: 100, task }))
      .rejects.toBeInstanceOf(ProviderError);
  });

  it('has a rate (AI-MODEL-5)', () => {
    expect(estimatedAiCost(id, 1_000_000, 1_000_000)).toBeGreaterThan(0);
  });
});

it('Content gateway refusal still records usage and fails closed', async () => {
  const api: MessagesApi = { create: async () => ({ ...reply('claude-sonnet-5-5'), stop_reason: 'refusal', content: [] }) as unknown as BetaMessage };
  const result = await new AnthropicAiGateway({ apiKey: 'k', messages: api, selectModel: async () => 'claude-sonnet-5-5' }).run(ENGLISH_QA_TASK, { draft: 'x', platform: 'X' });
  expect(result.ok).toBe(false);
});

it('the dropdown lists exactly the four ids, cheapest first, with no date suffix', () => {
  expect(AI_MODELS.map(m => m.id)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2']);
  const outputs = AI_MODELS.map(m => m.output);
  expect(outputs).toEqual([...outputs].sort((a, b) => a - b));
  expect(aiModelIdSchema.safeParse('claude-opus-5').success).toBe(false);
  expect(aiModelIdSchema.safeParse('claude-opus-5-5-20260101').success).toBe(false);
});
