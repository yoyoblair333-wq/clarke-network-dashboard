// Penalty and Tribunal Explorer: browser entry. All decoding, lifecycle and rule logic lives in ./penalties/core.mjs and
// ./penalties/decode.mjs (unit-tested in node); this file loads data progressively and draws the page. Same loading
// pattern as messages.js.
import { encodeFunctionData, decodeFunctionResult } from 'viem';
import * as M from './penalties/core.mjs';

const qs = new URLSearchParams(location.search);
const RPC_URL = qs.get('rpc') || M.DEFAULT_RPC;
const CACHE_KEY = 'penalty-explorer-cache-v1';
const PREF_KEY = 'penalty-explorer-prefs';
const REFRESH_MS = 120000;
const MAX_EVENTS = 150000;
const MAX_SCAN_BLOCKS = 250000;
const TS_BUDGET = 120;

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return e; } },
};
const prefs = store.get(PREF_KEY, {}) || {};
let net = M.NETS[qs.get('net')] ? qs.get('net') : M.NETS[prefs.net] ? prefs.net : 'clarke';
let winKey = M.WINDOWS[qs.get('window')] ? qs.get('window') : M.WINDOWS[prefs.win] ? prefs.win : '7d';
let addr = M.isAddress(qs.get('addr')) ? qs.get('addr').toLowerCase() : null;

const S = {
  version: M.VERSION, abiCommit: M.SOURCE_COMMIT, rpc: RPC_URL, state: 'init', phase: 'starting', progress: null, head: null, headTime: null,
  views: {}, scanned: { from: null, to: null }, counts: { rawLogs: 0, decoded: 0, skipped: 0 }, skippedWhy: {}, errors: [], lastOkAt: null,
};
window.__penalties = S;
const fail = (where, e) => { const m = `${where}: ${e?.message || e}`; S.errors.push({ at: new Date().toISOString(), where, message: String(e?.message || e) }); if (S.errors.length > 50) S.errors.shift(); console.warn('[penalties]', m); return m; };
const rpc = M.createRpc({ url: RPC_URL });

let events = []; let time = new M.TimeIndex(); let lo = null; let hi = null;
const heads = {}; // dep -> { epoch, delay }
const profiles = new Map(); // `${dep}:${addr}` -> { pending, lastEnacted } | { error }
let busy = false; let runId = 0; let A = null;

