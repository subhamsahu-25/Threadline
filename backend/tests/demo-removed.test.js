import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, request, startDb, stopDb } from './helpers.js';

describe('retired demo surfaces', () => {
  beforeAll(async () => {
    await startDb();
  });

  afterAll(async () => {
    await stopDb();
  });

  it('no longer serves demo sign-in, seed or status routes', async () => {
    await request(app).post('/api/demo/session').send({ email: 'subham@threadline.demo' }).expect(404);
    await request(app).get('/api/demo/status').expect(404);
    await request(app).post('/api/demo/seed').expect(404);
  });
});
