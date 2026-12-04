// Intelligent Contract explorer: browser entry. All chain logic lives in ./contracts/core.mjs
// (unit-tested in node); this file loads data progressively, caches it and draws the views.
//
// Load order: saved copy -> chain head -> consensus events (whole history, newest first) ->
// one stored record per contract (its first transaction: deployer, deploy time, source) ->
// on a contract page, the records of the transactions on screen, its current code and schema.
import * as K from './contracts/core.mjs';

const VERSION = '1.0.0';
const qs = new URLSearchParams(location.search);
const RPC_URL = qs.get('rpc') || K.DEFAULT_RPC;
const KEYS = { events: 'contracts-explorer-events-v1', recs: 'contracts-explorer-records-v1', src: 'contracts-explorer-sources-v1', rounds: 'contracts-explorer-bigrounds-v1' };
const REFRESH_MS = 60000;
const RECORD_BUDGET = 400; // stored-record reads per run (about two minutes); the rest continue next run
const PAGE = 25; // transactions per page on a contract page
const MAX_SCAN_BLOCKS = 400000; // per run, a safety bound

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return e; } },
  raw(k) { try { return localStorage.getItem(k); } catch { return null; } },
};

// ---- state, published as window.__contracts for testing ------------------------------------------
const S = {
  version: VERSION, rpc: RPC_URL, chainId: K.CHAIN_ID, deployments: K.DEPLOYMENTS,
  state: 'init', // init | cached | loading | ready | error
  phase: 'starting', progress: null, head: null, headTime: null, scanned: { from: null, to: null },
  counts: { rawLogs: 0, events: 0, transactions: 0, contracts: 0, deploys: 0, records: 0, recordsPending: 0, recordErrors: 0, sources: 0, uniqueSources: 0, unresolved: 0, rpcRequests: 0, rpcRetries: 0, rateLimited: 0, rpcFailed: 0 },
  flags: { logsCarryTimestamps: null, usedCache: false, bigRounds: {} },
  rpcMethods: { eth_getLogs: 'untested', getStoredTransactionDataLight: 'untested', gen_getContractCode: 'untested', gen_getContractSchema: 'untested' },
  cache: { savedAt: null, bytes: {}, errors: {} },
  errors: [], lastRun: null, lastOkAt: null, summary: null, route: null, contract: null,
};
window.__contracts = S;
const fail = (where, e) => { const msg = String(e?.message || e); S.errors.push({ at: new Date().toISOString(), where, message: msg }); if (S.errors.length > 50) S.errors.shift(); console.warn('[contracts]', where, msg); return msg; };

const rpc = K.createRpc({ url: RPC_URL, onEvent: () => syncCounts() });
function syncCounts() { const s = rpc.stats; Object.assign(S.counts, { rpcRequests: s.requests, rpcRetries: s.retries, rateLimited: s.rateLimited, rpcFailed: s.failed }); if (s.lastOkAt) S.lastOkAt = s.lastOkAt; }

let events = []; let lo = null; let hi = null; // contiguous scanned block range [lo, hi]
const time = new K.TimeIndex();
const recs = new Map(); // txId -> slim record (no code)
let srcTexts = {}; let srcByAddr = {}; // hash -> source, address -> hash
let index = { txs: new Map(), contracts: new Map(), unresolved: [] };
let busy = false; let runId = 0; let netFilter = qs.get('net') || '';
const live = new Map(); // address -> { code: {state, text, error}, schema: {state, value, error} } for this session

