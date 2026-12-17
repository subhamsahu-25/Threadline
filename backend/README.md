# Threadline Backend

Threadline turns scattered, authorised project activity into a **permission-aware,
evidence-linked handover** when someone leaves a project. This service ingests
project sources, extracts decisions/tasks/risks/dependencies/questions, validates
every claim against a verbatim source quote, reconstructs the current project
state, and lets a responsible person review, approve, share and track
acknowledgement of the handover.

The guiding rule: **no claim without evidence, no evidence without permission.**

---

## 1. Quick start

Requirements: Node.js 22+, npm.

```bash
cd backend
npm install
npm run dev                 # http://localhost:4000
```

Create `backend/.env` only when you need overrides; it is gitignored.

With `MONGODB_URI` empty, the server starts an **ephemeral in-memory MongoDB**
using `mongodb-memory-server` — no database setup required. Data disappears when
the process exits. Set `MONGODB_URI` (e.g. MongoDB Atlas) for persistence.

Health check:

```bash
curl http://localhost:4000/api/health
```

### Accounts

There is no seeded workspace, demo seed endpoint or demo sign-in endpoint. A
fresh database starts empty:

1. Register through `POST /api/auth/register`.
2. Confirm the address. When `MAIL_PROVIDER` is configured the confirmation link
   is emailed; without a transport in non-production the registration response
   also includes `verificationUrl` for the person who just registered. Production
   records a skipped delivery instead.
3. Sign in through `POST /api/auth/login` to receive a short-lived access token
   and a rotating refresh token.
4. Create a project, invite other registered and confirmed accounts, upload
   sources and run the handover workflow.

Demo-only routes (`/api/demo/seed`, `/api/demo/status`, `/api/demo/session`) are
removed and return `404`; `tests/demo-removed.test.js` guards this.

---

## 2. Configuration

