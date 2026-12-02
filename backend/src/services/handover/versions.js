import { notFound } from '../../lib/errors.js';
import { redactText } from '../../lib/redaction.js';
import { HandoverVersion } from '../../models/index.js';
import { citationsVisibleTo } from '../access/policy.js';
import { loadSourceMap } from './sourceMap.js';

/**
 * Older releases wrote the first 80 characters of an item statement into the
 * version reason. Strip any quoted tail and the free-text note that followed
 * an em dash, then redact, so historical rows obey today's rules too.
 */
export function sanitizeVersionReason(reason) {
  const text = String(reason ?? '')
    // Oldest rows put the statement before an em-dash note; strip the note
    // first so the quoted tail becomes the end of the string and the second
    // pass can remove it too.
    .replace(/\s+—\s+[\s\S]*$/, '')
    .replace(/\s+"[^"]*"\s*$/, '')
    .trim();
  return redactText(text).text || 'Changed';
}

function visibleSnapshotItems(items, { sourceById, project, userId }) {
  const visible = [];
  const hidden = [];
  for (const item of items || []) {
    const readable = citationsVisibleTo(item.citations, sourceById, project, userId);
    if (readable) visible.push(item);
    else hidden.push(item);
  }
  return { visible, hidden };
}

const RESTRICTED_STATEMENT = 'A restricted item changed';

export async function listVersions(handoverId, { limit = 50, cursor = null } = {}) {
  const query = { handover: handoverId };
  if (cursor) query.version = { $lt: cursor };
  const rows = await HandoverVersion.find(query)
    .select('-snapshot')
    .sort({ version: -1 })
    .limit(limit + 1)
    .lean();

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    versions: page.map((entry) => ({
      ...entry,
      reason: sanitizeVersionReason(entry.reason),
    })),
    hasMore,
    nextCursor: hasMore ? page[page.length - 1]?.version ?? null : null,
  };
}

/**
 * Rebuilds the item list a version represented. Full snapshots return as-is;
 * a diff row is applied on top of the nearest earlier full snapshot, so a
 * request that changed one item still diffs correctly against everything
 * before it.
 */
async function resolveSnapshotItems(row) {
  if (!row?.snapshot?.diff) return row?.snapshot?.items || [];

  const base = await HandoverVersion.findOne({
    handover: row.handover,
    version: { $lt: row.version },
    'snapshot.diff': { $ne: true },
  })
    .sort({ version: -1 })
    .lean();
  let items = base?.snapshot?.items || [];

  const chain = await HandoverVersion.find({
    handover: row.handover,
    version: { $gte: base ? base.version + 1 : 1, $lte: row.version },
  })
    .sort({ version: 1 })
    .lean();

  for (const entry of chain) {
    if (!entry.snapshot?.diff) {
      items = entry.snapshot?.items || [];
      continue;
    }
    const byClaim = new Map(items.map((item) => [String(item.claimId), item]));
    for (const item of entry.snapshot.items || []) {
      byClaim.set(String(item.claimId), item);
    }
    items = [...byClaim.values()];
  }
  return items;
}

/**
 * Human-readable diff between one stored version and the one before it, so the
 * history shows what changed instead of an opaque version number. Snapshots
 * are filtered against the viewer's current source visibility: an item whose
 * citation the viewer cannot open never contributes text, only a placeholder.
 */
export async function versionDiff(handoverId, version, { viewer, project } = {}) {
  const target = await HandoverVersion.findOne({ handover: handoverId, version }).lean();
  if (!target) throw notFound('That handover version does not exist');

  const previous =
    version > 1
      ? await HandoverVersion.findOne({ handover: handoverId, version: version - 1 }).lean()
      : null;

  let targetItems = await resolveSnapshotItems(target);
  let previousItemList = previous ? await resolveSnapshotItems(previous) : [];
  let hiddenTarget = [];
  let hiddenPrevious = [];

  if (viewer && project) {
    const sourceById = await loadSourceMap(project._id);
    const targetView = visibleSnapshotItems(targetItems, {
      sourceById,
      project,
      userId: viewer._id,
    });
    targetItems = targetView.visible;
    hiddenTarget = targetView.hidden;
    const previousView = visibleSnapshotItems(previousItemList, {
      sourceById,
      project,
      userId: viewer._id,
    });
    previousItemList = previousView.visible;
    hiddenPrevious = previousView.hidden;
  }

  const previousItems = new Map(
    previousItemList.map((item) => [String(item.claimId), item]),
  );
  const changes = [];
  const text = (value) => redactText(String(value ?? '')).text;
  const short = (value) => text(value).slice(0, 140);

  for (const item of targetItems) {
    const key = String(item.claimId);
    const before = previousItems.get(key);
    previousItems.delete(key);
    if (!before) {
      changes.push({
        claimId: item.claimId,
        type: item.type,
        statement: short(item.statement),
        change: 'added',
      });
      continue;
    }

    const fields = [];
    if (before.decision !== item.decision) {
      fields.push({ field: 'decision', from: before.decision, to: item.decision });
    }
    if ((before.editedStatement || null) !== (item.editedStatement || null)) {
      fields.push({
        field: 'statement',
        from: short(before.editedStatement || before.statement || ''),
        to: short(item.editedStatement || item.statement || ''),
      });
    }
    if (before.status !== item.status) {
      fields.push({ field: 'status', from: before.status, to: item.status });
    }
    if ((before.ownerName || null) !== (item.ownerName || null)) {
      fields.push({ field: 'owner', from: before.ownerName || null, to: item.ownerName || null });
    }
    if (fields.length > 0) {
      changes.push({
        claimId: item.claimId,
        type: item.type,
        statement: short(item.statement),
        change: 'updated',
        fields,
      });
    }
  }

  for (const item of previousItems.values()) {
    changes.push({
      claimId: item.claimId,
      type: item.type,
      statement: short(item.statement),
      change: 'removed',
    });
  }

  const hiddenTargetIds = new Set(hiddenTarget.map((item) => String(item.claimId)));
  const hiddenPreviousIds = new Set(hiddenPrevious.map((item) => String(item.claimId)));
  for (const item of hiddenTarget) {
    if (hiddenPreviousIds.has(String(item.claimId))) continue;
    changes.push({
      claimId: item.claimId,
      type: item.type,
      statement: RESTRICTED_STATEMENT,
      change: 'restricted',
    });
  }
  for (const item of hiddenPrevious) {
    if (hiddenTargetIds.has(String(item.claimId))) continue;
    changes.push({
      claimId: item.claimId,
      type: item.type,
      statement: RESTRICTED_STATEMENT,
      change: 'restricted',
    });
  }

  return {
    handover: target.handover,
    version: target.version,
    reason: sanitizeVersionReason(target.reason),
    actorName: target.actorName,
    createdAt: target.createdAt,
    previousVersion: previous ? previous.version : null,
    counts: {
      added: changes.filter((entry) => entry.change === 'added').length,
      updated: changes.filter((entry) => entry.change === 'updated').length,
      removed: changes.filter((entry) => entry.change === 'removed').length,
      restricted: changes.filter((entry) => entry.change === 'restricted').length,
      total: changes.length,
    },
    changes,
  };
}
