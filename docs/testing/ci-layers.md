# CI layers (CS-094, #252)

Two workflows. Both are synthetic-only: fake providers, no repository secrets,
read-only permissions, actions pinned to commit SHAs, `pull_request` only.

## Merge gate: `.github/workflows/ci.yml`

Runs on every pull request and every push to `main`. One check, named
**`merge gate`**, reports the result. It passes only when every gate job
succeeded. Failed, cancelled and skipped all make it fail.

What runs:

1. Environment check, typecheck, lint, private-path policy.
2. Secret scan of tracked files.
3. Unit and integration tests, production build.
4. `npm audit --omit=dev --audit-level=high` (separate job).
5. `smoke.spec.ts` at one width (`w1280`).
6. Only the browser specs mapped to the changed files, at both widths.

Target: under 5 minutes for a change that maps to no extra browser spec.

### Which specs run

`scripts/select-ci-checks.mjs` reads the changed paths and picks specs.

- A changed spec runs itself. Specs that need a store setting run in that store
  (`content-read-cutover` in db-read, `content-write-cutover` in db).
- A changed feature area runs its specs (for example `src/components/calendar/`
  runs `calendar.spec.ts` and `home-calendar-polish.spec.ts`).
- Content-store code also runs the db-read and db-write specs.
- Docs and unit-test-only changes run smoke only.
- Shared or unknown paths (`src/lib`, `src/application`, `src/domain`,
  `playwright.config.ts`, `package*.json`, the workflows, anything no rule knows)
  run a core set: smoke, shell, auth, home. Not the whole suite.
- If the change range cannot be read, the core set runs.
- `sweep.spec.ts`, `sweep-faults.spec.ts` and `content-parity.spec.ts` need their
  own servers. They run nightly only. The gate prints a notice when one changes.

Run it yourself: `node scripts/select-ci-checks.mjs --files src/lib/env.ts`.
Unit tests: `tests/unit/ci/select-ci-checks.test.ts`.

## Nightly: `.github/workflows/nightly.yml`

Runs every night at 03:17 UTC on `main`, and on manual dispatch
(`gh workflow run Nightly`, or the Actions tab). It runs everything the old single
workflow ran: full-history secret scan, all four browser shards, db-read,
db-write, the exploratory sweep and the dependency audit. `nightly result`
requires every job to succeed.

`nightly alarm` is the only job with `issues: write`. Red: it opens one issue
labelled `nightly-red`, or comments on the open one. Green: it closes it. Cancelled
or skipped: it changes nothing. Dispatch runs on a branch only print what the alarm
would do (`--dry-run`). Logic and tests: `scripts/nightly-alarm.mjs`,
`tests/unit/ci/nightly-alarm.test.ts`.

## Known limits

- A push to main is mapped from the previous commit only. If runs queue up, an
  intermediate commit may not get its own mapped specs. The PR gate and the
  nightly cover it.
- GitHub pauses scheduled workflows after 60 days without repository activity.
  The nightly is the only full-suite run, so re-enable it if it stops.

## What T1 means now

For a change, T1 is the mapped specs the gate ran. The full browser suite is the
nightly. If you touch something the selector maps too thinly, add a rule to the
selector rather than running everything.

## Before you push

Run the gate's commands locally, then push once:

```
npm ci
npm run verify
npm run build
npx vitest run tests/unit/ci
```

The gate's artifact hand-off (`sweep-server`) now lives only in the nightly.
The gate builds once and runs its specs in the same job with `CS_E2E_PREBUILT=1`.
