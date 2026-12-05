// Message Explorer: browser entry. All decoding and tree logic lives in ./messages/core.mjs (unit-tested in node);
// this file loads data progressively and draws the page. Same loading pattern as dissent.js.
import { encodeFunctionData, decodeFunctionResult } from 'viem';
import * as M from './messages/core.mjs';
import * as K from './contracts/core.mjs';
import { bigRoundsAddress } from './autopsy/core.mjs';

const qs = new URLSearchParams(location.search);
const RPC_URL = qs.get('rpc') || M.DEFAULT_RPC;
const STUDIO_URL = qs.get('studio') || M.STUDIO_RPC;
const CACHE_KEY = 'message-explorer-cache-v1';
const PREF_KEY = 'message-explorer-prefs';
const REFRESH_MS = 120000;
const MAX_EVENTS = 120000;
const MAX_SCAN_BLOCKS = 200000;
const CONTEXT_BUDGET = 80;
const TS_BUDGET = 150;
const RECORD_BUDGET = 12;
const PAGE = 25;
const STUDIO_EXPLORER = 'https://explorer-studio.genlayer.com';
const STUDIO_EXAMPLES = [
  { hash: '0x64c55fbdac46e1e86f2f4ab4f32ec16cf970a3833eedfcc9b81960e81cbe383c', label: 'Appeal overturned: 4 children, 2 orphaned' },
  { hash: '0x65511ff9fd85e875f3608f6a42de9d89a3adee0e54ff7ac6a6923ce5bcc4d75f', label: 'No appeal: 2 on accepted, 1 on finalized' },
  { hash: '0x9ed299d4b38ba9c1e1eb61c8bc4ff45a7d0d34224bb6e0d90f7f4908e2208878', label: 'Start from a child' },
];

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return e; } },
};
const prefs = store.get(PREF_KEY, {}) || {};
let net = M.NETS[qs.get('net')] ? qs.get('net') : M.NETS[prefs.net] ? prefs.net : 'clarke';
let winKey = M.WINDOWS[qs.get('window')] ? qs.get('window') : M.WINDOWS[prefs.win] ? prefs.win : '7d';
let studioHash = M.isTxId(qs.get('tx')) && net === 'studionet' ? qs.get('tx').toLowerCase() : (prefs.studioHash || STUDIO_EXAMPLES[0].hash);

const S = {
  version: M.VERSION, abiCommit: M.SOURCE_COMMIT, rpc: RPC_URL, studio: STUDIO_URL, state: 'init', phase: 'starting', progress: null, head: null, headTime: null,
  scanned: { from: null, to: null }, counts: { rawLogs: 0, decoded: 0, skipped: 0, contextDone: 0 }, skippedWhy: {}, errors: [], summary: null, lastOkAt: null,
};
window.__messages = S;
const fail = (where, e) => { const m = `${where}: ${e?.message || e}`; S.errors.push({ at: new Date().toISOString(), where, message: String(e?.message || e) }); if (S.errors.length > 50) S.errors.shift(); console.warn('[messages]', m); return m; };

const rpc = M.createRpc({ url: RPC_URL });
const srpc = M.createRpc({ url: STUDIO_URL, pace: 500, timeoutMs: 60000 });

// ---- chain state (both deployments come from one scan) ----
let events = []; let time = new M.TimeIndex(); let lo = null; let hi = null; let done = new Set();
const records = new Map(); // `${dep}:${tx}` -> { declared } | { error }
let bigRounds = {};
// ---- studionet state ----
let studio = null; const studioCache = new Map();

let busy = false; let runId = 0; let shownTrees = PAGE; let view = null;
const F = { q: '', shape: '' };

