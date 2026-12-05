// Validator profile pages for Clarke and Bradbury: browser entry. All chain logic lives in ./validator/core.mjs (and the
// consensus and chooser core modules it reuses), unit-tested in node; this file reads the chain progressively and draws.
// validator.html               -> index of every joined validator on the chosen deployment, with search
// validator.html?addr=0x…&net= -> one validator's full history
// Read-only: it never asks for a wallet.
import { encodeFunctionData, decodeFunctionResult } from 'viem';
import ABIS from '../abis.json';
import { createRpc } from './consensus/core.mjs';
import { scanRange, createBatcher, packEvents, unpackEvents, mergeById, decodeStrikeLog, CACHE_VERSION as CHOOSER_CACHE } from './chooser/core.mjs';
import * as P from './validator/core.mjs';

const VERSION = '1.0.0';
const qs = new URLSearchParams(location.search);
const RPC_URL = qs.get('rpc') || 'https://rpc.testnet-chain.genlayer.com';
const STAKE_KEY = 'vp-staking-v1';
const OWN_PREFIX = 'vp-own-v1:';
const OWN_INDEX = 'vp-own-index-v1';
const ID_KEY = 'vp-ids-v1';
const ID_TTL = 30 * 60 * 1000;
const KEEP_PROFILES = 4; // validator caches kept in localStorage (least recently used dropped)
const CONTEXT_BUDGET = 160; // eth_getLogs requests for round outcomes per run (about 40 s at the shared pace)
const PAGE_SIZE = 50;
const REFRESH_MS = 5 * 60 * 1000;

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return e; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

// ---- state, published as window.__validator for live checks -----------------------------------------
const rawAddr = (qs.get('addr') || '').trim();
const vp = {
  version: VERSION, rpc: RPC_URL, chainId: P.CHAIN_ID,
  mode: rawAddr ? 'profile' : 'index', net: P.DEPLOYMENTS[qs.get('net')] ? qs.get('net') : 'bradbury', addr: P.isAddress(rawAddr) ? rawAddr.toLowerCase() : null,
  state: 'init', // init | loading | partial | ready | error
  phase: 'starting', head: null, scanned: { staking: null, strikes: null, own: null, owner: null },
  counts: { validators: 0, stakingEvents: 0, strikes: 0, ownEvents: 0, ownerEvents: 0, transactions: 0, withContext: 0, contextPending: 0, rounds: 0, epochs: 0, undecoded: 0, rpcRequests: 0, rpcRetries: 0, rpcFailed: 0, batches: 0 },
  errors: [], lastOkAt: null, lastRun: null, profile: null, summaryText: null,
  loadMoreContext: () => loadContext(CONTEXT_BUDGET).then(() => vp.counts),
};
window.__validator = vp;
const fail = (where, e) => { vp.errors.push({ at: new Date().toISOString(), where, message: String(e?.message || e) }); if (vp.errors.length > 60) vp.errors.shift(); console.warn('[validator]', where, e); };

const rpc = createRpc({ url: RPC_URL, onEvent: () => sync() });
const batcher = createBatcher({ url: RPC_URL, single: (m, p) => rpc.call(m, p) });
function sync() { Object.assign(vp.counts, { rpcRequests: rpc.stats.requests + batcher.stats.batches, rpcRetries: rpc.stats.retries + batcher.stats.retries, rpcFailed: rpc.stats.failed + batcher.stats.failed, batches: batcher.stats.batches }); if (rpc.stats.lastOkAt) vp.lastOkAt = rpc.stats.lastOkAt; }

// ---- DOM helpers (chain strings only ever go through textContent) ------------------------------------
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
const pct = (r, d = 1) => (r == null || !Number.isFinite(r) ? '–' : `${fmt(r * 100, d)}%`);
const short = (a, x = 6, y = 4) => (a ? `${a.slice(0, x)}…${a.slice(-y)}` : '–');
const safeUrl = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u || '').trim()) ? String(u).trim() : null);
const depName = (k) => P.DEPLOYMENTS[k].name;
const addrLink = (a, label) => (a ? h('a', { class: 'mono', href: `explorer.html#/address/${a}`, title: a, text: label || short(a) }) : h('span', { class: 'muted', text: '–' }));
const txLink = (id) => h('a', { class: 'mono', href: `explorer.html#/gltx/${id}/${vp.net}`, title: `GenLayer transaction ${id}`, text: short(id, 10, 6) });
const contractLink = (a) => (a ? h('a', { class: 'mono', href: `contracts.html#/contract/${a}`, title: a, text: short(a) }) : h('span', { class: 'muted', text: '–' }));
const profileHref = (a, net = vp.net) => P.profileUrl('', a, net);

// ---- chain reads -----------------------------------------------------------------------------------------
const S = ABIS.stakingAbi; const W = ABIS.walletAbi;
const enc = (to, abi, fn, args = []) => ({ method: 'eth_call', params: [{ to, data: encodeFunctionData({ abi, functionName: fn, args }) }, 'latest'], abi, fn });
async function callMany(calls) {
  const res = await batcher.run(calls.map((c) => ({ method: c.method, params: c.params }))); sync();
  return res.map((r, k) => { if (r.error) return { error: r.error }; try { return { value: decodeFunctionResult({ abi: calls[k].abi, functionName: calls[k].fn, data: r.result }) }; } catch (e) { return { error: String(e.message || e) }; } });
}
let ids = store.get(ID_KEY, {}) || {};
const idOf = (v) => (v ? { moniker: String(v.moniker || '').slice(0, 80), logoUri: String(v.logoUri || '').slice(0, 300), website: String(v.website || '').slice(0, 200), description: String(v.description || '').slice(0, 600), email: String(v.email || '').slice(0, 120), twitter: String(v.twitter || '').slice(0, 120), telegram: String(v.telegram || '').slice(0, 120), github: String(v.github || '').slice(0, 120) } : null);
async function readIds(addrs, force = false) {
  const now = Date.now(); const need = addrs.filter((a) => force || !ids[a] || now - ids[a].t > ID_TTL);
  if (!need.length) return;
  const r = await callMany(need.flatMap((a) => [enc(a, W, 'getIdentity'), enc(a, W, 'owner'), enc(a, W, 'operator')]));
  need.forEach((a, k) => { const [i, o, op] = [r[3 * k], r[3 * k + 1], r[3 * k + 2]]; ids[a] = { t: now, id: idOf(i.value), o: o.value ? o.value.toLowerCase() : null, op: op.value ? op.value.toLowerCase() : null, err: [i.error && 'getIdentity', o.error && 'owner', op.error && 'operator'].filter(Boolean) }; });
  const keep = Object.entries(ids).sort((x, y) => y[1].t - x[1].t).slice(0, 400); ids = Object.fromEntries(keep); store.set(ID_KEY, ids);
}
async function readStatus(dep) {
  const st = dep.staking;
  const r = await callMany([enc(st, S, 'epoch'), enc(st, S, 'selectableValidators'), enc(st, S, 'getAllBannedValidators', [0n, 1000n]), enc(st, S, 'getValidatorQuarantineList')]);
  ['epoch', 'selectableValidators', 'getAllBannedValidators', 'getValidatorQuarantineList'].forEach((n, k) => { if (r[k].error) fail(`${dep.key}.${n}`, r[k].error); });
  return { epoch: r[0].error ? null : Number(r[0].value), selectable: r[1].error ? null : new Set(r[1].value.map((a) => a.toLowerCase())),
    banned: r[2].error ? new Map() : new Map(r[2].value.map((b) => [b.validator.toLowerCase(), { until: Number(b.untilEpochBanned), permanent: !!b.permanentlyBanned }])), quarantined: r[3].error ? new Set() : new Set(r[3].value.map((a) => a.toLowerCase())) };
}

