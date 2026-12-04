// GenLayer public infrastructure status page: browser entry. Reads the history that the
// status-probe workflow commits to docs/status/ and draws it. All logic is in ./status/core.mjs.
import * as S from './status/core.mjs';

const qs = new URLSearchParams(location.search);
const RAW = `https://raw.githubusercontent.com/${S.REPO}/main/docs/status/`;
// Pages serves docs/status/ next to this page; raw.githubusercontent.com has the newest commit
// without waiting for a Pages rebuild. Both are read and the newer one wins. ?data=<base URL> overrides.
const BASES = qs.get('data') ? [qs.get('data').replace(/\/?$/, '/')] : ['status/', RAW];
const DAY = 86400;

const $ = (q) => document.querySelector(q);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'text') el.textContent = v; else if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, text) { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v); if (text != null) el.textContent = text; return el; }

const fmtTime = (t) => (t == null ? '—' : new Date(t * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
const fmtDay = (t) => new Date(t * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const ago = (t) => (t == null ? '—' : `${S.fmtDur(Math.max(0, Date.now() / 1000 - t))} ago`);
const pctTxt = (p) => (p == null ? '—' : p >= 99.995 ? '100%' : `${p.toFixed(p >= 90 ? 2 : 1)}%`);
const STATE_LABEL = { up: 'Up', degraded: 'Degraded', down: 'Down', none: 'No data' };
const GLYPH = { up: '●', degraded: '▲', down: '✕', none: '○' };

const dash = { state: 'init', base: null, latest: null, runs: [], errors: [], loadedAt: null };
window.__status = dash;

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function load() {
  setPill('loading', 'Loading');
  const tries = await Promise.allSettled(BASES.map(async (base) => ({ base, latest: await getJson(`${base}latest.json`) })));
  const found = tries.filter((t) => t.status === 'fulfilled' && t.value.latest?.last).map((t) => t.value);
  const errors = tries.filter((t) => t.status === 'rejected').map((t) => String(t.reason?.message || t.reason));
  dash.errors = errors;
  if (!found.length) {
    dash.state = errors.length === BASES.length ? 'error' : 'waiting';
    dash.latest = null; dash.runs = [];
    render();
    return;
  }
  found.sort((a, b) => b.latest.last.t - a.latest.last.t);
  const { base, latest } = found[0];
  const months = S.monthsFor(latest.last.t, 31 * DAY, latest.months);
  const docs = await Promise.all(months.map((m) => getJson(`${base}history-${m}.json`).catch((e) => { dash.errors.push(String(e.message)); return null; })));
  Object.assign(dash, { state: 'ready', base, latest, runs: S.mergeRuns(docs), loadedAt: Date.now() });
  render();
}

function setPill(cls, text) { const p = $('#pill'); p.className = `pill ${cls}`; $('#pillText').textContent = text; }

const tip = $('#tip');
function showTip(evt, title, rows) {
  tip.replaceChildren(h('div', { class: 'tt', text: title }), ...rows.map(([k, v]) => h('div', { class: 'tr' }, h('span', { class: 'tk', text: k }), h('b', { text: v }))));
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  const x = Math.min(window.innerWidth - r.width - 8, Math.max(8, evt.clientX + 14));
  const y = evt.clientY + 16 + r.height > window.innerHeight ? evt.clientY - r.height - 12 : evt.clientY + 16;
  tip.style.left = `${x}px`; tip.style.top = `${Math.max(8, y)}px`;
}
const hideTip = () => { tip.hidden = true; };
function tipOn(el, title, rows) {
  el.addEventListener('mousemove', (e) => showTip(e, title, rows));
  el.addEventListener('mouseleave', hideTip);
  el.addEventListener('focus', () => { const b = el.getBoundingClientRect(); showTip({ clientX: b.left, clientY: b.bottom }, title, rows); });
  el.addEventListener('blur', hideTip);
}

function statusChip(name) {
  return h('span', { class: `st ${name}` }, h('span', { class: 'g', 'aria-hidden': 'true', text: GLYPH[name] }), STATE_LABEL[name]);
}

/** Response-time line for the last 24 hours, one y axis from zero, failed probes as red ticks. */
function sparkline(points, from, to) {
  const W = 300, H = 46, top = 4, bot = 40;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img' });
  const ok = points.filter((p) => p.ms != null);
  const max = Math.max(100, ...ok.map((p) => p.ms));
  const x = (t) => ((t - from) / Math.max(1, to - from)) * W;
  const y = (v) => bot - (v / max) * (bot - top);
  svg.append(s('line', { class: 'grid', x1: 0, x2: W, y1: bot, y2: bot }));
  // Break the line at failed probes and at gaps longer than two intervals.
  let seg = [];
  const flush = () => { if (seg.length > 1) svg.append(s('polyline', { class: 'ln', points: seg.join(' '), 'vector-effect': 'non-scaling-stroke' })); else if (seg.length === 1) { const [cx, cy] = seg[0].split(','); svg.append(s('circle', { cx, cy, r: 2, fill: 'var(--s1)' })); } seg = []; };
  let prevT = null;
  for (const p of points) {
    if (p.ms == null || (prevT != null && p.t - prevT > S.INTERVAL_SEC * 2.5)) flush();
    if (p.ms == null) svg.append(s('line', { class: 'dn', x1: x(p.t), x2: x(p.t), y1: bot - 10, y2: bot + 4, 'vector-effect': 'non-scaling-stroke' }));
    else seg.push(`${x(p.t).toFixed(1)},${y(p.ms).toFixed(1)}`);
    prevT = p.t;
  }
  flush();
  const step = W / Math.max(1, points.length);
  for (const p of points) {
    const r = s('rect', { class: 'hit', x: Math.max(0, x(p.t) - step / 2), y: 0, width: Math.max(4, step), height: H });
    r.addEventListener('mousemove', (e) => showTip(e, fmtTime(p.t), [['State', STATE_LABEL[S.STATE_NAME[p.s]]], ['Response time', p.ms == null ? 'no answer' : `${p.ms} ms`]]));
    r.addEventListener('mouseleave', hideTip);
    svg.append(r);
  }
  svg.setAttribute('aria-label', ok.length ? `Response time over the last 24 hours: ${ok.length} answered probes, median ${median(ok.map((p) => p.ms))} ms, highest ${Math.max(...ok.map((p) => p.ms))} ms; ${points.length - ok.length} failed` : 'No response times in the last 24 hours');
  return h('div', { class: 'spark' }, svg, h('div', { class: 'axisrow' }, h('span', { text: '24 h ago' }), h('span', { text: ok.length ? `peak ${Math.max(...ok.map((p) => p.ms))} ms` : '' }), h('span', { text: 'now' })));
}
const median = (a) => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.floor((b.length - 1) / 2)] : null; };

function strip(days) {
  const el = h('div', { class: 'strip', role: 'img', 'aria-label': `Last 30 days: ${days.filter((d) => d.state === S.STATE.UP).length} days fully up, ${days.filter((d) => d.state === S.STATE.DEGRADED).length} degraded, ${days.filter((d) => d.state === S.STATE.DOWN).length} with failed probes, ${days.filter((d) => d.state == null).length} without data` });
  for (const d of days) {
    const name = d.state == null ? 'none' : S.STATE_NAME[d.state];
    const i = h('i', { class: name, tabindex: '0' });
    tipOn(i, `${d.day} (UTC)`, d.probes ? [['Available', pctTxt(d.pct)], ['Probes', String(d.probes)], ['Failed', String(d.down)], ['Degraded', String(d.degraded)]] : [['No data', 'not recorded']]);
    el.append(i);
  }
  return h('div', {}, el, h('div', { class: 'axisrow' }, h('span', { text: '30 days ago' }), h('span', { text: 'today' })));
}

function uptimeCell(label, u, firstRun) {
  const sub = u.probes === 0 ? 'no data yet' : u.partial ? `since ${fmtDay(Math.max(u.first, firstRun))} · ${u.probes} probes` : `${u.probes} probes${u.coverage < 0.9 ? ` · ${Math.round(u.coverage * 100)}% of schedule` : ''}`;
  return h('div', {}, h('div', { class: 'k', text: label }), h('div', { class: 'v', text: pctTxt(u.pct) }), h('div', { class: 's', text: sub }));
}

function render() {
  const L = dash.latest;
  const endpoints = L?.endpoints?.length ? L.endpoints : S.ENDPOINTS;
  const nowSec = Date.now() / 1000;
  const lastT = L?.last?.t ?? null;

  // Freshness bar
  const fr = S.freshness(lastT, nowSec, L?.intervalSec || S.INTERVAL_SEC);
  if (dash.state === 'error') setPill('error', 'Error');
  else if (!L) setPill('stale', 'Waiting');
  else setPill(fr === 'fresh' ? 'live' : fr === 'late' ? 'stale' : 'error', fr === 'fresh' ? 'Recording' : fr === 'late' ? 'Late' : 'Stale');
  $('#fLast').replaceChildren(L ? h('span', {}, 'Last probe ', h('b', { text: fmtTime(lastT) }), ` (${ago(lastT)})`) : 'No probe has been recorded yet.');
  $('#fSince').replaceChildren(L ? h('span', {}, 'Collecting since ', h('b', { text: fmtTime(L.firstRun) }), ` · ${L.runs} runs`) : 'Collecting since: waiting for the first workflow run.');
  $('#fSrc').textContent = dash.base ? `Data: ${dash.base === RAW ? 'raw.githubusercontent.com' : dash.base}` : '';
  const err = $('#err');
  if (dash.state === 'error') { err.hidden = false; err.textContent = `Could not read the recorded history: ${dash.errors.join('; ')}`; } else err.hidden = true;
  if (L && fr === 'stale') { err.hidden = false; err.textContent = `The newest probe is ${ago(lastT)}. The workflow normally runs every 15 minutes; it may be paused or delayed, so the statuses below may be out of date.`; }

  // Banner
  const ov = L ? S.overall(L.last.r) : 'unknown';
  const bannerText = { operational: 'All probed endpoints were up at the last probe', degraded: 'Some endpoints were degraded at the last probe', partial: 'Some endpoints were down at the last probe', major: 'Every endpoint failed at the last probe (this can also be a problem on the probe side)', unknown: 'No data yet: collecting starts with the first workflow run' }[ov];
  $('#banner').className = `panel banner ${ov}`; $('h1 .dot').style.background = { operational: 'var(--accent2)', degraded: 'var(--warn)', partial: 'var(--bad)', major: 'var(--bad)' }[ov] || 'var(--muted)'; $('#bannerText').textContent = bannerText;
  $('#bannerSub').textContent = L ? `${Object.values(L.last.r).filter((x) => x.s !== S.STATE.DOWN).length} of ${Object.keys(L.last.r).length} answering · ${fmtTime(lastT)}` : '';

  $('#legend').replaceChildren(...['up', 'degraded', 'down', 'none'].map((n) => h('span', { class: 'k2' }, statusChip(n))));

  // Endpoints, grouped
  const runs = dash.runs; const end = lastT ?? nowSec;
  const groups = [...new Set(endpoints.map((e) => e.group))];
  const latestRows = [];
  $('#eps').replaceChildren(...groups.map((g) => h('div', { class: 'group' }, h('h2', { class: 'small muted', text: g }), ...endpoints.filter((e) => e.group === g).map((ep) => {
    const cur = L?.last?.r?.[ep.id];
    const name = cur ? S.STATE_NAME[cur.s] : 'none';
    const u24 = S.uptime(runs, ep.id, end - DAY, end); const u7 = S.uptime(runs, ep.id, end - 7 * DAY, end); const u30 = S.uptime(runs, ep.id, end - 30 * DAY, end);
    latestRows.push(h('tr', {}, h('td', { text: ep.name }), h('td', {}, statusChip(name)), h('td', { class: 'num', text: cur ? (cur.code || '—') : '—' }), h('td', { class: 'num', text: cur?.ms ?? '—' }),
      h('td', { class: 'num', text: cur?.head?.toLocaleString() ?? '—' }), h('td', { class: 'num', text: cur?.age != null ? S.fmtDur(cur.age) : '—' }),
      h('td', { class: 'num', text: pctTxt(u24.pct) }), h('td', { class: 'num', text: pctTxt(u7.pct) }), h('td', { class: 'num', text: pctTxt(u30.pct) }), h('td', { class: 'small', text: cur?.note || '' })));
    const now = h('div', { class: 'now' }, statusChip(name));
    if (cur) {
      now.append(h('span', {}, 'HTTP ', h('b', { text: cur.code || '—' })), h('span', {}, h('b', { text: cur.ms != null ? `${cur.ms} ms` : '—' })));
      if (cur.head != null) now.append(h('span', {}, 'head ', h('b', { text: cur.head.toLocaleString() })), h('span', {}, 'block age ', h('b', { text: S.fmtDur(cur.age) })));
    }
    return h('div', { class: 'ep' },
      h('div', {}, h('div', { class: 'nm', text: ep.name }), h('a', { class: 'url mono', href: ep.url, rel: 'noopener', text: ep.url.replace(/^https:\/\//, '') }), now,
        cur?.note ? h('div', { class: 'note', text: cur.note }) : null,
        ep.kind === 'rpc' ? h('div', { class: 'note', text: ep.head ? `JSON-RPC eth_chainId = ${ep.chainId}, eth_blockNumber and the latest block's timestamp` : `JSON-RPC eth_chainId = ${ep.chainId}` }) : null),
      h('div', { class: 'ups' }, uptimeCell('24 h', u24, L?.firstRun), uptimeCell('7 days', u7, L?.firstRun), uptimeCell('30 days', u30, L?.firstRun)),
      h('div', {}, sparkline(S.latencySeries(runs, ep.id, end - DAY, end), end - DAY, end), strip(S.dailyStrip(runs, ep.id, end, 30))));
  }))));
  $('#lt').replaceChildren(...(L ? latestRows : [h('tr', {}, h('td', { colspan: '10', class: 'muted', text: 'No probe yet.' }))]));
  $('#rawLinks').replaceChildren(...(L ? ['Raw data: ', h('a', { href: `${dash.base}latest.json`, text: 'latest.json' }), ...L.months.flatMap((m) => [' · ', h('a', { href: `${dash.base}history-${m}.json`, text: `history-${m}.json` })])] : ['Raw data appears in docs/status/ after the first run.']));

  // Incidents
  const names = Object.fromEntries(endpoints.map((e) => [e.id, e.name]));
  const minFails = L?.thresholds?.minFails ?? S.MIN_FAILS;
  const incs = S.allIncidents(runs, endpoints.map((e) => e.id), { minFails }).filter((x) => (x.end ?? end) >= end - 30 * DAY);
  dash.incidents = incs;
  $('#incs').replaceChildren(...(incs.length ? incs.map((x) => h('div', { class: 'inc' },
    statusChip(x.kind === 'outage' ? 'down' : 'degraded'),
    h('div', {}, h('b', { text: `${names[x.id] || x.id}: ${x.kind === 'outage' ? 'outage' : 'degraded'}` }), h('div', { class: 'small muted', text: `${fmtTime(x.start)} to ${x.ongoing ? 'now (ongoing)' : fmtTime(x.end)} · ${x.probes} probes not up (${x.down} failed, ${x.degraded} degraded)${x.notes.length ? ' · ' + x.notes.join('; ') : ''}` })),
    h('div', { class: 'small', text: x.ongoing ? `${S.fmtDur(end - x.start)}+` : `about ${S.fmtDur(x.duration)}` })))
    : [h('p', { class: 'empty', text: L ? `No incidents recorded since ${fmtTime(L.firstRun)}.` : 'Nothing recorded yet.' })]));

  // Method
  const th = L?.thresholds || { timeoutMs: S.TIMEOUT_MS, slowMs: S.SLOW_MS, staleSec: S.STALE_SEC, minFails: S.MIN_FAILS };
  $('#method').replaceChildren(
    h('p', { text: `Each run sends one request to each endpoint with a ${th.timeoutMs / 1000} s timeout and the User-Agent "${S.USER_AGENT}". Down: no answer, a timeout, an HTTP status of 400 or more, a JSON-RPC error or the wrong chain id. Degraded: answered but slower than ${th.slowMs} ms, or for the chain RPC a head block older than ${S.fmtDur(th.staleSec)}. Web pages are timed to the response headers and the body is not downloaded.` }),
    h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Endpoint' }), h('th', { text: 'URL' }), h('th', { text: 'Check' }), h('th', { text: 'Source' }))),
      h('tbody', {}, ...endpoints.map((e) => h('tr', {}, h('td', { text: e.name }), h('td', { class: 'mono', text: e.url }), h('td', { text: e.kind === 'rpc' ? `POST JSON-RPC, chain ${e.chainId}${e.head ? ', head freshness' : ''}` : 'GET' }), h('td', { class: 'small', style: 'white-space:normal', text: e.source })))))));
}

$('#refresh').addEventListener('click', () => load().catch(fail));
$('#theme').addEventListener('click', () => { const root = document.documentElement; const light = root.classList.contains('light') || (!root.classList.contains('dark') && matchMedia('(prefers-color-scheme: light)').matches); root.classList.toggle('light', !light); root.classList.toggle('dark', light); try { localStorage.setItem('theme', light ? 'dark' : 'light'); } catch { /* ignore */ } });
try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.classList.add(t); } catch { /* ignore */ }
function fail(e) { dash.state = 'error'; dash.errors.push(String(e?.message || e)); render(); }
render();
load().catch(fail);
setInterval(() => { if (document.visibilityState === 'visible') load().catch(fail); }, 5 * 60 * 1000);
dash.reload = () => load();
