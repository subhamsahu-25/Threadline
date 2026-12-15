import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  app,
  auth,
  request,
  seed,
  startDb,
  stopDb,
  tokenOf,
  whenIdle,
} from './helpers.js';
import { Document, Source } from '../src/models/index.js';
import { expandArchive } from '../src/services/ingest/archives.js';

const LEAD = 'subham@threadline.demo';

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const nameBuffer = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuffer, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuffer);

    offset += local.length + nameBuffer.length + data.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, end]);
}

function slackExport({ messages = 3, channel = 'general', filler = '' } = {}) {
  const users = [
    { id: 'U1', name: 'rohan', profile: { display_name: 'Rohan Mehta' } },
    { id: 'U2', name: 'ananya', profile: { display_name: 'Ananya Rao' } },
  ];
  const channels = [
    { id: 'C1', name: channel },
    { id: 'C2', name: 'random' },
  ];
  const batch = [];
  for (let index = 0; index < messages; index += 1) {
    batch.push({
      type: 'message',
      user: index % 2 === 0 ? 'U1' : 'U2',
      text: `${filler}message ${index + 1}: the retry queue uses pgvector for dedupe`,
      ts: `${1_760_000_000 + index}.000100`,
    });
  }
  return buildZip({
    'channels.json': JSON.stringify(channels),
    'users.json': JSON.stringify(users),
    [`${channel}/2026-11-01.json`]: JSON.stringify(batch),
    'random/2026-11-02.json': JSON.stringify([
      { type: 'message', user: 'U2', text: 'random channel note', ts: '1760000500.000100' },
    ]),
  });
}

describe('archive imports', () => {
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

  it('imports each Slack channel as its own chat source', async () => {
    const response = await request(app)
      .post(`/api/projects/${projectId}/sources/upload`)
      .set(auth(leadToken))
      .field('name', 'Slack export')
      .attach('files', slackExport(), 'slack-export.zip');
    expect(response.status, JSON.stringify(response.body)).toBe(202);
    expect(response.body.sources).toHaveLength(2);
    expect(response.body.sources.map((source) => source.kind)).toEqual(['chat', 'chat']);
    const names = response.body.sources.map((source) => source.name).sort();
    expect(names).toEqual(['#general', '#random']);

    await whenIdle();
    const chatSources = await Source.find({ project: projectId, kind: 'chat' });
    expect(chatSources).toHaveLength(2);
    const general = chatSources.find((source) => source.name === '#general');
    expect(general.status).toBe('ready');

    const document = await Document.findOne({ source: general._id });
    expect(document).toBeTruthy();
    expect(document.rawText).toContain('Rohan Mehta: message 1');
    expect(document.rawText).toContain('pgvector');
    expect(document.meta.channel).toBe('general');
    expect(document.meta.messageCount).toBe(3);
  });

  it('caps a channel at 2000 messages', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'threadline-archive-'));
    const result = await expandArchive({
      buffer: slackExport({ messages: 2100 }),
      originalName: 'big-slack.zip',
      dir,
    });
    expect(result.kind).toBe('slack');
    const general = result.groups.find((group) => group.name === '#general');
    expect(general).toBeTruthy();
    const stored = await fs.readFile(path.join(dir, general.files[0].storedName), 'utf8');
    const messageLines = stored.split('\n').filter((line) => /^\[/.test(line));
    expect(messageLines).toHaveLength(2000);
    expect(general.warnings.join(' ')).toContain('2000');
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('unpacks a generic zip into one upload source with text files only', async () => {
    const zip = buildZip({
      'notes/handover.md': '# Handover\nBilling retries use a queue.',
      'notes/tasks.csv': 'title,owner\nWire refunds,Ananya',
      'assets/logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]),
      'nested/inner.zip': 'PK-not-really',
    });
    const response = await request(app)
      .post(`/api/projects/${projectId}/sources/upload`)
      .set(auth(leadToken))
      .attach('files', zip, 'knowledge.zip');
    expect(response.status, JSON.stringify(response.body)).toBe(202);
    expect(response.body.sources).toHaveLength(1);
    const source = response.body.sources[0];
    expect(source.kind).toBe('upload');
    expect(source.name).toBe('knowledge');
    expect(source.files.map((file) => file.originalName).sort()).toEqual([
      'handover.md',
      'tasks.csv',
    ]);

    await whenIdle();
    const documents = await Document.find({ source: source.id }).sort({ title: 1 });
    expect(documents.map((document) => document.title).sort()).toEqual([
      'handover.md',
      'tasks.csv',
    ]);
    expect(documents.some((document) => document.rawText.includes('Billing retries'))).toBe(true);
  });
});
