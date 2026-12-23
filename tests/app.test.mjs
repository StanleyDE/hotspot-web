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
  assert.match(app.textContent, /This report has no network capture/);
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

const settle = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// `tokens` holds the token that may delete a report, `slow` the ids that take longer to load.
function fakeApi(reports, { tokens = {}, slow = [] } = {}) {
  const calls = [];
  globalThis.fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
    const reply = (status, data) => ({ ok: status < 400, status, json: async () => data });
    const expiresAt = '2999-01-01T00:00:00Z';
    if (method === 'POST') {
      reports.uploaded1 = body;
      tokens.uploaded1 = 'fresh';
      return reply(201, { id: 'uploaded1', expiresAt, deleteToken: 'fresh' });
    }
    const id = url.split('/').pop();
    calls.push({ method, id, auth: headers.Authorization });
    if (slow.includes(id)) await settle(30);
    if (!reports[id]) return reply(404, { error: 'Report not found or expired.' });
    if (method === 'DELETE') {
      if (headers.Authorization !== `Bearer ${tokens[id]}`) return reply(403, { error: 'Wrong delete token.' });
      delete reports[id];
    }
    return reply(200, { id, raw: reports[id], expiresAt });
  };
  return calls;
}

const link = (rest) => `https://hotspot.enzoku.com/${rest}`;
const closeAny = () => button('Open another')?.click();

test('a share link pasted on the start page opens that report and view', async () => {
  fakeApi({ pasted001: DEMO_REPORT_TEXT });
  if (button('Open another')) button('Open another').click();
  page.paste('https://hotspot.enzoku.com/pasted001#tab=spikes&spike=4');
  await settle();
  assert.equal(location.pathname, '/pasted001');
  assert.match(app.byClass('spike-body')[0].textContent, /126\.4 ms/);

  button('Open another').click();
  page.paste('https://hotspot.enzoku.com/missing01');
  await settle();
  assert.match(app.textContent, /Report not found or expired/);
});

test('the tab title follows what is open', () => {
  open(DEMO_REPORT_TEXT);
  assert.equal(document.title, 'Stuttering · 58.9/60 TPS · 24 players');
  button('Open another').click();
  assert.equal(document.title, 'Hotspot report viewer for SCP:SL servers');
});

test('a pasted link that does not load keeps the open report', async () => {
  fakeApi({});
  open(DEMO_REPORT_TEXT);
  page.paste(link('missing01'));
  await settle();
  assert.match(app.textContent, /58\.9/);
  assert.equal(location.pathname, '/');
  assert.match(page.toast.textContent, /not found or expired/);

  page.paste('https://pastebin.com/AbCd1234');
  await settle();
  assert.match(app.textContent, /58\.9/);
  assert.match(page.toast.textContent, /Only links to reports on hotspot\.enzoku\.com/);
});

test('a report opened while a pasted link loads stays open', async () => {
  fakeApi({ slow00002: DEMO_REPORT_TEXT }, { slow: ['slow00002'] });
  closeAny();
  page.paste(link('slow00002'));
  page.paste(fixture('lab-after.txt'));
  await settle(60);
  assert.match(app.textContent, /02:45:08/);
  assert.equal(location.pathname, '/');
});

test('leaving while a report loads does not leave the page on "Loading"', async () => {
  fakeApi({ slow00001: DEMO_REPORT_TEXT }, { slow: ['slow00001'] });
  closeAny();
  location.href = link('slow00001');
  page.setHash('');
  assert.match(app.textContent, /Loading report slow00001/);
  location.href = link('');
  page.setHash('');
  assert.doesNotMatch(app.textContent, /Loading/);
  await settle(60);
  assert.equal(button('Open another'), undefined, 'the late answer is ignored');

  location.href = link('slow00001');
  page.setHash('');
  page.paste(fixture('lab-after.txt'));
  assert.match(app.textContent, /02:45:08/);
  await settle(60);
  assert.match(app.textContent, /02:45:08/);
  assert.equal(location.pathname, '/');
});

