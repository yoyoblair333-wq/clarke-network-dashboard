// GenLayer Network Weather: browser entry. Reads the report the daily workflow commits to docs/weather/,
// draws it, reads it aloud with the browser's own speech synthesis, and can compute a live 24-hour reading
// from the public RPC when no recent report is published. All chain logic and wording: ./weather/core.mjs.
import * as W from './weather/core.mjs';
import * as C from './consensus/core.mjs';
import { readViews } from './weather/views.mjs';

const qs = new URLSearchParams(location.search);
const RAW = `https://raw.githubusercontent.com/${W.REPO}/main/docs/weather/`;
// Pages serves docs/weather/ next to this page; raw.githubusercontent.com has the newest commit before Pages
// rebuilds. Both are read and the newer wins. ?data=<base URL> overrides (used for testing).
const BASES = qs.get('data') ? [qs.get('data').replace(/\/?$/, '/')] : ['weather/', RAW];
const STALE_SEC = 30 * 3600; // a report is due about 20 minutes after each UTC midnight
const AUTO_LIVE_SEC = 48 * 3600; // with nothing newer than this, compute a live reading automatically
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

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

const state = { status: 'init', report: null, index: null, base: null, source: null, errors: [], live: null, speech: { supported: 'speechSynthesis' in window, voice: null } };
window.__weather = state;

// ------------------------------------------------------------------------------------------------
// Weather art (constant markup, no chain data)
// ------------------------------------------------------------------------------------------------
const CLOUD = 'M17 50h31a10 10 0 0 0 1-20 13.5 13.5 0 0 0-26-3.5A11.5 11.5 0 0 0 17 50z';
const SUN = (x = 32, y = 32, r = 12.5) => `<g class="rays" stroke="var(--sun)" stroke-width="3.2" stroke-linecap="round" style="transform-origin:${x}px ${y}px">${Array.from({ length: 8 }, (_, k) => { const a = (k * Math.PI) / 4; const c = Math.cos(a); const sn = Math.sin(a); return `<line x1="${(x + c * (r + 5)).toFixed(1)}" y1="${(y + sn * (r + 5)).toFixed(1)}" x2="${(x + c * (r + 11)).toFixed(1)}" y2="${(y + sn * (r + 11)).toFixed(1)}"/>`; }).join('')}</g><circle cx="${x}" cy="${y}" r="${r}" fill="var(--sun)"/><circle cx="${x - r / 3}" cy="${y - r / 3}" r="${r / 2.6}" fill="var(--sun2)" opacity=".75"/>`;
const ART = {
  sunny: SUN(),
  partly: `${SUN(25, 24, 10.5)}<g class="cl"><path d="${CLOUD}" transform="translate(6 4)" fill="var(--cloud)" stroke="var(--cloud2)" stroke-width="1.4"/></g>`,
  cloudy: `<g class="cl2"><path d="${CLOUD}" transform="translate(13 -9) scale(.78)" fill="var(--cloud2)" opacity=".8"/></g><g class="cl"><path d="${CLOUD}" transform="translate(-2 2)" fill="var(--cloud)" stroke="var(--cloud2)" stroke-width="1.4"/></g>`,
  stormy: `<g class="cl2"><path d="${CLOUD}" transform="translate(12 -12) scale(.75)" fill="var(--cloud2)" opacity=".7"/></g><g class="cl"><path d="${CLOUD}" transform="translate(-1 -6)" fill="var(--storm)"/></g><path class="bolt" d="M34 40l-8 12h7l-4 10 12-15h-7l5-7z" fill="var(--bolt)"/><g stroke="var(--rain)" stroke-width="2.4" stroke-linecap="round"><line class="drop" x1="20" y1="48" x2="17" y2="55"/><line class="drop" x1="47" y1="48" x2="44" y2="55"/><line class="drop" x1="54" y1="47" x2="51" y2="54"/></g>`,
  unknown: `<g class="cl"><path d="${CLOUD}" transform="translate(0 -8)" fill="var(--cloud2)" opacity=".75"/></g><g class="mist" stroke="var(--fog)" stroke-width="2.6" stroke-linecap="round"><line x1="12" y1="48" x2="40" y2="48"/><line x1="22" y1="54" x2="52" y2="54"/><line x1="14" y1="60" x2="34" y2="60"/></g>`,
};
function art(condition, { mini = false, label = null } = {}) {
  const wrap = document.createElement('span');
  wrap.innerHTML = `<svg class="wx${mini ? ' mini' : ''}" viewBox="0 0 64 64" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>${ART[condition] || ART.unknown}</svg>`;
  return wrap.firstChild;
}

