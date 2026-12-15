function timeOf(claim) {
  if (claim.hasSourceDate === false || !claim.occurredAt) return Number.MAX_SAFE_INTEGER;
  return new Date(claim.occurredAt).getTime();
}

export function buildEvolution(claims = []) {
  const groups = new Map();
  for (const claim of claims || []) {
    const key = claim.topicKey || (claim.topic ? String(claim.topic).toLowerCase() : '');
    if (!key) continue;
    if (!groups.has(key)) {
      groups.set(key, { topicKey: key, topic: claim.topic || '', claims: [] });
    }
    groups.get(key).claims.push(claim);
  }

  const topics = [];
  for (const group of groups.values()) {
    if (group.claims.length < 2) continue;
    const ordered = [...group.claims].sort((a, b) => timeOf(a) - timeOf(b));
    const versions = ordered.map((claim, index) => ({
      claimId: String(claim._id),
      statement: claim.statement,
      status: claim.status,
      occurredAt: claim.occurredAt || null,
      sourceId: claim.source ? String(claim.source) : null,
      change:
        index === 0
          ? 'introduced'
          : index === ordered.length - 1 && claim.status === 'superseded'
            ? 'superseded'
            : 'revised',
    }));
    topics.push({
      topicKey: group.topicKey,
      topic: group.topic,
      versions,
      versionCount: versions.length,
      latestClaimId: versions[versions.length - 1].claimId,
      supersededCount: versions.filter((version) => version.status === 'superseded').length,
    });
  }

  topics.sort(
    (a, b) => b.versionCount - a.versionCount || a.topic.localeCompare(b.topic),
  );
  return {
    topics,
    totalVersions: topics.reduce((sum, topic) => sum + topic.versionCount, 0),
  };
}