All variables are optional in development. Production refuses to start without a
strong `JWT_SECRET` and explicit `CORS_ORIGINS`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` enforces a real `JWT_SECRET` and `CORS_ORIGINS` |
| `PORT` | `4000` | HTTP port |
| `MONGODB_URI` | empty (in-memory) | MongoDB connection string |
| `DB_NAME` | path in `MONGODB_URI` | Overrides the database name |
| `JWT_SECRET` | dev-only value | Access-token signing secret; **required** in production |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | Access-token lifetime |
| `REFRESH_TOKEN_TTL_DAYS` | `30` | Refresh-session lifetime |
| `SESSION_CACHE_SECONDS` | `10` | In-process authenticated-session cache |
| `SESSION_LAST_SEEN_SECONDS` | `60` | Minimum write interval for `lastSeenAt` |
| `CORS_ORIGINS` | empty (reflect origin) | Comma-separated allowed origins; **required** in production |
| `RATE_LIMIT_PER_MINUTE` | `300` | Per-IP request limit |
| `PUBLIC_APP_URL` | first CORS origin | Base URL used in emailed confirmation links |
| `EMAIL_VERIFICATION_TTL_HOURS` | `48` | Confirmation-link lifetime |
| `REGISTRATION_MODE` | `open` (dev), `invite` (production) | `open`, `invite` or `closed` |
| `REGISTRATION_INVITE_CODES` | empty | Comma-separated codes; `CODE:address` binds one address |
| `REGISTRATION_EMAIL_DOMAINS` | empty | Comma-separated allowed domains |
| `LOGIN_MAX_ATTEMPTS` | `5` | Failed sign-ins before temporary lockout (minimum 3) |
| `LOGIN_LOCKOUT_MINUTES` | `15` | Lockout duration |
| `BREACH_CHECK_ENABLED` | `true` outside tests | Checks new passwords against the Have I Been Pwned range API (hash prefix only, fails open) |
| `BREACH_CHECK_TIMEOUT_MS` | `1500` | Breach-check timeout |
| `MAIL_PROVIDER` | `brevo` when only `BREVO_API_KEY` is set | `brevo` or `resend` enables confirmation mail |
| `BREVO_API_KEY` | empty | Brevo v3 API key |
| `BREVO_SENDER_EMAIL` | empty | Verified Brevo sender address |
| `BREVO_SENDER_NAME` | `Threadline` | Display name paired with `BREVO_SENDER_EMAIL` |
| `RESEND_API_KEY` | empty | Resend API key |
| `MAIL_FROM` | provider default | Sender shown on confirmation mail |
| `MAIL_API_BASE` | provider default | Provider base URL; tests point it at a local fake |
| `MAIL_TIMEOUT_MS` | `10000` | Provider request timeout |
| `GEMINI_API_KEY` | empty | Enables LLM extraction (Gemini structured JSON) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Primary extraction model |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.1-flash-lite` | Retried once on 404/429/503 |
| `GITHUB_TOKEN` | empty | GitHub connector (public repos work without it) |
| `GITHUB_ALLOWED_REPOS` | empty (none allowed) | Comma-separated `owner/repo` allow-list |
| `GOOGLE_DRIVE_ACCESS_TOKEN` | empty | Google Drive connector access token |
| `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET`, `GOOGLE_DRIVE_REFRESH_TOKEN` | empty | Optional OAuth refresh flow for Drive |
| `DRIVE_ALLOWED_FOLDERS` | empty (none allowed) | Comma-separated Drive folder allow-list |
| `MAX_CONNECTOR_SOURCES` | `10` | Connector sources allowed per project |
| `UPLOAD_DIR` | `backend/storage/uploads` | Uploaded file storage |
| `MAX_UPLOAD_MB` | `15` | Per-file upload limit |
| `MAX_FILES_PER_UPLOAD` | `20` | Files per source |
| `MAX_DOCUMENT_CHARS` | `1000000` | Parsed text kept per document; anything beyond is dropped with a visible warning |
| `MAX_INGEST_CHARS` | `12000000` | Character ceiling for one ingest run |
| `UPLOAD_JANITOR_ENABLED` | `true` | Removes upload files no source references (boot + interval) |
| `UPLOAD_JANITOR_INTERVAL_HOURS` | `6` | Janitor interval |
| `UPLOAD_ORPHAN_HOURS` | `24` | Age before an unreferenced upload is deleted |
| `UPLOAD_JANITOR_DRY_RUN` | `false` | Log what the janitor would delete without deleting |
| `EXTRACT_CONCURRENCY` | `3` | Parallel extraction calls |
| `EXTRACT_TIME_BUDGET_MS` | `120000` | Time budget for one extraction pass |
| `INGEST_CONCURRENCY` | `2` | Background ingestion workers |
| `INGEST_JOB_TIMEOUT_MS` | `300000` | Per-job deadline before the job is failed |
| `STALE_DAYS` | `30` | Age before an open item is flagged stale |
| `OLD_QUESTION_DAYS` | `14` | Open questions older than this count against readiness |
| `READINESS_PENALTY_UNVERIFIED` | `3` | Readiness penalty per unverified category |
| `READINESS_PENALTY_OWNERSHIP_GAP` | `8` | Ownership-gap penalty |
| `READINESS_PENALTY_CONFLICT` | `10` | Conflict penalty |
| `READINESS_PENALTY_OLD_QUESTION` | `4` | Old-question penalty |
| `SHARE_TTL_DAYS` | `7` | Share-link lifetime |
| `OUTBOUND_WEBHOOK_URL` | empty | Optional webhook for share, acknowledgement, clarification and reminder delivery; when empty every delivery is recorded as `skipped`, never as sent |
| `OUTBOUND_WEBHOOK_TIMEOUT_MS` | `5000` | Webhook request timeout |
| `HANDOVER_REMINDER_ENABLED` | `true` | Sends one in-app notice and one outbound delivery for an unacknowledged shared handover |
| `HANDOVER_REMINDER_DAYS` | `3` | Days after sharing before the reminder fires |
| `DISPLAY_TIME_ZONE` | `Asia/Kolkata` | Timezone used for rendered dates |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |

The template at [`backend/.env.example`](.env.example) contains placeholders
only; `backend/.env` is gitignored.

**Extraction modes**

- With `GEMINI_API_KEY`: chunk → Gemini structured extraction → quote validation.
- Without a key (or if the LLM call fails): deterministic **labelled-line
  heuristic** extraction. It only reads explicit lines such as
  `Decision: ...`, `Task: ... (owner: ..., due: ...)`, `Risk: ...`, CSV rows and
  checkboxes, so it never invents facts.

---

## 3. Request flow

```
connect source            ingest                       reconstruct              review                handover
──────────────           ─────────                    ───────────              ───────               ────────
upload / GitHub /   →   parse → chunk → extract  →   claims + evidence    →   accept/edit/     →   approve → share
Google Drive            claims → validate quotes      supersession,            reject/pending       → acknowledge
                        → link evidence → index       conflicts, gaps,         (versioned)
                                                      readiness
```

