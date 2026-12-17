import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ArrowRight, Check, MailCheck } from 'lucide-react';
import { BrandMark } from '../components/AppShell.jsx';
import { Field, Input } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { api, errorMessage } from '../lib/api.js';

export default function RegisterPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ name: '', email: '', password: '', inviteCode: '' });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  if (user) return <Navigate to="/app" replace />;

  const update = (field) => (event) => setForm({ ...form, [field]: event.target.value });

  const submit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const payload = {
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
      };
      if (form.inviteCode.trim()) payload.inviteCode = form.inviteCode.trim();
      const data = await api.post('/api/auth/register', payload);
      setResult(data);
      toast.success('Account created. Check your email to confirm the address.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-line-strong bg-surface">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <BrandMark className="h-8 w-8" />
            <span className="font-display text-[16px] font-semibold leading-4">Threadline</span>
          </Link>
          <Link
            to="/login"
            className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-brand-700 hover:text-brand-900"
          >
            Sign in
          </Link>
        </div>
      </header>

      <main className="mx-auto grid max-w-5xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[1fr_440px] lg:items-start lg:py-16">
        <div>
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-brand-700">
            Create account
          </p>
          <h1 className="mt-3 max-w-[16ch] font-display text-[38px] font-semibold leading-[1.06] tracking-[-0.03em] text-ink">
            Start a workspace where the evidence stays attached.
          </h1>
          <p className="mt-4 max-w-[56ch] text-[14px] leading-7 text-ink-soft">
            New accounts can sign in right away. Confirm your email address so a project lead can
            add you to a workspace and hand over only what you are allowed to read.
          </p>
          <ul className="mt-7 max-w-lg border-t-2 border-brand-900">
            {[
              'Every extracted item links back to a verbatim source quote.',
              'Source visibility is checked at read time, not just at upload.',
              'Share links expire, rotate and open only for the named recipient.',
            ].map((line) => (
              <li
                key={line}
                className="flex gap-2.5 border-b border-line py-3 text-[12.5px] leading-6 text-ink-soft"
              >
                <Check className="mt-1 h-3.5 w-3.5 shrink-0 text-confirmed" aria-hidden="true" />
                {line}
              </li>
            ))}
          </ul>
        </div>

        {result ? (
          <section
            aria-labelledby="registered-heading"
            className="border border-brand-900 border-t-4 border-t-brand-900 bg-surface p-5 sm:p-6"
          >
            <span className="flex h-11 w-11 items-center justify-center border-2 border-confirmed text-confirmed">
              <MailCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2
              id="registered-heading"
              className="mt-4 font-display text-[24px] font-semibold tracking-[-0.02em] text-ink"
            >
              Check your inbox
            </h2>
            <p className="mt-2 text-[13px] leading-6 text-ink-soft">{result.message}</p>
            {result.verificationUrl ? (
              <div className="mt-4 border-t border-line pt-3.5">
                <p className="text-[11.5px] leading-5 text-ink-soft">
                  Mail delivery is not configured on this deployment, so use the confirmation link below.
                </p>
                <button
                  type="button"
                  onClick={() => window.location.assign(result.verificationUrl)}
                  className="mt-2 inline-flex h-9 items-center gap-2 rounded-[2px] bg-brand-900 px-4 text-[12px] font-semibold text-surface transition hover:bg-brand-800"
                >
                  Confirm email now
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <p className="mt-3 text-[12px] leading-5 text-ink-muted">
                Open the link in that email to confirm the address. If it does not arrive, request a
                new one from the{' '}
                <Link
                  to="/verify-email"
                  className="font-semibold text-brand-800 underline decoration-brand-300 decoration-2 underline-offset-4"
                >
                  confirmation page
                </Link>
                .
              </p>
            )}
            <Link
              to="/login"
              state={{ email: form.email.trim() }}
              className="mt-5 inline-flex h-10 items-center gap-2 rounded-[2px] border border-brand-900 px-4 text-[12px] font-semibold text-brand-900 transition hover:bg-brand-900 hover:text-surface"
            >
              Continue to sign in
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </section>
        ) : (
          <form
            onSubmit={submit}
            className="border border-brand-900 border-t-4 border-t-brand-900 bg-surface p-5 sm:p-6"
          >
            <div className="mb-4 flex items-center justify-between border-b border-dashed border-line-strong pb-3">
              <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-ink-muted">
                New access slip
              </span>
              <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-brand-700">
                Email confirmation required
              </span>
            </div>
            <div className="space-y-4">
              <Field label="Full name" htmlFor="register-name" required>
                <Input
                  id="register-name"
                  required
                  minLength={2}
                  maxLength={80}
                  autoComplete="name"
                  value={form.name}
                  onChange={update('name')}
                  placeholder="Your name"
                />
              </Field>
              <Field label="Email address" htmlFor="register-email" required>
                <Input
                  id="register-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={form.email}
                  onChange={update('email')}
                  placeholder="you@company.com"
                />
              </Field>
              <Field
                label="Password"
                htmlFor="register-password"
                required
                hint="At least 10 characters. Avoid passwords seen in data breaches."
              >
                <Input
                  id="register-password"
                  type="password"
                  required
                  minLength={10}
                  maxLength={72}
                  autoComplete="new-password"
                  value={form.password}
                  onChange={update('password')}
                  placeholder="Choose a strong password"
                />
              </Field>
              <Field
                label="Invite code"
                htmlFor="register-invite"
                hint="Only needed when your deployment is invite-only."
              >
                <Input
                  id="register-invite"
                  autoComplete="off"
                  value={form.inviteCode}
                  onChange={update('inviteCode')}
                  placeholder="Optional"
                />
              </Field>
            </div>

            {error && (
              <p
                role="alert"
                className="mt-4 border-l-2 border-l-critical bg-[#fbf1ee] px-3 py-2 text-[12px] leading-5 text-critical"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-[2px] bg-brand-900 px-5 text-[13px] font-semibold text-surface transition hover:bg-brand-800 disabled:cursor-wait disabled:opacity-60"
            >
              {submitting ? 'Creating account…' : 'Create account'}
              {!submitting && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
            </button>

            <p className="mt-4 border-t border-dashed border-line-strong pt-4 text-[12px] text-ink-soft">
              Already have an account?{' '}
              <Link
                to="/login"
                className="font-semibold text-brand-800 underline decoration-brand-300 decoration-2 underline-offset-4 hover:text-brand-600"
              >
                Sign in
              </Link>
            </p>
          </form>
        )}
      </main>
    </div>
  );
}
