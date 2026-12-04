// Delegator's validator chooser for Clarke and Bradbury: browser entry. All chain logic lives in ./chooser/core.mjs
// (unit-tested in node); this file reads the chain progressively and draws the page. Read-only: it never asks for a
// wallet. Delegating itself happens on stake.html.
import { encodeFunctionData, decodeFunctionResult } from 'viem';
import ABIS from '../abis.json';
import { createRpc } from './consensus/core.mjs';
import * as K from './chooser/core.mjs';

const VERSION = '1.0.0';
const qs = new URLSearchParams(location.search);
const RPC_URL = qs.get('rpc') || K.DEFAULT_RPC;
const CACHE_KEY = 'chooser-cache-v1';
const ID_KEY = 'chooser-ids-v1';
const ID_TTL = 30 * 60 * 1000;
const REFRESH_MS = 5 * 60 * 1000;
const MAX_WINDOW = 10; // epochs of votes kept for the timeout column
const MAX_REVEAL_BLOCKS = 160000; // safety bound on the vote scan per run

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return e; } },
};

// ---- state, published as window.__chooser for live checks --------------------------------------
const ch = {
  version: VERSION, rpc: RPC_URL, chainId: K.CHAIN_ID, deployments: K.DEPLOYMENTS,
  state: 'init', // init | loading | partial | ready | error
  phase: 'starting', deployment: K.DEPLOYMENTS[qs.get('net')] ? qs.get('net') : 'bradbury', windowEpochs: [3, 5, 10].includes(Number(qs.get('epochs'))) ? Number(qs.get('epochs')) : 5,
  head: null, scanned: { staking: null, strikes: null, reveals: null },
  counts: { validators: 0, selectable: 0, stakingEvents: 0, primes: 0, slashes: 0, bans: 0, strikes: 0, reveals: 0, undecoded: 0, rpcRequests: 0, rpcRetries: 0, rpcFailed: 0, batches: 0, batchFallback: false },
  views: {}, network: null, rows: [], errors: [], lastOkAt: null, lastRun: null,
  whatIf: (addr, gen) => K.whatIf(ch.rows, addr, gen, { minDelegation: ch.views[ch.deployment]?.minDelegation ?? null }),
};
window.__chooser = ch;
const fail = (where, e) => { ch.errors.push({ at: new Date().toISOString(), where, message: String(e?.message || e) }); if (ch.errors.length > 60) ch.errors.shift(); console.warn('[chooser]', where, e); };

const rpc = createRpc({ url: RPC_URL, onEvent: () => sync() });
const batcher = K.createBatcher({ url: RPC_URL, single: (m, p) => rpc.call(m, p) });
function sync() { Object.assign(ch.counts, { rpcRequests: rpc.stats.requests + batcher.stats.batches, rpcRetries: rpc.stats.retries + batcher.stats.retries, rpcFailed: rpc.stats.failed + batcher.stats.failed, batches: batcher.stats.batches, batchFallback: batcher.stats.fallback }); if (rpc.stats.lastOkAt) ch.lastOkAt = rpc.stats.lastOkAt; }

// ---- data held in memory --------------------------------------------------------------------------
let stakingEvents = []; let strikes = []; let reveals = []; let range = { staking: null, strikes: null, reveals: null };
const views = {}; // dep -> { epoch, minSelf, minDelegation, validators:[...] , at }
let ids = store.get(ID_KEY, {}) || {};
(function loadCache() {
  const c = store.get(CACHE_KEY);
  if (!c || c.v !== K.CACHE_VERSION || c.chain !== K.CHAIN_ID) return;
  stakingEvents = K.unpackEvents(c.staking); strikes = K.unpackEvents(c.strikes); reveals = Array.isArray(c.reveals) ? c.reveals.map(([b, i, d, v, vote]) => ({ b, i, dep: d, e: 'Reveal', v, vote })) : [];
  range = c.range || range;
})();
function saveCache() {
  const r = store.set(CACHE_KEY, { v: K.CACHE_VERSION, chain: K.CHAIN_ID, savedAt: Date.now(), range, staking: K.packEvents(stakingEvents), strikes: K.packEvents(strikes), reveals: reveals.map((x) => [x.b, x.i, x.dep, x.v, x.vote]) });
  if (r !== true) fail('cache', r);
}

