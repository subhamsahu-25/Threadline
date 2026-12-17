import { Router } from 'express';
import mongoose from 'mongoose';
import { AppError, asyncHandler, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { loadProject, requireClarificationAsker, requireProjectContributor, requireProjectLead } from '../middleware/project.js';
import { validate } from '../middleware/validate.js';
import { Claim, Clarification, Document, Evidence, Handover, Notification, Project, Source, User } from '../models/index.js';
import { canContribute, isIncoming, roleOf, sourceVisibleTo } from '../services/access/policy.js';
import { recordAudit } from '../services/audit.js';
import { notify } from '../services/notifications.js';
import { askClarifications, buildClarificationCandidates, closeOpenClarificationsForMember } from '../services/clarifications.js';
import { redactText } from '../lib/redaction.js';
import { mailConfigured } from '../services/mailer.js';
import { buildStateForUser, decorateClaim, loadVisibleClaimPage, loadVisibleClaims, serializeProject, serializeSource } from '../services/projectState.js';
import { detachMemberFromHandovers, handoverAccess, refreshOutdatedHandovers } from '../services/handover/workflow.js';
import { loadOwnerDirectory, resolveOwnerName } from '../services/owners.js';
import { findSupersededPairs } from '../services/reconstruction/link.js';
import { buildRadar } from '../services/analytics/radar.js';
import {
  buildTrust,
  sourceAccessLabel,
  summarizeQuotes,
  summarizeSources,
} from '../services/analytics/trust.js';
import { locateQuote } from '../lib/text.js';
import { addMemberSchema, askClarificationsSchema, createProjectSchema, emailField, listClaimsQuerySchema, resolveClaimSchema, resolveConflictSchema, updateMemberRoleSchema, updateProjectSchema } from '../validation/schemas.js';
import { assertEmailVerified, zodError } from './project.routeHelpers.js';

const router = Router();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const projects = await Project.find({ 'members.user': req.user._id })
      .populate('members.user', 'name email emailVerifiedAt')
      .sort({ createdAt: -1 });
    res.json({ projects: projects.map((project) => serializeProject(project, req.user)) });
  }),
);

router.post(
  '/',
  validate({ body: createProjectSchema }),
  asyncHandler(async (req, res) => {
    const { key, name, description, members, transition, startedAt, targetDate } = req.body;
    const normalizedKey = key.toUpperCase();

    // The mailbox rule applies to the creator as well: an unconfirmed account
    // cannot become the lead of a new project.
    if (!req.user.emailVerifiedAt) {
      throw new AppError(
        409,
        'email_unverified',
        'Confirm your email address before you create a project. Open the link in the confirmation email, then try again.',
        { email: req.user.email, emailVerified: false },
      );
    }

    const existing = await Project.findOne({ key: normalizedKey });
    if (existing) throw conflict(`Project key ${normalizedKey} is already in use`);

    const memberMap = new Map();
    memberMap.set(String(req.user._id), { user: req.user._id, role: 'lead' });

    const missing = [];
    const unverified = [];
    for (const entry of members) {
      const user = await User.findOne({ email: entry.email });
      if (!user) {
        missing.push(entry.email);
        continue;
      }
      if (!user.emailVerifiedAt) {
        unverified.push(entry.email);
        continue;
      }
      if (!memberMap.has(String(user._id))) {
        memberMap.set(String(user._id), { user: user._id, role: entry.role });
      }
    }
    if (missing.length > 0) {
      throw badRequest('Some invited members do not have accounts yet', {
        missingEmails: missing,
        hint: 'Ask them to register first, then add them to the project',
      });
    }
    if (unverified.length > 0) {
      throw new AppError(
        409,
        'email_unverified',
        'Some invited accounts have not confirmed their email address yet.',
        { unverifiedEmails: unverified, hint: 'Ask them to open the link in their confirmation email' },
      );
    }

    if (transition?.outgoingUserId && !memberMap.has(String(transition.outgoingUserId))) {
      throw badRequest('The outgoing person must be a project member');
    }

    const project = await Project.create({
      key: normalizedKey,
      name,
      description,
      owner: req.user._id,
      members: [...memberMap.values()],
      transition,
      startedAt,
      targetDate,
    });

    await project.populate('members.user', 'name email emailVerifiedAt');
    await recordAudit({
      projectId: project._id,
      actor: req.user,
      action: 'project.created',
      targetType: 'project',
      targetId: project._id,
      targetLabel: project.name,
      meta: { members: project.members.length },
      req,
    });

    res.status(201).json({ project: serializeProject(project, req.user) });
  }),
);