// ---- small DOM helpers (chain strings only ever go through textContent) --------------------------
const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const SVGNS = 'http://www.w3.org/2000/svg';
function s(tag, attrs, text) { const el = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v); if (text != null) el.textContent = text; return el; }
const fmt = (n, d = 0) => (n == null || !Number.isFinite(n) ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (r, d = 1) => (r == null ? '–' : `${fmt(r * 100, d)}%`);
const short = (a, x = 6, y = 4) => (a ? `${a.slice(0, x)}…${a.slice(-y)}` : '–');
function dur(sec) { if (sec == null) return '–'; if (sec < 90) return `${fmt(sec)} s`; if (sec < 5400) return `${fmt(sec / 60, 1)} min`; if (sec < 172800) return `${fmt(sec / 3600, 1)} h`; return `${fmt(sec / 86400, 1)} days`; }
function ago(ms) { if (ms == null) return '–'; const x = Math.max(0, Math.round(ms / 1000)); if (x < 90) return `${x} s ago`; if (x < 5400) return `${Math.round(x / 60)} min ago`; if (x < 172800) return `${fmt(x / 3600, 1)} h ago`; return `${fmt(x / 86400, 1)} days ago`; }
const agoTs = (ts) => (ts == null ? '–' : ago(Date.now() - ts * 1000));
const when = (ts) => (ts == null ? '–' : new Date(ts * 1000).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
const explorerTx = (id, net) => `explorer.html#/gltx/${id}${net ? `/${net}` : ''}`;
const explorerAddr = (a) => `explorer.html#/address/${a}`;
const netTag = (net) => h('span', { class: `net ${net}`, title: `GenLayer ${K.DEPLOYMENTS[net]?.name || net} deployment` , text: K.DEPLOYMENTS[net]?.name || net });
const addrLink = (a, label) => h('a', { class: 'mono', href: explorerAddr(a), title: a, text: label || short(a) });
const contractLink = (a, label) => h('a', { class: 'mono', href: `#/contract/${a}`, title: a, text: label || short(a, 8, 6) });
const sourceOf = (a) => { const k = srcByAddr[a]; return k ? srcTexts[k] : null; };
const featCache = new Map();
const featOf = (a) => { const src = sourceOf(a); if (!src) return null; const k = srcByAddr[a]; if (!featCache.has(k)) featCache.set(k, K.features(src)); return featCache.get(k); };
const nameOf = (a) => featOf(a)?.classes?.[0] || '';

// ---- cache --------------------------------------------------------------------------------------
function loadCache() {
  const c = K.unpackEvents(store.get(KEYS.events));
  if (c && c.events.length) { events = c.events; lo = c.lo; hi = c.hi; S.cache.savedAt = c.savedAt; S.flags.usedCache = true; for (const e of events) if (e.ts != null) time.set(e.b, e.ts); }
  const r = store.get(KEYS.recs, {}); if (r && typeof r === 'object') for (const [k, v] of Object.entries(r)) if (v && v.kind) recs.set(k, v);
  const sc = store.get(KEYS.src, null); if (sc && sc.v === 1) { srcTexts = sc.texts || {}; srcByAddr = sc.byAddr || {}; }
  const br = store.get(KEYS.rounds, {}); if (br && typeof br === 'object') for (const [net, x] of Object.entries(br)) if (x && x.addr && Date.now() - x.at < 86400000) bigRounds.set(net, x.addr);
  return !!(c && c.events.length);
}
function saveOne(key, value, label) {
  const res = store.set(key, value);
  S.cache.errors[label] = res === true ? null : String(res?.name || res);
  S.cache.bytes[label] = (store.raw(key) || '').length;
  return res === true;
}
function saveEvents() { if (lo == null) return; saveOne(KEYS.events, K.packEvents({ lo, hi, events, savedAt: Date.now() }), 'events'); S.cache.savedAt = Date.now(); }
function saveRecords() {
  const out = {}; for (const [k, v] of recs) if (v.kind === 'deploy' || K.FINAL_STATUS.has(v.statusName)) out[k] = v; // live records are re-read
  saveOne(KEYS.recs, out, 'records');
}
function saveSources() {
  const used = new Set(Object.values(srcByAddr)); const texts = {}; for (const k of used) if (srcTexts[k]) texts[k] = srcTexts[k];
  srcTexts = texts;
  if (!saveOne(KEYS.src, { v: 1, texts, byAddr: srcByAddr }, 'sources')) fail('cache', 'sources did not fit in localStorage; they stay in memory for this visit');
}
function addSource(addr, code) {
  if (!code) return; const k = K.hashSource(code);
  srcTexts[k] = code; srcByAddr[addr] = k;
}

// ---- RPC reads ----------------------------------------------------------------------------------
const bigRounds = new Map(); // net -> ConsensusDataBigRounds address
async function resolveBigRounds(net) {
  if (bigRounds.has(net)) return bigRounds.get(net);
  const d = K.DEPLOYMENTS[net];
  const am = K.decodeAddressResult(K.ABI.data, 'addressManager', await rpc.call('eth_call', [{ to: d.data, data: K.encodeAddressManager() }, 'latest']));
  const br = K.decodeAddressResult(K.ABI.am, 'getAddress', await rpc.call('eth_call', [{ to: am, data: K.encodeGetAddress(K.BIG_ROUNDS_KEY) }, 'latest']));
  if (/^0x0{40}$/.test(br)) throw new Error(`${K.BIG_ROUNDS_KEY} is not registered in ${d.name}'s AddressManager ${am}`);
  bigRounds.set(net, br); S.flags.bigRounds[net] = { addressManager: am, bigRounds: br };
  const all = store.get(KEYS.rounds, {}) || {}; all[net] = { addr: br, at: Date.now() }; store.set(KEYS.rounds, all);
  return br;
}
async function readRecord(id, net) {
  const to = await resolveBigRounds(net);
  const out = await rpc.call('eth_call', [{ to, data: K.encodeLight(id) }, 'latest']);
  const rec = K.decodeLight(out);
  S.rpcMethods.getStoredTransactionDataLight = 'ok';
  if (rec.kind === 'deploy') addSource(rec.recipient && !/^0x0{40}$/.test(rec.recipient) ? rec.recipient : index.txs.get(id)?.contract, rec.code);
  const slim = K.slimRecord(rec); recs.set(id, slim); return slim;
}
async function blockTime(n) {
  const known = time.exact(n); if (known != null) return known;
  const b = await rpc.call('eth_getBlockByNumber', [K.hex(n), false]);
  const ts = b && parseInt(b.timestamp, 16); if (!Number.isFinite(ts)) throw new Error(`block ${n}: no timestamp`);
  time.set(n, ts); return ts;
}

// ---- loading ------------------------------------------------------------------------------------
let seenLogs = 0; let stampedLogs = 0;
function ingest(logs) {
  S.counts.rawLogs += logs.length; const out = [];
  for (const l of logs) { const e = K.decodeLog(l); if (!e) continue; seenLogs++; if (e.ts != null) { time.set(e.b, e.ts); stampedLogs++; } out.push(e); }
  if (seenLogs) S.flags.logsCarryTimestamps = stampedLogs === seenLogs;
  K.mergeEvents(events, out);
}
function rebuild() {
  // logs without a timestamp borrow the exact block time when known
  index = K.buildIndex(events.map((e) => (e.ts == null && time.has(e.b) ? { ...e, ts: time.exact(e.b) } : e)), recs, time);
  const sum = K.summary(index, S.headTime ?? Math.floor(Date.now() / 1000));
  S.summary = sum;
  Object.assign(S.counts, { events: events.length, transactions: sum.transactions, contracts: sum.contracts, deploys: sum.deploys, records: recs.size, unresolved: sum.unresolved,
    sources: Object.keys(srcByAddr).length, uniqueSources: new Set(Object.values(srcByAddr)).size, recordsPending: K.recordsNeeded(index, recs).length });
  S.scanned = { from: lo, to: hi };
}
function setPhase(p, progress) { S.phase = p; S.progress = progress ?? null; renderFresh(); }

async function run(reason) {
  if (busy) return; busy = true; const id = ++runId; const t0 = Date.now();
  if (!events.length) S.state = 'loading';
  $('#err').hidden = true;
  try {
    setPhase('reading the chain head');
    const head = parseInt(await rpc.call('eth_blockNumber'), 16);
    if (!Number.isFinite(head)) throw new Error('eth_blockNumber: unexpected answer');
    const headTs = await blockTime(head); S.head = head; S.headTime = headTs; syncCounts();
    if (hi != null && head < hi) { events = []; lo = hi = null; S.flags.usedCache = false; } // the chain was reset
    if (hi == null) { lo = head + 1; hi = head; }

    // 1. New blocks since the last run (forward), then history (backward) down to the floor.
    if (head > hi) {
      setPhase('reading new blocks');
      await K.scanLogs(rpc, { from: hi + 1, to: head, onChunk: ({ logs }) => { ingest(logs); } });
      hi = head; S.rpcMethods.eth_getLogs = 'ok';
    }
    if (lo > K.SCAN_FLOOR) {
      const span = Math.max(1, head - K.SCAN_FLOOR); let chunks = 0;
      await K.scanLogs(rpc, { from: Math.max(K.SCAN_FLOOR, lo - MAX_SCAN_BLOCKS), to: lo - 1, onChunk: ({ from, logs }) => {
        ingest(logs); lo = from; chunks++; S.rpcMethods.eth_getLogs = 'ok'; syncCounts();
        setPhase('reading consensus events', Math.min(99, Math.round((100 * (head - lo)) / span)));
        if (chunks % 4 === 0) { rebuild(); render(); saveEvents(); }
        return id === runId;
      } });
    }
    if (id !== runId) return;
    rebuild(); saveEvents(); render();
    if (S.state !== 'ready') S.state = 'ready';

    // 2. Stored records: zero-recipient submissions first, then each contract's first transaction.
    const need = K.recordsNeeded(index, recs).slice(0, RECORD_BUDGET);
    let done = 0;
    for (const txId of need) {
      if (id !== runId) return;
      const t = index.txs.get(txId); if (!t) continue;
      try { await readRecord(txId, t.net); } catch (e) { S.counts.recordErrors++; fail(`record ${short(txId, 10, 6)}`, e); if (/BigRounds|not registered/.test(String(e.message))) break; }
      done++; syncCounts();
      setPhase(`reading contract records ${done} of ${need.length}`, Math.round((100 * done) / need.length));
      if (done % 15 === 0) { rebuild(); render(); }
      if (done % 50 === 0) { saveRecords(); saveSources(); }
    }
    if (done) { rebuild(); saveRecords(); saveSources(); }
    S.lastRun = { reason, ms: Date.now() - t0, at: new Date().toISOString() };
    setPhase('idle'); render();
  } catch (e) {
    const msg = fail('run', e);
    S.phase = 'error'; if (!events.length) S.state = 'error';
    $('#err').hidden = false; $('#err').textContent = `Could not read the chain: ${msg}. ${events.length ? 'Showing the data already loaded; ' : ''}it retries on the next refresh.`;
    rebuild(); render();
  } finally { busy = false; syncCounts(); renderFresh(); }
}

// ---- freshness bar --------------------------------------------------------------------------------
function renderFresh() {
  const pill = $('#pill'); const now = Date.now();
  const okAge = S.lastOkAt ? now - S.lastOkAt : null;
  let cls = 'loading'; let label = 'Loading';
  if (S.phase === 'error') { cls = events.length ? 'stale' : 'error'; label = events.length ? 'Stale: RPC error' : 'Error'; }
  else if (busy && S.phase !== 'idle') { label = S.state === 'ready' ? 'Updating' : S.flags.usedCache ? 'Loading (showing saved copy)' : 'Loading'; }
  else if (S.state === 'ready') { const stale = okAge != null && okAge > 3 * REFRESH_MS; cls = stale ? 'stale' : 'live'; label = stale ? 'Stale' : 'Live'; }
  else if (S.state === 'cached') { cls = 'stale'; label = 'Saved copy'; }
  pill.className = `pill ${cls}`; $('#pillText').textContent = label;
  const d = $('#fDetail'); d.textContent = '';
  const item = (k, v) => d.append(h('span', {}, `${k} `, h('b', { text: v })), ' · ');
  if (S.head != null) item('Head block', `${fmt(S.head)} (${agoTs(S.headTime)})`);
  if (lo != null && hi != null && hi >= lo) item('Scanned blocks', `${fmt(lo)}–${fmt(hi)}${lo > K.SCAN_FLOOR ? ' (history still loading)' : ' (full history)'}`);
  if (S.counts.recordsPending) item('Contract records to read', fmt(S.counts.recordsPending));
  if (okAge != null) item('Last RPC answer', ago(okAge));
  item('RPC requests', `${fmt(rpc.stats.requests)}${rpc.stats.rateLimited ? `, ${fmt(rpc.stats.rateLimited)} rate-limited` : ''}`);
  d.append(busy && S.phase !== 'idle' && S.phase !== 'error' ? `Now: ${S.phase}` : S.phase === 'error' ? 'Retrying on the next refresh' : `Auto-refresh every ${REFRESH_MS / 1000} s`);
  const fp = $('#fProg'); const show = busy && S.progress != null; fp.hidden = !show; if (show) { $('#prog').value = S.progress; $('#progText').textContent = `${S.progress}%`; }
}

// ---- tooltip & bar chart (one y axis from zero) --------------------------------------------------
const tip = $('#tip');
function showTip(evt, title, rows) {
  tip.replaceChildren(h('div', { class: 'tt', text: title }), ...rows.map(([l, v]) => h('div', { class: 'tr' }, h('span', { class: 'tk', text: l }), h('b', { text: v }))));
  tip.hidden = false;
  const r = tip.getBoundingClientRect(); const x = Math.min(window.innerWidth - r.width - 8, Math.max(8, evt.clientX + 14)); const y = evt.clientY + 16 + r.height > window.innerHeight ? evt.clientY - r.height - 12 : evt.clientY + 16;
  tip.style.left = `${x}px`; tip.style.top = `${Math.max(8, y)}px`;
}
const hideTip = () => { tip.hidden = true; };
const niceMax = (m) => { if (!(m > 0)) return 1; const p = 10 ** Math.floor(Math.log10(m)); const f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
function dayChart(el, rows, { get, color, label, unit, extra }) {
  el.textContent = '';
  if (!rows.length) { el.append(h('div', { class: 'muted small', text: 'No data yet.' })); return; }
  const W = Math.max(280, Math.round(el.clientWidth || 600)); const H = 170; const m = { l: 38, r: 10, t: 10, b: 24 };
  const iw = W - m.l - m.r; const ih = H - m.t - m.b; const n = rows.length; const step = iw / n;
  const max = Math.max(2, niceMax(Math.max(0, ...rows.map(get)))); const y = (v) => m.t + ih - (v / max) * ih;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label });
  for (const g of [0, 0.5, 1]) { const yy = y(max * g); svg.append(s('line', { class: g ? 'grid' : 'axis', x1: m.l, x2: W - m.r, y1: yy, y2: yy }), s('text', { x: m.l - 6, y: yy + 4, 'text-anchor': 'end' }, fmt(max * g, Number.isInteger(max / 2) ? 0 : 1))); }
  const ticks = Math.min(n, W < 420 ? 3 : 5);
  for (let k = 0; k < ticks; k++) { const i = ticks === 1 ? 0 : Math.round((k * (n - 1)) / (ticks - 1)); svg.append(s('text', { x: m.l + step * i + step / 2, y: H - 6, 'text-anchor': ticks === 1 ? 'middle' : k === 0 ? 'start' : k === ticks - 1 ? 'end' : 'middle' }, rows[i].day.slice(5))); }
  const bw = Math.max(2, Math.min(28, step - 2));
  rows.forEach((r, i) => {
    const v = get(r); const x = m.l + step * i + (step - bw) / 2; const today = i === n - 1 && r.day === K.dayOf(Math.floor(Date.now() / 1000));
    if (v > 0) svg.append(s('rect', { x, y: y(v), width: bw, height: Math.max(1, y(0) - y(v)), rx: Math.min(3, bw / 2), fill: `var(${color})`, opacity: today ? 0.55 : 1 }));
    const hit = s('rect', { class: 'hit', x: m.l + step * i, y: m.t, width: step, height: ih });
    const show = (evt) => showTip(evt, `${r.day} (UTC)${today ? ', in progress' : ''}`, [[label, `${fmt(v)}${unit || ''}`], ...(extra ? extra(r) : [])]);
    hit.addEventListener('pointermove', show); hit.addEventListener('pointerdown', show); hit.addEventListener('pointerleave', hideTip);
    svg.append(hit);
  });
  el.append(h('div', { class: 'chart' }, svg));
}

// ---- views ----------------------------------------------------------------------------------------
const viewEl = $('#view');
const inNet = (c) => !netFilter || c.net === netFilter;
const sortState = { key: 'last', dir: -1 }; let tableFilter = ''; let tableShown = 50; let lastSearch = '';
const kv = (rows) => h('dl', { class: 'kv' }, rows.filter(Boolean).map(([k, v]) => [h('dt', { text: k }), h('dd', {}, v)]));
const tagsOf = (a) => { const f = featOf(a); return f ? h('span', { class: 'tags' }, f.tags.map((t) => h('span', { class: `tag${t === 'LLM' || t === 'web' ? ' ai' : ''}`, text: t }))) : h('span', { class: 'muted small', text: '—' }); };

function kpis() {
  const cs = [...index.contracts.values()].filter(inNet); const sum = S.summary || {};
  const txs = [...index.txs.values()].filter((t) => t.contract && (!netFilter || t.net === netFilter));
  const fin = txs.filter((t) => t.newTs != null && t.finTs != null).map((t) => t.finTs - t.newTs);
  const accepted = txs.filter((t) => t.accB != null).length; const appealed = txs.filter((t) => t.appeals).length;
  const day = (S.headTime ?? Date.now() / 1000) - 86400;
  const tiles = [
    ['Contracts', fmt(cs.length), `${fmt(cs.filter((c) => c.deploy).length)} with their deployment read · ${fmt(cs.filter((c) => c.origin === 'pending').length)} still loading`],
    ['Deployed in 24 h', fmt(cs.filter((c) => c.deploy && c.deploy.ts >= day).length), 'Confirmed deploy transactions submitted in the last 24 hours'],
    ['Transactions', fmt(txs.length), `${fmt(txs.filter((t) => t.newTs >= day).length)} in the last 24 h, on ${fmt(new Set(txs.filter((t) => t.newTs >= day).map((t) => t.contract)).size)} contracts`],
    ['Submission to finality', fin.length ? [dur(K.percentile(fin, 0.5)), h('small', { text: ` median · ${dur(K.percentile(fin, 0.9))} 90th` })] : '–', `${fmt(fin.length)} finalized transactions timed from block timestamps`],
    ['Appealed', pct(accepted ? appealed / accepted : null, 2), `${fmt(appealed)} of ${fmt(accepted)} accepted transactions had an AppealStarted event`],
    ['Unique sources', fmt(new Set(cs.map((c) => srcByAddr[c.addr]).filter(Boolean)).size), `${fmt(cs.filter((c) => srcByAddr[c.addr]).length)} contracts with source cached in this browser`],
  ];
  return h('section', { class: 'kpis', 'aria-label': 'Headline numbers' }, tiles.map(([k, v, sub]) => h('div', { class: 'kpi' }, h('div', { class: 'k', text: k }), h('div', { class: 'v' }, v), h('div', { class: 's', text: sub }))));
}

function topList(title, sub, rows) {
  const max = Math.max(1, ...rows.map((r) => r.txs));
  return h('div', { class: 'panel' }, h('h2', { text: title }), h('p', { class: 'sub', text: sub }),
    rows.length ? h('ol', { class: 'bars', style: 'list-style:none;padding:0;margin:0' }, rows.map((r) => {
      const c = index.contracts.get(r.addr); const nm = nameOf(r.addr);
      return h('li', { class: 'bar' }, h('span', { class: 'wrap' }, contractLink(r.addr, nm ? `${nm} ${short(r.addr)}` : null), ' ', c ? netTag(c.net) : null), h('b', { class: 'num', text: fmt(r.txs) }),
        h('span', { class: 'track', 'aria-hidden': 'true' }, h('i', { style: `width:${((100 * r.txs) / max).toFixed(1)}%` })));
    })) : h('div', { class: 'muted small', text: 'None yet.' }));
}

const COLS = [
  ['contract', 'Contract', (c) => nameOf(c.addr) || c.addr],
  ['net', 'Deployment', (c) => c.net],
  ['deployer', 'Deployer', (c) => c.deploy?.deployer || ''],
  ['deployed', 'Deployed', (c) => c.deploy?.block ?? c.firstB ?? 0, true],
  ['txs', 'Transactions', (c) => c.txCount, true],
  ['last', 'Last activity', (c) => c.lastB ?? 0, true],
  ['fin', 'Median finality', (c) => c.finalityP50 ?? -1, true],
  ['feat', 'Uses', (c) => (featOf(c.addr)?.tags || []).join(' ')],
];
function contractTable() {
  const q = tableFilter.trim().toLowerCase();
  let list = [...index.contracts.values()].filter(inNet);
  if (q) list = list.filter((c) => c.addr.includes(q) || (c.deploy?.deployer || '').includes(q) || nameOf(c.addr).toLowerCase().includes(q) || (featOf(c.addr)?.tags || []).some((t) => t.toLowerCase() === q));
  const col = COLS.find((x) => x[0] === sortState.key) || COLS[5];
  list.sort((a, b) => { const x = col[2](a); const y = col[2](b); return (x < y ? -1 : x > y ? 1 : 0) * sortState.dir || (b.lastB ?? 0) - (a.lastB ?? 0); });
  const head = h('tr', {}, COLS.map(([key, label, , numeric]) => {
    const on = sortState.key === key;
    return h('th', { scope: 'col', class: numeric ? 'num' : null, 'aria-sort': on ? (sortState.dir > 0 ? 'ascending' : 'descending') : 'none' },
      h('button', { type: 'button', onclick: () => { if (sortState.key === key) sortState.dir *= -1; else { sortState.key = key; sortState.dir = numeric ? -1 : 1; } renderHome(true); } }, label, on ? (sortState.dir > 0 ? ' ▲' : ' ▼') : ''));
  }));
  const rows = list.slice(0, tableShown).map((c) => {
    const nm = nameOf(c.addr);
    return h('tr', {},
      h('td', {}, contractLink(c.addr, nm || null), nm ? h('div', { class: 'muted small mono', text: short(c.addr, 8, 6) }) : null),
      h('td', {}, netTag(c.net)),
      h('td', {}, c.deploy ? addrLink(c.deploy.deployer) : h('span', { class: 'muted small', text: c.origin === 'pending' ? 'loading…' : c.origin === 'not-a-deploy' ? 'not in a deploy we saw' : 'unknown' })),
      h('td', { class: 'num' }, c.deploy ? [h('div', { text: when(c.deploy.ts) }), h('div', { class: 'muted small', text: `block ${fmt(c.deploy.block)}` })] : h('span', { class: 'muted small', text: `first seen ${fmt(c.firstB)}` })),
      h('td', { class: 'num', text: fmt(c.txCount) }),
      h('td', { class: 'num' }, h('div', { text: agoTs(c.lastTs) }), h('div', { class: 'muted small', text: `block ${fmt(c.lastB)}` })),
      h('td', { class: 'num', text: dur(c.finalityP50) }),
      h('td', {}, tagsOf(c.addr)));
  });
  const more = list.length > tableShown ? h('button', { type: 'button', onclick: () => { tableShown += 100; renderHome(true); } }, `Show more (${fmt(list.length - tableShown)} left)`) : null;
  return h('div', {},
    h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Contract table, scrolls sideways' }, h('table', { id: 'ct' }, h('caption', { class: 'muted small', style: 'text-align:left;caption-side:bottom;padding-top:6px', text: `${fmt(Math.min(tableShown, list.length))} of ${fmt(list.length)} contracts` }), h('thead', {}, head), h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: COLS.length, class: 'muted', text: index.contracts.size ? 'No contract matches.' : 'Loading contracts…' }))))),
    more ? h('p', {}, more) : null);
}

function highlight(text, terms) {
  const low = text.toLowerCase(); const out = []; let i = 0;
  while (i < text.length) {
    let best = -1; let len = 0;
    for (const t of terms) { const p = low.indexOf(t, i); if (p !== -1 && (best === -1 || p < best)) { best = p; len = t.length; } }
    if (best === -1) { out.push(text.slice(i)); break; }
    out.push(text.slice(i, best), h('mark', { text: text.slice(best, best + len) })); i = best + len;
  }
  return out;
}
function searchPanel(q) {
  const input = h('input', { id: 'sq', type: 'search', placeholder: 'Search contract source, e.g. exec_prompt "web.render"', value: q || '', autocomplete: 'off', 'aria-describedby': 'sqhelp' });
  const results = h('div', { id: 'sres', 'aria-live': 'polite' });
  const go = () => { const v = input.value.trim(); lastSearch = v; history.replaceState(null, '', v ? `#/search/${encodeURIComponent(v)}` : '#/'); drawResults(results, v); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const panel = h('section', { class: 'panel', 'aria-labelledby': 'shead' }, h('h2', { id: 'shead', text: 'Search contract source code' }),
    h('p', { class: 'sub', id: 'sqhelp', text: 'Full-text search over every source cached in this browser. All words must match (any case); put a phrase in quotes. Sources arrive as each contract\'s deploy record is read.' }),
    h('div', { class: 'searchrow' }, h('label', { class: 'small muted', for: 'sq', text: 'Search' }), input, h('button', { type: 'button', onclick: go }, 'Search')), results);
  if (q) drawResults(results, q);
  return panel;
}
function drawResults(el, q) {
  el.textContent = '';
  if (!q) return;
  const terms = K.parseQuery(q);
  const sources = new Map(Object.keys(srcByAddr).filter((a) => !netFilter || index.contracts.get(a)?.net === netFilter).map((a) => [a, sourceOf(a)]));
  const res = K.searchSources(sources, q, { maxLines: 4, limit: 100 });
  S.lastSearch = { query: q, terms, searched: sources.size, matches: res.length };
  el.append(h('p', { class: 'small muted', text: `${fmt(res.length)} of ${fmt(sources.size)} cached sources match${res.length === 100 ? ' (first 100 shown)' : ''}.` }));
  el.append(h('div', { class: 'hits' }, res.map((r) => {
    const c = index.contracts.get(r.addr); const nm = nameOf(r.addr);
    return h('article', { class: 'match' }, h('div', {}, contractLink(r.addr, nm ? `${nm} · ${short(r.addr)}` : null), ' ', c ? netTag(c.net) : null, h('span', { class: 'muted small', text: ` · ${fmt(r.hits)} hits · ${fmt(c?.txCount || 0)} transactions` })),
      h('pre', { class: 'mono small' }, r.lines.map((l) => [h('span', { class: 'muted', text: `${String(l.n).padStart(4)}  ` }), ...highlight(l.text, terms), '\n'])));
  })));
}

function renderHome(tableOnly) {
  if (tableOnly && $('#ctwrap')) { $('#ctwrap').replaceChildren(contractTable()); return; }
  const days = K.perDay({ contracts: new Map([...index.contracts].filter(([, c]) => inNet(c))), txs: new Map([...index.txs].filter(([, t]) => !netFilter || t.net === netFilter)) });
  const subIx = { txs: new Map([...index.txs].filter(([, t]) => !netFilter || t.net === netFilter)) };
  const top24 = K.mostActive(subIx, 10, (S.headTime ?? Date.now() / 1000) - 86400); const topAll = K.mostActive(subIx, 10);
  const c1 = h('div', { class: 'chartbox' }); const c2 = h('div', { class: 'chartbox' });
  const filter = h('input', { id: 'cq', placeholder: 'Address, deployer, class name or tag (LLM, web…)', value: tableFilter, autocomplete: 'off', size: '30' });
  filter.addEventListener('input', () => { tableFilter = filter.value; tableShown = 50; renderHome(true); });
  const clarkeNote = (index.contracts.size && ![...index.contracts.values()].some((c) => c.net === 'clarke')) ? h('p', { class: 'sub', text: 'Clarke\'s consensus contract has logged no transactions yet, so every contract listed is on Bradbury.' }) : null;
  viewEl.replaceChildren(
    kpis(),
    h('section', { class: 'two' },
      h('div', { class: 'panel' }, h('h2', { text: 'Contracts deployed per day' }), h('p', { class: 'sub', text: 'Confirmed deploy transactions by the UTC day they were submitted. Today\'s bar is lighter and still filling.' }), c1),
      h('div', { class: 'panel' }, h('h2', { text: 'Contract transactions per day' }), h('p', { class: 'sub', text: 'NewTransaction events per UTC day, with the number of distinct contracts they touched.' }), c2)),
    h('section', { class: 'two' }, topList('Most active contracts, last 24 hours', 'By transactions submitted.', top24), topList('Most active contracts, all history', 'By transactions submitted since each deployment began.', topAll)),
    searchPanel(lastSearch),
    h('section', { class: 'panel', 'aria-labelledby': 'chead' }, h('h2', { id: 'chead', text: 'Intelligent Contracts' }),
      h('p', { class: 'sub', text: 'Every contract that received a transaction through the Bradbury or Clarke consensus contract. Select a column heading to sort, or a contract to open it.' }), clarkeNote,
      h('div', { class: 'row-tools' }, h('label', { class: 'small muted', for: 'cq', text: 'Filter' }), filter, h('button', { type: 'button', onclick: downloadCsv }, 'Download CSV')),
      h('div', { id: 'ctwrap' }, contractTable())));
  requestAnimationFrame(() => {
    dayChart(c1, days, { get: (r) => r.deploys, color: '--s3', label: 'Deploys', extra: (r) => [['Transactions', fmt(r.txs)]] });
    dayChart(c2, days, { get: (r) => r.txs, color: '--s1', label: 'Transactions', extra: (r) => [['Active contracts', fmt(r.active)], ['Deploys', fmt(r.deploys)]] });
  });
}
function downloadCsv() {
  const rows = [['address', 'deployment', 'class', 'deployer', 'deploy_tx', 'deploy_block', 'deploy_time_utc', 'transactions', 'first_block', 'last_block', 'last_activity_utc', 'median_finality_s', 'appealed_txs', 'features']];
  for (const c of [...index.contracts.values()].filter(inNet)) rows.push([c.addr, c.net, nameOf(c.addr), c.deploy?.deployer || '', c.deploy?.tx || '', c.deploy?.block ?? '', c.deploy?.ts ? new Date(c.deploy.ts * 1000).toISOString() : '', c.txCount, c.firstB, c.lastB, c.lastTs ? new Date(c.lastTs * 1000).toISOString() : '', c.finalityP50 ?? '', c.appealed, (featOf(c.addr)?.tags || []).join(' ')]);
  const csv = rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `genlayer-contracts-4221-${new Date().toISOString().slice(0, 10)}.csv` }); document.body.append(a); a.click(); a.remove();
}