// ---- DOM helpers (chain strings only ever go through textContent) ----------------------------------
const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const fmt = (n, d = 0) => (n == null || !Number.isFinite(n) ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (r, d = 1) => (r == null || !Number.isFinite(r) ? '–' : `${fmt(r * 100, d)}%`);
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '–');
const safeUrl = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u || '').trim()) ? String(u).trim() : null);

// ---- chain reads ------------------------------------------------------------------------------------
const enc = (to, abi, fn, args = []) => ({ method: 'eth_call', params: [{ to, data: encodeFunctionData({ abi, functionName: fn, args }) }, 'latest'], abi, fn });
const dec = (c, out) => decodeFunctionResult({ abi: c.abi, functionName: c.fn, data: out });
async function callMany(calls) {
  const res = await batcher.run(calls.map((c) => ({ method: c.method, params: c.params }))); sync();
  return res.map((r, k) => { if (r.error) return { error: r.error }; try { return { value: dec(calls[k], r.result) }; } catch (e) { return { error: String(e.message || e) }; } });
}
const S = ABIS.stakingAbi; const W = ABIS.walletAbi;

async function loadViews(depKey) {
  const dep = K.DEPLOYMENTS[depKey]; const st = dep.staking;
  ch.phase = `reading ${dep.name} staking views`; renderFresh();
  const head = await callMany([enc(st, S, 'validatorsJoinedCount'), enc(st, S, 'epoch'), enc(st, S, 'selectableValidators'), enc(st, S, 'getAllBannedValidators', [0n, 1000n]), enc(st, S, 'getValidatorQuarantineList'), enc(st, S, 'validatorMinStake'), enc(st, S, 'delegatorMinStake')]);
  const names = ['validatorsJoinedCount', 'epoch', 'selectableValidators', 'getAllBannedValidators', 'getValidatorQuarantineList', 'validatorMinStake', 'delegatorMinStake'];
  head.forEach((r, k) => { if (r.error) fail(`${depKey}.${names[k]}`, r.error); });
  if (head[0].error) throw new Error(`${dep.name}: validatorsJoinedCount failed`);
  const count = Number(head[0].value);
  const pages = []; for (let s = 0; s < count; s += 100) pages.push(enc(st, S, 'getValidatorsJoined', [BigInt(s), 100n]));
  const joined = (await callMany(pages)).flatMap((r, k) => { if (r.error) { fail(`${depKey}.getValidatorsJoined#${k}`, r.error); return []; } return r.value.map((a) => a.toLowerCase()); });
  const sel = head[2].error ? null : new Set(head[2].value.map((a) => a.toLowerCase()));
  const banned = head[3].error ? new Map() : new Map(head[3].value.map((b) => [b.validator.toLowerCase(), { until: Number(b.untilEpochBanned), permanent: !!b.permanentlyBanned }]));
  const quar = head[4].error ? new Set() : new Set(head[4].value.map((a) => a.toLowerCase()));
  ch.phase = `reading ${joined.length} ${dep.name} validators`; renderFresh();
  const per = await callMany(joined.flatMap((a) => [enc(st, S, 'validatorView', [a]), enc(st, S, 'validatorDelegatorCount', [a])]));
  const now = Date.now(); const needId = joined.filter((a) => !ids[a] || now - ids[a].t > ID_TTL);
  if (needId.length) {
    const idr = await callMany(needId.flatMap((a) => [enc(a, W, 'getIdentity'), enc(a, W, 'owner')]));
    needId.forEach((a, k) => { const idn = idr[2 * k]; const own = idr[2 * k + 1]; ids[a] = { t: now, m: idn.value ? String(idn.value.moniker || '').slice(0, 80) : '', w: idn.value ? String(idn.value.website || '').slice(0, 200) : '', o: own.value ? own.value.toLowerCase() : null, err: !!(idn.error || own.error) }; });
    store.set(ID_KEY, ids);
  }
  const validators = joined.map((a, k) => {
    const vv = per[2 * k]; const dc = per[2 * k + 1];
    if (vv.error) fail(`${depKey}.validatorView(${short(a)})`, vv.error);
    const v = vv.value || {};
    return { addr: a, vStake: v.vStake ?? 0n, dStake: v.dStake ?? 0n, eBanned: v.eBanned != null ? Number(v.eBanned) : null, viewOk: !vv.error,
      delegators: dc.error ? null : Number(dc.value), moniker: ids[a]?.m || '', website: ids[a]?.w || '', owner: ids[a]?.o || null,
      selectable: sel ? sel.has(a) : false, bannedNow: banned.has(a), bannedUntil: banned.get(a)?.until ?? null, permanentlyBanned: banned.get(a)?.permanent || false, quarantined: quar.has(a) };
  });
  views[depKey] = { at: Date.now(), epoch: head[1].error ? null : Number(head[1].value), selectableKnown: !!sel,
    minSelf: head[5].error ? 0n : head[5].value, minSelfGen: head[5].error ? null : K.toGen(head[5].value), minDelegation: head[6].error ? null : K.toGen(head[6].value), validators };
  ch.views[depKey] = { epoch: views[depKey].epoch, validators: validators.length, selectable: sel ? sel.size : null, banned: banned.size, quarantined: quar.size, minSelf: views[depKey].minSelfGen, minDelegation: views[depKey].minDelegation, failedReads: per.filter((r) => r.error).length };
}