// ------------------------------------------------------------------------------------------------
// Formatting
// ------------------------------------------------------------------------------------------------
const num = W.num; const pct = W.pct;
function shortDur(sec) { if (sec == null) return '–'; if (sec < 90) return `${Math.round(sec)} s`; if (sec < 5400) return `${Math.round(sec / 60)} min`; return `${num(sec / 3600, 1)} h`; }
const fmtTs = (t, opt = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) => new Date(t * 1000).toLocaleString('en-GB', opt) + (opt.timeZone === 'UTC' ? ' UTC' : '');
const shortDate = (d) => new Date(W.dayStart(d) * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekday = (d) => new Date(W.dayStart(d) * 1000).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });

/** What each tracked number is, how to show it, and which direction is healthier. */
const MEASURES = [
  { k: 'finalized', label: 'Transactions finalized', f: (v) => num(v), better: 1, kind: 'count' },
  { k: 'newTx', label: 'Transactions submitted', f: (v) => num(v), better: 0, kind: 'count' },
  { k: 'finalityP50', label: 'Median time to finality', f: shortDur, better: -1, kind: 'dur' },
  { k: 'finalityP90', label: '90th percentile finality', f: shortDur, better: -1, kind: 'dur', noBase: true },
  { k: 'activeValidators', label: 'Validators voting', f: (v) => num(v), better: 1, kind: 'count' },
  { k: 'idleShare', label: 'Idle seats (share)', f: pct, better: -1, kind: 'rate' },
  { k: 'timeoutRate', label: 'Vote timeouts (share)', f: pct, better: -1, kind: 'rate' },
  { k: 'leaderTimeouts', label: 'Leader timeouts', f: (v) => num(v), better: -1, kind: 'count' },
  { k: 'strikes', label: 'Idleness strikes', f: (v) => num(v), better: -1, kind: 'count' },
  { k: 'bans', label: 'Idleness bans', f: (v) => num(v), better: -1, kind: 'count' },
  { k: 'appeals', label: 'Appeals started', f: (v) => num(v), better: 0, kind: 'count' },
  { k: 'undetermined', label: 'Undetermined transactions', f: (v) => num(v), better: -1, kind: 'count' },
];
const MK = Object.fromEntries(MEASURES.map((m) => [m.k, m]));
/** Change from a to b as short text plus a health class. */
function delta(mk, b, a) {
  if (a == null || b == null) return { t: '–', cls: 'flat' };
  let t; let d = b - a;
  if (mk.kind === 'rate') { const pts = d * 100; t = Math.abs(pts) < 0.05 ? 'same' : `${pts > 0 ? '+' : '−'}${num(Math.abs(pts), Math.abs(pts) < 10 ? 1 : 0)} pts`; d = Math.abs(pts) < 0.05 ? 0 : d; }
  else if (mk.kind === 'dur') { t = Math.abs(d) < 30 ? 'same' : `${d > 0 ? '+' : '−'}${shortDur(Math.abs(d))}`; if (Math.abs(d) < 30) d = 0; }
  else if (a === 0) t = d === 0 ? 'same' : `+${num(d)}`;
  else { const r = d / a; t = d === 0 ? 'same' : Math.abs(r) < 0.1 || Math.abs(d) < 3 ? `${d > 0 ? '+' : '−'}${num(Math.abs(d))}` : `${d > 0 ? '+' : '−'}${num(Math.abs(r) * 100)}%`; }
  const cls = d === 0 || !mk.better ? 'flat' : (d > 0) === (mk.better > 0) ? 'good' : 'bad';
  const arrow = d === 0 ? '' : d > 0 ? '▲ ' : '▼ ';
  return { t: arrow + t, cls };
}

// ------------------------------------------------------------------------------------------------
// Loading
// ------------------------------------------------------------------------------------------------
async function getJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}
const newer = (a, b) => ((a?.date || '') > (b?.date || '') || ((a?.date || '') === (b?.date || '') && (a?.generatedAt || '') > (b?.generatedAt || '')));