// ---- contract page ----------------------------------------------------------------------------------
let pageToken = 0; let loadedFor = null; let pageLoading = null; const shownFor = new Map(); const inflight = new Set();
function txRow(t) {
  const r = recs.get(t.id);
  const life = t.cancelled ? ['Cancelled', 'banned'] : t.undetermined ? ['Undetermined', 'banned'] : t.finB != null ? ['Finalized', 'active'] : t.accB != null ? ['Accepted', 'out'] : ['Submitted', 'out'];
  return h('tr', {},
    h('td', {}, h('div', { text: when(t.newTs) }), h('div', { class: 'muted small', text: `block ${fmt(t.newB)}` })),
    h('td', {}, h('a', { class: 'mono', href: explorerTx(t.id, t.net), title: `Open the consensus view of ${t.id} in the explorer`, text: short(t.id, 10, 6) })),
    h('td', {}, r ? (r.kind === 'deploy' ? h('span', { class: 'tag ai', text: 'deploy' }) : r.kind === 'call' ? h('span', { class: 'mono', text: r.method || '(unnamed)' }) : h('span', { class: 'muted small', text: r.kind })) : h('span', { class: 'muted small', text: '…' }), r?.leaderOnly ? h('span', { class: 'tag', title: 'Leader-only: executed by the leader without validators', text: 'leader only' }) : null),
    h('td', {}, r ? addrLink(r.sender) : h('span', { class: 'muted small', text: '…' })),
    h('td', {}, h('span', { class: `st ${life[1]}`, text: life[0] }), r && r.statusName !== life[0].toUpperCase() ? h('div', { class: 'muted small', text: `stored: ${r.statusName.toLowerCase()}` }) : null),
    h('td', {}, r ? h('span', { class: r.resultName === 'MAJORITY_AGREE' ? 'ok' : r.resultName === 'IDLE' ? 'muted' : 'warnc', text: r.resultName.toLowerCase().replace(/_/g, ' ') }) : h('span', { class: 'muted small', text: '…' }), r && r.rounds > 1 ? h('div', { class: 'muted small', text: `${r.rounds} rounds` }) : null),
    h('td', {}, t.appeals ? h('span', { class: 'warnc', text: t.appeals > 1 ? `yes (${t.appeals})` : 'yes' }) : 'no', t.leaderTimeouts ? h('div', { class: 'muted small', text: `${t.leaderTimeouts} leader timeout${t.leaderTimeouts > 1 ? 's' : ''}` }) : null),
    h('td', { class: 'num', text: t.newTs != null && t.finTs != null ? dur(t.finTs - t.newTs) : t.finB != null ? 'untimed' : '—' }));
}
function codeBlock(src, label) {
  const lines = src.split('\n');
  return h('pre', { class: 'code', tabindex: '0', 'aria-label': label }, lines.map((l, i) => [h('span', { class: 'ln', 'aria-hidden': 'true', text: i + 1 }), l, '\n']));
}
function methodTable(rows, how) {
  if (!rows || !rows.length) return h('p', { class: 'muted small', text: 'No public methods found.' });
  return h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': `Public methods (${how})` }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: 'Method' }), h('th', { scope: 'col', text: 'Kind' }), h('th', { scope: 'col', text: 'Parameters' }), h('th', { scope: 'col', text: 'Returns' }))),
    h('tbody', {}, rows.map((m) => h('tr', {}, h('td', { class: 'mono', text: m.name }), h('td', {}, h('span', { class: `tag${m.kind === 'view' ? '' : ' ai'}`, text: m.kind })), h('td', { class: 'mono small wrap', text: m.params.join(', ') || '—' }), h('td', { class: 'mono small wrap', text: m.ret || '—' }))))));
}
async function loadLive(addr, rerender) {
  let L = live.get(addr); if (!L) { L = { code: { state: 'idle' }, schema: { state: 'idle' } }; live.set(addr, L); }
  if (L.code.state !== 'idle') return;
  let b64 = null;
  if (S.rpcMethods.gen_getContractCode === 'unsupported') L.code = { state: 'unsupported', error: 'not served by this RPC (checked earlier in this visit)' };
  else try {
    L.code.state = 'loading'; rerender();
    b64 = await rpc.call('gen_getContractCode', [{ address: addr }]);
    L.code = { state: 'ok', text: K.decodeCodeB64(b64) }; S.rpcMethods.gen_getContractCode = 'ok';
  } catch (e) {
    const missing = K.isMethodMissing(e); L.code = { state: missing ? 'unsupported' : 'error', error: String(e.message || e) };
    S.rpcMethods.gen_getContractCode = missing ? 'unsupported' : `error: ${String(e.message || e).slice(0, 120)}`; fail(`gen_getContractCode ${short(addr)}`, e);
  }
  rerender();
  const code = L.code.state === 'ok' ? L.code.text : sourceOf(addr);
  if (!code) return;
  if (S.rpcMethods.gen_getContractSchema === 'unsupported') { L.schema = { state: 'unsupported', error: 'not served by this RPC (checked earlier in this visit)' }; rerender(); return; }
  L.schema.state = 'loading'; rerender();
  try {
    const sch = await rpc.call('gen_getContractSchema', [{ code: b64 || K.encodeCodeB64(code) }]);
    const rows = K.schemaMethods(sch);
    L.schema = rows ? { state: 'ok', rows, raw: sch } : { state: 'error', error: 'answer is not a ContractSchema' };
    S.rpcMethods.gen_getContractSchema = rows ? 'ok' : 'error: unexpected answer';
  } catch (e) {
    const missing = K.isMethodMissing(e); L.schema = { state: missing ? 'unsupported' : 'error', error: String(e.message || e) };
    S.rpcMethods.gen_getContractSchema = missing ? 'unsupported' : `error: ${String(e.message || e).slice(0, 120)}`; fail(`gen_getContractSchema ${short(addr)}`, e);
  }
  rerender();
}

