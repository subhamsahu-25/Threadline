export const SOURCE_AUTHORITY = {
  confirmation: 90,
  github: 70,
  drive: 60,
  upload: 50,
  chat: 40,
};

export function defaultAuthority(kind) {
  return SOURCE_AUTHORITY[kind] ?? 40;
}

export function authorityLabel(value) {
  const score = Number(value) || 0;
  if (score >= 80) return 'primary';
  if (score >= 60) return 'secondary';
  return 'supplementary';
}

const VALIDATION_RANK = {
  exact: 4,
  person_confirmed: 4,
  normalized: 3,
  unchecked: 2,
  failed: 1,
};

export function rankCitations(citations = []) {
  return [...(citations || [])].sort(
    (a, b) =>
      (Number(b.authority) || 0) - (Number(a.authority) || 0) ||
      (VALIDATION_RANK[b.validation] || 0) - (VALIDATION_RANK[a.validation] || 0),
  );
}
