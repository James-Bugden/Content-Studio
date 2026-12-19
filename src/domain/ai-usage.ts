import { z } from 'zod';

export const aiFeatureSchema = z.enum(['image_check', 'ascii_sketch', 'image_render', 'image_need', 'bank_image_tags', 'add_posts', 'english_qa', 'hooks', 'zh_tw', 'zh_qa', 'replies_ideas', 'replies_rewrite', 'replies_translation', 'embeddings']);
export type AiFeature = z.infer<typeof aiFeatureSchema>;
export const aiCallSchema = z.object({
  id: z.string().uuid(), timestamp: z.iso.datetime({ offset: true }), feature: aiFeatureSchema, model: z.string().min(1).max(100),
  inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative(),
  costMicros: z.number().int().nonnegative(), status: z.enum(['pending', 'completed', 'uncertain']),
});
export type AiCall = z.infer<typeof aiCallSchema>;
export const aiUsageSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/), resetsAt: z.iso.datetime({ offset: true }), spentMicros: z.number().int().nonnegative(),
  capMicros: z.number().int().min(0).max(1_000_000_000), version: z.number().int().positive(), calls: z.array(aiCallSchema).max(25),
});
export type AiUsage = z.infer<typeof aiUsageSchema>;
export const aiCapSchema = z.object({
  operationId: z.string().uuid(), expectedVersion: z.number().int().positive(), capMicros: z.number().int().min(0).max(1_000_000_000),
}).strict();
export type AiCapChange = z.infer<typeof aiCapSchema> & { actorHash: string };

/** Integer microdollars avoid floating point accumulation. Taipei calendar months. */
export function aiMonth(now: Date): { month: string; resetsAt: string } {
  const local = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const month = local.toISOString().slice(0, 7);
  return { month, resetsAt: new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - 8 * 60 * 60 * 1000).toISOString() };
}
export function aiUsageLevel(spentMicros: number, capMicros: number): 'normal' | 'warning' | 'blocked' {
  return spentMicros >= capMicros ? 'blocked' : spentMicros * 5 >= capMicros * 4 ? 'warning' : 'normal';
}

/**
 * CS-095. The selectable Claude models, cheapest first. Ids are exact (no date suffix).
 * A model is listed here only when the request shapes both providers send are valid
 * for it (see tests/unit/ai/model-compat.test.ts). Prices are USD per million tokens.
 */
export const AI_MODELS = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', input: 0.1, output: 0.5 },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', input: 2, output: 10 },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', input: 4, output: 20 },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', input: 8, output: 40 },
] as const;
export type AiModelId = (typeof AI_MODELS)[number]['id'];
export const aiModelIdSchema = z.enum(AI_MODELS.map(m => m.id) as [AiModelId, ...AiModelId[]]);
export function isAiModelId(value: unknown): value is AiModelId { return aiModelIdSchema.safeParse(value).success; }
export function aiModelLabel(id: string): string { return AI_MODELS.find(m => m.id === id)?.label ?? id; }
export const aiModelChangeSchema = z.object({
  operationId: z.string().uuid(), expectedVersion: z.number().int().positive(), model: aiModelIdSchema,
}).strict();
export type AiModelChange = z.infer<typeof aiModelChangeSchema> & { actorHash: string };
/** What is stored next to the budget. `model: null` means nothing chosen: use AI_MODEL or the code default. */
export const aiModelSettingSchema = z.object({ model: z.string().min(1).max(100).nullable(), version: z.number().int().positive() });
export type AiModelSetting = z.infer<typeof aiModelSettingSchema>;
/** What the page and account menu show. `available: false` = the setting cannot be stored (schema not applied). */
export const aiModelViewSchema = z.object({
  selected: z.string().min(1).max(100),
  source: z.enum(['chosen', 'setup']),
  version: z.number().int().positive().nullable(),
  available: z.boolean(),
  configured: z.boolean(),
});
export type AiModelView = z.infer<typeof aiModelViewSchema>;
export const aiUsageViewSchema = aiUsageSchema.extend({ model: aiModelViewSchema.optional() });
export type AiUsageView = z.infer<typeof aiUsageViewSchema>;
