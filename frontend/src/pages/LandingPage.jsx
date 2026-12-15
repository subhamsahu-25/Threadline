import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

const RECORD_LINES = [
  ['Decision · owner named', '+12'],
  ['Risk · mitigation attached', '+10'],
  ['Open question flagged', '+8'],
  ['Evidence quote rechecked', '+14'],
  ['Conflict detected', '+16'],
  ['Source visibility gate', '+20'],
  ['Human approval signed', '+18'],
];

const STEPS = [
  {
    number: '01',
    title: 'Ingest',
    body: 'Upload documents or connect a repository. Every source keeps its own visibility, sensitivity and AI policy.',
  },
  {
    number: '02',
    title: 'Reconstruct',
    body: 'Decisions, tasks, risks and open questions are extracted, then every quote is verified against the source text.',
  },
  {
    number: '03',
    title: 'Review',
    body: 'Authors accept, edit or reject each item. Conflicts and missing owners stay visible until a person settles them.',
  },
  {
    number: '04',
    title: 'Hand over',
    body: 'A lead approves, shares an expiring link and the recipient reads a record filtered to what they may access.',
  },
];

const WEIGHTED_ROWS = [
  ['Verbatim quote verified against source', '+18'],
  ['Every citation visible to the reader', '+16'],
  ['Conflict between sources flagged', '+14'],
  ['Decision has a named owner', '+12'],
  ['Open question past its window', '+10'],
  ['Human reviewer accepted the item', '+8'],
  ['Source permission recombined at read time', '+6'],
  ['Share link scoped and expiring', '+4'],
];

const CONTROL_ROWS = [
  [
    'SOURCES',
    'Uploaded text is parsed into searchable chunks. Every cited passage stays linked to its document and its source.',
  ],
  [
    'PERMISSIONS',
    'Visibility is checked at read time, not only at upload. A claim appears only when every citation resolves to a source you may read.',
  ],
  [
    'SESSIONS',
    'Short-lived access tokens, rotating refresh tokens and device-level revocation keep a stolen session short-lived.',
  ],
  [
    'DELIVERY',
    'Handovers are phase-gated. Share links expire and rotate, and exports contain only what the reader is entitled to see.',
  ],
];

