import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { scanAxe } from './support/axe';

/**
 * CS-096: the post panel's daily path. Approve at the top, edit-then-approve in one action,
 * shortcuts that keep working, one AI button, plain scheduling and Typefully wording.
 * Synthetic fixtures only (fake provider mode).
 */
const REVIEW_POST = 'SYN-L001';
const READY_POST = 'SYN-L005';

async function control(request: APIRequestContext, data: Record<string, unknown>) {
  expect((await request.post('/api/test-control', { data })).status()).toBe(200);
}

test.beforeEach(async ({ page }) => {
  await control(page.request, { kind: 'reset' });
  expect((await page.request.post('/api/test-auth', { data: { as: 'owner' } })).status()).toBe(200);
});

const dialog = (page: Page) => page.getByRole('dialog').first();

for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('UX-PANEL-2: Approve is reachable without scrolling and is at least 44px tall', async ({ page }) => {
      await page.goto(`/review?post=${REVIEW_POST}`);
      const approve = dialog(page).getByRole('button', { name: 'Approve and queue' });
      await expect(approve).toBeVisible();
      const box = (await approve.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      expect(box.height).toBeGreaterThanOrEqual(44);
      for (const name of ['Approve only', 'Request changes']) {
        const other = (await dialog(page).getByRole('button', { name }).boundingBox())!;
        expect(other.height).toBeGreaterThanOrEqual(44);
        expect(other.y + other.height).toBeLessThanOrEqual(viewport.height);
      }
      // Delete is a small text link at the very end, away from Approve.

      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(await page.locator('[data-panel-body]').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    });

    test('UX-PANEL-6: nothing overlaps after scheduling and the page does not scroll sideways', async ({ page }) => {
      await page.goto(`/review?post=${READY_POST}`);
      const panel = dialog(page);
      await panel.getByRole('button', { name: /^Save slot Thu 1 Oct .* and create the Typefully draft$/ }).click();
      await expect(panel.getByText(/Scheduled for Thu 1 Oct, 21:00 \(LinkedIn\)/)).toBeVisible();
      const typefully = panel.getByTestId('scheduled-typefully');
      await expect(typefully).toBeVisible();
      await expect(typefully.locator('[data-typefully-state]')).toBeVisible();
      // CS-100: the Typefully block sits above the work area, and the two never overlap.
      const [tf, work] = await Promise.all([typefully.boundingBox(), panel.locator('[data-workspace]').boundingBox()]);
      expect(tf!.y + tf!.height).toBeLessThanOrEqual(work!.y + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(await page.locator('[data-panel-body]').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    });

    test('UX-PANEL-5: no "Sheet", field name or ID in the panel, schedule step or Typefully block', async ({ page }) => {
      const FORBIDDEN = [/\bSheet\b/, /Library ID/, /Content ID/, /Draft Content/, /Current Hook/, /Visual Source/, /Review Status/, /Queue for Schedule/, /Final Content/, /Duplicate QA/, /Typefully Draft ID/, /\bSYN-[A-Z]\d+\b/, /\b20\d\d-\d\d-\d\d-[A-Z]+-[A-Z]+\b/];
      const check = async (label: string) => {
        const text = await dialog(page).innerText();
        for (const pattern of FORBIDDEN) expect(text, `${label}: ${pattern}`).not.toMatch(pattern);
      };
      await page.goto(`/review?post=${REVIEW_POST}`);
      await expect(dialog(page).getByRole('button', { name: 'Approve and queue' })).toBeVisible();
      await check('review step');
      await dialog(page).getByText('More checks').click();
      await check('more checks open');
      await page.goto(`/review?post=${READY_POST}`);
      await expect(dialog(page).locator('[data-schedule-summary]')).toBeVisible();
      await check('schedule step');
      await dialog(page).getByRole('button', { name: /^Save slot Thu 1 Oct .* and create the Typefully draft$/ }).click();
      const typefully = dialog(page).getByTestId('scheduled-typefully');
      // CS-100: one press writes the slot and creates the planned draft, so the draft is already linked.
      await expect(typefully.locator('[data-typefully-match]')).toContainText('Linked. Typefully matches this post.');
      await check('after scheduling');
      await check('typefully linked');
      expect(await typefully.getByRole('region', { name: /working copy|final copy|current text/ }).count()).toBe(0);
    });
  });
}

test('UX-PANEL-3: edit then Approve is one action and the saved text is what was approved', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const panel = dialog(page);
  const box = panel.getByLabel(/Post copy/);
  const edited = `${await box.inputValue()}\n\nOne more line from the owner.`;
  await box.fill(edited);
  await expect(panel.getByText('Unsaved changes')).toBeVisible();
  // No separate save step is asked for.
  await expect(panel.getByRole('button', { name: 'Save before approving' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Approve and queue' }).click();
  await expect(panel.getByText('Approved and queued for scheduling.')).toBeVisible();
  const editor = await (await page.request.get(`/api/library/${REVIEW_POST}/editor`)).json() as { model: { reviewStatus: string; markdown: { body: string } } };
  expect(editor.model.reviewStatus).toBe('Approved');
  expect(editor.model.markdown.body).toBe(edited);
});

test('UX-PANEL-3: a stale version still stops the approval with the conflict state', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const panel = dialog(page);
  const box = panel.getByLabel(/Post copy/);
  await expect(panel.getByRole('button', { name: 'Approve and queue' })).toBeVisible();
  // Someone else changes the post after this panel loaded: a normal guarded hook write moves the row revision.
  const before = (await (await page.request.get(`/api/library/${REVIEW_POST}/editor`)).json()) as { model: { sheet: { revision: string } } };
  const other = await page.request.post(`/api/library/${REVIEW_POST}/fields`, {
    headers: { origin: new URL(page.url()).origin },
    data: { libraryId: REVIEW_POST, operationId: 'op_e2e_other_editor_01', expectedRevision: before.model.sheet.revision, patch: { currentHook: 'Changed by someone else' } },
  });
  expect(other.status()).toBe(200);
  await box.fill(`${await box.inputValue()} (edited)`);
  await panel.getByRole('button', { name: 'Approve and queue' }).click();
  await expect(page.getByRole('dialog', { name: /changed after you opened it/ })).toBeVisible();
  const editor = await (await page.request.get(`/api/library/${REVIEW_POST}/editor`)).json() as { model: { reviewStatus: string; markdown: { body: string } } };
  expect(editor.model.reviewStatus).not.toBe('Approved');
  expect(editor.model.markdown.body).not.toContain('(edited)');
});

test('UX-PANEL-4: shortcuts work straight after Save and straight after Approve', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const panel = dialog(page);
  const box = panel.getByLabel(/Post copy/);
  await box.fill(`${await box.inputValue()} saved`);
  await panel.getByRole('button', { name: 'Save draft' }).click();
  await expect(panel.getByText(/Saved to the master Markdown|Saved in the database/).first()).toBeVisible();
  // Focus stayed inside the panel, so a single key still works without a click.
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('dialog')))).toBe(true);
  await page.keyboard.press('j');
  await expect(page).not.toHaveURL(new RegExp(`post=${REVIEW_POST}`));
  const second = new URL(page.url()).searchParams.get('post')!;
  // The next post starts with the cursor in its copy (#258 item 1), so go back with Alt+Up, which works while typing.
  // On the Posts library the address changes before the panel has re-mounted, so wait for the cursor to land first.
  await expect(dialog(page).getByLabel(/Post copy/)).toBeFocused();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(page).toHaveURL(new RegExp(`post=${REVIEW_POST}`));
  // Approve with the shortcut from inside the text, then keep going with the keyboard.
  await dialog(page).getByLabel(/Post copy/).click();
  await page.keyboard.press('Control+Shift+Enter');
  await expect(dialog(page).getByText('Approved and queued for scheduling.')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('dialog')))).toBe(true);
  // The editor reloads after approve; J only moves on once the cursor has left the copy.
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('TEXTAREA');
  await page.keyboard.press('j');
  await expect(page).toHaveURL(new RegExp(`post=${second}`));
});

