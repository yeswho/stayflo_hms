import { expect, test } from '@playwright/test';

test.describe('I18n', () => {
  test.describe('Language Switching', () => {
    test('should switch language from English to Nepali using dropdown and verify text on the homepage', async ({ page }) => {
      await page.goto('/');

      await expect(page.getByRole('heading', { level: 1, name: 'The hotel management system for hotels and hotel groups' })).toBeVisible();

      await page.getByRole('button', { name: 'Change language' }).click();
      await page.getByText('नेपाली').click();

      await expect(page.getByRole('heading', { level: 1, name: 'होटल र होटल समूहका लागि होटल व्यवस्थापन प्रणाली' })).toBeVisible();
    });

    test('should keep the sign-in form in English for Nepali, as Clerk has no Nepali localization', async ({ page }) => {
      await page.goto('/ne/sign-in');

      await expect(page.getByText('Email address')).toBeVisible();
    });
  });
});