// ---- staking and strike scans (shared by every profile, cached) ------------------------------------------
let stakingEvents = []; let strikes = []; let range = { staking: null, strikes: null };
(function loadStakeCache() {
  const c = store.get(STAKE_KEY);
  if (!c || c.v !== CHOOSER_CACHE || c.chain !== P.CHAIN_ID) return;
  stakingEvents = unpackEvents(c.staking); strikes = unpackEvents(c.strikes); range = c.range || range;
})();
function saveStakeCache() { const r = store.set(STAKE_KEY, { v: CHOOSER_CACHE, chain: P.CHAIN_ID, savedAt: Date.now(), range, staking: packEvents(stakingEvents), strikes: packEvents(strikes) }); if (r !== true) fail('cache.staking', r); }
async function scanStaking(head) {
  const sFrom = range.staking ? range.staking[1] + 1 : P.SCAN_FLOOR;
  if (sFrom <= head) {
    await scanRange(rpc, { from: sFrom, to: head, filter: { address: P.DEP_LIST.map((d) => d.staking), topics: [P.PROFILE_STAKING_TOPICS] }, size: 8000, onChunk: ({ to, logs }) => {
      mergeById(stakingEvents, logs.map(P.decodeProfileStakingLog).filter(Boolean)); range.staking = [range.staking ? range.staking[0] : sFrom, to]; vp.scanned.staking = range.staking;
      setPhase(`scanning staking events (block ${fmt(to)} of ${fmt(head)})`);
    } });
  }
  const kFrom = range.strikes ? range.strikes[1] + 1 : P.SCAN_FLOOR;
  if (kFrom <= head) {
    await scanRange(rpc, { from: kFrom, to: head, filter: { topics: [[P.STRIKE_TOPIC]] }, size: 8000, onChunk: ({ to, logs }) => {
      mergeById(strikes, logs.map(decodeStrikeLog).filter(Boolean)); range.strikes = [range.strikes ? range.strikes[0] : kFrom, to]; vp.scanned.strikes = range.strikes;
      setPhase(`scanning idleness strikes (block ${fmt(to)} of ${fmt(head)})`);
    } });
  }
  vp.scanned.staking = range.staking; vp.scanned.strikes = range.strikes;
  saveStakeCache();
}

// ---- per-validator data (cached per validator) ----------------------------------------------------------
let own = { lo: null, hi: null, events: [] }; let txInfo = new Map(); let ownerEv = { hi: null, events: [] }; let cv = null; // current chain reads for the profile
const ownKey = () => `${OWN_PREFIX}${vp.net}:${vp.addr}`;
function loadOwnCache() {
  const c = store.get(ownKey()); if (!c || c.v !== P.CACHE_VERSION) return;
  const u = P.unpackOwn(c.own, vp.net); if (u) own = u;
  txInfo = new Map(Object.entries(c.tx || {})); ownerEv = c.owner || ownerEv;
}
function saveOwnCache() {
  const body = { v: P.CACHE_VERSION, savedAt: Date.now(), own: P.packOwn({ lo: own.lo ?? P.SCAN_FLOOR, hi: own.hi ?? P.SCAN_FLOOR - 1, events: own.events, savedAt: Date.now() }), tx: Object.fromEntries(txInfo), owner: ownerEv };
  const idx = (store.get(OWN_INDEX, []) || []).filter((k) => k !== ownKey()); idx.unshift(ownKey());
  for (const k of idx.slice(KEEP_PROFILES)) store.del(k);
  store.set(OWN_INDEX, idx.slice(0, KEEP_PROFILES));
  let r = store.set(ownKey(), body);
  if (r !== true) { body.tx = {}; r = store.set(ownKey(), body); if (r !== true) fail('cache.profile', r); else fail('cache.profile', 'round outcomes too large for localStorage; they are kept in memory for this visit only'); }
}
const evKey = (e) => `${e.b}:${e.i}:${e.e}`;
async function scanOwn(head) {
  const dep = P.DEPLOYMENTS[vp.net];
  const from = own.hi != null ? own.hi + 1 : P.SCAN_FLOOR;
  if (from <= head) {
    const seen = new Set(own.events.map(evKey));
    const [f1, f2] = P.ownFilters(dep, vp.addr);
    for (const [k, f] of [[1, f1], [2, f2]]) {
      await scanRange(rpc, { from, to: head, filter: f, size: 20000, onChunk: ({ to, logs }) => {
        for (const l of logs) { const ev = P.decodeMainLog(l); if (ev && !seen.has(evKey(ev))) { seen.add(evKey(ev)); own.events.push(ev); } }
        setPhase(`scanning this validator's consensus events, pass ${k} of 2 (block ${fmt(to)} of ${fmt(head)})`); rebuildSoon();
      } });
    }
    own.events.sort((x, y) => x.b - y.b || x.i - y.i); own.lo = own.lo ?? P.SCAN_FLOOR; own.hi = head; vp.scanned.own = [own.lo, own.hi];
  }
  const oFrom = ownerEv.hi != null ? ownerEv.hi + 1 : P.SCAN_FLOOR;
  if (oFrom <= head) {
    setPhase('scanning owner changes of the validator wallet');
    await scanRange(rpc, { from: oFrom, to: head, filter: { address: vp.addr, topics: [[P.OWNERSHIP_TOPIC]] }, size: 20000, onChunk: ({ logs }) => {
      for (const l of logs) { const ev = P.decodeOwnershipLog(l); if (ev && !ownerEv.events.some((x) => x.b === ev.b && x.i === ev.i)) ownerEv.events.push(ev); }
    } });
    ownerEv.hi = head; vp.scanned.owner = [P.SCAN_FLOOR, head];
  }
  saveOwnCache();
}

