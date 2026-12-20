import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
// @ts-expect-error dependency-free Node CLI
import { RULES, CORE, DB_READ_ONLY, DB_WRITE_ONLY, NIGHTLY_ONLY, SMOKE, selectChecks, selectFallback } from '../../../scripts/select-ci-checks.mjs';

/** CI-FAST-2: the merge-gate selector. */
const known = readdirSync('tests/e2e').filter((f) => f.endsWith('.spec.ts'));
const select = (paths: string[]) => selectChecks(paths, { knownSpecs: known });

describe('empty and docs-only changes', () => {
  it('an empty change still runs smoke, at one width', () => {
    const r = select([]);
    expect(r.default).toEqual([SMOKE]);
    expect(r.projects).toEqual(['w1280']);
    expect(r.db).toEqual([]);
    expect(r.dbRead).toEqual([]);
  });
  it('docs, markdown and unit-test-only changes add no browser spec', () => {
    for (const p of ['docs/testing/exploratory-sweep.md', 'AGENTS.md', 'README.md', 'tests/unit/ci/x.test.ts', 'tests/replies/unit/a/b.test.ts', '.agents/skills/ship/SKILL.md']) {
      const r = select([p]);
      expect(r.default, p).toEqual([SMOKE]);
      expect(r.projects, p).toEqual(['w1280']);
    }
  });
});

describe('a changed spec maps to itself', () => {
  it('every spec on disk selects itself, in a group it can actually run in', () => {
    for (const spec of known) {
      const r = select([`tests/e2e/${spec}`]);
      const all = [...r.default, ...r.dbRead, ...r.db, ...r.nightlyOnly];
      expect(all, spec).toContain(spec);
    }
  });
  it('store-specific and nightly-only specs go to the group that can run them', () => {
    for (const spec of DB_READ_ONLY) expect(select([`tests/e2e/${spec}`]).dbRead).toContain(spec);
    for (const spec of DB_WRITE_ONLY) expect(select([`tests/e2e/${spec}`]).db).toContain(spec);
    for (const spec of NIGHTLY_ONLY) {
      // Not run by the gate: it prints a notice and the nightly runs it.
      const r = select([`tests/e2e/${spec}`]);
      expect(r.nightlyOnly).toContain(spec);
      expect(r.default).not.toContain(spec);
    }
  });
  it('runs both widths once a spec beyond smoke is selected', () => {
    expect(select(['tests/e2e/calendar.spec.ts']).projects).toEqual(['w1280', 'w375']);
  });
  it('a deleted spec is dropped, not run', () => {
    const r = select(['tests/e2e/gone.spec.ts']);
    expect(r.default).toEqual([SMOKE]);
  });
});

describe('a changed feature area maps to its specs', () => {
  it.each([
    ['src/components/calendar/month.tsx', ['calendar.spec.ts']],
    ['src/components/backlog/list.tsx', ['backlog.spec.ts', 'posts-library.spec.ts']],
    ['src/app/backlog/page.tsx', ['backlog.spec.ts', 'posts-library.spec.ts']],
    ['src/components/review/card.tsx', ['review.spec.ts']],
    ['src/components/schedule/slots.tsx', ['schedule.spec.ts']],
    ['src/application/schedule.ts', ['schedule.spec.ts']],
    ['src/replies/lib/x.ts', ['replies-smoke.spec.ts', 'replies-sources.spec.ts']],
    ['src/components/typefully/panel.tsx', ['typefully.spec.ts']],
    ['src/lib/auth/session.ts', ['auth.spec.ts']],
    ['src/components/visuals/brief.tsx', ['visuals.spec.ts']],
  ])('%s', (path, expected) => {
    const r = select([path]);
    for (const spec of expected) expect(r.default).toContain(spec);
    expect(r.default).toContain(SMOKE);
  });
  it('content-store code also selects the database-store specs', () => {
    const r = select(['src/application/content-db.ts']);
    expect(r.db).toEqual(expect.arrayContaining(['markdown-authority.spec.ts', 'content-write-cutover.spec.ts']));
    expect(r.dbRead).toContain('content-read-cutover.spec.ts');
  });
  it('unions several areas', () => {
    const r = select(['src/components/calendar/a.tsx', 'src/components/review/b.tsx']);
    expect(r.default).toEqual(expect.arrayContaining(['calendar.spec.ts', 'review.spec.ts']));
  });
});

