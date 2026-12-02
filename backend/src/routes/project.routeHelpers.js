import { AppError } from '../lib/errors.js';

export function zodError(error) {
  return new AppError(
    400,
    'validation_error',
    'The request contains invalid fields',
    error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  );
}

/**
 * Connectors and confidential uploads fail closed: unless the creator names a
 * wider audience, only project leads can read the source.
 */
export function defaultSourceVisibility({ kind, sensitivity, visibility }) {
  if (visibility) return visibility;
  const restricted = kind === 'github' || kind === 'drive' || sensitivity === 'confidential';
  if (!restricted) return { scope: 'project', roles: [], users: [] };
  return { scope: 'roles', roles: ['lead'], users: [] };
}

/**
 * Access follows the mailbox, not the typed address. An account that never
 * confirmed its address cannot receive a project membership, so a person who
 * registered somebody else's email gains nothing.
 */
export function assertEmailVerified(user) {
  if (user.emailVerifiedAt) return;
  throw new AppError(
    409,
    'email_unverified',
    `${user.name} has not confirmed ${user.email} yet. They must open the verification link before they can join a project.`,
    { email: user.email, emailVerified: false },
  );
}
