import { env } from '../../config/env.js';
import { conflict, forbidden } from '../../lib/errors.js';
import { redactText } from '../../lib/redaction.js';
import { AuditEvent, Claim, Delivery, Evidence, Handover, HandoverFeedback } from '../../models/index.js';
import { citationsVisibleTo, claimVisibleTo, roleOf } from '../access/policy.js';
import { recordAudit } from '../audit.js';
import { loadVisibleClaims } from '../projectState.js';
import { reconstructState, summarizeCounts } from '../reconstruction/state.js';
import { emptyWithheld, tallyWithheld } from './compose.js';
import { buildChecklist } from './checklist.js';
import { loadSourceMap } from './sourceMap.js';

/**
 * Lifecycle pointers are references, never copies of another handover's
 * content or acknowledgement. Views expose them so the UI can show a
 * read-only banner and link to the current handover.
 */
async function lifecycleFields(handover) {
  let supersededByVersion = null;
  if (handover.supersededBy) {
    const newer = await Handover.findById(handover.supersededBy).select('version').lean();
    supersededByVersion = newer?.version ?? null;
  }
  return {
    supersededAt: handover.supersededAt || null,
    supersededById: handover.supersededBy ? String(handover.supersededBy) : null,
    supersededByVersion,
    acknowledgedFrom: handover.acknowledgedFrom ? String(handover.acknowledgedFrom) : null,
  };
}

/** Earlier releases in the regeneration chain, oldest last. Metadata only. */
async function predecessorHistory(handover, limit = 10) {
  const history = [];
  const seen = new Set([String(handover._id)]);
  let cursor = handover.regeneratedFrom;
  while (cursor && history.length < limit) {
    const id = String(cursor);
    if (seen.has(id)) break;
    seen.add(id);
    const prior = await Handover.findById(id)
      .select('_id version status acknowledgedAt supersededAt createdAt regeneratedFrom')
      .lean();
    if (!prior) break;
    history.push({
      id: prior._id,
      version: prior.version,
      status: prior.status,
      acknowledgedAt: prior.acknowledgedAt || null,
      supersededAt: prior.supersededAt || null,
      createdAt: prior.createdAt,
    });
    cursor = prior.regeneratedFrom;
  }
  return history;
}

export function renderItem(item, { recipient }) {
  // Redaction also runs at read time so drafts created before the hardening
  // pass, and reviewer-written text, cannot bypass it.
  const statement = redactText(
    (item.decision === 'edited' ? item.editedStatement : item.statement) || '',
  ).text;
  const originalStatement =
    item.decision === 'edited' ? redactText(item.statement || '').text : undefined;
  return {
    claimId: item.claimId,
    type: item.type,
    statement,
    originalStatement,
    topic: item.topic,
    status: item.status,
    state: item.state,
    confidence: item.confidence,
    sensitivity: item.sensitivity,
    ownerName: item.ownerName,
    ownerUserId: item.ownerUser ? String(item.ownerUser) : null,
    dueAt: item.dueAt,
    occurredAt: item.occurredAt,
    origin: item.origin || 'document',
    confirmedByName: item.confirmedByName,
    confirmedAt: item.confirmedAt,
    restrictedToRecipient: recipient ? undefined : Boolean(item.restrictedToRecipient),
    hasSourceDate: item.hasSourceDate !== false,
    flags: item.flags || [],
    conflicting: Boolean(item.conflicting),
    redactionCount: item.redactionCount || 0,
    resolutionNote: item.resolutionNote ? redactText(item.resolutionNote).text : null,
    resolutionByName: item.resolutionByName || null,
    decision: item.decision,
    changedSinceReview: Boolean(item.changedSinceReview),
    previousDecision: item.previousDecision || undefined,
    acceptedWithoutEvidence: Boolean(item.acceptedWithoutEvidence),
    reviewerNote: recipient ? undefined : item.reviewerNote,
    citations: (item.citations || []).map((citation) => ({
      evidenceId: citation.evidenceId,
      documentId: citation.documentId,
      sourceId: citation.sourceId,
      sourceName: citation.sourceName,
      sourceKind: citation.sourceKind,
      docTitle: citation.docTitle,
      quote: redactText(citation.quote || '').text,
      charStart: citation.charStart,
      charEnd: citation.charEnd,
      validation: citation.validation,
      locator: citation.locator,
      occurredAt: citation.occurredAt,
    })),
  };
}

