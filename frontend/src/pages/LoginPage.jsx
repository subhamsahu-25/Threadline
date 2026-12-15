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
    <aside className="relative hidden overflow-hidden bg-[#0b1f3a] lg:flex lg:w-[54%] lg:flex-col lg:justify-between lg:p-12">
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.12]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,.14) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.14) 1px, transparent 1px)',
          backgroundSize: '56px 56px',
          maskImage: 'radial-gradient(ellipse at 30% 20%, black, transparent 75%)',
        }}
        aria-hidden="true"
      />
      <p
        className="pointer-events-none absolute -right-10 top-10 select-none font-display text-[88px] font-bold leading-none tracking-[-0.04em] text-[#c81e1e]/20"
        aria-hidden="true"
      >
        THREADLINE
      </p>

      <div className="relative">
        <Link to="/" className="inline-flex items-center gap-3 text-white" aria-label="Threadline home">
          <BrandMark className="h-10 w-10 bg-white/10 ring-1 ring-white/20" />
          <div>
            <p className="font-display text-[18px] font-semibold leading-5">Threadline</p>
            <p className="text-[10.5px] font-medium uppercase tracking-[0.18em] text-white/55">
              Evidence-linked handover
            </p>
          </div>
        </Link>

        <p className="mt-16 max-w-xl font-display text-[44px] font-semibold leading-[1.06] tracking-[-0.03em] text-white">
          Pick up the thread.
        </p>
        <p className="mt-4 max-w-lg text-[14.5px] leading-7 text-white/70">
          Sign in to review sources, approve items and hand over a record where every claim still
          points back to the exact quote it came from.
        </p>

        <ul className="mt-9 space-y-4">
          {[
            {
              icon: FileCheck2,
              title: 'Traceable to the exact quote',
              body: 'Each item links to a verbatim passage, its document and its source.',
            },
            {
              icon: LockKeyhole,
              title: 'Permissions hold at read time',
              body: 'A claim appears only when every citation resolves to a source the reader may access.',
            },
            {
              icon: ShieldCheck,
              title: 'A human signs the handover',
              body: 'Reviewers accept, edit or reject items before a lead approves and shares anything.',
            },
          ].map((item) => (
            <li key={item.title} className="flex gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white/80 ring-1 ring-white/10">
                <item.icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <p className="text-[13px] font-semibold text-white">{item.title}</p>
                <p className="mt-0.5 max-w-md text-[12px] leading-5 text-white/55">{item.body}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="relative mt-10 flex items-center justify-between border-t border-white/15 pt-4 font-mono text-[10px] uppercase tracking-[0.12em] text-white/45">
        <span>Access is scoped to your workspace</span>
        <span>Every claim. One source.</span>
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
    <div className="flex min-h-screen bg-[#eff1ea]">
      <BrandPanel />

      <main className="flex min-h-screen w-full flex-col lg:w-[46%]">
        <div className="flex items-center justify-between border-b border-[#0b1f3a]/10 bg-[#0b1f3a] px-5 py-4 text-white lg:hidden">
          <Link to="/" className="flex items-center gap-2.5">
            <BrandMark className="h-8 w-8 bg-white/10 ring-1 ring-white/15" />
            <div>
              <p className="font-display text-[15px] font-semibold leading-4">Threadline</p>
              <p className="text-[9px] uppercase tracking-[0.16em] text-white/55">
                Evidence-linked handover
              </p>
            </div>
          </Link>
          <Link
            to="/register"
            className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-white/75 hover:text-white"
          >
            Create account
          </Link>
        </div>

        <div className="flex flex-1 items-start justify-center px-4 py-8 sm:px-8 lg:items-center lg:py-10">
          <div className="w-full max-w-[440px]">
            <div className="mb-6">
              <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[#c81e1e]">
                Account access
              </p>
              <h1 className="mt-2 font-display text-[34px] font-semibold leading-[1.08] tracking-[-0.03em] text-[#0b1f3a]">
                Sign in
              </h1>
              <p className="mt-2 text-[13px] leading-6 text-[#3d4a5c]">
                Use the email and password for your Threadline account.
              </p>
            </div>

            <form
              onSubmit={submit}
              className="border border-[#0b1f3a]/12 bg-white p-5 shadow-[0_18px_50px_-32px_rgba(11,31,58,0.55)] sm:p-6"
            >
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
                {submitting ? 'Signing in…' : 'Sign in'}
                {!submitting && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
              </button>
            </form>

            <div className="mt-5 flex flex-col gap-2 border-t border-[#0b1f3a]/12 pt-4 text-[12px] text-[#3d4a5c]">
              <p>
                New to Threadline?{' '}
                <Link to="/register" className="font-semibold text-[#0b1f3a] underline decoration-[#c81e1e] decoration-2 underline-offset-4 hover:text-[#c81e1e]">
                  Create an account
                </Link>
              </p>
              <p>
                Need to confirm your email?{' '}
                <Link to="/verify-email" className="font-semibold text-[#0b1f3a] underline decoration-[#c81e1e] decoration-2 underline-offset-4 hover:text-[#c81e1e]">
                  Resend the link
                </Link>
              </p>
            </div>

            <div className="mt-5 flex items-center justify-between gap-3 font-mono text-[10px] text-[#556270]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    health?.status === 'ok'
                      ? 'bg-emerald-500'
                      : health?.status === 'offline'
                        ? 'bg-red-500'
                        : 'bg-amber-400'
                  }`}
                />
                {health?.status === 'ok'
                  ? `API online · ${health.extraction?.enabled ? 'Gemini extraction' : 'deterministic extraction'}`
                  : health?.status === 'offline'
                    ? 'API unreachable'
                    : 'Checking API…'}
              </span>
              <Link to="/" className="uppercase tracking-[0.12em] hover:text-[#0b1f3a]">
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
