import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseReport, parseTextReport } from '../public/lib/parser.js';
import { buildTree, filterTree, buildTimeline, clockAt, spikeParts, diffReports, delta, kindOf, verdictOverstates, methodSnippet, spikeSnippet, TOP_LIMIT } from '../public/lib/analysis.js';
import { DEMO_REPORT_TEXT } from '../public/demo-report.js';
import { DEMO_BEFORE_TEXT, DEMO_AFTER_TEXT } from '../public/demo-compare.js';

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf-8');
const before = parseReport(fixture('lab-before.txt'));
const after = parseReport(fixture('lab-after.txt'));
const near = (a, b, eps = 0.011) => assert.ok(Math.abs(a - b) <= eps, `${a} is not close to ${b}`);

function makeReport(probes, extra = {}) {
  return parseReport({
    schema: 1,
    summary: { seconds: 60, players: 10, targetFrameRate: 60, avgMs: 16.7, ...extra.summary },
    probes: probes.map((p) => ({ owner: 'A', what: 'X.Loop', msPerSec: 1, avgUs: 1, maxMs: 1, calls: 1, kbPerSec: 0, ...p })),
    ...extra,
  });
}

test('the compare demo is the unedited pair of test server reports', () => {
  assert.equal(DEMO_BEFORE_TEXT, fixture('lab-before.txt'));
  assert.equal(DEMO_AFTER_TEXT, fixture('lab-after.txt'));
});

test('a real 1.2.1 report parses completely', () => {
  assert.equal(before.topOrder, 'ms/s');
  assert.equal(before.summary.seconds, 54);
  assert.equal(before.probes.length, 14);
  assert.equal(before.spikes.length, 8);
  assert.equal(before.entities.counts.length, 5);
  assert.equal(before.entities.coroutines.length, 2);
  assert.equal(before.patches.reduce((n, g) => n + g.targets.length, 0), 9);
  assert.equal(before.threads.available, false);
});

test('the sort order in a top header does not end up in the duration', () => {
  const r = parseTextReport('Most expensive over 3 min 12 s, by max ms:\n   ms/s    avg us   max ms     calls    KB/s  plugin / what\n   4.28   13533.8     86.6         7       0  Lab  A.B');
  assert.equal(r.summary.durationText, '3 min 12 s');
  assert.equal(r.summary.seconds, 192);
  assert.equal(r.topOrder, 'max ms');
});

test('decimal commas from a German host and console timestamps are understood', () => {
  const german = fixture('lab-before.txt').replace(/(\d)\.(\d+)(?= ms|\s+\d| of|%)/g, '$1,$2');
  assert.match(german, /Tick rate 58,9 of 60/);
  const r = parseReport(german);
  assert.equal(r.summary.tps, 58.9);
  assert.equal(r.probes.length, 14);
  assert.equal(r.probes[0].msPerSec, 30.72);
  assert.equal(r.spikes[0].top[0].ms, 89.9);

  const net = parseReport(fixture('console-network.txt'));
  assert.equal(net.network.rows.length, 3);
  assert.equal(net.network.rows[0].kbPerSec, 17.63);
});

test('tree sums methods per plugin and keeps the reported total', () => {
  const tree = buildTree(before);
  const lab = tree.plugins.find((p) => p.name === 'HotspotLab');
  assert.equal(lab.msPerSec, 74.21);
  assert.equal(lab.unlistedMsPerSec, 0, 'rounding is not a missing method');
  assert.equal(lab.maxMs, 94.7);
  assert.equal(lab.kbPerSec, 39469);
  assert.equal(lab.errors, 1);
  assert.equal(lab.offThreadCalls, 5);
  near(lab.insideMsPerSec, 0.09);
  assert.equal(lab.coroutines, 32);
  assert.equal(lab.patches, 2);
  assert.equal(tree.plugins.reduce((n, p) => n + p.methods.length, 0), before.probes.length);
});

test('tree names time that the method list leaves out', () => {
  const r = makeReport([{ owner: 'A', msPerSec: 2 }], { plugins: [{ name: 'A', msPerSec: 5 }, { name: 'B', msPerSec: 1 }] });
  const tree = buildTree(r);
  assert.equal(tree.plugins[0].unlistedMsPerSec, 3);
  assert.equal(tree.plugins[1].methods.length, 0);
  assert.equal(tree.plugins[1].maxMs, null, 'unknown, not zero');
  assert.equal(tree.totalMsPerSec, 6);
});

test('a plain status shows its heaviest things and leaves the rest unknown', () => {
  const status = DEMO_REPORT_TEXT.slice(0, DEMO_REPORT_TEXT.indexOf('Most expensive over'));
  const tree = buildTree(parseReport(status));
  assert.equal(tree.partial, true);
  assert.equal(tree.plugins[0].methods.length, 3);
  assert.equal(tree.plugins[0].calls, null);
  assert.ok(tree.plugins[0].unlistedMsPerSec > 2);
});

