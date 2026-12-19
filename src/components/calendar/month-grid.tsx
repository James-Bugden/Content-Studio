import type { SlotSummary } from '@/domain/board';
import { CALENDAR_PLATFORMS, SLOT_STATE_META, formatDayLong, monthOf, slotState, sortByTime, urgentCount, type MonthGrid as Grid } from '@/domain/calendar';
import { GuardedLink } from '../guarded-link';
import { ListSlotCard } from './slot-card';
import { StateGlyph } from './state-mark';

/**
 * Month view (CS-101): Monday-to-Sunday grid. Each day shows one mark per slot, grouped under
 * its platform, in the four states. A day with no slots says so and looks different from a
 * day whose slots are all empty. Clicking a day opens that day's slots below the grid
 * (`?day=`), so the owner never leaves Month; "Open week" is still one click away.
 */
const SHORT: Record<string, string> = { X: 'X', Threads: 'TH', LinkedIn: 'LI' };
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function dayLabel(d: string, isToday: boolean, mine: SlotSummary[]): string {
  const urgent = urgentCount(mine);
  const parts = mine.length
    ? CALENDAR_PLATFORMS.flatMap((p) => {
        const ps = sortByTime(mine.filter((s) => s.platform === p));
        return ps.length ? [`${p} ${ps.map((s) => SLOT_STATE_META[slotState(s)].label).join(', ')}`] : [];
      })
    : ['no slots'];
  return [formatDayLong(d) + (isToday ? ', today' : ''), ...parts, urgent ? `${urgent} urgent` : '', 'Show this day'].filter(Boolean).join('. ');
}

export function MonthGrid({ grid, today, slots, selected }: { grid: Grid; today: string; slots: SlotSummary[]; selected?: string | null }) {
  const href = (d: string) => `/schedule?view=month&month=${grid.month}&day=${d}#month-day`;
  return (
    <div data-testid="month-grid">
      <div aria-hidden="true" className="grid grid-cols-7 gap-1 pb-1 text-center text-xs font-semibold text-ink-soft">
        {WEEKDAYS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <ol className="grid grid-cols-7 gap-1">
        {grid.days.map((d) => {
          const mine = slots.filter((s) => s.isoDate === d);
          const inMonth = monthOf(d) === grid.month;
          const isToday = d === today;
          const isSelected = d === selected;
          const dayNum = Number(d.slice(8, 10));
          const frame = isToday
            ? 'border-2 border-primary bg-primary-soft'
            : isSelected
              ? 'border-2 border-ink bg-card'
              : mine.length === 0
                ? 'border-transparent bg-paper text-ink-soft'
                : inMonth
                  ? 'border-line bg-card'
                  : 'border-line bg-paper text-ink-soft';
          return (
            <li key={d} data-date={d} data-has-slots={mine.length ? 'yes' : 'no'} className="min-w-0">
              <GuardedLink
                href={href(d)}
                aria-label={dayLabel(d, isToday, mine)}
                aria-current={isSelected ? 'true' : undefined}
                className={`flex h-full min-h-20 flex-col gap-1 rounded-md border p-1 text-left text-[11px] leading-tight hover:border-ink sm:p-2 sm:text-xs ${frame}`}
              >
                <span className="flex flex-wrap items-baseline justify-between gap-x-1">
                  <span className="text-sm font-semibold">{dayNum}</span>
                  {isToday ? <span className="text-[10px] font-bold">Today</span> : isSelected ? <span className="text-[10px] font-bold">Shown</span> : null}
                </span>
                {urgentCount(mine) ? (
                  <span data-urgent className="font-bold text-block">
                    {urgentCount(mine)}<span className="hidden sm:inline"> urgent</span><span className="sm:hidden" aria-hidden="true">!</span>
                  </span>
                ) : null}
                {mine.length === 0 ? (
                  <span className="text-[10px] italic sm:text-xs">No slots</span>
                ) : (
                  CALENDAR_PLATFORMS.map((p) => {
                    const ps = sortByTime(mine.filter((s) => s.platform === p));
                    if (!ps.length) return null;
                    return (
                      <span key={p} data-platform-marks={p} className="flex flex-wrap items-center gap-0.5">
                        <span className="w-5 shrink-0 font-semibold sm:w-auto sm:pr-1">
                          <span className="sm:hidden">{SHORT[p]}</span>
                          <span className="hidden sm:inline">{p}</span>
                        </span>
                        {ps.map((s) => (
                          <StateGlyph key={s.contentId} state={slotState(s)} />
                        ))}
                      </span>
                    );
                  })
                )}
              </GuardedLink>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-xs text-ink-soft">One mark per slot. X is X, TH is Threads and LI is LinkedIn on small screens. A day that says &ldquo;No slots&rdquo; has none planned.</p>
      {selected && grid.days.includes(selected) ? <DayDetail day={selected} month={grid.month} slots={slots.filter((s) => s.isoDate === selected)} today={today} /> : null}
    </div>
  );
}

function DayDetail({ day, month, slots, today }: { day: string; month: string; slots: SlotSummary[]; today: string }) {
  const sorted = sortByTime(slots);
  return (
    <section aria-labelledby="month-day-h" data-testid="month-day-detail" data-day={day} id="month-day" className="mt-4 scroll-mt-20 rounded-lg border border-line bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="month-day-h" className="text-base font-semibold">{formatDayLong(day)}</h2>
        <span className="flex items-center gap-1">
          <GuardedLink href={`/schedule?view=week&week=${day}`} className="inline-flex min-h-11 items-center px-2 text-sm font-semibold underline">Open week</GuardedLink>
          <GuardedLink href={`/schedule?view=month&month=${month}`} className="inline-flex min-h-11 items-center px-2 text-sm font-semibold underline">Close</GuardedLink>
        </span>
      </div>
      {sorted.length === 0 ? (
        <p className="mt-2 text-sm text-ink-soft">No slots on this day.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {sorted.map((s) => (
            <li key={s.contentId}>
              <ListSlotCard slot={s} past={day < today} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
