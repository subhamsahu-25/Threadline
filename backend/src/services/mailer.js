import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { Delivery } from '../models/index.js';

/**
 * Verification mail goes to one mailbox through a provider API. It never uses
 * the operator webhook: that is a shared channel, and a working verification
 * token must not be readable by everyone in it.
 */
export function mailConfigured() {
  if (env.mailProvider === 'resend') return Boolean(env.resendApiKey);
  if (env.mailProvider === 'brevo') return Boolean(env.brevoApiKey && env.mailFrom);
  return false;
}

function verificationText(user, url) {
  return [
    `Hello ${user.name},`,
    '',
    `Confirm the email address ${user.email} for your Threadline account by opening this link:`,
    url,
    '',
    `The link expires in ${env.emailVerificationTtlHours} hours and works only for this address.`,
    'If you did not create this account, you can ignore this message.',
  ].join('\n');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return map[character];
  });
}

function verificationHtml(user, url) {
  const name = escapeHtml(user.name);
  const email = escapeHtml(user.email);
  const link = escapeHtml(url);
  return [
    '<div style="margin:0;padding:24px;background:#f3f0e5;font-family:Arial,Helvetica,sans-serif;color:#17251f;">',
    '<div style="max-width:520px;margin:0 auto;background:#fbf9f1;border:1px solid #18493b;border-top:4px solid #18493b;padding:24px;">',
    '<p style="margin:0 0 16px;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#55645c;">Threadline · New access slip</p>',
    `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;">Hello ${name},</p>`,
    `<p style="margin:0 0 18px;font-size:15px;line-height:1.6;">Confirm the email address <strong>${email}</strong> for your Threadline account.</p>`,
    `<p style="margin:0 0 18px;"><a href="${link}" style="display:inline-block;background:#18493b;color:#fbf9f1;padding:11px 18px;text-decoration:none;font-size:14px;font-weight:bold;">Confirm email address</a></p>`,
    `<p style="margin:0 0 18px;font-size:13px;line-height:1.6;color:#34443c;">If the button does not work, copy this link into your browser:<br><a href="${link}" style="color:#18493b;word-break:break-all;">${link}</a></p>`,
    `<p style="margin:0;padding-top:14px;border-top:1px dashed #bdb8a5;font-size:12px;line-height:1.6;color:#55645c;">The link expires in ${env.emailVerificationTtlHours} hours and works only for this address. If you did not create this account, you can ignore this message.</p>`,
    '</div>',
    '</div>',
  ].join('');
}

function parseMailFrom(value) {
  const raw = String(value || '').trim();
  const angled = raw.match(/^(.*?)\s*<([^<>]+)>\s*$/);
  if (angled) {
    const name = angled[1].trim().replace(/^"|"$/g, '');
    const email = angled[2].trim();
    return name ? { name, email } : { email };
  }
  return { email: raw };
}

async function readProviderError(response) {
  try {
    const text = await response.text();
    const body = JSON.parse(text);
    const message = body?.message || body?.error || '';
    return typeof message === 'string' ? message.slice(0, 300) : '';
  } catch {
    return '';
  }
}

async function postToResend(user, url) {
  const response = await fetch(`${env.mailApiBase}/emails`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.mailFrom,
      to: [user.email],
      subject: 'Confirm your Threadline email address',
      text: verificationText(user, url),
      html: verificationHtml(user, url),
    }),
    signal: AbortSignal.timeout(env.mailTimeoutMs),
  });
  if (!response.ok) {
    const error = new Error(`Mail provider answered HTTP ${response.status}`);
    error.status = response.status;
    error.providerMessage = await readProviderError(response);
    throw error;
  }
}

async function postToBrevo(user, url) {
  const response = await fetch(`${env.mailApiBase}/v3/smtp/email`, {
    method: 'POST',
    headers: {
      'api-key': env.brevoApiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: parseMailFrom(env.mailFrom),
      to: [{ email: user.email, name: user.name }],
      subject: 'Confirm your Threadline email address',
      textContent: verificationText(user, url),
      htmlContent: verificationHtml(user, url),
    }),
    signal: AbortSignal.timeout(env.mailTimeoutMs),
  });
  if (!response.ok) {
    const error = new Error(`Mail provider answered HTTP ${response.status}`);
    error.status = response.status;
    error.providerMessage = await readProviderError(response);
    throw error;
  }
}

async function postToProvider(user, url) {
  if (env.mailProvider === 'brevo') return postToBrevo(user, url);
  return postToResend(user, url);
}

/**
 * Records the outcome either way. Detail text never repeats the link or the
 * token, so an operator reading delivery rows cannot complete the journey on
 * somebody else's behalf.
 */
export async function sendVerificationEmail(user, url) {
  let status = 'skipped';
  let detail =
    'No mail transport is configured, so no message left this server. The confirmation link was returned only to the registering caller.';

  if (mailConfigured()) {
    try {
      await postToProvider(user, url);
      status = 'sent';
      detail = 'The mail provider accepted the confirmation message.';
    } catch (error) {
      status = 'failed';
      detail =
        error?.name === 'TimeoutError'
          ? 'The mail provider did not answer before the timeout.'
          : `The mail provider could not be reached or rejected the message${
              error?.status ? ` (HTTP ${error.status})` : ''
            }.`;
      logger.warn(
        {
          error: error?.name,
          status: error?.status,
          provider: env.mailProvider,
          providerMessage: error?.providerMessage,
        },
        'Verification mail failed',
      );
    }
  }

  try {
    await Delivery.create({
      user: user._id,
      kind: 'auth.verify_email',
      channel: 'email',
      status,
      detail,
      createdBy: user._id,
    });
  } catch (error) {
    logger.warn({ error: error?.name }, 'Could not record the verification delivery');
  }
  return { status, detail };
}
