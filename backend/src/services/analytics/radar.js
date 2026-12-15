const SECRET_RE = /(api[\s_-]?key|password|passwd|secret|token|credential|private key)/i;

function severityGrade(score) {
  if (score >= 80) return 'Critical';
  if (score >= 60) return 'High';
  if (score >= 35) return 'Moderate';
  return 'Low';
}

function busFactorOf(authors) {
  const total = authors.reduce((sum, author) => sum + author.count, 0);
  if (total < 5 || authors.length === 0) return null;
  let cumulative = 0;
  for (let index = 0; index < authors.length; index += 1) {
    cumulative += authors[index].count;
    if (cumulative / total >= 0.8) return index + 1;
  }
  return authors.length;
}

export function buildRadar({ claims = [], authors = [], now = new Date() } = {}) {
  const normalizedAuthors = [...authors]
    .filter((author) => author?.name)
    .sort((a, b) => b.count - a.count)
    .map((author) => ({ name: author.name, count: author.count }));
  const totalCommits = normalizedAuthors.reduce((sum, author) => sum + author.count, 0);
  const busFactor = busFactorOf(normalizedAuthors);
  const items = [];

  if (busFactor === 1) {
    const top = normalizedAuthors[0];
    const share = totalCommits > 0 ? Math.round((top.count / totalCommits) * 100) : 0;
    items.push({
      id: 'bus_factor',
      kind: 'bus_factor',
      score: 70,
      title: 'Bus factor is 1',
      detail: `${top.name} authored ${share}% of the ${totalCommits} ingested commits`,
      claimIds: [],
      ownerName: top.name,
      question: `Who else can review and change the code ${top.name} works on?`,
    });
  }

  const areas = new Map();
  for (const claim of claims || []) {
    if (!claim.topicKey || claim.status === 'superseded') continue;
    if (!areas.has(claim.topicKey)) {
      areas.set(claim.topicKey, { topic: claim.topic || claim.topicKey, claims: [] });
    }
    areas.get(claim.topicKey).claims.push(claim);
  }
  for (const area of areas.values()) {
    const owners = new Set(area.claims.map((claim) => claim.ownerName).filter(Boolean));
    if (area.claims.length < 2 || owners.size !== 1) continue;
    const owner = [...owners][0];
    items.push({
      id: `single_owner:${area.claims[0].topicKey || area.topic}`,
      kind: 'single_owner',
      score: Math.min(90, 50 + area.claims.length * 10),
      title: `Only ${owner} owns "${area.topic}"`,
      detail: `${area.claims.length} claims on this topic name one owner`,
      claimIds: area.claims.map((claim) => String(claim._id)),
      ownerName: owner,
      question: `Who else can take over "${area.topic}" if ${owner} is unavailable?`,
    });
  }

  for (const claim of claims || []) {
    const sensitive =
      claim.sensitivity === 'confidential' ||
      (claim.flags || []).includes('secret') ||
      SECRET_RE.test(String(claim.statement || ''));
    if (!sensitive || claim.ownerName) continue;
    items.push({
      id: `unowned_secret:${claim._id}`,
      kind: 'unowned_secret',
      score: 85,
      title: 'Secret-related item has no owner',
      detail: String(claim.statement || '').slice(0, 160),
      claimIds: [String(claim._id)],
      ownerName: null,
      question: `Who owns "${String(claim.statement || '').slice(0, 80)}" and rotates it?`,
    });
  }

  items.sort((a, b) => b.score - a.score);
  const score = items[0]?.score || 0;
  return {
    score,
    grade: severityGrade(score),
    busFactor,
    authors: normalizedAuthors.map((author) => ({
      ...author,
      share: totalCommits > 0 ? Math.round((author.count / totalCommits) * 100) : 0,
    })),
    items,
    generatedAt: now,
  };
}
