// Dissent Explorer: browser entry. All chain logic lives in ./dissent/core.mjs (unit-tested in node), which reuses the
// Appeals Explorer and Transaction Autopsy cores; this file loads data progressively and draws the page.
// Same loading pattern as appeals.js.
import { encodeFunctionData, decodeFunctionResult } from 'viem';
import WALLET from '../abis.json';
import * as D from './dissent/core.mjs';
import { scanRange } from './chooser/core.mjs';

const qs = new URLSearchParams(location.search);
const RPC_URL = qs.get('rpc') || D.DEFAULT_RPC;
const STUDIO_URL = qs.get('studio') || D.STUDIO_RPC;
const CACHE_KEY = 'dissent-explorer-cache-v1';
const STUDIO_KEY = 'dissent-explorer-studio-v1';
const NAMES_KEY = 'appeals-explorer-names-v1'; // shared with the Appeals Explorer: same moniker reads
const PREF_KEY = 'dissent-explorer-prefs';
const REFRESH_MS = 120000;
const MAX_EVENTS = 150000;
const MAX_SCAN_BLOCKS = 200000;
const CONTEXT_BUDGET = 120;
const TS_BUDGET = 200;
const NAME_BUDGET = 40;
const PAGE = 100;

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return e; } },
  raw(k) { try { return localStorage.getItem(k); } catch { return null; } },
};
const prefs = store.get(PREF_KEY, {}) || {};
let net = D.NETS[qs.get('net')] ? qs.get('net') : D.NETS[prefs.net] ? prefs.net : 'bradbury';
let winKey = D.WINDOWS[qs.get('window')] ? qs.get('window') : D.WINDOWS[prefs.win] ? prefs.win : '24h';

const S = {
  version: D.VERSION, rpc: RPC_URL, studio: STUDIO_URL, state: 'init', phase: 'starting', progress: null, head: null, headTime: null,
  scanned: { from: null, to: null }, counts: { rawLogs: 0, events: 0, contextWanted: 0, contextDone: 0, studioTxs: 0 }, errors: [], summary: null, lastOkAt: null,
};
window.__dissent = S;
const fail = (where, e) => { const m = `${where}: ${e?.message || e}`; S.errors.push({ at: new Date().toISOString(), where, message: String(e?.message || e) }); if (S.errors.length > 50) S.errors.shift(); console.warn('[dissent]', m); return m; };

const rpc = D.createRpc({ url: RPC_URL });
const srpc = D.createRpc({ url: STUDIO_URL, pace: 1000, timeoutMs: 180000 });

// ---- chain state (both deployments come from one scan) ----
let events = []; let time = new D.TimeIndex(); let lo = null; let hi = null; let done = new Set();
let names = store.get(NAMES_KEY, {}) || {};
// ---- studionet state: per address { at, count, votes } ----
let studio = store.get(STUDIO_KEY, {}) || {};
let selected = new Set(Array.isArray(prefs.seeds) ? prefs.seeds : D.STUDIO_SEEDS.map((s) => s.address));
const extra = Array.isArray(prefs.extra) ? prefs.extra.filter(D.isAddress).map((a) => a.toLowerCase()) : [];

let summary = null; let busy = false; let runId = 0; let shown = PAGE;
const F = { q: '', contract: '', validator: '', model: '', type: '', effect: '', from: '', to: '' };

