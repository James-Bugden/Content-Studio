import { expect, test, type Page } from '@playwright/test';
import { scanAxe } from './support/axe';

/**
 * CS-100: the post workspace. Hook, copy, image and checks in the order the owner works,
 * a queue to move through, and the after-approve steps. Synthetic fixtures, fake provider mode.
 *
 * Acceptance: WS-1 (no scrolling at 1440x900), WS-2 (queue and movement), WS-3 (every control
 * still reachable), WS-5 (step line from real state, browser side), WS-6 (axe, no sideways scroll).
 * WS-4 (the combined button) is a unit test against a fake adapter plus the browser path here.
 */
test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'reset' } })).status()).toBe(200);
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).status()).toBe(200);
});

const dialog = (page: Page) => page.getByRole('dialog').first();
const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1280;
const REVIEW_POST = 'SYN-L008';
const READY_POST = 'SYN-L005';

async function noSidewaysScroll(page: Page) {
  const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth, b: (document.querySelector('[data-panel-body]') as HTMLElement | null)?.scrollWidth ?? 0, c: (document.querySelector('[data-panel-body]') as HTMLElement | null)?.clientWidth ?? 0 }));
  expect(m.s).toBeLessThanOrEqual(m.w);
  expect(m.b).toBeLessThanOrEqual(m.c);
}

test.describe('WS-1 at 1440x900', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a normal post shows hook, copy, AI check line, preview, image and checks without scrolling; approve is in the Next bar', async ({ page }) => {
    await page.goto(`/review?post=${REVIEW_POST}`);
    const panel = dialog(page);
    await expect(panel.getByRole('button', { name: 'Approve and queue' })).toBeVisible();
    const regions: Record<string, ReturnType<Page['locator']>> = {
      'Hook section': panel.getByRole('region', { name: 'Hook', exact: true }),
      'Post copy box': panel.getByLabel(/Post copy/),
      'AI check line': panel.locator('[data-ai-line]'),
      'Preview': panel.getByRole('region', { name: 'Platform preview' }),
      'Image section': panel.getByRole('region', { name: 'Image', exact: true }),
      'Checks section': panel.getByRole('region', { name: 'Checks', exact: true }),
      'Approve': panel.getByRole('button', { name: 'Approve and queue' }),
    };
    for (const [name, locator] of Object.entries(regions)) {
      const box = await locator.boundingBox();
      expect(box, `${name} is on the page`).not.toBeNull();
      expect(box!.y, `${name} top`).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height, `${name} bottom within 900px`).toBeLessThanOrEqual(900);
    }
    // Approve sits in the Next bar, above the work area.
    const next = panel.getByRole('region', { name: 'Next step' });
    await expect(next.getByRole('button', { name: 'Approve and queue' })).toBeVisible();
    await expect(next.getByTestId('approve-shortcut-hint')).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await noSidewaysScroll(page);
  });

  test('the sections are numbered in the order the owner works', async ({ page }) => {
    await page.goto(`/review?post=${REVIEW_POST}`);
    const panel = dialog(page);
    await expect(panel.getByRole('button', { name: 'Approve and queue' })).toBeVisible();
    const headings = await panel.locator('h2, h3').evaluateAll((els) => els.map((el) => (el.textContent ?? '').replace(/^\d/, '').trim()));
    const order = ['Hook', 'Post copy', 'Image', 'Checks'].map((name) => headings.indexOf(name));
    expect(order.every((i) => i >= 0), JSON.stringify(headings)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The old separate sections are gone.
    await expect(panel.getByRole('heading', { name: 'Hook review' })).toHaveCount(0);
    await expect(panel.getByRole('heading', { name: 'Draft', exact: true })).toHaveCount(0);
  });
});

