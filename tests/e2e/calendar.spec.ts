import { scanAxe } from './support/axe';
import { expect, test, type Page } from '@playwright/test';

/**
 * Calendar redesign (UX): week grid, month grid, list view and the "Needs you this
 * week" strip. The e2e server pins Taipei today to 2026-09-30 (CS_FAKE_TODAY);
 * synthetic slots exist for 2026-10-01 to 2026-10-03. Each describe block sets its
 * own viewport, so the journey runs the same way in both projects.
 */
test.beforeEach(async ({ page }) => {
  expect((await page.request.post('/api/test-control', { data: { kind: 'reset' } })).status()).toBe(200);
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).status()).toBe(200);
});

const visibleCard = (page: Page, contentId: string) => page.locator(`[data-content-id="${contentId}"]`).filter({ visible: true });

async function expectNoSeriousAxe(page: Page) {
  const results = await scanAxe(page, ['wcag2a', 'wcag2aa', 'wcag21aa']);
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([]);
}

async function expectNoHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll).toBeLessThanOrEqual(client);
}

test.describe('desktop, 1280 px', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('UX-07: week view has one row per platform and marks today in words', async ({ page }) => {
    await page.goto('/schedule');
    const grid = page.getByTestId('week-grid');
    await expect(grid).toBeVisible();
    for (const platform of ['X', 'Threads', 'LinkedIn']) {
      await expect(grid.locator(`[data-platform-row="${platform}"]`)).toHaveText(platform);
    }
    const todayHeader = grid.locator('[data-day-header="2026-09-30"]');
    await expect(todayHeader).toContainText('Wed');
    await expect(todayHeader).toContainText('Today');
    await expect(grid.locator('[data-day-header="2026-10-01"]')).not.toContainText('Today');
    await expect(page.getByTestId('day-list')).toBeHidden();
    // Technical Content IDs stay out of the visible text.
    await expect(grid).not.toContainText('2026-10-01-MAIN-X');
    const xDay = page.getByRole('group', { name: 'X, Thursday 1 October' });
    await expect(xDay).toContainText('Your first offer is a draft.');
    await expect(xDay).toContainText('Trending');
    await expect(xDay).toContainText('Expertise');
    // THEME-03: the shared tag renders the expected category exactly once (a
    // regression for the former duplicate pillar text in week cards).
    const mainX = visibleCard(page, '2026-10-01-MAIN-X');
    await expect(mainX.locator('[data-pillar-tone="trending"]')).toHaveCount(1);
    await expect(mainX.locator('[data-pillar-tone="trending"]')).toHaveText('Trending');
    await expect(visibleCard(page, '2026-10-01-3RD-X')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test('"Needs you this week" lists Update Chinese for 2 October first, as urgent', async ({ page }) => {
    await page.goto('/schedule');
    const strip = page.getByRole('region', { name: 'Needs you this week' });
    await strip.getByText('Show', { exact: true }).click();
    const first = strip.locator('[data-task-content-id]').first();
    await expect(first).toHaveAttribute('data-task-content-id', '2026-10-02-MAIN-X');
    await expect(first).toHaveAttribute('data-urgency', 'now');
    await expect(first).toContainText('Urgent');
    await expect(first).toContainText('Fri 2 Oct');
    await expect(first.getByRole('link', { name: /^Update Chinese/ })).toBeVisible();
    await expect(strip.getByText(/open slots to fill/)).toBeVisible();
  });

  test('clicking an open slot card puts its Content ID in the URL for the panel', async ({ page }) => {
    await page.goto('/schedule?week=2026-10-01');
    const card = visibleCard(page, '2026-10-01-2ND-X');
    await expect(card).toContainText('20:00');
    await expect(card).toContainText('Empty slot');
    await expect(card).toContainText('Fill');
    await card.getByRole('link').click();
    await expect(page).toHaveURL(/[?&]slot=2026-10-01-2ND-X(&|$)/);
    await expect(page).toHaveURL(/[?&]week=2026-10-01/);
  });

  test('an empty Threads slot reads "Waiting for X"', async ({ page }) => {
    await page.goto('/schedule?week=2026-10-01');
    await expect(visibleCard(page, '2026-10-03-MAIN-TH')).toContainText('Waiting for X');
  });

  test('CAL-3: month shows one mark per slot, tells no-slot days apart, opens a day in place, and starts on today', async ({ page }) => {
    // Opening Month from the week view lands on the month that holds today (2026-09-30), not on a pinned URL.
    await page.goto('/schedule?week=2026-10-12');
    await page.getByRole('link', { name: 'Month', exact: true }).click();
    await expect(page).toHaveURL(/view=month/);
    const grid = page.getByTestId('month-grid');
    await expect(grid).toBeVisible();
    await expect(page.getByText('September 2026')).toBeVisible();
    await expect(grid.locator('[data-date="2026-09-30"]')).toContainText('Today', { useInnerText: true });

    await page.goto('/schedule?view=month&month=2026-10');
    const oct1 = grid.locator('[data-date="2026-10-01"]');
    // X has two slots (filled + empty), Threads two, LinkedIn one: five marks, labelled by platform.
    await expect(oct1.locator('[data-state-mark]')).toHaveCount(5);
    await expect(oct1.locator('[data-platform-marks="X"] [data-state-mark]')).toHaveCount(2);
    await expect(oct1.locator('[data-platform-marks="LinkedIn"] [data-state-mark]')).toHaveCount(1);
    await expect(oct1.locator('[data-platform-marks="X"]')).toContainText('X', { useInnerText: true });
    await expect(oct1).not.toContainText('1/2');
    await expect(oct1).toHaveAttribute('data-has-slots', 'yes');
    // Days with an urgent step say so in the cell.
    await expect(grid.locator('[data-date="2026-10-02"] [data-urgent]')).toContainText('urgent', { useInnerText: true });
    // A day with no slots says so and is marked differently from a day of empty slots.
    const oct20 = grid.locator('[data-date="2026-10-20"]');
    await expect(oct20).toHaveAttribute('data-has-slots', 'no');
    await expect(oct20).toContainText('No slots');
    await expect(oct20.locator('[data-state-mark]')).toHaveCount(0);
    // A day opens in place: same page, same view, that day's slots listed, the panel still opens.
    await oct1.getByRole('link').click();
    await expect(page).toHaveURL(/view=month/);
    await expect(page).toHaveURL(/day=2026-10-01/);
    const detail = page.getByTestId('month-day-detail');
    await expect(detail).toBeVisible();
    await expect(detail).toContainText('Thursday 1 October');
    await expect(detail.locator('[data-content-id]')).toHaveCount(5);
    await expect(detail.locator('[data-content-id="2026-10-01-MAIN-X"]')).toContainText('Your first offer is a draft.');
    await expect(grid).toBeVisible();
    await detail.locator('[data-content-id="2026-10-01-MAIN-X"]').getByRole('link').click();
    await expect(page).toHaveURL(/slot=2026-10-01-MAIN-X/);
    await expect(page).toHaveURL(/view=month/);
    await page.goto('/schedule?view=month&month=2026-10&day=2026-10-20');
    await expect(page.getByTestId('month-day-detail')).toContainText('No slots on this day');
  });

  test('Previous and Next move by a week, and Today comes back', async ({ page }) => {
    await page.goto('/schedule?week=2026-10-01');
    await page.getByRole('link', { name: 'Next week' }).click();
    await expect(page).toHaveURL(/week=2026-10-05/);
    await page.getByRole('link', { name: 'Today' }).click();
    await expect(page.getByTestId('week-grid').locator('[data-day-header="2026-09-30"]')).toContainText('Today');
  });

  for (const path of ['/schedule?view=week&week=2026-10-01', '/schedule?view=month&month=2026-10', '/schedule?view=list&week=2026-10-01']) {
    test(`UX-01: ${path} has no serious or critical axe violations at 1280 px`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState('load');
      await expectNoSeriousAxe(page);
    });
  }
});

test.describe('desktop, 1440 x 900', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('CAL-1: the first platform row is fully visible, and the summary line expands and collapses', async ({ page }) => {
    await page.goto('/schedule');
    const grid = page.getByTestId('week-grid');
    await expect(grid).toBeVisible();
    const row = await grid.locator('[data-platform-row="X"]').boundingBox();
    expect(row).not.toBeNull();
    // Every cell in the X row, not only its label, sits inside the first screen.
    const cells = await grid.locator('[role="group"][aria-label^="X, "]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().bottom));
    expect(cells).toHaveLength(7);
    for (const bottom of cells) expect(bottom).toBeLessThanOrEqual(900);
    // One summary line, list closed.
    const strip = page.getByTestId('needs-strip');
    await expect(page.getByTestId('needs-summary')).toContainText(/Chinese version/);
    await expect(page.getByTestId('needs-summary')).toContainText(/empty slot/);
    await expect(strip.locator('[data-task-content-id]').first()).toBeHidden();
    await strip.getByText('Show', { exact: true }).click();
    await expect(strip.locator('[data-task-content-id]').first()).toBeVisible();
    await strip.getByText('Hide', { exact: true }).click();
    await expect(strip.locator('[data-task-content-id]').first()).toBeHidden();
    // The legend lists the four states once, above the grid, for every view.
    await expect(page.getByTestId('status-legend').locator('li')).toHaveCount(4);
    for (const path of ['/schedule?view=month&month=2026-10', '/schedule?view=list&week=2026-10-01']) {
      await page.goto(path);
      await expect(page.getByTestId('status-legend').locator('li')).toHaveCount(4);
      await expect(page.getByTestId('needs-strip')).toBeVisible();
    }
  });

  test('a filled week card shows time, hook and one of the four states; an empty one shows time, "Empty slot" and Fill', async ({ page }) => {
    await page.goto('/schedule?week=2026-10-01');
    const filled = visibleCard(page, '2026-10-01-MAIN-X');
    await expect(filled).toContainText(/\d\d:\d\d/);
    await expect(filled).toContainText('Your first offer is a draft.');
    await expect(filled.locator('[data-state-label]')).toHaveCount(1);
    await expect(visibleCard(page, '2026-10-01-2ND-X')).toContainText('Fill');
  });
});

test.describe('phone, 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('the week view becomes a list on a phone', async ({ page }) => {
    await page.goto('/schedule?week=2026-10-01');
    await expect(page.getByTestId('week-grid')).toBeHidden();
    await expect(page.getByRole('region', { name: 'Thursday 1 October' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('list view collapses runs of open slots and has no horizontal overflow', async ({ page }) => {
    await page.goto('/schedule?view=list&week=2026-10-01');
    const day = page.getByRole('region', { name: 'Thursday 1 October' });
    await expect(day).toBeVisible();
    await expect(day.locator('[data-content-id="2026-10-01-MAIN-X"]')).toContainText('Your first offer is a draft.');
    const run = day.locator('details[data-empty-run]');
    await expect(run).toHaveCount(1);
    const summary = run.locator('summary');
    await expect(summary).toHaveText(/2 open slots, 1 waiting for X/);
    // Closed disclosure: the Fill links exist but are not shown until it opens.
    await expect(run.locator('a')).toHaveCount(2);
    await expect(run.locator('a').first()).toBeHidden();
    await summary.click();
    await expect(run.getByRole('link', { name: /^Fill/ })).toHaveCount(2);
    await expect(run.getByRole('link', { name: /^Fill/ }).first()).toBeVisible();
    const box = await summary.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    // Days with nothing on them are left out.
    await expect(page.getByRole('region', { name: 'Monday 28 September' })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test('month view fits a phone without horizontal overflow', async ({ page }) => {
    await page.goto('/schedule?view=month&month=2026-10');
    await expect(page.getByTestId('month-grid')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('CAL-4: at 375 there is one list tab, no truncated labels, and the legend wraps in full', async ({ page }) => {
    await page.goto('/schedule?week=2026-10-01');
    const views = page.getByRole('navigation', { name: 'Calendar view' });
    await expect(views.getByRole('link', { name: 'Week', exact: true })).toBeHidden();
    await expect(views.getByRole('link', { name: 'List', exact: true })).toBeVisible();
    await expect(views.getByRole('link', { name: 'Month', exact: true })).toBeVisible();
    for (const path of ['/schedule?week=2026-10-01', '/schedule?view=list&week=2026-10-01', '/schedule?view=month&month=2026-10&day=2026-10-01']) {
      await page.goto(path);
      const clipped = await page.evaluate(() =>
        [...document.querySelectorAll('[data-state-label], [data-state-note], [data-testid="month-grid"] li a *, [data-testid="day-list"] a *')]
          .filter((el) => el instanceof HTMLElement && el.offsetParent !== null && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')
          .map((el) => el.textContent?.trim().slice(0, 40)),
      );
      expect(clipped, path).toEqual([]);
      await expectNoHorizontalOverflow(page);
    }
    await page.goto('/schedule?week=2026-10-01');
    for (const label of ['Empty slot', 'In slot, not in Typefully', 'Scheduled in Typefully', 'Published']) {
      await expect(page.getByTestId('status-legend').getByText(label, { exact: true })).toBeVisible();
    }
  });

  for (const path of ['/schedule?view=week&week=2026-10-01', '/schedule?view=month&month=2026-10', '/schedule?view=list&week=2026-10-01']) {
    test(`UX-01: ${path} has no serious or critical axe violations at 375 px`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState('load');
      await expectNoSeriousAxe(page);
    });
  }
});
