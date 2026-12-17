import { createHash } from 'node:crypto';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { redactText } from '../lib/redaction.js';
import { keyOf, truncate } from '../lib/text.js';
import {
  Claim,
  Clarification,
  Document,
  Evidence,
  Handover,
  Project,
  Source,
  User,
} from '../models/index.js';
import {
  canContribute,
  canManageProject,
  citationsVisibleTo,
  isIncoming,
} from './access/policy.js';
import { recordAudit } from './audit.js';
import { deliverOutbound } from './delivery.js';
import { loadSourceMap } from './handover/sourceMap.js';
import { handoverAccess } from './handover/workflow.js';
import { leadIds, notify } from './notifications.js';
import { buildStateForUser, loadVisibleClaims } from './projectState.js';

const ANSWER_MAX = 1200;
const RESTRICTED_LABEL = 'Restricted item';

export function serializeClarification(clarification, extras = {}) {
  const data =
    typeof clarification.toObject === 'function' ? clarification.toObject() : clarification;
  const base = {
    id: String(data._id),
    projectId: String(data.project),
    projectName: extras.projectName,
    kind: data.kind,
    status: data.status,
    askedBy: data.askedBy ? String(data.askedBy) : null,
    askedByName: data.askedByName || null,
    askedOf: data.askedOf ? String(data.askedOf) : null,
    askedOfName: data.askedOfName || null,
    handoverId: data.handover ? String(data.handover) : null,
    answerers: (data.answerers || []).map((id) => String(id)),
    createdAt: data.createdAt,
  };

  // The prompt, conflict options and answer quote the underlying claim. When
  // the viewer may no longer read that claim's evidence they get a stub, not
  // the text that used to accompany it.
  if (extras.restricted) {
    return {
      ...base,
      claimId: null,
      prompt: RESTRICTED_LABEL,
      answerOptions: [],
      answer: null,
      answeredAt: data.answeredAt || null,
      declinedAt: data.declinedAt || null,
      declineNote: null,
      answeredBy: null,
      answeredByName: null,
      declinedBy: null,
      declinedByName: null,
      resultClaimId: null,
      restricted: true,
    };
  }

  return {
    ...base,
    claimId: data.claim ? String(data.claim) : null,
    prompt: data.prompt,
    answerOptions: data.answerOptions || [],
    answer: data.answer || null,
    answeredAt: data.answeredAt || null,
    declinedAt: data.declinedAt || null,
    declineNote: data.declineNote || null,
    answeredBy: data.answeredBy ? String(data.answeredBy) : null,
    answeredByName: data.answeredByName || null,
    declinedBy: data.declinedBy ? String(data.declinedBy) : null,
    declinedByName: data.declinedByName || null,
    resultClaimId: data.resultClaim ? String(data.resultClaim) : null,
    restricted: false,
  };
}

async function visibleClaimIds({ project, userId, claimIds }) {
  const requested = new Set(claimIds.filter(Boolean).map(String));
  if (requested.size === 0) return requested;
  const { claims } = await loadVisibleClaims({ project, userId });
  return new Set(
    claims.map((claim) => String(claim._id)).filter((id) => requested.has(id)),
  );
}

function optionClaimIds(record) {
  return (record.answerOptionClaimIds || []).map((id) => String(id));
}

/**
 * A conflict question quotes several decisions, so it is readable only when
 * every claim behind it (the question's own claim and each option's claim) is
 * readable. One hidden decision is enough to hide the whole record: showing
 * only the readable options would still reveal that a hidden one exists and
 * what it was compared against.
 */
function isRestricted(record, visibleIds) {
  const ids = [
    record.claim ? String(record.claim) : null,
    ...optionClaimIds(record),
  ].filter(Boolean);
  return ids.some((id) => !visibleIds.has(id));
}

async function loadOutgoingMember(project) {
  const id = project.transition?.outgoingUserId;
  if (!id) return null;
  const user = await User.findById(id);
  if (!user) return null;
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    fallbackName: project.transition?.outgoingName || user.name,
  };
}

async function loadMembers(project) {
  const ids = (project.members || []).map((member) => member.user?._id ?? member.user);
  const users = await User.find({ _id: { $in: ids } }).select('name email').lean();
  const byId = new Map(users.map((user) => [String(user._id), user]));
  return (project.members || [])
    .map((member) => {
      const user = byId.get(String(member.user?._id ?? member.user));
      return user ? { id: user._id, name: user.name, email: user.email, role: member.role } : null;
    })
    .filter(Boolean);
}

function ownerOptions(project, members, outgoingId) {
  // The offered names must be the same set the answer is checked against:
  // only leads and contributors can take on ownership.
  return members
    .filter(
      (member) =>
        String(member.id) !== String(outgoingId) &&
        ['lead', 'contributor'].includes(member.role),
    )
    .map((member) => member.name);
}

function promptForOwner(claim, outgoingName) {
  const subject = truncate(claim.statement, 160);
  return `Who owns "${subject}" after ${outgoingName} leaves?`;
}

function promptForConflict(conflictEntry) {
  return `Which decision is current for "${conflictEntry.topic}"? Only a departing member can settle the disagreement.`;
}

function riskOfCandidate(candidate, claimById, topicCounts) {
  let riskScore;
  const riskReasons = [];
  if (candidate.kind === 'conflict') {
    riskScore = 9;
    riskReasons.push('unresolved decision conflict');
  } else if (candidate.kind === 'missing_owner') {
    riskScore = 6;
    riskReasons.push('work has no owner');
    const claim = claimById.get(String(candidate.claimId));
    if (claim?.status === 'blocked') {
      riskScore += 3;
      riskReasons.push('work is blocked');
    }
  } else {
    riskScore = 4;
    riskReasons.push('question is still open');
    const claim = claimById.get(String(candidate.claimId));
    const ageDays = claim?.occurredAt
      ? (Date.now() - new Date(claim.occurredAt).getTime()) / 86_400_000
      : 0;
    if (ageDays > 14) {
      riskScore += 2;
      riskReasons.push('question is older than two weeks');
    }
  }

  const topicKey = candidate.claim?.topicKey || candidate.topicKey || '';
  const dependentCount = topicKey ? Math.max(0, (topicCounts.get(topicKey) || 0) - 1) : 0;
  if (dependentCount >= 3) {
    riskScore += 1;
    riskReasons.push(`${dependentCount} related claims depend on it`);
  }

  const bounded = Math.max(0, Math.min(10, riskScore));
  return {
    riskScore: bounded,
    priority: bounded >= 8 ? 'P1' : bounded >= 5 ? 'P2' : 'P3',
    riskReasons,
    dependentCount,
  };
}