export function hiddenCitationItems(items, sourceById, project, userId) {
  const hidden = [];
  for (const item of items) {
    if (!citationsVisibleTo(item.citations, sourceById, project, userId)) hidden.push(item);
  }
  return hidden;
}

async function claimVisibilityFor({ project, sourceById, userId, claimIds }) {
  const visibility = new Map();
  if (claimIds.length === 0) return visibility;
  const claims = await Claim.find({
    _id: { $in: claimIds },
    project: project._id,
  })
    .select('_id')
    .lean();
  const evidence = await Evidence.find({ claim: { $in: claims.map((claim) => claim._id) } }).lean();
  const evidenceByClaim = new Map();
  for (const entry of evidence) {
    const key = String(entry.claim);
    if (!evidenceByClaim.has(key)) evidenceByClaim.set(key, []);
    evidenceByClaim.get(key).push(entry);
  }
  for (const claim of claims) {
    visibility.set(
      String(claim._id),
      claimVisibleTo({
        evidence: evidenceByClaim.get(String(claim._id)) || [],
        sourceById,
        project,
        userId,
      }),
    );
  }
  return visibility;
}

/**
 * Withheld counts are recomputed against the viewer's own visibility. A lead
 * must not learn how many items sit inside a source they cannot open; entries
 * they can read are counted, everything else is omitted entirely.
 */
async function withheldForViewer({ handover, project, sourceById, userId }) {
  const entries = handover.withheld?.entries || [];
  if (entries.length === 0) return emptyWithheld();

  const claimIds = [...new Set(entries.map((entry) => String(entry.claimId || '')))].filter(
    (id) => id && id !== 'undefined',
  );
  const visibility = await claimVisibilityFor({ project, sourceById, userId, claimIds });

  const visible = entries.filter(
    (entry) => entry.claimId && visibility.get(String(entry.claimId)) === true,
  );
  return tallyWithheld(visible);
}

/**
 * Freshness changes are stored from the pipeline's view. Filter them against
 * the requesting reviewer so a stored change can never quote a claim whose
 * source that reviewer may not open.
 */
async function freshnessForViewer({ handover, project, sourceById, userId }) {
  const stored = handover.freshness || { status: 'current' };
  const changes = stored.changes || [];
  if (changes.length === 0) return { ...stored, changes: [] };

  const claimIds = [...new Set(changes.map((change) => String(change.claimId || '')))].filter(
    (id) => id && id !== 'undefined',
  );
  const visibility = await claimVisibilityFor({ project, sourceById, userId, claimIds });

  const filtered = [];
  for (const change of changes) {
    if (visibility.get(String(change.claimId)) !== true) continue;
    filtered.push({
      claimId: change.claimId,
      type: change.type,
      statement: redactText(change.statement || '').text,
      change: change.change,
      reason: change.reason,
      fields: (change.fields || []).map((field) => ({
        field: field.field,
        from:
          field.from == null ? field.from : redactText(String(field.from)).text,
        to: field.to == null ? field.to : redactText(String(field.to)).text,
      })),
    });
  }
  return { ...stored, changes: filtered };
}

/**
 * Reviewer view. The author and every lead see only the items, alerts and
 * recommendations whose evidence sources they may read themselves. Counts are
 * recomputed over that filtered set so they never describe hidden content.
 */
