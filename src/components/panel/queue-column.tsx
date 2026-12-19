'use client';

import { useEffect, useRef } from 'react';
import type { BacklogNavigation } from '../backlog/backlog-navigation';

/**
 * The queue column of the desktop post workspace (CS-100): the library's current
 * source and lane, in the library's order, with the open post highlighted.
 * It only lists and opens posts; Previous / Next / J / K walk the same list.
 * Shown from 1280 px; below that the header's Previous / Next is the queue.
 */
export function QueueColumn({ queue, current, position, onOpen, disabled }: {
  queue: NonNullable<BacklogNavigation['queue']>;
  current: string;
  /** "4 of 212", the open post's place in the whole result. */
  position: string | undefined;
  onOpen: (id: string) => void;
  disabled: boolean;
}) {
  const currentRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { currentRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [current]);
  return (
    <nav aria-label="Post queue" data-testid="queue-column" className="hidden w-56 shrink-0 flex-col overflow-hidden border-r border-line bg-card min-[1280px]:flex">
      <div className="border-b border-line px-3 py-2">
        {queue.source ? <p className="truncate text-xs text-ink-soft">{queue.source}</p> : null}
        <p className="text-sm font-semibold" data-testid="queue-heading">{queue.heading}{position ? ` · ${position}` : ''}</p>
      </div>
      <ol className="min-h-0 flex-1 overflow-y-auto">
        {queue.items.map((item) => {
          const active = item.id === current;
          return (
            <li key={item.id}>
              <button
                ref={active ? currentRef : undefined}
                type="button"
                disabled={disabled}
                data-queue-id={item.id}
                aria-current={active ? 'true' : undefined}
                onClick={() => { if (!active) onOpen(item.id); }}
                className={`block min-h-11 w-full border-b border-line px-3 py-2 text-left text-sm ${active ? 'bg-primary-soft font-semibold' : 'hover:bg-paper'} disabled:opacity-60`}
              >
                <span className="line-clamp-2 break-words">{item.title}</span>
                <span className="mt-0.5 block text-xs font-normal text-ink-soft">{item.platforms.join(' + ') || 'No platform'} · {item.state}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
