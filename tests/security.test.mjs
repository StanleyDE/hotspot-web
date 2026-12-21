import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseReport } from '../public/lib/parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

test('frontend code never uses innerHTML or unsafe HTML sinks', () => {
  const jsFiles = fs.readdirSync(PUBLIC_DIR, { recursive: true }).filter((f) => f.endsWith('.js'));
  assert.ok(jsFiles.length >= 8);
  const forbiddenPatterns = [
    /\.innerHTML\b/,
    /\.outerHTML\b/,
    /insertAdjacentHTML\b/,
    /document\.write\b/,
    /\beval\s*\(/,
    /new\s+Function\b/,
  ];

  for (const rel of jsFiles) {
    const src = fs.readFileSync(path.join(PUBLIC_DIR, rel), 'utf-8');
    for (const pattern of forbiddenPatterns) {
      assert.doesNotMatch(src, pattern, `${rel} matched forbidden sink ${pattern}`);
    }
  }
});

test('index.html has no inline scripts, inline styles, or external CDN assets', () => {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf-8');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, 'no inline <script>');
  assert.doesNotMatch(html, /<style\b/i, 'no inline <style>');
  assert.doesNotMatch(html, /fonts\.googleapis\.com|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com/i, 'no CDNs');
});

test('parser preserves XSS payloads as inert plain strings without interpreting HTML', () => {
  const xssPayload = `Hotspot report, 2026-12-20 20:40:12
Game 15.0.0, LabAPI 2.0.0

Running smoothly.

Measuring for 10 s. 1 players.
Tick rate 60.0 of 60 (600 frames in the last minute)

Most expensive over 10 s:
   ms/s    avg us   max ms     calls    KB/s  plugin / what
  12.34     100.0     50.0        10       0  <script>alert(1)</script>  <img src=x onerror=alert(2)>  [1 errors]

Spikes, newest first:
20:40:05  80 ms, 1 players
    50.0 ms  <svg/onload=alert(3)>  Evil.Run()
    13.3 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)

Harmony patches:
<b onmouseover=alert(4)>Evil</b>: 1 patches
    <script>x</script>.Update (prefix)

1 threads, CPU over the last 10.0 s (100% = one full core):
   12.0%  1234    <img src=x onerror=alert(5)>`;

  const parsed = parseReport(xssPayload);
  assert.equal(parsed.probes[0].owner, '<script>alert(1)</script>');
  assert.equal(parsed.probes[0].what, '<img src=x onerror=alert(2)>');
  assert.equal(parsed.spikes[0].top[0].owner, '<svg/onload=alert(3)>');
  assert.equal(parsed.patches[0].owner, '<b onmouseover=alert(4)>Evil</b>');
  assert.equal(parsed.threads.rows[0].name, '<img src=x onerror=alert(5)>');
});
