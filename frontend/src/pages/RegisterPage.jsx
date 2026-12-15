import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, MailCheck } from 'lucide-react';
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
    <div className="min-h-screen bg-[#eff1ea]">
      <header className="border-b border-[#0b1f3a]/10 bg-[#0b1f3a] text-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <BrandMark className="h-8 w-8 bg-white/10 ring-1 ring-white/15" />
            <span className="font-display text-[15px] font-semibold leading-4">Threadline</span>
          </Link>
          <Link
            to="/login"
            className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-white/75 hover:text-white"
          >
            Sign in
          </Link>
        </div>
      </header>

      <main className="mx-auto grid max-w-5xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[1fr_440px] lg:items-start lg:py-16">
        <div>
          <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[#c81e1e]">
            Create account
          </p>
          <h1 className="mt-2 font-display text-[38px] font-semibold leading-[1.05] tracking-[-0.03em] text-[#0b1f3a]">
            Start a workspace where the evidence stays attached.
          </h1>
          <p className="mt-4 max-w-lg text-[14px] leading-7 text-[#3d4a5c]">
            New accounts can sign in right away. Confirm your email address so a project lead can
            add you to a workspace and hand over only what you are allowed to read.
          </p>
          <ul className="mt-6 max-w-md space-y-2.5 border-t border-[#0b1f3a]/12 pt-5 text-[12.5px] leading-6 text-[#3d4a5c]">
            {[
              'Every extracted item links back to a verbatim source quote.',
              'Source visibility is checked at read time, not just at upload.',
              'Share links expire, rotate and open only for the named recipient.',
            ].map((line) => (
              <li key={line} className="flex gap-2">
                <CheckCircle2 className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                {line}
              </li>
            ))}
          </ul>
        </div>

        {result ? (
          <section
            aria-labelledby="registered-heading"
            className="border border-[#0b1f3a]/12 bg-white p-5 shadow-[0_18px_50px_-32px_rgba(11,31,58,0.55)] sm:p-6"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
              <MailCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 id="registered-heading" className="mt-4 font-display text-[22px] font-semibold tracking-[-0.02em] text-[#0b1f3a]">
              Check your inbox
            </h2>
            <p className="mt-2 text-[13px] leading-6 text-[#3d4a5c]">{result.message}</p>
            {result.verificationUrl ? (
              <div className="mt-4 border border-[#0b1f3a]/12 bg-[#eff1ea] p-3">
                <p className="text-[11.5px] leading-5 text-[#3d4a5c]">
                  Mail delivery is not configured on this deployment, so use the confirmation link below.
                </p>
                <button
                  type="button"
                  onClick={() => window.location.assign(result.verificationUrl)}
                  className="mt-2 inline-flex h-9 items-center gap-2 bg-[#c81e1e] px-4 text-[12px] font-semibold text-white transition hover:bg-[#a81717]"
                >
                  Confirm email now
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <p className="mt-3 text-[12px] leading-5 text-[#556270]">
                Open the link in that email to confirm the address. If it does not arrive, request a
                new one from the <Link to="/verify-email" className="font-semibold text-[#0b1f3a] underline decoration-[#c81e1e] decoration-2 underline-offset-4">confirmation page</Link>.
              </p>
            )}
            <Link
              to="/login"
              state={{ email: form.email.trim() }}
              className="mt-5 inline-flex h-10 items-center gap-2 border border-[#0b1f3a] px-4 text-[12px] font-semibold text-[#0b1f3a] transition hover:bg-[#0b1f3a] hover:text-white"
            >
              Continue to sign in
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </section>
        ) : (
          <form
            onSubmit={submit}
            className="border border-[#0b1f3a]/12 bg-white p-5 shadow-[0_18px_50px_-32px_rgba(11,31,58,0.55)] sm:p-6"
          >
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
                className="mt-4 border border-red-200 bg-red-50 px-3 py-2 text-[12px] leading-5 text-red-700"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 bg-[#c81e1e] px-5 text-[13px] font-semibold text-white transition hover:bg-[#a81717] disabled:cursor-wait disabled:opacity-60"
            >
              {submitting ? 'Creating account…' : 'Create account'}
              {!submitting && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
            </button>

            <p className="mt-4 border-t border-[#0b1f3a]/12 pt-4 text-[12px] text-[#3d4a5c]">
              Already have an account?{' '}
              <Link
                to="/login"
                className="font-semibold text-[#0b1f3a] underline decoration-[#c81e1e] decoration-2 underline-offset-4 hover:text-[#c81e1e]"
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