Pipeline stages:

1. **Ingest** (`src/services/ingest`) — parsers for TXT/MD/CSV/JSON/PDF/DOCX,
   GitHub (README, issues, PRs, commits) and Google Drive. Documents are
   checksum-deduplicated, revisioned and chunked with absolute character offsets.
   Re-ingestion retires previous chunks instead of deleting history.
   Connected sources carry a `sync` subdocument (enabled, interval, last
   checked/changed, last error, checksum cursor). A one-minute scheduler checks
   each source against its own interval (default **5 minutes**); an unchanged
   checksum skips re-extraction, a changed one re-ingests and marks live
   handovers outdated with a readable diff.
2. **Extract** (`src/services/ai`) — Gemini or heuristic extraction; every item
   carries a verbatim `quote`. `locateQuote` validates it (`exact` /
   `normalized` / `failed`) and stores character offsets used by the evidence
   preview endpoint.
3. **Reconstruct** (`src/services/reconstruction`) — supersession linking,
   conflicts by topic, ownership gaps, stale/unverified items, readiness score,
   phase and inferred next actions.
4. **Compose** (`src/services/handover/compose.js`) — recipient-specific draft.
   Claims are included only when **every** citation resolves to a source the
   recipient may read. Excluded claims are reported as counts only. Every
   statement, quote, alert and recommendation passes a redaction pass
   (emails, phone numbers, API keys/tokens, credentials and 12-digit IDs become
   `[REDACTED: kind]`); counts are stored per item and per handover so the UI can
   show what was removed.
5. **Review workflow** (`src/services/handover/workflow.js`) — draft →
   in_review → approved → shared → acknowledged (or rejected, then reopened).
   Every transition snapshots a `HandoverVersion` and writes an `AuditEvent`;
   every version can be compared with the previous one through a field-level
   diff. Approved handovers are checked against the live claims; when content
   changes they become `outdated` with a change list and can be regenerated
   back to `draft`.
6. **Clarifications** (`src/services/clarifications.js`) — two flows share one
   record model:
   - **Outgoing:** a lead or contributor asks the recorded departing member
     about ownership gaps, conflicts and open questions. Only the departing
     member can answer or decline.
   - **Incoming recipient question:** an incoming member can ask about any item
     in the live shared handover boundary they can read. The question goes to the
     project leads and the departing member; those answerers can answer, decline
     or draft. Questions about items outside the live boundary (hidden, revoked,
     bulk) fail closed. The original handover claim is not mutated.
   Both flows create a `confirmation` source, document, evidence row and
   `origin: person_confirmed` claim, then go through normal review.

---

## 4. Permission model

Visibility is evaluated on **sources**, and claims inherit the strictest
constraint:

- A claim is visible only if **all** of its evidence citations point to visible
  sources. Partial visibility is treated as no visibility, so a restricted
  document can never be inferred from an included claim.
- Source visibility scopes: `project` (all members), `roles` (lead /
  contributor / observer) or `users` (explicit allow-list). Unknown scopes and
  soft-deleted sources are hidden (fail closed).
- Extraction and state endpoints (`/state`, `/claims`, `/documents`) return only
  visible claims/documents. Handover composition stores a recipient-specific
  item set and reports withheld counts by type and reason
  (`permissions`, `template`, `unverified`) without leaking text.
- **Read-time re-check:** every recipient view re-evaluates source visibility.
  Items, alerts and recommendations that reference now-restricted claims are
  removed, and the event is audited
  (`handover.recipient_viewed`, `handover.permissions_rechecked`).
- Reviewers cannot accept an item whose evidence they cannot read; a lead
  cannot approve a handover containing accepted items they cannot access.
- Share links are recipient-bound, expire after `SHARE_TTL_DAYS`, and still
  require a valid session for that recipient. Only a SHA-256 hash is stored;
  links can be revoked, and rotation of a live link requires explicit
  confirmation. Anonymous visitors are refused.
- Clarification candidates are filtered to items the departing member can read;
  only the addressee can answer or decline outgoing questions. Incoming
  recipient questions are limited to items in the live shared handover the asker
  can read, and only current project leads or the departing member can answer or
  decline. Person-confirmed claims are scoped to the asker/answering member and
  the project leads.
- Audit entries whose target source the reader cannot access are redacted to
  `Restricted item` (no id, title or metadata).

