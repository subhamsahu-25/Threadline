import { expect } from '@playwright/test';

export const PASSWORD = 'Threadline#2026';
export const PROJECT_KEY = 'ATLAS';
export const PROJECT_NAME = 'Project Atlas - Billing Service Migration';

export const USERS = {
  lead: { name: 'Subham Sahu', email: 'e2e.lead@example.com' },
  outgoing: { name: 'Rohan Mehta', email: 'e2e.rohan@example.com' },
  recipient: { name: 'Ananya Rao', email: 'e2e.ananya@example.com' },
  observer: { name: 'Vikram Nair', email: 'e2e.vikram@example.com' },
};

function dayIso(offsetDays) {
  const date = new Date();
  date.setUTCHours(12, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function documents() {
  const day = (offset) => dayIso(offset);
  return [
    {
      name: 'kickoff-notes.md',
      sensitivity: 'internal',
      visibility: { scope: 'project', roles: [], users: [] },
      content: `# Project Atlas - Kickoff notes

## Scope and goals
Decision: Move the billing ledger to a modular service so invoice generation can scale independently. (date: ${day(-92)}, status: active)
Milestone: Beta migration complete by ${day(26)}. (date: ${day(-92)}, status: planned)
Risk: The finance reconciliation job depends on an undocumented legacy stored procedure. (date: ${day(-92)}, status: open)
Dependency: The payments team must ship settlement webhook v2 before beta. (date: ${day(-92)}, status: open)

## Open items
Open question: Do we need to migrate invoices older than 24 months? (date: ${day(-92)}, status: open)
Task: Write the invoice data backfill script (owner: Rohan Mehta, due: ${day(1)}, status: open)
Task: Publish the migration runbook (status: open)
`,
    },
    {
      name: 'architecture-decisions.md',
      sensitivity: 'internal',
      visibility: { scope: 'project', roles: [], users: [] },
      content: `# Architecture decisions - Atlas

## Database choice
Decision: Use PostgreSQL for the new ledger tables. (date: ${day(-78)}, status: active)
Decision: Stay on MySQL for the ledger until the next quarter and revisit PostgreSQL after the beta; this supersedes the earlier PostgreSQL-only plan. (date: ${day(-30)}, status: active)
Risk: Dual-writing to MySQL and PostgreSQL will cause reconciliation drift during the transition. (date: ${day(-30)}, status: open)

## API versioning
Decision: Freeze the public invoice API at v1 for the beta. (date: ${day(-70)}, status: active)
Dependency: The mobile app team needs a stable invoice download endpoint until their next major release. (date: ${day(-70)}, status: open)
`,
    },
    {
      name: 'sprint-board.csv',
      sensitivity: 'internal',
      visibility: { scope: 'project', roles: [], users: [] },
      content: `type,title,owner,due,status
task,Write billing smoke tests,Ananya Rao,${day(-7)},open
task,Add ledger drift alerting,Sana,${day(-11)},open
task,Migrate invoice PDF templates,,${day(6)},open
task,Update on-call documentation,Rohan Mehta,${day(-20)},done
question,Who owns reconciliation alerting after the handover?,,,open
`,
    },
    {
      name: 'incident-review.md',
      sensitivity: 'internal',
      visibility: { scope: 'project', roles: [], users: [] },
      content: `# Incident review - API release window

## API versioning
Decision: Introduce v2 invoice endpoints before the beta. (date: ${day(-30)}, status: active)
Risk: The v2 change breaks invoice downloads in the current mobile client until a new app release ships. (date: ${day(-30)}, status: open)

## Reconciliation
Open question: Who owns the reconciliation drift alerting after Rohan leaves? (date: ${day(-30)}, status: open)
Task: Record a runbook walkthrough with Rohan before their last day (owner: Subham Sahu, due: ${day(-5)}, status: open)
`,
    },
    {
      name: 'handover-notes.txt',
      sensitivity: 'internal',
      visibility: { scope: 'roles', roles: ['lead', 'contributor'], users: [] },
      content: `# Rohan's handover notes

## Payment provider
Decision: Continue with Razorpay for the beta and review the enterprise contract after launch. (date: ${day(-29)}, status: active)
Dependency: Finance must approve the vendor contract before the beta launch. (date: ${day(-29)}, status: open)
Task: Send the vendor security questionnaire to finance (owner: Rohan Mehta, due: ${day(-4)}, status: open)
Task: Hand over the Grafana dashboard access (owner: Rohan Mehta, status: open)
`,
    },
    {
      name: 'vendor-contract-summary.md',
      sensitivity: 'confidential',
      visibility: { scope: 'roles', roles: ['lead'], users: [] },
      content: `# Vendor contract summary - restricted

## Vendor risk
Risk: The Razorpay enterprise contract auto-renews with a 22 percent price increase if it is not renegotiated before ${day(12)}. (date: ${day(-25)}, status: open)
Decision: Renegotiate the Razorpay contract before renewal instead of accepting auto-renewal. (date: ${day(-25)}, status: active)
Task: Prepare the negotiation brief for the CFO (owner: Subham Sahu, due: ${day(-1)}, status: open)
`,
    },
  ];
}

function mimeFor(name) {
  if (name.endsWith('.md')) return 'text/markdown';
  if (name.endsWith('.csv')) return 'text/csv';
  return 'text/plain';
}

function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

async function bodyOf(response, label) {
  if (!response.ok()) {
    throw new Error(`${label} failed with ${response.status()}: ${await response.text()}`);
  }
  return response.json();
}

async function ensureUser(request, user) {
  const existing = await request.post('/api/auth/login', {
    data: { email: user.email, password: PASSWORD },
  });
  if (existing.ok()) return existing.json();

  const registered = await request.post('/api/auth/register', {
    data: { name: user.name, email: user.email, password: PASSWORD },
  });
  const registration = await bodyOf(registered, `register ${user.email}`);
  if (!registration.verificationUrl) {
    throw new Error(`No confirmation link was returned for ${user.email}`);
  }
  const token = new URL(registration.verificationUrl).searchParams.get('token');
  await bodyOf(
    await request.post('/api/auth/verify-email', { data: { token } }),
    `verify ${user.email}`,
  );
  return bodyOf(
    await request.post('/api/auth/login', {
      data: { email: user.email, password: PASSWORD },
    }),
    `login ${user.email}`,
  );
}

async function listSources(request, token, projectId) {
  const response = await bodyOf(
    await request.get(`/api/projects/${projectId}/sources`, {
      headers: authHeader(token),
    }),
    'list sources',
  );
  return response.sources || [];
}

async function waitForSources(request, token, projectId, expectedNames) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const sources = await listSources(request, token, projectId);
    const byName = new Map(sources.map((source) => [source.name, source]));
    const relevant = expectedNames.map((name) => byName.get(name)).filter(Boolean);
    if (relevant.some((source) => source.status === 'failed')) {
      throw new Error(`Source ingestion failed: ${relevant.map((source) => source.name).join(', ')}`);
    }
    if (
      relevant.length === expectedNames.length &&
      relevant.every((source) => source.status === 'ready')
    ) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('Source ingestion did not finish in two minutes');
}

async function uploadDocuments(request, token, projectId) {
  const docs = documents();
  const existing = new Set(
    (await listSources(request, token, projectId)).map((source) => source.name),
  );
  for (const document of docs) {
    if (existing.has(document.name)) continue;
    const response = await request.post(`/api/projects/${projectId}/sources/upload`, {
      headers: authHeader(token),
      multipart: {
        files: {
          name: document.name,
          mimeType: mimeFor(document.name),
          buffer: Buffer.from(document.content, 'utf8'),
        },
        sensitivity: document.sensitivity,
        visibility: JSON.stringify(document.visibility),
      },
    });
    if (!response.ok()) {
      throw new Error(
        `upload ${document.name} failed with ${response.status()}: ${await response.text()}`,
      );
    }
  }
  await waitForSources(
    request,
    token,
    projectId,
    docs.map((document) => document.name),
  );
}

export async function ensureWorkspace(request) {
  const accounts = {};
  for (const [key, user] of Object.entries(USERS)) {
    accounts[key] = await ensureUser(request, user);
  }

  let projects = [];
  projects = (await bodyOf(
    await request.get('/api/projects', {
      headers: authHeader(accounts.lead.accessToken),
    }),
    'list projects',
  )).projects || [];

  let project = projects.find((entry) => entry.key === PROJECT_KEY);
  if (!project) {
    const created = await bodyOf(
      await request.post('/api/projects', {
        headers: authHeader(accounts.lead.accessToken),
        data: {
          key: PROJECT_KEY,
          name: PROJECT_NAME,
          description: 'Billing service migration handover between the platform team and its successor.',
          members: [
            { email: USERS.outgoing.email, role: 'contributor' },
            { email: USERS.recipient.email, role: 'contributor' },
            { email: USERS.observer.email, role: 'observer' },
          ],
          transition: {
            outgoingUserId: accounts.outgoing.user.id,
            outgoingName: USERS.outgoing.name,
            plannedDepartureAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          },
        },
      }),
      'create project',
    );
    project = created.project;
  }

  await uploadDocuments(request, accounts.lead.accessToken, project.id);
  return { project, accounts };
}

export async function loginViaForm(page, email) {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
}

export async function openAtlas(page) {
  const card = page.locator('#main').getByRole('link', { name: new RegExp(PROJECT_NAME, 'i') });
  await expect(card).toBeVisible();
  await card.click();
  await expect(page).toHaveURL(/\/projects\/[a-f0-9]{24}$/i);
}

export async function enterAsLead(page, request) {
  const workspace = await ensureWorkspace(request);
  await loginViaForm(page, USERS.lead.email);
  await openAtlas(page);
  return workspace;
}
