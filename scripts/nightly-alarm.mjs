// Nightly alarm (CS-094): one issue labelled `nightly-red`.
//   red nightly   -> open the issue, or comment on the one that is open
//   green nightly -> comment and close it
//   anything else (cancelled, skipped) -> change nothing
//
//   node scripts/nightly-alarm.mjs --result success|failure|cancelled|skipped [--dry-run]
//
// Uses the `gh` CLI with the job's own token. Only the nightly alarm job has
// `issues: write`. --dry-run prints what it would do and calls nothing.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const LABEL = 'nightly-red';
export const TITLE = 'Nightly full suite is red';

/** Pure decision: what to do given the nightly result and the open alarm issues. */
export function decide(result, openIssues) {
  const first = openIssues[0]?.number;
  if (result === 'success') return first === undefined ? { action: 'none' } : { action: 'close', number: first };
  if (result === 'failure') return first === undefined ? { action: 'open' } : { action: 'comment', number: first };
  return { action: 'none' };
}

function body(result, runUrl, sha) {
  return `Nightly run result: ${result}\nCommit: ${sha}\nRun: ${runUrl}`;
}

/** @param {{ result: string, runUrl: string, sha: string, dryRun?: boolean, gh: (args: string[]) => string, log?: (m: string) => void }} o */
export function runAlarm({ result, runUrl, sha, dryRun = false, gh, log = console.log }) {
  const read = (args) => gh(args);
  const write = (args) => {
    if (dryRun) { log(`dry-run: gh ${args.join(' ')}`); return ''; }
    return gh(args);
  };
  const open = JSON.parse(read(['issue', 'list', '--label', LABEL, '--state', 'open', '--json', 'number', '--limit', '10']) || '[]');
  const plan = decide(result, open);
  log(`result=${result} open=${open.length} -> ${plan.action}${plan.number ? ` #${plan.number}` : ''}`);
  if (plan.action === 'open') {
    write(['label', 'create', LABEL, '--color', 'D93F0B', '--description', 'The nightly full suite failed', '--force']);
    write(['issue', 'create', '--title', TITLE, '--label', LABEL, '--body', body(result, runUrl, sha)]);
  } else if (plan.action === 'comment') {
    write(['issue', 'comment', String(plan.number), '--body', `Still red.\n${body(result, runUrl, sha)}`]);
  } else if (plan.action === 'close') {
    write(['issue', 'close', String(plan.number), '--comment', `Green again.\n${body(result, runUrl, sha)}`]);
  }
  return plan;
}

function main(argv) {
  const i = argv.indexOf('--result');
  const result = i >= 0 ? argv[i + 1] : undefined;
  if (!result) { console.error('--result is required'); process.exit(2); }
  const dryRun = argv.includes('--dry-run');
  const repo = process.env.GITHUB_REPOSITORY;
  const runUrl = `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo ?? 'unknown'}/actions/runs/${process.env.GITHUB_RUN_ID ?? '0'}`;
  const gh = (args) => execFileSync('gh', repo ? [...args, '--repo', repo] : args, { encoding: 'utf8' });
  runAlarm({ result, runUrl, sha: process.env.GITHUB_SHA ?? 'unknown', dryRun, gh });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
