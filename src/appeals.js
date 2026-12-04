// Appeals Explorer: browser entry. All chain logic lives in ./appeals/core.mjs (unit-tested in node);
// this file loads data progressively and draws the page. Same loading pattern as consensus.js.
import { encodeFunctionData, decodeFunctionResult } from 'viem';
import WALLET from '../abis.json';
import * as A from './appeals/core.mjs';
import { scanRange } from './chooser/core.mjs';

const VERSION = '1.0.0';
const qs = new URLSearchParams(location.search);
const RPC_URL = qs.get('rpc') || A.DEFAULT_RPC;
const CACHE_KEY = 'appeals-explorer-cache-v1';
const NAMES_KEY = 'appeals-explorer-names-v1';
const PREF_KEY = 'appeals-explorer-prefs';
const REFRESH_MS = 90000;
const MAX_EVENTS = 120000;
const MAX_SCAN_BLOCKS = 250000; // per run
const CONTEXT_BUDGET = 120; // eth_getLogs requests for per-transaction context per run
const TS_BUDGET = 300; // block-header reads per run when logs carry no timestamp
const NAME_BUDGET = 40;
const PAGE = 50;

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return e; } },
  raw(k) { try { return localStorage.getItem(k); } catch { return null; } },
};
const prefs = store.get(PREF_KEY, {}) || {};
let depKey = A.DEPLOYMENTS[qs.get('net')] ? qs.get('net') : (A.DEPLOYMENTS[prefs.dep] ? prefs.dep : 'bradbury');
let winKey = A.WINDOWS[qs.get('window')] ? qs.get('window') : (A.WINDOWS[prefs.win] ? prefs.win : '3d');

// ---- state, published as window.__appeals for checking from the console -------------------------
const S = {
  version: VERSION, rpc: RPC_URL, chainId: A.CHAIN_ID, mains: A.MAIN_ADDRESSES,
  state: 'init', phase: 'starting', progress: null, head: null, headTime: null,
  scanned: { from: null, to: null, fromTs: null, toTs: null }, window: null, coverage: null,
  counts: { rawLogs: 0, events: 0, undecoded: 0, contextDone: 0, contextWanted: 0, exactTimestamps: 0, rpcRequests: 0, rpcRetries: 0, rateLimited: 0, rpcFailed: 0 },
  flags: { logsCarryTimestamps: null, usedCache: false }, cache: { savedAt: null, bytes: null, error: null },
  errors: [], lastRun: null, lastOkAt: null, summary: null,
};
window.__appeals = S;
const fail = (where, e) => { const msg = `${where}: ${e?.message || e}`; S.errors.push({ at: new Date().toISOString(), where, message: String(e?.message || e) }); if (S.errors.length > 50) S.errors.shift(); console.warn('[appeals]', msg); return msg; };

const rpc = A.createRpc({ url: RPC_URL, onEvent: () => syncCounts() });
function syncCounts() { const s = rpc.stats; Object.assign(S.counts, { rpcRequests: s.requests, rpcRetries: s.retries, rateLimited: s.rateLimited, rpcFailed: s.failed }); if (s.lastOkAt) S.lastOkAt = s.lastOkAt; }

let events = []; let time = new A.TimeIndex(); let lo = null; let hi = null; let done = new Set();
let names = store.get(NAMES_KEY, {}) || {};
let summary = null; let runId = 0; let busy = false; let shown = PAGE;
let filterText = ''; let filterOutcome = ''; const openRows = new Set();

