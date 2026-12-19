import { StateLegend } from './state-mark';

/** The one legend (four plain states) used by every Calendar view and by Next up. */
export function StatusLegend({ className = '' }: { className?: string }) {
  return <StateLegend className={className} />;
}
