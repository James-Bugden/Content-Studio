// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SlotPanel } from '@/components/panel/slot-panel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/components/typefully/typefully-panel', () => ({ TypefullyPanel: () => <p>Typefully block</p> }));
vi.mock('@/components/panel/open-panel-link', () => ({ OpenPanelLink: ({ children }: { children: React.ReactNode }) => <a href="#x">{children}</a> }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// #258 item 5: the Next band's button is the action, not only "Open the post".
it('Send to Typefully band button moves to the Typefully block', async () => {
  const data = { slot: { contentId: 'SYN-S1', platform: 'LinkedIn', slot: 'Main', time: '21:00', isoDate: '2026-10-01', statusLabel: 'Scheduled', empty: false, libraryId: 'SYN-L001', expectedPillar: '', parentContentId: null, thumb: null,
    step: { kind: 'send_to_typefully', action: 'Send to Typefully', why: 'Ready, but not in Typefully yet.', urgency: 'soon' } },
    copy: { content: 'Synthetic copy', chineseContent: '', hook: 'Hook', finalContent: '' }, typefully: { row: {}, panel: { kind: 'no_match' } }, typefullyError: null, candidates: [], canEdit: true };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true, data })));
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  render(<SlotPanel contentId="SYN-S1" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Send to Typefully' }));
  expect(scroll).toHaveBeenCalled();
});