/** Round outcomes: every consensus event of the validator's transactions, grouped and summarised per transaction. */
let contextBusy = false;
async function loadContext(budget) {
  if (contextBusy || vp.mode !== 'profile' || !vp.head) return; contextBusy = true;
  try {
    const dep = P.DEPLOYMENTS[vp.net]; const first = new Map();
    for (const ev of own.events) if (ev.tx && !first.has(ev.tx)) first.set(ev.tx, ev.b);
    // re-read a cached summary only while its transaction may still change (not final and recent)
    const todo = new Map([...first].filter(([tx, b]) => { const t = txInfo.get(tx); return !t || (!(t.fin || t.und || t.can) && b > vp.head - P.CONTEXT.after); }));
    const visible = currentPageTx();
    const batches = P.contextBatches(todo, { head: vp.head, priority: visible });
    vp.counts.contextPending = todo.size;
    const start = rpc.stats.requests;
    for (const bt of batches) {
      if (rpc.stats.requests - start >= budget) break;
      const got = new Map(bt.txIds.map((id) => [id, []]));
      await scanRange(rpc, { from: bt.from, to: bt.to, filter: P.contextFilter(dep, bt.txIds), size: 20000, onChunk: ({ logs }) => { for (const l of logs) { const ev = P.decodeMainLog(l); if (ev && got.has(ev.tx)) got.get(ev.tx).push(ev); } } });
      for (const [id, evs] of got) txInfo.set(id, P.summarizeTx(evs, vp.addr));
      vp.counts.contextPending = Math.max(0, vp.counts.contextPending - bt.txIds.length);
      setPhase(`loading round outcomes (${fmt(vp.counts.contextPending)} transactions left)`); rebuildSoon();
    }
    saveOwnCache();
  } catch (e) { fail('context', e); } finally { contextBusy = false; rebuild(); }
}

async function readProfileView(head) {
  const dep = P.DEPLOYMENTS[vp.net]; const st = dep.staking;
  setPhase('reading the staking contract and the validator wallet');
  const [stat, per] = await Promise.all([readStatus(dep), callMany([enc(st, S, 'validatorView', [vp.addr]), enc(st, S, 'validatorDelegatorCount', [vp.addr]), enc(st, S, 'validatorMinStake')])]);
  await readIds([vp.addr], true);
  const vv = per[0]; if (vv.error) fail('validatorView', vv.error);
  const v = vv.value || {}; const idn = ids[vp.addr] || {};
  for (const e of idn.err || []) fail(`wallet.${e}`, 'call failed (not a validator wallet on this chain?)');
  cv = { vStake: v.vStake ?? 0n, dStake: v.dStake ?? 0n, vDeposit: v.vDeposit ?? null, vWithdrawal: v.vWithdrawal ?? null, eBanned: v.eBanned != null ? Number(v.eBanned) : null, ePrimed: v.ePrimed != null ? Number(v.ePrimed) : null, unclaimed: v.hasUnclaimedRewards ?? null,
    delegators: per[1].error ? null : Number(per[1].value), minSelf: per[2].error ? null : P.toGen(per[2].value), identity: idn.id || null, owner: idn.o || null, operator: idn.op || null,
    selectable: stat.selectable ? stat.selectable.has(vp.addr) : false, bannedNow: stat.banned.has(vp.addr), banInfo: stat.banned.get(vp.addr) || null, quarantined: stat.quarantined.has(vp.addr), epoch: stat.epoch, head };
}