Audit events capture actor, action, target, IP and user-agent for project,
source, document, handover and authentication operations. Project leads can read
the audit log via `GET /api/projects/:projectId/audit`.

---

## 5. Handover workflow

| Status | Meaning | Allowed transitions |
| --- | --- | --- |
| `draft` | generated, under review | review items → `in_review` / `rejected` |
| `in_review` | submitted for approval | `approved` / `rejected` |
| `approved` | signed off by a lead | `shared` |
| `shared` | share link issued to recipient | `acknowledged` |
| `acknowledged` | recipient confirmed receipt | can be re-acknowledged after a re-share; every open records the exact items and statement hashes shown |
| `rejected` | lead rejected with a reason | `draft` via reopen |

Approved and shared handovers carry a `freshness` block. It starts `current`,
becomes `outdated` when live claims behind the snapshot change, and records a
human-readable `changes` list (`added` / `updated` / `removed` with field-level
before/after values). Regenerating rebuilds a draft from current state, keeps
reviewer decisions where the claim still exists, and invalidates the old share
link.

Guards enforced by the API:

- the author or a project lead may review, submit, reject, share and view history;
- only a lead can approve or reject; the recipient cannot approve;
- with `requireSeparateApprover`, the approver must not be the author;
- approval is blocked while any item is `pending`;
- sharing requires `approved`, and re-sharing a live link requires
  `confirmRotation: true`;
- revocation requires the author or a lead and is idempotent;
- acknowledgement requires `shared` and the recipient;
- a handover recipient must be a project member and must differ from the author.

Role templates: `onboarding` (full), `audit` (full, intended for reviewers) and
`executive` (excludes tasks, responsibilities and questions plus confidential
items). Template exclusions are reported in `withheld.byReason.template`.

Certainty is visible, not just stored. Each handover item carries a plain label
derived from its citations: **Verified** (quotes matched across two or more
sources), **Single source**, **Partly verified**, **Conflicting** (topic has
competing decisions) or **Not found in source**. Redacted items also carry a
`redactionCount` and the handover records `redactions: { count, kinds }`.

---

## 6. API reference

Base URL: `/api`. All endpoints except auth, `/health` and the recipient-bound
shared-link routes require `Authorization: Bearer <accessToken>`.

### Auth

| Method | Path | Body / notes |
| --- | --- | --- |
| POST | `/auth/register` | `{ email, name, password, inviteCode? }` → `201 { registered, message, mailConfigured, verificationUrl? }`; uniform for new and existing addresses; does not start a session. Without a mail transport in non-production it also returns `verificationUrl` to the caller who just registered |
| POST | `/auth/verify-email` | `{ token }` → `{ verified, alreadyVerified }` |
| POST | `/auth/verification/resend` | `{ email }` → `202 { requested, message }`; same answer for unknown/already-verified addresses; throttled |
| POST | `/auth/login` | `{ email, password }` → `{ accessToken, refreshToken, tokenType, expiresIn, user }`; identical failures for unknown addresses and wrong passwords; temporary lockout after repeated failures |
| POST | `/auth/refresh` | `{ refreshToken }` → rotated token pair; reuse of a rotated or revoked token revokes the session |
| GET | `/auth/me` | current user |
| GET | `/auth/sessions` | live sessions ("your devices"), hiding token ids |
| DELETE | `/auth/sessions/:id` | revoke one other session |
| POST | `/auth/logout` | ends the current session only |
| POST | `/auth/logout-all` | revokes every session and bumps `tokenVersion` |

Access tokens are signed JWTs (`HS256`, default 15 minutes). Refresh tokens are
random secrets paired with a session `jti`; only a SHA-256 hash of the refresh
secret is stored.