router.get(
  '/:projectId',
  loadProject,
  asyncHandler(async (req, res) => {
    await req.project.populate('members.user', 'name email emailVerifiedAt');
    const sources = await Source.find({ project: req.project._id, deletedAt: null }).lean();
    const visibleSources = sources.filter((source) =>
      sourceVisibleTo(source, req.project, req.user._id),
    );
    const handoverRows = await Handover.find({ project: req.project._id })
      .select('createdBy recipient status shareTokenHash shareExpiresAt')
      .lean();
    const visibleHandovers = handoverRows.filter(
      (handover) => handoverAccess({ handover, project: req.project, user: req.user }).canView,
    );
    const sharedHandovers = visibleHandovers.filter((handover) =>
      ['shared', 'acknowledged'].includes(handover.status),
    ).length;
    // Handover activity is only described to people who can reach a handover:
    // the delivery team, or the recipient/author of one. An observer who is
    // not part of any handover sees source counts and nothing else.
    const handoverActivityVisible =
      canContribute(req.project, req.user) ||
      visibleHandovers.some(
        (handover) =>
          String(handover.recipient) === String(req.user._id) ||
          String(handover.createdBy) === String(req.user._id),
      );

    // Counts describe what the viewer may read. Leads manage every source but
    // do not implicitly read content restricted to other people, so the total
    // comes from the same fail-closed visibility rule.
    res.json({
      project: serializeProject(req.project, req.user),
      stats: {
        sources: visibleSources.length,
        ...(handoverActivityVisible
          ? { handovers: visibleHandovers.length, sharedHandovers }
          : {}),
      },
    });
  }),
);

router.patch(
  '/:projectId',
  loadProject,
  requireProjectLead,
  validate({ body: updateProjectSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body;
    const changed = [];
    for (const field of ['name', 'description', 'status', 'startedAt', 'targetDate']) {
      if (body[field] !== undefined) {
        req.project[field] = body[field];
        changed.push(field);
      }
    }
    if (body.transition) {
      if (
        body.transition.outgoingUserId &&
        !req.project.members.some(
          (member) => String(member.user?._id ?? member.user) === String(body.transition.outgoingUserId),
        )
      ) {
        throw badRequest('The outgoing person must be a project member');
      }
      const current = req.project.transition?.toObject
        ? req.project.transition.toObject()
        : req.project.transition || {};
      req.project.transition = { ...current, ...body.transition };
      changed.push('transition');
    }
    if (body.settings) {
      req.project.settings = {
        ...(req.project.settings?.toObject
          ? req.project.settings.toObject()
          : req.project.settings || {}),
        ...body.settings,
      };
      changed.push('settings');
    }

    await req.project.save();
    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'project.updated',
      targetType: 'project',
      targetId: req.project._id,
      targetLabel: req.project.name,
      meta: { changed },
      req,
      // Project settings include access and four-eyes approval rules.
      critical: true,
    });

    await req.project.populate('members.user', 'name email emailVerifiedAt');
    res.json({ project: serializeProject(req.project, req.user) });
  }),
);

router.get(
  '/:projectId/member-lookup',
  loadProject,
  requireProjectLead,
  asyncHandler(async (req, res) => {
    const parsed = emailField.safeParse(req.query.email);
    if (!parsed.success) throw badRequest('Enter a valid email address');
    const user = await User.findOne({ email: parsed.data }).select(
      'name email emailVerifiedAt',
    );
    res.json({
      lookup: {
        email: parsed.data,
        found: Boolean(user),
        name: user?.name || null,
        emailVerified: Boolean(user?.emailVerifiedAt),
        isMember: user ? Boolean(roleOf(req.project, user._id)) : false,
        mailConfigured: mailConfigured(),
      },
    });
  }),
);

