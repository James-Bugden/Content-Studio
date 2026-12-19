## PRD: Content Studio on desktop, built around the owner's path

Owner approved on 19 Dec 2026 from six desktop mockups (Claude Design canvas "Content Studio on desktop: proposed screens"). The first milestone builder commits this text as `_build_plan/prd.md`.

### Core purpose

One owner, on a desktop browser, works through a large library: about 1,760 posts and 280 ideas from 16 sources (books and his own notes), nearly all still to review. His path, unchanged: **add source material as posts → edit each post himself → approve → slot → Typefully draft → scheduled in Typefully → published → track on the calendar.** AI helps on that path (hooks, checks, splitting notes into posts). Desktop is the primary size; phone must stay usable but is secondary.

### In scope (one milestone each)

1. **Library.** Posts and Backlog become one "Posts" page organised by source, with progress per source, lanes, theme grouping, search and paging that work at 2,000 posts.
2. **Post workspace.** The post panel reordered to the order he works (hook, copy, image, checks) with approve in the Next bar and a queue to move through one source; the after-approve step shown as five named steps with the first free slot preselected.
3. **Calendar.** Week grid starts at the top; every slot shows one of four plain states; Month shows a state per slot.
4. **Future slots.** The schedule has no slots after early October 2026 and nothing creates new ones. The app creates slots ahead following the existing daily pattern.
5. **Add posts.** New screen: paste or upload a chapter or notes, AI proposes posts, he unticks what he does not want, the rest are created in a source for review.

### Out of scope

- Publishing or scheduling in Typefully from the app (the spec's no-automatic-posting rule stands). Sending images to Typefully. Background sync jobs.
- Turning an idea into a post. Bulk approve. Global search, notifications.
- Any new source of truth. The database stays the only content store.
- A new visual direction: use the existing design system tokens and components.

### Stack and integrations (existing)

Next.js, Supabase (database only store, service-role access, RLS on), Typefully adapter, Claude API through the AI gateway with the monthly cap and the owner-chosen model, fake adapters for tests. Every mutation: authentication, validation, idempotency key, conflict detection, auditable result.

### Conceptual data

- Post: source, theme, platform, pair (LinkedIn and X versions of one idea), hook (current, template, alternatives, score), copy, image decision, checks, review status.
- Slot: date, platform, slot name, time, optional content type, optional post, Typefully state.
- Source: a name posts share; progress = published / total.
- No new entity is required. "Archived" maps to an existing state; if none fits, the milestone reports that instead of inventing one.

### Milestones in dependency order

| # | Ticket | Depends on |
|---|---|---|
| M1 | Library | #256, #257, #258 merged |
| M2 | Post workspace | M1 |
| M3 | Calendar | #258 merged |
| M4 | Future slots | none |
| M5 | Add posts | none (links into M1's sources when present) |

### Done means

Each milestone merged with green required checks and an independent APPROVE, verified in fake-data mode at 1440 and 375 wide, then checked on the production deploy by the coordinating session. Migrations are applied to production by the coordinating session, never by a builder.

