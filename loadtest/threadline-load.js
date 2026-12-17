// Threadline k6 load test
//
// Modes:
//   MODE=load       (default) ramps virtual users against /api/health and,
//                   if TOKEN + READ_PATH are set, an authenticated read endpoint
//   MODE=ratelimit  sends 400 requests in 1 minute from one IP to prove the
//                   300 req/min/IP limiter returns 429s
//
// Examples:
//   k6 run -e PEAK_VUS=50 threadline-load.js
//   k6 run -e PEAK_VUS=100 -e TOKEN=<jwt> -e READ_PATH=/api/<read-endpoint> threadline-load.js
//   k6 run -e MODE=ratelimit threadline-load.js
//   k6 run --summary-export=summary.json -e PEAK_VUS=100 threadline-load.js
//
// IMPORTANT: the API limits each IP to 300 req/min. A load run from one machine
// will mostly return 429 unless you raise that limit in the backend for the
// test run only (never in production). The status_429 counter below shows how
// many responses were rate-limited so you can tell the difference.

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Counter, Trend } from 'k6/metrics';

const BASE = (__ENV.BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
const MODE = __ENV.MODE || 'load';
const PEAK = Number(__ENV.PEAK_VUS || 100);
const TOKEN = __ENV.TOKEN || '';
const READ_PATH = __ENV.READ_PATH || '';
const RL_PATH = __ENV.RL_PATH || READ_PATH || '/api/health';

const success = new Rate('success_rate');
const status429 = new Counter('status_429');
const status5xx = new Counter('status_5xx');
const readLatency = new Trend('authed_read_latency', true);

function authHeaders() {
  return TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {};
}

function track(res) {
  success.add(res.status >= 200 && res.status < 400);
  if (res.status === 429) status429.add(1);
  if (res.status >= 500) status5xx.add(1);
}

function stages(target) {
  return [
    { duration: '30s', target },
    { duration: '60s', target },
    { duration: '15s', target: 0 },
  ];
}

const scenarios = {};

if (MODE === 'ratelimit') {
  scenarios.ratelimit_probe = {
    executor: 'constant-arrival-rate',
    exec: 'rateLimitProbe',
    rate: 400,
    timeUnit: '1m',
    duration: '1m',
    preAllocatedVUs: 10,
    maxVUs: 20,
  };
} else {
  scenarios.health = {
    executor: 'ramping-vus',
    exec: 'health',
    stages: stages(Math.max(5, Math.floor(PEAK / 5))),
  };
  if (TOKEN && READ_PATH) {
    scenarios.authed_read = {
      executor: 'ramping-vus',
      exec: 'authedRead',
      stages: stages(PEAK),
    };
  }
}

export const options = {
  scenarios,
  thresholds:
    MODE === 'ratelimit'
      ? { status_429: ['count>0'] }
      : {
          success_rate: ['rate>0.95'],
          http_req_duration: ['p(95)<1000'],
          status_5xx: ['count==0'],
        },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  // Warm the target first (Render free tier sleeps after 15 min idle, ~60s cold start)
  const res = http.get(`${BASE}/api/health`, { timeout: '90s' });
  if (res.status !== 200) {
    throw new Error(`Health check failed before test: status ${res.status}`);
  }
}

export function health() {
  const res = http.get(`${BASE}/api/health`, { tags: { name: 'health' } });
  check(res, { 'health 200': (r) => r.status === 200 });
  track(res);
  sleep(1);
}

export function authedRead() {
  const res = http.get(`${BASE}${READ_PATH}`, {
    headers: authHeaders(),
    tags: { name: 'authed_read' },
  });
  readLatency.add(res.timings.duration);
  check(res, { 'read 200': (r) => r.status === 200 });
  track(res);
  sleep(Number(__ENV.SLEEP || 1));
}

export function rateLimitProbe() {
  const res = http.get(`${BASE}${RL_PATH}`, {
    headers: authHeaders(),
    tags: { name: 'ratelimit_probe' },
  });
  track(res);
}
