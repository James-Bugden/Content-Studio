'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { nextHeaderSort, type BacklogSort, type LibraryBacklogFilters } from '@/domain/library-backlog';
import { useLeaveConfirmation } from '../leave-confirm';
import { isTypingTarget } from '../keyboard';
import { adjacentPosition } from '@/domain/backlog-navigation';
import { useBacklogNavigation, type BacklogResult } from './backlog-navigation';
import { ImageBacklog } from './image-backlog';
import { StateView } from '../state-view';
import { nextHistoryMode } from '@/lib/client/url-state';
import { listMemoryKey, readListMemory, tabStorage, writeListMemory } from '@/lib/client/list-memory';

type Props = {
  initial: BacklogResult;
  filters: Pick<LibraryBacklogFilters, 'source' | 'platform' | 'pesto' | 'status' | 'sort' | 'dir' | 'group'>;
  /** Owner may edit PESTO in place (CS-054). */
  canEdit?: boolean;
  pestoOptions?: readonly string[];
  emptyLibrary?: boolean;
};



function showRow(id: string | null) {
  if (!id) return;
  const row = document.querySelector<HTMLElement>(`[data-backlog-id="${CSS.escape(id)}"]`);
  const box = row?.getBoundingClientRect();
  if (row && box && (box.top < 0 || box.bottom > window.innerHeight)) row.scrollIntoView({ block: 'center' });
}

const subscribeHydration = () => () => {};
const clientHydrated = () => true;
const serverHydrated = () => false;

const SEARCH_KEY = 'cs:backlog-search';

/**
 * Filters, sort, group, view and page live in the URL (enum values only). Search
 * text never goes in a URL (SEC-10: private post copy); it is remembered for this
 * tab instead, so reload and Back keep the view. The scroll position and the last
 * opened row are remembered per view the same way (#247).
 */
