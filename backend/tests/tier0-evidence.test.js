import { describe, expect, it } from 'vitest';
import { gradeCorroboration } from '../src/services/evidence/grading.js';
import { buildChecklist, CHECKLIST_ITEMS } from '../src/services/handover/checklist.js';
import { buildEvolution } from '../src/services/evidence/evolution.js';
import {
  authorityLabel,
  defaultAuthority,
  rankCitations,
} from '../src/services/evidence/authority.js';

function citation(overrides = {}) {
  return {
    evidenceId: 'e1',
    sourceId: 's1',
    validation: 'exact',
    authority: 50,
    ...overrides,
  };
}

function claim(overrides = {}) {
  return {
    _id: 'c1',
    type: 'decision',
    statement: 'Use Postgres for storage',
    topic: 'Storage',
    topicKey: 'storage',
    status: 'active',
    state: 'confirmed',
    ownerName: null,
    occurredAt: new Date('2026-11-01T00:00:00Z'),
    hasSourceDate: true,
    source: 's1',
    flags: [],
    ...overrides,
  };
}

function baseState(overrides = {}) {
  return {
    counts: {
      total: 0,
      byType: {},
      byState: {},
      openTasks: 0,
      doneTasks: 0,
      blocked: 0,
      activeDecisions: 0,
      milestones: 0,
      openRisks: 0,
      openQuestions: 0,
      ...overrides.counts,
    },
    ownershipGaps: overrides.ownershipGaps || [],
    unverified: overrides.unverified || [],
    openQuestions: overrides.openQuestions || [],
    openDependencies: overrides.openDependencies || [],
    openRisks: overrides.openRisks || [],
    conflicts: overrides.conflicts || [],
  };
}

describe('corroboration grading', () => {
  it('marks a claim with no usable citation unsupported', () => {
    expect(gradeCorroboration([])).toMatchObject({ grade: 'unsupported', sourceCount: 0 });
  });

  it('grades one verified source as single', () => {
    const result = gradeCorroboration([citation()]);
    expect(result).toMatchObject({ grade: 'single', sourceCount: 1, verifiedCount: 1 });
  });

  it('counts distinct sources, not duplicate citations', () => {
    const result = gradeCorroboration([citation(), citation({ evidenceId: 'e2' })]);
    expect(result).toMatchObject({ grade: 'single', sourceCount: 1 });
  });

  it('grades two independent sources as corroborated', () => {
    const result = gradeCorroboration([
      citation(),
      citation({ evidenceId: 'e2', sourceId: 's2', authority: 70 }),
    ]);
    expect(result).toMatchObject({ grade: 'corroborated', sourceCount: 2 });
  });

  it('grades three independent sources as strong', () => {
    const result = gradeCorroboration([
      citation(),
      citation({ evidenceId: 'e2', sourceId: 's2' }),
      citation({ evidenceId: 'e3', sourceId: 's3' }),
    ]);
    expect(result).toMatchObject({ grade: 'strong', sourceCount: 3 });
  });

  it('ignores failed citations when grading', () => {
    const result = gradeCorroboration([
      citation({ validation: 'failed' }),
      citation({ evidenceId: 'e2', sourceId: 's2', validation: 'failed' }),
    ]);
    expect(result).toMatchObject({ grade: 'unsupported', sourceCount: 0, verifiedCount: 0 });
  });

  it('treats a person-confirmed answer as verified', () => {
    const result = gradeCorroboration([citation({ validation: 'person_confirmed' })]);
    expect(result.grade).toBe('single');
  });
});

