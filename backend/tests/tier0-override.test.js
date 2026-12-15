import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, auth, idOf, request, seed, startDb, stopDb, tokenOf } from './helpers.js';
import { AuditEvent, Handover, HandoverVersion } from '../src/models/index.js';

const LEAD = 'subham@threadline.demo';
const INCOMING = 'ananya@threadline.demo';

describe('reviewer blockers and documented override', () => {
  let seeded;
  let projectId;
  let leadToken;
  let recipientId;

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
    recipientId = idOf(seeded, INCOMING);
  });

  async function createAndSubmit({ pending = false } = {}) {
    const created = await request(app)
      .post('/api/handovers')
      .set(auth(leadToken))
      .send({ projectId, recipientId });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const handoverId = created.body.handover.id;
    if (pending) {
      const item = created.body.handover.items.find(
        (entry) => entry.decision !== 'pending',
      );
      const marked = await request(app)
        .patch(`/api/handovers/${handoverId}/items/${item.claimId}`)
        .set(auth(leadToken))
        .send({ decision: 'pending', note: 'Waiting on the outgoing owner' });
      expect(marked.status).toBe(200);
    }
    const submitted = await request(app)
      .post(`/api/handovers/${handoverId}/submit`)
      .set(auth(leadToken));
    expect(submitted.status).toBe(200);
    return handoverId;
  }

  it('shows the handover checklist in the reviewer view', async () => {
    const handoverId = await createAndSubmit();
    const detail = await request(app)
      .get(`/api/handovers/${handoverId}`)
      .set(auth(leadToken));
    expect(detail.status).toBe(200);
    expect(detail.body.handover.checklist).toBeTruthy();
    expect(detail.body.handover.checklist.total).toBe(12);
    expect(detail.body.handover.checklist.items).toHaveLength(12);
    expect(detail.body.handover.checklist.gaps.length).toBe(
      detail.body.handover.checklist.total - detail.body.handover.checklist.covered,
    );
  });

  it('refuses approval while items are pending and needs an override reason', async () => {
    const handoverId = await createAndSubmit({ pending: true });

    const blocked = await request(app)
      .post(`/api/handovers/${handoverId}/approve`)
      .set(auth(leadToken))
      .send({});
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.details.pendingClaimIds.length).toBeGreaterThan(0);

    const noReason = await request(app)
      .post(`/api/handovers/${handoverId}/approve`)
      .set(auth(leadToken))
      .send({ override: true, overrideReason: 'skip' });
    expect(noReason.status).toBe(400);

    const shortReason = await request(app)
      .post(`/api/handovers/${handoverId}/approve`)
      .set(auth(leadToken))
      .send({ override: true, overrideReason: 'launch is near' });
    expect(shortReason.status).toBe(400);
  });

  it('records an override with reason, version snapshot and audit event', async () => {
    const handoverId = await createAndSubmit({ pending: true });
    const reason =
      'The departing member asked us to ship before the Friday stakeholder review.';

    const approved = await request(app)
      .post(`/api/handovers/${handoverId}/approve`)
      .set(auth(leadToken))
      .send({ note: 'Approved early', override: true, overrideReason: reason });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.handover.status).toBe('approved');
    expect(approved.body.handover.override.reason).toBe(reason);
    expect(approved.body.handover.override.pendingClaimIds.length).toBeGreaterThan(0);

    const stored = await Handover.findById(handoverId);
    expect(stored.override.reason).toBe(reason);
    expect(stored.reviewNote).toContain('OVERRIDE');

    const version = await HandoverVersion.findOne({ handover: handoverId }).sort({
      version: -1,
    });
    expect(version).toBeTruthy();
    expect(version.snapshot.override.reason).toBe(reason);

    const audit = await AuditEvent.findOne({
      project: projectId,
      action: 'handover.approved_with_override',
    });
    expect(audit).toBeTruthy();
    expect(audit.meta.pendingClaimIds.length).toBeGreaterThan(0);
  });

  it('keeps plain approval available once every item is decided', async () => {
    const handoverId = await createAndSubmit({ pending: true });
    const detail = await request(app)
      .get(`/api/handovers/${handoverId}`)
      .set(auth(leadToken));
    const pendingItems = detail.body.handover.items.filter(
      (item) => item.decision === 'pending',
    );
    for (const item of pendingItems) {
      const decision = await request(app)
        .patch(`/api/handovers/${handoverId}/items/${item.claimId}`)
        .set(auth(leadToken))
        .send({ decision: 'rejected', note: 'Out of scope for this handover' });
      expect(decision.status).toBe(200);
    }
    const approved = await request(app)
      .post(`/api/handovers/${handoverId}/approve`)
      .set(auth(leadToken))
      .send({ note: 'Reviewed' });
    expect(approved.status).toBe(200);
    expect(approved.body.handover.override).toBeFalsy();
  });
});