export function LibraryBacklogExplorer({ initial, filters, canEdit = false, pestoOptions = [], emptyLibrary = false }: Props) {
  // Like the post editor, accept input only once React can retain it. A full
  // pagination navigation can show the server-rendered field before hydration.
  const hydrated = useSyncExternalStore(subscribeHydration, clientHydrated, serverHydrated);
  const { source, platform, pesto, status, sort, dir, group } = filters;
  const router = useRouter();
  const pathname = usePathname() ?? '/backlog';
  const { guard, dialog } = useLeaveConfirmation();
  const searchInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [compact, setCompact] = useState(true);
  const [showHooks, setShowHooks] = useState(false);
  const params = useSearchParams();
  const pageHref = (target: number) => {
    const next = new URLSearchParams(params.toString());
    next.delete('post');
    next.set('page', String(target));
    return `/backlog?${next}`;
  };
  const postParam = params.get('post');
  const memoryKey = listMemoryKey(pathname, new URLSearchParams(params.toString()));
  const { setNavigation, search, setSearch, searchPage, setSearchPage, result, setResult } = useBacklogNavigation();
  const filtersKey = JSON.stringify([source, platform, pesto, status, sort, dir, group]);
  const previousFilters = useRef(filtersKey);
  const requestedPage = Number(params.get('page'));
  const page = search.trim() ? searchPage : Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const queryKey = JSON.stringify([search, page, filtersKey, retry]);
  const currentQuery = useRef<string | null>(queryKey);
  const pageRequests = useRef(new Set<AbortController>());
  useEffect(() => {
    currentQuery.current = queryKey;
    const requests = pageRequests.current;
    return () => {
      currentQuery.current = null;
      for (const controller of requests) controller.abort();
      requests.clear();
    };
  }, [queryKey]);

  useEffect(() => {
    if (previousFilters.current !== filtersKey) {
      previousFilters.current = filtersKey;
      setSearchPage(1);
      setResult(null);
    }
  }, [filtersKey, setSearchPage, setResult]);

  useEffect(() => {
    const refreshSearch = () => {
      if (!search.trim()) return;
      setResult(null);
      setPending(true);
      setError(false);
      setRetry(value => value + 1);
    };
    window.addEventListener('cs:post-deleted', refreshSearch);
    window.addEventListener('cs:post-restored', refreshSearch);
    return () => {
      window.removeEventListener('cs:post-deleted', refreshSearch);
      window.removeEventListener('cs:post-restored', refreshSearch);
    };
  }, [search, setResult]);

  useEffect(() => {
    if (!search.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setPending(true);
      setError(false);
      try {
        const response = await fetch('/api/backlog/search', {
          method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ search, page: searchPage, source, platform, pesto, status, sort, dir, group }),
        });
        const body = await response.json() as BacklogResult;
        if (!response.ok || !body.ok) throw new Error('search_failed');
        if (!controller.signal.aborted) setResult({ key: queryKey, data: body });
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setPending(false);
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, searchPage, source, platform, pesto, status, sort, dir, group, retry, queryKey, setResult]);

  const matched = result?.key === queryKey ? result.data : null;
  const loading = Boolean(search.trim() && !matched && !error);
  const active = matched ?? initial;
  const usable = !pending && !loading && !error && (!search.trim() || Boolean(matched));

  const adjacent = useCallback(async (id: string, direction: -1 | 1) => {
    if (!usable) throw new Error('Wait for the current results to load.');
    const ids = active.rows.map((row) => row.value.libraryId);
    const position = adjacentPosition(ids, id, direction, active.page, active.totalPages);
    if (!position) throw new Error('This post is no longer in the current results. Close it and reopen a post from the list.');
    if (position.id) return { id: position.id, page: position.page };
    const requestedKey = JSON.stringify([search, position.page, filtersKey, retry]);
    const controller = new AbortController();
    pageRequests.current.add(controller);
    let next: BacklogResult;
    try {
      const response = await fetch('/api/backlog/search', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ search, page: position.page, source, platform, pesto, status, sort, dir, group }),
      });
      if (!response.ok) throw new Error('The next page could not load. Try again.');
      next = await response.json() as BacklogResult;
    } finally {
      pageRequests.current.delete(controller);
    }
    if (!next.ok || next.page !== position.page || next.totalPages < next.page || !next.rows.length) throw new Error('The results changed. Close the editor and reopen a post from the list.');
    // A filter/search change while the request was in flight cannot move the editor
    // to an unrelated result, even if the old response happens to arrive last.
    if (currentQuery.current !== queryKey) throw new Error('The results changed. Try again from the current list.');
    const target = position.edge === 'last' ? next.rows.at(-1) : next.rows[0];
    if (!target) throw new Error('The adjacent post could not be found.');
    setResult({ key: requestedKey, data: next });
    if (search.trim()) setSearchPage(next.page);
    return { id: target.value.libraryId, page: next.page };
  }, [usable, active, search, filtersKey, retry, source, platform, pesto, status, sort, dir, group, queryKey, setResult, setSearchPage]);

  useEffect(() => {
    if (!usable) { setNavigation(null); return; }
    setNavigation({ ids: active.rows.map((row) => row.value.libraryId), page: active.page, totalPages: active.totalPages, total: active.total, privateSearch: Boolean(search.trim()), adjacent });
    return () => setNavigation(null);
  }, [usable, active, adjacent, search, setNavigation]);

  // Remember the search text for this tab (debounced) and bring it back after a reload or when returning.
  const searchRestored = useRef(false);
  useEffect(() => {
    if (searchRestored.current) return;
    searchRestored.current = true;
    const saved = tabStorage()?.getItem(SEARCH_KEY);
    if (saved && !search) queueMicrotask(() => { setSearch(saved.slice(0, 120)); setSearchPage(1); setResult(null); setPending(true); });
    // Once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      try { if (search.trim()) tabStorage()?.setItem(SEARCH_KEY, search); else tabStorage()?.removeItem(SEARCH_KEY); } catch { /* optional */ }
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Scroll position and the last opened row, restored when the view is shown again.
  const lastOpened = useRef<string | null>(null);
  useEffect(() => {
    const store = tabStorage();
    const memory = readListMemory(store, memoryKey);
    lastOpened.current = memory?.lastId ?? null;
    if (memory && window.scrollY < 1 && !postParam) {
      const frame = requestAnimationFrame(() => {
        window.scrollTo(0, memory.scrollY);
        showRow(memory.lastId);
      });
      return () => cancelAnimationFrame(frame);
    }
    // Per view; the open post is handled by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memoryKey]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => writeListMemory(tabStorage(), memoryKey, { scrollY: window.scrollY, lastId: lastOpened.current });
    const onScroll = () => { clearTimeout(timer); timer = setTimeout(save, 150); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); clearTimeout(timer); save(); };
  }, [memoryKey]);
  const previousPost = useRef<string | null>(postParam);
  useEffect(() => {
    if (postParam) {
      lastOpened.current = postParam;
      writeListMemory(tabStorage(), memoryKey, { scrollY: window.scrollY, lastId: postParam });
    } else if (previousPost.current) {
      // The panel closed after J/K moved on: make sure the row you were on is in view.
      showRow(previousPost.current);
    }
    previousPost.current = postParam;
  }, [postParam, memoryKey]);

  // `/` jumps to search, unless the user is typing somewhere or a dialog (the post panel) is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      if (isTypingTarget(event.target) || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      searchInput.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Sort and direction live in the URL (enum values only); search text never does.
  const sortBy = (key: BacklogSort) => {
    const next = nextHeaderSort({ sort, dir }, key);
    const query = new URLSearchParams(params.toString());
    query.delete('post');
    query.delete('page');
    if (next.sort === 'sheet') query.delete('sort'); else query.set('sort', next.sort);
    if (next.dir === 'asc') query.delete('dir'); else query.set('dir', next.dir);
    const q = query.toString();
    guard(() => router[nextHistoryMode()](q ? `${pathname}?${q}` : pathname, { scroll: false }));
  };
  return <section aria-label="Browse Content Library" className="space-y-3">
    <div className="flex flex-wrap items-center gap-3">
      <label htmlFor="library-search" className="text-sm font-medium max-md:sr-only">Find a post</label>
      <input ref={searchInput} id="library-search" type="search" aria-keyshortcuts="/" value={search} maxLength={120} readOnly={!hydrated}
        onChange={(event) => { setSearch(event.target.value); setSearchPage(1); setResult(null); setPending(Boolean(event.target.value.trim())); setError(false); }}
        placeholder="Search title, hook, content or source" className="min-h-11 min-w-64 flex-1 rounded-md border border-line bg-card px-3 text-sm" />
    </div>
    <div className="flex flex-wrap items-center gap-4 text-sm">
      <label className="inline-flex min-h-11 items-center gap-2 max-md:hidden"><input type="checkbox" checked={compact} onChange={(e) => setCompact(e.target.checked)} /> Compact rows</label>
      <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" checked={showHooks} onChange={(e) => setShowHooks(e.target.checked)} /> Show hook columns</label>
    </div>
    <p className="text-sm text-ink-soft" aria-live="polite">
      {pending || loading ? 'Searching…' : error ? 'Results unavailable.' : `${active.total} ${active.total === 1 ? 'post' : 'posts'} · page ${active.page} of ${active.totalPages}`}.
    </p>
    {pending || loading ? <StateView kind="loading" title="Searching…" /> : null}
    {error ? <StateView kind="provider_error" title="Search could not load" detail="Your search text is kept here." action={<button type="button" className="min-h-11 font-semibold underline" onClick={() => { setPending(true); setError(false); setRetry((n) => n + 1); }}>Try again</button>} /> : null}
    {search.trim() && (pending || loading || error) ? null : active.total === 0 ? <StateView kind={emptyLibrary ? 'empty' : 'no_match'} nextStep={emptyLibrary ? null : undefined} />
      : <ImageBacklog key={JSON.stringify([filtersKey, active.page, search])} rows={active.rows} statuses={active.statuses} compact={compact} showHooks={showHooks} canEdit={canEdit} pestoOptions={pestoOptions}
        sort={sort ?? 'sheet'} dir={dir ?? 'asc'} group={group} groupTotals={active.groupTotals} onSort={sortBy} />}
    {/* Keep search controls mounted and focusable during loading and at page edges.
        aria-disabled plus guarded handlers prevents navigation without losing keyboard focus. */}
    {active.totalPages > 1 && !error ? <nav aria-label="Backlog pages" className="flex items-center justify-between text-sm">
      {search.trim() ? <button type="button" aria-disabled={pending || loading || active.page <= 1} onClick={() => { if (pending || loading || active.page <= 1) return; setPending(true); setSearchPage(active.page - 1); }} className="min-h-11 text-primary underline aria-disabled:opacity-40">Previous page</button>
        : active.page > 1 ? <a className="min-h-11 py-3 text-primary underline" href={pageHref(active.page - 1)}>Previous page</a> : <span />}
      <span>Page {active.page} / {active.totalPages}</span>
      {search.trim() ? <button type="button" aria-disabled={pending || loading || active.page >= active.totalPages} onClick={() => { if (pending || loading || active.page >= active.totalPages) return; setPending(true); setSearchPage(active.page + 1); }} className="min-h-11 text-primary underline aria-disabled:opacity-40">Next page</button>
        : active.page < active.totalPages ? <a className="min-h-11 py-3 text-primary underline" href={pageHref(active.page + 1)}>Next page</a> : <span />}
    </nav> : null}
    {dialog}
  </section>;
}
