// Bradbury consensus health dashboard: browser entry. All chain logic lives in ./consensus/core.mjs
// (unit-tested in node); this file loads data progressively and draws the page.
import { encodeFunctionData, decodeFunctionResult } from 'viem';
import WALLET from '../abis.json';
import * as C from './consensus/core.mjs';

const VERSION = '1.0.0';
const qs = new URLSearchParams(location.search);
const RPC_URL = qs.get('rpc') || C.DEFAULT_RPC;
const CACHE_KEY = 'consensus-dash-cache-v1';
const NAMES_KEY = 'consensus-dash-names-v1';
const WINDOW_KEY = 'consensus-dash-window';
const REFRESH_MS = 60000;
const MAX_EVENTS = 80000; // cache ceiling (about ten days of Bradbury at December 2026 load)
const SCAN_FLOOR = 695000; // Bradbury's first staking event is at block 695,044 (full-history study)
const MAX_SCAN_BLOCKS = 200000; // per run, a safety bound
const TS_BUDGET = 400; // block-timestamp requests per run (about 100 s); the rest continue next run
const NAME_BUDGET = 60;

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return e; } },
  raw(k) { try { return localStorage.getItem(k); } catch { return null; } },
};

// ---- state, also published as window.__dash for testing -----------------------------------------
const dash = {
  version: VERSION, rpc: RPC_URL, chainId: C.CHAIN_ID, addresses: C.ADDR,
  state: 'init', // init | cached | loading | ready | error
  phase: 'starting', progress: null, window: null, head: null, headTime: null, scanned: { from: null, to: null },
  counts: { rawLogs: 0, events: 0, transactions: 0, rounds: 0, validators: 0, undecoded: 0, exactTimestamps: 0, timedTransactions: 0, untimedTransactions: 0, rpcRequests: 0, rpcRetries: 0, rateLimited: 0, rpcFailed: 0 },
  flags: { logsCarryTimestamps: null, statusLoaded: false, usedCache: false }, cache: { savedAt: null, bytes: null, error: null },
  errors: [], lastRun: null, lastOkAt: null, summary: null, validatorStatus: null,
};
window.__dash = dash;
const fail = (where, e) => { const msg = `${where}: ${e?.message || e}`; dash.errors.push({ at: new Date().toISOString(), where, message: String(e?.message || e) }); if (dash.errors.length > 50) dash.errors.shift(); console.warn('[consensus]', msg); return msg; };

const rpc = C.createRpc({ url: RPC_URL, onEvent: () => syncCounts() });
function syncCounts() { const s = rpc.stats; Object.assign(dash.counts, { rpcRequests: s.requests, rpcRetries: s.retries, rateLimited: s.rateLimited, rpcFailed: s.failed }); if (s.lastOkAt) dash.lastOkAt = s.lastOkAt; }

let events = []; let time = new C.TimeIndex(); let lo = null; let hi = null; // contiguous scanned block range [lo, hi]
let status = null; // { epoch, selectable:Set, banned:Map, quarantined:Set, at }
let names = store.get(NAMES_KEY, {}) || {};
let winKey = C.WINDOWS[qs.get('window')] ? qs.get('window') : (C.WINDOWS[store.get(WINDOW_KEY)] ? store.get(WINDOW_KEY) : '24h');
let summary = null; let runId = 0; let busy = false; let rawLogs = 0;
const sortState = { key: 'seats', dir: -1 }; let filterText = ''; let filterStatus = '';