async function buildRecipientCandidates({ project, actor }) {
  const outgoing = await loadOutgoingMember(project);
  const handovers = await Handover.find({
    project: project._id,
    recipient: actor._id,
    status: { $in: ['shared', 'acknowledged'] },
  })
    .sort({ createdAt: -1 })
    .lean();
  const visibleHandovers = handovers.filter((handover) =>
    handoverAccess({ handover, project, user: actor }).canView,
  );
  if (visibleHandovers.length === 0) {
    return {
      outgoing: outgoing ? { id: String(outgoing.id), name: outgoing.name } : null,
      canAsk: false,
      members: [],
      candidates: [],
    };
  }

  const sourceById = await loadSourceMap(project._id);
  const claimIds = visibleHandovers.flatMap((handover) =>
    (handover.items || []).map((item) => item.claimId).filter(Boolean),
  );
  const liveClaims = claimIds.length
    ? await Claim.find({ _id: { $in: claimIds }, project: project._id })
        .select('_id status ownerName ownerUser retiredAt')
        .lean()
    : [];
  const liveById = new Map(
    liveClaims.map((claim) => [
      String(claim._id),
      {
        status: claim.status,
        ownerName: claim.ownerName || null,
        retired: Boolean(claim.retiredAt),
      },
    ]),
  );
  const openOwn = claimIds.length
    ? await Clarification.find({
        project: project._id,
        claim: { $in: claimIds },
        kind: 'recipient_question',
        status: 'open',
        askedBy: actor._id,
      })
        .select('_id claim')
        .lean()
    : [];
  const openByClaim = new Map(
    openOwn.filter((entry) => entry.claim).map((entry) => [String(entry.claim), String(entry._id)]),
  );

  const seen = new Set();
  const candidates = [];
  for (const handover of visibleHandovers) {
    for (const item of handover.items || []) {
      if (!['accepted', 'edited'].includes(item.decision)) continue;
      const claimId = String(item.claimId);
      if (seen.has(claimId)) continue;
      const live = liveById.get(claimId);
      if (!live || live.retired || live.status === 'superseded') continue;
      if (!citationsVisibleTo(item.citations, sourceById, project, actor._id)) continue;
      const hasVerifiedEvidence = (item.citations || []).some(
        (citation) => citation.validation !== 'failed',
      );
      if (!hasVerifiedEvidence && !item.acceptedWithoutEvidence) continue;
      seen.add(claimId);
      const statement =
        item.decision === 'edited' && item.editedStatement
          ? item.editedStatement
          : item.statement;
      const topic = item.topic || '';
      candidates.push({
        id: `recipient_question:${claimId}`,
        kind: 'recipient_question',
        claimId,
        claim: {
          id: claimId,
          type: item.type || 'task',
          statement,
          topic,
          topicKey: keyOf(topic),
          status: live.status,
          ownerName: live.ownerName,
        },
        handoverId: String(handover._id),
        prompt: '',
        answerOptions: [],
        askable: true,
        unaskableReason: null,
        clarificationId: openByClaim.get(claimId) || null,
        priority: 'P3',
        riskScore: 0,
        riskReasons: ['shared handover item'],
        dependentCount: 0,
      });
    }
  }

  return {
    outgoing: outgoing ? { id: String(outgoing.id), name: outgoing.name } : null,
    canAsk: candidates.length > 0,
    members: [],
    candidates,
  };
}

export async function buildClarificationCandidates({ project, actor }) {
  await recoverStaleAnswers({ projectId: project._id });
  if (isIncoming(project, actor._id)) {
    return buildRecipientCandidates({ project, actor });
  }
  const outgoing = await loadOutgoingMember(project);
  if (!outgoing) {
    return {
      outgoing: null,
      canAsk: false,
      reason: 'No departing member is recorded for this project',
      candidates: [],
    };
  }

  const [members, leadState, outgoingView, openClarifications] = await Promise.all([
    loadMembers(project),
    buildStateForUser({ project, userId: actor._id }),
    loadVisibleClaims({ project, userId: outgoing.id }),
    Clarification.find({ project: project._id, status: 'open' }).lean(),
  ]);

  const outgoingCanRead = new Set(outgoingView.claims.map((claim) => String(claim._id)));
  const openByClaim = new Map(
    openClarifications
      .filter((entry) => entry.claim)
      .map((entry) => [String(entry.claim), entry]),
  );

  const base = (claim) => ({
    claimId: String(claim.id),
    claim: {
      id: String(claim.id),
      type: claim.type,
      statement: claim.statement,
      topic: claim.topic,
      topicKey: claim.topicKey || '',
      status: claim.status,
      ownerName: claim.ownerName || null,
    },
    askable: outgoingCanRead.has(String(claim.id)),
    unaskableReason: outgoingCanRead.has(String(claim.id))
      ? null
      : 'outgoing_member_lacks_access',
    clarificationId: openByClaim.has(String(claim.id))
      ? String(openByClaim.get(String(claim.id))._id)
      : null,
  });

  const candidates = [];

  for (const claim of leadState.state.ownershipGaps) {
    candidates.push({
      ...base(claim),
      id: `missing_owner:${claim.id}`,
      kind: 'missing_owner',
      prompt: promptForOwner(claim, outgoing.fallbackName),
      answerOptions: ownerOptions(project, members, outgoing.id),
    });
  }

  for (const entry of leadState.state.conflicts) {
    const claimIds = entry.claimIds.map(String);
    const representative = entry.statements[0];
    const readable = claimIds.every((id) => outgoingCanRead.has(id));
    const existing = openClarifications.find(
      (item) =>
        item.kind === 'conflict' &&
        claimIds.includes(String(item.claim)) &&
        item.status === 'open',
    );
    candidates.push({
      id: `conflict:${claimIds[0]}`,
      kind: 'conflict',
      claimId: claimIds[0],
      claim: representative
        ? {
            id: String(representative.claimId),
            type: 'decision',
            statement: representative.statement,
            topic: entry.topic,
            topicKey: entry.topicKey || '',
            status: 'active',
            ownerName: null,
          }
        : null,
      topic: entry.topic,
      statements: entry.statements.map((statement) => ({
        claimId: String(statement.claimId),
        statement: statement.statement,
      })),
      prompt: promptForConflict(entry),
      answerOptions: entry.statements.map((statement) => statement.statement),
      answerOptionClaimIds: entry.statements.map((statement) => String(statement.claimId)),
      askable: readable,
      unaskableReason: readable ? null : 'outgoing_member_lacks_access',
      clarificationId: existing ? String(existing._id) : null,
      possible: Boolean(entry.possible),
    });
  }

  for (const claim of leadState.state.openQuestions) {
    candidates.push({
      ...base(claim),
      id: `open_question:${claim.id}`,
      kind: 'open_question',
      prompt: claim.statement,
      answerOptions: [],
    });
  }

  return {
    outgoing: { id: String(outgoing.id), name: outgoing.name },
    canAsk: candidates.some((candidate) => candidate.askable),
    members: members.map((member) => ({ id: String(member.id), name: member.name })),
    candidates: rankCandidates(candidates, leadState.claims),
  };
}