// ---- DOM helpers (chain strings only go through textContent) ----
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
const clock = (ts) => (ts == null ? '–' : new Date(ts * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
function ago(ms) { if (ms == null) return '–'; const x = Math.max(0, Math.round(ms / 1000)); if (x < 90) return `${x} s ago`; if (x < 5400) return `${Math.round(x / 60)} min ago`; return `${fmt(x / 3600, 1)} h ago`; }
const isStudio = () => net === 'studionet';
const STUDIO_EXPLORER = 'https://explorer-studio.genlayer.com';
const txLinks = (v) => h('span', {},
  h('a', { class: 'mono', href: isStudio() ? `${STUDIO_EXPLORER}/tx/${v.tx}` : `explorer.html#/gltx/${v.tx}/${v.net}`, title: `Transaction ${v.tx}`, rel: isStudio() ? 'noopener' : null, text: short(v.tx, 10, 6) }), ' ',
  h('a', { class: 'small', href: `autopsy.html?tx=${v.tx}&net=${v.net}`, title: 'Open the round-by-round autopsy of this transaction', text: 'autopsy' }));
const contractLink = (a) => (a ? h('a', { class: 'mono', href: isStudio() ? `${STUDIO_EXPLORER}/address/${a}` : `contracts.html#/contract/${a}`, title: a, rel: isStudio() ? 'noopener' : null, text: short(a) }) : h('span', { class: 'muted', text: 'unknown' }));
const nameOf = (a) => names[a]?.n || '';
const valLink = (a) => (isStudio()
  ? h('a', { class: 'mono', href: `${STUDIO_EXPLORER}/address/${a}`, rel: 'noopener', title: a, text: short(a) })
  : h('span', {}, h('a', { href: `validator.html?addr=${a}&net=${net}`, title: 'Open this validator\'s profile', class: nameOf(a) ? null : 'muted', text: nameOf(a) || 'unnamed' }), ' ', h('span', { class: 'mono small muted', title: a, text: short(a) })));
const srcLink = (id) => h('a', { class: 'srclink', href: `#src-${id}`, title: 'The request this number comes from', text: 'source' });

// ---- names (chain only): saved names from the other pages, then getIdentity() on each wallet ----
function primeNames() {
  for (const dep of ['bradbury', 'clarke']) { try { const d = JSON.parse(store.raw(`vals:${dep}`) || 'null'); for (const r of d?.rows || []) if (r.addr && r.name && !names[r.addr.toLowerCase()]) names[r.addr.toLowerCase()] = { n: String(r.name), t: Date.now() }; } catch { /* none */ } }
  try { const c = JSON.parse(store.raw('consensus-dash-names-v1') || 'null') || {}; for (const [a, v] of Object.entries(c)) if (v?.n && !names[a]) names[a] = v; } catch { /* none */ }
}
async function loadNames(id) {
  if (!summary || isStudio()) return;
  const now = Date.now(); let used = 0;
  const todo = summary.validators.filter((v) => v.dissent > 0).slice(0, 100).map((v) => v.validator).filter((a) => { const c = names[a]; return !c || now - c.t > (c.n ? 7 : 1) * 86400000; });
  for (const a of todo) {
    if (id !== runId || used >= NAME_BUDGET) break; used++;
    try { const data = encodeFunctionData({ abi: WALLET.walletAbi, functionName: 'getIdentity' }); const out = await rpc.call('eth_call', [{ to: a, data }, 'latest']); const idn = decodeFunctionResult({ abi: WALLET.walletAbi, functionName: 'getIdentity', data: out }); names[a] = { n: String(idn?.moniker || '').slice(0, 80), t: now }; } catch { names[a] = { n: '', t: now }; }
  }
  if (used) { store.set(NAMES_KEY, names); render(); }
}

// ---- chain cache (the Appeals Explorer's packer) ----
function loadCache() {
  const c = D.unpackCache(store.get(CACHE_KEY)); if (!c || !c.events.length) return false;
  events = c.events; time = c.time; lo = c.lo; hi = c.hi; done = c.done; return true;
}
function saveCache() {
  if (lo == null) return;
  if (events.length > MAX_EVENTS) { const cut = events[events.length - MAX_EVENTS].b; events = events.filter((e) => e.b > cut); lo = Math.max(lo, cut + 1); }
  let res = store.set(CACHE_KEY, D.packCache({ lo, hi, events, time, done, savedAt: Date.now() }));
  if (res !== true) { const cut = events[Math.floor(events.length / 2)]?.b ?? hi; events = events.filter((e) => e.b >= cut); lo = Math.max(lo, cut); res = store.set(CACHE_KEY, D.packCache({ lo, hi, events, time, done, savedAt: Date.now() })); }
}
function ingest(logs) {
  S.counts.rawLogs += logs.length; const out = [];
  for (const l of logs) { const ev = D.decodeLog(l); if (!ev) continue; if (ev.ts != null) { time.set(ev.b, ev.ts); delete ev.ts; } out.push(ev); }
  D.mergeEvents(events, out);
}
async function blockTime(n) {
  const k = time.exact(n); if (k != null) return k;
  const b = await rpc.call('eth_getBlockByNumber', [D.hex(n), false]); const ts = b && parseInt(b.timestamp, 16);
  if (!Number.isFinite(ts)) throw new Error(`block ${n}: no timestamp`); time.set(n, ts); return ts;
}
const windowFrom = () => Math.floor(Date.now() / 1000) - D.WINDOWS[winKey].sec;
function setPhase(p, progress) { S.phase = p; S.progress = progress ?? null; renderFresh(); }

async function runChain(id) {
  const alive = () => id === runId;
  setPhase('reading the chain head');
  const head = parseInt(await rpc.call('eth_blockNumber'), 16);
  if (!Number.isFinite(head)) throw new Error('eth_blockNumber: unexpected answer');
  const headTs = await blockTime(head); S.head = head; S.headTime = headTs; S.lastOkAt = Date.now();
  const fromTs = windowFrom();
  if (hi != null && (head < hi || head - hi > MAX_SCAN_BLOCKS)) { events = []; time = new D.TimeIndex([[head, headTs]]); lo = hi = null; done = new Set(); }
  if (hi == null) { lo = head + 1; hi = head; } else if (head > hi) {
    setPhase('reading new blocks');
    await scanRange(rpc, { from: hi + 1, to: head, filter: D.windowFilter(), onChunk: ({ to, logs }) => { ingest(logs); hi = to; } });
    hi = head; render(); saveCache();
  }
  if (!alive()) return;
  let loTs = lo <= head ? await blockTime(Math.max(lo, D.SCAN_FLOOR)) : headTs;
  if (loTs > fromTs && lo > D.SCAN_FLOOR) {
    setPhase('scanning votes', 0); let n = 0;
    const res = await D.scanBack(rpc, { to: lo - 1, fromTs, maxBlocks: MAX_SCAN_BLOCKS, blockTime, keepGoing: alive, filter: D.windowFilter(),
      onLogs: ({ from, logs }) => { ingest(logs); n++; const lt = time.estimate(from); if (lt != null) setPhase('scanning votes', Math.min(99, Math.max(0, Math.round((100 * (headTs - lt)) / Math.max(1, headTs - fromTs))))); if (n % 4 === 0) render(); },
      onSegment: (seg) => { lo = seg.lo; loTs = seg.loTs; render(); saveCache(); } });
    if (!alive()) return;
    if (res.loTs != null && res.lo < lo) { lo = res.lo; loTs = res.loTs; }
    render(); saveCache();
  }
  // Context: the whole history of each transaction with a dissenting vote (selected deployment first).
  let used = 0;
  for (const dep of [net, ...['bradbury', 'clarke'].filter((d) => d !== net)]) {
    if (!D.NETS[dep] || D.NETS[dep].kind !== 'chain') continue;
    const want = D.dissentContextWanted(events, dep, { lo, hi }, done);
    const batches = D.contextBatches(want, { ...D.CONTEXT, head }); let k = 0;
    for (const bt of batches) {
      if (!alive() || used >= CONTEXT_BUDGET) break;
      setPhase('reading transactions with dissent', Math.round((100 * k++) / Math.max(1, batches.length)));
      try { await scanRange(rpc, { from: bt.from, to: bt.to, filter: D.contextFilter(dep, bt.txIds), onChunk: ({ logs }) => { ingest(logs); used++; return used < CONTEXT_BUDGET + 20; } }); } catch (e) { fail('context', e); break; }
      for (const t of D.finalTxIds(events, dep)) if (bt.txIds.includes(t)) done.add(t);
      render();
    }
  }
  if (!alive()) return;
  saveCache();
  // Exact timestamps for reveal blocks that arrived without one (newest first).
  const need = [...new Set(events.filter((e) => e.e === 'Revealed' && e.b >= lo && !time.has(e.b)).map((e) => e.b))].sort((x, y) => y - x).slice(0, TS_BUDGET);
  for (const b of need) { if (!alive()) return; try { await blockTime(b); } catch (e) { fail('blockTime', e); break; } }
  if (need.length) saveCache();
}

async function readStudioAddress(a) {
  const list = await D.fetchStudioAddress(srpc, a);
  const votes = list.flatMap((t) => D.studioVotes(D.trimStudioTx(t)));
  studio[a] = { at: Date.now(), count: list.length, votes };
  S.lastOkAt = Date.now();
  const res = store.set(STUDIO_KEY, studio); if (res !== true) fail('cache', res);
}
async function runStudio(id, force = false) {
  const list = [...selected];
  let k = 0;
  for (const a of list) {
    if (id !== runId) return;
    if (!force && studio[a] && Date.now() - studio[a].at < 15 * 60000) { k++; continue; }
    setPhase(`reading studionet ${short(a)} (${k + 1} of ${list.length})`, Math.round((100 * k) / list.length));
    try { await readStudioAddress(a); } catch (e) { fail(`studionet ${a}`, e); }
    k++; render();
  }
}

async function run(reason, force = false) {
  if (busy) return; busy = true; const id = ++runId; $('#err').hidden = true; if (S.state !== 'ready') S.state = 'loading';
  try {
    if (isStudio()) await runStudio(id, force || reason === 'manual'); else await runChain(id);
    S.state = 'ready'; setPhase('idle'); render();
    await loadNames(id);
  } catch (e) {
    const msg = fail('run', e); S.state = 'error';
    const box = $('#err'); box.hidden = false;
    box.textContent = `${e?.rateLimited ? 'The public RPC is rate-limiting this browser.' : 'The RPC did not answer.'} Showing whatever was already loaded; it retries on the next refresh. (${msg})`;
    setPhase('error'); render();
  } finally { busy = false; renderFresh(); }
}

// ---- data for the current view ----
function currentVotes() {
  if (isStudio()) return Object.entries(studio).filter(([a]) => selected.has(a)).flatMap(([, x]) => x.votes || []);
  if (lo == null) return [];
  const fromTs = windowFrom();
  return D.chainVotes(events, { dep: net, lo, hi, time: (b) => time.estimate(b) }).votes.filter((v) => v.ts != null && v.ts >= fromTs);
}
const dayStart = (s) => (s ? Math.floor(new Date(`${s}T00:00:00`).getTime() / 1000) : null);
const filters = () => ({ q: F.q, contract: F.contract || null, validator: F.validator || null, model: F.model || null, type: F.type || null, effect: F.effect || null, from: dayStart(F.from), to: F.to ? dayStart(F.to) + 86400 : null });

// ---- rendering ----
let lastRender = 0; let timer = null;
function render() {
  const now = Date.now(); if (now - lastRender < 350) { clearTimeout(timer); timer = setTimeout(render, 380); return; } lastRender = now;
  const votes = currentVotes();
  summary = D.aggregate(votes, filters());
  const all = D.aggregate(votes, {}); // option lists come from the unfiltered view
  S.summary = summary; S.scanned = { from: lo, to: hi }; S.counts.events = events.length; S.counts.studioTxs = Object.values(studio).reduce((s, x) => s + (x.count || 0), 0);
  if (S.state === 'init' && votes.length) S.state = 'cached';
  fillSelect('#fContract', all.topContracts.map((c) => [c.contract || '', `${c.contract ? short(c.contract) : 'unknown'} (${c.dissent})`]), F.contract);
  fillSelect('#fValidator', all.validators.filter((v) => v.dissent > 0).map((v) => [v.validator, `${nameOf(v.validator) || short(v.validator)} (${v.dissent})`]), F.validator);
  fillSelect('#fModel', all.models.map((m) => [m.model, `${m.model} (${m.dissent})`]), F.model);
  $('#fModel').disabled = !isStudio();
  renderKpis(); renderRows(); renderContracts(); renderValidators(); renderStudioTables(); renderSources(); renderFresh();
}
function fillSelect(sel, opts, cur) {
  const el = $(sel); const keep = cur && !opts.some(([v]) => v === cur) ? [[cur, `${short(cur)} (0)`]] : [];
  el.replaceChildren(h('option', { value: '', text: 'All' }), ...[...keep, ...opts].map(([v, t]) => h('option', { value: v, text: t, selected: v === cur ? true : null })));
}
function renderFresh() {
  const pill = $('#pill'); let cls = 'loading'; let label = 'Loading';
  if (S.phase === 'error') { cls = 'stale'; label = 'RPC error'; } else if (busy && S.phase !== 'idle') label = S.state === 'ready' ? 'Updating' : 'Loading';
  else if (S.state === 'ready') { cls = 'live'; label = 'Live'; } else if (S.state === 'cached') { cls = 'stale'; label = 'Saved copy'; }
  pill.className = `pill ${cls}`; $('#pillText').textContent = label;
  const d = $('#fDetail'); d.textContent = '';
  const item = (k, v) => d.append(h('span', {}, `${k} `, h('b', { text: v })), ' · ');
  if (!isStudio() && S.head != null) item('Head block', fmt(S.head));
  if (S.lastOkAt) item('Last answer', ago(Date.now() - S.lastOkAt));
  item('Requests', fmt((isStudio() ? srpc : rpc).stats.requests));
  d.append(busy && S.phase !== 'idle' ? `Now: ${S.phase}` : `Auto-refresh every ${REFRESH_MS / 1000} s`);
  const fp = $('#fProg'); const show = busy && S.progress != null; fp.hidden = !show; if (show) { $('#prog').value = S.progress; $('#progText').textContent = `${S.progress}%`; }
  const c = $('#covered');
  if (isStudio()) { const loaded = Object.entries(studio).filter(([a]) => selected.has(a)); c.textContent = loaded.length ? `Studionet: ${loaded.length} address${loaded.length === 1 ? '' : 'es'} read, ${fmt(loaded.reduce((s, [, x]) => s + x.count, 0))} transactions, oldest read ${ago(Date.now() - Math.min(...loaded.map(([, x]) => x.at)))}.` : 'Studionet: nothing read yet.'; return; }
  if (lo == null || hi < lo) { c.textContent = 'Nothing scanned yet.'; return; }
  const loTs = time.estimate(lo); const fromTs = windowFrom();
  c.textContent = `Blocks ${fmt(lo)} to ${fmt(hi)} (${clock(loTs)} to ${clock(time.estimate(hi))}). The ${D.WINDOWS[winKey].label} window starts ${clock(fromTs)}: ${loTs != null && (loTs <= fromTs || lo <= D.SCAN_FLOOR) ? 'fully covered' : 'partly covered so far; older blocks load on the next refresh'}.`;
}
function kpi(k, v, sub, src) { return h('div', { class: 'kpi' }, h('div', { class: 'k' }, k, srcLink(src)), h('div', { class: 'v' }, v), h('div', { class: 's', text: sub })); }
function renderKpis() {
  const t = summary.totals; const e = summary.byEffect; const src = isStudio() ? 'studio' : 'chain';
  const tiles = [
    kpi('Dissenting votes', fmt(t.dissent), `${fmt(t.disagree)} disagree, ${fmt(t.timeout)} timeout · ${pct(summary.rates.dissent)} of ${fmt(t.votes)} votes`, src),
    kpi('Changed the outcome', fmt(t.changed), `${pct(summary.rates.changed)} of closed · ${fmt(e.rejected)} rejected a leader result, ${fmt(e.overturned)} overturned on appeal, ${fmt(e.vindicated)} sided with by a later appeal`, src),
    kpi('Did not change it', fmt(t.unchanged), `${fmt(e.minority)} outvoted, ${fmt(e.upheld)} appeal majority with no change · ${fmt(t.open)} rounds still open`, src),
    kpi('Transactions with dissent', fmt(t.dissentTxs), `of ${fmt(t.txs)} transactions with votes · ${fmt(t.contracts)} contracts`, src),
    kpi('Validators who dissented', fmt(t.validators), `of ${fmt(t.allValidators)} that voted in this slice`, src),
  ];
  if (isStudio()) tiles.push(kpi('nondet_disagree present', `${fmt(summary.nondet.carried)} / ${fmt(summary.nondet.disagree)}`, 'disagree votes that carry Studio\'s nondet_disagree field (meaning unverified)', src));
  $('#kpis').replaceChildren(...tiles);
}
const empty = (tb, cols, text) => tb.replaceChildren(h('tr', {}, h('td', { colspan: cols, class: 'muted', text })));
const td = (v, num) => h('td', { class: num ? 'num' : null }, v);
const EFFECT_GLYPH = { rejected: '↺', overturned: '⇄', vindicated: '✓', minority: '·', upheld: '=', open: '…' };
function effectCell(v) {
  const ef = D.EFFECTS[v.effect] || D.EFFECTS.open; const cls = v.changed === true ? 'changed' : v.changed === false ? 'unchanged' : '';
  const next = v.effect === 'rejected' && v.next ? ` (${v.next === 'not seen' ? 'next step not seen yet' : v.next === 'rotated' ? 'leader rotated' : v.next})` : '';
  return h('span', { class: `badge ${cls}` }, h('span', { class: 'g', 'aria-hidden': 'true', text: EFFECT_GLYPH[v.effect] || '?' }), ef.label + next);
}
function roundCell(v) {
  const res = typeof v.result === 'number' ? D.RESULT_NAME[v.result] || `result ${v.result}` : v.result || 'not closed';
  return h('span', { title: v.b != null ? `revealed in block ${v.b}` : '' }, `${v.round + 1} · ${v.kind === 'appeal' ? 'appeal' : v.kind === 'unknown' ? 'round' : 'proposal'}`, h('div', { class: 'small muted', text: res }));
}
function modelCell(v) {
  if (!isStudio()) return h('span', { class: 'muted small', text: 'not in chain events' });
  const billed = (v.billed || []).filter((b) => b !== v.model);
  return h('span', {}, v.model || '–', billed.length ? h('div', { class: 'small muted', text: `billed: ${billed.join(', ')}` }) : null, v.role === 'leader-check' ? h('div', { class: 'small muted', text: "leader's own check" }) : null);
}
function renderRows() {
  const tb = $('#drows'); const rows = summary.rows;
  $('#dcount').textContent = `${fmt(rows.length)} of ${fmt(summary.totals.dissent)} dissenting votes`;
  $('#dsub').textContent = isStudio() ? 'One row per disagree or timeout vote on the studionet addresses read, newest first. Every row links to the transaction in the Studio explorer and to its autopsy.' : `One row per disagree or timeout vote revealed on ${D.NETS[net].name} in the last ${D.WINDOWS[winKey].label}, newest first. Every row links to the transaction and to its autopsy.`;
  if (!rows.length) { empty(tb, 9, summary.totals.dissent ? 'No dissenting votes match the filters.' : 'No dissenting votes in what has been read so far.'); $('#more').hidden = true; return; }
  tb.replaceChildren(...rows.slice(0, shown).map((v) => h('tr', {},
    td(h('span', { title: v.ts != null ? new Date(v.ts * 1000).toISOString() : '', text: clock(v.ts) })), td(txLinks(v)), td(contractLink(v.contract)), td(roundCell(v)), td(valLink(v.validator)),
    td(h('span', { class: `vote-${v.cls}`, text: `${v.cls}${typeof v.vt === 'number' ? ` (${v.vt})` : ''}` })), td(effectCell(v)), td(modelCell(v)), td(v.nondet ?? '–', 1))));
  const more = $('#more'); more.hidden = rows.length <= shown; more.textContent = `Show more (${fmt(rows.length - shown)} left)`;
}
const setFilter = (k, v) => { F[k] = v; shown = PAGE; const el = { contract: '#fContract', validator: '#fValidator' }[k]; render(); if (el) $(el).value = v; document.getElementById('drows').closest('section').scrollIntoView({ behavior: 'smooth' }); };
const countBtn = (n, k, v) => h('button', { type: 'button', class: 'linkbtn', title: 'List these votes', onclick: () => setFilter(k, v || '') }, fmt(n));
function renderContracts() {
  const tb = $('#crows'); const rows = summary.topContracts.slice(0, 25);
  $('#csub').textContent = isStudio() ? 'Dissent rate = dissenting votes ÷ all votes on transactions to or from that address in the slice. Click a count to list those votes.' : 'Dissent rate = dissenting votes ÷ all votes on transactions to that contract whose submission is inside the scanned blocks (the Votes column). Click a count to list those votes.';
  if (!rows.length) return empty(tb, 7, 'No dissent in this slice.');
  tb.replaceChildren(...rows.map((c) => h('tr', {}, td(contractLink(c.contract)), td(c.contract ? countBtn(c.dissent, 'contract', c.contract) : fmt(c.dissent), 1), td(`${fmt(c.disagree)} / ${fmt(c.timeout)}`, 1), td(fmt(isStudio() ? c.votes : c.rateVotes), 1), td(pct(c.rate), 1), td(fmt(c.changed), 1), td(fmt(c.dissentTxs), 1))));
}
function renderValidators() {
  const tb = $('#vrows'); const rows = summary.validators.filter((v) => v.dissent > 0).slice(0, 60);
  if (!rows.length) return empty(tb, 7, 'No dissent in this slice.');
  tb.replaceChildren(...rows.map((v) => h('tr', {}, td(valLink(v.validator)), td(countBtn(v.dissent, 'validator', v.validator), 1), td(`${fmt(v.disagree)} / ${fmt(v.timeout)}`, 1), td(fmt(v.votes), 1), td(pct(v.rate), 1), td(`${fmt(v.changed)} / ${fmt(v.unchanged)} / ${fmt(v.open)}`, 1), td(isStudio() ? v.models.join(', ') || '–' : h('span', { class: 'muted small', text: 'not in chain events' })))));
}
function renderStudioTables() {
  $('#studioOnly').hidden = !isStudio(); if (!isStudio()) return;
  const m = summary.models.filter((x) => x.dissent > 0);
  if (!m.length) empty($('#mrows'), 4, 'No dissent in this slice.'); else $('#mrows').replaceChildren(...m.map((x) => h('tr', {}, td(x.model), td(h('button', { type: 'button', class: 'linkbtn', onclick: () => { F.model = x.model; $('#fModel').value = x.model; shown = PAGE; render(); } }, fmt(x.dissent)), 1), td(fmt(x.votes), 1), td(pct(x.rate), 1))));
  const n = Object.entries(summary.nondet.byBlock);
  if (!n.length) empty($('#nrows'), 2, 'No disagree votes in this slice.'); else $('#nrows').replaceChildren(...n.map(([k, c]) => h('tr', {}, td(k === 'none' ? 'not present' : `block ${k}`), td(fmt(c), 1))));
}
function renderSources() {
  const box = $('#srcList'); box.textContent = '';
  if (isStudio()) {
    box.append(h('h3', { id: 'src-studio', text: 'Studionet' }));
    const loaded = Object.entries(studio).filter(([a]) => selected.has(a));
    if (!loaded.length) box.append(h('p', { class: 'muted', text: 'Nothing read yet.' }));
    for (const [a, x] of loaded) {
      box.append(h('p', {}, h('b', { text: a }), ` · ${fmt(x.count)} transactions, ${fmt((x.votes || []).length)} votes, read ${new Date(x.at).toISOString()}`));
      box.append(h('pre', { class: 'req', text: D.curlOf(STUDIO_URL, D.studioRequest(a)) }));
    }
    return;
  }
  box.append(h('h3', { id: 'src-chain', text: `${D.NETS[net].name} (chain 4221)` }));
  if (lo == null) { box.append(h('p', { class: 'muted', text: 'Nothing scanned yet.' })); return; }
  box.append(h('p', {}, `Window scan over blocks ${fmt(lo)} to ${fmt(hi)}, split into ranges by the shared scanner; the same request for the whole range:`));
  box.append(h('pre', { class: 'req', text: D.curlOf(RPC_URL, D.chainRequest(lo, hi)) }));
  const want = D.dissentContextWanted(events, net, { lo, hi });
  box.append(h('p', {}, `Context reads: the same eth_getLogs with topics[1] set to the ids of the ${fmt(want.size)} transactions with dissent (25 per request, from 6,000 blocks before each to 20,000 after); ${fmt([...want.keys()].filter((t) => done.has(t)).length)} of them seen final. Example for the first batch:`));
  const b = D.contextBatches(want, { ...D.CONTEXT, head: hi })[0];
  if (b) box.append(h('pre', { class: 'req', text: D.curlOf(RPC_URL, { method: 'eth_getLogs', params: [{ ...D.contextFilter(net, b.txIds), fromBlock: D.hex(b.from), toBlock: D.hex(b.to) }] }) }));
  box.append(h('p', { class: 'muted', text: 'Block times come from each log\'s blockTimestamp when the node sends it, otherwise from eth_getBlockByNumber.' }));
}
function download(name, rows) {
  const csv = rows.map((r) => r.map((c) => { const x = String(c ?? ''); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : /^[=+\-@]/.test(x) ? `'${x}` : x; }).join(',')).join('\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: name }); document.body.append(a); a.click(); a.remove();
}

// ---- controls ----
const savePrefs = () => store.set(PREF_KEY, { net, win: winKey, seeds: [...selected], extra });
function drawControls() {
  $('#net').replaceChildren(...Object.values(D.NETS).map((d) => h('button', { type: 'button', 'aria-pressed': String(d.key === net), text: d.name,
    onclick: () => { if (d.key === net) return; net = d.key; savePrefs(); drawControls(); shown = PAGE; Object.assign(F, { contract: '', validator: '', model: '' }); runId++; render(); const wait = () => (busy ? setTimeout(wait, 150) : run('net')); wait(); } })));
  $('#win').hidden = isStudio();
  $('#win').replaceChildren(...Object.entries(D.WINDOWS).map(([k, w]) => h('button', { type: 'button', 'aria-pressed': String(k === winKey), title: `Last ${w.label}`, text: k,
    onclick: () => { if (k === winKey) return; winKey = k; savePrefs(); drawControls(); shown = PAGE; render(); runId++; const wait = () => (busy ? setTimeout(wait, 150) : run('window')); wait(); } })));
  $('#studioBox').hidden = !isStudio();
  const seeds = [...D.STUDIO_SEEDS, ...extra.filter((a) => !D.STUDIO_SEEDS.some((s) => s.address === a)).map((a) => ({ address: a, label: 'added by you', source: '' }))];
  $('#seeds').replaceChildren(...seeds.map((s) => h('label', { title: s.source || s.address }, h('input', { type: 'checkbox', checked: selected.has(s.address) ? true : null, onchange: (e) => { if (e.target.checked) selected.add(s.address); else selected.delete(s.address); savePrefs(); render(); } }), h('span', { class: 'mono', text: short(s.address) }), ` ${s.label}${studio[s.address] ? ` · ${studio[s.address].count} txs` : ''}`)));
}
$('#refresh').addEventListener('click', () => run('manual', true));
$('#loadStudio').addEventListener('click', () => run('manual', false));
$('#addBtn').addEventListener('click', () => { const a = $('#addAddr').value.trim().toLowerCase(); if (!D.isAddress(a)) { $('#addAddr').setCustomValidity('Enter an address: 0x followed by 40 hex characters.'); $('#addAddr').reportValidity(); return; } $('#addAddr').setCustomValidity(''); if (!extra.includes(a)) extra.push(a); selected.add(a); savePrefs(); drawControls(); run('add'); });
$('#theme').addEventListener('click', () => { const root = document.documentElement; const light = root.classList.contains('light') || (!root.classList.contains('dark') && matchMedia('(prefers-color-scheme: light)').matches); root.classList.toggle('light', !light); root.classList.toggle('dark', light); try { localStorage.setItem('theme', light ? 'dark' : 'light'); } catch { /* ignore */ } });
try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.classList.add(t); } catch { /* ignore */ }
const bind = (sel, key, ev = 'change') => $(sel).addEventListener(ev, (e) => { F[key] = e.target.value; shown = PAGE; render(); });
bind('#q', 'q', 'input'); bind('#fContract', 'contract'); bind('#fValidator', 'validator'); bind('#fModel', 'model'); bind('#fType', 'type'); bind('#fEffect', 'effect'); bind('#fFrom', 'from'); bind('#fTo', 'to');
$('#clear').addEventListener('click', () => { for (const k of Object.keys(F)) F[k] = ''; for (const s of ['#q', '#fType', '#fEffect', '#fFrom', '#fTo']) $(s).value = ''; shown = PAGE; render(); });
$('#more').addEventListener('click', () => { shown += PAGE; renderRows(); });
$('#csv').addEventListener('click', () => { if (summary) download(`dissent-${net}${isStudio() ? '' : `-${winKey}`}.csv`, D.csvRows(summary.rows)); });

S.refresh = () => run('manual', true);
S.clearCache = () => { try { localStorage.removeItem(CACHE_KEY); localStorage.removeItem(STUDIO_KEY); } catch { /* ignore */ } location.reload(); };
S.core = D; S.events = () => events; S.studio = () => studio;

// ---- start ----
try { $('#rpcName').textContent = new URL(RPC_URL).host; $('#studioName').textContent = new URL(STUDIO_URL).host; } catch { /* keep defaults */ }
drawControls(); primeNames();
if (loadCache() || Object.keys(studio).length) { S.state = 'cached'; render(); }
renderFresh();
run('start');
setInterval(() => { if (!document.hidden && !isStudio()) run('timer'); else renderFresh(); }, REFRESH_MS);
