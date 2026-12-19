import type { Page } from '@playwright/test';

/** CS-097: Posts and Backlog keep every filter behind one "Filters" button. Opens it if it is closed. */
export async function openFilters(page: Page) {
  const summary = page.locator('summary', { hasText: 'Filters' }).first();
  await summary.waitFor();
  if (!(await summary.evaluate((el) => (el.parentElement as HTMLDetailsElement).open))) await summary.click();
}
