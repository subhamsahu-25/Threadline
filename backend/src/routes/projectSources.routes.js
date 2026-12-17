import { Router } from 'express';
import fs from 'node:fs/promises';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { asyncHandler, badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { discardUploads, uploadFiles } from '../middleware/upload.js';
import { loadProject, requireProjectContributor, requireProjectLead } from '../middleware/project.js';
import { validate } from '../middleware/validate.js';
import { AuditEvent, Claim, Clarification, Document, Evidence, Handover, Project, Source } from '../models/index.js';
import { assertSourceVisible, sourceVisibleTo } from '../services/access/policy.js';
import { recordAudit, recordViewAudit, redactAuditEventsForViewer } from '../services/audit.js';
import { notify } from '../services/notifications.js';
import { redactText } from '../lib/redaction.js';
import { locateQuote } from '../lib/text.js';
import { useSession, withOptionalTransaction } from '../lib/transactions.js';
import { enqueue } from '../services/queue.js';
import { serializeDocument, serializeSource } from '../services/projectState.js';
import { allowsExternalAI } from '../services/ai/policy.js';
import { parseDriveRef } from '../services/ingest/googleDrive.js';
import { parseRepoRef } from '../services/ingest/github.js';
import { expandArchive } from '../services/ingest/archives.js';
import { isZipBuffer } from '../lib/zip.js';
import { isSyncable } from '../services/ingest/sync.js';
import { handoverAccess, refreshOutdatedHandovers } from '../services/handover/workflow.js';
import { purgeSourceContent } from '../services/purge.js';
import { auditQuerySchema, createSourceSchema, syncSourceSchema, updateSourceSchema, uploadSourceSchema } from '../validation/schemas.js';
import { defaultSourceVisibility, zodError } from './project.routeHelpers.js';

const router = Router();

router.post(
  '/:projectId/sources',
  loadProject,
  // Connectors fetch with the deployment's shared provider token, so only a
  // lead may point one at a repository or folder.
  requireProjectLead,
  validate({ body: createSourceSchema }),
  asyncHandler(async (req, res) => {
    const { kind, externalRef, name, visibility, sensitivity } = req.body;

    let normalizedRef = externalRef;
    if (kind === 'github') normalizedRef = parseRepoRef(externalRef).fullName;
    if (kind === 'drive') normalizedRef = parseDriveRef(externalRef);

    const duplicate = await Source.findOne({
      project: req.project._id,
      kind,
      externalRef: normalizedRef,
      deletedAt: null,
    }).lean();
    if (duplicate) {
      throw conflict('This repository or folder is already connected to the project', {
        sourceId: String(duplicate._id),
      });
    }

    await Source.updateMany(
      {
        project: req.project._id,
        kind,
        externalRef: normalizedRef,
        deletedAt: { $ne: null },
      },
      { $set: { externalRef: '' } },
    );

    const connectorCount = await Source.countDocuments({
      project: req.project._id,
      kind: { $in: ['github', 'drive'] },
      deletedAt: null,
    });
    if (connectorCount >= env.maxConnectorSources) {
      throw unprocessable(
        `A project can have at most ${env.maxConnectorSources} connected sources. Remove one before adding another.`,
      );
    }

    const source = await Source.create({
      project: req.project._id,
      kind,
      name: name || `${kind === 'github' ? 'GitHub' : 'Google Drive'}: ${normalizedRef}`,
      externalRef: normalizedRef,
      visibility: defaultSourceVisibility({
        kind,
        sensitivity: sensitivity || 'internal',
        visibility,
      }),
      sensitivity: sensitivity || 'internal',
      aiPolicy: req.body.aiPolicy
        ? { ...req.body.aiPolicy, updatedAt: new Date(), updatedBy: req.user._id }
        : undefined,
      createdBy: req.user._id,
      status: 'queued',
      sync: {
        // Sync spends the shared provider token's quota, so it is opt-in.
        // The project lead turns it on from the source settings.
        enabled: false,
        intervalMinutes: 15,
      },
    });

    enqueue('ingest_source', { sourceId: String(source._id) });
    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'source.created',
      targetType: 'source',
      targetId: source._id,
      targetLabel: source.name,
      meta: { kind, ref: normalizedRef, visibility: source.visibility, sensitivity: source.sensitivity },
      req,
      critical: true,
    });

    res.status(202).json({ source: serializeSource(source) });
  }),
);