function rankCandidates(candidates, claims) {
  const claimById = new Map((claims || []).map((claim) => [String(claim.id), claim]));
  const topicCounts = new Map();
  for (const claim of claims || []) {
    if (!claim.topicKey) continue;
    topicCounts.set(claim.topicKey, (topicCounts.get(claim.topicKey) || 0) + 1);
  }
  return candidates
    .map((candidate) => ({ ...candidate, ...riskOfCandidate(candidate, claimById, topicCounts) }))
    .sort((a, b) => b.riskScore - a.riskScore);
}

function templateDraft(clarification, claim) {
  const options = clarification.answerOptions || [];
  const topic = claim?.topic || claim?.statement || 'this item';
  if (clarification.kind === 'missing_owner') {
    if (options.length > 0) {
      return `I'd assign this to ${options[0]}. They have the most context on "${topic}" and can pick it up without a long handover chat.`;
    }
    return `I'd assign this to whoever has worked most recently on "${topic}". Open the task and confirm the owner before the handover is shared.`;
  }
  if (clarification.kind === 'conflict') {
    if (options.length > 1) {
      return `I'd keep "${options[0]}" as the current decision. The earlier note ("${options[1]}") is out of date and should be treated as superseded.`;
    }
    if (options.length === 1) return `I'd keep "${options[0]}" as the current decision.`;
    return `I'd keep the most recent version of this decision and mark the older one superseded.`;
  }
  if (clarification.kind === 'recipient_question') {
    return `Thanks for checking. I'll confirm the exact state of "${topic}" and who to contact for the handover.`;
  }
  return `Short answer: this was still open when I left. I would confirm the latest state with the current owner before relying on "${topic}".`;
}

export async function draftClarification({ clarificationId, actor }) {
  const clarification = await Clarification.findById(clarificationId);
  if (!clarification) throw notFound('Clarification not found');
  if (clarification.kind === 'recipient_question') {
    const project = await loadProjectForClarification(clarification);
    if (!canActOnIncomingQuestion({ project, clarification, actor })) {
      throw forbidden('Only the project leads or the departing member can draft an answer to this question');
    }
  } else if (String(clarification.askedOf) !== String(actor._id)) {
    throw forbidden('Only the person this question was addressed to can draft an answer');
  }
  if (clarification.status !== 'open') {
    throw conflict(`This question is already ${clarification.status}`);
  }

  const claim = clarification.claim
    ? await Claim.findOne({ _id: clarification.claim, retiredAt: null }).lean()
    : null;
  const template = templateDraft(clarification, claim);

  const { env } = await import('../config/env.js');
  if (!env.geminiApiKey) return { draft: template, source: 'template' };

  try {
    const { generateJson } = await import('./ai/llm.js');
    const options = (clarification.answerOptions || []).join('\n- ');
    const result = await generateJson({
      system:
        'You draft a short first-person answer that a departing engineer can edit before sending. Answer in plain English, at most three sentences. Never invent facts beyond the question, the claim and the listed options.',
      prompt: `Question: ${clarification.prompt}\nClaim: ${claim?.statement || '(unknown)'}\nTopic: ${claim?.topic || '(unknown)'}\nOptions:\n- ${options || '(none)'}`,
      schema: {
        type: 'object',
        properties: { draft: { type: 'string' } },
        required: ['draft'],
      },
      temperature: 0.3,
      maxOutputTokens: 300,
    });
    const draft = String(result?.draft || '').trim().slice(0, 1200);
    if (draft) return { draft, source: 'ai' };
  } catch {
  }
  return { draft: template, source: 'template' };
}

function candidateKey(kind, claimId) {
  return `${kind}:${claimId}`;
}

