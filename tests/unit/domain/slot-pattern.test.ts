import { describe, expect, it } from 'vitest';
import { parseContentId } from '@/domain/schedule';
import { formatDayShort } from '@/domain/calendar';
import { slotLabel } from '@/domain/slot-label';
import { shortWhen } from '@/domain/display';
import { syntheticScheduleRows, contentIdFor, SYNTH_DATES } from '@/fixtures/synthetic';
import {
  DAILY_SLOT_PATTERN, DEFAULT_HORIZON_DAYS, existingSlotIds, generateSlots, lastSlotDay, planDefault, previewLine, promptLine, slotContentId, slotDateText, newSlotRow,
} from '@/domain/slot-pattern';

const clock = { today: '2026-12-19', now: '10:00' };

describe('SLOT-1: daily pattern and generator', () => {
  it('is the five-slot pattern the live rows follow, in Taipei time', () => {
    expect(DAILY_SLOT_PATTERN.map((p) => `${p.platform} ${p.slot} ${p.time}`)).toEqual([
      'X Main 08:00', 'Threads Main 08:15', 'X 2nd 20:00', 'Threads 2nd 20:15', 'LinkedIn Main 21:00',
    ]);
  });

  it('creates exactly five slots a day with the IDs, links and fields existing rows use', () => {
    const rows = generateSlots({ from: '2026-12-20', to: '2026-12-21' }, new Set(), clock);
    expect(rows).toHaveLength(10);
    expect(rows.slice(0, 5)).toEqual([
      { content_id: '2026-12-20-MAIN-X', parent_content_id: null, posted: false, date: 'Sun 20 Dec', platform: 'X', slot: 'Main', publish_time: '08:00' },
      { content_id: '2026-12-20-MAIN-TH', parent_content_id: '2026-12-20-MAIN-X', posted: false, date: 'Sun 20 Dec', platform: 'Threads', slot: 'Main', publish_time: '08:15' },
      { content_id: '2026-12-20-2ND-X', parent_content_id: null, posted: false, date: 'Sun 20 Dec', platform: 'X', slot: '2nd', publish_time: '20:00' },
      { content_id: '2026-12-20-2ND-TH', parent_content_id: '2026-12-20-2ND-X', posted: false, date: 'Sun 20 Dec', platform: 'Threads', slot: '2nd', publish_time: '20:15' },
      { content_id: '2026-12-20-MAIN-LI', parent_content_id: null, posted: false, date: 'Sun 20 Dec', platform: 'LinkedIn', slot: 'Main', publish_time: '21:00' },
    ]);
    for (const r of rows) {
      expect(parseContentId(r.content_id)).toMatchObject({ platform: r.platform, slot: r.slot });
      if (r.parent_content_id) expect(parseContentId(r.parent_content_id)).toMatchObject({ platform: 'X', slot: r.slot });
      expect('post_type' in r).toBe(false); // content type left blank
    }
  });

  it('matches the live rows: same IDs, same display date text, same times and parent links as the fixtures', () => {
    const fixture = syntheticScheduleRows().slice(2);
    for (const iso of SYNTH_DATES) {
      for (const p of DAILY_SLOT_PATTERN) {
        const mine = newSlotRow(iso, p);
        const theirs = fixture.find((r) => r.values.includes(mine.content_id));
        expect(theirs, mine.content_id).toBeDefined();
        expect(contentIdFor(iso, p.slot, p.platform)).toBe(mine.content_id);
        expect(theirs!.values).toEqual(expect.arrayContaining([mine.date, mine.publish_time]));
        if (p.platform === 'Threads') expect(theirs!.values).toContain(mine.parent_content_id);
      }
    }
  });

  it('never creates a slot in the past: earlier days are skipped, and today keeps only slots still ahead', () => {
    const rows = generateSlots({ from: '2026-12-17', to: '2026-12-19' }, new Set(), { today: '2026-12-19', now: '20:10' });
    // Threads 2nd at 20:15 is still ahead but its X slot (20:00) has passed and does not exist: no orphan.
    expect(rows.map((r) => r.content_id)).toEqual(['2026-12-19-MAIN-LI']);
    expect(generateSlots({ from: '2026-12-19', to: '2026-12-19' }, new Set(['2026-12-19-2ND-X']), { today: '2026-12-19', now: '20:10' }).map((r) => r.content_id)).toEqual(['2026-12-19-2ND-TH', '2026-12-19-MAIN-LI']);
    for (const now of ['08:10', '20:05']) {
      const ids = generateSlots({ from: '2026-12-19', to: '2026-12-19' }, new Set(), { today: '2026-12-19', now }).map((r) => r);
      for (const r of ids) if (r.parent_content_id) expect(ids.map((x) => x.content_id)).toContain(r.parent_content_id);
    }
    expect(generateSlots({ from: '2026-12-01', to: '2026-12-18' }, new Set(), clock)).toEqual([]);
  });

  it('never duplicates an existing slot, and fills only the missing ones on a partly filled day', () => {
    const have = new Set(['2026-12-22-MAIN-X', '2026-12-22-MAIN-TH', '2026-12-22-MAIN-LI']);
    const rows = generateSlots({ from: '2026-12-22', to: '2026-12-22' }, have, clock);
    expect(rows.map((r) => r.content_id)).toEqual(['2026-12-22-2ND-X', '2026-12-22-2ND-TH']);
    expect(generateSlots({ from: '2026-12-22', to: '2026-12-22' }, new Set([...have, ...rows.map((r) => r.content_id)]), clock)).toEqual([]);
  });

  it('refuses a malformed or backwards range', () => {
    expect(generateSlots({ from: '2026-12-25', to: '2026-12-20' }, new Set(), clock)).toEqual([]);
    expect(generateSlots({ from: '2026-02-30', to: '2026-03-02' }, new Set(), clock)).toEqual([]);
  });

  it('ignores rows without a readable Content ID, such as a blank row', () => {
    expect([...existingSlotIds(['', 'not-an-id', '2026-12-22-MAIN-X'])]).toEqual(['2026-12-22-MAIN-X']);
    expect(lastSlotDay(['', 'x'])).toBeNull();
  });
});

