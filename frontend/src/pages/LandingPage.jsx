import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Lock, Quote, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import './landing.css';

const SPECIMEN_ENTRIES = [
  {
    id: 'CLM-014',
    kind: 'Evidence',
    title: 'Burst traffic queues instead of dropping',
    state: 'Confirmed',
    quote: 'Bursts above 120 rps are queued, not dropped; alerts fire at 90% capacity.',
    source: 'docs/adr-007-rate-limits.md · lines 18–22',
    stamp: 'Quote verified · source readable',
    note: 'Visible to every member of Atlas.',
  },
  {
    id: 'CLM-011',
    kind: 'Decision',
    title: 'Refresh tokens rotate on every use',
    state: 'Confirmed',
    quote: 'A replayed refresh token revokes the whole session family immediately.',
    source: 'backend/src/services/auth.js · rotateRefreshToken',
    stamp: 'Quote verified · source readable',
    note: 'Pinned by the security reviewer on 18 Mar.',
  },
  {
    id: 'CLM-009',
    kind: 'Risk',
    title: 'Staging mailer still points at the old sandbox',
    state: 'Needs review',
    quote: 'Sandbox credentials expire on the 1st; staging invites will fail after that.',
    source: '#release-war-room · 14 Mar, 09:42',
    stamp: 'Quote verified · owner not confirmed',
    note: 'Open question assigned to the platform on-call.',
  },
  {
    id: 'CLM-004',
    kind: 'Restriction',
    title: 'Vendor renewal terms and exit clauses',
    state: 'Withheld',
    quote: null,
    source: 'Legal folder · reader: workspace owner only',
    stamp: null,
    note: 'The claim stays in the ledger, but its quote never reaches a reader who cannot open the source.',
  },
];

const SPECIMEN_ROLES = [
  {
    name: 'Ananya',
    role: 'Maintainer',
    note: 'Wrote the ADRs and holds access to the engineering repository.',
    access: [
      { id: 'CLM-014', title: 'Burst traffic queues instead of dropping', source: 'docs/adr-007-rate-limits.md', visible: true },
      { id: 'CLM-011', title: 'Refresh tokens rotate on every use', source: 'backend/src/services/auth.js', visible: true },
      { id: 'CLM-009', title: 'Staging mailer still points at the old sandbox', source: '#release-war-room', visible: true },
      { id: 'CLM-004', title: 'Vendor renewal terms and exit clauses', source: 'Legal folder', visible: false },
    ],
  },
  {
    name: 'Rohan',
    role: 'Reviewer',
    note: 'Invited to check the release handover against the sources he can read.',
    access: [
      { id: 'CLM-014', title: 'Burst traffic queues instead of dropping', source: 'docs/adr-007-rate-limits.md', visible: true },
      { id: 'CLM-011', title: 'Refresh tokens rotate on every use', source: 'backend/src/services/auth.js', visible: true },
      { id: 'CLM-009', title: 'Staging mailer still points at the old sandbox', source: '#release-war-room', visible: false },
      { id: 'CLM-004', title: 'Vendor renewal terms and exit clauses', source: 'Legal folder', visible: false },
    ],
  },
  {
    name: 'Subham',
    role: 'Reader',
    note: 'Joins the team next week. Only public project documents are open to them.',
    access: [
      { id: 'CLM-014', title: 'Burst traffic queues instead of dropping', source: 'docs/adr-007-rate-limits.md', visible: true },
      { id: 'CLM-011', title: 'Refresh tokens rotate on every use', source: 'backend/src/services/auth.js', visible: false },
      { id: 'CLM-009', title: 'Staging mailer still points at the old sandbox', source: '#release-war-room', visible: false },
      { id: 'CLM-004', title: 'Vendor renewal terms and exit clauses', source: 'Legal folder', visible: false },
    ],
  },
];