export default function LandingPage() {
  const { user } = useAuth();
  const workspaceTo = user ? '/app' : '/login';
  const workspaceLabel = user ? 'Open workspace' : 'Sign in';

  return (
    <div className="landing min-h-screen bg-[#eff1ea] font-sans text-[#0b1f3a]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:shadow-lift"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-t-[5px] border-[#c81e1e] bg-[#eff1ea]/95 backdrop-blur">
        <div className="mx-auto grid h-16 max-w-[1180px] grid-cols-[1fr_auto] items-center gap-4 px-4 sm:px-6 lg:grid-cols-[1fr_auto_1fr]">
          <nav className="hidden items-center gap-7 lg:flex" aria-label="Primary">
            <a
              href="#how-it-works"
              className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#0b1f3a]/70 transition hover:text-[#c81e1e]"
            >
              How it works
            </a>
            <a
              href="#evidence"
              className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#0b1f3a]/70 transition hover:text-[#c81e1e]"
            >
              Evidence
            </a>
          </nav>

          <Link
            to="/"
            className="justify-self-start font-display text-[24px] font-bold leading-none tracking-[-0.04em] text-[#c81e1e] lg:justify-self-center"
            aria-label="Threadline home"
          >
            Threadline
          </Link>

          <div className="flex items-center justify-end gap-5 lg:gap-7">
            <a
              href="#security"
              className="hidden font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#0b1f3a]/70 transition hover:text-[#c81e1e] sm:inline"
            >
              Security
            </a>
            <Link
              to={workspaceTo}
              className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#0b1f3a] underline decoration-[#c81e1e] decoration-2 underline-offset-[6px] transition hover:text-[#c81e1e]"
            >
              {workspaceLabel}
            </Link>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="relative overflow-hidden bg-[#0b1f3a] text-white">
          <div
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(900px_420px_at_80%_0%,rgba(200,30,30,0.18),transparent_60%)]"
            aria-hidden="true"
          />
          <div className="pointer-events-none absolute inset-x-0 top-2 overflow-hidden opacity-25" aria-hidden="true">
            <div className="landing-ticker flex w-max items-center gap-5 whitespace-nowrap font-display text-[64px] font-bold uppercase leading-none tracking-[-0.03em] text-[#e03a3a] sm:text-[78px]">
              {[0, 1].map((group) => (
                <span key={group} className="flex items-center gap-5">
                  <span>Handover</span>
                  <span>•</span>
                  <span>Evidence</span>
                  <span>•</span>
                  <span>Permission</span>
                  <span>•</span>
                  <span>Approval</span>
                  <span>•</span>
                </span>
              ))}
            </div>
          </div>

          <div className="relative mx-auto grid max-w-[1180px] items-center gap-12 px-4 pb-14 pt-24 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:pb-20 lg:pt-24 lg:px-10">
            <div>
              <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.2em] text-[#f08a8a]">
                Evidence-linked handover
              </p>
              <h1 className="mt-4 font-display text-[46px] font-semibold leading-[0.98] tracking-[-0.04em] text-white sm:text-[60px] xl:text-[72px]">
                The work leaves.
                <br />
                The context stays.
              </h1>
              <p className="mt-6 max-w-xl text-[17px] font-semibold leading-7 text-white sm:text-[19px]">
                While people change roles, Threadline writes the evidence.
              </p>
              <p className="mt-2 max-w-xl text-[13.5px] leading-6 text-white/65">
                Turn scattered project activity into a permission-aware handover. Every decision,
                risk and open question stays attached to the exact quote, its source and who is
                allowed to read it.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  to={workspaceTo}
                  className="inline-flex h-12 items-center gap-2 bg-[#c81e1e] px-6 text-[13px] font-semibold text-white transition hover:bg-[#a81717]"
                >
                  {workspaceLabel}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                {user ? (
                  <a
                    href="#how-it-works"
                    className="inline-flex h-12 items-center border border-white/35 px-6 text-[13px] font-semibold text-white/85 transition hover:border-white hover:text-white"
                  >
                    How it works
                  </a>
                ) : (
                  <Link
                    to="/register"
                    className="inline-flex h-12 items-center border border-white/35 px-6 text-[13px] font-semibold text-white/85 transition hover:border-white hover:text-white"
                  >
                    Create account
                  </Link>
                )}
              </div>

              <div className="mt-10 grid max-w-lg grid-cols-3 gap-4 border-t border-white/15 pt-5">
                {[
                  ['100%', 'claims linked to a quote'],
                  ['Read-time', 'permission filtering'],
                  ['Rotating', 'refresh tokens'],
                ].map(([value, label]) => (
                  <div key={label}>
                    <p className="font-display text-[18px] font-semibold leading-5 text-white">{value}</p>
                    <p className="mt-1 text-[10.5px] leading-4 text-white/50">{label}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="relative mx-auto w-full max-w-[400px] lg:mx-0 lg:ml-auto">
              <div className="rotate-[0.4deg] border border-black/10 bg-[#f7f5ef] p-4 text-[#0b1f3a] shadow-[0_30px_70px_-30px_rgba(0,0,0,0.75)] sm:p-5">
                <div className="flex items-baseline justify-between gap-3 border-b border-[#0b1f3a]/20 pb-3">
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]">
                    Handover record
                  </p>
                  <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#0b1f3a]/55">
                    Atlas · v3
                  </p>
                </div>

                <ul className="py-2">
                  {RECORD_LINES.map(([label, weight]) => (
                    <li
                      key={label}
                      className="flex items-center justify-between gap-3 border-b border-dotted border-[#0b1f3a]/25 py-[7px] font-mono text-[10.5px] leading-4"
                    >
                      <span>{label}</span>
                      <span className="shrink-0 font-semibold text-[#c81e1e]">{weight}</span>
                    </li>
                  ))}
                </ul>

                <div className="border-t-2 border-[#0b1f3a] pt-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]">
                      Readiness score
                    </p>
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#c81e1e]">
                      Approved
                    </p>
                  </div>
                  <div className="mt-1 flex items-end gap-2">
                    <span className="font-display text-[58px] font-bold leading-none tracking-[-0.04em]">
                      94
                    </span>
                    <span className="pb-1 font-mono text-[11px] text-[#0b1f3a]/55">/ 100</span>
                  </div>
                  <div className="mt-2 grid grid-cols-20 gap-[2px]" aria-hidden="true">
                    {Array.from({ length: 20 }).map((_, index) => (
                      <span
                        key={index}
                        className={`h-3 ${index < 19 ? 'bg-[#c81e1e]' : 'bg-[#0b1f3a]/12'}`}
                      />
                    ))}
                  </div>
                  <div className="mt-1 flex justify-between font-mono text-[9px] text-[#0b1f3a]/50">
                    <span>0</span>
                    <span>50</span>
                    <span>100</span>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-3 bg-[#c81e1e] p-3.5 text-white">
                  <div>
                    <p className="font-mono text-[9px] font-semibold uppercase tracking-[0.18em] text-white/75">
                      Say this now
                    </p>
                    <p className="mt-1 font-display text-[16px] font-semibold leading-5">
                      Every claim links back to the exact quote.
                    </p>
                  </div>
                  <span className="shrink-0 -rotate-6 border-2 border-white/80 px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-[0.14em]">
                    Verified
                  </span>
                </div>

                <div className="mt-4 flex items-end justify-between gap-4">
                  <div>
                    <div className="landing-barcode h-9 w-44" aria-hidden="true" />
                    <p className="mt-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-[#0b1f3a]/55">
                      TL · 2026 · ATLAS · 04
                    </p>
                  </div>
                  <p className="text-right font-mono text-[9px] uppercase leading-4 tracking-[0.12em] text-[#0b1f3a]/45">
                    Filtered for
                    <br />
                    the named reader
                  </p>
                </div>
              </div>
              <p className="mt-3 text-center font-mono text-[9.5px] uppercase tracking-[0.14em] text-white/40 lg:text-right">
                A handover record as the recipient sees it
              </p>
            </div>
          </div>
        </section>

        <section id="how-it-works" className="border-t border-[#0b1f3a]/12 bg-[#eff1ea]">
          <div className="mx-auto max-w-[1180px] px-4 py-16 sm:px-6 lg:px-10 lg:py-20">
            <h2 className="max-w-3xl font-display text-[34px] font-semibold leading-[1.02] tracking-[-0.035em] sm:text-[46px]">
              From scattered work to a signed handover.
            </h2>
            <div className="mt-10 grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((step) => (
                <div key={step.number} className="border-t-2 border-[#0b1f3a] pt-4">
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#c81e1e]">
                    {step.number}
                  </p>
                  <h3 className="mt-2 font-display text-[16px] font-semibold leading-5">{step.title}</h3>
                  <p className="mt-2 text-[12.5px] leading-5 text-[#3d4a5c]">{step.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="evidence" className="border-t border-[#0b1f3a]/12 bg-[#f4f1e8]">
          <div className="mx-auto max-w-[1180px] px-4 py-16 sm:px-6 lg:px-10 lg:py-20">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <h2 className="font-display text-[34px] font-semibold leading-[1.02] tracking-[-0.035em] sm:text-[46px]">
                Every claim carries weight.
              </h2>
              <p className="text-[15px] font-semibold leading-6 text-[#0b1f3a] sm:text-[17px]">
                Nothing is shown without a source you can read.
              </p>
            </div>

            <ul className="mt-9 grid gap-x-10 lg:grid-cols-2">
              {WEIGHTED_ROWS.map(([label, weight]) => (
                <li
                  key={label}
                  className="flex items-center justify-between gap-4 border-b border-[#0b1f3a]/20 py-3.5"
                >
                  <span className="text-[12.5px] font-medium leading-5 text-[#0b1f3a]">{label}</span>
                  <span className="shrink-0 font-mono text-[11.5px] font-semibold text-[#c81e1e]">
                    {weight}
                  </span>
                </li>
              ))}
            </ul>

            <p className="mt-10 text-center font-display text-[14px] font-bold uppercase tracking-[0.16em] text-[#c81e1e] sm:text-[18px]">
              An unsupported claim is never confirmed.
            </p>
          </div>
        </section>

        <section id="security" className="border-t border-[#0b1f3a]/12 bg-[#eff1ea]">
          <div className="mx-auto grid max-w-[1180px] gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16 lg:px-10 lg:py-20">
            <h2 className="font-display text-[34px] font-semibold leading-[1.04] tracking-[-0.035em] sm:text-[44px]">
              Your work.
              <br />
              Your data.
              <br />
              Your control.
            </h2>
            <div className="border-t-2 border-[#0b1f3a]">
              {CONTROL_ROWS.map(([label, body]) => (
                <div
                  key={label}
                  className="grid gap-2 border-b border-[#0b1f3a]/20 py-4 sm:grid-cols-[132px_1fr] sm:gap-5"
                >
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#0b1f3a]">
                    {label}
                  </p>
                  <p className="text-[12.5px] leading-5 text-[#3d4a5c]">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-[#c81e1e] text-white">
          <div className="mx-auto flex max-w-[1180px] flex-col justify-between gap-8 px-4 py-12 sm:px-6 lg:flex-row lg:items-center lg:px-10 lg:py-14">
            <div>
              <h2 className="max-w-2xl font-display text-[28px] font-semibold leading-[1.08] tracking-[-0.025em] text-white sm:text-[38px]">
                A handover without evidence is just a rumour.
              </h2>
              <p className="mt-3 max-w-2xl text-[13px] leading-6 text-white/85">
                Threadline keeps every decision, risk and open question attached to the source it
                came from, and to the people allowed to read it.
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-start gap-3 lg:items-end">
              <Link
                to={workspaceTo}
                className="inline-flex h-11 items-center gap-2 border-2 border-white bg-white px-5 text-[12.5px] font-semibold text-[#0b1f3a] transition hover:bg-transparent hover:text-white"
              >
                {workspaceLabel}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <p className="font-display text-[14px] font-bold uppercase tracking-[0.04em] text-white sm:text-[16px]">
                Every claim. One source. One signed record.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#0b1f3a]/12 bg-[#eff1ea]">
        <div className="mx-auto max-w-[1180px] px-4 pt-12 sm:px-6 lg:px-10 lg:pt-16">
          <div className="flex flex-col justify-between gap-6 pb-10 lg:flex-row lg:items-center">
            <h2 className="max-w-3xl font-display text-[27px] font-semibold leading-[1.08] tracking-[-0.03em] sm:text-[38px]">
              When the project changes hands, let Threadline keep the thread.
            </h2>
            <div className="flex shrink-0 flex-wrap gap-3">
              <Link
                to={workspaceTo}
                className="inline-flex h-11 items-center gap-2 bg-[#0b1f3a] px-5 text-[12.5px] font-semibold text-white transition hover:bg-[#163257]"
              >
                {workspaceLabel}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              {!user && (
                <Link
                  to="/register"
                  className="inline-flex h-11 items-center border border-[#0b1f3a] px-5 text-[12.5px] font-semibold text-[#0b1f3a] transition hover:bg-[#0b1f3a] hover:text-white"
                >
                  Create account
                </Link>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#0b1f3a]/12 py-5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-[#556270]">
            <span>Threadline · Evidence-linked handover</span>
            <div className="flex flex-wrap items-center gap-5">
              <a href="#how-it-works" className="transition hover:text-[#0b1f3a]">
                How it works
              </a>
              <a href="#evidence" className="transition hover:text-[#0b1f3a]">
                Evidence
              </a>
              <a href="#security" className="transition hover:text-[#0b1f3a]">
                Security
              </a>
              <Link to="/login" className="transition hover:text-[#0b1f3a]">
                Sign in
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
