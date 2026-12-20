// @vitest-environment jsdom
// Regression for #274 (React error 418 on the Posts panel and Fix issues): state that another component
// fills in an effect must not reach a component that hydrates later, or React rejects the server HTML.
import { Suspense, act, useEffect, type ReactNode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/review',
  useSearchParams: () => new URLSearchParams('post=SYN-L008'),
}));
vi.mock('@/components/panel/post-panel', () => ({ PostPanel: () => <p>post panel</p> }));

import { BacklogNavigationProvider, useBacklogNavigation } from '@/components/backlog/backlog-navigation';
import { PanelHost } from '@/components/panel/panel-host';
import { GATE_FAILED, GATE_WAITING, ReconcileActionsProvider, SectionGate, useActionsGate } from '@/components/reconcile/actions-gate';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Makes its subtree hydrate later than its siblings: on the client it suspends until released. */
let held = false;
let release: () => void = () => {};
let hold: Promise<void> = Promise.resolve();
function Hold({ children }: { children: ReactNode }) {
  if (held) throw hold;
  return children;
}
const later = (node: ReactNode) => <Suspense fallback={null}><Hold>{node}</Hold></Suspense>;

async function hydrateWithLateChild(tree: () => ReactNode) {
  held = false;
  const container = document.createElement('div');
  document.body.append(container);
  container.innerHTML = renderToString(tree());
  held = true;
  hold = new Promise<void>((resolve) => { release = () => { held = false; resolve(); }; });
  const recoverable: unknown[] = [];
  let root!: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(container, tree(), { onRecoverableError: (e) => recoverable.push(e) }); });
  return { container, recoverable, root, hydrateLate: () => act(async () => { release(); await hold; }) };
}

beforeEach(() => {
  document.body.innerHTML = '';
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.removeAttribute('open'); };
});
afterEach(() => { held = false; document.body.innerHTML = ''; });

function RegisterList() {
  const { setNavigation } = useBacklogNavigation();
  useEffect(() => {
    setNavigation({ ids: ['SYN-L007', 'SYN-L008', 'SYN-L009'], page: 1, totalPages: 1, total: 3, privateSearch: false, adjacent: async () => ({ id: 'SYN-L009', page: 1 }),
      queue: { heading: 'Queue', source: null, items: [{ id: 'SYN-L008', title: 'Synthetic', platforms: [], state: 'review' }] } });
  }, [setNavigation]);
  return null;
}

describe('hydration with state filled in by another component', () => {
  it('the post panel hydrates against the server markup even when the page list arrived first', async () => {
    const tree = () => <BacklogNavigationProvider><RegisterList />{later(<PanelHost />)}</BacklogNavigationProvider>;
    const { container, recoverable, hydrateLate } = await hydrateWithLateChild(tree);
    expect(container.querySelector('[data-testid="panel-position"]')).toBeNull();
    await hydrateLate();
    expect(recoverable).toEqual([]);
    // After hydration the list the page handed over is used.
    expect(container.querySelector('[data-testid="panel-position"]')?.textContent).toBe('2 of 3');
  });

  it('a write-action consumer hydrates as "waiting" and then follows the streamed checks', async () => {
    function Consumer() { const gate = useActionsGate(); return <p data-testid="reason">{gate.reason ?? 'open'}</p>; }
    const tree = () => <ReconcileActionsProvider sections={['drive']}><SectionGate id="drive" state="failed" />{later(<Consumer />)}</ReconcileActionsProvider>;
    const { container, recoverable, hydrateLate } = await hydrateWithLateChild(tree);
    expect(container.querySelector('[data-reconcile-checks]')?.getAttribute('data-reconcile-checks')).toBe('blocked');
    await hydrateLate();
    expect(recoverable).toEqual([]);
    expect(container.querySelector('[data-testid="reason"]')?.textContent).toBe(GATE_FAILED);
    expect(GATE_FAILED).not.toBe(GATE_WAITING);
  });
});
