'use client';

import { createContext, useCallback, useContext, useState } from 'react';
import type { BacklogListRow, BacklogReadiness } from '@/domain/library-backlog';

export type BacklogResult = {
  ok: true;
  rows: BacklogListRow[];
  statuses: Record<string, BacklogReadiness>;
  total: number;
  page: number;
  totalPages: number;
  /** Whole-result row counts per group key when grouped (CS-043). */
  groupTotals?: Record<string, number>;
};

export type QueueItem = { id: string; title: string; platforms: string[]; state: string };

export type BacklogNavigation = {
  ids: string[];
  page: number;
  totalPages: number;
  /** Whole-result count, for the "n of total" position in the panel (CS-047). */
  total: number;
  /** Rows per page, for the "n of total" position. Defaults to the Backlog's page size. */
  pageSize?: number;
  privateSearch: boolean;
  /** The posts on this page as the queue column shows them (CS-100). Titles are the hook or first line; no other copy. */
  queue?: { heading: string; source: string | null; items: QueueItem[] };
  adjacent: (id: string, direction: -1 | 1) => Promise<{ id: string; page: number }>;
};

const Context = createContext<{
  navigation: BacklogNavigation | null;
  setNavigation: (navigation: BacklogNavigation | null) => void;
  search: string;
  setSearch: (search: string) => void;
  searchPage: number;
  setSearchPage: (page: number) => void;
  result: { key: string; data: BacklogResult } | null;
  setResult: (result: { key: string; data: BacklogResult } | null) => void;
  /** Bumped whenever a post is saved or reviewed, so the totals strip re-reads (CS-059). */
  totalsVersion: number;
  refreshTotals: () => void;
} | null>(null);

export function BacklogNavigationProvider({ children }: { children: React.ReactNode }) {
  const [navigation, setNavigation] = useState<BacklogNavigation | null>(null);
  const [search, setSearch] = useState('');
  const [searchPage, setSearchPage] = useState(1);
  const [result, setResult] = useState<{ key: string; data: BacklogResult } | null>(null);
  const [totalsVersion, setTotalsVersion] = useState(0);
  const refreshTotals = useCallback(() => setTotalsVersion((v) => v + 1), []);
  return <Context.Provider value={{ navigation, setNavigation, search, setSearch, searchPage, setSearchPage, result, setResult, totalsVersion, refreshTotals }}>{children}</Context.Provider>;
}

export function useBacklogNavigation() {
  const context = useContext(Context);
  if (!context) throw new Error('Backlog navigation provider is missing');
  return context;
}