router.post(
  '/:projectId/members',
  loadProject,
  requireProjectLead,
  validate({ body: addMemberSchema }),
  asyncHandler(async (req, res) => {
    const { email, userId, role } = req.body;
    const user = userId
      ? await User.findById(userId)
      : await User.findOne({ email });
    if (!user) {
      throw notFound('No account matches that person. Ask them to register first.');
    }
    if (roleOf(req.project, user._id)) {
      throw conflict(`${user.name} is already a member of this project`);
    }
    assertEmailVerified(user);

    req.project.members.push({ user: user._id, role });
    await req.project.save();
    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'member.added',
      targetType: 'user',
      targetId: user._id,
      targetLabel: user.name,
      meta: { role },
      req,
      critical: true,
    });

    await notify({
      project: req.project,
      recipients: [user._id],
      type: 'member.added',
      entityType: 'user',
      entityId: user._id,
      actor: req.user,
    });

    await req.project.populate('members.user', 'name email emailVerifiedAt');
    res.status(201).json({ project: serializeProject(req.project, req.user) });
  }),
);

router.patch(
  '/:projectId/members/:userId',
  loadProject,
  requireProjectLead,
  validate({ body: updateMemberRoleSchema }),
  asyncHandler(async (req, res) => {
    const { userId } = req.params;
    if (String(req.project.owner) === String(userId)) {
      throw badRequest('The project owner always holds the lead role');
    }
    const member = req.project.members.find(
      (entry) => String(entry.user?._id ?? entry.user) === String(userId),
    );
    if (!member) throw notFound('That person is not a member');
    const role = req.body.role;
    if (member.role === role) {
      // Serialization reads member.user for names and emails, so the no-op
      // path must populate exactly like the changed path.
      await req.project.populate('members.user', 'name email emailVerifiedAt');
      res.json({ project: serializeProject(req.project, req.user) });
      return;
    }

    const previousRole = member.role;
    member.role = role;
    await req.project.save();
    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'member.role_changed',
      targetType: 'user',
      targetId: userId,
      meta: { from: previousRole, to: role },
      req,
      critical: true,
    });

    await notify({
      project: req.project,
      recipients: [userId],
      type: 'member.role_changed',
      entityType: 'user',
      entityId: userId,
      actor: req.user,
    });

    await req.project.populate('members.user', 'name email emailVerifiedAt');
    res.json({ project: serializeProject(req.project, req.user) });
  }),
);

router.delete(
  '/:projectId/members/:userId',
  loadProject,
  requireProjectLead,
  asyncHandler(async (req, res) => {
    const { userId } = req.params;
    if (String(req.project.owner) === String(userId)) {
      throw badRequest('The project owner cannot be removed');
    }
    const before = req.project.members.length;
    req.project.members = req.project.members.filter(
      (member) => String(member.user?._id ?? member.user) !== String(userId),
    );
    if (req.project.members.length === before) throw notFound('That person is not a member');

    const removedUser = await User.findById(userId).select('name email').lean();

    // The departing person is a membership fact, not a name. Clear the link
    // now that the account no longer belongs to the project.
    if (
      req.project.transition?.outgoingUserId &&
      String(req.project.transition.outgoingUserId) === String(userId)
    ) {
      req.project.transition.outgoingUserId = undefined;
    }

    await req.project.save();
    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'member.removed',
      targetType: 'user',
      targetId: userId,
      targetLabel: removedUser?.name,
      meta: {},
      req,
      critical: true,
    });

    // Questions addressed to the departed member can never be answered now.
    await closeOpenClarificationsForMember({
      project: req.project,
      userId,
      actor: req.user,
      req,
    });

    // Remove every live reference to the account: source audience lists,
    // share links addressed to them, and any queued notice. Handovers that
    // still need a person are flagged to the leads instead of going silent.
    await Source.updateMany(
      { project: req.project._id, 'visibility.users': userId },
      { $pull: { 'visibility.users': userId } },
    );
    await Notification.deleteMany({ project: req.project._id, recipient: userId });
    await detachMemberFromHandovers({
      project: req.project,
      userId,
      actor: req.user,
      req,
    });

    res.json({ removed: true });
  }),
);