describe('shared and unknown paths select the core set, never the full suite', () => {
  it.each([
    'src/lib/env.ts', 'src/domain/gates.ts', 'src/application/ports.ts', 'playwright.config.ts',
    'package.json', 'package-lock.json', '.github/workflows/ci.yml', '.github/workflows/nightly.yml',
    'tests/e2e/support/helpers.ts', 'next.config.ts', 'something/never/seen.xyz',
  ])('%s', (path) => {
    const r = select([path]);
    for (const spec of CORE) expect(r.default, `${path} ${spec}`).toContain(spec);
    expect(r.default.length).toBeLessThan(known.length / 2);
    expect(r.projects).toEqual(['w1280', 'w375']);
  });
  it('reports unknown paths so they are visible in the log', () => {
    expect(select(['something/never/seen.xyz']).unknown).toEqual(['something/never/seen.xyz']);
  });
  it('an unreadable change range falls back to the core set', () => {
    const r = selectFallback('no base');
    for (const spec of CORE) expect(r.default).toContain(spec);
  });
});

describe('mapping stays honest', () => {
  it('core specs exist on disk', () => {
    for (const spec of CORE) expect(known).toContain(spec);
  });
  it('every spec a rule names exists, so a rename cannot silently shrink the gate', () => {
    // Selecting with knownSpecs omitted keeps every name a rule lists.
    const paths = [
      'src/components/backlog/a.tsx', 'src/components/calendar/a.tsx', 'src/components/home/a.tsx', 'src/components/editor/a.tsx',
      'src/application/hooks.ts', 'src/integrations/ai/a.ts', 'src/application/ai-usage.ts', 'src/components/review/a.tsx',
      'src/components/schedule/a.tsx', 'src/components/typefully/a.tsx', 'src/components/reconcile/a.tsx', 'src/components/visuals/a.tsx',
      'src/components/image-transfer.tsx', 'src/components/panel/a.tsx', 'src/application/panel.ts', 'src/replies/a.ts',
      'src/lib/auth/a.ts', 'src/components/app-shell.tsx', 'src/app/globals.css', 'src/application/content-db.ts', 'src/lib/env.ts',
    ];
    const r = selectChecks(paths);
    for (const spec of [...r.default, ...r.dbRead, ...r.db, ...r.nightlyOnly]) expect(known, spec).toContain(spec);
  });
});

describe('rules cover the suite', () => {
  it('every spec a rule names exists on disk, for every rule', () => {
    for (const rule of RULES) for (const spec of rule.specs) expect(known, `${rule.re}`).toContain(spec);
  });
  it('every gate-runnable spec is reachable from a source path, not only from its own file', () => {
    const reachable = new Set<string>([...CORE, ...RULES.flatMap((r: { specs: string[] }) => r.specs)]);
    const missing = known.filter((s) => !reachable.has(s) && !NIGHTLY_ONLY.includes(s));
    expect(missing).toEqual([]);
  });
  it('nightly-only specs are reported, never silently dropped', () => {
    const r = select(['tests/e2e/sweep.spec.ts', 'tests/e2e/content-parity.spec.ts']);
    expect(r.nightlyOnly).toEqual(['content-parity.spec.ts', 'sweep.spec.ts']);
  });
});

describe('CS-102 future slots spec', () => {
  it('runs only against the database store, and is picked for the slot code', () => {
    expect(DB_WRITE_ONLY).toContain('future-slots.spec.ts');
    for (const p of ['src/domain/slot-pattern.ts', 'src/application/slots.ts', 'src/app/api/schedule/slots/route.ts', 'src/components/calendar/add-slots.tsx', 'tests/e2e/future-slots.spec.ts']) {
      const r = select([p]);
      expect(r.db, p).toContain('future-slots.spec.ts');
      expect(r.default, p).not.toContain('future-slots.spec.ts');
    }
  });
});
