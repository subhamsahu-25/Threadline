import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, auth, request, seed, startDb, stopDb, tokenOf } from './helpers.js';
import { buildRadar } from '../src/services/analytics/radar.js';

const LEAD = 'subham@threadline.demo';
const INCOMING = 'ananya@threadline.demo';

function claim(overrides = {}) {
  return {
    _id: 'c1',
    type: 'task',
    statement: 'Own the billing retries',
    topic: 'Billing',
    topicKey: 'billing',
    status: 'open',
    sensitivity: 'internal',
    ownerName: 'Rohan Mehta',
    flags: [],
    ...overrides,
  };
}

describe('knowledge at risk radar', () => {
  it('flags a bus factor of one from commit authorship', () => {
    const radar = buildRadar({
      claims: [],
      authors: [
        { name: 'rohan', count: 5 },
        { name: 'ananya', count: 1 },
      ],
    });
    expect(radar.busFactor).toBe(1);
    const item = radar.items.find((entry) => entry.kind === 'bus_factor');
    expect(item).toBeTruthy();
    expect(item.score).toBeGreaterThanOrEqual(60);
    expect(item.question).toBeTruthy();
  });

  it('does not flag a bus factor when authorship is spread out', () => {
    const radar = buildRadar({
      claims: [],
      authors: [
        { name: 'rohan', count: 3 },
        { name: 'ananya', count: 3 },
        { name: 'vikram', count: 1 },
      ],
    });
    expect(radar.busFactor).toBe(2);
    expect(radar.items.some((entry) => entry.kind === 'bus_factor')).toBe(false);
  });

  it('flags topics that only one person owns', () => {
    const radar = buildRadar({
      claims: [
        claim({ _id: 'c1' }),
        claim({ _id: 'c2', statement: 'Reconcile refunds', topic: 'Billing', topicKey: 'billing' }),
        claim({
          _id: 'c3',
          statement: 'Own onboarding',
          topic: 'Onboarding',
          topicKey: 'onboarding',
          ownerName: 'Ananya Rao',
        }),
        claim({
          _id: 'c4',
          statement: 'Own support rota',
          topic: 'Onboarding',
          topicKey: 'onboarding',
          ownerName: 'Vikram Shah',
        }),
      ],
      authors: [],
    });
    const items = radar.items.filter((entry) => entry.kind === 'single_owner');
    expect(items).toHaveLength(1);
    expect(items[0].ownerName).toBe('Rohan Mehta');
    expect(items[0].claimIds).toEqual(['c1', 'c2']);
    expect(items[0].question).toContain('Billing');
  });

  it('flags secret material that has no owner', () => {
    const radar = buildRadar({
      claims: [
        claim({
          _id: 'c9',
          statement: 'Production API key rotates every 90 days',
          topic: 'Secrets',
          topicKey: 'secrets',
          sensitivity: 'confidential',
          ownerName: null,
        }),
      ],
      authors: [],
    });
    const item = radar.items.find((entry) => entry.kind === 'unowned_secret');
    expect(item).toBeTruthy();
    expect(item.score).toBeGreaterThanOrEqual(80);
    expect(item.claimIds).toEqual(['c9']);
  });

  it('sorts items by score and grades the overall risk', () => {
    const radar = buildRadar({
      claims: [
        claim({ _id: 'c9', statement: 'DB password is in 1Password', sensitivity: 'confidential', ownerName: null }),
      ],
      authors: [],
    });
    expect(radar.items[0].score).toBeGreaterThanOrEqual(radar.items[radar.items.length - 1].score);
    expect(['Low', 'Moderate', 'High', 'Critical']).toContain(radar.grade);
    expect(radar.score).toBe(radar.items[0].score);
  });
});

describe('risk radar API', () => {
  let seeded;
  let projectId;
  let leadToken;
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
    incomingToken = tokenOf(seeded, INCOMING);
  });

  it('returns a radar for the team and blocks the incoming recipient', async () => {
    const response = await request(app)
      .get(`/api/projects/${projectId}/risk-radar`)
      .set(auth(leadToken));
    expect(response.status).toBe(200);
    expect(response.body.radar).toBeTruthy();
    expect(Array.isArray(response.body.radar.items)).toBe(true);
    expect(typeof response.body.radar.score).toBe('number');
    expect(['Low', 'Moderate', 'High', 'Critical']).toContain(response.body.radar.grade);

    const blocked = await request(app)
      .get(`/api/projects/${projectId}/risk-radar`)
      .set(auth(incomingToken));
    expect(blocked.status).toBe(403);
  });
});