describe('handover checklist', () => {
  it('exposes exactly twelve checklist items', () => {
    expect(CHECKLIST_ITEMS).toHaveLength(12);
    expect(CHECKLIST_ITEMS.map((item) => item.id)).toEqual([
      'purpose',
      'decisions',
      'ownership',
      'tasks',
      'risks',
      'questions',
      'dependencies',
      'milestones',
      'stakeholders',
      'evidence',
      'access',
      'conflicts',
    ]);
  });

  it('grades an empty project Missing and lists every gap', () => {
    const result = buildChecklist({
      state: baseState(),
      claims: [],
      project: { members: [] },
      sources: [],
    });
    expect(result.total).toBe(12);
    expect(result.covered).toBe(0);
    expect(result.missing).toBe(12);
    expect(result.grade).toBe('Missing');
    expect(result.gaps).toHaveLength(12);
    expect(result.gaps.every((gap) => gap.question)).toBe(true);
  });

  it('grades a fully documented project Complete', () => {
    const claims = [
      claim({ _id: 'c1', type: 'decision', ownerName: 'Rohan' }),
      claim({ _id: 'c2', type: 'decision', ownerName: 'Rohan' }),
      claim({ _id: 'c3', type: 'decision', ownerName: 'Rohan' }),
      claim({ _id: 'c4', type: 'task', status: 'open', ownerName: 'Rohan' }),
      claim({ _id: 'c5', type: 'task', status: 'open', ownerName: 'Ananya' }),
      claim({ _id: 'c6', type: 'task', status: 'open', ownerName: 'Vikram' }),
      claim({ _id: 'c7', type: 'risk', status: 'open' }),
      claim({ _id: 'c8', type: 'risk', status: 'open' }),
      claim({ _id: 'c9', type: 'question', status: 'resolved' }),
      claim({ _id: 'c10', type: 'dependency', status: 'open' }),
      claim({ _id: 'c11', type: 'milestone', status: 'planned' }),
      claim({ _id: 'c12', type: 'task', status: 'open', ownerName: 'Ananya' }),
    ];
    const state = baseState({
      counts: {
        total: 12,
        byType: { decision: 3, task: 4, risk: 2, question: 1, dependency: 1, milestone: 1 },
        byState: {},
        openTasks: 4,
        doneTasks: 0,
        blocked: 0,
        activeDecisions: 3,
        milestones: 1,
        openRisks: 2,
        openQuestions: 0,
      },
      openDependencies: [claim({ _id: 'c10', type: 'dependency' })],
    });
    const result = buildChecklist({
      state,
      claims,
      project: {
        description: 'A knowledge handover product for engineering teams leaving projects.',
        transition: { outgoingUserId: 'u1' },
        members: [],
      },
      sources: [{ id: 's1' }],
    });
    expect(result.missing).toBe(0);
    expect(result.grade).toBe('Complete');
    expect(result.score).toBe(100);
    expect(result.gaps).toHaveLength(0);
  });

  it('reports a partial grade when only a few items are missing', () => {
    const claims = [
      claim({ _id: 'c1', type: 'decision', ownerName: 'Rohan' }),
      claim({ _id: 'c2', type: 'decision', ownerName: 'Rohan' }),
      claim({ _id: 'c3', type: 'decision', ownerName: 'Rohan' }),
      claim({ _id: 'c4', type: 'task', status: 'open', ownerName: 'Rohan' }),
      claim({ _id: 'c5', type: 'task', status: 'open', ownerName: 'Ananya' }),
      claim({ _id: 'c6', type: 'task', status: 'open', ownerName: 'Ananya' }),
      claim({ _id: 'c7', type: 'risk', status: 'open' }),
      claim({ _id: 'c8', type: 'risk', status: 'open' }),
      claim({ _id: 'c9', type: 'question', status: 'resolved' }),
    ];
    const state = baseState({
      counts: {
        total: 9,
        byType: { decision: 3, task: 3, risk: 2, question: 1 },
        byState: {},
        openTasks: 3,
        doneTasks: 0,
        blocked: 0,
        activeDecisions: 3,
        milestones: 0,
        openRisks: 2,
        openQuestions: 0,
      },
    });
    const result = buildChecklist({
      state,
      claims,
      project: {
        description: 'A knowledge handover product for engineering teams.',
        transition: { outgoingUserId: 'u1' },
        members: [],
      },
      sources: [{ id: 's1' }],
    });
    expect(result.grade).toBe('Gaps');
    expect(result.gaps.length).toBeGreaterThan(0);
    expect(result.gaps.length).toBeLessThanOrEqual(3);
  });
});

describe('decision evolution', () => {
  it('returns only topics with more than one version, oldest first', () => {
    const claims = [
      claim({
        _id: 'c1',
        statement: 'Use MySQL',
        status: 'superseded',
        occurredAt: new Date('2026-09-01T00:00:00Z'),
      }),
      claim({
        _id: 'c2',
        statement: 'Use Postgres',
        status: 'superseded',
        occurredAt: new Date('2026-10-01T00:00:00Z'),
      }),
      claim({
        _id: 'c3',
        statement: 'Use Postgres with pgvector',
        status: 'active',
        occurredAt: new Date('2026-11-01T00:00:00Z'),
      }),
      claim({
        _id: 'c4',
        type: 'risk',
        statement: 'Vendor lock-in',
        topic: 'Vendor risk',
        topicKey: 'vendor-risk',
      }),
    ];
    const result = buildEvolution(claims);
    expect(result.topics).toHaveLength(1);
    const topic = result.topics[0];
    expect(topic.topicKey).toBe('storage');
    expect(topic.versions.map((version) => version.claimId)).toEqual(['c1', 'c2', 'c3']);
    expect(topic.versions.map((version) => version.change)).toEqual([
      'introduced',
      'revised',
      'revised',
    ]);
    expect(topic.versionCount).toBe(3);
    expect(topic.supersededCount).toBe(2);
  });

  it('marks the final superseded version with a superseded change', () => {
    const result = buildEvolution([
      claim({
        _id: 'c1',
        statement: 'Use MySQL',
        status: 'superseded',
        occurredAt: new Date('2026-09-01T00:00:00Z'),
      }),
      claim({
        _id: 'c2',
        statement: 'Use Postgres',
        status: 'superseded',
        occurredAt: new Date('2026-10-01T00:00:00Z'),
      }),
    ]);
    expect(result.topics[0].versions[1].change).toBe('superseded');
    expect(result.topics[0].latestClaimId).toBe('c2');
  });

  it('returns an empty list when nothing changed', () => {
    expect(buildEvolution([claim({ _id: 'c1' })]).topics).toEqual([]);
  });
});

describe('source authority', () => {
  it('ranks confirmations above code, docs and uploads', () => {
    expect(defaultAuthority('confirmation')).toBeGreaterThan(defaultAuthority('github'));
    expect(defaultAuthority('github')).toBeGreaterThan(defaultAuthority('drive'));
    expect(defaultAuthority('drive')).toBeGreaterThan(defaultAuthority('upload'));
    expect(defaultAuthority('unknown')).toBe(40);
  });

  it('labels authority bands', () => {
    expect(authorityLabel(90)).toBe('primary');
    expect(authorityLabel(60)).toBe('secondary');
    expect(authorityLabel(30)).toBe('supplementary');
  });

  it('sorts citations by source authority before validation strength', () => {
    const ranked = rankCitations([
      citation({ evidenceId: 'low', authority: 40 }),
      citation({ evidenceId: 'high', authority: 90 }),
      citation({ evidenceId: 'mid', authority: 60 }),
    ]);
    expect(ranked.map((entry) => entry.evidenceId)).toEqual(['high', 'mid', 'low']);
  });
});
