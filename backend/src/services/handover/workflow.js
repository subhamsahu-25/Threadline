import { createHash, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { truncate } from '../../lib/text.js';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../../lib/errors.js';
import { redactText } from '../../lib/redaction.js';
import { useSession, withOptionalTransaction } from '../../lib/transactions.js';
import {
  AuditEvent,
  Claim,
  Delivery,
  Evidence,
  Handover,
  HandoverFeedback,
  HandoverVersion,
  Project,
  Source,
  User,
} from '../../models/index.js';
import {
  canContribute,
  canManageProject,
  citationsVisibleTo,
  claimVisibleTo,
  isIncoming,
  isMember,
  roleOf,
  sourceAccessLabel,
  sourceVisibleTo,
} from '../access/policy.js';
import { recordAudit } from '../audit.js';
import { deliverOutbound } from '../delivery.js';
import { leadIds, notify } from '../notifications.js';
import { loadVisibleClaims } from '../projectState.js';
import { reconstructState, summarizeCounts } from '../reconstruction/state.js';
import {
  TEMPLATES,
  buildComposition,
  buildItemForClaim,
  emptyWithheld,
  itemContentHash,
  tallyWithheld,
  templateIncludes,
} from './compose.js';

import { loadSourceMap } from './sourceMap.js';

export { loadSourceMap };

export function shareIsActive(handover, now = Date.now()) {
  if (!handover.shareTokenHash || !handover.shareExpiresAt) return false;
  return new Date(handover.shareExpiresAt).getTime() > now;
}

export function handoverAccess({ handover, project, user }) {
  const role = roleOf(project, user._id);
  const isRecipient = String(handover.recipient) === String(user._id);
  const isCreator = String(handover.createdBy) === String(user._id);
  const isLead = canManageProject(project, user);
  // Acknowledgement is the recipient's own copy. A link expiring only closes
  // the share link; the named member keeps reading until they leave the
  // project. Before acknowledgement the live link is still the only proof
  // that sharing was intended. A superseded handover stays readable as
  // history, without a live link and without any write affordance.
  const recipientMayView =
    isRecipient &&
    isMember(project, user._id) &&
    (handover.status === 'acknowledged'
      ? !handover.revokedAt
      : handover.status === 'superseded'
        ? true
        : handover.status === 'shared' && shareIsActive(handover));
  // An incoming recipient only ever receives. Drafts or handovers they
  // authored under the old, looser seat are not theirs to read anymore.
  const canView = isIncoming(project, user._id)
    ? recipientMayView
    : isCreator || isLead || recipientMayView;
  return {
    role,
    isRecipient,
    isCreator,
    isLead,
    canView,
  };
}

import { hiddenCitationItems, itemSourceRemoved } from './views.js';

export {
  buildRecipientView,
  buildReviewerView,
  itemSourceRemoved,
  renderItem,
  summarizeReview,
} from './views.js';

export async function refreshOutdatedHandovers({ projectId, req } = {}) {
  const project = await Project.findById(projectId);
  if (!project) return 0;

  const handovers = await Handover.find({
    project: project._id,
    status: { $in: ['draft', 'in_review', 'approved', 'shared', 'acknowledged'] },
  });

  let transitioned = 0;
  for (const handover of handovers) {
    const comparison = await compareHandover({ handover, project });
    const wasOutdated = handover.freshness?.status === 'outdated';

    if (!comparison.changed) {
      if (wasOutdated) {
        handover.freshness = { status: 'current', checkedAt: comparison.checkedAt, changes: [] };
        await handover.save();
      }
      continue;
    }

    handover.freshness = {
      status: 'outdated',
      checkedAt: comparison.checkedAt,
      outdatedAt: handover.freshness?.outdatedAt || new Date(),
      changes: comparison.changes.slice(0, 25),
    };
    await handover.save();

    if (!wasOutdated) {
      transitioned += 1;
      await recordAudit({
        projectId: project._id,
        actor: { name: 'threadline-sync' },
        action: 'handover.marked_outdated',
        targetType: 'handover',
        targetId: handover._id,
        targetLabel: `Handover v${handover.version}`,
        meta: comparison.counts,
        req,
      });

      // A draft nobody has seen yet does not need a notification; only a
      // handover that is in review or already released to the recipient does.
      if (handover.status !== 'draft') {
        await notify({
          project,
          recipients: [...leadIds(project), String(handover.createdBy)],
          type: 'handover.outdated',
          entityType: 'handover',
          entityId: handover._id,
        });
      }
    }
  }
  return transitioned;
}

export async function saveVersion(
  handover,
  actor,
  reason,
  { changedClaimIds, session } = {},
) {
  handover.version = (handover.version || 0) + 1;
  await handover.save(session ? { session } : undefined);

  // Only per-item review actions ask for a diff. A diff stores the changed
  // items instead of repeating all N items (and their quotes) in every row;
  // versionDiff rebuilds the full list by walking the chain.
  let snapshot = handover.toObject();
  if (Array.isArray(changedClaimIds)) {
    const changed = new Set(changedClaimIds.map(String));
    snapshot = {
      ...snapshot,
      items: (snapshot.items || []).filter((item) => changed.has(String(item.claimId))),
      diff: true,
    };
  }

  const row = {
    handover: handover._id,
    project: handover.project,
    version: handover.version,
    reason,
    actor: actor._id,
    actorName: actor.name,
    snapshot,
  };
  try {
    if (session) {
      await HandoverVersion.create([row], { session });
    } else {
      await HandoverVersion.create(row);
    }
  } catch (error) {
    // Two saves that raced past the read produced the same version number.
    // Move this write to the next free number instead of losing its history.
    if (error?.code !== 11000) throw error;
    handover.version += 1;
    await handover.save(session ? { session } : undefined);
    if (session) {
      await HandoverVersion.create([{ ...row, version: handover.version }], { session });
    } else {
      await HandoverVersion.create({ ...row, version: handover.version });
    }
  }
}

export function findItem(handover, claimId) {
  const item = (handover.items || []).find(
    (entry) => String(entry.claimId) === String(claimId),
  );
  if (!item) throw notFound('That item is not part of this handover');
  return item;
}

/**
 * A recipient-ineligible confirmed answer is withheld from the draft, so it
 * has no item row to review. This is the explicit lead action that shares its
 * source with the project and then adds the item back for review.
 */
async function shareWithheldConfirmation({ handover, project, actor, claimId }) {
  if (!canManageProject(project, actor)) {
    throw forbidden('Only a project lead can share a confirmed answer with the whole project');
  }
  const claim = await Claim.findOne({
    _id: claimId,
    project: project._id,
    retiredAt: null,
  });
  if (!claim || claim.origin !== 'person_confirmed') {
    throw notFound('That item is not part of this handover');
  }

  const evidence = await Evidence.find({ claim: claim._id }).select('source').lean();
  const sourceIds = [...new Set(evidence.map((entry) => String(entry.source)))];
  const confirmationSources = await Source.find({
    _id: { $in: sourceIds },
    project: project._id,
    kind: 'confirmation',
    deletedAt: null,
  });
  if (confirmationSources.length === 0) {
    throw badRequest('This item is not backed by a confirmed answer');
  }

  await Source.updateMany(
    { _id: { $in: confirmationSources.map((source) => source._id) } },
    { $set: { visibility: { scope: 'project', roles: [], users: [] } } },
  );

  const item = await buildItemForClaim({ project, claimId: claim._id });
  if (!item) throw notFound('That item is not part of this handover');
  item.restrictedToRecipient = false;
  handover.items.push(item);

  const entries = (handover.withheld?.entries || []).filter(
    (entry) => String(entry.claimId) !== String(claim._id),
  );
  if (handover.withheld) {
    const tally = tallyWithheld(entries);
    handover.withheld.entries = tally.entries;
    handover.withheld.total = tally.total;
    handover.withheld.byType = tally.byType;
    handover.withheld.byReason = tally.byReason;
    const { byReason } = tally;
    handover.alerts = (handover.alerts || []).filter(
      (alert) => alert.code !== 'confirmed_answers_unshared',
    );
    if (byReason.permissions > 0) {
      handover.alerts.push({
        code: 'confirmed_answers_unshared',
        severity: 'info',
        message:
          'Some answers are withheld until a lead shares them with the project.',
        audience: 'reviewer',
      });
    }
  }

  return item;
}

export async function reviewItem({
  handover,
  project,
  actor,
  claimId,
  decision,
  editedStatement,
  note,
  shareWithProject = false,
  req,
  persist = true,
}) {
  if (!['draft', 'in_review'].includes(handover.status)) {
    throw badRequest(`Cannot review items while the handover is ${handover.status}`);
  }

  const options = ['accepted', 'rejected', 'edited', 'pending'];
  if (!options.includes(decision)) {
    throw badRequest(`decision must be one of: ${options.join(', ')}`);
  }

  let item = (handover.items || []).find(
    (entry) => String(entry.claimId) === String(claimId),
  );
  if (!item) {
    if (!shareWithProject) throw notFound('That item is not part of this handover');
    item = await shareWithheldConfirmation({ handover, project, actor, claimId });
  }

  const sourceById = await loadSourceMap(project._id);
  const hidden = citationsVisibleTo([item], sourceById, project, actor._id);
  if (hidden.length > 0) {
    throw forbidden('You cannot review an item whose evidence you are not authorized to read');
  }

  const hasVerifiedEvidence = (item.citations || []).some(
    (citation) => citation.validation !== 'failed',
  );

  // Accepting something no verbatim quote supports is allowed, but the
  // reviewer must say why. The recipient sees that it was accepted without
  // evidence rather than it silently looking verified.
  if (
    ['accepted', 'edited'].includes(decision) &&
    !hasVerifiedEvidence &&
    !String(note ?? '').trim()
  ) {
    throw badRequest(
      'A note is required when accepting an item that has no verified source quote',
    );
  }

  if (decision === 'edited') {
    const statement = String(editedStatement ?? '').trim().slice(0, 1200);
    if (!statement) throw badRequest('editedStatement is required when decision is "edited"');
    const redacted = redactText(statement);
    item.decision = 'edited';
    item.editedStatement = redacted.text;
    if (redacted.count > 0) item.redactionCount = (item.redactionCount || 0) + redacted.count;
    item.acceptedWithoutEvidence = !hasVerifiedEvidence;
  } else if (decision === 'accepted') {
    item.decision = 'accepted';
    item.editedStatement = undefined;
    item.acceptedWithoutEvidence = !hasVerifiedEvidence;
  } else if (decision === 'pending') {
    item.decision = 'pending';
    item.editedStatement = undefined;
    item.acceptedWithoutEvidence = false;
  } else {
    item.decision = 'rejected';
    item.editedStatement = undefined;
    item.acceptedWithoutEvidence = false;
  }

  item.reviewerNote = note ? String(note).slice(0, 600) : undefined;
  // Remembers exactly what was reviewed, so a regenerated draft can carry this
  // decision only while the statement, status, owner and evidence are unchanged.
  if (decision === 'pending') {
    item.reviewedHash = undefined;
  } else {
    item.reviewedHash = itemContentHash(item);
  }

  if (shareWithProject) {
    if (!['accepted', 'edited'].includes(item.decision)) {
      throw badRequest('Share a confirmed answer only after accepting or editing the item');
    }
    if (!canManageProject(project, actor)) {
      throw forbidden('Only a project lead can share a confirmed answer with the whole project');
    }
    const evidence = await Evidence.find({ claim: item.claimId }).select('source').lean();
    const sourceIds = [...new Set(evidence.map((entry) => String(entry.source)))];
    const confirmationSources = await Source.find({
      _id: { $in: sourceIds },
      project: project._id,
      kind: 'confirmation',
      deletedAt: null,
    });
    if (confirmationSources.length === 0) {
      throw badRequest('This item is not backed by a confirmed answer');
    }
    await Source.updateMany(
      { _id: { $in: confirmationSources.map((source) => source._id) } },
      { $set: { visibility: { scope: 'project', roles: [], users: [] } } },
    );
    item.restrictedToRecipient = false;

    await recordAudit({
      projectId: project._id,
      actor,
      action: 'claim.shared_with_project',
      targetType: 'claim',
      targetId: claimId,
      targetLabel: truncate(item.statement || '', 120),
      meta: { sourceIds },
      req,
      critical: true,
    });
  }

  // Versions are readable by anyone who can see this handover, including
  // people who cannot read this item's source. The reason names the decision
  // and claim only; the statement is rendered at read time through the
  // viewer's visibility filter. A bulk call writes one diff version for all
  // the decisions it applied instead of one per item.
  if (persist) {
    await saveVersion(handover, actor, `${decision} item ${claimId}`, {
      changedClaimIds: [claimId],
    });

    await recordAudit({
      projectId: project._id,
      actor,
      action: 'handover.item_reviewed',
      targetType: 'handover',
      targetId: handover._id,
      targetLabel: `Handover v${handover.version}`,
      meta: { claimId: String(claimId), decision },
      req,
      critical: true,
    });
  }

  return item;
}

/**
 * Applies many decisions in one request and records one history row. The
 * "accept all" action used to send one PATCH per item, which cost N round
 * trips, N full reviewer responses and N full snapshots.
 */
export async function reviewItems({ handover, project, actor, decisions, req }) {
  if (!['draft', 'in_review'].includes(handover.status)) {
    throw badRequest(`Cannot review items while the handover is ${handover.status}`);
  }
  if (!Array.isArray(decisions) || decisions.length === 0) {
    throw badRequest('Provide at least one decision');
  }
  if (decisions.length > 200) {
    throw badRequest('A bulk review can apply at most 200 decisions');
  }

  const applied = [];
  for (const entry of decisions) {
    const item = await reviewItem({
      handover,
      project,
      actor,
      claimId: entry.claimId,
      decision: entry.decision,
      editedStatement: entry.editedStatement,
      note: entry.note,
      shareWithProject: false,
      req,
      // The whole batch is saved together below; a failed decision must not
      // leave earlier ones half-written.
      persist: false,
    });
    applied.push(item);
  }

  await saveVersion(
    handover,
    actor,
    `bulk review: ${applied.length} item(s)`,
    { changedClaimIds: applied.map((item) => item.claimId) },
  );

  await recordAudit({
    projectId: project._id,
    actor,
    action: 'handover.items_reviewed',
    targetType: 'handover',
    targetId: handover._id,
    targetLabel: `Handover v${handover.version}`,
    meta: {
      count: applied.length,
      decisions: applied.map((item) => ({
        claimId: String(item.claimId),
        decision: item.decision,
      })),
    },
    req,
    critical: true,
  });

  return applied;
}

export async function submitForReview({ handover, project, actor, req }) {
  // Authorization comes before every state or idempotency check so a caller
  // who cannot act on this handover learns nothing about its current status.
  if (
    !canContribute(project, actor) ||
    (!canManageProject(project, actor) && String(handover.createdBy) !== String(actor._id))
  ) {
    throw forbidden('Only the author or a project lead can submit this handover');
  }
  // Repeating a transition the handover already reached is a no-op, so a
  // double-click or retried request cannot create a second version.
  if (handover.status === 'in_review') return { idempotent: true };
  if (handover.status !== 'draft') {
    throw badRequest(`Only a draft can be submitted (current status: ${handover.status})`);
  }
  const decided = (handover.items || []).filter((item) =>
    ['accepted', 'edited'].includes(item.decision),
  );
  if (decided.length === 0) {
    throw unprocessable('Accept or edit at least one item before submitting for review');
  }

  handover.status = 'in_review';
  await saveVersion(
    handover,
    actor,
    `submitted for review with ${decided.length} accepted item(s)`,
  );

  await recordAudit({
    projectId: project._id,
    actor,
    action: 'handover.submitted',
    targetType: 'handover',
    targetId: handover._id,
    targetLabel: `Handover v${handover.version}`,
    meta: { acceptedItems: decided.length },
    req,
    critical: true,
  });

  await notify({
    project,
    recipients: leadIds(project),
    type: 'handover.submitted',
    entityType: 'handover',
    entityId: handover._id,
    actor,
  });
}

export async function approveHandover({
  handover,
  project,
  actor,
  note,
  override = false,
  overrideReason,
  req,
}) {
  // Identity and role first: the idempotent shortcut must not answer a caller
  // who is not allowed to approve anything.
  if (String(handover.recipient) === String(actor._id)) {
    throw forbidden('The recipient of a handover cannot approve it');
  }
  if (!canManageProject(project, actor)) {
    throw forbidden('Only a project lead can approve a handover');
  }
  if (handover.status === 'approved') return { idempotent: true };
  if (handover.status !== 'in_review') {
    throw badRequest(`Only a handover in review can be approved (current: ${handover.status})`);
  }
  if (
    project.settings?.requireSeparateApprover &&
    String(handover.createdBy) === String(actor._id)
  ) {
    throw forbidden(
      'This project requires a different person to approve the handover they prepared',
    );
  }

  const sourceById = await loadSourceMap(project._id);
  const allItems = handover.items || [];

  // Items the approver cannot read are outside their remit. Pending items they
  // cannot see must not deadlock approval; accepted ones still block it because
  // a lead may only vouch for evidence they can read themselves.
  const readableItems = allItems.filter(
    (item) => hiddenCitationItems([item], sourceById, project, actor._id).length === 0,
  );
  const pending = readableItems.filter((item) => item.decision === 'pending');
  const pendingClaimIds = pending.map((item) => item.claimId);
  if (pending.length > 0 && !override) {
    throw unprocessable(
      `${pending.length} item(s) still need a review decision before approval`,
      { pendingClaimIds },
    );
  }
  const reason = String(overrideReason ?? '').trim();
  if (pending.length > 0 && reason.length < 20) {
    throw badRequest(
      'An override needs a documented reason of at least 20 characters',
    );
  }

  const approvedItems = allItems.filter((item) =>
    ['accepted', 'edited'].includes(item.decision),
  );
  const hidden = hiddenCitationItems(approvedItems, sourceById, project, actor._id);
  if (hidden.length > 0) {
    throw forbidden(
      'You cannot approve this handover because you are not authorized to read the evidence behind some accepted items',
      { hiddenClaimIds: hidden.map((item) => item.claimId) },
    );
  }

  const approvingOverride = pending.length > 0;
  handover.status = 'approved';
  handover.reviewer = actor._id;
  handover.approvedAt = new Date();
  handover.approvedBySnapshot = { name: actor.name, email: actor.email };
  if (approvingOverride) {
    handover.override = {
      reason: reason.slice(0, 600),
      by: actor._id,
      byName: actor.name,
      at: new Date(),
      pendingClaimIds,
    };
    handover.reviewNote = [
      `OVERRIDE: ${reason}`,
      note ? String(note).trim() : '',
    ]
      .filter(Boolean)
      .join(' / ')
      .slice(0, 600);
  } else if (note) {
    handover.reviewNote = String(note).slice(0, 600);
  }
  await withOptionalTransaction((session) =>
    saveVersion(
      handover,
      actor,
      approvingOverride
        ? `approved by ${actor.name} with ${approvedItems.length} item(s) (override)`
        : `approved by ${actor.name} with ${approvedItems.length} item(s)`,
      { session },
    ),
  );

  await recordAudit({
    projectId: project._id,
    actor,
    action: approvingOverride ? 'handover.approved_with_override' : 'handover.approved',
    targetType: 'handover',
    targetId: handover._id,
    targetLabel: `Handover v${handover.version}`,
    meta: {
      acceptedItems: approvedItems.length,
      note: note || null,
      ...(approvingOverride
        ? { overrideReason: reason.slice(0, 600), pendingClaimIds }
        : {}),
    },
    req,
    critical: true,
  });

  await notify({
    project,
    recipients: [handover.createdBy],
    type: 'handover.approved',
    entityType: 'handover',
    entityId: handover._id,
    actor,
  });
}

export async function recipientPreviewSources({ handover, project }) {
  const cited = new Set();
  for (const item of handover.items || []) {
    for (const citation of item.citations || []) {
      if (citation.sourceId) cited.add(String(citation.sourceId));
    }
  }
  const sources = cited.size
    ? await Source.find({ _id: { $in: [...cited] }, project: project._id }).lean()
    : [];
  const byId = new Map(sources.map((source) => [String(source._id), source]));
  const entries = [...cited]
    .map((id) => byId.get(id))
    .filter(Boolean)
    .map((source) => ({
      id: String(source._id),
      name: source.name,
      kind: source.kind,
      accessLabel: sourceAccessLabel(source.visibility),
      recipientCanRead: sourceVisibleTo(source, project, handover.recipient),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const items = (handover.items || []).map((item) => {
    const restrictedSourceIds = (item.citations || [])
      .map((citation) => byId.get(String(citation.sourceId)))
      .filter((source) => source && !sourceVisibleTo(source, project, handover.recipient))
      .map((source) => String(source._id));
    return {
      claimId: item.claimId,
      readable: restrictedSourceIds.length === 0,
      restrictedSourceIds: [...new Set(restrictedSourceIds)],
    };
  });

  return {
    recipient: {
      id: String(handover.recipient),
      name: handover.recipientSnapshot?.name || null,
      role: handover.recipientSnapshot?.role || null,
    },
    sources: entries,
    items,
    counts: {
      sources: entries.length,
      restricted: entries.filter((entry) => !entry.recipientCanRead).length,
      itemTotal: items.length,
      itemRestricted: items.filter((entry) => !entry.readable).length,
    },
  };
}

export async function grantRecipientAccess({ handover, project, actor, enabled, req }) {
  if (!['draft', 'in_review', 'approved'].includes(handover.status)) {
    throw badRequest(
      `Access can only be adjusted before sharing (current status: ${handover.status})`,
    );
  }
  const recipientId = String(handover.recipient);
  const cited = new Set();
  for (const item of handover.items || []) {
    for (const citation of item.citations || []) {
      if (citation.sourceId) cited.add(String(citation.sourceId));
    }
  }
  const sources = cited.size
    ? await Source.find({ _id: { $in: [...cited] }, project: project._id, deletedAt: null })
    : [];

  const granted = [];
  const revoked = [];
  const skipped = [];
  for (const source of sources) {
    if (source.kind === 'confirmation') {
      skipped.push({ id: String(source._id), name: source.name, reason: 'confirmation_source' });
      continue;
    }
    if (source.visibility?.scope !== 'users') {
      skipped.push({
        id: String(source._id),
        name: source.name,
        reason: source.visibility?.scope === 'roles' ? 'team_scope' : 'public',
      });
      continue;
    }
    const users = (source.visibility.users || []).map(String);
    const named = users.includes(recipientId);
    if (enabled && !named) {
      source.visibility.users.push(handover.recipient);
      await source.save();
      granted.push({ id: String(source._id), name: source.name });
    } else if (!enabled && named) {
      source.visibility.users = source.visibility.users.filter(
        (entry) => String(entry?._id ?? entry) !== recipientId,
      );
      await source.save();
      revoked.push({ id: String(source._id), name: source.name });
    } else {
      skipped.push({
        id: String(source._id),
        name: source.name,
        reason: named ? 'already_granted' : 'not_granted',
      });
    }
  }

  await recordAudit({
    projectId: project._id,
    actor,
    action: enabled ? 'handover.access_granted' : 'handover.access_revoked',
    targetType: 'handover',
    targetId: handover._id,
    targetLabel: `Handover v${handover.version}`,
    meta: {
      recipientId,
      grantedCount: granted.length,
      revokedCount: revoked.length,
      sourceIds: (enabled ? granted : revoked).map((entry) => entry.id),
    },
    req,
    critical: true,
  });

  return {
    granted,
    revoked,
    skipped,
    ...(await recipientPreviewSources({ handover, project })),
  };
}

export async function rejectHandover({ handover, project, actor, note, req }) {
  if (!canManageProject(project, actor)) {
    throw forbidden('Only a project lead can reject a handover');
  }
  if (handover.status === 'rejected') return { idempotent: true };
  if (!['draft', 'in_review'].includes(handover.status)) {
    throw badRequest(`Cannot reject a handover that is ${handover.status}`);
  }
  const reason = String(note ?? '').trim();
  if (!reason) throw badRequest('A rejection note is required');

  handover.status = 'rejected';
  handover.rejectedAt = new Date();
  handover.rejectionNote = reason.slice(0, 600);
  // The note stays on the handover for the author and leads; the version
  // reason is world-readable within the handover and must not embed it.
  await withOptionalTransaction((session) =>
    saveVersion(handover, actor, 'rejected', { session }),
  );

  await recordAudit({
    projectId: project._id,
    actor,
    action: 'handover.rejected',
    targetType: 'handover',
    targetId: handover._id,
    targetLabel: `Handover v${handover.version}`,
    meta: { note: reason },
    req,
    critical: true,
  });

  await notify({
    project,
    recipients: [handover.createdBy],
    type: 'handover.rejected',
    entityType: 'handover',
    entityId: handover._id,
    actor,
  });
}

export async function reopenHandover({ handover, project, actor, req }) {
  if (!canContribute(project, actor)) {
    throw forbidden('Incoming recipients cannot reopen handovers');
  }
  if (!canManageProject(project, actor) && String(handover.createdBy) !== String(actor._id)) {
    throw forbidden('Only the author or a project lead can reopen this handover');
  }
  if (handover.status === 'draft' && handover.reopenedAt) return { idempotent: true };
  if (handover.status !== 'rejected') {
    throw badRequest(`Only a rejected handover can be reopened (current: ${handover.status})`);
  }

  handover.status = 'draft';
  handover.reopenedAt = new Date();
  await withOptionalTransaction((session) =>
    saveVersion(handover, actor, 'reopened for further review', { session }),
  );

  await recordAudit({
    projectId: project._id,
    actor,
    action: 'handover.reopened',
    targetType: 'handover',
    targetId: handover._id,
    targetLabel: `Handover v${handover.version}`,
    meta: { rejectionNote: handover.rejectionNote || null },
    req,
    critical: true,
  });
}

export function hashShareToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Once the replacement is actually shared, every earlier released handover in
 * its regeneration chain stops being current: it is marked superseded and its
 * share link is revoked. The old records stay readable as history, but the
 * recipient can no longer act on two live handovers at once.
 */
async function supersedeEarlierReleases({ handover, project, actor, session }) {
  let cursor = handover.regeneratedFrom;
  const events = [];
  if (!cursor) return events;
  const seen = new Set([String(handover._id)]);

  for (let depth = 0; cursor && depth < 20; depth += 1) {
    const id = String(cursor);
    if (seen.has(id)) break;
    seen.add(id);

    const earlier = await useSession(Handover.findById(id), session);
    if (!earlier) break;
    const next = earlier.regeneratedFrom;
    if (!['shared', 'acknowledged'].includes(earlier.status)) {
      cursor = next;
      continue;
    }

    const hadLink = Boolean(earlier.shareTokenHash);
    earlier.status = 'superseded';
    earlier.supersededAt = new Date();
    earlier.supersededBy = handover._id;
    earlier.shareToken = undefined;
    earlier.shareTokenHash = undefined;
    earlier.shareExpiresAt = undefined;
    if (hadLink) {
      earlier.revokedAt = new Date();
      earlier.revokedReason = 'Superseded by a newer handover';
    }
    await saveVersion(earlier, actor, 'superseded by a newer handover', { session });
    events.push({ handover: earlier, hadLink });
    cursor = next;
  }
  return events;
}

export async function shareHandover({
  handover,
  project,
  actor,
  confirmRotation = false,
  req,
}) {
  if (String(handover.recipient) === String(actor._id)) {
    throw forbidden('The recipient cannot share their own handover');
  }
  if (!canContribute(project, actor)) {
    throw forbidden('Incoming recipients cannot share handovers');
  }
  if (!canManageProject(project, actor) && String(handover.createdBy) !== String(actor._id)) {
    throw forbidden('Only the author or a project lead can share this handover');
  }
  if (!['approved', 'shared', 'acknowledged'].includes(handover.status)) {
    throw badRequest(
      `Only an approved handover can be shared (current: ${handover.status})`,
    );
  }

  const rotating = Boolean(handover.shareTokenHash);
  if (rotating && !confirmRotation) {
    throw conflict(
      'This handover already has an active share link. Confirm rotation to invalidate the current link before issuing a new one.',
      { confirmRotation: true },
    );
  }

  const token = randomBytes(24).toString('hex');
  // Re-issuing a link for an acknowledged handover renews access without
  // demanding a new review and approval; the recipient keeps their copy.
  if (handover.status !== 'acknowledged') handover.status = 'shared';
  handover.sharedAt = new Date();
  // Only the hash is persisted; the plaintext link is handed back once below.
  handover.shareToken = undefined;
  handover.shareTokenHash = hashShareToken(token);
  handover.shareExpiresAt = new Date(Date.now() + env.shareTtlDays * 86_400_000);
  handover.revokedAt = undefined;
  handover.revokedReason = undefined;
  // A new link starts a new read history. The old link's opens must not be
  // reported against the link the recipient is about to receive.
  handover.shareOpenedAt = undefined;
  handover.shareLastOpenedAt = undefined;
  handover.shareOpenCount = 0;
  handover.reminderSentAt = undefined;

  // The share and the closing of earlier releases in the regeneration chain
  // must land together: a half-applied share would leave two live handovers.
  const supersededEvents = await withOptionalTransaction(async (session) => {
    await saveVersion(
      handover,
      actor,
      rotating
        ? 'share link rotated; the previous link was invalidated'
        : 'shared with recipient',
      { session },
    );
    return supersedeEarlierReleases({ handover, project, actor, session });
  });

  for (const event of supersededEvents) {
    await recordAudit({
      projectId: project._id,
      actor,
      action: 'handover.superseded',
      targetType: 'handover',
      targetId: event.handover._id,
      targetLabel: `Handover v${event.handover.version}`,
      meta: { supersededBy: String(handover._id), shareRevoked: event.hadLink },
      req,
      critical: true,
    });
  }
  const supersededEarlier = supersededEvents.length;

  await recordAudit({
    projectId: project._id,
    actor,
    action: rotating ? 'handover.share_rotated' : 'handover.shared',
    targetType: 'handover',
    targetId: handover._id,
    targetLabel: `Handover v${handover.version}`,
    meta: { shareExpiresAt: handover.shareExpiresAt, supersededEarlier },
    req,
    critical: true,
  });

  await notify({
    project,
    recipients: [handover.recipient],
    type: 'handover.shared',
    entityType: 'handover',
    entityId: handover._id,
    actor,
  });

  await deliverOutbound({
    projectId: project._id,
    handoverId: handover._id,
    kind: 'handover.shared',
    text: `A handover for ${handover.recipientSnapshot?.name || 'the recipient'} is ready in ${project.name}. Open Threadline for the share link.`,
    createdBy: actor._id,
  });

  return token;
}

export async function revokeShare({ handover, project, actor, reason, req }) {
  if (!canManageProject(project, actor) && String(handover.createdBy) !== String(actor._id)) {
    throw forbidden('Only the author or a project lead can revoke this share link');
  }
  if (!handover.shareTokenHash) return { idempotent: true };

  handover.shareToken = undefined;
  handover.shareTokenHash = undefined;
  handover.shareExpiresAt = undefined;
  handover.revokedAt = new Date();
  handover.revokedReason = String(reason || 'Revoked by the author').slice(0, 600);
  await withOptionalTransaction((session) =>
    saveVersion(handover, actor, 'share link revoked', { session }),
  );

  await recordAudit({
    projectId: project._id,
    actor,
    action: 'handover.share_revoked',
    targetType: 'handover',
    targetId: handover._id,
    targetLabel: `Handover v${handover.version}`,
    meta: { reason: handover.revokedReason },
    req,
    critical: true,
  });

  await notify({
    project,
    recipients: [handover.recipient],
    type: 'handover.revoked',
    entityType: 'handover',
    entityId: handover._id,
    actor,
  });

  return { idempotent: false };
}

/**
 * Called when a member leaves. A share addressed to them can never open
 * again, and an author who left can no longer finish a draft. Both are
 * closed here and the leads are told which handovers still need a person,
 * instead of leaving a live-looking link or an orphaned draft behind.
 */
export async function detachMemberFromHandovers({ project, userId, actor, req }) {
  const affected = await Handover.find({
    project: project._id,
    $or: [{ recipient: userId }, { createdBy: userId }],
  });
  const leads = leadIds(project);
  let revoked = 0;

  for (const handover of affected) {
    const isRecipient = String(handover.recipient) === String(userId);
    if (isRecipient && handover.shareTokenHash) {
      handover.shareToken = undefined;
      handover.shareTokenHash = undefined;
      handover.shareExpiresAt = undefined;
      handover.revokedAt = new Date();
      handover.revokedReason = 'The recipient was removed from the project';
      await withOptionalTransaction((session) =>
        saveVersion(
          handover,
          actor,
          'share link revoked because the recipient left the project',
          { session },
        ),
      );
      revoked += 1;

      await recordAudit({
        projectId: project._id,
        actor,
        action: 'handover.share_revoked',
        targetType: 'handover',
        targetId: handover._id,
        targetLabel: `Handover v${handover.version}`,
        meta: { reason: 'recipient_removed' },
        req,
        critical: true,
      });
    }

    if (['draft', 'in_review', 'approved', 'shared'].includes(handover.status)) {
      await notify({
        project,
        recipients: leads,
        type: 'handover.member_left',
        entityType: 'handover',
        entityId: handover._id,
        actor,
      });
    }
  }

  return { affected: affected.length, revoked };
}

export async function acknowledgeHandover({
  handover,
  project,
  actor,
  req,
  channel,
  auditActor,
}) {
  // The recipient check runs before status and idempotency checks: nobody else
  // may learn whether this handover is shared, acknowledged or expired.
  if (String(handover.recipient) !== String(actor._id)) {
    throw forbidden('Only the recipient can acknowledge this handover');
  }
  if (!shareIsActive(handover)) {
    throw forbidden('This share link is no longer active');
  }
  if (handover.status === 'acknowledged') {
    return { idempotent: true, acknowledgement: handover.acknowledgement };
  }
  if (handover.status !== 'shared') {
    throw badRequest(`Only a shared handover can be acknowledged (current: ${handover.status})`);
  }

  const sourceById = await loadSourceMap(project._id);
  const reviewedItems = (handover.items || []).filter((item) =>
    ['accepted', 'edited'].includes(item.decision),
  );
  const liveClaims = await Claim.find({
    _id: { $in: reviewedItems.map((item) => item.claimId).filter(Boolean) },
    project: project._id,
  })
    .select('_id status retiredAt')
    .lean();
  const liveById = new Map(
    liveClaims.map((claim) => [
      String(claim._id),
      { status: claim.status, retired: Boolean(claim.retiredAt) },
    ]),
  );

  const shownItemIds = [];
  const revokedItems = [];
  const statementHashes = {};
  for (const item of reviewedItems) {
    const live = liveById.get(String(item.claimId));
    if (!live || live.retired || live.status === 'superseded') {
      revokedItems.push({
        claimId: item.claimId,
        type: item.type,
        reason: itemSourceRemoved(item, sourceById) ? 'source_removed' : 'superseded',
      });
      continue;
    }
    const visible = citationsVisibleTo(
      item.citations,
      sourceById,
      project,
      actor._id,
    );
    if (!visible) {
      revokedItems.push({ claimId: item.claimId, type: item.type, reason: 'permissions' });
      continue;
    }
    const hasVerifiedEvidence = (item.citations || []).some(
      (citation) => citation.validation !== 'failed',
    );
    if (!hasVerifiedEvidence && !item.acceptedWithoutEvidence) {
      revokedItems.push({
        claimId: item.claimId,
        type: item.type,
        reason: 'evidence_missing',
      });
      continue;
    }

    const statement = (item.decision === 'edited' ? item.editedStatement : item.statement) || '';
    shownItemIds.push(item.claimId);
    statementHashes[String(item.claimId)] = createHash('sha256').update(statement).digest('hex');
  }

  const acknowledgedVersion = handover.version;
  handover.status = 'acknowledged';
  handover.acknowledgedAt = new Date();
  handover.acknowledgement = {
    at: handover.acknowledgedAt,
    version: acknowledgedVersion,
    shownItemIds,
    revokedItems,
    statementHashes,
  };
  await saveVersion(
    handover,
    actor,
    `acknowledged by ${actor.name}: ${shownItemIds.length} item(s), ${revokedItems.length} changed since approval`,
  );

  const auditViewer = auditActor === undefined ? actor : auditActor;
  await recordAudit({
    projectId: project._id,
    actor: auditViewer,
    action: 'handover.acknowledged',
    targetType: 'handover',
    targetId: handover._id,
    targetLabel: `Handover v${handover.version}`,
    meta: {
      shownItems: shownItemIds.length,
      revokedItems: revokedItems.length,
      acknowledgedVersion,
      ...(channel ? { channel } : {}),
    },
    req,
    critical: true,
  });
}

/**
 * Read-only comparison between a handover and the current project state. The
 * eligibility test mirrors composition exactly: the template, sensitivity and
 * the same author/recipient visibility, with superseded claims ignored. The
 * stored diff is rendered from the recipient's visibility so it never reveals
 * a source they cannot open.
 */
export async function compareHandover({ handover, project, actor }) {
  const sourceById = await loadSourceMap(project._id);
  const template = TEMPLATES[handover.roleTemplate] || TEMPLATES.onboarding;
  const recipientId = handover.recipient;
  const authorId = handover.createdBy;

  const claims = await Claim.find({ project: project._id, retiredAt: null }).lean();
  const evidence = await Evidence.find({
    claim: { $in: claims.map((claim) => claim._id) },
  }).lean();
  const evidenceByClaim = new Map();
  for (const entry of evidence) {
    const key = String(entry.claim);
    if (!evidenceByClaim.has(key)) evidenceByClaim.set(key, []);
    evidenceByClaim.get(key).push(entry);
  }

  // The stored diff is built for recipient+author visibility. A different
  // reviewer may hold fewer permissions, so every change is checked against
  // the person actually asking before it is returned.
  const claimById = new Map(claims.map((claim) => [String(claim._id), claim]));
  const viewerCanRead = (claimId) => {
    if (!actor) return true;
    if (!claimById.get(String(claimId))) return false;
    return claimVisibleTo({
      evidence: evidenceByClaim.get(String(claimId)) || [],
      sourceById,
      project,
      userId: actor._id,
    });
  };

  const current = new Map();
  for (const claim of claims) {
    if (claim.status === 'superseded') continue;
    if (!templateIncludes(template, claim)) continue;
    if (template.excludeSensitivity.includes(claim.sensitivity)) continue;
    const claimEvidence = evidenceByClaim.get(String(claim._id)) || [];
    const readableByRecipient = claimVisibleTo({
      evidence: claimEvidence,
      sourceById,
      project,
      userId: recipientId,
    });
    const readableByAuthor = claimVisibleTo({
      evidence: claimEvidence,
      sourceById,
      project,
      userId: authorId,
    });
    if (!readableByRecipient || !readableByAuthor) continue;
    current.set(String(claim._id), claim);
  }

  const changes = [];
  const counts = { added: 0, updated: 0, removed: 0, total: 0 };

  for (const item of handover.items || []) {
    const live = current.get(String(item.claimId));
    if (!live) {
      if (!viewerCanRead(item.claimId)) continue;
      counts.removed += 1;
      changes.push({
        claimId: item.claimId,
        type: item.type,
        statement: redactText(item.statement || '').text,
        change: 'removed',
        reason: itemSourceRemoved(item, sourceById) ? 'source_removed' : 'no_longer_current',
      });
      continue;
    }

    const fields = [];
    if (live.status !== item.status) {
      fields.push({ field: 'status', from: item.status || null, to: live.status });
    }
    if ((live.ownerName || null) !== (item.ownerName || null)) {
      fields.push({
        field: 'owner',
        from: item.ownerName || null,
        to: live.ownerName || null,
      });
    }
    if (fields.length > 0 && viewerCanRead(item.claimId)) {
      counts.updated += 1;
      changes.push({
        claimId: item.claimId,
        type: item.type,
        statement: redactText(item.statement || '').text,
        change: 'updated',
        fields,
      });
    }
    current.delete(String(item.claimId));
  }

  for (const claim of current.values()) {
    if (!viewerCanRead(claim._id)) continue;
    counts.added += 1;
    changes.push({
      claimId: claim._id,
      type: claim.type,
      statement: redactText(claim.statement || '').text,
      change: 'added',
    });
  }

  counts.total = changes.length;
  return { checkedAt: new Date(), changed: counts.total > 0, counts, changes };
}

/**
 * Rebuilds a released handover from current state without mutating what the
 * recipient currently holds. Review decisions are carried over only when the
 * hash of statement, status, owner and evidence quotes still matches what the
 * reviewer actually saw; anything else returns to pending and is marked as
 * changed since review, so a stale approval can never ship silently.
 *
 * A shared or acknowledged handover stays live until the replacement is
 * approved: regeneration creates a new draft and copies the acknowledgement
 * record. An approved handover has not been released yet, so it is rebuilt in
 * place.
 */
export async function regenerateHandover({ handover, project, actor, req }) {
  if (!['approved', 'shared', 'acknowledged'].includes(handover.status)) {
    throw badRequest(
      `Only an approved, shared or acknowledged handover can be regenerated (current: ${handover.status})`,
    );
  }
  if (!canManageProject(project, actor) && String(handover.createdBy) !== String(actor._id)) {
    throw forbidden('Only the author or a project lead can regenerate this handover');
  }

  const recipient = await User.findById(handover.recipient);
  if (!recipient) throw notFound('The recipient account no longer exists');

  // The regenerator may not be able to read everything the original author
  // could. Composing with the union keeps the draft complete instead of
  // silently dropping items the regenerator cannot open.
  const composition = await buildComposition({
    project,
    recipient,
    actor,
    roleTemplate: handover.roleTemplate,
    permissionUserIds: [String(handover.createdBy)],
  });

  const previousById = new Map(
    (handover.items || []).map((item) => [String(item.claimId), item]),
  );
  let carried = 0;
  let added = 0;
  let changed = 0;
  for (const item of composition.items) {
    const previous = previousById.get(String(item.claimId));
    previousById.delete(String(item.claimId));
    if (!previous) {
      added += 1;
      // Composition auto-accepts items with a verified citation for a fresh
      // handover, but nothing here was reviewed yet. A regenerated draft must
      // send new items through review instead of shipping them approved.
      item.decision = 'pending';
      item.reviewedHash = undefined;
      continue;
    }
    const reviewedHash = previous.reviewedHash || null;
    if (!reviewedHash || reviewedHash !== item.contentHash) {
      if (previous.decision && previous.decision !== 'pending') {
        changed += 1;
        item.changedSinceReview = true;
        item.previousDecision = previous.decision;
      }
      item.decision = 'pending';
      item.reviewedHash = undefined;
      item.editedStatement = undefined;
      item.acceptedWithoutEvidence = false;
      continue;
    }
    item.decision = previous.decision;
    item.reviewedHash = reviewedHash;
    if (previous.decision === 'edited') item.editedStatement = previous.editedStatement;
    item.reviewerNote = previous.reviewerNote;
    item.acceptedWithoutEvidence = previous.acceptedWithoutEvidence;
    carried += 1;
  }
  const dropped = previousById.size;

  const released = ['shared', 'acknowledged'].includes(handover.status);
  let target = handover;

  if (released) {
    target = await withOptionalTransaction(async (session) => {
      const created = new Handover({
        project: handover.project,
        recipient: handover.recipient,
        recipientSnapshot: handover.recipientSnapshot,
        roleTemplate: handover.roleTemplate,
        status: 'draft',
        createdBy: actor._id,
        createdBySnapshot: { name: actor.name, email: actor.email },
        items: composition.items,
        alerts: composition.alerts,
        recommendations: composition.recommendations,
        withheld: composition.withheld,
        redactions: composition.redactions,
        snapshot: composition.snapshot,
        version: 1,
        generation: composition.generation,
        regeneratedFrom: handover._id,
        // The previous acknowledgement is referenced, not copied: this record
        // is a draft and must not display data the recipient acknowledged on a
        // different handover. The old record keeps its own acknowledgement.
        acknowledgedFrom:
          handover.status === 'acknowledged' ? handover._id : undefined,
        freshness: { status: 'current', checkedAt: new Date(), changes: [] },
      });
      await created.save(session ? { session } : undefined);

      const row = {
        handover: created._id,
        project: project._id,
        version: 1,
        reason: `regenerated from v${handover.version} (${carried} kept, ${added} new, ${dropped} dropped)`,
        actor: actor._id,
        actorName: actor.name,
        snapshot: created.toObject(),
      };
      if (session) {
        await HandoverVersion.create([row], { session });
      } else {
        await HandoverVersion.create(row);
      }
      return created;
    });
  } else {
    handover.items = composition.items;
    handover.alerts = composition.alerts;
    handover.recommendations = composition.recommendations;
    handover.withheld = composition.withheld;
    handover.redactions = composition.redactions;
    handover.snapshot = composition.snapshot;
    handover.generation = composition.generation;
    handover.status = 'draft';
    handover.reviewer = undefined;
    handover.approvedAt = undefined;
    handover.approvedBySnapshot = undefined;
    handover.rejectedAt = undefined;
    handover.rejectionNote = undefined;
    handover.reopenedAt = undefined;
    handover.reviewNote = undefined;
    handover.sharedAt = undefined;
    handover.acknowledgedAt = undefined;
    handover.shareToken = undefined;
    handover.shareTokenHash = undefined;
    handover.shareExpiresAt = undefined;
    handover.revokedAt = undefined;
    handover.revokedReason = undefined;
    handover.acknowledgement = { shownItemIds: [], revokedItems: [], statementHashes: {} };
    handover.freshness = { status: 'current', checkedAt: new Date(), changes: [] };

    await withOptionalTransaction((session) =>
      saveVersion(
        handover,
        actor,
        `regenerated from current state (${carried} kept, ${added} new, ${dropped} dropped, ${changed} reset)`,
        { session },
      ),
    );
  }

  await recordAudit({
    projectId: project._id,
    actor,
    action: 'handover.regenerated',
    targetType: 'handover',
    targetId: target._id,
    targetLabel: `Handover v${target.version}`,
    meta: {
      carried,
      added,
      dropped,
      changed,
      createdNew: released,
      sourceHandoverId: released ? String(handover._id) : undefined,
    },
    req,
    critical: true,
  });

  return { carried, added, dropped, changed, createdNew: released, handover: target };
}

export { listVersions, sanitizeVersionReason, versionDiff } from './versions.js';

export function summarizeHandover(handover, { viewer = 'reviewer' } = {}) {
  const items = handover.items || [];
  const base = {
    id: handover._id,
    project: handover.project,
    recipient: handover.recipient,
    recipientSnapshot: handover.recipientSnapshot,
    roleTemplate: handover.roleTemplate,
    status: handover.status,
    version: handover.version,
    createdAt: handover.createdAt,
    updatedAt: handover.updatedAt,
    approvedAt: handover.approvedAt,
    sharedAt: handover.sharedAt,
    acknowledgedAt: handover.acknowledgedAt,
    supersededAt: handover.supersededAt || null,
    supersededById: handover.supersededBy ? String(handover.supersededBy) : null,
    acknowledgedFrom: handover.acknowledgedFrom ? String(handover.acknowledgedFrom) : null,
    // Lists show only the freshness state. The per-change diff can quote
    // statements whose sources a given viewer cannot read, so the detail view
    // rebuilds it against that viewer's permissions instead.
    freshness: handover.freshness
      ? {
          status: handover.freshness.status,
          checkedAt: handover.freshness.checkedAt,
          outdatedAt: handover.freshness.outdatedAt,
        }
      : { status: 'current' },
  };

  // A recipient's list entry carries no review or withholding counts. Before
  // sharing they would describe content that has not been released; after
  // sharing the detail view rechecks permissions and is the authoritative
  // source of item counts.
  if (viewer === 'recipient') return base;

  return {
    ...base,
    itemCount: items.length,
    pendingCount: items.filter((item) => item.decision === 'pending').length,
    // Deliberately omitted: the stored withheld tally was computed against the
    // author's view and can include sources this reviewer cannot read. The
    // handover detail recomputes it against the current viewer.
  };
}
