import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { env } from '../src/config/env.js';
import { Session, User } from '../src/models/index.js';
import { clearSessionCache } from '../src/lib/sessionCache.js';
import { signEmailVerificationToken } from '../src/services/verification.js';
import { app, auth, request, startDb, stopDb } from './helpers.js';

const PASSWORD = 'Threadline#2026';

async function registerVerified(email, name = 'Refresh Tester') {
  await request(app)
    .post('/api/auth/register')
    .send({ email, name, password: PASSWORD })
    .expect(201);
  const user = await User.findOne({ email });
  await request(app)
    .post('/api/auth/verify-email')
    .send({ token: signEmailVerificationToken(user) })
    .expect(200);
  return user;
}

async function login(email) {
  const response = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  expect(response.status).toBe(200);
  return response.body;
}

function refresh(refreshToken) {
  return request(app).post('/api/auth/refresh').send({ refreshToken });
}

describe('access and refresh token sessions', () => {
  beforeAll(async () => {
    await startDb();
  });

  afterAll(async () => {
    await stopDb();
  });

  beforeEach(() => {
    clearSessionCache();
  });

  it('issues a short-lived access JWT and an opaque refresh token', async () => {
    const email = `pair-${Date.now()}@example.test`;
    await registerVerified(email);
    const body = await login(email);

    expect(body.token).toBeUndefined();
    expect(body.accessToken).toBeTruthy();
    expect(body.refreshToken).toBeTruthy();
    expect(body.tokenType).toBe('Bearer');
    expect(body.expiresIn).toBeGreaterThan(0);
    expect(body.expiresIn).toBeLessThanOrEqual(15 * 60);
    expect(body.user.email).toBe(email);

    const decoded = jwt.verify(body.accessToken, env.jwtSecret, { algorithms: ['HS256'] });
    expect(decoded.typ).toBe('access');
    expect(decoded.jti).toBeTruthy();
    expect(decoded.exp - decoded.iat).toBeLessThanOrEqual(15 * 60);

    const me = await request(app).get('/api/auth/me').set(auth(body.accessToken)).expect(200);
    expect(me.body.user.email).toBe(email);

    await request(app).get('/api/auth/me').set(auth(body.refreshToken)).expect(401);

    const [jti, secret] = body.refreshToken.split('.');
    expect(jti).toBe(decoded.jti);
    const stored = await Session.findOne({ jti }).select('+refreshTokenHash').lean();
    expect(stored.refreshTokenHash).toBeTruthy();
    expect(stored.refreshTokenHash).not.toContain(secret);
    expect(stored.refreshTokenHash).toBe(
      createHash('sha256').update(secret).digest('hex'),
    );
  });

  it('rotates the refresh token and rejects a replayed token by revoking the session', async () => {
    const email = `rotate-${Date.now()}@example.test`;
    await registerVerified(email);
    const first = await login(email);

    const rotated = await refresh(first.refreshToken).expect(200);
    expect(rotated.body.accessToken).toBeTruthy();
    expect(rotated.body.refreshToken).toBeTruthy();
    expect(rotated.body.refreshToken).not.toBe(first.refreshToken);
    expect(rotated.body.accessToken).not.toBe(first.accessToken);
    await request(app).get('/api/auth/me').set(auth(rotated.body.accessToken)).expect(200);

    const replay = await refresh(first.refreshToken).expect(401);
    expect(replay.body.error.message).toMatch(/session/i);

    await refresh(rotated.body.refreshToken).expect(401);
    await request(app).get('/api/auth/me').set(auth(rotated.body.accessToken)).expect(401);
  });

  it('rejects an expired refresh session and malformed refresh requests', async () => {
    const email = `expired-${Date.now()}@example.test`;
    await registerVerified(email);
    const body = await login(email);

    await request(app).post('/api/auth/refresh').send({}).expect(400);
    await refresh('not-a-token').expect(400);
    await refresh(`${randomUUID()}.${'x'.repeat(64)}`).expect(401);

    const jti = body.refreshToken.split('.')[0];
    await Session.updateOne(
      { jti },
      { $set: { expiresAt: new Date(Date.now() - 1_000) } },
    );
    await refresh(body.refreshToken).expect(401);
  });

  it('revokes refresh tokens on sign out, device revoke and sign out everywhere', async () => {
    const email = `logout-${Date.now()}@example.test`;
    await registerVerified(email);
    const first = await login(email);
    const second = await login(email);

    await request(app).post('/api/auth/logout').set(auth(first.accessToken)).expect(200);
    await refresh(first.refreshToken).expect(401);
    await refresh(second.refreshToken).expect(200);

    const sessions = await request(app)
      .get('/api/auth/sessions')
      .set(auth(second.accessToken))
      .expect(200);
    expect(sessions.body.sessions).toHaveLength(1);

    const third = await login(email);
    await request(app).post('/api/auth/logout-all').set(auth(third.accessToken)).expect(200);
    await refresh(third.refreshToken).expect(401);
    await refresh(second.refreshToken).expect(401);
  });

  it('refuses tokens for accounts that predate the refresh flow or are demo accounts', async () => {
    const email = `legacy-${Date.now()}@example.test`;
    const user = await registerVerified(email);
    const body = await login(email);
    await user.updateOne({ $set: { isDemo: true } });

    await refresh(body.refreshToken).expect(401);
    await request(app)
      .post('/api/auth/login')
      .send({ email, password: PASSWORD })
      .expect(401);
  });
});