router.post(
  '/:projectId/sources/upload',
  loadProject,
  requireProjectContributor,
  uploadFiles,
  asyncHandler(async (req, res) => {
    try {
      const files = req.files || [];
      if (files.length === 0) throw badRequest('Attach at least one file in the "files" field');

      let visibility;
      if (req.body.visibility) {
        try {
          visibility = typeof req.body.visibility === 'string'
            ? JSON.parse(req.body.visibility)
            : req.body.visibility;
        } catch {
          throw badRequest('visibility must be valid JSON');
        }
      }

      const parsed = uploadSourceSchema.safeParse({
        name: req.body.name,
        sensitivity: req.body.sensitivity || 'internal',
        visibility,
      });
      if (!parsed.success) throw zodError(parsed.error);

      const groups = [];
      const plainFiles = [];
      for (const file of files) {
        const buffer = await fs.readFile(file.path);
        if (isZipBuffer(buffer)) {
          const expanded = await expandArchive({
            buffer,
            originalName: file.originalname,
            dir: env.uploadDir,
          });
          groups.push(...expanded.groups);
          await fs.unlink(file.path).catch(() => {});
        } else {
          plainFiles.push({
            originalName: file.originalname,
            storedName: file.filename,
            mime: file.mimetype,
            size: file.size,
            kind: 'upload',
            meta: {},
          });
        }
      }
      if (plainFiles.length > 0) {
        groups.push({
          name: parsed.data.name || plainFiles[0].originalName,
          kind: 'upload',
          warnings: [],
          files: plainFiles,
        });
      }
      if (groups.length === 0) {
        throw badRequest('No readable files were found in the upload');
      }

      const created = [];
      for (const group of groups) {
        const singleUpload = groups.length === 1 && group.kind === 'upload';
        const source = await Source.create({
          project: req.project._id,
          kind: group.kind,
          name: singleUpload && parsed.data.name ? parsed.data.name : group.name,
          externalRef: '',
          visibility: defaultSourceVisibility({
            kind: group.kind,
            sensitivity: parsed.data.sensitivity,
            visibility: parsed.data.visibility,
          }),
          sensitivity: parsed.data.sensitivity,
          createdBy: req.user._id,
          status: 'queued',
          parseWarnings: group.warnings || [],
          files: group.files.map((file) => ({
            originalName: file.originalName,
            storedName: file.storedName,
            mime: file.mime,
            size: file.size,
            kind: file.kind,
            meta: file.meta,
          })),
        });

        enqueue('ingest_source', { sourceId: String(source._id) });
        await recordAudit({
          projectId: req.project._id,
          actor: req.user,
          action: 'source.created',
          targetType: 'source',
          targetId: source._id,
          targetLabel: source.name,
          meta: {
            kind: group.kind,
            files: group.files.map((file) => file.originalName),
            visibility: source.visibility,
            sensitivity: source.sensitivity,
          },
          req,
          critical: true,
        });
        created.push(serializeSource(source));
      }

      res.status(202).json({ sources: created, source: created[0] });
    } catch (error) {
      await discardUploads(req.files);
      throw error;
    }
  }),
);

router.get(
  '/:projectId/sources/:sourceId',
  loadProject,
  asyncHandler(async (req, res) => {
    const source = await Source.findOne({
      _id: req.params.sourceId,
      project: req.project._id,
      deletedAt: null,
    });
    if (!source) throw notFound('Source not found');
    if (!sourceVisibleTo(source, req.project, req.user._id)) {
      throw forbidden('You are not authorized to access this source');
    }
    res.json({ source: serializeSource(source) });
  }),
);

