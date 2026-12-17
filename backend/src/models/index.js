import mongoose from 'mongoose';
import { defaultAuthority } from '../services/evidence/authority.js';

const { Schema } = mongoose;

function baseTransform(_doc, ret) {
  ret.id = String(ret._id);
  delete ret._id;
  delete ret.__v;
  return ret;
}

export const jsonOptions = {
  virtuals: true,
  versionKey: false,
  transform: baseTransform,
};

export const CLAIM_TYPES = [
  'decision',
  'task',
  'risk',
  'dependency',
  'question',
  'milestone',
  'responsibility',
  'next_action',
];

export const CLAIM_STATUSES = [
  'open',
  'active',
  'planned',
  'blocked',
  'done',
  'resolved',
  'superseded',
  'unknown',
];

export const CLAIM_ORIGINS = ['document', 'person_confirmed'];

export const CLAIM_STATES = ['confirmed', 'inferred', 'needs_review'];

export const SENSITIVITIES = ['public', 'internal', 'confidential'];
const SENSITIVITY_RANK = new Map(SENSITIVITIES.map((value, index) => [value, index]));

export function highestSensitivity(values) {
  let best = 'public';
  for (const value of values) {
    if ((SENSITIVITY_RANK.get(value) ?? 0) > (SENSITIVITY_RANK.get(best) ?? 0)) best = value;
  }
  return best;
}

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    platformRole: { type: String, enum: ['admin', 'user'], default: 'user' },
    tokenVersion: { type: Number, default: 0 },
    isDemo: { type: Boolean, default: false },
    // Null until the owner of the address follows a signed verification link.
    // Membership checks fail closed on this field, so access sent to an
    // address cannot be claimed by whoever typed it into the registration form.
    emailVerifiedAt: Date,
    lastLoginAt: Date,
  },
  { timestamps: true, toJSON: jsonOptions },
);

export const User = mongoose.model('User', userSchema);

// Failed sign-ins are charged to the account and the client that made them,
// not to the account alone. A stranger on one network cannot lock the owner
// out from another.
const loginThrottleSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    client: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    lockUntil: Date,
  },
  { timestamps: true },
);

loginThrottleSchema.index({ user: 1, client: 1 }, { unique: true });
loginThrottleSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 86_400 });

export const LoginThrottle = mongoose.model('LoginThrottle', loginThrottleSchema);

const sessionSchema = new Schema({
  jti: { type: String, required: true, unique: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  userAgent: { type: String, default: '' },
  ip: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
  lastSeenAt: Date,
  refreshTokenHash: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true },
  revokedAt: Date,
});

// Expired sessions are removed by MongoDB itself; revoked rows are kept until
// then so an audit trail of the session's end still exists.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = mongoose.model('Session', sessionSchema);

const membershipSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['lead', 'contributor', 'observer'], required: true },
    incoming: { type: Boolean, default: false },
    joinedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const projectSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    isDemo: { type: Boolean, default: false },
    status: { type: String, enum: ['active', 'paused', 'completed'], default: 'active' },
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    members: { type: [membershipSchema], default: [] },
    transition: {
      outgoingUserId: { type: Schema.Types.ObjectId, ref: 'User' },
      outgoingName: String,
      plannedDepartureAt: Date,
      context: String,
    },
    settings: {
      requireSeparateApprover: { type: Boolean, default: false },
    },
    startedAt: Date,
    targetDate: Date,
  },
  { timestamps: true, toJSON: jsonOptions },
);

projectSchema.index({ 'members.user': 1 });

projectSchema.methods.roleOf = function roleOf(userId) {
  const id = String(userId);
  const membership = (this.members || []).find(
    (entry) => String(entry.user?._id ?? entry.user) === id,
  );
  return membership ? membership.role : null;
};

export const Project = mongoose.model('Project', projectSchema);