async function load() {
  const want = W.isDate(qs.get('date')) ? qs.get('date') : null;
  notice(null);
  const tries = await Promise.allSettled(BASES.map(async (base) => ({ base, latest: await getJson(`${base}latest.json`), index: await getJson(`${base}index.json`).catch(() => null) })));
  state.errors = tries.filter((t) => t.status === 'rejected').map((t) => String(t.reason?.message || t.reason));
  const found = tries.filter((t) => t.status === 'fulfilled' && t.value.latest?.deployments).map((t) => t.value);
  found.sort((a, b) => (newer(a.latest, b.latest) ? -1 : 1));
  const best = found[0] || null;
  state.base = best?.base ?? null;
  // The longest index wins (Pages may lag raw by a commit).
  state.index = tries.filter((t) => t.status === 'fulfilled' && t.value.index?.days).map((t) => t.value.index).sort((a, b) => (b.updated || '').localeCompare(a.updated || '') || b.days.length - a.days.length)[0] || null;
  let report = best?.latest || null;
  if (want && report && report.date !== want) {
    report = null;
    for (const base of BASES) { try { report = await getJson(`${base}${want}.json`); } catch { /* try the next */ } if (report) break; }
    if (!report) notice(`There is no published report for ${shortDate(want)} (UTC). Showing the latest one instead.`, 'warn');
    report = report || best?.latest || null;
  }
  const now = Date.now() / 1000;
  if (qs.get('live') === '1' || !best || (!want && now - best.latest.toTs > AUTO_LIVE_SEC)) {
    if (report) show(report, best ? 'published' : null);
    return runLive(best ? 'stale' : 'none');
  }
  show(report, 'published');
  if (!want && now - report.toTs > STALE_SEC) notice(`The report for ${W.longDate(W.utcDate(now - W.DAY))} has not been published yet.`, 'warn', h('button', { type: 'button', onclick: () => runLive('late'), text: 'Compute a live reading' }));
}

// ------------------------------------------------------------------------------------------------
// Live reading in the browser (fallback): the same collect() and wording as the daily job
// ------------------------------------------------------------------------------------------------
let liveBusy = false;
async function runLive(why) {
  if (liveBusy) return; liveBusy = true;
  stopSpeech();
  const bar = h('progress', { max: 100 }); const phase = h('span', { text: 'connecting to the public RPC' });
  const msg = why === 'none' ? 'No published report was found, so this page is reading the chain itself.' : why === 'stale' ? 'The newest published report is more than two days old, so this page is reading the chain itself.' : 'Reading the last 24 hours and the week before them from the public RPC.';
  notice(msg, 'warn', bar, phase);
  $('#live').disabled = true;
  const rpc = C.createRpc({ url: qs.get('rpc') || W.DEFAULT_RPC });
  const windows = W.windowsFor({ endTs: Math.floor(Date.now() / 1000) });
  try {
    const res = await W.collect(rpc, { windows, tsBudget: 400, readViews: () => readViews(rpc), onPhase: (p, pc) => { phase.textContent = p; if (pc != null) bar.value = pc; } });
    const w = windows[windows.length - 1];
    const r = W.buildReport({ date: w.date, fromTs: w.fromTs, toTs: w.toTs, mode: 'rolling', perDep: res.perDep, views: res.views, generatedAt: new Date().toISOString(), source: 'browser',
      coverage: { rpc: rpc.url, head: res.head, headTs: res.headTs, scanFrom: res.scanFrom, scanTo: res.scanTo, scanFromTs: res.scanFromTs, events: res.counts.events, undecoded: res.counts.undecoded, rpcRequests: rpc.stats.requests, rateLimited: rpc.stats.rateLimited, logsCarryTimestamps: res.logsCarryTimestamps } });
    state.live = { at: Date.now(), counts: res.counts, rpc: { ...rpc.stats } };
    show(r, 'live');
    notice(`Live reading of the last 24 hours, computed in your browser from ${num(res.counts.events)} on-chain events (${num(rpc.stats.requests)} RPC requests).`, null);
  } catch (e) {
    state.errors.push(String(e?.message || e));
    notice(`The live reading failed: ${e?.message || e}. The public RPC may be busy; try again in a minute.`, 'err', h('button', { type: 'button', onclick: () => { liveBusy = false; runLive(why); }, text: 'Try again' }));
    if (!state.report) show(null, null);
  } finally { liveBusy = false; $('#live').disabled = false; }
}

function notice(text, kind = null, ...extra) {
  const el = $('#notice');
  if (!text) { el.hidden = true; el.replaceChildren(); return; }
  el.hidden = false; el.className = `notice${kind ? ` ${kind}` : ''}`; el.replaceChildren(h('span', { text }), ...extra);
}

