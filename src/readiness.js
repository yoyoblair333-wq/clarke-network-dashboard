// Mainnet Readiness Scorecard: browser entry. All scoring lives in ./readiness/core.mjs (unit-tested in node); this file
// reads the chain progressively, hands the data to the other pages' own decoders and aggregators, and draws the page.
// Read-only: it never asks for a wallet.
import { encodeFunctionData, decodeFunctionResult } from 'viem';
import ABIS from '../abis.json';
import * as C from './consensus/core.mjs';
import * as K from './chooser/core.mjs';
import { decodeMainLog, CONTEXT_TOPICS } from './validator/core.mjs';
import { scanBack } from './appeals/core.mjs';
import * as R from './readiness/core.mjs';

const VERSION = '1.0.0';
const qs = new URLSearchParams(location.search);
const RPC_URL = qs.get('rpc') || K.DEFAULT_RPC;
const CACHE_KEY = 'readiness-cache-v1';
const OWNER_KEY = 'readiness-owners-v1';
const OWNER_TTL = 24 * 3600 * 1000;
const REFRESH_MS = 5 * 60 * 1000;
const MAX_WINDOW_BLOCKS = 250000; // consensus blocks scanned per run at most
const MAX_HEADERS = 400; // block headers per run for exact durations (100 s at 4 a second); later refreshes add more
const MAX_CACHED_EVENTS = 60000;
const WIN = { '6h': C.WINDOWS['6h'], '24h': C.WINDOWS['24h'], '3d': C.WINDOWS['3d'] };

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return e; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

// ---- state, published as window.__readiness for live checks ------------------------------------------
const S = {
  version: VERSION, rpc: RPC_URL, chainId: K.CHAIN_ID,
  dep: K.DEPLOYMENTS[qs.get('net')] ? qs.get('net') : 'bradbury', win: WIN[qs.get('window')] ? qs.get('window') : '24h',
  state: 'loading', phase: 'starting', head: null, headTime: null, lastOkAt: null, lastRun: null,
  coverage: {}, counts: { rpcRequests: 0, rpcRetries: 0, rateLimited: 0, batchItems: 0, stakingEvents: 0, strikes: 0, consensusEvents: 0, headers: 0 },
  errors: [], scorecard: null,
};
window.__readiness = S;
const fail = (where, e) => { S.errors.push({ at: new Date().toISOString(), where, message: String(e?.message || e) }); if (S.errors.length > 40) S.errors.shift(); console.warn('[readiness]', where, e); };

const rpc = C.createRpc({ url: RPC_URL, onEvent: () => sync() });
// Batches of 10 every 2.5 s: 4 calls a second, the same budget as the single-call client (240 a minute, under 300).
const batcher = K.createBatcher({ url: RPC_URL, single: (m, p) => rpc.call(m, p), size: 10, pace: 2500 });
function sync() {
  Object.assign(S.counts, { rpcRequests: rpc.stats.requests + batcher.stats.batches, rpcRetries: rpc.stats.retries + batcher.stats.retries, rateLimited: rpc.stats.rateLimited, batchItems: batcher.stats.items });
  if (rpc.stats.lastOkAt) S.lastOkAt = rpc.stats.lastOkAt;
}

// ---- data held in memory, per deployment -------------------------------------------------------------
const views = {};
let owners = store.get(OWNER_KEY, {}) || {};
const blank = () => ({ staking: [], stakingRange: null, cons: null });
let data = { bradbury: blank(), clarke: blank(), strikes: [], strikesRange: null };
(function loadCache() {
  const c = store.get(CACHE_KEY);
  if (!c || c.v !== 1 || c.chain !== K.CHAIN_ID) return;
  try {
    for (const dep of ['bradbury', 'clarke']) {
      const d = c[dep]; if (!d) continue;
      data[dep].staking = K.unpackEvents(d.staking); data[dep].stakingRange = d.stakingRange || null;
      const u = d.cons && C.unpackCache(d.cons.pack);
      if (u) data[dep].cons = { lo: u.lo, hi: u.hi, events: u.events, time: u.time, loTs: d.cons.loTs ?? null, complete: !!d.cons.complete };
    }
    data.strikes = K.unpackEvents(c.strikes); data.strikesRange = c.strikesRange || null;
  } catch (e) { fail('cache', e); data = { bradbury: blank(), clarke: blank(), strikes: [], strikesRange: null }; }
})();
function saveCache() {
  const pack = (dep) => {
    const d = data[dep]; const cons = d.cons && d.cons.events.length <= MAX_CACHED_EVENTS
      ? { loTs: d.cons.loTs, complete: d.cons.complete, pack: C.packCache({ lo: d.cons.lo, hi: d.cons.hi, events: d.cons.events, time: d.cons.time, savedAt: Date.now() }) } : null;
    return { staking: K.packEvents(d.staking), stakingRange: d.stakingRange, cons };
  };
  const doc = { v: 1, chain: K.CHAIN_ID, savedAt: Date.now(), bradbury: pack('bradbury'), clarke: pack('clarke'), strikes: K.packEvents(data.strikes), strikesRange: data.strikesRange };
  let r = store.set(CACHE_KEY, doc);
  if (r !== true) { doc.bradbury.cons = null; doc.clarke.cons = null; r = store.set(CACHE_KEY, doc); } // quota: keep the staking side
  if (r !== true) fail('cache', r);
}

