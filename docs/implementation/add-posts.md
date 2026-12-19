# Add posts (CS-103 / #264)

The owner pastes or uploads a book chapter or his own notes at `/add`. One AI call proposes posts, he unticks
the ones he does not want, and the rest are created in a source as not reviewed. He lands on Posts, filtered to
that source's **To review** lane, with the line "N posts added".

## Flow

1. **Split** (`POST /api/add-posts/split`). Owner only, same origin. Body: source name, notes, platforms.
   Limits: 200 to 30,000 characters, at most 40 posts, one `.md` or `.txt` file read in the browser.
   One call through the AI gateway (feature `add_posts`: owner-chosen model, monthly cap, usage ledger, refusal
   handling, one bounded repair). Output is validated against a schema and the house style (no em dash, no banned
   words, one post per platform per pair key). Invalid output is an error, never a partial result. **Writes nothing.**
2. **Confirm** (`POST /api/add-posts/confirm`). Owner only, same origin. Body: operation id, source, the kept posts.
   Creates all posts in one transaction, or none.

## What is stored, and what is not

- The notes live only in the request body, the model prompt and the browser. They are not stored, logged or
  audited, and are not echoed back. Telemetry carries task, model, token counts and the error code only.
- The posts the owner confirms are stored as ordinary Library posts. The audit entry for the batch holds the count and
  the source name, never post text.

## Created posts

Same field shapes as existing posts: state `Editing`, review status `Not Reviewed`, not queued, duplicate QA
`No flag` (or `CHECK` when the owner ticked a post flagged "Looks like an existing post"), source master file set to
the source name as plain text (no link is invented; without it the gate engine reports "no source linked" first and
the post would land in Blocked), pair key prefixed with the source so it cannot join an unrelated post.

- **IDs** continue the most common prefix and width of existing Library IDs (`SYN-L012` then `SYN-L013`). The server
  allocates them; a collision (a concurrent writer, a soft-deleted ID) makes the batch conflict, nothing is written, and
  the server allocates past it and retries (at most four attempts).
- **Duplicate check** uses the existing token-overlap similarity (`src/domain/similarity.ts`, 0.8) and equal hooks, against
  existing posts in that source only. Flagged posts are unticked by default.
- **Source name** equal to an existing one ignoring case and spacing uses the existing source (its own spelling).
- **Idempotency**: the operation id is the key. The batch hash covers the confirmed content and the source, never the IDs,
  so a retry or double click replays the stored result and creates nothing new. The same key with different content is a
  conflict.

## Known: no Drive link

A new post has no Drive Markdown link (none is invented). Like any existing post without one, Fix issues lists it as
"no Drive master link" (attention), and once its body is edited the item becomes blocking until a link is restored.
Adding many posts therefore adds that many attention items. Changing this needs an owner decision about how
unlinked posts should be treated, so it is left as is.

## Migrations (not applied by the builder)

Both are additive and idempotent; RLS is on for every table touched and the function is service role only.

- `20261219000200_add_posts_ai_feature.sql`: adds `add_posts` to the ledger's feature list. Until applied, the split fails
  closed (the ledger refuses the feature) and every other screen works.
- `20261219000300_add_posts_insert.sql`: `content_studio_insert_library_posts`, the atomic batch insert (every row goes
  through `content_studio_mutate`, so each gets its own history and audit entry). Until applied, confirm fails closed.

Apply both, then do one real split from `/add` and check the ledger shows `add_posts`.

## Verification

Unit and SQL: `tests/unit/application/add-posts.test.ts`, `tests/unit/auth/add-posts-routes.test.ts`,
`tests/unit/supabase/add-posts-sql.test.ts`. Browser (database store, fake AI provider): `tests/e2e/add-posts.spec.ts`
at 375 and 1280. Screenshots at 1440 and 375 from fake-data mode: `docs/testing/evidence/cs-103/`.
Acceptance IDs: ADD-1 to ADD-8 (`docs/testing/acceptance-ids.json`).
