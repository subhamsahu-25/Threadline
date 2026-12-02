import fs from 'node:fs/promises';
import { test, expect } from '@playwright/test';

/**
 * Journeys the Round 3 review asked to cover beyond the original five tests:
 * uploading a source through the real file picker and watching it ingest,
 * changing a member's role and finding the governance record, and the mobile
 * menu behaving as a real focus-trapped dialog.
 */
test.describe.configure({ mode: 'serial' });

async function enterAsLead(page, request) {
  const seeded = await request.post('/api/demo/seed');
  expect(seeded.ok()).toBeTruthy();
  await page.goto('/');
  await page
    .getByRole('button', { name: /Enter the Atlas workspace as Subham Sahu/i })
    .click();
  await page
    .locator('#main')
    .getByRole('link', { name: /Project Atlas - Billing Service Migration/i })
    .click();
}

test('a lead uploads a markdown file and watches it become readable', async ({ page, request }) => {
  await enterAsLead(page, request);
  await page.getByRole('link', { name: 'Sources', exact: true }).first().click();

  await page.getByRole('button', { name: 'Add source' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a source' });
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'billing-runbook.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(
      [
        '# Billing runbook',
        '',
        'The billing service owner is Rohan Mehta.',
        'Deploy the billing service every Friday at 6pm IST.',
        'Contact the vendor before changing the invoice template.',
      ].join('\n'),
    ),
  });
  await expect(dialog.getByText('billing-runbook.md')).toBeVisible();
  await dialog.getByRole('button', { name: 'Queue ingestion' }).click();

  const card = page
    .locator('div.rounded-card', {
      has: page.getByRole('heading', { name: 'billing-runbook.md', exact: true }),
    })
    .first();
  await expect(card).toBeVisible();
  await expect(card.getByText('Ready', { exact: true })).toBeVisible({ timeout: 120_000 });
  await expect(card.getByText(/Ingested/)).toBeVisible();
});

test('a role change reaches the audit log and its CSV export', async ({ page, request }) => {
  await enterAsLead(page, request);
  await page.getByRole('link', { name: 'People', exact: true }).click();

  const roleSelect = page.getByLabel('Change role for Rohan Mehta');
  await roleSelect.selectOption('observer');
  await expect(
    page.getByText(/Rohan Mehta now has observer access/i).first(),
  ).toBeVisible();

  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
  await expect(page.getByText('member.role_changed').first()).toBeVisible();
  await expect(page.getByText(/role: contributor → observer/i).first()).toBeVisible();

  const csvEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const csv = await csvEvent;
  const contents = await fs.readFile(await csv.path(), 'utf8');
  expect(contents).toContain('member.role_changed');

  await page.getByRole('link', { name: 'People', exact: true }).click();
  await page.getByLabel('Change role for Rohan Mehta').selectOption('contributor');
  await expect(
    page.getByText(/Rohan Mehta now has contributor access/i).first(),
  ).toBeVisible();
});

test('the mobile workspace menu traps focus and restores it on close', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enterAsLead(page, request);

  const more = page.getByRole('button', { name: 'More', exact: true });
  await more.click();

  const sheet = page.getByRole('dialog', { name: 'Workspace menu' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute('aria-modal', 'true');

  const inside = async () =>
    sheet.evaluate((node) => node.contains(document.activeElement));
  expect(await inside()).toBe(true);

  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('Tab');
    expect(await inside()).toBe(true);
  }

  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(more).toBeFocused();
});