router.patch(
  '/:projectId/sources/:sourceId',
  loadProject,
  requireProjectLead,
  validate({ body: updateSourceSchema }),
  asyncHandler(async (req, res) => {
    const source = await Source.findOne({
      _id: req.params.sourceId,
      project: req.project._id,
      deletedAt: null,
    });
    if (!source) throw notFound('Source not found');

    // Leads manage sources but do not implicitly read them. No change that
    // alters how the content is classified or shared may widen access beyond
    // what the caller can already see. Hiding, unhiding and removal stay
    // available because they never reveal content.
    const changesAccess =
      req.body.name !== undefined ||
      req.body.sensitivity !== undefined ||
      req.body.visibility !== undefined ||
      req.body.aiPolicy?.allowExternal !== undefined;
    if (changesAccess && !sourceVisibleTo(source, req.project, req.user._id)) {
      throw forbidden(
        'You can only change a source you are authorized to read. Use purge to remove it instead.',
      );
    }

    // Sending a confidential source to a third-party model is a deliberate
    // decision that has to be justified in writing. Re-saving a source that
    // already allows it does not need a fresh reason.
    const willBeConfidential = (req.body.sensitivity ?? source.sensitivity) === 'confidential';
    const alreadyAllowedConfidential =
      source.sensitivity === 'confidential' && allowsExternalAI(source);
    const enablingExternalOnConfidential =
      req.body.aiPolicy?.allowExternal === true &&
      willBeConfidential &&
      !alreadyAllowedConfidential;
    const reason = redactText(String(req.body.reason || '').trim()).text;
    if (enablingExternalOnConfidential && reason.length < 3) {
      throw badRequest(
        'A written reason is required before a confidential source can be sent to an external model',
      );
    }

    const before = {
      visibility: source.visibility?.toObject ? source.visibility.toObject() : source.visibility,
      sensitivity: source.sensitivity,
      hidden: Boolean(source.hiddenAt),
      allowExternalAI: allowsExternalAI(source),
    };

    for (const field of ['name', 'sensitivity']) {
      if (req.body[field] !== undefined) source[field] = req.body[field];
    }
    if (req.body.visibility !== undefined) source.visibility = req.body.visibility;
    if (req.body.hidden !== undefined) {
      source.hiddenAt = req.body.hidden ? new Date() : undefined;
    }
    if (req.body.aiPolicy?.allowExternal !== undefined) {
      source.aiPolicy = {
        allowExternal: req.body.aiPolicy.allowExternal,
        updatedAt: new Date(),
        updatedBy: req.user._id,
      };
    } else if (
      req.body.sensitivity !== undefined &&
      source.sensitivity === 'confidential' &&
      source.sensitivity !== before.sensitivity
    ) {
      // Making a source confidential withdraws any earlier consent to send it
      // to an external model; a lead has to allow it again on purpose.
      source.aiPolicy = {
        allowExternal: false,
        updatedAt: new Date(),
        updatedBy: req.user._id,
      };
    }

    // The source row and the claim cascade must move together: a source
    // re-classified confidential while its claims keep the old label would
    // leak it into templates that exclude confidential evidence.
    await withOptionalTransaction(async (session) => {
      await source.save(session ? { session } : undefined);

      if (
        req.body.sensitivity !== undefined &&
        source.sensitivity !== before.sensitivity
      ) {
        await useSession(
          Claim.updateMany(
            { source: source._id },
            { $set: { sensitivity: source.sensitivity } },
          ),
          session,
        );
      }
    });

    // Any access change (sensitivity, visibility or hidden state) alters what
    // a recipient can read, so live handovers are re-judged immediately.
    const accessChanged =
      source.sensitivity !== before.sensitivity ||
      JSON.stringify(source.visibility) !== JSON.stringify(before.visibility) ||
      Boolean(source.hiddenAt) !== before.hidden;
    if (accessChanged) {
      await refreshOutdatedHandovers({ projectId: req.project._id, req });
    }

    const aiPolicyChanged = before.allowExternalAI !== allowsExternalAI(source);
    const auditAction =
      req.body.hidden !== undefined
        ? source.hiddenAt
          ? 'source.hidden'
          : 'source.unhidden'
        : aiPolicyChanged && !accessChanged
          ? 'source.ai_policy_changed'
          : 'source.access_changed';

    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: auditAction,
      targetType: 'source',
      targetId: source._id,
      targetLabel: source.name,
      meta: {
        before,
        after: {
          visibility: source.visibility,
          sensitivity: source.sensitivity,
          hidden: Boolean(source.hiddenAt),
          allowExternalAI: allowsExternalAI(source),
          reason: reason || null,
        },
      },
      req,
      critical: true,
    });

    // The restricted audience is told when their confidential source is
    // allowed to leave the server, so consent is not only the lead's.
    if (
      before.allowExternalAI !== allowsExternalAI(source) &&
      allowsExternalAI(source) &&
      source.sensitivity === 'confidential'
    ) {
      const audience = (req.project.members || [])
        .map((member) => member.user?._id ?? member.user)
        .filter((id) => id && sourceVisibleTo(source, req.project, id));
      await notify({
        project: req.project,
        recipients: audience,
        type: 'source.external_ai_enabled',
        entityType: 'source',
        entityId: source._id,
        actor: req.user,
      });
    }

    res.json({ source: serializeSource(source) });
  }),
);

