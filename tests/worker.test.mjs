import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker, { resetInMemoryState, CSP_HEADER } from '../src/worker.js';
import { DEMO_REPORT_TEXT } from '../public/demo-report.js';

const INDEX_HTML = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf-8');

function makeEnv(overrides = {}) {
  return {
    REPORT_TTL_SECONDS: '2592000',
    MAX_REPORT_BYTES: '524288',
    ASSETS: {
      async fetch() {
        return new Response(INDEX_HTML, {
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
      async delete(key) {
        kvMap.delete(key);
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
  const { id, deleteToken } = await postRes.json();

  const getRes = await worker.fetch(
    new Request(`https://hotspot.enzoku.com/api/reports/${id}`),
    env
  );
  assert.equal(getRes.status, 200);

  const gone = await worker.fetch(
    new Request(`https://hotspot.enzoku.com/api/reports/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${deleteToken}` } }),
    env
  );
  assert.equal(gone.status, 200);
  assert.equal(kvMap.size, 0);

  const pageRes = await worker.fetch(new Request('https://hotspot.enzoku.com/docs/commands'), env);
  assert.equal(pageRes.status, 200);
  assert.equal(pageRes.headers.get('Content-Security-Policy'), CSP_HEADER);
  assert.equal(pageRes.headers.get('X-Frame-Options'), 'DENY');
});

async function uploadReport(env, body, ip = '203.0.113.50') {
  const res = await worker.fetch(
    new Request('https://hotspot.enzoku.com/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'CF-Connecting-IP': ip },
      body,
    }),
    env
  );
  assert.equal(res.status, 201);
  return res.json();
}

test('GET /<id> injects dynamic OG/Twitter/theme-color metadata for smooth, stuttering, and lagging reports', async () => {
  resetInMemoryState();
  const env = makeEnv();

  const smoothText = `Hotspot report, 2026-12-21 15:00:00
Game 15.0.0, LabAPI 2.0.0

Running smoothly.

Measuring for 5 min 0 s. 18 players.
Tick rate 60.0 of 60 (3600 frames in the last minute)
Frame time avg 16.67 ms, p95 17.10 ms, p99 18.20 ms, worst ever 22 ms
Spikes over the threshold: 0

Main thread time per second, by plugin:
     4.20 ms/s  SupplyDrop
     1.50 ms/s  SCP:SL
`;

  const laggingText = `Hotspot report, 2026-12-21 15:05:00
Game 15.0.0, LabAPI 2.0.0

Lagging: the server makes 48.2 of 60 ticks a second.

Measuring for 2 min 0 s. 32 players.
Tick rate 48.2 of 60 (2892 frames in the last minute)
Frame time avg 20.75 ms, p95 25.00 ms, p99 42.00 ms, worst ever 210 ms
Spikes over the threshold: 2

Main thread time per second, by plugin:
    42.30 ms/s  GuardPatrol
     6.20 ms/s  SupplyDrop

Spikes, newest first:
15:04:55  210 ms, 32 players
    185.0 ms  GuardPatrol  PatrolRoute.Tick
`;

  const cases = [
    {
      name: 'smooth',
      body: smoothText,
      title: 'Running smoothly · 60.0/60 TPS · 18 players',
      desc: 'Worst frame 22 ms · Top: SupplyDrop 4.2 ms/s, SCP:SL 1.5 ms/s',
      color: '#3fb950',
    },
    {
      name: 'stuttering',
      body: DEMO_REPORT_TEXT,
      title: 'Stuttering · 58.9/60 TPS · 24 players',
      desc: 'Worst spike 144 ms (garbage collection ran) · Top: HotspotLab 38.9 ms/s, SCP:SL 3.3 ms/s, Hotspot 0.0 ms/s',
      color: '#ffb347',
    },
    {
      name: 'lagging',
      body: laggingText,
      title: 'Lagging · 48.2/60 TPS · 32 players',
      desc: 'Worst spike 210 ms (GuardPatrol) · Top: GuardPatrol 42.3 ms/s, SupplyDrop 6.2 ms/s',
      color: '#ff5a4e',
    },
  ];

  for (const c of cases) {
    const { id } = await uploadReport(env, c.body);
    const res = await worker.fetch(new Request(`https://hotspot.enzoku.com/${id}`), env);
    assert.equal(res.status, 200, c.name);
    assert.equal(res.headers.get('Cache-Control'), 'no-store', c.name);
    assert.equal(res.headers.get('Content-Security-Policy'), CSP_HEADER, c.name);
    assert.equal(res.headers.get('X-Frame-Options'), 'DENY', c.name);
    const html = await res.text();
    assert.ok(html.includes(`<title>${c.title}</title>`), `${c.name}: title mismatch in ${html}`);
    assert.ok(html.includes(`<meta property="og:title" content="${c.title}">`), `${c.name}: og:title`);
    assert.ok(html.includes(`<meta name="twitter:title" content="${c.title}">`), `${c.name}: twitter:title`);
    assert.ok(html.includes(`<meta name="description" content="${c.desc}">`), `${c.name}: description`);
    assert.ok(html.includes(`<meta property="og:description" content="${c.desc}">`), `${c.name}: og:description`);
    assert.ok(html.includes(`<meta name="twitter:description" content="${c.desc}">`), `${c.name}: twitter:description`);
    assert.ok(html.includes(`<meta name="theme-color" content="${c.color}">`), `${c.name}: theme-color`);
    assert.ok(html.includes(`<meta property="og:url" content="https://hotspot.enzoku.com/${id}">`), `${c.name}: og:url`);
  }
});

test('GET /<id> strictly HTML-escapes XSS payloads in dynamic meta tags', async () => {
  resetInMemoryState();
  const env = makeEnv();

  const evilOwner = '"><script>alert(\'xss\')$&</script>&';
  const xssReport = `Hotspot report, 2026-12-21 15:10:00
Game 15.0.0, LabAPI 2.0.0

Stuttering: 1 slow frame.

Measuring for 30 s. 5 players.
Tick rate 59.5 of 60 (1800 frames in the last minute)

Main thread time per second, by plugin:
    12.30 ms/s  ${evilOwner}

Spikes, newest first:
15:09:50  120 ms, 5 players
    99.0 ms  ${evilOwner}  Evil.Tick
`;

  const { id } = await uploadReport(env, xssReport, '203.0.113.51');
  const res = await worker.fetch(new Request(`https://hotspot.enzoku.com/${id}`), env);
  assert.equal(res.status, 200);
  const html = await res.text();

  assert.ok(!html.includes('<script>alert'), 'raw script tag must not appear');
  assert.ok(!html.includes('"><script>'), 'attribute breakout must not appear');
  assert.ok(
    html.includes('&quot;&gt;&lt;script&gt;alert(&#39;xss&#39;)$&amp;&lt;/script&gt;&amp;'),
    'payload should be strictly HTML-escaped'
  );
});

test('GET /<unknownId> falls back to standard index.html', async () => {
  resetInMemoryState();
  const env = makeEnv();

  const res = await worker.fetch(new Request('https://hotspot.enzoku.com/Unknown99'), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Security-Policy'), CSP_HEADER);
  const html = await res.text();
  assert.ok(html.includes('<title>Hotspot report viewer for SCP:SL servers</title>'));
  assert.ok(html.includes('<meta property="og:url" content="https://hotspot.enzoku.com/">'));
});

test('only the delete token takes a report down', async () => {
  resetInMemoryState();
  const env = makeEnv();
  const { id, deleteToken, deleteUrl } = await uploadReport(env, DEMO_REPORT_TEXT);
  const { deleteToken: otherToken } = await uploadReport(env, DEMO_REPORT_TEXT);
  assert.equal(deleteUrl, `https://hotspot.enzoku.com/${id}#delete=${deleteToken}`);
  assert.match(deleteToken, /^[A-Za-z0-9]{32}$/);

  const call = (method, token) =>
    worker.fetch(new Request(`https://hotspot.enzoku.com/api/reports/${id}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} }), env);
  const readable = await (await call('GET')).text();
  assert.ok(!readable.includes(deleteToken) && !readable.includes('deleteHash'), 'readers learn nothing about the token');

  assert.equal((await call('DELETE')).status, 401);
  assert.equal((await call('DELETE', otherToken)).status, 403);
  assert.equal((await call('PUT', deleteToken)).status, 405);
  assert.equal((await call('GET')).status, 200);
  assert.equal((await call('DELETE', deleteToken)).status, 200);
  assert.equal((await call('GET')).status, 404);
  assert.equal((await call('DELETE', deleteToken)).status, 404);
});

test('reports stored before delete links cannot be deleted by guessing', async () => {
  const old = JSON.stringify({ id: 'oldreport', raw: DEMO_REPORT_TEXT });
  const env = makeEnv({ REPORTS: { get: async () => old, delete: async () => assert.fail('must not delete') } });
  for (const token of ['undefined', 'null', 'x']) {
    const res = await worker.fetch(
      new Request('https://hotspot.enzoku.com/api/reports/oldreport', { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }),
      env
    );
    assert.equal(res.status, 403);
  }
});

test('uploads are limited by the Cloudflare binding, IPv6 per /64', async () => {
  resetInMemoryState();
  const keys = [];
  const env = makeEnv({
    UPLOAD_LIMITER: {
      async limit({ key }) {
        keys.push(key);
        return { success: keys.filter((k) => k === key).length <= 1 };
      },
    },
  });
  const post = (ip) =>
    worker.fetch(new Request('https://hotspot.enzoku.com/api/reports', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: DEMO_REPORT_TEXT }), env);

  assert.equal((await post('2001:db8:0:1::5')).status, 201);
  const limited = await post('2001:0DB8:0000:0001:aaaa:bbbb:cccc:dddd');
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '60');
  assert.equal((await post('2001:db8:0:2::5')).status, 201);
  assert.equal((await post('2001:db8::5')).status, 201);
  assert.equal((await post('198.51.100.20')).status, 201);
  assert.deepEqual(keys, ['2001:db8:0:1', '2001:db8:0:1', '2001:db8:0:2', '2001:db8:0:0', '198.51.100.20']);
});

test('uploads still work while the shared rate limit is failing', async () => {
  resetInMemoryState();
  const env = makeEnv({
    UPLOAD_LIMITER: {
      async limit() {
        throw new Error('unavailable');
      },
    },
  });
  const res = await worker.fetch(new Request('https://hotspot.enzoku.com/api/reports', { method: 'POST', headers: { 'CF-Connecting-IP': '198.51.100.21' }, body: DEMO_REPORT_TEXT }), env);
  assert.equal(res.status, 201);
});

test('shared reports stay out of search engines, the site itself does not', async () => {
  resetInMemoryState();
  const env = makeEnv();
  const { id } = await uploadReport(env, DEMO_REPORT_TEXT);
  const robots = async (path) => (await worker.fetch(new Request(`https://hotspot.enzoku.com${path}`), env)).headers.get('X-Robots-Tag');
  assert.equal(await robots(`/${id}`), 'noindex');
  assert.equal(await robots(`/api/reports/${id}`), 'noindex');
  assert.equal(await robots('/Unknown99'), 'noindex');
  assert.equal(await robots('/'), null);
  assert.equal(await robots('/docs/commands'), null);
  // A crawler has to be allowed to open the page, or it never sees the header.
  const rules = fs.readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf-8');
  assert.doesNotMatch(rules, /Disallow: \/\s*$/m);
});

test('a link preview does not name a plugin that hardly ran in the worst spike', async () => {
  resetInMemoryState();
  const env = makeEnv();
  const text = `Hotspot report, 2026-12-21 15:10:00
Tick rate 21.9 of 60 (600 frames in the last minute)
Spikes, newest first:
15:09:50  3559 ms, 20 players
    0.6 ms  HotspotLab  LabPlugin.Parked
    3541.7 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
`;
  const { id } = await uploadReport(env, text);
  const html = await (await worker.fetch(new Request(`https://hotspot.enzoku.com/${id}`), env)).text();
  assert.ok(html.includes('<meta property="og:description" content="Worst spike 3559 ms">'));
});
