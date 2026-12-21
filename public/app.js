import { parseReport, buildDiscordSummary, reportTitle, OVERSTATED } from './lib/parser.js';
import {
  buildTree,
  filterTree,
  spikeParts,
  spikesWith,
  spikesPerMinute,
  mattersIn,
  verdictOverstates,
  diffReports,
  tickPercent,
  severity,
  budgetMs,
  methodSnippet,
  pluginSnippet,
  spikeSnippet,
  diffSnippet,
} from './lib/analysis.js';
import { el, replace, fmt, signed, plural } from './lib/dom.js';
import { spikeChart } from './chart.js';
import { DOCS_PAGES } from './docs-data.js';

const appEl = document.getElementById('app');
const toastEl = document.getElementById('toast');

const TABS = ['breakdown', 'spikes', 'entities', 'patches', 'threads', 'network', 'compare', 'raw'];
const SORTS = [
  ['msPerSec', 'ms/s'],
  ['maxMs', 'max ms'],
  ['kbPerSec', 'KB/s'],
  ['calls', 'calls'],
  ['errors', 'errors'],
];
const REPORT_ID = /^[A-Za-z0-9_-]{6,32}$/;
const SITE_TITLE = 'Hotspot report viewer for SCP:SL servers';

const freshView = () => ({
  tab: 'breakdown',
  query: '',
  plugin: '',
  flat: false,
  sort: 'msPerSec',
  dir: 'desc',
  spike: null,
  spikeSort: 'newest',
  changedOnly: true,
  open: new Set(),
});

const state = {
  route: parseRoute(window.location.pathname),
  current: null, // { raw, report, label, id, expiresAt, demo }
  other: null, // same shape, the "before" side of Compare
  tree: null,
  loading: null,
  error: null,
  otherError: null,
  pasteOpen: false,
  sharing: false,
  view: freshView(),
};

let toastTimer = null;
let linkCount = 0;
let resultsEl = null;

function showToast(message) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2600);
}

async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(message);
  } catch {
    showToast('The browser blocked clipboard access');
  }
}

function parseRoute(pathname) {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/docs' || clean.startsWith('/docs/')) {
    const slug = clean.slice('/docs/'.length);
    return { view: 'docs', slug: DOCS_PAGES.some((p) => p.slug === slug) ? slug : DOCS_PAGES[0].slug };
  }
  const id = clean.slice(1);
  return { view: 'viewer', id: REPORT_ID.test(id) ? id : null };
}

function hashParams() {
  return new URLSearchParams(window.location.hash.slice(1));
}

function demoInHash() {
  const kind = hashParams().get('demo');
  return state.route.view === 'viewer' && !state.route.id && ['report', 'compare'].includes(kind) ? kind : null;
}

function readHash(params) {
  const v = freshView();
  if (TABS.includes(params.get('tab'))) v.tab = params.get('tab');
  v.query = params.get('q') || '';
  v.plugin = params.get('plugin') || '';
  v.flat = params.get('view') === 'flat';
  const [key, dir] = (params.get('sort') || '').split('.');
  if (key === 'name' || SORTS.some(([k]) => k === key)) {
    v.sort = key;
    v.dir = dir === 'asc' ? 'asc' : 'desc';
  }
  const spike = Number(params.get('spike'));
  if (Number.isInteger(spike) && spike > 0) v.spike = spike - 1;
  if (v.plugin) v.open.add(`p:${v.plugin}`);
  return v;
}

function hashFor(view) {
  const p = new URLSearchParams();
  if (state.current?.demo) p.set('demo', state.current.demo);
  p.set('tab', view.tab);
  if (view.plugin) p.set('plugin', view.plugin);
  if (view.query) p.set('q', view.query);
  if (view.flat) p.set('view', 'flat');
  if (view.sort !== 'msPerSec' || view.dir !== 'desc') p.set('sort', `${view.sort}.${view.dir}`);
  if (view.tab === 'spikes' && view.spike !== null) p.set('spike', String(view.spike + 1));
  if (view.tab === 'compare' && state.other?.id) p.set('with', state.other.id);
  return `#${p}`;
}

function writeHash() {
  if (state.route.view !== 'viewer') return;
  const next = state.current ? hashFor(state.view) : '';
  if (window.location.hash !== next) window.history.replaceState({}, '', window.location.pathname + next);
}

// A link only helps other people if the report itself is online.
function linkTo(changes) {
  if (!state.current?.id) return null;
  return `${window.location.origin}/${state.current.id}${hashFor({ ...state.view, query: '', plugin: '', ...changes })}`;
}

function navigate(path) {
  if (window.location.pathname !== path) window.history.pushState({}, '', path);
  state.route = parseRoute(path);
  state.error = null;
  state.loading = null;
  if (state.route.view === 'viewer' && state.route.id && state.current?.id !== state.route.id) {
    openShared(state.route.id);
    return;
  }
  render();
  window.scrollTo(0, 0);
}

function openText(raw, label, extra = {}, view = freshView()) {
  let report;
  try {
    report = parseReport(raw);
  } catch (err) {
    state.error = err.message || 'Could not parse this report.';
    render();
    return false;
  }
  state.current = { raw, report, label, id: null, expiresAt: null, demo: null, ...extra };
  state.tree = buildTree(report);
  state.view = view;
  state.error = null;
  state.loading = null;
  state.pasteOpen = false;
  if (view.tab === 'breakdown' && state.tree.plugins.length === 0) {
    view.tab = ['spikes', 'entities', 'patches', 'threads', 'network'].find((tab) => tabCount(tab) > 0) || 'raw';
  }
  if (!extra.id && window.location.pathname !== '/') {
    window.history.pushState({}, '', '/');
    state.route = parseRoute('/');
  }
  render();
  return true;
}

function openOther(raw, label, extra = {}, keepSides = false) {
  try {
    state.other = { raw, report: parseReport(raw), label, id: null, expiresAt: null, demo: null, ...extra };
    state.otherError = null;
    state.pasteOpen = false;
    // Reports say when they were written, so the older one goes first without asking.
    const [a, b] = [state.other.report.generatedAt, state.current.report.generatedAt];
    if (!keepSides && a && b && a > b) swapSides();
  } catch (err) {
    state.otherError = err.message || 'Could not parse this report.';
  }
  state.view.tab = 'compare';
  render();
}

function swapSides() {
  [state.current, state.other] = [state.other, state.current];
  state.tree = buildTree(state.current.report);
  state.view.spike = null;
  if (state.current.id !== state.route.id) {
    window.history.pushState({}, '', state.current.id ? `/${state.current.id}` : '/');
    state.route = parseRoute(window.location.pathname);
  }
}

async function openDemo(kind) {
  const params = hashParams();
  const view = params.get('demo') === kind ? readHash(params) : freshView();
  if (kind === 'compare') {
    const { DEMO_BEFORE_TEXT, DEMO_AFTER_TEXT } = await import('./demo-compare.js');
    state.other = { raw: DEMO_BEFORE_TEXT, report: parseReport(DEMO_BEFORE_TEXT), label: 'demo report', id: null, expiresAt: null, demo: kind };
    if (params.get('demo') !== kind || !params.get('tab')) view.tab = 'compare';
    openText(DEMO_AFTER_TEXT, 'demo report', { demo: kind }, view);
    return;
  }
  const { DEMO_REPORT_TEXT } = await import('./demo-report.js');
  openText(DEMO_REPORT_TEXT, 'demo report', { demo: 'report' }, view);
}

async function fetchShared(id) {
  const res = await fetch(`/api/reports/${encodeURIComponent(id)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Report ${id} could not be loaded (${res.status}).`);
  return data;
}