router.delete(
  '/:projectId/sources/:sourceId',
  loadProject,
  requireProjectLead,
  asyncHandler(async (req, res) => {
    const source = await Source.findOne({
      _id: req.params.sourceId,
      project: req.project._id,
      deletedAt: null,
    });
    if (!source) throw notFound('Source not found');
    if (['queued', 'processing'].includes(source.status)) {
      throw conflict('Wait for ingestion to finish before removing this source');
    }

    // Purging removes every copy of the content a permission decision was
    // based on, including handover items, saved version snapshots and
    // clarification text. The source row itself is kept (marked deleted) so
    // the audit trail still explains why items vanished.
    const result = await purgeSourceContent({ project: req.project, source });

    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'source.purged',
      targetType: 'source',
      targetId: source._id,
      targetLabel: source.name,
      meta: result,
      req,
      critical: true,
    });

    res.json({ deleted: true, purged: true, ...result });
  }),
);

router.post(
  '/:projectId/sources/:sourceId/reingest',
  loadProject,
  requireProjectContributor,
  asyncHandler(async (req, res) => {
    const source = await Source.findOne({
      _id: req.params.sourceId,
      project: req.project._id,
      deletedAt: null,
    });
    // A source the caller cannot read is indistinguishable from a missing one.
    if (!source || !sourceVisibleTo(source, req.project, req.user._id)) {
      throw notFound('Source not found');
    }
    if (['queued', 'processing'].includes(source.status)) {
      throw conflict(
        source.status === 'queued'
          ? 'This source is already queued for ingestion'
          : 'This source is already being ingested',
      );
    }
    if (!['ready', 'partial', 'failed'].includes(source.status)) {
      throw conflict('This source cannot be re-ingested in its current state');
    }

    source.status = 'queued';
    source.statusMessage = 'Re-ingestion requested';
    await source.save();

    enqueue('ingest_source', { sourceId: String(source._id) });

    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'source.reingest_requested',
      targetType: 'source',
      targetId: source._id,
      targetLabel: source.name,
      meta: {},
      req,
    });

    res.status(202).json({ source: { id: String(source._id), status: source.status } });
  }),
);

