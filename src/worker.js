import { parseReport, reportTitle } from '../public/lib/parser.js';
import { spikeCulprit } from '../public/lib/analysis.js';

const DEFAULT_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const DEFAULT_MAX_BYTES = 512 * 1024; // 512 KB
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const RATE_LIMIT_MAX_REQUESTS = 20;
const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ID_LENGTH = 8;
const DELETE_TOKEN_LENGTH = 32;
const ID_REGEX = /^[A-Za-z0-9_-]{6,32}$/;

export const CSP_HEADER = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const BASE_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': CSP_HEADER,
};

// Whoever has a link may read the report, but it shouldn't turn up in a search.
const NO_INDEX = { 'X-Robots-Tag': 'noindex' };

// In-memory fallback for local development and tests when KV is not bound.
const memoryStore = new Map();
const rateLimitBuckets = new Map();

function randomString(length) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join('');
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...NO_INDEX,
      ...BASE_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

function applySecurityHeaders(response, extraHeaders = {}) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries({ ...BASE_SECURITY_HEADERS, ...extraHeaders })) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// One IPv6 connection usually comes with a whole /64, so counting single addresses would limit nobody.
function clientKey(ip) {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail] = ip.toLowerCase().split('::').map((part) => part.split(':').filter(Boolean));
  const zeros = tail ? Array(Math.max(0, 8 - head.length - tail.length)).fill('0') : [];
  return [...head, ...zeros, ...(tail || [])].slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':');
}

// This map lives in one isolate, and Cloudflare runs many. UPLOAD_LIMITER counts for the whole
// location, but only over a minute, so both are checked.
function checkRateLimit(key, nowMs = Date.now(), limit = RATE_LIMIT_MAX_REQUESTS) {
  let bucket = rateLimitBuckets.get(key);
  if (!bucket || nowMs >= bucket.resetAt) {
    bucket = { count: 0, resetAt: nowMs + RATE_LIMIT_WINDOW_MS };
    rateLimitBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - nowMs) / 1000));
    return { allowed: false, retryAfter };
  }
  return { allowed: true, retryAfter: 0 };
}

export function resetInMemoryState() {
  memoryStore.clear();
  rateLimitBuckets.clear();
}

async function storePut(env, id, record, ttlSeconds) {
  const payload = JSON.stringify(record);
  if (env && env.REPORTS && typeof env.REPORTS.put === 'function') {
    await env.REPORTS.put(`report:${id}`, payload, { expirationTtl: ttlSeconds });
    return;
  }
  memoryStore.set(id, {
    payload,
    expiresAtMs: Date.now() + ttlSeconds * 1000,
  });
}

async function storeGet(env, id) {
  if (env && env.REPORTS && typeof env.REPORTS.get === 'function') {
    const raw = await env.REPORTS.get(`report:${id}`);
    return raw ? JSON.parse(raw) : null;
  }
  const entry = memoryStore.get(id);
  if (!entry) return null;
  if (Date.now() > entry.expiresAtMs) {
    memoryStore.delete(id);
    return null;
  }
  return JSON.parse(entry.payload);
}

async function storeDelete(env, id) {
  if (env && env.REPORTS && typeof env.REPORTS.delete === 'function') {
    await env.REPORTS.delete(`report:${id}`);
    return;
  }
  memoryStore.delete(id);
}

// The in-memory limit still counts if this one is missing or fails, so an upload goes through then.
async function overSharedLimit(env, key) {
  try {
    return env?.UPLOAD_LIMITER ? !(await env.UPLOAD_LIMITER.limit({ key })).success : false;
  } catch {
    return false;
  }
}

