export const CHECKLIST_ITEMS = [
  { id: 'purpose', label: 'Project purpose and scope' },
  { id: 'decisions', label: 'Key decisions captured' },
  { id: 'ownership', label: 'Every open task has an owner' },
  { id: 'tasks', label: 'Remaining work listed' },
  { id: 'risks', label: 'Live risks recorded' },
  { id: 'questions', label: 'Open questions answered' },
  { id: 'dependencies', label: 'External dependencies named' },
  { id: 'milestones', label: 'Milestones and release points' },
  { id: 'stakeholders', label: 'People and stakeholders mapped' },
  { id: 'evidence', label: 'Claims backed by verified evidence' },
  { id: 'access', label: 'Sources and access recorded' },
  { id: 'conflicts', label: 'Conflicting decisions resolved' },
];

const GAP_QUESTIONS = {
  purpose: 'What was this project for, in one sentence?',
  decisions: 'Which decisions are current, and which are superseded?',
  ownership: 'Who owns each open task?',
  tasks: 'What work is still open for the successor?',
  risks: 'Which risks are still live?',
  questions: 'Which open questions still need an answer?',
  dependencies: 'What external services or teams does this depend on?',
  milestones: 'What milestones mark the project as delivered?',
  stakeholders: 'Who are the people the successor must know?',
  evidence: 'Which claims still lack verified evidence?',
  access: 'Who has access to the sources behind this handover?',
  conflicts: 'Which conflicting decisions still need a resolution?',
};

function item(id, status, detail, count = 0) {
  const meta = CHECKLIST_ITEMS.find((entry) => entry.id === id);
  return {
    id,
    label: meta.label,
    status,
    count,
    detail,
    ...(status === 'covered' ? {} : { question: GAP_QUESTIONS[id] }),
  };
}

function grade({ covered, partial, missing }) {
  if (missing === 0 && partial === 0) return 'Complete';
  if (missing === 0) return 'Strong';
  if (missing <= 3) return 'Gaps';
  return 'Missing';
}

export function buildChecklist({ state, claims = [], project = {}, sources = [] }) {
  const counts = state?.counts || {};
  const byType = counts.byType || {};
  const taskTotal = byType.task || 0;
  const ownershipGaps = state?.ownershipGaps?.length || 0;
  const openQuestions = counts.openQuestions || 0;
  const questionTotal = byType.question || 0;
  const owners = new Set(
    (claims || []).map((claim) => claim.ownerName).filter(Boolean),
  );
  const unverified = state?.unverified?.length || 0;
  const totalClaims = claims.length;
  const description = String(project?.description || '');
  const transitioned = Boolean(project?.transition?.outgoingUserId);
  const sourceCount = (sources || []).length;
  const conflicts = state?.conflicts?.length || 0;

  const items = [
    description.length >= 20
      ? item('purpose', 'covered', description.slice(0, 160), 1)
      : description.length > 0
        ? item('purpose', 'partial', description, 1)
        : item('purpose', 'missing', 'No project description recorded', 0),
  ];

  const decisions = counts.activeDecisions || 0;
  items.push(
    decisions >= 3
      ? item('decisions', 'covered', `${decisions} active decisions`, decisions)
      : decisions >= 1
        ? item('decisions', 'partial', `Only ${decisions} active decision(s)`, decisions)
        : item('decisions', 'missing', 'No active decisions captured', 0),
  );

  if (taskTotal === 0) {
    items.push(item('ownership', 'missing', 'No tasks captured', 0));
  } else if (ownershipGaps === 0) {
    items.push(item('ownership', 'covered', `${taskTotal} task(s) all owned`, taskTotal));
  } else if (ownershipGaps <= 2) {
    items.push(
      item('ownership', 'partial', `${ownershipGaps} of ${taskTotal} task(s) unowned`, ownershipGaps),
    );
  } else {
    items.push(
      item('ownership', 'missing', `${ownershipGaps} tasks have no owner`, ownershipGaps),
    );
  }

  const openTasks = counts.openTasks || 0;
  items.push(
    taskTotal >= 3
      ? item('tasks', 'covered', `${openTasks} open of ${taskTotal} task(s)`, openTasks)
      : taskTotal >= 1
        ? item('tasks', 'partial', `Only ${taskTotal} task(s) captured`, taskTotal)
        : item('tasks', 'missing', 'No remaining work listed', 0),
  );

  const risks = byType.risk || 0;
  items.push(
    risks >= 2
      ? item('risks', 'covered', `${risks} risk(s) recorded`, risks)
      : risks === 1
        ? item('risks', 'partial', 'Only one risk recorded', 1)
        : item('risks', 'missing', 'No risks recorded', 0),
  );

  items.push(
    questionTotal > 0 && openQuestions === 0
      ? item('questions', 'covered', 'Every captured question is answered', questionTotal)
      : questionTotal > 0 && openQuestions <= 2
        ? item('questions', 'partial', `${openQuestions} open question(s)`, openQuestions)
        : item('questions', 'missing', `${openQuestions} open, ${questionTotal} captured`, openQuestions),
  );

  const dependencies = (state?.openDependencies?.length || 0) + (byType.dependency || 0) > 0;
  items.push(
    dependencies
      ? item('dependencies', 'covered', 'Dependencies recorded', byType.dependency || 0)
      : item('dependencies', 'missing', 'No external dependencies named', 0),
  );

  const milestones = counts.milestones || 0;
  items.push(
    milestones >= 1
      ? item('milestones', 'covered', `${milestones} milestone(s)`, milestones)
      : item('milestones', 'missing', 'No milestones recorded', 0),
  );

  items.push(
    owners.size >= 3
      ? item('stakeholders', 'covered', `${owners.size} named owners`, owners.size)
      : owners.size >= 1
        ? item('stakeholders', 'partial', `Only ${owners.size} named owner(s)`, owners.size)
        : item('stakeholders', 'missing', 'No named owners on claims', 0),
  );

  items.push(
    totalClaims === 0
      ? item('evidence', 'missing', 'No claims to verify', 0)
      : unverified === 0
        ? item('evidence', 'covered', `${totalClaims} claim(s) all verified`, totalClaims)
        : unverified / totalClaims <= 0.25
          ? item('evidence', 'partial', `${unverified} of ${totalClaims} lack verified evidence`, unverified)
          : item('evidence', 'missing', `${unverified} of ${totalClaims} lack verified evidence`, unverified),
  );

  items.push(
    transitioned && sourceCount > 0
      ? item('access', 'covered', `${sourceCount} source(s) with recorded access`, sourceCount)
      : transitioned || sourceCount > 0
        ? item('access', 'partial', 'Access record is incomplete', sourceCount)
        : item('access', 'missing', 'No sources or departing member recorded', 0),
  );

  items.push(
    conflicts === 0 && totalClaims > 0
      ? item('conflicts', 'covered', 'No conflicting decisions', 0)
      : conflicts === 1
        ? item('conflicts', 'partial', 'One conflicting decision set', conflicts)
        : item(
            'conflicts',
            'missing',
            conflicts === 0 ? 'No decisions recorded to check' : `${conflicts} conflicting decision sets`,
            conflicts,
          ),
  );

  const covered = items.filter((entry) => entry.status === 'covered').length;
  const partial = items.filter((entry) => entry.status === 'partial').length;
  const missing = items.filter((entry) => entry.status === 'missing').length;
  const score = Math.round(((covered + partial * 0.5) / items.length) * 100);

  return {
    items,
    covered,
    partial,
    missing,
    total: items.length,
    score,
    grade: grade({ covered, partial, missing }),
    gaps: items.filter((entry) => entry.status !== 'covered'),
  };
}