const sourceVisibilitySchema = new Schema(
  {
    scope: { type: String, enum: ['project', 'roles', 'users'], default: 'project' },
    roles: { type: [String], default: [] },
    users: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
  },
  { _id: false },
);

const sourceSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    kind: { type: String, enum: ['upload', 'github', 'drive', 'confirmation', 'chat'], required: true },
    name: { type: String, required: true, trim: true },
    // Set only by the demo seed. A reset removes flagged sources, so a visitor
    // upload that happens to share a seeded filename is left alone.
    seeded: { type: Boolean, default: false },
    externalRef: { type: String, default: '' },
    visibility: { type: sourceVisibilitySchema, default: () => ({}) },
    authority: {
      type: Number,
      min: 0,
      max: 100,
      default() {
        return defaultAuthority(this.kind);
      },
    },
    sensitivity: { type: String, enum: SENSITIVITIES, default: 'internal' },
    status: {
      type: String,
      enum: ['queued', 'processing', 'ready', 'partial', 'failed'],
      default: 'queued',
    },
    statusMessage: String,
    // Set when a run claims the source. A retry writes a new value, so a run
    // that was abandoned by the deadline can no longer commit over it.
    ingestRunId: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    files: {
      type: [
        {
          _id: false,
          originalName: String,
          storedName: String,
          mime: String,
          size: Number,
          kind: String,
          meta: { type: Schema.Types.Mixed, default: {} },
        },
      ],
      default: [],
    },
    lastIngestedAt: Date,
    deletedAt: Date,
    hiddenAt: Date,
    sync: {
      enabled: { type: Boolean, default: false },
      intervalMinutes: { type: Number, default: 15 },
      lastCheckedAt: Date,
      lastChangedAt: Date,
      // Reserved when a sync is enqueued. A queued or slow job can no longer
      // be enqueued again every scheduler tick.
      nextAttemptAt: Date,
      lastError: String,
      cursor: { type: Schema.Types.Mixed, default: {} },
    },
    parseWarnings: { type: [String], default: [] },
    // A run that stops on the time budget leaves the documents it was reading
    // and the last finished chunk here. A matching checksum resumes exactly
    // where it stopped instead of redoing or discarding the work.
    extractionCursor: {
      type: new Schema(
        {
          checksum: String,
          documentIds: { type: [Schema.Types.ObjectId], ref: 'Document', default: [] },
          chunkId: { type: Schema.Types.ObjectId },
          chunksProcessed: Number,
          chunksTotal: Number,
          stoppedBy: String,
          updatedAt: Date,
        },
        { _id: false },
      ),
      default: undefined,
    },
    // External AI is opt-out for ordinary sources and opt-in for confidential
    // ones. Leaving the flag unset keeps that default; the policy helper is the
    // single place that decides, so old sources behave safely.
    aiPolicy: {
      allowExternal: { type: Boolean },
      updatedAt: Date,
      updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    },
    stats: {
      documents: { type: Number, default: 0 },
      claims: { type: Number, default: 0 },
      unverifiedClaims: { type: Number, default: 0 },
      llmChunks: { type: Number, default: 0 },
      heuristicChunks: { type: Number, default: 0 },
      chunksProcessed: { type: Number, default: 0 },
      chunksTotal: { type: Number, default: 0 },
    },
  },
  { timestamps: true, toJSON: jsonOptions },
);

sourceSchema.index({ project: 1, deletedAt: 1 });
// Uploads and confirmations carry an empty externalRef; a partial index keeps
// one live connection per provider reference inside a project.
sourceSchema.index(
  { project: 1, kind: 1, externalRef: 1 },
  { unique: true, partialFilterExpression: { externalRef: { $gt: '' } } },
);

export const Source = mongoose.model('Source', sourceSchema);

const chunkSchema = new Schema(
  {
    index: { type: Number, required: true },
    text: { type: String, required: true },
    start: { type: Number, required: true },
    end: { type: Number, required: true },
  },
  { _id: true },
);

const documentSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    source: { type: Schema.Types.ObjectId, ref: 'Source', required: true, index: true },
    kind: { type: String, required: true },
    title: { type: String, required: true },
    path: { type: String, default: '' },
    mime: { type: String, default: 'text/plain' },
    size: { type: Number, default: 0 },
    checksum: { type: String, index: true },
    author: String,
    occurredAt: Date,
    locator: {
      url: String,
      path: String,
      externalId: String,
    },
    rawText: { type: String, required: true },
    chunks: { type: [chunkSchema], default: [] },
    revision: { type: Number, default: 1 },
    retiredAt: Date,
    parseWarnings: { type: [String], default: [] },
    meta: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, toJSON: jsonOptions },
);

documentSchema.index({ source: 1, retiredAt: 1 });

export const Document = mongoose.model('Document', documentSchema);

const claimSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    source: { type: Schema.Types.ObjectId, ref: 'Source', required: true, index: true },
    document: { type: Schema.Types.ObjectId, ref: 'Document' },
    type: { type: String, enum: CLAIM_TYPES, required: true },
    statement: { type: String, required: true },
    // Person-confirmed answers keep the statement (the answer) and the
    // question it settles in separate fields, so a long question can never
    // crowd out the answer.
    context: String,
    statementKey: { type: String, required: true },
    topic: { type: String, default: '' },
    topicKey: { type: String, default: '' },
    status: { type: String, enum: CLAIM_STATUSES, default: 'unknown' },
    state: { type: String, enum: CLAIM_STATES, default: 'confirmed' },
    confidence: { type: Number, min: 0, max: 1, default: 0.5 },
    sensitivity: { type: String, enum: SENSITIVITIES, default: 'internal' },
    ownerName: String,
    ownerUser: { type: Schema.Types.ObjectId, ref: 'User' },
    dueAt: Date,
    occurredAt: Date,
    hasSourceDate: { type: Boolean, default: true },
    origin: { type: String, enum: CLAIM_ORIGINS, default: 'document' },
    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    confirmedByName: String,
    confirmedAt: Date,
    flags: { type: [String], default: [] },
    evidenceCount: { type: Number, default: 0 },
    verifiedEvidenceCount: { type: Number, default: 0 },
    supersededBy: { type: Schema.Types.ObjectId, ref: 'Claim' },
    // Set when the automatic pass supersedes this claim, so a later run can
    // restore the status the claim had before (planned, done, and so on).
    supersededPriorStatus: { type: String, enum: CLAIM_STATUSES },
    resolution: {
      note: String,
      by: { type: Schema.Types.ObjectId, ref: 'User' },
      byName: String,
      at: Date,
    },
    extraction: {
      method: { type: String, enum: ['llm', 'heuristic'], default: 'heuristic' },
      model: String,
    },
    retiredAt: Date,
  },
  { timestamps: true, toJSON: jsonOptions },
);

claimSchema.index({ project: 1, retiredAt: 1, type: 1 });
claimSchema.index({ project: 1, topicKey: 1 });
// The extraction pass keys claims by exactly these fields, so a duplicate
// active row can only come from two runs racing on the same source. The
// partial index makes that race fail loudly instead of duplicating claims.
claimSchema.index(
  { source: 1, topicKey: 1, statementKey: 1, type: 1 },
  { unique: true, partialFilterExpression: { retiredAt: null } },
);

export const Claim = mongoose.model('Claim', claimSchema);

const evidenceSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    claim: { type: Schema.Types.ObjectId, ref: 'Claim', required: true, index: true },
    source: { type: Schema.Types.ObjectId, ref: 'Source', required: true },
    document: { type: Schema.Types.ObjectId, ref: 'Document', required: true },
    chunkId: { type: Schema.Types.ObjectId },
    quote: { type: String, required: true },
    // Connector fields such as an issue's title and state come from the
    // provider API, not from prose the author wrote. They are still checkable
    // against the document text, but are labelled so a reader can tell them
    // apart from a verbatim quote of the author's words.
    kind: { type: String, enum: ['quote', 'metadata'], default: 'quote' },
    charStart: { type: Number, required: true },
    charEnd: { type: Number, required: true },
    locale: {
      path: String,
      url: String,
      title: String,
    },
    validation: {
      type: String,
      enum: ['exact', 'normalized', 'failed', 'unchecked', 'person_confirmed'],
      default: 'unchecked',
    },
    validationNote: String,
    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    confirmedByName: String,
    confirmedAt: Date,
    answerRef: { type: Schema.Types.ObjectId, ref: 'Clarification' },
  },
  { timestamps: true, toJSON: jsonOptions },
);

evidenceSchema.index({ claim: 1, document: 1, charStart: 1, charEnd: 1 }, { unique: true });

export const Evidence = mongoose.model('Evidence', evidenceSchema);

const citationSchema = new Schema(
  {
    evidenceId: { type: Schema.Types.ObjectId, ref: 'Evidence' },
    documentId: { type: Schema.Types.ObjectId, ref: 'Document' },
    sourceId: { type: Schema.Types.ObjectId, ref: 'Source' },
    sourceName: String,
    sourceKind: String,
    docTitle: String,
    quote: String,
    charStart: Number,
    charEnd: Number,
    locator: { path: String, url: String },
    validation: String,
    occurredAt: Date,
  },
  { _id: false },
);

const handoverItemSchema = new Schema(
  {
    claimId: { type: Schema.Types.ObjectId, ref: 'Claim' },
    type: { type: String, enum: CLAIM_TYPES, required: true },
    statement: { type: String, required: true },
    topic: String,
    status: { type: String, enum: CLAIM_STATUSES },
    state: { type: String, enum: CLAIM_STATES },
    confidence: Number,
    sensitivity: { type: String, enum: SENSITIVITIES },
    ownerName: String,
    ownerUser: { type: Schema.Types.ObjectId, ref: 'User' },
    dueAt: Date,
    occurredAt: Date,
    origin: { type: String, enum: CLAIM_ORIGINS, default: 'document' },
    confirmedByName: String,
    confirmedAt: Date,
    hasSourceDate: { type: Boolean, default: true },
    flags: { type: [String], default: [] },
    conflicting: { type: Boolean, default: false },
    redactionCount: { type: Number, default: 0 },
    citations: { type: [citationSchema], default: [] },
    decision: {
      type: String,
      enum: ['pending', 'accepted', 'rejected', 'edited'],
      default: 'pending',
    },
    restrictedToRecipient: { type: Boolean, default: false },
    editedStatement: String,
    reviewerNote: String,
    previousDecision: {
      type: String,
      enum: ['pending', 'accepted', 'rejected', 'edited'],
    },
    resolutionNote: String,
    resolutionByName: String,
    acceptedWithoutEvidence: { type: Boolean, default: false },
    contentHash: String,
    reviewedHash: String,
    changedSinceReview: { type: Boolean, default: false },
  },
  { _id: false },
);

const alertSchema = new Schema(
  {
    code: { type: String, required: true },
    severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'warning' },
    message: { type: String, required: true },
    topic: String,
    audience: { type: String, enum: ['recipient', 'reviewer'], default: 'recipient' },
    claimIds: { type: [Schema.Types.ObjectId], default: [] },
  },
  { _id: false },
);

const recommendationSchema = new Schema(
  {
    key: { type: String, required: true },
    kind: { type: String, required: true },
    priority: { type: String, enum: ['critical', 'high', 'medium', 'low'], required: true },
    title: { type: String, required: true },
    reason: String,
    claimIds: { type: [Schema.Types.ObjectId], default: [] },
    inferred: { type: Boolean, default: true },
  },
  { _id: false },
);

const handoverSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    recipientSnapshot: {
      name: String,
      email: String,
      role: String,
    },
    roleTemplate: {
      type: String,
      enum: ['onboarding', 'executive', 'audit'],
      default: 'onboarding',
    },
    status: {
      type: String,
      enum: [
        'draft',
        'in_review',
        'approved',
        'shared',
        'acknowledged',
        'rejected',
        'superseded',
      ],
      default: 'draft',
      index: true,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdBySnapshot: { name: String, email: String },
    // A regeneration of a live handover creates a new draft record instead of
    // mutating the one the recipient is holding; this points at the original.
    regeneratedFrom: { type: Schema.Types.ObjectId, ref: 'Handover' },
    // The predecessor whose acknowledgement the recipient already gave. It is
    // a reference, not a copy: a draft must not display another handover's
    // acknowledged data.
    acknowledgedFrom: { type: Schema.Types.ObjectId, ref: 'Handover' },
    supersededAt: Date,
    supersededBy: { type: Schema.Types.ObjectId, ref: 'Handover' },
    reviewer: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    approvedBySnapshot: { name: String, email: String },
    rejectedAt: Date,
    rejectionNote: String,
    reopenedAt: Date,
    reviewNote: String,
    override: {
      reason: String,
      by: { type: Schema.Types.ObjectId, ref: 'User' },
      byName: String,
      at: Date,
      pendingClaimIds: { type: [Schema.Types.ObjectId], default: [] },
    },
    sharedAt: Date,
    shareOpenedAt: Date,
    shareLastOpenedAt: Date,
    shareOpenCount: { type: Number, default: 0 },
    reminderSentAt: Date,
    expiryNoticeSentAt: Date,
    acknowledgedAt: Date,
    shareToken: { type: String, index: true, sparse: true },
    shareTokenHash: { type: String, index: true, sparse: true },
    shareExpiresAt: Date,
    revokedAt: Date,
    revokedReason: String,
    acknowledgement: {
      at: Date,
      version: Number,
      shownItemIds: { type: [Schema.Types.ObjectId], default: [] },
      revokedItems: { type: [Schema.Types.Mixed], default: [] },
      statementHashes: { type: Schema.Types.Mixed, default: {} },
    },
    freshness: {
      status: { type: String, enum: ['current', 'outdated', 'unknown'], default: 'current' },
      checkedAt: Date,
      outdatedAt: Date,
      changes: { type: [Schema.Types.Mixed], default: [] },
    },
    version: { type: Number, default: 1 },
    items: { type: [handoverItemSchema], default: [] },
    alerts: { type: [alertSchema], default: [] },
    recommendations: { type: [recommendationSchema], default: [] },
    withheld: {
      total: { type: Number, default: 0 },
      byType: { type: Schema.Types.Mixed, default: {} },
      byReason: {
        permissions: { type: Number, default: 0 },
        author_permissions: { type: Number, default: 0 },
        template: { type: Number, default: 0 },
        unverified: { type: Number, default: 0 },
      },
      entries: {
        type: [
          {
            _id: false,
            claimId: { type: Schema.Types.ObjectId, ref: 'Claim' },
            claimType: String,
            reason: String,
          },
        ],
        default: [],
      },
    },
    redactions: {
      count: { type: Number, default: 0 },
      kinds: { type: [String], default: [] },
    },
    snapshot: {
      projectName: String,
      projectKey: String,
      description: String,
      phase: String,
      readinessScore: Number,
      lastActivityAt: Date,
      activityWindow: { start: Date, end: Date },
      counts: { type: Schema.Types.Mixed, default: {} },
      outgoingName: String,
      plannedDepartureAt: Date,
      transitionContext: String,
      templateFocus: { type: [String], default: [] },
      generatedSummary: String,
    },
    generation: {
      method: String,
      model: String,
      generatedAt: Date,
      durationMs: Number,
    },
    permissionsCheckedAt: Date,
    lastAccessedAt: Date,
  },
  // A reviewer and a lead can act on the same handover at once. The version
  // guard turns a lost update into a 409 instead of silently overwriting the
  // other person's decision.
  { timestamps: true, toJSON: jsonOptions, optimisticConcurrency: true },
);