// ------------------------------------------------------------------------------------------------
// Rendering
// ------------------------------------------------------------------------------------------------
let speechItems = [];
function show(r, source) {
  state.report = r; state.source = source; state.status = r ? 'ready' : 'empty';
  stopSpeech(); speechItems = [];
  const hero = $('#hero');
  if (!r) {
    hero.dataset.c = 'unknown'; $('#art').replaceChildren(art('unknown'));
    $('#headline').textContent = 'No reading yet'; $('#intro').textContent = 'No report could be loaded and the live reading did not finish.';
    $('#chips').replaceChildren(); $('#deps').replaceChildren(); $('#meta').replaceChildren(); $('#play').disabled = true;
    renderArchive(); return;
  }
  const rolling = r.kind === 'rolling';
  hero.dataset.c = r.condition;
  $('#art').replaceChildren(art(r.condition, { label: W.CONDITION[r.condition] }));
  $('#kicker').textContent = rolling ? `Live reading · last 24 hours to ${fmtTs(r.toTs, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}` : `Network weather · ${W.longDate(r.date)} · UTC`;
  $('#headline').textContent = r.headline;
  document.title = `${r.headline} · GenLayer Network Weather`;
  const intro = $('#intro'); intro.textContent = r.intro;
  const order = r.order || W.DEP_LIST.map((d) => d.key);
  $('#chips').replaceChildren(...order.map((k) => { const d = r.deployments[k]; return h('li', { class: 'chip' }, art(d.condition, { mini: true }), h('span', {}, `${d.name} `, h('b', { text: W.CONDITION[d.condition] }))); }));
  speechItems.push({ text: W.toSpeech(r.intro), el: intro, gap: 450 }, { text: `${r.headline}.`, el: $('#headline'), gap: 700 });

  const meta = [];
  if (source === 'live') meta.push(`Computed in your browser at ${fmtTs(Date.parse(r.generatedAt) / 1000)}`);
  else meta.push(`${r.backfilled ? 'Backfilled' : 'Published'} ${fmtTs(Date.parse(r.generatedAt) / 1000)} by the daily run`);
  if (r.coverage?.scanFrom != null) meta.push(`blocks ${num(r.coverage.scanFrom)}–${num(r.coverage.scanTo)}`);
  if (r.coverage?.events != null) meta.push(`${num(r.coverage.events)} events read${r.coverage.undecoded ? `, ${num(r.coverage.undecoded)} undecoded` : ''}`);
  if (state.base && source === 'published') meta.push(h('a', { href: `${state.base}${r.date}.json`, text: 'report JSON' }));
  $('#meta').replaceChildren(...meta.map((x) => h('span', {}, x)));

  $('#deps').replaceChildren(...order.map((k) => depCard(k, r)));
  speechItems.push({ text: r.outro, el: null, gap: 0 });
  for (const n of r.notes || []) speechItems.splice(speechItems.length - 1, 0, { text: W.toSpeech(n), el: null, gap: 300 });
  $('#play').disabled = !state.speech.supported;
  renderChanges(r); renderArchive();
}

function depCard(k, r) {
  const d = r.deployments[k]; const m = d.metrics; const y = d.yesterday; const b = d.baseline;
  const brief = h('div', { class: 'brief' });
  const sents = d.text.sentences; const speech = d.text.speech || sents.map(W.toSpeech);
  const spans = sents.map((t, i) => h('span', { class: `s${i === 0 ? ' lead' : ''}`, text: t }));
  // Lead alone, then paragraphs of three sentences.
  const groups = [[0]]; for (let i = 1; i < spans.length; i += 3) groups.push([i, i + 1, i + 2].filter((j) => j < spans.length));
  for (const g of groups) brief.append(h('p', {}, ...g.flatMap((i, n) => (n ? [' ', spans[i]] : [spans[i]]))));
  spans.forEach((el, i) => speechItems.push({ text: speech[i] || W.toSpeech(sents[i]), el, gap: i === spans.length - 1 ? 700 : 320 }));

  const v = d.views;
  const facts = [d.text.facts, v && v.selectable != null ? `now ${num(v.selectable)} selectable · ${num(v.banned ?? 0)} banned · ${num(v.quarantined ?? 0)} quarantined${v.epoch != null ? ` · epoch ${v.epoch}` : ''}` : null].filter(Boolean).join(' · ');
  const card = h('section', { class: 'panel dep', 'aria-labelledby': `h-${k}` },
    h('h2', { id: `h-${k}` }, art(d.condition, { label: W.CONDITION[d.condition] }), h('span', { text: d.text.headline })),
    facts ? h('p', { class: 'facts', text: facts }) : null, brief);
  if (!m) return card;
  const days = indexSeries(k, r.date, 14);
  const tile = (key, label, value, sub) => {
    const mk = MK[key]; const dd = delta(mk, m[key], y?.[key]);
    return h('div', { class: 'tile' }, h('div', { class: 'k', text: label }), h('div', { class: 'v', text: value }),
      h('div', { class: 'd' }, y ? h('span', { class: dd.cls, text: dd.t, title: 'Change since the day before' }) : null, h('span', { text: sub ?? (b && b[key] != null ? `norm ${mk.f(b[key])}` : 'no norm yet') })),
      days ? h('div', { class: 'sp' }, spark(days.map((x) => x[key]), mk)) : null);
  };
  const L = m.lastEpoch;
  card.append(h('div', { class: 'tiles' },
    tile('finalized', 'Finalized', num(m.finalized)),
    tile('finalityP50', 'Median finality', shortDur(m.finalityP50)),
    tile('activeValidators', 'Validators voting', num(m.activeValidators)),
    tile('idleShare', 'Idle seats', pct(m.idleShare), m.seats ? `${num(m.idleSeats)} of ${num(m.seats)}` : null),
    tile('strikes', 'Strikes · bans', `${num(m.strikes)} · ${num(m.bans)}`, L ? `epoch ${L.epoch}: ${num(L.strikes)} · ${num(L.bans)}` : null),
    tile('appeals', 'Appeals', num(m.appeals), m.appeals ? `${num(m.appealsKept)} kept · ${num(m.appealsChanged)} changed` : null)));
  if (m.hourly?.finalized?.length) card.append(hours(m.hourly.finalized, r));
  return card;
}

