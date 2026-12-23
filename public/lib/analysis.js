// Everything the viewer computes from a parsed report. No DOM in here, so tests can run it.

export const TOP_LIMIT = 50; // Report.cs lists at most this many probes per report

export function budgetMs(report) {
  return 1000 / (report.summary.targetFrameRate || 60);
}

// ms per second and percent of a tick are the same share: a second is made of whole ticks.
export function tickPercent(msPerSec) {
  return msPerSec / 10;
}

export function kindOf(what) {
  if (what.startsWith('MEC ')) return 'coroutine';
  if (/^(prefix|postfix|finalizer|transpiler) on /.test(what)) return 'patch';
  if (what.includes(' -> ')) return 'event';
  if (/\.(Update|LateUpdate|FixedUpdate)$/.test(what)) return 'component';
  return 'coroutine';
}

export function severity(metric, value, budget = 1000 / 60) {
  if (value === null || value === undefined) return '';
  const limits = {
    msPerSec: [30, 100],
    maxMs: [budget, 50],
    kbPerSec: [1024, 10240],
    frameMs: [50, 100],
    gcPerMinute: [30, 60],
    p99Ms: [budget * 1.5, 50],
    errors: [Infinity, 1],
    offThreadCalls: [1, Infinity],
  }[metric];
  if (!limits) return '';
  if (value >= limits[1]) return 'bad';
  return value >= limits[0] ? 'warn' : '';
}

const sum = (rows, key) => rows.reduce((acc, row) => acc + (row[key] || 0), 0);
const max = (rows, key) => rows.reduce((acc, row) => Math.max(acc, row[key] || 0), 0);
const isTimed = (rows, key) => rows.some((row) => row[key] !== null);

// Something that took a few microseconds was there, but it isn't why the frame was slow.
export const mattersIn = (ms, frameMs) => ms >= Math.max(1, frameMs * 0.1);

// The heaviest call in a spike, if it filled at least half of the time over a normal frame and the
// other timed calls together took no longer. Something always tops the list, even when the game
// itself held the frame up for seconds.
export function spikeCulprit(spike) {
  const lead = spike.top[0];
  if (!lead || !(lead.ms > 0)) return null;
  return lead.ms * 2 >= Math.max(excessMs(spike), spike.measuredMs || 0) ? lead : null;
}

const excessMs = (spike) => Math.max(spike.frameMs - (spike.budgetMs || 0), spike.frameMs * 0.2);

// Why a spike has no culprit, in the plugin's words (NoCulprit in Report.cs).
export function noCulprit(spike) {
  const excess = excessMs(spike);
  const measured = spike.measuredMs || 0;
  if (spike.top.length === 0) return 'nothing Hotspot times ran in it';
  if (measured * 2 >= excess) return 'no single call stands out';
  const unseen = Math.max(0, spike.frameMs - measured - (spike.budgetMs || 0));
  return unseen * 2 > excess ? "mostly things Hotspot doesn't time" : 'barely longer than a normal frame';
}

export function spikesWith(report, owner, what) {
  const hits = [];
  report.spikes.forEach((spike, index) => {
    const ms = spike.top
      .filter((t) => t.owner === owner && (what === undefined || t.what === what))
      .reduce((acc, t) => acc + t.ms, 0);
    if (mattersIn(ms, spike.frameMs)) hits.push({ index, at: spike.at, frameMs: spike.frameMs, ms });
  });
  return hits;
}

export function buildTree(report) {
  // A plain `hotspot` status has no probe table, only the three heaviest things.
  const partial = report.probes.length === 0;
  const methods = (partial ? report.heaviest : report.probes).map((p, index) => ({
    id: `m${index}`,
    kind: kindOf(p.what),
    avgUs: null,
    calls: null,
    kbPerSec: null,
    insideMsPerSec: 0,
    errors: 0,
    offThreadCalls: 0,
    ...p,
  }));

  const byOwner = new Map();
  for (const m of methods) {
    if (!byOwner.has(m.owner)) byOwner.set(m.owner, []);
    byOwner.get(m.owner).push(m);
  }
  const totals = new Map(report.plugins.map((p) => [p.name, p.msPerSec]));
  for (const name of totals.keys()) if (!byOwner.has(name)) byOwner.set(name, []);

  const plugins = [...byOwner].map(([name, rows]) => {
    const listed = sum(rows, 'msPerSec');
    // Every listed row is rounded to 0.01, so small gaps are rounding and not a missing method.
    const rounding = 0.01 * (rows.length + 1);
    const given = totals.get(name);
    const total = given !== undefined && given > listed - rounding ? given : listed;
    const missing = total - listed;
    return {
      name,
      methods: rows,
      msPerSec: total,
      unlistedMsPerSec: missing > rounding ? missing : 0,
      maxMs: rows.length ? max(rows, 'maxMs') : null,
      kbPerSec: rows.length && isTimed(rows, 'kbPerSec') ? sum(rows, 'kbPerSec') : null,
      calls: rows.length && isTimed(rows, 'calls') ? sum(rows, 'calls') : null,
      insideMsPerSec: sum(rows, 'insideMsPerSec'),
      errors: sum(rows, 'errors'),
      offThreadCalls: sum(rows, 'offThreadCalls'),
      spikes: spikesWith(report, name),
      patches: report.patches.find((g) => g.owner === name)?.targets.length ?? 0,
      coroutines: report.entities?.coroutines.find((g) => g.owner === name)?.count ?? 0,
    };
  });

  return {
    plugins,
    methods,
    partial,
    capped: report.probes.length >= TOP_LIMIT,
    totalMsPerSec: sum(plugins, 'msPerSec'),
  };
}

