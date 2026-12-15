import { test, expect } from '@playwright/test';
import {
  PASSWORD,
  USERS,
  ensureWorkspace,
  loginViaForm,
  openAtlas,
} from './support/workspace.js';

test.describe.configure({ mode: 'serial' });

const EMAIL = `verify-journey-${Date.now()}@example.com`;

test('register, confirm the link, then join a project', async ({ page }) => {
  await test.step('prepare a real workspace', async () => {
    await ensureWorkspace(page.request);
  });

  await test.step('register through the public form', async () => {
    await page.goto('/register');
    await expect(
      page.getByRole('heading', { name: /Start a workspace where the evidence stays attached/ }),
    ).toBeVisible();
    await page.locator('#register-name').fill('Nadia Confirmed');
    await page.locator('#register-email').fill(EMAIL);
    await page.locator('#register-password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
  });

  await test.step('follow the confirmation link', async () => {
    await page.getByRole('button', { name: 'Confirm email now' }).click();
    await expect(page.getByRole('heading', { name: 'Email confirmed' })).toBeVisible();
    await page.getByRole('button', { name: 'Continue to sign in' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  });

  await test.step('return as the lead', async () => {
    await loginViaForm(page, USERS.lead.email);
    await openAtlas(page);
  });

  await test.step('add the confirmed account to the project', async () => {
    await page.getByRole('link', { name: 'People' }).click();
    await page.getByRole('button', { name: 'Add member' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Email address').fill(EMAIL);
    await expect(dialog.getByText(/has confirmed/)).toBeVisible({ timeout: 15_000 });
    await dialog.getByRole('button', { name: 'Add member' }).click();
    await expect(page.getByText(EMAIL)).toBeVisible();
  });
});
