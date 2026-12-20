'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { contentIdSchema, libraryIdSchema } from '@/domain/mutation';
import { useLeaveConfirmation } from '../leave-confirm';
import { useHydrated } from '../use-hydrated';
import { PostPanel } from './post-panel';
import { QueuePanel } from './queue-panel';
import { panelHref } from './open-panel-link';
import { BacklogPostPanel } from './backlog-post-panel';
import { SlotPanel } from './slot-panel';
import { QueueColumn } from './queue-column';
import { useBacklogNavigation } from '../backlog/backlog-navigation';
import { classifyShortcut, enabledButton, ensurePanelFocus, listPostIds, neighbour } from './shortcuts';
import { isTypingTarget } from '../keyboard';
import { buttonClass } from '../button-styles';
import { LIBRARY_BACKLOG_PAGE_SIZE } from '@/domain/library-backlog';
import { InlineResult } from '../inline-result';
import { StateView } from '../state-view';

/** Backlog owns its host so its server read decides whether a panel may mount. */
export function StudioPanelHost() {
  const pathname = usePathname();
  return pathname === '/backlog' ? null : <PanelHost />;
}

/**
 * Side-panel host (UX redesign). Backlog mounts it with the server's read-only
 * decision; other routes share the layout host. When the URL
 * carries `?post=<Library ID>`, `?slot=<Content ID>` or `?queue=<Library ID>`, a
 * panel slides in from the right (full screen on a phone) so a post, a
 * schedule slot or a backlog idea can be read, edited and (for a post or slot)
 * approved and scheduled without leaving the page. Native <dialog>: focus is
 * trapped, Escape closes, and unsaved edits are guarded before closing.
 */
