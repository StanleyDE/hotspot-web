import { el, svg, replace, fmt } from './lib/dom.js';
import { buildTimeline, clockAt, budgetMs, mattersIn } from './lib/analysis.js';

const HEIGHT = 148;
const PAD = { top: 20, right: 12, bottom: 22, left: 44 };
const GAP = 2;

function niceStep(span, target, steps) {
  return steps.find((s) => span / s <= target) ?? steps[steps.length - 1];
}

// One frame can be a hundred times longer than the rest. Cutting it off keeps the others
// readable; the cut column gets a break mark and its real value.
function chooseTop(items, budget) {
  const values = items.map((i) => i.frame).sort((a, b) => a - b);
  const longest = values[values.length - 1] ?? 0;
  const typical = values[Math.floor((values.length - 1) * 0.75)] ?? 0;
  const top = values.length > 1 && longest > typical * 4 ? typical * 1.6 : longest * 1.08;
  return Math.max(top, budget * 3);
}

export function spikeChart(report, { selected, isDimmed, onSelect }) {
  if (Array.isArray(report.timeline) && report.timeline.length > 0) {
    return timelineChart(report, { selected, isDimmed, onSelect });
  }
  const timeline = buildTimeline(report);
  const budget = budgetMs(report);
  const plot = el('div', { className: 'chart-plot' });
  const tip = el('div', { className: 'tip', hidden: true });
  const root = el(
    'section',
    { className: 'chart', 'aria-label': 'Slow frames over time' },
    el(
      'div',
      { className: 'chart-head' },
      el('h2', null, 'Slow frames'),
      el(
        'div',
        { className: 'legend' },
        el('span', null, el('i', { className: 'key key-timed' }), 'Timed by Hotspot'),
        el('span', null, el('i', { className: 'key key-unseen' }), 'Not seen'),
        el('span', null, el('i', { className: 'key key-normal' }), 'Normal frame'),
        report.spikes.some((s) => s.gc) ? el('span', null, el('i', { className: 'key key-gc' }), 'Garbage collection') : null
      )
    ),
    el('div', { className: 'chart-body' }, plot, tip)
  );

  if (timeline.items.length === 0) {
    const text = report.spikes.length
      ? 'The spikes in this report carry no time, so they can only be listed.'
      : report.summary.slowFrames > 0
        ? `${fmt(report.summary.slowFrames)} slow frames were counted, but this text doesn't include their details. Run hotspot spikes or hotspot report.`
        : 'No frame went over the spike threshold while measuring.';
    replace(plot, el('p', { className: 'empty' }, text));
    return root;
  }

  const top = chooseTop(timeline.items, budget);
  let active = -1;
  let marks = [];
  let plotColumns = [];
  const byTime = [...timeline.items].sort((a, b) => a.t - b.t || b.index - a.index);

  function draw(width) {
    const inner = { w: width - PAD.left - PAD.right, h: HEIGHT - PAD.top - PAD.bottom };
    const bar = byTime.length > inner.w / 12 ? 4 : 8;
    const span = Math.max(timeline.end - timeline.start, 1);
    const x = (t) => PAD.left + bar / 2 + ((t - timeline.start) / span) * (inner.w - bar);
    const y = (ms) => PAD.top + inner.h - (Math.min(ms, top) / top) * inner.h;
    const base = y(0);

    const yStep = niceStep(top, 3.5, [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 50000]);
    const grid = [];
    for (let v = 0; v <= top; v += yStep) {
      grid.push(svg('line', { className: 'grid', x1: PAD.left, x2: width - PAD.right, y1: y(v), y2: y(v) }));
      if (v === 0 || Math.abs(y(v) - y(budget)) > 11) grid.push(svg('text', { className: 'tick', x: PAD.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, fmt(v)));
    }

    const tStep = niceStep(span, inner.w / 92, [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 43200, 86400]);
    const first = Math.ceil((timeline.clockEnd + timeline.start) / tStep) * tStep - timeline.clockEnd;
    for (let t = first; t <= timeline.end; t += tStep) {
      const px = x(t);
      if (px < PAD.left + 14 || px > width - PAD.right - 20) continue;
      const label = clockAt(timeline, t);
      grid.push(svg('text', { className: 'tick', x: px, y: HEIGHT - 6, 'text-anchor': 'middle' }, tStep % 60 ? label : label.slice(0, 5)));
    }

    // Several slow frames in one second share a timestamp. They sit side by side in the
    // order they happened; pushed ones stay close to their second.
    let last = -Infinity;
    marks = byTime.map((item) => {
      const px = Math.max(x(item.t), last + bar + GAP);
      last = px;
      return { ...item, px };
    });
    const overflow = last - (width - PAD.right - bar / 2);
    if (overflow > 0) {
      let limit = width - PAD.right - bar / 2;
      for (let i = marks.length - 1; i >= 0 && marks[i].px > limit; i--) {
        marks[i].px = limit;
        limit -= bar + GAP;
      }
    }

    const longest = marks.reduce((a, b) => (b.frame > a.frame ? b : a));
    const columns = marks.map((m, i) => {
      const left = m.px - bar / 2;
      const cut = m.frame > top;
      const scale = cut ? top / m.frame : 1;
      const parts = [
        ['normal', m.normal],
        ['timed', m.timed],
        ['unseen', m.unseen],
      ];
      let from = 0;
      const rects = parts
        .filter(([, ms]) => ms * scale > top / inner.h)
        .map(([name, ms]) => {
          const y0 = y(from);
          from += ms * scale;
          const y1 = y(from);
          return svg('rect', { className: `seg-${name}`, x: left, width: bar, y: y1, height: Math.max(1, y0 - y1 - (y0 === base ? 0 : 1)) });
        });
      const head = y(m.frame);
      const classes = ['column', m.index === selected ? 'selected' : '', isDimmed(m.spike) ? 'dim' : '', i === active ? 'active' : ''];
      return svg(
        'g',
        { className: classes.filter(Boolean).join(' ') },
        rects,
        cut ? svg('path', { className: 'cut', d: `M${left - 3} ${head + 10}l${bar + 6} -5M${left - 3} ${head + 14}l${bar + 6} -5` }) : null,
        m.spike.gc ? svg('path', { className: 'gc', d: `M${m.px} ${head - 11}l4 4l-4 4l-4 -4z` }) : null,
        cut || m === longest || m.index === selected
          ? svg('text', { className: 'value', x: Math.min(width - PAD.right - 14, Math.max(PAD.left + 14, m.px)), y: head - (m.spike.gc ? 14 : 5), 'text-anchor': 'middle' }, fmt(m.frame))
          : null,
        m.index === selected ? svg('path', { className: 'pointer', d: `M${m.px - 4} ${base + 6}l4 -5l4 5z` }) : null
      );
    });

    replace(
      plot,
      svg(
        'svg',
        {
          viewBox: `0 0 ${width} ${HEIGHT}`,
          width,
          height: HEIGHT,
          tabindex: 0,
          role: 'application',
          'aria-label': `${marks.length} slow frames, the longest ${fmt(longest.frame)} ms. Left and right arrow move between them, Enter opens one.`,
          onPointermove: (e) => activate(nearest(e)),
          onPointerleave: () => activate(-1),
          onBlur: () => activate(-1),
          onClick: (e) => {
            const i = nearest(e);
            if (i >= 0) onSelect(marks[i].index);
          },
          onKeydown: onKey,
        },
        grid,
        columns,
        svg('line', { className: 'budget', x1: PAD.left, x2: width - PAD.right, y1: y(budget), y2: y(budget) }),
        svg('text', { className: 'tick budget-label', x: PAD.left + 6, y: y(budget) - 5, 'text-anchor': 'start' }, `${fmt(budget, 1)} ms budget`)
      )
    );
    plotColumns = columns;
  }

  function nearest(e) {
    const box = plot.getBoundingClientRect();
    const px = e.clientX - box.left;
    let best = -1;
    let distance = 28;
    marks.forEach((m, i) => {
      const d = Math.abs(m.px - px);
      if (d < distance) {
        best = i;
        distance = d;
      }
    });
    return best;
  }

  function onKey(e) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const step = e.key === 'ArrowRight' ? 1 : -1;
      activate(active < 0 ? (step > 0 ? 0 : marks.length - 1) : Math.min(marks.length - 1, Math.max(0, active + step)));
    } else if ((e.key === 'Enter' || e.key === ' ') && active >= 0) {
      e.preventDefault();
      onSelect(marks[active].index);
    }
  }

  function activate(i) {
    if (i === active) return;
    plotColumns[active]?.classList.remove('active');
    active = i;
    plot.classList.toggle('hit', i >= 0);
    tip.hidden = i < 0;
    if (i < 0) return;
    plotColumns[i].classList.add('active');
    const m = marks[i];
    const lead = m.spike.top[0];
    replace(
      tip,
      el('div', { className: 'tip-head' }, el('strong', null, `${fmt(m.frame)} ms`), el('span', null, `${m.spike.at}, ${fmt(m.spike.players)} players`)),
      row('timed', m.timed, 'timed by Hotspot'),
      row('unseen', m.unseen, 'not seen'),
      row('normal', m.normal, 'normal frame'),
      m.spike.gc ? el('div', { className: 'tip-row' }, el('i', { className: 'key key-gc' }), el('span', null, 'garbage collection ran')) : null,
      lead && mattersIn(lead.ms, m.frame) ? el('div', { className: 'tip-lead' }, el('span', { className: 'code' }, lead.what), el('span', null, `${lead.owner}, ${fmt(lead.ms, 1)} ms`)) : null
    );
    const width = plot.clientWidth;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(0, Math.min(width - half * 2, m.px - half))}px`;
  }

  const row = (name, ms, label) => el('div', { className: 'tip-row' }, el('i', { className: `key key-${name}` }), el('strong', null, `${fmt(ms, 1)} ms`), el('span', null, label));

  let drawn = 0;
  const observer = new ResizeObserver(() => {
    const width = Math.floor(plot.clientWidth);
    if (!root.isConnected) return observer.disconnect();
    if (width > 0 && width !== drawn) {
      drawn = width;
      draw(width);
    }
  });
  observer.observe(plot);

  root.appendChild(
    el(
      'p',
      { className: 'note' },
      `Only frames over the spike threshold are in a report, so the gaps are normal frames and not missing data. Dashed line: ${fmt(budget, 1)} ms per tick.`
    )
  );
  return root;
}

function parseClockSec(hms) {
  const m = String(hms || '').match(/^(\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function fmtClockSec(sec) {
  const s = ((Math.round(sec) % 86400) + 86400) % 86400;
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const rem = String(s % 60).padStart(2, '0');
  return `${h}:${m}:${rem}`;
}

function timelineChart(report, { selected, isDimmed, onSelect }) {
  const budget = budgetMs(report);
  const stepSec = Math.max(1, report.timelineBucketSeconds || 10);
  const pad = { top: 20, right: 38, bottom: 22, left: 44 };
  const plot = el('div', { className: 'chart-plot' });
  const tip = el('div', { className: 'tip', hidden: true });

  // Unwrap HH:mm:ss monotonically across midnight.
  let dayOffset = 0;
  let prevClock = -1;
  const buckets = report.timeline
    .map((b) => {
      const c = parseClockSec(b.at);
      if (c === null) return null;
      if (prevClock >= 0 && prevClock - c > 43200) dayOffset += 86400;
      prevClock = c;
      return { ...b, t: c + dayOffset };
    })
    .filter(Boolean);

  if (buckets.length === 0) {
    return el('section', { className: 'chart' }, el('p', { className: 'empty' }, 'No timeline data.'));
  }

  const start = buckets[0].t;
  const end = Math.max(buckets[buckets.length - 1].t, start + stepSec);
  const span = Math.max(end - start, 1);

  // Map spikes onto the same time axis for click-to-inspect.
  const spikeMarks = report.spikes
    .map((spike, index) => {
      const c = parseClockSec(spike.at);
      if (c === null) return null;
      let t = c;
      while (t < start - stepSec && t + 86400 <= end + stepSec) t += 86400;
      if (t < start - stepSec || t > end + stepSec) return null;
      return { index, spike, t };
    })
    .filter(Boolean);

  const hasGc = buckets.some((b) => b.gc > 0);
  const root = el(
    'section',
    { className: 'chart', 'aria-label': 'Frame time and players over time' },
    el(
      'div',
      { className: 'chart-head' },
      el('h2', null, 'Frame time & players'),
      el(
        'div',
        { className: 'legend' },
        el('span', null, el('i', { className: 'key key-avg' }), 'Avg ms'),
        el('span', null, el('i', { className: 'key key-max' }), 'Max ms'),
        el('span', null, el('i', { className: 'key key-players' }), 'Players'),
        hasGc ? el('span', null, el('i', { className: 'key key-gc' }), 'GC') : null
      )
    ),
    el('div', { className: 'chart-body' }, plot, tip)
  );

  const maxVals = buckets.map((b) => Math.max(b.avgMs, b.maxMs)).sort((a, b) => a - b);
  const longest = maxVals[maxVals.length - 1] ?? budget;
  const typical = maxVals[Math.floor((maxVals.length - 1) * 0.85)] ?? budget;
  const topMs = Math.max(maxVals.length > 2 && longest > typical * 4 ? typical * 1.8 : longest * 1.12, budget * 2.5);
  const maxPlayers = Math.max(...buckets.map((b) => b.players), 1);

  let active = -1;
  let points = [];
  let spikeDots = [];
  let cursorLine = null;

  function draw(width) {
    const inner = { w: width - pad.left - pad.right, h: HEIGHT - pad.top - pad.bottom };
    const x = (t) => pad.left + ((t - start) / span) * inner.w;
    const yMs = (ms) => pad.top + inner.h - (Math.min(ms, topMs) / topMs) * inner.h;
    const yPl = (p) => pad.top + inner.h - (Math.min(p, maxPlayers) / maxPlayers) * inner.h;

    const yStep = niceStep(topMs, 3.5, [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000]);
    const grid = [];
    for (let v = 0; v <= topMs; v += yStep) {
      grid.push(svg('line', { className: 'grid', x1: pad.left, x2: width - pad.right, y1: yMs(v), y2: yMs(v) }));
      if (v === 0 || Math.abs(yMs(v) - yMs(budget)) > 11) {
        grid.push(svg('text', { className: 'tick', x: pad.left - 8, y: yMs(v) + 4, 'text-anchor': 'end' }, fmt(v)));
      }
    }

    // Right axis ticks for players (0 and maxPlayers)
    grid.push(svg('text', { className: 'tick tick-players', x: width - pad.right + 6, y: yPl(maxPlayers) + 4, 'text-anchor': 'start' }, `${fmt(maxPlayers)}p`));
    grid.push(svg('text', { className: 'tick tick-players', x: width - pad.right + 6, y: yPl(0) + 4, 'text-anchor': 'start' }, '0p'));

    const tStep = niceStep(span, inner.w / 92, [10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]);
    const firstTick = Math.ceil(start / tStep) * tStep;
    for (let t = firstTick; t <= end; t += tStep) {
      const px = x(t);
      if (px < pad.left + 14 || px > width - pad.right - 20) continue;
      const label = fmtClockSec(t);
      grid.push(svg('text', { className: 'tick', x: px, y: HEIGHT - 6, 'text-anchor': 'middle' }, tStep % 60 ? label : label.slice(0, 5)));
    }

    points = buckets.map((b) => ({ ...b, px: x(b.t), pyAvg: yMs(b.avgMs), pyMax: yMs(b.maxMs), pyPl: yPl(b.players) }));

    // Split paths on idle/restart gaps (> 2.5x bucket size). Isolated single buckets get a tiny segment so they render.
    const maxGap = stepSec * 2.5;
    function buildPath(getY) {
      let d = '';
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const breakBefore = i === 0 || p.t - points[i - 1].t > maxGap;
        const breakAfter = i === points.length - 1 || points[i + 1].t - p.t > maxGap;
        const py = getY(p).toFixed(1);
        d += `${breakBefore ? 'M' : 'L'}${p.px.toFixed(1)} ${py}`;
        if (breakBefore && breakAfter) d += `L${(p.px + 2).toFixed(1)} ${py}`;
      }
      return d;
    }

    const gcMarkers = points
      .filter((p) => p.gc > 0)
      .map((p) => svg('path', { className: 'gc', d: `M${p.px.toFixed(1)} ${(p.pyMax - 8).toFixed(1)}l3.5 3.5l-3.5 3.5l-3.5 -3.5z` }));

    spikeDots = spikeMarks.map((s) => {
      const px = Math.max(pad.left, Math.min(width - pad.right, x(s.t)));
      const py = yMs(s.spike.frameMs);
      const cls = ['tl-spike', s.index === selected ? 'selected' : '', isDimmed(s.spike) ? 'dim' : ''].filter(Boolean).join(' ');
      return { ...s, px, py, node: svg('circle', { className: cls, cx: px.toFixed(1), cy: py.toFixed(1), r: s.index === selected ? 5 : 3.5 }) };
    });

    cursorLine = svg('line', { className: 'tl-cursor', x1: pad.left, x2: pad.left, y1: pad.top, y2: HEIGHT - pad.bottom, visibility: 'hidden' });

    replace(
      plot,
      svg(
        'svg',
        {
          viewBox: `0 0 ${width} ${HEIGHT}`,
          width,
          height: HEIGHT,
          tabindex: 0,
          role: 'application',
          'aria-label': `Frame time timeline with ${points.length} buckets.`,
          onPointermove: (e) => activate(nearestBucket(e)),
          onPointerleave: () => activate(-1),
          onBlur: () => activate(-1),
          onClick: (e) => {
            const sp = nearestSpike(e);
            if (sp) onSelect(sp.index);
          },
          onKeydown: (e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault();
              const step = e.key === 'ArrowRight' ? 1 : -1;
              activate(active < 0 ? (step > 0 ? 0 : points.length - 1) : Math.min(points.length - 1, Math.max(0, active + step)));
            } else if ((e.key === 'Enter' || e.key === ' ') && active >= 0) {
              const p = points[active];
              const sp = spikeDots.find((s) => s.t >= p.t && s.t < p.t + stepSec);
              if (sp) {
                e.preventDefault();
                onSelect(sp.index);
              }
            }
          },
        },
        grid,
        svg('line', { className: 'budget', x1: pad.left, x2: width - pad.right, y1: yMs(budget), y2: yMs(budget) }),
        svg('text', { className: 'tick budget-label', x: pad.left + 6, y: yMs(budget) - 5, 'text-anchor': 'start' }, `${fmt(budget, 1)} ms budget`),
        svg('path', { className: 'tl-players', d: buildPath((p) => p.pyPl) }),
        svg('path', { className: 'tl-max', d: buildPath((p) => p.pyMax) }),
        svg('path', { className: 'tl-avg', d: buildPath((p) => p.pyAvg) }),
        gcMarkers,
        spikeDots.map((s) => s.node),
        cursorLine
      )
    );
  }

  function nearestBucket(e) {
    const box = plot.getBoundingClientRect();
    const px = e.clientX - box.left;
    let best = -1;
    let dist = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(p.px - px);
      if (d < dist) {
        best = i;
        dist = d;
      }
    });
    return dist <= 36 ? best : -1;
  }

  function nearestSpike(e) {
    const box = plot.getBoundingClientRect();
    const px = e.clientX - box.left;
    let best = null;
    let dist = 18;
    for (const s of spikeDots) {
      const d = Math.abs(s.px - px);
      if (d < dist) {
        best = s;
        dist = d;
      }
    }
    return best;
  }

  function activate(i) {
    if (i === active) return;
    active = i;
    tip.hidden = i < 0;
    if (cursorLine) cursorLine.setAttribute('visibility', i < 0 ? 'hidden' : 'visible');
    if (i < 0) {
      plot.classList.remove('hit');
      return;
    }
    const p = points[i];
    if (cursorLine) {
      cursorLine.setAttribute('x1', p.px.toFixed(1));
      cursorLine.setAttribute('x2', p.px.toFixed(1));
    }
    const nearSpike = spikeDots.find((s) => s.t >= p.t && s.t < p.t + stepSec);
    plot.classList.toggle('hit', Boolean(nearSpike));
    replace(
      tip,
      el('div', { className: 'tip-head' }, el('strong', null, p.at), el('span', null, `${fmt(p.players)} players`)),
      el('div', { className: 'tip-row' }, el('i', { className: 'key key-avg' }), el('strong', null, `${fmt(p.avgMs, 2)} ms`), el('span', null, 'avg frame')),
      el('div', { className: 'tip-row' }, el('i', { className: 'key key-max' }), el('strong', null, `${fmt(p.maxMs, 1)} ms`), el('span', null, 'max frame')),
      p.gc > 0 ? el('div', { className: 'tip-row' }, el('i', { className: 'key key-gc' }), el('strong', null, fmt(p.gc)), el('span', null, 'GC')) : null,
      p.spikes > 0 ? el('div', { className: 'tip-row' }, el('span', null, `${fmt(p.spikes)} spike${p.spikes === 1 ? '' : 's'} in bucket${nearSpike ? ' — click marker to inspect' : ''}`)) : null
    );
    const width = plot.clientWidth;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(0, Math.min(width - half * 2, p.px - half))}px`;
  }

  let drawn = 0;
  const observer = new ResizeObserver(() => {
    const width = Math.floor(plot.clientWidth);
    if (!root.isConnected) return observer.disconnect();
    if (width > 0 && width !== drawn) {
      drawn = width;
      draw(width);
    }
  });
  observer.observe(plot);

  root.appendChild(
    el(
      'p',
      { className: 'note' },
      `${stepSec} s buckets (gaps are idle mode or restarts). Dashed line: ${fmt(budget, 1)} ms per tick.${spikeDots.length ? ' Click a spike dot to inspect it below.' : ''}`
    )
  );
  return root;
}
