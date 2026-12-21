import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { resetInMemoryState, CSP_HEADER } from '../src/worker.js';
import { DEMO_REPORT_TEXT } from '../public/demo-report.js';

function makeEnv(overrides = {}) {
  return {
    REPORT_TTL_SECONDS: '2592000',
    MAX_REPORT_BYTES: '524288',
    ASSETS: {
      async fetch() {
        return new Response('<!doctype html><html></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      },
    },
    ...overrides,
  };
}

test('POST /api/reports -> GET /api/reports/:id roundtrip for text and v1 JSON', async () => {
  resetInMemoryState();
  const env = makeEnv();

  // Text report upload
  const postRes = await worker.fetch(
    new Request('https://hotspot.enzoku.com/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'CF-Connecting-IP': '203.0.113.10' },
      body: DEMO_REPORT_TEXT,
    }),
    env
  );
  assert.equal(postRes.status, 201);
  assert.equal(postRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(postRes.headers.get('Content-Security-Policy'), CSP_HEADER);

  const created = await postRes.json();
  assert.match(created.id, /^[A-Za-z0-9_-]{8}$/);
  assert.equal(created.url, `https://hotspot.enzoku.com/${created.id}`);
  assert.equal(created.format, 'text');
  assert.ok(Date.parse(created.expiresAt) > Date.now());

  // Fetch back
  const getRes = await worker.fetch(
    new Request(`https://hotspot.enzoku.com/api/reports/${created.id}`),
    env
  );
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get('Content-Type'), 'application/json; charset=utf-8');
  assert.equal(getRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(getRes.headers.get('Content-Security-Policy'), CSP_HEADER);
  const fetched = await getRes.json();
  assert.equal(fetched.id, created.id);
  assert.equal(fetched.raw, DEMO_REPORT_TEXT);

  // v1 JSON upload
  const v1Body = JSON.stringify({
    schema: 1,
    summary: { seconds: 10, players: 2, targetFrameRate: 60, avgMs: 16.67 },
    probes: [{ owner: 'Test', what: 'Handler', msPerSec: 1.2, avgUs: 120, maxMs: 2.1, calls: 10, kbPerSec: 0 }],
  });
  const jsonPost = await worker.fetch(
    new Request('https://hotspot.enzoku.com/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' },
      body: v1Body,
    }),
    env
  );
  assert.equal(jsonPost.status, 201);
  const jsonCreated = await jsonPost.json();
  assert.equal(jsonCreated.format, 'json');
});

test('rejects oversized reports (413), invalid payloads (400), and unknown IDs (404)', async () => {
  resetInMemoryState();
  const env = makeEnv({ MAX_REPORT_BYTES: '1024' });

  const tooBig = await worker.fetch(
    new Request('https://hotspot.enzoku.com/api/reports', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.11' },
      body: 'x'.repeat(2048),
    }),
    env
  );
  assert.equal(tooBig.status, 413);

  const invalid = await worker.fetch(
    new Request('https://hotspot.enzoku.com/api/reports', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.11' },
      body: 'not a hotspot report at all',
    }),
    env
  );
  assert.equal(invalid.status, 400);

  const missing = await worker.fetch(
    new Request('https://hotspot.enzoku.com/api/reports/NotFound9'),
    env
  );
  assert.equal(missing.status, 404);

  const badId = await worker.fetch(
    new Request('https://hotspot.enzoku.com/api/reports/bad!id'),
    env
  );
  assert.equal(badId.status, 400);
});

test('enforces per-IP rate limiting (429 with Retry-After)', async () => {
  resetInMemoryState();
  const env = makeEnv({ RATE_LIMIT_MAX_REQUESTS: '2' });

  for (let i = 0; i < 2; i++) {
    const ok = await worker.fetch(
      new Request('https://hotspot.enzoku.com/api/reports', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.7' },
        body: DEMO_REPORT_TEXT,
      }),
      env
    );
    assert.equal(ok.status, 201);
  }

  const limited = await worker.fetch(
    new Request('https://hotspot.enzoku.com/api/reports', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.7' },
      body: DEMO_REPORT_TEXT,
    }),
    env
  );
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('Retry-After')) >= 1);
});

test('uses KV binding with expirationTtl when env.REPORTS is configured and adds CSP on static assets', async () => {
  resetInMemoryState();
  const kvMap = new Map();
  let lastTtl = null;
  const env = makeEnv({
    REPORT_TTL_SECONDS: '604800',
    REPORTS: {
      async put(key, val, opts) {
        kvMap.set(key, val);
        lastTtl = opts?.expirationTtl;
      },
      async get(key) {
        return kvMap.get(key) ?? null;
      },
    },
  });

  const postRes = await worker.fetch(
    new Request('https://hotspot.enzoku.com/api/reports', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.8' },
      body: DEMO_REPORT_TEXT,
    }),
    env
  );
  assert.equal(postRes.status, 201);
  assert.equal(lastTtl, 604800);
  const { id } = await postRes.json();

  const getRes = await worker.fetch(
    new Request(`https://hotspot.enzoku.com/api/reports/${id}`),
    env
  );
  assert.equal(getRes.status, 200);

  const pageRes = await worker.fetch(new Request('https://hotspot.enzoku.com/docs/commands'), env);
  assert.equal(pageRes.status, 200);
  assert.equal(pageRes.headers.get('Content-Security-Policy'), CSP_HEADER);
  assert.equal(pageRes.headers.get('X-Frame-Options'), 'DENY');
});