router.get(
  '/:projectId/state',
  loadProject,
  asyncHandler(async (req, res) => {
    if (isIncoming(req.project, req.user._id)) {
      throw forbidden('Incoming recipients read the shared handover, not the outgoing team record');
    }
    const result = await buildStateForUser({
      project: req.project,
      userId: req.user._id,
    });
    res.json({
      project: serializeProject(req.project, req.user),
      generatedAt: new Date(),
      summary: {
        phase: result.state.phase,
        readinessScore: result.state.readinessScore,
        checklistScore: result.state.checklist?.score ?? null,
        checklistGrade: result.state.checklist?.grade ?? null,
        counts: result.state.counts,
        lastActivityAt: result.state.lastActivityAt,
        activityWindow: result.state.activityWindow,
      },
      checklist: result.state.checklist,
      evolution: result.state.evolution,
      timeline: result.state.timeline,
      conflicts: result.state.conflicts,
      ownershipGaps: result.state.ownershipGaps,
      unverified: result.state.unverified,
      openQuestions: result.state.openQuestions,
      openRisks: result.state.openRisks,
      openDependencies: result.state.openDependencies,
      stale: result.state.stale,
      nextActions: result.nextActions,
      visibleClaimCount: result.claims.length,
    });
  }),
);

router.get(
  '/:projectId/trust',
  loadProject,
  asyncHandler(async (req, res) => {
    if (isIncoming(req.project, req.user._id)) {
      throw forbidden('Incoming recipients read the shared handover, not the outgoing team record');
    }
    const sources = await Source.find({ project: req.project._id, deletedAt: null }).lean();
    const { claims } = await loadVisibleClaims({ project: req.project, userId: req.user._id });
    const evidence =
      claims.length > 0
        ? await Evidence.find({ claim: { $in: claims.map((claim) => claim._id) } }).lean()
        : [];
    const quotes = summarizeQuotes(evidence);
    const visibleSources =
      req.projectRole === 'lead'
        ? sources
        : sources.filter((source) => sourceVisibleTo(source, req.project, req.user._id));
    const confidential = claims.filter((claim) => claim.sensitivity === 'confidential').length;

    const byRole = [];
    if (req.projectRole === 'lead') {
      const members = req.project.members || [];
      const users = await User.find({ _id: { $in: members.map((member) => member.user) } })
        .select('name')
        .lean();
      const nameById = new Map(users.map((user) => [String(user._id), user.name]));
      const picks = [
        ['lead', members.find((member) => !member.incoming && member.role === 'lead')],
        ['contributor', members.find((member) => !member.incoming && member.role === 'contributor')],
        ['observer', members.find((member) => !member.incoming && member.role === 'observer')],
        ['incoming', members.find((member) => member.incoming)],
      ];
      for (const [role, member] of picks) {
        if (!member) continue;
        const roleView = await loadVisibleClaims({
          project: req.project,
          userId: member.user,
        });
        const roleSources = sources.filter((source) =>
          sourceVisibleTo(source, req.project, member.user),
        );
        byRole.push({
          role,
          incoming: Boolean(member.incoming),
          name: nameById.get(String(member.user)) || '',
          userId: String(member.user),
          claims: roleView.claims.length,
          sources: roleSources.length,
          restrictedSources: roleSources.filter(
            (source) => sourceAccessLabel(source) !== 'public',
          ).length,
        });
      }
    } else {
      byRole.push({
        role: req.projectRole,
        incoming: false,
        name: req.user.name,
        userId: String(req.user._id),
        claims: claims.length,
        sources: visibleSources.length,
        restrictedSources: visibleSources.filter(
          (source) => sourceAccessLabel(source) !== 'public',
        ).length,
      });
    }

    res.json({
      trust: buildTrust({
        quotes,
        sources: summarizeSources(visibleSources),
        redactions: { count: confidential, kinds: { confidential } },
        byRole,
        checks: byRole.length,
      }),
    });
  }),
);

