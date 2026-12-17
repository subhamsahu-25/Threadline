import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
// Force the ephemeral in-memory MongoDB even when a local .env points at Atlas.
process.env.MONGODB_URI = '';
process.env.DB_NAME = '';
process.env.GEMINI_API_KEY = '';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'threadline-test-secret';
process.env.ALLOW_DEMO_SEED = 'true';
process.env.UPLOAD_DIR =
  process.env.UPLOAD_DIR || path.join(os.tmpdir(), `threadline-test-uploads-${process.pid}`);
process.env.MAIL_PROVIDER = '';
process.env.RESEND_API_KEY = '';
process.env.BREVO_API_KEY = '';
process.env.MAIL_API_BASE = '';
process.env.MAIL_FROM = '';
