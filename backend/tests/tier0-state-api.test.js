import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, auth, request, seed, startDb, stopDb, tokenOf } from './helpers.js';
import { Claim, Document, Evidence } from '../src/models/index.js';
import { decorateClaim } from '../src/services/projectState.js';

const LEAD = 'subham@threadline.demo';

describe('tier 0 evidence surface', () => {
  let seeded;
  let projectId;
  let leadToken;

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
  });

  function getState() {
    return request(app).get(`/api/projects/${projectId}/state`).set(auth(leadToken));
  }

  it('adds the twelve-item checklist to the project state', async () => {
    const response = await getState();
    expect(response.status).toBe(200);
    const checklist = response.body.checklist;
    expect(checklist.total).toBe(12);
    expect(checklist.items).toHaveLength(12);
    expect(['Complete', 'Strong', 'Gaps', 'Missing']).toContain(checklist.grade);
    expect(checklist.score).toBeGreaterThanOrEqual(0);
    expect(checklist.score).toBeLessThanOrEqual(100);
    expect(response.body.summary.checklistScore).toBe(checklist.score);
  });

  it('lists decision evolution for topics with more than one version', async () => {
    const sourceId = seeded.sources[0].id;
    const rawText = 'Billing provider decision notes';
    const document = await Document.create({
      project: projectId,
      source: sourceId,
      kind: 'note',
      title: 'Billing notes',
      path: 'billing-notes.md',
      mime: 'text/plain',
      rawText,
      chunks: [{ index: 0, text: rawText, start: 0, end: rawText.length }],
    });
    const base = {
      project: projectId,
      source: sourceId,
      document: document._id,
      type: 'decision',
      topic: 'Billing provider',
      topicKey: 'billing-provider',
      statementKey: 'billing-a',
    };
    const versions = [
      [
        'Use Stripe for billing',
        new Date('2026-09-01T00:00:00Z'),
        'superseded',
        'billing-a',
      ],
      [
        'Use Razorpay for billing',
        new Date('2026-10-01T00:00:00Z'),
        'superseded',
        'billing-b',
      ],
      [
        'Use Razorpay with international cards',
        new Date('2026-11-01T00:00:00Z'),
        'active',
        'billing-c',
      ],
    ];
    for (const [statement, occurredAt, status, statementKey] of versions) {
      const claim = await Claim.create({
        ...base,
        statement,
        statementKey,
        status,
        occurredAt,
      });
      await Evidence.create({
        project: projectId,
        claim: claim._id,
        source: sourceId,
        document: document._id,
        quote: rawText,
        charStart: 0,
        charEnd: rawText.length,
        validation: 'exact',
      });
    }

    const response = await getState();
    expect(response.status).toBe(200);
    const topic = response.body.evolution.topics.find(
      (entry) => entry.topicKey === 'billing-provider',
    );
    expect(topic).toBeTruthy();
    expect(topic.versionCount).toBe(3);
    expect(topic.versions.map((version) => version.change)).toEqual([
      'introduced',
      'revised',
      'revised',
    ]);
  });

  it('exposes corroboration grading on decorated claims', () => {
    const decorated = decorateClaim(
      {
        _id: 'c1',
        type: 'decision',
        statement: 'Use Postgres',
        topic: 'Storage',
        topicKey: 'storage',
        status: 'active',
        state: 'confirmed',
        confidence: 0.8,
        sensitivity: 'internal',
        source: 's1',
        flags: [],
        evidenceCount: 2,
        verifiedEvidenceCount: 2,
      },
      new Map([
        [
          'c1',
          [
            { evidenceId: 'e1', sourceId: 's1', validation: 'exact', authority: 70 },
            { evidenceId: 'e2', sourceId: 's2', validation: 'normalized', authority: 90 },
          ],
        ],
      ]),
    );
    expect(decorated.corroboration).toEqual({
      grade: 'corroborated',
      sourceCount: 2,
      verifiedCount: 2,
    });
    expect(decorated.authority).toEqual({ value: 90, label: 'primary' });
    expect(decorated.citations.map((entry) => entry.evidenceId)).toEqual(['e2', 'e1']);
    expect(decorated.topicKey).toBe('storage');
  });

  it('exposes corroboration on the claims endpoint', async () => {
    const claims = await request(app)
      .get(`/api/projects/${projectId}/claims?limit=5`)
      .set(auth(leadToken));
    expect(claims.status).toBe(200);
    expect(claims.body.claims.length).toBeGreaterThan(0);
    for (const claim of claims.body.claims) {
      expect(claim.corroboration).toBeTruthy();
      expect(['unsupported', 'single', 'corroborated', 'strong']).toContain(
        claim.corroboration.grade,
      );
    }
  });

  it('publishes source authority with every source', async () => {
    const response = await request(app)
      .get(`/api/projects/${projectId}/sources`)
      .set(auth(leadToken));
    expect(response.status).toBe(200);
    expect(response.body.sources.length).toBeGreaterThan(0);
    for (const source of response.body.sources) {
      expect(typeof source.authority).toBe('number');
      expect(['primary', 'secondary', 'supplementary']).toContain(source.authorityLabel);
    }
  });
});
