import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installDom } from './dom-stub.mjs';
import { DEMO_REPORT_TEXT } from '../public/demo-report.js';

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf-8');
const page = installDom('https://hotspot.enzoku.com/');
await import('../public/app.js');
const { app, location } = page;

const TABS = ['breakdown', 'spikes', 'entities', 'patches', 'threads', 'network', 'compare', 'raw'];
const button = (label) => app.all((n) => n.tagName === 'button' && n.textContent === label)[0];
const rows = (kind) => app.byClass(kind).filter((n) => n.tagName === 'tr');
const search = (text) => {
  const input = document.getElementById('search');
  input.value = text;
  input.listeners.input[0]({ target: input });
};
const open = (text) => {
  if (button('Open another')) button('Open another').click();
  page.paste(text);
};

const EVIL = ['<script>alert(1)</script>', '<img src=x onerror=alert(2)>', '<svg/onload=alert(3)>', '"><iframe src=javascript:alert(4)>', 'javascript:alert(5)', '<b onmouseover=alert(6)>x</b>'];
const [e1, e2, e3, e4, e5, e6] = EVIL;
const EVIL_REPORT = `Hotspot report, 2026-12-20 20:40:12
Game ${e1}, LabAPI ${e2}

Stuttering: 1 slow frame since measuring started, the last at 20:40:05 (98 ms). Mostly ${e1} (${e2}).

Measuring for 10 s. 1 players.
Tick rate 60.0 of 60 (600 frames in the last minute)
Live: ${e3}

Most expensive over 10 s, by ms/s:
   ms/s    avg us   max ms     calls    KB/s  plugin / what
  12.34     100.0     50.0        10       0  ${e1}  ${e2}  [1 errors]
   1.00     100.0     50.0        10       0  ${e5}  ${e4} -> ${e3}  [2 calls off the main thread]

Spikes, newest first:
20:40:05  98 ms, 1 players, garbage collection ran
    50.0 ms  ${e1}  ${e2}
    31.3 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: ${e6}

Objects and coroutines:
Right now:
       1          ${e3}

Pickups by item:
       1  ${e4}

Coroutines by plugin:
       1  ${e1}
       1    ${e2}

Harmony patches:
${e6}: 1 patches
    ${e1}.Update (prefix)

1 threads, CPU over the last 10.0 s (100% = one full core):
   12.0%  1234    ${e2}

Outgoing traffic over 15 s, 40.0 KB/s in total:
     KB/s   sent/s  message (sent/s counts every player a message went to)
    39.42     1797 ${e4}
`;

