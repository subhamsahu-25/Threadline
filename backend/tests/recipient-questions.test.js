import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auth, app, idOf, request, seed, startDb, stopDb, tokenOf, whenIdle } from './helpers.js';
import { Claim, Clarification, Source } from '../src/models/index.js';

const LEAD = 'subham@threadline.demo';
const OUTGOING = 'rohan@threadline.demo';
const INCOMING = 'ananya@threadline.demo';
const OBSERVER = 'vikram@threadline.demo';

describe('questions from the incoming member', () => {
  let seeded;
  let projectId;
  let leadToken;
  let outgoingToken;
  let incomingToken;
  let observerToken;
  let leadId;
  let outgoingId;
  let incomingId;

  beforeAll(async () => {
    await startDb();
  });

  afterAll(async () => {
    await stopDb();
  });

  beforeEach(async () => {
    seeded = await seed();
    await whenIdle();
    projectId = seeded.project.id;
    leadToken = tokenOf(seeded, LEAD);
    outgoingToken = tokenOf(seeded, OUTGOING);
    incomingToken = tokenOf(seeded, INCOMING);
    observerToken = tokenOf(seeded, OBSERVER);
    leadId = idOf(seeded, LEAD);
    outgoingId = idOf(seeded, OUTGOING);
    incomingId = idOf(seeded, INCOMING);
  });

  async function shareHandoverForIncoming(matches) {
    const created = await request(app)
      .post('/api/handovers')
      .set(auth(leadToken))
      .send({ projectId, recipientId: incomingId });
    expect(created.status).toBe(201);
    const handover = created.body.handover;
    const items = matches.map((match) => {
      const item = handover.items.find(
        (entry) =>
          entry.statement.includes(match) && (entry.citations || []).length > 0,
      );
      expect(item, `handover item matching "${match}"`).toBeTruthy();
      return item;
    });
    await request(app)
      .post(`/api/handovers/${handover.id}/submit`)
      .set(auth(leadToken))
      .expect(200);
    await request(app)
      .post(`/api/handovers/${handover.id}/approve`)
      .set(auth(leadToken))
      .send({})
      .expect(200);
    const shared = await request(app)
      .post(`/api/handovers/${handover.id}/share`)
      .set(auth(leadToken))
      .expect(200);
    return { handover, items, shareToken: shared.body.sharePath.split('/').pop() };
  }

  function candidatesFor(token) {
    return request(app)
      .get(`/api/projects/${projectId}/clarifications/candidates`)
      .set(auth(token));
  }

  function askAsIncoming(claimId, prompt) {
    return request(app)
      .post(`/api/projects/${projectId}/clarifications`)
      .set(auth(incomingToken))
      .send({ claimIds: [claimId], prompt });
  }

  async function notificationsFor(token) {
    const response = await request(app)
      .get('/api/notifications')
      .set(auth(token))
      .expect(200);
    return response.body.notifications;
  }

  it('lists every visible shared handover item for the incoming member', async () => {
    const beforeShare = await candidatesFor(incomingToken);
    expect(beforeShare.status).toBe(200);
    expect(beforeShare.body.candidates).toHaveLength(0);
    expect(beforeShare.body.canAsk).toBe(false);

    const { items, shareToken } = await shareHandoverForIncoming([
      'Send the vendor security questionnaire to finance',
      'Hand over the Grafana dashboard access',
    ]);
    const shared = await request(app)
      .get(`/api/handovers/shared/${shareToken}`)
      .set(auth(incomingToken))
      .expect(200);
    expect(shared.body.handover.items.map((entry) => entry.claimId)).toEqual(
      expect.arrayContaining(items.map((entry) => entry.claimId)),
    );

    const afterShare = await candidatesFor(incomingToken);
    expect(afterShare.status).toBe(200);
    expect(afterShare.body.canAsk).toBe(true);
    const candidateIds = afterShare.body.candidates.map((entry) => entry.claimId);
    for (const item of items) {
      expect(candidateIds).toContain(item.claimId);
    }
    expect(
      afterShare.body.candidates.every((entry) => entry.kind === 'recipient_question'),
    ).toBe(true);
    expect(
      afterShare.body.candidates.some((entry) => entry.claim?.type === 'task'),
    ).toBe(true);
    const serialized = JSON.stringify(afterShare.body);
    expect(serialized).not.toContain('22 percent');
    expect(serialized).not.toContain('negotiation brief for the CFO');
  });

  it('sends an incoming question to the admin and departing member together', async () => {
    const { handover, items } = await shareHandoverForIncoming(['Hand over the Grafana dashboard access']);
    const prompt = 'Who holds the Grafana admin key after the move?';
    const asked = await askAsIncoming(items[0].claimId, prompt);
    expect(asked.status).toBe(201);
    const clarification = asked.body.clarifications[0];
    expect(clarification.kind).toBe('recipient_question');
    expect(clarification.askedBy).toBe(incomingId);
    expect(clarification.prompt).toBe(prompt);
    expect(clarification.answerers).toEqual(expect.arrayContaining([leadId, outgoingId]));
    expect(String(clarification.askedOf)).toBe(outgoingId);
    expect(clarification.handoverId).toBe(handover.id);

    const stored = await Clarification.findById(clarification.id).lean();
    expect(stored.kind).toBe('recipient_question');
    expect(stored.answerers.map(String)).toEqual(expect.arrayContaining([leadId, outgoingId]));

    for (const token of [leadToken, outgoingToken]) {
      const notices = await notificationsFor(token);
      expect(notices.some((entry) => entry.type === 'clarification.asked')).toBe(true);
    }
    expect(
      (await notificationsFor(observerToken)).some((entry) => entry.type === 'clarification.asked'),
    ).toBe(false);
    expect(
      (await notificationsFor(incomingToken)).some((entry) => entry.type === 'clarification.asked'),
    ).toBe(false);

    const mine = await request(app)
      .get('/api/clarifications')
      .set(auth(incomingToken))
      .expect(200);
    const row = mine.body.clarifications.find((entry) => entry.id === clarification.id);
    expect(row).toBeTruthy();
    expect(row.prompt).toBe(prompt);
    expect(row.claim?.statement).toContain('Grafana');

    const leadMine = await request(app)
      .get('/api/clarifications')
      .set(auth(leadToken))
      .expect(200);
    expect(leadMine.body.clarifications.some((entry) => entry.id === clarification.id)).toBe(true);

    const team = await request(app)
      .get(`/api/clarifications?projectId=${projectId}`)
      .set(auth(leadToken))
      .expect(200);
    expect(team.body.clarifications.some((entry) => entry.id === clarification.id)).toBe(true);
  });

  it('lets the departing member answer, shows the answer to the incoming asker, and leaves the item unchanged', async () => {
    const { items } = await shareHandoverForIncoming(['Send the vendor security questionnaire to finance']);
    const claimId = items[0].claimId;
    const before = await Claim.findById(claimId).lean();
    const asked = await askAsIncoming(claimId, 'Which finance contact should I send this to?');
    expect(asked.status).toBe(201);
    const clarificationId = asked.body.clarifications[0].id;

    const observerAttempt = await request(app)
      .post(`/api/clarifications/${clarificationId}/answer`)
      .set(auth(observerToken))
      .send({ answer: 'Not the observer' });
    expect(observerAttempt.status).toBe(403);

    const answered = await request(app)
      .post(`/api/clarifications/${clarificationId}/answer`)
      .set(auth(outgoingToken))
      .send({ answer: 'Send it to the finance ops alias.' });
    expect(answered.status).toBe(200);
    const resultClaimId = answered.body.resultClaimId;
    expect(answered.body.clarification.status).toBe('answered');
    expect(answered.body.clarification.answeredByName).toBe('Rohan Mehta');

    const after = await Claim.findById(claimId).lean();
    expect(after.status).toBe(before.status);
    expect(after.ownerName).toBe(before.ownerName);

    const confirmation = await Claim.findById(resultClaimId).lean();
    expect(confirmation.origin).toBe('person_confirmed');
    expect(confirmation.statement).toBe('Send it to the finance ops alias.');
    expect(confirmation.context).toContain('Which finance contact should I send this to?');

    const confirmationSource = await request(app)
      .get(`/api/projects/${projectId}/sources/${answered.body.sourceId}`)
      .set(auth(incomingToken));
    expect(confirmationSource.status).toBe(200);

    const mine = await request(app)
      .get('/api/clarifications')
      .set(auth(incomingToken))
      .expect(200);
    const row = mine.body.clarifications.find((entry) => entry.id === clarificationId);
    expect(row.status).toBe('answered');
    expect(row.answer).toBe('Send it to the finance ops alias.');
    expect(row.answeredByName).toBe('Rohan Mehta');

    for (const token of [leadToken, incomingToken]) {
      const notices = await notificationsFor(token);
      expect(notices.some((entry) => entry.type === 'clarification.answered')).toBe(true);
    }
    expect(
      (await notificationsFor(outgoingToken)).some(
        (entry) => entry.type === 'clarification.answered',
      ),
    ).toBe(false);
  });

  it('lets a project lead answer an incoming question and notifies the departing member', async () => {
    const { items } = await shareHandoverForIncoming(['Hand over the Grafana dashboard access']);
    const claimId = items[0].claimId;
    const before = await Claim.findById(claimId).lean();
    const asked = await askAsIncoming(claimId, 'Is the Grafana folder shared with the new team?');
    expect(asked.status).toBe(201);
    const clarificationId = asked.body.clarifications[0].id;

    const answered = await request(app)
      .post(`/api/clarifications/${clarificationId}/answer`)
      .set(auth(leadToken))
      .send({ answer: 'Yes, the folder is shared with the payments team.' });
    expect(answered.status).toBe(200);
    expect(answered.body.clarification.answeredByName).toBe('Subham Sahu');
    const confirmation = await Claim.findById(answered.body.resultClaimId).lean();
    expect(confirmation.origin).toBe('person_confirmed');
    expect(confirmation.confirmedByName).toBe('Subham Sahu');

    const after = await Claim.findById(claimId).lean();
    expect(after.status).toBe(before.status);
    expect(after.ownerName).toBe(before.ownerName);

    const confirmationSource = await request(app)
      .get(`/api/projects/${projectId}/sources/${answered.body.sourceId}`)
      .set(auth(incomingToken));
    expect(confirmationSource.status).toBe(200);

    for (const token of [incomingToken, outgoingToken]) {
      const notices = await notificationsFor(token);
      expect(notices.some((entry) => entry.type === 'clarification.answered')).toBe(true);
    }
  });

  it('lets either recipient decline without flagging the handover item', async () => {
    const { items } = await shareHandoverForIncoming(['Hand over the Grafana dashboard access']);
    const claimId = items[0].claimId;
    const asked = await askAsIncoming(claimId, 'Was Grafana access ever audited?');
    expect(asked.status).toBe(201);
    const clarificationId = asked.body.clarifications[0].id;

    const declined = await request(app)
      .post(`/api/clarifications/${clarificationId}/decline`)
      .set(auth(outgoingToken))
      .send({ note: 'Not sure this was ever tracked.' });
    expect(declined.status).toBe(200);
    expect(declined.body.clarification.status).toBe('declined');

    const claim = await Claim.findById(claimId).lean();
    expect(claim.flags || []).not.toContain('clarification_declined');

    const mine = await request(app)
      .get('/api/clarifications')
      .set(auth(incomingToken))
      .expect(200);
    const row = mine.body.clarifications.find((entry) => entry.id === clarificationId);
    expect(row.status).toBe('declined');
    expect(row.declineNote).toBe('Not sure this was ever tracked.');
    const notices = await notificationsFor(incomingToken);
    expect(notices.some((entry) => entry.type === 'clarification.declined')).toBe(true);
  });

  it('refuses items outside the live shared handover boundary and bulk asks', async () => {
    const { items } = await shareHandoverForIncoming(['Hand over the Grafana dashboard access']);
    const claimId = items[0].claimId;

    const confidentialSource = await Source.findOne({
      project: projectId,
      name: 'vendor-contract-summary.md',
    }).lean();
    const hiddenClaim = await Claim.findOne({
      project: projectId,
      source: confidentialSource._id,
    }).lean();

    const hiddenAttempt = await askAsIncoming(hiddenClaim._id, 'What does the vendor contract say?');
    expect(hiddenAttempt.status).toBe(403);
    expect(hiddenAttempt.body.error.details.reason).toBe('outside_recipient_handover');
    expect(await Clarification.countDocuments({ project: projectId })).toBe(0);

    const bulkAttempt = await request(app)
      .post(`/api/projects/${projectId}/clarifications`)
      .set(auth(incomingToken))
      .send({ askForAll: true });
    expect(bulkAttempt.status).toBe(400);

    const notesSourceId = seeded.sources.find((entry) => entry.name === 'handover-notes.txt').id;
    await request(app)
      .patch(`/api/projects/${projectId}/sources/${notesSourceId}`)
      .set(auth(leadToken))
      .send({ visibility: { scope: 'roles', roles: ['lead'], users: [] } })
      .expect(200);

    const afterRevoke = await candidatesFor(incomingToken);
    expect(afterRevoke.status).toBe(200);
    expect(afterRevoke.body.candidates.some((entry) => entry.claimId === claimId)).toBe(false);
    expect(JSON.stringify(afterRevoke.body)).not.toContain('Grafana');

    const revokedAttempt = await askAsIncoming(claimId, 'Can I still ask about this?');
    expect(revokedAttempt.status).toBe(403);
    expect(revokedAttempt.body.error.details.reason).toBe('outside_recipient_handover');
    expect(await Clarification.countDocuments({ project: projectId })).toBe(0);
  });
});
