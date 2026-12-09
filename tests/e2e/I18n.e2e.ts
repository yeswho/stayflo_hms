import { expect, test } from '@playwright/test';

test.describe('I18n', () => {
  test.describe('Language Switching', () => {
    test('should switch language from English to Nepali using dropdown and verify text on the homepage', async ({ page }) => {
      await page.goto('/');

      await expect(page.getByText('Run every property from')).toBeVisible();

      await page.getByRole('button', { name: 'Change language' }).click();
      await page.getByText('नेपाली').click();

      await expect(page.getByText('सबै होटलहरू')).toBeVisible();
    });

    test('should keep the sign-in form in English for Nepali, as Clerk has no Nepali localization', async ({ page }) => {
      await page.goto('/ne/sign-in');

      await expect(page.getByText('Email address')).toBeVisible();
    });
  });
});