test('typing j or k in the copy never moves to another post', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const box = dialog(page).getByLabel(/Post copy/);
  await box.click();
  await page.keyboard.type('jjkk');
  await expect(page).toHaveURL(new RegExp(`post=${REVIEW_POST}`));
});

test('UX-PANEL-1 item 6: the Posts panel has Previous, Next and Save & next in list order', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const nav = dialog(page).getByRole('navigation', { name: 'Move between posts' });
  await expect(nav.getByRole('button', { name: 'Previous', exact: true })).toBeVisible();
  const saveNext = nav.getByRole('button', { name: /Save & next|^Save$/ });
  await expect(saveNext).toBeVisible();
  await nav.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page).not.toHaveURL(new RegExp(`post=${REVIEW_POST}`));
  const second = new URL(page.url()).searchParams.get('post')!;
  await nav.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`post=${REVIEW_POST}`));
  // Save & next saves the edit, then opens the next post.
  const box = dialog(page).getByLabel(/Post copy/);
  await box.fill(`${await box.inputValue()} edit`);
  await nav.getByRole('button', { name: 'Save & next', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`post=${second}`));
  const editor = await (await page.request.get(`/api/library/${REVIEW_POST}/editor`)).json() as { model: { markdown: { body: string } } };
  expect(editor.model.markdown.body).toContain(' edit');
});