handoverSchema.index({ project: 1, recipient: 1, status: 1 });

export const Handover = mongoose.model('Handover', handoverSchema);

const handoverVersionSchema = new Schema(
  {
    handover: { type: Schema.Types.ObjectId, ref: 'Handover', required: true, index: true },
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    version: { type: Number, required: true },
    reason: { type: String, required: true },
    actor: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: String,
    snapshot: { type: Schema.Types.Mixed },
  },
  { timestamps: true, toJSON: jsonOptions },
);

handoverVersionSchema.index({ handover: 1, version: 1 }, { unique: true });

export const HandoverVersion = mongoose.model('HandoverVersion', handoverVersionSchema);

/**
 * A durable record of queued background work. The queue itself runs in the
 * process, but this collection lets a restart pick up jobs that were queued or
 * running when the previous process exited instead of losing them.
 */
const jobSchema = new Schema(
  {
    _id: { type: String },
    name: { type: String, required: true, index: true },
    // One live row per key across every worker. The local Set only dedupes
    // inside one process; this index is what stops two instances running the
    // same source at once. Finished rows are deleted, so the key is reusable.
    key: { type: String },
    payload: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ['queued', 'running', 'failed'],
      default: 'queued',
      index: true,
    },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 2 },
    availableAt: Date,
    leaseUntil: Date,
    lastError: String,
  },
  { timestamps: true, toJSON: jsonOptions },
);

jobSchema.index(
  { key: 1 },
  {
    name: 'job_live_key',
    unique: true,
    partialFilterExpression: { status: { $in: ['queued', 'running'] } },
  },
);

export const Job = mongoose.model('Job', jobSchema);

const auditEventSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: 'Project', index: true },
    actor: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: String,
    action: { type: String, required: true, index: true },
    targetType: String,
    targetId: { type: Schema.Types.ObjectId },
    targetLabel: String,
    meta: { type: Schema.Types.Mixed, default: {} },
    ip: String,
    userAgent: String,
  },
  { timestamps: { createdAt: true, updatedAt: false }, toJSON: jsonOptions },
);

auditEventSchema.index({ project: 1, createdAt: -1 });

export const AuditEvent = mongoose.model('AuditEvent', auditEventSchema);

export const CLARIFICATION_STATUSES = ['open', 'answering', 'answered', 'declined', 'closed'];
export const CLARIFICATION_KINDS = ['missing_owner', 'open_question', 'conflict', 'recipient_question'];

const clarificationSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    claim: { type: Schema.Types.ObjectId, ref: 'Claim' },
    kind: { type: String, enum: CLARIFICATION_KINDS, required: true },
    prompt: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: CLARIFICATION_STATUSES,
      default: 'open',
      index: true,
    },
    askedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    askedByName: String,
    askedOf: { type: Schema.Types.ObjectId, ref: 'User' },
    askedOfName: String,
    handover: { type: Schema.Types.ObjectId, ref: 'Handover' },
    answerers: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    answerOptions: { type: [String], default: [] },
    // Index-aligned with answerOptions. Conflict options quote other claims,
    // so purge and visibility checks need every claim an option came from,
    // not only the clarification's own claim.
    answerOptionClaimIds: { type: [Schema.Types.ObjectId], ref: 'Claim', default: [] },
    answer: { type: String, maxlength: 1200 },
    // Set when an answer starts. A process that dies mid-answer leaves the row
    // in "answering"; the timestamp lets a later read or the next startup put
    // it back to "open" instead of blocking the question forever.
    answeringAt: Date,
    answerRef: { type: Schema.Types.ObjectId, ref: 'Clarification' },
    resultClaim: { type: Schema.Types.ObjectId, ref: 'Claim' },
    answeredAt: Date,
    answeredBy: { type: Schema.Types.ObjectId, ref: 'User' },
    answeredByName: String,
    declinedAt: Date,
    declinedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    declinedByName: String,
    declineNote: String,
    closedAt: Date,
  },
  { timestamps: true, toJSON: jsonOptions },
);