// ---- DOM helpers (chain strings only go through textContent) -------------------------------------
const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const fmt = (n, d = 0) => (n == null || !Number.isFinite(n) ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (r, d = 1) => (r == null ? '–' : `${fmt(r * 100, d)}%`);
const short = (a, x = 6, y = 4) => (a ? `${a.slice(0, x)}…${a.slice(-y)}` : '–');
const gen = (wei) => (wei == null ? '–' : fmt(A.toGen(wei), 4));
function dur(sec) { if (sec == null) return '–'; const neg = sec < 0; const x = Math.abs(sec); const s = x < 90 ? `${fmt(x)} s` : x < 5400 ? `${fmt(x / 60, 1)} min` : x < 172800 ? `${fmt(x / 3600, 1)} h` : `${fmt(x / 86400, 1)} days`; return neg ? `−${s}` : s; }
function ago(ms) { if (ms == null) return '–'; const x = Math.max(0, Math.round(ms / 1000)); if (x < 90) return `${x} s ago`; if (x < 5400) return `${Math.round(x / 60)} min ago`; if (x < 172800) return `${fmt(x / 3600, 1)} h ago`; return `${fmt(x / 86400, 1)} days ago`; }
const clock = (ts) => (ts == null ? '–' : new Date(ts * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
const resultName = (r) => (r == null ? '?' : A.RESULT_NAME[r] || `result ${r}`);
const voteName = (vt) => (vt == null ? '–' : `${A.voteClass(vt)} (${vt})`);
const nameOf = (a) => names[a]?.n || '';
const txLink = (id) => h('a', { class: 'mono', href: `explorer.html#/gltx/${id}/${depKey}`, title: `GenLayer transaction ${id}`, text: short(id, 10, 6) });
const contractLink = (a) => (a ? h('a', { class: 'mono', href: `contracts.html#/contract/${a}`, title: a, text: short(a) }) : h('span', { class: 'muted', text: 'unknown' }));
const addrLink = (a) => h('a', { class: 'mono', href: `explorer.html#/address/${a}`, title: a, text: short(a) });
const valLink = (a) => h('span', {}, h('a', { href: `validator.html?addr=${a}&net=${depKey}`, title: 'Open this validator\'s profile', class: nameOf(a) ? null : 'muted', text: nameOf(a) || 'unnamed' }), ' ', addrLink(a));

// ---- names: reuse the explorer's and the consensus page's saved names, then ask each wallet -------
function primeNames() {
  try { const d = JSON.parse(store.raw(`vals:${depKey}`) || 'null'); for (const r of d?.rows || []) if (r.addr && r.name && !names[r.addr.toLowerCase()]) names[r.addr.toLowerCase()] = { n: String(r.name), t: Date.now() }; } catch { /* none */ }
  try { const c = JSON.parse(store.raw('consensus-dash-names-v1') || 'null') || {}; for (const [a, v] of Object.entries(c)) if (v?.n && !names[a]) names[a] = v; } catch { /* none */ }
}
async function loadNames(id) {
  if (!summary) return;
  const now = Date.now(); let used = 0;
  const todo = summary.validators.slice(0, 120).map((v) => v.validator).filter((a) => { const c = names[a]; return !c || now - c.t > (c.n ? 7 : 1) * 86400000; });
  for (const a of todo) {
    if (id !== runId || used >= NAME_BUDGET) break; used++;
    try { const data = encodeFunctionData({ abi: WALLET.walletAbi, functionName: 'getIdentity' }); const out = await rpc.call('eth_call', [{ to: a, data }, 'latest']); const idn = decodeFunctionResult({ abi: WALLET.walletAbi, functionName: 'getIdentity', data: out }); names[a] = { n: String(idn?.moniker || '').slice(0, 80), t: now }; } catch { names[a] = { n: '', t: now }; }
  }
  if (used) { store.set(NAMES_KEY, names); renderValidators(); renderAppeals(); }
}

// ---- cache --------------------------------------------------------------------------------------
function loadCache() {
  const c = A.unpackCache(store.get(CACHE_KEY));
  if (!c || !c.events.length) return false;
  events = c.events; time = c.time; lo = c.lo; hi = c.hi; done = c.done; S.cache.savedAt = c.savedAt; S.flags.usedCache = true;
  return true;
}
function saveCache() {
  if (lo == null) return;
  if (events.length > MAX_EVENTS) { const cut = events[events.length - MAX_EVENTS].b; events = events.filter((e) => e.b > cut); lo = Math.max(lo, cut + 1); }
  let res = store.set(CACHE_KEY, A.packCache({ lo, hi, events, time, done, savedAt: Date.now() }));
  if (res !== true) { // quota: keep the newer half and try once more
    const cut = events[Math.floor(events.length / 2)]?.b ?? hi; events = events.filter((e) => e.b >= cut); lo = Math.max(lo, cut);
    res = store.set(CACHE_KEY, A.packCache({ lo, hi, events, time, done, savedAt: Date.now() }));
  }
  S.cache.error = res === true ? null : String(res?.name || res); S.cache.savedAt = Date.now();
  S.cache.bytes = (store.raw(CACHE_KEY) || '').length;
}

// ---- loading ------------------------------------------------------------------------------------
let seen = 0; let stamped = 0;
function ingest(logs) {
  S.counts.rawLogs += logs.length; const out = [];
  for (const l of logs) { const ev = A.decodeLog(l); if (!ev) continue; seen++; if (ev.ts != null) { time.set(ev.b, ev.ts); delete ev.ts; stamped++; } out.push(ev); }
  if (seen) S.flags.logsCarryTimestamps = stamped === seen;
  A.mergeEvents(events, out);
}
async function blockTime(n) {
  const known = time.exact(n); if (known != null) return known;
  const b = await rpc.call('eth_getBlockByNumber', [A.hex(n), false]);
  const ts = b && parseInt(b.timestamp, 16); if (!Number.isFinite(ts)) throw new Error(`block ${n}: no timestamp`);
  time.set(n, ts); return ts;
}
const windowBounds = () => { const now = Math.floor(Date.now() / 1000); return { fromTs: now - A.WINDOWS[winKey].sec, toTs: now + 60 }; };
function setPhase(p, progress) { S.phase = p; S.progress = progress ?? null; renderFresh(); }

async function run(reason) {
  if (busy) return; busy = true; const id = ++runId; const t0 = Date.now(); const alive = () => id === runId;
  $('#err').hidden = true; if (!events.length) S.state = 'loading';
  let partial = null;
  try {
    setPhase('reading the chain head');
    const head = parseInt(await rpc.call('eth_blockNumber'), 16);
    if (!Number.isFinite(head)) throw new Error('eth_blockNumber: unexpected answer');
    const headTs = await blockTime(head); S.head = head; S.headTime = headTs; syncCounts();
    const { fromTs } = windowBounds();

    // 1. Forward: blocks since the saved copy.
    if (hi != null && (head < hi || head - hi > MAX_SCAN_BLOCKS)) { events = []; time = new A.TimeIndex([[head, headTs]]); lo = hi = null; done = new Set(); S.flags.usedCache = false; }
    if (hi == null) { lo = head + 1; hi = head; } else if (head > hi) {
      setPhase('reading new blocks');
      await scanRange(rpc, { from: hi + 1, to: head, filter: A.windowFilter(), onChunk: ({ to, logs }) => { ingest(logs); hi = to; } });
      hi = head; render(); saveCache();
    }
    if (!alive()) return;

    // 2. Backward until the window is covered (bounded per run).
    let loTs = lo <= head ? await blockTime(Math.max(lo, A.SCAN_FLOOR)) : headTs;
    if (loTs > fromTs && lo > A.SCAN_FLOOR) {
      setPhase('scanning for appeals', 0); let n = 0;
      const res = await A.scanBack(rpc, { to: lo - 1, fromTs, maxBlocks: MAX_SCAN_BLOCKS, blockTime, keepGoing: alive,
        onLogs: ({ from, logs }) => { ingest(logs); n++; const lt = time.estimate(from); if (lt != null) setPhase('scanning for appeals', Math.min(99, Math.max(0, Math.round((100 * (headTs - lt)) / Math.max(1, headTs - fromTs))))); if (n % 4 === 0) render(); },
        onSegment: (seg) => { lo = seg.lo; loTs = seg.loTs; render(); saveCache(); } });
      if (!alive()) return;
      if (res.loTs != null && res.lo < lo) { lo = res.lo; loTs = res.loTs; }
      if (loTs > fromTs && lo > A.SCAN_FLOOR) partial = `Scanned back to ${clock(loTs)}; the rest of the window loads on the next refresh.`;
      renderNow(); saveCache();
    }

    // 3. Context: the full consensus history of each appealed transaction, selected deployment first.
    let ctxUsed = 0;
    for (const dep of [depKey, ...Object.keys(A.DEPLOYMENTS).filter((d) => d !== depKey)]) {
      const want = A.contextWanted(events, dep, done);
      const batches = A.contextBatches(want, { ...A.CONTEXT, head });
      let k = 0;
      for (const bt of batches) {
        if (!alive() || ctxUsed >= CONTEXT_BUDGET) break;
        setPhase('reading appealed transactions', Math.round((100 * k++) / Math.max(1, batches.length)));
        try {
          await scanRange(rpc, { from: bt.from, to: bt.to, filter: A.contextFilter(dep, bt.txIds), onChunk: ({ logs }) => { ingest(logs); ctxUsed++; return ctxUsed < CONTEXT_BUDGET + 20; } });
        } catch (e) { fail('context', e); break; }
        for (const t of A.finalTxIds(events, dep)) if (bt.txIds.includes(t)) done.add(t);
        renderNow();
      }
    }
    if (!alive()) return;
    saveCache();

    // 4. Exact timestamps where logs carried none, appeal blocks first.
    let budget = TS_BUDGET; let n = 0;
    while (summary && summary.needBlocks.length && budget > 0) {
      if (!alive()) return;
      setPhase('timing appeals');
      for (const b of summary.needBlocks.slice(0, 15)) { if (budget-- <= 0) break; try { await blockTime(b); n++; } catch (e) { fail('blockTime', e); budget = 0; } }
      renderNow();
    }
    if (n) saveCache();

    S.state = 'ready'; S.lastRun = { at: new Date().toISOString(), reason, ms: Date.now() - t0, partial };
    setPhase('idle'); renderNow();
    await loadNames(id);
  } catch (e) {
    const msg = fail('run', e);
    S.state = events.length ? 'ready' : 'error'; S.lastRun = { at: new Date().toISOString(), reason, ms: Date.now() - t0, error: msg };
    const box = $('#err'); box.hidden = false;
    box.textContent = `${e?.rateLimited ? 'The public RPC is rate-limiting this browser.' : 'The RPC did not answer.'} ${events.length ? 'Showing the data already loaded.' : 'Nothing could be loaded yet.'} It retries automatically. (${msg})`;
    setPhase('error'); if (events.length) render();
  } finally { syncCounts(); busy = false; if (id === runId) renderFresh(); }
}

// ---- rendering ----------------------------------------------------------------------------------
let lastRender = 0; let renderTimer = null;
const renderNow = () => { lastRender = 0; render(); };
function render() {
  const now = Date.now();
  if (now - lastRender < 400) { clearTimeout(renderTimer); renderTimer = setTimeout(render, 420); return; }
  lastRender = now;
  if (lo == null) return;
  const { fromTs, toTs } = windowBounds();
  summary = A.aggregate(events, { dep: depKey, fromTs, toTs, time });
  S.summary = summary; S.window = { key: winKey, dep: depKey, fromTs, toTs };
  const loTs = time.estimate(lo); const hiTs = time.estimate(hi);
  S.scanned = { from: lo, to: hi, fromTs: loTs, toTs: hiTs };
  S.coverage = loTs == null ? null : loTs <= fromTs || lo <= A.SCAN_FLOOR ? 'complete' : 'partial';
  const want = A.contextWanted(events, depKey);
  Object.assign(S.counts, { events: events.length, undecoded: events.filter((e) => e.e === 'Undecoded').length, contextWanted: want.size, contextDone: [...want.keys()].filter((t) => done.has(t)).length, exactTimestamps: time.size });
  syncCounts(); if (S.state === 'init') S.state = 'cached';
  renderKpis(); renderContracts(); renderAppellants(); renderAppeals(); renderValidators(); renderFresh();
}

function renderFresh() {
  const pill = $('#pill'); const now = Date.now();
  const headAge = S.headTime ? now - S.headTime * 1000 : null; const okAge = S.lastOkAt ? now - S.lastOkAt : null;
  let cls = 'loading'; let label = 'Loading';
  if (S.phase === 'error') { cls = events.length ? 'stale' : 'error'; label = events.length ? 'Stale: RPC error' : 'Error'; }
  else if (busy && S.phase !== 'idle') { label = S.state === 'ready' ? 'Updating' : S.flags.usedCache ? 'Loading (showing saved copy)' : 'Loading'; }
  else if (S.state === 'ready') { const stale = okAge != null && okAge > 3 * REFRESH_MS; cls = stale ? 'stale' : 'live'; label = stale ? 'Stale' : 'Live'; }
  else if (S.state === 'cached') { cls = 'stale'; label = 'Saved copy'; }
  pill.className = `pill ${cls}`; $('#pillText').textContent = label;
  const d = $('#fDetail'); d.textContent = '';
  const item = (k, v) => d.append(h('span', {}, `${k} `, h('b', { text: v })), ' · ');
  if (S.head != null) item('Head block', `${fmt(S.head)} (${ago(headAge)})`);
  if (okAge != null) item('Last RPC answer', ago(okAge));
  item('RPC requests', `${fmt(rpc.stats.requests)}${rpc.stats.rateLimited ? `, ${fmt(rpc.stats.rateLimited)} rate-limited` : ''}`);
  if (S.counts.contextWanted) item('Appealed txs with full history', `${fmt(S.counts.contextDone)} of ${fmt(S.counts.contextWanted)}`);
  d.append(busy && S.phase !== 'idle' && S.phase !== 'error' ? `Now: ${S.phase}` : S.phase === 'error' ? 'Retrying on the next refresh' : `Auto-refresh every ${REFRESH_MS / 1000} s`);
  const fp = $('#fProg'); const show = busy && S.progress != null; fp.hidden = !show; if (show) { $('#prog').value = S.progress; $('#progText').textContent = `${S.progress}%`; }
  // Window covered note.
  const c = $('#covered');
  if (lo == null || hi == null || hi < lo) { c.textContent = 'Window covered: nothing scanned yet.'; return; }
  const { fromTs } = windowBounds(); const loTs = time.estimate(lo); const hiTs = time.estimate(hi);
  const complete = loTs != null && (loTs <= fromTs || lo <= A.SCAN_FLOOR);
  c.textContent = `Window covered: blocks ${fmt(lo)} to ${fmt(hi)} (${clock(loTs)} to ${clock(hiTs)}). The ${A.WINDOWS[winKey].label} window starts ${clock(fromTs)}: ${complete ? 'fully covered' : 'partly covered so far; older blocks load on the next refresh'}. Both deployments are read in the same scan.`;
}

function renderKpis() {
  const { totals: T, rates: R, timing: tm, bonds } = summary;
  const tiles = [
    ['Appeals started', fmt(T.appeals), `${fmt(T.appealedTx)} transactions · ${fmt(T.kept)} kept, ${fmt(T.overturned)} overturned, ${fmt(T.open)} open`],
    ['Appeal rate', pct(R.appealRate, 2), `${fmt(T.appealedTx)} appealed of ${fmt(T.acceptedTx)} accepted transactions`],
    ['Overturn rate', pct(R.overturnRate), `${fmt(T.overturned)} of ${fmt(T.closed)} closed appeals changed the result · ${fmt(T.reproposed)} re-proposed`],
    ['Added finality time', tm.added.n ? [dur(tm.added.p50), h('small', { text: ` median · ${dur(tm.added.p90)} 90th` })] : '–', tm.baseline.n ? `vs ${dur(tm.baseline.p50)} median for ${fmt(tm.baseline.n)} unappealed transactions` : 'waiting for unappealed finalized transactions'],
    ['Appealed: submission to final', tm.appealedToFinal.n ? [dur(tm.appealedToFinal.p50), h('small', { text: ` median · ${dur(tm.appealedToFinal.p90)} 90th` })] : '–', `${fmt(tm.appealedToFinal.n)} finalized and timed · appeal to final ${dur(tm.appealToFinal.p50)} median${T.submissionsMissing ? ` · ${fmt(T.submissionsMissing)} submission not in range` : ''}`],
    ['Median bond', bonds.median != null ? [gen(bonds.median), h('small', { text: ' GEN' })] : '–', `${gen(bonds.total)} GEN posted in ${fmt(bonds.n)} appeals · ${fmt(T.bondsReturned)} returned`],
    ['Validator vote changes', pct(R.voteChangeRate), `${fmt(T.voteChanges)} of ${fmt(T.votesCompared)} validators who voted before and after an appeal changed their vote`],
  ];
  $('#kpis').replaceChildren(...tiles.map(([k, v, sub]) => h('div', { class: 'kpi' }, h('div', { class: 'k', text: k }), h('div', { class: 'v' }, v), h('div', { class: 's', text: sub }))));
}

const empty = (tb, cols, text) => tb.replaceChildren(h('tr', {}, h('td', { colspan: cols, class: 'muted', text })));
const td = (v, num) => h('td', { class: num ? 'num' : null }, v);
function renderContracts() {
  const tb = $('#crows'); const rows = summary.topContracts.slice(0, 15);
  if (!rows.length) return empty(tb, 7, 'No appeals in this window yet.');
  tb.replaceChildren(...rows.map((c) => h('tr', {}, td(contractLink(c.contract)), td(fmt(c.appeals), 1), td(fmt(c.appealedTx), 1), td(c.appealRate == null ? '–' : `${pct(c.appealRate)} of ${fmt(c.acceptedTx)}`, 1), td(fmt(c.overturned), 1), td(fmt(c.kept), 1), td(fmt(c.open), 1))));
}
function renderAppellants() {
  const tb = $('#prows'); const rows = summary.topAppellants.slice(0, 15);
  if (!rows.length) return empty(tb, 7, 'No appeals in this window yet.');
  tb.replaceChildren(...rows.map((p) => h('tr', {}, td(addrLink(p.appellant)), td(fmt(p.appeals), 1), td(gen(p.bondTotal), 1), td(fmt(p.overturned), 1), td(fmt(p.kept), 1), td(fmt(p.open), 1), td(fmt(p.returned), 1))));
}

const OUT = { overturned: ['↺', 'Overturned'], kept: ['✓', 'Kept'], open: ['…', 'Open'] };
function filtered() {
  const q = filterText.trim().toLowerCase();
  return summary.appeals.filter((a) => (!filterOutcome || a.outcome === filterOutcome) && (!q || a.tx.includes(q) || (a.contract || '').includes(q) || (a.appellant || '').includes(q)));
}
function detailRow(a) {
  const panel = h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Appeal panel validator' }), h('th', { text: 'Vote' }))),
    h('tbody', {}, a.panel.length ? a.panel.map((p) => h('tr', {}, h('td', {}, valLink(p.validator)), h('td', { text: voteName(p.vote) }))) : h('tr', {}, h('td', { colspan: 2, class: 'muted', text: `No panel votes revealed yet (${a.panelSize} seated).` }))));
  const ch = h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Validator' }), h('th', { text: 'Vote before the appeal' }), h('th', { text: 'Next vote' }), h('th', { text: 'In round' }), h('th', { text: 'Changed' }))),
    h('tbody', {}, a.voteChanges.length ? a.voteChanges.map((c) => h('tr', {}, h('td', {}, valLink(c.validator)), h('td', { text: voteName(c.before) }), h('td', { text: voteName(c.after) }), h('td', { text: c.round }), h('td', {}, c.changed ? h('span', { class: 'chg', text: 'yes' }) : 'no')))
      : h('tr', {}, h('td', { colspan: 5, class: 'muted', text: 'No validator from the round before the appeal has voted again yet.' }))));
  const facts = h('p', { class: 'small muted', style: 'margin:0 0 8px' },
    `Appeal #${a.index} on this transaction, block ${fmt(a.b)}. Panel: ${a.panelSize} seated; ${a.tally.agree} agree, ${a.tally.disagree} disagree, ${a.tally.timeout} timeout${a.tally.other ? `, ${a.tally.other} other` : ''}. `,
    `Result before: ${resultName(a.before)}; appeal panel: ${resultName(a.after)}. ${a.reproposed ? 'A new proposal round followed. ' : ''}`,
    a.bondReturned != null ? `Bond returned: ${gen(a.bondReturned)} GEN. ` : '', a.profitUnpaid != null ? `Profit not paid out: ${gen(a.profitUnpaid)} GEN. ` : '',
    a.submissionSeen ? '' : 'The submission is outside the fetched range, so time to final is not shown.');
  return h('tr', { class: 'detail' }, h('td', { colspan: 13 }, facts, h('div', { class: 'two' }, h('div', { class: 'scroll' }, panel), h('div', { class: 'scroll' }, ch))));
}
function renderAppeals() {
  if (!summary) return;
  const list = filtered(); const tb = $('#arows');
  $('#acount').textContent = `${fmt(list.length)} of ${fmt(summary.appeals.length)} appeals`;
  $('#asub').textContent = `One row per appeal started in the last ${A.WINDOWS[winKey].label} on ${A.DEPLOYMENTS[depKey].name}, newest first. Open a row for the panel's votes and each validator's vote before and after.`;
  if (!list.length) { empty(tb, 13, summary.appeals.length ? 'No appeals match the filter.' : 'No appeals found in the covered blocks yet.'); $('#more').hidden = true; return; }
  const rows = [];
  for (const a of list.slice(0, shown)) {
    const key = `${a.tx}:${a.b}`; const isOpen = openRows.has(key); const [g, label] = OUT[a.outcome];
    rows.push(h('tr', {},
      td(h('span', { title: `block ${a.b}`, text: clock(a.ts) })), td(txLink(a.tx)), td(contractLink(a.contract)), td(addrLink(a.appellant)), td(gen(a.bond), 1),
      td(`${a.roundsBefore} / ${a.roundsAfter}`, 1), td(`${resultName(a.before)} → ${resultName(a.after)}`),
      td(h('span', { class: `badge ${a.outcome}` }, h('span', { class: 'g', 'aria-hidden': 'true', text: g }), label)),
      td(a.status), td(dur(a.timeToFinal), 1), td(dur(a.appealToFinal), 1), td(a.voteChanges.length ? `${a.changed} / ${a.voteChanges.length}` : '–', 1),
      td(h('button', { type: 'button', 'aria-expanded': String(isOpen), onclick: () => { if (isOpen) openRows.delete(key); else openRows.add(key); renderAppeals(); }, text: isOpen ? 'Hide' : 'Votes' }))));
    if (isOpen) rows.push(detailRow(a));
  }
  tb.replaceChildren(...rows);
  const more = $('#more'); more.hidden = list.length <= shown; more.textContent = `Show more (${fmt(list.length - shown)} left)`;
}
function renderValidators() {
  if (!summary) return;
  const tb = $('#vrows'); const rows = summary.validators.slice(0, 100);
  if (!rows.length) return empty(tb, 9, 'No appeal votes in this window yet.');
  tb.replaceChildren(...rows.map((v) => h('tr', {}, td(valLink(v.validator)), td(fmt(v.compared), 1), td(v.changed ? h('span', { class: 'chg', text: fmt(v.changed) }) : '0', 1), td(fmt(v.changedToAgree), 1), td(fmt(v.changedToDisagree), 1), td(fmt(v.changedToTimeout), 1),
    td(fmt(v.panelSeats), 1), td(fmt(v.panelVotes), 1), td(`${fmt(v.panelAgree)} / ${fmt(v.panelDisagree)} / ${fmt(v.panelTimeout)}`, 1))));
}
function download(name, rows) {
  const csv = rows.map((r) => r.map((c) => { const x = String(c ?? ''); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : /^[=+\-@]/.test(x) ? `'${x}` : x; }).join(',')).join('\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: name }); document.body.append(a); a.click(); a.remove();
}

// ---- controls -----------------------------------------------------------------------------------
const savePrefs = () => store.set(PREF_KEY, { dep: depKey, win: winKey });
function drawControls() {
  $('#dep').replaceChildren(...Object.values(A.DEPLOYMENTS).map((d) => h('button', { type: 'button', 'aria-pressed': String(d.key === depKey), text: d.name,
    onclick: () => { if (d.key === depKey) return; depKey = d.key; savePrefs(); primeNames(); drawControls(); shown = PAGE; openRows.clear(); renderNow(); } })));
  $('#win').replaceChildren(...Object.entries(A.WINDOWS).map(([k, w]) => h('button', { type: 'button', 'aria-pressed': String(k === winKey), title: `Last ${w.label}`, text: k,
    onclick: () => { if (k === winKey) return; winKey = k; savePrefs(); drawControls(); shown = PAGE; renderNow(); runId++; const wait = () => (busy ? setTimeout(wait, 150) : run('window')); wait(); } })));
}
$('#refresh').addEventListener('click', () => run('manual'));
$('#theme').addEventListener('click', () => { const root = document.documentElement; const light = root.classList.contains('light') || (!root.classList.contains('dark') && matchMedia('(prefers-color-scheme: light)').matches); root.classList.toggle('light', !light); root.classList.toggle('dark', light); try { localStorage.setItem('theme', light ? 'dark' : 'light'); } catch { /* ignore */ } });
try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.classList.add(t); } catch { /* ignore */ }
$('#aq').addEventListener('input', (e) => { filterText = e.target.value; shown = PAGE; renderAppeals(); });
$('#aout').addEventListener('change', (e) => { filterOutcome = e.target.value; shown = PAGE; renderAppeals(); });
$('#more').addEventListener('click', () => { shown += PAGE; renderAppeals(); });
$('#csv').addEventListener('click', () => { if (summary) download(`${depKey}-appeals-${winKey}.csv`, A.csvRows(filtered())); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.lastOkAt && Date.now() - S.lastOkAt > REFRESH_MS) run('visible'); });

S.refresh = () => run('manual');
S.clearCache = () => { try { localStorage.removeItem(CACHE_KEY); localStorage.removeItem(NAMES_KEY); } catch { /* ignore */ } location.reload(); };
S.core = A;
S.events = () => events;

// ---- start --------------------------------------------------------------------------------------
$('#rpcName').textContent = (() => { try { return new URL(RPC_URL).host; } catch { return RPC_URL; } })();
drawControls(); primeNames();
if (loadCache()) { S.state = 'cached'; render(); }
renderFresh();
run('start');
setInterval(() => { if (!document.hidden) run('timer'); else renderFresh(); }, REFRESH_MS);
setInterval(() => { if (!busy) renderFresh(); }, 10000);