async function scanAll() {
  const head = parseInt(await rpc.call('eth_blockNumber', []), 16); ch.head = head; sync();
  // 1. Both staking contracts, whole history (sparse: a few thousand events).
  const sFrom = range.staking ? range.staking[1] + 1 : K.SCAN_FLOOR;
  if (sFrom <= head) {
    ch.phase = 'scanning staking events'; renderFresh();
    await K.scanRange(rpc, { from: sFrom, to: head, filter: { address: K.DEP_LIST.map((d) => d.staking), topics: [K.STAKING_TOPICS] }, size: 8000, onChunk: ({ to, logs }) => {
      const evs = logs.map(K.decodeStakingLog).filter(Boolean); K.mergeById(stakingEvents, evs);
      range.staking = [range.staking ? range.staking[0] : sFrom, to]; ch.scanned.staking = range.staking; ch.phase = `scanning staking events (block ${fmt(to)})`; renderFresh();
    } });
  }
  // 2. Idleness strikes from every contract that emits them (Clarke's slashing contract is not documented); kept
  //    only when the struck validator belongs to the deployment shown.
  const kFrom = range.strikes ? range.strikes[1] + 1 : K.SCAN_FLOOR;
  if (kFrom <= head) {
    ch.phase = 'scanning idleness strikes'; renderFresh();
    await K.scanRange(rpc, { from: kFrom, to: head, filter: { topics: [[K.STRIKE_TOPIC]] }, size: 8000, onChunk: ({ to, logs }) => {
      K.mergeById(strikes, logs.map(K.decodeStrikeLog).filter(Boolean)); range.strikes = [range.strikes ? range.strikes[0] : kFrom, to]; ch.scanned.strikes = range.strikes;
    } });
  }
  saveCache(); rebuild();
  // 3. Revealed votes on both consensus contracts, for the last MAX_WINDOW epochs only.
  const want = Math.max(K.SCAN_FLOOR, head - MAX_REVEAL_BLOCKS, Math.min(...K.DEP_LIST.map((d) => windowStartBlock(d.key, MAX_WINDOW))));
  const rTo = head; let rFrom = want;
  if (range.reveals && range.reveals[0] <= want) rFrom = Math.max(want, range.reveals[1] + 1);
  else { reveals = []; range.reveals = null; }
  if (rFrom <= rTo) {
    ch.phase = 'scanning revealed votes'; renderFresh();
    const start = rFrom;
    await K.scanRange(rpc, { from: rFrom, to: rTo, filter: { address: K.DEP_LIST.map((d) => d.main), topics: [[K.REVEAL_TOPIC]] }, size: 2000, onChunk: ({ to, logs }) => {
      K.mergeById(reveals, logs.map(K.decodeRevealLog).filter(Boolean));
      range.reveals = [range.reveals ? range.reveals[0] : start, to]; ch.scanned.reveals = range.reveals;
      ch.phase = `scanning revealed votes (block ${fmt(to)} of ${fmt(rTo)})`; rebuildSoon();
    } });
  }
  reveals = reveals.filter((x) => x.b >= want); if (range.reveals) { range.reveals[0] = Math.max(range.reveals[0], want); ch.scanned.reveals = range.reveals; }
  saveCache();
}
function windowStartBlock(depKey, n) {
  const evs = stakingEvents.filter((x) => x.dep === depKey && x.e === 'Epoch');
  const E = K.epochIndex(evs); const cur = Math.max(views[depKey]?.epoch ?? 0, E.adv.length ? E.adv[E.adv.length - 1].epoch : 0);
  const first = stakingEvents.find((x) => x.dep === depKey);
  return E.startOf(Math.max(0, cur - n + 1)) ?? (first ? first.b : K.SCAN_FLOOR);
}

