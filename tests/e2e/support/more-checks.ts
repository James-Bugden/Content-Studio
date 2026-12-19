import type { Page } from '@playwright/test';

/** The English check, hook suggestions and image check sit in "More checks", which starts closed (CS-096). */
export async function openMoreChecks(page: Page) {
  const details = page.locator('details[data-more-checks]').first();
  await details.waitFor({ state: 'attached' });
  if (!(await details.evaluate((el: HTMLDetailsElement) => el.open))) await details.locator('summary').click();
}
