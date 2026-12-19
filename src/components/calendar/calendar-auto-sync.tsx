'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { runSyncJobs, selectSyncJobs, type SyncCandidate } from '@/domain/published-sync';
import { readAttempts, syncCall, writeAttempts } from '../published/published-auto-sync';

/**
 * Quiet Typefully status refresh when Calendar opens (CS-098). It is the Published
 * sync, unchanged: the same per-row endpoint, the same age limits, the same cap and
 * three-at-a-time queue, and the same remembered attempts, so reopening the page does
 * not repeat a try. No timer. It never blocks the page; if Typefully fails the page
 * stays as it was and one quiet line says so.
 */
export function CalendarAutoSync({ rows }: { rows: SyncCandidate[] }) {
  const router = useRouter();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const attempts = readAttempts();
    const jobs = selectSyncJobs(rows, Date.now(), attempts);
    if (jobs.length === 0) return;
    setTimeout(() => {
      setProgress({ done: 0, total: jobs.length });
      void runSyncJobs(jobs, syncCall, {
        onAttempt: (contentId, action) => {
          attempts[`${contentId}:${action}`] = Date.now();
          writeAttempts(attempts);
        },
        onRow: (done, total) => setProgress({ done, total }),
      }).then(({ failedRows }) => {
        setProgress(null);
        setFailed(failedRows > 0);
        router.refresh();
      });
    }, 0);
    // Once per visit: the rows prop changes after the refresh and must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div aria-live="polite" className="text-xs text-ink-soft empty:hidden" data-testid="calendar-sync">
      {progress ? <p role="status">Checking Typefully {Math.min(progress.done + 1, progress.total)} of {progress.total}…</p> : null}
      {!progress && failed ? <p>Typefully could not be checked for some posts. The calendar shows the last known status.</p> : null}
    </div>
  );
}
