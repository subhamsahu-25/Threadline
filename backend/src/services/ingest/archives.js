import path from 'node:path';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../lib/errors.js';
import { readZipEntries } from '../../lib/zip.js';
import { decodeText } from './parsers.js';

const TEXT_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.csv', '.json']);
const MAX_ARCHIVE_FILES = 20;
const MAX_SLACK_CHANNELS = 50;
const MAX_SLACK_MESSAGES = 2000;

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function basename(name) {
  return path.posix.basename(name);
}

function storedNameFor(extension) {
  return `${Date.now()}-${randomUUID()}${extension}`;
}

async function writeEntry(dir, name, content) {
  const extension = path.extname(name).toLowerCase() || '.txt';
  const storedName = storedNameFor(extension);
  const buffer = Buffer.from(content, 'utf8');
  await fs.writeFile(path.join(dir, storedName), buffer);
  return { storedName, size: buffer.length };
}

function displayName(user) {
  return (
    user?.profile?.display_name ||
    user?.real_name ||
    user?.profile?.real_name ||
    user?.name ||
    'unknown'
  );
}

function messageTime(ts) {
  const seconds = Number(String(ts || '').split('.')[0]);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null;
}

function formatTime(date) {
  if (!date) return '';
  return date.toISOString().slice(0, 16).replace('T', ' ');
}

function slugFor(value) {
  return String(value).replace(/[^a-z0-9._-]+/gi, '-').toLowerCase();
}

async function expandSlack(entries, dir, { channelsEntry }, originalName) {
  const root = channelsEntry.slice(0, channelsEntry.length - 'channels.json'.length);
  const entryByName = new Map(entries.map((entry) => [entry.name, entry]));
  const channels = safeJson(entryByName.get(channelsEntry)?.data.toString('utf8')) || [];
  const usersEntryName = `${root}users.json`;
  const users = safeJson(entryByName.get(usersEntryName)?.data.toString('utf8')) || [];
  const userById = new Map(users.map((user) => [String(user.id), displayName(user)]));

  const groups = [];
  for (const channel of channels.slice(0, MAX_SLACK_CHANNELS)) {
    const folderNames = [channel.name, channel.id].filter(Boolean);
    const files = entries.filter(
      (entry) =>
        entry.name.endsWith('.json') &&
        folderNames.some((folder) => entry.name.startsWith(`${root}${folder}/`)),
    );
    const messages = [];
    for (const file of files) {
      const batch = safeJson(file.data.toString('utf8'));
      if (!Array.isArray(batch)) continue;
      for (const message of batch) {
        if (message?.type !== 'message' || !String(message.text || '').trim()) continue;
        messages.push(message);
      }
    }
    if (messages.length === 0) continue;
    messages.sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
    const capped = messages.slice(0, MAX_SLACK_MESSAGES);
    const warnings =
      messages.length > MAX_SLACK_MESSAGES
        ? [`Only the first ${MAX_SLACK_MESSAGES} messages of ${messages.length} were imported`]
        : [];

    const writers = [...new Set(capped.map((message) => userById.get(String(message.user))).filter(Boolean))];
    const lines = [
      `# #${channel.name}`,
      `Channel: #${channel.name}`,
      `Members: ${writers.join(', ') || 'unknown'}`,
      '',
    ];
    for (const message of capped) {
      const author = userById.get(String(message.user)) || 'unknown';
      const time = formatTime(messageTime(message.ts));
      lines.push(`[${time || 'undated'}] ${author}: ${String(message.text).replace(/\s+/g, ' ')}`);
    }

    const content = lines.join('\n');
    const written = await writeEntry(dir, `${slugFor(channel.name) || 'channel'}.md`, content);
    groups.push({
      name: `#${channel.name}`,
      kind: 'chat',
      warnings,
      files: [
        {
          originalName: `#${channel.name}.md`,
          storedName: written.storedName,
          mime: 'text/markdown',
          size: written.size,
          kind: 'chat_channel',
          meta: {
            channel: channel.name,
            channelId: channel.id || null,
            messageCount: capped.length,
            lastMessageAt: messageTime(capped[capped.length - 1]?.ts),
            importedFrom: originalName,
          },
        },
      ],
    });
  }

  if (groups.length === 0) {
    throw new AppError(415, 'archive_empty', 'The Slack export holds no readable channel messages');
  }
  return { kind: 'slack', groups };
}

async function expandGeneric(entries, dir, originalName) {
  const seen = new Set();
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('__MACOSX/') || entry.name.includes('/.')) continue;
    const extension = path.extname(entry.name).toLowerCase();
    if (!TEXT_EXTENSIONS.has(extension)) continue;
    const name = basename(entry.name);
    if (seen.has(name)) continue;
    seen.add(name);
    const written = await writeEntry(dir, name, entry.data);
    files.push({
      originalName: name,
      storedName: written.storedName,
      mime: extension === '.csv' ? 'text/csv' : 'text/plain',
      size: written.size,
      kind: 'upload',
      meta: { importedFrom: `${originalName}:${entry.name}` },
    });
    if (files.length >= MAX_ARCHIVE_FILES) break;
  }
  if (files.length === 0) {
    throw new AppError(415, 'archive_empty', 'The archive holds no supported text files');
  }
  const name = path.basename(originalName || 'archive', path.extname(originalName || ''));
  return {
    kind: 'archive',
    groups: [{ name: name || 'archive', kind: 'upload', warnings: [], files }],
  };
}

export async function expandArchive({ buffer, originalName, dir }) {
  const entries = readZipEntries(buffer);
  const names = entries.map((entry) => entry.name);
  const channelsEntry = names.find(
    (name) => name === 'channels.json' || name.endsWith('/channels.json'),
  );
  if (channelsEntry) {
    return expandSlack(entries, dir, { channelsEntry }, originalName);
  }
  return expandGeneric(entries, dir, originalName);
}
