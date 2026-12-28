import { expect, test } from '@playwright/test';

// Checkly is a tool used to monitor deployed environments, such as production or preview environments.
// It runs end-to-end tests with the `.check.e2e.ts` extension after each deployment to ensure that the environment is up and running.
// With Checkly, you can monitor your production environment and run `*.check.e2e.ts` tests regularly at a frequency of your choice.
// If the tests fail, Checkly will notify you via email, Slack, or other channels of your choice.
// On the other hand, E2E tests ending with `*.e2e.ts` are only run before deployment.
// You can run them locally or on CI to ensure that the application is ready for deployment.

test.describe('Sanity', () => {
  test.describe('Static pages', () => {
    test('should display the homepage', async ({ page }) => {
      await page.goto('/');

      await expect(page.getByRole('heading', { level: 1, name: 'The hotel management system for hotels and hotel groups' })).toBeVisible();
    });

    test('should show pricing and a way to contact StayFlo', async ({ page }) => {
      await page.goto('/');

      await expect(page.getByRole('heading', { level: 2, name: 'Plans for one hotel or a whole group' })).toBeVisible();
      await expect(page.getByText('Starter', { exact: true })).toBeVisible();
      await expect(page.locator('#contact').getByRole('link', { name: 'support@stayflo.com' })).toBeVisible();
    });

    test('should serve robots.txt and the sitemap', async ({ page }) => {
      const robots = await page.request.get('/robots.txt');

      expect(await robots.text()).toContain('Disallow: /dashboard');

      const sitemap = await page.request.get('/sitemap.xml');

      expect(sitemap.ok()).toBe(true);
    });
  });
});
