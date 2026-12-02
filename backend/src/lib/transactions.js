import mongoose from 'mongoose';

// Transaction support is a property of the deployment, not of a request. Ask
// once per open connection so the fallback below never has to re-run work that
// a doomed transaction already executed in memory.
const supportCache = new WeakMap();

async function supportsTransactions() {
  const db = mongoose.connection.db;
  if (!db) return false;
  if (supportCache.has(db)) return supportCache.get(db);
  let supported = false;
  try {
    const hello = await db.admin().command({ hello: 1 });
    supported = Boolean(hello.setName) || hello.msg === 'isdbgrid';
  } catch {
    supported = false;
  }
  supportCache.set(db, supported);
  return supported;
}

/**
 * Runs one logical commit in a transaction when the server supports it
 * (replica set / Atlas). A standalone server applies the same work
 * sequentially, so local development and the demo remain usable.
 */
export async function withOptionalTransaction(work) {
  if (!(await supportsTransactions())) return work(null);

  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/** Attaches a session to a query when one is present. */
export function useSession(query, session) {
  return session ? query.session(session) : query;
}