async function createClarificationRecord({ project, actor, outgoing, candidate, prompt }) {
  const record = await Clarification.create({
    project: project._id,
    claim: candidate.claimId,
    kind: candidate.kind,
    prompt: String(prompt || candidate.prompt).trim().slice(0, 500),
    status: 'open',
    askedBy: actor._id,
    askedByName: actor.name,
    askedOf: outgoing.id,
    askedOfName: outgoing.name,
    answerOptions: (candidate.answerOptions || []).slice(0, 20),
    answerOptionClaimIds: (candidate.answerOptionClaimIds || [])
      .slice(0, 20)
      .filter((id) => /^[a-f\d]{24}$/i.test(String(id))),
  });

  await recordAudit({
    projectId: project._id,
    actor,
    action: 'clarification.asked',
    targetType: 'clarification',
    targetId: record._id,
    targetLabel: truncate(record.prompt, 120),
    meta: {
      kind: candidate.kind,
      claimId: String(candidate.claimId),
      askedOf: String(outgoing.id),
      askedOfName: outgoing.name,
    },
    critical: true,
  });

  await notify({
    project,
    recipients: [outgoing.id],
    type: 'clarification.asked',
    entityType: 'clarification',
    entityId: record._id,
    actor,
  });

  await deliverOutbound({
    projectId: project._id,
    clarificationId: record._id,
    kind: 'clarification.asked',
    text: `A question about ${project.name} is waiting for ${outgoing.name || 'the departing member'} in Threadline.`,
    createdBy: actor._id,
  });

  return serializeClarification(record);
}

async function askRecipientQuestion({ project, actor, claimIds, askForAll, prompt }) {
  if (askForAll) {
    throw badRequest('Ask about one handover item at a time');
  }
  const requested = [...new Set((claimIds || []).map(String))];
  if (requested.length === 0) {
    throw badRequest('Choose a handover item to ask about');
  }
  if (requested.length > 1) {
    throw badRequest('Ask about one handover item at a time');
  }
  const cleanPrompt = String(prompt ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
  if (!cleanPrompt) throw badRequest('A question prompt is required');

  const { outgoing, candidates } = await buildRecipientCandidates({ project, actor });
  const claimId = requested[0];
  const candidate = candidates.find((entry) => entry.claimId === claimId);
  if (!candidate) {
    throw forbidden('You can only ask about items in the handover shared with you', {
      claimId,
      reason: 'outside_recipient_handover',
    });
  }
  if (candidate.clarificationId) {
    throw conflict('A question about this item is already open');
  }

  const leads = leadIds(project).map(String);
  const answerers = [
    ...new Set([...(outgoing ? [String(outgoing.id)] : []), ...leads]),
  ];
  if (answerers.length === 0) {
    throw new AppError(422, 'no_answerer', 'There is nobody on the project who can answer this question');
  }
  const primaryId = outgoing ? String(outgoing.id) : answerers[0];
  const members = await loadMembers(project);
  const primaryMember = members.find((member) => String(member.id) === primaryId);
  const primaryName = outgoing
    ? outgoing.name
    : primaryMember?.name || primaryMember?.email || 'Project lead';

  const record = await Clarification.create({
    project: project._id,
    claim: candidate.claimId,
    handover: candidate.handoverId,
    kind: 'recipient_question',
    prompt: cleanPrompt,
    status: 'open',
    askedBy: actor._id,
    askedByName: actor.name,
    askedOf: primaryId,
    askedOfName: primaryName,
    answerers,
    answerOptions: [],
    answerOptionClaimIds: [],
  });

  await recordAudit({
    projectId: project._id,
    actor,
    action: 'clarification.asked',
    targetType: 'clarification',
    targetId: record._id,
    targetLabel: truncate(record.prompt, 120),
    meta: {
      kind: 'recipient_question',
      claimId: String(candidate.claimId),
      handoverId: String(candidate.handoverId),
      askedOf: primaryId,
      answerers,
    },
    critical: true,
  });

  await notify({
    project,
    recipients: answerers,
    type: 'clarification.asked',
    entityType: 'clarification',
    entityId: record._id,
    actor,
  });

  await deliverOutbound({
    projectId: project._id,
    clarificationId: record._id,
    kind: 'clarification.asked',
    text: `A question from ${actor.name || 'an incoming recipient'} about ${project.name} is waiting for the project leads and departing member in Threadline.`,
    createdBy: actor._id,
  });

  return {
    outgoing: outgoing ? { id: String(outgoing.id), name: outgoing.name } : null,
    clarifications: [serializeClarification(record)],
    skipped: [],
  };
}

export async function askClarifications({
  project,
  actor,
  claimIds = [],
  askForAll = false,
  prompt,
}) {
  if (isIncoming(project, actor._id)) {
    return askRecipientQuestion({ project, actor, claimIds, askForAll, prompt });
  }
  const { outgoing, candidates } = await buildClarificationCandidates({ project, actor });
  if (!outgoing) {
    throw new AppError(422, 'no_outgoing_member', 'No departing member is recorded for this project');
  }

  const byClaim = new Map();
  for (const candidate of candidates) {
    if (!candidate.claimId) continue;
    const key = candidateKey(candidate.kind, candidate.claimId);
    byClaim.set(key, candidate);
    byClaim.set(candidate.claimId, byClaim.get(candidate.claimId) || candidate);
  }

  const created = [];
  const skipped = [];

  if (askForAll) {
    for (const candidate of candidates) {
      if (!candidate.claimId) continue;
      if (candidate.clarificationId) {
        skipped.push({ id: candidate.id, reason: 'already_open' });
        continue;
      }
      if (!candidate.askable) {
        skipped.push({ id: candidate.id, reason: 'outgoing_member_lacks_access' });
        continue;
      }
      created.push(
        await createClarificationRecord({ project, actor, outgoing, candidate }),
      );
    }
    return { outgoing, clarifications: created, skipped };
  }

  const requested = [...new Set(claimIds.map(String))];
  if (requested.length === 0) {
    throw badRequest('Choose at least one gap to ask about');
  }
  if (prompt && requested.length > 1) {
    throw badRequest('A custom prompt can only be used when asking about a single item');
  }

  const selected = [];
  for (const claimId of requested) {
    const candidate = byClaim.get(claimId);
    if (!candidate) {
      throw new AppError(422, 'not_a_gap', 'The selected item is not an ownership gap, conflict or open question');
    }
    if (!candidate.askable) {
      throw forbidden(
        'The departing member cannot read this item, so they cannot be asked about it',
        { claimId, reason: 'outgoing_member_lacks_access' },
      );
    }
    if (candidate.clarificationId) {
      throw conflict('A question about this item is already open');
    }
    selected.push(candidate);
  }

  for (const candidate of selected) {
    created.push(
      await createClarificationRecord({ project, actor, outgoing, candidate, prompt }),
    );
  }
  return { outgoing, clarifications: created, skipped };
}

function sanitizeAnswer(value) {
  // Answers are stored and displayed as plain text; React escapes on render.
  // Stripping angle brackets used to mangle legitimate text such as
  // "x < y and y > z", so only whitespace is normalised and the length capped.
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, ANSWER_MAX);
}