### Projects

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/projects` | projects the caller belongs to |
| POST | `/projects` | `{ key, name, description?, members?, transition?, startedAt?, targetDate? }` |
| GET | `/projects/:projectId` | project + visible source/handover counts |
| PATCH | `/projects/:projectId` | lead only |
| POST | `/projects/:projectId/members` | lead only; `{ email \| userId, role }` |
| DELETE | `/projects/:projectId/members/:userId` | lead only |
| GET | `/projects/:projectId/state` | reconstructed state, timeline, conflicts, next actions |
| GET | `/projects/:projectId/claims?type=&limit=` | visible, decorated claims (outgoing team only) |
| POST | `/projects/:projectId/claims/:claimId/resolve` | lead or contributor; `{ ownerName? , status?: "done" \| "resolved", note? }` — audited |
| POST | `/projects/:projectId/conflicts/resolve` | lead only; confirms the current decision and supersedes the rest |
| GET | `/projects/:projectId/clarifications/candidates` | lead or contributor; gaps the departing member can be asked about |
| POST | `/projects/:projectId/clarifications` | lead or contributor: `{ askForAll: true }` or `{ claimIds, prompt? }`; incoming recipient: one item `{ claimIds: [id], prompt }` within the live shared handover |
| GET | `/projects/:projectId/clarifications` | lead or contributor; every question asked in the project |
| GET | `/projects/:projectId/audit?limit=` | lead only |

### Sources and evidence

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/projects/:projectId/sources` | visible sources |
| POST | `/projects/:projectId/sources` | `{ kind: "github" \| "drive", externalRef, name?, visibility?, sensitivity? }` |
| POST | `/projects/:projectId/sources/upload` | multipart: `files[]`, `name?`, `sensitivity?`, `visibility?` (JSON string) |
| GET | `/projects/:projectId/sources/:sourceId` | 403 when not visible |
| PATCH | `/projects/:projectId/sources/:sourceId` | lead only; change name/sensitivity/visibility |
| DELETE | `/projects/:projectId/sources/:sourceId` | lead only; soft delete |
| POST | `/projects/:projectId/sources/:sourceId/reingest` | re-queue ingestion |
| POST | `/projects/:projectId/sources/:sourceId/sync` | lead or contributor; force a check of a GitHub/Drive source |
| PATCH | `/projects/:projectId/sources/:sourceId/sync` | lead only; `{ enabled, intervalMinutes (1–1440) }` |
| GET | `/projects/:projectId/documents?sourceId=` | visible documents |
| GET | `/projects/:projectId/documents/:documentId` | full text gated by source visibility |
| GET | `/projects/:projectId/evidence/:evidenceId` | quote, ±600 char context and highlight offsets |

### Handovers

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/handovers?projectId=&scope=all\|created\|received` | role-aware list |
| POST | `/handovers` | `{ projectId, recipientId, roleTemplate }` → author view |
| GET | `/handovers/:id` | reviewer view, or recipient view after sharing |
| PATCH | `/handovers/:id/items/:claimId` | `{ decision, editedStatement?, note? }` |
| POST | `/handovers/:id/submit` | requires ≥1 accepted/edited item |
| POST | `/handovers/:id/approve` | lead only; `{ note? }` |
| POST | `/handovers/:id/reject` | lead only; `{ note }` required |
| POST | `/handovers/:id/reopen` | author or lead; rejected → draft |
| GET | `/handovers/:id/freshness` | author/lead; live comparison with a field-level diff |
| POST | `/handovers/:id/regenerate` | author/lead; rebuild a draft and invalidate the old link |
| POST | `/handovers/:id/share` | returns `{ sharePath, shareExpiresAt }`; re-sharing needs `{ confirmRotation: true }` |
| POST | `/handovers/:id/share/revoke` | author/lead; `{ reason? }`, idempotent |
| POST | `/handovers/:id/acknowledge` | recipient only; records the items and statement hashes shown |
| GET | `/handovers/:id/versions` | author/lead only; version history |
| GET | `/handovers/:id/versions/:version` | author/lead only; readable diff against the previous version |
| GET | `/handovers/shared/:token` | shared view; named recipient session required; anonymous visitors get 403 |
| POST | `/handovers/shared/:token/opened` | records an explicit share open for the recipient |
| GET | `/handovers/shared/:token/export` | recipient PDF export |
| POST | `/handovers/shared/:token/acknowledge` | acknowledges through the link; recipient only |
| POST | `/handovers/shared/:token/feedback` | recipient feedback/flag through the link |

### Clarifications and notifications

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/clarifications?status=open&projectId=` | personal inbox (questions asked by, of or answerable by the caller) or project list for outgoing team |
| POST | `/clarifications/:id/draft` | answerer/lead can request a draft answer; template when Gemini is not configured |
| POST | `/clarifications/:id/answer` | outgoing addressee, or lead/departing member for incoming questions; `{ answer }` creates person-confirmed evidence |
| POST | `/clarifications/:id/decline` | same answerer rules; `{ note? }` |
| GET | `/notifications` | in-app notices for the caller |
| POST | `/notifications/read` | mark notices read |

