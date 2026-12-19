# CS-100: Post workspace

The post panel, reordered to the order the owner works, with a queue to move through and the
after-approve steps. No new AI capability, no change to approval gates, save guards, idempotency or
audit. No migration.

## Layout

- **1280 and wider.** The panel is almost the full window: queue column (14 rem), work area, right column
  (21 rem). Header row: title, "Platform · Theme · Status", Edit / Details, Previous, Next, Save & next, Close.
  The title row is portalled into the host's top bar so there is one header, not two.
- **Below 1280.** The queue column is hidden. Previous / Next stay in the top bar. The phone keeps the single
  column from #256. The order on the page is the same: Next bar, hook, copy, preview, image, checks.
- **Next bar** is the first block. Approve and queue is the primary button, with its shortcut beside it
  (`Ctrl+Shift+Enter`). Approve only, Request changes and Skip are in the same row.
- **Left (work area):** `1 Hook` and `2 Post copy` with the AI check line under the copy.
- **Right:** platform preview (LinkedIn / Threads / X), `3 Image`, `4 Checks`, then Delete post as a small link.
- **More checks** (English check details, Check images) is still a closed `details` under both columns.

## Queue column

`PostsNavigation` (library page) now also hands over the page's posts: id, title (hook or first line),
platforms, state. The panel host passes them to `QueueColumn`. The queue is exactly the library's page, in the
library's order, for the current source, lane and filters. `adjacent` still crosses pages with one bounded
request. When the panel opens from Next up or Calendar there is no library queue, so there is no queue column;
Previous / Next / J / K walk the list behind the panel as before.

## After approve

- `src/domain/post-steps.ts` (pure): Approved, Slot, Typefully draft, Scheduled in Typefully, Published,
  from real state (review status, slot, Typefully status of that slot). Nothing is inferred from a click.
- The Next bar reads "Approved. The next free <platform> slot is <day> · <time>". One primary button:
  "Save slot <slot> and create the Typefully draft".
- `src/lib/client/schedule-and-draft.ts` runs the two existing guarded calls in order:
  `POST /api/schedule/promote` (own operation id, tied to the slot and the two revisions) and
  `POST /api/schedule/<slot>/typefully/create` (own operation id). If the second fails, the slot stays written,
  the bar says so and offers "Retry the Typefully draft", which runs the second call only with the same
  operation id. A blocked gate (Chinese Threads version not approved), a conflict or several matching drafts
  stop the second call and hand over to the existing Typefully panel, which has the action.
- The button is disabled while the draft has unsaved edits (the slot and the draft use the saved copy).
  Approve with unsaved edits still saves first through the editor's own guarded save.
- No free slot: the bar says so and links to Calendar.

## Where every control lives now (WS-3)

| Control before | Now |
| --- | --- |
| Approve and queue, Approve only, Request changes | Next bar (all post states, not only "review") |
| Skip, Reopen for review, Queue for scheduling | Next bar |
| Preview tab (platform preview, image studio link) | Right column, "Platform preview" tabs; "Open image editor" in Image |
| Edit tab | Work area (always visible) |
| Details tab | Details tab, now in the header row |
| Hook alternatives ("Hook" section) | `1 Hook`: saved alternatives with scores and "Use this" |
| Chosen hook field and Save hook | `1 Hook`: the in-use card |
| Hook review: Suggest three hooks, pick, Use this hook, Keep current hook | `1 Hook`: "Suggest three more" opens the same list and choices |
| PESTO | `4 Checks`: Content type |
| Check with AI | Copy toolbar |
| English result chips, image verdict, three hook options | AI check line: chips; "Details" shows the verdict and hooks; English findings in More checks |
| Post copy, toolbar, Fewer line breaks, undo, redo | `2 Post copy` |
| Character count | `2 Post copy` header, per platform |
| Saved / Unsaved | `2 Post copy` header |
| Save draft, Undo changes, Copy text, Download .txt | Under the copy |
| Save as platforms and Chinese from English (database store) | `4 Checks`: "Save as and Chinese from English", plus the Chinese version state line |
| Image decision (Needs an image, Mark no image, Attach screenshot) | `3 Image`: Text only / Needs an image / Screenshot |
| Image reason | `3 Image` > "Image decision, brief and review" |
| Edit image brief, Generate image, Open full image editor | `3 Image` ("Open image editor") |
| Sketch options, Check images, More options | `3 Image` > "Image sketches and check"; Check images in More checks |
| Duplicate check, approval blockers | `4 Checks` |
| Delete post (database store) | Small link at the bottom of the right column |
| Pick a slot, Schedule for <slot> | After approve: free slots list and the combined button |
| Typefully panel (create, link, sync, Chinese Threads link) | Unchanged, shown after the slot is written and from the slot panel |

## Tests

- Unit: `tests/unit/domain/post-steps.test.ts` (WS-5), `tests/unit/lib/schedule-and-draft.test.ts`
  (WS-4, fake adapter), `tests/unit/components/post-panel-scheduling.test.tsx` (updated).
- Browser: `tests/e2e/post-workspace.spec.ts` (WS-1, WS-2, WS-3, WS-5, WS-6). Existing panel specs were updated
  to the new labels; none was removed.