router.post(
  '/:projectId/sources/:sourceId/sync',
  loadProject,
  requireProjectContributor,
  asyncHandler(async (req, res) => {
    const source = await Source.findOne({
      _id: req.params.sourceId,
      project: req.project._id,
      deletedAt: null,
    });
    if (!source || !sourceVisibleTo(source, req.project, req.user._id)) {
      throw notFound('Source not found');
    }
    if (!isSyncable(source)) {
      throw badRequest('Only connected GitHub and Drive sources can be synced');
    }
    if (['queued', 'processing'].includes(source.status)) {
      throw conflict('This source is already queued or being refreshed');
    }

    enqueue('sync_source', { sourceId: String(source._id) });
    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'source.sync_requested',
      targetType: 'source',
      targetId: source._id,
      targetLabel: source.name,
      meta: { intervalMinutes: source.sync?.intervalMinutes || 5 },
      req,
    });

    res.status(202).json({
      queued: true,
      source: { id: String(source._id), status: source.status },
    });
  }),
);

router.patch(
  '/:projectId/sources/:sourceId/sync',
  loadProject,
  requireProjectLead,
  validate({ body: syncSourceSchema }),
  asyncHandler(async (req, res) => {
    const source = await Source.findOne({
      _id: req.params.sourceId,
      project: req.project._id,
      deletedAt: null,
    });
    if (!source) throw notFound('Source not found');
    if (!isSyncable(source)) {
      throw badRequest('Only connected GitHub and Drive sources can be synced');
    }

    const before = {
      enabled: Boolean(source.sync?.enabled),
      intervalMinutes: source.sync?.intervalMinutes || 5,
    };
    if (req.body.enabled !== undefined) source.sync.enabled = req.body.enabled;
    if (req.body.intervalMinutes !== undefined) {
      source.sync.intervalMinutes = req.body.intervalMinutes;
    }
    await source.save();

    await recordAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'source.sync_updated',
      targetType: 'source',
      targetId: source._id,
      targetLabel: source.name,
      meta: {
        before,
        after: {
          enabled: Boolean(source.sync?.enabled),
          intervalMinutes: source.sync?.intervalMinutes || 5,
        },
      },
      req,
    });

    res.json({ source: serializeSource(source) });
  }),
);

router.get(
  '/:projectId/documents',
  loadProject,
  asyncHandler(async (req, res) => {
    const query = { project: req.project._id, retiredAt: null };
    if (req.query.sourceId) {
      if (!mongoose.isValidObjectId(req.query.sourceId)) {
        throw badRequest('Invalid sourceId');
      }
      query.source = req.query.sourceId;
    }

    const documents = await Document.find(query).sort({ createdAt: -1 }).limit(300).lean();
    const sources = await Source.find({ project: req.project._id }).lean();
    const sourceById = new Map(sources.map((source) => [String(source._id), source]));

    const visible = documents.filter((document) =>
      sourceVisibleTo(sourceById.get(String(document.source)), req.project, req.user._id),
    );
    res.json({ documents: visible.map(serializeDocument) });
  }),
);

router.get(
  '/:projectId/documents/:documentId',
  loadProject,
  asyncHandler(async (req, res) => {
    const document = await Document.findOne({
      _id: req.params.documentId,
      project: req.project._id,
    });
    if (!document) throw notFound('Document not found');

    const source = await Source.findById(document.source);
    assertSourceVisible(source, req.project, req.user._id);

    await recordViewAudit({
      projectId: req.project._id,
      actor: req.user,
      action: 'document.viewed',
      targetType: 'document',
      targetId: document._id,
      targetLabel: document.title,
      meta: {},
      req,
    });

    res.json({
      document: serializeDocument(document),
      rawText: document.rawText,
      chunks: document.chunks.map((chunk) => ({
        index: chunk.index,
        start: chunk.start,
        end: chunk.end,
      })),
    });
  }),
);

