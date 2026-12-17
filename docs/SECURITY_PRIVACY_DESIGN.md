# Privacy, Security, Accessibility and Responsible Design — Round 3

How Threadline handles the data it is trusted with, and the design choices
that keep a handover honest.

---

## 1. Privacy

- **No seeded demo data or accounts.** The running app starts empty; people register with email and password and confirm their address. Test fixtures, documentation examples and screenshots use fictional names and synthetic documents. No real workplace documents, chats or credentials are used anywhere in the repository or the hosted deployment.
- **No data leaves the system except to the configured extraction model.**
  Ingested text is sent to the Gemini API when `GEMINI_API_KEY` is set, for
  structured extraction only; nothing is stored with the model provider.
  Without a key, extraction stays fully local and deterministic. Before any
  text is sent it goes through the same redaction pass used for handovers, and
  each source carries an external-AI policy: ordinary sources use the model by
  default, while confidential sources stay on the local deterministic
  extractor unless a lead explicitly allows the model. The flag is shown in
  the source detail and every change is audited.
- **Prompt injection is treated as data.** The chunk and its context live in
  one data block whose tag is a fresh random value for every request, and any
  tag-like delimiter copied from the document is removed before the request.
  Text that looks like an instruction is flagged, starts pending, and needs a
  person to accept it before a recipient can see it.
- **Recipients see the minimum.** Recipient payloads never contain withheld
  details, reviewer notes, reviewer-only alerts or the text of sources they
  cannot read.
- **Retention is explicit.** Sources are soft-deleted with revisions kept so
  history can be reconstructed; a formal retention policy and hard-erasure
  endpoint are future work (listed as a limitation, not claimed).
- **Secrets are never committed.** `backend/.env` is gitignored; `backend/.env.example` contains placeholders only. `scripts/check-secrets.mjs` scans every tracked file, including compressed fixtures, for credential-shaped values and fails if a non-example env file is tracked.

### Data flow to the extraction model

1. The source's sensitivity and external-AI policy are checked first. A
   confidential source with no explicit allowance never calls the provider;
   the local deterministic extractor runs instead.
2. The chunk and up to 600 characters of preceding context pass through
   `redactText`, which replaces credentials, API keys, tokens, private keys,
   bearer tokens, connection strings, webhook URLs, emails, phone numbers,
   card numbers, Aadhaar-like numbers and PANs with typed `[REDACTED: …]`
   markers. Unlabelled numbers are left alone unless a checksum (Luhn or
   Verhoeff) or a nearby label justifies redaction.
3. The redacted context and chunk are placed inside a single data block whose
   tag is a new random value for each request. Any `<source_document>` or
   matching delimiter copied from the document is removed first, so document
   text cannot close the block.
4. Only the redacted text leaves the server. A quote that comes back with a
   typed marker is mapped back onto the original document, so the evidence
   stays verifiable without the secret ever leaving the system.
5. Model output is schema-validated, and items that look like instructions are
   flagged for review rather than trusted.

## 2. Security

- **Authentication:** bcrypt-hashed passwords (cost 12) and HS256-pinned JWT
  access tokens with a default 15-minute lifetime (`JWT_ACCESS_EXPIRES_IN`).
  Login responses never include hashes. Each sign-in creates a `Session` row
  with a random `jti` and a refresh token made of that id plus a random secret;
  only the secret's SHA-256 hash is stored. Refresh tokens rotate on every use
  and a mismatch revokes the session. Signing out ends only that browser;
  "sign out everywhere" revokes every session and bumps `tokenVersion`. The
  browser stores both tokens under `threadline.token` and
  `threadline.refresh`.
- **Account protection:** unknown addresses pay the same bcrypt comparison as
  known ones, registration answers identically for new and existing
  addresses, and repeated failures lock an account temporarily with an
  audit event and an in-app notice. New passwords are checked against a
  breached-password list, character variety and name/address reuse.
- **Registration policy:** registration mode is configurable (`REGISTRATION_MODE`); local development defaults to open, production defaults to invite-only unless changed. `REGISTRATION_INVITE_CODES` and `REGISTRATION_EMAIL_DOMAINS` narrow it further, and an invite entry may bind one address as `CODE:alice@example.com` so forwarding the code does not admit anybody else.
- **Email verification:** new accounts start unconfirmed and hold no project
  access. Registration issues a signed, expiring link (`EMAIL_VERIFICATION_TTL_HOURS`)
  naming both the account and the address; verifying requires the signed token
  to match the address on the account. A lead cannot add an unconfirmed
  account to a project, and the people screen shows the confirmation state
  before the add is attempted.
