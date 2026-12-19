import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/**
 * DEP-01, DEP-02, QA-04, QA-01: the CI workflow itself is policy. These tests
 * read the committed workflow so a later edit cannot quietly weaken it.
 */
const gate = readFileSync('.github/workflows/ci.yml', 'utf8');
const nightly = readFileSync('.github/workflows/nightly.yml', 'utf8');
// Policy that must hold for the merge gate and the nightly alike.
const both = `${gate}\n${nightly}`;
// The complete pre-CS-094 coverage now lives in the nightly workflow.
const ci = nightly;

describe('DEP-01 deterministic clean-checkout pipeline', () => {
  it('the nightly runs the DB-write journey at both widths using the verified synthetic build on Ubuntu', () => {
    const job = ci.match(/^  browser-db-write:\n([\s\S]*?)(?=^  [\w-]+:)/m)?.[1];
    expect(job).toBeDefined();
    for (const required of ['runs-on: ubuntu-latest', 'needs: verify', 'contents: read', 'actions: read',
      '--name sweep-server', "CS_E2E_PREBUILT: '1'", 'CS_E2E_CONTENT_STORE: db\n',
      'tests/e2e/markdown-authority.spec.ts', 'tests/e2e/content-write-cutover.spec.ts', 'tests/e2e/image-pipeline.spec.ts',
      '--project=w375 --project=w1280']) expect(job).toContain(required);
    const aggregate = ci.match(/^  browser:\n([\s\S]*?)(?=^  [\w-]+:)/m)![1]!;
    expect(aggregate).toContain('browser-db-write]');
    expect(aggregate).toContain('DB_WRITE_RESULT: ${{ needs.browser-db-write.result }}');
    expect(aggregate).toContain('test "$DB_WRITE_RESULT" = success');
  });
  it('runs the complete suite every night and on manual dispatch (CI-FAST-3)', () => {
    expect(nightly).toMatch(/^  schedule:\n    - cron: '17 3 \* \* \*'$/m);
    expect(nightly).toMatch(/^  workflow_dispatch:/m);
    for (const required of ['browser-shard:', 'browser-db-read:', 'browser-db-write:', 'browser-sweep:', 'shard: [1, 2, 3, 4]',
      '--shard=${{ matrix.shard }}/4', '--project=w375 --project=w1280 --project=shadow-w375 --project=shadow-w1280',
      '--project=sweep-375 --project=sweep-1280 --project=sweep-fault-375 --project=sweep-fault-1280',
      'CS_E2E_CONTENT_STORE: db-read', 'git log -p --all', 'npm audit']) expect(nightly).toContain(required);
    expect(gate).not.toMatch(/^  schedule:/m);
    expect(gate).not.toMatch(/^  workflow_dispatch:/m);
  });

  it('the merge gate runs on every pull request and push to main, without the full suite (CI-FAST-1)', () => {
    expect(gate).toMatch(/^on:\n  push:\n    branches: \[main\]\n  pull_request:\n/m);
    for (const required of ['npm run check:env', 'npm run typecheck', 'npm run lint', 'npm run check:private', 'npm run check:secrets',
      'npm test', 'npm run build', 'npm audit --omit=dev --audit-level=high', 'scripts/select-ci-checks.mjs', 'CS_E2E_PREBUILT']) expect(gate).toContain(required);
    for (const forbidden of ['browser-shard', '--shard=', 'browser-sweep', 'sweep-server', 'git log -p --all', 'shadow-w']) expect(gate).not.toContain(forbidden);
  });

  it('one `merge gate` job passes only when every gate job succeeded, so skipped or cancelled never counts', () => {
    const job = gate.match(/^  merge-gate:\n([\s\S]*)$/m)![1]!;
    expect(job).toContain('name: merge gate');
    expect(job).toContain('if: always()');
    expect(job).toContain('needs: [verify, dependency-review]');
    expect(job).toContain('test "$VERIFY_RESULT" = success && test "$AUDIT_RESULT" = success');
    // Every job in the gate must be listed in `needs` of the summary.
    const jobs = [...gate.slice(gate.indexOf('\njobs:')).matchAll(/^  ([\w-]+):\n/gm)].map((m) => m[1]!).filter((n) => n !== 'merge-gate');
    for (const name of jobs) expect(job.match(/needs: \[([^\]]*)\]/)![1]).toContain(name);
  });

  it('the nightly result requires every nightly job to succeed', () => {
    const job = nightly.match(/^  nightly:\n([\s\S]*?)(?=^  [\w-]+:)/m)![1]!;
    expect(job).toContain('if: always()');
    expect(job).toContain('needs: [verify, browser, dependency-review]');
    expect(job).toContain('test "$VERIFY_RESULT" = success && test "$BROWSER_RESULT" = success && test "$AUDIT_RESULT" = success');
  });

  it('only the nightly alarm job may write issues (CI-FAST-4)', () => {
    expect(gate).not.toMatch(/\bissues:/);
    const writers = [...nightly.replace(/^\s*#.*$/gm, '').matchAll(/issues:\s*write/g)];
    expect(writers).toHaveLength(1);
    const alarm = nightly.match(/^  alarm:\n([\s\S]*)$/m)![1]!;
    expect(alarm).toContain('issues: write');
    expect(alarm).toContain('needs: nightly');
    for (const wide of ['contents: write', 'pull-requests: write', 'actions: write']) expect(both).not.toContain(wide);
  });

  it('installs from the lockfile and runs typecheck, lint, tests and a production build', () => {
    for (const step of ['npm ci', 'npm run typecheck', 'npm run lint', 'npm test', 'npm run build', 'npm run test:e2e']) {
      expect(ci).toContain(step);
    }
    expect(readFileSync('package-lock.json', 'utf8').length).toBeGreaterThan(1000);
  });
});

describe('DEP-02 public and fork CI cannot reach secrets', () => {
  it('uses pull_request (not pull_request_target), read-only permissions and no secrets', () => {
    expect(gate).toMatch(/^on:\n\s+push:/m);
    expect(gate).toContain('pull_request:');
    for (const file of [gate, nightly]) {
      // As a trigger key; the header comment is allowed to explain why it is not used.
      expect(file).not.toMatch(/^\s*pull_request_target\s*:/m);
      expect(file).toMatch(/^permissions:\n\s+contents: read/m);
      // A real secret reference looks like `${{ secrets.NAME }}`; the scanner's file name does not count.
      expect(file).not.toMatch(/\$\{\{\s*secrets\./);
      expect(file).toContain('CS_DATA_MODE: fake');
    }
    // The nightly never runs on pull requests, so fork code cannot reach its issues token.
    expect(nightly).not.toMatch(/^  (pull_request|push):/m);
  });

  it('pins every action to a commit SHA', () => {
    const uses = [...both.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]!);
    expect(uses.length).toBeGreaterThan(3);
    for (const u of uses) expect(u).toMatch(/@[0-9a-f]{40}$/);
  });
});

describe('QA-04 private-data scans cover repo, history and artifacts', () => {
  it('scans tracked files and full history, and uploads only the report directory', () => {
    // Tracked-file scans gate every change; the full-history scan runs nightly.
    for (const file of [gate, nightly]) {
      expect(file).toContain('npm run check:secrets');
      expect(file).toContain('npm run check:private');
      expect(file).toMatch(/path: playwright-report\//);
    }
    expect(nightly).toContain('git log -p --all');
  });
});

describe('QA-01 every acceptance ID is accounted for', () => {
  it('has a test reference or an explicit status with owner and reason', () => {
    const out = execFileSync(process.execPath, ['scripts/acceptance-matrix.mjs', '--check'], { encoding: 'utf8' });
    expect(out).toContain('all 107 IDs accounted for');
  });
});