test('a delete link shows the button, leaves the address bar and deletes with its token', async () => {
  const calls = fakeApi({ mine00001: DEMO_REPORT_TEXT, other0001: DEMO_REPORT_TEXT }, { tokens: { mine00001: 's3cret' } });
  closeAny();
  page.paste(link('other0001'));
  await settle();
  assert.equal(button('Delete report'), undefined, 'readers of a link cannot delete');

  page.paste(link('mine00001#delete=s3cret'));
  await settle();
  assert.ok(button('Delete report'), 'right after opening the link');
  assert.doesNotMatch(location.href, /s3cret/);
  closeAny();
  page.paste(link('mine00001'));
  await settle();
  assert.ok(button('Delete report'), 'the browser remembers the token');

  window.confirm = () => false;
  button('Delete report').click();
  await settle();
  assert.equal(calls.at(-1).method, 'GET', 'nothing happens without a yes');
  window.confirm = () => true;

  button('Delete report').click();
  await settle();
  assert.deepEqual(calls.at(-1), { method: 'DELETE', id: 'mine00001', auth: 'Bearer s3cret' });
  assert.equal(location.pathname, '/');
  assert.ok(button('Share link'), 'the report itself stays open');
  assert.equal(button('Delete report'), undefined);
  assert.doesNotMatch(localStorage.getItem('hotspot:delete-tokens'), /mine00001/);
});

test('a wrong delete token neither replaces a good one nor sticks', async () => {
  const reports = { twice0001: DEMO_REPORT_TEXT };
  const calls = fakeApi(reports, { tokens: { twice0001: 'good' } });
  closeAny();
  for (const token of ['good', 'junk']) {
    page.paste(link(`twice0001#delete=${token}`));
    await settle();
  }
  button('Delete report').click();
  await settle();
  assert.deepEqual(calls.filter((c) => c.method === 'DELETE').map((c) => c.auth), ['Bearer junk', 'Bearer good']);
  assert.equal(reports.twice0001, undefined);

  reports.twice0002 = DEMO_REPORT_TEXT;
  page.paste(link('twice0002#delete=junk'));
  await settle();
  button('Delete report').click();
  await settle();
  assert.match(page.toast.textContent, /Wrong delete token/);
  assert.equal(location.pathname, '/twice0002', 'the report is still shared');
  assert.equal(button('Delete report'), undefined);
});

test('a report shared from the browser can be deleted there, also after comparing', async () => {
  const reports = { older0001: fixture('lab-before.txt') };
  fakeApi(reports);
  open(fixture('lab-after.txt'));
  button('Share link').click();
  await settle();
  assert.equal(location.pathname, '/uploaded1');
  assert.ok(button('Delete report'));

  page.paste(link('older0001'));
  await settle();
  assert.equal(button('Delete report'), undefined);
  page.key('7');
  assert.equal(app.byClass('sides').length, 0);
  page.paste(link('uploaded1'));
  await settle();
  assert.equal(button('Delete report'), undefined, 'not while two reports are open');
  page.key('1');
  assert.equal(location.pathname, '/uploaded1', 'the newer report became the current one');
  assert.ok(button('Delete report'));
});

test('spike dots sit on the curve and gap labels keep their distance', () => {
  const bucket = (time, spike) => `${time}   16.70     ${spike ? '60.0' : '20.0'}        5   0       ${spike ? 1 : 0}`;
  const visits = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00:00`);
  open(['Hotspot report, 2026-12-21 23:00:20', 'Measuring for 23 h 0 min. 1 players.', 'Spikes, newest first:', '23:00:05  60 ms, 5 players', '03:00:05  60 ms, 5 players', '', 'Timeline (10 s buckets, oldest first):', 'time      avg ms   max ms  players  gc  spikes', ...visits.map((t) => bucket(t, t < '04' && t > '03' || t > '23'))].join('\n'));
  const curve = app.byClass('tl-max')[0].getAttribute('d');
  const dots = app.byClass('tl-spike');
  assert.equal(dots.length, 2);
  for (const dot of dots) assert.ok(curve.includes(`${dot.getAttribute('cx')} ${dot.getAttribute('cy')}`), `dot at ${dot.getAttribute('cx')}`);
  const xs = app.all((n) => n.tagName === 'text' && / gap$/.test(n.textContent)).map((n) => Number(n.getAttribute('x')));
  assert.ok(xs.length > 3, `${xs.length} labels`);
  assert.ok(xs.every((x, i) => i === 0 || x - xs[i - 1] >= 64), xs.join(' '));
});

test('a spike spread over several calls is not put down to unseen time', () => {
  open(`Hotspot report, 2026-12-23 20:40:12

Tick rate 58.9 of 60 (3600 frames in the last minute)

Spikes, newest first:
20:40:05  100 ms, 24 players
    25.0 ms  A  A.One
    24.0 ms  B  B.Two
    34.3 ms more than a normal frame that Hotspot didn't see (game)
20:39:05  100 ms, 24 players
    50.0 ms  A  A.One
    33.3 ms more than a normal frame that Hotspot didn't see (game)`);
  button('Spikes2').click();
  const [spread, blamed] = app.byClass('spike-row').map((n) => n.textContent);
  assert.match(spread, /no single call stands out/);
  assert.match(blamed, /A\.One/);
});