export function sortRows(rows, key, dir = 'desc') {
  const sign = dir === 'asc' ? 1 : -1;
  const text = (row) => row.name ?? row.what;
  return [...rows].sort((a, b) => {
    if (key === 'name') return text(a).localeCompare(text(b)) * sign;
    if (key === 'errors') {
      const d = a.errors - b.errors || a.offThreadCalls - b.offThreadCalls;
      if (d) return d * sign;
    }
    const va = a[key] ?? -1;
    const vb = b[key] ?? -1;
    return (va - vb) * sign || b.msPerSec - a.msPerSec;
  });
}

const hit = (text, query) => text.toLowerCase().includes(query);

export function filterTree(tree, { query = '', plugin = '', sort = 'msPerSec', dir = 'desc' } = {}) {
  const q = query.trim().toLowerCase();
  const plugins = [];
  for (const p of tree.plugins) {
    if (plugin && p.name !== plugin) continue;
    const whole = !q || hit(p.name, q);
    const methods = whole ? p.methods : p.methods.filter((m) => hit(m.what, q));
    if (!whole && methods.length === 0) continue;
    plugins.push({ ...p, methods: sortRows(methods, sort, dir), narrowed: !whole });
  }
  const sorted = sortRows(plugins, sort, dir);
  return { plugins: sorted, methods: sortRows(sorted.flatMap((p) => p.methods), sort, dir) };
}

export function spikeParts(spike) {
  const frame = Math.max(spike.frameMs, 0.1);
  const timed = Math.min(spike.measuredMs || 0, frame);
  const unseen = Math.min(spike.unmeasuredMs || 0, frame - timed);
  const listed = spike.top.reduce((acc, t) => acc + t.ms, 0);
  const other = timed - listed;
  return { frame, timed, unseen, normal: frame - timed - unseen, other: other > 1 ? other : 0 };
}

function secondsOfDay(text) {
  const m = /(\d{2}):(\d{2}):(\d{2})/.exec(text || '');
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

function dayOf(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text || '');
  return m ? Date.UTC(m[1], m[2] - 1, m[3]) / 1000 : null;
}

const DAY = 86400;

// The clock of a server can be set back a little between two spikes.
const CLOCK_SLACK = 2;

// Seconds between each time and the end, for times sorted newest first. Hotspot up to 1.3.0 wrote
// only the time of day, so in those reports the day has to come from the order.
function agesBefore(end, times, sorted) {
  const endClock = secondsOfDay(end);
  const days = times.map(dayOf);
  // Text without a report header has no date of its own, but only earlier days are written out.
  const endDay = dayOf(end) ?? days.reduce((acc, day) => (day === null ? acc : Math.max(acc ?? 0, day + DAY)), null);
  let oldest = 0;
  return times.map((text, i) => {
    const clock = secondsOfDay(text);
    if (clock === null) return null;
    let age;
    if (days[i] !== null && endDay !== null) {
      age = endDay - days[i] + endClock - clock;
    } else {
      age = (((endClock - clock) % DAY) + DAY) % DAY;
      if (DAY - age <= CLOCK_SLACK) age = 0;
      if (sorted && age < oldest - CLOCK_SLACK) age += Math.ceil((oldest - age) / DAY) * DAY;
    }
    oldest = Math.max(oldest, age);
    return age;
  });
}

// Reports that name their version also write the date of every time from another day.
const daysFromOrder = (report) => report.format === 'text' && !report.hotspotVersion;