describe('SLOT-2: the year comes from the Content ID, so December to January resolves to the right day', () => {
  it('rolls over the year boundary without losing or repeating a day', () => {
    const rows = generateSlots({ from: '2026-12-30', to: '2027-01-02' }, new Set(), clock);
    const days = [...new Set(rows.map((r) => r.content_id.slice(0, 10)))];
    expect(days).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(rows).toHaveLength(20);
    expect(slotContentId('2027-01-01', DAILY_SLOT_PATTERN[0]!)).toBe('2027-01-01-MAIN-X');
    expect(rows.find((r) => r.content_id === '2027-01-01-MAIN-TH')).toMatchObject({ date: 'Fri 1 Jan', parent_content_id: '2027-01-01-MAIN-X' });
  });

  it('reads the day back from the Content ID, not from the yearless date text', () => {
    // "Fri 1 Jan" exists in 2027 and again in 2032: only the ID can tell them apart.
    for (const [iso, text] of [['2026-12-31', 'Thu 31 Dec'], ['2027-01-01', 'Fri 1 Jan'], ['2027-12-31', 'Fri 31 Dec'], ['2028-02-29', 'Tue 29 Feb']] as const) {
      expect(slotDateText(iso)).toBe(text);
      expect(parseContentId(`${iso}-MAIN-X`)!.isoDate).toBe(iso);
    }
  });

  it('shows the right weekday and date wherever a slot is displayed, whatever the machine timezone', () => {
    expect(slotLabel('2027-01-01', '08:00')).toBe('Fri 1 Jan \u00b7 08:00');
    expect(shortWhen({ isoDate: '2027-01-01', time: '08:00' })).toBe('Fri 1 Jan, 08:00');
    expect(formatDayShort('2026-12-31')).toEqual({ weekday: 'Thu', date: '31 Dec' });
  });

  it('the default plan carries across the boundary from a December last slot', () => {
    const ids = generateSlots({ from: '2026-12-19', to: '2026-12-31' }, new Set(), { today: '2026-12-19', now: '00:00' }).map((r) => r.content_id);
    const plan = planDefault(ids, { today: '2026-12-19', now: '10:00' });
    expect(plan.lastDay).toBe('2026-12-31');
    expect(plan.from).toBe('2027-01-01');
    expect(plan.to).toBe('2027-01-30');
  });
});

describe('default range and prompt', () => {
  it('starts the day after the last slot and reaches six weeks from today', () => {
    const ids = generateSlots({ from: '2026-12-19', to: '2026-12-25' }, new Set(), { today: '2026-12-19', now: '00:00' }).map((r) => r.content_id);
    const plan = planDefault(ids, clock);
    expect(plan).toMatchObject({ from: '2026-12-26', to: '2027-01-30', lastDay: '2026-12-25', low: true });
    expect(DEFAULT_HORIZON_DAYS).toBe(42);
    expect(plan.count).toBe(36 * 5);
    expect(previewLine(plan)).toBe('5 slots a day from 26 Dec 2026 to 30 Jan 2027, 180 slots');
  });

  it('starts today when the last slot is in the past or there are none', () => {
    expect(planDefault(['2026-10-03-MAIN-X'], clock)).toMatchObject({ from: '2026-12-19', runwayDays: 0, low: true });
    expect(planDefault([], clock)).toMatchObject({ from: '2026-12-19', lastDay: null, low: true });
    expect(promptLine(planDefault([], clock))).toBe('There are no future slots.');
  });

  it('re-starts on a partly filled last day so its missing slots are filled', () => {
    const plan = planDefault(['2026-12-30-MAIN-X', '2026-12-29-MAIN-X'], clock);
    expect(plan.from).toBe('2026-12-30');
  });

  it('shows the prompt only when fewer than 14 days of slots remain', () => {
    const upTo = (end: string) => generateSlots({ from: '2026-12-19', to: end }, new Set(), { today: '2026-12-19', now: '00:00' }).map((r) => r.content_id);
    expect(planDefault(upTo('2027-01-01'), clock)).toMatchObject({ runwayDays: 14, low: false });
    expect(planDefault(upTo('2026-12-31'), clock)).toMatchObject({ runwayDays: 13, low: true });
    expect(promptLine(planDefault(upTo('2026-12-31'), clock))).toBe('Slots run out on 31 Dec 2026.');
  });
});