// ---- model --------------------------------------------------------------------------------------------
let rebuildTimer = null;
function rebuildSoon() { if (!rebuildTimer) rebuildTimer = setTimeout(() => { rebuildTimer = null; rebuild(); }, 700); }
function rebuild() {
  vp.counts.undecoded = stakingEvents.filter((x) => x.e === 'Undecoded').length + strikes.filter((x) => x.e === 'Undecoded').length + own.events.filter((x) => x.e === 'Undecoded').length;
  for (const u of stakingEvents.filter((x) => x.e === 'Undecoded').slice(0, 3)) if (!vp.errors.some((e) => e.message === u.why)) fail('decode', u.why);
  if (vp.mode === 'index') { renderIndex(); renderFresh(); return; }
  if (!vp.addr) { renderBadAddr(); renderFresh(); return; }
  const joined = stakingEvents.some((x) => x.dep === vp.net && x.e === 'VJoin' && x.v === vp.addr);
  const pv = cv ? { ...cv, joined: joined || own.events.length > 0 || (cv.vStake ?? 0n) > 0n } : null;
  const pr = P.buildProfile({ addr: vp.addr, dep: vp.net, view: pv, stakingEvents: stakingEvents.filter((x) => x.dep === vp.net), strikes, own: own.events, txInfo, ownerEvents: ownerEv.events });
  profile = pr;
  Object.assign(vp.counts, { stakingEvents: stakingEvents.filter((x) => x.dep === vp.net).length, strikes: pr.strikes.length, ownEvents: own.events.length, ownerEvents: ownerEv.events.length, transactions: pr.coverage.transactions, withContext: pr.coverage.withContext, rounds: pr.rounds.length, epochs: pr.epochs.length });
  vp.profile = { addr: pr.addr, net: pr.dep, status: pr.status, epochNow: pr.epochNow, moniker: pr.identity?.moniker || '', totals: pr.totals, agreement: pr.agreement, rates: pr.rates, recon: pr.recon, owner: { current: pr.owner.current, changes: pr.owner.changes, consistent: pr.owner.consistent }, operator: pr.operator, coverage: pr.coverage };
  vp.summaryText = P.summaryText(pr, { url: `${location.origin}${location.pathname}?addr=${vp.addr}&net=${vp.net}`, at: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC', depName: depName(vp.net) });
  renderProfile(); renderFresh();
}
let profile = null;

// ---- rendering: shared -------------------------------------------------------------------------------
function setPhase(p) { vp.phase = p; renderFresh(); }
function renderFresh() {
  sync(); const el = $('#fresh'); if (!el) return; el.replaceChildren();
  const cls = vp.state === 'error' ? 'error' : vp.state === 'ready' ? 'live' : 'loading';
  el.append(h('span', { class: `pill ${cls}` }, h('span', { class: 'ic' }), vp.state === 'ready' ? 'Up to date' : vp.state === 'error' ? 'Read failed' : 'Loading'),
    h('span', { class: 'fitem' }, vp.phase), h('span', { class: 'fitem' }, 'Head ', h('b', {}, fmt(vp.head))),
    h('span', { class: 'fitem' }, 'RPC requests ', h('b', {}, fmt(vp.counts.rpcRequests)), vp.counts.rpcRetries ? ` (${vp.counts.rpcRetries} retries)` : ''),
    vp.errors.length ? h('span', { class: 'fitem' }, 'Errors ', h('b', {}, String(vp.errors.length))) : '');
  $('#err').hidden = !vp.errors.length; if (vp.errors.length) { const e = vp.errors[vp.errors.length - 1]; $('#err').textContent = `Some reads failed (${vp.errors.length}). Latest: ${e.where}: ${e.message}`; }
  document.querySelectorAll('[data-dep]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.dep === vp.net)));
}
const panel = (title, sub, ...kids) => h('section', { class: 'panel' }, h('h2', {}, title), sub ? h('p', { class: 'sub' }, sub) : null, ...kids);
const kpi = (label, value, sub, title) => h('div', { class: 'kpi', title }, h('div', { class: 'k' }, label), h('div', { class: 'v' }, value), h('div', { class: 's' }, sub));
const stCls = (st) => `st st-${String(st).split(' ')[0].toLowerCase()}`;
function renderBadAddr() {
  $('#view').replaceChildren(panel('Not a valid address', null, h('p', {}, 'The ', h('span', { class: 'mono' }, 'addr'), ' parameter must be a 0x-prefixed, 40-hex-digit validator address. ', h('a', { href: `validator.html?net=${vp.net}` }, 'Open the validator index →'))));
}

// ---- rendering: index ----------------------------------------------------------------------------------
let indexRows = []; let indexQuery = qs.get('q') || '';
async function loadIndex() {
  const dep = P.DEPLOYMENTS[vp.net]; const st = dep.staking;
  setPhase(`reading ${dep.name} validators`);
  const c = await callMany([enc(st, S, 'validatorsJoinedCount')]); if (c[0].error) throw new Error(`validatorsJoinedCount: ${c[0].error}`);
  const count = Number(c[0].value); const pages = []; for (let i = 0; i < count; i += 100) pages.push(enc(st, S, 'getValidatorsJoined', [BigInt(i), 100n]));
  const joined = (await callMany(pages)).flatMap((r, k) => { if (r.error) { fail(`getValidatorsJoined#${k}`, r.error); return []; } return r.value.map((a) => a.toLowerCase()); });
  const stat = await readStatus(dep);
  setPhase(`reading ${joined.length} ${dep.name} validators' stake and identity`);
  const per = await callMany(joined.map((a) => enc(st, S, 'validatorView', [a])));
  await readIds(joined);
  indexRows = joined.map((a, k) => { const v = per[k].value || {}; const i = ids[a] || {};
    return { addr: a, moniker: i.id?.moniker || '', owner: i.o || null, operator: i.op || null, self: P.toGen(v.vStake ?? 0n), delegated: P.toGen(v.dStake ?? 0n),
      status: stat.banned.has(a) ? 'Banned' : stat.quarantined.has(a) ? 'Quarantined' : stat.selectable?.has(a) ? 'Selectable' : 'Not selectable' }; })
    .sort((x, y) => y.self + y.delegated - (x.self + x.delegated));
  vp.counts.validators = indexRows.length;
}
function renderIndex() {
  const rows = P.searchValidators(indexRows, indexQuery);
  $('#title').textContent = 'Validator Profiles';
  const v = $('#view');
  if (!v.querySelector('#iq')) {
    v.replaceChildren(panel(`${depName(vp.net)} validators`, 'Every validator that has joined this deployment\'s staking contract, largest stake first. Open one for its full history. You can also paste an address.',
      h('div', { class: 'filters' }, h('label', { class: 'small muted', for: 'iq' }, 'Search'), h('input', { id: 'iq', placeholder: 'Name, validator, owner or operator address', autocomplete: 'off', size: 36, value: indexQuery, oninput: (e) => { indexQuery = e.target.value; renderIndex(); },
        onkeydown: (e) => { if (e.key === 'Enter' && P.isAddress(e.target.value)) location.href = profileHref(e.target.value.trim()); } }), h('span', { class: 'muted small', id: 'ishown' })),
      h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Validator list' }, h('table', { id: 'it' }, h('thead', {}, h('tr', {}, ...['Validator', 'Status', 'Self stake (GEN)', 'Delegated (GEN)', 'Owner', 'Operator'].map((t, k) => h('th', { scope: 'col', class: k >= 2 && k <= 3 ? 'num' : null }, t)))), h('tbody', { id: 'ib' })))));
  }
  $('#ishown').textContent = indexRows.length ? `${rows.length} of ${indexRows.length}` : '';
  const body = $('#ib');
  body.replaceChildren(...(rows.length ? rows.map((r) => h('tr', {},
    h('td', {}, h('a', { href: profileHref(r.addr) }, r.moniker || '(no moniker)'), h('div', { class: 'small mono muted', text: short(r.addr) })),
    h('td', {}, h('span', { class: stCls(r.status), text: r.status })), h('td', { class: 'num', text: fmt(r.self) }), h('td', { class: 'num', text: fmt(r.delegated) }),
    h('td', {}, addrLink(r.owner)), h('td', {}, addrLink(r.operator))))
    : [h('tr', {}, h('td', { colspan: 6, class: 'muted', text: indexRows.length ? 'No validator matches.' : 'Loading…' }))]));
}

// ---- rendering: profile --------------------------------------------------------------------------------
let roundPage = 1; let roundFilter = 'all';
function currentPageTx() { if (!profile) return []; return P.page(filteredRounds(), roundPage, PAGE_SIZE).items.map((r) => r.tx); }
function filteredRounds() {
  const rs = profile ? profile.rounds : [];
  switch (roundFilter) {
    case 'disagreeFinal': return rs.filter((r) => r.agreeFinal === false);
    case 'timeout': return rs.filter((r) => r.vote === 'timeout');
    case 'replaced': return rs.filter((r) => r.replaced);
    case 'led': return rs.filter((r) => r.led);
    case 'appeal': return rs.filter((r) => r.kind === 'appeal');
    case 'novote': return rs.filter((r) => r.vote == null);
    default: return rs;
  }
}
function renderProfile() {
  const pr = profile; const t = pr.totals; const id = pr.identity || {};
  const name = id.moniker || short(pr.addr, 10, 8);
  $('#title').textContent = `${name} · ${depName(vp.net)}`; document.title = `${name} · Validator profile · GenLayer ${depName(vp.net)}`;
  const keepScroll = window.scrollY;
  const root = $('#view'); root.replaceChildren();
  root.append(h('p', { class: 'small' }, h('a', { href: `validator.html?net=${vp.net}` }, `← All ${depName(vp.net)} validators`)));
  if (pr.status === 'Not a validator here') {
    const other = vp.net === 'clarke' ? 'bradbury' : 'clarke';
    root.append(h('div', { class: 'panel callout' }, `No join, stake or consensus event for this address was found on ${depName(vp.net)} in the scanned range. `, h('a', { href: profileHref(pr.addr, other) }, `Try ${depName(other)} →`)));
  }

  // identity
  const logo = safeUrl(id.logoUri);
  const links = [['website', id.website], ['twitter', id.twitter && (safeUrl(id.twitter) || `https://x.com/${id.twitter.replace(/^@/, '')}`)], ['github', id.github && (safeUrl(id.github) || `https://github.com/${id.github}`)], ['telegram', id.telegram && (safeUrl(id.telegram) || `https://t.me/${id.telegram.replace(/^@/, '')}`)]]
    .map(([k, u]) => [k, safeUrl(u)]).filter(([, u]) => u);
  root.append(h('section', { class: 'panel' },
    h('div', { class: 'idrow' }, logo ? h('img', { src: logo, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy', onerror: (e) => e.target.remove() }) : null,
      h('div', {}, h('h2', {}, id.moniker || '(no moniker set)'), h('div', { class: 'small mono muted' }, pr.addr, ' · ', h('a', { href: `explorer.html#/address/${pr.addr}` }, 'explorer')),
        h('div', { style: 'margin-top:6px' }, h('span', { class: stCls(pr.status), text: pr.status }), pr.status === 'Banned' ? h('span', { class: 'small muted' }, ` ${viewBanText()}`) : null, ' ', h('span', { class: 'small muted' }, `epoch ${fmt(pr.epochNow)}${pr.joinEpoch != null ? ` · joined in epoch ${pr.joinEpoch}` : ''}`)))),
    id.description ? h('p', { class: 'small' }, id.description) : null,
    links.length || id.email ? h('p', { class: 'small' }, ...links.flatMap(([k, u], n) => [n ? ' · ' : '', h('a', { href: u, target: '_blank', rel: 'noopener nofollow' }, k)]), id.email ? h('span', { class: 'muted' }, `${links.length ? ' · ' : ''}${id.email}`) : null) : null,
    h('p', { class: 'note' }, 'Identity is the current getIdentity() of the validator wallet. Its change history is not shown: the genlayer-js 2.2.0 validator-wallet ABI declares setIdentity() but no event for it, so earlier identities are not readable from documented events.')));

  // summary card
  const txt = vp.summaryText;
  root.append(h('section', { class: 'kpis' },
    kpi('Stake now', pr.recon ? `${fmt(pr.recon.viewSelf)}` : '–', pr.recon ? `GEN self · ${fmt(pr.recon.viewDelegated)} GEN delegated` : '', 'validatorView().vStake and .dStake'),
    kpi('Votes revealed', fmt(t.votes), `${pct(pr.rates.agree)} agree · ${pct(pr.rates.disagree)} disagree · ${pct(pr.rates.timeout)} timeout`, 'VoteRevealed events naming this validator, whole history'),
    kpi('Agrees with final outcome', pct(pr.agreement.final.rate), `${fmt(pr.agreement.final.agree)} of ${fmt(pr.agreement.final.n)} comparable rounds`, 'Own vote class equals the class of the transaction\'s last round result (1 agree, 2 disagree, 3 timeout); other results are not comparable'),
    kpi('Leader', fmt(t.leaderSlots), `activations · ${fmt(t.leaderTimeouts)} leader timeouts`, 'TransactionActivated with this leader; TransactionLeaderTimeout attributed to the most recently activated leader'),
    kpi('Rewards primed', fmt(t.rewardsValidator + t.rewardsDelegator), `GEN in ${fmt(t.primedEpochs)} epochs · ${fmt(t.rewardsDelegator)} to delegators`, 'ValidatorPrime validatorRewards + delegatorRewards'),
    kpi('Strikes · bans · slashes', `${fmt(t.strikes)} · ${fmt(t.bans)} · ${fmt(t.slashes)}`, `quarantined ${fmt(t.quarantined)} time${t.quarantined === 1 ? '' : 's'}`, 'SlashedFromIdleness, ValidatorBannedIdleness, ValidatorSlash, ValidatorQuarantined')));
  const copyBtn = (label, text) => h('button', { type: 'button', onclick: async (e) => { try { await navigator.clipboard.writeText(text()); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Copy failed: select the text'; } setTimeout(() => { e.target.textContent = label; }, 1800); } }, label);
  root.append(h('section', { class: 'card' }, h('h2', {}, 'Shareable summary'), h('p', { class: 'sub' }, 'Plain text from the numbers on this page, for pasting into a chat, a forum post or a delegation note. No image is generated.'),
    h('pre', { id: 'sumtxt', tabindex: '0' }, txt), h('div', { class: 'tools' }, copyBtn('Copy summary', () => txt), copyBtn('Copy link', () => `${location.origin}${location.pathname}?addr=${pr.addr}&net=${vp.net}`))));

  // owner and operator
  const o = pr.owner; const op = pr.operator;
  root.append(panel('Owner and operator', 'The owner controls stake and identity; the operator signs consensus votes (validator FAQ).',
    h('dl', { class: 'kv' },
      h('dt', {}, 'Owner now'), h('dd', {}, addrLink(o.current, o.current || undefined), o.consistent === false ? h('span', { class: 'no' }, ' differs from the last OwnershipTransferred event') : null),
      h('dt', {}, 'Owner changes'), h('dd', {}, o.history.length ? `${o.changes} transfer${o.changes === 1 ? '' : 's'} after the first assignment` : 'no OwnershipTransferred event found on the wallet (current owner only)'),
      h('dt', {}, 'Operator at join'), h('dd', {}, op.atJoin ? addrLink(op.atJoin, op.atJoin) : h('span', { class: 'muted' }, 'no ValidatorJoin event found'), op.joinBlock ? h('span', { class: 'muted small' }, ` block ${fmt(op.joinBlock)}`) : null),
      h('dt', {}, 'Operator now'), h('dd', {}, addrLink(op.current, op.current || undefined), op.changedSinceJoin == null ? null : op.changedSinceJoin ? h('span', { class: 'no' }, ' changed since join') : h('span', { class: 'yes' }, ' same as at join'))),
    o.history.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Block'), h('th', {}, 'From'), h('th', {}, 'To'))),
      h('tbody', {}, ...o.history.map((x) => h('tr', {}, h('td', {}, x.h ? h('a', { href: `explorer.html#/tx/${x.h}` }, fmt(x.b)) : fmt(x.b)), h('td', {}, /^0x0{40}$/.test(x.prev) ? h('span', { class: 'muted' }, '(initial assignment)') : addrLink(x.prev, x.prev)), h('td', {}, addrLink(x.next, x.next))))))) : null,
    h('p', { class: 'note' }, 'Intermediate operator changes are not listed: initiateOperatorTransfer() and completeOperatorTransfer() declare no event in the SDK ABI, so only the operator at join (ValidatorJoin) and now (operator()) are compared.')));

  // stake timeline
  const sp = panel('Stake timeline', 'Self and delegated stake rebuilt forward from zero by adding every ValidatorJoin, ValidatorDeposit, DelegatorJoin and ValidatorPrime reward and subtracting every ValidatorExit, DelegatorExit and ValidatorSlash.');
  sp.append(stakeChart(pr.stake));
  if (pr.recon) sp.append(h('p', { class: 'small' }, `Rebuilt now: ${fmt(pr.recon.rebuiltSelf)} GEN self, ${fmt(pr.recon.rebuiltDelegated)} GEN delegated. validatorView now: ${fmt(pr.recon.viewSelf)} and ${fmt(pr.recon.viewDelegated)}. Difference: ${fmt(pr.recon.diffSelf, 2)} and ${fmt(pr.recon.diffDelegated, 2)} GEN.`,
    Math.abs(pr.recon.diffSelf) > 1 || Math.abs(pr.recon.diffDelegated) > 1 ? h('span', { class: 'muted' }, ' A difference is expected while deposits or withdrawals are pending, and if ValidatorExit or DelegatorExit amounts are in shares rather than GEN (not documented).') : null));
  if (viewPending()) sp.append(h('p', { class: 'small muted' }, viewPending()));
  sp.append(h('details', {}, h('summary', {}, `All ${pr.stake.length} stake events (table view of the chart)`), h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ...['Block', 'Epoch', 'Event', 'Counterparty', 'Self Δ', 'Delegated Δ', 'Self after', 'Delegated after'].map((x, k) => h('th', { class: k >= 4 ? 'num' : null }, x)))),
    h('tbody', {}, ...[...pr.stake].reverse().map((x) => h('tr', {}, h('td', {}, fmt(x.b)), h('td', {}, fmt(x.epoch)), h('td', {}, STAKE_LABEL[x.e] + (x.primeEpoch != null ? ` (epoch ${x.primeEpoch})` : '') + (x.claim != null ? ` ${fmt(x.claim)} GEN` : '')), h('td', {}, x.who ? addrLink(x.who) : ''),
      h('td', { class: 'num' }, x.dV ? fmt(x.dV, 2) : ''), h('td', { class: 'num' }, x.dD ? fmt(x.dD, 2) : ''), h('td', { class: 'num' }, fmt(x.V)), h('td', { class: 'num' }, fmt(x.D)))))))));
  root.append(sp);

  // epoch table
  const EC = [['epoch', 'Epoch'], ['rounds', 'Rounds'], ['votes', 'Votes'], ['agree', 'Agree'], ['disagree', 'Disagree'], ['timeout', 'Timeout'], ['leaderSlots', 'Leader slots'], ['leaderTimeouts', 'Leader timeouts'], ['validatorRewards', 'Validator rewards'], ['delegatorRewards', 'Delegator rewards'], ['feeRewards', 'Fee rewards'], ['strikes', 'Strikes'], ['slashes', 'Slashes'], ['bans', 'Bans'], ['endSelf', 'Self stake at end'], ['endDelegated', 'Delegated at end']];
  root.append(panel('Epoch by epoch', 'Rounds = consensus rounds this validator was seated in or voted in (from round outcomes where loaded). Votes from VoteRevealed. Rewards by the ValidatorPrime epoch field, GEN. Strikes by the epoch current at their block (three-strikes study). Newest first.',
    h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Epoch table' }, h('table', {}, h('thead', {}, h('tr', {}, ...EC.map(([, l], k) => h('th', { class: k ? 'num' : null, scope: 'col' }, l)))),
      h('tbody', {}, ...(pr.epochs.length ? pr.epochs.map((r) => h('tr', {}, ...EC.map(([key], k) => h('td', { class: k ? 'num' : null }, key.endsWith('Rewards') || key.startsWith('end') ? fmt(r[key]) : fmt(r[key])))))
        : [h('tr', {}, h('td', { colspan: EC.length, class: 'muted' }, 'No epoch activity read yet.'))])))),
    h('p', { class: 'note' }, '"Selected" (in the selectable set) per past epoch is not shown: the staking contract exposes selectableValidators() for now only, and no documented event records selection.')));

  // rounds
  const rs = filteredRounds(); const pg = P.page(rs, roundPage, PAGE_SIZE); roundPage = pg.page;
  const FL = [['all', 'All rounds'], ['disagreeFinal', 'Disagreed with final outcome'], ['timeout', 'Timeout votes'], ['novote', 'No vote revealed'], ['replaced', 'Replaced'], ['led', 'As leader'], ['appeal', 'Appeal rounds']];
  const resName = (r) => (r == null ? '–' : P.RESULT_NAME[r] || `result ${r}`);
  const yn = (b) => (b == null ? h('span', { class: 'muted' }, '–') : b ? h('span', { class: 'yes' }, 'yes') : h('span', { class: 'no' }, 'no'));
  root.append(panel('Every round it sat in', `${fmt(pr.coverage.transactions)} transactions found; round outcomes loaded for ${fmt(pr.coverage.withContext)}. Newest first, ${PAGE_SIZE} per page.`,
    h('div', { class: 'filters' }, h('label', { class: 'small muted', for: 'rf' }, 'Show'), h('select', { id: 'rf', onchange: (e) => { roundFilter = e.target.value; roundPage = 1; rebuild(); } }, ...FL.map(([k, l]) => h('option', { value: k, selected: roundFilter === k }, l))),
      pr.coverage.withContext < pr.coverage.transactions ? h('button', { type: 'button', onclick: () => loadContext(CONTEXT_BUDGET) }, `Load more outcomes (${fmt(pr.coverage.transactions - pr.coverage.withContext)} left)`) : null),
    h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Rounds' }, h('table', {}, h('thead', {}, h('tr', {}, ...['Block', 'Epoch', 'Transaction', 'Contract', 'Round', 'Seated', 'Vote', 'Round outcome', 'Final outcome', 'Agrees with final'].map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, ...(pg.items.length ? pg.items.map((r) => h('tr', {}, h('td', {}, fmt(r.b)), h('td', {}, fmt(r.epoch)), h('td', {}, txLink(r.tx)), h('td', {}, r.ctx ? contractLink(r.contract) : h('span', { class: 'muted small' }, 'not loaded')),
        h('td', {}, r.kind + (r.led ? ' · leader' : '')), h('td', {}, r.replaced ? 'replaced' : r.seated ? 'yes' : '–'),
        h('td', { class: r.vote ? `vote-${r.vote}` : 'muted' }, r.vote || (r.committed ? 'committed, no reveal' : 'none')), h('td', {}, resName(r.res)), h('td', {}, r.ctx ? resName(r.final) : h('span', { class: 'muted small' }, 'not loaded')), h('td', {}, yn(r.agreeFinal))))
        : [h('tr', {}, h('td', { colspan: 10, class: 'muted' }, pr.rounds.length ? 'No round matches this filter.' : 'No consensus round found for this validator yet.'))])))),
    h('div', { class: 'pager' }, h('button', { type: 'button', disabled: pg.page <= 1, onclick: () => { roundPage--; rebuild(); loadContext(40); } }, '← Newer'), h('span', { class: 'small muted' }, `Page ${pg.page} of ${pg.pages} · ${fmt(pg.total)} rounds`), h('button', { type: 'button', disabled: pg.page >= pg.pages, onclick: () => { roundPage++; rebuild(); loadContext(40); } }, 'Older →')),
    h('p', { class: 'note' }, `Agreement with the round outcome: ${pct(pr.agreement.round.rate)} of ${fmt(pr.agreement.round.n)} comparable rounds. Results 4 (deterministic violation) and 5 (no majority) have no matching vote and are not counted.`)));

  // bans, quarantine, slashes, strikes
  const hist = [
    ...pr.bans.map((x) => [x.b, 'Banned (idleness)', `epoch ${x.from} until epoch ${x.until}`, x.tx]),
    ...pr.banLifts.map((x) => [x.b, x.all ? 'All bans removed (network-wide)' : 'Ban removed', `epoch ${x.epoch}`, null]),
    ...pr.quarantine.map((x) => [x.b, x.e === 'in' ? 'Quarantined' : 'Quarantine removed', `epoch ${x.epoch}${x.at != null ? ` (quarantinedAt ${x.at})` : ''}`, null]),
    ...pr.slashes.map((x) => [x.b, 'Slashed', `${fmt(x.self, 2)} GEN self, ${fmt(x.delegated, 2)} GEN delegated (epoch ${x.epoch})`, null]),
    ...pr.strikes.map((x) => [x.b, 'Idleness strike', `${x.typeName} · epoch ${x.epoch}`, x.tx]),
  ].sort((a, b) => b[0] - a[0]);
  root.append(panel('Bans, quarantine, slashes and strikes', 'ValidatorBannedIdleness, ValidatorBanRemoved, AllValidatorBansRemoved, ValidatorQuarantined / ValidatorQuarantineRemoved, ValidatorSlash, and SlashedFromIdleness from any contract. Strike types are the idleness-bans study\'s reading, not GenLayer documentation.',
    hist.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Block'), h('th', {}, 'Event'), h('th', {}, 'Detail'), h('th', {}, 'Transaction'))),
      h('tbody', {}, ...hist.map(([b, e, d, tx]) => h('tr', {}, h('td', {}, fmt(b)), h('td', {}, e), h('td', {}, d), h('td', {}, tx && !/^0x0+$/.test(tx) ? txLink(tx) : '')))))) : h('p', { class: 'muted' }, 'None on record in the scanned range.'),
    h('p', { class: 'small' }, h('a', { href: `penalties.html?addr=${pr.addr}&net=${vp.net}`, title: 'Penalty and Tribunal Explorer for this validator' }, 'Penalties tab: pending slashes and their clock, tribunals, judicial restrictions, and what share of a slash falls on delegators →'))));

  root.append(panel('What this page does not show, and why', null, h('ul', { class: 'small left-out' },
    h('li', {}, 'Identity change history and intermediate operator transfers: no documented event (see above).'),
    h('li', {}, 'Past selection into the selectable set: no documented event; only the current set is readable.'),
    h('li', {}, 'Rounds it was seated in but never committed, revealed, led or was replaced from are only found through the committee lists of transactions it otherwise touched.'),
    h('li', {}, 'Leader timeouts follow the consensus page\'s rule (most recently activated leader) and need round outcomes loaded.'),
    h('li', {}, h('a', { href: 'https://github.com/yoyoblair333-wq/clarke-network-dashboard/blob/main/docs/VALIDATOR_PROFILES.md' }, 'Sources, formulas and limits →')))));
  window.scrollTo(0, keepScroll);
}
const STAKE_LABEL = { VJoin: 'Validator join', VDeposit: 'Validator deposit', VExit: 'Validator exit', VClaim: 'Validator claim', DJoin: 'Delegation in', DExit: 'Delegation out', Prime: 'Rewards primed', Slash: 'Slash' };
function viewBanText() { const b = cv?.banInfo; return b ? (b.permanent ? '(permanent flag set)' : `until epoch ${b.until}`) : ''; }
function viewPending() {
  if (!cv) return '';
  const parts = [];
  if (cv.vDeposit != null && cv.vDeposit > 0n) parts.push(`${fmt(P.toGen(cv.vDeposit))} GEN deposit pending`);
  if (cv.vWithdrawal != null && cv.vWithdrawal > 0n) parts.push(`${fmt(P.toGen(cv.vWithdrawal))} GEN withdrawal pending`);
  if (cv.unclaimed) parts.push('unclaimed rewards flag set');
  return parts.length ? `validatorView also reports: ${parts.join(', ')}.` : '';
}

