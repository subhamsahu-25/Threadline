# Testing Notes

Living document — last updated 17 Dec 2026. Supersedes earlier testing notes.
Every result below was observed locally on the current tree; nothing is
projected or estimated. The hosted deployment is updated separately and is not
covered by these local runs.

---

## 1. Verification snapshot

Run on 17 Dec 2026, local Node v24.22.1, Windows.

| Check | Command | Result |
| --- | --- | --- |
| Backend tests | `cd backend && npm test` | **73 files, 435 tests passed** (Vitest 5.1.2, about 6 minutes; each file boots its own ephemeral MongoDB) |
| Backend audit | `cd backend && npm audit --omit=dev --audit-level=high` and `npm audit` | **0 vulnerabilities** in both runs |
| Frontend audit | `cd frontend && npm audit --omit=dev --audit-level=high` and `npm audit` | **0 vulnerabilities** in both runs |
| Frontend build | `cd frontend && npm run build` | Passed: Vite 6.4.6, 1630 modules, JS 581.73 kB (155.76 kB gzip), CSS 55.89 kB (10.94 kB gzip); one chunk-size warning above 500 kB |
| Frontend smoke | `cd frontend && npm run smoke` | **6 checks passed**: root mount, page title, stylesheet, module script, both built assets exist |
| Playwright E2E | `cd frontend && npm run e2e` | **8 passed (45.1 s)**, Chromium, 1 worker, 4 specs |
| Secret scan | `node scripts/check-secrets.mjs` | Clean: 269 tracked files checked, 13 named fixture values exempt |
| Backend dependencies | `backend/package.json` | Mongoose 9.13.6, Vitest 5.1.2, mongodb-memory-server 12.0.0, Zod 4 |

The full backend suite was rerun after the last source edit. Test output still
contains expected failure-path warnings (for example simulated webhook and
ingest failures); no Mongoose deprecation warnings remain.

---

## 2. Backend suite coverage

The 73 test files live under `backend/tests/`. Main groups:

| Area | Representative files | What they cover |
| --- | --- | --- |
| Permissions | `permission-matrix.test.js`, `handover-permissions.test.js`, `findings-h.test.js`, `l-findings.test.js`, `tier0-source-access.test.js`, `tier0-state-api.test.js` | Canary leaks across seven viewer contexts; recipient-specific withholding; read-time re-check; role revocation; fail-closed counts and redaction |
| Auth and sessions | `auth-hardening.test.js`, `auth-refresh.test.js`, `n22-sessions.test.js`, `n2-lockout.test.js`, `n8-verification.test.js`, `p1-verification-journey.test.js`, `p6-unverified-projects.test.js`, `p7-registration-timing.test.js`, `p8-login-timing.test.js`, `demo-removed.test.js` | Registration modes, email verification, bcrypt timing, lockout, JWT access tokens, rotating hashed refresh tokens, per-device sessions, logout-all, removed demo routes returning 404 |
| Ingestion and extraction | `ingest-limits.test.js`, `ingest-hardening.test.js`, `reconstruction.test.js`, `extraction.test.js`, `source-sync.test.js`, `connector-refs.test.js`, `upload-cleanup.test.js`, `n3-quote-scan.test.js`, `n21-parser-limits.test.js`, `n19-upload-janitor.test.js`, `tier0-zip.test.js`, `tier0-github-anchors.test.js` | DOCX/PDF parsing and limits, magic-byte checks, verbatim quote location, supersession and conflicts, connector sync backoff, allow-lists, cleanup, re-ingest preservation |
| Reliability and data | `d-findings.test.js`, `r-findings.test.js`, `n5-jobs.test.js`, `n16-job-timeout.test.js`, `p4-job-persistence.test.js`, `p5-ingest-fencing.test.js`, `n9-purge.test.js`, `n17-handover-supersession.test.js` | Unicode keys, quote checks, conflict grouping, cursors, job leases/timeouts/fencing, purge scrubbing, handover supersession |
| Privacy and redaction | `ai-privacy.test.js`, `redaction.test.js`, `redaction-samples.test.js`, `n12-external-ai.test.js`, `statement-mismatch.test.js` | Confidential sources stay local, external-AI policy, redaction corpus, prompt-injection isolation, statement mismatch checks |
| Handovers and clarifications | `handover-workflow.test.js`, `handover-extras.test.js`, `round3-hardening.test.js`, `clarifications.test.js`, `recipient-questions.test.js`, `tier0-clarifications.test.js`, `claim-actions.test.js`, `conflict-resolution.test.js`, `n10-clarification-visibility.test.js`, `n11-answering-recovery.test.js` | Draft/review/approve/share/acknowledge, exports, feedback, delivery rows, reminders, outgoing questions, incoming recipient questions bounded to the live shared handover, no mutation of the original claim, person-confirmed evidence |
| Sharing and audit | `share-audit.test.js`, `n6-share-expiry.test.js`, `n22-share-counter.test.js`, `n13-anonymous-feedback.test.js`, `audit-labels.test.js`, `notifications.test.js` | Anonymous share opens refused with 403, recipient opens audited with `channel: share_link`, open counter concurrency, link expiry, labels for every action, notification routing |
| Files, PDF and tooling | `n22-pdf-fonts.test.js`, `n22-password-policy.test.js`, `n22-health.test.js`, `n22-demo-dates.test.js`, `p3-email-limiter.test.js`, `p9-secret-scanner.test.js`, `release-archive.test.js`, `api-ingestion.test.js` | Embedded PDF fonts, password caps, health cache, fixture dates, email limiter, secret scanner, release archive contents, API ingestion flow |