// Whoever uploads a report gets a token that can delete it. A link can carry a wrong or cut off
// one, so a new token is kept next to the others instead of replacing them.
const TOKENS = 'hotspot:delete-tokens';
let unsavedTokens = null; // with blocked storage they last as long as the page

function readTokens() {
  let all = unsavedTokens;
  try {
    all ??= JSON.parse(localStorage.getItem(TOKENS));
  } catch {
    all = null;
  }
  const now = new Date().toISOString();
  return Object.fromEntries(Object.entries(all || {}).filter(([, t]) => Array.isArray(t?.tokens) && t.expiresAt > now));
}

function writeTokens(all) {
  try {
    localStorage.setItem(TOKENS, JSON.stringify(all));
  } catch {
    unsavedTokens = all;
  }
}

const tokensFor = (id) => readTokens()[id]?.tokens ?? [];

function saveToken(id, token, expiresAt) {
  writeTokens({ ...readTokens(), [id]: { tokens: [token, ...tokensFor(id).filter((t) => t !== token)], expiresAt } });
}

function dropTokens(id, test = () => true) {
  const all = readTokens();
  const left = tokensFor(id).filter((t) => !test(t));
  if (left.length > 0) all[id].tokens = left;
  else delete all[id];
  writeTokens(all);
}

async function deleteShared() {
  const target = state.current;
  const { id } = target;
  if (!window.confirm('Delete this shared report? Its link stops working for everyone.')) return;
  try {
    let res = null;
    for (const token of tokensFor(id)) {
      res = await fetch(`/api/reports/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      if (res.status !== 401 && res.status !== 403) break;
      dropTokens(id, (t) => t === token);
    }
    if (!res) throw new Error('This report has already expired.');
    if (!res.ok && res.status !== 404) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Deleting failed (${res.status}).`);
    }
  } catch (err) {
    showToast(err.message || 'Deleting failed');
    render();
    return;
  }
  dropTokens(id);
  Object.assign(target, { id: null, expiresAt: null, label: 'no longer shared' });
  if (state.current === target && state.route.view === 'viewer') {
    window.history.pushState({}, '', '/');
    state.route = parseRoute('/');
  }
  showToast('Deleted. The link can keep working for a minute');
  render();
}

// Id and hash of a link to a report on this site, null for any other text.
function parseShareLink(text) {
  let url;
  try {
    url = new URL(text.trim().replace(/^<(.*)>$/, '$1'));
  } catch {
    return null;
  }
  const { id } = parseRoute(url.pathname);
  return url.origin === window.location.origin && id ? { id, hash: url.hash } : null;
}

function refuse(message) {
  if (state.current) {
    showToast(message);
    return;
  }
  state.error = message;
  render();
}

// A dead link must not cost the report that is open, so that one stays until the new one is here.
async function openLink({ id, hash }) {
  const mine = ++linkCount;
  const { current, route } = state;
  const outdated = () => mine !== linkCount || state.current !== current || state.route !== route;
  showToast('Loading the report');
  try {
    const data = await fetchShared(id);
    if (outdated()) return;
    window.history.pushState({}, '', `/${id}`);
    state.route = parseRoute(`/${id}`);
    await showShared(data, hash);
  } catch (err) {
    if (!outdated()) refuse(err.message);
  }
}

async function openShared(id) {
  const { hash } = window.location;
  state.loading = id;
  state.error = null;
  render();
  try {
    const data = await fetchShared(id);
    if (state.loading === id) await showShared(data, hash);
  } catch (err) {
    if (state.loading !== id) return;
    state.current = null;
    state.error = err.message;
    state.loading = null;
    render();
  }
}

// Keeps the token of a delete link. The hash is rewritten on every render, so it doesn't stay in
// the address bar, where it would end up in copied links.
function keepToken(data, hash) {
  const token = new URLSearchParams(hash.slice(1)).get('delete');
  if (token) saveToken(data.id, token, data.expiresAt);
  return Boolean(token);
}

async function showShared(data, hash) {
  const params = new URLSearchParams(hash.slice(1));
  const canDelete = keepToken(data, hash);
  if (!openText(data.raw, `shared report ${data.id}`, { id: data.id, expiresAt: data.expiresAt }, readHash(params))) return;
  if (canDelete) showToast('Delete report takes it offline');
  const other = params.get('with');
  if (other && REPORT_ID.test(other)) await openSharedOther({ id: other, hash: '' }, true);
}

// A comparison link already says which side is which, someone may have swapped them on purpose.
async function openSharedOther({ id, hash }, keepSides = false) {
  const { current } = state;
  try {
    const data = await fetchShared(id);
    if (state.current !== current) return;
    const canDelete = keepToken(data, hash);
    openOther(data.raw, `shared report ${data.id}`, { id: data.id, expiresAt: data.expiresAt }, keepSides);
    if (canDelete) showToast('Open that report on its own to delete it');
  } catch (err) {
    if (state.current !== current) return;
    state.otherError = err.message;
    render();
  }
}

