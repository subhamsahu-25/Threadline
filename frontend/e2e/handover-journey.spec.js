import fs from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import {
  USERS,
  ensureWorkspace,
  loginViaForm,
  openAtlas,
} from './support/workspace.js';

test.describe.configure({ mode: 'serial' });

let shareLink;

test('lead prepares and shares a handover that the recipient opens, flags and acknowledges', async ({
  page,
  browser,
  request,
}) => {
  await test.step('create real accounts, the Atlas project and its sources', async () => {
    await ensureWorkspace(request);
  });

  await test.step('journey 1: sign in as the lead', async () => {
    await loginViaForm(page, USERS.lead.email);
    await openAtlas(page);
    await expect(page.getByRole('button', { name: 'New handover' })).toBeVisible();
  });

  await test.step('journey 2: compose, approve and share', async () => {
    await page.getByRole('button', { name: 'New handover' }).click();
    const recipient = page.locator('#handover-recipient');
    await expect(recipient).toBeVisible();

    const ananyaValue = await recipient
      .locator('option', { hasText: 'Ananya Rao' })
      .getAttribute('value');
    expect(ananyaValue).toBeTruthy();
    await recipient.selectOption(ananyaValue);

    await page.getByRole('button', { name: 'Compose draft' }).click();
    await expect(page).toHaveURL(/\/handovers\/[a-f0-9]{24}$/i);
    await expect(
      page.getByRole('heading', { name: 'Handover for Ananya Rao' }),
    ).toBeVisible();

    const acceptAll = page.getByRole('button', { name: /Accept all verified/ });
    if ((await acceptAll.count()) > 0) {
      await acceptAll.click();
      await page.getByRole('button', { name: /^Accept \d+ items?$/ }).click();
    }

    await page.getByRole('button', { name: 'Submit for review' }).click();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await page.getByRole('button', { name: 'Approve handover' }).click();

    await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await page.getByRole('button', { name: 'Create share link' }).click();

    const linkText = page.locator('p.break-all').first();
    await expect(linkText).toContainText('/shared/');
    shareLink = (await linkText.textContent()).trim();
    await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  });

  const recipientContext = await browser.newContext({ acceptDownloads: true });
  const recipient = await recipientContext.newPage();

  await test.step('journey 3: the named recipient signs in and opens the share link', async () => {
    await loginViaForm(recipient, USERS.recipient.email);
    await recipient.goto(shareLink);
    await expect(recipient.getByRole('heading', { name: /Project Atlas/ })).toBeVisible();
    await expect(recipient.getByRole('button', { name: 'Download PDF' })).toBeVisible();

    const downloadEvent = recipient.waitForEvent('download');
    await recipient.getByRole('button', { name: 'Download PDF' }).click();
    const download = await downloadEvent;
    expect(download.suggestedFilename()).toMatch(
      /^handover-ananya-rao-\d{4}-\d{2}-\d{2}\.pdf$/,
    );
    const pdf = await fs.readFile(await download.path());
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);

    await recipient.getByRole('button', { name: 'Flag this item' }).first().click();
    const feedbackDialog = recipient.getByRole('dialog', { name: 'Flag this item' });
    await feedbackDialog
      .getByLabel('Your note')
      .fill('E2E check: please confirm who owns the invoice backfill.');
    await feedbackDialog.getByRole('button', { name: 'Send note' }).click();
    await expect(
      recipient.getByText(/Your note was sent to the project team/).first(),
    ).toBeVisible();
  });

  await test.step('journey 4: acknowledge the handover', async () => {
    await recipient.getByRole('button', { name: 'Acknowledge receipt' }).first().click();
    await expect(recipient.getByText(/You acknowledged this handover/)).toBeVisible();
  });

  await test.step('the lead sees the open, feedback and delivery record', async () => {
    await page.reload();
    await expect(page.getByText(/opened \d+×/)).toBeVisible();
    const feedbackCard = page.getByTestId('handover-feedback');
    await expect(feedbackCard).toContainText('E2E check: please confirm');
    await expect(page.getByTestId('handover-deliveries')).toContainText('skipped');

    await feedbackCard.getByRole('button', { name: 'Mark resolved' }).click();
    await expect(feedbackCard).toContainText('Resolved');
  });

  await test.step('the lead exports the permission-filtered audit log as CSV', async () => {
    await page.getByRole('link', { name: 'Audit log' }).click();
    await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();

    const csvEvent = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const csv = await csvEvent;
    expect(csv.suggestedFilename()).toMatch(/^atlas-audit-\d{4}-\d{2}-\d{2}\.csv$/);
    const contents = await fs.readFile(await csv.path(), 'utf8');
    expect(contents).toContain('handover.feedback_received');
    expect(contents).toContain('handover.acknowledged');
  });

  await recipientContext.close();
});

test('share links stay scoped to the named recipient', async ({ page, browser, request }) => {
  await ensureWorkspace(request);
  expect(shareLink).toBeTruthy();

  await test.step('an anonymous visitor is asked to sign in', async () => {
    const anonymous = await browser.newPage();
    await anonymous.goto(shareLink);
    await expect(
      anonymous.getByRole('heading', { name: 'Sign in to open this link' }),
    ).toBeVisible();
    await expect(anonymous.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await anonymous.close();
  });

  await test.step('another signed-in member is refused', async () => {
    await loginViaForm(page, USERS.outgoing.email);
    await page.goto(shareLink);
    await expect(
      page.getByRole('heading', { name: 'This link belongs to a different recipient' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out and switch account' })).toBeVisible();
  });

  await test.step('the named recipient can open the shared handover', async () => {
    const recipientContext = await browser.newContext();
    const recipient = await recipientContext.newPage();
    await loginViaForm(recipient, USERS.recipient.email);
    await recipient.goto(shareLink);
    await expect(
      recipient.getByRole('heading', { name: 'Project Atlas - Billing Service Migration' }),
    ).toBeVisible();
    await expect(recipient.getByRole('button', { name: 'Download PDF' })).toBeVisible();
    await recipientContext.close();
  });
});