test('item 5: one Check with AI button; the other checks are in More checks, closed by default', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const panel = dialog(page);
  await expect(panel.getByRole('button', { name: /Check with AI/ })).toHaveCount(1);
  const more = panel.locator('details[data-more-checks]');
  await expect(more).toBeVisible();
  expect(await more.evaluate((el: HTMLDetailsElement) => el.open)).toBe(false);
  for (const name of ['Check English', 'Check images']) {
    await expect(panel.getByRole('button', { name })).toBeHidden();
  }
  // CS-100: hook suggestions live in the numbered Hook section, not under More checks.
  await expect(panel.getByRole('button', { name: 'Suggest three more' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Suggest three hooks' })).toHaveCount(0);
  // One Image section and one Hook section on the path.
  await expect(panel.getByRole('heading', { name: 'Image', exact: true })).toHaveCount(1);
  await expect(panel.getByRole('heading', { name: 'Image check' })).toHaveCount(0);
  await expect(panel.getByRole('heading', { name: 'Hook', exact: true })).toHaveCount(1);
  await panel.getByText('More checks').click();
  for (const name of ['Check English', 'Check images']) {
    await expect(panel.getByRole('button', { name })).toBeVisible();
  }
  // Closing and reopening the panel starts closed again (state is not kept).
  await page.keyboard.press('Escape');
  await page.goto(`/review?post=${REVIEW_POST}`);
  expect(await dialog(page).locator('details[data-more-checks]').evaluate((el: HTMLDetailsElement) => el.open)).toBe(false);
});

test('item 4: AI results stay after an edit and say they are out of date', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const panel = dialog(page);
  await panel.getByRole('button', { name: /Check with AI/ }).click();
  await expect(panel.locator('[data-qa-chips]')).toBeVisible();
  const box = panel.getByLabel(/Post copy/);
  await box.fill(`${await box.inputValue()} and more`);
  await expect(panel.locator('[data-ai-out-of-date]')).toHaveText('Out of date. Check again.');
  await expect(panel.locator('[data-qa-chips]')).toBeVisible();
  await panel.getByRole('button', { name: 'Save draft' }).click();
  await expect(panel.getByText(/Saved to the master Markdown|Saved in the database/).first()).toBeVisible();
  // Saving does not wipe them either.
  await expect(panel.locator('[data-qa-chips]')).toBeVisible();
  await expect(panel.locator('[data-ai-out-of-date]')).toBeVisible();
});

test('item 10: Delete keeps its confirmation, and Approve asks for none', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const panel = dialog(page);
  await panel.getByRole('button', { name: 'Approve only' }).click();
  await expect(panel.getByText(/Approved\./).first()).toBeVisible();
});

