import { describe, expect, it } from 'vitest';
// @ts-expect-error dependency-free Node CLI
import { LABEL, decide, runAlarm } from '../../../scripts/nightly-alarm.mjs';

/** CI-FAST-4: red opens or comments on one issue; green closes it; anything else changes nothing. */
function fakeGh(open: { number: number }[]) {
  const calls: string[][] = [];
  const gh = (args: string[]) => { calls.push(args); return args[0] === 'issue' && args[1] === 'list' ? JSON.stringify(open) : ''; };
  return { gh, calls, writes: () => calls.filter((c) => !(c[0] === 'issue' && c[1] === 'list')) };
}
const base = { runUrl: 'https://example.test/run/1', sha: 'abc123', log: () => undefined };

describe('decide', () => {
  it('red with no open issue opens one', () => expect(decide('failure', [])).toEqual({ action: 'open' }));
  it('red with an open issue comments on it', () => expect(decide('failure', [{ number: 7 }])).toEqual({ action: 'comment', number: 7 }));
  it('green with an open issue closes it', () => expect(decide('success', [{ number: 7 }])).toEqual({ action: 'close', number: 7 }));
  it('green with nothing open does nothing', () => expect(decide('success', [])).toEqual({ action: 'none' }));
  it.each(['cancelled', 'skipped', '', 'unknown'])('%s changes nothing, so it can never close or open an alarm', (r) => {
    expect(decide(r, [{ number: 7 }])).toEqual({ action: 'none' });
    expect(decide(r, [])).toEqual({ action: 'none' });
  });
});

describe('runAlarm', () => {
  it('opens one labelled issue on red', () => {
    const f = fakeGh([]);
    runAlarm({ ...base, result: 'failure', gh: f.gh });
    expect(f.writes().map((c) => c.slice(0, 2).join(' '))).toEqual(['label create', 'issue create']);
    expect(f.writes()[1]).toContain(LABEL);
  });
  it('closes the open issue on green', () => {
    const f = fakeGh([{ number: 9 }]);
    runAlarm({ ...base, result: 'success', gh: f.gh });
    expect(f.writes()).toHaveLength(1);
    expect(f.writes()[0]!.slice(0, 3)).toEqual(['issue', 'close', '9']);
  });
  it('dry run reads but never writes', () => {
    const f = fakeGh([]);
    const lines: string[] = [];
    runAlarm({ ...base, result: 'failure', dryRun: true, gh: f.gh, log: (m: string) => lines.push(m) });
    expect(f.writes()).toEqual([]);
    expect(lines.join('\n')).toContain('dry-run: gh issue create');
  });
});
