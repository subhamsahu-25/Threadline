import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, auth, request, seed, startDb, stopDb, tokenOf } from './helpers.js';

const LEAD = 'subham@threadline.demo';
const OUTGOING = 'rohan@threadline.demo';
const OBSERVER = 'vikram@threadline.demo';

describe('tier 0 clarification risk and testimony', () => {
  let seeded;
  let projectId;
  let leadToken;
  let outgoingToken;
  let observerToken;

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
  });

  async function candidates() {
    const response = await request(app)
      .get(`/api/projects/${projectId}/clarifications/candidates`)
      .set(auth(leadToken))
      .expect(200);
    return response.body;
  }

  async function ask(claimIds) {
    const response = await request(app)
      .post(`/api/projects/${projectId}/clarifications`)
      .set(auth(leadToken))
      .send({ claimIds })
      .expect(201);
    return response.body.clarifications[0];
  }

  it('ranks every candidate P1 to P3 with a risk score and dependent count', async () => {
    const result = await candidates();
    expect(result.candidates.length).toBeGreaterThan(0);
    for (const candidate of result.candidates) {
      expect(['P1', 'P2', 'P3']).toContain(candidate.priority);
      expect(candidate.riskScore).toBeGreaterThanOrEqual(0);
      expect(candidate.riskScore).toBeLessThanOrEqual(10);
      expect(candidate.dependentCount).toBeGreaterThanOrEqual(0);
      expect(Array.isArray(candidate.riskReasons)).toBe(true);
      expect(candidate.riskReasons.length).toBeGreaterThan(0);
    }
    const conflicts = result.candidates.filter((entry) => entry.kind === 'conflict');
    if (conflicts.length > 0) {
      expect(conflicts[0].priority).toBe('P1');
    }
  });

  it('lets the addressee draft an answer without an AI key', async () => {
    const result = await candidates();
    const target = result.candidates.find(
      (entry) => entry.kind === 'missing_owner' && entry.askable && !entry.clarificationId,
    );
    expect(target).toBeTruthy();
    const clarification = await ask([target.claimId]);

    const draft = await request(app)
      .post(`/api/clarifications/${clarification.id}/draft`)
      .set(auth(outgoingToken));
    expect(draft.status).toBe(200);
    expect(draft.body.source).toBe('template');
    expect(typeof draft.body.draft).toBe('string');
    expect(draft.body.draft.length).toBeGreaterThan(5);

    const forbidden = await request(app)
      .post(`/api/clarifications/${clarification.id}/draft`)
      .set(auth(observerToken));
    expect([403, 404]).toContain(forbidden.status);
  });

  it('treats the answer as a cited confirmation source', async () => {
    const result = await candidates();
    const target = result.candidates.find(
      (entry) => entry.kind === 'missing_owner' && entry.askable && !entry.clarificationId,
    );
    expect(target).toBeTruthy();
    const clarification = await ask([target.claimId]);

    const answered = await request(app)
      .post(`/api/clarifications/${clarification.id}/answer`)
      .set(auth(outgoingToken))
      .send({ answer: target.answerOptions[0] })
      .expect(200);

    const resultClaimId = answered.body.resultClaimId;
    expect(resultClaimId).toBeTruthy();

    const claims = await request(app)
      .get(`/api/projects/${projectId}/claims?limit=100`)
      .set(auth(leadToken))
      .expect(200);
    const claim = claims.body.claims.find((entry) => entry.id === resultClaimId);
    expect(claim).toBeTruthy();
    expect(claim.origin).toBe('person_confirmed');
    expect(claim.citations).toHaveLength(1);
    expect(claim.citations[0].sourceKind).toBe('confirmation');
    expect(claim.citations[0].validation).toBe('person_confirmed');
    expect(claim.corroboration).toEqual({
      grade: 'single',
      sourceCount: 1,
      verifiedCount: 1,
    });
    expect(claim.authority.value).toBe(90);
  });
});
