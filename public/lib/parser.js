// Hotspot report parser for both `report-*.txt` (plus RA console snippets)
// and structured `schema: 1` JSON payloads.
// Zero dependencies, safe for browser and Cloudflare Worker runtimes.

import { spikeCulprit, verdictOverstates } from './analysis.js';

export const SCHEMA_VERSION = 1;

// Times from an earlier day than the report carry their date.
const CLOCK = '(?:\\d{4}-\\d{2}-\\d{2} )?\\d{2}:\\d{2}:\\d{2}';
const SPIKE_LINE = new RegExp(`^(${CLOCK})\\s{2,}(\\d+(?:\\.\\d+)?)\\s*ms,\\s*(\\d+)\\s+players(.*)$`);
const TIMELINE_ROW = new RegExp(`^(${CLOCK})\\s+(\\d+(?:\\.\\d+)?)\\s+(\\d+(?:\\.\\d+)?)\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)$`);
const COMMA_ROW = new RegExp(`^\\s*${CLOCK}\\s+\\d+,\\d`, 'm');

function toNumber(value, fallback = 0) {
  const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  return Number.isFinite(n) ? n : fallback;
}

export function parseDurationSeconds(text) {
  if (!text) return 0;
  let total = 0;
  const hours = text.match(/(\d+(?:\.\d+)?)\s*h\b/i);
  const mins = text.match(/(\d+(?:\.\d+)?)\s*min\b/i);
  const secs = text.match(/(\d+(?:\.\d+)?)\s*s\b/i);
  if (hours) total += toNumber(hours[1]) * 3600;
  if (mins) total += toNumber(mins[1]) * 60;
  if (secs) total += toNumber(secs[1]);
  return total;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(toNumber(seconds)));
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h} h ${m} min`;
  }
  if (s >= 60) {
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m} min ${rem} s`;
  }
  return `${s} s`;
}

function classifyVerdict(text) {
  if (!text) return 'unknown';
  const lower = text.toLowerCase();
  if (lower.startsWith('lagging')) return 'lagging';
  if (lower.startsWith('stuttering')) return 'stuttering';
  if (lower.startsWith('running smoothly')) return 'smooth';
  return 'unknown';
}

function createEmptyReport(format) {
  return {
    schema: SCHEMA_VERSION,
    format,
    generatedAt: null,
    gameVersion: null,
    labApiVersion: null,
    hotspotVersion: null,
    verdict: null,
    verdictLevel: 'unknown',
    summary: {
      seconds: 0,
      durationText: null,
      players: null,
      tps: null,
      targetFrameRate: null,
      framesFilled: null,
      avgMs: null,
      p95Ms: null,
      p99Ms: null,
      worstMs: null,
      slowFrames: null,
      managedMemoryMb: null,
      gcCollections: null,
      allocKbPerSec: null,
      gcPerMinute: null,
      eventHandlers: null,
      timedMethods: null,
      live: null,
    },
    plugins: [],
    topOrder: null,
    heaviest: [],
    probes: [],
    spikes: [],
    timeline: [],
    timelineBucketSeconds: 10,
    entities: null,
    patches: [],
    threads: {
      available: null,
      message: null,
      windowSeconds: null,
      totalCount: null,
      rows: [],
    },
    network: null,
    warnings: [],
  };
}

function parseTopRow(line) {
  // Format from Report.cs:
  // $"{p.SelfMs / seconds,7:0.00} {avg,9:0.0} {p.MaxMs,8:0.0} {p.Calls,9} {p.HeapBytes / seconds / 1024,7:0}  {p.Owner}  {p.What}"
  // Optional suffixes:
  // "  [+1.22 ms/s in timed calls inside]"
  // "  [1 errors]"
  // "  [5 calls off the main thread]"
  const match = line.match(
    /^\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+)\s+(-?\d+(?:\.\d+)?)\s{2,}(.+)$/
  );
  if (!match) return null;

  let rest = match[6].trimEnd();
  let insideMsPerSec = 0;
  let errors = 0;
  let offThreadCalls = 0;

  // Strip trailing bracketed tags from right to left.
  while (true) {
    const offMatch = rest.match(/\s{2,}\[(\d+)\s+calls off the main thread\]$/);
    if (offMatch) {
      offThreadCalls = Number(offMatch[1]);
      rest = rest.slice(0, offMatch.index);
      continue;
    }
    const errMatch = rest.match(/\s{2,}\[(\d+)\s+errors?\]$/);
    if (errMatch) {
      errors = Number(errMatch[1]);
      rest = rest.slice(0, errMatch.index);
      continue;
    }
    const insideMatch = rest.match(/\s{2,}\[\+(\d+(?:\.\d+)?)\s+ms\/s in timed calls inside\]$/);
    if (insideMatch) {
      insideMsPerSec = toNumber(insideMatch[1]);
      rest = rest.slice(0, insideMatch.index);
      continue;
    }
    break;
  }

  let owner = 'Unknown';
  let what = rest;
  const splitIdx = rest.indexOf('  ');
  if (splitIdx !== -1) {
    owner = rest.slice(0, splitIdx).trim();
    what = rest.slice(splitIdx + 2).trim();
  }

  return {
    msPerSec: toNumber(match[1]),
    avgUs: toNumber(match[2]),
    maxMs: toNumber(match[3]),
    calls: Number(match[4]),
    kbPerSec: toNumber(match[5]),
    owner,
    what,
    insideMsPerSec,
    errors,
    offThreadCalls,
  };
}