function resolveOwner(answer, members, outgoingId) {
  const needle = answer.trim().toLowerCase();
  // Only people who can actually act on the work may own it: leads and
  // contributors. An observer assigned a task would be stuck with it.
  const eligible = members.filter(
    (member) =>
      String(member.id) !== String(outgoingId) &&
      ['lead', 'contributor'].includes(member.role),
  );
  const exact = eligible.filter(
    (member) =>
      member.name.toLowerCase() === needle || member.email.toLowerCase() === needle,
  );
  if (exact.length === 1) return exact[0];
  // A unique first name is an intentional shorthand. Substring matching was
  // not: typing "an" could silently pick any one name containing it.
  const firstNames = eligible.filter(
    (member) => member.name.split(/\s+/)[0]?.toLowerCase() === needle,
  );
  if (firstNames.length === 1) return firstNames[0];
  return null;
}

function checksumOf(text) {
  return createHash('sha256').update(text).digest('hex');
}

async function deleteConfirmation(created) {
  if (!created) return;
  await Evidence.deleteMany({ claim: created.resultClaim._id }).catch(() => {});
  await Claim.deleteOne({ _id: created.resultClaim._id }).catch(() => {});
  await Document.deleteOne({ _id: created.document._id }).catch(() => {});
  await Source.deleteOne({ _id: created.source._id }).catch(() => {});
}

function recipientAnswerers(record) {
  return [
    ...new Set(
      [record.askedOf ? String(record.askedOf) : null, ...(record.answerers || []).map(String)].filter(
        Boolean,
      ),
    ),
  ];
}

function canActOnIncomingQuestion({ project, clarification, actor }) {
  if (!canContribute(project, actor)) return false;
  if (canManageProject(project, actor)) return true;
  return recipientAnswerers(clarification).includes(String(actor._id));
}

async function createConfirmation({
  project,
  clarification,
  actor,
  answer,
  type,
  statement,
  context,
  topic,
  ownerName,
  ownerUserId,
}) {
  const now = new Date();
  const leads = (project.members || [])
    .filter((member) => member.role === 'lead')
    .map((member) => String(member.user?._id ?? member.user));
  const incomingAudience =
    clarification.kind === 'recipient_question'
      ? [
          clarification.askedBy ? String(clarification.askedBy) : null,
          ...recipientAnswerers(clarification),
        ].filter(Boolean)
      : [];
  const users = [...new Set([String(actor._id), ...leads, ...incomingAudience])];

  let source;
  let document;
  let resultClaim;
  try {
    source = await Source.create({
      project: project._id,
      kind: 'confirmation',
      // The source name is shown to every lead. It must not repeat the
      // question, which may quote a claim restricted to other people.
      name: 'Confirmed answer',
      externalRef: String(clarification._id),
      visibility: { scope: 'users', roles: [], users },
      sensitivity: 'internal',
      status: 'ready',
      createdBy: clarification.askedBy,
      lastIngestedAt: now,
      stats: { documents: 1, claims: 1, unverifiedClaims: 0 },
    });

    document = await Document.create({
      project: project._id,
      source: source._id,
      kind: 'confirmation',
      title: `Answer from ${actor.name}`,
      path: `clarification-${clarification._id}`,
      mime: 'text/plain',
      size: answer.length,
      checksum: checksumOf(answer),
      author: actor.name,
      occurredAt: now,
      locator: { externalId: String(clarification._id) },
      rawText: answer,
      chunks: [
        {
          index: 0,
          text: answer,
          start: 0,
          end: answer.length,
        },
      ],
      revision: 1,
      parseWarnings: [],
      meta: { clarificationId: String(clarification._id), personConfirmed: true },
    });

    resultClaim = await Claim.create({
      project: project._id,
      source: source._id,
      document: document._id,
      type,
      // The answer is the statement; the question it settles is context with
      // its own field and its own limit, so a long question can never cut the
      // answer in half.
      statement: truncate(statement, ANSWER_MAX),
      context: context ? truncate(context, 2000) : undefined,
      statementKey: keyOf(statement),
      topic: truncate(topic || '', 160),
      topicKey: keyOf(topic || ''),
      status: 'active',
      state: 'confirmed',
      confidence: 1,
      sensitivity: 'internal',
      ownerName,
      ownerUser: ownerUserId,
      origin: 'person_confirmed',
      confirmedBy: actor._id,
      confirmedByName: actor.name,
      confirmedAt: now,
      occurredAt: now,
      hasSourceDate: true,
      evidenceCount: 1,
      verifiedEvidenceCount: 0,
      flags: ['person_confirmed'],
      extraction: { method: 'heuristic', model: 'person-confirmation' },
    });

    await Evidence.create({
      project: project._id,
      claim: resultClaim._id,
      source: source._id,
      document: document._id,
      chunkId: document.chunks[0]?._id,
      quote: answer,
      charStart: 0,
      charEnd: answer.length,
      locale: { path: document.path, title: document.title },
      validation: 'person_confirmed',
      confirmedBy: actor._id,
      confirmedByName: actor.name,
      confirmedAt: now,
      answerRef: clarification._id,
    });

    return { source, document, resultClaim };
  } catch (error) {
    // A half-written confirmation would otherwise survive the failed answer
    // and pollute the project's claims.
    if (resultClaim && source && document) {
      await deleteConfirmation({ source, document, resultClaim });
    } else {
      if (resultClaim) await Claim.deleteOne({ _id: resultClaim._id }).catch(() => {});
      if (document) await Document.deleteOne({ _id: document._id }).catch(() => {});
      if (source) await Source.deleteOne({ _id: source._id }).catch(() => {});
    }
    throw error;
  }
}