async function renderContract(addr, opts = {}) {
  const tok = opts.keep ? pageToken : ++pageToken;
  const c = index.contracts.get(addr);
  S.contract = c ? { address: addr, net: c.net, transactions: c.txCount, deploy: c.deploy, origin: c.origin, sourceCached: !!sourceOf(addr), currentCode: live.get(addr)?.code ? { state: live.get(addr).code.state, length: live.get(addr).code.text?.length ?? null, error: live.get(addr).code.error ?? null } : null, schema: live.get(addr)?.schema ? { state: live.get(addr).schema.state, methods: live.get(addr).schema.rows?.length ?? null, error: live.get(addr).schema.error ?? null } : null } : { address: addr, found: false };
  if (!c) {
    viewEl.replaceChildren(h('div', { class: 'panel' }, h('p', { class: 'crumbs' }, h('a', { href: '#/', text: '← All contracts' })), h('h2', { tabindex: '-1', id: 'vh', text: `Contract ${short(addr, 10, 8)}` }),
      h('p', { text: busy || lo > K.SCAN_FLOOR ? 'Not in the loaded events yet. The history is still loading; this page updates when it is done.' : 'No transaction to this address went through the Bradbury or Clarke consensus contract.' }),
      h('p', {}, h('a', { href: explorerAddr(addr), text: 'Open the address in the block explorer' }))));
    return;
  }
  if (opts.shown) shownFor.set(addr, opts.shown);
  const shown = shownFor.get(addr) || PAGE;
  const ids = c.txIds.slice(0, shown); const txs = ids.map((id) => index.txs.get(id));
  const src = sourceOf(addr); const f = featOf(addr); const L = live.get(addr) || { code: { state: 'idle' }, schema: { state: 'idle' } };
  const nm = f?.classes?.[0];
  const rerender = () => { if (tok === pageToken && S.route?.page === 'contract' && S.route.arg === addr) renderContract(addr, { keep: true, quiet: true }); };
  const methodsCount = Object.entries(c.methods).sort((a, b) => b[1] - a[1]);
  const facts = kv([
    ['Address', [h('span', { class: 'mono', text: addr }), ' ', h('button', { type: 'button', class: 'small', onclick: () => navigator.clipboard?.writeText(addr) }, 'Copy')]],
    ['Deployment', [netTag(c.net), h('span', { class: 'muted small', text: ` consensus contract ${short(K.DEPLOYMENTS[c.net].main)}` })]],
    ['Deployer', c.deploy ? addrLink(c.deploy.deployer, c.deploy.deployer) : h('span', { class: 'muted', text: c.origin === 'pending' ? 'Reading the deploy record…' : 'Not found: the first transaction we saw is not a deploy' })],
    ['Deployed', c.deploy ? [when(c.deploy.ts), h('span', { class: 'muted small', text: ` · block ${fmt(c.deploy.block)} · ` }), h('a', { href: explorerTx(c.deploy.tx, c.net), text: 'deploy transaction (consensus view)' })] : '—'],
    c.deploy?.leaderOnly ? ['Leader only', 'yes (deployed without validator consensus)'] : null,
    ['Transactions', `${fmt(c.txCount)} submitted · ${fmt(c.appealed)} appealed`],
    ['Last activity', `${when(c.lastTs)} (${agoTs(c.lastTs)}) · block ${fmt(c.lastB)}`],
    ['Time to finality', c.finality.length ? `${dur(c.finalityP50)} median over ${fmt(c.finality.length)} finalized transactions (${dur(K.percentile(c.finality, 0.9))} 90th)` : '—'],
    methodsCount.length ? ['Methods called', h('span', { class: 'wrap' }, methodsCount.map(([m, n], i) => [i ? ', ' : '', h('span', { class: 'mono', text: m }), ` ×${n}`]), h('span', { class: 'muted small', text: ' (records read so far)' }))] : null,
    f ? ['Source', [`${fmt(f.lines)} lines${f.header ? ` · header ${f.header}` : ''}${f.depends ? ` · py-genlayer:${f.depends}` : ''} `, tagsOf(addr)]] : null,
    ['Elsewhere', [h('a', { href: explorerAddr(addr), text: 'Address in the block explorer' }), ' · ', h('a', { href: `https://scan.testnet-chain.genlayer.com/address/${addr}`, target: '_blank', rel: 'noopener', text: 'official chain explorer ↗' })]],
  ]);

  const needRecs = ids.filter((id) => { const r = recs.get(id); return !r || !(r.kind === 'deploy' || K.FINAL_STATUS.has(r.statusName)); });
  const txPanel = h('section', { class: 'panel', 'aria-labelledby': 'txh' },
    h('h2', { id: 'txh', text: 'Transaction history' }),
    h('p', { class: 'sub', text: 'Newest first. Status, appeals and time to finality come from consensus events; method, sender and consensus result from each transaction\'s stored record. Open a transaction id for its per-validator votes in the explorer.' }),
    h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Transaction history, scrolls sideways' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Submitted', 'Transaction', 'Method', 'Sender', 'Status', 'Consensus result', 'Appealed', 'Time to finality'].map((x, i) => h('th', { scope: 'col', class: i === 7 ? 'num' : null, text: x })))),
      h('tbody', {}, txs.map(txRow)))),
    h('p', { class: 'small muted', id: 'recstate', text: `${fmt(ids.length)} of ${fmt(c.txCount)} shown.${pageLoading === addr ? ` Reading stored records (${fmt(needRecs.length)} to go)…` : ''}` }),
    c.txCount > shown ? h('button', { type: 'button', onclick: () => renderContract(addr, { keep: true, more: true, shown: shown + PAGE }) }, `Show ${Math.min(PAGE, c.txCount - shown)} more`) : null);

  const codeState = L.code.state;
  const codeStatus = codeState === 'ok' ? (src && L.code.text === src ? h('p', { class: 'small ok', text: 'gen_getContractCode answered: the current code is identical to the source in the deploy transaction.' }) : h('p', { class: 'small warnc', text: src ? 'gen_getContractCode answered with code that differs from the deploy transaction; the current code is shown.' : 'Current code from gen_getContractCode.' }))
    : codeState === 'loading' ? h('p', { class: 'small muted', text: 'Asking the node for the current code (gen_getContractCode)…' })
    : codeState === 'unsupported' ? h('p', { class: 'small muted', text: 'This RPC does not serve gen_getContractCode, so the source shown is the code sent in the deploy transaction.' })
    : codeState === 'error' ? h('p', { class: 'small warnc', text: `gen_getContractCode failed (${L.code.error}); the source shown is the code sent in the deploy transaction.` }) : null;
  const shownSrc = codeState === 'ok' ? L.code.text : src;
  const dl = shownSrc ? h('a', { href: URL.createObjectURL(new Blob([shownSrc], { type: 'text/x-python' })), download: `${nm || addr}.py`, text: 'Download .py' }) : null;
  const srcPanel = h('section', { class: 'panel', 'aria-labelledby': 'srch' }, h('h2', { id: 'srch', text: 'GenVM source code' }),
    h('p', { class: 'sub', text: 'The Python source of the Intelligent Contract. It comes from the deploy transaction\'s calldata (decoded with genlayer-js) and is checked against gen_getContractCode when the node serves it.' }),
    codeStatus, shownSrc ? [h('div', { class: 'row-tools' }, dl, h('button', { type: 'button', onclick: () => navigator.clipboard?.writeText(shownSrc) }, 'Copy source')), codeBlock(shownSrc, `Source of ${nm || addr}`)]
      : h('p', { class: 'muted', text: c.origin === 'pending' ? 'Waiting for the deploy record.' : 'No source: the deploy transaction is outside what this page reads, and the node did not return current code.' }));

  const schemaRows = L.schema.state === 'ok' ? L.schema.rows : null;
  const staticRows = shownSrc ? K.publicMethods(shownSrc) : null;
  const methPanel = h('section', { class: 'panel', 'aria-labelledby': 'mh' }, h('h2', { id: 'mh', text: 'Public methods (schema)' }),
    schemaRows ? [h('p', { class: 'sub', text: 'From the node: gen_getContractSchema, the call genlayer-js getContractSchema makes.' }), methodTable(schemaRows, 'schema from the node'), h('details', {}, h('summary', { text: 'Raw schema' }), h('pre', { class: 'mono small wrap', text: JSON.stringify(L.schema.raw, null, 1) }))]
      : [h('p', { class: 'sub', text: L.schema.state === 'loading' ? 'Asking the node for the schema (gen_getContractSchema)…' : L.schema.state === 'unsupported' ? 'This RPC does not serve gen_getContractSchema. Read from the source instead: methods decorated @gl.public.view or @gl.public.write.' : L.schema.state === 'error' ? `gen_getContractSchema failed (${L.schema.error}). Read from the source instead: methods decorated @gl.public.view or @gl.public.write.` : 'Read from the source: methods decorated @gl.public.view or @gl.public.write.' }),
        staticRows ? methodTable(staticRows, 'read from source') : h('p', { class: 'muted small', text: 'No source yet.' })]);

  viewEl.replaceChildren(
    h('div', { class: 'panel' }, h('p', { class: 'crumbs' }, h('a', { href: '#/', text: '← All contracts' })),
      h('h2', { tabindex: '-1', id: 'vh', style: 'font-size:18px' }, nm ? `${nm} ` : 'Intelligent Contract ', h('span', { class: 'mono muted small', text: short(addr, 10, 8) })), facts),
    txPanel, h('div', { class: 'two' }, srcPanel, methPanel));
  if (!opts.keep) $('#vh')?.focus({ preventScroll: true });

  if (opts.quiet || (opts.keep && !opts.more && loadedFor === addr)) return;
  loadedFor = addr;
  // lazy reads for this page: stored records of the transactions on screen, then current code and schema
  (async () => {
    let n = 0; pageLoading = addr;
    for (const id of needRecs) {
      if (tok !== pageToken) return;
      if (inflight.has(id)) continue; inflight.add(id);
      try { await readRecord(id, c.net); n++; } catch (e) { S.counts.recordErrors++; fail(`record ${short(id, 10, 6)}`, e); } finally { inflight.delete(id); }
      if (n % 5 === 0) rerender();
    }
    if (pageLoading === addr) pageLoading = null;
    if (needRecs.length) { rebuild(); saveRecords(); saveSources(); }
    rerender();
    if (tok === pageToken) await loadLive(addr, rerender);
  })();
}