function parseSpikeEntry(line) {
  const m = line.match(/^\s+(\d+(?:\.\d+)?)\s+ms\s{2,}(.+)$/);
  if (!m) return null;
  const rest = m[2].trim();
  const splitIdx = rest.indexOf('  ');
  return {
    ms: toNumber(m[1]),
    owner: splitIdx !== -1 ? rest.slice(0, splitIdx).trim() : 'Unknown',
    what: splitIdx !== -1 ? rest.slice(splitIdx + 2).trim() : rest,
  };
}

function finalizeReport(report) {
  // Derive plugins breakdown from probes if not explicitly present
  if (report.plugins.length === 0 && report.probes.length > 0) {
    const byOwner = new Map();
    for (const p of report.probes) {
      byOwner.set(p.owner, (byOwner.get(p.owner) || 0) + p.msPerSec);
    }
    report.plugins = [...byOwner.entries()]
      .map(([name, msPerSec]) => ({ name, msPerSec: Number(msPerSec.toFixed(2)) }))
      .sort((a, b) => b.msPerSec - a.msPerSec);
  }

  // Up to 1.4.0 a report written in idle mode names idle's tick rate, usually 1, as the target. The
  // frames in it ran at the normal rate, which that report doesn't say.
  const { tps, targetFrameRate } = report.summary;
  if (tps !== null && targetFrameRate > 0 && tps > targetFrameRate * 2) report.summary.targetFrameRate = null;

  // Derive verdict level
  if (report.verdict) {
    report.verdictLevel = classifyVerdict(report.verdict);
  } else if (report.summary.tps !== null && report.summary.targetFrameRate) {
    if (report.summary.framesFilled >= 60 && report.summary.tps < report.summary.targetFrameRate * 0.95) {
      report.verdictLevel = 'lagging';
      report.verdict = `Lagging: ${report.summary.tps.toFixed(1)} of ${report.summary.targetFrameRate} ticks/s.`;
    } else if ((report.summary.slowFrames || 0) > 0 || report.spikes.length > 0) {
      report.verdictLevel = 'stuttering';
      report.verdict = `Stuttering: ${report.summary.slowFrames ?? report.spikes.length} slow frame(s) recorded.`;
    } else {
      report.verdictLevel = 'smooth';
      report.verdict = 'Running smoothly.';
    }
  }

  // -1 is a server without a tick limit. It has no normal frame to subtract from a spike.
  const unlimited = report.summary.targetFrameRate !== null && report.summary.targetFrameRate <= 0;
  if (unlimited) report.summary.targetFrameRate = null;

  for (const spike of report.spikes) {
    if (unlimited) {
      spike.budgetMs ??= 0;
    } else if (spike.budgetMs === null || spike.budgetMs === undefined) {
      spike.budgetMs = report.summary.targetFrameRate
        ? Number((1000 / report.summary.targetFrameRate).toFixed(2))
        : 16.67;
    }
    if (spike.measuredMs === null || spike.measuredMs === undefined) {
      const listed = spike.top.reduce((acc, item) => acc + toNumber(item.ms), 0);
      // A report names only the five heaviest calls of a spike. The plugin computes
      // unmeasured = frame - measured - budget, so the full sum can be recovered from it.
      const implied = spike.unmeasuredMs > 0 ? spike.frameMs - spike.budgetMs - spike.unmeasuredMs : 0;
      // The frame time is printed without decimals, so anything within 1 ms is rounding.
      spike.measuredMs = Number((implied > listed + 1 ? implied : listed).toFixed(1));
    }
  }

  return report;
}

// Text copied from the server console carries a timestamp on the first line of every message
// and the same width of indentation on the rest.
function stripConsolePrefix(lines) {
  const prefix = /^\[\d{4}-\d\d-\d\d [\d:.]+(?: [+-]\d\d:\d\d)?\] /;
  if (!lines.some((line) => prefix.test(line))) return lines;
  let width = 0;
  const out = [];
  for (const line of lines) {
    const m = line.match(prefix);
    if (m) {
      width = m[0].length;
      const rest = line.slice(width);
      if (!rest.startsWith('>>> ')) out.push(rest);
    } else {
      const indent = line.length - line.trimStart().length;
      out.push(line.slice(Math.min(width, indent)));
    }
  }
  return out;
}