// ---- model ------------------------------------------------------------------------------------------
let rebuildTimer = null;
function rebuildSoon() { if (!rebuildTimer) rebuildTimer = setTimeout(() => { rebuildTimer = null; rebuild(); }, 800); }
function rebuild() {
  const dep = ch.deployment; const vw = views[dep];
  if (!vw) { render(); return; }
  const evs = stakingEvents.filter((x) => x.dep === dep);
  const t = K.buildTable(vw.validators, { dep, epoch: vw.epoch, minSelf: vw.minSelf, stakingEvents: evs, strikes, reveals: reveals.filter((r) => r.dep === dep), windowEpochs: ch.windowEpochs, revealFrom: range.reveals ? range.reveals[0] : Infinity });
  ch.rows = t.rows; ch.network = t.network;
  Object.assign(ch.counts, { validators: t.rows.length, selectable: t.network.selectable, stakingEvents: evs.length, primes: evs.filter((x) => x.e === 'Prime').length, slashes: evs.filter((x) => x.e === 'Slash').length, bans: evs.filter((x) => x.e === 'Ban').length,
    strikes: t.network.strikesInScan, reveals: reveals.filter((r) => r.dep === dep).length, undecoded: stakingEvents.filter((x) => x.e === 'Undecoded').length + strikes.filter((x) => x.e === 'Undecoded').length });
  for (const u of stakingEvents.filter((x) => x.e === 'Undecoded').slice(0, 3)) if (!ch.errors.some((e) => e.message === u.why)) fail('decode', u.why);
  render();
}

// ---- rendering ------------------------------------------------------------------------------------
const sortState = { key: 'weightShare', dir: -1 };
const filt = { text: '', selectable: false, hideBanned: false, delegators: false, noStrikes: false, identity: false };
let pick = null; // what-if validator

function renderFresh() {
  const el = $('#fresh'); if (!el) return; el.replaceChildren();
  const cls = ch.state === 'error' ? 'error' : ch.state === 'ready' ? 'live' : 'loading';
  el.append(h('span', { class: `pill ${cls}` }, h('span', { class: 'ic' }), ch.state === 'ready' ? 'Up to date' : ch.state === 'error' ? 'Read failed' : 'Loading'),
    h('span', { class: 'fitem' }, ch.phase),
    h('span', { class: 'fitem' }, 'Head ', h('b', {}, fmt(ch.head))),
    h('span', { class: 'fitem' }, 'RPC requests ', h('b', {}, fmt(ch.counts.rpcRequests)), ch.counts.rpcRetries ? ` (${ch.counts.rpcRetries} retries)` : ''),
    ch.errors.length ? h('span', { class: 'fitem' }, 'Errors ', h('b', {}, String(ch.errors.length))) : '');
}