### Ops

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | liveness and cached DB probe; no version or demo switches |

Errors use `{ error: { code, message, details? } }`. Notable statuses: `400`
validation/bad transition, `401` unauthenticated, `403` permission boundary,
`404` not found, `409` conflict (including expired/already-used refresh token),
`410` expired share link, `413` upload too large, `415` unsupported file, `422`
approval blocked by pending items or missing answerer.

---

## 7. Data model (MongoDB)

`Project` → members + transition metadata + lead-only settings. `Source` →
visibility, sensitivity, files, ingestion status, `sync` subdocument.
`Document` → raw text, offset-preserving chunks, revision. `Claim` → type,
statement, status/state, topic key, flags, evidence counts, origin
(`document` / `person_confirmed`), supersession link. `Evidence` → verbatim
quote, char offsets, validation result (`exact` / `normalized` / `failed` /
`person_confirmed`). `Clarification` → project, claim, optional handover, kind
(`missing_owner` / `conflict` / `open_question` / `recipient_question`), prompt,
asker, primary addressee, answerer list, status, answer, result claim.
`Handover` → recipient-specific items with citation snapshots, alerts,
recommendations, withheld counts, `shareTokenHash`, `acknowledgement` snapshot,
`freshness` block. `HandoverVersion` → immutable snapshots with a computed diff.
`Session` → `jti`, user, user-agent, IP, hashed refresh secret, expiry,
revocation. `AuditEvent` → actor, action, target, metadata, IP, user agent.

Evidence uniqueness is enforced per `(claim, document, charStart, charEnd)`.
Re-ingesting a document creates a new revision and retires old chunks rather than
silently rewriting history.

---

## 8. Tests

```bash
npm test              # Vitest + Supertest suites (73 files)
npm run test:watch
npm run eval:quotes   # quote-accuracy report
```

Coverage groups:

- **Access and handover gates** — `permission-matrix`, `handover-permissions`,
  `findings-h`, `l-findings`, `statement-mismatch`, `claim-actions`,
  `conflict-resolution`, `reconstruction`.
- **Workflow and sharing** — `round3-hardening`, `handover-workflow`,
  `handover-extras`, `share-audit`, `n6-share-expiry`, `n17-handover-supersession`,
  `n22-share-counter`.
- **Clarifications** — `clarifications`, `recipient-questions`,
  `tier0-clarifications`, `n10-clarification-visibility`,
  `n11-answering-recovery`.
- **Ingestion and extraction** — `source-sync`, `extraction`, `ingest-hardening`,
  `ingest-limits`, `api-ingestion`, `redaction`, `redaction-samples`,
  `n3-quote-scan`, `n5-jobs`, `n9-purge`, `n16-job-timeout`,
  `n20-handover-list-scan`, `n21-parser-limits`, `p4-job-persistence`,
  `p5-ingest-fencing`, `tier0-evidence`, `tier0-github-anchors`,
  `tier0-source-access`, `tier0-zip`.
- **Auth, accounts and audit** — `auth-hardening`, `auth-refresh`,
  `demo-removed`, `membership`, `n2-lockout`, `n8-verification`,
  `n15-registration-limit`, `n22-password-policy`, `n22-sessions`,
  `p1-verification-journey`, `p3-email-limiter`, `p6-unverified-projects`,
  `p7-registration-timing`, `p8-login-timing`, `notifications`, `audit-labels`,
  `connector-refs`, `upload-cleanup`, `n12-external-ai`,
  `n18-owner-resolution`, `n19-upload-janitor`, `n22-health`,
  `n22-pdf-fonts`, `llm-fallback`, `ai-privacy`, `d-findings`, `r-findings`,
  `p9-secret-scanner`, `release-archive`, `tier0-override`, `tier0-radar`,
  `tier0-state-api`, `tier0-trust`.

Each suite boots its own ephemeral MongoDB, so no external services are needed.
CI runs the same command on every push and pull request
([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)).

---

## 9. Security notes

- JWT access tokens (`HS256`, default 15 minutes) plus rotating refresh tokens
  bound to per-device sessions. Refresh secrets are stored hashed; sign-out ends
  one session and sign-out-all revokes every session and bumps `tokenVersion`.
  Bcrypt password hashes are never returned.
- Registration and sign-in give identical answers for unknown addresses and
  wrong passwords; common/breached passwords are refused with a reason; repeated
  failures trigger a per-client lockout; new accounts must confirm their email
  before creating or joining a project.
