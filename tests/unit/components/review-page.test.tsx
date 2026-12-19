// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { computePostsLibrary, type PostFacts } from '@/domain/posts-library';

const mocks = vi.hoisted(() => ({ load: vi.fn(), push: vi.fn(), replace: vi.fn(), search: 'lane=approved&platform=Threads&q=range' }));
vi.mock('@/application/posts-library', async original => ({ ...await original<typeof import('@/application/posts-library')>(), loadPostsLibrary: mocks.load }));
vi.mock('@/application/container', () => ({ getServices: () => ({ repo: {} }) }));
vi.mock('@/application/capabilities', () => ({ capabilities: () => [] }));
vi.mock('@/lib/auth', () => ({ requireActor: async () => ({ role: 'owner' }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }), usePathname: () => '/review', useSearchParams: () => new URLSearchParams(mocks.search), redirect: vi.fn(),
}));
import ReviewPage from '@/app/(studio)/review/page';
import { BacklogNavigationProvider } from '@/components/backlog/backlog-navigation';

const show = async (searchParams: Record<string, string>) => render(<BacklogNavigationProvider>{await ReviewPage({ searchParams: Promise.resolve(searchParams) })}</BacklogNavigationProvider>);

const fact = (n: number, over: Partial<PostFacts> = {}): PostFacts => ({
  id: `P${n}`, row: n, pairKey: '', source: 'Book A', theme: 'Offers', platform: 'Threads', lane: 'approved', hookScore: 8, hook: `Hook ${n}`, copy: `Body ${n}`, pesto: '', template: '', ...over,
});
/** The page model for a library the filters in the URL select from. */
function page(facts: PostFacts[], search: Record<string, string>) {
  const query = { lane: 'approved' as const, group: 'theme' as const, sort: 'score' as const, dir: 'desc' as const, q: search.q ?? '', page: 1, platform: 'Threads' as const };
  const view = computePostsLibrary(facts, query);
  return { view, rows: view.rows.map((r) => ({ key: r.key, openId: r.lead.id, revision: 'r', template: '', alternatives: '', group: r.group, hook: r.lead.hook, firstLine: '', hookScore: r.lead.hookScore, image: { label: 'Text only', tone: 'done' as const }, versions: r.versions.map((v) => ({ id: v.id, platform: v.platform, lane: v.lane })), lane: r.lead.lane, source: r.lead.source })), ideas: 2, scheduleUnavailable: false, sourceByKey: () => undefined };
}
const params = { lane: 'approved', platform: 'Threads', q: 'range' };
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it.each([0, 2])('CS-059g: unified result announcement at %s results', async total => {
  mocks.load.mockResolvedValue(page([fact(1, { hook: total ? 'A range' : 'Other' }), fact(2, { hook: total ? 'Name a range' : 'Other' }), fact(3, { lane: 'review' })], params));
  await show(params);
  const live = document.querySelectorAll('[aria-live="polite"]');
  expect(live).toHaveLength(1);
  expect(live[0]!.textContent).toBe(total ? 'Showing 1 to 2 of 2 in Approved' : 'No posts here.');
});

it.each([0, 2])('CS-059g: one clear action resets the filters at %s results', async total => {
  mocks.load.mockResolvedValue(page([fact(1, { hook: total ? 'A range' : 'Other' }), fact(2, { hook: total ? 'Name a range' : 'Other' })], params));
  await show(params);
  const clear = [...screen.queryAllByRole('button', { name: /Clear filters/ }), ...screen.queryAllByRole('link', { name: 'Clear filters' })];
  if (!total) {
    // The no-match screen offers the clear action as a link; the toolbar keeps its own button, both reach the same view.
    expect(screen.getByRole('link', { name: 'Clear filters' }).getAttribute('href')).toBe('/review?lane=approved');
    expect(document.querySelector('[data-state="no_match"]')).toBeTruthy();
  }
  const button = clear.find((el) => el.tagName === 'BUTTON')!;
  fireEvent.click(button);
  const target = [...mocks.push.mock.calls, ...mocks.replace.mock.calls][0]?.[0];
  expect(target).toBe('/review?lane=approved');
});

it('CS-059j: an empty library says so, with one polite result region', async () => {
  mocks.load.mockResolvedValue(page([], params));
  await show(params);
  expect(screen.getByText('There are no posts yet')).toBeTruthy();
  expect(document.querySelectorAll('[aria-live="polite"], [role="status"]:not([aria-live="off"])')).toHaveLength(1);
});

it.each([0, 5])('CS-059j: zero-result view has one polite result region (library total %s)', async total => {
  mocks.load.mockResolvedValue(page(Array.from({ length: total }, (_, i) => fact(i + 1, { lane: 'review' })), params));
  await show({ platform: 'Threads' });
  expect(document.querySelectorAll('[aria-live="polite"], [role="status"]:not([aria-live="off"])')).toHaveLength(1);
});

it('a lane with nothing in it points to the next lane that has posts', async () => {
  mocks.load.mockResolvedValue(page([fact(1, { lane: 'review' })], {}));
  await show({ lane: 'approved' });
  const next = screen.getByRole('link', { name: 'Show To review' });
  expect(next.getAttribute('href')).toBe('/review');
});