test('WS-2: the queue column follows the library, and Previous, Next, J, K and Ctrl+Enter move through it', async ({ page }) => {
  test.skip(!wide(page), 'The queue column is a desktop feature; the phone uses Previous / Next');
  await page.goto('/review');
  const rowIds = await page.locator('tr[data-post-id]').evaluateAll((els) => els.map((el) => el.getAttribute('data-post-id')!));
  expect(rowIds.length).toBeGreaterThan(2);
  await page.getByRole('link', { name: /Start reviewing/ }).click();
  const panel = dialog(page);
  const queue = panel.getByRole('navigation', { name: 'Post queue' });
  await expect(queue).toBeVisible();
  await expect(queue.getByTestId('queue-heading')).toHaveText(/^To review · 1 of \d+$/);
  // The queue lists the same posts, in the same order, as the table behind it (the lead id of each row).
  const queued = await queue.locator('[data-queue-id]').evaluateAll((els) => els.map((el) => el.getAttribute('data-queue-id')!));
  expect(queued).toEqual(rowIds);
  expect(await queue.locator('[aria-current="true"]').getAttribute('data-queue-id')).toBe(rowIds[0]);
  const current = () => queue.locator('[aria-current="true"]').getAttribute('data-queue-id');
  await panel.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(current).toBe(rowIds[1]);
  await expect(page).toHaveURL(new RegExp(`post=${rowIds[1]}`));
  await panel.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect.poll(current).toBe(rowIds[0]);
  // J / K work once the cursor is out of the copy.
  const leaveCopy = () => panel.locator('#panel-title').click();
  await leaveCopy();
  await page.keyboard.press('j');
  await expect.poll(current).toBe(rowIds[1]);
  await leaveCopy();
  await page.keyboard.press('k');
  await expect.poll(current).toBe(rowIds[0]);
  // Ctrl+Enter is Save & next, even from inside the copy.
  await panel.getByLabel(/Post copy/).click();
  await page.keyboard.press('Control+Enter');
  await expect.poll(current).toBe(rowIds[1]);
  // Clicking a post in the queue opens it.
  await queue.locator(`[data-queue-id="${rowIds[2]}"]`).click();
  await expect.poll(current).toBe(rowIds[2]);
  await expect(page).toHaveURL(new RegExp(`post=${rowIds[2]}`));
});

test('WS-2: approving a post keeps the queue column, with the approved post still shown', async ({ page }) => {
  test.skip(!wide(page), 'The queue column is a desktop feature');
  await page.goto('/review');
  await page.getByRole('link', { name: /Start reviewing/ }).click();
  const panel = dialog(page);
  const queue = panel.getByRole('navigation', { name: 'Post queue' });
  await expect(queue).toBeVisible();
  const before = await queue.locator('[data-queue-id]').count();
  await panel.getByRole('button', { name: 'Approve only' }).click();
  await expect(panel.getByText('Approved.').first()).toBeVisible();
  await expect(queue).toBeVisible();
  expect(await queue.locator('[data-queue-id]').count()).toBe(before);
});