// ---- stake chart: two step lines, one GEN axis, legend + end labels, crosshair tooltip ----------------
function stakeChart(points) {
  const wrap = h('div', { class: 'chart' });
  if (points.length < 1) { wrap.append(h('p', { class: 'muted' }, 'No stake events read yet.')); return wrap; }
  const W0 = 900; const H0 = 260; const m = { l: 64, r: 96, t: 12, b: 28 };
  const xs = points.map((p) => p.b); const x0 = Math.min(...xs); const x1 = Math.max(vp.head || 0, ...xs);
  const yMax = Math.max(1, ...points.map((p) => Math.max(p.V, p.D))) * 1.08;
  const X = (b) => m.l + ((b - x0) / Math.max(1, x1 - x0)) * (W0 - m.l - m.r); const Y = (v) => H0 - m.b - (Math.max(0, v) / yMax) * (H0 - m.t - m.b);
  const svg = s('svg', { viewBox: `0 0 ${W0} ${H0}`, role: 'img', 'aria-label': `Stake over time: self stake now ${fmt(points[points.length - 1].V)} GEN, delegated ${fmt(points[points.length - 1].D)} GEN` });
  for (let k = 0; k <= 4; k++) { const v = (yMax / 4) * k; svg.append(s('line', { class: 'grid', x1: m.l, x2: W0 - m.r, y1: Y(v), y2: Y(v) }), s('text', { x: m.l - 6, y: Y(v) + 4, 'text-anchor': 'end' }, fmt(v))); }
  svg.append(s('text', { x: m.l, y: H0 - 6 }, `block ${fmt(x0)}`), s('text', { x: W0 - m.r, y: H0 - 6, 'text-anchor': 'end' }, `block ${fmt(x1)}`));
  const path = (key) => { let d = ''; points.forEach((p, k) => { d += k ? ` H${X(p.b).toFixed(1)} V${Y(p[key]).toFixed(1)}` : `M${X(p.b).toFixed(1)} ${Y(p[key]).toFixed(1)}`; }); return `${d} H${X(x1).toFixed(1)}`; };
  const series = [['V', 'Self stake', 'var(--s1)'], ['D', 'Delegated stake', 'var(--s2)']];
  const last = points[points.length - 1];
  const ends = series.map(([k]) => Y(last[k])); if (Math.abs(ends[0] - ends[1]) < 14) { if (ends[0] <= ends[1]) ends[1] = ends[0] + 14; else ends[0] = ends[1] + 14; }
  series.forEach(([k, label, col], n) => { svg.append(s('path', { d: path(k), fill: 'none', stroke: col, 'stroke-width': 2, 'stroke-linejoin': 'round' }), s('text', { x: W0 - m.r + 6, y: ends[n] + 4 }, label.split(' ')[0])); });
  const cross = s('line', { class: 'axis', y1: m.t, y2: H0 - m.b, visibility: 'hidden' });
  const hit = s('rect', { x: m.l, y: m.t, width: W0 - m.l - m.r, height: H0 - m.t - m.b, fill: 'transparent' });
  svg.append(cross, hit);
  const tip = $('#tip');
  hit.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect(); const bx = x0 + ((e.clientX - r.left) * (W0 / r.width) - m.l) / (W0 - m.l - m.r) * (x1 - x0);
    let p = points[0]; for (const q of points) { if (q.b <= bx) p = q; else break; }
    cross.setAttribute('x1', X(Math.max(p.b, Math.min(bx, x1)))); cross.setAttribute('x2', cross.getAttribute('x1')); cross.setAttribute('visibility', 'visible');
    tip.replaceChildren(h('div', { class: 'tt' }, `after block ${fmt(p.b)} · epoch ${p.epoch} · ${STAKE_LABEL[p.e]}`), ...series.map(([k, label, col]) => h('div', { class: 'tr' }, h('span', { class: 'tk' }, h('span', { class: 'sw', style: `background:${col}` }), label), h('b', {}, `${fmt(p[k])} GEN`))));
    tip.hidden = false; tip.style.left = `${Math.min(window.innerWidth - 250, e.clientX + 14)}px`; tip.style.top = `${e.clientY + 14}px`;
  });
  hit.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; });
  wrap.append(h('div', { class: 'legend' }, ...series.map(([, label, col]) => h('span', {}, h('i', { class: 'sw line', style: `background:${col}` }), label)), h('span', {}, 'GEN, by block')), svg);
  return wrap;
}