// ---- routing --------------------------------------------------------------------------------------
function parseRoute() {
  const m = location.hash.replace(/^#\/?/, '').split('/');
  if (m[0] === 'contract' && /^0x[0-9a-fA-F]{40}$/.test(m[1] || '')) return { page: 'contract', arg: m[1].toLowerCase() };
  if (m[0] === 'search') return { page: 'search', arg: decodeURIComponent(m.slice(1).join('/')) };
  return { page: 'home' };
}
let lastRenderAt = 0;
function render(force) {
  const r = parseRoute(); const same = S.route && S.route.page === r.page && S.route.arg === r.arg;
  if (same && !force && r.page === 'contract') { if (Date.now() - lastRenderAt > 15000) { lastRenderAt = Date.now(); renderContract(r.arg, { keep: true }); } return; }
  if (same && !force && document.activeElement && /^(sq|cq)$/.test(document.activeElement.id)) { renderHome(true); return; } // don't steal focus while typing
  S.route = r; lastRenderAt = Date.now();
  if (r.page === 'contract') { document.title = `Contract ${short(r.arg)} · Intelligent Contract Explorer`; renderContract(r.arg); return; }
  if (r.page === 'search') lastSearch = r.arg;
  document.title = 'Intelligent Contract Explorer · GenLayer chain 4221';
  renderHome();
}
window.addEventListener('hashchange', () => render(true));

// ---- wiring ---------------------------------------------------------------------------------------
$('#rpcName').textContent = new URL(RPC_URL).host;
$('#netSel').value = netFilter;
$('#netSel').addEventListener('change', (e) => { netFilter = e.target.value; tableShown = 50; render(true); });
$('#refresh').addEventListener('click', () => run('manual'));
$('#theme').addEventListener('click', () => { const root = document.documentElement; const light = root.classList.contains('light') || (!root.classList.contains('dark') && matchMedia('(prefers-color-scheme: light)').matches); root.classList.toggle('light', !light); root.classList.toggle('dark', light); try { localStorage.setItem('theme', light ? 'dark' : 'light'); } catch { /* ignore */ } });
let resizeT = 0; window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (S.route?.page !== 'contract') renderHome(); }, 250); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.lastOkAt && Date.now() - S.lastOkAt > REFRESH_MS) run('visible'); });

S.refresh = () => run('manual');
S.clearCache = () => { try { for (const k of Object.values(KEYS)) localStorage.removeItem(k); } catch { /* ignore */ } location.reload(); };
S.search = (q) => K.searchSources(new Map(Object.keys(srcByAddr).map((a) => [a, sourceOf(a)])), q).map((r) => ({ address: r.addr, hits: r.hits, lines: r.lines }));
S.getContract = (a) => { const c = index.contracts.get(String(a).toLowerCase()); return c ? { ...c, txIds: [...c.txIds], name: nameOf(c.addr), features: featOf(c.addr), hasSource: !!sourceOf(c.addr) } : null; };
S.getRecord = (id) => recs.get(String(id).toLowerCase()) || null;
S.source = (a) => sourceOf(String(a).toLowerCase());
S.perDay = () => K.perDay(index);
S.mostActive = (n = 10, sinceTs = null) => K.mostActive(index, n, sinceTs);
S.core = K;

if (loadCache()) { S.state = 'cached'; rebuild(); }
render(true); renderFresh();
run('start');
setInterval(() => { if (!document.hidden) run('timer'); else renderFresh(); }, REFRESH_MS);
setInterval(() => { if (!busy) renderFresh(); }, 10000);
