// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { AppError } from '@/domain/errors';

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/application/container', () => ({ getServices: () => ({ repo: {
  listLibrary: mocks.read, listQueue: mocks.read,
  listReadyQueue: async () => [], listSchedule: async () => [],
} }) }));
vi.mock('@/lib/auth', () => ({ requireActor: async () => ({ role: 'owner' }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/review', useSearchParams: () => new URLSearchParams(),
  redirect: vi.fn(), notFound: vi.fn(),
}));
// The old Backlog address now redirects to Posts (`/review`), which owns the error states.
import BacklogPage from '@/app/(studio)/review/page';
import { IdeasView } from '@/components/posts/ideas-view';

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it.each([{}, { view: 'ideas' }])('Posts rejects an unbranded code-shaped provider value: %s', async params => {
  mocks.read.mockRejectedValue({ code: 'RATE_LIMITED' });
  // The Ideas view is an async server component the page mounts; resolve it directly.
  render('view' in params ? await IdeasView({ params }) : await BacklogPage({ searchParams: Promise.resolve(params) }));
  expect(document.querySelector('[data-state="provider_error"]')).toBeTruthy();
  expect(document.querySelector('[data-state="rate_limited"]')).toBeNull();
});

it('Posts preserves an independently loaded branded error', async () => {
  vi.resetModules();
  const { AppError: ForeignError } = await import('@/domain/errors');
  const error = new ForeignError('RATE_LIMITED');
  expect(error).not.toBeInstanceOf(AppError);
  mocks.read.mockRejectedValue(error);
  render(await BacklogPage({ searchParams: Promise.resolve({}) }));
  expect(document.querySelector('[data-state="rate_limited"]')).toBeTruthy();
});
