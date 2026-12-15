const VERIFIED_VALIDATIONS = new Set(['exact', 'normalized', 'person_confirmed']);

export const CORROBORATION_GRADES = ['unsupported', 'single', 'corroborated', 'strong'];

export function gradeCorroboration(citations = []) {
  const sources = new Set();
  let verifiedCount = 0;
  for (const entry of citations || []) {
    if (!VERIFIED_VALIDATIONS.has(entry?.validation)) continue;
    verifiedCount += 1;
    if (entry.sourceId) sources.add(String(entry.sourceId));
  }
  const sourceCount = sources.size;
  const grade =
    sourceCount === 0
      ? 'unsupported'
      : sourceCount === 1
        ? 'single'
        : sourceCount === 2
          ? 'corroborated'
          : 'strong';
  return { grade, sourceCount, verifiedCount };
}