async function handleCreateReport(request, env) {
  const maxBytes = Number(env?.MAX_REPORT_BYTES) || DEFAULT_MAX_BYTES;
  const ttlSeconds = Number(env?.REPORT_TTL_SECONDS) || DEFAULT_TTL_SECONDS;
  const rateLimitMax = Number(env?.RATE_LIMIT_MAX_REQUESTS) || RATE_LIMIT_MAX_REQUESTS;

  const clientIp =
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'local';

  const key = clientKey(clientIp);
  let rate = checkRateLimit(key, Date.now(), rateLimitMax);
  if (rate.allowed && (await overSharedLimit(env, key))) {
    rate = { allowed: false, retryAfter: 60 };
  }
  if (!rate.allowed) {
    return jsonResponse(
      { error: 'Rate limit exceeded. Try again later.' },
      429,
      { 'Retry-After': String(rate.retryAfter) }
    );
  }

  const contentLengthHeader = request.headers.get('Content-Length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return jsonResponse(
        { error: `Report exceeds maximum size of ${Math.round(maxBytes / 1024)} KB.` },
        413
      );
    }
  }

  const buffer = await request.arrayBuffer();
  if (buffer.byteLength === 0) {
    return jsonResponse({ error: 'Request body is empty.' }, 400);
  }
  if (buffer.byteLength > maxBytes) {
    return jsonResponse(
      { error: `Report exceeds maximum size of ${Math.round(maxBytes / 1024)} KB.` },
      413
    );
  }

  const rawText = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  let parsed;
  try {
    parsed = parseReport(rawText);
  } catch (err) {
    return jsonResponse({ error: err.message || 'Invalid Hotspot report.' }, 400);
  }

  const id = randomString(ID_LENGTH);
  const deleteToken = randomString(DELETE_TOKEN_LENGTH);
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

  await storePut(
    env,
    id,
    {
      id,
      format: parsed.format,
      raw: rawText,
      createdAt,
      expiresAt,
      bytes: buffer.byteLength,
      deleteHash: await sha256(deleteToken),
    },
    ttlSeconds
  );

  const origin = new URL(request.url).origin;
  return jsonResponse(
    {
      id,
      url: `${origin}/${id}`,
      // Behind the #, so the token never reaches a server log or a link preview.
      deleteUrl: `${origin}/${id}#delete=${deleteToken}`,
      deleteToken,
      expiresAt,
      format: parsed.format,
      bytes: buffer.byteLength,
    },
    201
  );
}

async function handleGetReport(id, env) {
  if (!ID_REGEX.test(id)) {
    return jsonResponse({ error: 'Invalid report ID.' }, 400);
  }
  const record = await storeGet(env, id);
  if (!record) {
    return jsonResponse({ error: 'Report not found or expired.' }, 404);
  }

  return jsonResponse(
    {
      id: record.id,
      format: record.format,
      raw: record.raw,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      bytes: record.bytes,
    },
    200
  );
}

async function handleDeleteReport(request, id, env) {
  if (!ID_REGEX.test(id)) {
    return jsonResponse({ error: 'Invalid report ID.' }, 400);
  }
  const token = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) {
    return jsonResponse({ error: 'Deleting a report needs its delete link.' }, 401, { 'WWW-Authenticate': 'Bearer' });
  }
  const record = await storeGet(env, id);
  if (!record) {
    return jsonResponse({ error: 'Report not found or expired.' }, 404);
  }
  // Reports from before delete links have no hash and can only expire.
  if (!record.deleteHash || record.deleteHash !== (await sha256(token))) {
    return jsonResponse({ error: 'This delete link does not belong to this report.' }, 403);
  }
  await storeDelete(env, id);
  return jsonResponse({ deleted: id });
}