const STEPS = [
  {
    n: '01',
    title: 'Connect the places work already lives',
    body: 'Point a project at its Git repository, documents, chat rooms and ticket exports. Threadline reads a snapshot at a time, keeps the original coordinates, and never edits the source.',
    detail: 'Sources · read only',
  },
  {
    n: '02',
    title: 'Review claims before anyone relies on them',
    body: 'Every extracted claim carries the exact span that supports it. Reviewers confirm, edit, reject or ask a follow-up question; the decision and its author stay on the record.',
    detail: 'Claims · human review',
  },
  {
    n: '03',
    title: 'Assemble a handover with the proof attached',
    body: 'Group confirmed claims into a handover for a role, a team or a person. Each entry keeps its quote, its source and a verification stamp that can be rechecked later.',
    detail: 'Handovers · evidence linked',
  },
  {
    n: '04',
    title: 'Deliver inside each reader’s permissions',
    body: 'The same handover renders differently for each reader. Quotes from sources they cannot open are withheld rather than paraphrased, so nothing leaks through a summary.',
    detail: 'Readers · permission aware',
  },
];

function BrandMark() {
  return (
    <span className="tl-mark inline-flex items-center justify-center" aria-hidden="true">
      <svg viewBox="0 0 32 32" className="h-[18px] w-[18px]" fill="none">
        <path
          d="M8 9h7a4.5 4.5 0 1 1 0 9h-4a4.5 4.5 0 1 0 0 9h13"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="square"
        />
      </svg>
    </span>
  );
}