// ---- run loop --------------------------------------------------------------------------------------------
let busy = false;
async function run() {
  if (busy) return; busy = true; const t0 = Date.now(); vp.state = vp.state === 'ready' ? 'partial' : 'loading';
  try {
    vp.head = parseInt(await rpc.call('eth_blockNumber', []), 16); sync();
    if (vp.mode === 'index') { await loadIndex(); rebuild(); }
    else if (vp.addr) {
      await readProfileView(vp.head); rebuild(); vp.state = 'partial';
      setPhase('scanning staking events'); await scanStaking(vp.head); rebuild();
      await scanOwn(vp.head); rebuild();
      await loadContext(CONTEXT_BUDGET);
    }
    vp.state = 'ready'; vp.phase = `updated ${new Date().toLocaleTimeString()}${vp.counts.withContext < vp.counts.transactions ? ` · round outcomes for ${fmt(vp.counts.transactions - vp.counts.withContext)} transactions still to load` : ''}`;
    vp.lastRun = { at: new Date().toISOString(), ms: Date.now() - t0 };
  } catch (e) { fail('run', e); vp.state = profile || indexRows.length ? 'partial' : 'error'; vp.phase = 'stopped on an error (see below)'; }
  busy = false; rebuild();
}

function wire() {
  document.querySelectorAll('[data-dep]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.dep === vp.net) return;
    const u = new URL(location.href); u.searchParams.set('net', b.dataset.dep); location.href = u.toString(); // a fresh load keeps each deployment's state separate
  }));
  $('#refresh').addEventListener('click', () => run());
}

wire();
if (vp.mode === 'profile' && vp.addr) loadOwnCache();
rebuild(); run(); setInterval(run, REFRESH_MS);