export async function buildReviewerView({ handover, project, user }) {
  if (!roleOf(project, user._id)) {
    throw forbidden('You do not have access to this handover');
  }
  const sourceById = await loadSourceMap(project._id);
  const allItems = handover.items || [];
  const visibleItems = allItems.filter((item) =>
    citationsVisibleTo(item.citations, sourceById, project, user._id),
  );
  const hiddenItems = allItems.length - visibleItems.length;

  const withheld = await withheldForViewer({
    handover,
    project,
    sourceById,
    userId: user._id,
  });

  const referencedIds = new Set();
  for (const entry of [...(handover.recommendations || []), ...(handover.alerts || [])]) {
    for (const id of entry.claimIds || []) referencedIds.add(String(id));
  }
  const referenceVisibility = await claimVisibilityFor({
    project,
    sourceById,
    userId: user._id,
    claimIds: [...referencedIds],
  });

  const visibleItemIds = new Set(visibleItems.map((item) => String(item.claimId)));
  const referencesVisible = (entry) =>
    (entry.claimIds || []).length === 0
      ? true
      : entry.claimIds.every(
          (id) =>
            referenceVisibility.get(String(id)) === true && visibleItemIds.has(String(id)),
        );

  const recommendations = (handover.recommendations || []).filter(referencesVisible);
  const alerts = (handover.alerts || [])
    .filter(referencesVisible)
    .map((alert) => {
      const plain = typeof alert.toObject === 'function' ? alert.toObject() : alert;
      if (plain.code === 'restricted_items_excluded') {
        const count = withheld.byReason.permissions + withheld.byReason.author_permissions;
        if (count === 0) return null;
        return {
          ...plain,
          message: `${count} item(s) in this handover were excluded because the author or the recipient is not authorized to read their source. Details are intentionally not shown.`,
        };
      }
      if (plain.code === 'confirmed_answers_unshared') {
        // The stored count came from the author's view; keep the reminder but
        // never repeat a number this reviewer cannot verify.
        return {
          ...plain,
          message:
            'Some confirmed answers are withheld until a lead shares them with the project. Use the share action on the matching item.',
        };
      }
      return plain;
    })
    .filter(Boolean);

  const [feedbackRows, deliveryRows] = await Promise.all([
    HandoverFeedback.find({ handover: handover._id }).sort({ createdAt: -1 }).limit(50).lean(),
    Delivery.find({ handover: handover._id }).sort({ createdAt: -1 }).limit(10).lean(),
  ]);

  // The stored snapshot was captured from the author's view. Recompute every
  // aggregate from claims this reviewer may read so no number or sentence
  // describes a source they cannot open.
  const { claims: reviewerClaims } = await loadVisibleClaims({
    project,
    userId: user._id,
  });
  const reviewerState = reconstructState({
    project,
    claims: reviewerClaims,
    staleDays: env.staleDays,
  });
  const reviewerSnapshot = {
    ...handover.snapshot,
    counts: reviewerState.counts,
    phase: reviewerState.phase,
    readinessScore: reviewerState.readinessScore,
    lastActivityAt: reviewerState.lastActivityAt,
    activityWindow: reviewerState.activityWindow,
    generatedSummary: `Handover for ${
      handover.recipientSnapshot?.name || 'the recipient'
    }: ${summarizeCounts(reviewerState)}`,
  };
  const freshness = await freshnessForViewer({
    handover,
    project,
    sourceById,
    userId: user._id,
  });
  const checklist = buildChecklist({
    state: reviewerState,
    claims: reviewerClaims,
    project,
    sources: [...sourceById.values()],
  });
  const reviewCounts = summarizeReview({ items: visibleItems });

  return {
    id: handover._id,
    projectId: handover.project,
    recipient: handover.recipient,
    recipientSnapshot: handover.recipientSnapshot,
    roleTemplate: handover.roleTemplate,
    status: handover.status,
    version: handover.version,
    createdBy: handover.createdBy,
    createdBySnapshot: handover.createdBySnapshot,
    createdAt: handover.createdAt,
    updatedAt: handover.updatedAt,
    reviewer: handover.reviewer,
    approvedAt: handover.approvedAt,
    approvedBySnapshot: handover.approvedBySnapshot,
    rejectedAt: handover.rejectedAt,
    rejectionNote: handover.rejectionNote,
    reopenedAt: handover.reopenedAt,
    sharedAt: handover.sharedAt,
    shareOpenedAt: handover.shareOpenedAt || null,
    shareLastOpenedAt: handover.shareLastOpenedAt || null,
    shareOpenCount: handover.shareOpenCount || 0,
    reminderSentAt: handover.reminderSentAt || null,
    acknowledgedAt: handover.acknowledgedAt,
    shareExpiresAt: handover.shareExpiresAt,
    // Only a hash is stored, so the link itself is released once by the share
    // response and cannot be recovered by reading the handover later.
    sharePath: null,
    shareActive: Boolean(handover.shareTokenHash),
    shareRevokedAt: handover.revokedAt || null,
    shareRevokedReason: handover.revokedReason || null,
    feedback: feedbackRows.map((row) => ({
      id: row._id,
      claimId: row.claimId || null,
      authorName: row.authorSnapshot?.name || 'Recipient',
      authorRole: row.authorSnapshot?.role || null,
      message: row.message,
      status: row.status,
      createdAt: row.createdAt,
      resolvedAt: row.resolvedAt || null,
      resolutionNote: row.resolutionNote || null,
    })),
    deliveries: deliveryRows.map((row) => ({
      id: row._id,
      kind: row.kind,
      channel: row.channel,
      status: row.status,
      detail: row.detail,
      createdAt: row.createdAt,
    })),
    items: visibleItems.map((item) => renderItem(item, { recipient: false })),
    alerts,
    recommendations,
    withheld,
    viewerLimits: {
      someItemsHiddenByPermissions: hiddenItems > 0,
      note:
        hiddenItems > 0
          ? 'Some items are hidden because you are not authorized to read their source. Counts below include only items you can read.'
          : undefined,
    },
    redactions: {
      count: handover.redactions?.count || 0,
      kinds: handover.redactions?.kinds || [],
    },
    snapshot: reviewerSnapshot,
    generation: handover.generation,
    permissionsCheckedAt: handover.permissionsCheckedAt,
    lastAccessedAt: handover.lastAccessedAt,
    freshness,
    ...(await lifecycleFields(handover)),
    history: await predecessorHistory(handover),
    counts: reviewCounts,
    reviewNote: handover.reviewNote || null,
    override:
      handover.override?.reason
        ? {
            reason: handover.override.reason,
            byName: handover.override.byName || null,
            at: handover.override.at || null,
            pendingClaimIds: (handover.override.pendingClaimIds || []).map(String),
          }
        : null,
    checklist,
    blockers: {
      pendingItems: reviewCounts.pending,
      missingEvidence: reviewCounts.withoutEvidence,
      checklistGaps: checklist.gaps.length,
      hiddenItems,
    },
  };
}