export function PanelHost({ readOnly = false }: { readOnly?: boolean }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const navigationEpoch = useRef(0);
  const { navigation: shared, setSearch, setSearchPage, setResult, refreshTotals } = useBacklogNavigation();
  // The page behind the panel hands its list over in an effect, which can run before this panel finishes
  // hydrating. Until then show what the server rendered (no list), or React rejects the server HTML (#418).
  const hydrated = useHydrated();
  const navigation = hydrated ? shared : null;
  const [moving, setMoving] = useState(false);
  /** Where the post's title, meta and tabs go on desktop: the one header row (CS-100). */
  const [headerHost, setHeaderHost] = useState<HTMLElement | null>(null);
  /** The queue the open post came from. An approved post drops out of its lane, so the column keeps the list it opened with (CS-100). */
  const [queueSnapshot, setQueueSnapshot] = useState<NonNullable<typeof navigation>['queue'] | null>(null);
  const [navigationError, setNavigationError] = useState('');
  const [failedDirection, setFailedDirection] = useState<-1 | 1>(1);
  const { guard, dialog } = useLeaveConfirmation();
  /** A Backlog draft was saved while the panel was open, so the table refreshes once on close (CS-047). */
  const rowsStale = useRef(false);
  /** The post whose in-flight save should be followed by moving to the next post. */
  const advanceAfterSave = useRef<string | null>(null);

  // The promote page already uses `?slot=` to pick a target slot, so the panel stays shut there.
  const ownsSlotParam = /^\/ready\/[^/]+\/promote$/.test(pathname);
  const postParam = params.get('post');
  const slotParam = params.get('slot');
  const queueParam = params.get('queue');
  const post = postParam && libraryIdSchema.safeParse(postParam).success ? postParam : null;
  const slot = !post && !ownsSlotParam && slotParam && contentIdSchema.safeParse(slotParam).success ? slotParam : null;
  const queue = !post && !slot && queueParam && libraryIdSchema.safeParse(queueParam).success ? queueParam : null;
  const open = Boolean(post || slot || queue) && !(pathname === '/backlog' && readOnly);

  useEffect(() => {
    const onDeleted = () => {
      navigationEpoch.current++;
      const next = new URLSearchParams(window.location.search);
      next.delete('post');
      window.history.replaceState(null, '', `${pathname}${next.size ? `?${next}` : ''}`);
      ref.current?.close();
      refreshTotals();
      router.refresh();
    };
    window.addEventListener('cs:post-deleted', onDeleted);
    // An undone delete brings the post back into the list behind the panel.
    const onRestored = () => { refreshTotals(); if (pathname === '/review') router.refresh(); };
    window.addEventListener('cs:post-restored', onRestored);
    return () => { window.removeEventListener('cs:post-deleted', onDeleted); window.removeEventListener('cs:post-restored', onRestored); };
  }, [pathname, refreshTotals, router]);

  useEffect(() => {
    if (pathname === '/backlog' && params.get('view') !== 'ideas') return;
    setSearch('');
    setSearchPage(1);
    setResult(null);
  }, [pathname, params, setSearch, setSearchPage, setResult]);

  const close = useCallback(() => {
    guard(() => {
      navigationEpoch.current += 1;
      setNavigationError('');
      const next = new URLSearchParams(params.toString());
      next.delete('post');
      next.delete('slot');
      next.delete('queue');
      const q = next.toString();
      const href = q ? `${pathname}?${q}` : pathname;
      if (pathname === '/backlog' && post) {
        window.history.replaceState(null, '', href);
        // One refresh after a bulk pass instead of a full Sheet re-read after every save.
        if (rowsStale.current) {
          rowsStale.current = false;
          router.refresh();
        }
      } else {
        router.replace(href, { scroll: false });
        router.refresh();
      }
    });
  }, [guard, params, pathname, post, router]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      // Not on the first button (Save & next): a stray Enter must not move to another post.
      body.current?.focus({ preventScroll: true });
    }
    if (!open && el.open) el.close();
  }, [open]);

  const onBacklog = pathname === '/backlog';
  // The Posts library hands over its open page (and a way to fetch the next one), so Previous / Next cross pages.
  const libraryNav = pathname === '/review' && navigation ? navigation : null;
  // Outside the Backlog the order is the list behind the panel: its post links, top to bottom.
  const [listIds, setListIds] = useState<string[]>([]);
  // The last list order that contained the open post. An approved post may drop out of the list behind the
  // panel; J/K must still know where it was, so the next one opens.
  const lastIds = useRef<string[]>([]);
  useEffect(() => {
    if (onBacklog || !post) return;
    const read = () => {
      const live = listPostIds();
      if (live.includes(post)) lastIds.current = live;
      const ids = lastIds.current;
      setListIds((previous) => (previous.join('|') === ids.join('|') ? previous : ids));
    };
    queueMicrotask(read);
    // The list behind the panel can stream in or refresh after the panel opens; follow it.
    const root = document.querySelector('main') ?? document.body;
    let frame = 0;
    const observer = new MutationObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(read); });
    observer.observe(root, { childList: true, subtree: true });
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [onBacklog, post, pathname, params]);
  // Saving, approving or moving on disables or replaces the button that had focus, which would drop it to the page
  // behind the panel and stop every shortcut. When that happens, put it back inside the panel.
  useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => ensurePanelFocus(el, body.current));
    });
    observer.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [open]);

  const index = navigation && post ? navigation.ids.indexOf(post) : -1;
  const byNavigation = onBacklog || (libraryNav !== null && index >= 0);
  const hasPrevious = byNavigation ? index > 0 || index === 0 && (navigation?.page ?? 1) > 1 : Boolean(post && neighbour(listIds, post, -1));
  const hasNext = byNavigation ? index >= 0 && (index < (navigation?.ids.length ?? 0) - 1 || (navigation?.page ?? 1) < (navigation?.totalPages ?? 1)) : Boolean(post && neighbour(listIds, post, 1));

  const liveQueue = navigation?.queue && post && index >= 0 ? navigation.queue : null;
  useEffect(() => {
    if (liveQueue) queueMicrotask(() => setQueueSnapshot(liveQueue));
    else if (!post) queueMicrotask(() => setQueueSnapshot(null));
  }, [liveQueue, post]);
  const shownQueue = liveQueue ?? (post && queueSnapshot?.items.some((i) => i.id === post) ? queueSnapshot : null);
  const position = navigation && post && index >= 0 ? `${(navigation.page - 1) * (navigation.pageSize ?? LIBRARY_BACKLOG_PAGE_SIZE) + index + 1} of ${navigation.total}` : undefined;
  const nextOnPage = navigation && index >= 0 ? navigation.ids[index + 1] ?? null : null;

  function moveTo(direction: -1 | 1) {
    if (!byNavigation) { moveInList(direction); return; }
    if (!navigation || !post || moving) return;
    guard(async () => {
      const epoch = navigationEpoch.current;
      setMoving(true);
      setNavigationError('');
      try {
        const target = await navigation.adjacent(post, direction);
        if (epoch !== navigationEpoch.current) return;
        const next = new URLSearchParams(params.toString());
        if (!navigation.privateSearch) next.set('page', String(target.page));
        const href = panelHref(pathname, next, { post: target.id });
        // Crossing a page needs the server to render the other page, so the list and this walk follow it.
        if (libraryNav && target.page !== navigation.page) router.replace(href, { scroll: false });
        else window.history.replaceState(null, '', href);
      } catch (error) {
        setFailedDirection(direction);
        setNavigationError(error instanceof Error ? error.message : 'The next post could not load. Try again.');
      } finally {
        setMoving(false);
      }
    });
  }

  /** The queue column opens a post of the library's open page, through the same guard as Previous / Next. */
  function openFromQueue(id: string) {
    if (!libraryNav || moving) return;
    guard(() => {
      navigationEpoch.current += 1;
      setNavigationError('');
      const next = new URLSearchParams(params.toString());
      window.history.replaceState(null, '', panelHref(pathname, next, { post: id }));
    });
  }

  /**
   * Save and next (CS-047): saves the open draft when it has changes, then moves
   * to the next post in the current sort and filters. With nothing to save it
   * just moves on. A failed save stays put with its error, so nothing is lost.
   * The editor reports success after its saved state reaches the dirty guard;
   * if something was typed during the save, the guard still asks.
   */
  function saveAndNext() {
    if (!post || moving) return;
    const save = ref.current?.querySelector<HTMLButtonElement>('button[data-shortcut="save-draft"]');
    if (save && !save.disabled) {
      advanceAfterSave.current = post;
      save.click();
      return;
    }
    if (hasNext) moveTo(1);
  }

  function onDraftSaved() {
    rowsStale.current = true;
    // Saved or reviewed: re-read the approved / queued totals now, not when the panel closes (CS-059).
    refreshTotals();
    if (advanceAfterSave.current !== post) return;
    advanceAfterSave.current = null;
    if (hasNext) moveTo(1);
  }

  function onDraftSaveFailed() {
    advanceAfterSave.current = null;
  }

  /** J/K on Next up and Review: follow the post links in page order (#247). */
  function moveInList(direction: -1 | 1): boolean {
    const live = listPostIds();
    const target = post ? neighbour(post && live.includes(post) ? live : lastIds.current, post, direction) : null;
    if (!target) return false;
    guard(() => router.replace(panelHref(pathname, params, { post: target }), { scroll: false }));
    return true;
  }

  /**
   * Review shortcuts (CS-043, CS-047, #247). Cmd/Ctrl+S saves the open draft from anywhere in
   * the panel; J/K and the arrow keys follow the Backlog's current sort and
   * filters through the same guarded Previous/Next (or the post links in page order on
   * Next up and Review), but never while typing.
   * Escape is the dialog's own cancel, which already runs the guarded close.
   * Cmd/Ctrl+Enter is Save and next, Cmd/Ctrl+Shift+Enter presses Approve and queue
   * only while that button is enabled, and Alt+↓/↑ move posts, all of which also
   * work from inside the copy so a bulk pass never needs the mouse.
   */
  function onPanelKeyDown(event: React.KeyboardEvent<HTMLDialogElement>) {
    const target = event.target instanceof Element ? event.target : null;
    if (target && target.closest('dialog') !== ref.current) return;
    const action = classifyShortcut(event, isTypingTarget(event.target));
    if (!action) return;
    if (action === 'approve-and-queue') {
      if (!post) return;
      event.preventDefault();
      enabledButton(ref.current, 'button[data-shortcut="approve-and-queue"]')?.click();
      return;
    }
    if (action === 'save-and-next') {
      if (post) { event.preventDefault(); saveAndNext(); }
      return;
    }
    if (action === 'save-draft') {
      event.preventDefault();
      enabledButton(ref.current, 'button[data-shortcut="save-draft"]')?.click();
      return;
    }
    if (!post) return;
    const direction = action === 'next' ? 1 : -1;
    if (byNavigation) {
      event.preventDefault();
      if (direction === 1 ? hasNext : hasPrevious) moveTo(direction);
    } else if (moveInList(direction)) event.preventDefault();
  }

  return (
    <>
      <dialog
        ref={ref}
        onKeyDown={onPanelKeyDown}
        aria-labelledby="panel-title"
        aria-label={post ? 'Post' : slot ? 'Schedule slot' : 'Backlog idea'}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className={`m-0 ml-auto h-dvh max-h-none w-full max-w-none bg-white p-0 text-ink backdrop:bg-ink/30 ${post ? 'sm:w-[min(70rem,calc(100vw-4rem))] min-[1280px]:w-[calc(100vw-3rem)]!' : 'sm:w-[min(44rem,100vw)]'}`}
      >
        {open ? (
          <div className="flex h-full flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-card px-4 py-2">
              <p className="text-xs font-semibold tracking-wide text-ink-soft min-[1280px]:sr-only">{post ? 'Post' : slot ? 'Schedule slot' : 'Backlog idea'}</p>
              {post && pathname !== '/backlog' ? <div ref={setHeaderHost} className="hidden min-w-0 flex-1 min-[1280px]:block" data-panel-header-host /> : null}
              {post ? <nav aria-label="Move between posts" className="ml-auto flex items-center gap-2 text-sm">
                {libraryNav && position ? <span data-testid="panel-position" className="tabular-nums text-ink-soft">{position}</span> : null}
                <button type="button" aria-keyshortcuts="K ArrowUp" title="Previous post (K or ↑)" disabled={!hasPrevious || moving} onClick={() => moveTo(-1)} className="min-h-11 rounded border border-line px-2 disabled:opacity-40">Previous</button>
                <button type="button" aria-keyshortcuts="J ArrowDown" title="Next post (J or ↓)" disabled={!hasNext || moving} onClick={() => moveTo(1)} className="min-h-11 rounded border border-line px-2 disabled:opacity-40">Next</button>
                <button type="button" data-shortcut="save-and-next" aria-keyshortcuts="Control+Enter Meta+Enter" title={hasNext ? 'Save this draft if changed, then open the next post (Ctrl or Cmd + Enter)' : 'Save this draft (last post in these results)'} disabled={moving} onClick={saveAndNext} className={buttonClass('primary')}>
                  {hasNext ? 'Save & next' : 'Save'}
                </button>
              </nav> : null}
              <button type="button" onClick={close} className="inline-flex min-h-11 items-center gap-1 rounded-md px-3 text-sm hover:bg-paper">
                <span aria-hidden="true">✕</span> Close
              </button>
            </div>
            {moving ? <StateView kind="loading" title="Loading adjacent post…" /> : null}
            {navigationError ? <InlineResult tone="error">{navigationError} <button type="button" className="min-h-11 font-semibold underline" onClick={() => moveTo(failedDirection)}>Try again</button></InlineResult> : null}
            <div className="flex min-h-0 flex-1">
            {post && shownQueue ? <QueueColumn queue={shownQueue} current={post} position={position} onOpen={openFromQueue} disabled={moving} /> : null}
            <div ref={body} tabIndex={-1} role="group" aria-labelledby="panel-title" data-panel-body className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-4 outline-none focus-visible:outline-none">
              {post && pathname === '/backlog' ? <BacklogPostPanel key={post} libraryId={post} nextId={nextOnPage} position={position} onSaved={onDraftSaved} onSaveFailed={onDraftSaveFailed} /> : null}
              {post && pathname !== '/backlog' ? <PostPanel key={post} libraryId={post} headerHost={headerHost} onSaved={onDraftSaved} onSaveFailed={onDraftSaveFailed} /> : null}
              {slot ? <SlotPanel key={slot} contentId={slot} /> : null}
              {queue ? <QueuePanel key={queue} libraryId={queue} /> : null}
            </div>
            </div>
          </div>
        ) : null}
      </dialog>
      {dialog}
    </>
  );
}
