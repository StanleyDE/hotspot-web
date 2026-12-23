import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseReport, parseTextReport } from '../public/lib/parser.js';
import { buildTree, filterTree, buildTimeline, layoutBuckets, spikeCulprit, noCulprit, clockAt, spikeParts, diffReports, delta, kindOf, verdictOverstates, methodSnippet, spikeSnippet, TOP_LIMIT } from '../public/lib/analysis.js';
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
    'Hotspot report, 2026-12-21 00:00:10\nMeasuring for 30 h 0 min. 1 players.\nSpikes, newest first:\n00:00:05  60 ms, 1 players\n23:59:55  60 ms, 1 players\n23:59:58  60 ms, 1 players'
  );
  assert.deepEqual(buildTimeline(night).items.map((i) => i.t), [-5, -15, -12 - 86400]);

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

const buckets = (...times) => ['Timeline (10 s buckets, oldest first):', 'time      avg ms   max ms  players  gc  spikes', ...times.map((t) => `${t}   16.70     60.0        5   0       1`)];
const spikes = (...times) => ['Spikes, newest first:', ...times.map((t) => `${t}  60 ms, 1 players`)];
const reportOf = (written, ...lines) => parseReport([`Hotspot report, ${written}`, 'Measuring for 30 h 0 min. 1 players.', ...lines.flat()].join('\n'));

test('buckets before and after an idle night both stay visible', () => {
  const night = layoutBuckets(reportOf('2026-12-21 14:00:25', buckets('22:58:00', '22:58:10', '14:00:00', '14:00:10', '14:00:20')));
  assert.deepEqual(night.buckets.map((b) => b.t), [-3720, -3710, 50400, 50410, 50420]);
  assert.equal(night.gaps.length, 1);
  assert.equal(night.gaps[0].seconds, 50400 + 3700);
  assert.ok(night.end - night.start <= 5 * 10 + 10, `gap is cut out: ${night.end - night.start}`);
  assert.ok(night.buckets.every((b, i, all) => i === 0 || b.x > all[i - 1].x), 'still in order');

  const midnight = layoutBuckets(reportOf('2026-12-21 00:00:12', buckets('23:59:50', '00:00:00', '00:00:10')));
  assert.deepEqual(midnight.buckets.map((b) => b.x), [-10, 0, 10]);
  assert.equal(midnight.gaps.length, 0);
});

test('spikes from another day stay out of the buckets of today', () => {
  // The second spike has a time inside the timeline, but the one before it in the list is older.
  const old = layoutBuckets(reportOf('2026-12-21 15:46:00', spikes('15:45:32', '15:45:01', '15:45:33'), buckets('15:45:00', '15:45:10', '15:45:20', '15:45:30')));
  assert.deepEqual(old.spikes.map((s) => [s.index, s.bucket]), [[0, 3], [1, 0]]);

  const dated = reportOf('2026-12-21 15:46:00', spikes('15:45:32', '2026-12-20 15:45:05'), buckets('2026-12-20 15:44:50', '2026-12-21 15:45:30'));
  assert.deepEqual(dated.timeline.map((b) => b.at), ['2026-12-20 15:44:50', '2026-12-21 15:45:30']);
  const layout = layoutBuckets(dated);
  assert.equal(layout.buckets[1].t - layout.buckets[0].t, 86440);
  assert.deepEqual(layout.spikes.map((s) => [s.index, s.bucket]), [[0, 1]], 'yesterday after the first bucket has no place');
  assert.deepEqual(buildTimeline(dated).items.map((i) => i.t), [-28, -86455]);

  // Reports up to 1.3.0 can't say that their newest spike is from yesterday, but its bucket counted none.
  const quiet = buckets('15:45:00', '15:45:10').map((line) => line.replace(/1$/, '0'));
  assert.deepEqual(layoutBuckets(reportOf('2026-12-21 15:46:00', spikes('15:45:05'), quiet)).spikes, []);
});

test('a clock that was set back a second does not move spikes to another day', () => {
  const times = ['15:45:35', '15:45:33', '15:45:34', '15:45:25', '15:45:12'];
  assert.deepEqual(buildTimeline(reportOf('2026-12-21 15:46:00', spikes(...times))).items.map((i) => i.t), [-25, -27, -26, -35, -48]);
});

test('undated times in a report that names its version are from its own day', () => {
  const report = reportOf('2026-12-21 15:46:00', 'Hotspot 1.4.0', spikes('15:45:00', '15:45:40'));
  assert.deepEqual(buildTimeline(report).items.map((i) => i.t), [-60, -20]);
});

test('pasted spikes without a report header use the dates they have', () => {
  const pasted = parseReport(spikes('15:45:32', '2026-12-18 15:45:01').join('\n'));
  const [today, old] = buildTimeline(pasted).items;
  assert.equal(today.t - old.t, 86400 + 31, 'the day of the first is unknown, it is at least one later');
});

test('a date far in the past does not stall the timeline', () => {
  const started = performance.now();
  const many = Array.from({ length: 5000 }, () => '00:00:02');
  const { items } = buildTimeline(reportOf('2026-12-21 15:46:00', spikes('0100-01-01 00:00:01', ...many)));
  assert.ok(performance.now() - started < 1000);
  assert.ok(items[1].t < items[0].t, 'what comes later in the list is older');
});

test('a spike is blamed on a call only if that call filled most of it', () => {
  const spike = (frameMs, ms, measuredMs = ms) => ({ frameMs, budgetMs: 16.7, measuredMs, top: [{ ms, owner: 'A', what: 'A.B' }] });
  assert.equal(spikeCulprit(spike(98, 80)).owner, 'A');
  assert.equal(spikeCulprit(spike(100, 41.7)).owner, 'A');
  assert.equal(spikeCulprit(spike(100, 41.6)), null);
  assert.equal(spikeCulprit(spike(50, 17, 49.5)), null, 'one of three equal calls');
  assert.equal(spikeCulprit(spike(3559, 0.6)), null);
  assert.equal(spikeCulprit(spike(12, 0.1)), null);
  assert.equal(spikeCulprit({ frameMs: 98, budgetMs: 16.7, top: [] }), null);
});

test('a spike without a culprit says why, like the plugin does', () => {
  const spike = (frameMs, ...ms) => ({ frameMs, budgetMs: 16.7, measuredMs: ms.reduce((a, b) => a + b, 0), top: ms.map((t) => ({ ms: t, owner: 'A', what: 'A.B' })) });
  assert.equal(noCulprit(spike(100)), 'nothing Hotspot times ran in it');
  assert.equal(noCulprit(spike(100, 25, 24)), 'no single call stands out');
  assert.equal(noCulprit(spike(3559, 0.6)), "mostly things Hotspot doesn't time");
  assert.equal(noCulprit(spike(17, 0.1)), 'barely longer than a normal frame');
});

test('a report written in idle mode does not take the idle tick rate for a normal frame', () => {
  const report = parseReport(`Tick rate 58.9 of 1 (3600 frames in the last minute)
Spikes, newest first:
20:40:05  500 ms, 1 players
    60.0 ms  A  A.B
    423.3 ms more than a normal frame that Hotspot didn't see (game)`);
  assert.equal(report.summary.targetFrameRate, null);
  assert.equal(spikeCulprit(report.spikes[0]), null);
  assert.equal(noCulprit(report.spikes[0]), "mostly things Hotspot doesn't time");
});