test('filter and sort work on plugins and methods', () => {
  const tree = buildTree(before);
  const byName = filterTree(tree, { query: 'hotspotlab' });
  assert.equal(byName.plugins.length, 1);
  assert.equal(byName.plugins[0].narrowed, false);
  assert.equal(byName.plugins[0].methods.length, 8);
  const byMethod = filterTree(tree, { query: 'waitingforplayers' });
  assert.equal(byMethod.plugins.length, 3);
  assert.ok(byMethod.plugins.every((p) => p.narrowed && p.methods.length === 1));
  assert.equal(filterTree(tree, { sort: 'kbPerSec' }).methods[0].what, 'LabPlugin.AllocLoop');
  assert.equal(filterTree(tree, { sort: 'errors' }).methods[0].errors, 1);
  assert.equal(filterTree(tree, { sort: 'name', dir: 'asc' }).plugins[0].name, 'Hotspot');
  assert.equal(filterTree(tree, { plugin: 'SCP:SL' }).plugins.length, 1);
});

test('kinds are read from how the plugin names things', () => {
  assert.equal(kindOf('ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted'), 'event');
  assert.equal(kindOf('MEC _DelayedCall -> LabCommand.Execute (lambda)'), 'coroutine');
  assert.equal(kindOf('postfix on NetworkServer.NetworkLateUpdate (LabPlugin.LateUpdatePostfix)'), 'patch');
  assert.equal(kindOf('BusyComponent.Update'), 'component');
  assert.equal(kindOf('LabPlugin.BusyLoop'), 'coroutine');
});

test('every spike splits into timed, unseen and normal time that add up to the frame', () => {
  for (const spike of [...before.spikes, ...after.spikes]) {
    const p = spikeParts(spike);
    near(p.timed + p.unseen + p.normal, spike.frameMs, 1e-6);
    assert.ok(p.normal >= 0 && p.normal <= 18, `normal part ${p.normal} of ${spike.frameMs}`);
  }
});

test('timed calls beyond the five named ones are recovered from the unseen time', () => {
  const five = Array.from({ length: 5 }, (_, i) => `    10.0 ms  A  M${i}`).join('\n');
  const text = `Tick rate 60.0 of 60\nSpikes, newest first:\n20:40:05  200 ms, 1 players\n${five}\n    100.0 ms more than a normal frame that Hotspot didn't see (game)`;
  const p = spikeParts(parseReport(text).spikes[0]);
  near(p.timed, 83.3, 0.1);
  near(p.other, 33.3, 0.1);
});

test('timeline places spikes in the measured window, across midnight and days', () => {
  const t = buildTimeline(before);
  assert.equal(t.start, -54);
  assert.equal(t.end, 0);
  assert.deepEqual(t.items.map((i) => i.t), [-14, -22, -26, -31, -31, -31, -35, -41]);
  assert.equal(clockAt(t, -31), '02:44:00');

  const night = parseReport(
    'Hotspot report, 2026-12-21 00:00:10\nMeasuring for 30 h 0 min. 1 players.\nSpikes, newest first:\n00:00:05  60 ms, 1 players\n23:59:55  60 ms, 1 players\n23:59:56  60 ms, 1 players'
  );
  assert.deepEqual(buildTimeline(night).items.map((i) => i.t), [-5, -15, -14 - 86400]);

  const bare = parseReport('Spikes, newest first:\n20:00:30  60 ms, 1 players\n20:00:00  60 ms, 1 players');
  assert.equal(buildTimeline(bare).windowKnown, false);
  assert.deepEqual(buildTimeline(bare).items.map((i) => i.t), [0, -30]);
  assert.equal(buildTimeline(parseReport('Running smoothly.')).items.length, 0);
});

test('diff finds what got better and worse per plugin and method', () => {
  const diff = diffReports(before, after);
  const lab = diff.plugins[0];
  assert.equal(lab.name, 'HotspotLab');
  near(lab.msPerSec.diff, -35.57);
  assert.equal(lab.msPerSec.trend, 'better');
  const row = (what) => lab.methods.find((m) => m.what === what);
  assert.equal(row('LabPlugin.AllocLoop').kbPerSec.diff, 2425 - 39469);
  assert.equal(row('LabPlugin.BusyLoop').maxMs.trend, 'worse');
  assert.equal(row('BusyComponent.Update').msPerSec.trend, 'same', '30.72 to 31.24 is within 5%');
  assert.equal(row('MEC _DelayedCall -> LabCommand.Execute (lambda)').status, 'gone');
  const line = (label) => diff.summary.find((s) => s.label === label);
  assert.equal(line('GC/min').trend, 'better');
  assert.equal(line('Worst frame').trend, 'worse');
  assert.equal(line('Players').trend, 'same');
});