export function summarizeReview(handover) {
  const items = handover.items || [];
  return {
    total: items.length,
    pending: items.filter((item) => item.decision === 'pending').length,
    accepted: items.filter((item) => item.decision === 'accepted').length,
    edited: items.filter((item) => item.decision === 'edited').length,
    rejected: items.filter((item) => item.decision === 'rejected').length,
    withoutEvidence: items.filter((item) => item.acceptedWithoutEvidence).length,
  };
}

export function itemSourceRemoved(item, sourceById) {
  const citations = item.citations || [];
  if (citations.length === 0) return false;
  return citations.some((citation) => {
    const source = sourceById.get(String(citation.sourceId));
    return !source || Boolean(source.deletedAt);
  });
}

/**
 * The stored freshness diff was captured from the author's view, so it may
 * quote statements whose source the recipient can no longer open. Re-check
 * each changed claim against the recipient's live permissions and drop the
 * text of anything they are not entitled to read.
 */
async function recipientFreshness({ handover, sourceById, project, userId }) {
  const freshness = handover.freshness || { status: 'current' };
  const changes = freshness.changes || [];
  const base = {
    status: freshness.status,
    checkedAt: freshness.checkedAt,
    outdatedAt: freshness.outdatedAt,
  };
  if (changes.length === 0) return { ...base, changes: [] };

  const claimIds = [
    ...new Set(changes.map((entry) => entry.claimId).filter(Boolean).map(String)),
  ];
  const claims = await Claim.find({ _id: { $in: claimIds }, project: project._id })
    .select('_id status')
    .lean();
  const evidence = await Evidence.find({ claim: { $in: claims.map((claim) => claim._id) } }).lean();
  const evidenceByClaim = new Map();
  for (const entry of evidence) {
    const key = String(entry.claim);
    if (!evidenceByClaim.has(key)) evidenceByClaim.set(key, []);
    evidenceByClaim.get(key).push(entry);
  }
  const visibleById = new Map(
    claims.map((claim) => [
      String(claim._id),
      claim.status !== 'superseded' &&
        claimVisibleTo({
          evidence: evidenceByClaim.get(String(claim._id)) || [],
          sourceById,
          project,
          userId,
        }),
    ]),
  );

  return {
    ...base,
    changes: changes.map((entry) => {
      if (visibleById.get(String(entry.claimId)) === true) return { ...entry };
      return {
        claimId: entry.claimId,
        type: entry.type,
        change: entry.change,
        reason: entry.reason,
        statement: null,
        withheld: true,
      };
    }),
  };
}

