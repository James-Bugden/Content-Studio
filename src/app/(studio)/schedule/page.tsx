import type { Metadata } from 'next';
import { getServices } from '@/application/container';
import { loadBoard } from '@/application/board';
import { today as taipeiTodayForServer } from '@/application/schedule';
import { ErrorState, PageHeader, StateView } from '@/components';
import { AddSlots } from '@/components/calendar/add-slots';
import { CalendarNav } from '@/components/calendar/calendar-nav';
import { DayList } from '@/components/calendar/day-list';
import { MonthGrid } from '@/components/calendar/month-grid';
import { CalendarAutoSync } from '@/components/calendar/calendar-auto-sync';
import { StatusLegend } from '@/components/calendar/status-legend';
import { NeedsStrip } from '@/components/calendar/needs-strip';
import { WeekGrid } from '@/components/calendar/week-grid';
import type { Board } from '@/domain/board';
import {
  addMonths,
  formatDayLong,
  formatMonth,
  formatWeekRange,
  monthGrid,
  monthOf,
  needsYou,
  parseIsoDate,
  parseMonth,
  parseView,
} from '@/domain/calendar';
import { isAppError } from '@/domain/errors';
import { addDays, weekStart } from '@/domain/schedule';
import { calendarSyncCandidates } from '@/domain/published-sync';
import { syncFreshness } from '@/domain/typefully-view';
import { isTestMode } from '@/replies/lib/server/test-mode';
import { requireActor } from '@/lib/auth';

export const metadata: Metadata = { title: 'Calendar | Content Studio' };
export const dynamic = 'force-dynamic';

/** Wall-clock time for sync freshness; read once per request. */
function currentTime(): number {
  return Date.now();
}

/**
 * Calendar (UX redesign). Week, month and list views over the board read model,
 * with "Needs you this week" on top so the next thing to do is obvious. Every date
 * is Taipei and comes from Content IDs, never from the browser's timezone (UX-07).
 * Cards open the slot panel (`?slot=<Content ID>`).
 */
export default async function SchedulePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActor('viewer');
  const sp = await searchParams;
  const view = parseView(sp.view);
  const day = taipeiTodayForServer();
  const thisWeek = weekStart(day);
  const week = weekStart(parseIsoDate(sp.week) ?? day);
  const month = parseMonth(sp.month) ?? monthOf(parseIsoDate(sp.week) ?? day);
  const grid = monthGrid(month);
  const repo = getServices().repo;

  let board: Board;
  let stripBoard: Board;
  try {
    if (view === 'month') {
      const covers = thisWeek >= grid.first && addDays(thisWeek, 6) <= grid.days[grid.days.length - 1]!;
      board = await loadBoard(repo, { from: grid.first, days: grid.days.length, requireSchedule: true });
      stripBoard = covers ? board : await loadBoard(repo, { from: thisWeek, days: 7, requireSchedule: true });
    } else {
      board = await loadBoard(repo, { from: week, days: 7, requireSchedule: true });
      stripBoard = board;
    }
  } catch (error) {
    return (
      <>
        <PageHeader title="Calendar" description="Taipei time" />
        <ErrorState code={isAppError(error) ? error.code : 'UNKNOWN'} />
      </>
    );
  }

  // Refresh Typefully status for the rows on screen (CS-098). Owner only; best effort, so a
  // failed read here never breaks the page. Browser journeys count syncs by hand, as on Published.
  let syncRows: ReturnType<typeof calendarSyncCandidates> = [];
  if (actor.role === 'owner' && !isTestMode()) {
    try {
      const nowMs = currentTime();
      syncRows = calendarSyncCandidates(await repo.listSchedule(), board.slots.filter((s) => !s.empty).map((s) => s.contentId), (cell) => syncFreshness(cell, nowMs).at);
    } catch { syncRows = []; }
  }

  const stripWeek = view === 'month' ? thisWeek : week;
  const isThisWeek = stripWeek === thisWeek;
  const needs = needsYou(stripBoard.slots, stripWeek, addDays(stripWeek, 6));
  const period =
    view === 'month'
      ? { label: formatMonth(month), unit: 'month' as const, prev: addMonths(month, -1), next: addMonths(month, 1) }
      : { label: formatWeekRange(week), unit: 'week' as const, prev: addDays(week, -7), next: addDays(week, 7) };

  const canAdd = actor.role === 'owner' && board.slotPlan;
  const addSlots = canAdd ? <div className="my-3"><AddSlots plan={board.slotPlan!} /></div> : null;
  const selectedDay = view === 'month' ? parseIsoDate(sp.day) : null;

  return (
    <>
      <PageHeader title="Calendar" description="Taipei time" />
      {canAdd && board.slotPlan!.low ? addSlots : null}
      <NeedsStrip
        heading={isThisWeek ? 'Needs you this week' : `Needs you in the week of ${formatDayLong(stripWeek)}`}
        emptyText={isThisWeek ? 'Nothing needs you this week.' : 'Nothing needs you that week.'}
        items={needs}
      />
      <CalendarNav view={view} period={period} week={week} />
      <StatusLegend className="mt-3" />
      {syncRows.length > 0 ? <CalendarAutoSync rows={syncRows} /> : null}
      <div className="mt-4">
        {board.slots.length === 0 ? (
          <>
            <StateView kind="empty" title="There are no slots in this period." nextStep={null} />
            {canAdd && !board.slotPlan!.low ? addSlots : null}
          </>
        ) : view === 'month' ? (
          <MonthGrid grid={grid} today={board.today} slots={board.slots} selected={selectedDay} />
        ) : (
          <>
            {view === 'week' ? <WeekGrid className="hidden lg:grid" start={week} today={board.today} slots={board.slots} /> : null}
            <DayList className={view === 'week' ? 'flex lg:hidden' : 'flex'} start={week} today={board.today} slots={board.slots} />
          </>
        )}
      </div>
      {board.slots.length > 0 && canAdd && !board.slotPlan!.low ? addSlots : null}
    </>
  );
}