- Helmet security headers, configurable CORS, request rate limiting, separate
  sign-in limiters, JSON body limits, upload extension allow-list, magic-byte
  checks, parser worker and size/page limits.
- Fail-closed source visibility; no lead override for retrieval of sources that
  do not name the lead's role.
- Recipient payloads never include `withheld` details, reviewer-only alerts or
  reviewer notes.
- Share tokens are stored as a SHA-256 hash only, require the named recipient's
  session, expire and can be revoked. Anonymous opens and acknowledgements are
  refused; audit rows are attributed to the signed-in recipient.
- Clarification rules fail closed: outgoing questions are addressee-only;
  incoming recipient questions only cover items in the live shared handover and
  are answerable/declinable only by project leads or the departing member.
  Person-confirmed evidence is user-scoped to the asker, answerer and leads.
- Handover composition redacts emails, phone numbers, API keys/tokens,
  credentials, private keys, bearer tokens and 12-digit IDs before anything
  reaches a reviewer or recipient.
- Mail verification links go only through `MAIL_PROVIDER` (Brevo/Resend), never
  through the shared outbound webhook. Audit events are written for every
  sensitive read/write; pipeline failures are logged but never expose document
  text.

---

## 10. Known limitations and roadmap

Honest limits of the current backend:

- **No seeded workspace or demo routes.** A new deployment starts empty and
  needs real registration plus a mail transport (or the non-production returned
  link) to confirm accounts.
- **No embeddings/semantic retrieval yet.** Extraction works per chunk; there is
  no vector index (e.g. Qdrant) for cross-document semantic linking.
- **Connectors are synchronised snapshots, not webhooks.** GitHub ingestion is
  capped (25 issues, 15 PRs, 30 commits). A one-minute scheduler re-checks each
  connected source on its own interval (default five minutes; 1–1440
  configurable), but changes below the connector caps and webhook timing are
  not guaranteed. Google Drive uses a supplied OAuth access token rather than a
  full OAuth consent flow, and non-exportable binary formats are skipped.
  Connectors share one server-wide credential (`GITHUB_TOKEN` /
  `GOOGLE_DRIVE_ACCESS_TOKEN`) across projects.
- **Redaction is pattern-based.** Emails, phone numbers, API keys/tokens,
  credentials, private keys and 12-digit IDs are removed; personal names,
  addresses and salary figures are not reliably detected.
- **Background queue is in-process.** Jobs do not survive a crash; stuck jobs
  older than 10 minutes are re-queued on startup, but there is no external
  worker/queue (BullMQ/Redis) yet.
- **Conflict detection is topic-based.** Same-topic decisions are flagged as
  conflicts; it does not attempt semantic entailment or contradiction reasoning
  beyond explicit supersession phrases.
- **Rules-only mode reads labelled lines only.** Without `GEMINI_API_KEY`,
  free-form prose yields no claims; only explicit `Decision:` / `Task:` /
  `Risk:` style lines, CSV rows and checkboxes are extracted.
- **SSO/SCIM, per-document ACLs, and external sharing** are not implemented;
  permissions are project/role/user scoped inside one organisation.
- **Outbound handover notifications are webhook-only and opt-in.** Account
  confirmation mail uses `MAIL_PROVIDER`; handover delivery uses
  `OUTBOUND_WEBHOOK_URL` and records `skipped` when it is empty.
- **Retention/erasure** is soft-delete plus audit history; a formal data
  retention policy and hard-erasure endpoint are future work.

Planned next steps: vector-backed retrieval for cross-source questions,
webhook-driven GitHub/Drive sync, a durable worker, reviewer assignment and
SLA reminders, and organisation-level SSO with audit export.

---

## 11. Project layout

```
backend/
  src/
    app.js                 Express app wiring
    server.js              HTTP server + background queue
    config/env.js          Environment configuration
    models/index.js        Mongoose schemas
    middleware/            Auth, project roles, validation, uploads, errors
    routes/                auth, projects, handovers, clarifications, notifications
    services/
      access/policy.js     Fail-closed visibility rules
      ingest/              Parsers, chunker, GitHub/Drive connectors, pipeline
      ai/                  LLM + heuristic extraction, quote validation
      reconstruction/      Supersession, state, next actions
      handover/            Compose, review workflow, permissions re-check
      queue.js             In-process background job queue
      audit.js             Audit event writer
  tests/                   Vitest + Supertest suites
```
