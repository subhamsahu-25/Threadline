import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { forgetSessionCache, forgetUserSessionCache } from '../lib/sessionCache.js';
import { unauthorized } from '../lib/errors.js';
import { Session, User } from '../models/index.js';

export async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

export function signToken(user, { jti } = {}) {
  const payload = {
    sub: String(user._id),
    email: user.email,
    tv: user.tokenVersion || 0,
    typ: 'access',
  };
  if (jti) payload.jti = jti;
  payload.aid = randomUUID();
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.accessTokenTtl,
    algorithm: 'HS256',
  });
}

function hashRefreshSecret(secret) {
  return createHash('sha256').update(String(secret)).digest('hex');
}

function createRefreshToken(jti) {
  const secret = randomBytes(48).toString('base64url');
  return {
    token: `${jti}.${secret}`,
    hash: hashRefreshSecret(secret),
  };
}

function accessExpiresInSeconds(token) {
  const decoded = jwt.decode(token);
  if (!decoded?.exp || !decoded?.iat) return 15 * 60;
  return Math.max(1, decoded.exp - decoded.iat);
}

export async function issueSession(user, req) {
  const jti = randomUUID();
  const accessToken = signToken(user, { jti });
  const refresh = createRefreshToken(jti);
  const expiresAt = new Date(Date.now() + env.refreshTokenTtlDays * 86_400_000);

  await Session.create({
    jti,
    user: user._id,
    userAgent: String(req?.get?.('user-agent') || '').slice(0, 300),
    ip: String(req?.ip || '').slice(0, 100),
    lastSeenAt: new Date(),
    refreshTokenHash: refresh.hash,
    expiresAt,
  });

  return {
    accessToken,
    refreshToken: refresh.token,
    tokenType: 'Bearer',
    expiresIn: accessExpiresInSeconds(accessToken),
  };
}

export async function rotateRefreshToken(rawToken) {
  const token = typeof rawToken === 'string' ? rawToken : '';
  const separator = token.indexOf('.');
  if (separator <= 0 || separator === token.length - 1) {
    throw unauthorized('This refresh token is invalid. Sign in again.');
  }
  const jti = token.slice(0, separator);
  const secret = token.slice(separator + 1);

  const session = await Session.findOne({ jti }).select('+refreshTokenHash');
  if (
    !session ||
    session.revokedAt ||
    !session.refreshTokenHash ||
    new Date(session.expiresAt).getTime() <= Date.now()
  ) {
    throw unauthorized('Your session has ended. Sign in again.');
  }

  const expected = Buffer.from(session.refreshTokenHash, 'hex');
  const provided = Buffer.from(hashRefreshSecret(secret), 'hex');
  const matches =
    expected.length === provided.length && timingSafeEqual(expected, provided);

  if (!matches) {
    await Session.updateOne(
      { _id: session._id, revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );
    forgetSessionCache(jti);
    throw unauthorized('Your session was revoked. Sign in again.');
  }

  const user = await User.findById(session.user);
  if (!user || user.isDemo) {
    throw unauthorized('This account can no longer sign in.');
  }

  const next = createRefreshToken(jti);
  const rotated = await Session.findOneAndUpdate(
    {
      _id: session._id,
      revokedAt: null,
      refreshTokenHash: session.refreshTokenHash,
      expiresAt: { $gt: new Date() },
    },
    { $set: { refreshTokenHash: next.hash, lastSeenAt: new Date() } },
    { returnDocument: 'after' },
  );

  if (!rotated) {
    await Session.updateOne(
      { _id: session._id, revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );
    forgetSessionCache(jti);
    throw unauthorized('Your session was revoked. Sign in again.');
  }

  const accessToken = signToken(user, { jti });
  return {
    accessToken,
    refreshToken: next.token,
    tokenType: 'Bearer',
    expiresIn: accessExpiresInSeconds(accessToken),
  };
}

export async function revokeSession(userId, jti) {
  if (!jti) return;
  await Session.updateOne(
    { user: userId, jti, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
  forgetSessionCache(jti);
}

export async function revokeAllSessions(userId) {
  await Session.updateMany(
    { user: userId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
  forgetUserSessionCache(userId);
}

export function publicUser(user) {
  const data = user.toJSON ? user.toJSON() : { ...user };
  delete data.passwordHash;
  if (!data.id && data._id) data.id = String(data._id);
  delete data._id;
  return data;
}