// ---- DOM helpers (chain strings only go through textContent) ----
const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const fmt = (n, d = 0) => (n == null || !Number.isFinite(Number(n)) ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const short = (a, x = 6, y = 4) => (a ? `${a.slice(0, x)}…${a.slice(-y)}` : '–');
const clock = (ts) => (ts == null ? '–' : new Date(ts * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
function ago(ms) { if (ms == null) return '–'; const x = Math.max(0, Math.round(ms / 1000)); if (x < 90) return `${x} s ago`; if (x < 5400) return `${Math.round(x / 60)} min ago`; return `${fmt(x / 3600, 1)} h ago`; }
const pct = (x) => (x == null ? '–' : `${fmt(x * 100, 1)}%`);
const tag = (cls, text, title) => h('span', { class: `tag ${cls}`, title: title || null, text });
const vLink = (v) => (v ? h('span', {}, h('a', { class: 'mono', href: `penalties.html?addr=${v}&net=${net}`, title: v, text: short(v) }), ' ', h('a', { class: 'small', href: `validator.html?addr=${v}&net=${net}`, title: 'Validator profile', text: 'profile' })) : h('span', { class: 'muted', text: '–' }));
const evmLink = (hsh) => (hsh ? h('a', { class: 'mono small', href: `explorer.html#/tx/${hsh}`, title: `EVM transaction ${hsh}`, text: short(hsh, 10, 4) }) : '–');
const glLink = (tx) => (tx ? h('span', {}, h('a', { class: 'mono', href: `explorer.html#/gltx/${tx}/${net}`, title: `GenLayer transaction ${tx}`, text: short(tx, 10, 6) }), ' ', h('a', { class: 'small', href: `autopsy.html?tx=${tx}&net=${net}`, text: 'autopsy' })) : '–');
const td = (v, num) => h('td', { class: num ? 'num' : null }, v);
const empty = (tb, cols, text) => tb.replaceChildren(h('tr', {}, h('td', { colspan: cols, class: 'muted', text })));
const srcLink = () => h('a', { class: 'srclink', href: '#sources', title: 'The requests this number comes from', text: 'source' });

// ---- chain reads ----
function loadCache() { const c = M.unpackCache(store.get(CACHE_KEY)); if (!c || !c.events.length) return false; events = c.events; time = c.time; lo = c.lo; hi = c.hi; return true; }
function saveCache() {
  if (lo == null) return;
  if (events.length > MAX_EVENTS) { const cut = events[events.length - MAX_EVENTS].b; events = events.filter((e) => e.b > cut); lo = Math.max(lo, cut + 1); }
  let res = store.set(CACHE_KEY, M.packCache({ lo, hi, events, time, savedAt: Date.now() }));
  if (res !== true) { const cut = events[Math.floor(events.length / 2)]?.b ?? hi; events = events.filter((e) => e.b >= cut); lo = Math.max(lo, cut); res = store.set(CACHE_KEY, M.packCache({ lo, hi, events, time, savedAt: Date.now() })); if (res !== true) fail('cache', res); }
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
async function view(to, fn, args = []) {
  const out = await rpc.call('eth_call', [{ to, data: encodeFunctionData({ abi: M.VIEW_ABI, functionName: fn, args }) }, 'latest']);
  return decodeFunctionResult({ abi: M.VIEW_ABI, functionName: fn, data: out });
}
async function readHeads() {
  for (const dep of M.DEP_KEYS) {
    const d = M.DEPLOYMENTS[dep]; const r = heads[dep] || (heads[dep] = { epoch: null, delay: null });
    try { r.epoch = Number(await view(d.addresses.staking[0], 'epoch')); } catch (e) { fail(`${dep}.epoch()`, e); }
    try { r.delay = Number(await view(d.addresses.slash[0], 'delayInEpochs')); } catch (e) { fail(`${dep}.delayInEpochs()`, e); }
  }
  S.views = JSON.parse(JSON.stringify(heads));
}
async function readProfile() {
  if (!addr) return; const key = `${net}:${addr}`; if (profiles.has(key)) return;
  setPhase('reading this validator\'s pending slashes');
  const slash = M.DEPLOYMENTS[net].addresses.slash[0]; const p = {};
  try { const [epochs, amounts] = await view(slash, 'getSlashesPending', [addr]); p.pending = { epochs: epochs.map(String), amounts: amounts.map(String) }; } catch (e) { p.pendingError = String(e?.message || e).slice(0, 160); fail('getSlashesPending', e); }
  try { p.lastEnacted = String(await view(slash, 'lastEnactedEpoch', [addr])); } catch (e) { p.lastEnactedError = String(e?.message || e).slice(0, 160); fail('lastEnactedEpoch', e); }
  profiles.set(key, p);
}
async function runChain(id) {
  const alive = () => id === runId;
  setPhase('reading the chain head');
  const head = parseInt(await rpc.call('eth_blockNumber'), 16);
  if (!Number.isFinite(head)) throw new Error('eth_blockNumber: unexpected answer');
  const headTs = await blockTime(head); S.head = head; S.headTime = headTs; S.lastOkAt = Date.now();
  setPhase('reading the epoch and the slash delay'); await readHeads();
  const fromTs = windowFrom();
  if (hi != null && (head < hi || head - hi > MAX_SCAN_BLOCKS)) { events = []; time = new M.TimeIndex([[head, headTs]]); lo = hi = null; }
  if (hi == null) { lo = head + 1; hi = head; } else if (head > hi) {
    setPhase('reading new blocks');
    await M.scanRange(rpc, { from: hi + 1, to: head, filter: M.logFilter(), onChunk: ({ to, logs }) => { ingest(logs); hi = to; } });
    hi = head; render(); saveCache();
  }
  if (!alive()) return;
  let loTs = lo <= head ? await blockTime(Math.max(lo, M.SCAN_FLOOR)) : headTs;
  if (loTs > fromTs && lo > M.SCAN_FLOOR) {
    setPhase('scanning penalty events', 0); let n = 0;
    const res = await M.scanPenalties(rpc, { to: lo - 1, fromTs, maxBlocks: MAX_SCAN_BLOCKS, blockTime, keepGoing: alive,
      onLogs: ({ from, logs }) => { ingest(logs); n++; const lt = time.estimate(from); if (lt != null) setPhase('scanning penalty events', Math.min(99, Math.max(0, Math.round((100 * (headTs - lt)) / Math.max(1, headTs - fromTs))))); if (n % 4 === 0) render(); },
      onSegment: (seg) => { lo = seg.lo; loTs = seg.loTs; render(); saveCache(); } });
    if (!alive()) return;
    if (res.loTs != null && res.lo < lo) { lo = res.lo; loTs = res.loTs; }
    render(); saveCache();
  }
  if (!alive()) return;
  await readProfile();
  const need = [...new Set(events.filter((e) => e.b >= lo && e.ts == null && !time.has(e.b)).map((e) => e.b))].sort((x, y) => y - x).slice(0, TS_BUDGET);
  for (const b of need) { if (!alive()) return; try { await blockTime(b); } catch (e) { fail('blockTime', e); break; } }
  if (need.length) saveCache();
}
async function run() {
  if (busy) return; busy = true; const id = ++runId; $('#err').hidden = true; if (S.state !== 'ready') S.state = 'loading';
  try { await runChain(id); S.state = 'ready'; setPhase('idle'); render(); } catch (e) {
    const msg = fail('run', e); S.state = 'error';
    const box = $('#err'); box.hidden = false;
    box.textContent = `${e?.rateLimited ? 'The public RPC is rate-limiting this browser.' : 'The RPC did not answer.'} Showing whatever was already loaded; it retries on the next refresh. (${msg})`;
    setPhase('error'); render();
  } finally { busy = false; renderFresh(); }
}

// ---- analysis ----
function covered() { if (lo == null) return false; const t = time.estimate(lo); return t != null && (t <= windowFrom() || lo <= M.SCAN_FLOOR); }
function analyse() {
  const fromTs = windowFrom(); const tf = (b) => time.estimate(b);
  const inWin = events.filter((x) => x.dep === net && ((x.ts ?? tf(x.b)) ?? Infinity) >= fromTs);
  const firstB = inWin.length ? inWin[0].b : lo;
  const hd = heads[net] || {};
  return M.analyse(inWin, { dep: net, headEpoch: hd.epoch ?? null, viewDelay: hd.delay ?? null, lo: firstB, time: tf });
}

// ---- rendering ----
let lastRender = 0; let timer = null;
function render() {
  const now = Date.now(); if (now - lastRender < 350) { clearTimeout(timer); timer = setTimeout(render, 380); return; } lastRender = now;
  A = analyse(); S.summary = { dep: net, window: winKey, counts: A.counts, reading: M.windowReading(A), currentEpoch: A.currentEpoch, epochMismatch: A.epochMismatch };
  S.scanned = { from: lo, to: hi };
  if (S.state === 'init' && events.length) S.state = 'cached';
  renderProfile(); renderKpis(); renderReading(); renderValidators(); renderSlashes(); renderStrikes(); renderBans(); renderTribunals(); renderQuarantine(); renderDaily(); renderPolicy(); renderSources(); renderFresh();
}
function renderFresh() {
  const pill = $('#pill'); let cls = 'loading'; let label = 'Loading';
  if (S.phase === 'error') { cls = 'stale'; label = 'RPC error'; } else if (busy && S.phase !== 'idle') label = S.state === 'ready' ? 'Updating' : 'Loading';
  else if (S.state === 'ready') { cls = 'live'; label = 'Live'; } else if (S.state === 'cached') { cls = 'stale'; label = 'Saved copy'; }
  pill.className = `pill ${cls}`; $('#pillText').textContent = label;
  const d = $('#fDetail'); d.textContent = '';
  const item = (k, v) => d.append(h('span', {}, `${k} `, h('b', { text: v })), ' · ');
  if (S.head != null) item('Head block', fmt(S.head));
  if (heads[net]?.epoch != null) item('Epoch', fmt(heads[net].epoch));
  if (S.lastOkAt) item('Last answer', ago(Date.now() - S.lastOkAt));
  item('Requests', fmt(rpc.stats.requests));
  d.append(busy && S.phase !== 'idle' ? `Now: ${S.phase}` : `Auto-refresh every ${REFRESH_MS / 1000} s`);
  const fp = $('#fProg'); const show = busy && S.progress != null; fp.hidden = !show; if (show) { $('#prog').value = S.progress; $('#progText').textContent = `${S.progress}%`; }
  const c = $('#covered');
  if (lo == null || hi < lo) { c.textContent = 'Nothing scanned yet.'; return; }
  c.textContent = `Blocks ${fmt(lo)} to ${fmt(hi)} (${clock(time.estimate(lo))} to ${clock(time.estimate(hi))}). The ${M.WINDOWS[winKey].label} window starts ${clock(windowFrom())}: ${covered() ? 'fully covered' : 'partly covered so far; older blocks load on the next refresh'}. ${fmt(S.counts.decoded)} logs decoded${S.counts.skipped ? `, ${fmt(S.counts.skipped)} skipped as not ours` : ''}.`;
}
function kpi(k, v, sub) { return h('div', { class: 'kpi' }, h('div', { class: 'k' }, k, srcLink()), h('div', { class: 'v' }, v), h('div', { class: 's', text: sub })); }
function renderKpis() {
  const c = A.counts;
  $('#kpis').replaceChildren(
    kpi('Strikes', fmt(c.strikes), `${fmt(c.bans)} ban${c.bans === 1 ? '' : 's'} · ${fmt(c.banLifts)} removal${c.banLifts === 1 ? '' : 's'} · last ${M.WINDOWS[winKey].label} on ${M.NETS[net].name}`),
    kpi('Slashes pending', fmt(c.inDelay + c.due), `${fmt(c.inDelay)} in their delay · ${fmt(c.due)} due, waiting for a prime`),
    kpi('Slashes enforced', fmt(c.enforced), `${M.gen(c.enforcedSelf, 2)} GEN from self-stake · ${M.gen(c.enforcedDelegated, 2)} GEN from delegations`),
    kpi('Tribunals', fmt(c.tribunals), `${fmt(c.convicted)} convicted · ${fmt(c.released)} released · ${fmt(c.open)} open · ${fmt(c.tribunalsBeforeWindow)} started before the window`),
    kpi('Quarantine', fmt(c.quarantined), `entries · ${fmt(c.quarantineRemoved)} removals · ${fmt(c.judicial)} judicial events`),
    kpi('Lifecycle flags', fmt(c.flags), 'sequences the docs do not allow'),
  );
}
function renderReading() {
  const r = M.windowReading(A); const box = $('#reading'); box.className = `reading${r.holds ? '' : ' held'}`; box.textContent = '';
  box.append(h('p', {}, h('b', { text: `${M.NETS[net].name}, last ${M.WINDOWS[winKey].label}${covered() ? '' : ' (window not fully scanned yet)'}: ` }), r.text));
  const judged = Object.entries(r.judged).map(([k, n]) => `${k} ${n}`).join(', ');
  box.append(h('p', { class: 'small muted', text: `Sequences judged per rule: ${judged}. Pre-registered hypothesis: on a 7-day window every observed sequence fits the documented lifecycle (zero flags).${A.epochMismatch ? ` Note: epoch() at the head reads ${A.epochMismatch.headEpoch}, the last EpochAdvance in the window says ${A.epochMismatch.lastAdvance}.` : ''}${A.currentEpoch == null ? ' The epoch could not be read, so the delay and three-strike rules are not judged.' : ''}` }));
  const tb = $('#flagrows');
  if (!A.flags.length) return empty(tb, 4, 'No sequence breaks a documented rule in the window.');
  tb.replaceChildren(...A.flags.map((f) => h('tr', { class: 'flagrow' }, td(h('span', {}, h('b', { text: f.rule }), ' ', f.title, f.reading ? h('div', { class: 'small muted', text: `Depends on a reading: ${f.reading}` }) : null)), td(h('span', { class: 'small', text: f.detail })), td(h('code', { class: 'small', text: f.docs })),
    td(h('span', {}, ...f.refs.flatMap((x) => [h('div', { class: 'small' }, `block ${fmt(x.b)} `, x.e ? h('code', { text: x.e }) : '', ' ', evmLink(x.h))]))))));
}
function renderValidators() {
  const tb = $('#vrows'); const rows = A.validators;
  if (!rows.length) return empty(tb, 13, `No penalty events on ${M.NETS[net].name} in what has been scanned so far. That is a reading: no strike, ban, slash, quarantine or tribunal in these blocks.`);
  tb.replaceChildren(...rows.slice(0, 300).map((r) => h('tr', {}, td(vLink(r.v)), td(fmt(r.strikes), 1), td(h('span', { class: 'small mono', text: Object.entries(r.strikeEpochs).map(([e, n]) => `e${e}:${n}`).join(' ') || '–' })), td(fmt(r.bans), 1), td(fmt(r.pending), 1), td(r.due ? h('b', { text: fmt(r.due) }) : '0', 1), td(fmt(r.enforced), 1),
    td(M.gen(r.self, 2), 1), td(M.gen(r.delegated, 2), 1), td(fmt(r.tribunalsAsLeader), 1), td(r.quarantined || '–'), td(h('span', { class: 'small', text: r.judicial || '–' })), td(r.flags ? h('span', { class: 'flag', text: fmt(r.flags) }) : '0', 1))));
}
function slashClock(s) {
  if (s.state === 'enforced') return `applied in epoch ${s.applied?.epoch ?? s.enacted?.epoch ?? '–'} (due ${s.due ?? '–'})`;
  if (s.state === 'in delay') return `due at epoch ${s.due}: ${s.epochsLeft} epoch${s.epochsLeft === 1 ? '' : 's'} to go (${s.delaySource})`;
  if (s.state === 'due, not primed yet') return `due since epoch ${s.due}; anyone may call validatorPrime(${short(s.v)})${s.primedSinceDue ? ` · primed ${s.primedSinceDue}× since, without it` : ''}`;
  return 'epoch unknown: clock not computed';
}
function slashRow(s) {
  const st = s.state === 'enforced' ? 'fin' : s.state === 'in delay' ? 'acc' : s.state === 'due, not primed yet' ? 'warn' : 'unk';
  return h('tr', {}, td(vLink(s.v)), td(fmt(s.e), 1), td(tag(st, s.state)), td(h('span', { class: 'small clock', text: slashClock(s) })), td(s.recordedBeforeWindow ? h('span', { class: 'muted small', text: 'before window' }) : fmt(s.strikes.length), 1), td(s.recordedBeforeWindow ? '–' : fmt(Number(s.pctBps)), 1),
    td(s.self != null ? M.gen(s.self, 4) : '–', 1), td(s.delegated != null ? M.gen(s.delegated, 4) : '–', 1),
    td(s.delegatedShare != null ? pct(s.delegatedShare) : h('span', { class: 'muted small', title: 'slashing.mdx:36', text: '20% (docs)' }), 1), td(s.applied ? evmLink(s.applied.h) : s.enacted ? evmLink(s.enacted.h) : '–'));
}
function renderSlashes() {
  const tb = $('#srows'); const rows = A.slashes;
  if (!rows.length) return empty(tb, 10, 'No slash recorded or enforced in the window.');
  tb.replaceChildren(...rows.slice(0, 300).map(slashRow));
}
function renderStrikes() {
  const tb = $('#krows'); const rows = A.strikeRows;
  if (!rows.length) return empty(tb, 5, 'No strikes in the window.');
  tb.replaceChildren(...rows.slice(0, 300).map((r) => {
    const verdict = !r.judged ? tag('unk', 'not judged', 'The epoch began before the scanned blocks') : r.strikes >= 3 ? (r.bans ? tag('fin', 'three strikes, banned') : tag('bad', 'three strikes, no ban')) : r.bans ? tag('bad', 'banned before three') : tag('', `${r.strikes} of 3`);
    return h('tr', {}, td(vLink(r.v)), td(fmt(r.epoch), 1), td(fmt(r.strikes), 1), td(fmt(r.bans), 1), td(verdict));
  }));
}
function renderBans() {
  const tb = $('#brows'); const rows = [...A.bans.map((b) => ({ ...b, kind: 'ban' })), ...A.banLifts.map((b) => ({ ...b, kind: 'lift' }))].sort((x, y) => y.b - x.b);
  if (!rows.length) return empty(tb, 5, 'No bans or ban removals in the window.');
  tb.replaceChildren(...rows.slice(0, 300).map((b) => h('tr', {}, td(h('span', { title: `block ${b.b}`, text: clock(b.ts ?? time.estimate(b.b)) })), td(b.all ? h('span', { text: 'every validator' }) : vLink(b.v)), td(fmt(b.epoch), 1),
    td(b.kind === 'ban' ? h('span', {}, 'Banned for idleness', b.judged ? h('div', { class: 'small muted', text: `${b.strikesBefore} strike${b.strikesBefore === 1 ? '' : 's'} before it in epoch ${b.epoch}` }) : h('div', { class: 'small muted', text: 'strikes before it: epoch began before the window' })) : b.all ? 'All bans removed' : 'Ban removed'),
    td(b.kind === 'ban' ? h('span', { class: 'small' }, b.epoch != null ? `excluded through epoch ${b.epoch + 1} (docs)` : '', h('div', { class: 'muted small mono', text: `bannedAt ${b.bannedAt} · bannedUntil ${b.bannedUntil} (raw)` })) : ''))));
}
function step(cls, text, ref, extra) { return h('li', { class: cls }, text, ref ? h('span', { class: 'small muted' }, ` · block ${fmt(ref.b)} `, evmLink(ref.h)) : '', extra || ''); }
function renderTribunals() {
  const box = $('#tribunals'); const list = A.tribunals;
  $('#tsub').textContent = `One card per deterministic-violation case on ${M.NETS[net].name} in the last ${M.WINDOWS[winKey].label}: ${list.length} case${list.length === 1 ? '' : 's'}, ${A.counts.tribunalsBeforeWindow} of them started before the window. Newest first.`;
  if (!list.length) { box.replaceChildren(h('p', { class: 'muted', text: `No tribunal events in the window. That is a reading: no deterministic violation opened, voted on or settled a tribunal in these blocks. The tribunal view is tested on synthetic cases (npm test).` })); return; }
  box.replaceChildren(...list.slice(0, 60).map((c) => {
    const fl = A.flags.filter((f) => f.caseKey === c.key);
    const card = h('details', { class: 'case', open: list.length <= 4 ? true : null });
    card.append(h('summary', {}, glLink(c.tx), ` · tribunal #${c.index} · `, c.leader ? h('span', {}, 'leader ', vLink(c.leader)) : h('span', { class: 'muted', text: 'leader not in window' }), ' · ', tag(c.outcome === 'convicts' ? 'bad' : c.outcome === 'releases' ? 'fin' : 'warn', c.verdict ? c.verdict.name : c.stage), fl.length ? tag('bad', `${fl.length} flag${fl.length === 1 ? '' : 's'}`) : null));
    const ol = h('ol', { class: 'steps' });
    if (!c.startedInWindow) ol.append(step('wait', 'Started before the window: its opening is not in the scanned blocks, so it is shown on its own and the rules that need the opening are not judged.'));
    if (c.triggered) ol.append(step('ok', 'Triggered by the consensus phase that recorded the violation', c.triggered));
    if (c.started) ol.append(step('ok', 'Tribunal started', c.started));
    if (c.started) ol.append(c.restriction.length ? step('ok', `Judicial restriction at opening: ${c.restriction.map((x) => M.KINDS[x.e].label).join(', ')}`, c.restriction[0]) : step('bad', 'No judicial restriction in the opening transaction (T1)'));
    if (c.init.length) { const last = c.init[c.init.length - 1]; ol.append(step('ok', `Electorate materialised in ${c.init.length} page${c.init.length === 1 ? '' : 's'}: ${last.electorateCursor} of ${last.electorateCount} electorate, ${last.originalCursor} of ${last.originalCount} original jurors`, last)); }
    if (c.ready) ol.append(step('ok', `Electorate frozen: quorum snapshot ${c.ready.quorum}`, c.ready));
    if (c.commits.length || c.committing.length) ol.append(step('ok', `${c.commits.length} vote${c.commits.length === 1 ? '' : 's'} committed${c.committing.length ? ` (${c.committing.length} committing notice${c.committing.length === 1 ? '' : 's'})` : ''}`, c.commits[0] || c.committing[0], h('div', { class: 'small mono', text: c.commits.map((x) => short(x.v)).join(' ') })));
    if (c.commitClosed) ol.append(step('ok', 'Commit window closed', c.commitClosed));
    if (c.reveals.length) ol.append(step('ok', `${c.reveals.length} vote${c.reveals.length === 1 ? '' : 's'} revealed${c.ready ? ` against a frozen quorum of ${c.ready.quorum}` : ''}`, c.reveals[0], h('div', { class: 'small mono', text: c.reveals.map((x) => `${short(x.v)}=${x.voteType}`).join(' ') }), h('div', { class: 'small muted', text: 'vote numbers are shown raw: the docs name Agree and Disagree but give no numbers' })));
    if (c.verdict) ol.append(step(c.verdict.name === 'MajorityDisagree' ? 'bad' : 'ok', `Verdict: ${c.verdict.name} (result ${c.verdict.result})`, c.verdict));
    else ol.append(step('wait', `No verdict yet: ${clock(c.started?.ts ?? time.estimate(c.firstB))} opened, ${ago(S.headTime && (c.started?.ts ?? time.estimate(c.firstB)) ? (S.headTime - (c.started?.ts ?? time.estimate(c.firstB))) * 1000 : null)} before the head`));
    if (c.policy) ol.append(step('ok', `Slash policy captured: leader ${c.policy.leaderRate} bps, validators ${c.policy.validatorRate} bps`));
    for (const j of c.convictions) ol.append(step('bad', M.KINDS[j.e].label, j));
    for (const j of c.release) ol.append(step('ok', `${M.KINDS[j.e].label}${j.restored != null ? ` (restored: ${j.restored})` : ''}`, j));
    if (c.settleQueued) ol.append(step('ok', 'Settlement queued', c.settleQueued));
    if (c.settled) ol.append(step('ok', 'Settlement completed', c.settled));
    for (const f of fl) ol.append(step('bad', `${f.rule}: ${f.detail}`));
    card.append(ol);
    return card;
  }));
}
function renderQuarantine() {
  const tb = $('#qrows');
  const rows = [
    ...A.quarantine.flatMap((q) => [q.in && { b: q.in.b, ts: q.in.ts, v: q.v, epoch: q.in.epoch, e: 'Quarantined', d: `quarantinedAt ${q.quarantinedAt}${q.out ? '' : ' · still in at the end of the window'}`, h: q.in.h }, q.out && { b: q.out.b, ts: q.out.ts, v: q.v, epoch: q.out.epoch, e: 'Quarantine removed', d: q.enteredBeforeWindow ? 'entered before the window' : '', h: q.out.h }].filter(Boolean)),
    ...A.judicial.map((j) => ({ b: j.b, ts: j.ts, v: j.v, epoch: j.epoch, e: M.KINDS[j.e].label, d: [j.tx ? `transaction ${short(j.tx, 10, 6)}` : '', j.restored != null ? `restored ${j.restored}` : '', j.accusedAtEpoch != null ? `accused at epoch ${j.accusedAtEpoch}` : '', j.cleared != null ? `${j.cleared} causes cleared` : ''].filter(Boolean).join(' · '), h: j.h })),
  ].sort((x, y) => y.b - x.b);
  if (!rows.length) return empty(tb, 5, 'No quarantine or judicial events in the window.');
  tb.replaceChildren(...rows.slice(0, 300).map((r) => h('tr', {}, td(h('span', { title: `block ${r.b}`, text: clock(r.ts ?? time.estimate(r.b)) })), td(vLink(r.v)), td(fmt(r.epoch), 1), td(r.e), td(h('span', { class: 'small' }, r.d, ' ', evmLink(r.h))))));
}
function renderDaily() {
  const rows = M.daily(A, events.filter((x) => ((x.ts ?? time.estimate(x.b)) ?? Infinity) >= windowFrom()), { time: (b) => time.estimate(b) });
  if (!rows.length) return empty($('#drows'), 7, 'No penalty events in the window.');
  $('#drows').replaceChildren(...rows.map((d) => h('tr', {}, td(d.day), td(fmt(d.strikes), 1), td(fmt(d.bans), 1), td(fmt(d.enforced), 1), td(fmt(d.tribunalEvents), 1), td(fmt(d.quarantine), 1), td(fmt(d.judicial), 1))));
}
function renderPolicy() {
  const p = A.policy; const box = $('#policy'); box.textContent = '';
  const dl = h('dl', { class: 'facts' });
  const row = (k, v) => dl.append(h('dt', { text: k }), h('dd', { text: v }));
  row('Slash delay at the head (delayInEpochs())', p.viewDelay == null ? 'not read' : `${p.viewDelay} epochs`);
  row('Docs', '2 epochs (slashing.mdx:40)');
  row('Epoch at the head (epoch())', heads[net]?.epoch == null ? 'not read' : String(heads[net].epoch));
  for (const e of p.epochPolicies) row(`Captured for epoch ${e.epoch}`, `delay ${e.delay}, max ${e.maxPerEpoch} per epoch`);
  if (p.percentages) row('Slash percentages set', `idleness ${p.percentages.idleness}, violation validator ${p.percentages.deterministicViolationValidator}, leader ${p.percentages.deterministicViolationLeader}, max ${p.percentages.maxPerEpoch}`);
  if (p.governanceDelay) row('Governance delay set', String(p.governanceDelay.delay));
  if (p.banPeriod) row('Ban period set', String(p.banPeriod.banPeriod));
  box.append(dl, h('p', { class: 'small muted', text: 'Percentages are shown as the contract emits them; the docs give 1% for idleness, 5% for a convicted leader, 1% for other responsible validators and a 10% per-epoch cap (slashing.mdx:31-34).' }));
}
function renderProfile() {
  const box = $('#profile'); $('#clearAddr').hidden = !addr; $('#addr').value = addr || '';
  if (!addr) { box.hidden = true; return; }
  box.hidden = false; const P = M.validatorPenalties(A, addr, profiles.get(`${net}:${addr}`) || {}); const pv = profiles.get(`${net}:${addr}`) || {};
  const body = $('#profileBody'); body.textContent = '';
  body.append(h('h2', {}, 'Validator ', h('span', { class: 'mono', text: addr }), ` on ${M.NETS[net].name}`));
  const s = P.summary;
  body.append(h('p', { class: 'sub' }, s ? `${s.strikes} strike${s.strikes === 1 ? '' : 's'}, ${s.bans} ban${s.bans === 1 ? '' : 's'}, ${s.pending + s.due} slash${s.pending + s.due === 1 ? '' : 'es'} pending, ${s.enforced} enforced, ${s.tribunalsAsLeader} tribunal${s.tribunalsAsLeader === 1 ? '' : 's'} as accused leader, ${s.tribunalVotes} as voter, ${s.flags} flag${s.flags === 1 ? '' : 's'} in the last ${M.WINDOWS[winKey].label}.` : `No penalty event names this validator in the last ${M.WINDOWS[winKey].label}. That is a reading.`, ' ', h('a', { href: `validator.html?addr=${addr}&net=${net}`, text: 'Full validator profile' })));
  const del = P.delegators;
  body.append(h('div', { class: 'reading' }, h('p', {}, h('b', { text: 'For delegators. ' }),
    `The docs take a percentage slash 80% from the validator's self-stake and 20% from delegated stake (slashing.mdx:36). ${del.pendingCount ? `${del.pendingCount} slash${del.pendingCount === 1 ? ' is' : 'es are'} pending against this validator; delegations carry 20% of each when it is applied.` : 'No slash recorded in the window is pending against this validator.'} ${del.observedShare != null ? `In the slashes applied in the window, delegations carried ${pct(del.observedShare)} (${M.gen(del.observedDelegated, 4)} of ${M.gen((BigInt(del.observedSelf) + BigInt(del.observedDelegated)).toString(), 4)} GEN).` : ''}`)));
  const pend = pv.pending ? (pv.pending.epochs.length ? pv.pending.epochs.map((e, k) => `epoch ${e}: ${pv.pending.amounts[k]}`).join(' · ') : 'none') : pv.pendingError ? `not read (${pv.pendingError})` : 'reading…';
  body.append(h('p', { class: 'small' }, h('b', { text: 'Straight from the Slash contract: ' }), `getSlashesPending → ${pend} (raw values) · lastEnactedEpoch → ${pv.lastEnacted ?? pv.lastEnactedError ?? 'reading…'}`));
  if (P.slashes.length) body.append(h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ...['Validator', 'Epoch', 'State', 'Clock', 'Strikes', 'Rate (bps)', 'From self', 'From delegations', "Delegations' share", 'Applied in'].map((x) => h('th', { scope: 'col', text: x })))), h('tbody', {}, ...P.slashes.map(slashRow)))));
  const hist = [...P.strikes.map((x) => ({ b: x.b, h: x.h, t: `Strike in epoch ${x.epoch} (transaction ${short(x.tx, 10, 4)}, status ${x.status})` })), ...P.bans.map((x) => ({ b: x.b, h: x.h, t: `Banned in epoch ${x.epoch}` })), ...P.banLifts.map((x) => ({ b: x.b, h: x.h, t: x.all ? 'All bans removed' : 'Ban removed' })),
    ...P.quarantine.flatMap((q) => [q.in && { b: q.in.b, h: q.in.h, t: 'Quarantined' }, q.out && { b: q.out.b, h: q.out.h, t: 'Quarantine removed' }].filter(Boolean)), ...P.judicial.map((j) => ({ b: j.b, h: j.h, t: M.KINDS[j.e].label })),
    ...P.tribunalsAsLeader.map((c) => ({ b: c.firstB, h: c.started?.h, t: `Accused leader in tribunal #${c.index} on ${short(c.tx, 10, 4)}: ${c.verdict ? c.verdict.name : c.stage}` })),
    ...P.tribunalVotes.map((c) => ({ b: c.firstB, h: null, t: `Voted in tribunal #${c.index} on ${short(c.tx, 10, 4)}` })), ...P.flags.map((f) => ({ b: f.refs[0]?.b ?? 0, h: f.refs[0]?.h, t: `Flag ${f.rule}: ${f.detail}` }))].sort((x, y) => y.b - x.b);
  if (hist.length) body.append(h('details', { open: true }, h('summary', { text: `Every penalty event (${hist.length})` }), h('ul', {}, ...hist.map((x) => h('li', { class: 'small' }, `block ${fmt(x.b)}: ${x.t} `, x.h ? evmLink(x.h) : '')))));
}
function renderSources() {
  const box = $('#srcList'); box.textContent = '';
  const d = M.DEPLOYMENTS[net];
  box.append(h('h3', { text: `${M.NETS[net].name} (chain 4221)` }));
  box.append(h('p', {}, `Contracts (genlayer-networks ${M.SOURCE_COMMIT.slice(0, 7)}, ${d.folder}): TribunalAppeal `, h('span', { class: 'mono', text: d.addresses.tribunal[0] }), ', Idleness ', h('span', { class: 'mono', text: d.addresses.idleness[0] }), ', Slash ', h('span', { class: 'mono', text: d.addresses.slash[0] }), ', Staking ', h('span', { class: 'mono', text: d.addresses.staking[0] }), ' (and StakingBan ', h('span', { class: 'mono', text: d.addresses.staking[1] }), '), ConsensusMain ', h('span', { class: 'mono', text: d.addresses.main[0] }), ', and the four phase contracts.'));
  box.append(h('p', { text: 'Head reads:' }));
  box.append(h('pre', { class: 'req', text: M.curlOf(RPC_URL, { method: 'eth_call', params: [{ to: d.addresses.staking[0], data: encodeFunctionData({ abi: M.VIEW_ABI, functionName: 'epoch' }) }, 'latest'] }) }));
  box.append(h('pre', { class: 'req', text: M.curlOf(RPC_URL, { method: 'eth_call', params: [{ to: d.addresses.slash[0], data: encodeFunctionData({ abi: M.VIEW_ABI, functionName: 'delayInEpochs' }) }, 'latest'] }) }));
  if (addr) box.append(h('pre', { class: 'req', text: M.curlOf(RPC_URL, { method: 'eth_call', params: [{ to: d.addresses.slash[0], data: encodeFunctionData({ abi: M.VIEW_ABI, functionName: 'getSlashesPending', args: [addr] }) }, 'latest'] }) }));
  if (lo == null) { box.append(h('p', { class: 'muted', text: 'Nothing scanned yet.' })); return; }
  box.append(h('p', {}, `Window scan over blocks ${fmt(lo)} to ${fmt(hi)} (both deployments in one filter), split into ranges by the shared scanner; the same request for the whole range:`));
  box.append(h('pre', { class: 'req', text: M.curlOf(RPC_URL, M.windowRequest(lo, hi)) }));
  if (S.counts.skipped) box.append(h('p', { class: 'muted', text: `Skipped logs: ${Object.entries(S.skippedWhy).map(([k, v]) => `${v} × ${k}`).join('; ')}` }));
  if (S.errors.length) box.append(h('p', { class: 'muted', text: `Errors: ${S.errors.slice(-5).map((e) => `${e.where}: ${e.message}`).join('; ')}` }));
}
function renderRules() {
  $('#rulelist').replaceChildren(...Object.entries(M.RULES).map(([k, r]) => h('li', {}, h('b', { text: `${k} ${r.title}. ` }), `The docs: ${r.text} (`, h('code', { text: r.docs }), ').')));
}