/**
 * Recipient view. Permissions are re-evaluated at read time, not trusted from
 * the moment the handover was generated: a source that became restricted (or a
 * recipient removed from the project) immediately removes the linked items.
 * Item statuses and owners are also refreshed from the live claims so the
 * recipient never acts on a snapshot the project has already moved past.
 */
export async function buildRecipientView({ handover, project, user, req, auditActor }) {
  if (!roleOf(project, user._id)) {
    throw forbidden('You do not have access to this handover');
  }
  const sourceById = await loadSourceMap(project._id);
  const items = [];
  let revoked = 0;
  let supersededItems = 0;
  let changedItemCount = 0;
  const removed = {
    permissions: 0,
    source_removed: 0,
    superseded: 0,
    evidence_missing: 0,
  };

  const itemClaimIds = (handover.items || [])
    .map((item) => item.claimId)
    .filter(Boolean);
  const liveClaims = await Claim.find({ _id: { $in: itemClaimIds }, project: project._id })
    .select('_id status ownerName ownerUser retiredAt')
    .lean();
  const liveById = new Map(
    liveClaims.map((claim) => [
      String(claim._id),
      {
        status: claim.status,
        ownerName: claim.ownerName || null,
        ownerUserId: claim.ownerUser ? String(claim.ownerUser) : null,
        retired: Boolean(claim.retiredAt),
      },
    ]),
  );

  for (const item of handover.items || []) {
    if (!['accepted', 'edited'].includes(item.decision)) continue;

    // A retired claim (source removed or re-ingested away) or a conflict
    // resolution that superseded this statement must not reach the recipient.
    const live = liveById.get(String(item.claimId));
    if (!live || live.retired) {
      supersededItems += 1;
      removed[itemSourceRemoved(item, sourceById) ? 'source_removed' : 'superseded'] += 1;
      continue;
    }
    if (live.status === 'superseded') {
      supersededItems += 1;
      removed.superseded += 1;
      continue;
    }

    const allVisible = citationsVisibleTo(
      item.citations,
      sourceById,
      project,
      user._id,
    );
    if (!allVisible) {
      revoked += 1;
      removed.permissions += 1;
      continue;
    }

    const hasVerifiedEvidence = (item.citations || []).some(
      (citation) => citation.validation !== 'failed',
    );
    if (!hasVerifiedEvidence && !item.acceptedWithoutEvidence) {
      revoked += 1;
      removed.evidence_missing += 1;
      continue;
    }

    const rendered = renderItem(item, { recipient: true });
    const statusChanged = live.status !== item.status;
    const ownerNameChanged = live.ownerName !== (item.ownerName || null);
    const ownerIdChanged =
      live.ownerUserId !== (item.ownerUser ? String(item.ownerUser) : null);
    const ownerChanged = ownerNameChanged || ownerIdChanged;
    if (statusChanged || ownerChanged) changedItemCount += 1;
    rendered.status = live.status;
    rendered.ownerName = live.ownerName;
    rendered.ownerUserId = live.ownerUserId;
    rendered.changedSinceApproval = statusChanged || ownerChanged;
    rendered.previousStatus = statusChanged ? item.status : undefined;
    rendered.previousOwnerName = ownerNameChanged ? item.ownerName || null : undefined;
    items.push(rendered);
  }

  const checkedAt = new Date();
  const hasChanges = revoked > 0 || supersededItems > 0 || changedItemCount > 0;

  // The snapshot was captured from the author's view. Rebuild its counts and
  // summary from claims this recipient may read so no aggregate describes a
  // source they cannot open.
  const { claims: recipientClaims } = await loadVisibleClaims({
    project,
    userId: user._id,
  });
  const recipientState = reconstructState({
    project,
    claims: recipientClaims,
    staleDays: env.staleDays,
  });
  const recipientSnapshot = {
    ...handover.snapshot,
    counts: recipientState.counts,
    phase: recipientState.phase,
    readinessScore: recipientState.readinessScore,
    lastActivityAt: recipientState.lastActivityAt,
    activityWindow: recipientState.activityWindow,
    generatedSummary: `Handover for ${
      handover.recipientSnapshot?.name || user.name
    }: ${summarizeCounts(recipientState)}`,
  };

  // Alerts and recommendations quote claim statements, so they are re-filtered
  // against live source permissions alongside the items themselves.
  const referencedIds = new Set();
  for (const entry of [...(handover.recommendations || []), ...(handover.alerts || [])]) {
    for (const id of entry.claimIds || []) referencedIds.add(String(id));
  }
  const referenceVisibility = new Map();
  if (referencedIds.size > 0) {
    const claims = await Claim.find({
      _id: { $in: [...referencedIds] },
      project: project._id,
    })
      .select('_id')
      .lean();
    const evidence = await Evidence.find({
      claim: { $in: claims.map((claim) => claim._id) },
    }).lean();
    const evidenceByClaim = new Map();
    for (const entry of evidence) {
      const key = String(entry.claim);
      if (!evidenceByClaim.has(key)) evidenceByClaim.set(key, []);
      evidenceByClaim.get(key).push(entry);
    }
    for (const claim of claims) {
      referenceVisibility.set(
        String(claim._id),
        claimVisibleTo({
          evidence: evidenceByClaim.get(String(claim._id)) || [],
          sourceById,
          project,
          userId: user._id,
        }),
      );
    }
  }
  const referencesVisible = (entry) =>
    (entry.claimIds || []).every((id) => referenceVisibility.get(String(id)) === true);

  const recommendations = (handover.recommendations || [])
    .filter(referencesVisible)
    .map((entry) => {
      const plain = typeof entry.toObject === 'function' ? entry.toObject() : entry;
      return {
        ...plain,
        title: redactText(plain.title || '').text,
        reason: plain.reason ? redactText(plain.reason).text : plain.reason,
      };
    });
  const alerts = (handover.alerts || [])
    .filter((alert) => alert.audience === 'recipient' && referencesVisible(alert))
    .map((alert) => {
      const plain = typeof alert.toObject === 'function' ? alert.toObject() : alert;
      return { ...plain, message: redactText(plain.message || '').text };
    });

  const recipientName = String(handover.recipientSnapshot?.name || user.name || '')
    .trim()
    .toLowerCase();
  const recipientId = String(user._id);
  const mini = (item) => ({
    claimId: item.claimId,
    type: item.type,
    statement: item.statement,
    status: item.status,
    ownerName: item.ownerName,
    ownerUserId: item.ownerUser ? String(item.ownerUser) : null,
    dueAt: item.dueAt,
    changedSinceApproval: Boolean(item.changedSinceApproval),
  });
  const firstWeek = {
    windowDays: 7,
    // Items imported before owner accounts were linked only carry a name, so
    // the fallback keeps their "you own this" board working until re-ingest.
    youOwn: items
      .filter((item) =>
        item.ownerUser
          ? String(item.ownerUser) === recipientId
          : Boolean(item.ownerName) && item.ownerName.trim().toLowerCase() === recipientName,
      )
      .map(mini),
    blocked: items.filter((item) => item.status === 'blocked').map(mini),
    doFirst: recommendations.slice(0, 3).map((entry) => ({
      kind: entry.kind,
      priority: entry.priority,
      title: entry.title,
      reason: entry.reason,
      claimIds: entry.claimIds,
      inferred: true,
    })),
  };

  await Handover.updateOne({ _id: handover._id }, { $set: { lastAccessedAt: checkedAt } });

  // One audit row per recipient per hour: a recipient reloading the page is
  // normal use, not a new event.
  const auditViewer = auditActor === undefined ? user : auditActor;
  const auditWindowStart = new Date(checkedAt.getTime() - 3_600_000);
  const recentView = await AuditEvent.findOne({
    project: project._id,
    action: 'handover.recipient_viewed',
    targetId: handover._id,
    createdAt: { $gte: auditWindowStart },
  })
    .select('_id')
    .lean();

  if (!recentView) {
    await recordAudit({
      projectId: project._id,
      actor: auditViewer,
      action: 'handover.recipient_viewed',
      targetType: 'handover',
      targetId: handover._id,
      targetLabel: `Handover v${handover.version}`,
      meta: {
        revokedItems: revoked,
        supersededItems,
        changedItemCount,
      },
      req,
    });
  }

  if (revoked > 0 || supersededItems > 0 || changedItemCount > 0) {
    const recentCheck = await AuditEvent.findOne({
      project: project._id,
      action: 'handover.permissions_rechecked',
      targetId: handover._id,
      createdAt: { $gte: auditWindowStart },
    })
      .select('_id')
      .lean();

    if (recentCheck) {
      // Fold repeated rechecks into the hour's row instead of writing one
      // event per open; the latest counts stay accurate.
      await AuditEvent.updateOne(
        { _id: recentCheck._id },
        {
          $inc: { 'meta.rechecks': 1 },
          $set: {
            'meta.revokedItems': revoked,
            'meta.supersededItems': supersededItems,
            'meta.changedItemCount': changedItemCount,
            'meta.removed': removed,
            'meta.lastCheckedAt': checkedAt,
          },
        },
      );
    } else {
      await recordAudit({
        projectId: project._id,
        actor: { name: 'threadline-permissions' },
        action: 'handover.permissions_rechecked',
        targetType: 'handover',
        targetId: handover._id,
        targetLabel: `Handover v${handover.version}`,
        meta: {
          revokedItems: revoked,
          supersededItems,
          changedItemCount,
          removed,
          rechecks: 1,
          firstCheckedAt: checkedAt,
          lastCheckedAt: checkedAt,
          reason: 'Access re-evaluated when the recipient opened the handover',
        },
        req,
      });
    }
  }

  const freshness = await recipientFreshness({
    handover,
    sourceById,
    project,
    userId: user._id,
  });

  return {
    id: handover._id,
    projectId: handover.project,
    recipientSnapshot: handover.recipientSnapshot,
    createdBySnapshot: handover.createdBySnapshot,
    roleTemplate: handover.roleTemplate,
    status: handover.status,
    version: handover.version,
    approvedAt: handover.approvedAt,
    sharedAt: handover.sharedAt,
    acknowledgedAt: handover.acknowledgedAt,
    items,
    alerts,
    recommendations,
    firstWeek,
    redactions: {
      count: handover.redactions?.count || 0,
      kinds: handover.redactions?.kinds || [],
    },
    snapshot: recipientSnapshot,
    freshness,
    ...(await lifecycleFields(handover)),
    history: await predecessorHistory(handover),
    // The acknowledgement record belongs to the recipient, but its revoked
    // list names items they may no longer read. Keep only what they saw and
    // the integrity hashes of those statements.
    acknowledgement: handover.acknowledgement
      ? {
          at: handover.acknowledgement.at,
          version: handover.acknowledgement.version,
          shownItemIds: handover.acknowledgement.shownItemIds || [],
          statementHashes: handover.acknowledgement.statementHashes || {},
        }
      : {},
    permissionRecheck: {
      checkedAt,
      // Deliberately no numeric counts: a number would describe items the
      // recipient may not read. Per-item "changed since approval" labels below
      // carry the detail they are entitled to.
      contentChanged: hasChanges,
      note: hasChanges
        ? 'Some items changed since this handover was approved. The current state may differ from what you acknowledged.'
        : undefined,
    },
  };
}

/**
 * Re-evaluates every live handover after connected-source content changed and
 * records an outdated status with a readable diff. Runs as the pipeline, using
 * the recipient's visibility so the stored diff matches what they would see.
 */
