import { expect, takeSnapshot, test } from '@chromatic-com/playwright';

test.describe('Visual testing', () => {
  test.describe('Static pages', () => {
    test('should take screenshot of the homepage', async ({ page }, testInfo) => {
      await page.goto('/');

      await expect(page.getByText('Run every property from')).toBeVisible();

      await takeSnapshot(page, testInfo);
    });

    test('should take screenshot of the Nepali homepage', async ({ page }, testInfo) => {
      await page.goto('/ne');

      await expect(page.getByText('सबै होटलहरू')).toBeVisible();

      await takeSnapshot(page, testInfo);
    });
  });
});