const VERDICT_COLOR = { smooth: '#3fb950', stuttering: '#ffb347', lagging: '#ff5a4e' };

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanMetaText(value, maxLen = 240) {
  const singleLine = String(value).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, maxLen - 1).trimEnd()}…`;
}

function buildReportMeta(report, pageUrl) {
  const s = report.summary || {};
  const title = cleanMetaText(reportTitle(report), 120);

  const descParts = [];
  if (Array.isArray(report.spikes) && report.spikes.length > 0) {
    const worst = [...report.spikes].sort((a, b) => b.frameMs - a.frameMs)[0];
    const cause = spikeCulprit(worst)?.owner ?? (worst.gc ? 'garbage collection ran' : null);
    descParts.push(`Worst spike ${Math.round(worst.frameMs)} ms${cause ? ` (${cause})` : ''}`);
  } else if (s.worstMs !== null && s.worstMs !== undefined && Number.isFinite(s.worstMs)) {
    descParts.push(`Worst frame ${Math.round(s.worstMs)} ms`);
  }

  if (Array.isArray(report.plugins) && report.plugins.length > 0) {
    const topPlugins = report.plugins
      .slice(0, 3)
      .map((p) => `${p.name} ${p.msPerSec.toFixed(1)} ms/s`)
      .join(', ');
    descParts.push(`Top: ${topPlugins}`);
  }

  if (descParts.length === 0) {
    descParts.push(
      s.durationText
        ? `Measured over ${s.durationText}.`
        : 'Shared Hotspot performance report for an SCP: Secret Laboratory server.'
    );
  }

  return {
    title,
    description: cleanMetaText(descParts.join(' · '), 240),
    themeColor: VERDICT_COLOR[report.verdictLevel] || '#ff5a4e',
    url: pageUrl,
  };
}

function rewriteReportHtml(html, meta) {
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const themeColor = escapeHtml(meta.themeColor);
  const url = escapeHtml(meta.url);

  return html
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${title}</title>`)
    .replace(
      /<meta\s+name=["']theme-color["']\s+content=["'][^"']*["']\s*\/?>/i,
      () => `<meta name="theme-color" content="${themeColor}">`
    )
    .replace(
      /<meta\s+name=["']description["']\s+content=["'][^"']*["']\s*\/?>/i,
      () => `<meta name="description" content="${description}">`
    )
    .replace(
      /<meta\s+property=["']og:title["']\s+content=["'][^"']*["']\s*\/?>/i,
      () => `<meta property="og:title" content="${title}">`
    )
    .replace(
      /<meta\s+property=["']og:description["']\s+content=["'][^"']*["']\s*\/?>/i,
      () => `<meta property="og:description" content="${description}">`
    )
    .replace(
      /<meta\s+property=["']og:url["']\s+content=["'][^"']*["']\s*\/?>/i,
      () => `<meta property="og:url" content="${url}">`
    )
    .replace(
      /<meta\s+name=["']twitter:title["']\s+content=["'][^"']*["']\s*\/?>/i,
      () => `<meta name="twitter:title" content="${title}">`
    )
    .replace(
      /<meta\s+name=["']twitter:description["']\s+content=["'][^"']*["']\s*\/?>/i,
      () => `<meta name="twitter:description" content="${description}">`
    );
}

async function handleReportPage(request, env, url, id) {
  const record = await storeGet(env, id);
  if (!record || typeof record.raw !== 'string') {
    const fallback = await env.ASSETS.fetch(request);
    return applySecurityHeaders(fallback, NO_INDEX);
  }

  let parsed;
  try {
    parsed = parseReport(record.raw);
  } catch {
    const fallback = await env.ASSETS.fetch(request);
    return applySecurityHeaders(fallback, NO_INDEX);
  }

  const indexReq = new Request(new URL('/', url.origin), {
    method: 'GET',
    headers: { Accept: 'text/html' },
  });
  const assetResponse = await env.ASSETS.fetch(indexReq);
  if (!assetResponse.ok) {
    return applySecurityHeaders(assetResponse);
  }

  const html = await assetResponse.text();
  const meta = buildReportMeta(parsed, `${url.origin}/${id}`);
  const rewritten = rewriteReportHtml(html, meta);

  const headers = new Headers(assetResponse.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.delete('Content-Length');
  headers.delete('ETag');
  for (const [k, v] of Object.entries({ ...BASE_SECURITY_HEADERS, ...NO_INDEX })) {
    headers.set(k, v);
  }

  return new Response(rewritten, {
    status: 200,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse({ ok: true, storage: env?.REPORTS ? 'kv' : 'memory' }, 200);
    }

    if (pathname === '/api/reports') {
      if (request.method === 'POST') {
        return handleCreateReport(request, env);
      }
      return jsonResponse({ error: 'Method not allowed.' }, 405, { Allow: 'POST' });
    }

    if (pathname.startsWith('/api/reports/')) {
      const id = pathname.slice('/api/reports/'.length);
      if (request.method === 'GET') return handleGetReport(id, env);
      if (request.method === 'DELETE') return handleDeleteReport(request, id, env);
      return jsonResponse({ error: 'Method not allowed.' }, 405, { Allow: 'GET, DELETE' });
    }

    if (pathname.startsWith('/api/')) {
      return jsonResponse({ error: 'Not found.' }, 404);
    }

    if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      if (
        request.method === 'GET' &&
        pathname.length > 1 &&
        pathname.indexOf('/', 1) === -1 &&
        !pathname.includes('.')
      ) {
        const id = pathname.slice(1);
        if (id !== 'docs' && ID_REGEX.test(id)) {
          return handleReportPage(request, env, url, id);
        }
      }

      const assetResponse = await env.ASSETS.fetch(request);
      return applySecurityHeaders(assetResponse);
    }

    return jsonResponse({ error: 'Static assets binding not configured.' }, 404);
  },
};