`backend/tests/setup.js`, `backend/tests/helpers.js` and `backend/tests/fixtures/`
provide shared setup and synthetic documents.

---

## 3. Frontend checks

### Build and smoke

`npm run build` transforms 1630 modules and emits a 500 kB chunk-size warning
for the single 581.73 kB JS bundle (155.76 kB gzip). There is no code-splitting
configuration. `npm run smoke` verifies `dist/index.html` mounts and every
hashed asset it references exists.

### Playwright end-to-end

`npm run e2e` runs 8 tests across 4 specs and finishes in 45.1 s:

| Spec | Tests | What they assert |
| --- | --- | --- |
| `e2e/gap-journeys.spec.js` | 3 | A lead uploads a markdown file and watches it reach `Ready`; a role change reaches the audit log and its CSV export; the mobile workspace menu traps focus and restores it on close |
| `e2e/handover-journey.spec.js` | 2 | A lead creates, reviews, submits, approves and shares a handover; the recipient opens it, downloads the PDF, flags an item, acknowledges, and the lead sees feedback and audit CSV; share links show sign-in to anonymous visitors, refuse another signed-in member, and open for the named recipient |
| `e2e/session-recovery.spec.js` | 2 | When the browser blocks storing `threadline.token`, the session stays alive; when the API revokes the session, the app returns to sign-in and clears both stored tokens |
| `e2e/verification-journey.spec.js` | 1 | Register through the public form, follow the local confirmation link, then the lead adds the confirmed account to a project |

Harness details in `frontend/playwright.config.js`:

- starts the backend with `npm start` against a fresh in-memory database and a
  fresh port;
- starts the frontend dev server with `--strictPort`;
- blanks `GEMINI_API_KEY`, `OUTBOUND_WEBHOOK_URL`, mail provider variables and
  sets `HANDOVER_REMINDER_ENABLED=false`, so local `backend/.env` cannot change
  test behaviour;
- failure artifacts go under `frontend/test-results/`; the HTML report goes
  under `frontend/playwright-report/` (both gitignored).

---

## 4. CI

`.github/workflows/ci.yml` runs five jobs on Node 22 for pushes to `main` and
pull requests:

| Job | What it runs |
| --- | --- |
| `backend` | `npm ci`, full `npm test` with JSON report, publishes test counts, uploads `backend-test-results` |
| `frontend` | `npm ci`, `npm run build`, `npm run smoke` |
| `e2e` | installs backend and frontend dependencies, Chromium, runs `npm run e2e`, uploads Playwright report on failure |
| `audit` | `npm audit --omit=dev --audit-level=high` for backend and frontend |
| `secrets` | `node scripts/check-secrets.mjs` over tracked files, then builds `/tmp/release-check.zip` with `scripts/build-archive.mjs` |

---

## 5. Quote accuracy

`npm run eval:quotes` uses the recorded corpus described in
[`QUOTE_ACCURACY.md`](QUOTE_ACCURACY.md). In that recorded run:

| Extraction | Claims | Exact | Normalized | Failed |
| --- | ---: | ---: | ---: | ---: |
| Rules-only — ATLAS corpus + one messy unlabelled fixture | 29 | 29 | 0 | 0 |
| Gemini | 35 | 35 | 0 | 0 |

Person-confirmed answers are excluded from the verified rate by design; they
carry `validation: person_confirmed`, not `exact`. This evaluation was not
re-run during the 17 Dec cleanup.

---

## 6. Load testing

`loadtest/threadline-load.js` is a k6 script covering health and a read
endpoint. Two local summaries are kept for reference:

| File | Setup | Result |
| --- | --- | --- |
| `loadtest/summary-50.json` | up to 60 VUs | 4958 requests, 0 failed HTTP requests, 0 5xx, 4957 health/read checks passed, 0 failed |
| `loadtest/summary-claims-5.json` | health + read, up to 30 VUs | 1728 requests, 0 failed HTTP requests, 0 5xx, 1727 checks passed, 0 failed |

These are local smoke-scale runs against health and read endpoints only. They
are not a production benchmark, do not cover upload, extraction, permissions or
writes under load, and no staging capacity claim is made from them.

---

## 7. Accessibility

An earlier axe-core 4.10.2 pass (50 page/persona/viewport combinations) recorded
0 violations and 0 horizontal overflow after fixes to landmarks, labels,
heading order, focusable scroll regions and grid sizing. That pass predates the
latest visual refresh and auth/landing changes, so it has **not** been re-run
against the current frontend. Current automated accessibility evidence is
limited to the Playwright mobile focus-trap test and ad hoc checks. Run axe
again before claiming fresh WCAG evidence.

---

## 8. Failure cases — verified behaviour

| Failure | Observed result |
| --- | --- |
| Unsupported / oversized upload | Rejected with a specific error code; nothing ingested |
| Renamed binary (PDF or DOCX bytes behind another extension) | Refused by magic-byte check before parsing |
| PDF above the page cap, or DOCX declaring a huge uncompressed size | Rejected with a limit error; parser worker does not load it |
| `GEMINI_API_KEY` missing | Deterministic heuristic extractor runs |
| Confidential source with external AI | Processed locally; text is not sent to the model |
| Primary Gemini model unavailable (404 / 429 / 503) | Automatic retry on fallback model |
| GitHub/Drive reference outside allow-list | 403 with typed error; no network call for invalid/traversal references |
| Google Drive not configured | Explicit 501 explaining required configuration |
| Connector sync fails | Previous knowledge kept, `sync.lastError` recorded, source stays `ready` |
| Re-ingest while processing | 409; no duplicate claims |
| Failed re-ingest | Previous content kept |
| Share link opened with no session | 403 / sign-in screen asking the named recipient to sign in |
| Share link opened by another signed-in member | Refused as belonging to a different recipient |
| Share link expired or revoked | Access denied |
| Restricted citation on an otherwise visible claim | Whole claim withheld |
| Quote cannot be matched in the source | Marked unverified; excluded from handovers until resolved |
| Outgoing clarification answered/declined by someone other than the addressee | Refused (403) |
| Recipient question about a hidden, revoked or out-of-boundary item | Refused fail-closed (403 `outside_recipient_handover`) |
| Recipient asks more than one item or uses `askForAll` | Refused (400) |
| Critical action whose audit row cannot be written | Action fails closed; routine document views still succeed |
| Stale save from a second tab | 409 with a reload prompt |
| Backend cold start (Render free tier) | First request is slow (~60 s) but succeeds; UI warns and repeats the notice after inactivity |

---

## 9. Known gaps

- No fresh axe-core or visual pass after the latest frontend refresh.
- No frontend component test suite; Playwright covers the journeys listed above,
  not every screen.
- The k6 runs cover health/read endpoints locally only; write paths, extraction
  and full permission matrices under load are unmeasured.
- Live GitHub/Drive connector runs are covered by mocked tests and earlier
  recorded evidence (see [`SYNC_EVIDENCE.md`](SYNC_EVIDENCE.md)); no automated
  live connector test runs in CI.
- The in-process queue does not survive a hard crash; startup recovery re-queues
  sources stuck over the timeout.
- Outbound notifications use a single webhook POST with no retry queue.
  Verification mail requires a configured provider (Brevo or Resend); local
  development returns a confirmation link when mail is not configured.
- Hosted deployment was not redeployed as part of this local cleanup.