async function upload(side) {
  const res = await fetch('/api/reports', {
    method: 'POST',
    headers: { 'Content-Type': side.raw.trim().startsWith('{') ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8' },
    body: side.raw,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Upload failed (${res.status}).`);
  Object.assign(side, { id: data.id, expiresAt: data.expiresAt, demo: null });
  if (data.deleteToken) saveToken(data.id, data.deleteToken, data.expiresAt);
}

const comparing = () => state.view.tab === 'compare' && state.other !== null;

async function share() {
  if (!state.current || state.sharing) return;
  const target = state.current;
  const other = comparing() ? state.other : null;
  state.sharing = true;
  render();
  try {
    if (other && !other.id) await upload(other);
    if (!target.id) await upload(target);
    if (state.current === target && state.route.view === 'viewer') {
      if (state.route.id !== target.id) window.history.pushState({}, '', `/${target.id}`);
      state.route = parseRoute(window.location.pathname);
    }
    const hash = other ? `#tab=compare&with=${other.id}` : '';
    copyText(`${window.location.origin}/${target.id}${hash}`, 'Uploaded, link copied');
  } catch (err) {
    showToast(err.message || 'Upload failed');
  } finally {
    state.sharing = false;
    render();
  }
}

function readFile(file, open) {
  if (!file) return;
  file.text().then(
    (text) => open(text, file.name),
    () => showToast('Could not read that file')
  );
}

function acceptText(text, label) {
  const { current, view } = state;
  const link = parseShareLink(text);
  if (!link && /^<?https?:\/\/\S+$/.test(text.trim())) {
    refuse(`Only links to reports on ${window.location.host} open here.`);
    return;
  }
  if (current && view.tab === 'compare') {
    if (link) openSharedOther(link);
    else openOther(text, label);
    return;
  }
  if (link) {
    openLink(link);
    return;
  }
  // `hotspot network` prints its table separately, so it can be added to an open report.
  if (current && text.includes('Outgoing traffic over ') && !text.includes('Tick rate ')) {
    if (openText(`${current.raw.trimEnd()}\n\n${text}`, current.label, {}, { ...view, tab: 'network' })) showToast('Network capture added');
    return;
  }
  if (!openText(text, label) && current) showToast(state.error);
}

function setView(changes) {
  Object.assign(state.view, changes);
  render();
}

function focusByKey(root, key) {
  for (const node of root.querySelectorAll('[data-key]')) {
    if (node.getAttribute('data-key') === key) node.focus({ preventScroll: true });
  }
}

// Redraws only the list, so the search box keeps its focus and cursor while typing.
function updateResults() {
  writeHash();
  if (!resultsEl) return;
  const focused = document.activeElement?.getAttribute?.('data-key');
  replace(resultsEl, RESULTS[state.view.tab]());
  if (focused) focusByKey(resultsEl, focused);
}

function toggle(key) {
  const { open } = state.view;
  if (!open.delete(key)) open.add(key);
  updateResults();
}

// The whole row is clickable, but links inside it and selecting text must keep working.
function onRow(action) {
  return (e) => {
    if (e.target.closest?.('a, .act') || window.getSelection?.()?.toString()) return;
    action();
  };
}

const button = (label, onClick, attrs = {}) => el('button', { type: 'button', className: 'btn', onClick, ...attrs }, label);
const act = (label, onClick, attrs = {}) => el('button', { type: 'button', className: 'act', onClick, ...attrs }, label);
const badge = (text, tone, title) => el('span', { className: `badge ${tone || ''}`.trim(), title }, text);
const cell = (text, tone, extra) => el('td', { className: ['num', tone, extra].filter(Boolean).join(' ') }, text);
const twist = (key, open, label) =>
  el('button', { type: 'button', className: 'twist', 'data-key': key, 'aria-expanded': String(open), 'aria-label': label }, el('span', { 'aria-hidden': 'true' }, '›'));

const COPY_TITLE = 'Copy these numbers as text for a bug report';
const copyCell = (makeText) => el('td', { className: 'tools' }, act('Copy', () => copyText(makeText(), 'Copied for a bug report'), { title: COPY_TITLE }));
// Phones hide the copy column, so an opened row offers the same button.
const touchCopy = (makeText) => act('Copy for a bug report', () => copyText(makeText(), 'Copied for a bug report'), { className: 'act link touch' });
const toolsHeader = () => el('th', { className: 'tools', scope: 'col' }, el('span', { className: 'visually-hidden' }, 'Actions'));

function flags(row) {
  return [
    row.insideMsPerSec > 0 && row.what
      ? badge(`+${fmt(row.insideMsPerSec, 2)} inside`, '', 'ms/s spent in other timed calls that ran inside this one. They are listed on their own and not counted here.')
      : null,
    row.errors > 0 ? badge(plural(row.errors, 'error'), 'bad', 'Exceptions thrown inside this code') : null,
    row.offThreadCalls > 0
      ? badge(`${fmt(row.offThreadCalls)} off-thread`, 'warn', 'Called from a background thread. LabAPI and Unity are not thread-safe, so these calls are counted but not timed.')
      : null,
  ];
}

function methodName(what) {
  const at = what.indexOf(' -> ');
  return at < 0 ? breakable(what) : [breakable(what.slice(0, at)), el('span', { className: 'arrow' }, ' → '), breakable(what.slice(at + 4))];
}

// Long names wrap after a dot on narrow screens instead of in the middle of a word.
function breakable(name) {
  return name.split(/(?<=\w\.)(?=[A-Za-z])/).map((part, i) => (i ? [el('wbr'), part] : part));
}

function renderHeader() {
  const { report, label, id, expiresAt } = state.current;
  const s = report.summary;
  const verdict = /^(Lagging|Stuttering|Running smoothly)[:.]\s*(.*)$/.exec(report.verdict || '');
  const meta = [
    label,
    report.generatedAt,
    s.durationText ? `measured ${s.durationText}` : null,
    report.hotspotVersion ? `Hotspot ${report.hotspotVersion}` : null,
    report.gameVersion ? `SL ${report.gameVersion}` : null,
    report.labApiVersion ? `LabAPI ${report.labApiVersion}` : null,
    s.eventHandlers !== null ? `${plural(s.eventHandlers, 'handler')}${s.timedMethods ? ` and ${plural(s.timedMethods, 'method')}` : ''} timed` : null,
    expiresAt ? `link expires ${expiresAt.slice(0, 10)}` : null,
  ];
  return el(
    'header',
    { className: 'report-head' },
    el(
      'div',
      { className: 'report-title' },
      el('h1', { className: `level-${report.verdictLevel}` }, verdict ? verdict[1] : 'Partial report'),
      el('p', null, verdict ? methodName(verdict[2]) : 'This text has no status section, so only some views have data.', verdictOverstates(report) ? el('span', { className: 'soft' }, ` ${OVERSTATED}`) : null)
    ),
    el(
      'div',
      { className: 'report-actions' },
      button('Open another', closeReport),
      id && !comparing() && tokensFor(id).length > 0 ? button('Delete report', deleteShared, { title: 'Takes the shared report offline before it expires' }) : null,
      button('Copy summary', () => copyText(buildDiscordSummary(report), 'Summary copied')),
      id && (!comparing() || state.other.id)
        ? button('Copy link', () => copyText(window.location.href, 'Link copied'))
        : button(state.sharing ? 'Uploading' : 'Share link', share, {
            className: 'btn primary',
            disabled: state.sharing,
            title: `Uploads ${comparing() ? 'both reports' : 'this report'}. Anyone with the link can read ${comparing() ? 'them' : 'it'} for 30 days.`,
          })
    ),
    el('p', { className: 'meta' }, meta.filter(Boolean).map((m) => el('span', null, m)))
  );
}

function closeReport() {
  state.current = null;
  state.other = null;
  state.tree = null;
  state.pasteOpen = false;
  window.history.pushState({}, '', '/');
  state.route = parseRoute('/');
  render();
}

function kpi({ label, value, unit, sub, tone, title, extra }) {
  return el(
    'div',
    { className: `kpi ${tone || ''}`.trim(), title },
    el('dt', null, label),
    el('dd', null, el('span', { className: 'kpi-value' }, value, unit ? el('small', null, unit) : null), extra, el('span', { className: 'kpi-sub' }, sub))
  );
}

function budgetBar(s, budget) {
  const scale = Math.max(budget * 2, (s.p99Ms ?? 0) * 1.05);
  const at = (ms) => (ms / scale) * 100;
  return el(
    'span',
    { className: 'budget-bar', role: 'img', 'aria-label': `Average ${fmt(s.avgMs, 2)} ms, budget ${fmt(budget, 1)} ms` },
    el('i', { className: 'fill', 'width%': at(s.avgMs) }),
    s.p95Ms !== null ? el('i', { className: 'mark', 'left%': at(s.p95Ms) }) : null,
    s.p99Ms !== null ? el('i', { className: 'mark', 'left%': at(s.p99Ms) }) : null,
    el('i', { className: 'limit', 'left%': at(budget) })
  );
}

function renderKpis() {
  const { report } = state.current;
  const s = report.summary;
  const budget = budgetMs(report);
  const missing = 'not in this report';
  const ratio = s.tps !== null && s.targetFrameRate ? s.tps / s.targetFrameRate : null;
  // Same 95% line the plugin uses before it calls a server lagging.
  const tpsTone = ratio === null ? '' : ratio >= 0.95 ? 'good' : ratio >= 0.8 ? 'warn' : 'bad';
  const rate = spikesPerMinute(report);
  const spikeCount = s.slowFrames ?? (report.spikes.length || null);
  const gcSpikes = report.spikes.filter((x) => x.gc).length;
  const worst = s.worstMs === null ? null : report.spikes.find((x) => Math.abs(x.frameMs - s.worstMs) <= 1);
  const gcTones = [severity('kbPerSec', s.allocKbPerSec), severity('gcPerMinute', s.gcPerMinute)];
  const objects = /(\d+) networked objects/.exec(s.live || '')?.[1];

  return el(
    'dl',
    { className: 'kpis' },
    kpi({
      label: 'TPS',
      value: fmt(s.tps, 1),
      unit: s.targetFrameRate ? `/ ${s.targetFrameRate}` : null,
      sub: ratio === null ? missing : `${fmt(ratio * 100, 1)}% of target`,
      tone: tpsTone,
      title: 'Ticks per second over the last minute',
    }),
    kpi({
      label: 'MSPT',
      value: fmt(s.avgMs, 2),
      unit: s.avgMs === null ? null : 'ms avg',
      extra: s.avgMs === null ? null : budgetBar(s, budget),
      sub: s.avgMs === null ? missing : `p95 ${fmt(s.p95Ms, 1)}, p99 ${fmt(s.p99Ms, 1)}, budget ${fmt(budget, 1)}`,
      tone: tpsTone === 'good' ? severity('p99Ms', s.p99Ms, budget) || 'good' : tpsTone,
      title: `Time from one tick to the next, waiting included. A healthy server sits right at its ${fmt(budget, 1)} ms budget; p95 and p99 show how far slow ticks go over it.`,
    }),
    kpi({
      label: 'Spikes',
      value: fmt(spikeCount),
      unit: rate === null ? null : `${fmt(rate, 1)}/min`,
      sub: spikeCount === null ? missing : `${fmt(report.spikes.length)} recorded${gcSpikes ? `, ${gcSpikes} with GC` : ''}`,
      tone: spikeCount === null ? '' : spikeCount === 0 ? 'good' : rate !== null && rate >= 2 ? 'bad' : 'warn',
      title: 'Frames over spike_threshold_ms, 50 ms unless the server changed it',
    }),
    kpi({
      label: 'Players',
      value: fmt(s.players),
      sub: s.players === null ? missing : objects ? `${fmt(Number(objects))} networked objects` : 'when the report was written',
      title: 'Players online when the report was written',
    }),
    kpi({
      label: 'GC & alloc',
      value: fmt(s.allocKbPerSec),
      unit: s.allocKbPerSec === null ? null : 'KB/s',
      sub: s.allocKbPerSec === null ? missing : `${fmt(s.gcPerMinute, 1)} GC/min, heap ${fmt(s.managedMemoryMb)} MB`,
      tone: s.allocKbPerSec === null ? '' : gcTones.includes('bad') ? 'bad' : gcTones.includes('warn') ? 'warn' : 'good',
      title: 'How fast the managed heap grows. More allocation means more garbage collections, and each one pauses the server.',
    }),
    kpi({
      label: 'Worst frame',
      value: fmt(s.worstMs),
      unit: s.worstMs === null ? null : 'ms',
      sub: s.worstMs === null ? missing : `${fmt(s.worstMs / budget, 1)}× budget${worst ? `, ${worst.at}` : ''}`,
      tone: s.worstMs === null ? '' : severity('frameMs', s.worstMs) || 'good',
      title: 'Longest frame since measuring started',
    })
  );
}

function tabCount(tab) {
  const { report } = state.current;
  return {
    breakdown: state.tree.plugins.length,
    spikes: report.spikes.length,
    entities: report.entities?.counts.length ?? 0,
    patches: report.patches.reduce((n, g) => n + g.targets.length, 0),
    threads: report.threads.rows.length,
    network: report.network?.rows.length ?? 0,
  }[tab];
}

function renderTabs() {
  return el(
    'nav',
    { className: 'tabs', 'aria-label': 'Report sections' },
    TABS.map((tab, i) => {
      const count = tabCount(tab);
      return el(
        'button',
        {
          type: 'button',
          className: `tab${count === 0 ? ' none' : ''}`,
          'aria-current': state.view.tab === tab ? 'page' : null,
          title: `Press ${i + 1}`,
          onClick: () => setView({ tab }),
        },
        tab[0].toUpperCase() + tab.slice(1),
        count ? el('span', { className: 'count' }, fmt(count)) : null
      );
    })
  );
}

function segmented(label, options, value, onPick) {
  return el(
    'div',
    { className: 'segmented', role: 'group', 'aria-label': label },
    options.map(([key, text]) => el('button', { type: 'button', 'aria-pressed': String(key === value), onClick: () => onPick(key) }, text))
  );
}

function toolbar(placeholder, ...controls) {
  const { view } = state;
  return el(
    'div',
    { className: 'toolbar' },
    el('input', {
      type: 'search',
      id: 'search',
      className: 'search',
      placeholder,
      'aria-label': placeholder,
      autocomplete: 'off',
      spellcheck: 'false',
      value: view.query,
      onInput: (e) => {
        view.query = e.target.value;
        updateResults();
      },
    }),
    view.plugin && view.tab !== 'network'
      ? el('button', { type: 'button', className: 'chip', title: 'Show all plugins again', onClick: () => setView({ plugin: '' }) }, view.plugin, el('span', { 'aria-hidden': 'true' }, '×'))
      : null,
    controls
  );
}

const empty = (...text) => el('p', { className: 'empty' }, text);
const code = (text) => el('code', null, text);

function results() {
  resultsEl = el('div', { className: 'results' });
  return resultsEl;
}

function sortBy(key) {
  const { view } = state;
  const first = key === 'name' ? 'asc' : 'desc';
  const flipped = view.dir === 'desc' ? 'asc' : 'desc';
  setView({ sort: key, dir: view.sort === key ? flipped : first });
}

function renderBreakdown() {
  const { view, tree } = state;
  if (tree.plugins.length === 0) return empty('No timings in this report. Run ', code('hotspot report'), ' on the server and open the file it writes.');
  return [
    toolbar(
      'Search plugins and methods',
      segmented('Sort by', SORTS, view.sort, sortBy),
      segmented('Layout', [[false, 'Grouped by plugin'], [true, 'Flat list']], view.flat, (flat) => setView({ flat }))
    ),
    results(),
  ];
}

function sortHeader(key, label, title, extra) {
  const { view } = state;
  const sorted = view.sort === key;
  return el(
    'th',
    {
      className: [key === 'name' ? '' : 'num', extra].filter(Boolean).join(' '),
      scope: 'col',
      'aria-sort': sorted ? (view.dir === 'desc' ? 'descending' : 'ascending') : null,
      title,
    },
    el('button', { type: 'button', onClick: () => sortBy(key) }, label, sorted ? el('span', { className: 'dir', 'aria-hidden': 'true' }, view.dir === 'desc' ? '↓' : '↑') : null)
  );
}

function costCells(row) {
  return [
    cell(`${fmt(tickPercent(row.msPerSec), 1)}%`, severity('msPerSec', row.msPerSec)),
    cell(fmt(row.msPerSec, 2), 'strong'),
    cell(fmt(row.maxMs, 1), severity('maxMs', row.maxMs, budgetMs(state.current.report))),
    cell(fmt(row.kbPerSec), severity('kbPerSec', row.kbPerSec), 'wide'),
    cell(fmt(row.calls), '', 'wide'),
  ];
}

// Phones have no room for these two columns, so the numbers move under the name.
const narrowCosts = (row) => el('span', { className: 'narrow' }, `${fmt(row.kbPerSec)} KB/s, ${row.calls === null ? 'calls unknown' : plural(row.calls, 'call')}`);

const fact = (label, value) => (value === null ? null : el('div', null, el('dt', null, label), el('dd', null, value)));

function methodDetail(m) {
  const { report } = state.current;
  const { seconds } = report.summary;
  const hits = spikesWith(report, m.owner, m.what);
  const average = m.avgUs === null ? null : m.avgUs >= 1000 ? `${fmt(m.avgUs / 1000, 2)} ms` : `${fmt(m.avgUs, 1)} µs`;
  return el(
    'tr',
    { className: 'detail' },
    el(
      'td',
      { colspan: 7 },
      el(
        'dl',
        null,
        fact('Type', m.kind),
        fact('Average call', average),
        fact('Calls per second', m.calls !== null && seconds > 0 ? fmt(m.calls / seconds, 1) : null),
        fact('Own time in total', seconds > 0 ? `${fmt((m.msPerSec * seconds) / 1000, 2)} s` : null),
        fact(
          'In spikes',
          hits.length
            ? hits.slice(0, 8).map((h) => act(`${h.at} (${fmt(h.ms, 1)} ms)`, () => openSpike(h.index), { className: 'act link' }))
            : report.spikes.length
              ? 'no real part in any'
              : null
        )
      ),
      touchCopy(() => methodSnippet(report, m, linkTo({ tab: 'breakdown', plugin: m.owner })))
    )
  );
}

function methodRows(m, scale, showOwner) {
  const { report } = state.current;
  const key = `m:${m.id}`;
  const open = state.view.open.has(key);
  const row = el(
    'tr',
    { className: `method${open ? ' open' : ''}`, onClick: onRow(() => toggle(key)) },
    el(
      'td',
      { className: 'name' },
      el('i', { className: 'share', 'width%': (m.msPerSec / scale) * 100 }),
      el(
        'div',
        { className: 'name-line' },
        twist(key, open, `Details for ${m.what}`),
        el('div', { className: 'name-text' }, showOwner ? el('span', { className: 'owner' }, m.owner) : null, el('span', { className: 'code' }, methodName(m.what)), flags(m), narrowCosts(m))
      )
    ),
    costCells(m),
    copyCell(() => methodSnippet(report, m, linkTo({ tab: 'breakdown', plugin: m.owner })))
  );
  return open ? [row, methodDetail(m)] : [row];
}

function pluginContext(p) {
  const { report } = state.current;
  const link = (label, changes) => act(label, () => setView(changes), { className: 'act link' });
  const parts = [
    p.unlistedMsPerSec ? el('span', null, `${fmt(p.unlistedMsPerSec, 2)} ms/s in methods this report doesn't list`) : null,
    p.spikes.length ? link(`Part of ${p.spikes.length} of ${plural(report.spikes.length, 'spike')}`, { tab: 'spikes', plugin: p.name, spike: null }) : null,
    p.coroutines ? link(plural(p.coroutines, 'running coroutine'), { tab: 'entities' }) : null,
    p.patches ? link(plural(p.patches, 'Harmony patch', 'Harmony patches'), { tab: 'patches', plugin: p.name }) : null,
    state.view.plugin ? null : link('Show only this plugin', { plugin: p.name }),
    touchCopy(() => pluginSnippet(report, p, linkTo({ tab: 'breakdown', plugin: p.name }))),
  ].filter(Boolean);
  return el('tr', { className: 'context' }, el('td', { colspan: 7 }, el('div', null, parts)));
}

function pluginRows(p, scale) {
  const { report } = state.current;
  const key = `p:${p.name}`;
  // A search that only matches methods has to show them without another click.
  const open = state.view.open.has(key) || p.narrowed;
  const row = el(
    'tr',
    { className: `plugin${open ? ' open' : ''}`, onClick: onRow(() => toggle(key)) },
    el(
      'td',
      { className: 'name' },
      el('i', { className: 'share', 'width%': (p.msPerSec / scale) * 100 }),
      el(
        'div',
        { className: 'name-line' },
        twist(key, open, `Methods of ${p.name}`),
        el('div', { className: 'name-text' }, el('span', { className: 'plugin-name' }, p.name), el('span', { className: 'soft' }, p.methods.length ? plural(p.methods.length, 'method') : 'methods not listed'), flags(p), narrowCosts(p))
      )
    ),
    costCells(p),
    copyCell(() => pluginSnippet(report, p, linkTo({ tab: 'breakdown', plugin: p.name })))
  );
  return open ? [row, ...p.methods.flatMap((m) => methodRows(m, scale, false)), pluginContext(p)] : [row];
}

function breakdownResults() {
  const { view, tree } = state;
  const { plugins, methods } = filterTree(tree, view);
  if (plugins.length === 0) return empty(`Nothing matches ${view.query || view.plugin}. Press Esc to clear the filter.`);
  const scale = Math.max(...(view.flat ? tree.methods : tree.plugins).map((r) => r.msPerSec), 0.01);
  const limit = tree.partial
    ? ' This text only has the heaviest things; a full report lists the rest.'
    : tree.capped
      ? ' A report lists its 50 heaviest methods, cheaper ones are missing here.'
      : '';
  return [
    el(
      'table',
      { className: 'grid breakdown' },
      el(
        'thead',
        null,
        el(
          'tr',
          null,
          sortHeader('name', view.flat ? 'Method' : 'Plugin'),
          el('th', { className: 'num', scope: 'col', title: 'Share of the time between two ticks. 1000 ms/s would be 100%.' }, '% of tick'),
          sortHeader('msPerSec', 'ms/s', 'Main thread time per second, without timed calls inside'),
          sortHeader('maxMs', 'max ms', 'Longest single call. Players notice this one, not the average.'),
          sortHeader('kbPerSec', 'KB/s', 'Heap growth while this code ran', 'wide'),
          sortHeader('calls', 'calls', 'Calls since measuring started', 'wide'),
          toolsHeader()
        )
      ),
      el('tbody', null, view.flat ? methods.flatMap((m) => methodRows(m, scale, true)) : plugins.flatMap((p) => pluginRows(p, scale)))
    ),
    el('p', { className: 'note' }, `All timed code together takes ${fmt(tree.totalMsPerSec, 2)} ms/s, ${fmt(tickPercent(tree.totalMsPerSec), 1)}% of a tick.${limit}`),
  ];
}

function openSpike(index) {
  setView({ tab: 'spikes', spike: index, query: '', plugin: '' });
  document.getElementById(`spike-${index}`)?.scrollIntoView({ block: 'center' });
}

function spikeMatches(spike) {
  const { view } = state;
  const q = view.query.trim().toLowerCase();
  const real = spike.top.filter((t) => mattersIn(t.ms, spike.frameMs));
  if (view.plugin && !real.some((t) => t.owner === view.plugin)) return false;
  return !q || spike.at.includes(q) || real.some((t) => `${t.owner} ${t.what}`.toLowerCase().includes(q));
}

function renderSpikes() {
  const { report } = state.current;
  if (report.spikes.length === 0) return null;
  return [
    toolbar(
      'Search what ran in a spike',
      segmented('Order', [['newest', 'Newest first'], ['worst', 'Longest first']], state.view.spikeSort, (spikeSort) => setView({ spikeSort }))
    ),
    results(),
  ];
}

function spikeAdvice(spike, parts) {
  if (parts.unseen <= parts.frame * 0.5) return null;
  if (spike.gc) return "A garbage collection ran in this frame, and its pause counts as time Hotspot can't see. Sort Breakdown by KB/s to find who allocates.";
  if (!state.current.report.summary.timedMethods) return ["Most of this frame is code Hotspot didn't time. Run ", code('hotspot deep on'), ' to time Harmony patches and Unity components too.'];
  return "Most of this frame is code Hotspot didn't time: the game itself, physics, networking, or a patch added after deep timing was switched on.";
}

function spikePart(ms, name, frame, ...label) {
  return el(
    'li',
    null,
    el('span', { className: 'num' }, `${fmt(ms, 1)} ms`),
    el('span', { className: 'stack' }, el('i', { className: `key-${name}`, 'width%': (ms / frame) * 100 })),
    el('span', { className: 'lead' }, label)
  );
}

const caller = (t) => [el('span', { className: 'owner' }, t.owner), el('span', { className: 'code' }, methodName(t.what))];

function spikeBody(spike, parts) {
  const { report } = state.current;
  const advice = spikeAdvice(spike, parts);
  const index = report.spikes.indexOf(spike);
  return el(
    'div',
    { className: 'spike-body' },
    el(
      'ul',
      null,
      spike.top.map((t) => spikePart(t.ms, 'timed', parts.frame, caller(t))),
      parts.other ? spikePart(parts.other, 'timed', parts.frame, 'Other timed calls. A report names only the five longest.') : null,
      spikePart(parts.unseen, 'unseen', parts.frame, 'Not seen by Hotspot'),
      spikePart(parts.normal, 'normal', parts.frame, 'What a normal frame takes anyway')
    ),
    advice ? el('p', { className: 'advice' }, advice) : null,
    el('p', { className: 'note' }, [plural(spike.players, 'player'), spike.allocatedKb > 0 ? `${fmt(spike.allocatedKb)} KB allocated` : null, spike.live].filter(Boolean).join(', ')),
    touchCopy(() => spikeSnippet(report, spike, linkTo({ tab: 'spikes', spike: index })))
  );
}

function spikesResults() {
  const { report } = state.current;
  const { view } = state;
  const list = report.spikes.map((spike, index) => ({ spike, index })).filter(({ spike }) => spikeMatches(spike));
  if (list.length === 0) return empty('No spike matches this filter. Only calls that took at least 10% of the frame count. Press Esc to clear it.');
  if (view.spikeSort === 'worst') list.sort((a, b) => b.spike.frameMs - a.spike.frameMs);
  const scale = Math.max(...report.spikes.map((s) => s.frameMs));

  return el(
    'div',
    { className: 'spikes' },
    list.map(({ spike, index }) => {
      const key = `s:${index}`;
      const open = view.spike === index;
      const parts = spikeParts(spike);
      const lead = spike.top[0] && spike.top[0].ms >= Math.max(1, parts.unseen) ? spike.top[0] : null;
      const flip = () => {
        view.spike = open ? null : index;
        render();
        focusByKey(appEl, key);
      };
      return el(
        'article',
        { className: `spike${open ? ' open' : ''}`, id: `spike-${index}` },
        el(
          'div',
          { className: 'spike-row', onClick: onRow(flip) },
          twist(key, open, `Details for the spike at ${spike.at}`),
          el('span', { className: 'time' }, spike.at.replace(/^\d{4}-/, '') || `#${index + 1}`),
          el('strong', { className: `num ${severity('frameMs', spike.frameMs)}` }, `${fmt(spike.frameMs)} ms`),
          el(
            'span',
            { className: 'stack', role: 'img', 'aria-label': `${fmt(parts.timed, 1)} ms timed, ${fmt(parts.unseen, 1)} ms not seen` },
            ['normal', 'timed', 'unseen'].map((name) => (parts[name] > 0 ? el('i', { className: `key-${name}`, 'width%': (parts[name] / scale) * 100 }) : null))
          ),
          el('span', { className: 'lead' }, lead ? caller(lead) : el('span', { className: 'soft' }, "mostly time Hotspot didn't see"), spike.gc ? badge('GC', 'gc', 'A garbage collection ran in this frame') : null),
          el('span', { className: 'tools' }, act('Copy', () => copyText(spikeSnippet(report, spike, linkTo({ tab: 'spikes', spike: index })), 'Copied for a bug report'), { title: COPY_TITLE }))
        ),
        open ? spikeBody(spike, parts) : null
      );
    })
  );
}

function simpleTable(headers, rows, className) {
  return el(
    'table',
    { className: ['grid', className].filter(Boolean).join(' ') },
    el('thead', null, el('tr', null, headers.map((h) => el('th', { scope: 'col', className: h.num ? 'num' : null, title: h.title }, h.label ?? h)))),
    el('tbody', null, rows)
  );
}

function barName(percent, text, className = '') {
  return el('td', { className: 'name' }, el('i', { className: 'share', 'width%': percent }), el('div', { className: `name-line ${className}`.trim() }, text));
}

function renderEntities() {
  const { report } = state.current;
  const ent = report.entities;
  if (!ent) {
    return empty(report.summary.live ? `Live objects: ${report.summary.live}. ` : '', 'The list by item and plugin comes from ', code('hotspot entities'), ' or ', code('hotspot report'), '.');
  }
  const hasDelta = ent.counts.some((c) => c.delta !== null);
  const row = (name, count, className) => el('tr', { className }, el('td', { className: 'name' }, name), cell(fmt(count)));
  const list = (title, rows) => (rows.length ? el('section', null, simpleTable([title, { label: 'Count', num: true }], rows)) : null);
  return el(
    'div',
    { className: 'columns' },
    el(
      'section',
      null,
      simpleTable(
        ['Live objects', { label: 'Count', num: true }, ...(hasDelta ? [{ label: 'Since round start', num: true }] : [])],
        ent.counts.map((c) => el('tr', null, el('td', { className: 'name' }, c.name), cell(fmt(c.count)), hasDelta ? cell(signed(c.delta), c.delta > 0 ? 'strong' : 'soft') : null))
      ),
      el('p', { className: 'note' }, 'A count that keeps growing over a round, or starts higher every round, is usually a leak.')
    ),
    list(
      'Coroutines by plugin',
      ent.coroutines.flatMap((g) => [row(g.owner, g.count, 'group'), ...g.items.map((it) => row(el('span', { className: 'code' }, it.what), it.count, 'child'))])
    ),
    list('Pickups', ent.pickups.map((p) => row(p.name, p.count))),
    list('Admin toys', ent.toys.map((t) => row(t.name, t.count)))
  );
}

function renderPatches() {
  if (state.current.report.patches.length === 0) return empty('No Harmony patches in this report.');
  return [toolbar('Search patched methods, plugins or patch types'), results()];
}

function patchesResults() {
  const { report } = state.current;
  const { view } = state;
  const q = view.query.trim().toLowerCase();
  const owners = new Map();
  for (const g of report.patches) for (const t of g.targets) owners.set(t.method, (owners.get(t.method) ?? new Set()).add(g.owner));
  const groups = report.patches
    .filter((g) => !view.plugin || g.owner === view.plugin)
    .map((g) => ({ owner: g.owner, targets: g.owner.toLowerCase().includes(q) ? g.targets : g.targets.filter((t) => `${t.method} ${t.kind}`.toLowerCase().includes(q)) }))
    .filter((g) => g.targets.length);
  if (groups.length === 0) return empty('No patch matches this filter. Press Esc to clear it.');
  return simpleTable(
    ['Patched method', 'Type', 'Also patched by'],
    groups.flatMap((g) => [
      el('tr', { className: 'group' }, el('td', { colspan: 3 }, g.owner, el('span', { className: 'soft' }, ` ${plural(g.targets.length, 'patch', 'patches')}`))),
      ...g.targets.map((t) =>
        el(
          'tr',
          { className: 'child' },
          el('td', { className: 'code' }, t.method),
          el('td', { className: 'soft' }, t.kind),
          el('td', { className: 'soft' }, [...owners.get(t.method)].filter((o) => o !== g.owner).join(', '))
        )
      ),
    ]),
    'patches'
  );
}

function renderThreads() {
  const { threads } = state.current.report;
  if (!threads.rows.length) {
    return empty(threads.available === false ? "This server can't report CPU per thread. Mono on Windows doesn't list threads, a Linux server fills this tab." : 'No thread data in this report.');
  }
  return [
    simpleTable(
      ['Thread', { label: 'ID', num: true }, { label: 'CPU', num: true }],
      threads.rows.map((t) =>
        el('tr', { className: /\bmain\b/i.test(t.name) ? 'group' : null }, barName(t.percent, t.name), cell(String(t.id), 'soft'), cell(`${fmt(t.percent, 1)}%`, t.percent >= 90 ? 'bad' : t.percent >= 60 ? 'warn' : ''))
      )
    ),
    el('p', { className: 'note' }, `CPU over the last ${fmt(threads.windowSeconds, 1)} s, 100% is one full core. Showing ${threads.rows.length} of ${plural(threads.totalCount ?? threads.rows.length, 'thread')}.`),
  ];
}

function renderNetwork() {
  if (!state.current.report.network?.rows.length) {
    return empty(
      'This report has no network capture. Run ',
      code('hotspot network 30'),
      ', wait, run ',
      code('hotspot network'),
      ' again and paste its output here with Ctrl+V. Hotspot versions after 1.3.0 also write the last capture into every report.'
    );
  }
  return [toolbar('Search message types'), results()];
}

function networkResults() {
  const { network } = state.current.report;
  const q = state.view.query.trim().toLowerCase();
  const rows = network.rows.filter((r) => r.message.toLowerCase().includes(q));
  if (rows.length === 0) return empty('No message type matches. Press Esc to clear the filter.');
  const top = Math.max(...network.rows.map((r) => r.kbPerSec), 0.01);
  return [
    simpleTable(
      ['Message', { label: 'KB/s', num: true }, { label: 'sent/s', num: true, title: 'Counts every player a message went to' }],
      rows.map((r) => el('tr', null, barName((r.kbPerSec / top) * 100, r.message, 'code'), cell(fmt(r.kbPerSec, 2), 'strong'), cell(fmt(r.sentPerSec))))
    ),
    el('p', { className: 'note' }, `${fmt(network.totalKbPerSec, 1)} KB/s outgoing over ${fmt(network.seconds)} s${network.startedAt ? `, started ${network.startedAt}` : ''}.`),
  ];
}

function renderRaw() {
  const { raw } = state.current;
  return [el('div', { className: 'toolbar' }, button('Copy text', () => copyText(raw, 'Report text copied'))), el('pre', { className: 'raw', tabindex: 0 }, raw)];
}

function loader(...demos) {
  const input = el('input', { type: 'file', accept: '.txt,.json,text/plain,application/json', hidden: true, onChange: (e) => readFile(e.target.files?.[0], acceptText) });
  const area = el('textarea', { className: 'paste', rows: 8, placeholder: 'Paste a report, console output or JSON', 'aria-label': 'Report text' });
  const togglePaste = () => {
    state.pasteOpen = !state.pasteOpen;
    render();
    document.querySelector('.paste')?.focus();
  };
  return el(
    'div',
    { className: 'loader' },
    input,
    el(
      'div',
      { className: 'loader-actions' },
      button('Choose file', () => input.click(), { className: 'btn primary' }),
      button('Paste text', togglePaste, { 'aria-expanded': String(state.pasteOpen) }),
      demos
    ),
    state.pasteOpen ? el('div', { className: 'paste-box' }, area, button('Open', () => acceptText(area.value, 'pasted report'))) : null
  );
}

function renderCompare() {
  const { other, current, otherError, view } = state;
  const error = otherError ? el('p', { className: 'error', role: 'alert' }, otherError) : null;
  if (!other) {
    return el(
      'div',
      { className: 'compare-empty' },
      el('h2', null, 'Compare with a second report'),
      el('p', null, 'Drop the other report here, or paste its text or share link with Ctrl+V. The older one counts as before.'),
      loader(button('Before and after demo', () => openDemo('compare'))),
      error
    );
  }
  const side = (name, r) => el('span', null, el('strong', null, name), ` ${r.label} `, el('span', { className: 'soft' }, r.report.generatedAt));
  const swap = () => {
    swapSides();
    render();
  };
  const remove = () => {
    state.other = null;
    render();
  };
  return [
    el('div', { className: 'sides' }, side('Before', other), side('After', current), el('span', { className: 'side-actions' }, act('Swap', swap), act('Remove', remove))),
    error,
    toolbar('Search plugins and methods', segmented('Rows', [[true, 'Changes only'], [false, 'Everything']], view.changedOnly, (changedOnly) => setView({ changedOnly }))),
    results(),
  ];
}

const TONE = { worse: 'bad', better: 'good' };
const tone = (d) => TONE[d.trend] || 'soft';

function diffCells(row) {
  return [
    el('td', { className: 'num wide' }, el('span', { className: 'soft' }, fmt(row.before?.msPerSec, 2)), el('span', { className: 'arrow' }, ' → '), fmt(row.after?.msPerSec, 2)),
    cell(signed(row.msPerSec.diff, 2), tone(row.msPerSec)),
    cell(signed(row.maxMs.diff, 1), tone(row.maxMs)),
    cell(signed(row.kbPerSec.diff), tone(row.kbPerSec), 'wide'),
  ];
}

const narrowDiff = (row) => el('span', { className: 'narrow' }, `${fmt(row.before?.msPerSec, 2)} → ${fmt(row.after?.msPerSec, 2)} ms/s, ${signed(row.kbPerSec.diff)} KB/s`);

function diffMethodRow(p, m) {
  return el(
    'tr',
    { className: 'method' },
    el(
      'td',
      { className: 'name' },
      el('div', { className: 'name-line' }, el('span', { className: 'twist' }), el('div', { className: 'name-text' }, el('span', { className: 'code' }, methodName(m.what)), m.status ? badge(m.status) : null, narrowDiff(m)))
    ),
    diffCells(m),
    copyCell(() => diffSnippet(`${p.name}  ${m.what}`, m))
  );
}

function diffPluginRows(p) {
  // Closed plugins would hide the answer here, so this tree starts open and remembers what was closed.
  const key = `d:${p.name}`;
  const open = p.visible.length > 0 && !state.view.open.has(key);
  const row = el(
    'tr',
    { className: `plugin${open ? ' open' : ''}`, onClick: onRow(() => toggle(key)) },
    el(
      'td',
      { className: 'name' },
      el(
        'div',
        { className: 'name-line' },
        twist(key, open, `Methods of ${p.name}`),
        el('div', { className: 'name-text' }, el('span', { className: 'plugin-name' }, p.name), p.status ? badge(p.status) : null, narrowDiff(p))
      )
    ),
    diffCells(p),
    copyCell(() => diffSnippet(p.name, p))
  );
  return open ? [row, ...p.visible.map((m) => diffMethodRow(p, m))] : [row];
}

function compareResults() {
  const { view } = state;
  const diff = diffReports(state.other.report, state.current.report);
  const q = view.query.trim().toLowerCase();
  const plugins = [];
  for (const p of diff.plugins) {
    if ((view.plugin && p.name !== view.plugin) || (view.changedOnly && !p.changed)) continue;
    const whole = p.name.toLowerCase().includes(q);
    const visible = p.methods.filter((m) => (whole || m.what.toLowerCase().includes(q)) && (!view.changedOnly || m.changed));
    if (whole || visible.length) plugins.push({ ...p, visible });
  }

  const head = (label, title, extra) => el('th', { className: `num ${extra || ''}`.trim(), scope: 'col', title }, label);
  return [
    el(
      'dl',
      { className: 'diff-summary' },
      diff.summary.map((s) =>
        el(
          'div',
          null,
          el('dt', null, s.label),
          el('dd', null, el('span', { className: 'soft' }, fmt(s.before, s.digits)), el('span', { className: 'arrow' }, ' → '), fmt(s.after, s.digits), s.diff === null ? null : el('strong', { className: tone(s) }, signed(s.diff, s.digits)))
        )
      )
    ),
    diff.notes.length ? el('ul', { className: 'notes' }, diff.notes.map((n) => el('li', null, n))) : null,
    plugins.length
      ? el(
          'table',
          { className: 'grid compare' },
          el(
            'thead',
            null,
            el('tr', null, el('th', { scope: 'col' }, 'Plugin'), head('ms/s', 'Before and after', 'wide'), head('± ms/s'), head('± max ms'), head('± KB/s', null, 'wide'), toolsHeader())
          ),
          el('tbody', null, plugins.flatMap(diffPluginRows))
        )
      : empty(q || view.plugin ? 'Nothing matches this filter. Press Esc to clear it.' : 'No plugin changed by more than measuring noise.'),
    el(
      'p',
      { className: 'note' },
      'Red got more expensive, green got cheaper. Grey is within measuring noise: 5% for ms/s, 10% for max ms and KB/s. max ms is one single call, so compare more than one run before you trust it.'
    ),
  ];
}

const VIEWS = {
  breakdown: renderBreakdown,
  spikes: renderSpikes,
  entities: renderEntities,
  patches: renderPatches,
  threads: renderThreads,
  network: renderNetwork,
  compare: renderCompare,
  raw: renderRaw,
};
const RESULTS = { breakdown: breakdownResults, spikes: spikesResults, patches: patchesResults, network: networkResults, compare: compareResults };

function renderReport() {
  const { view, current } = state;
  if (view.spike !== null && !current.report.spikes[view.spike]) view.spike = null;
  const withChart = view.tab === 'breakdown' || view.tab === 'spikes';
  const filtered = view.plugin !== '' || (view.tab === 'spikes' && view.query !== '');
  resultsEl = null;
  const body = el('section', { className: `body body-${view.tab}` }, VIEWS[view.tab]());
  if (resultsEl) replace(resultsEl, RESULTS[view.tab]());
  return [
    renderHeader(),
    comparing() ? null : renderKpis(),
    renderTabs(),
    withChart
      ? spikeChart(current.report, {
          selected: view.tab === 'spikes' ? view.spike : null,
          isDimmed: (spike) => filtered && !spikeMatches(spike),
          onSelect: openSpike,
        })
      : null,
    body,
    el('p', { className: 'keys' }, el('kbd', null, '/'), ' search', el('kbd', null, '1'), '–', el('kbd', null, '8'), ' tabs', el('kbd', null, 'Esc'), ' clear filter'),
  ];
}

function renderLanding() {
  return el(
    'section',
    { className: 'landing' },
    el(
      'div',
      { className: 'dropzone' },
      el('h1', null, 'Open a Hotspot report'),
      el('p', { className: 'lead' }, 'Drop a report file anywhere on this page, or paste console output or a share link with Ctrl+V.'),
      loader(button('Demo report', () => openDemo('report')), button('Before and after demo', () => openDemo('compare'))),
      state.error ? el('p', { className: 'error', role: 'alert' }, state.error) : null
    ),
    el(
      'div',
      { className: 'landing-facts' },
      el(
        'div',
        null,
        el('h2', null, 'Local by default'),
        el('p', null, 'Files and pasted console output are parsed in your browser. Nothing is uploaded unless you click Share link.')
      ),
      el(
        'div',
        null,
        el('h2', null, 'Single or compare'),
        el('p', null, 'Accepts full ', code('report-*.txt'), ' files, console snippets, or two reports side by side to spot regressions.')
      ),
      el(
        'div',
        null,
        el('h2', null, 'Getting a report'),
        el('p', null, 'Run ', code('hotspot report'), ' in the server console. No plugin yet? See the ', el('a', { href: '/docs', onClick: go('/docs') }, 'installation guide'), '.')
      )
    )
  );
}

function go(path) {
  return (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    navigate(path);
  };
}

function renderDocs() {
  const page = DOCS_PAGES.find((p) => p.slug === state.route.slug) || DOCS_PAGES[0];
  const paragraphs = (list) => (list || []).map((p) => el('p', null, p));
  const block = (text) => (text ? el('pre', null, text) : null);
  return el(
    'div',
    { className: 'docs' },
    el(
      'nav',
      { className: 'docs-nav', 'aria-label': 'Documentation' },
      DOCS_PAGES.map((p) => el('a', { href: `/docs/${p.slug}`, 'aria-current': p === page ? 'page' : null, onClick: go(`/docs/${p.slug}`) }, p.title))
    ),
    el(
      'article',
      null,
      el('h1', null, page.title),
      el('p', { className: 'lead' }, page.lead),
      page.sections.map((s) =>
        el(
          'section',
          null,
          el('h2', null, s.heading),
          paragraphs(s.paragraphs),
          block(s.code),
          paragraphs(s.afterParagraphs),
          block(s.afterCode),
          s.bullets ? el('ul', null, s.bullets.map((b) => el('li', null, b))) : null,
          s.table
            ? el('div', { className: 'scroll' }, simpleTable(s.table.headers, s.table.rows.map((r) => el('tr', null, r.map((c, i) => el('td', { className: i === 0 ? 'code' : null }, c))))))
            : null
        )
      )
    )
  );
}

function pageTitle() {
  if (state.route.view === 'docs') return `${DOCS_PAGES.find((p) => p.slug === state.route.slug).title} · Hotspot`;
  return state.current && !state.loading ? reportTitle(state.current.report) : SITE_TITLE;
}

function render() {
  document.querySelectorAll('.nav-link[data-section]').forEach((link) => {
    if (link.getAttribute('data-section') === state.route.view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  document.title = pageTitle();
  const inSearch = document.activeElement?.id === 'search';
  if (state.route.view === 'docs') replace(appEl, renderDocs());
  else if (state.loading) replace(appEl, empty(`Loading report ${state.loading}`));
  else replace(appEl, state.current ? renderReport() : renderLanding());
  writeHash();
  if (inSearch) document.getElementById('search')?.focus();
}

document.querySelectorAll('[data-nav]').forEach((link) => link.addEventListener('click', go(link.getAttribute('data-nav'))));

// Back, forward and an edited hash all arrive here. The view has to be read before anything
// renders, because rendering writes the hash.
window.addEventListener('popstate', () => {
  state.route = parseRoute(window.location.pathname);
  state.loading = null;
  if (state.route.view === 'viewer' && state.route.id && (state.current?.id !== state.route.id || hashParams().has('delete'))) {
    openShared(state.route.id);
    return;
  }
  const demo = demoInHash();
  if (demo && state.current?.demo !== demo) {
    openDemo(demo);
    return;
  }
  if (state.current && state.route.view === 'viewer' && window.location.hash) {
    const { spikeSort, changedOnly } = state.view;
    state.view = { ...readHash(hashParams()), spikeSort, changedOnly };
  }
  render();
});

window.addEventListener('paste', (e) => {
  if (state.route.view !== 'viewer' || /^(TEXTAREA|INPUT)$/.test(e.target?.tagName || '')) return;
  const text = e.clipboardData?.getData('text/plain') || '';
  if (text.trim().length < 20) return;
  e.preventDefault();
  acceptText(text, 'pasted report');
});

const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  document.body.classList.add('dragging');
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('dragging');
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  document.body.classList.remove('dragging');
  if (state.route.view === 'viewer') readFile(e.dataTransfer.files[0], acceptText);
});

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || state.route.view !== 'viewer' || !state.current) return;
  const typing = /^(TEXTAREA|INPUT|SELECT)$/.test(e.target?.tagName || '');
  if (e.key === 'Escape') {
    if (typing) e.target.blur();
    if (state.view.query || state.view.plugin) setView({ query: '', plugin: '' });
  } else if (typing) {
    return;
  } else if (e.key === '/') {
    e.preventDefault();
    if (!document.getElementById('search')) setView({ tab: 'breakdown' });
    document.getElementById('search')?.focus();
  } else if (/^[1-8]$/.test(e.key)) {
    setView({ tab: TABS[Number(e.key) - 1] });
  }
});

if (state.route.view === 'viewer' && state.route.id) openShared(state.route.id);
else if (demoInHash()) openDemo(demoInHash());
else render();