async function loadProjectForClarification(clarification) {
  const project = await Project.findById(clarification.project);
  if (!project) throw notFound('Project not found');
  return project;
}

function restoreClaimState(claimId, previous) {
  const $set = { status: previous.status };
  const $unset = {};
  for (const field of ['ownerName', 'ownerUser', 'resolution', 'flags']) {
    if (previous[field] === undefined) $unset[field] = '';
    else $set[field] = previous[field];
  }
  const update = { $set };
  if (Object.keys($unset).length > 0) update.$unset = $unset;
  return Claim.updateOne({ _id: claimId }, update);
}

async function releaseClarification(clarificationId) {
  await Clarification.updateOne(
    { _id: clarificationId, status: 'answering' },
    { $set: { status: 'open', answeringAt: null } },
  ).catch(() => {});
}

// Long enough for a genuinely slow answer, short enough that a crashed worker
// does not block the departing member for the rest of the handover.
export const STALE_ANSWERING_MS = 5 * 60 * 1000;

async function removeHalfCreatedConfirmation(clarification) {
  const sources = await Source.find({
    project: clarification.project,
    kind: 'confirmation',
    externalRef: String(clarification._id),
  });
  for (const source of sources) {
    await Evidence.deleteMany({ source: source._id });
    await Claim.deleteMany({ source: source._id });
    await Document.deleteMany({ source: source._id });
    await Source.deleteOne({ _id: source._id });
  }
  return sources.length;
}

/**
 * A crash between flipping the question to "answering" and saving the answer
 * used to leave it stuck there with no way to retry. Any row whose flip is
 * older than the cutoff goes back to "open", and the confirmation records the
 * interrupted attempt may have already created are removed so the retry starts
 * clean. Rows written before answeringAt existed are judged by updatedAt.
 */
export async function recoverStaleAnswers({
  projectId = null,
  cutoffMs = STALE_ANSWERING_MS,
  now = Date.now(),
} = {}) {
  const cutoff = new Date(now - cutoffMs);
  const stale = await Clarification.find({
    status: 'answering',
    ...(projectId ? { project: projectId } : {}),
    $or: [
      { answeringAt: { $lt: cutoff } },
      { answeringAt: null, updatedAt: { $lt: cutoff } },
      { answeringAt: { $exists: false }, updatedAt: { $lt: cutoff } },
    ],
  });

  let recovered = 0;
  let scrubbed = 0;
  for (const record of stale) {
    scrubbed += await removeHalfCreatedConfirmation(record);
    const result = await Clarification.updateOne(
      { _id: record._id, status: 'answering' },
      { $set: { status: 'open', answeringAt: null } },
    );
    if (result.modifiedCount > 0) recovered += 1;
  }
  return { recovered, scrubbed };
}

async function loadClarificationForAction(clarificationId) {
  const existing = await Clarification.findById(clarificationId);
  if (!existing) throw notFound('Clarification not found');
  if (existing.status !== 'answering') return existing;
  await recoverStaleAnswers({ projectId: existing.project });
  return (await Clarification.findById(clarificationId)) || existing;
}

