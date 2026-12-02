import { Source } from '../../models/index.js';

export async function loadSourceMap(projectId) {
  const sources = await Source.find({ project: projectId }).lean();
  return new Map(sources.map((source) => [String(source._id), source]));
}
