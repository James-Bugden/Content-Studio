import type { CalendarView } from '@/domain/calendar';
import { GuardedLink } from '../guarded-link';

/**
 * View switch (week, month, list; Week is desktop only) and Previous / Today / Next for the calendar.
 * State lives in the URL (`?view=`, `?week=`, `?month=`) so every view can be
 * linked and reloaded.
 */
type Period = { label: string; unit: 'week' | 'month'; prev: string; next: string };

const VIEWS: { view: CalendarView; label: string }[] = [
  { view: 'week', label: 'Week' },
  { view: 'month', label: 'Month' },
  { view: 'list', label: 'List' },
];

function href(view: CalendarView, key: 'week' | 'month', value?: string): string {
  const p = new URLSearchParams({ view });
  if (value) p.set(key, value);
  return `/schedule?${p.toString()}`;
}

const pill = 'inline-flex min-h-11 min-w-11 items-center justify-center px-3 text-sm font-semibold';

export function CalendarNav({ view, period, week }: { view: CalendarView; period: Period; week: string }) {
  const key = period.unit;
  // Below the desktop width Week renders the same list as List, so only List is offered there (CS-101).
  const phoneWeek = view === 'week';
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
      <nav aria-label="Calendar view">
        <ul className="inline-flex gap-1 rounded-lg border border-line bg-paper p-1">
          {VIEWS.map((v) => {
            const active = v.view === view;
            return (
              <li key={v.view} className={v.view === 'week' ? 'hidden lg:block' : undefined}>
                <GuardedLink
                  href={v.view === 'month' ? href('month', 'month') : href(v.view, 'week', week)}
                  aria-current={active ? 'page' : undefined}
                  className={`${pill} rounded-md ${active ? 'bg-card text-ink shadow-sm' : phoneWeek && v.view === 'list' ? 'bg-card text-ink shadow-sm lg:bg-transparent lg:text-ink-soft lg:shadow-none' : 'text-ink-soft hover:bg-card'}`}
                >
                  {v.label}
                </GuardedLink>
              </li>
            );
          })}
        </ul>
      </nav>
      <nav aria-label={period.unit === 'week' ? 'Weeks' : 'Months'} className="flex flex-wrap items-center gap-2">
        <GuardedLink href={href(view, key, period.prev)} aria-label={`Previous ${period.unit}`} className={`${pill} rounded-md border border-line bg-card hover:bg-paper`}>
          <span aria-hidden="true">‹</span><span className="sr-only">Previous {period.unit}</span>
        </GuardedLink>
        <GuardedLink href={href(view, key)} className={`${pill} rounded-md border border-line bg-card hover:bg-paper`}>
          Today
        </GuardedLink>
        <GuardedLink href={href(view, key, period.next)} aria-label={`Next ${period.unit}`} className={`${pill} rounded-md border border-line bg-card hover:bg-paper`}>
          <span className="sr-only">Next {period.unit}</span><span aria-hidden="true">›</span>
        </GuardedLink>
        <p className="w-full text-sm font-semibold sm:w-auto sm:pl-2" aria-live="polite">
          {period.label}
        </p>
      </nav>
    </div>
  );
}
