import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReport, parseTextReport, parseJsonReport, buildDiscordSummary } from '../public/lib/parser.js';
import { DEMO_REPORT_TEXT } from '../public/demo-report.js';

const FULL_SERVER_REPORT = `Hotspot report, 2026-12-20 20:40:12
Game 15.0.0-public-beta-1, LabAPI 2.0.0

Lagging: the server makes 52.1 of 60 ticks a second. The last slow frame was mostly HotspotLab (ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted).

Measuring for 41 s. 3 players.
Tick rate 52.1 of 60 (2136 frames in the last minute)
Frame time avg 19.19 ms, p95 21.40 ms, p99 88.20 ms, worst ever 4018 ms
Spikes over the threshold: 3
Managed memory 162 MB, 88 garbage collections since start
Heap grows by about 1420 KB/s, 22.5 collections per minute
Watching 7 event handlers and 1 methods
Live: 850 networked objects, 2 ragdolls, 415 pickups, 0 toys, 33 coroutines

Main thread time per second, by plugin:
   106.58 ms/s  HotspotLab
     0.82 ms/s  SCP:SL

Heaviest single things:
   106.58 ms/s, max 4000.3 ms  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted

Most expensive over 41 s:
   ms/s    avg us   max ms     calls    KB/s  plugin / what
 106.58  400030.0   4000.3         1       0  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted
   0.82     110.5      1.4       304       0  SCP:SL  PlayerList._RefreshTitleLoop

Spikes, newest first:
20:40:09  4018 ms, 3 players, garbage collection ran, 1024 KB allocated
    4000.3 ms  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted
    1.0 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)
    live: 850 networked objects, 2 ragdolls, 415 pickups, 0 toys, 33 coroutines

Objects and coroutines:
Right now, change since the round started in brackets:
     850 (+23)    networked objects
       2 (+2)     ragdolls
     415 (+10)    pickups
       0 (0)      admin toys
      33 (+30)    coroutines

Coroutines by plugin:
      30  HotspotLab
      28    LabPlugin.Parked
       2    LabPlugin.BusyLoop
       3  SCP:SL

Harmony patches:
Hotspot: 3 patches
    LabEvent.Add (prefix)
    LabEvent.Remove (prefix)
    Timing.RunCoroutineInternal (prefix)
HotspotLab: 1 patches
    NetworkServer.NetworkLateUpdate (postfix)

CPU per thread isn't available on this system.
`;

test('parses a full SL 15.0 text report with spikes, entities, patches and Windows threads note', () => {
  const rich = parseReport(FULL_SERVER_REPORT);
  assert.equal(rich.format, 'text');
  assert.equal(rich.generatedAt, '2026-12-20 20:40:12');
  assert.ok(rich.gameVersion.startsWith('15.0'));
  assert.equal(rich.labApiVersion, '2.0.0');
  assert.equal(rich.verdictLevel, 'lagging');
  assert.equal(rich.summary.players, 3);
  assert.equal(rich.summary.tps, 52.1);
  assert.equal(rich.summary.targetFrameRate, 60);
  assert.equal(rich.summary.worstMs, 4018);
  assert.equal(rich.summary.eventHandlers, 7);
  assert.equal(rich.summary.timedMethods, 1);
  assert.equal(rich.probes.length, 2);
  assert.equal(rich.probes[0].owner, 'HotspotLab');
  assert.equal(rich.probes[0].msPerSec, 106.58);
  assert.equal(rich.spikes.length, 1);
  assert.equal(rich.spikes[0].frameMs, 4018);
  assert.equal(rich.spikes[0].top[0].ms, 4000.3);
  assert.ok(rich.entities);
  assert.equal(rich.entities.counts.length, 5);
  assert.equal(rich.entities.counts[0].delta, 23);
  assert.equal(rich.entities.coroutines.length, 2);
  assert.equal(rich.entities.coroutines[0].owner, 'HotspotLab');
  assert.equal(rich.entities.coroutines[0].items.length, 2);
  assert.equal(rich.patches.length, 2);
  assert.equal(rich.threads.available, false);
});