// ---- DOM helpers (chain strings only ever go through textContent) ------------------------------------
const $ = (s) => document.querySelector(s);
const SVGNS = 'http://www.w3.org/2000/svg';
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids.flat()) if (kid != null && kid !== false && kid !== '') el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const fmt = (n, d = 0) => (n == null || !Number.isFinite(n) ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const ago = (ms) => { const x = Math.max(0, Math.round(ms / 1000)); return x < 90 ? `${x} s ago` : x < 5400 ? `${Math.round(x / 60)} min ago` : x < 172800 ? `${(x / 3600).toFixed(1)} h ago` : `${Math.round(x / 86400)} days ago`; };
const when = (ts) => (ts == null ? '–' : new Date(ts * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
const GLYPH = { goal: '✓', near: '◕', progress: '◑', early: '◔', pending: '○' };

// ---- chain reads -----------------------------------------------------------------------------------------
const enc = (to, abi, fn, args = []) => ({ method: 'eth_call', params: [{ to, data: encodeFunctionData({ abi, functionName: fn, args }) }, 'latest'], abi, fn });
const dec = (c, out) => decodeFunctionResult({ abi: c.abi, functionName: c.fn, data: out });
async function callMany(calls) {
  const res = await batcher.run(calls.map((c) => ({ method: c.method, params: c.params }))); sync();
  return res.map((r, k) => { if (r.error) return { error: r.error }; try { return { value: dec(calls[k], r.result) }; } catch (e) { return { error: String(e.message || e) }; } });
}
const SA = ABIS.stakingAbi; const WA = ABIS.walletAbi;

/** The same staking views the chooser reads (validatorsJoinedCount, getValidatorsJoined, validatorView, selectableValidators,
 *  epoch) plus owner() of each validator wallet, the chooser's operator grouping. */
async function loadViews(depKey, alive) {
  const dep = K.DEPLOYMENTS[depKey]; const st = dep.staking;
  setPhase(`reading ${dep.name} staking views`);
  const head = await callMany([enc(st, SA, 'validatorsJoinedCount'), enc(st, SA, 'epoch'), enc(st, SA, 'selectableValidators')]);
  if (head[0].error) throw new Error(`${dep.name}: validatorsJoinedCount failed (${head[0].error})`);
  if (head[2].error) fail(`${depKey}.selectableValidators`, head[2].error);
  const count = Number(head[0].value);
  const pages = []; for (let i = 0; i < count; i += 100) pages.push(enc(st, SA, 'getValidatorsJoined', [BigInt(i), 100n]));
  const joined = (await callMany(pages)).flatMap((r, k) => { if (r.error) { fail(`${depKey}.getValidatorsJoined#${k}`, r.error); return []; } return r.value.map((a) => a.toLowerCase()); });
  if (!alive()) return;
  setPhase(`reading ${joined.length} ${dep.name} validators`);
  const per = await callMany(joined.map((a) => enc(st, SA, 'validatorView', [a])));
  const now = Date.now(); const need = joined.filter((a) => !owners[a] || now - owners[a].t > OWNER_TTL);
  if (need.length) {
    setPhase(`reading ${need.length} validator-wallet owners`);
    const shared = store.get('chooser-ids-v1', {}) || {}; // the chooser's identity cache, read-only: same owner() read
    const still = need.filter((a) => { const x = shared[a]; if (x && x.o && now - x.t < OWNER_TTL) { owners[a] = { t: x.t, o: x.o }; return false; } return true; });
    const res = still.length ? await callMany(still.map((a) => enc(a, WA, 'owner'))) : [];
    still.forEach((a, k) => { if (res[k].value) owners[a] = { t: now, o: String(res[k].value).toLowerCase() }; else fail(`owner(${a.slice(0, 10)}…)`, res[k].error); });
    store.set(OWNER_KEY, owners);
  }
  const sel = head[2].error ? null : new Set(head[2].value.map((a) => a.toLowerCase()));
  const failed = per.filter((r) => r.error).length; if (failed) fail(`${depKey}.validatorView`, `${failed} of ${per.length} reads failed`);
  views[depKey] = { at: Date.now(), epoch: head[1].error ? null : Number(head[1].value), selectableKnown: !!sel,
    validators: joined.map((a, k) => ({ addr: a, vStake: per[k].value?.vStake ?? 0n, dStake: per[k].value?.dStake ?? 0n, owner: owners[a]?.o || null, selectable: sel ? sel.has(a) : false })) };
}

/** Block timestamp reader bound to one deployment's time index (the appeals page's scanBack asks one per segment edge). */
const blockTimeFor = (d) => async (n) => {
  const known = d.time.exact(n); if (known != null) return known;
  const b = await rpc.call('eth_getBlockByNumber', [C.hex(n), false]); sync();
  const ts = b && parseInt(b.timestamp, 16); if (!Number.isFinite(ts)) throw new Error(`block ${n}: no timestamp`);
  d.time.set(n, ts); return ts;
};

/** Staking events (this deployment, whole history) and idleness strikes (any contract), with the chooser's scanner. */
async function scanStaking(depKey, head, alive) {
  const dep = K.DEPLOYMENTS[depKey]; const d = data[depKey];
  const from = d.stakingRange ? d.stakingRange[1] + 1 : K.SCAN_FLOOR;
  if (from <= head) {
    setPhase(`scanning ${dep.name} staking events`);
    await K.scanRange(rpc, { from, to: head, size: 8000, filter: { address: dep.staking, topics: [K.STAKING_TOPICS] }, onChunk: ({ to, logs }) => {
      K.mergeById(d.staking, logs.map(K.decodeStakingLog).filter((x) => x && x.dep === depKey));
      d.stakingRange = [d.stakingRange ? d.stakingRange[0] : from, to]; setPhase(`scanning ${dep.name} staking events (block ${fmt(to)} of ${fmt(head)})`); return alive();
    } });
  }
  const kFrom = data.strikesRange ? data.strikesRange[1] + 1 : K.SCAN_FLOOR;
  if (kFrom <= head && alive()) {
    setPhase('scanning idleness strikes');
    await K.scanRange(rpc, { from: kFrom, to: head, size: 8000, filter: { topics: [[K.STRIKE_TOPIC]] }, onChunk: ({ to, logs }) => {
      K.mergeById(data.strikes, logs.map(K.decodeStrikeLog).filter(Boolean)); data.strikesRange = [data.strikesRange ? data.strikesRange[0] : kFrom, to]; return alive();
    } });
  }
}

/** Consensus events of this deployment for the window: forward from the cached top, then back (appeals page's scanBack). */
async function scanConsensus(depKey, head, headTs, alive) {
  const dep = K.DEPLOYMENTS[depKey]; const fromTs = headTs - WIN[S.win].sec;
  const filter = { address: dep.main, topics: [CONTEXT_TOPICS] };
  let d = data[depKey].cons;
  if (d && head - d.hi > MAX_WINDOW_BLOCKS) d = null; // too far behind: start over
  if (!d) d = data[depKey].cons = { lo: head + 1, hi: head, events: [], time: new C.TimeIndex(), loTs: null, complete: false };
  d.time.set(head, headTs);
  const ingest = (logs) => { const out = []; for (const l of logs) { const ev = decodeMainLog(l); if (!ev) continue; if (ev.ts != null) { d.time.set(ev.b, ev.ts); delete ev.ts; } delete ev.dep; out.push(ev); } C.mergeEvents(d.events, out); S.counts.consensusEvents = d.events.length; };
  let budget = MAX_WINDOW_BLOCKS;
  if (d.loTs == null) { d.lo = head + 1; d.hi = head; d.events = []; } // nothing usable yet: scan back from the head
  else if (d.hi < head) {
    setPhase(`catching up on ${dep.name} consensus (${fmt(head - d.hi)} new blocks)`);
    const start = d.hi + 1;
    await K.scanRange(rpc, { from: start, to: head, filter, onChunk: ({ to, logs }) => { ingest(logs); d.hi = to; return alive(); } });
    budget -= d.hi - start + 1;
  }
  if (alive() && (d.loTs == null || d.loTs > fromTs) && d.lo > K.SCAN_FLOOR) {
    setPhase(`scanning ${dep.name} consensus for the last ${WIN[S.win].label}`);
    const r = await scanBack(rpc, { to: d.lo - 1, fromTs, blockTime: blockTimeFor(d), maxBlocks: Math.max(20000, budget), filter, keepGoing: alive,
      onLogs: ({ logs }) => ingest(logs),
      onSegment: ({ lo, loTs }) => { d.lo = lo; d.loTs = loTs; setPhase(`scanning ${dep.name} consensus: back to ${when(loTs)}`); renderCov(); } });
    if (r.lo <= d.lo) { d.lo = r.lo; if (r.loTs != null) d.loTs = r.loTs; }
  }
  d.complete = d.loTs != null && d.loTs <= fromTs;
  // Keep one extra hour before the window so rounds that started just before it still have their committee.
  const keepFrom = fromTs - 3600;
  if (d.loTs != null && d.loTs < keepFrom && d.events.length) {
    const cut = d.events.findIndex((e) => (d.time.estimate(e.b) ?? Infinity) >= keepFrom);
    if (cut > 0) { const b = d.events[cut].b; d.events = d.events.slice(cut); d.lo = b; d.loTs = d.time.estimate(b); }
  }
  return d;
}

async function fetchHeaders(d, blocks, alive) {
  const list = blocks.slice(0, MAX_HEADERS); if (!list.length) return;
  setPhase(`reading ${list.length} block timestamps for exact timings`);
  for (let k = 0; k < list.length && alive(); k += 10) {
    const part = list.slice(k, k + 10);
    const res = await batcher.run(part.map((n) => ({ method: 'eth_getBlockByNumber', params: [C.hex(n), false] }))); sync();
    res.forEach((r, j) => { const ts = r.result && parseInt(r.result.timestamp, 16); if (Number.isFinite(ts)) { d.time.set(part[j], ts); S.counts.headers++; } });
    setPhase(`reading block timestamps (${Math.min(k + 10, list.length)} of ${list.length})`);
  }
}

// ---- model -------------------------------------------------------------------------------------------------
let agg = null;
function aggregateWindow() {
  const d = data[S.dep].cons; if (!d || !S.headTime) { agg = null; return null; }
  const w = WIN[S.win]; const toTs = S.headTime + 1; let fromTs = S.headTime - w.sec;
  if (!d.complete && d.loTs != null) fromTs = Math.max(fromTs, d.loTs); // partial: score only what is covered
  if (d.loTs == null || toTs - fromTs < 600) { agg = null; return null; }
  agg = C.aggregate(d.events, { time: d.time, fromTs, toTs, bucketSec: w.bucketSec, epoch: views[S.dep]?.epoch ?? null });
  return agg;
}
function coveredLabel() {
  const d = data[S.dep].cons; const w = WIN[S.win];
  if (!d || d.complete || d.loTs == null || !S.headTime) return w.label;
  const hrs = (S.headTime - d.loTs) / 3600; return hrs >= 1 ? `${fmt(hrs, 1)} hours (partial)` : `${fmt(hrs * 60)} minutes (partial)`;
}
function rebuild() {
  const v = views[S.dep]; const d = data[S.dep];
  const staking = d.stakingRange ? d.staking.filter((x) => x.dep === S.dep) : null;
  S.scorecard = R.buildScorecard({ dep: S.dep, views: v || null, stakingEvents: staking, strikes: data.strikesRange ? data.strikes : null, consensus: agg, windowLabel: coveredLabel() });
  S.counts.stakingEvents = d.staking.length; S.counts.strikes = data.strikes.length;
  render();
}

// ---- rendering ----------------------------------------------------------------------------------------------
function setPhase(p) { S.phase = p; renderFresh(); }
function renderFresh() {
  const el = $('#fresh'); if (!el) return; el.replaceChildren(); sync();
  const cls = S.state === 'error' ? 'error' : S.state === 'ready' ? 'live' : 'loading';
  el.append(...[h('span', { class: `pill ${cls}` }, h('span', { class: 'ic', 'aria-hidden': 'true' }), S.state === 'ready' ? 'Up to date' : S.state === 'error' ? 'Read failed' : 'Loading'),
    h('span', { class: 'fitem' }, S.phase),
    S.head ? h('span', { class: 'fitem' }, 'Head ', h('b', {}, fmt(S.head)), S.headTime ? ` · ${ago(Date.now() - S.headTime * 1000)}` : '') : null,
    h('span', { class: 'fitem' }, 'RPC requests ', h('b', {}, fmt(S.counts.rpcRequests)), S.counts.rpcRetries ? ` (${S.counts.rpcRetries} retried)` : ''),
    S.errors.length ? h('span', { class: 'fitem', title: S.errors.slice(-5).map((e) => `${e.where}: ${e.message}`).join('\n') }, 'Notes ', h('b', {}, String(S.errors.length))) : null].filter(Boolean));
}

function gauge(score, lv) {
  // 240-degree arc, centre (100,100), radius 80.
  const pt = (deg) => { const r = (deg * Math.PI) / 180; return `${(100 + 80 * Math.cos(r)).toFixed(2)} ${(100 - 80 * Math.sin(r)).toFixed(2)}`; };
  const d = `M ${pt(210)} A 80 80 0 1 1 ${pt(-30)}`;
  const svg = s('svg', { viewBox: '0 6 200 150', 'aria-hidden': 'true' },
    s('path', { d, class: 'track', fill: 'none', 'stroke-width': 14, 'stroke-linecap': 'round' }),
    s('path', { d, class: 'fill', fill: 'none', 'stroke-width': 14, 'stroke-linecap': 'round', pathLength: 100, 'stroke-dasharray': 100, 'stroke-dashoffset': 100 - (score ?? 0), style: `stroke:var(--lv)`, opacity: score == null ? 0 : 1 }));
  svg.append(s('text', { x: pt(210).split(' ')[0], y: 150, 'text-anchor': 'middle', style: 'font:10px system-ui;fill:var(--muted)' }, '0'), s('text', { x: pt(-30).split(' ')[0], y: 150, 'text-anchor': 'middle', style: 'font:10px system-ui;fill:var(--muted)' }, '100'));
  return h('div', { class: `gauge lv-${lv.key}` }, svg, h('div', { class: 'center' }, h('div', { class: 'big' }, score == null ? '…' : String(score), score == null ? null : h('small', {}, '%')), h('div', { class: 'lbl' }, `${GLYPH[lv.key]} ${lv.label}`)));
}

function renderHero() {
  const sc = S.scorecard; if (!sc) return; const o = sc.overall; const name = K.DEPLOYMENTS[S.dep].name;
  const g = $('#gauge'); g.replaceChildren(gauge(o.score, o.level)); g.setAttribute('aria-label', o.score == null ? 'Overall progress: gathering data' : `Overall progress toward mainnet goals: ${o.score} of 100, ${o.level.label}`);
  $('#heroTitle').textContent = `${name}: progress toward mainnet goals`;
  $('#summary').textContent = R.summaryText(sc, name) + (o.score != null && o.scored < o.total ? ` ${o.total - o.scored} more will be scored as data arrives.` : '');
  $('#chips').replaceChildren(
    h('span', { class: 'chip' }, h('b', {}, `${o.atGoal} of ${o.total}`), 'criteria at goal'),
    h('span', { class: 'chip' }, 'Live criteria ', h('b', {}, o.live == null ? '–' : `${o.live}%`)),
    h('span', { class: 'chip' }, 'From research ', h('b', {}, o.research == null ? '–' : `${o.research}%`)),
    h('span', { class: 'chip' }, 'Measured ', h('b', {}, `${o.scored} of ${o.total}`)));
  $('#dist').replaceChildren(...sc.cards.map((c) => h('i', { class: `lv-${c.level.key}`, title: `${c.title}: ${c.level.label}` })));
}

function spark(t, id) {
  const W = 560; const H = 90; const pl = 6; const pr = 6; const pt = 8; const pb = 4;
  const pts = t.points; const ys = pts.map((p) => p.y).filter(Number.isFinite);
  let lo = Math.min(...ys); let hi = Math.max(...ys);
  if (t.goal != null) { lo = Math.min(lo, t.goal); hi = Math.max(hi, t.goal); }
  if (t.fmt !== 'pct' && lo >= 0) lo = 0; // counts and seconds start at zero; shares use a tight range
  const span = [lo, hi];
  if (hi === lo) { hi += 1; lo = Math.max(0, lo - 1); }
  const pad = (hi - lo) * 0.08; hi += pad; if (lo !== 0) lo -= pad;
  const X = (k) => pl + (pts.length === 1 ? (W - pl - pr) / 2 : (k * (W - pl - pr)) / (pts.length - 1));
  const Y = (y) => pt + (1 - (y - lo) / (hi - lo)) * (H - pt - pb);
  const f = (y) => (y == null || !Number.isFinite(y) ? 'no data' : t.fmt === 'pct' ? R.fmtPct(y, 1) : t.fmt === 'sec' ? R.fmtSec(y) : Number.isInteger(y) ? R.fmtInt(y) : fmt(y, 1));
  const xl = (p) => (t.kind === 'time' ? new Date(p.x * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : p.x);
  // line with gaps where a period has no data
  let dPath = ''; let area = ''; let run = [];
  const flush = () => { if (run.length) { dPath += run.map((q, i) => `${i ? 'L' : 'M'}${X(q).toFixed(1)} ${Y(pts[q].y).toFixed(1)}`).join(' ') + ' '; if (run.length > 1) area += `M${X(run[0]).toFixed(1)} ${(H - pb).toFixed(1)} ` + run.map((q) => `L${X(q).toFixed(1)} ${Y(pts[q].y).toFixed(1)}`).join(' ') + ` L${X(run[run.length - 1]).toFixed(1)} ${(H - pb).toFixed(1)} Z `; } run = []; };
  pts.forEach((p, k) => { if (Number.isFinite(p.y)) run.push(k); else flush(); }); flush();
  const lastK = pts.map((p) => Number.isFinite(p.y)).lastIndexOf(true);
  const readout = h('div', { class: 'tv', id: `${id}-tv` }, `Latest: ${f(pts[lastK].y)} (${xl(pts[lastK])})`);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${t.label}: ${pts.map((p) => `${xl(p)} ${f(p.y)}`).join(', ')}` },
    t.goal != null ? s('line', { class: 'gl', x1: pl, x2: W - pr, y1: Y(t.goal).toFixed(1), y2: Y(t.goal).toFixed(1) }) : null,
    area ? s('path', { class: 'ar', d: area }) : null,
    s('path', { class: 'ln', d: dPath }),
    s('circle', { class: 'dt', cx: X(lastK).toFixed(1), cy: Y(pts[lastK].y).toFixed(1), r: 5 }));
  const step = (W - pl - pr) / Math.max(1, pts.length - 1);
  pts.forEach((p, k) => {
    const tip = `${xl(p)}: ${f(p.y)}`;
    const r = s('rect', { class: 'hit', x: Math.max(0, X(k) - step / 2).toFixed(1), y: 0, width: Math.max(8, step).toFixed(1), height: H - pb, tabindex: 0, 'aria-label': tip }, s('title', {}, tip));
    const show = () => { readout.textContent = tip; }; const back = () => { readout.textContent = `Latest: ${f(pts[lastK].y)} (${xl(pts[lastK])})`; };
    r.addEventListener('mouseenter', show); r.addEventListener('focus', show); r.addEventListener('mouseleave', back); r.addEventListener('blur', back);
    svg.append(r);
  });
  const table = h('details', {}, h('summary', {}, 'Trend as a table'),
    h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, t.kind === 'time' ? 'Period starts' : 'Epoch'), h('th', { scope: 'col', class: 'num' }, 'Value'))),
      h('tbody', {}, ...pts.map((p) => h('tr', {}, h('td', {}, xl(p)), h('td', { class: 'num' }, f(p.y))))))));
  return h('div', { class: 'spark' }, h('div', { class: 'cap' }, h('span', {}, t.label), h('span', { class: 'gk' }, t.goal != null ? h('i', { 'aria-hidden': 'true' }) : null, t.goal != null ? `goal ${f(t.goal)}` : '', t.lowerIsBetter ? ' · lower is better' : '')), svg, h('div', { class: 'ax' }, h('span', {}, xl(pts[0])), h('span', { title: 'Vertical range of the chart' }, `scale ${f(span[0])} to ${f(span[1])}`), h('span', {}, xl(pts[pts.length - 1]))), readout, table);
}

function renderCards() {
  const sc = S.scorecard; if (!sc) return;
  const box = $('#cards'); box.replaceChildren();
  for (const c of sc.cards) {
    const score = c.score ?? c.rawScore;
    const srcText = c.source === 'live' ? `Live · ${K.DEPLOYMENTS[S.dep].name}` : `Research · ${R.RESEARCH[c.id]?.date || ''}`;
    box.append(h('article', { class: `card lv-${c.level.key}`, id: `c-${c.id}`, 'aria-labelledby': `t-${c.id}` },
      h('div', { class: 'chd' }, h('div', {}, h('h3', { id: `t-${c.id}` }, c.title), h('div', { class: 'src' }, srcText)),
        h('span', { class: 'lvl' }, h('span', { class: 'g', 'aria-hidden': 'true' }, GLYPH[c.level.key]), c.level.label)),
      h('div', { class: 'val' }, h('span', { class: 'num' }, c.display), h('span', { class: 'goal' }, `Goal: ${c.goalText}`)),
      h('div', {},
        h('div', { class: 'bar', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': score ?? 0, 'aria-label': `${c.title}: ${score == null ? 'not scored yet' : `${score} of 100 toward the goal`}` }, h('i', { style: `width:${score ?? 0}%` })),
        h('div', { class: 'barlbl' }, h('span', {}, score == null ? 'Not scored yet' : c.score == null ? `${score} / 100 so far (small sample, not counted)` : `${score} / 100 toward goal`), h('span', {}, 'goal'))),
      c.note ? h('p', { class: 'note' }, c.note) : null,
      c.trend ? spark(c.trend, c.id) : h('div', { class: 'notrend' }, c.trendNote),
      c.secondary.length ? h('ul', { class: 'sec' }, ...c.secondary.map((t) => h('li', {}, t))) : null,
      h('p', { class: 'why' }, h('b', {}, 'Why it matters. '), c.why),
      h('details', {}, h('summary', {}, 'How it is measured and why this goal'), h('p', {}, h('b', {}, 'Method. '), c.method), h('p', {}, h('b', {}, 'The goal. '), c.rationale)),
      h('div', { class: 'links' }, ...c.links.map((l) => h('a', l.href.startsWith('http') ? { href: l.href, target: '_blank', rel: 'noopener' } : { href: l.href }, `${l.text} →`)))));
  }
}

function renderRoad() {
  $('#road').replaceChildren(...R.ROADMAP.map((r) => h('article', {}, h('h3', {}, r.title), h('p', {}, r.text),
    h('div', { class: 'small' }, ...r.links.map((l) => h('a', l.href.startsWith('http') ? { href: l.href, target: '_blank', rel: 'noopener' } : { href: l.href }, `${l.text} →`))))));
}

function renderCov() {
  const d = data[S.dep]; const c = d.cons; const v = views[S.dep]; const w = WIN[S.win];
  const consText = !c || c.loTs == null ? 'not scanned yet'
    : `blocks ${fmt(c.lo)}–${fmt(c.hi)}, ${when(c.loTs)} to ${when(S.headTime)}${c.complete ? ` (the full ${w.label})` : ` (partial: ${coveredLabel().replace(' (partial)', '')} of ${w.label} so far; the next refresh continues further back)`}`;
  S.coverage = { deployment: S.dep, staking: d.stakingRange, strikes: data.strikesRange, consensus: c ? { lo: c.lo, hi: c.hi, loTs: c.loTs, complete: c.complete, events: c.events.length } : null, views: v ? { at: v.at, validators: v.validators.length, epoch: v.epoch } : null };
  const row = (k, val) => h('div', {}, h('span', { class: 'muted' }, k, ': '), h('b', {}, val));
  $('#cov').replaceChildren(
    row('Deployment', `${K.DEPLOYMENTS[S.dep].name} · staking ${K.DEPLOYMENTS[S.dep].staking.slice(0, 6)}…${K.DEPLOYMENTS[S.dep].staking.slice(-4)} · consensus ${K.DEPLOYMENTS[S.dep].main.slice(0, 6)}…${K.DEPLOYMENTS[S.dep].main.slice(-4)}`),
    row('Staking views', v ? `${fmt(v.validators.length)} validators, epoch ${v.epoch ?? '–'}, read ${ago(Date.now() - v.at)}` : 'not read yet'),
    row('Staking history', d.stakingRange ? `blocks ${fmt(d.stakingRange[0])}–${fmt(d.stakingRange[1])} (whole history), ${fmt(d.staking.length)} events` : 'not scanned yet'),
    row('Idleness strikes', data.strikesRange ? `blocks ${fmt(data.strikesRange[0])}–${fmt(data.strikesRange[1])}, ${fmt(data.strikes.length)} events (all contracts; counted only for this deployment's validators)` : 'not scanned yet'),
    row('Consensus window', consText),
    row('Exact timestamps', agg ? `${fmt(agg.timing.accept.n)} accepted transactions timed${agg.timing.untimed ? `, ${fmt(agg.timing.untimed)} waiting` : ''}` : '–'),
    row('Epoch trends', S.scorecard?.series.length ? `epochs ${S.scorecard.series[0].epoch}–${S.scorecard.series[S.scorecard.series.length - 1].epoch} (completed epochs only)` : 'need two completed epochs'));
}

function render() {
  renderFresh(); renderHero(); renderCards(); renderCov();
  const e = $('#err'); const last = S.errors[S.errors.length - 1];
  e.hidden = !(S.state === 'error' && last); if (!e.hidden) e.textContent = `The chain read stopped: ${last.where}: ${last.message}. Cards show what was read so far; Refresh retries.`;
  document.querySelectorAll('[data-dep]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.dep === S.dep)));
}

// ---- run loop -------------------------------------------------------------------------------------------------
let busy = false; let runId = 0; let again = false;
async function run() {
  if (busy) { again = true; return; }
  busy = true; again = false; const id = ++runId; const alive = () => id === runId && !again; const t0 = Date.now(); const dep = S.dep;
  S.state = 'loading';
  try {
    setPhase('reading the chain head');
    const head = parseInt(await rpc.call('eth_blockNumber', []), 16); if (!Number.isFinite(head)) throw new Error('eth_blockNumber: unexpected answer');
    const hb = await rpc.call('eth_getBlockByNumber', [C.hex(head), false]); const headTs = parseInt(hb?.timestamp, 16);
    if (!Number.isFinite(headTs)) throw new Error('head block: no timestamp');
    S.head = head; S.headTime = headTs; sync();
    await loadViews(dep, alive); if (!alive()) throw 0; rebuild();
    await scanStaking(dep, head, alive); if (!alive()) throw 0; saveCache(); rebuild();
    await scanConsensus(dep, head, headTs, alive); if (!alive()) throw 0; aggregateWindow(); rebuild();
    if (agg?.needBlocks.length) { await fetchHeaders(data[dep].cons, agg.needBlocks, alive); aggregateWindow(); }
    saveCache();
    S.state = 'ready'; S.phase = `updated ${new Date().toLocaleTimeString()}`; S.lastRun = { at: new Date().toISOString(), ms: Date.now() - t0 };
  } catch (e) {
    if (e === 0) S.phase = 'switching…';
    else { fail('run', e); S.state = S.scorecard?.overall.scored > 2 ? 'ready' : 'error'; S.phase = 'stopped on an error; showing what was read'; }
  }
  busy = false; if (dep === S.dep) { aggregateWindow(); rebuild(); }
  if (again) run();
}

function switchTo(next) {
  const u = new URL(location.href); u.searchParams.set('net', S.dep); u.searchParams.set('window', S.win); history.replaceState(null, '', u);
  agg = null; aggregateWindow(); rebuild(); if (next !== false) run();
}
function wire() {
  document.querySelectorAll('[data-dep]').forEach((b) => b.addEventListener('click', () => { if (S.dep === b.dataset.dep) return; S.dep = b.dataset.dep; switchTo(); }));
  $('#win').value = S.win;
  $('#win').addEventListener('change', (e) => { S.win = e.target.value; if (data[S.dep].cons) { data[S.dep].cons.complete = false; } switchTo(); });
  $('#refresh').addEventListener('click', () => run());
  $('#copy').addEventListener('click', async () => {
    const text = `${R.summaryText(S.scorecard, K.DEPLOYMENTS[S.dep].name)} ${R.SITE}readiness.html?net=${S.dep}`;
    try { await navigator.clipboard.writeText(text); $('#copied').textContent = 'Copied.'; } catch { $('#copied').textContent = text; }
  });
  $('#theme').addEventListener('click', () => { const root = document.documentElement; const light = root.classList.contains('light') || (!root.classList.contains('dark') && matchMedia('(prefers-color-scheme: light)').matches); root.classList.toggle('light', !light); root.classList.toggle('dark', light); try { localStorage.setItem('theme', light ? 'dark' : 'light'); } catch { /* ignore */ } });
  try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.classList.add(t); } catch { /* ignore */ }
}
S.refresh = () => run();
S.clearCache = () => { store.del(CACHE_KEY); store.del(OWNER_KEY); owners = {}; data = { bradbury: blank(), clarke: blank(), strikes: [], strikesRange: null }; agg = null; rebuild(); run(); };

wire(); renderRoad(); rebuild(); run();
setInterval(() => { if (document.visibilityState === 'visible') run(); }, REFRESH_MS);
