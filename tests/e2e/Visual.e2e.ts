import { expect, takeSnapshot, test } from '@chromatic-com/playwright';

test.describe('Visual testing', () => {
  test.describe('Static pages', () => {
    test('should take screenshot of the homepage', async ({ page }, testInfo) => {
      await page.goto('/');

      await expect(page.getByRole('heading', { level: 1, name: 'The hotel management system made for Nepal' })).toBeVisible();

      await takeSnapshot(page, testInfo);
    });

    test('should take screenshot of the Nepali homepage', async ({ page }, testInfo) => {
      await page.goto('/ne');

      await expect(page.getByRole('heading', { level: 1, name: 'नेपालका लागि बनेको होटल व्यवस्थापन प्रणाली' })).toBeVisible();

      await takeSnapshot(page, testInfo);
    });
  });
});