test('UX-PANEL-6: the panel has no axe violations', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  await expect(dialog(page).getByRole('button', { name: 'Approve and queue' })).toBeVisible();
  const results = await scanAxe(page);
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
});

test('item 2 and 10: Delete is a small link at the bottom, away from Approve, and keeps its confirmation (database store only)', async ({ page }) => {
  test.skip(process.env.CS_E2E_CONTENT_STORE !== 'db', 'Delete exists only in the database store; the default fake store has no delete.');
  await page.goto(`/review?post=${REVIEW_POST}`);
  const panel = dialog(page);
  const approve = (await panel.getByRole('button', { name: 'Approve and queue' }).boundingBox())!;
  const del = panel.getByRole('button', { name: 'Delete post' });
  await expect(del).toHaveClass(/underline/);
  expect((await del.boundingBox())!.y).toBeGreaterThan(approve.y + 400);
  await del.click();
  await expect(panel.getByRole('group', { name: 'Confirm delete' })).toBeVisible();
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByRole('group', { name: 'Confirm delete' })).toHaveCount(0);
});

test('a changed hook moves the row revision, and Approve still works afterwards', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const panel = dialog(page);
  await panel.getByLabel('Chosen hook').fill('A different synthetic hook');
  await panel.getByRole('button', { name: 'Save hook' }).click();
  await expect(panel.getByText('Saved', { exact: true }).first()).toBeVisible();
  await panel.getByRole('button', { name: 'Approve and queue' }).click();
  await expect(panel.getByText('Approved and queued for scheduling.')).toBeVisible();
});

test('findings from Check with AI open More checks so they are not hidden', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const panel = dialog(page);
  const box = panel.getByLabel(/Post copy/);
  await box.fill('We organize the color of the offer.');
  await panel.getByRole('button', { name: /Check with AI/ }).click();
  await expect(panel.locator('[data-qa-chips]')).toBeVisible();
  expect(await panel.locator('details[data-more-checks]').evaluate((el: HTMLDetailsElement) => el.open)).toBe(true);
});

test('Check with AI records the image decision and Approve at the top then works on the new revision', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const panel = dialog(page);
  await panel.getByRole('button', { name: /Check with AI/ }).click();
  await expect(panel.locator('[data-qa-chips]')).toBeVisible();
  // CS-100: one line of chips; Details opens the full result.
  await expect(panel.locator('[data-image-chip]').first()).toBeVisible();
  await panel.getByRole('button', { name: 'Details', exact: true }).click();
  await expect(panel.locator('[data-image-verdict]').first()).toBeVisible();
  await panel.getByRole('button', { name: 'Approve and queue' }).click();
  await expect(panel.getByText('Approved and queued for scheduling.')).toBeVisible();
});

test('#258 item 1: the cursor starts in the post copy when a post opens and when J/K moves to another', async ({ page }) => {
  await page.goto(`/review?post=${REVIEW_POST}`);
  const copy = () => dialog(page).getByLabel(/Post copy/);
  await expect(copy()).toBeFocused();
  // Leave the copy so J works, then move on: the next post also starts in its copy.
  await dialog(page).getByRole('heading').first().click();
  await page.keyboard.press('j');
  await expect(page).not.toHaveURL(new RegExp(`post=${REVIEW_POST}`));
  await expect(copy()).toBeFocused();
});