test('swapping the reports turns every difference around', () => {
  const there = diffReports(before, after);
  const back = diffReports(after, before);
  const flip = { better: 'worse', worse: 'better', same: 'same', '': '' };
  for (const p of there.plugins) {
    const q = back.plugins.find((x) => x.name === p.name);
    near(p.msPerSec.diff, -q.msPerSec.diff, 1e-9);
    assert.equal(p.msPerSec.trend, flip[q.msPerSec.trend]);
  }
});

test('a report compared with itself shows no change', () => {
  const diff = diffReports(before, before);
  assert.ok(diff.plugins.every((p) => !p.changed));
  assert.ok(diff.summary.every((s) => s.trend === 'same'));
  assert.deepEqual(diff.notes, []);
});

test('new code counts as a regression, but not when the other list was cut off', () => {
  const small = makeReport([{ what: 'Old.Loop' }]);
  const grown = makeReport([{ what: 'Old.Loop' }, { what: 'New.Loop', msPerSec: 9, maxMs: 40, kbPerSec: 500 }]);
  const row = (d) => d.plugins[0].methods.find((m) => m.what === 'New.Loop');
  const added = row(diffReports(small, grown));
  assert.equal(added.status, 'new');
  assert.equal(added.msPerSec.trend, 'worse');
  assert.equal(added.kbPerSec.diff, 500);

  const full = makeReport(Array.from({ length: TOP_LIMIT }, (_, i) => ({ what: `M${i}.Loop` })));
  const cut = row(diffReports(full, grown));
  assert.equal(cut.status, 'not listed before');
  assert.equal(cut.msPerSec.diff, null);
});

test('small differences are noise and unknown values stay unknown', () => {
  assert.equal(delta('msPerSec', 10, 10.4).trend, 'same');
  assert.equal(delta('msPerSec', 10, 10.6).trend, 'worse');
  assert.equal(delta('maxMs', 0.1, 0.9).trend, 'same');
  assert.equal(delta('kbPerSec', 100, 50).trend, 'better');
  assert.deepEqual(delta('kbPerSec', null, 5), { diff: null, trend: '' });
});

test('different load is pointed out', () => {
  const quiet = makeReport([{}], { summary: { seconds: 60, players: 2, targetFrameRate: 60, avgMs: 16.7 } });
  const busy = makeReport([{}], { summary: { seconds: 600, players: 30, targetFrameRate: 60, avgMs: 16.7 } });
  const notes = diffReports(quiet, busy).notes.join(' ');
  assert.match(notes, /Player counts differ \(2 and 30\)/);
  assert.match(notes, /different lengths/);
});

test('the verdict is questioned when its culprit was a small part of the spike', () => {
  assert.equal(verdictOverstates(after), true);
  assert.equal(verdictOverstates(before), false);
});

test('snippets hold the numbers and cannot break out of their code block', () => {
  const tree = buildTree(before);
  const m = tree.methods.find((x) => x.what.startsWith('ServerEvents.CommandExecuted'));
  const text = methodSnippet(before, m, 'https://hotspot.enzoku.com/abc12345#tab=breakdown');
  assert.match(text, /3\.47 ms\/s \(0\.3% of tick\), max 94\.7 ms, avg 14,879\.0 us, 13 calls/);
  assert.match(text, /\+0\.09 ms\/s in timed calls inside, 1 error/);
  assert.match(text, /Part of 2 of 8 recorded spikes, most in 02:43:50: 94\.7 of 111 ms/);
  assert.match(text, /abc12345/);
  assert.match(spikeSnippet(before, before.spikes[4]), /82 ms, 20 players, garbage collection ran[\s\S]*64\.3 ms {2}not seen by Hotspot/);
  const evil = methodSnippet(before, { ...m, what: '```@everyone' });
  assert.equal(evil.match(/```/g).length, 2);
});

test('damaged JSON reports do not break the viewer', () => {
  const r = parseReport({
    schema: 1,
    summary: { seconds: 'x', players: {}, targetFrameRate: null },
    probes: [null, { what: 'A.B', msPerSec: 'abc', calls: 'many' }],
    spikes: [null, { frameMs: 100 }],
    entities: { counts: [null], coroutines: [{ owner: 'A', items: [null] }] },
    patches: [{ owner: 'A', targets: [null] }],
    threads: { rows: [null] },
    network: { rows: [null] },
  });
  const tree = buildTree(r);
  assert.equal(tree.plugins[0].msPerSec, 0);
  assert.equal(tree.plugins[0].calls, 0);
  assert.doesNotThrow(() => diffReports(r, before));
  assert.equal(buildTimeline(r).items.length, 0);
});
