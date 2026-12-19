import type { Platform, Slot } from './enums';
import { addDays, isPastSlot, parseContentId } from './schedule';

/**
 * Future schedule slots (CS-102). Pure and timezone-independent.
 *
 * The daily pattern is the one the live Schedule already follows: five slots a
 * day, Taipei wall-clock. Every date is a Taipei `YYYY-MM-DD` taken from, and
 * written into, the Content ID (`YYYY-MM-DD-<MAIN|2ND>-<X|TH|LI>`), which carries
 * the year. The stored `Date` text ("Wed 7 Oct") has no year and is display only:
 * nothing reads a day back from it.
 */
export type PatternSlot = { platform: Platform; slot: Slot; time: string; suffix: 'X' | 'TH' | 'LI' };

/** The daily pattern, in the order slots happen. Edit here only; there is no UI for it. */
export const DAILY_SLOT_PATTERN: readonly PatternSlot[] = [
  { platform: 'X', slot: 'Main', time: '08:00', suffix: 'X' },
  { platform: 'Threads', slot: 'Main', time: '08:15', suffix: 'TH' },
  { platform: 'X', slot: '2nd', time: '20:00', suffix: 'X' },
  { platform: 'Threads', slot: '2nd', time: '20:15', suffix: 'TH' },
  { platform: 'LinkedIn', slot: 'Main', time: '21:00', suffix: 'LI' },
] as const;

export const SLOTS_PER_DAY = DAILY_SLOT_PATTERN.length;
/** Default reach of "Add slots": this many days from today. */
export const DEFAULT_HORIZON_DAYS = 42;
/** Show the prompt when fewer than this many days of slots remain. */
export const LOW_RUNWAY_DAYS = 14;
/** Largest range one request may create (guards a tampered request). */
export const MAX_RANGE_DAYS = 120;

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function slotContentId(isoDate: string, p: Pick<PatternSlot, 'slot' | 'suffix'>): string {
  return `${isoDate}-${p.slot.toUpperCase()}-${p.suffix}`;
}

/** The stored display text, in the existing format and with the existing English month names: "Wed 7 Oct". */
export function slotDateText(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return `${WEEKDAY[t.getUTCDay()]} ${d} ${MONTH[t.getUTCMonth()]}`;
}

/** The typed row the database stores for one new, empty slot. */
export type NewSlotRow = {
  content_id: string;
  parent_content_id: string | null;
  posted: false;
  date: string;
  platform: Platform;
  slot: Slot;
  publish_time: string;
};

export function newSlotRow(isoDate: string, p: PatternSlot): NewSlotRow {
  return {
    content_id: slotContentId(isoDate, p),
    parent_content_id: p.platform === 'Threads' ? slotContentId(isoDate, { slot: p.slot, suffix: 'X' }) : null,
    posted: false,
    date: slotDateText(isoDate),
    platform: p.platform,
    slot: p.slot,
    publish_time: p.time,
  };
}

export function isRealIsoDate(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === raw;
}

export type SlotRange = { from: string; to: string };

/**
 * Rows to create for [from, to]: every pattern slot of every day, minus slots
 * whose Content ID already exists and minus anything already in the past.
 */
export function generateSlots(range: SlotRange, existingIds: ReadonlySet<string>, clock: { today: string; now: string }): NewSlotRow[] {
  const rows: NewSlotRow[] = [];
  if (!isRealIsoDate(range.from) || !isRealIsoDate(range.to) || range.from > range.to) return rows;
  for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
    if (day < clock.today) continue;
    for (const p of DAILY_SLOT_PATTERN) {
      if (isPastSlot(day, p.time, clock.today, clock.now)) continue;
      const row = newSlotRow(day, p);
      if (existingIds.has(row.content_id)) continue;
      // A Threads slot links to its X slot. When that X slot is already past (so not
      // created) and does not exist, the Threads slot would be an orphan: skip it.
      if (row.parent_content_id && !existingIds.has(row.parent_content_id) && !rows.some((r) => r.content_id === row.parent_content_id)) continue;
      rows.push(row);
    }
  }
  return rows;
}

/** Content IDs of every existing slot row that follows the ID convention. Rows without a readable ID are ignored. */
export function existingSlotIds(contentIds: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const id of contentIds) if (parseContentId(id)) out.add(id.trim());
  return out;
}

/** Last day that has a slot, or null when the schedule is empty. */
export function lastSlotDay(contentIds: readonly string[]): string | null {
  let last: string | null = null;
  for (const id of contentIds) {
    const parsed = parseContentId(id);
    if (parsed && (last === null || parsed.isoDate > last)) last = parsed.isoDate;
  }
  return last;
}

export type SlotPlan = {
  from: string;
  to: string;
  /** Slots that would be created. */
  count: number;
  /** Days that get at least one new slot. */
  days: number;
  /** Last day that has a slot today, or null. */
  lastDay: string | null;
  /** Days of slots left from today through the last slot day (0 when none). */
  runwayDays: number;
  /** True when fewer than LOW_RUNWAY_DAYS days of slots remain. */
  low: boolean;
};

/**
 * The default plan: from the day after the last existing slot (the last day
 * itself when it is only partly filled), or today when that is in the past,
 * through six weeks from today.
 */
export function planDefault(contentIds: readonly string[], clock: { today: string; now: string }): SlotPlan {
  const ids = existingSlotIds(contentIds);
  const lastDay = lastSlotDay(contentIds);
  const to = addDays(clock.today, DEFAULT_HORIZON_DAYS);
  let from = clock.today;
  if (lastDay !== null && lastDay >= clock.today) {
    const complete = DAILY_SLOT_PATTERN.every((p) => ids.has(slotContentId(lastDay, p)));
    from = complete ? addDays(lastDay, 1) : lastDay;
  }
  const rows = generateSlots({ from, to }, ids, clock);
  const runwayDays = lastDay !== null && lastDay >= clock.today ? Math.round((Date.parse(lastDay) - Date.parse(clock.today)) / 86_400_000) + 1 : 0;
  return {
    from,
    to,
    count: rows.length,
    days: new Set(rows.map((r) => r.content_id.slice(0, 10))).size,
    lastDay,
    runwayDays,
    low: runwayDays < LOW_RUNWAY_DAYS,
  };
}

export const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return `${d} ${MONTH[t.getUTCMonth()]} ${y}`;
};

/** "5 slots a day from 12 Jan 2027 to 6 Feb 2027, 130 slots" */
export function previewLine(plan: Pick<SlotPlan, 'from' | 'to' | 'count'>): string {
  return `${SLOTS_PER_DAY} slots a day from ${dayLabel(plan.from)} to ${dayLabel(plan.to)}, ${plan.count} ${plan.count === 1 ? 'slot' : 'slots'}`;
}

/** The one prompt line shown on Calendar and Next up when the slots are running out. */
export function promptLine(plan: Pick<SlotPlan, 'lastDay' | 'runwayDays'>): string {
  if (plan.lastDay === null || plan.runwayDays === 0) return 'There are no future slots.';
  return `Slots run out on ${dayLabel(plan.lastDay)}.`;
}