// ---- small DOM helpers (chain strings only ever go through textContent) --------------------------
const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const SVGNS = 'http://www.w3.org/2000/svg';
function s(tag, attrs, text) { const el = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v); if (text != null) el.textContent = text; return el; }
const fmt = (n, d = 0) => (n == null || !Number.isFinite(n) ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (r, d = 1) => (r == null ? '–' : `${fmt(r * 100, d)}%`);
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '–');
function dur(sec) { if (sec == null) return '–'; if (sec < 90) return `${fmt(sec)} s`; if (sec < 5400) return `${fmt(sec / 60, 1)} min`; return `${fmt(sec / 3600, 1)} h`; }
function ago(ms) { if (ms == null) return '–'; const x = Math.max(0, Math.round(ms / 1000)); if (x < 90) return `${x} s ago`; if (x < 5400) return `${Math.round(x / 60)} min ago`; if (x < 172800) return `${fmt(x / 3600, 1)} h ago`; return `${fmt(x / 86400, 1)} days ago`; }
const clock = (ts, withDate) => new Date(ts * 1000).toLocaleString(undefined, withDate ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' });

// ---- staking reads ------------------------------------------------------------------------------
async function ethCall(to, abi, functionName, args = []) {
  const data = encodeFunctionData({ abi, functionName, args });
  const out = await rpc.call('eth_call', [{ to, data }, 'latest']);
  return decodeFunctionResult({ abi, functionName, data: out });
}
async function loadStatus() {
  const st = { epoch: null, selectable: null, banned: null, quarantined: null, at: Date.now(), errors: [] };
  const step = async (name, fn) => { try { await fn(); } catch (e) { st.errors.push(name); fail(`staking.${name}`, e); } };
  await step('epoch', async () => { st.epoch = Number(await ethCall(C.ADDR.staking, C.STAKING_ABI, 'epoch')); });
  await step('selectableValidators', async () => { st.selectable = new Set((await ethCall(C.ADDR.staking, C.STAKING_ABI, 'selectableValidators')).map((a) => a.toLowerCase())); });
  await step('getAllBannedValidators', async () => { st.banned = new Map((await ethCall(C.ADDR.staking, C.STAKING_ABI, 'getAllBannedValidators', [0n, 500n])).map((b) => [b.validator.toLowerCase(), { until: Number(b.untilEpochBanned), permanent: !!b.permanentlyBanned }])); });
  await step('getValidatorQuarantineList', async () => { st.quarantined = new Set((await ethCall(C.ADDR.staking, C.STAKING_ABI, 'getValidatorQuarantineList')).map((a) => a.toLowerCase())); });
  if (st.epoch != null || st.selectable || st.banned) {
    status = st; dash.flags.statusLoaded = true;
    dash.validatorStatus = { epoch: st.epoch, selectable: st.selectable ? st.selectable.size : null, banned: st.banned ? st.banned.size : null, quarantined: st.quarantined ? st.quarantined.size : null, failedCalls: st.errors };
  }
}
function statusOf(addr) {
  if (!status) return 'unknown';
  if (status.banned?.has(addr)) return 'banned';
  if (status.quarantined?.has(addr)) return 'quarantined';
  if (status.selectable?.has(addr)) return 'active';
  return status.selectable ? 'out' : 'unknown';
}
const STATUS = { active: ['●', 'Active'], banned: ['✕', 'Banned'], quarantined: ['!', 'Quarantined'], out: ['–', 'Not in the active set'], unknown: ['?', 'Status not loaded'] };

// Names: the explorer page on this site caches Bradbury's validator table; reuse it, then ask each
// remaining validator wallet for its on-chain identity (one call each, cached for a week).
function primeNamesFromExplorer() {
  try { const d = JSON.parse(store.raw('vals:bradbury') || 'null'); for (const r of d?.rows || []) if (r.addr && r.name && !names[r.addr.toLowerCase()]) names[r.addr.toLowerCase()] = { n: String(r.name), t: Date.now() }; } catch { /* no explorer cache */ }
}
async function loadNames(id) {
  if (!summary) return;
  const now = Date.now(); let used = 0;
  const todo = summary.validators.map((v) => v.addr).filter((a) => { const c = names[a]; return !c || now - c.t > (c.n ? 7 : 1) * 86400000; });
  for (const a of todo) {
    if (id !== runId || used >= NAME_BUDGET) break; used++;
    try { const idn = await ethCall(a, WALLET.walletAbi, 'getIdentity'); names[a] = { n: String(idn?.moniker || '').slice(0, 80), t: now }; } catch { names[a] = { n: '', t: now }; }
    if (used % 8 === 0) { store.set(NAMES_KEY, names); renderValidators(); }
  }
  if (used) { store.set(NAMES_KEY, names); renderValidators(); }
}
const nameOf = (a) => names[a]?.n || '';

// ---- cache --------------------------------------------------------------------------------------
function loadCache() {
  const c = C.unpackCache(store.get(CACHE_KEY));
  if (!c || !c.events.length) return false;
  events = c.events; time = c.time; lo = c.lo; hi = c.hi; dash.cache.savedAt = c.savedAt; dash.flags.usedCache = true;
  return true;
}
function saveCache() {
  if (lo == null) return;
  if (events.length > MAX_EVENTS) { const cut = events[events.length - MAX_EVENTS].b; events = events.filter((e) => e.b > cut); lo = cut + 1; }
  const keep = new C.TimeIndex(time.toJSON().filter(([b]) => b >= lo - 1));
  time = keep;
  const packed = C.packCache({ lo, hi, events, time, savedAt: Date.now() });
  let res = store.set(CACHE_KEY, packed);
  if (res !== true) { // quota: keep the newest half and try once more
    const half = events.slice(Math.floor(events.length / 2)); const cut = half.length ? half[0].b : hi;
    res = store.set(CACHE_KEY, C.packCache({ lo: cut, hi, events: events.filter((e) => e.b >= cut), time, savedAt: Date.now() }));
  }
  dash.cache.error = res === true ? null : String(res?.name || res);
  dash.cache.savedAt = Date.now();
  try { dash.cache.bytes = (store.raw(CACHE_KEY) || '').length; } catch { /* ignore */ }
}

// ---- loading ------------------------------------------------------------------------------------
let seenLogs = 0; let stampedLogs = 0;
function ingest(logs) {
  rawLogs += logs.length; const out = [];
  for (const l of logs) { const ev = C.decodeLog(l); if (!ev) continue; seenLogs++; if (ev.ts != null) { time.set(ev.b, ev.ts); delete ev.ts; stampedLogs++; } out.push(ev); }
  if (seenLogs) dash.flags.logsCarryTimestamps = stampedLogs === seenLogs;
  C.mergeEvents(events, out);
}
async function blockTime(n) {
  const known = time.exact(n); if (known != null) return known;
  const b = await rpc.call('eth_getBlockByNumber', [C.hex(n), false]);
  const ts = b && parseInt(b.timestamp, 16); if (!Number.isFinite(ts)) throw new Error(`block ${n}: no timestamp`);
  time.set(n, ts); return ts;
}
function windowBounds() {
  const w = C.WINDOWS[winKey]; const now = Math.floor(Date.now() / 1000);
  const end = Math.floor(now / w.bucketSec) * w.bucketSec + w.bucketSec; // the last bucket is the one in progress
  return { fromTs: end - w.sec, toTs: now, bucketSec: w.bucketSec, w };
}
function setPhase(p, progress) { dash.phase = p; dash.progress = progress ?? null; renderFresh(); }
const renderNow = () => { lastRender = 0; render(); };
let statusP = null;
const ensureStatus = () => (statusP ||= loadStatus().finally(() => { statusP = null; }));

async function run(reason) {
  if (busy) return; busy = true; const id = ++runId; const t0 = Date.now();
  dash.state = events.length ? dash.state : 'loading'; $('#err').hidden = true;
  let partial = null;
  try {
    setPhase('reading the chain head');
    const head = parseInt(await rpc.call('eth_blockNumber'), 16);
    if (!Number.isFinite(head)) throw new Error('eth_blockNumber: unexpected answer');
    const headTs = await blockTime(head);
    dash.head = head; dash.headTime = headTs; syncCounts();
    const { fromTs } = windowBounds();

    // 1. Forward: blocks that appeared since the cache was written.
    if (hi != null && (head < hi || head - hi > 60000)) { events = []; time = new C.TimeIndex([[head, headTs]]); lo = hi = null; dash.flags.usedCache = false; }
    if (hi == null) { lo = head + 1; hi = head; } else if (head > hi) {
      setPhase('reading new blocks');
      const upTo = hi;
      await C.scanLogs(rpc, { from: upTo + 1, to: head, direction: 'asc', onChunk: ({ to, logs }) => { ingest(logs); hi = to; } });
      render(); saveCache();
    }
    if (id !== runId) return;

    // 2. Backward: newest first until the window is covered. Each chunk's lower edge gets a timestamp,
    //    which tells us how far back we are and anchors the block-to-time index.
    let loTs = lo <= head ? await blockTime(Math.max(lo, SCAN_FLOOR)) : headTs;
    const startLo = lo; let chunks = 0;
    if (loTs > fromTs && lo > SCAN_FLOOR) {
      await C.scanLogs(rpc, { from: Math.max(SCAN_FLOOR, lo - MAX_SCAN_BLOCKS), to: lo - 1, direction: 'desc', onChunk: async ({ from, logs }) => {
        ingest(logs); lo = from; chunks++;
        loTs = await blockTime(from); syncCounts();
        const span = Math.max(1, headTs - fromTs);
        setPhase('reading consensus events', Math.min(99, Math.round((100 * (headTs - loTs)) / span)));
        if (chunks === 1 || chunks % 3 === 0) render();
        if (chunks % 6 === 0) saveCache();
        if (chunks === 1 && !status) { ensureStatus().then(() => render()).catch(() => {}); }
        return id === runId && loTs > fromTs;
      } });
    }
    if (id !== runId) return;
    if (loTs > fromTs && lo > SCAN_FLOOR) partial = `Scanned back to ${clock(loTs, true)}; the rest of the window loads on the next refresh.`;
    renderNow(); if (lo !== startLo) saveCache();

    // 3. Validator status (banned / active), refreshed every five minutes.
    if (!status || Date.now() - status.at > 300000) { setPhase('reading validator status'); await ensureStatus(); renderNow(); }

    // 4. Block-to-time anchors, only when logs do not carry their own timestamps: split the widest
    //    time gap until events can be placed to within a quarter of a chart period.
    let budget = TS_BUDGET;
    if (!dash.flags.logsCarryTimestamps) {
      const { bucketSec } = windowBounds(); const fromBlock = lo; let n = 0;
      for (;;) {
        if (id !== runId) return;
        const g = time.widestGap(fromBlock, head); if (!g || g.gap <= bucketSec / 4 || budget <= 0 || n >= 150) break;
        setPhase('placing blocks in time'); await blockTime(g.mid); budget--; n++;
        if (n % 20 === 0) render();
      }
      renderNow();
    }

    // 5. Exact timestamps for the submission, acceptance and finality blocks, newest first.
    let n = 0;
    while (summary && summary.needBlocks.length && budget > 0) {
      if (id !== runId) return;
      const batch = summary.needBlocks.slice(0, 12);
      setPhase('timing transactions', Math.round((100 * (summary.timing.accept.n + summary.timing.finality.n)) / Math.max(1, summary.timing.accept.n + summary.timing.finality.n + summary.timing.untimed)));
      for (const b of batch) { if (budget-- <= 0 || id !== runId) break; try { await blockTime(b); n++; } catch (e) { fail('blockTime', e); budget = 0; } }
      renderNow();
    }
    if (n) saveCache();

    dash.state = 'ready'; dash.lastRun = { at: new Date().toISOString(), reason, ms: Date.now() - t0, partial };
    setPhase('idle'); renderNow();
    await loadNames(id);
  } catch (e) {
    const msg = fail('run', e);
    dash.state = events.length ? 'ready' : 'error'; dash.lastRun = { at: new Date().toISOString(), reason, ms: Date.now() - t0, error: msg };
    const box = $('#err'); box.hidden = false;
    box.textContent = `${e?.rateLimited ? 'The public RPC is rate-limiting this browser.' : 'The RPC did not answer.'} ${events.length ? 'Showing the data already loaded.' : 'Nothing could be loaded yet.'} It retries automatically every minute. (${msg})`;
    setPhase('error'); if (events.length) render();
  } finally { syncCounts(); busy = false; if (id === runId) renderFresh(); }
}

// ---- rendering ----------------------------------------------------------------------------------
let lastRender = 0; let renderTimer = null;
function render() {
  const now = Date.now();
  if (now - lastRender < 400) { clearTimeout(renderTimer); renderTimer = setTimeout(render, 420); return; }
  lastRender = now;
  if (lo == null) return;
  const { fromTs, toTs, bucketSec } = windowBounds();
  summary = C.aggregate(events, { time, fromTs, toTs, bucketSec, epoch: status?.epoch ?? null });
  const T = summary.totals;
  dash.summary = summary; dash.window = { key: winKey, fromTs, toTs, bucketSec };
  dash.scanned = { from: lo, to: hi };
  Object.assign(dash.counts, { rawLogs, events: events.length, transactions: summary.transactions, rounds: T.rounds, validators: summary.validators.length, undecoded: events.filter((e) => e.e === 'Undecoded').length,
    exactTimestamps: time.size, timedTransactions: summary.timing.accept.n, untimedTransactions: summary.timing.untimed });
  if (dash.state === 'init') dash.state = 'cached';
  renderKpis(); renderCharts(); renderVotes(); renderAppeals(); renderValidators(); renderHistory(); renderFresh();
}

function renderFresh() {
  const progress = dash.progress;
  const pill = $('#pill'); const now = Date.now();
  const headAge = dash.headTime ? now - dash.headTime * 1000 : null; const okAge = dash.lastOkAt ? now - dash.lastOkAt : null;
  let cls = 'loading'; let label = 'Loading';
  if (dash.phase === 'error') { cls = events.length ? 'stale' : 'error'; label = events.length ? 'Stale: RPC error' : 'Error'; }
  else if (busy && dash.phase !== 'idle') { cls = 'loading'; label = dash.state === 'ready' ? 'Updating' : dash.flags.usedCache ? 'Loading (showing saved copy)' : 'Loading'; }
  else if (dash.state === 'ready') { const stale = okAge != null && okAge > 3 * REFRESH_MS; cls = stale ? 'stale' : 'live'; label = stale ? 'Stale' : 'Live'; }
  else if (dash.state === 'cached') { cls = 'stale'; label = 'Saved copy'; }
  pill.className = `pill ${cls}`; $('#pillText').textContent = label;
  const d = $('#fDetail'); d.textContent = '';
  const item = (k, v) => d.append(h('span', {}, `${k} `, h('b', { text: v })), ' · ');
  if (dash.head != null) item('Head block', `${fmt(dash.head)} (${ago(headAge)})`);
  if (okAge != null) item('Last RPC answer', ago(okAge));
  if (lo != null && hi != null && hi >= lo) item('Scanned blocks', `${fmt(lo)}–${fmt(hi)}`);
  if (summary) { const oldest = time.estimate(lo); const { fromTs } = windowBounds(); item('Window coverage', oldest != null && oldest > fromTs ? `from ${clock(oldest, true)} (partial)` : 'complete'); }
  if (dash.flags.usedCache && dash.state !== 'ready' && dash.cache.savedAt) item('Saved', ago(now - dash.cache.savedAt));
  item('RPC requests', `${fmt(rpc.stats.requests)}${rpc.stats.rateLimited ? `, ${fmt(rpc.stats.rateLimited)} rate-limited` : ''}`);
  if (rpc.stats.lastLatencyMs != null) item('Latency', `${fmt(rpc.stats.lastLatencyMs)} ms`);
  d.append(busy && dash.phase !== 'idle' && dash.phase !== 'error' ? `Now: ${dash.phase}` : dash.phase === 'error' ? 'Retrying on the next refresh' : `Auto-refresh every ${REFRESH_MS / 1000} s`);
  const fp = $('#fProg'); const showProg = busy && progress != null; fp.hidden = !showProg; if (showProg) { $('#prog').value = progress; $('#progText').textContent = `${progress}%`; }
}

function renderKpis() {
  const { totals: T, rates: R, timing: tm, appeals: A, window: W } = summary; const w = C.WINDOWS[winKey];
  const timed = (x) => (x.n ? `${fmt(x.n)} timed` : 'waiting for block timestamps');
  const tiles = [
    ['Consensus rounds per hour', fmt(R.roundsPerHour, 1), `${fmt(T.rounds)} rounds in ${fmt(W.hours, 1)} h (${fmt(T.proposals)} proposals, ${fmt(T.appeals)} appeal panels)`],
    ['Transactions finalized', fmt(T.finalized), `${fmt(R.finalizedPerHour, 1)} per hour · ${fmt(T.newTx)} submitted, ${fmt(T.accepted)} accepted`],
    ['Submission to acceptance', tm.accept.n ? [dur(tm.accept.p50), h('small', { text: ` median · ${dur(tm.accept.p90)} 90th` })] : '–', `${timed(tm.accept)}${summary.timing.untimed ? ` · ${fmt(summary.timing.untimed)} still loading` : ''}`],
    ['Submission to finality', tm.finality.n ? [dur(tm.finality.p50), h('small', { text: ` median · ${dur(tm.finality.p90)} 90th` })] : '–', tm.appealWindow.n ? `${timed(tm.finality)} · accepted to finalized ${dur(tm.appealWindow.p50)} median` : timed(tm.finality)],
    ['Appeal rate', pct(R.appealRate, 2), `${fmt(A.transactionsAppealed)} of ${fmt(A.transactionsAccepted)} accepted transactions appealed`],
    ['Leader timeouts', fmt(T.leaderTimeouts), `${pct(R.leaderTimeoutRate)} of ${fmt(T.activations)} leader activations`],
    ['Validator timeouts', fmt(T.timeout), `${pct(R.validatorTimeoutRate)} of ${fmt(T.reveals)} revealed votes`],
    ['Unanimous rounds', pct(R.unanimousShare), `${fmt(T.unanimous)} of ${fmt(T.closedRounds)} closed rounds; ${fmt(T.unanimousAgree)} unanimous to agree`],
  ];
  $('#kpis').replaceChildren(...tiles.map(([k, v, sub]) => h('div', { class: 'kpi' }, h('div', { class: 'k', text: k }), h('div', { class: 'v' }, v), h('div', { class: 's', text: sub }))));
  $('#c1sub').textContent = `A round is a committee seated for a proposal, or an appeal panel. Each bar covers ${w.bucketSec >= 3600 ? `${w.bucketSec / 3600} h` : `${w.bucketSec / 60} min`}; the last one is still in progress.`;
}

// One shared tooltip for every chart.
const tip = $('#tip');
function showTip(evt, title, rows) {
  tip.replaceChildren(h('div', { class: 'tt', text: title }), ...rows.map(([label, value, color, line]) => h('div', { class: 'tr' }, h('span', { class: 'tk' }, color ? h('i', { class: `sw${line ? ' line' : ''}`, style: `background:${color}` }) : null, label), h('b', { text: value }))));
  tip.hidden = false;
  const r = tip.getBoundingClientRect(); const x = Math.min(window.innerWidth - r.width - 8, Math.max(8, evt.clientX + 14)); const y = evt.clientY + 16 + r.height > window.innerHeight ? evt.clientY - r.height - 12 : evt.clientY + 16;
  tip.style.left = `${x}px`; tip.style.top = `${Math.max(8, y)}px`;
}
const hideTip = () => { tip.hidden = true; };
const niceMax = (m) => { if (!(m > 0)) return 1; const p = 10 ** Math.floor(Math.log10(m)); const f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };

/**
 * Bar (stacked when several series) or line chart over the window's periods. One y axis from zero.
 * series: [{ label, color: css var, get: bucket -> number|null }]
 */
function drawChart(el, { buckets, series, kind = 'bar', unit = '', perHour = false, decimals = 0, label }) {
  const W = Math.max(280, Math.round(el.clientWidth || 600)); const H = 170; const m = { l: 38, r: 10, t: 10, b: 24 };
  const iw = W - m.l - m.r; const ih = H - m.t - m.b; const n = buckets.length; const bucketSec = summary.window.bucketSec;
  const scale = perHour ? 3600 / bucketSec : 1;
  const val = (sr, b) => { const v = sr.get(b); return v == null ? null : v * scale; };
  const tops = buckets.map((b) => (kind === 'bar' ? series.reduce((a, sr) => a + (val(sr, b) || 0), 0) : Math.max(0, ...series.map((sr) => val(sr, b) || 0))));
  const max = Math.max(2, niceMax(Math.max(0, ...tops))); const y = (v) => m.t + ih - (v / max) * ih; const step = iw / n;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label });
  for (const g of [0, 0.5, 1]) { const yy = y(max * g); svg.append(s('line', { class: g ? 'grid' : 'axis', x1: m.l, x2: W - m.r, y1: yy, y2: yy }), s('text', { x: m.l - 6, y: yy + 4, 'text-anchor': 'end' }, fmt(max * g, Number.isInteger(max / 2) ? 0 : 1))); }
  const multiDay = summary.window.toTs - summary.window.fromTs > 86400; const ticks = W < 420 ? 3 : 5;
  for (let k = 0; k < ticks; k++) { const i = Math.round((k * (n - 1)) / (ticks - 1)); const x = m.l + step * i + step / 2; svg.append(s('text', { x, y: H - 6, 'text-anchor': k === 0 ? 'start' : k === ticks - 1 ? 'end' : 'middle' }, clock(buckets[i].t, multiDay))); }
  if (kind === 'bar') {
    const bw = Math.max(2, Math.min(28, step - 2));
    buckets.forEach((b, i) => {
      let base = 0; const x = m.l + step * i + (step - bw) / 2; const live = i === n - 1;
      series.forEach((sr) => { const v = val(sr, b) || 0; if (v <= 0) return; const y0 = y(base); const y1 = y(base + v); const hh = Math.max(1, y0 - y1 - (base > 0 ? 2 : 0));
        svg.append(s('rect', { x, y: y1, width: bw, height: hh, rx: Math.min(3, bw / 2), fill: `var(${sr.color})`, opacity: live ? 0.55 : 1 })); base += v; });
    });
  } else {
    series.forEach((sr) => {
      let d = ''; let pen = false; const pts = [];
      buckets.forEach((b, i) => { const v = val(sr, b); if (v == null) { pen = false; return; } const x = m.l + step * i + step / 2; const yy = y(v); d += `${pen ? 'L' : 'M'}${x.toFixed(1)},${yy.toFixed(1)}`; pen = true; pts.push([x, yy]); });
      if (d) svg.append(s('path', { d, fill: 'none', stroke: `var(${sr.color})`, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': sr.dash || null }));
      for (const [x, yy] of pts) svg.append(s('circle', { cx: x, cy: yy, r: n > 30 ? 2.5 : 4, fill: `var(${sr.color})`, stroke: 'var(--panel)', 'stroke-width': 2 }));
    });
  }
  buckets.forEach((b, i) => {
    const hit = s('rect', { class: 'hit', x: m.l + step * i, y: m.t, width: step, height: ih });
    const show = (evt) => showTip(evt, `${clock(b.t, true)} – ${clock(Math.min(b.t + bucketSec, summary.window.toTs), false)}${i === n - 1 ? ' (in progress)' : ''}`,
      [...series.map((sr) => { const v = val(sr, b); return [sr.label, v == null ? 'no data' : `${fmt(v, decimals)}${unit}`, `var(${sr.color})`, kind === 'line']; }), ...(series[0].extra ? series[0].extra(b) : [])]);
    hit.addEventListener('pointermove', show); hit.addEventListener('pointerdown', show); hit.addEventListener('pointerleave', hideTip);
    svg.append(hit);
  });
  if (!tops.some((t) => t > 0)) svg.append(s('text', { x: m.l + iw / 2, y: m.t + ih / 2, 'text-anchor': 'middle' }, 'No events in this window yet'));
  el.replaceChildren(svg);
}
const legend = (el, items) => el.replaceChildren(...items.map(([label, color, line]) => h('span', {}, h('i', { class: `sw${line ? ' line' : ''}`, style: `background:var(${color})` }), label)));

function renderCharts() {
  const B = summary.buckets; const w = C.WINDOWS[winKey];
  drawChart($('#c1'), { buckets: B, perHour: true, decimals: 1, unit: ' / h', label: `Consensus rounds per hour over the last ${w.label}. Average ${fmt(summary.rates.roundsPerHour, 1)} per hour. The table at the foot of the page has every value.`,
    series: [{ label: 'Rounds per hour', color: '--s1', get: (b) => b.rounds, extra: (b) => [['Rounds in period', fmt(b.rounds)], ['Appeal panels', fmt(b.appeals)]] }] });
  drawChart($('#c2'), { buckets: B, perHour: true, decimals: 1, unit: ' / h', label: `Transactions finalized per hour over the last ${w.label}. ${fmt(summary.totals.finalized)} in total.`,
    series: [{ label: 'Finalized per hour', color: '--s1', get: (b) => b.finalized, extra: (b) => [['Finalized in period', fmt(b.finalized)], ['Submitted', fmt(b.newTx)], ['Accepted', fmt(b.accepted)]] }] });
  drawChart($('#c3'), { buckets: B, kind: 'line', unit: ' s', label: `Seconds from submission to acceptance per period: median and 90th percentile. Window median ${dur(summary.timing.accept.p50)}.`,
    series: [{ label: 'Median', color: '--s1', get: (b) => b.acceptP50, extra: (b) => [['Transactions timed', fmt(b.acceptN)]] }, { label: '90th percentile', color: '--s2', get: (b) => b.acceptP90, dash: '5 4' }] });
  legend($('#c3leg'), [['Median', '--s1', true], ['90th percentile (dashed)', '--s2', true]]);
  drawChart($('#c4'), { buckets: B, label: `Leader timeouts and validator timeout votes per period over the last ${w.label}: ${fmt(summary.totals.leaderTimeouts)} and ${fmt(summary.totals.timeout)}.`,
    series: [{ label: 'Leader timeouts', color: '--s1', get: (b) => b.leaderTimeouts, extra: (b) => [['Revealed votes', fmt(b.reveals)]] }, { label: 'Validator timeout votes', color: '--s2', get: (b) => b.voteTimeouts }] });
  legend($('#c4leg'), [['Leader timeouts', '--s1'], ['Validator timeout votes', '--s2']]);
}

function facts(rows) { const dl = h('dl', { class: 'facts' }); for (const [k, v] of rows) dl.append(h('dt', { text: k }), h('dd', { text: v })); return dl; }
function renderVotes() {
  const { totals: T, results, committeeSizes } = summary; const total = T.reveals;
  const parts = [['Agree', T.agree, '--s1'], ['Disagree', T.disagree, '--s2'], ['Timeout', T.timeout, '--s3']];
  const bar = h('div', { class: 'stack', role: 'img', 'aria-label': parts.map(([l, v]) => `${l} ${pct(total ? v / total : null)}`).join(', ') }, parts.filter(([, v]) => v > 0).map(([l, v, c]) => h('i', { style: `flex:${v};background:var(${c})`, title: `${l}: ${fmt(v)}` })));
  const leg = h('div', { class: 'legend' }, parts.map(([l, v, c]) => h('span', {}, h('i', { class: 'sw', style: `background:var(${c})` }), `${l} ${fmt(v)} (${pct(total ? v / total : null)})`)));
  const res = Object.entries(results).sort((a, b) => b[1] - a[1]).map(([r, n]) => [C.RESULT_NAME[r] || `Result ${r}`, `${fmt(n)} (${pct(n / T.closedRounds)})`]);
  const sizes = Object.entries(committeeSizes).sort((a, b) => a[0] - b[0]).map(([k, n]) => `${k} validators × ${fmt(n)}`).join(', ');
  $('#votesBody').className = ''; $('#votesBody').replaceChildren(total ? bar : h('p', { class: 'muted', text: 'No votes revealed in this window yet.' }), leg,
    facts([['Revealed votes', fmt(total)], ['Committed votes', fmt(T.commits)], ...(T.other ? [['Other vote types', fmt(T.other)]] : []), ['Rounds closed', fmt(T.closedRounds)], ...res,
      ['Unanimous rounds', `${fmt(T.unanimous)} (${pct(summary.rates.unanimousShare)})`], ['Committee sizes seated', sizes || '–'], ['Undetermined / cancelled transactions', `${fmt(T.undetermined)} / ${fmt(T.cancelled)}`], ['Leader rotations / validators replaced', `${fmt(T.leaderRotations)} / ${fmt(T.validatorReplacements)}`]]));
}
function renderAppeals() {
  const { appeals: A, totals: T, rates: R } = summary; const o = A.outcomes;
  const sizes = Object.entries(A.sizes).sort((a, b) => a[0] - b[0]).map(([k, n]) => `${k} validators × ${fmt(n)}`).join(', ');
  $('#appealsBody').className = ''; $('#appealsBody').replaceChildren(facts([
    ['Appeals started', fmt(A.started)], ['Appeal rate (appealed ÷ accepted transactions)', pct(R.appealRate, 2)],
    ['Result kept by the appeal panel', fmt(o.kept)], ['Result changed by the appeal panel', fmt(o.changed)], ['No closing vote seen yet', fmt(o.open)], ['Appeal panel sizes', sizes || '–'],
    ['Idleness strikes in window', fmt(T.strikes)], ['Idleness bans in window', fmt(T.bans)],
    ['Staking epoch now', status?.epoch != null ? fmt(status.epoch) : 'not loaded'], ['Validators banned now', status?.banned ? fmt(status.banned.size) : 'not loaded'], ['Validators in the active set now', status?.selectable ? fmt(status.selectable.size) : 'not loaded'],
    ...(T.undecoded ? [['Events that could not be decoded', fmt(T.undecoded)]] : [])]),
  h('p', { class: 'small muted', style: 'margin:10px 0 0', text: 'A validator with two strikes in the current epoch is one missed duty from a two-epoch ban. Strike counts per validator are in the table below.' }));
}

const COLS = [
  ['name', 'Validator', false, 'On-chain name and address'], ['status', 'Status', false, 'From the staking contract now'],
  ['seats', 'Rounds seated', true, 'Committees and appeal panels this validator was named in'], ['votes', 'Votes cast', true, 'Revealed votes'],
  ['agree', 'Agree', true, 'Vote types 1 and 2'], ['disagree', 'Disagree', true, 'Vote type 4'], ['timeout', 'Timeout', true, 'Vote type 3'], ['timeoutRate', 'Timeout %', true, 'Timeout votes ÷ votes cast'],
  ['leaderSlots', 'Leader slots', true, 'Times activated as leader'], ['leaderTimeouts', 'Leader timeouts', true, 'Attributed to the most recently activated leader'],
  ['strikes', 'Strikes', true, 'Idleness strikes in the window'], ['strikesEpoch', 'Epoch strikes', true, 'Strike events whose epoch field is the current staking epoch'],
];
function rowsForTable() {
  const q = filterText.trim().toLowerCase();
  const rows = summary.validators.map((v) => ({ ...v, name: nameOf(v.addr), status: statusOf(v.addr) }))
    .filter((r) => (!q || r.addr.includes(q) || r.name.toLowerCase().includes(q)) && (!filterStatus || r.status === filterStatus));
  const { key, dir } = sortState;
  const val = (r) => (key === 'name' ? (r.name || `~${r.addr}`).toLowerCase() : key === 'status' ? r.status : r[key] ?? -1);
  rows.sort((a, b) => { const x = val(a); const y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || b.seats - a.seats || (a.addr < b.addr ? -1 : 1); });
  return rows;
}
function renderValidators() {
  if (!summary) return;
  $('#vhead').replaceChildren(...COLS.map(([key, label, num, title]) => h('th', { class: num ? 'num' : null, scope: 'col', title, 'aria-sort': sortState.key === key ? (sortState.dir > 0 ? 'ascending' : 'descending') : 'none' },
    h('button', { type: 'button', onclick: () => { if (sortState.key === key) sortState.dir *= -1; else { sortState.key = key; sortState.dir = num ? -1 : 1; } renderValidators(); } }, label, h('span', { 'aria-hidden': 'true', text: sortState.key === key ? (sortState.dir > 0 ? '▲' : '▼') : '' })))));
  const rows = rowsForTable();
  $('#vcount').textContent = `${rows.length} of ${summary.validators.length} validators with activity`;
  $('#vsub').textContent = `Activity in the last ${C.WINDOWS[winKey].label}. Status is read from the staking contract${status?.epoch != null ? ` at epoch ${status.epoch}` : ''}. Select a column heading to sort.`;
  const body = $('#vrows');
  if (!rows.length) { body.replaceChildren(h('tr', {}, h('td', { colspan: COLS.length, class: 'muted', text: summary.validators.length ? 'No validators match the filter.' : 'No validator activity in this window yet.' }))); return; }
  body.replaceChildren(...rows.map((r) => {
    const [glyph, label] = STATUS[r.status]; const ban = status?.banned?.get(r.addr);
    const flag = r.strikesEpoch >= 2 && r.status !== 'banned';
    return h('tr', {},
      h('td', {}, h('div', {}, h('a', { href: `validator.html?addr=${r.addr}&net=bradbury`, title: 'Open this validator\'s profile', class: r.name ? null : 'muted', text: r.name || 'unnamed' })), h('a', { class: 'mono small', href: `explorer.html#/address/${r.addr}`, title: r.addr, text: short(r.addr) })),
      h('td', {}, h('span', { class: `st ${r.status}` }, h('span', { class: 'g', 'aria-hidden': 'true', text: glyph }), label), ban ? h('div', { class: 'small muted', text: ban.permanent ? 'permanent' : `until epoch ${ban.until}` }) : null),
      h('td', { class: 'num', text: fmt(r.seats) }), h('td', { class: 'num', text: fmt(r.votes) }), h('td', { class: 'num', text: fmt(r.agree) }), h('td', { class: 'num', text: fmt(r.disagree) }), h('td', { class: 'num', text: fmt(r.timeout) }),
      h('td', { class: 'num', text: r.votes ? pct(r.timeoutRate) : '–' }), h('td', { class: 'num', text: fmt(r.leaderSlots) }), h('td', { class: 'num', text: fmt(r.leaderTimeouts) }),
      h('td', { class: 'num', title: Object.entries(r.strikeTypes).map(([t, n]) => `${C.STRIKE_TYPE[t] || `type ${t}`}: ${n}`).join(', ') || null, text: fmt(r.strikes) }),
      h('td', { class: 'num' }, flag ? h('span', { class: 'flag', title: 'One more strike this epoch means a ban', text: `${r.strikesEpoch} ⚠` }) : status?.epoch == null ? '–' : fmt(r.strikesEpoch)));
  }));
}
function renderHistory() {
  const bs = summary.window.bucketSec;
  $('#hrows').replaceChildren(...summary.buckets.map((b) => h('tr', {}, h('td', { text: clock(b.t, true) }), ...[b.rounds, (b.rounds * 3600) / bs, b.newTx, b.accepted, b.finalized, b.appeals, b.leaderTimeouts, b.voteTimeouts, b.acceptP50, b.acceptP90, b.acceptN]
    .map((v, k) => h('td', { class: 'num', text: v == null ? '–' : fmt(v, k === 1 ? 1 : 0) })))).reverse());
}
function download(name, rows) {
  const csv = rows.map((r) => r.map((c) => { const x = String(c ?? ''); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : /^[=+\-@]/.test(x) ? `'${x}` : x; }).join(',')).join('\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: name }); document.body.append(a); a.click(); a.remove();
}

// ---- controls -----------------------------------------------------------------------------------
function drawWindowButtons() {
  $('#win').replaceChildren(...Object.entries(C.WINDOWS).map(([k, w]) => h('button', { type: 'button', 'aria-pressed': String(k === winKey), title: `Last ${w.label}`, text: k,
    onclick: () => { if (k === winKey) return; winKey = k; store.set(WINDOW_KEY, k); drawWindowButtons(); lastRender = 0; render(); runId++; const wait = () => (busy ? setTimeout(wait, 150) : run('window')); wait(); } })));
}
$('#refresh').addEventListener('click', () => run('manual'));
$('#theme').addEventListener('click', () => { const root = document.documentElement; const light = root.classList.contains('light') || (!root.classList.contains('dark') && matchMedia('(prefers-color-scheme: light)').matches); root.classList.toggle('light', !light); root.classList.toggle('dark', light); try { localStorage.setItem('theme', light ? 'dark' : 'light'); } catch { /* ignore */ } });
try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.classList.add(t); } catch { /* ignore */ }
$('#vq').addEventListener('input', (e) => { filterText = e.target.value; renderValidators(); });
$('#vstatus').addEventListener('change', (e) => { filterStatus = e.target.value; renderValidators(); });
$('#csv').addEventListener('click', () => { if (!summary) return; download(`bradbury-validators-${winKey}.csv`, [['validator', 'name', 'status', 'rounds_seated', 'votes_cast', 'agree', 'disagree', 'timeout', 'other', 'commits', 'leader_slots', 'leader_timeouts', 'strikes_window', 'strikes_this_epoch', 'bans_window'],
  ...rowsForTable().map((r) => [r.addr, r.name, r.status, r.seats, r.votes, r.agree, r.disagree, r.timeout, r.other, r.commits, r.leaderSlots, r.leaderTimeouts, r.strikes, r.strikesEpoch, r.bans])]); });
$('#hcsv').addEventListener('click', () => { if (!summary) return; download(`bradbury-consensus-history-${winKey}.csv`, [['period_start_utc', 'period_seconds', 'rounds', 'new_transactions', 'accepted', 'finalized', 'appeals', 'leader_timeouts', 'timeout_votes', 'revealed_votes', 'accept_median_s', 'accept_p90_s', 'transactions_timed'],
  ...summary.buckets.map((b) => [new Date(b.t * 1000).toISOString(), summary.window.bucketSec, b.rounds, b.newTx, b.accepted, b.finalized, b.appeals, b.leaderTimeouts, b.voteTimeouts, b.reveals, b.acceptP50 ?? '', b.acceptP90 ?? '', b.acceptN])]); });
let resizeTimer = null; window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (summary) renderCharts(); }, 150); });
window.addEventListener('scroll', hideTip, { passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden && dash.lastOkAt && Date.now() - dash.lastOkAt > REFRESH_MS) run('visible'); });

// Testing hooks.
dash.refresh = () => run('manual');
dash.clearCache = () => { try { localStorage.removeItem(CACHE_KEY); localStorage.removeItem(NAMES_KEY); } catch { /* ignore */ } location.reload(); };
dash.core = C;
dash.events = () => events;

// ---- start --------------------------------------------------------------------------------------
$('#rpcName').textContent = (() => { try { return new URL(RPC_URL).host; } catch { return RPC_URL; } })();
drawWindowButtons(); primeNamesFromExplorer();
if (loadCache()) { dash.state = 'cached'; render(); }
renderFresh();
run('start');
setInterval(() => { if (!document.hidden) run('timer'); else renderFresh(); }, REFRESH_MS);
setInterval(() => { if (!busy) renderFresh(); }, 10000);