// The plugin formats numbers with the server's culture, so a German host writes 58,9.
function normalizeDecimals(text) {
  const usesComma = /^\s*(?:Tick rate|Frame time avg) \d+,\d/m.test(text) || /^\s*\d+,\d\d\s+\d+,\d\s+\d+,\d\s/m.test(text) || /^\s*\d+,\d\d? ms(?:\/s)?[, ]/m.test(text) || COMMA_ROW.test(text);
  return usesComma ? text.replace(/(\d),(?=\d)/g, '$1.') : text;
}

export function parseTextReport(rawText) {
  if (typeof rawText !== 'string') {
    throw new Error('Report input must be a string.');
  }
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) {
    throw new Error('Report is empty.');
  }

  const lines = normalizeDecimals(stripConsolePrefix(normalized.split('\n')).join('\n')).split('\n');
  const report = createEmptyReport('text');
  let section = 'header';
  let currentSpike = null;
  let currentPatchGroup = null;
  let entitySub = null;
  let currentCoroOwner = null;
  let captureStarted = null;
  let recognizedSignals = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      if (section === 'plugins' || section === 'heaviest' || section === 'top' || section === 'network') {
        section = 'body';
      }
      continue;
    }

    // Header lines
    let m;
    if ((m = trimmed.match(/^Hotspot report,\s*(.+)$/))) {
      report.generatedAt = m[1].trim();
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Hotspot (\d+(?:\.\d+)+)$/))) {
      report.hotspotVersion = m[1];
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Game\s+(.+?),\s*LabAPI\s+(.+)$/))) {
      report.gameVersion = m[1].trim();
      report.labApiVersion = m[2].trim();
      recognizedSignals++;
      continue;
    }

    // Verdict line
    if (/^(Lagging:|Stuttering:|Running smoothly\.)/.test(trimmed) && !report.verdict) {
      report.verdict = trimmed;
      report.verdictLevel = classifyVerdict(trimmed);
      recognizedSignals++;
      continue;
    }

    // Section headers
    if (trimmed === 'Main thread time per second, by plugin:') {
      section = 'plugins';
      recognizedSignals++;
      continue;
    }
    if (trimmed === 'Heaviest single things:') {
      section = 'heaviest';
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Most expensive over\s+(.+?)(?:,\s*by\s+(ms\/s|max ms|KB\/s|calls))?:$/))) {
      section = 'top';
      report.topOrder = m[2] || 'ms/s';
      if (!report.summary.durationText) {
        report.summary.durationText = m[1].trim();
        report.summary.seconds = parseDurationSeconds(m[1]);
      }
      recognizedSignals++;
      continue;
    }
    if (trimmed === 'Nothing measured yet.') {
      section = 'body';
      recognizedSignals++;
      continue;
    }
    if (/^ms\/s\s+avg us\s+max ms\s+calls\s+KB\/s\s+plugin \/ what$/.test(trimmed)) {
      section = 'top';
      recognizedSignals++;
      continue;
    }
    if (trimmed === 'Spikes, newest first:') {
      section = 'spikes';
      currentSpike = null;
      recognizedSignals++;
      continue;
    }
    if (trimmed === 'No spikes yet.') {
      section = 'body';
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Timeline \((\d+)\s*s buckets, oldest first\):$/))) {
      section = 'timeline';
      report.timelineBucketSeconds = Number(m[1]);
      recognizedSignals++;
      continue;
    }
    if (section === 'timeline' && /^time\s+avg ms\s+max ms\s+players\s+gc\s+spikes$/.test(trimmed)) {
      continue;
    }
    if (trimmed === 'Objects and coroutines:') {
      section = 'entities';
      entitySub = 'counts';
      report.entities = { counts: [], pickups: [], toys: [], coroutines: [] };
      recognizedSignals++;
      continue;
    }
    if (/^Right now(?:, change since the round started in brackets)?:$/.test(trimmed)) {
      section = 'entities';
      entitySub = 'counts';
      if (!report.entities) {
        report.entities = { counts: [], pickups: [], toys: [], coroutines: [] };
      }
      recognizedSignals++;
      continue;
    }
    if (trimmed === 'Harmony patches:') {
      section = 'patches';
      currentPatchGroup = null;
      recognizedSignals++;
      continue;
    }
    if (trimmed === 'No Harmony patches found.') {
      section = 'body';
      recognizedSignals++;
      continue;
    }
    if (trimmed === "CPU per thread isn't available on this system.") {
      section = 'threads';
      report.threads.available = false;
      report.threads.message = trimmed;
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^(\d+)\s+threads,\s+CPU over the last\s+(\d+(?:\.\d+)?)\s*s\s*\(100% = one full core\):$/))) {
      section = 'threads';
      report.threads.available = Number(m[1]) > 0;
      report.threads.totalCount = Number(m[1]);
      report.threads.windowSeconds = toNumber(m[2]);
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Last network capture, started (.+):$/))) {
      captureStarted = m[1];
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Outgoing traffic over\s+(\d+(?:\.\d+)?)\s*s(?: \(still recording\))?,\s+(\d+(?:\.\d+)?)\s*KB\/s in total:$/))) {
      section = 'network';
      report.network = {
        startedAt: captureStarted,
        seconds: toNumber(m[1]),
        totalKbPerSec: toNumber(m[2]),
        rows: [],
      };
      captureStarted = null;
      recognizedSignals++;
      continue;
    }
    if (trimmed.startsWith('More: hotspot ')) {
      section = 'body';
      continue;
    }
    if (trimmed.startsWith('A count that keeps growing over a round')) {
      section = 'body';
      continue;
    }

    // Summary key-value lines (can appear in header/body)
    if ((m = trimmed.match(/^(?:Hotspot,\s*)?[Mm]easuring for\s+(.+?)\.\s+(\d+)\s+players\.$/))) {
      report.summary.durationText = m[1].trim();
      report.summary.seconds = parseDurationSeconds(m[1]);
      report.summary.players = Number(m[2]);
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Tick rate\s+(\d+(?:\.\d+)?)\s+of\s+(-?\d+)(?:\s+\((\d+)\s+frames in the last minute\))?$/))) {
      report.summary.tps = toNumber(m[1]);
      report.summary.targetFrameRate = Number(m[2]);
      if (m[3] !== undefined) report.summary.framesFilled = Number(m[3]);
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Frame time avg\s+(\d+(?:\.\d+)?)\s*ms,\s*p95\s+(\d+(?:\.\d+)?)\s*ms,\s*p99\s+(\d+(?:\.\d+)?)\s*ms,\s*worst ever\s+(\d+(?:\.\d+)?)\s*ms$/))) {
      report.summary.avgMs = toNumber(m[1]);
      report.summary.p95Ms = toNumber(m[2]);
      report.summary.p99Ms = toNumber(m[3]);
      report.summary.worstMs = toNumber(m[4]);
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Spikes over the threshold:\s+(\d+)$/))) {
      report.summary.slowFrames = Number(m[1]);
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Managed memory\s+(\d+)\s*MB,\s*(\d+)\s+garbage collections since start$/))) {
      report.summary.managedMemoryMb = Number(m[1]);
      report.summary.gcCollections = Number(m[2]);
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Heap grows by about\s+(-?\d+(?:\.\d+)?)\s*KB\/s,\s*(\d+(?:\.\d+)?)\s+collections per minute$/))) {
      report.summary.allocKbPerSec = toNumber(m[1]);
      report.summary.gcPerMinute = toNumber(m[2]);
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Watching\s+(\d+)\s+event handlers(?:\s+and\s+(\d+)\s+methods)?$/))) {
      report.summary.eventHandlers = Number(m[1]);
      report.summary.timedMethods = m[2] !== undefined ? Number(m[2]) : 0;
      recognizedSignals++;
      continue;
    }
    if ((m = trimmed.match(/^Live:\s+(.+)$/))) {
      report.summary.live = m[1].trim();
      recognizedSignals++;
      continue;
    }

    // Section-specific parsing
    if (section === 'plugins') {
      if ((m = line.match(/^\s*(\d+(?:\.\d+)?)\s*ms\/s\s{2,}(.+)$/))) {
        report.plugins.push({
          msPerSec: toNumber(m[1]),
          name: m[2].trim(),
        });
        continue;
      }
    }

    if (section === 'heaviest') {
      if ((m = line.match(/^\s*(\d+(?:\.\d+)?)\s*ms\/s,\s*max\s+(\d+(?:\.\d+)?)\s*ms\s{2,}(.+)$/))) {
        const rest = m[3].trim();
        const idx = rest.indexOf('  ');
        report.heaviest.push({
          msPerSec: toNumber(m[1]),
          maxMs: toNumber(m[2]),
          owner: idx !== -1 ? rest.slice(0, idx).trim() : 'Unknown',
          what: idx !== -1 ? rest.slice(idx + 2).trim() : rest,
        });
        continue;
      }
    }

    if (section === 'top') {
      const row = parseTopRow(line);
      if (row) {
        report.probes.push(row);
        continue;
      }
    }

    if (section === 'spikes' || SPIKE_LINE.test(trimmed)) {
      const spikeHeader = line.match(SPIKE_LINE);
      if (spikeHeader) {
        section = 'spikes';
        const tail = spikeHeader[4] || '';
        const gc = /garbage collection ran/i.test(tail);
        const allocMatch = tail.match(/(\d+)\s*KB allocated/i);
        currentSpike = {
          at: spikeHeader[1],
          frameMs: toNumber(spikeHeader[2]),
          players: Number(spikeHeader[3]),
          gc,
          allocatedKb: allocMatch ? Number(allocMatch[1]) : 0,
          measuredMs: null,
          unmeasuredMs: 0,
          budgetMs: null,
          live: null,
          top: [],
        };
        report.spikes.push(currentSpike);
        recognizedSignals++;
        continue;
      }
      if (currentSpike && /^\s+/.test(line)) {
        const unmeasured = trimmed.match(/^(\d+(?:\.\d+)?)\s*ms more than a normal frame/);
        if (unmeasured) {
          currentSpike.unmeasuredMs = toNumber(unmeasured[1]);
          continue;
        }
        const liveLine = trimmed.match(/^live:\s+(.+)$/);
        if (liveLine) {
          currentSpike.live = liveLine[1].trim();
          continue;
        }
        const entry = parseSpikeEntry(line);
        if (entry) {
          currentSpike.top.push(entry);
          continue;
        }
      }
    }

    if (section === 'timeline') {
      if ((m = trimmed.match(TIMELINE_ROW))) {
        report.timeline.push({
          at: m[1],
          avgMs: toNumber(m[2]),
          maxMs: toNumber(m[3]),
          players: Number(m[4]),
          gc: Number(m[5]),
          spikes: Number(m[6]),
        });
        recognizedSignals++;
        continue;
      }
    }

    if (section === 'entities' && report.entities) {
      if (trimmed === 'Pickups by item:') {
        entitySub = 'pickups';
        continue;
      }
      if (trimmed === 'Toys by kind:') {
        entitySub = 'toys';
        continue;
      }
      if (trimmed === 'Coroutines by plugin:') {
        entitySub = 'coroutines';
        currentCoroOwner = null;
        continue;
      }
      if (entitySub === 'counts') {
        if ((m = line.match(/^\s*(\d+)(?:\s*\(([+-]?\d+)\))?\s{2,}(.+)$/))) {
          report.entities.counts.push({
            count: Number(m[1]),
            delta: m[2] !== undefined ? Number(m[2]) : null,
            name: m[3].trim(),
          });
          continue;
        }
      } else if (entitySub === 'pickups' || entitySub === 'toys') {
        if ((m = line.match(/^\s*(\d+)\s{2,}(.+)$/))) {
          report.entities[entitySub].push({
            count: Number(m[1]),
            name: m[2].trim(),
          });
          continue;
        }
      } else if (entitySub === 'coroutines') {
        // Owner line has 2 spaces after count; nested coroutine line has 4 spaces after count.
        const nested = line.match(/^\s*(\d+)\s{4,}(.+)$/);
        if (nested && currentCoroOwner) {
          currentCoroOwner.items.push({
            count: Number(nested[1]),
            what: nested[2].trim(),
          });
          continue;
        }
        const ownerLine = line.match(/^\s*(\d+)\s{2,3}(.+)$/);
        if (ownerLine) {
          currentCoroOwner = {
            count: Number(ownerLine[1]),
            owner: ownerLine[2].trim(),
            items: [],
          };
          report.entities.coroutines.push(currentCoroOwner);
          continue;
        }
      }
    }

    if (section === 'patches') {
      const groupMatch = line.match(/^([^:\s][^:]*):\s+(\d+)\s+patch(?:es)?$/);
      if (groupMatch) {
        currentPatchGroup = {
          owner: groupMatch[1].trim(),
          count: Number(groupMatch[2]),
          targets: [],
        };
        report.patches.push(currentPatchGroup);
        continue;
      }
      if (currentPatchGroup && /^\s{2,}/.test(line)) {
        const targetMatch = trimmed.match(/^(.+?)\s+\((prefix|postfix|transpiler|finalizer)\)$/);
        if (targetMatch) {
          currentPatchGroup.targets.push({
            method: targetMatch[1].trim(),
            kind: targetMatch[2],
          });
        } else {
          currentPatchGroup.targets.push({ method: trimmed, kind: 'patch' });
        }
        continue;
      }
    }

    if (section === 'threads') {
      const threadMatch = line.match(/^\s*(\d+(?:\.\d+)?)%\s+(\d+)\s*(.*)$/);
      if (threadMatch) {
        report.threads.available = true;
        report.threads.rows.push({
          percent: toNumber(threadMatch[1]),
          id: Number(threadMatch[2]),
          name: (threadMatch[3] || '').trim() || `thread-${threadMatch[2]}`,
        });
        continue;
      }
    }

    if (section === 'network' && report.network) {
      if (/^KB\/s\s+sent\/s\s+message/.test(trimmed)) {
        continue;
      }
      const netMatch = line.match(/^\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(.+)$/);
      if (netMatch) {
        report.network.rows.push({
          kbPerSec: toNumber(netMatch[1]),
          sentPerSec: toNumber(netMatch[2]),
          message: netMatch[3].trim(),
        });
        continue;
      }
    }
  }

  if (recognizedSignals === 0) {
    throw new Error('Input does not look like a Hotspot report.');
  }

  return finalizeReport(report);
}