// ---- DOM helpers (chain strings only go through textContent) ----
const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
const fmt = (n, d = 0) => (n == null || !Number.isFinite(n) ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const short = (a, x = 6, y = 4) => (a ? `${a.slice(0, x)}…${a.slice(-y)}` : '–');
const clock = (ts) => (ts == null ? '–' : new Date(ts * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
function ago(ms) { if (ms == null) return '–'; const x = Math.max(0, Math.round(ms / 1000)); if (x < 90) return `${x} s ago`; if (x < 5400) return `${Math.round(x / 60)} min ago`; return `${fmt(x / 3600, 1)} h ago`; }
const B = (s) => { try { return BigInt(s ?? 0); } catch { return 0n; } };
const genTxt = (u) => (u == null ? '–' : M.gen(u));
const isStudio = () => net === 'studionet';
const txLink = (tx, dep) => h('span', {},
  h('a', { class: 'mono', href: dep === 'studionet' ? `${STUDIO_EXPLORER}/tx/${tx}` : `explorer.html#/gltx/${tx}/${dep}`, title: `Transaction ${tx}`, target: dep === 'studionet' ? '_blank' : null, rel: dep === 'studionet' ? 'noopener' : null, text: short(tx, 10, 6) }), ' ',
  h('a', { class: 'small', href: `autopsy.html?tx=${tx}&net=${dep}`, title: 'Open the round-by-round autopsy of this transaction', text: 'autopsy' }));
const addrLink = (a, dep) => (a ? h('a', { class: 'mono', href: dep === 'studionet' ? `${STUDIO_EXPLORER}/address/${a}` : `contracts.html#/contract/${a}`, title: a, target: dep === 'studionet' ? '_blank' : null, rel: dep === 'studionet' ? 'noopener' : null, text: short(a) }) : h('span', { class: 'muted small', title: 'No event read so far names this transaction\'s recipient', text: 'recipient not read' }));
const tag = (cls, text, title) => h('span', { class: `tag ${cls}`, title: title || null, text });
const phaseTag = (p, why) => (p === 'accepted' ? tag('acc', 'on accepted', why) : p === 'finalized' ? tag('fin', 'on finalized', why) : tag('unk', 'phase unknown', why));
const srcLink = (id) => h('a', { class: 'srclink', href: `#src-${id}`, title: 'The request this number comes from', text: 'source' });

// ---- chain reads ----
function loadCache() { const c = M.unpackCache(store.get(CACHE_KEY)); if (!c || !c.events.length) return false; events = c.events; time = c.time; lo = c.lo; hi = c.hi; done = c.done; return true; }
function saveCache() {
  if (lo == null) return;
  if (events.length > MAX_EVENTS) { const cut = events[events.length - MAX_EVENTS].b; events = events.filter((e) => e.b > cut); lo = Math.max(lo, cut + 1); }
  let res = store.set(CACHE_KEY, M.packCache({ lo, hi, events, time, done, savedAt: Date.now() }));
  if (res !== true) { const cut = events[Math.floor(events.length / 2)]?.b ?? hi; events = events.filter((e) => e.b >= cut); lo = Math.max(lo, cut); res = store.set(CACHE_KEY, M.packCache({ lo, hi, events, time, done, savedAt: Date.now() })); if (res !== true) fail('cache', res); }
}
function ingest(logs) {
  S.counts.rawLogs += logs.length; const out = [];
  for (const l of logs) { const r = M.decodeLogWhy(l); if (!r.ev) { S.counts.skipped++; S.skippedWhy[r.why] = (S.skippedWhy[r.why] || 0) + 1; continue; } if (r.ev.ts != null) time.set(r.ev.b, r.ev.ts); out.push(r.ev); }
  S.counts.decoded += out.length; M.mergeEvents(events, out);
}
async function blockTime(n) {
  const k = time.exact(n); if (k != null) return k;
  const b = await rpc.call('eth_getBlockByNumber', [M.hex(n), false]); const ts = b && parseInt(b.timestamp, 16);
  if (!Number.isFinite(ts)) throw new Error(`block ${n}: no timestamp`); time.set(n, ts); return ts;
}
const windowFrom = () => Math.floor(Date.now() / 1000) - M.WINDOWS[winKey].sec;
function setPhase(p, progress) { S.phase = p; S.progress = progress ?? null; renderFresh(); }

async function runChain(id) {
  const alive = () => id === runId;
  setPhase('reading the chain head');
  const head = parseInt(await rpc.call('eth_blockNumber'), 16);
  if (!Number.isFinite(head)) throw new Error('eth_blockNumber: unexpected answer');
  const headTs = await blockTime(head); S.head = head; S.headTime = headTs; S.lastOkAt = Date.now();
  const fromTs = windowFrom();
  if (hi != null && (head < hi || head - hi > MAX_SCAN_BLOCKS)) { events = []; time = new M.TimeIndex([[head, headTs]]); lo = hi = null; done = new Set(); }
  if (hi == null) { lo = head + 1; hi = head; } else if (head > hi) {
    setPhase('reading new blocks');
    await M.scanRange(rpc, { from: hi + 1, to: head, filter: M.windowFilter(), onChunk: ({ to, logs }) => { ingest(logs); hi = to; } });
    hi = head; render(); saveCache();
  }
  if (!alive()) return;
  let loTs = lo <= head ? await blockTime(Math.max(lo, M.SCAN_FLOOR)) : headTs;
  if (loTs > fromTs && lo > M.SCAN_FLOOR) {
    setPhase('scanning message events', 0); let n = 0;
    const res = await M.scanBack(rpc, { to: lo - 1, fromTs, maxBlocks: MAX_SCAN_BLOCKS, blockTime, keepGoing: alive,
      onLogs: ({ from, logs }) => { ingest(logs); n++; const lt = time.estimate(from); if (lt != null) setPhase('scanning message events', Math.min(99, Math.max(0, Math.round((100 * (headTs - lt)) / Math.max(1, headTs - fromTs))))); if (n % 4 === 0) render(); },
      onSegment: (seg) => { lo = seg.lo; loTs = seg.loTs; render(); saveCache(); } });
    if (!alive()) return;
    if (res.loTs != null && res.lo < lo) { lo = res.lo; loTs = res.loTs; }
    render(); saveCache();
  }
  // Context: creation, acceptance and finalisation of every transaction in a tree (selected deployment first).
  let used = 0;
  for (const dep of [net, ...M.DEP_KEYS.filter((d) => d !== net)]) {
    const want = M.contextWanted(events, dep, done);
    const batches = M.contextBatches(want, { ...M.CONTEXT, head }); let k = 0;
    for (const bt of batches) {
      if (!alive() || used >= CONTEXT_BUDGET) break;
      setPhase('reading the lifecycle of transactions in trees', Math.round((100 * k++) / Math.max(1, batches.length)));
      try { await M.scanRange(rpc, { from: bt.from, to: bt.to, filter: M.contextFilter(dep, bt.txIds), onChunk: ({ logs }) => { ingest(logs); used++; return used < CONTEXT_BUDGET + 20; } }); } catch (e) { fail('context', e); break; }
      const fin = M.finalTxIds(events, dep); for (const t of bt.txIds) if (fin.has(t)) done.add(t);
      S.counts.contextDone = done.size; render();
    }
  }
  if (!alive()) return;
  saveCache();
  const need = [...new Set(events.filter((e) => e.b >= lo && !time.has(e.b)).map((e) => e.b))].sort((x, y) => y - x).slice(0, TS_BUDGET);
  for (const b of need) { if (!alive()) return; try { await blockTime(b); } catch (e) { fail('blockTime', e); break; } }
  if (need.length) saveCache();
}

// ---- stored records (declared messages) on demand ----
const lightAbi = K.ABI.rounds;
async function readDeclared(dep, root) {
  const nodes = view.trees.nodes; const list = []; const walk = (n, seen = new Set()) => { if (!n || seen.has(n.tx)) return; seen.add(n.tx); if (n.edges.length) list.push(n); for (const e of n.edges) walk(nodes.get(e.child), seen); }; walk(root);
  if (!bigRounds[dep]) bigRounds[dep] = await bigRoundsAddress(rpc, dep);
  let k = 0; const todo = list.filter((n) => !records.has(`${dep}:${n.tx}`)).slice(0, RECORD_BUDGET);
  for (const n of todo) {
    const key = `${dep}:${n.tx}`;
    setPhase(`reading declared messages (${++k} of ${todo.length})`);
    try {
      const out = await rpc.call('eth_call', [{ to: bigRounds[dep], data: encodeFunctionData({ abi: lightAbi, functionName: 'getStoredTransactionDataLight', args: [n.tx] }) }, 'latest']);
      const t = decodeFunctionResult({ abi: lightAbi, functionName: 'getStoredTransactionDataLight', data: out });
      records.set(key, { declared: M.declaredMessages(t.messages), status: K.decodeLight(out).statusName });
    } catch (e) { records.set(key, { error: String(e?.message || e).slice(0, 160) }); fail('record', e); }
    render();
  }
  setPhase('idle');
}

// ---- studionet ----
async function runStudio(id) {
  if (!M.isTxId(studioHash)) { studio = { error: 'Enter a transaction hash: 0x followed by 64 hex characters.' }; return; }
  setPhase('asking studionet for the transaction');
  const r = await M.fetchStudioTree(srpc, studioHash, { cache: studioCache, onProgress: (p) => { if (id === runId) setPhase(`${p.phase} (${p.n} read)`); } });
  if (id !== runId) return;
  S.lastOkAt = Date.now();
  studio = r ? { ...r, tree: M.studioTree(r.byHash, r.root), at: Date.now() } : { error: 'Studionet does not know this hash.' };
}

async function run(reason) {
  if (busy) return; busy = true; const id = ++runId; $('#err').hidden = true; if (S.state !== 'ready') S.state = 'loading';
  try {
    if (isStudio()) await runStudio(id); else await runChain(id);
    S.state = 'ready'; setPhase('idle'); render();
  } catch (e) {
    const msg = fail('run', e); S.state = 'error';
    const box = $('#err'); box.hidden = false;
    box.textContent = `${e?.rateLimited ? 'The public RPC is rate-limiting this browser.' : 'The RPC did not answer.'} Showing whatever was already loaded; it retries on the next refresh. (${msg})`;
    setPhase('error'); render();
  } finally { busy = false; renderFresh(); }
}

// ---- view model ----
function buildView() {
  if (isStudio()) return null;
  const fromTs = windowFrom(); const tf = (b) => time.estimate(b);
  const inWin = events.filter((x) => x.dep === net && ((x.ts ?? tf(x.b)) ?? Infinity) >= fromTs);
  return { trees: M.buildTrees(inWin, { dep: net, time: tf }), ledger: M.ledger(inWin, { dep: net, time: tf }), failures: M.failures(inWin, { dep: net, time: tf }), daily: M.dailyTotals(inWin, { dep: net, time: tf }), config: M.configLog(inWin, { dep: net }), summary: M.summarize(inWin, { dep: net, time: tf }), complete: covered() };
}
function covered() { if (lo == null) return false; const loTs = time.estimate(lo); return loTs != null && (loTs <= windowFrom() || lo <= M.SCAN_FLOOR); }

// ---- rendering ----
let lastRender = 0; let timer = null;
function render() {
  const now = Date.now(); if (now - lastRender < 350) { clearTimeout(timer); timer = setTimeout(render, 380); return; } lastRender = now;
  view = buildView(); S.summary = view?.summary || (studio?.tree ? { studionet: { root: studio.root, ...studio.tree, tree: undefined } } : null);
  S.scanned = { from: lo, to: hi };
  if (S.state === 'init' && events.length) S.state = 'cached';
  $('#chainOnly').hidden = isStudio(); $('#treeTools').hidden = isStudio(); $('#readingBox').hidden = isStudio();
  renderKpis(); renderReading(); renderTrees(); if (!isStudio()) { renderLedger(); renderFailures(); renderDaily(); renderConfig(); } renderSources(); renderFresh();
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
  d.append(busy && S.phase !== 'idle' ? `Now: ${S.phase}` : isStudio() ? 'Studionet: read on request' : `Auto-refresh every ${REFRESH_MS / 1000} s`);
  const fp = $('#fProg'); const show = busy && S.progress != null; fp.hidden = !show; if (show) { $('#prog').value = S.progress; $('#progText').textContent = `${S.progress}%`; }
  const c = $('#covered');
  if (isStudio()) { c.textContent = studio?.tree ? `Studionet: ${studio.byHash.size} transactions read around ${short(studio.start, 10, 6)}, ${ago(Date.now() - studio.at)}.${studio.truncated ? ' The tree is larger than the read budget: some parts are not shown.' : ''}` : ''; return; }
  if (lo == null || hi < lo) { c.textContent = 'Nothing scanned yet.'; return; }
  const loTs = time.estimate(lo);
  c.textContent = `Blocks ${fmt(lo)} to ${fmt(hi)} (${clock(loTs)} to ${clock(time.estimate(hi))}). The ${M.WINDOWS[winKey].label} window starts ${clock(windowFrom())}: ${covered() ? 'fully covered' : 'partly covered so far; older blocks load on the next refresh'}. ${fmt(S.counts.decoded)} logs decoded${S.counts.skipped ? `, ${fmt(S.counts.skipped)} skipped as not ours` : ''}.`;
}
function kpi(k, v, sub, src) { return h('div', { class: 'kpi' }, h('div', { class: 'k' }, k, src ? srcLink(src) : null), h('div', { class: 'v' }, v), h('div', { class: 's', text: sub })); }
function renderKpis() {
  if (isStudio()) {
    const t = studio?.tree;
    $('#kpis').replaceChildren(...(t ? [
      kpi('Transactions in the tree', fmt(t.nodes), `${fmt(t.depth)} level${t.depth === 1 ? '' : 's'} deep`, 'studio'),
      kpi('Child transactions', fmt(t.edges), `${fmt(t.phases.accepted)} on accepted, ${fmt(t.phases.finalized)} on finalized${t.phases.unknown ? `, ${fmt(t.phases.unknown)} unknown` : ''}`, 'studio'),
      kpi('Not in the final execution', fmt(t.notInFinal), 'children whose recipient, phase and calldata match no message of the parent\'s final execution', 'studio'),
      kpi('Declared, no child seen', fmt(t.unissued), 'messages in a final execution with no child transaction read', 'studio'),
    ] : []));
    return;
  }
  const s = view.summary;
  $('#kpis').replaceChildren(
    kpi('Message events', fmt(s.events), `decoded in the last ${M.WINDOWS[winKey].label} on ${M.NETS[net].name}`, 'chain'),
    kpi('Trees', fmt(s.roots), `${plural(s.children, 'child transaction')} · deepest ${plural(s.maxDepth, 'level')}${s.orphans ? ` · ${fmt(s.orphans)} with parent not in window` : ''}`, 'chain'),
    kpi('Link phase', `${fmt(s.phases.accepted)} / ${fmt(s.phases.finalized)}`, `on accepted / on finalized · ${fmt(s.phases.unknown)} phase unknown`, 'chain'),
    kpi('External messages', fmt(s.external), `${plural(s.ledgerRows, 'transaction')} in the ledger`, 'chain'),
    kpi('Failures', fmt(s.failures), `${fmt(s.headlineFailures)} of the four headline kinds`, 'chain'),
  );
}
function renderReading() {
  if (isStudio()) return;
  const s = view.summary; const box = $('#reading'); const held = s.hypothesis === 'held';
  box.className = `reading${held ? ' held' : ''}`; box.textContent = '';
  const fc = s.failureCounts; const four = M.HEADLINE_FAILURES.map((k) => `${k} ${fmt(fc[k])}`).join(', ');
  box.append(h('p', {}, h('b', { text: `${M.NETS[net].name}, last ${M.WINDOWS[winKey].label}${view.complete ? '' : ' (window not fully scanned yet)'}: ` }),
    held ? `at least one of the four headline failure events fired (${four}).` : `none of the four headline failure events fired (${four}). Zero is the reading.`));
  box.append(h('p', { class: 'small muted', text: `${plural(s.events, 'message event')}, ${plural(s.children, 'child transaction')} and ${plural(s.external, 'external message')} in the window. Pre-registered hypothesis: on a 7-day window, at least one of InternalMessageCreationFailed, MessageExternalOutOfGas, ExternalMessageReimbursementFailed or UnissuedMessagesAtFinalization has fired on Bradbury or Clarke.` }));
}

// ---- trees ----
function edgeLine(e, dep) {
  const bits = [phaseTag(e.phase, e.phaseWhy), tag(e.kind === 'external' ? 'ext' : '', e.kind)];
  if (e.value != null) bits.push(tag('', `value ${genTxt(e.value)} GEN`)); else if (e.kind === 'internal' && dep !== 'studionet') bits.push(tag('unk', 'value: read declared messages', 'Value and fee come from the parent\'s stored record'));
  if (e.fee != null) bits.push(tag('', `budget ${genTxt(e.fee)} GEN`, 'Declared message budget from the stored record'));
  if (e.feeSetupFailed) bits.push(tag('bad', 'fee setup failed'));
  return h('span', { class: 'edge' }, ...bits);
}
function chainNode(n, nodes, dep, edge, seen) {
  const li = h('li', {});
  const line = h('div', { class: 'nodeline' });
  if (edge) line.append(edgeLine(edge, dep), ' ');
  line.append(txLink(n.tx, dep), ' ', addrLink(n.recipient, dep));
  const st = n.life.finalized ? 'finalized' : n.life.cancelled ? 'cancelled' : n.life.undetermined ? 'undetermined' : n.life.accepted ? 'accepted' : null;
  if (st) line.append(tag(st === 'finalized' ? 'fin' : st === 'accepted' ? 'acc' : 'warn', st));
  if (n.parentMissing) line.append(tag('warn', 'parent not in window', 'InternalMessageProcessed names this transaction as created by an internal message, but the event linking it to its parent is not in the scanned blocks'));
  if (n.conflict) line.append(tag('bad', 'two parents named'));
  for (const f of n.failures) line.append(tag('bad', M.KINDS[f.e].label, f.detail));
  li.append(line);
  const rec = records.get(`${dep}:${n.tx}`);
  if (rec?.declared) {
    const m = M.matchDeclared(n, rec.declared, nodes);
    li.append(h('div', { class: 'decl' }, h('span', { class: 'muted', text: `Declared messages in the stored record (${rec.status}): ` }),
      h('table', {}, h('thead', {}, h('tr', {}, ...['#', 'Type', 'Recipient', 'Phase', 'Value (GEN)', 'Budget (GEN)', 'Child'].map((x) => h('th', { scope: 'col', text: x })))),
        h('tbody', {}, ...rec.declared.map((d) => { const p = m.pairs.find((x) => x.msg?.index === d.index); return h('tr', {}, h('td', { text: String(d.index) }), h('td', { text: d.type }), h('td', {}, addrLink(d.recipient, dep)), h('td', { text: d.onAcceptance ? 'on accepted' : 'on finalized' }), h('td', { class: 'num', text: genTxt(d.value) }), h('td', { class: 'num', text: genTxt(d.declaredBudget) }), h('td', {}, p ? h('span', { class: 'mono', text: short(p.edge.child, 10, 6) }) : h('span', { class: 'muted', text: d.type === 'external' ? 'external' : 'no child paired' }))); })))));
  } else if (rec?.error) li.append(h('div', { class: 'small muted', text: `Stored record not read: ${rec.error}` }));
  const kids = [];
  for (const e of n.edges) { const c = nodes.get(e.child); if (!c || seen.has(c.tx)) continue; seen.add(c.tx); kids.push(chainNode(c, nodes, dep, e, seen)); }
  for (const m of [...n.ext.values()].sort((x, y) => (x.msgIdx != null && y.msgIdx != null ? Number(x.msgIdx) - Number(y.msgIdx) : x.b - y.b))) {
    const bits = [phaseTag(m.phase, 'External messages run on finalization (genlayer-docs)'), tag('ext', 'external'), h('span', { text: m.msgIdx != null ? `message #${m.msgIdx}` : `msgId ${short(m.msgId, 10, 6)}` })];
    if (m.recipient) bits.push(' to ', addrLink(m.recipient, dep));
    if (m.value != null) bits.push(tag('', `value ${genTxt(m.value)} GEN`));
    if (m.reserved) bits.push(tag('', `reserved ${genTxt(m.reserved.reservation)} GEN`, `gas limit ${m.reserved.gasLimit} at ${m.reserved.lockedGasPrice} per gas`));
    if (m.reimbursed) bits.push(tag('', `reimbursed ${genTxt(m.reimbursed.reimbursement)} GEN`, `executor ${m.reimbursed.executor}, gas used ${m.reimbursed.gasUsed}, refund to origin ${M.gen(m.reimbursed.refundToOrigin)} GEN`));
    bits.push(tag(m.state === 'reimbursement failed' || m.state === 'failed' || m.state === 'unfunded' ? 'bad' : '', m.state));
    for (const f of m.failures) bits.push(tag('bad', M.KINDS[f.e].label, JSON.stringify(f)));
    kids.push(h('li', {}, h('div', { class: 'nodeline' }, ...bits)));
  }
  if (kids.length) li.append(h('ul', {}, ...kids));
  return li;
}
function rootMatches(r, nodes) {
  if (F.shape === 'children' && !r.edges.length) return false;
  if (F.shape === 'orphan' && !r.parentMissing) return false;
  const all = []; const walk = (n, seen = new Set()) => { if (!n || seen.has(n.tx)) return; seen.add(n.tx); all.push(n); for (const e of n.edges) walk(nodes.get(e.child), seen); }; walk(r);
  if (F.shape === 'external' && !all.some((n) => n.ext.size)) return false;
  if (F.shape === 'failed' && !all.some((n) => n.failures.length || [...n.ext.values()].some((m) => m.failures.length || m.reimbursementFailed || m.unfunded) || n.edges.some((e) => e.feeSetupFailed))) return false;
  const q = F.q.trim().toLowerCase();
  if (q && !all.some((n) => n.tx.includes(q) || (n.recipient || '').includes(q) || [...n.ext.values()].some((m) => (m.recipient || '').includes(q)))) return false;
  return true;
}
function renderTrees() {
  const box = $('#trees');
  if (isStudio()) { renderStudioTree(box); return; }
  const { roots, nodes } = view.trees;
  const list = roots.filter((r) => rootMatches(r, nodes));
  $('#tcount').textContent = `${fmt(list.length)} of ${fmt(roots.length)} roots`;
  $('#tsub').textContent = `One card per root transaction on ${M.NETS[net].name} in the last ${M.WINDOWS[winKey].label}, newest first. A link is drawn only where an event names both ends; open "How it works" for the rules.`;
  if (!list.length) { box.replaceChildren(h('p', { class: 'muted', text: roots.length ? 'No tree matches the filter.' : lo == null ? 'Nothing scanned yet.' : `No message events on ${M.NETS[net].name} in what has been scanned so far. That is a reading: no internal or external message was issued, paid for or failed in these blocks.` })); $('#moreTrees').hidden = true; return; }
  box.replaceChildren(...list.slice(0, shownTrees).map((r) => {
    const card = h('details', { class: 'rootcard', open: list.length <= 6 ? true : null });
    const ts = time.estimate(r.firstB);
    card.append(h('summary', {}, h('span', { class: 'mono', text: short(r.tx, 10, 6) }), ` · ${fmt(r.size)} item${r.size === 1 ? '' : 's'}, ${fmt(r.depth)} level${r.depth === 1 ? '' : 's'}`, ts ? ` · ${clock(ts)}` : ` · block ${fmt(r.firstB)}`));
    const seen = new Set([r.tx]);
    card.append(h('ul', { class: 'tree' }, chainNode(r, nodes, net, null, seen)));
    const parents = [...seen].filter((t) => nodes.get(t)?.edges.length);
    if (parents.length) {
      const readAll = parents.every((t) => records.has(`${net}:${t}`));
      card.append(h('button', { type: 'button', class: 'small', disabled: readAll ? true : null, onclick: (ev) => { ev.target.disabled = true; readDeclared(net, r).catch((e) => { fail('declared', e); setPhase('idle'); }); } }, readAll ? 'Declared messages read' : 'Read declared messages (value and budget per link)'));
    }
    return card;
  }));
  const more = $('#moreTrees'); more.hidden = list.length <= shownTrees; more.textContent = `Show more (${fmt(list.length - shownTrees)} left)`;
}
function studioNodeLi(t, edge) {
  const li = h('li', {}); const line = h('div', { class: 'nodeline' });
  if (edge) {
    line.append(h('span', { class: 'edge' }, phaseTag(edge.phase, `triggered_on = ${edge.phase}`), tag('', 'internal'), tag('', `value ${genTxt(edge.value)} GEN`),
      edge.matched != null ? tag('acc', `declared message #${edge.matched}`, edge.why) : edge.why === 'child not read' ? tag('unk', 'not read') : tag('warn', 'not in final execution', edge.why)), ' ');
  }
  line.append(txLink(t.hash, 'studionet'), ' ');
  if (t.missing) { line.append(tag('unk', 'not read (budget)')); li.append(line); return li; }
  const n = t.node;
  line.append(addrLink(n.to, 'studionet'), ' ', tag(n.status === 'FINALIZED' ? 'fin' : n.status === 'ACCEPTED' ? 'acc' : 'warn', n.status || '–'));
  if (n.call) line.append(h('span', { class: 'mono small', text: n.call }));
  if (n.appealed) line.append(tag('warn', 'appealed'));
  li.append(line);
  if (n.declared.length || B(n.fees.budget)) {
    li.append(h('div', { class: 'small muted', text: `Messages of the final execution: ${n.declared.length} · message budget ${genTxt(n.fees.budget)} GEN, consumed ${genTxt(n.fees.consumed)}, refunded ${genTxt(n.fees.refunded)}${B(n.fees.extReserved) ? ` · external reserved ${genTxt(n.fees.extReserved)}, reimbursed ${genTxt(n.fees.extReimbursed)}` : ''}` }));
  }
  const kids = t.edges.map((e) => studioNodeLi(e.node, e));
  for (const d of t.unissued || []) kids.push(h('li', {}, h('div', { class: 'nodeline' }, phaseTag(d.phase), tag('unk', 'no child seen'), h('span', { text: `declared message #${d.index} to ` }), addrLink(d.recipient, 'studionet'), d.call ? h('span', { class: 'mono small', text: d.call }) : null, tag('', `value ${genTxt(d.value)} GEN`))));
  if (kids.length) li.append(h('ul', {}, ...kids));
  return li;
}
function renderStudioTree(box) {
  $('#tsub').textContent = 'The whole tree around the hash you entered, from its root. Each link shows the phase studionet recorded (triggered_on), the value, and whether the child matches a message of its parent\'s final execution.';
  $('#moreTrees').hidden = true;
  if (!studio) { box.replaceChildren(h('p', { class: 'muted', text: busy ? 'Reading…' : 'Enter a hash above.' })); return; }
  if (studio.error) { box.replaceChildren(h('p', { class: 'muted', text: studio.error })); return; }
  const card = h('div', { class: 'rootcard' });
  card.append(h('div', { class: 'small muted' }, `Root ${short(studio.root, 10, 6)}${studio.root !== studio.start ? ` · you entered ${short(studio.start, 10, 6)}, a descendant` : ''}${studio.rootHasParent ? ' · the climb stopped before the true root (budget)' : ''}`));
  card.append(h('ul', { class: 'tree' }, studioNodeLi(studio.tree.tree, null)));
  box.replaceChildren(card);
}

// ---- ledger, failures, daily, config ----
const empty = (tb, cols, text) => tb.replaceChildren(h('tr', {}, h('td', { colspan: cols, class: 'muted', text })));
const td = (v, num) => h('td', { class: num ? 'num' : null }, v);
function renderLedger() {
  const tb = $('#lrows'); const rows = view.ledger;
  if (!rows.length) return empty(tb, 12, 'No external-message payments or value movements in the window. That is a reading, not missing data.');
  const out = [];
  for (const r of rows.slice(0, 200)) {
    const freeze = r.frozen ? `${r.freezeReleased ? 'released' : 'frozen'} (declared ${M.gen(r.frozen.declaredValue)}, limit ${M.gen(r.frozen.availableLimit)})` : '–';
    const tr = h('tr', {}, td(h('span', { title: r.ts ? new Date(r.ts * 1000).toISOString() : '' }, fmt(r.b), h('div', { class: 'small muted', text: clock(r.ts) }))), td(txLink(r.tx, net)), td(tag(/failed|frozen$|unissued/.test(r.status) ? 'bad' : r.status === 'settled' ? 'fin' : 'warn', r.status)),
      td(fmt(r.messages.length), 1), td(genTxt(r.reserved), 1), td(genTxt(r.released), 1), td(genTxt(r.reimbursed), 1), td(genTxt(r.refundToOrigin), 1), td(genTxt(r.refundOwedTotal), 1), td(freeze), td(genTxt(r.claimedTotal), 1), td(genTxt(r.toGhostTotal), 1));
    out.push(tr);
    const det = [];
    for (const m of r.messages) det.push(h('li', {}, `${m.msgIdx != null ? `#${m.msgIdx}` : `msgId ${short(m.msgId, 10, 6)}`}: ${m.state}`, m.reserved ? ` · gas limit ${m.reserved.gasLimit} at ${m.reserved.lockedGasPrice}, reserved ${M.gen(m.reserved.reservation)}` : '', m.reimbursed ? ` · executor ${short(m.reimbursed.executor)} used ${m.reimbursed.gasUsed} gas, reimbursed ${M.gen(m.reimbursed.reimbursement)}, ${M.gen(m.reimbursed.refundToOrigin)} back to origin` : '', m.failures.length ? ` · ${m.failures.map((f) => M.KINDS[f.e].label).join(', ')}` : ''));
    for (const x of r.refundOwed) det.push(h('li', {}, `Refund owed ${M.gen(x.value)} GEN to `, addrLink(x.recipient, net), x.toGhost ? ' (to the ghost contract)' : ''));
    if (r.unissued) det.push(h('li', {}, `${r.unissued.count} message(s) left unissued at finalization, value ${M.gen(r.unissued.value)} GEN`));
    if (r.remainder) det.push(h('li', {}, `Execution remainder ${M.gen(r.remainder.value)} GEN settled to `, addrLink(r.remainder.origin, net)));
    if (r.armed) det.push(h('li', {}, `Terminal settlement armed: source ${r.armed.source}, entitlement ${M.gen(r.armed.entitlement)} GEN`));
    for (const x of r.ghostRefunded) det.push(h('li', {}, `Ghost value refunded ${M.gen(x.value)} GEN to `, addrLink(x.to, net)));
    for (const x of r.childRefunded) det.push(h('li', {}, `Child value refunded to the ghost: ${M.gen(x.value)} GEN`));
    for (const x of r.withdrawalFailed) det.push(h('li', {}, `Value withdrawal failed: ${M.gen(x.value)} GEN to `, addrLink(x.recipient, net)));
    if (det.length) out.push(h('tr', { class: 'detail' }, h('td', { colspan: 12 }, h('details', {}, h('summary', { text: 'Messages and value movements' }), h('ul', {}, ...det)))));
  }
  tb.replaceChildren(...out);
}
function renderFailures() {
  const f = view.failures; const tb = $('#frows');
  if (!f.rows.length) empty(tb, 4, 'No failure events in the window.');
  else tb.replaceChildren(...f.rows.slice(0, 300).map((r) => h('tr', {}, td(h('span', { title: `block ${r.b}`, text: clock(r.ts) })), td(r.headline ? h('b', { text: r.label }) : r.label), td(txLink(r.tx, net)), td(h('span', { class: 'mono small', text: r.detail })))));
  $('#krows').replaceChildren(...M.FAILURE_KINDS.map((k) => h('tr', {}, td(M.KINDS[k].headline ? h('b', { text: M.KINDS[k].label }) : M.KINDS[k].label), td(h('code', { text: k })), td(h('span', { class: f.counts[k] ? '' : 'zero', text: fmt(f.counts[k]) }), 1))));
}
function renderDaily() {
  const tb = $('#drows'); const rows = view.daily;
  if (!rows.length) return empty(tb, 9, 'No message events in the window.');
  const max = Math.max(1, ...rows.map((d) => d.children + d.reserved + d.failures));
  tb.replaceChildren(...rows.map((d) => h('tr', {}, td(d.day), td(fmt(d.events), 1), td(fmt(d.children), 1), td(fmt(d.issuedAccepted), 1), td(fmt(d.issuedFinalized), 1), td(fmt(d.reserved), 1), td(M.gen(d.reimbursed), 1), td(`${fmt(d.failures)}${d.headline ? ` (${fmt(d.headline)} headline)` : ''}`, 1),
    td(h('span', { 'aria-hidden': 'true', title: `${d.children} children, ${d.reserved} external, ${d.failures} failures` }, h('i', { class: 'bar', style: `width:${Math.round((120 * d.children) / max)}px` }), h('i', { class: 'bar x', style: `width:${Math.round((120 * d.reserved) / max)}px` }), h('i', { class: 'bar f', style: `width:${Math.round((120 * d.failures) / max)}px` }))))));
}
function renderConfig() {
  const rows = view.config; $('#ccount').textContent = String(rows.length);
  if (!rows.length) return empty($('#cfgrows'), 4, 'No settings changed in the window.');
  $('#cfgrows').replaceChildren(...rows.map((r) => h('tr', {}, td(fmt(r.b)), td(r.src === 'messages' ? 'Messages' : 'MessagePayments'), td(r.label), td(h('span', { class: 'mono small', text: Object.entries(r.args).map(([k, v]) => `${k} ${v}`).join(', ') })))));
}
function renderSources() {
  const box = $('#srcList'); box.textContent = '';
  if (isStudio()) {
    box.append(h('h3', { id: 'src-studio', text: 'Studionet' }));
    if (!studio?.byHash) { box.append(h('p', { class: 'muted', text: 'Nothing read yet.' })); return; }
    box.append(h('p', {}, `${studio.byHash.size} records, one eth_getTransactionByHash each. The first:`));
    box.append(h('pre', { class: 'req', text: M.curlOf(STUDIO_URL, { method: 'eth_getTransactionByHash', params: [studio.start] }) }));
    return;
  }
  box.append(h('h3', { id: 'src-chain', text: `${M.NETS[net].name} (chain 4221)` }));
  const d = M.DEPLOYMENTS[net];
  box.append(h('p', {}, `Contracts (genlayer-networks ${M.SOURCE_COMMIT.slice(0, 7)}, ${d.folder}): Messages `, h('span', { class: 'mono', text: d.messages }), ', MessagePayments ', h('span', { class: 'mono', text: d.payments }), ', ConsensusMain ', h('span', { class: 'mono', text: d.main }), '.'));
  if (lo == null) { box.append(h('p', { class: 'muted', text: 'Nothing scanned yet.' })); return; }
  box.append(h('p', {}, `Window scan over blocks ${fmt(lo)} to ${fmt(hi)} (both deployments in one filter), split into ranges by the shared scanner; the same request for the whole range:`));
  box.append(h('pre', { class: 'req', text: M.curlOf(RPC_URL, M.windowRequest(lo, hi)) }));
  const want = M.contextWanted(events, net);
  box.append(h('p', {}, `Lifecycle reads for the ${fmt(want.size)} transactions in trees (25 ids per request); ${fmt([...want.keys()].filter((t) => done.has(t)).length)} seen final. Example for the first batch:`));
  const b = M.contextBatches(want, { ...M.CONTEXT, head: hi })[0];
  if (b) box.append(h('pre', { class: 'req', text: M.curlOf(RPC_URL, { method: 'eth_getLogs', params: [{ ...M.contextFilter(net, b.txIds), fromBlock: M.hex(b.from), toBlock: M.hex(b.to) }] }) }));
  if (S.counts.skipped) box.append(h('p', { class: 'muted', text: `Skipped logs: ${Object.entries(S.skippedWhy).map(([k, v]) => `${v} × ${k}`).join('; ')}` }));
  box.append(h('p', { class: 'muted', text: 'Block times come from each log\'s blockTimestamp when the node sends it, otherwise from eth_getBlockByNumber. Declared messages come from getStoredTransactionDataLight on ConsensusDataBigRounds (found through the AddressManager), read only when you press the button on a tree.' }));
}

// ---- controls ----
const savePrefs = () => store.set(PREF_KEY, { net, win: winKey, studioHash });
const restart = (why) => { runId++; const wait = () => (busy ? setTimeout(wait, 150) : run(why)); wait(); };
function drawControls() {
  $('#net').replaceChildren(...Object.values(M.NETS).map((d) => h('button', { type: 'button', 'aria-pressed': String(d.key === net), text: d.name,
    onclick: () => { if (d.key === net) return; net = d.key; savePrefs(); drawControls(); shownTrees = PAGE; render(); restart('net'); } })));
  $('#win').hidden = isStudio();
  $('#win').replaceChildren(...Object.entries(M.WINDOWS).map(([k, w]) => h('button', { type: 'button', 'aria-pressed': String(k === winKey), title: `Last ${w.label}`, text: k,
    onclick: () => { if (k === winKey) return; winKey = k; savePrefs(); drawControls(); shownTrees = PAGE; render(); restart('window'); } })));
  $('#studioBox').hidden = !isStudio();
  $('#hash').value = studioHash;
  $('#examples').replaceChildren('Examples (recorded on studionet, 5 Dec 2026): ', ...STUDIO_EXAMPLES.map((x) => h('button', { type: 'button', title: x.hash, onclick: () => { studioHash = x.hash; $('#hash').value = x.hash; savePrefs(); studio = null; render(); restart('example'); } }, x.label)));
}
$('#refresh').addEventListener('click', () => run('manual'));
$('#readTree').addEventListener('click', () => { const v = $('#hash').value.trim().toLowerCase(); if (!M.isTxId(v)) { $('#hash').setCustomValidity('Enter a transaction hash: 0x followed by 64 hex characters.'); $('#hash').reportValidity(); return; } $('#hash').setCustomValidity(''); studioHash = v; savePrefs(); studio = null; render(); restart('hash'); });
$('#hash').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#readTree').click(); });
$('#theme').addEventListener('click', () => { const root = document.documentElement; const light = root.classList.contains('light') || (!root.classList.contains('dark') && matchMedia('(prefers-color-scheme: light)').matches); root.classList.toggle('light', !light); root.classList.toggle('dark', light); try { localStorage.setItem('theme', light ? 'dark' : 'light'); } catch { /* ignore */ } });
try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.classList.add(t); } catch { /* ignore */ }
$('#q').addEventListener('input', (e) => { F.q = e.target.value; shownTrees = PAGE; render(); });
$('#fShape').addEventListener('change', (e) => { F.shape = e.target.value; shownTrees = PAGE; render(); });
$('#moreTrees').addEventListener('click', () => { shownTrees += PAGE; renderTrees(); });
if (M.isTxId(qs.get('tx')) && !isStudio()) { F.q = qs.get('tx').toLowerCase(); $('#q').value = F.q; }

S.refresh = () => run('manual');
S.clearCache = () => { try { localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ } location.reload(); };
S.core = M; S.events = () => events; S.studioTree = () => studio; S.view = () => view;

// ---- start ----
try { $('#rpcName').textContent = new URL(RPC_URL).host; $('#studioName').textContent = new URL(STUDIO_URL).host; } catch { /* keep defaults */ }
drawControls();
if (loadCache()) { S.state = 'cached'; }
render(); renderFresh();
run('start');
setInterval(() => { if (!document.hidden && !isStudio()) run('timer'); else renderFresh(); }, REFRESH_MS);