router.post(
  '/:projectId/evidence/recheck',
  loadProject,
  requireProjectContributor,
  asyncHandler(async (req, res) => {
    const evidence = await Evidence.find({ project: req.project._id }).lean();
    const documentIds = [...new Set(evidence.map((entry) => String(entry.document)))];
    const documents = await Document.find({ _id: { $in: documentIds } })
      .select('rawText')
      .lean();
    const rawById = new Map(documents.map((document) => [String(document._id), document.rawText]));

    const results = { exact: 0, normalized: 0, failed: 0, skipped: 0 };
    const updates = [];
    for (const entry of evidence) {
      if (entry.validation === 'person_confirmed') {
        results.skipped += 1;
        continue;
      }
      const rawText = rawById.get(String(entry.document));
      const located = rawText ? locateQuote(rawText, entry.quote) : { ok: false };
      const next = located.ok
        ? located.match === 'exact'
          ? 'exact'
          : 'normalized'
        : 'failed';
      results[next] += 1;
      if (next !== entry.validation) {
        updates.push({
          updateOne: {
            filter: { _id: entry._id },
            update: {
              $set: {
                validation: next,
                validationNote: located.ok
                  ? null
                  : 'Quote no longer appears in the source document',
              },
            },
          },
        });
      }
    }
    if (updates.length > 0) await Evidence.bulkWrite(updates);

    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'evidence.rechecked',
      targetType: 'project',
      targetId: req.project._id,
      targetLabel: req.project.name,
      meta: { ...results, updated: updates.length },
      req,
      critical: true,
    });

    res.json({
      recheck: {
        rechecked: evidence.length - results.skipped,
        updated: updates.length,
        skipped: results.skipped,
        results,
      },
    });
  }),
);

router.get(
  '/:projectId/risk-radar',
  loadProject,
  asyncHandler(async (req, res) => {
    if (isIncoming(req.project, req.user._id)) {
      throw forbidden('Incoming recipients read the shared handover, not the outgoing team record');
    }
    const [{ claims }, commitDocuments] = await Promise.all([
      loadVisibleClaims({ project: req.project, userId: req.user._id }),
      Document.find({
        project: req.project._id,
        retiredAt: null,
        kind: 'github_commit',
      })
        .select('author meta')
        .lean(),
    ]);
    const counts = new Map();
    for (const document of commitDocuments) {
      const name = document.author || document.meta?.authorName;
      if (!name) continue;
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    const authors = [...counts.entries()].map(([name, count]) => ({ name, count }));
    res.json({
      project: serializeProject(req.project, req.user),
      radar: buildRadar({ claims, authors }),
    });
  }),
);

router.get(
  '/:projectId/clarifications/candidates',
  loadProject,
  requireClarificationAsker,
  asyncHandler(async (req, res) => {
    const result = await buildClarificationCandidates({
      project: req.project,
      actor: req.user,
    });
    res.json(result);
  }),
);

router.post(
  '/:projectId/clarifications',
  loadProject,
  requireClarificationAsker,
  validate({ body: askClarificationsSchema }),
  asyncHandler(async (req, res) => {
    const { claimIds, askForAll, prompt } = req.body;
    const result = await askClarifications({
      project: req.project,
      actor: req.user,
      claimIds,
      askForAll,
      prompt,
    });
    res.status(201).json(result);
  }),
);

router.get(
  '/:projectId/claims',
  loadProject,
  validate({ query: listClaimsQuerySchema }),
  asyncHandler(async (req, res) => {
    if (isIncoming(req.project, req.user._id)) {
      throw forbidden('Incoming recipients read the shared handover, not the outgoing team record');
    }
    const { type, limit, cursor } = req.query;
    const page = await loadVisibleClaimPage({
      project: req.project,
      userId: req.user._id,
      type,
      limit,
      cursor,
    });
    res.json({
      claims: page.claims.map((claim) => decorateClaim(claim, page.citationsByClaim)),
      total: page.total,
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    });
  }),
);

router.post(
  '/:projectId/conflicts/resolve',
  loadProject,
  requireProjectLead,
  validate({ body: resolveConflictSchema }),
  asyncHandler(async (req, res) => {
    const { claimIds, keepClaimId } = req.body;
    const group = await Claim.find({
      _id: { $in: claimIds },
      project: req.project._id,
      type: 'decision',
      retiredAt: null,
    });

    // Act on exactly the claims the reviewer saw. A fuzzy topic group can span
    // several topic keys, so resolving by one key used to miss members.
    if (group.length !== new Set(claimIds.map(String)).size) {
      throw notFound('Some statements in this conflict no longer exist');
    }
    const active = group.filter((claim) => claim.status !== 'superseded');
    if (active.length < 2) throw badRequest('This conflict is already resolved');
    const keep = active.find((claim) => String(claim._id) === String(keepClaimId));
    if (!keep) throw notFound('The selected statement is not part of this conflict');

    // Fail closed: a lead may only confirm a decision when every statement in
    // the conflict resolves to a source they are themselves allowed to read.
    const { claims: visibleClaims } = await loadVisibleClaims({
      project: req.project,
      userId: req.user._id,
    });
    const visibleIds = new Set(visibleClaims.map((claim) => String(claim._id)));
    if (group.some((claim) => !visibleIds.has(String(claim._id)))) {
      throw forbidden(
        'You cannot resolve a conflict that includes statements you are not authorized to read',
      );
    }

    // The submitted list must be exactly one of the conflict groups the state
    // endpoint shows. Appending an unrelated decision would otherwise let one
    // request supersede claims that were never part of the reviewed conflict.
    const submitted = new Set(active.map((claim) => String(claim._id)));
    const isOneConflict = findSupersededPairs(visibleClaims).some(
      (pair) =>
        pair.claims.length === submitted.size &&
        pair.claims.every((claim) => submitted.has(String(claim._id))),
    );
    if (!isOneConflict) {
      throw notFound('The submitted statements are not part of this conflict');
    }

    const superseded = active.filter((claim) => String(claim._id) !== String(keep._id));
    await Claim.updateMany(
      { _id: { $in: superseded.map((claim) => claim._id) } },
      {
        $set: { status: 'superseded', supersededBy: keep._id },
        $addToSet: { flags: 'superseded_by_reviewer' },
      },
    );
    // The kept statement keeps the status it already had (planned, done, ...);
    // resolving only says which statement is current.
    await Claim.updateOne(
      { _id: keep._id },
      { $addToSet: { flags: 'reviewer_confirmed_current' } },
    );

    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'claim.conflict_resolved',
      targetType: 'claim',
      targetId: keep._id,
      targetLabel: `Current decision: ${keep.topic || keep.topicKey}`,
      meta: {
        topicKey: keep.topicKey,
        topic: keep.topic,
        keptClaimId: String(keep._id),
        keptStatus: keep.status,
        conflictClaimIds: claimIds.map(String),
        supersededClaimIds: superseded.map((claim) => String(claim._id)),
      },
      req,
      critical: true,
    });

    await refreshOutdatedHandovers({ projectId: req.project._id, req });

    res.json({
      resolved: true,
      keptClaimId: String(keep._id),
      keptStatus: keep.status,
      supersededClaimIds: superseded.map((claim) => String(claim._id)),
    });
  }),
);

