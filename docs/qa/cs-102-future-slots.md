# CS-102 future slots: build notes (#263)

## Year-safe dates: no date column needed

The stored `Date` text has no year ("Wed 7 Oct"). Every reader was checked for
code that turns that text back into a day. None does.

| Reader | Where the day comes from |
| --- | --- |
| Calendar week, month and list, Next up | `parseContentId` (`src/domain/schedule.ts`), the year is in the Content ID |
| Slot picker, "first free slot" | `parseContentId` in `promotionContext` |
| Published, analytics | `taipeiParts(publishedAt)`, else `contentIdDate` |
| Typefully planned time | `contentIdDate` (`src/domain/typefully.ts`) |
| Reconcile, zh-TW adaptation, schedule detail | Content ID; the `Date` text is shown, never parsed |

The `Date` text is display only (`displayDate`, `{c.date}`), so slots created for
late 2026 and 2027 resolve to the right day. New rows write the same yearless text
the old rows use, so nothing reading it changes. Result: no migration for dates.

The one migration in this PR adds a function (`content_studio_create_slots`) so the
slots are created in a single transaction. It is not applied by the builder. Until
it is applied, "Add slots" shows the ordinary database error and nothing else changes.

## Pattern

`DAILY_SLOT_PATTERN` in `src/domain/slot-pattern.ts`: X Main 08:00, Threads Main
08:15, X 2nd 20:00, Threads 2nd 20:15, LinkedIn Main 21:00, Taipei time. IDs are
`YYYY-MM-DD-<MAIN|2ND>-<X|TH|LI>`; Threads rows link to the X slot of the same slot name.

## Screenshots

`docs/qa/cs-102/` holds fake-data screenshots at 1440 and 375 wide. Synthetic only.
