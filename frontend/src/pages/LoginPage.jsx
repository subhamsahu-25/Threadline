import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, FileCheck2, LockKeyhole, ShieldCheck } from 'lucide-react';
import { BrandMark } from '../components/AppShell.jsx';
import { ColdStartNotice } from '../components/ColdStartNotice.jsx';
import { Field, Input } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { api, errorMessage } from '../lib/api.js';
import { wakeNoticeEnabled } from '../lib/wake.js';

const COLD_START_KEY = 'threadline.cold-start-notice';

function shouldShowColdStart() {
  if (!wakeNoticeEnabled()) return false;
  try {
    return sessionStorage.getItem(COLD_START_KEY) !== 'dismissed';
  } catch {
    return true;
  }
}

function safeDestination(from) {
  if (
    typeof from === 'string' &&
    from.startsWith('/') &&
    !from.startsWith('//') &&
    from !== '/login' &&
    from !== '/register'
  ) {
    return from;
  }
  return '/app';
}

function BrandPanel() {
  return (
    <aside className="relative hidden flex-col justify-between overflow-hidden bg-brand-950 p-12 text-surface lg:flex lg:w-[52%]">
      <div className="relative">
        <Link to="/" className="inline-flex items-center gap-3 text-surface" aria-label="Threadline home">
          <BrandMark className="h-10 w-10 border border-brand-700 text-brand-100" />
          <div>
            <p className="font-display text-[18px] font-semibold leading-5">Threadline</p>
            <p className="mt-0.5 font-mono text-[8.5px] font-medium uppercase tracking-[0.14em] text-brand-300">
              Evidence-linked handover
            </p>
          </div>
        </Link>

        <p className="mt-16 max-w-xl font-display text-[46px] font-semibold leading-[1.04] tracking-[-0.03em] text-surface">
          Pick up the thread without losing the proof.
        </p>
        <p className="mt-5 max-w-[52ch] text-[14.5px] leading-7 text-brand-200">
          Sign in to review sources, approve items and hand over a record where every claim still
          points back to the exact quote it came from.
        </p>

        <ul className="mt-10 max-w-xl border-t border-brand-800">
          {[
            {
              n: '01',
              icon: FileCheck2,
              title: 'Traceable to the exact quote',
              body: 'Each item links to a verbatim passage, its document and its source.',
            },
            {
              n: '02',
              icon: LockKeyhole,
              title: 'Permissions hold at read time',
              body: 'A claim appears only when every citation resolves to a source the reader may access.',
            },
            {
              n: '03',
              icon: ShieldCheck,
              title: 'A human signs the handover',
              body: 'Reviewers accept, edit or reject items before a lead approves and shares anything.',
            },
          ].map((item) => (
            <li key={item.title} className="flex gap-4 border-b border-brand-800 py-4">
              <span className="pt-0.5 font-mono text-[9px] text-brand-300">{item.n}</span>
              <item.icon className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" aria-hidden="true" />
              <div>
                <p className="font-display text-[16px] font-semibold text-surface">{item.title}</p>
                <p className="mt-1 max-w-md text-[12.5px] leading-5 text-brand-300">{item.body}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="relative mt-10 flex items-center justify-between border-t border-brand-800 pt-4 font-mono text-[9px] uppercase tracking-[0.12em] text-brand-400">
        <span>Access is scoped to your workspace</span>
        <span>No claim without evidence</span>
      </div>
    </aside>
  );
}

export default function LoginPage() {
  const { user, login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.email || '');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [health, setHealth] = useState(null);
  const [coldStartOpen, setColdStartOpen] = useState(shouldShowColdStart);

  const dismissColdStart = useCallback(() => {
    setColdStartOpen(false);
    try {
      sessionStorage.setItem(COLD_START_KEY, 'dismissed');
    } catch {
      /* storage can be unavailable in private mode */
    }
  }, []);

  const destination = safeDestination(location.state?.from);

  useEffect(() => {
    let active = true;
    let timer;
    const check = async () => {
      try {
        const data = await api.get('/api/health');
        if (!active) return;
        setHealth(data);
        if (data.status !== 'ok') timer = setTimeout(check, 5000);
      } catch {
        if (!active) return;
        setHealth({ status: 'offline' });
        timer = setTimeout(check, 5000);
      }
    };
    check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);

  if (user) return <Navigate to={destination} replace />;

  const submit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const signedIn = await login(email.trim(), password);
      toast.success(`Signed in as ${signedIn.name}`);
      navigate(destination, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas">
      <BrandPanel />

      <main className="flex min-h-screen w-full flex-col lg:w-[48%]">
        <div className="flex items-center justify-between border-b border-line-strong bg-surface px-5 py-4 lg:hidden">
          <Link to="/" className="flex items-center gap-2.5">
            <BrandMark className="h-8 w-8" />
            <div>
              <p className="font-display text-[15px] font-semibold leading-4">Threadline</p>
              <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-ink-muted">
                Evidence-linked handover
              </p>
            </div>
          </Link>
          <Link
            to="/register"
            className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-brand-700 hover:text-brand-900"
          >
            Create account
          </Link>
        </div>

        <div className="flex flex-1 items-start justify-center px-4 py-8 sm:px-8 lg:items-center lg:py-10">
          <div className="w-full max-w-[440px]">
            <div className="mb-6">
              <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-brand-700">
                Account access
              </p>
              <h1 className="mt-2 font-display text-[36px] font-semibold leading-[1.06] tracking-[-0.03em] text-ink">
                Sign in
              </h1>
              <p className="mt-2 max-w-[46ch] text-[13px] leading-6 text-ink-soft">
                Use the email and password for your Threadline account.
              </p>
            </div>

            <form
              onSubmit={submit}
              className="border border-brand-900 border-t-4 border-t-brand-900 bg-surface p-5 sm:p-6"
            >
              <div className="mb-4 flex items-center justify-between border-b border-dashed border-line-strong pb-3">
                <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-ink-muted">
                  Access slip
                </span>
                <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-brand-700">
                  Token pair · rotating
                </span>
              </div>
              <div className="space-y-4">
                <Field label="Email address" htmlFor="login-email" required>
                  <Input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@company.com"
                  />
                </Field>
                <Field label="Password" htmlFor="login-password" required>
                  <Input
                    id="login-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Your password"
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
                {submitting ? 'Signing in…' : 'Sign in'}
                {!submitting && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
              </button>
            </form>

            <div className="mt-5 flex flex-col gap-2 border-t border-dashed border-line-strong pt-4 text-[12px] text-ink-soft">
              <p>
                New to Threadline?{' '}
                <Link
                  to="/register"
                  className="font-semibold text-brand-800 underline decoration-brand-300 decoration-2 underline-offset-4 hover:text-brand-600"
                >
                  Create an account
                </Link>
              </p>
              <p>
                Need to confirm your email?{' '}
                <Link
                  to="/verify-email"
                  className="font-semibold text-brand-800 underline decoration-brand-300 decoration-2 underline-offset-4 hover:text-brand-600"
                >
                  Resend the link
                </Link>
              </p>
            </div>

            <div className="mt-5 flex items-center justify-between gap-3 font-mono text-[9.5px] text-ink-muted">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 ${
                    health?.status === 'ok'
                      ? 'bg-confirmed'
                      : health?.status === 'offline'
                        ? 'bg-critical'
                        : 'bg-inferred'
                  }`}
                />
                {health?.status === 'ok'
                  ? `API online · ${health.extraction?.enabled ? 'Gemini extraction' : 'deterministic extraction'}`
                  : health?.status === 'offline'
                    ? 'API unreachable'
                    : 'Checking API…'}
              </span>
              <Link to="/" className="uppercase tracking-[0.12em] hover:text-brand-900">
                Back to home
              </Link>
            </div>
          </div>
        </div>
      </main>

      {coldStartOpen && (
        <ColdStartNotice
          health={health}
          onDismiss={dismissColdStart}
          eyebrow="Before you sign in"
          footnote="This notice appears once per browser session."
        />
      )}
    </div>
  );
}