- **Session token storage (accepted residual risk):** the browser keeps the
  access and refresh tokens in `localStorage` under `threadline.token` and
  `threadline.refresh`. An HttpOnly, Secure, SameSite=Lax cookie with a CSRF
  token would stop injected script from reading them; this build keeps the
  bearer flow and documents the gap instead of shipping a half-migrated cookie
  path that would still read the local tokens. What bounds the exposure: the
  frontend CSP allows scripts only from the app's own origin (`script-src 'self'`),
  every session is individually revocable and listed under "Your devices",
  access tokens expire after 15 minutes by default, refresh tokens expire after
  `REFRESH_TOKEN_TTL_DAYS` (30 default) and rotate on use, and "sign out
  everywhere" bumps `tokenVersion`. Script that already executes in the page
  can still read the tokens; cookie plus CSRF is the next step.
- **Transport and headers:** Helmet security headers on every response,
  including a strict API CSP (`default-src 'none'`, `frame-ancestors 'none'`,
  `form-action 'none'`, no referrer); configurable CORS allow-list; JSON body
  limits.
- **Abuse limits:** request rate limiting, separate per-IP and per-email
  sign-in limiters that ignore successful attempts, upload extension
  allow-list and size caps.
- **Fail-closed access model:** visibility is computed from
  `sourceVisibleTo` (project / roles / users scopes) at read time. Unknown
  scopes, soft-deleted sources and unresolvable evidence all resolve to
  hidden. A claim is included only when *every* citation resolves to a
  readable source, so restricted content cannot be inferred from included
  claims.
- **Share links:** recipient-bound, expiring (`SHARE_TTL_DAYS`, 7 days
  default), hashed at rest, revocable, and still require a valid session for
  the named recipient. There is no anonymous public share exception: an
  anonymous or wrong-account open is refused with `403`. Share-link views and
  acknowledgements are audited with `channel: share_link`, view events are
  de-duplicated hourly, and explicit opens increment the open counter atomically.
  Every recipient open re-checks live visibility.
- **Auditability:** every sensitive read and write (project, source,
  document, handover, authentication) writes an audit event with actor,
  action, target, IP and user agent. Leads can inspect the full trail via
  `GET /api/projects/:projectId/audit`.
- **Safe logging:** pipeline failures are logged without exposing document
  text.
- **Deployment:** production secrets live only in the hosting platform's
  environment configuration; the database is network-scoped to the backend.

Known, accepted limitations (also in the README): confirmation mail is optional and requires a configured provider (Brevo or Resend; a webhook may also be used for outbound notifications). When mail is not configured, a non-production server returns a local confirmation link so development can proceed; a production deployment without mail cannot confirm new accounts. The invite/domain gate and the fact that new accounts start with no project access bound exposure. Session revocation is per-device, so a lost device must use "sign out everywhere" (or wait for the refresh token default of 30 days and access token default of 15 minutes to expire). The background queue is in-process, so a crash loses queued jobs. Handover
composition runs a redaction pass over statements, quotes, alerts and
recommendations (emails, phone numbers, API keys and provider tokens, JWTs,
bearer tokens, private keys, connection strings, webhook URLs, passwords and
other named credentials, card numbers and 12-digit national IDs with a label
or a valid checksum).

## 3. Accessibility

What the current build does:

- Semantic HTML structure with a single `h1` per screen and real headings
  for document outline.
- Keyboard-operable account and workspace menus, closing on Escape and outside
  pointer events.
- Visible focus states, 44px+ touch targets on mobile, and responsive
  layouts checked at 390×844 during the earlier browser pass and covered in
  part by Playwright.
- Colour-coded states always pair colour with text labels or icons, not
  colour alone.

What it does not yet do (stated honestly): a full WCAG 2.1 AA audit has not
been performed; mobile drawer focus trapping is partial and covered only by one
Playwright test; the last full axe-core pass predates the latest visual refresh
and needs to be re-run against the current frontend (see
[`TESTING_NOTES.md`](TESTING_NOTES.md)).

## 4. Responsible design

- **Human approval is mandatory.** A handover stays a draft until a
  reviewer edits, accepts or rejects items and explicitly approves. Nothing
  is shared automatically, and approval never grants access to an underlying
  source.
- **Uncertainty is labelled, never hidden.** Conflicting decisions, ownership
  gaps, unverified claims and stale items are surfaced as first-class states
  (`conflicting_decisions`, `ownership_gap`, unverified) and reduce the
  readiness score. Missing evidence is shown as missing — the system never
  presents a guess as fact.
- **Generated content is bounded by evidence.** Every extracted item must
  quote the source verbatim; quotes are validated against the source text
  with character offsets, and items that fail validation are excluded from
  handovers until a human resolves them.
- **Automation does not override access.** The AI layer only sees chunks the
  system already holds; the permission filter is applied downstream of
  extraction at read time, so revoking access removes items even from
  already-shared handovers.
- **No dark patterns.** Withheld content is reported as counts by reason;
  the product never reveals protected details to demonstrate that it could.
