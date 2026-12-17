import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/env.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, llmEnabled: true };
});

import { env } from '../src/config/env.js';
import { keyOf } from '../src/lib/text.js';
import { Claim, Document, Project, Source, User } from '../src/models/index.js';
import { extractClaimsForDocuments, refreshClaims } from '../src/services/ai/extract.js';
import { startDb, stopDb } from './helpers.js';

let seq = 0;

function modelReply(items) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ items }) }] } }],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

async function fixture({ title, rawText }) {
  seq += 1;
  const owner = await User.create({
    email: `mismatch${seq}@test.local`,
    name: `Owner ${seq}`,
    passwordHash: 'not-a-real-hash',
  });
  const project = await Project.create({
    key: `MM-${seq}`,
    name: `Mismatch project ${seq}`,
    owner: owner._id,
    members: [{ user: owner._id, role: 'lead' }],
  });
  const source = await Source.create({
    project: project._id,
    kind: 'upload',
    name: title,
    status: 'ready',
    createdBy: owner._id,
    sensitivity: 'internal',
  });
  const doc = await Document.create({
    project: project._id,
    source: source._id,
    kind: 'upload',
    title,
    path: title,
    rawText,
    chunks: [{ index: 0, text: rawText, start: 0, end: rawText.length }],
  });
  return { project, source, doc };
}

async function extract({ project, source, doc }, items) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modelReply(items)));
  const result = await extractClaimsForDocuments({
    project,
    source,
    documents: [doc],
    concurrency: 1,
    timeBudgetMs: 30_000,
  });
  await refreshClaims(result.claims);
  return result;
}

describe('statement and quote mismatch review flag', () => {
  beforeAll(async () => {
    await startDb();
  });

  afterAll(async () => {
    await stopDb();
  });

  beforeEach(() => {
    env.geminiApiKey = 'test-key';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    env.geminiApiKey = '';
  });

  it('accepts a value present in the nearby document context', async () => {
    const rawText = [
      '{',
      '  "forecastName": "Regional Hub Capacity Forecast 2027",',
      '  "owner": "Rahul Iyer"',
      '}',
    ].join('\n');
    const context = await fixture({ title: 'hub-capacity-forecast-2027.json', rawText });
    await extract(context, [
      {
        type: 'responsibility',
        statement: 'Rahul Iyer owns the Regional Hub Capacity Forecast 2027 forecast',
        topic: 'forecast ownership',
        status: 'active',
        quote: '"owner": "Rahul Iyer"',
        confidence: 1,
      },
    ]);

    const claim = await Claim.findOne({ source: context.source._id }).lean();
    expect(claim.flags).not.toContain('statement_quote_mismatch');
    expect(claim.state).toBe('confirmed');
  });

  it('accepts a value present in the document title', async () => {
    const context = await fixture({
      title: 'dispatch-api-rate-limits.md',
      rawText: 'Owner: Maya Chen',
    });
    await extract(context, [
      {
        type: 'responsibility',
        statement: 'Maya Chen owns the Dispatch API Rate Limits and Retry Guidance document.',
        topic: 'document ownership',
        status: 'active',
        quote: 'Owner: Maya Chen',
        confidence: 1,
      },
    ]);

    const claim = await Claim.findOne({ source: context.source._id }).lean();
    expect(claim.flags).not.toContain('statement_quote_mismatch');
    expect(claim.state).toBe('confirmed');
  });

  it('clears a stale mismatch flag and confirms the claim on re-ingest', async () => {
    const statement = 'Revoke access for RouteMetrics.';
    const topic = 'RouteMetrics access revocation';
    const quote = '- vendor: RouteMetrics; action: Revoke access';
    const context = await fixture({ title: 'access-review-2026-q4.csv', rawText: quote });
    const existing = await Claim.create({
      project: context.project._id,
      source: context.source._id,
      document: context.doc._id,
      type: 'task',
      statement,
      statementKey: keyOf(statement),
      topic,
      topicKey: keyOf(topic),
      status: 'planned',
      state: 'needs_review',
      confidence: 1,
      sensitivity: 'internal',
      flags: ['statement_quote_mismatch'],
    });

    await extract(context, [
      {
        type: 'task',
        statement,
        topic,
        status: 'planned',
        quote,
        confidence: 1,
      },
    ]);

    const stored = await Claim.findById(existing._id).lean();
    expect(stored.flags).not.toContain('statement_quote_mismatch');
    expect(stored.state).toBe('confirmed');
  });
});
