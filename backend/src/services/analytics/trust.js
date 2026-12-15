export function sourceAccessLabel(source) {
  const scope = source?.visibility?.scope ?? 'project';
  if (scope === 'users') return 'restricted';
  if (scope === 'roles') return 'team';
  return 'public';
}

export function summarizeQuotes(evidence = []) {
  const counts = {
    exact: 0,
    normalized: 0,
    person_confirmed: 0,
    failed: 0,
    unchecked: 0,
  };
  for (const entry of evidence || []) {
    const key = counts[entry.validation] !== undefined ? entry.validation : 'unchecked';
    counts[key] += 1;
  }
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const verified = counts.exact + counts.normalized + counts.person_confirmed;
  return {
    ...counts,
    total,
    verified,
    passRate: total === 0 ? 100 : Math.round((verified / total) * 100),
  };
}

export function summarizeSources(sources = []) {
  const summary = { total: 0, public: 0, team: 0, restricted: 0 };
  for (const source of sources || []) {
    summary.total += 1;
    summary[sourceAccessLabel(source)] += 1;
  }
  return summary;
}

export function buildTrust({ quotes, sources, redactions, byRole, checks = 0, now = new Date() }) {
  const restrictedRoles = (byRole || []).filter((entry) => entry.restrictedSources > 0).length;
  return {
    quotes,
    sources,
    redactions: redactions || { count: 0, kinds: {} },
    byRole: byRole || [],
    canaries: { checks, restrictedRoles },
    generatedAt: now,
  };
}
