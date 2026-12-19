# AI usage and monthly cap (#218 / PR #238)

Heavy, bounded feature on the existing AI/account surfaces. Supabase is the only
live ledger. The default cap is US$20; the owner can edit it at `/ai-usage` (zero
pauses AI). The account menu shows the meter and links to the last 25 calls.
No provider billing/account changes are involved.

Acceptance:

- AI-USE-1: timestamp, feature, provider model, input/output tokens and estimated
  USD cost for each Content attempt, including repair, refusal and invalid output.
  Replies ideas/rewrite/translation and embeddings use the same budget.
  Image checks, ASCII sketch proposals and render-brief mapping also use this
  path (`image_check`, `ascii_sketch`, `image_render`, #243). The deterministic
  Python PNG render does not call a model or incur provider token usage.
- AI-USE-2: atomic admission refuses at/above the cap before provider invocation;
  the 80% threshold warns. Months reset at midnight on the 1st in Asia/Taipei.
- AI-USE-3: owner-only private read/edit routes; cap edits use operation identity,
  expected version and hashed actor audit. Call settlement is idempotent and
  conflicting repeats are refused. No prompts or writing enter the ledger.
- AI-USE-4: mobile meter, progress, recent calls and a small editable cap field;
  empty/loading/unavailable/conflict/refusal states preserve manual work.

The migration `20261027000300_ai_usage.sql` is idempotent, enables RLS and grants
only the service role access. **This build does not apply it.** Apply it through
the repository's normal deployment migration process before enabling this code
with a live AI provider. Missing database configuration/schema fails closed for
AI while manual editing remains available.

The `image_need` feature (the single-post image check, #242) and the image pipeline features
(`image_check`, `ascii_sketch`, `image_render`, #243) are added to the ledger's feature list by the
single idempotent `20261027000400_image_pipeline.sql`. Until it is applied, those checks fail
closed while hooks and the other features keep working.

Amounts are integer USD microdollars. Rates are a versioned estimate, verified
2026-10-27 against [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing)
and [OpenAI embedding pricing](https://developers.openai.com/api/docs/pricing).
Unknown configured models are refused until their rate is added. Returned
fallback models are priced using their rate, or a conservative $15/$75 per
million input/output tokens. Cache reads use the full input rate and cache
creation up to 2x input; actual stored token counts remain intact. This is an
estimate, not a provider invoice.

Admission locks the singleton budget, checks month spend including reservations,
and inserts one pending call before provider work. The check tests current spend;
the call which crosses the cap is allowed to finish. Concurrent calls see pending
estimates. UTF-8 input bytes plus framing/schema allowance and maximum output
tokens form the reservation. Actual returned usage replaces it before output
validation. SDK automatic retries are disabled; the bounded pipeline repair gets
its own admission and ledger record.

Timeouts, unknown usage and failed settlements retain a conservative reservation
and can reach the cap early. They never silently become free calls. Pending calls
do not expire automatically because a lost response may still have been billed.
These entries are labelled in the recent list; raising the cap remains an explicit
owner action. History remains after a month rollover. No historical provider
invoice backfill or production-data reconciliation is in scope.

Regression areas: provider repairs/cancellation/fallbacks, Replies generation and
retrieval, owner auth and CSRF, cap update retries/stale views, month boundaries,
multi-process admission and private responses. Verification: T0 unit/PGlite/RLS,
typecheck/lint, T1 synthetic AI-button journeys at 375 and 1280, T2 responsive
visual/accessibility review. No native hardware behavior changes require T4.

## Choosing the Claude model (CS-095 / #253)

The owner picks the model in the labelled **Model** dropdown on `/ai-usage` (cheapest first, with
prices per million tokens): Claude Haiku 5.5 (`claude-haiku-5-5`), Sonnet 5.5 (`claude-sonnet-5-5`),
Opus 5.5 (`claude-opus-5-5`) and Fable 5.2 (`claude-fable-5-2`). Ids are exact, with no date suffix.
The account menu meter shows the selected model's name. The list lives in `AI_MODELS`
(`src/domain/ai-usage.ts`) and is repeated in the SQL function; a model is added to both only after
`tests/unit/ai/model-compat.test.ts` proves every request shape of both providers is valid for it.

- Storage: nullable `model` and `model_version` columns on the budget singleton, a small operations
  table, and the RPC `content_studio_ai_model` (`20261219000100_ai_model_choice.sql`, idempotent,
  additive, RLS on, service role only). **This build does not apply it.** Apply it after merge.
- Applies to the next call, no redeploy: Content (`AnthropicAiGateway`) and Replies
  (`createSelectedGenerator`) read the stored choice per call. Embeddings are unaffected.
- With nothing stored, an unlisted stored value, or the column/function missing or failing, the app uses
  `AI_MODEL` or the code default exactly as before. Merging before the migration is safe; the dropdown
  is then disabled with the reason. It is also disabled when AI is not configured.
- Mutation: `PATCH /api/ai-usage/model`, owner-only, same-origin, listed id only, operation id
  (idempotent; a different body under the same id is a conflict), expected `model_version`
  (stale returns `STALE_READ` and the page shows the current model), hashed actor in the operations table.
  The model version is separate from the cap version, so editing one never makes the other stale.
- Ledger: records the model the provider returned. Rates added: Haiku 5.5 US$0.10/0.50 (US$0.50/2.50
  above 100K prompt tokens; reservations always use the higher rate) and Fable 5.2 US$8/40. Admission
  prices the model chosen for that call, so a change cannot bypass or misprice the cap. Unknown models
  are still refused.
- Request shapes (all four models): no forced `tool_choice`, no `thinking: disabled`, no
  `budget_tokens`, no `temperature`/`top_p`/`top_k`, no assistant prefill, explicit
  `output_config.effort` per feature, refusal checked before content.

Acceptance: AI-MODEL-1 to AI-MODEL-6 (`docs/testing/acceptance-ids.json`). After merge: apply the
migration, then one real call per model checked in the ledger (not done in CI; no live calls).

## Add posts (CS-103 / #264)

The `add_posts` feature (the AI split on `/add`) uses the same gateway, cap, ledger and owner-chosen model. It is
added to the ledger's feature list by `20261219000200_add_posts_ai_feature.sql` (idempotent, not applied by the build
workflow); until applied the split fails closed. The notes sent to the model are not stored in the ledger or logged.
See `docs/implementation/add-posts.md`.