test('parses HotspotLab README snippets (top with errors, spikes, network)', () => {
  const topSnippet = `Most expensive over 11 s:
   ms/s    avg us   max ms     calls    KB/s  plugin / what
  20.87     507.5      0.7      1329       0  HotspotLab  BusyComponent.Update
  13.04     303.5      0.7      1389       0  HotspotLab  LabPlugin.BusyLoop
   2.75   12679.2     88.0         7       0  HotspotLab  ServerEvents.CommandExecuted -> LabPlugin.OnCommandExecuted  [+1.22 ms/s in timed calls inside]  [1 errors]
   2.27      52.8      9.3      1389    3643  HotspotLab  LabPlugin.AllocLoop
   0.00       0.0      0.0         0       0  HotspotLab  ServerEvents.PlayerJoined -> LabPlugin.Worker  [5 calls off the main thread]`;

  const parsed = parseTextReport(topSnippet);
  assert.equal(parsed.probes.length, 5);
  assert.equal(parsed.probes[2].insideMsPerSec, 1.22);
  assert.equal(parsed.probes[2].errors, 1);
  assert.equal(parsed.probes[3].kbPerSec, 3643);
  assert.equal(parsed.probes[4].offThreadCalls, 5);
  assert.equal(parsed.plugins.length, 1);
  assert.equal(parsed.plugins[0].name, 'HotspotLab');

  const netSnippet = `Outgoing traffic over 15 s, 40.0 KB/s in total:
     KB/s   sent/s  message (sent/s counts every player a message went to)
    39.42     1797 FpcPositionMessage
     0.42       61 SubroutineMessage
     0.12       60 TimeSnapshotMessage`;

  const netParsed = parseTextReport(netSnippet);
  assert.ok(netParsed.network);
  assert.equal(netParsed.network.totalKbPerSec, 40.0);
  assert.equal(netParsed.network.rows.length, 3);
  assert.equal(netParsed.network.rows[0].message, 'FpcPositionMessage');
});

test('parses built-in demo report and builds compact Discord summary', () => {
  const demo = parseReport(DEMO_REPORT_TEXT);
  assert.equal(demo.verdictLevel, 'stuttering');
  assert.equal(demo.summary.players, 24);
  assert.equal(demo.probes.length, 15);
  assert.equal(demo.spikes.length, 4);
  assert.equal(demo.threads.available, true);
  assert.equal(demo.threads.rows.length, 7);

  const summary = buildDiscordSummary(demo);
  assert.ok(summary.startsWith('```\nHotspot summary'));
  assert.ok(summary.includes('TPS 58.9/60'));
  assert.ok(summary.includes('HotspotLab'));
  assert.ok(summary.includes('Worst spike: 144 ms'));
});

test('parses and validates schema v1 JSON reports', () => {
  const v1 = {
    schema: 1,
    generatedAt: '2026-12-20T20:40:12Z',
    gameVersion: '15.0.0-public-beta-1',
    labApiVersion: '2.0.0',
    hotspotVersion: '1.1.0',
    summary: {
      seconds: 60,
      players: 18,
      targetFrameRate: 60,
      avgMs: 20.0,
      p95Ms: 22.4,
      p99Ms: 31.0,
      worstMs: 112,
      framesFilled: 3000,
      slowFrames: 2,
      managedMemoryMb: 192,
      gcCollections: 40,
      allocKbPerSec: 1200,
      gcPerMinute: 12.5,
      eventHandlers: 14,
      timedMethods: 2,
    },
    probes: [
      {
        owner: 'TestPlugin',
        what: 'PlayerEvents.Joined -> Handler.OnJoined',
        msPerSec: 14.5,
        avgUs: 450.2,
        maxMs: 88.4,
        calls: 20,
        kbPerSec: 128,
        errors: 2,
        offThreadCalls: 1,
      },
    ],
    spikes: [
      {
        at: '20:40:01',
        frameMs: 112,
        unmeasuredMs: 12.5,
        players: 18,
        gc: true,
        allocatedKb: 4096,
        top: [{ ms: 88.4, owner: 'TestPlugin', what: 'PlayerEvents.Joined -> Handler.OnJoined' }],
      },
    ],
    patches: [{ owner: 'TestPlugin', targets: [{ method: 'NetworkServer.Update', kind: 'postfix' }] }],
    threads: {
      available: true,
      windowSeconds: 10,
      totalCount: 1,
      rows: [{ percent: 45.2, id: 1001, name: 'SCPSL (main)' }],
    },
  };

  const parsed = parseReport(JSON.stringify(v1));
  assert.equal(parsed.format, 'json');
  assert.equal(parsed.summary.tps, 50);
  assert.equal(parsed.verdictLevel, 'lagging');
  assert.equal(parsed.plugins.length, 1);
  assert.equal(parsed.plugins[0].name, 'TestPlugin');
  assert.equal(parsed.probes[0].errors, 2);
  assert.equal(parsed.probes[0].offThreadCalls, 1);
  assert.equal(parsed.spikes[0].measuredMs, 88.4);

  assert.throws(() => parseJsonReport({ schema: 99 }), /Unsupported report schema/);
  assert.throws(() => parseReport('hello world not a report'), /does not look like a Hotspot report/);
});

