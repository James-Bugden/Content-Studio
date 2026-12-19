import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { AiUsageService, estimatedAiCost } from '@/application/ai-usage';
import { aiModelView } from '@/application/ai-model';
import { FakeAiUsageRepository } from '@/integrations/supabase/fake-ai-usage';
import { FakeAiGateway } from '@/integrations/ai/fake-gateway';
import { AnthropicAiGateway, DEFAULT_AI_MODEL, type MessagesApi } from '@/integrations/ai/anthropic-gateway';
import { ENGLISH_QA_TASK } from '@/application/english-qa';
import { createSelectedGenerator } from '@/replies/lib/ai/selected';

const actorHash = 'b'.repeat(64);
const change = (over: Partial<{ operationId: string; expectedVersion: number; model: string }> = {}) =>
  ({ operationId: randomUUID(), expectedVersion: 1, model: 'claude-haiku-5-5', actorHash, ...over }) as never;

describe('rates (AI-MODEL-5)', () => {
  it('prices all four models and still refuses an unknown one', () => {
    expect(estimatedAiCost('claude-haiku-5-5', 100_000, 100_000)).toBe(60_000);
    expect(estimatedAiCost('claude-sonnet-5-5', 1_000_000, 1_000_000)).toBe(12_000_000);
    expect(estimatedAiCost('claude-opus-5-5', 1_000_000, 1_000_000)).toBe(24_000_000);
    expect(estimatedAiCost('claude-fable-5-2', 1_000_000, 1_000_000)).toBe(48_000_000);
    expect(() => estimatedAiCost('claude-unknown-9', 1, 1)).toThrow();
  });
  it('Haiku uses the higher rate above 100K prompt tokens, and always for reservations', () => {
    expect(estimatedAiCost('claude-haiku-5-5', 100_000, 0)).toBe(10_000);
    expect(estimatedAiCost('claude-haiku-5-5', 100_001, 0)).toBe(50_001);
    expect(estimatedAiCost('claude-haiku-5-5', 1_000, 1_000, true)).toBe(3_000);
    expect(estimatedAiCost('claude-haiku-5-5', 1_000, 1_000)).toBe(600);
    expect(estimatedAiCost('claude-opus-5-5', 1_000, 1_000, true)).toBe(24_000);
  });
  it('a reservation for the new model is what admission checks, so a cheaper model cannot dodge or overshoot the cap', async () => {
    const repo = new FakeAiUsageRepository();
    const service = new AiUsageService(repo);
    await service.track('hooks', 'claude-fable-5-2', 1_000, 1_000, async () => ({}), () => ({ model: 'claude-fable-5-2', inputTokens: 1_000, outputTokens: 1_000 }));
    expect(repo.calls[0]).toMatchObject({ model: 'claude-fable-5-2', costMicros: 48_000, status: 'completed' });
  });
});

it('admission reserves Haiku at the higher tier even for a small prompt, and settles at the lower one', async () => {
  const repo = new FakeAiUsageRepository();
  const begin = vi.spyOn(repo, 'begin');
  await new AiUsageService(repo).track('hooks', 'claude-haiku-5-5', 1_000, 1_000, async () => ({}), () => ({ model: 'claude-haiku-5-5', inputTokens: 1_000, outputTokens: 1_000 }));
  expect(begin.mock.calls[0]![0].costMicros).toBe(3_000);
  expect(repo.calls[0]!.costMicros).toBe(600);
});

