'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { PLATFORMS } from '@/domain/enums';
import {
  NONE_VALUE, NO_THEME_LABEL, POSTS_GROUPS, POSTS_GROUP_LABEL, POSTS_SORTS, POSTS_SORT_LABEL, defaultDirection, parsePostsUrl, serializePostsUrl, type PostsUrlState,
} from '@/domain/posts-library';
import { nextHistoryMode } from '@/lib/client/url-state';
import { useLeaveConfirmation } from '../leave-confirm';
import { isTypingTarget } from '../keyboard';

/**
 * Filter row for the Posts library: Platform, Theme, Group by, Sort and one
 * search box. Every value lives in the URL (`platform`, `theme`, `group`, `sort`,
 * `dir`, `q`), so a view can be linked, reloaded and walked back to. The page is
 * server-rendered, so a change is a navigation, never a client-side filter over
 * a downloaded library.
 */
const select = 'min-h-11 rounded-md border border-line bg-card px-2 text-sm';

export function PostsToolbar({ themes, hasThemeNone }: { themes: string[]; hasThemeNone: boolean }) {
  const router = useRouter();
  const pathname = usePathname() ?? '/review';
  const params = useSearchParams();
  const { guard, dialog } = useLeaveConfirmation();
  const state = parsePostsUrl(params);
  const [text, setText] = useState(state.q);
  const input = useRef<HTMLInputElement>(null);
  // Phones: the search box stays in view, the other controls sit behind one Filters button.
  const [expanded, setExpanded] = useState(false);
  const urlQ = state.q;
  // Back / Forward and "Clear filters" change the address; the box follows it.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setText(urlQ); }, [urlQ]);

  // Changes made before the address has caught up (a select, then the search box) build on each other
  // instead of each starting from the last address that rendered.
  const paramString = params.toString();
  const pending = useRef<{ from: string; state: PostsUrlState } | null>(null);
  // The debounce timer must see the address as it is when it fires, not when typing started.
  const latest = useRef({ state, paramString });
  useEffect(() => { latest.current = { state, paramString }; });
  const go = (change: Partial<PostsUrlState>) => {
    const { state, paramString } = latest.current;
    const base = pending.current?.from === paramString ? pending.current.state : state;
    const next = { ...base, ...change };
    if (!('page' in change)) next.page = 1;
    pending.current = { from: paramString, state: next };
    const q = serializePostsUrl(next, new URLSearchParams(paramString));
    q.delete('post');
    const href = q.size ? `${pathname}?${q}` : pathname;
    guard(() => router[nextHistoryMode()](href, { scroll: false }));
  };

  // Search runs on the server: wait for a pause in typing, then put it in the URL.
  useEffect(() => {
    if (text.trim() === urlQ.trim()) return;
    const timer = setTimeout(() => go({ q: text }), 350);
    return () => clearTimeout(timer);
    // `go` reads the latest URL state through a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  // `/` jumps to search, unless the owner is typing or the post panel is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      if (isTypingTarget(event.target) || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const active = [state.platform, state.theme, state.q.trim()].filter(Boolean).length;

  return (
    <div role="search" aria-label="Filter posts" className="flex flex-wrap items-end gap-3">
      <div className="flex min-w-[min(15rem,100%)] flex-[1_1_14rem] flex-col gap-1">
        <label htmlFor="posts-search" className="text-xs font-medium text-ink-soft">Search hook and copy</label>
        <input ref={input} id="posts-search" type="search" aria-keyshortcuts="/" value={text} maxLength={80} placeholder="Search this selection"
          onChange={(e) => setText(e.target.value)} className="min-h-11 rounded-md border border-line bg-card px-3 text-sm" />
      </div>
      <button type="button" aria-expanded={expanded} aria-controls="posts-filter-controls" onClick={() => setExpanded((v) => !v)} className="min-h-11 rounded-md border border-line bg-card px-3 text-sm md:hidden">
        Filters{active > 0 ? ` (${active})` : ''}
      </button>
      <div id="posts-filter-controls" className={`${expanded ? 'flex' : 'hidden'} flex-wrap items-end gap-3 max-md:w-full md:contents`}>
      <label className="flex flex-col gap-1 text-xs font-medium text-ink-soft"><span aria-hidden="true">Platform</span>
        <select aria-label="Platform" className={select} value={state.platform ?? ''} onChange={(e) => go({ platform: e.target.value ? (e.target.value as PostsUrlState['platform']) : undefined })}>
          <option value="">All platforms</option>
          {PLATFORMS.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-ink-soft"><span aria-hidden="true">Theme</span>
        <select aria-label="Theme" className={select} value={state.theme ?? ''} onChange={(e) => go({ theme: e.target.value || undefined })}>
          <option value="">All themes</option>
          {themes.map((t) => <option key={t} value={t}>{t}</option>)}
          {hasThemeNone ? <option value={NONE_VALUE}>{NO_THEME_LABEL}</option> : null}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-ink-soft"><span aria-hidden="true">Group by</span>
        <select aria-label="Group by" className={select} value={state.group} onChange={(e) => go({ group: e.target.value as PostsUrlState['group'] })}>
          {POSTS_GROUPS.map((g) => <option key={g} value={g}>{POSTS_GROUP_LABEL[g]}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-ink-soft"><span aria-hidden="true">Sort</span>
        <select aria-label="Sort" className={select} value={state.sort} onChange={(e) => go({ sort: e.target.value as PostsUrlState['sort'], dir: defaultDirection(e.target.value as PostsUrlState['sort']) })}>
          {POSTS_SORTS.map((s) => <option key={s} value={s}>{POSTS_SORT_LABEL[s]}</option>)}
        </select>
      </label>
      <button type="button" className="min-h-11 rounded-md border border-line bg-card px-3 text-sm" aria-label={`Sort direction: ${state.dir === 'asc' ? 'ascending' : 'descending'}. Switch.`} onClick={() => go({ dir: state.dir === 'asc' ? 'desc' : 'asc' })}>
        {state.dir === 'asc' ? '↑ Low to high' : '↓ High to low'}
      </button>
      {active > 0 ? <button type="button" className="min-h-11 px-2 text-sm font-semibold underline" onClick={() => { setText(''); go({ platform: undefined, theme: undefined, q: '' }); }}>Clear filters ({active})</button> : null}
      </div>
      {dialog}
    </div>
  );
}