export function parseJsonReport(input) {
  const data = typeof input === 'string' ? JSON.parse(input) : input;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('JSON report must be an object.');
  }
  if (data.schema !== SCHEMA_VERSION) {
    throw new Error(`Unsupported report schema: ${String(data.schema)} (expected ${SCHEMA_VERSION}).`);
  }

  const report = createEmptyReport('json');
  report.generatedAt = typeof data.generatedAt === 'string' ? data.generatedAt : null;
  report.gameVersion = typeof data.gameVersion === 'string' ? data.gameVersion : null;
  report.labApiVersion = typeof data.labApiVersion === 'string' ? data.labApiVersion : null;
  report.hotspotVersion = typeof data.hotspotVersion === 'string' ? data.hotspotVersion : null;
  report.verdict = typeof data.verdict === 'string' ? data.verdict : null;

  const s = data.summary && typeof data.summary === 'object' ? data.summary : {};
  report.summary.seconds = toNumber(s.seconds, 0);
  report.summary.durationText = typeof s.durationText === 'string' ? s.durationText : formatDuration(report.summary.seconds);
  report.summary.players = s.players !== undefined && s.players !== null ? toNumber(s.players) : null;
  report.summary.targetFrameRate = s.targetFrameRate !== undefined && s.targetFrameRate !== null ? toNumber(s.targetFrameRate) : null;
  report.summary.avgMs = s.avgMs !== undefined && s.avgMs !== null ? toNumber(s.avgMs) : null;
  report.summary.tps =
    s.tps !== undefined && s.tps !== null
      ? toNumber(s.tps)
      : report.summary.avgMs > 0
        ? Number((1000 / report.summary.avgMs).toFixed(1))
        : null;
  report.summary.framesFilled = s.framesFilled !== undefined && s.framesFilled !== null ? toNumber(s.framesFilled) : null;
  report.summary.p95Ms = s.p95Ms !== undefined && s.p95Ms !== null ? toNumber(s.p95Ms) : null;
  report.summary.p99Ms = s.p99Ms !== undefined && s.p99Ms !== null ? toNumber(s.p99Ms) : null;
  report.summary.worstMs = s.worstMs !== undefined && s.worstMs !== null ? toNumber(s.worstMs) : null;
  report.summary.slowFrames = s.slowFrames !== undefined && s.slowFrames !== null ? toNumber(s.slowFrames) : null;
  report.summary.managedMemoryMb = s.managedMemoryMb !== undefined && s.managedMemoryMb !== null ? toNumber(s.managedMemoryMb) : null;
  report.summary.gcCollections = s.gcCollections !== undefined && s.gcCollections !== null ? toNumber(s.gcCollections) : null;
  report.summary.allocKbPerSec = s.allocKbPerSec !== undefined && s.allocKbPerSec !== null ? toNumber(s.allocKbPerSec) : null;
  report.summary.gcPerMinute = s.gcPerMinute !== undefined && s.gcPerMinute !== null ? toNumber(s.gcPerMinute) : null;
  report.summary.eventHandlers = s.eventHandlers !== undefined && s.eventHandlers !== null ? toNumber(s.eventHandlers) : null;
  report.summary.timedMethods = s.timedMethods !== undefined && s.timedMethods !== null ? toNumber(s.timedMethods) : null;
  report.summary.live = typeof s.live === 'string' ? s.live : null;

  if (Array.isArray(data.plugins)) {
    report.plugins = data.plugins
      .filter((p) => p && typeof p.name === 'string')
      .map((p) => ({ name: p.name, msPerSec: toNumber(p.msPerSec) }))
      .sort((a, b) => b.msPerSec - a.msPerSec);
  }

  if (Array.isArray(data.probes)) {
    report.probes = data.probes
      .filter((p) => p && typeof p.what === 'string')
      .map((p) => ({
        owner: typeof p.owner === 'string' ? p.owner : 'Unknown',
        what: p.what,
        msPerSec: toNumber(p.msPerSec),
        avgUs: toNumber(p.avgUs),
        maxMs: toNumber(p.maxMs),
        calls: toNumber(p.calls || 0),
        kbPerSec: toNumber(p.kbPerSec),
        insideMsPerSec: toNumber(p.insideMsPerSec),
        errors: toNumber(p.errors || 0),
        offThreadCalls: toNumber(p.offThreadCalls || 0),
      }));
  }

  if (Array.isArray(data.spikes)) {
    report.spikes = data.spikes
      .filter((sp) => sp && typeof sp === 'object')
      .map((sp) => ({
        at: typeof sp.at === 'string' ? sp.at : '',
        frameMs: toNumber(sp.frameMs),
        measuredMs: sp.measuredMs !== undefined ? toNumber(sp.measuredMs) : null,
        unmeasuredMs: toNumber(sp.unmeasuredMs),
        budgetMs: sp.budgetMs !== undefined ? toNumber(sp.budgetMs) : null,
        players: toNumber(sp.players || 0),
        gc: Boolean(sp.gc),
        allocatedKb: toNumber(sp.allocatedKb || 0),
        live: typeof sp.live === 'string' ? sp.live : null,
        top: Array.isArray(sp.top)
          ? sp.top
              .filter((t) => t && typeof t.what === 'string')
              .map((t) => ({
                ms: toNumber(t.ms),
                owner: typeof t.owner === 'string' ? t.owner : 'Unknown',
                what: t.what,
              }))
          : [],
      }));
  }

  if (Array.isArray(data.timeline)) {
    if (data.timelineBucketSeconds !== undefined) {
      report.timelineBucketSeconds = Math.max(1, toNumber(data.timelineBucketSeconds, 10));
    }
    report.timeline = data.timeline
      .filter((b) => b && typeof b.at === 'string')
      .map((b) => ({
        at: b.at,
        avgMs: toNumber(b.avgMs),
        maxMs: toNumber(b.maxMs),
        players: toNumber(b.players || 0),
        gc: toNumber(b.gc || 0),
        spikes: toNumber(b.spikes || 0),
      }));
  }

  if (data.entities && typeof data.entities === 'object') {
    report.entities = {
      counts: Array.isArray(data.entities.counts)
        ? data.entities.counts.filter(Boolean).map((c) => ({
            name: String(c.name || ''),
            count: toNumber(c.count || 0),
            delta: c.delta !== undefined && c.delta !== null ? toNumber(c.delta) : null,
          }))
        : [],
      pickups: Array.isArray(data.entities.pickups)
        ? data.entities.pickups.filter(Boolean).map((p) => ({ name: String(p.name || ''), count: toNumber(p.count || 0) }))
        : [],
      toys: Array.isArray(data.entities.toys)
        ? data.entities.toys.filter(Boolean).map((t) => ({ name: String(t.name || ''), count: toNumber(t.count || 0) }))
        : [],
      coroutines: Array.isArray(data.entities.coroutines)
        ? data.entities.coroutines.filter(Boolean).map((c) => ({
            owner: String(c.owner || 'Unknown'),
            count: toNumber(c.count || 0),
            items: Array.isArray(c.items)
              ? c.items.filter(Boolean).map((it) => ({ what: String(it.what || ''), count: toNumber(it.count || 0) }))
              : [],
          }))
        : [],
    };
  }

  if (Array.isArray(data.patches)) {
    report.patches = data.patches
      .filter((g) => g && typeof g.owner === 'string')
      .map((g) => {
        const targets = Array.isArray(g.targets)
          ? g.targets.filter(Boolean).map((t) =>
              typeof t === 'string'
                ? { method: t, kind: 'patch' }
                : { method: String(t.method || ''), kind: String(t.kind || 'patch') }
            )
          : [];
        return { owner: g.owner, count: targets.length, targets };
      });
  }

  if (data.threads && typeof data.threads === 'object') {
    report.threads = {
      available: Boolean(data.threads.available),
      message: typeof data.threads.message === 'string' ? data.threads.message : null,
      windowSeconds: data.threads.windowSeconds !== undefined ? toNumber(data.threads.windowSeconds) : null,
      totalCount: data.threads.totalCount !== undefined ? toNumber(data.threads.totalCount) : null,
      rows: Array.isArray(data.threads.rows)
        ? data.threads.rows.filter(Boolean).map((r) => ({
            percent: toNumber(r.percent),
            id: toNumber(r.id || 0),
            name: String(r.name || ''),
          }))
        : [],
    };
  }

  if (data.network && typeof data.network === 'object' && Array.isArray(data.network.rows)) {
    report.network = {
      startedAt: typeof data.network.startedAt === 'string' ? data.network.startedAt : null,
      seconds: toNumber(data.network.seconds),
      totalKbPerSec: toNumber(data.network.totalKbPerSec),
      rows: data.network.rows.filter(Boolean).map((r) => ({
        kbPerSec: toNumber(r.kbPerSec),
        sentPerSec: toNumber(r.sentPerSec),
        message: String(r.message || ''),
      })),
    };
  }

  return finalizeReport(report);
}