router.get(
  '/:projectId/sources',
  loadProject,
  asyncHandler(async (req, res) => {
    const sources = await Source.find({ project: req.project._id, deletedAt: null }).sort({
      createdAt: -1,
    });
    // Hidden sources are removed from every reader's record. A lead still sees
    // the row so the hide can be reversed; its content stays unreadable.
    const visible = sources.filter((source) =>
      source.hiddenAt
        ? req.projectRole === 'lead'
        : sourceVisibleTo(source, req.project, req.user._id),
    );
    res.json({ sources: visible.map(serializeSource) });
  }),
);

router.post(
  '/:projectId/claims/:claimId/resolve',
  loadProject,
  requireProjectContributor,
  validate({ body: resolveClaimSchema }),
  asyncHandler(async (req, res) => {
    const claim = await Claim.findOne({
      _id: req.params.claimId,
      project: req.project._id,
      retiredAt: null,
    });
    if (!claim) throw notFound('Claim not found');

    // Fail closed: acting on a claim requires reading its evidence.
    const { claims: visibleClaims } = await loadVisibleClaims({
      project: req.project,
      userId: req.user._id,
    });
    if (!visibleClaims.some((entry) => String(entry._id) === String(claim._id))) {
      throw forbidden('You are not authorized to act on this claim');
    }

    const { ownerName, note, status } = req.body;

    // Supersession is a reviewer decision. Letting a status change land on a
    // superseded row would quietly make an outdated statement current again.
    if (claim.status === 'superseded' && status) {
      throw badRequest('This statement was superseded; change the statement that replaced it instead');
    }

    // Answering an open question is reserved for the people who hold the
    // knowledge: the lead and the person whose departure created the gap.
    // Contributors can still close tasks and assign owners.
    if (claim.type === 'question' && status) {
      const outgoingId = req.project.transition?.outgoingUserId;
      const isKnowledgeHolder =
        req.projectRole === 'lead' ||
        (outgoingId && String(outgoingId) === String(req.user._id));
      if (!isKnowledgeHolder) {
        throw forbidden('Only the project lead or the departing member can answer an open question');
      }
      if (!note || !note.trim()) {
        throw badRequest('An answer note is required to resolve an open question');
      }
    }

    const before = { ownerName: claim.ownerName, status: claim.status };
    let ownerResolution = null;

    if (ownerName) {
      // A typed name is matched to a project member so the recipient's "you
      // own this" board and notifications target an account, not a string.
      // Only an exact email or full name links an account; a first name stays
      // text and is flagged for a person to confirm.
      const directory = await loadOwnerDirectory(req.project);
      ownerResolution = resolveOwnerName(directory, ownerName);
      claim.ownerName = ownerName.trim().slice(0, 120);
      claim.ownerUser = ownerResolution.userId || undefined;
      if (ownerResolution.userId) {
        claim.flags = (claim.flags || []).filter(
          (flag) => flag !== 'ambiguous_owner' && flag !== 'owner_unconfirmed',
        );
      } else if (ownerResolution.unconfirmed || ownerResolution.ambiguous) {
        claim.state = 'needs_review';
        claim.flags = [
          ...new Set([
            ...(claim.flags || []),
            ownerResolution.unconfirmed ? 'owner_unconfirmed' : 'ambiguous_owner',
          ]),
        ];
      }
    }

    const safeNote = note ? redactText(note).text : '';
    if (status) {
      claim.status = status;
      claim.resolution = {
        note: safeNote,
        by: req.user._id,
        byName: req.user.name,
        at: new Date(),
      };
    } else if (safeNote) {
      // A note on its own is still a decision the team made. Store it without
      // touching the status instead of dropping the input on the floor.
      claim.resolution = {
        note: safeNote,
        by: req.user._id,
        byName: req.user.name,
        at: new Date(),
      };
    }

    await claim.save();
    // The audit rows are written only once the claim is stored. These actions
    // change ownership and status, so an unwritable log must surface as a
    // failure rather than a silent success.
    if (ownerName) {
      await recordAudit({
        projectId: req.project._id,
        actor: req.user,
        action: 'claim.owner_assigned',
        targetType: 'claim',
        targetId: claim._id,
        targetLabel: claim.statement.slice(0, 120),
        meta: {
          ownerName,
          ownerUserId: ownerResolution.userId ? String(ownerResolution.userId) : null,
          ambiguous: ownerResolution.ambiguous,
          unconfirmed: ownerResolution.unconfirmed,
          before: before.ownerName || null,
        },
        req,
        critical: true,
      });
    }
    if (status) {
      await recordAudit({
        projectId: req.project._id,
        actor: req.user,
        action: 'claim.resolved',
        targetType: 'claim',
        targetId: claim._id,
        targetLabel: claim.statement.slice(0, 120),
        meta: { status, before: before.status, note: safeNote || null },
        req,
        critical: true,
      });
    } else if (safeNote) {
      await recordAudit({
        projectId: req.project._id,
        actor: req.user,
        action: 'claim.note_added',
        targetType: 'claim',
        targetId: claim._id,
        targetLabel: claim.statement.slice(0, 120),
        meta: { note: safeNote },
        req,
        critical: true,
      });
    }
    // An owner or status change is a freshness event for any handover that
    // already carries this claim.
    await refreshOutdatedHandovers({ projectId: req.project._id, req });
    res.json({
      resolved: true,
      claim: {
        id: String(claim._id),
        status: claim.status,
        ownerName: claim.ownerName || null,
        ownerUserId: claim.ownerUser ? String(claim.ownerUser) : null,
        ownerResolution: ownerResolution
          ? { ambiguous: ownerResolution.ambiguous }
          : undefined,
        resolution: claim.resolution || null,
      },
    });
  }),
);
export default router;