function kpi(label, value, sub, title) { return h('div', { class: 'kpi', title }, h('div', { class: 'k' }, label), h('div', { class: 'v' }, value), h('div', { class: 's' }, sub)); }
function renderKpis() {
  const n = ch.network; const el = $('#kpis'); el.replaceChildren(); if (!n) return;
  const vw = ch.views[ch.deployment] || {};
  el.append(
    kpi('Validators', `${fmt(n.selectable)} / ${fmt(n.validators)}`, 'selectable / joined', 'selectableValidators() and getValidatorsJoined() on the staking contract'),
    kpi('Epoch', fmt(n.epoch), `window: epochs ${n.firstWindowEpoch}–${n.epoch}`, 'epoch() view; the window is the last N epochs chosen above'),
    kpi('Total stake', `${fmt(n.totalStake)} GEN`, `${fmt(n.totalDelegated)} GEN delegated`, 'Sum of vStake + dStake from validatorView over all joined validators'),
    kpi('Largest owner', pct(n.topOwner?.share), n.topOwner ? `${n.topOwner.validators} validator${n.topOwner.validators > 1 ? 's' : ''} · ${fmt(n.topOwner.distinctOwners)} distinct owners` : '', 'Validators grouped by the owner() of their validator wallet; share of total stake'),
    kpi('Weight concentration', n.weightThird == null ? '–' : `${n.weightThird} / ${n.weightMajority}`, 'validators to pass 1/3 / 1/2 of selection weight', 'Smallest number of selectable validators whose weight shares sum past one third and one half'),
    kpi('Vote timeouts', pct(n.timeoutRate), `${fmt(n.votes)} revealed votes in window`, 'Timeout votes (vote type 3) / all VoteRevealed events in the window'),
    kpi('Median observed reward', n.medianPoolRate == null ? '–' : `${fmt(n.medianPoolRate * 1000, 1)} GEN`, 'per 1,000 GEN of pool stake per prime · past, not a promise', 'Median over validators of (rewards primed in window) / (pool stake just before each prime)'),
    kpi('Delegator minimum', vw.minDelegation == null ? '–' : `${fmt(vw.minDelegation)} GEN`, `validator minimum ${fmt(vw.minSelf)} GEN self-stake`, 'delegatorMinStake() and validatorMinStake() views'),
  );
}