// Places every spike on a time axis in seconds before the report was written.
export function buildTimeline(report) {
  const items = [];
  const written = secondsOfDay(report.generatedAt) === null ? null : report.generatedAt;
  const end = written ?? report.spikes.map((s) => s.at).find((at) => secondsOfDay(at) !== null) ?? null;
  if (end === null) return { items, start: 0, end: 0, clockEnd: null, windowKnown: false };

  agesBefore(end, report.spikes.map((s) => s.at), daysFromOrder(report)).forEach((age, index) => {
    const spike = report.spikes[index];
    if (age !== null) items.push({ index, spike, t: 0 - age, ...spikeParts(spike) });
  });

  const oldest = items.reduce((acc, i) => Math.min(acc, i.t), 0);
  const windowKnown = written !== null && report.summary.seconds > 0;
  const start = Math.min(windowKnown ? -report.summary.seconds : oldest - 5, oldest);
  return { items, start, end: windowKnown ? 0 : 5, clockEnd: secondsOfDay(end), windowKnown };
}

// A server that idles overnight leaves hours between two buckets. Drawn to scale they would
// squeeze the measured minutes into a few pixels, so long gaps shrink to a fixed share.
const LONG_GAP = 120;
const GAP_SHARE = 0.04;

// Lays out the frame time buckets and the spikes inside them. `t` counts seconds from midnight of
// the day the report was written, `x` is the same without the cut out part of long gaps.
export function layoutBuckets(report) {
  const step = Math.max(1, report.timelineBucketSeconds || 10);
  const rows = report.timeline.filter((b) => secondsOfDay(b.at) !== null);
  if (rows.length === 0) return null;

  const end = secondsOfDay(report.generatedAt) === null ? rows[rows.length - 1].at : report.generatedAt;
  const clockEnd = secondsOfDay(end);
  const ages = agesBefore(end, rows.map((b) => b.at).reverse(), !report.hotspotVersion).reverse();
  const gapWidth = Math.max(step, rows.length * step * GAP_SHARE);

  const gaps = [];
  let cut = 0;
  let previousEnd = null;
  const buckets = rows.map((b, i) => {
    const t = clockEnd - ages[i];
    const idle = previousEnd === null ? 0 : t - previousEnd;
    if (idle > Math.max(LONG_GAP, gapWidth * 2)) {
      gaps.push({ x: previousEnd - cut + gapWidth / 2, seconds: idle });
      cut += idle - gapWidth;
    }
    previousEnd = t + step;
    return { ...b, t, x: t - cut, spikeIndexes: [] };
  });

  const spikes = [];
  agesBefore(end, report.spikes.map((s) => s.at), daysFromOrder(report)).forEach((age, index) => {
    if (age === null) return;
    const t = clockEnd - age;
    // The clock is read once for the bucket and again for the spike, so it can be just past the edge.
    // A bucket that counted no spikes shows that the time belongs to another day.
    const bucket = buckets.findLastIndex((b) => b.spikes !== 0 && b.t <= t && t < b.t + step + 2);
    if (bucket < 0) return;
    buckets[bucket].spikeIndexes.push(index);
    spikes.push({ index, bucket, spike: report.spikes[index] });
  });

  return { step, buckets, spikes, gaps, start: buckets[0].x, end: buckets[buckets.length - 1].x + step };
}