// ---- controls ----
const savePrefs = () => store.set(PREF_KEY, { net, win: winKey });
const restart = () => { runId++; const wait = () => (busy ? setTimeout(wait, 150) : run()); wait(); };
const setUrl = () => { const u = new URL(location.href); u.searchParams.set('net', net); if (addr) u.searchParams.set('addr', addr); else u.searchParams.delete('addr'); history.replaceState(null, '', u); };
function drawControls() {
  $('#net').replaceChildren(...Object.values(M.NETS).map((d) => h('button', { type: 'button', 'aria-pressed': String(d.key === net), text: d.name,
    onclick: () => { if (d.key === net) return; net = d.key; savePrefs(); setUrl(); drawControls(); render(); restart(); } })));
  $('#win').replaceChildren(...Object.entries(M.WINDOWS).map(([k, w]) => h('button', { type: 'button', 'aria-pressed': String(k === winKey), title: `Last ${w.label}`, text: k,
    onclick: () => { if (k === winKey) return; winKey = k; savePrefs(); drawControls(); render(); restart(); } })));
}
$('#refresh').addEventListener('click', () => run());
$('#showAddr').addEventListener('click', () => { const v = $('#addr').value.trim(); if (!M.isAddress(v)) { $('#addr').setCustomValidity('Enter a validator address: 0x followed by 40 hex characters.'); $('#addr').reportValidity(); return; } $('#addr').setCustomValidity(''); addr = v.toLowerCase(); setUrl(); render(); readProfile().then(render).catch((e) => fail('profile', e)).finally(() => setPhase('idle')); });
$('#addr').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#showAddr').click(); });
$('#clearAddr').addEventListener('click', () => { addr = null; setUrl(); render(); });
$('#csv').addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([M.flagsCsv(A.flags)], { type: 'text/csv' })); a.download = `penalty-flags-${net}-${winKey}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); });
$('#theme').addEventListener('click', () => { const root = document.documentElement; const light = root.classList.contains('light') || (!root.classList.contains('dark') && matchMedia('(prefers-color-scheme: light)').matches); root.classList.toggle('light', !light); root.classList.toggle('dark', light); try { localStorage.setItem('theme', light ? 'dark' : 'light'); } catch { /* ignore */ } });
try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.classList.add(t); } catch { /* ignore */ }
S.refresh = () => run();
S.clearCache = () => { try { localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ } location.reload(); };
S.core = M; S.events = () => events; S.analysis = () => A;

// ---- start ----
try { $('#rpcName').textContent = new URL(RPC_URL).host; } catch { /* keep default */ }
drawControls(); renderRules();
if (loadCache()) S.state = 'cached';
render(); renderFresh();
run();
setInterval(() => { if (!document.hidden) run(); else renderFresh(); }, REFRESH_MS);