export async function answerClarification({ clarificationId, actor, answer, req }) {
  const existing = await loadClarificationForAction(clarificationId);
  const incomingQuestion = existing.kind === 'recipient_question';
  let project;

  if (incomingQuestion) {
    project = await loadProjectForClarification(existing);
    if (!canActOnIncomingQuestion({ project, clarification: existing, actor })) {
      throw forbidden('Only a project lead or the departing member can answer this question');
    }
  } else {
    if (String(existing.askedOf) !== String(actor._id)) {
      throw forbidden('Only the person this question was addressed to can answer it');
    }
    project = await loadProjectForClarification(existing);
  }
  // A member removed (or demoted to observer) since the question was asked
  // must not keep writing into the project.
  if (!canContribute(project, actor)) {
    throw forbidden('Only current contributors can answer this question');
  }
  if (existing.status !== 'open') {
    throw conflict(`This question is already ${existing.status}`);
  }

  const safeAnswer = sanitizeAnswer(answer);
  if (!safeAnswer) throw badRequest('An answer is required');

  // Atomically move the question out of "open" before any dependent write, so
  // a double submission cannot create two confirmations or orphan records.
  const clarification = await Clarification.findOneAndUpdate(
    { _id: existing._id, status: 'open' },
    { $set: { status: 'answering', answeringAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!clarification) {
    throw conflict('This question has already been answered or declined');
  }

  let claim = null;
  let previousClaim = null;
  let created = null;

  try {
    claim = clarification.claim
      ? await Claim.findOne({
          _id: clarification.claim,
          project: project._id,
          retiredAt: null,
        })
      : null;
    if (!claim) throw notFound('The item this question refers to no longer exists');

    // Access may have been revoked between asking and answering.
    const readable = await visibleClaimIds({
      project,
      userId: actor._id,
      claimIds: [claim._id],
    });
    if (!readable.has(String(claim._id))) {
      throw forbidden('You can no longer read the item this question refers to');
    }

    previousClaim = {
      ownerName: claim.ownerName,
      ownerUser: claim.ownerUser,
      status: claim.status,
      resolution: claim.resolution,
      flags: claim.flags,
    };

    if (clarification.kind === 'recipient_question') {
      created = await createConfirmation({
        project,
        clarification,
        actor,
        answer: safeAnswer,
        type: 'decision',
        statement: safeAnswer,
        context: `Question: ${clarification.prompt}
Item: ${claim.statement}`,
        topic: claim.topic || claim.statement,
      });

      await recordAudit({
        projectId: project._id,
        actor,
        action: 'claim.question_answered',
        targetType: 'claim',
        targetId: claim._id,
        targetLabel: truncate(claim.statement, 120),
        meta: {
          clarificationId: String(clarification._id),
          answer: truncate(safeAnswer, 200),
        },
        req,
        critical: true,
      });
    } else if (clarification.kind === 'missing_owner') {
      const members = await loadMembers(project);
      const owner = resolveOwner(safeAnswer, members, clarification.askedOf);
      if (!owner) {
        throw badRequest('Choose one of the project members listed for this question', {
          options: ownerOptions(project, members, clarification.askedOf),
        });
      }

      created = await createConfirmation({
        project,
        clarification,
        actor,
        answer: safeAnswer,
        type: 'responsibility',
        statement: `${owner.name} owns ${claim.statement}`,
        context: claim.statement,
        topic: claim.topic || claim.statement,
        ownerName: owner.name,
        ownerUserId: owner.id,
      });

      claim.ownerName = owner.name;
      claim.ownerUser = owner.id;
      await claim.save();

      await recordAudit({
        projectId: project._id,
        actor,
        action: 'claim.owner_assigned',
        targetType: 'claim',
        targetId: claim._id,
        targetLabel: claim.statement.slice(0, 120),
        meta: {
          ownerName: owner.name,
          via: 'clarification',
          clarificationId: String(clarification._id),
        },
        req,
        critical: true,
      });
    } else if (clarification.kind === 'conflict') {
      created = await createConfirmation({
        project,
        clarification,
        actor,
        answer: safeAnswer,
        type: 'decision',
        statement: safeAnswer,
        context: claim.statement,
        topic: claim.topic || claim.statement,
      });

      await recordAudit({
        projectId: project._id,
        actor,
        action: 'claim.conflict_answer_received',
        targetType: 'claim',
        targetId: claim._id,
        targetLabel: `Conflict answer: ${truncate(claim.topic || claim.statement, 100)}`,
        meta: { clarificationId: String(clarification._id), answer: truncate(safeAnswer, 200) },
        req,
        critical: true,
      });
    } else {
      created = await createConfirmation({
        project,
        clarification,
        actor,
        answer: safeAnswer,
        type: 'decision',
        // Answer first. The question lives in context so it cannot crowd the
        // answer out of the statement limit.
        statement: safeAnswer,
        context: claim.statement,
        topic: claim.topic || claim.statement,
      });

      claim.status = 'resolved';
      claim.resolution = {
        note: safeAnswer,
        by: actor._id,
        byName: actor.name,
        at: new Date(),
      };
      claim.flags = [...new Set([...(claim.flags || []), 'answered_by_clarification'])];
      await claim.save();

      await recordAudit({
        projectId: project._id,
        actor,
        action: 'claim.resolved',
        targetType: 'claim',
        targetId: claim._id,
        targetLabel: claim.statement.slice(0, 120),
        meta: {
          status: 'resolved',
          via: 'clarification',
          clarificationId: String(clarification._id),
        },
        req,
        critical: true,
      });
    }

    clarification.status = 'answered';
    clarification.answer = redactText(safeAnswer).text;
    clarification.answeredAt = new Date();
    clarification.answeredBy = actor._id;
    clarification.answeredByName = actor.name;
    clarification.resultClaim = created.resultClaim._id;
    await clarification.save();
  } catch (error) {
    // Leave no confirmation, no claim mutation and no stuck "answering" row
    // behind, so a retry starts from a clean open question.
    if (created) await deleteConfirmation(created);
    if (claim && previousClaim) {
      await restoreClaimState(claim._id, previousClaim).catch(() => {});
    }
    await releaseClarification(clarification._id);
    throw error;
  }

  await recordAudit({
    projectId: project._id,
    actor,
    action: 'clarification.answered',
    targetType: 'clarification',
    targetId: clarification._id,
    targetLabel: truncate(clarification.prompt, 120),
    meta: {
      kind: clarification.kind,
      claimId: String(claim._id),
      resultClaimId: String(created.resultClaim._id),
    },
    req,
    critical: true,
  });

  await notify({
    project,
    recipients: incomingQuestion
      ? [clarification.askedBy, ...leadIds(project), ...recipientAnswerers(clarification)]
      : [clarification.askedBy, ...leadIds(project)],
    type: 'clarification.answered',
    entityType: 'clarification',
    entityId: clarification._id,
    actor,
  });

  // A confirmed answer can change a claim's status and add a new person-
  // confirmed item, which makes released handovers older than the record.
  try {
    const { refreshOutdatedHandovers } = await import('./handover/workflow.js');
    await refreshOutdatedHandovers({ projectId: project._id, req });
  } catch {
    // Freshness refresh must never fail the answer itself.
  }

  return {
    clarification: serializeClarification(clarification),
    resultClaimId: String(created.resultClaim._id),
    sourceId: String(created.source._id),
  };
}

export async function declineClarification({ clarificationId, actor, note, req }) {
  const existing = await loadClarificationForAction(clarificationId);
  const incomingQuestion = existing.kind === 'recipient_question';
  let project;

  if (incomingQuestion) {
    project = await loadProjectForClarification(existing);
    if (!canActOnIncomingQuestion({ project, clarification: existing, actor })) {
      throw forbidden('Only a project lead or the departing member can decline this question');
    }
  } else {
    if (String(existing.askedOf) !== String(actor._id)) {
      throw forbidden('Only the person this question was addressed to can decline it');
    }
    project = await loadProjectForClarification(existing);
  }
  if (!canContribute(project, actor)) {
    throw forbidden('Only current contributors can decline this question');
  }
  if (existing.status !== 'open') {
    throw conflict(`This question is already ${existing.status}`);
  }

  const safeNote = redactText(String(note || '').trim().slice(0, 600)).text;
  // Atomic with the answer path: exactly one of "answered" and "declined"
  // can win, even when both are submitted at once.
  const clarification = await Clarification.findOneAndUpdate(
    { _id: existing._id, status: 'open' },
    {
      $set: {
        status: 'declined',
        declinedAt: new Date(),
        declinedBy: actor._id,
        declinedByName: actor.name,
        ...(safeNote ? { declineNote: safeNote } : {}),
      },
    },
    { returnDocument: 'after' },
  );
  if (!clarification) {
    throw conflict('This question has already been answered or declined');
  }

  const claim = clarification.claim
    ? await Claim.findOne({ _id: clarification.claim, project: project._id, retiredAt: null })
    : null;
  if (claim && !incomingQuestion) {
    claim.flags = [...new Set([...(claim.flags || []), 'clarification_declined'])];
    await claim.save();
  }

  await recordAudit({
    projectId: project._id,
    actor,
    action: 'clarification.declined',
    targetType: 'clarification',
    targetId: clarification._id,
    targetLabel: truncate(clarification.prompt, 120),
    meta: {
      kind: clarification.kind,
      claimId: clarification.claim ? String(clarification.claim) : null,
      note: safeNote || null,
    },
    req,
    critical: true,
  });

  await notify({
    project,
    recipients: incomingQuestion
      ? [clarification.askedBy, ...leadIds(project), ...recipientAnswerers(clarification)]
      : [clarification.askedBy, ...leadIds(project)],
    type: 'clarification.declined',
    entityType: 'clarification',
    entityId: clarification._id,
    actor,
  });

  return { clarification: serializeClarification(clarification) };
}

/**
 * Called when a member is removed. Questions still waiting for them would
 * otherwise stay open forever, so they are closed and the asker is told.
 */
export async function closeOpenClarificationsForMember({ project, userId, actor, req }) {
  const open = await Clarification.find({
    project: project._id,
    status: 'open',
    $or: [{ askedOf: userId }, { answerers: userId }],
  });
  if (open.length === 0) return 0;

  const membersById = new Map(
    (await loadMembers(project)).map((member) => [String(member.id), member]),
  );
  let closed = 0;
  for (const record of open) {
    if (record.kind === 'recipient_question') {
      const remaining = [
        ...new Set(
          [record.askedOf ? String(record.askedOf) : null, ...(record.answerers || []).map(String)].filter(
            Boolean,
          ),
        ),
      ].filter((id) => id !== String(userId) && canContribute(project, id));
      if (remaining.length > 0) {
        const currentAskedOf = record.askedOf ? String(record.askedOf) : null;
        const primaryId = remaining.includes(currentAskedOf) ? currentAskedOf : remaining[0];
        const primaryMember = membersById.get(primaryId);
        await Clarification.updateOne(
          { _id: record._id, status: 'open' },
          {
            $set: {
              answerers: remaining,
              askedOf: primaryId,
              askedOfName: primaryMember?.name || record.askedOfName || null,
            },
          },
        );
        continue;
      }
    } else if (String(record.askedOf) !== String(userId)) {
      continue;
    }

    const result = await Clarification.updateOne(
      { _id: record._id, status: 'open' },
      { $set: { status: 'closed' } },
    );
    if (result.modifiedCount === 0) continue;
    closed += 1;

    await recordAudit({
      projectId: project._id,
      actor,
      action: 'clarification.closed',
      targetType: 'clarification',
      targetId: record._id,
      targetLabel: truncate(record.prompt, 120),
      meta: {
        kind: record.kind,
        claimId: record.claim ? String(record.claim) : null,
        reason: 'member_removed',
      },
      req,
      critical: true,
    });

    if (record.askedBy) {
      await notify({
        project,
        recipients: [record.askedBy],
        type: 'clarification.closed',
        entityType: 'clarification',
        entityId: record._id,
        actor,
      });
    }
  }
  return closed;
}

export async function listMyClarifications({ user, status }) {
  await recoverStaleAnswers();
  const projects = await Project.find({ 'members.user': user._id }).lean();
  const projectIds = projects.map((project) => project._id);
  const projectById = new Map(projects.map((project) => [String(project._id), project]));

  const query = {
    project: { $in: projectIds },
    $or: [{ askedOf: user._id }, { askedBy: user._id }, { answerers: user._id }],
  };
  if (status) query.status = status;

  const records = await Clarification.find(query).sort({ createdAt: -1 }).limit(100).lean();
  const claimIds = records.flatMap((record) => [
    ...(record.claim ? [record.claim] : []),
    ...(record.answerOptionClaimIds || []),
  ]);
  const claims = await Claim.find({ _id: { $in: claimIds } })
    .select('type statement topic status ownerName')
    .lean();
  const claimById = new Map(claims.map((claim) => [String(claim._id), claim]));

  // Access may have changed since the question was asked, so visibility is
  // evaluated now, once per project.
  const visibleByProject = new Map();
  for (const projectId of new Set(records.map((record) => String(record.project)))) {
    const project = projectById.get(projectId);
    if (!project) continue;
    const requested = records
      .filter((record) => String(record.project) === projectId)
      .flatMap((record) => [
        ...(record.claim ? [record.claim] : []),
        ...(record.answerOptionClaimIds || []),
      ]);
    visibleByProject.set(
      projectId,
      await visibleClaimIds({ project, userId: user._id, claimIds: requested }),
    );
  }

  return records.map((record) => {
    const project = projectById.get(String(record.project));
    if (!project) return null;
    const restricted = isRestricted(
      record,
      visibleByProject.get(String(record.project)) || new Set(),
    );
    const claim = !restricted && record.claim ? claimById.get(String(record.claim)) : null;
    return {
      ...serializeClarification(record, { projectName: project.name, restricted }),
      claim: claim
        ? {
            id: String(claim._id),
            type: claim.type,
            statement: claim.statement,
            topic: claim.topic,
            status: claim.status,
            ownerName: claim.ownerName || null,
          }
        : null,
    };
  }).filter(Boolean);
}

export async function listProjectClarifications({ project, viewer }) {
  await recoverStaleAnswers({ projectId: project._id });
  const records = await Clarification.find({ project: project._id })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  if (!viewer) {
    throw forbidden('A viewer is required to read clarifications');
  }
  const visibleIds = await visibleClaimIds({
    project,
    userId: viewer._id,
    claimIds: records.flatMap((record) => [
      ...(record.claim ? [record.claim] : []),
      ...(record.answerOptionClaimIds || []),
    ]),
  });
  return records.map((record) =>
    serializeClarification(record, {
      projectName: project.name,
      restricted: isRestricted(record, visibleIds),
    }),
  );
}