clarificationSchema.index({ project: 1, status: 1, createdAt: -1 });
clarificationSchema.index({ project: 1, askedOf: 1, status: 1 });
clarificationSchema.index({ project: 1, answerers: 1, status: 1 });

export const Clarification = mongoose.model('Clarification', clarificationSchema);

export const NOTIFICATION_TYPES = [
  'handover.submitted',
  'handover.approved',
  'handover.rejected',
  'handover.shared',
  'handover.revoked',
  'handover.outdated',
  'handover.expiry',
  'handover.reminder',
  'handover.feedback',
  'clarification.asked',
  'clarification.answered',
  'clarification.declined',
  'clarification.closed',
  'handover.member_left',
  'source.external_ai_enabled',
  'member.added',
  'member.role_changed',
  'account.lockout',
];

/**
 * A notification is a pointer, never a copy. It stores which person, which
 * project and which record changed — never a source name, a quote or a count.
 * The title and detail are rebuilt on every read through the same visibility
 * rules as the underlying record, so losing access removes the notice instead
 * of leaving a stale hint behind.
 */
const notificationSchema = new Schema(
  {
    // Account-level notices (such as a sign-in lockout) have no project.
    project: { type: Schema.Types.ObjectId, ref: 'Project', index: true },
    recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    entityType: { type: String, enum: ['handover', 'clarification', 'user'], required: true },
    entityId: { type: Schema.Types.ObjectId },
    dedupeKey: { type: String, required: true },
    readAt: Date,
  },
  { timestamps: true, toJSON: jsonOptions },
);

notificationSchema.index({ recipient: 1, createdAt: -1 });
notificationSchema.index({ recipient: 1, dedupeKey: 1 }, { unique: true });

export const Notification = mongoose.model('Notification', notificationSchema);

/**
 * A note the recipient (or a guest using the demo link) sends back about one
 * item or the handover as a whole. The message is redacted before it is
 * stored, so the reviewer never sees a credential the recipient pasted in.
 */
const handoverFeedbackSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    handover: { type: Schema.Types.ObjectId, ref: 'Handover', required: true, index: true },
    claimId: { type: Schema.Types.ObjectId, ref: 'Claim' },
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    authorSnapshot: { name: String, role: String },
    message: { type: String, required: true },
    status: { type: String, enum: ['open', 'resolved'], default: 'open', index: true },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    resolvedAt: Date,
    resolutionNote: String,
  },
  { timestamps: true, toJSON: jsonOptions },
);

handoverFeedbackSchema.index({ handover: 1, createdAt: -1 });

export const HandoverFeedback = mongoose.model('HandoverFeedback', handoverFeedbackSchema);

/**
 * Outbound delivery record. The target is deliberately stored as a channel
 * name, never the webhook URL itself, and a failure detail never repeats a
 * URL or a response body. `skipped` means nothing left the server because no
 * webhook is configured; that must never be presented as a send.
 */
const deliverySchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: 'Project', index: true },
    // Account-level messages (email verification) have no project.
    user: { type: Schema.Types.ObjectId, ref: 'User' },
    handover: { type: Schema.Types.ObjectId, ref: 'Handover', index: true },
    clarification: { type: Schema.Types.ObjectId, ref: 'Clarification' },
    kind: { type: String, required: true },
    channel: { type: String, enum: ['webhook', 'email'], default: 'webhook' },
    status: { type: String, enum: ['sent', 'skipped', 'failed'], required: true },
    detail: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, toJSON: jsonOptions },
);

deliverySchema.index({ project: 1, createdAt: -1 });

export const Delivery = mongoose.model('Delivery', deliverySchema);
