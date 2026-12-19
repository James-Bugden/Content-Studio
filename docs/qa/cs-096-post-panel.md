# CS-096 post panel usability: evidence

Synthetic fixtures only (fake provider mode, "Continue as synthetic owner"). Screenshots are in `docs/qa/cs-096/`.

| Item | Before | After |
| --- | --- | --- |
| 2 Approve position (375 / 1280 wide, Posts panel, post in review) | about 1,583 px / 1,137 px down | 294 px / 242 px, inside the first screen |
| 1 Typefully block after scheduling | drew over the tabs at 375, 768 and 1280 | normal flow, no overlap at 375, 768 and 1280 |

Tests: `tests/e2e/post-panel-usability.spec.ts` (UX-PANEL-2 to UX-PANEL-6, items 4, 5, 6, 10), updated `panel`, `panel-polish`, `typefully`, `editor`, `ai`, `quick-wins` specs and unit tests.