test('parseTextReport parses Timeline 10 s buckets and keeps legacy reports working', () => {
  const withTimeline = [
    'Hotspot report, 2026-12-21 13:15:00',
    'Game 15.0.0, LabAPI 2.0.0',
    '',
    'Running smoothly.',
    '',
    'Measuring for 5 min 0 s. 14 players.',
    'Tick rate 59.8 of 60 (3600 frames in the last minute)',
    'Frame time avg 16.72 ms, p95 18.10 ms, p99 22.40 ms, worst ever 86 ms',
    '',
    'Spikes, newest first:',
    '13:10:30  86 ms, 14 players, garbage collection ran',
    '    12.0 ms  DemoPlugin  PlayerEvents.Joined -> OnJoined',
    '    57.3 ms more than a normal frame that Hotspot didn\'t see (game, physics, network, patches, Unity components)',
    '',
    'Timeline (10 s buckets, oldest first):',
    'time      avg ms   max ms  players  gc  spikes',
    '13:10:20   16.68     21.4       12   0       0',
    '13:10:30   17.45     86.0       14   1       1',
  ].join('\n');

  const parsed = parseReport(withTimeline);
  assert.equal(parsed.timelineBucketSeconds, 10);
  assert.equal(parsed.timeline.length, 2);
  assert.deepEqual(parsed.timeline[0], { at: '13:10:20', avgMs: 16.68, maxMs: 21.4, players: 12, gc: 0, spikes: 0 });
  assert.deepEqual(parsed.timeline[1], { at: '13:10:30', avgMs: 17.45, maxMs: 86.0, players: 14, gc: 1, spikes: 1 });

  // German comma decimals
  const german = withTimeline.replace(/16\.68/g, '16,68').replace(/21\.4/g, '21,4').replace(/59\.8/g, '59,8').replace(/16\.72/g, '16,72');
  const parsedDe = parseReport(german);
  assert.equal(parsedDe.timeline[0].avgMs, 16.68);
  assert.equal(parsedDe.timeline[0].maxMs, 21.4);

  // JSON v1 report with timeline
  const jsonTl = parseReport(
    JSON.stringify({
      schema: 1,
      summary: { seconds: 30, targetFrameRate: 60 },
      timelineBucketSeconds: 10,
      timeline: [{ at: '13:10:20', avgMs: 16.7, maxMs: 22.1, players: 12, gc: 1, spikes: 0 }],
    })
  );
  assert.equal(jsonTl.timelineBucketSeconds, 10);
  assert.equal(jsonTl.timeline.length, 1);
  assert.equal(jsonTl.timeline[0].gc, 1);
});

test('reads the Hotspot version and the network capture inside a report', () => {
  const r = parseReport(
    [
      'Hotspot report, 2026-12-21 13:15:00',
      'Hotspot 1.4.0',
      'Game 15.0.0, LabAPI 2.0.0',
      '',
      'Running smoothly.',
      '',
      'Last network capture, started 13:10:05:',
      'Outgoing traffic over 15 s, 40.0 KB/s in total:',
      '     KB/s   sent/s  message (sent/s counts every player a message went to)',
      '    39.42     1797 FpcPositionMessage',
      '',
      'Harmony patches:',
      'Lab: 1 patches',
      '    A.B (prefix)',
    ].join('\n')
  );
  assert.equal(r.hotspotVersion, '1.4.0');
  assert.equal(r.labApiVersion, '2.0.0');
  assert.equal(r.network.startedAt, '13:10:05');
  assert.equal(r.network.rows.length, 1);
  assert.equal(r.patches.length, 1);
});

test('the summary does not repeat a wrong blame from older reports', () => {
  const r = parseReport(
    [
      'Hotspot report, 2026-12-21 13:15:00',
      'Stuttering: 1 slow frame since measuring started, the last at 13:14:50 (3559 ms). Mostly HotspotLab (LabPlugin.Parked).',
      'Tick rate 60.0 of 60 (600 frames in the last minute)',
      'Spikes, newest first:',
      '13:14:50  3559 ms, 20 players',
      '    0.6 ms  HotspotLab  LabPlugin.Parked',
      "    3541.7 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)",
    ].join('\n')
  );
  const summary = buildDiscordSummary(r);
  assert.match(summary, /Parked\)\. But most of that frame was time Hotspot didn't see\./);
  assert.match(summary, /Worst spike: 3559 ms at 13:14:50 \(20 players\) -> no single call to blame/);
});

test('a server without a tick limit has no normal frame', () => {
  const report = parseReport(`Measuring for 60 s. 5 players.
Tick rate 200.0 of -1 (3600 frames in the last minute)

Spikes, newest first:
20:40:05  60 ms, 5 players
    25.0 ms  PluginA  PluginA.Loop
    2.0 ms  PluginB  PluginB.Loop
    33.0 ms more than a normal frame that Hotspot didn't see (game, physics, network, patches, Unity components)`);
  assert.equal(report.summary.tps, 200);
  assert.equal(report.summary.targetFrameRate, null);
  assert.equal(report.summary.framesFilled, 3600);
  assert.equal(report.spikes[0].budgetMs, 0);
  assert.equal(report.spikes[0].measuredMs, 27);
});