export function parseReport(rawInput) {
  if (typeof rawInput === 'object' && rawInput !== null) {
    return parseJsonReport(rawInput);
  }
  if (typeof rawInput !== 'string') {
    throw new Error('Expected report text or JSON object.');
  }
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Report is empty.');
  }
  if (trimmed.startsWith('{')) {
    return parseJsonReport(trimmed);
  }
  return parseTextReport(trimmed);
}

const VERDICT_LABEL = { smooth: 'Running smoothly', stuttering: 'Stuttering', lagging: 'Lagging' };

// The browser tab and link previews both use this.
export function reportTitle(report) {
  const { tps, targetFrameRate, players } = report.summary;
  const parts = [VERDICT_LABEL[report.verdictLevel] || 'Hotspot report'];
  if (tps !== null) parts.push(`${tps.toFixed(1)}${targetFrameRate ? `/${targetFrameRate}` : ''} TPS`);
  if (players !== null) parts.push(`${players} ${players === 1 ? 'player' : 'players'}`);
  return parts.join(' · ');
}

// Reports up to 1.3.0 blame the heaviest call of the last spike, however little of it that was.
export const OVERSTATED = "But most of that frame was time Hotspot didn't see.";

export function buildDiscordSummary(report) {
  const lines = [];
  const header = [
    'Hotspot summary',
    report.gameVersion ? `SL ${report.gameVersion}` : null,
    report.labApiVersion ? `LabAPI ${report.labApiVersion}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  lines.push(header);
  if (report.verdict) lines.push(verdictOverstates(report) ? `${report.verdict} ${OVERSTATED}` : report.verdict);

  const s = report.summary;
  const stats = [];
  if (s.tps !== null && s.targetFrameRate) stats.push(`TPS ${s.tps.toFixed(1)}/${s.targetFrameRate}`);
  if (s.avgMs !== null) {
    let ft = `Frame avg ${s.avgMs.toFixed(2)} ms`;
    if (s.p99Ms !== null) ft += ` (p99 ${s.p99Ms.toFixed(2)} ms`;
    if (s.worstMs !== null) ft += `, worst ${Math.round(s.worstMs)} ms)`;
    else if (s.p99Ms !== null) ft += ')';
    stats.push(ft);
  }
  if (s.players !== null) stats.push(`${s.players} players`);
  if (s.durationText) stats.push(`window ${s.durationText}`);
  if (stats.length) lines.push(stats.join(' | '));

  const mem = [];
  if (s.managedMemoryMb !== null) mem.push(`Heap ${s.managedMemoryMb} MB`);
  if (s.allocKbPerSec !== null) mem.push(`+${Math.round(s.allocKbPerSec)} KB/s`);
  if (s.gcPerMinute !== null) mem.push(`${s.gcPerMinute.toFixed(1)} GC/min`);
  if (s.slowFrames !== null) mem.push(`${s.slowFrames} spikes`);
  if (mem.length) lines.push(mem.join(' | '));

  if (report.plugins.length > 0) {
    lines.push('');
    lines.push('By plugin:');
    for (const p of report.plugins.slice(0, 5)) {
      lines.push(`  ${p.msPerSec.toFixed(2).padStart(7)} ms/s  ${p.name}`);
    }
  }

  if (report.probes.length > 0) {
    lines.push('');
    lines.push('Top probes:');
    for (const p of report.probes.slice(0, 5)) {
      const flags = [];
      if (p.errors > 0) flags.push(`${p.errors} errors`);
      if (p.offThreadCalls > 0) flags.push(`${p.offThreadCalls} off-thread`);
      const suffix = flags.length ? ` [${flags.join(', ')}]` : '';
      lines.push(`  ${p.msPerSec.toFixed(2).padStart(7)} ms/s (max ${p.maxMs.toFixed(1)} ms)  ${p.owner}  ${p.what}${suffix}`);
    }
  }

  if (report.spikes.length > 0) {
    const worst = [...report.spikes].sort((a, b) => b.frameMs - a.frameMs)[0];
    const lead = spikeCulprit(worst);
    const culprit = lead ? `${lead.owner} ${lead.what} (${lead.ms.toFixed(1)} ms)` : 'no single call to blame';
    lines.push('');
    lines.push(`Worst spike: ${Math.round(worst.frameMs)} ms at ${worst.at} (${worst.players} players${worst.gc ? ', GC' : ''}) -> ${culprit}`);
  }

  return '```\n' + lines.join('\n').replaceAll('```', "'''") + '\n```';
}