/** Index rows for one deployment ending at `date`, oldest first, one per calendar day (null for gaps). */
function indexSeries(k, date, n) {
  const rows = new Map((state.index?.days || []).map((x) => [x.date, x]));
  if (rows.size < 2) return null;
  const out = [];
  for (let i = n - 1; i >= 0; i--) { const dt = W.addDays(date, -i); const x = rows.get(dt); out.push({ date: dt, ...(x?.deps?.[k] || {}) }); }
  return out.filter((x) => x.finalized != null).length >= 2 ? out : null;
}

function spark(vals, mk) {
  const W2 = 120; const H = 26; const n = vals.length;
  const xs = (i) => (n === 1 ? W2 / 2 : (i * W2) / (n - 1));
  const ok = vals.filter((x) => x != null && Number.isFinite(x));
  const lo = Math.min(...ok, 0); const hi = Math.max(...ok, lo + 1e-9);
  const ys = (v) => H - 2 - ((v - lo) / (hi - lo || 1)) * (H - 4);
  const svg = s('svg', { viewBox: `0 0 ${W2} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': `${mk.label}, last ${n} days: ${vals.map((v) => (v == null ? 'no data' : mk.f(v))).join(', ')}` });
  let seg = [];
  const flush = () => { if (seg.length > 1) { svg.append(s('path', { class: 'ar', d: `M${seg[0][0]},${H} L${seg.map((p) => p.join(',')).join(' L')} L${seg[seg.length - 1][0]},${H}Z` }), s('polyline', { class: 'ln', points: seg.map((p) => p.join(',')).join(' ') })); } seg = []; };
  vals.forEach((v, i) => { if (v == null || !Number.isFinite(v)) flush(); else seg.push([xs(i).toFixed(1), ys(v).toFixed(1)]); });
  flush();
  const last = vals[n - 1]; if (last != null) svg.append(s('circle', { class: 'dot', cx: xs(n - 1), cy: ys(last), r: 2.2 }));
  return svg;
}

function hours(vals, r) {
  const n = vals.length; const max = Math.max(1, ...vals); const Wd = 480; const H = 64; const bw = Wd / n;
  const svg = s('svg', { viewBox: `0 0 ${Wd} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': `Transactions finalized per hour: ${vals.join(', ')}` });
  vals.forEach((v, i) => { const hh = Math.max(v ? 2 : 0, ((H - 14) * v) / max); const rect = s('rect', { x: (i * bw + 1).toFixed(1), y: (H - 12 - hh).toFixed(1), width: (bw - 2).toFixed(1), height: hh.toFixed(1), rx: 2 }); tipOn(rect, () => `${String(new Date((r.fromTs + i * 3600) * 1000).getUTCHours()).padStart(2, '0')}:00 UTC · ${num(v)} finalized`); svg.append(rect); });
  for (const i of [0, 6, 12, 18]) if (i < n) svg.append(s('text', { x: i * bw + 2, y: H - 1 }, r.kind === 'rolling' ? `−${24 - i} h` : `${String(i).padStart(2, '0')}:00`));
  return h('div', { class: 'hours' }, h('div', { class: 'small muted', text: r.kind === 'rolling' ? 'Finalized per hour, last 24 hours' : 'Finalized per hour (UTC)' }), svg);
}

function renderChanges(r) {
  const body = $('#chg'); body.replaceChildren();
  for (const k of r.order || W.DEP_LIST.map((d) => d.key)) {
    const d = r.deployments[k]; const m = d.metrics;
    body.append(h('tr', {}, h('th', { colspan: 5, scope: 'rowgroup', text: d.name })));
    if (!m) { body.append(h('tr', {}, h('td', { colspan: 5, class: 'empty', text: 'No reading for this day.' }))); continue; }
    for (const mk of MEASURES) {
      const y = d.yesterday?.[mk.k]; const v = m[mk.k]; const b = mk.noBase ? null : d.baseline?.[mk.k];
      const dd = delta(mk, v, y);
      body.append(h('tr', {}, h('td', { class: 'metric', text: mk.label }), h('td', { class: 'num', text: y == null ? '–' : mk.f(y) }), h('td', { class: 'num', text: v == null ? '–' : mk.f(v) }),
        h('td', { class: `num ${dd.cls}`, text: dd.t }), h('td', { class: 'num muted', text: b == null ? '–' : mk.f(b) })));
    }
  }
}

function renderArchive() {
  const strip = $('#strip'); strip.replaceChildren();
  const days = state.index?.days || [];
  const cur = state.report?.kind === 'daily' ? state.report.date : null;
  if (!days.length) { strip.append(h('p', { class: 'empty', text: 'The archive starts with the first published report.' })); $('#trends').replaceChildren(h('p', { class: 'empty', text: 'The trend lines appear once a few days are recorded.' })); $('#legend').replaceChildren(); return; }
  const newest = days[0].date; const span = Math.min(30, Math.max(7, Math.round((W.dayStart(newest) - W.dayStart(days[days.length - 1].date)) / W.DAY) + 1));
  const by = new Map(days.map((x) => [x.date, x]));
  for (let i = span - 1; i >= 0; i--) {
    const dt = W.addDays(newest, -i); const x = by.get(dt);
    const label = `${weekday(dt)} ${shortDate(dt)}`;
    if (!x) { strip.append(h('div', { class: 'day none', role: 'listitem', title: `${label}: no report` }, h('div', { class: 'wd', text: weekday(dt) }), art('unknown', { mini: true }), h('div', { text: shortDate(dt) }))); continue; }
    const a = h('a', { class: 'day', role: 'listitem', href: `?date=${dt}`, title: `${label}: ${x.headline}`, 'aria-current': dt === cur ? 'date' : null,
      onclick: (e) => { e.preventDefault(); openDay(dt); } }, h('div', { class: 'wd', text: weekday(dt) }), art(x.condition, { mini: true, label: W.CONDITION[x.condition] }), h('div', { text: shortDate(dt) }));
    strip.append(a);
  }
  requestAnimationFrame(() => { strip.scrollLeft = strip.scrollWidth; });
  renderTrends(days);
}

function renderTrends(days) {
  const rows = [...days].reverse().slice(-60);
  const el = $('#trends');
  if (rows.length < 2) { el.replaceChildren(h('p', { class: 'empty', text: 'The trend lines appear once a few days are recorded.' })); return; }
  const deps = W.DEP_LIST.map((d) => d.key).reverse(); // Bradbury solid, Clarke dashed
  $('#legend').replaceChildren(...deps.map((k, i) => h('span', {}, h('i', { style: `background:${i ? 'var(--accent2)' : 'var(--accent)'}` }), W.DEPLOYMENTS[k].name)));
  const charts = ['finalized', 'finalityP50', 'activeValidators', 'idleShare', 'timeoutRate', 'strikes'].map((key) => {
    const mk = MK[key]; const Wd = 300; const H = 70; const n = rows.length;
    const vals = deps.map((k) => rows.map((x) => x.deps?.[k]?.[key] ?? null));
    const all = vals.flat().filter((v) => v != null && Number.isFinite(v));
    const hi = Math.max(1e-9, ...all); const ys = (v) => H - 14 - (v / hi) * (H - 22); const xs = (i) => (n === 1 ? Wd / 2 : (i * Wd) / (n - 1));
    const svg = s('svg', { viewBox: `0 0 ${Wd} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': `${mk.label} per day` });
    svg.append(s('line', { class: 'gr', x1: 0, x2: Wd, y1: H - 14, y2: H - 14 }));
    vals.forEach((series, di) => {
      let pts = []; const flush = () => { if (pts.length > 1) svg.append(s('polyline', { class: di ? 'l2' : 'l1', points: pts.join(' ') })); else if (pts.length === 1) { const [x, y] = pts[0].split(','); svg.append(s('circle', { cx: x, cy: y, r: 2, fill: di ? 'var(--accent2)' : 'var(--accent)' })); } pts = []; };
      series.forEach((v, i) => { if (v == null) flush(); else pts.push(`${xs(i).toFixed(1)},${ys(v).toFixed(1)}`); }); flush();
    });
    svg.append(s('text', { x: 0, y: H - 2 }, shortDate(rows[0].date)), s('text', { x: Wd, y: H - 2, 'text-anchor': 'end' }, shortDate(rows[n - 1].date)));
    rows.forEach((x, i) => { const w = n === 1 ? Wd : Wd / (n - 1); const rect = s('rect', { class: 'hit', x: Math.max(0, xs(i) - w / 2), y: 0, width: w, height: H - 12 }); tipOn(rect, () => `${weekday(x.date)} ${shortDate(x.date)} · ${deps.map((k) => `${W.DEPLOYMENTS[k].name} ${x.deps?.[k]?.[key] == null ? '–' : mk.f(x.deps[k][key])}`).join(' · ')}`); rect.addEventListener('click', () => openDay(x.date)); svg.append(rect); });
    const lastV = deps.map((k) => rows[n - 1].deps?.[k]?.[key]).map((v) => (v == null ? '–' : mk.f(v)));
    return h('div', { class: 'trend' }, h('div', { class: 'k', text: mk.label }), h('div', { class: 'r', text: `latest: ${deps.map((k, i) => `${W.DEPLOYMENTS[k].name} ${lastV[i]}`).join(' · ')}` }), svg);
  });
  el.replaceChildren(...charts);
}

const tip = $('#tip');
function tipOn(el, text) {
  el.addEventListener('mousemove', (e) => { tip.textContent = text(); tip.hidden = false; const x = Math.min(innerWidth - tip.offsetWidth - 8, e.clientX + 12); tip.style.left = `${x}px`; tip.style.top = `${e.clientY + 14}px`; });
  el.addEventListener('mouseleave', () => { tip.hidden = true; });
}

async function openDay(date) {
  const url = new URL(location.href); url.searchParams.set('date', date); url.searchParams.delete('live'); history.pushState({ date }, '', url);
  let r = null;
  for (const base of state.base ? [state.base, ...BASES.filter((b) => b !== state.base)] : BASES) { try { r = await getJson(`${base}${date}.json`); } catch { /* next */ } if (r) break; }
  if (r) { notice(null); show(r, 'published'); window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' }); } else notice(`The report for ${shortDate(date)} could not be loaded.`, 'warn');
}
window.addEventListener('popstate', () => { const d = new URLSearchParams(location.search).get('date'); if (W.isDate(d)) openDay(d).catch(() => {}); else load(); });

// ------------------------------------------------------------------------------------------------
// Listening: the browser's own speech synthesis, one sentence at a time with natural pauses
// ------------------------------------------------------------------------------------------------
const synth = state.speech.supported ? window.speechSynthesis : null;
const sp = { on: false, i: 0, timer: null, current: null };
function pickVoice() {
  if (!synth) return null;
  const vs = synth.getVoices().filter((v) => /^en([-_]|$)/i.test(v.lang));
  const pref = [/natural|neural|premium|enhanced/i, /google us english|samantha|aria|jenny|guy|ava|allison|daniel|serena/i, /en[-_]us/i, /en[-_]gb/i];
  for (const p of pref) { const v = vs.find((x) => p.test(x.name) || p.test(x.lang)); if (v) return v; }
  return vs[0] || null;
}
function setPlayUi() {
  const b = $('#play'); b.setAttribute('aria-pressed', String(sp.on));
  b.querySelector('span').textContent = sp.on ? 'Pause' : sp.i > 0 ? 'Resume' : 'Listen';
  b.querySelector('path').setAttribute('d', sp.on ? 'M4 2.5h3v11H4zM9 2.5h3v11H9z' : 'M4 2.5v11l9-5.5z');
  $('#stop').hidden = !(sp.on || sp.i > 0);
}
function mark(el) { document.querySelectorAll('#main .on').forEach((x) => x.classList.remove('on')); if (el) { el.classList.add('on'); const r = el.getBoundingClientRect(); if (r.top < 60 || r.bottom > innerHeight - 40) el.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' }); } }
function speakNext() {
  if (!sp.on) return;
  if (sp.i >= speechItems.length) { stopSpeech(); return; }
  const it = speechItems[sp.i];
  const u = new SpeechSynthesisUtterance(it.text);
  const v = state.speech.voice || pickVoice(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
  u.rate = 0.98; u.pitch = 1;
  u.onend = () => { if (sp.current !== u || !sp.on) return; sp.i++; sp.timer = setTimeout(speakNext, it.gap ?? 320); };
  u.onerror = (e) => { if (sp.current !== u) return; if (e.error === 'interrupted' || e.error === 'canceled') return; sp.on = false; setPlayUi(); mark(null); $('#voiceHint').textContent = `Speech stopped (${e.error}).`; };
  sp.current = u; mark(it.el); synth.speak(u);
}
function playPause() {
  if (!synth) return;
  if (sp.on) { sp.on = false; clearTimeout(sp.timer); sp.current = null; synth.cancel(); setPlayUi(); return; } // pause = stop after remembering the sentence
  state.speech.voice = pickVoice(); sp.on = true; synth.cancel(); setPlayUi(); speakNext();
}
function stopSpeech() { if (!synth) return; sp.on = false; sp.i = 0; clearTimeout(sp.timer); sp.current = null; synth.cancel(); mark(null); setPlayUi(); }
if (synth) {
  const hint = () => { const v = pickVoice(); state.speech.voice = v; $('#voiceHint').textContent = v ? `Voice: ${v.name}` : ''; };
  hint(); synth.addEventListener?.('voiceschanged', hint);
  // Chrome stops a long session if the tab stays in the background; keep it honest by stopping on hide.
  document.addEventListener('visibilitychange', () => { if (document.hidden && sp.on) playPause(); });
} else { $('#voiceHint').textContent = 'Your browser has no built-in speech, so the Listen button is off.'; }
$('#play').addEventListener('click', playPause);
$('#stop').addEventListener('click', stopSpeech);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (sp.on || sp.i)) stopSpeech(); });

// ------------------------------------------------------------------------------------------------
// Method text (from the same constants the rating uses)
// ------------------------------------------------------------------------------------------------
function renderMethod() {
  const li = (t) => h('li', { text: t });
  $('#method').replaceChildren(
    h('p', { text: 'Once a day, shortly after midnight UTC, a GitHub Actions job reads the consensus, staking and idleness-strike events of both GenLayer deployments on chain 4221 (Bradbury and Clarke) for the day that just ended and the seven days before it. It uses the same decoders as the consensus, chooser and validator pages on this site, computes the numbers below, rates the day, and writes the briefing from fixed sentence templates. The report and an archive row are committed to the repository.' }),
    h('ul', {},
      li('Finalized: TransactionFinalized events in the day. Median finality: block time of TransactionFinalized minus that of NewTransaction.'),
      li('Validators voting: distinct validators with at least one VoteRevealed in the day.'),
      li('Idle seat: a committee seat (from TransactionReceiptProposed or AppealStarted, after ValidatorReplaced) in a round that closed in the day, whose holder revealed a timeout vote or no vote before the closing vote.'),
      li('Strikes and bans: SlashedFromIdleness and ValidatorBannedIdleness events. The last full epoch counts strikes by the epoch current at their block.'),
      li('Appeals: AppealStarted events; kept or changed compares the result before the appeal with the appeal panel\'s result.'),
      li('7-day norm: the median of the seven days before, using only fully scanned days. Ratings use it once three earlier days exist; before that, fixed limits apply.')),
    h('p', { text: `Ratings. Stormy: at least one large change, such as finality more than 2.5 times its norm, vote timeouts or idle seats above ${pct(W.ABS.timeoutRate[1])} and four times the norm, fewer than a fifth of the usual finalized transactions, fewer than half the usual voting validators, or five or more bans. Cloudy: two or more moderate changes (for example a rate doubling, finality 1.5 times its norm, a ban, or turnout below 80% of its norm). Partly cloudy: one moderate change. Sunny: none. Rates are only rated with at least ${W.MIN.reveals} votes or seats behind them.` }),
    h('p', { text: 'The briefing names no validator. A timeout or idle seat can come from a node, its model provider or its network, so nothing here judges an operator; the validator profile and chooser pages hold per-validator records. No GEN prices are used.' }),
    h('p', {}, 'Raw data: ', h('a', { href: 'weather/latest.json', text: 'latest.json' }), ' · ', h('a', { href: 'weather/index.json', text: 'index.json' }), ' · one file per day in ', h('span', { class: 'mono', text: 'docs/weather/' }), '. In the console, ', h('span', { class: 'mono', text: '__weather' }), ' holds the loaded report.'));
}

$('#live').addEventListener('click', () => runLive('asked'));
$('#theme').addEventListener('click', () => { const root = document.documentElement; const light = root.classList.contains('light') || (!root.classList.contains('dark') && matchMedia('(prefers-color-scheme: light)').matches); root.classList.toggle('light', !light); root.classList.toggle('dark', light); try { localStorage.setItem('theme', light ? 'dark' : 'light'); } catch { /* ignore */ } });
try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.classList.add(t); } catch { /* ignore */ }
renderMethod();
load().catch((e) => { state.errors.push(String(e?.message || e)); notice(`The report could not be loaded: ${e?.message || e}`, 'err'); runLive('none'); });
