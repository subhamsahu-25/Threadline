import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, auth, idOf, request, seed, startDb, stopDb, tokenOf } from './helpers.js';
import { AuditEvent, Source } from '../src/models/index.js';

const LEAD = 'subham@threadline.demo';
const INCOMING = 'ananya@threadline.demo';
const OUTGOING = 'rohan@threadline.demo';

describe('source access labels, recipient preview and grant toggle', () => {
  let seeded;
  let projectId;
  let leadToken;
  let leadId;
  let incomingId;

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
    leadId = idOf(seeded, LEAD);
    incomingId = idOf(seeded, INCOMING);
  });

  async function restrictAllToLead() {
    for (const source of seeded.sources) {
      const updated = await request(app)
        .patch(`/api/projects/${projectId}/sources/${source.id}`)
        .set(auth(leadToken))
        .send({ visibility: { scope: 'users', users: [leadId] } });
      expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    }
  }

  async function createDraft() {
    const created = await request(app)
      .post('/api/handovers')
      .set(auth(leadToken))
      .send({ projectId, recipientId: incomingId });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return created.body.handover;
  }

  it('labels each source visibility as Public, Team or Restricted', async () => {
    const sourceId = seeded.sources[0].id;
    const read = async () => {
      const response = await request(app)
        .get(`/api/projects/${projectId}/sources/${sourceId}`)
        .set(auth(leadToken));
      expect(response.status).toBe(200);
      return response.body.source;
    };

    expect((await read()).accessLabel).toBe('Public');

    await request(app)
      .patch(`/api/projects/${projectId}/sources/${sourceId}`)
      .set(auth(leadToken))
      .send({ visibility: { scope: 'roles', roles: ['lead', 'contributor'] } })
      .expect(200);
    expect((await read()).accessLabel).toBe('Team');

    await request(app)
      .patch(`/api/projects/${projectId}/sources/${sourceId}`)
      .set(auth(leadToken))
      .send({ visibility: { scope: 'users', users: [leadId] } })
      .expect(200);
    expect((await read()).accessLabel).toBe('Restricted');
  });

  it('previews which sources the recipient can read', async () => {
    const handover = await createDraft();
    await restrictAllToLead();

    const preview = await request(app)
      .get(`/api/handovers/${handover.id}/recipient-preview`)
      .set(auth(leadToken));
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const body = preview.body.preview;
    expect(body.sources.length).toBeGreaterThan(0);
    expect(body.sources.every((entry) => entry.accessLabel === 'Restricted')).toBe(true);
    expect(body.sources.every((entry) => entry.recipientCanRead === false)).toBe(true);
    expect(body.counts.restricted).toBe(body.sources.length);
    expect(body.counts.itemRestricted).toBeGreaterThan(0);

    const denied = await request(app)
      .get(`/api/handovers/${handover.id}/recipient-preview`)
      .set(auth(tokenOf(seeded, INCOMING)));
    expect(denied.status).toBe(403);
  });

  it('grants the incoming recipient access to restricted sources and can undo it', async () => {
    const handover = await createDraft();
    await restrictAllToLead();

    const granted = await request(app)
      .post(`/api/handovers/${handover.id}/grant-recipient-access`)
      .set(auth(leadToken))
      .send({ enabled: true });
    expect(granted.status, JSON.stringify(granted.body)).toBe(200);
    expect(granted.body.granted.length).toBeGreaterThan(0);
    expect(granted.body.sources.every((entry) => entry.recipientCanRead)).toBe(true);

    const stored = await Source.findOne({ _id: seeded.sources[0].id });
    expect(stored.visibility.users.map(String)).toContain(incomingId);

    const preview = await request(app)
      .get(`/api/handovers/${handover.id}/recipient-preview`)
      .set(auth(leadToken));
    expect(preview.body.preview.counts.restricted).toBe(0);

    const audit = await AuditEvent.findOne({
      project: projectId,
      action: 'handover.access_granted',
    });
    expect(audit).toBeTruthy();
    expect(audit.meta.grantedCount).toBeGreaterThan(0);

    const revoked = await request(app)
      .post(`/api/handovers/${handover.id}/grant-recipient-access`)
      .set(auth(leadToken))
      .send({ enabled: false });
    expect(revoked.status).toBe(200);
    expect(revoked.body.revoked.length).toBeGreaterThan(0);

    const after = await Source.findOne({ _id: seeded.sources[0].id });
    expect(after.visibility.users.map(String)).not.toContain(incomingId);
  });

  it('reserves preview and the grant toggle for the author or a lead', async () => {
    const handover = await createDraft();
    await restrictAllToLead();

    for (const email of [INCOMING, OUTGOING]) {
      const preview = await request(app)
        .get(`/api/handovers/${handover.id}/recipient-preview`)
        .set(auth(tokenOf(seeded, email)));
      expect(preview.status).toBe(403);
      const grant = await request(app)
        .post(`/api/handovers/${handover.id}/grant-recipient-access`)
        .set(auth(tokenOf(seeded, email)))
        .send({ enabled: true });
      expect(grant.status).toBe(403);
    }
  });
});