describe('stored choice and fallback (AI-MODEL-2, AI-MODEL-3)', () => {
  it('nothing stored, then a stored listed id', async () => {
    const service = new AiUsageService(new FakeAiUsageRepository());
    expect(await service.selectedModel()).toBeNull();
    await service.setModel(change());
    expect(await service.selectedModel()).toBe('claude-haiku-5-5');
  });
  it('setting unreadable (schema missing) falls back, never throws, view says unavailable', async () => {
    const repo = new FakeAiUsageRepository(); repo.modelAvailable = false;
    const service = new AiUsageService(repo);
    expect(await service.selectedModel()).toBeNull();
    expect(await aiModelView(service, { AI_PROVIDER: 'anthropic', AI_API_KEY: 'k', AI_MODEL: 'claude-opus-5' })).toEqual({
      selected: 'claude-opus-5', source: 'setup', version: null, available: false, configured: true });
    expect(await aiModelView(service, {})).toMatchObject({ selected: DEFAULT_AI_MODEL, configured: false });
    await expect(service.setModel(change())).rejects.toBeDefined();
  });
  it('a stored id outside the list is never used', async () => {
    const repo = new FakeAiUsageRepository();
    vi.spyOn(repo, 'model').mockResolvedValue({ model: 'claude-opus-4-1', version: 3 });
    expect(await new AiUsageService(repo).selectedModel()).toBeNull();
  });
  it('stale version is a conflict, an identical repeat is idempotent, a changed body under the same key is refused, an unlisted id is refused', async () => {
    const service = new AiUsageService(new FakeAiUsageRepository());
    const first = change();
    await service.setModel(first); await service.setModel(first);
    expect((await service.chosenModel())?.version).toBe(2);
    await expect(service.setModel(change())).rejects.toMatchObject({ code: 'STALE_READ' });
    await expect(service.setModel({ ...(first as object), model: 'claude-opus-5-5' } as never)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(service.setModel(change({ expectedVersion: 2, model: 'claude-opus-5' }))).rejects.toBeDefined();
    expect((await service.chosenModel())).toEqual({ model: 'claude-haiku-5-5', version: 2 });
  });
});

describe('next call uses the stored model, no redeploy (AI-MODEL-1)', () => {
  const ok = JSON.stringify({ findings: [], summary: 'None.' });
  function api(models: string[]): MessagesApi {
    return { create: async body => { models.push(body.model as string); return { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: ok, citations: null }],
      stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } } as never; } };
  }
  it('Content gateway: setup model, then a stored one, then back to setup if the read fails', async () => {
    const service = new AiUsageService(new FakeAiUsageRepository());
    const seen: string[] = [];
    const gw = new AnthropicAiGateway({ apiKey: 'k', model: 'claude-opus-5', messages: api(seen), usage: service, selectModel: () => service.selectedModel() });
    await gw.run(ENGLISH_QA_TASK, { draft: 'Hello.', platform: 'X' });
    await service.setModel(change({ model: 'claude-fable-5-2' }));
    await gw.run(ENGLISH_QA_TASK, { draft: 'Hello.', platform: 'X' });
    const failing = new AnthropicAiGateway({ apiKey: 'k', model: 'claude-opus-5', messages: api(seen), selectModel: async () => { throw new Error('down'); } });
    await failing.run(ENGLISH_QA_TASK, { draft: 'Hello.', platform: 'X' });
    const unlisted = new AnthropicAiGateway({ apiKey: 'k', model: 'claude-opus-5', messages: api(seen), selectModel: async () => 'claude-evil-9' });
    await unlisted.run(ENGLISH_QA_TASK, { draft: 'Hello.', platform: 'X' });
    expect(seen).toEqual(['claude-opus-5', 'claude-fable-5-2', 'claude-opus-5', 'claude-opus-5']);
  });
  it('fake gateway records the chosen model in requests and the ledger', async () => {
    const repo = new FakeAiUsageRepository(); const service = new AiUsageService(repo);
    const ai = new FakeAiGateway(service);
    await service.setModel(change({ model: 'claude-sonnet-5-5' }));
    await ai.run(ENGLISH_QA_TASK, { draft: 'Synthetic color.', platform: 'X' });
    expect(ai.requests[0]?.model).toBe('claude-sonnet-5-5');
    expect(repo.calls[0]?.model).toBe('claude-sonnet-5-5');
  });
  it('Replies: stored model replaces AI_MODEL; unreadable store keeps AI_MODEL', async () => {
    const { getAiUsage } = await import('@/application/ai-usage-container');
    process.env.CS_DATA_MODE = 'fake';
    const service = getAiUsage();
    const env = { AI_PROVIDER: 'anthropic', AI_API_KEY: 'x'.repeat(40), AI_MODEL: 'claude-sonnet-5' };
    expect((await createSelectedGenerator(env))?.model).toBe('claude-sonnet-5');
    await service.setModel(change({ expectedVersion: (await service.chosenModel())!.version, model: 'claude-opus-5-5' }));
    expect((await createSelectedGenerator(env))?.model).toBe('claude-opus-5-5');
    const { resetAiUsage } = await import('@/application/ai-usage-container');
    resetAiUsage();
  });
});