const COLS = [
  ['moniker', 'Validator', 'Moniker and website from getIdentity() on the validator wallet'],
  ['status', 'Status', 'Selectable = in selectableValidators(); Banned = in getAllBannedValidators(); Quarantined = in getValidatorQuarantineList()'],
  ['self', 'Self stake', 'validatorView().vStake, GEN'],
  ['delegated', 'Delegated', 'validatorView().dStake, GEN'],
  ['delegators', 'Delegators', 'validatorDelegatorCount()'],
  ['weightShare', 'Weight share', 'Selection weight (0.6·self + 0.4·delegated)^0.5 over the selectable set (staking docs)'],
  ['stakeShare', 'Stake share', '(self + delegated) / total stake of all joined validators'],
  ['ownerShare', 'Owner share', 'Stake of every validator with the same owner() address, as a share of total stake'],
  ['strikesWindow', 'Strikes', 'SlashedFromIdleness events naming this validator: in the window / all since the deployment started'],
  ['bansAll', 'Bans', 'ValidatorBannedIdleness events naming this validator, all-time'],
  ['timeoutRate', 'Timeouts', 'Timeout votes / revealed votes in the window (VoteRevealed vote type 3)'],
  ['rewardWindow', 'Rewards by epoch', 'ValidatorPrime validatorRewards + delegatorRewards per epoch field, last N epochs, GEN'],
  ['poolRate', 'Observed pool reward', 'Past observed: rewards primed in the window / pool stake just before each prime, per 1,000 GEN per prime'],
  ['delegatorRate', 'Observed delegator reward', 'Past observed: delegatorRewards / delegated stake just before each prime, per 1,000 GEN per prime. Blank when no delegated stake was primed'],
  ['notes', 'Facts to check', 'On-chain facts only'],
];
function sortVal(r, k) { if (k === 'moniker') return (r.moniker || '~' + r.addr).toLowerCase(); if (k === 'status') return r.status; if (k === 'notes') return r.notes.length; return r[k] ?? -Infinity; }
function filtered() {
  const t = filt.text.trim().toLowerCase();
  return ch.rows.filter((r) => (!t || r.moniker.toLowerCase().includes(t) || r.addr.includes(t) || (r.owner || '').includes(t))
    && (!filt.selectable || r.status === 'Selectable') && (!filt.hideBanned || (r.status !== 'Banned' && r.bansAll === 0)) && (!filt.delegators || (r.delegators || 0) > 0)
    && (!filt.noStrikes || r.strikesWindow === 0) && (!filt.identity || !!r.moniker))
    .sort((a, b) => { const x = sortVal(a, sortState.key); const y = sortVal(b, sortState.key); return (x < y ? -1 : x > y ? 1 : 0) * sortState.dir; });
}
function spark(list) {
  if (!list.length) return h('span', { class: 'muted' }, '–');
  const max = Math.max(...list.map((e) => e.validator + e.delegator), 1);
  return h('span', { class: 'bars', title: list.map((e) => `epoch ${e.epoch}: ${fmt(e.validator + e.delegator)} GEN${e.delegator ? ` (${fmt(e.delegator)} to delegators)` : ''}`).join('\n') },
    ...list.map((e) => h('i', { style: `height:${Math.max(2, Math.round(((e.validator + e.delegator) / max) * 18))}px` })), h('span', { class: 'small' }, ` ${fmt(list[list.length - 1].validator + list[list.length - 1].delegator)}`));
}
function renderTable() {
  const head = $('#thead'); head.replaceChildren(h('tr', {}, ...COLS.map(([k, label, title]) => h('th', { scope: 'col', title, 'aria-sort': sortState.key === k ? (sortState.dir > 0 ? 'ascending' : 'descending') : null },
    h('button', { class: 'sort', onclick: () => { if (sortState.key === k) sortState.dir *= -1; else { sortState.key = k; sortState.dir = ['moniker', 'status'].includes(k) ? 1 : -1; } renderTable(); } }, label))), h('th', {}, '')));
  const rows = filtered(); const body = $('#tbody'); body.replaceChildren();
  $('#shown').textContent = `${rows.length} of ${ch.rows.length} validators`;
  for (const r of rows) {
    const site = safeUrl(r.website);
    body.append(h('tr', { class: pick === r.addr ? 'picked' : null },
      h('td', {}, h('div', { class: 'nm' }, h('a', { href: `validator.html?addr=${r.addr}&net=${ch.deployment}`, title: 'Open this validator\'s profile' }, r.moniker || '(no moniker)')), h('div', { class: 'small mono muted' }, h('a', { href: `explorer.html#/address/${r.addr}` }, short(r.addr)), site ? ' · ' : '', site ? h('a', { href: site, target: '_blank', rel: 'noopener nofollow' }, site.replace(/^https?:\/\//, '').slice(0, 30)) : null)),
      h('td', {}, h('span', { class: `st st-${r.status.split(' ')[0].toLowerCase()}` }, r.status)),
      h('td', { class: 'num' }, fmt(r.self)), h('td', { class: 'num' }, fmt(r.delegated)), h('td', { class: 'num' }, r.delegators == null ? '–' : fmt(r.delegators)),
      h('td', { class: 'num' }, pct(r.weightShare, 2)), h('td', { class: 'num' }, pct(r.stakeShare, 2)),
      h('td', { class: 'num', title: r.ownerValidators > 1 ? `${r.ownerValidators} validators share owner ${r.owner}` : `owner ${r.owner || 'unknown'}` }, pct(r.ownerShare, 2), r.ownerValidators > 1 ? h('span', { class: 'small muted' }, ` ×${r.ownerValidators}`) : null),
      h('td', { class: 'num' }, `${r.strikesWindow} / ${r.strikesAll}`), h('td', { class: 'num' }, fmt(r.bansAll)),
      h('td', { class: 'num', title: `${r.timeouts} of ${r.votes} votes` }, r.votes ? pct(r.timeoutRate) : '–', r.votes ? h('div', { class: 'small muted' }, `${r.votes} votes`) : null),
      h('td', {}, spark(r.rewardsByEpoch)),
      h('td', { class: 'num', title: r.recon.ok ? '' : 'Stake reconstruction went negative: rate not shown' }, r.poolRate == null ? '–' : fmt(r.poolRate * 1000, 1)),
      h('td', { class: 'num' }, r.delegatorRate == null ? '–' : fmt(r.delegatorRate * 1000, 1)),
      h('td', { class: 'notes' }, r.notes.length ? h('ul', {}, ...r.notes.map((n) => h('li', { class: `n-${n.k}` }, n.t))) : h('span', { class: 'muted small' }, 'none in the data read')),
      h('td', {}, h('button', { class: 'small', onclick: () => { pick = r.addr; $('#wiVal').value = r.addr; renderWhatIf(); renderTable(); $('#whatif').scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, 'What if'))));
  }
}

function renderWhatIf() {
  const sel = $('#wiVal'); const cur = sel.value || pick;
  sel.replaceChildren(h('option', { value: '' }, 'Choose a validator'), ...[...ch.rows].sort((a, b) => (a.moniker || '~').localeCompare(b.moniker || '~')).map((r) => h('option', { value: r.addr, selected: r.addr === cur }, `${r.moniker || '(no moniker)'} · ${short(r.addr)}`)));
  const out = $('#wiOut'); out.replaceChildren();
  if (!cur) { out.append(h('p', { class: 'muted' }, 'Pick a validator and an amount to see its selection weight, weight share and stake share before and after.')); return; }
  pick = cur;
  const amt = Number($('#wiAmt').value || 0); const w = ch.whatIf(cur, amt); if (!w) return;
  const row = (label, b, a, f) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', { class: 'num' }, f(b)), h('td', { class: 'num' }, f(a)));
  out.append(h('table', { class: 'wi' }, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Now'), h('th', {}, `After +${fmt(amt)} GEN`))), h('tbody', {},
    row('Delegated stake', w.before.delegated, w.after.delegated, (x) => `${fmt(x)} GEN`),
    row('Selection weight', w.before.weight, w.after.weight, (x) => fmt(x, 1)),
    row('Share of selection weight', w.before.weightShare, w.after.weightShare, (x) => pct(x, 3)),
    row('Share of total stake', w.before.stakeShare, w.after.stakeShare, (x) => pct(x, 3)),
    row('Owner group share of stake', w.before.ownerShare, w.after.ownerShare, (x) => pct(x, 3)))));
  if (w.weightMultiplier != null) out.append(h('p', { class: 'small' }, `Weight multiplier: ×${fmt(w.weightMultiplier, 4)} for a ×${fmt((w.after.delegated + ch.rows.find((r) => r.addr === cur).self) / Math.max(1e-9, w.before.delegated + ch.rows.find((r) => r.addr === cur).self), 4)} change in stake.`));
  out.append(h('ul', { class: 'small muted' }, ...w.notes.map((n) => h('li', {}, n))));
  const r = ch.rows.find((x) => x.addr === cur);
  if (r?.notes.length) out.append(h('p', { class: 'small' }, h('b', {}, 'Facts on record: '), r.notes.map((n) => n.t).join(' · ')));
  out.append(ch.deployment === 'clarke'
    ? h('p', {}, h('a', { class: 'btn', href: `stake.html?v=${cur}` }, 'Delegate on the staking page →'), h('span', { class: 'small muted' }, ' (you sign in your own wallet there; nothing is sent from this page)'))
    : h('p', { class: 'small muted' }, 'The staking page (stake.html) is built for Clarke\'s staking contract only, so there is no delegate link for Bradbury here.'));
}

function render() {
  renderFresh(); renderKpis(); renderTable(); renderWhatIf();
  const n = ch.network; const wp = n?.weightParamsEvents || [];
  $('#wp').textContent = wp.length ? `SetValidatorWeightParams events on this deployment (raw, scale not documented): ${wp.map((x) => `alpha ${x.alphaRaw}, beta ${x.betaRaw} at block ${fmt(x.b)}`).join('; ')}.` : 'No SetValidatorWeightParams event was found in the scanned range, so the documented alpha 0.6 and beta 0.5 are used.';
  $('#err').hidden = !ch.errors.length; if (ch.errors.length) $('#err').textContent = `Some reads failed (${ch.errors.length}). Latest: ${ch.errors[ch.errors.length - 1].where}: ${ch.errors[ch.errors.length - 1].message}`;
  document.querySelectorAll('[data-dep]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.dep === ch.deployment)));
  if (ch.deployment === 'clarke' && n && n.epoch === 0) $('#depnote').textContent = 'Clarke is still in epoch 0: no validator has been selected for consensus or primed with a reward yet, so the reward, timeout and weight columns stay empty until epoch 1 or later.';
  else $('#depnote').textContent = '';
}

// ---- run loop ----------------------------------------------------------------------------------------
let busy = false;
async function run() {
  if (busy) return; busy = true; ch.state = ch.rows.length ? 'partial' : 'loading'; const t0 = Date.now();
  try {
    await loadViews(ch.deployment); rebuild(); ch.state = 'partial';
    await scanAll(); rebuild();
    const other = ch.deployment === 'clarke' ? 'bradbury' : 'clarke';
    ch.phase = `reading ${K.DEPLOYMENTS[other].name} in the background`; renderFresh();
    try { await loadViews(other); } catch (e) { fail(`${other}.views`, e); }
    ch.state = 'ready'; ch.phase = `updated ${new Date().toLocaleTimeString()}`; ch.lastRun = { at: new Date().toISOString(), ms: Date.now() - t0 };
  } catch (e) { fail('run', e); ch.state = ch.rows.length ? 'partial' : 'error'; ch.phase = 'stopped on an error (see below)'; }
  busy = false; rebuild();
}

function wire() {
  document.querySelectorAll('[data-dep]').forEach((b) => b.addEventListener('click', async () => {
    ch.deployment = b.dataset.dep; pick = null; $('#wiVal').value = ''; const u = new URL(location.href); u.searchParams.set('net', ch.deployment); history.replaceState(null, '', u);
    if (!views[ch.deployment]) { ch.rows = []; ch.network = null; render(); try { await loadViews(ch.deployment); } catch (e) { fail('views', e); } }
    rebuild();
  }));
  $('#win').value = String(ch.windowEpochs);
  $('#win').addEventListener('change', (e) => { ch.windowEpochs = Number(e.target.value); rebuild(); });
  $('#q').addEventListener('input', (e) => { filt.text = e.target.value; renderTable(); });
  for (const k of ['selectable', 'hideBanned', 'delegators', 'noStrikes', 'identity']) $(`#f-${k}`).addEventListener('change', (e) => { filt[k] = e.target.checked; renderTable(); });
  $('#wiVal').addEventListener('change', (e) => { pick = e.target.value || null; renderWhatIf(); renderTable(); });
  $('#wiAmt').addEventListener('input', () => renderWhatIf());
  $('#refresh').addEventListener('click', () => run());
}

wire(); rebuild(); run(); setInterval(run, REFRESH_MS);