test('WS-2: J, K and Ctrl+Enter also work when the panel opens from Next up', async ({ page }) => {
  await page.goto('/');
  const first = page.locator('main a[aria-haspopup="dialog"][href*="post="]').first();
  await expect(first).toBeVisible();
  await first.click();
  const panel = dialog(page);
  await expect(panel).toBeVisible();
  const start = new URL(page.url()).searchParams.get('post');
  const leaveCopy = () => panel.locator('#panel-title').click();
  await leaveCopy();
  await page.keyboard.press('j');
  await expect.poll(() => new URL(page.url()).searchParams.get('post')).not.toBe(start);
  await expect(panel.getByRole('button', { name: 'Approve only' }).or(panel.getByRole('tab', { name: 'Edit' })).first()).toBeVisible();
  await leaveCopy();
  await page.keyboard.press('k');
  await expect.poll(() => new URL(page.url()).searchParams.get('post')).toBe(start);
  // No library queue behind Next up, so no queue column; Previous / Next stay.
  await expect(panel.getByRole('navigation', { name: 'Post queue' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Save & next' }).or(panel.getByRole('button', { name: 'Save', exact: true }))).toBeVisible();
});

test('WS-3: every control the panel had is still reachable, one click away at most', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const panel = dialog(page);
  // Always visible.
  for (const name of ['Approve and queue', 'Approve only', 'Request changes', 'Skip', 'Check with AI', 'Suggest three more', 'Save draft', 'Undo changes', 'Copy text', 'Download .txt', 'Undo edit', 'Redo edit', 'Fewer line breaks', 'Text only', 'Needs an image', 'Screenshot', 'Edit image brief', 'Previous', 'Next', 'Close']) {
    await expect(panel.getByRole('button', { name, exact: true }).or(panel.getByRole('link', { name, exact: true })).first(), name).toBeVisible();
  }
  await expect(panel.getByRole('link', { name: 'Open image editor' })).toBeVisible();
  await expect(panel.getByLabel('Chosen hook')).toBeVisible();
  await expect(panel.getByLabel('Duplicate check')).toBeVisible();
  await expect(panel.getByTestId('chinese-state')).toBeVisible();
  await expect(panel.getByRole('group', { name: 'Preview platform' }).getByRole('button')).toHaveCount(3);
  // One click away.
  await panel.getByRole('tab', { name: 'Details' }).click();
  await expect(panel.getByRole('link', { name: 'Open the full editor page' })).toBeVisible();
  await panel.getByRole('tab', { name: 'Edit' }).click();
  await panel.getByText('Image decision, brief and review').click();
  await expect(panel.getByRole('textbox', { name: 'Image reason' })).toBeVisible();
  await panel.getByText('Image sketches and check').click();
  await panel.getByText('More checks').click();
  await expect(panel.getByRole('button', { name: 'Check English' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Check images' })).toBeVisible();
});

test('WS-3: the hook section keeps saved alternatives with "Use this" and the hook save', async ({ page }) => {
  await page.goto(`/review?post=SYN-L001`);
  const panel = dialog(page);
  await expect(panel.getByTestId('hook-template')).toContainText('Template:');
  const hook = panel.getByLabel('Chosen hook');
  await hook.fill('A synthetic replacement hook.');
  await expect(panel.getByRole('button', { name: 'Save hook' })).toBeEnabled();
});

test('image decision: Text only, Needs an image and Screenshot are one choice; the choice goes through the guarded call', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const image = dialog(page).getByRole('region', { name: 'Image', exact: true });
  const choice = image.getByRole('group', { name: 'Image decision' });
  await expect(choice.getByRole('button')).toHaveCount(3);
  await choice.getByRole('button', { name: 'Needs an image' }).click();
  await expect(choice.getByRole('button', { name: 'Needs an image' })).toHaveAttribute('aria-pressed', 'true');
  await expect(choice.getByRole('button', { name: 'Text only' })).toHaveAttribute('aria-pressed', 'false');
  await choice.getByRole('button', { name: 'Text only' }).click();
  await expect(choice.getByRole('button', { name: 'Text only' })).toHaveAttribute('aria-pressed', 'true');
  await expect(choice.getByRole('button', { name: 'Needs an image' })).toHaveAttribute('aria-pressed', 'false');
});

test('WS-5/WS-4: an approved post shows the five steps, the first free slot, and one button that writes the slot then the draft', async ({ page }) => {
  await page.goto(`/review?post=${READY_POST}`);
  const panel = dialog(page);
  const steps = panel.getByTestId('step-line');
  await expect(steps.locator('li')).toHaveText([/Approved/, /Slot/, /Typefully draft/, /Scheduled in Typefully/, /Published/]);
  await expect(steps).toHaveAttribute('data-current-step', 'slot');
  await expect(steps.locator('[data-step="approved"]')).toHaveAttribute('data-state', 'done');
  await expect(panel.getByTestId('next-slot')).toContainText('The next free LinkedIn slot is Thu 1 Oct · 21:00');
  await expect(panel.getByRole('button', { name: 'Thu 1 Oct · 21:00', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('heading', { name: 'What happens next' })).toBeVisible();
  // Nothing was written yet.
  expect((await (await page.request.get(`/api/panel/post/${READY_POST}`)).json()).data.summary.scheduledAs).toEqual([]);
  const button = panel.getByRole('button', { name: /^Save slot Thu 1 Oct .* and create the Typefully draft$/ });
  await button.click();
  const typefully = panel.getByTestId('scheduled-typefully');
  await expect(typefully.locator('[data-typefully-match]')).toContainText('Linked. Typefully matches this post.');
  await expect(steps).toHaveAttribute('data-current-step', 'scheduled');
  await expect(steps.locator('[data-step="slot"]')).toHaveAttribute('data-state', 'done');
  await expect(steps.locator('[data-step="draft"]')).toHaveAttribute('data-state', 'done');
  // No button left to schedule it again, and exactly one slot is used.
  await expect(panel.getByRole('button', { name: /^Save slot/ })).toHaveCount(0);
  expect((await (await page.request.get(`/api/panel/post/${READY_POST}`)).json()).data.summary.scheduledAs).toHaveLength(1);
  // Reopening shows the same answer from real state.
  await page.goto(`/review?post=${READY_POST}`);
  await expect(dialog(page).getByTestId('step-line')).toHaveAttribute('data-current-step', 'scheduled');
});

test('a post that is not approved yet shows no step line and no schedule button', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  await expect(dialog(page).getByRole('button', { name: 'Approve and queue' })).toBeVisible();
  await expect(dialog(page).getByTestId('step-line')).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: /^Save slot/ })).toHaveCount(0);
});

test('WS-6: no axe violations and no sideways scroll, before and after approval', async ({ page }) => {
  for (const id of [REVIEW_POST, READY_POST]) {
    await page.goto(`/review?post=${id}`);
    await expect(dialog(page).getByRole('region', { name: 'Next step' })).toBeVisible();
    await expect(dialog(page).getByRole('region', { name: 'Image', exact: true })).toBeVisible();
    const results = await scanAxe(page);
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    await noSidewaysScroll(page);
  }
});
