import { test, expect } from '@playwright/test';
import {
  USERS,
  ensureWorkspace,
  loginViaForm,
  openAtlas,
} from './support/workspace.js';

test.describe.configure({ mode: 'serial' });

test('keeps the session alive when the browser refuses to store the access token', async ({ page }) => {
  await test.step('prepare a real workspace', async () => {
    await ensureWorkspace(page.request);
  });

  await test.step('block access-token persistence, then sign in', async () => {
    await page.addInitScript(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key, value) {
        if (key === 'threadline.token') throw new DOMException('blocked', 'SecurityError');
        return original.call(this, key, value);
      };
    });
    await loginViaForm(page, USERS.lead.email);
    await openAtlas(page);
  });

  await test.step('authenticated pages still load', async () => {
    await page.getByRole('link', { name: 'Audit' }).click();
    await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
    await expect(page.getByText(/Provide an Authorization/)).toHaveCount(0);

    await page.getByRole('link', { name: 'Questions' }).click();
    await expect(page.getByText(/Provide an Authorization/)).toHaveCount(0);
  });
});

test('returns to sign-in when the API rejects the session', async ({ page }) => {
  await test.step('prepare, sign in and open the project', async () => {
    await ensureWorkspace(page.request);
    await loginViaForm(page, USERS.lead.email);
    await openAtlas(page);
  });

  await test.step('revoke the session behind the page', async () => {
    const token = await page.evaluate(() => localStorage.getItem('threadline.token'));
    expect(token).toBeTruthy();
    const revoked = await page.request.post('/api/auth/logout', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(revoked.ok()).toBeTruthy();
  });

  await test.step('the next page returns to sign-in instead of the raw error', async () => {
    await page
      .getByRole('link', { name: 'Audit' })
      .click({ timeout: 5_000 })
      .catch(() => {});
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByText(/Provide an Authorization/)).toHaveCount(0);
    const stored = await page.evaluate(() => ({
      access: localStorage.getItem('threadline.token'),
      refresh: localStorage.getItem('threadline.refresh'),
    }));
    expect(stored.access).toBeNull();
    expect(stored.refresh).toBeNull();
  });
});
