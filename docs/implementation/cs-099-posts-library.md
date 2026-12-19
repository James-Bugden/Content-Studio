# CS-099: Posts library

One page, `/review` ("Posts"), organised by source. `/backlog` redirects to it.

## Read model and request budget

The owner works at about 2,000 posts. The list is designed first, around one rule:
the browser never receives the library, only the 50 rows on the page and the counts.

- `src/application/posts-library.ts` does the read: **three repository reads, started
  together** (Content Library, Schedule, Content Queue for the Ideas count). No read per post.
- One pass reduces the library to small `PostFacts` records. The lane comes from the review
  status and from one pass over the Schedule (`#lib=` lineage): no gate evaluation, no screenshot-reuse scan.
- `src/domain/posts-library.ts` (pure) computes counts, lanes, theme groups, search, sort and the
  page slice from those facts. Only the 50 rows on the page get a view model (image state, first line).
- Budget, asserted in `tests/unit/application/posts-library.test.ts` at 2,000 posts: 3 reads, 50 rows,
  page model under 60 KB, under 1.5 s in process. `tests/e2e/posts-library.spec.ts` asserts 50 rows in the
  DOM and a server-rendered page under 600 KB.
- No migration. The read is a single bounded pass; a database-side query would need an RPC and
  would have to repeat the lane rules, so it was not added. If the library grows past about 10,000
  posts, move `computePostsLibrary` into a database function behind the same `PostsView` shape.

## Counting rule

The unit is one post idea. The LinkedIn and X versions of one idea (same pair key) are one row and
count once. An idea whose versions are in different lanes shows in each lane it occupies, with only
the versions in that lane, and counts once in each. A source's progress is published ideas / ideas.

## Lanes

To review (Pending, Changes requested, unreadable), Approved, Scheduled and Published (from the
Schedule), Archived (= Skipped; no new state). Scheduled and Published win over the review status.

## URL

`source` (name, `__none` for no source), `lane`, `platform`, `theme`, `group`, `sort`, `dir`, `q`, `page`,
`view=ideas`, `post`. Defaults are left out. The search text `q` is in the URL because the issue asks for
it; it is a search term, not post copy.

## Fake store at scale

`CS_FAKE_LIBRARY_POSTS=2000` (fake DB store only) or the test-control kind `seed_scale_library` adds
`scaleLibraryRows()`: 16 uneven sources, 6 themes, LinkedIn/X pairs, a spread of states and hook scores.