router.get(
  '/:projectId/evidence/:evidenceId',
  loadProject,
  asyncHandler(async (req, res) => {
    let handover = null;
    if (req.query.handover) {
      if (!mongoose.isValidObjectId(req.query.handover)) {
        throw badRequest('Invalid handover id');
      }
      handover = await Handover.findOne({
        _id: req.query.handover,
        project: req.project._id,
      });
      if (!handover) throw notFound('Handover not found');

      // The same rule as reading the handover itself: a recipient may open
      // citations only while the handover is actually shared with them, not
      // from a draft, an expired link or a revoked release.
      if (!handoverAccess({ handover, project: req.project, user: req.user }).canView) {
        throw forbidden('You do not have access to this handover');
      }
    }

    const asRecipient = Boolean(
      handover && String(handover.recipient) === String(req.user._id),
    );

    // The handover stores the quote, source and document it was approved with.
    // That snapshot keeps a citation readable after the evidence row was
    // replaced by a re-ingest, and lets the drawer say when the passage changed.
    const snapshotCitation = () => {
      if (!handover) return null;
      for (const item of handover.items || []) {
        if (asRecipient && !['accepted', 'edited'].includes(item.decision)) continue;
        const match = (item.citations || []).find(
          (citation) => String(citation.evidenceId) === String(req.params.evidenceId),
        );
        if (match) return match;
      }
      return null;
    };

    const citation = snapshotCitation();
    // A recipient may only resolve evidence that is actually cited by a
    // shareable item in this handover, never arbitrary evidence IDs.
    if (asRecipient && !citation) throw notFound('Evidence not found');

    const evidence = await Evidence.findOne({
      _id: req.params.evidenceId,
      project: req.project._id,
    });
    if (!evidence && !citation) throw notFound('Evidence not found');

    const sourceId = evidence ? evidence.source : citation.sourceId;
    const source = await Source.findById(sourceId);
    assertSourceVisible(source, req.project, req.user._id);

    const documentId = evidence ? evidence.document : citation.documentId;
    let document = documentId ? await Document.findById(documentId) : null;
    if (!document && !evidence && citation?.documentId) {
      // A re-ingest prunes the old revision, but the handover keeps a citation
      // snapshot. Check that snapshot against the current revision of the same
      // document so a reviewed quote stays verifiable instead of always
      // reading as changed.
      const sameTitle = citation.docTitle ? { title: citation.docTitle } : null;
      document =
        (sameTitle &&
          (await Document.findOne({ source: sourceId, retiredAt: null, ...sameTitle }).sort({
            revision: -1,
          }))) ||
        (await Document.findOne({ source: sourceId, retiredAt: null }).sort({ revision: -1 }));
    }

    const isPersonConfirmed = (evidence?.validation || citation.validation) === 'person_confirmed';
    const storedQuote = evidence ? evidence.quote : citation.quote || '';
    const storedValidation = evidence ? evidence.validation : citation.validation;
    let changed = false;
    let note;

    if (!evidence) {
      note =
        'The original evidence record was replaced when this source was re-ingested. This is the quote stored with the handover when it was reviewed.';
    }

    // Locate the quote in the current revision. A missing match means the
    // passage no longer exists as cited, so the response falls back to the
    // stored quote instead of highlighting the wrong characters.
    let located = { ok: false };
    if (document && !isPersonConfirmed && storedQuote) {
      if (
        Number.isInteger(evidence?.charStart) &&
        Number.isInteger(evidence?.charEnd) &&
        document.rawText.slice(evidence.charStart, evidence.charEnd) === evidence.quote
      ) {
        located = { ok: true, start: evidence.charStart, end: evidence.charEnd };
      } else {
        located = locateQuote(document.rawText, storedQuote);
      }
      if (!located.ok) {
        changed = true;
        note =
          note ||
          'This passage is no longer present in the current revision of the source document. The quote below is the one stored with the handover.';
      }
    } else if (!document && !isPersonConfirmed) {
      changed = true;
      note =
        note ||
        'The source document for this citation is no longer available. The quote below is the one stored with the handover.';
    }

    const charStart = located.ok ? located.start : evidence?.charStart ?? citation?.charStart;
    const charEnd = located.ok ? located.end : evidence?.charEnd ?? citation?.charEnd;

    let quote = storedQuote;
    let context = null;
    let highlight = null;
    let redactions = { count: 0, kinds: [] };

    if (document && located.ok && !isPersonConfirmed) {
      const contextStart = Math.max(0, located.start - 600);
      const contextEnd = Math.min(document.rawText.length, located.end + 600);
      if (asRecipient) {
        // Redact the three slices independently, then rebuild the highlight
        // from the redacted lengths so it still lands on the right words.
        const before = redactText(document.rawText.slice(contextStart, located.start));
        const middle = redactText(storedQuote);
        const after = redactText(document.rawText.slice(located.end, contextEnd));
        context = `${before.text}${middle.text}${after.text}`;
        quote = middle.text;
        highlight = {
          start: before.text.length,
          end: before.text.length + middle.text.length,
        };
        redactions = {
          count: before.count + middle.count + after.count,
          kinds: [...new Set([...before.kinds, ...middle.kinds, ...after.kinds])],
        };
      } else {
        context = document.rawText.slice(contextStart, contextEnd);
        highlight = { start: located.start - contextStart, end: located.end - contextStart };
      }
    } else if (asRecipient) {
      quote = redactText(storedQuote).text;
    }

    let confirmation = null;
    if (isPersonConfirmed) {
      if (asRecipient) quote = redactText(storedQuote).text;
      const clarification = evidence?.answerRef
        ? await Clarification.findById(evidence.answerRef).lean()
        : null;
      confirmation = {
        answer: quote,
        by: evidence?.confirmedByName || citation?.confirmedByName || null,
        at: evidence?.confirmedAt || citation?.confirmedAt || null,
        prompt: clarification?.prompt || null,
        kind: clarification?.kind || null,
      };
    }

    res.json({
      evidence: {
        id: String(evidence?._id || citation.evidenceId || req.params.evidenceId),
        quote,
        validation: storedValidation,
        charStart: charStart ?? null,
        charEnd: charEnd ?? null,
        origin: isPersonConfirmed ? 'person_confirmed' : 'document',
        confirmedByName: evidence?.confirmedByName || citation?.confirmedByName || null,
        confirmedAt: evidence?.confirmedAt || citation?.confirmedAt || null,
      },
      confirmation,
      // A confirmed answer has no document context to show; the drawer renders
      // the answer, the person and the date from `confirmation` instead.
      context: isPersonConfirmed ? null : context,
      highlight: isPersonConfirmed ? null : highlight,
      redacted: asRecipient,
      redactions: asRecipient ? redactions : undefined,
      // True when this response is served from the handover citation rather
      // than a live evidence row, or when the passage moved or disappeared.
      snapshot: !evidence,
      changed,
      note,
      source: { name: source.name, kind: source.kind },
      document: document
        ? {
            id: String(document._id),
            title: document.title,
            path: document.path,
            url: document.locator?.url,
            occurredAt: document.occurredAt,
            revision: document.revision,
          }
        : {
            id: citation?.documentId ? String(citation.documentId) : null,
            title: citation?.docTitle || 'Source document',
            path: citation?.locator?.path,
            url: citation?.locator?.url,
            occurredAt: citation?.occurredAt || null,
            revision: null,
            available: false,
          },
    });
  }),
);

router.get(
  '/:projectId/audit',
  loadProject,
  requireProjectLead,
  validate({ query: auditQuerySchema }),
  asyncHandler(async (req, res) => {
    const events = await AuditEvent.find({ project: req.project._id })
      .sort({ createdAt: -1 })
      .limit(req.query.limit)
      .lean();

    const serialized = events.map((event) => ({
      id: String(event._id),
      action: event.action,
      actorName: event.actorName,
      targetType: event.targetType,
      targetId: event.targetId ? String(event.targetId) : undefined,
      targetLabel: event.targetLabel,
      meta: event.meta,
      createdAt: event.createdAt,
      ip: event.ip,
    }));

    const visibleEvents = await redactAuditEventsForViewer({
      events: serialized,
      project: req.project,
      userId: req.user._id,
    });

    res.json({ events: visibleEvents });
  }),
);
export default router;
