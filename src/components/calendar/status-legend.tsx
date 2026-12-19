import { STATUS_LEGEND } from '@/domain/calendar';

/** One line under Calendar and Next up that says what each status word means. */
export function StatusLegend({ className = '' }: { className?: string }) {
  return <p data-testid="status-legend" className={`text-xs text-ink-soft ${className}`}>{STATUS_LEGEND}</p>;
}
