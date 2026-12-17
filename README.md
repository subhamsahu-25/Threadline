# Threadline

[![CI](https://github.com/subhamsahu-25/Threadline/actions/workflows/ci.yml/badge.svg)](https://github.com/subhamsahu-25/Threadline/actions/workflows/ci.yml)

**Permission-aware, evidence-linked project handover.**
Built for **Hack With Pune** by **Subham Sahu** (solo, Team ZeusConquers).
Submission archive: **CodePuneThinkers**.

When someone leaves a project, the knowledge that mattered is rarely in the
ticket tracker. It lives in the decision that was reversed in a call, the risk
nobody wrote down, the dependency that only one person understood. Threadline
reads the project sources you already authorised, extracts the decisions, tasks,
risks, dependencies and open questions, and assembles a handover that is
**traceable to a verbatim source quote** and **filtered by what the recipient is
allowed to see**.

> **No claim without evidence. No evidence without permission.**

- Every extracted item carries a verbatim quote, validated against the source
  text, with character offsets for inline preview.
- A claim is included only when **every** citation resolves to a source the
  recipient can read. Partial visibility counts as no visibility.
- Withheld content is reported as counts by reason only — never as leaked text.
- Permissions are re-evaluated every time a recipient opens a handover. Revoked
  access removes items live and writes an audit event.

### Deployment

- Frontend: **https://threadline-snowy.vercel.app** (Vercel)
- API: Render's free tier. After about 15 minutes of inactivity the first
  request can take roughly a minute while the instance wakes; the UI shows a
  cold-start notice and the request completes normally.

Accounts use email/password registration with email confirmation. There is no
seeded demo workspace, no preloaded personas and no one-click demo sign-in in
this tree. Production deployments need a real mail transport (`MAIL_PROVIDER`);
without one the API records skipped confirmation deliveries and no new account
can verify. Redeploy before treating the hosted URL as an exact copy of this
commit.

---

## Run locally in 60 seconds

Requirements: Node.js 22+ and npm.

```bash
# Terminal 1 — API on http://localhost:4000 (in-memory MongoDB, no setup)
cd backend
npm install
npm run dev

# Terminal 2 — UI on http://localhost:5173
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`, create an account on the Register page, and
confirm the address. With no mail transport configured, the registration panel
returns a **Confirm email now** link in the page; with `MAIL_PROVIDER` configured
the link is emailed instead.

Then sign in, create a project, register and confirm a second account, and invite
them from **People** (contributor, observer, lead or incoming recipient). Upload
a source and follow the review → approve → share → acknowledge workflow. All data
stays in the local in-memory MongoDB unless `MONGODB_URI` is set.

**Suggested walkthrough**

1. Register and confirm a lead account, then create a project.
2. Register, confirm and add a recipient, then upload a document on **Sources**.
3. Open **Handovers**, create a handover for the recipient, accept/edit/reject
   items, submit, approve and share it.
4. Sign in as the recipient, open the share link, read the evidence previews and
   acknowledge the handover.
5. As the lead, restrict the source to a role and reload the recipient view —
   affected items disappear and the recipient sees content changed rather than a
   withheld count. The event appears in the audit log.

No real project data is used anywhere in the repository; the test fixtures and
documentation examples are synthetic.

---

## How it works

```
Sources                 Ingest                    Extract                  Reconstruct            Review              Handover
───────                 ──────                    ───────                  ───────────            ──────              ────────
upload / GitHub /  →    parse → dedupe →     →    Gemini or heuristic  →   supersession,      →   accept / edit / →   approve →
Google Drive            chunk + offsets           extraction + quote       conflicts, gaps,       reject / pending    share →
                        (revisions kept)          validation → evidence    readiness, phase       (versioned)         acknowledge
```

1. **Ingest** — TXT, MD, CSV, JSON, PDF, DOCX, GitHub (README, issues, PRs,
   commits) and Google Drive. Checksum-deduplicated, revisioned, chunked with
   absolute character offsets. Connected GitHub/Drive sources are re-checked on
   a five-minute default interval (1–1440 minutes, configurable per source);
   unchanged content is skipped by checksum, changed content is re-ingested and
   approved handovers are marked outdated with a readable diff.
2. **Extract** — Gemini structured extraction when `GEMINI_API_KEY` is set;
   otherwise a deterministic labelled-line extractor that only reads explicit
   `Decision:`, `Task:`, `Risk:` style content, CSV rows and checkboxes. It never
   invents facts. Every item must quote the source verbatim; quote validation
   marks results `exact`, `normalized` or `failed`.
3. **Reconstruct** — links superseded decisions, flags same-topic conflicts,
   ownership gaps, stale and unverified items, and computes a readiness score,
   project phase and suggested next actions. A lead can confirm the current
   decision on the overview — the other statements become superseded and are
   excluded from every future draft. A lead or contributor can ask the recorded
   departing member about ownership gaps, conflicts and open questions. An
   incoming recipient can ask about any item in the live shared handover boundary
   they can read. Questions go to the project leads and the departing member,
   and either side can answer or decline. Answers become **person-confirmed**
   evidence visible to the asker and project leads; the original handover claim
   does not change, and hidden or revoked items fail closed. Every suggested next
   action is also executable in place: assign an owner, answer a question,
   record a mitigation or close a task without leaving the overview.
4. **Compose** — builds a recipient-specific draft. Claims are included only if
   all citations point to sources the recipient may read; excluded claims appear
   as withheld counts by type and reason (`permissions`, `template`,
   `unverified`).
5. **Review & share** — `draft → in_review → approved → shared → acknowledged`
   (or `rejected`, then reopened). Every transition snapshots a version with a
   readable diff and writes an audit event. Share links are recipient-bound,
   require that recipient's signed-in session, expire after 7 days, can be
   revoked, and rotating one requires explicit confirmation. The recipient view
   adds a first-week summary of what they own, what is blocked and what to do
   first.
6. **Hand over and close the loop** — both the reviewer and the recipient can
   download the handover as a PDF, rendered on the server from the same
   permission-filtered view they are looking at. The sender sees how many times
   the share link was opened, the first and last open times, and any recipient
   notes; the recipient can flag a single item or send a general note. Notes are
   audited and the lead can mark them resolved. Sharing, acknowledgement,
   clarification asks and reminders are queued through one delivery service: with
   `OUTBOUND_WEBHOOK_URL` set they are POSTed to that webhook and the result is
   shown on the handover as `sent`, `failed` or `skipped`; with no URL every row
   says `skipped` and that nothing left the server. A shared handover still
   unacknowledged after `HANDOVER_REMINDER_DAYS` (default 3) produces one
   in-app notice and one delivery row. The audit log exports to CSV from the
   lead-only, redaction-filtered rows currently on screen.

---

## Permission model

Visibility is evaluated on **sources**, and claims inherit the strictest
constraint:

- Source scopes: `project` (all members), `roles` (lead / contributor /
  observer) or `users` (explicit allow-list).
- Unknown scopes and soft-deleted sources are hidden — **fail closed**.
- A claim with any citation the recipient cannot read is withheld entirely, so a
  restricted document can never be inferred from an included claim.
- **Read-time re-check** — every recipient view re-evaluates source visibility;
  affected items, alerts and recommendations are removed and audited.
- Reviewers cannot accept an item whose evidence they cannot read, and a lead
  cannot approve a handover containing accepted items they cannot access.
- Recipient payloads never contain `withheld` details, reviewer notes or
  reviewer-only alerts; handover lists omit item counts for recipient-only
  viewers.
- Clarifications only target items the actor can read. Outgoing clarifications
  are addressed to the recorded departing member; incoming recipient questions
  are limited to items in the live handover shared with them and go to the
  project leads plus the departing member. Only those answerers can answer or
  decline, and person-confirmed evidence is scoped to the asker/answerer and
  project leads.
- Share tokens are stored as a SHA-256 hash, require the recipient's signed-in
  session, expire after `SHARE_TTL_DAYS`, and can be revoked; rotating a live
  link requires `confirmRotation`.
- Audit entries that reference a source the reader cannot access are redacted to
  `Restricted item` with no title, id or metadata.

Project leads can inspect every sensitive read and write via
`GET /api/projects/:projectId/audit`. A permission canary matrix runs in CI and
fails the build if any restricted string appears on any surface for any role.

---

## Repository layout

```
.
├── backend/                 Express API (Node 22, ESM, MongoDB)
│   ├── src/
│   │   ├── app.js           App wiring (helmet, CORS, rate limit)
│   │   ├── models/          Mongoose schemas
│   │   ├── routes/          auth, projects, handovers
│   │   ├── middleware/      auth, project roles, validation, uploads, errors
│   │   └── services/
│   │       ├── access/      fail-closed visibility policy
│   │       ├── ingest/      parsers, chunker, GitHub/Drive, pipeline, queue
│   │       ├── ai/          Gemini + heuristic extraction, quote validation
│   │       ├── reconstruction/  supersession, state, next actions
│   │       └── handover/    compose, workflow, permission re-check
│   ├── tests/               Vitest + Supertest suites
│   └── README.md            Full API reference and backend documentation
├── docs/                    Architecture, testing, quote accuracy, sync and
│                            clarification evidence, roadmap, improvement map,
│                            security and AI disclosure, and screenshots
├── frontend/                React 18 + Vite + Tailwind SPA
│   ├── e2e/                 Playwright journeys
│   └── src/
│       ├── pages/           Landing, Login, Register, Projects, Overview,
│       │                    Sources, Claims, Handovers, Review, Questions,
│       │                    People, Audit, Shared
│       ├── components/      AppShell, claim cards, evidence drawer, UI kit
│       ├── context/         auth, workspace, toasts
│       └── lib/             API client, formatters, constants
├── loadtest/                k6 load script and recorded local summaries
└── scripts/                 secret scanner and archive builder
```

Backend and frontend are independently installable; the frontend proxies `/api`
to `http://localhost:4000` in development.

---

## Configuration

**Backend** — create `backend/.env` for overrides; it is gitignored. Everything is
optional in development: with `MONGODB_URI` empty the server starts an ephemeral
in-memory MongoDB, and without `GEMINI_API_KEY` extraction uses the deterministic
heuristic. Production requires a strong `JWT_SECRET` and explicit
`CORS_ORIGINS`. See [`backend/README.md`](backend/README.md#2-configuration) for
the full table.

**Frontend** — copy `frontend/.env.example` to `frontend/.env`. Leave
`VITE_API_URL` empty in development; set it to the deployed API origin for
production builds. `VITE_API_PROXY` overrides the local dev proxy target.

---

## Testing

```bash
cd backend
npm test               # Vitest + Supertest suites
npm run eval:quotes    # quote-accuracy report (rules extractor; Gemini when configured)

cd ../frontend
npm run build          # production build
npm run smoke          # built page mounts, every asset resolves
npm run e2e            # Playwright: 4 specs, 8 tests against a fresh in-memory API
```

Every suite boots its own ephemeral MongoDB — no external services are needed.
CI runs the whole suite on each push and pull request and publishes the exact
suite and test counts as the `backend-test-results` JSON artifact, alongside the
Playwright journeys, a dependency audit and a secret scan.

Coverage includes the permission-matrix canaries, handover workflow and
permissions, source sync, ingestion limits, extraction and quote validation,
clarifications (outgoing and incoming recipient questions), statement-mismatch
review, redaction, auth hardening and refresh-token rotation, email verification,
audit labels, upload cleanup, connector references and the release archive. The
current file list and observed results are in
[`docs/TESTING_NOTES.md`](docs/TESTING_NOTES.md), with the backend inventory in
[`backend/README.md`](backend/README.md#8-tests).

The frontend is validated with `npm run build`, `npm run smoke` and Playwright
over four specs:

- `gap-journeys.spec.js` — upload a markdown source, change a role and export
  the audit CSV, and exercise the mobile menu focus trap.
- `handover-journey.spec.js` — compose → approve → share → recipient PDF, flag
  and acknowledge; plus share-link recipient scoping.
- `session-recovery.spec.js` — blocked token storage still keeps the session,
  and a revoked session returns to sign-in.
- `verification-journey.spec.js` — register, confirm the link, then join a
  project.

`npm run e2e` starts both servers itself against a fresh in-memory database,
blanks mail, Gemini and webhook settings so a developer `.env` cannot change
behaviour, and records traces, screenshots and video on failure. Quote accuracy
is reported in [`docs/QUOTE_ACCURACY.md`](docs/QUOTE_ACCURACY.md): 29/29
rules-extracted claims and 35/35 Gemini-extracted claims matched their source
verbatim (100% exact, 0 failed). A k6 load script is in
[`loadtest/threadline-load.js`](loadtest/threadline-load.js) with summary JSON
files from local runs; they are not a staging or production benchmark.

---

## Security notes

- JWT access tokens have a short lifetime (default 15 minutes) and are paired
  with rotating refresh tokens bound to per-device session rows. Refresh tokens
  are stored hashed, signing out ends one session, and "sign out everywhere"
  revokes all sessions and bumps `tokenVersion`. Passwords use bcrypt; login
  responses never include hashes.
- Registration and sign-in give identical answers for unknown addresses and
  wrong passwords, common/breached passwords are refused, and repeated failures
  pause sign-in for that account. New accounts start unverified; a lead cannot
  add an unconfirmed account to a project until the mailbox owner confirms it.
- Helmet headers, configurable CORS, rate limiting, JSON body limits, upload
  extension allow-list, magic-byte checks and size/page caps. Documents are
  parsed in a worker process, and written upload files are deleted on every
  failure path.
- The frontend ships a strict CSP, HSTS, `X-Frame-Options`, `nosniff` and a
  permissions policy from [`frontend/vercel.json`](frontend/vercel.json), and
  serves bundled IBM Plex and JetBrains Mono fonts from `frontend/public/fonts`
  — no third-party font CDN.
- Text sent to an external model is redacted first, and confidential sources
  stay on the local extractor unless the workspace explicitly opts in.
- Fail-closed source visibility, including for leads who are not named in a
  source's role scope.
- Share links are recipient-bound, require the recipient's signed-in session,
  expire after `SHARE_TTL_DAYS`, are stored only as a SHA-256 token hash, and can
  be revoked; rotation requires confirmation. Once the link has expired it
  answers `410 Gone`. An acknowledged recipient keeps signed-in access to the
  handover after expiry until the lead revokes their access or the handover is
  superseded.
- Clarifications only target readable items. Outgoing questions are answered or
  declined by the recorded departing member; incoming recipient questions are
  answered or declined by project leads or the departing member. Answers are
  redacted and stored as person-confirmed evidence scoped to the asker/answerer
  and leads.
- Audit events record actor, action, target, IP and user agent for project,
  source, document, handover and authentication operations. Targets the reader
  may not access are redacted. Actions that must not proceed without a trace
  fail closed if their audit row cannot be written.
- Purging a source erases its text everywhere it was copied: claims are retired,
  clarifications cleared, feedback scrubbed, handover items removed and every
  handover version, document, option, summary and audit label scrubbed — not
  just the source's own visibility.
- Pipeline failures are logged without exposing document text.

The full privacy, security, accessibility and responsible-design statement is
in [`docs/SECURITY_PRIVACY_DESIGN.md`](docs/SECURITY_PRIVACY_DESIGN.md), and
the disclosure of AI tools used to build Threadline is in
[`docs/AI_DISCLOSURE.md`](docs/AI_DISCLOSURE.md). The project is licensed
under the MIT License ([`LICENSE`](LICENSE)).

---

## Known limitations

Honest scope of the current build — see [`docs/ROADMAP.md`](docs/ROADMAP.md) for
phasing and [`backend/README.md`](backend/README.md#10-known-limitations-and-roadmap)
for backend detail:

- **No seeded workspace.** A fresh database starts empty; every person
  registers and confirms their address before joining a project.
- **Redaction is pattern-based.** It catches emails, phone numbers, API
  keys/tokens, credentials, private keys and 12-digit IDs, but it does not
  reliably catch personal names, postal addresses or salary figures.
- **The browser stores both tokens in `localStorage`** under `threadline.token`
  and `threadline.refresh`. They are not HttpOnly cookies, so a script injection
  could read them; the app blocks that with a strict CSP and never renders
  untrusted HTML, but this is a documented residual risk rather than a
  cookie/CSRF design.
- **The queue is in-process.** Jobs are lost if the server restarts; startup
  recovery only re-queues sources stuck for more than 10 minutes.
- **Rules-only mode reads labelled lines only.** Without a Gemini key it
  extracts explicit `Decision:` / `Task:` / `Risk:` style lines, CSV rows and
  checkboxes; free-form prose yields nothing until a model is configured.
- **Connectors use a server-wide credential.** `GITHUB_TOKEN` and
  `GOOGLE_DRIVE_ACCESS_TOKEN` are shared by every project; there is no
  per-user OAuth consent flow.
- **Conflict detection is topic-based.** It compares topic keys and explicit
  supersession phrases, not semantic entailment.
- **Outbound handover delivery is webhook-only and opt-in.** Without
  `OUTBOUND_WEBHOOK_URL` the product records `skipped` rows and sends nothing.
  With a URL set, delivery is a single POST with no retry queue. Account
  confirmation mail is separate: `MAIL_PROVIDER=brevo` with `BREVO_API_KEY`
  (or `MAIL_PROVIDER=resend` with `RESEND_API_KEY`) sends the verification link
  to that one address. Without a transport, non-production returns the link to
  the registrant and production records a skipped delivery, so an unverified
  account cannot create or join a project.
- **Browser automation covers the core journeys, not every screen.** Playwright
  runs four specs / eight tests; there is no component test suite. The earlier
  axe-core pass over 50 page/persona/viewport combinations is recorded in
  [`docs/TESTING_NOTES.md`](docs/TESTING_NOTES.md) and predates the latest visual
  refresh, so re-run it before an accessibility sign-off.
- **Load testing is local only.** `loadtest/threadline-load.js` covers health,
  authenticated reads and a rate-limit probe, but no staging or production
  benchmark is claimed.
- No embeddings/semantic retrieval; extraction is per chunk by design.
- No SSO/SCIM, per-document ACLs or hard-erasure API; retention is soft delete
  plus audit history.

### Build timeline

Round 1 proposal (31 Oct) → Round 2 working product and progress report
(14 Nov) → Round 2 follow-up commits (15 Nov) → Round 3 improvements and
submission pack (16–17 Nov 2026) → landing, auth and cleanup refresh
(December 2026). [`docs/IMPROVEMENTS.md`](docs/IMPROVEMENTS.md) remains the
historical Round 3 mapping; this README and [`backend/README.md`](backend/README.md)
describe the current tree.

---

## API

Base path `/api`. Auth, health and shared-link routes are handled separately;
every other endpoint requires `Authorization: Bearer <token>`. Access tokens
are short-lived and refreshed with the rotating refresh token; logout revokes
the current session and logout-all revokes every session.

Key groups: `/auth` (register, verify-email, verification/resend, login, refresh,
sessions, logout, logout-all, me), `/projects` (state, claims, sources, sync,
clarifications, documents, evidence, audit), `/handovers` (review, submit,
approve, reject, reopen, freshness, regenerate, share, revoke, acknowledge,
versions, diffs, shared links) and `/clarifications` (answer, decline, draft).
There is no demo seeding or demo session endpoint. Backend `.env` is gitignored;
[`backend/.env.example`](backend/.env.example) contains placeholders only.

The complete reference — request bodies, status codes, workflow guards and data
model — lives in [`backend/README.md`](backend/README.md#6-api-reference).
Architecture, trust boundaries and permission evaluation are documented in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
