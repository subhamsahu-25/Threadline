import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, auth, request, seed, startDb, stopDb, tokenOf } from './helpers.js';
import { AuditEvent, Claim, Document, Evidence } from '../src/models/index.js';

const LEAD = 'subham@threadline.demo';
const OUTGOING = 'rohan@threadline.demo';
const OBSERVER = 'vikram@threadline.demo';
const INCOMING = 'ananya@threadline.demo';

describe('trust and proof surface', () => {
  let seeded;
  let projectId;
  let leadToken;
  let outgoingToken;
  let observerToken;
  let incomingToken;

  beforeAll(async () => {
    await startDb();
  });

  afterAll(async () => {
    await stopDb();
  });

  beforeEach(async () => {
    seeded = await seed();
    projectId = seeded.project.id;
    leadToken = tokenOf(seeded, LEAD);
    outgoingToken = tokenOf(seeded, OUTGOING);
    observerToken = tokenOf(seeded, OBSERVER);
    incomingToken = tokenOf(seeded, INCOMING);
  });

  it('summarizes quotes, sources and per-role coverage for a lead', async () => {
    const response = await request(app)
      .get(`/api/projects/${projectId}/trust`)
      .set(auth(leadToken));
    expect(response.status).toBe(200);
    const trust = response.body.trust;
    expect(trust.quotes.total).toBeGreaterThan(0);
    expect(trust.quotes.passRate).toBeGreaterThanOrEqual(0);
    expect(trust.quotes.passRate).toBeLessThanOrEqual(100);
    expect(trust.sources.total).toBeGreaterThan(0);
    expect(trust.sources.public + trust.sources.team + trust.sources.restricted).toBe(
      trust.sources.total,
    );
    expect(trust.byRole.map((entry) => entry.role)).toEqual([
      'lead',
      'contributor',
      'observer',
      'incoming',
    ]);
    for (const entry of trust.byRole) {
      expect(entry.name).toBeTruthy();
      expect(entry.claims).toBeGreaterThanOrEqual(0);
      expect(entry.sources).toBeGreaterThanOrEqual(0);
    }
    expect(trust.redactions.count).toBeGreaterThanOrEqual(0);
  });

  it('shows each role only what that role can read', async () => {
    const response = await request(app)
      .get(`/api/projects/${projectId}/trust`)
      .set(auth(leadToken));
    const byRole = Object.fromEntries(
      response.body.trust.byRole.map((entry) => [entry.role, entry]),
    );
    expect(byRole.lead.claims).toBeGreaterThanOrEqual(byRole.observer.claims);
    expect(byRole.incoming.claims).toBeLessThanOrEqual(byRole.lead.claims);
    expect(byRole.incoming.incoming).toBe(true);
  });

  it('gives a contributor a trust summary without the full role matrix', async () => {
    const response = await request(app)
      .get(`/api/projects/${projectId}/trust`)
      .set(auth(outgoingToken));
    expect(response.status).toBe(200);
    expect(response.body.trust.byRole).toHaveLength(1);
    expect(response.body.trust.byRole[0].role).toBe('contributor');

    const blocked = await request(app)
      .get(`/api/projects/${projectId}/trust`)
      .set(auth(incomingToken));
    expect(blocked.status).toBe(403);
  });

  it('re-runs quote checks and records drifted evidence as failed', async () => {
    const claim = await Claim.findOne({ project: projectId, retiredAt: null });
    expect(claim).toBeTruthy();
    const document = await Document.findOne({ _id: claim.document });
    expect(document).toBeTruthy();
    const evidence = await Evidence.findOne({ claim: claim._id, validation: { $ne: 'person_confirmed' } });
    expect(evidence).toBeTruthy();
    document.rawText = 'This document no longer contains the quoted sentence.';
    document.chunks = [];
    await document.save();

    const response = await request(app)
      .post(`/api/projects/${projectId}/evidence/recheck`)
      .set(auth(leadToken));
    expect(response.status).toBe(200);
    expect(response.body.recheck.rechecked).toBeGreaterThan(0);
    expect(response.body.recheck.results.failed).toBeGreaterThan(0);

    const refreshed = await Evidence.findById(evidence._id);
    expect(refreshed.validation).toBe('failed');
    expect(refreshed.validationNote).toBeTruthy();

    const audit = await AuditEvent.findOne({
      project: projectId,
      action: 'evidence.rechecked',
    });
    expect(audit).toBeTruthy();
  });

  it('blocks observers from re-running checks', async () => {
    const response = await request(app)
      .post(`/api/projects/${projectId}/evidence/recheck`)
      .set(auth(observerToken));
    expect(response.status).toBe(403);
  });
});