export default function LandingPage() {
  const { user } = useAuth();
  const [settled, setSettled] = useState(false);
  const [activeEntry, setActiveEntry] = useState(SPECIMEN_ENTRIES[0].id);
  const [activeRole, setActiveRole] = useState(SPECIMEN_ROLES[0].name);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const entry = SPECIMEN_ENTRIES.find((item) => item.id === activeEntry) || SPECIMEN_ENTRIES[0];
  const role = SPECIMEN_ROLES.find((item) => item.name === activeRole) || SPECIMEN_ROLES[0];
  const primaryHref = user ? '/app' : '/register';
  const primaryLabel = user ? 'Open your workspace' : 'Create an account';

  return (
    <div className={`tl-page ${settled ? 'is-settled' : ''}`}>
      <header className="tl-header">
        <div className="tl-wrap tl-header-inner">
          <Link to="/" className="tl-brand">
            <BrandMark />
            <span className="tl-brand-text">
              <span className="tl-brand-name">Threadline</span>
              <span className="tl-brand-sub">Evidence-linked handovers</span>
            </span>
          </Link>

          <nav className="tl-nav" aria-label="Landing sections">
            <a href="#method">How it works</a>
            <a href="#permissions">Permissions</a>
            <a href="#proof">The record</a>
          </nav>

          <div className="tl-header-actions">
            {user ? (
              <>
                <span className="tl-mono tl-muted hidden sm:inline">{user.email}</span>
                <Link to="/app" className="tl-btn tl-btn-solid">
                  Open workspace
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </>
            ) : (
              <>
                <Link to="/login" className="tl-signin">
                  Sign in
                </Link>
                <Link to="/register" className="tl-btn tl-btn-solid">
                  Get started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="tl-hero">
          <div className="tl-wrap tl-hero-grid">
            <div className="tl-hero-copy" data-enter>
              <h1>Hand over the work with its receipts still attached.</h1>
              <p className="tl-lede">
                Threadline turns project activity into permission-aware handovers. Each claim keeps
                the quote that supports it, the source it came from, and the reader allowed to see
                it — so the next person inherits evidence, not hearsay.
              </p>
              <div className="tl-hero-actions">
                <Link to={primaryHref} className="tl-btn tl-btn-solid tl-btn-lg">
                  {primaryLabel}
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
                <a href="#method" className="tl-btn tl-btn-line tl-btn-lg">
                  See the custody chain
                </a>
              </div>
              <ul className="tl-hero-facts">
                <li>
                  <span className="tl-mono">01</span> Access and refresh tokens rotate on every use
                </li>
                <li>
                  <span className="tl-mono">02</span> Claims stay linked to their exact quote
                </li>
                <li>
                  <span className="tl-mono">03</span> Withheld sources stay withheld
                </li>
              </ul>
            </div>

            <div className="tl-slip" aria-label="Specimen custody slip">
              <div className="tl-slip-head">
                <div>
                  <p className="tl-slip-label">Custody slip</p>
                  <p className="tl-slip-no">HS-0241</p>
                </div>
                <span className="tl-stamp tl-stamp-green">
                  <ShieldCheck size={11} aria-hidden="true" />
                  Sealed handover
                </span>
              </div>

              <dl className="tl-slip-meta">
                <div>
                  <dt>Project</dt>
                  <dd>Atlas</dd>
                </div>
                <div>
                  <dt>Prepared for</dt>
                  <dd>Incoming maintainer</dd>
                </div>
                <div>
                  <dt>Window</dt>
                  <dd>14–21 Mar</dd>
                </div>
                <div>
                  <dt>Scope</dt>
                  <dd>Release 2.4</dd>
                </div>
              </dl>

              <div className="tl-slip-block">
                <div className="tl-slip-blockhead">
                  <span>Ref</span>
                  <span>Claim</span>
                  <span>State</span>
                </div>
                <div className="tl-slip-entries">
                  {SPECIMEN_ENTRIES.map((item) => {
                    const active = item.id === entry.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={active}
                        className={`tl-slip-entry ${active ? 'is-active' : ''}`}
                        onClick={() => setActiveEntry(item.id)}
                      >
                        <span className="tl-entry-id">{item.id}</span>
                        <span className="tl-entry-title">
                          <span>{item.title}</span>
                          <span className="tl-entry-kind">{item.kind}</span>
                        </span>
                        <span className="tl-entry-state">{item.state}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="tl-slip-withheld">
                  <Lock size={11} aria-hidden="true" />
                  1 entry withheld for readers outside the legal folder
                </p>
              </div>

              <div className="tl-slip-evidence">
                <div className="tl-slip-evidence-head">
                  <span className="tl-slip-label">Evidence · {entry.id}</span>
                  {entry.quote ? (
                    <span className="tl-source-stamp">
                      <Check size={11} aria-hidden="true" />
                      Verified
                    </span>
                  ) : (
                    <span className="tl-source-stamp">Withheld</span>
                  )}
                </div>
                {entry.quote ? (
                  <blockquote className="tl-quote">
                    <Quote size={13} aria-hidden="true" />
                    <span>{entry.quote}</span>
                  </blockquote>
                ) : (
                  <p className="tl-slip-note">
                    This reader cannot open the source, so no quote is shown.
                  </p>
                )}
                <div className="tl-slip-source">
                  <span className="tl-mono tl-muted">{entry.source}</span>
                  {entry.stamp && <span className="tl-source-stamp">{entry.stamp}</span>}
                </div>
                <p className="tl-slip-note">{entry.note}</p>
              </div>

              <div className="tl-slip-foot">
                <span>Threadline · specimen slip</span>
                <span>Select a line to inspect its quote</span>
              </div>
            </div>
          </div>
        </section>

        <section className="tl-section" id="method">
          <div className="tl-wrap">
            <div className="tl-section-head">
              <h2>A claim is only as good as the line you can point to.</h2>
              <p>
                Threadline is built around four moves. Nothing is summarised away, and nothing is
                shared past the boundary of the source it came from.
              </p>
            </div>

            <ol className="tl-steps">
              {STEPS.map((step) => (
                <li key={step.n} className="tl-step" data-enter>
                  <span className="tl-step-n">{step.n}</span>
                  <div className="tl-step-main">
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                  </div>
                  <span className="tl-step-detail tl-mono">{step.detail}</span>
                </li>
              ))}
            </ol>

            <div className="tl-flow" aria-label="Handover states">
              {['Draft', 'Quotes checked', 'In review', 'Sealed', 'Delivered'].map((state, index) => (
                <div key={state} className="tl-flow-state">
                  <span className="tl-flow-index tl-mono">{String(index + 1).padStart(2, '0')}</span>
                  {state}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="tl-section tl-permissions" id="permissions">
          <div className="tl-wrap tl-perm-grid">
            <div className="tl-perm-copy">
              <h2>One handover. Different sightlines.</h2>
              <p>
                Pick a reader to see how the same release handover renders for them. Threadline
                checks source access before it renders a quote, a file name or a snippet.
              </p>

              <div className="tl-role-picker" role="tablist" aria-label="Choose a reader">
                {SPECIMEN_ROLES.map((item) => {
                  const active = item.name === role.name;
                  return (
                    <button
                      key={item.name}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`tl-role-btn ${active ? 'is-active' : ''}`}
                      onClick={() => setActiveRole(item.name)}
                    >
                      <span className="tl-role-name">{item.name}</span>
                      <span className="tl-role-label">{item.role}</span>
                    </button>
                  );
                })}
              </div>
              <p className="tl-perm-note">{role.note}</p>
            </div>

            <div className="tl-perm-sheet" role="tabpanel" aria-label={`${role.name} view`}>
              <div className="tl-perm-sheet-head">
                <span className="tl-slip-label">Reader view · {role.name}</span>
                <span className="tl-mono tl-muted">
                  {role.access.filter((item) => item.visible).length} of {role.access.length} sources open
                </span>
              </div>
              <ul className="tl-perm-list">
                {role.access.map((item) => (
                  <li key={item.id} className={`tl-perm-row ${item.visible ? '' : 'is-withheld'}`}>
                    <span className="tl-perm-id tl-mono">{item.id}</span>
                    <span className="tl-perm-title">
                      {item.title}
                      <span className="tl-perm-source tl-mono">{item.source}</span>
                    </span>
                    <span className="tl-perm-state">
                      {item.visible ? (
                        <>
                          <Check size={11} aria-hidden="true" />
                          Readable
                        </>
                      ) : (
                        <>
                          <Lock size={11} aria-hidden="true" />
                          Withheld
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="tl-perm-sheet-foot">
                <Lock size={12} aria-hidden="true" />
                Withheld entries stay listed so the reader knows something exists, without seeing
                what it says.
              </div>
            </div>
          </div>
        </section>

        <section className="tl-section" id="proof">
          <div className="tl-wrap">
            <div className="tl-section-head">
              <h2>The record answers for itself.</h2>
              <p>
                Quotes are rechecked against their source, not trusted once and forgotten. When a
                source changes or a reader loses access, the handover says so.
              </p>
            </div>

            <div className="tl-proof-grid">
              <figure className="tl-proof-sheet">
                <div className="tl-proof-head">
                  <span className="tl-slip-label">Quote · release/2.4 handover</span>
                  <span className="tl-stamp tl-stamp-green">
                    <ShieldCheck size={11} aria-hidden="true" />
                    Rechecked 2 min ago
                  </span>
                </div>
                <blockquote className="tl-proof-quote">
                  “<span className="tl-proof-mark">Bursts above 120 rps are queued, not dropped;</span>{' '}
                  alerts fire at 90% capacity.”
                </blockquote>
                <figcaption className="tl-proof-caption">
                  <span>docs/adr-007-rate-limits.md · lines 18–22</span>
                  <span>Confirmed by Ananya · 18 Mar</span>
                </figcaption>
              </figure>

              <dl className="tl-proof-notes">
                <div>
                  <dt>Every quote has coordinates</dt>
                  <dd>
                    File, section or message link, with line range where the source allows it.
                    Readers can open the original instead of taking the claim on faith.
                  </dd>
                </div>
                <div>
                  <dt>Every state has a reason</dt>
                  <dd>
                    Confirmed, inferred, needs review and withheld are distinct states, each tied to
                    who decided and when.
                  </dd>
                </div>
                <div>
                  <dt>Every handover is audited</dt>
                  <dd>
                    Creating, editing, sealing and sharing a handover leaves an entry in the project
                    audit log.
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        <section className="tl-close">
          <div className="tl-wrap tl-close-inner">
            <div>
              <h2>Start the handover your successor can actually verify.</h2>
              <p>
                Create an account, open a project and connect your first source. Access stays on
                your machine’s workspace until you invite someone.
              </p>
            </div>
            <div className="tl-close-actions">
              <Link to={primaryHref} className="tl-btn tl-btn-paper tl-btn-lg">
                {primaryLabel}
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              {user ? (
                <Link to="/app" className="tl-close-link">
                  Back to your projects
                </Link>
              ) : (
                <Link to="/login" className="tl-close-link">
                  Already have an account? Sign in
                </Link>
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="tl-footer">
        <div className="tl-wrap tl-footer-inner">
          <span>Threadline · permission-aware, evidence-linked handovers</span>
          <span className="tl-mono">No claim without evidence · No evidence without permission</span>
        </div>
      </footer>
    </div>
  );
}