function assertInert(where) {
  const allowed = new Set('header div h1 h2 p span button dl dt dd nav small i section table thead tbody tr th td code input textarea pre article ul li strong kbd a svg g rect line text path wbr'.split(' '));
  for (const node of app.walk()) {
    assert.ok(allowed.has(node.tagName), `${where}: created <${node.tagName}>`);
    for (const [name, value] of Object.entries(node.attributes)) {
      assert.doesNotMatch(name, /^(on|style|srcdoc|src$)/i, `${where}: attribute ${name}`);
      if (name === 'href') assert.match(value, /^\//, `${where}: href ${value}`);
    }
  }
}

test('report text never turns into markup in any tab', () => {
  open(EVIL_REPORT);
  for (const [i, tab] of TABS.entries()) {
    page.key(String(i + 1));
    assert.equal(new URLSearchParams(location.hash.slice(1)).get('tab'), tab);
    for (const node of app.byClass('twist')) if (node.getAttribute('aria-expanded') === 'false') node.click();
    assertInert(tab);
  }
  assert.ok(app.textContent.includes(e1), 'the raw tab shows the payload as text');
  page.key('7');
  page.paste(EVIL_REPORT.replace('12.34', '45.67'));
  assert.ok(rows('method').length > 0);
  assertInert('comparison');
  page.setHash(`#tab=breakdown&plugin=${encodeURIComponent(e1)}&q=${encodeURIComponent(e2)}`);
  assert.equal(rows('plugin').length, 1);
  assertInert('hash');
});

test('plugins open into their methods and close again', () => {
  open(DEMO_REPORT_TEXT);
  assert.equal(rows('plugin').length, 3);
  assert.equal(rows('method').length, 0);
  rows('plugin')[0].click();
  assert.equal(rows('method').length, 7);
  assert.match(app.textContent, /\+1\.22 inside/);
  rows('method')[0].click();
  assert.match(rows('detail')[0].textContent, /507\.5 µs/);
  rows('plugin')[0].click();
  assert.equal(rows('method').length, 0);
});

test('search, flat list, Esc and number keys', () => {
  open(DEMO_REPORT_TEXT);
  page.key('/');
  assert.equal(document.activeElement.id, 'search');
  search('allocloop');
  assert.equal(rows('method').length, 1, 'a method match opens its plugin');
  assert.match(location.hash, /q=allocloop/);
  page.key('5', { tagName: 'INPUT', blur() {} });
  assert.match(location.hash, /tab=breakdown/, 'typing a digit into the search is not a shortcut');
  page.key('Escape');
  assert.equal(rows('plugin').length, 3);
  button('Flat list').click();
  assert.equal(rows('method').length, 15);
  button('max ms').click();
  assert.match(rows('method')[0].textContent, /OnCommandExecuted/);
  assert.match(location.hash, /view=flat&sort=maxMs\.desc/);
});

test('a link restores tab, plugin and spike', () => {
  open(DEMO_REPORT_TEXT);
  page.setHash('#tab=breakdown&plugin=SCP%3ASL');
  assert.equal(rows('plugin').length, 1);
  assert.equal(rows('method').length, 6);
  page.setHash('#tab=spikes&spike=4');
  assert.match(app.byClass('spike-body')[0].textContent, /126\.4 ms/);
  assert.match(app.byClass('spike-body')[0].textContent, /garbage collection ran/i);
  page.setHash('#tab=spikes&spike=99');
  assert.equal(app.byClass('spike-body').length, 0);
});

test('copy gives a bug report snippet without a link while the report is not shared', async () => {
  open(DEMO_REPORT_TEXT);
  rows('plugin')[0].byClass('act')[0].click();
  await null;
  const text = page.clipboard.at(-1);
  assert.match(text, /^```\nHotspotLab\n38\.93 ms\/s \(3\.9% of tick\)/);
  assert.match(text, /TPS 58\.9\/60, 24 players/);
  assert.doesNotMatch(text, /https?:/);
});

test('a second report on Compare becomes the older side', () => {
  open(fixture('lab-before.txt'));
  page.key('7');
  page.paste(fixture('lab-after.txt'));
  assert.match(app.byClass('sides')[0].textContent, /Before.*02:44:31.*After.*02:45:08/);
  button('Swap').click();
  assert.match(app.byClass('sides')[0].textContent, /Before.*02:45:08.*After.*02:44:31/);
});

test('a network capture from the console is added to the open report', () => {
  open(fixture('lab-before.txt'));
  page.key('6');
  assert.match(app.textContent, /Reports don't include network traffic/);
  page.paste(fixture('console-network.txt'));
  assert.match(app.textContent, /FpcPositionMessage/);
  page.key('1');
  assert.equal(rows('plugin').length, 3, 'the report itself is still there');
});

test('a partial paste says what is missing instead of showing zeros', () => {
  open('Most expensive over 11 s, by calls:\n   ms/s    avg us   max ms     calls    KB/s  plugin / what\n  20.87     507.5      0.7      1329       0  Lab  Busy.Update');
  const kpis = app.byClass('kpis')[0].textContent;
  assert.equal(kpis.match(/not in this report/g).length, 6);
  page.key('4');
  assert.match(app.textContent, /No Harmony patches in this report/);
});

test('a demo link opens the demo while the page is already open', async () => {
  open(fixture('lab-before.txt'));
  page.setHash('#demo=compare&tab=compare');
  for (let i = 0; i < 50 && !app.byClass('sides').length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(app.byClass('sides').length, 1);
  assert.match(location.hash, /demo=compare&tab=compare/);
});

test('sharing a swapped comparison uploads both reports and the link keeps the order', async () => {
  const stored = {};
  globalThis.fetch = async (url, init) => {
    const id = init ? `shared0${Object.keys(stored).length + 1}` : url.split('/').pop();
    if (init) stored[id] = init.body;
    return { ok: true, status: 200, json: async () => ({ id, raw: stored[id], expiresAt: '2027-01-20T00:00:00Z' }) };
  };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  open(fixture('lab-before.txt'));
  page.key('7');
  page.paste(fixture('lab-after.txt'));
  button('Swap').click();
  button('Share link').click();
  await settle();
  assert.equal(Object.keys(stored).length, 2);
  const link = page.clipboard.at(-1);
  assert.equal(link, 'https://hotspot.enzoku.com/shared02#tab=compare&with=shared01');
  assert.ok(button('Copy link'));

  button('Open another').click();
  location.href = link;
  page.setHash('#tab=compare&with=shared01');
  await settle();
  assert.match(app.byClass('sides')[0].textContent, /Before.*02:45:08.*After.*02:44:31/);
});