export function clockAt(timeline, t) {
  const s = (((Math.round(timeline.clockEnd + t) % DAY) + DAY) % DAY);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

// The plugin's verdict names the longest timed call of the last spike, even if that call was
// a tiny part of it.
export function verdictOverstates(report) {
  const last = report.spikes[0];
  if (!last || !last.top.length || !report.verdict?.includes(last.top[0].what)) return false;
  return spikeParts(last).unseen > last.top[0].ms;
}

export function spikesPerMinute(report) {
  const { slowFrames, seconds } = report.summary;
  return slowFrames !== null && seconds > 0 ? (slowFrames / seconds) * 60 : null;
}

// Below these steps a difference says more about rounding and luck than about the code.
const NOISE = {
  msPerSec: [0.05, 0.05],
  maxMs: [1, 0.1],
  kbPerSec: [5, 0.1],
};

export function delta(metric, before, after) {
  if (before === null || before === undefined || after === null || after === undefined) return { diff: null, trend: '' };
  const diff = after - before;
  const [abs, rel] = NOISE[metric] ?? [0, 0];
  const real = Math.abs(diff) > Math.max(abs, rel * Math.max(before, after)) + 1e-9;
  return { diff, trend: !real ? 'same' : diff > 0 ? 'worse' : 'better' };
}

function mergeByName(methods) {
  const map = new Map();
  for (const m of methods) {
    const seen = map.get(m.what);
    if (!seen) {
      map.set(m.what, { ...m });
      continue;
    }
    seen.msPerSec += m.msPerSec;
    seen.maxMs = Math.max(seen.maxMs, m.maxMs);
    seen.kbPerSec = seen.kbPerSec === null || m.kbPerSec === null ? null : seen.kbPerSec + m.kbPerSec;
  }
  return map;
}

function diffRow(before, after, incomplete) {
  const a = before ?? (incomplete.before ? null : { msPerSec: 0, maxMs: 0, kbPerSec: 0 });
  const b = after ?? (incomplete.after ? null : { msPerSec: 0, maxMs: 0, kbPerSec: 0 });
  const row = { before: before ?? null, after: after ?? null };
  for (const key of ['msPerSec', 'maxMs', 'kbPerSec']) row[key] = delta(key, a?.[key], b?.[key]);
  if (!before) row.status = incomplete.before ? 'not listed before' : 'new';
  else if (!after) row.status = incomplete.after ? 'not listed after' : 'gone';
  else row.status = '';
  const trends = [row.msPerSec.trend, row.maxMs.trend, row.kbPerSec.trend];
  row.changed = trends.some((t) => t === 'worse' || t === 'better') || (row.status !== '' && trends.every((t) => t === ''));
  row.weight = Math.abs(row.msPerSec.diff ?? 0);
  return row;
}

export function diffReports(before, after) {
  const a = buildTree(before);
  const b = buildTree(after);
  // A report that stops after its 50 heaviest rows can't prove that a method is gone.
  const incomplete = { before: a.capped || a.partial, after: b.capped || b.partial };
  const names = [...new Set([...a.plugins, ...b.plugins].map((p) => p.name))];

  const plugins = names.map((name) => {
    const pa = a.plugins.find((p) => p.name === name);
    const pb = b.plugins.find((p) => p.name === name);
    const ma = mergeByName(pa?.methods ?? []);
    const mb = mergeByName(pb?.methods ?? []);
    const methods = [...new Set([...ma.keys(), ...mb.keys()])]
      .map((what) => ({ what, kind: kindOf(what), ...diffRow(ma.get(what), mb.get(what), incomplete) }))
      .sort((x, y) => y.weight - x.weight || x.what.localeCompare(y.what));
    const row = diffRow(pa, pb, incomplete);
    return { name, methods, ...row, changed: row.changed || methods.some((m) => m.changed) };
  });
  plugins.sort((x, y) => y.weight - x.weight || x.name.localeCompare(y.name));

  const s = before.summary;
  const t = after.summary;
  const line = (label, x, y, digits, moreIsWorse, rel, abs) => {
    if (x === null || y === null || x === undefined || y === undefined) return { label, before: x ?? null, after: y ?? null, digits, diff: null, trend: '' };
    const diff = y - x;
    const real = Math.abs(diff) > Math.max(abs, rel * Math.max(Math.abs(x), Math.abs(y)));
    const trend = !real || moreIsWorse === null ? 'same' : diff > 0 === moreIsWorse ? 'worse' : 'better';
    return { label, before: x, after: y, digits, diff, trend };
  };
  const summary = [
    line('TPS', s.tps, t.tps, 1, false, 0.01, 0.2),
    line('MSPT avg', s.avgMs, t.avgMs, 2, true, 0.01, 0.1),
    line('MSPT p99', s.p99Ms, t.p99Ms, 2, true, 0.05, 0.5),
    line('Worst frame', s.worstMs, t.worstMs, 0, true, 0.1, 5),
    line('Spikes/min', spikesPerMinute(before), spikesPerMinute(after), 1, true, 0.1, 0.1),
    line('Alloc KB/s', s.allocKbPerSec, t.allocKbPerSec, 0, true, 0.1, 20),
    line('GC/min', s.gcPerMinute, t.gcPerMinute, 1, true, 0.1, 0.5),
    line('Players', s.players, t.players, 0, null, 0, 0),
  ];

  const notes = [];
  if (before.gameVersion !== after.gameVersion) notes.push(`Different game versions: ${before.gameVersion ?? 'unknown'} and ${after.gameVersion ?? 'unknown'}.`);
  if (s.players !== null && t.players !== null && Math.abs(s.players - t.players) > Math.max(2, 0.2 * Math.max(s.players, t.players)))
    notes.push(`Player counts differ (${s.players} and ${t.players}), so load is not the same.`);
  if (s.seconds > 0 && t.seconds > 0 && Math.max(s.seconds, t.seconds) > 2 * Math.min(s.seconds, t.seconds))
    notes.push('Measured for very different lengths of time. A longer run has more chances for a high max ms.');
  if (incomplete.before || incomplete.after) notes.push('At least one report lists only its heaviest methods, so a missing method is marked "not listed" instead of new or gone.');

  return { plugins, summary, notes };
}

function fence(lines) {
  return '```\n' + lines.filter((l) => l !== null).join('\n').replaceAll('```', "'''") + '\n```';
}

function contextLines(report, link) {
  const s = report.summary;
  const server = [
    s.tps !== null && s.targetFrameRate ? `TPS ${s.tps.toFixed(1)}/${s.targetFrameRate}` : null,
    s.players !== null ? `${s.players} players` : null,
    s.durationText ? `measured ${s.durationText}` : null,
  ].filter(Boolean);
  const versions = [report.gameVersion && `SL ${report.gameVersion}`, report.labApiVersion && `LabAPI ${report.labApiVersion}`].filter(Boolean);
  return [server.join(', ') || null, versions.join(', ') || null, link || null];
}

const num = (v, digits) => v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

function costLine(row) {
  return [
    `${num(row.msPerSec, 2)} ms/s (${num(tickPercent(row.msPerSec), 1)}% of tick)`,
    row.maxMs !== null ? `max ${num(row.maxMs, 1)} ms` : null,
    row.avgUs !== null && row.avgUs !== undefined ? `avg ${num(row.avgUs, 1)} us` : null,
    row.calls !== null ? `${num(row.calls, 0)} calls` : null,
    row.kbPerSec !== null ? `${num(row.kbPerSec, 0)} KB/s` : null,
  ]
    .filter(Boolean)
    .join(', ');
}

function flagLine(row) {
  const flags = [];
  if (row.insideMsPerSec > 0) flags.push(`+${num(row.insideMsPerSec, 2)} ms/s in timed calls inside`);
  if (row.errors > 0) flags.push(`${row.errors} ${row.errors === 1 ? 'error' : 'errors'}`);
  if (row.offThreadCalls > 0) flags.push(`${row.offThreadCalls} calls off the main thread`);
  return flags.length ? flags.join(', ') : null;
}

function spikeLine(report, hits) {
  if (!hits.length) return null;
  const worst = hits.reduce((a, b) => (b.ms > a.ms ? b : a));
  return `Part of ${hits.length} of ${report.spikes.length} recorded spikes, most in ${worst.at}: ${num(worst.ms, 1)} of ${num(worst.frameMs, 0)} ms`;
}

export function methodSnippet(report, m, link) {
  return fence([`${m.owner}  ${m.what}`, costLine(m), flagLine(m), spikeLine(report, spikesWith(report, m.owner, m.what)), '', ...contextLines(report, link)]);
}

export function pluginSnippet(report, p, link) {
  const top = sortRows(p.methods, 'msPerSec').slice(0, 5);
  return fence([
    p.name,
    costLine(p),
    flagLine(p),
    spikeLine(report, p.spikes),
    '',
    ...top.map((m) => `${num(m.msPerSec, 2).padStart(8)} ms/s, max ${num(m.maxMs, 1)} ms  ${m.what}${flagLine(m) ? `  [${flagLine(m)}]` : ''}`),
    top.length ? '' : null,
    ...contextLines(report, link),
  ]);
}

export function spikeSnippet(report, spike, link) {
  const parts = spikeParts(spike);
  return fence([
    `Spike at ${spike.at}: ${num(spike.frameMs, 0)} ms, ${spike.players} players${spike.gc ? ', garbage collection ran' : ''}${spike.allocatedKb > 0 ? `, ${num(spike.allocatedKb, 0)} KB allocated` : ''}`,
    ...spike.top.map((t) => `${num(t.ms, 1).padStart(8)} ms  ${t.owner}  ${t.what}`),
    parts.other ? `${num(parts.other, 1).padStart(8)} ms  other timed calls` : null,
    `${num(parts.unseen, 1).padStart(8)} ms  not seen by Hotspot`,
    spike.live ? `live: ${spike.live}` : null,
    '',
    ...contextLines(report, link),
  ]);
}

export function diffSnippet(name, row, link) {
  const part = (key, label, digits) => {
    const x = row.before?.[key];
    const y = row.after?.[key];
    const d = row[key].diff;
    const show = (v) => (v === null || v === undefined ? '-' : num(v, digits));
    return `${label.padEnd(7)} ${show(x)} -> ${show(y)}${d === null ? '' : ` (${d > 0 ? '+' : ''}${num(d, digits)})`}`;
  };
  return fence([`${name}${row.status ? ` (${row.status})` : ''}`, part('msPerSec', 'ms/s', 2), part('maxMs', 'max ms', 1), part('kbPerSec', 'KB/s', 0), link || null]);
}
