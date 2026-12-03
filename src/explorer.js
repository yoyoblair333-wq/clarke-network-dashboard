// Clarke Explorer: an open-source block explorer for the GenLayer Clarke testnet (chain 4221).
// It is static, with no backend and no indexer: every page is read live from the public JSON-RPC.
// GenLayer-specific: consensus calls (commit / reveal / activate / finalize) are decoded and linked
// to the intelligent-contract transaction they act on, which is decoded with the official genlayer-js SDK.
import { createPublicClient, http, formatEther, formatGwei, getAddress, isAddress, isHash,
  decodeFunctionData, decodeEventLog, toFunctionSelector, toEventSelector } from 'viem';
import { createClient } from 'genlayer-js';
import { testnetClarke, testnetBradbury } from 'genlayer-js/chains';
import WALLET from '../abis.json';

const VERSION = '1.0.0';
const DEFAULT_RPC = 'https://rpc.testnet-chain.genlayer.com';
const qs = new URLSearchParams(location.search);
const RPC = qs.get('rpc') || DEFAULT_RPC;
const OFFICIAL = 'https://scan.testnet-chain.genlayer.com';

// ---------------------------------------------------------------------------------------------
// Rate-limit aware fetch. The public RPC (Conduit) answers bursts with JSON-RPC error -32017 or
// HTTP 429. Every RPC request from viem AND genlayer-js goes through this one queue, with retry
// and exponential backoff, so pages degrade to "slower" instead of "broken".
// ---------------------------------------------------------------------------------------------
const nativeFetch = window.fetch.bind(window);
const LIMIT = RPC === DEFAULT_RPC ? 3 : 8;
let inflight = 0; const queue = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = { requests: 0, retries: 0 };
window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input?.url;
  if (!url || !url.startsWith(RPC)) return nativeFetch(input, init);
  while (inflight >= LIMIT) await new Promise((r) => queue.push(r));
  inflight++;
  try {
    for (let attempt = 0; ; attempt++) {
      stats.requests++;
      let res;
      try { res = await nativeFetch(input, init); } catch (e) { if (attempt >= 5) throw e; stats.retries++; await sleep(500 * 2 ** attempt); continue; }
      if (res.status === 429 && attempt < 6) { stats.retries++; await sleep(400 * 2 ** attempt + Math.random() * 300); continue; }
      if (res.ok && attempt < 6) {
        const text = await res.clone().text();
        if (/"code"\s*:\s*-32017|rate limit/i.test(text) && !/"result"/.test(text)) { stats.retries++; await sleep(400 * 2 ** attempt + Math.random() * 300); continue; }
      }
      return res;
    }
  } finally { inflight--; const n = queue.shift(); if (n) n(); }
};

const chain = { ...testnetClarke, rpcUrls: { default: { http: [RPC] } } };
const client = createPublicClient({ chain, transport: http(RPC, { batch: false, retryCount: 1, timeout: 25000 }) });

// ---------------------------------------------------------------------------------------------
// GenLayer deployments. Chain 4221 hosts more than one GenLayer consensus deployment at once,
// all reachable through the same RPC. Clarke and Bradbury addresses come from genlayer-js; the
// third was found on chain (its staking contract drives epochAdvance) and is resolved through its
// own AddressManager. Every address, vote and GenLayer transaction is tagged with its deployment.
// ---------------------------------------------------------------------------------------------
const withAddrs = (base, name, m) => ({ ...base, name, consensusMainContract: { ...base.consensusMainContract, address: m.main },
  consensusDataContract: { ...base.consensusDataContract, address: m.data }, stakingContract: { ...base.stakingContract, address: m.staking } });
const NETS = [
  { key: 'clarke', name: 'Clarke', chain: testnetClarke },
  { key: 'bradbury', name: 'Bradbury', chain: testnetBradbury },
  { key: 'd3', name: 'Deployment 3', note: 'Not listed in genlayer-js; found on chain via its AddressManager 0x3f71…38e0',
    chain: withAddrs(testnetBradbury, 'GenLayer deployment 3', { main: '0x2e2766CBC3E5E61cE93bbCDcbb3EACB82082a019', data: '0xc5fA6F82BEE53598825d6EDf7e3e24613082c75b', staking: '0xd8FBa96c0DbB0257028dBC0107060b958e5C7113' }) },
];
for (const n of NETS) { n.staking = getAddress(n.chain.stakingContract.address); n.main = getAddress(n.chain.consensusMainContract.address); n.gl = createClient({ chain: n.chain, endpoint: RPC }); }
const NET = Object.fromEntries(NETS.map((n) => [n.key, n]));
const netTag = (k) => (k && NET[k] ? `<span class="net n-${k}" title="${esc(NET[k].note || `GenLayer ${NET[k].name} deployment`)}">${esc(NET[k].name)}</span>` : '');

// ---------------------------------------------------------------------------------------------
// ABI registry: every GenLayer system contract ABI shipped in genlayer-js (MIT), indexed by
// function selector and event topic so any call or log on Clarke can be decoded.
// ---------------------------------------------------------------------------------------------
const SYS = {
  ConsensusMain: testnetClarke.consensusMainContract, ConsensusData: testnetClarke.consensusDataContract,
  Staking: testnetClarke.stakingContract, FeeManager: testnetClarke.feeManagerContract,
  RoundsStorage: testnetClarke.roundsStorageContract, Appeals: testnetClarke.appealsContract,
};
const STAKING = getAddress(SYS.Staking.address);
const STAKING_ABI = SYS.Staking.abi;
const FN = new Map(); const EV = new Map();
const ABI_SOURCES = [...Object.entries(SYS), ...Object.entries({ ConsensusMain: testnetBradbury.consensusMainContract, ConsensusData: testnetBradbury.consensusDataContract, Staking: testnetBradbury.stakingContract })];
for (const [name, c] of ABI_SOURCES) for (const item of c.abi || []) {
  try {
    if (item.type === 'function') { const s = toFunctionSelector(item); if (!FN.has(s)) FN.set(s, { item, name }); }
    if (item.type === 'event') { const t = toEventSelector(item); if (!EV.has(t)) EV.set(t, { item, name }); }
  } catch { /* skip malformed */ }
}
const ARBOS = '0x00000000000000000000000000000000000a4b05';
const labels = new Map([[ARBOS, 'ArbOS (system)']]);
const addrNet = new Map(); // address (lowercase) -> deployment key (system contracts and validator wallets)
for (const n of NETS) { labels.set(n.staking.toLowerCase(), 'Staking'); addrNet.set(n.staking.toLowerCase(), n.key); labels.set(n.main.toLowerCase(), 'ConsensusMain'); addrNet.set(n.main.toLowerCase(), n.key); }
const validatorNames = new Map(); // validator wallet (lowercase) -> moniker
const netOfAddr = (a) => (a ? addrNet.get(a.toLowerCase()) : undefined);

// friendly names for the GenLayer consensus lifecycle
const METHOD_INFO = {
  addTransaction: ['Submit', 'A new intelligent-contract transaction enters the consensus queue'],
  activateTransaction: ['Activate', 'An activator picks up the transaction and draws the validator set (VRF)'],
  leaderRevealVote: ['Leader proposal', 'The leader executes the contract and reveals its result'],
  commitVote: ['Commit vote', 'A validator commits a hidden vote on the leader result'],
  revealVote: ['Reveal vote', 'A validator reveals its vote (agree / disagree / timeout)'],
  finalizeTransaction: ['Finalize', 'The appeal window has passed; the result becomes final'],
  finalizeTransactionDeferred: ['Finalize', 'Deferred finalization'],
  epochAdvance: ['Epoch advance', 'The staking contract moves to the next epoch'],
  validatorPrime: ['Validator prime', 'A validator primes its stake so it counts in the next epoch'],
  validatorJoin: ['Validator join', 'A new validator registers with a self-stake'],
  validatorDeposit: ['Validator deposit', 'A validator adds self-stake'],
  delegatorJoin: ['Delegate', 'A delegator stakes with a validator'],
  startBlock: ['ArbOS block start', 'Internal L2 bookkeeping transaction (one per block)'],
};
const SYSTEM_SELECTORS = new Set(['0x6bf6a42d']);
const GL_STEPS = ['PENDING', 'PROPOSING', 'COMMITTING', 'REVEALING', 'ACCEPTED', 'FINALIZED'];

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (h, a = 8, b = 6) => (h ? `${h.slice(0, a)}…${h.slice(-b)}` : '—');
const num = (n) => Number(n).toLocaleString();
const gen = (wei, d = 4) => Number(formatEther(BigInt(wei ?? 0))).toLocaleString(undefined, { maximumFractionDigits: d });
const ago = (ts) => { const s = Math.max(0, Math.floor(Date.now() / 1000 - Number(ts))); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ago` : `${Math.floor(s / 86400)}d ago`; };
const when = (ts) => (Number(ts) > 0 ? new Date(Number(ts) * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC') : '—');
const copyBtn = (v) => `<button class="copy" data-copy="${esc(v)}" title="Copy" aria-label="Copy">⧉</button>`;
const nameOf = (a) => { if (!a) return ''; const k = a.toLowerCase(); return validatorNames.get(k) || labels.get(k) || ''; };
const aLink = (a, full = false) => {
  if (!a) return '<span class="muted">contract creation</span>';
  const n = nameOf(a);
  const nk = netOfAddr(a);
  return `<a class="mono addr"${full ? ' data-full="1"' : ''} href="#/address/${a}" title="${a}${nk ? ` · ${NET[nk].name}` : ''}">${nk && n ? `<span class="nd n-${nk}"></span>` : ''}${n ? `<span class="lbl">${esc(n)}</span>` : ''}${full ? a : n ? `<span class="muted small">${short(a, 6, 4)}</span>` : short(a)}</a>`;
};
// Re-render address chips in place once names (monikers, registry keys) arrive, without reloading the page.
function relabel() { document.querySelectorAll('#view a.addr').forEach((el) => { const a = el.getAttribute('href').split('/').pop(); const full = el.dataset.full === '1'; const tmp = document.createElement('div'); tmp.innerHTML = aLink(a, full); const n = tmp.firstElementChild; if (n && n.innerHTML !== el.innerHTML) el.innerHTML = n.innerHTML; }); }
const bLink = (n) => `<a href="#/block/${n}">${num(n)}</a>`;
const tLink = (h) => `<a class="mono" href="#/tx/${h}" title="${h}">${short(h, 10, 6)}</a>`;
const gLink = (id, net) => `<a class="mono gl" href="#/gltx/${id}${net ? `/${net}` : ''}" title="GenLayer transaction ${id}">${short(id, 10, 6)}</a>`;
const kv = (rows) => `<table class="kv">${rows.filter(Boolean).map(([k, v, tip]) => `<tr><th${tip ? ` title="${esc(tip)}"` : ''}>${k}</th><td>${v}</td></tr>`).join('')}</table>`;
const stringify = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x), 2);
const fmtArg = (x) => (typeof x === 'bigint' ? x.toString() : typeof x === 'string' ? x : stringify(x));
const errText = (e) => { let m = ''; for (let c = e, i = 0; c && i < 6; c = c.cause, i++) m = m || c.shortMessage || c.message; return m || String(e); };

function findTxId(args) {
  if (!args) return null;
  if (typeof args === 'object' && !Array.isArray(args)) {
    for (const [k, v] of Object.entries(args)) {
      if (/txid/i.test(k) && typeof v === 'string' && isHash(v)) return v;
      if (v && typeof v === 'object') { const r = findTxId(v); if (r) return r; }
    }
  } else if (Array.isArray(args)) for (const v of args) { const r = v && typeof v === 'object' ? findTxId(v) : null; if (r) return r; }
  return null;
}
function decodeCall(input) {
  if (!input || input === '0x') return { method: 'Transfer', friendly: 'Transfer', args: null, txId: null };
  const sel = input.slice(0, 10).toLowerCase();
  const hit = FN.get(sel);
  if (!hit) return { method: sel, friendly: SYSTEM_SELECTORS.has(sel) ? METHOD_INFO.startBlock[0] : sel, args: null, txId: null, system: SYSTEM_SELECTORS.has(sel) };
  try {
    const d = decodeFunctionData({ abi: [hit.item], data: input });
    const named = {}; (hit.item.inputs || []).forEach((inp, i) => { named[inp.name || `arg${i}`] = d.args?.[i]; });
    let txId = findTxId(named);
    if (!txId && /^(commitVote|revealVote|activateTransaction|finalizeTransaction|finalizeTransactionDeferred)$/.test(d.functionName) && isHash(String(d.args?.[0]))) txId = d.args[0];
    return { method: d.functionName, friendly: METHOD_INFO[d.functionName]?.[0] || d.functionName, contract: hit.name, args: named, txId };
  } catch { return { method: hit.item.name, friendly: METHOD_INFO[hit.item.name]?.[0] || hit.item.name, contract: hit.name, args: null, txId: null }; }
}
function decodeLog(l) {
  const hit = EV.get(l.topics?.[0]);
  if (!hit) return null;
  try { const d = decodeEventLog({ abi: [hit.item], data: l.data, topics: l.topics }); return { name: d.eventName, args: d.args, contract: hit.name, txId: findTxId(d.args) }; } catch { return { name: hit.item.name, args: null, contract: hit.name }; }
}
// Human-readable values for consensus enums (same numbering as genlayer-js).
const VOTE = ['not voted', 'agree (finished with return)', 'finished with error', 'timeout', 'disagree (non-det)', 'deterministic violation'];
const RESULT = ['idle', 'majority agree', 'majority disagree', 'majority timeout', 'deterministic violation', 'no majority'];
const STATUS = ['uninitialized', 'pending', 'proposing', 'committing', 'revealing', 'accepted', 'undetermined', 'finalized', 'canceled', 'appeal revealing', 'appeal committing', 'validators timeout', 'leader timeout', 'leader revealing'];
function fmtVal(k, v, net) {
  const key = k.replace(/^_/, '');
  if (typeof v === 'string' && isAddress(v, { strict: false }) && v.length === 42) return aLink(v);
  if (/txid/i.test(key) && typeof v === 'string' && isHash(v)) return gLink(v, net);
  const n = typeof v === 'bigint' || typeof v === 'number' ? Number(v) : null;
  if (n != null && /^votetype$/i.test(key) && VOTE[n]) return `${n} <span class="muted">· ${VOTE[n]}</span>`;
  if (n != null && /^result$/i.test(key) && RESULT[n]) return `${n} <span class="muted">· ${RESULT[n]}</span>`;
  if (n != null && /status$/i.test(key) && STATUS[n]) return `${n} <span class="muted">· ${STATUS[n]}</span>`;
  if (typeof v === 'bigint' && /amount|stake|value|bond|fee/i.test(key)) return `${esc(v.toString())} <span class="muted">· ${gen(v)} GEN</span>`;
  return `<span class="mono small wrap">${esc(fmtArg(v))}</span>`;
}
const methodTag = (d) => `<span class="tag m-${esc(d.method)}" title="${esc(METHOD_INFO[d.method]?.[1] || d.method)}">${esc(d.friendly)}</span>`;

// ---------------------------------------------------------------------------------------------
// cached reads
// ---------------------------------------------------------------------------------------------
const blockCache = new Map();
function getBlock(n) {
  const k = String(n);
  if (!blockCache.has(k)) blockCache.set(k, client.getBlock({ blockNumber: BigInt(n), includeTransactions: true }).catch((e) => { blockCache.delete(k); throw e; }));
  if (blockCache.size > 600) blockCache.delete(blockCache.keys().next().value);
  return blockCache.get(k);
}
async function getBlocks(head, count) {
  const nums = []; for (let i = 0n; i < BigInt(count) && head - i >= 0n; i++) nums.push(head - i);
  return (await Promise.all(nums.map((n) => getBlock(n).catch(() => null)))).filter(Boolean);
}
const sread = (functionName, args = [], net = 'clarke') => client.readContract({ address: NET[net].staking, abi: NET[net].chain.stakingContract.abi, functionName, args });
const wread = (address, functionName) => client.readContract({ address, abi: WALLET.walletAbi, functionName });
const AM_ABI = [{ name: 'getAllContractAddresses', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'tuple[]', components: [{ name: 'key', type: 'string' }, { name: 'addr', type: 'address' }] }] }];

// System-contract registries, one per deployment, read from each protocol AddressManager.
const regPromise = {};
function loadRegistry(net) {
  if (!regPromise[net]) regPromise[net] = (async () => {
    const n = NET[net];
    const am = await client.readContract({ address: n.main, abi: n.chain.consensusMainContract.abi, functionName: 'getAddressManager' });
    const list = await client.readContract({ address: am, abi: AM_ABI, functionName: 'getAllContractAddresses' });
    // first registry key wins, except interface-style aliases (IGenLayerStaking) and the seeded Staking/ConsensusMain names
    const add = (addr, key) => { const k = addr.toLowerCase(); if (!labels.has(k) && !/^I[A-Z]/.test(key)) labels.set(k, key); if (!addrNet.has(k)) addrNet.set(k, net); };
    add(am, 'AddressManager');
    const seen = new Set(); const uniq = [];
    for (const { key, addr } of list) { add(addr, key); uniq.push({ key, addr: getAddress(addr), alias: seen.has(addr.toLowerCase()) }); seen.add(addr.toLowerCase()); }
    setTimeout(relabel, 0);
    return { am: getAddress(am), list: uniq };
  })().catch((e) => { delete regPromise[net]; throw e; });
  return regPromise[net];
}
const loadSystemContracts = () => Promise.allSettled(NETS.map((n) => loadRegistry(n.key)));

// Cheap pass: the validator-wallet list of every deployment, so votes can be tagged by deployment.
const walletsPromise = {};
function loadWallets(net) {
  if (!walletsPromise[net]) walletsPromise[net] = (async () => {
    const count = await sread('validatorsJoinedCount', [], net);
    const addrs = count > 0n ? await sread('getValidatorsJoined', [0n, count], net) : [];
    for (const a of addrs) if (!addrNet.has(a.toLowerCase())) addrNet.set(a.toLowerCase(), net);
    return addrs;
  })().catch((e) => { delete walletsPromise[net]; throw e; });
  return walletsPromise[net];
}

// Stale-while-revalidate: the last validator table per deployment is kept in localStorage so the
// page paints instantly, then refreshes from the chain. Monikers also prime the address labels.
const B2S = (x) => (typeof x === 'bigint' ? `${x}n` : x);
const S2B = (x) => (typeof x === 'string' && /^\d+n$/.test(x) ? BigInt(x.slice(0, -1)) : x);
function saveVals(net, d) {
  try {
    localStorage.setItem(`vals:${net}`, JSON.stringify({ at: Date.now(), epoch: d.epoch, minStake: d.minStake, total: d.total, S: [...d.S], Q: [...d.Q],
      rows: d.rows.map((r) => ({ addr: r.addr, name: r.name, status: r.status, self: r.self, del: r.del, total: r.total, v: r.v && { vStake: r.v.vStake, dStake: r.v.dStake } })) }, (k, v) => B2S(v)));
  } catch { /* storage full or blocked */ }
}
function cachedVals(net) {
  try {
    const raw = localStorage.getItem(`vals:${net}`); if (!raw) return null;
    const d = JSON.parse(raw, (k, v) => S2B(v)); d.S = new Set(d.S); d.Q = new Set(d.Q); d.B = new Map(); d.net = net; d.cached = true;
    for (const r of d.rows) { if (r.name) validatorNames.set(r.addr.toLowerCase(), r.name); if (!addrNet.has(r.addr.toLowerCase())) addrNet.set(r.addr.toLowerCase(), net); }
    return d;
  } catch { return null; }
}
for (const k of ['clarke', 'bradbury', 'd3']) cachedVals(k); // prime labels from the last visit

// Full validator table for one deployment (stake, status, on-chain identity).
const valCache = {};
function loadValidators(net = 'clarke', force = false) {
  const c = valCache[net];
  if (!c || force || Date.now() - c.at > 120000) {
    const promise = (async () => {
      const addrs = await loadWallets(net);
      const [sel, qua, banned, epoch, minStake] = await Promise.all([
        sread('selectableValidators', [], net).catch(() => []), sread('getValidatorQuarantineList', [], net).catch(() => []),
        sread('getAllBannedValidators', [0n, 500n], net).catch(() => []), sread('epoch', [], net).catch(() => null), sread('validatorMinStake', [], net).catch(() => null)]);
      const S = new Set(sel.map((x) => x.toLowerCase())); const Q = new Set(qua.map((x) => x.toLowerCase()));
      const B = new Map(banned.map((b) => [b.validator.toLowerCase(), b]));
      const rows = await Promise.all(addrs.map(async (a) => {
        const [v, id] = await Promise.all([sread('validatorView', [a], net).catch(() => null), wread(a, 'getIdentity').catch(() => null)]);
        const addr = getAddress(a); const lc = addr.toLowerCase();
        if (id?.moniker) validatorNames.set(lc, id.moniker);
        const status = B.has(lc) ? (B.get(lc).permanentlyBanned ? 'banned' : 'quarantined') : Q.has(lc) ? 'quarantined' : S.has(lc) ? 'selectable' : 'joined';
        const self = v?.vStake ?? 0n; const del = v?.dStake ?? 0n;
        return { addr, name: id?.moniker || '', id, v, status, self, del, total: self + del };
      }));
      const total = rows.reduce((x, r) => x + r.total, 0n);
      rows.sort((x, y) => (y.total > x.total ? 1 : y.total < x.total ? -1 : 0));
      setTimeout(relabel, 0);
      const out = { net, rows, total, S, Q, B, epoch, minStake };
      saveVals(net, out);
      return out;
    })();
    valCache[net] = { at: Date.now(), promise: promise.catch((e) => { delete valCache[net]; throw e; }) };
  }
  return valCache[net].promise;
}
// Headline numbers per deployment without the per-validator calls.
async function deploymentSummary(net) {
  const [epoch, joined, selectable, q] = await Promise.all([sread('epoch', [], net).catch(() => null), sread('validatorsJoinedCount', [], net).catch(() => null),
    sread('selectableValidatorsCount', [], net).catch(() => null), sread('validatorQuarantineCount', [], net).catch(() => null)]);
  return { net, epoch, joined, selectable, q };
}

// ---------------------------------------------------------------------------------------------
// tiny SVG charts (no library)
// ---------------------------------------------------------------------------------------------
function bars(values, { h = 64, label = (v) => v, color = 'var(--accent)' } = {}) {
  if (!values.length) return '<div class="muted small">no data</div>';
  const max = Math.max(...values.map((v) => v.y), 1); const w = 100 / values.length;
  return `<svg class="chart" viewBox="0 0 100 ${h}" preserveAspectRatio="none" role="img">${values.map((v, i) => {
    const bh = Math.max(0.5, (v.y / max) * (h - 2));
    return `<rect x="${(i * w + w * 0.12).toFixed(3)}" y="${(h - bh).toFixed(3)}" width="${(w * 0.76).toFixed(3)}" height="${bh.toFixed(3)}" fill="${color}"><title>${esc(v.t)}: ${esc(label(v.y))}</title></rect>`;
  }).join('')}</svg>`;
}
function chartPanel(title, values, opt = {}) {
  const ys = values.map((v) => v.y); const avg = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0;
  return `<div class="panel chartp"><div class="ch"><h3>${title}</h3><span class="muted small">avg ${opt.fmt ? opt.fmt(avg) : avg.toFixed(2)} · max ${opt.fmt ? opt.fmt(Math.max(0, ...ys)) : Math.max(0, ...ys)}</span></div>${bars(values, opt)}<div class="axis muted small"><span>${esc(values[0]?.t || '')}</span><span>${esc(values[values.length - 1]?.t || '')}</span></div></div>`;
}

// ---------------------------------------------------------------------------------------------
// pages
// ---------------------------------------------------------------------------------------------
let token = 0;
const view = (html) => { $('#view').innerHTML = html; };
const fail = (e, what = 'this') => view(`<div class="panel err"><h2>Couldn't load ${esc(what)}</h2><p>${esc(errText(e))}</p><p class="muted small">The public RPC may be rate-limiting. <a href="javascript:location.reload()">Retry</a> · <a href="#/">Home</a></p></div>`);
const setTitle = (t) => { document.title = `${t} · Clarke Explorer`; };
const loading = (what) => `<div class="panel"><div class="spin"></div> Loading ${esc(what)}… <span class="muted small">(read live from the public RPC; it rate-limits bursts, so this can take a few seconds)</span></div>`;

function summarizeWindow(blocks) {
  const gaps = blocks.slice(0, -1).map((b, i) => Number(b.timestamp - blocks[i + 1].timestamp));
  const span = blocks.length > 1 ? Number(blocks[0].timestamp - blocks[blocks.length - 1].timestamp) : 0;
  const all = blocks.flatMap((b) => b.transactions.map((tx) => ({ tx, b, d: decodeCall(tx.input), net: netOfAddr(tx.to) })));
  const user = all.filter((x) => !x.d.system);
  const methods = {}; for (const x of user) methods[x.d.method] = (methods[x.d.method] || 0) + 1;
  const glIds = new Map(); for (const x of user) if (x.d.txId) { const g = glIds.get(x.d.txId) || { id: x.d.txId, n: 0, last: x, net: x.net }; g.n++; if (x.b.number >= g.last.b.number) g.last = x; glIds.set(x.d.txId, g); }
  const senders = new Set(user.map((x) => x.tx.from.toLowerCase()));
  const byNet = {}; for (const x of user) { const k = x.net || 'other'; byNet[k] = (byNet[k] || 0) + 1; }
  return { gaps, span, all, user, methods, glIds, senders, byNet, avgGap: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0, tps: span > 0 ? user.length / span : 0 };
}

async function home(t, refresh = false) {
  setTitle('GenLayer Clarke testnet');
  if (!refresh) view(`<section class="kpis" id="kpis">${'<div class="kpi sk"></div>'.repeat(8)}</section>
    <div class="panel"><h2>GenLayer deployments on chain 4221 <span class="muted small" title="Each deployment has its own staking, consensus and validator set, but they share one chain and one RPC">same chain, separate consensus</span></h2><div id="deps" class="muted"><div class="spin"></div></div></div>
    <section class="three" id="charts"></section>
    <section class="two"><div class="panel"><h2>GenLayer consensus activity <span class="muted small" title="Decoded from system-contract calls in the latest blocks">last 30 blocks</span></h2><div id="cons" class="muted">Loading…</div></div>
    <div class="panel"><h2>Active GenLayer transactions</h2><div id="gls" class="muted">Loading…</div></div></section>
    <section class="two"><div class="panel"><h2>Latest blocks <a class="small" href="#/network">network stats →</a></h2><div id="blocks" class="muted">Loading…</div></div>
    <div class="panel"><h2>Latest transactions <label class="small tog"><input type="checkbox" id="showsys"> show ArbOS system txs</label></h2><div id="txs" class="muted">Loading…</div></div></section>`);
  const head = await client.getBlockNumber();
  await Promise.allSettled(NETS.map((n) => loadWallets(n.key)));
  const [blocks, gasPrice, deps] = await Promise.all([getBlocks(head, 30), client.getGasPrice().catch(() => null),
    Promise.all(NETS.map((n) => deploymentSummary(n.key)))]);
  const vals = cachedVals('clarke');
  loadValidators('clarke').then((v) => { const el = $('#kstake'); if (el && t === token) el.innerHTML = `${gen(v.total, 0)} GEN`; }).catch(() => {});
  if (t !== token) return;
  const epoch = deps[0].epoch;
  const w = summarizeWindow(blocks);
  const kpi = (k, v, s = '', tip = '') => `<div class="kpi"${tip ? ` title="${esc(tip)}"` : ''}><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  $('#kpis').innerHTML = [
    kpi('Latest block', bLink(head), blocks[0] ? `<span class="live"></span>${ago(blocks[0].timestamp)}` : ''),
    kpi('Avg block time', `${w.avgGap.toFixed(2)}s`, `last ${blocks.length} blocks`),
    kpi('Throughput', `${w.tps.toFixed(2)} tx/s`, `${w.user.length} txs in ${w.span}s`, 'Excludes the one ArbOS bookkeeping tx per block'),
    kpi('Active accounts', w.senders.size, 'distinct senders, last 30 blocks'),
    kpi('GenLayer txs in flight', w.glIds.size, 'intelligent-contract txs touched', 'Distinct GenLayer transaction IDs referenced by consensus calls in the window, all deployments'),
    kpi('Clarke epoch', epoch != null ? epoch.toString() : '—', epoch === 0n ? 'genesis epoch (validators activate when it ends)' : 'Clarke staking contract'),
    kpi('Clarke validators', `<a href="#/validators">${deps[0].joined ?? '—'}</a>`, `${deps[0].selectable ?? '—'} selectable · ${deps[0].q ?? '—'} quarantined`),
    kpi('Clarke total staked', `<span id="kstake">${vals ? `${gen(vals.total, 0)} GEN` : '<span class="spin"></span>'}</span>`, gasPrice != null ? `gas ${Number(formatGwei(gasPrice)).toLocaleString(undefined, { maximumFractionDigits: 4 })} gwei` : ''),
  ].join('');
  $('#deps').innerHTML = `<div class="scroll"><table><thead><tr><th>Deployment</th><th class="num">Epoch</th><th class="num">Validators</th><th class="num">Selectable</th><th class="num">Quarantined</th><th class="num">Txs (30 blocks)</th><th>Staking contract</th></tr></thead><tbody>${deps.map((d) => `<tr><td>${netTag(d.net)}${d.net === 'clarke' ? ' <span class="muted small">this explorer\'s focus</span>' : ''}</td><td class="num">${d.epoch ?? '—'}</td><td class="num"><a href="#/validators/${d.net}">${d.joined ?? '—'}</a></td><td class="num">${d.selectable ?? '—'}</td><td class="num">${d.q ?? '—'}</td><td class="num">${w.byNet[d.net] || 0}</td><td>${aLink(NET[d.net].staking)}</td></tr>`).join('')}</tbody></table></div>`;
  const asc = [...blocks].reverse();
  $('#charts').innerHTML = chartPanel('Block time (s)', asc.slice(1).map((b, i) => ({ t: `#${b.number}`, y: Number(b.timestamp - asc[i].timestamp) })), { fmt: (v) => `${v.toFixed(2)}s` })
    + chartPanel('Transactions per block', asc.map((b) => ({ t: `#${b.number}`, y: b.transactions.filter((x) => !decodeCall(x.input).system).length })), { color: 'var(--ok)' })
    + chartPanel('Gas used per block', asc.map((b) => ({ t: `#${b.number}`, y: Number(b.gasUsed) })), { color: 'var(--warn)', fmt: (v) => Math.round(v).toLocaleString(), label: (v) => num(v) });
  const order = ['addTransaction', 'activateTransaction', 'leaderRevealVote', 'commitVote', 'revealVote', 'finalizeTransaction', 'epochAdvance'];
  const keys = [...order.filter((k) => w.methods[k]), ...Object.keys(w.methods).filter((k) => !order.includes(k))];
  const maxM = Math.max(1, ...Object.values(w.methods));
  $('#cons').innerHTML = keys.length ? `<table class="bars">${keys.map((k) => `<tr><td>${methodTag({ method: k, friendly: METHOD_INFO[k]?.[0] || k })}</td><td class="bar"><span style="width:${(100 * w.methods[k]) / maxM}%"></span></td><td class="num">${w.methods[k]}</td></tr>`).join('')}</table><p class="muted small">Each GenLayer transaction moves through submit → activate → leader proposal → commit votes → reveal votes → accepted → finalize. Hover a label for what it means.</p>` : '<div class="muted">No consensus calls in the window.</div>';
  const gls = [...w.glIds.values()].sort((a, b) => Number(b.last.b.number - a.last.b.number)).slice(0, 10);
  $('#gls').innerHTML = gls.length ? `<div class="scroll"><table><thead><tr><th>GenLayer tx</th><th>Deployment</th><th>Latest step</th><th class="num">Calls</th><th>Seen</th></tr></thead><tbody>${gls.map((g) => `<tr><td>${gLink(g.id, g.net)}</td><td>${netTag(g.net) || '<span class="muted">—</span>'}</td><td>${methodTag(g.last.d)} <span class="muted small">by ${aLink(g.last.tx.to)}</span></td><td class="num">${g.n}</td><td class="muted small">${ago(g.last.b.timestamp)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">None in the window.</div>';
  $('#blocks').innerHTML = `<div class="scroll"><table><thead><tr><th>Block</th><th>Age</th><th class="num">Txs</th><th class="num">Gas used</th></tr></thead><tbody>${blocks.slice(0, 12).map((b) => `<tr><td>${bLink(b.number)}</td><td class="muted">${ago(b.timestamp)}</td><td class="num">${b.transactions.length}</td><td class="num">${num(b.gasUsed)}</td></tr>`).join('')}</tbody></table></div>`;
  const renderTxs = () => {
    const show = $('#showsys')?.checked; const list = (show ? w.all : w.user).slice(0, 14);
    $('#txs').innerHTML = list.length ? `<div class="scroll"><table><thead><tr><th>Tx</th><th>Action</th><th>From → To</th><th>GenLayer tx</th></tr></thead><tbody>${list.map(({ tx, b, d, net }) => `<tr><td>${tLink(tx.hash)}<div class="muted small">${ago(b.timestamp)}</div></td><td>${methodTag(d)} ${netTag(net)}</td><td>${aLink(tx.from)} → ${aLink(tx.to)}</td><td>${d.txId ? gLink(d.txId, net) : '<span class="muted">—</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">No transactions in the window.</div>';
  };
  const box = $('#showsys'); if (box && !box.dataset.bound) { box.dataset.bound = 1; box.checked = localStorage.getItem('showsys') === '1'; box.onchange = () => { try { localStorage.setItem('showsys', box.checked ? '1' : '0'); } catch {} renderTxs(); }; }
  renderTxs();
  stamp();
}

async function networkPage(t) {
  setTitle('Network statistics');
  view(`<div class="panel"><h2>Network statistics <span class="muted small">last 100 blocks, read live</span></h2><div id="nk" class="muted"><div class="spin"></div> Reading 100 blocks…</div></div><section class="two" id="nch"></section><div class="panel" id="nmix"></div>`);
  const head = await client.getBlockNumber();
  await Promise.allSettled(NETS.map((n) => loadWallets(n.key)));
  const blocks = await getBlocks(head, 100);
  if (t !== token) return;
  const w = summarizeWindow(blocks); const asc = [...blocks].reverse();
  const gasTotal = blocks.reduce((a, b) => a + Number(b.gasUsed), 0);
  const fees = w.user.reduce((a, x) => a + (x.tx.gasPrice ?? 0n) * 0n, 0n); // fee needs receipts; omitted to keep RPC load low
  void fees;
  const gaps = w.gaps.slice().sort((a, b) => a - b);
  const p = (q) => (gaps.length ? gaps[Math.min(gaps.length - 1, Math.floor(q * gaps.length))] : 0);
  $('#nk').outerHTML = kv([
    ['Window', `blocks ${bLink(blocks[blocks.length - 1].number)} – ${bLink(blocks[0].number)} (${w.span}s)`],
    ['Block time', `avg ${w.avgGap.toFixed(2)}s · median ${p(0.5)}s · p95 ${p(0.95)}s · max ${gaps[gaps.length - 1] ?? 0}s`],
    ['Transactions', `${num(w.user.length)} user/consensus + ${num(w.all.length - w.user.length)} ArbOS system · ${w.tps.toFixed(3)} tx/s`],
    ['Distinct senders', num(w.senders.size)],
    ['By GenLayer deployment', NETS.map((n) => `${netTag(n.key)} ${num(w.byNet[n.key] || 0)}`).join(' · ') + (w.byNet.other ? ` · other ${num(w.byNet.other)}` : '')],
    ['GenLayer transactions touched', num(w.glIds.size)],
    ['Gas used', `${num(gasTotal)} total · ${num(Math.round(gasTotal / blocks.length))} avg per block`],
    ['RPC', `<span class="mono small">${esc(RPC)}</span> · ${stats.requests} requests this session, ${stats.retries} rate-limit retries`],
  ]);
  $('#nch').innerHTML = chartPanel('Block time (s)', asc.slice(1).map((b, i) => ({ t: `#${b.number}`, y: Number(b.timestamp - asc[i].timestamp) })), { fmt: (v) => `${v.toFixed(2)}s` })
    + chartPanel('Transactions per block', asc.map((b) => ({ t: `#${b.number}`, y: b.transactions.filter((x) => !decodeCall(x.input).system).length })), { color: 'var(--ok)' })
    + chartPanel('Consensus votes per block (commit + reveal)', asc.map((b) => ({ t: `#${b.number}`, y: b.transactions.filter((x) => /^(commitVote|revealVote)$/.test(decodeCall(x.input).method)).length })), { color: 'var(--accent2)' })
    + chartPanel('Gas used per block', asc.map((b) => ({ t: `#${b.number}`, y: Number(b.gasUsed) })), { color: 'var(--warn)', fmt: (v) => Math.round(v).toLocaleString(), label: (v) => num(v) });
  const senders = {}; for (const x of w.user) { const k = x.tx.to?.toLowerCase(); if (k) senders[k] = (senders[k] || 0) + 1; }
  const top = Object.entries(senders).sort((a, b) => b[1] - a[1]).slice(0, 12);
  $('#nmix').innerHTML = `<h2>Most active contracts / validator wallets</h2><div class="scroll"><table><thead><tr><th>Address</th><th>Deployment</th><th class="num">Txs received</th><th class="num">Share</th></tr></thead><tbody>${top.map(([a, n]) => `<tr><td>${aLink(getAddress(a))}</td><td>${netTag(netOfAddr(a)) || '—'}</td><td class="num">${n}</td><td class="num">${((100 * n) / Math.max(1, w.user.length)).toFixed(1)}%</td></tr>`).join('')}</tbody></table></div>`;
  stamp();
}

async function blockPage(t, n) {
  setTitle(`Block ${n}`); view(loading(`block ${n}`));
  const [b, head] = await Promise.all([getBlock(n), client.getBlockNumber(), Promise.allSettled(NETS.map((x) => loadWallets(x.key)))]);
  if (t !== token) return;
  const txs = b.transactions.map((tx) => ({ tx, d: decodeCall(tx.input), net: netOfAddr(tx.to) }));
  view(`<div class="panel"><h2>Block ${num(b.number)} <span class="nav">${b.number > 0n ? `<a href="#/block/${b.number - 1n}">← prev</a>` : ''} ${b.number < head ? `· <a href="#/block/${b.number + 1n}">next →</a>` : '<span class="muted">· latest</span>'}</span></h2>${kv([
    ['Time', `${when(b.timestamp)} <span class="muted">(${ago(b.timestamp)})</span>`],
    ['Confirmations', num(head - b.number)],
    ['Hash', `<span class="mono">${b.hash}</span>${copyBtn(b.hash)}`],
    ['Parent hash', b.number > 0n ? `<a class="mono" href="#/block/${b.number - 1n}">${b.parentHash}</a>` : '—'],
    ['Transactions', `${txs.length} <span class="muted small">(${txs.filter((x) => x.d.system).length} ArbOS system)</span>`],
    ['Gas used / limit', `${num(b.gasUsed)} / ${num(b.gasLimit)} <span class="muted">(${((100 * Number(b.gasUsed)) / Number(b.gasLimit || 1n)).toFixed(4)}%)</span>`],
    b.baseFeePerGas != null ? ['Base fee', `${formatGwei(b.baseFeePerGas)} gwei`] : null,
    ['Fee recipient', aLink(b.miner)], ['Size', `${num(b.size)} bytes`],
    b.stateRoot ? ['State root', `<span class="mono small">${b.stateRoot}</span>`] : null,
  ])}</div><div class="panel"><h2>Transactions (${txs.length})</h2>${txs.length ? `<div class="scroll"><table><thead><tr><th>#</th><th>Tx</th><th>Action</th><th>From</th><th>To</th><th>GenLayer tx</th><th class="num">GEN</th></tr></thead><tbody>${txs.map(({ tx, d, net }, i) => `<tr><td class="muted">${i}</td><td>${tLink(tx.hash)}</td><td>${methodTag(d)} ${netTag(net)}</td><td>${aLink(tx.from)}</td><td>${aLink(tx.to)}</td><td>${d.txId ? gLink(d.txId, net) : '<span class="muted">—</span>'}</td><td class="num">${gen(tx.value)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">No transactions.</div>'}</div>`);
}

async function txPage(t, h) {
  setTitle(`Tx ${short(h)}`); view(loading('transaction'));
  let tx;
  try { tx = await client.getTransaction({ hash: h }); } catch (e) {
    if (/not found|could not be found/i.test(errText(e))) { location.replace(`#/gltx/${h}`); return; } // maybe a GenLayer tx id
    throw e;
  }
  const [rc, head] = await Promise.all([client.getTransactionReceipt({ hash: h }).catch(() => null), client.getBlockNumber(), Promise.allSettled(NETS.map((x) => loadWallets(x.key))), loadSystemContracts()]);
  const b = tx.blockNumber != null ? await getBlock(tx.blockNumber).catch(() => null) : null;
  if (t !== token) return;
  const d = decodeCall(tx.input);
  const status = !rc ? '<span class="st pending">pending</span>' : rc.status === 'success' ? '<span class="st active">✓ success</span>' : '<span class="st banned">✗ reverted</span>';
  const price = rc?.effectiveGasPrice ?? tx.gasPrice;
  const logs = (rc?.logs || []).map((l) => ({ l, ev: decodeLog(l) }));
  const glFromLogs = logs.map((x) => x.ev?.txId).find(Boolean);
  const glId = d.txId || glFromLogs;
  const net = netOfAddr(tx.to) || (rc?.logs || []).map((l) => netOfAddr(l.address)).find(Boolean);
  view(`<div class="panel"><h2>Transaction ${status}</h2>${kv([
    ['Hash', `<span class="mono">${tx.hash}</span>${copyBtn(tx.hash)}`],
    ['Block', tx.blockNumber != null ? `${bLink(tx.blockNumber)} <span class="muted">· ${num(head - tx.blockNumber)} confirmations${b ? ` · ${when(b.timestamp)} (${ago(b.timestamp)})` : ''}</span>` : 'pending'],
    ['From', `${aLink(tx.from, true)}${copyBtn(tx.from)}`],
    ['To', rc?.contractAddress ? `contract created ${aLink(rc.contractAddress, true)}` : `${aLink(tx.to, true)}${tx.to ? copyBtn(tx.to) : ''}`],
    ['Action', `${methodTag(d)}${d.contract ? ` <span class="muted small">${esc(d.contract)}.${esc(d.method)}()</span>` : ''}${METHOD_INFO[d.method] ? `<div class="muted small">${esc(METHOD_INFO[d.method][1])}</div>` : ''}`],
    net ? ['GenLayer deployment', netTag(net), 'Which GenLayer consensus deployment on chain 4221 this call belongs to'] : null,
    glId ? ['GenLayer transaction', `${gLink(glId, net)} <a class="small" href="#/gltx/${glId}${net ? `/${net}` : ''}">open consensus view →</a>`, 'The intelligent-contract transaction this call acts on'] : null,
    ['Value', `${gen(tx.value, 18)} GEN`], ['Nonce', String(tx.nonce)], ['Tx type', esc(tx.type)],
    rc ? ['Gas used / limit', `${num(rc.gasUsed)} / ${num(tx.gas)} <span class="muted">(${((100 * Number(rc.gasUsed)) / Number(tx.gas || 1n)).toFixed(1)}%)</span>`] : ['Gas limit', num(tx.gas)],
    price != null ? ['Gas price', `${formatGwei(price)} gwei`] : null,
    rc && price != null ? ['Fee', `${gen(rc.gasUsed * price, 18)} GEN`] : null,
  ])}</div>
  ${d.args ? `<div class="panel"><h2>Decoded input <span class="muted small">${esc(d.contract)} ABI (genlayer-js)</span></h2>${kv(Object.entries(d.args).map(([k, v]) => [esc(k), fmtVal(k, v, net)]))}</div>` : ''}
  <div class="panel"><details><summary>Raw input (${(tx.input.length - 2) / 2} bytes)</summary><div class="mono small wrap">${esc(tx.input)}</div></details></div>
  ${logs.length ? `<div class="panel"><h2>Events (${logs.length})</h2>${logs.map(({ l, ev }, i) => `<div class="log"><div><span class="muted">#${i}</span> ${ev ? `<b>${esc(ev.name)}</b> <span class="muted small">${esc(ev.contract)}</span>` : '<span class="muted">unknown event</span>'} · ${aLink(l.address)}</div>${ev?.args ? kv(Object.entries(ev.args).map(([k, v]) => [esc(k), fmtVal(k, v, net)])) : `<div class="mono small wrap">${l.topics.map(esc).join('<br>')}<br>data ${esc(l.data)}</div>`}</div>`).join('')}</div>` : ''}`);
}

const isEmptyGl = (g) => !g || g.statusName === 'UNINITIALIZED' || /^0x0*$/.test(String(g.sender || '0x'));
async function fetchGl(net, id) {
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    try { return { g: await NET[net].gl.getTransaction({ hash: id }) }; } catch (e) {
      lastErr = e;
      if (/not found|uninitialized|does not exist|reverted|zero/i.test(errText(e))) break; // a real miss, not a rate limit
      await sleep(800 * (i + 1));
    }
  }
  return { err: lastErr };
}
async function glPage(t, id, hint) {
  setTitle(`GenLayer tx ${short(id)}`); view(loading('GenLayer transaction (consensus data)'));
  const order = [hint, ...NETS.map((n) => n.key)].filter((k, i, a) => k && NET[k] && a.indexOf(k) === i);
  let g = null; let net = null; const errs = [];
  for (const k of order) { const r = await fetchGl(k, id); if (t !== token) return; if (r.g && !isEmptyGl(r.g)) { g = r.g; net = k; break; } if (r.err) errs.push(`${NET[k].name}: ${errText(r.err)}`); }
  if (!g) {
    view(`<div class="panel err"><h2>Not found</h2><p>No EVM transaction, and no GenLayer transaction with id <span class="mono">${esc(id)}</span> in any of the ${NETS.length} GenLayer deployments on chain 4221 (${NETS.map((n) => esc(n.name)).join(', ')}).</p>${errs.length ? `<details><summary class="muted small">lookup details</summary><div class="muted small">${errs.map(esc).join('<br>')}</div></details>` : ''}<p><a href="#/">Home</a></p></div>`);
    return;
  }
  loadValidators(net).catch(() => {}); // monikers arrive later and relabel the vote table
  const st = g.statusName || String(g.status);
  const step = GL_STEPS.indexOf(st === 'LEADER_REVEALING' ? 'PROPOSING' : /^APPEAL/.test(st) ? 'REVEALING' : st);
  const stepper = `<ol class="stepper">${GL_STEPS.map((s, i) => `<li class="${i < step ? 'done' : i === step ? 'now' : ''}">${s.toLowerCase()}</li>`).join('')}</ol>${step < 0 ? `<p><span class="st quarantined">${esc(st)}</span></p>` : ''}`;
  const lr = g.lastRound || {};
  const vals = lr.roundValidators || [];
  const votes = lr.validatorVotesName || [];
  const voteCls = (v) => (v === 'FINISHED_WITH_RETURN' || v === 'AGREE' ? 'active' : v === 'NOT_VOTED' ? 'pending' : 'banned');
  const leader = vals[Number(lr.leaderIndex || 0)];
  const data = g.txDataDecoded;
  view(`<div class="panel"><h2>GenLayer transaction ${netTag(net)} <span class="st ${st === 'FINALIZED' || st === 'ACCEPTED' ? 'active' : /TIMEOUT|CANCELED|UNDETERMINED/.test(st) ? 'banned' : 'pending'}">${esc(st)}</span></h2>${stepper}${kv([
    ['Transaction id', `<span class="mono">${esc(id)}</span>${copyBtn(id)}`, 'GenLayer transaction ids are 32-byte hashes kept by the consensus contracts (different from EVM tx hashes)'],
    ['Deployment', `${netTag(net)} <span class="muted small">consensus data read with genlayer-js from ${aLink(NET[net].chain.consensusDataContract.address)}</span>`],
    ['Intelligent contract', `${aLink(g.recipient, true)}`],
    ['Sender', aLink(g.sender, true)], g.txOrigin && g.txOrigin !== g.sender ? ['Origin', aLink(g.txOrigin)] : null,
    ['Result', `${esc(g.resultName || g.result)}${g.txExecutionResultName ? ` · execution ${esc(g.txExecutionResultName)}` : ''}`],
    ['Created', `${when(g.createdTimestamp)} <span class="muted">(${Number(g.createdTimestamp) ? ago(g.createdTimestamp) : '—'})</span>`],
    ['Last vote', Number(g.lastVoteTimestamp) ? `${when(g.lastVoteTimestamp)} <span class="muted">(${ago(g.lastVoteTimestamp)})</span>` : '—'],
    ['Activator', g.activator ? aLink(g.activator) : '—'], ['Leader (last round)', leader ? aLink(leader) : '—'],
    ['Rounds', `${esc(g.numOfRounds)} · last round ${esc(lr.round ?? '0')} · rotations left ${esc(lr.rotationsLeft ?? '0')}`],
    ['Validators', `${esc(g.numOfInitialValidators)} initial · ${vals.length} in last round · votes committed ${esc(lr.votesCommitted ?? 0)} / revealed ${esc(lr.votesRevealed ?? 0)}`],
    lr.appealBond && lr.appealBond !== '0' ? ['Appeal bond', `${gen(lr.appealBond)} GEN`] : null,
    ['Queue position', `${esc(g.queuePosition)} <span class="muted small">(slot ${esc(g.txSlot)})</span>`],
  ])}</div>
  <div class="panel"><h2>Validator votes (last round)</h2>${vals.length ? `<div class="scroll"><table><thead><tr><th>#</th><th>Validator</th><th>Role</th><th>Vote</th></tr></thead><tbody>${vals.map((v, i) => `<tr><td class="muted">${i}</td><td>${aLink(v)}</td><td>${i === Number(lr.leaderIndex || 0) ? '<span class="tag">leader</span>' : 'validator'}</td><td>${votes[i] ? `<span class="st ${voteCls(votes[i])}">${esc(votes[i].toLowerCase().replace(/_/g, ' '))}</span>` : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">No validators recorded for this round yet.</div>'}</div>
  ${data ? `<div class="panel"><h2>${data.type === 'deploy' ? 'Contract deployment' : 'Call'} <span class="muted small">calldata decoded by genlayer-js</span></h2>${kv([
    ['Kind', esc(data.type || '—')], data.contractAddress ? ['Contract', aLink(data.contractAddress, true)] : null,
    data.method || data.methodName ? ['Method', `<span class="mono">${esc(data.method || data.methodName)}</span>`] : null,
    data.args || data.constructorArgs ? ['Arguments', `<span class="mono small wrap">${esc(stringify(data.args || data.constructorArgs))}</span>`] : null,
    data.leaderOnly != null ? ['Leader only', data.leaderOnly ? 'yes' : 'no'] : null,
  ])}${data.code ? `<details open><summary>Intelligent contract source (${data.code.split('\n').length} lines, Python)</summary><pre class="code">${esc(data.code)}</pre></details>` : ''}<details><summary class="muted small">full decoded calldata</summary><pre class="mono small wrap">${esc(stringify(data))}</pre></details></div>` : ''}
  <div class="panel"><h2>On-chain consensus calls <span class="muted small">EVM transactions that reference this id</span></h2><div id="trail" class="muted">Not scanned yet.</div><button id="scan">Scan the last 200 blocks</button></div>
  <div class="panel"><details><summary>Raw consensus record</summary><pre class="mono small wrap">${esc(stringify(g))}</pre></details></div>`);
  $('#scan').onclick = async () => {
    $('#scan').disabled = true; $('#trail').innerHTML = '<div class="spin"></div> Scanning…';
    const head = await client.getBlockNumber(); const hits = [];
    for (let done = 0; done < 200 && t === token; done += 40) {
      const blocks = await getBlocks(head - BigInt(done), 40);
      for (const b of blocks) for (const tx of b.transactions) if (tx.input.toLowerCase().includes(id.slice(2).toLowerCase())) hits.push({ tx, b, d: decodeCall(tx.input) });
      $('#trail').innerHTML = `<div class="spin"></div> ${done + 40} blocks scanned, ${hits.length} calls found…`;
    }
    if (t !== token) return;
    hits.sort((a, b) => Number(a.b.number - b.b.number));
    $('#trail').innerHTML = hits.length ? `<ol class="trail">${hits.map(({ tx, b, d }) => `<li>${methodTag(d)} by ${aLink(tx.to)} <span class="muted small">(signer ${aLink(tx.from)})</span> · block ${bLink(b.number)} · ${tLink(tx.hash)} <span class="muted small">${ago(b.timestamp)}</span></li>`).join('')}</ol>` : 'No calls referencing this id in the last 200 blocks (it may be older).';
    $('#scan').textContent = 'Scan again'; $('#scan').disabled = false;
  };
}

async function addressPage(t, a) {
  const addr = getAddress(a); setTitle(`Address ${short(addr)}`); view(loading('address'));
  const [bal, nonce, code, valIn] = await Promise.all([client.getBalance({ address: addr }), client.getTransactionCount({ address: addr }),
    client.getCode({ address: addr }).catch(() => '0x'), Promise.all(NETS.map((n) => sread('isValidator', [addr], n.key).catch(() => false))), loadSystemContracts()]);
  if (t !== token) return;
  const isContract = code && code !== '0x';
  const vnet = NETS[valIn.findIndex(Boolean)]?.key;
  if (vnet && !addrNet.has(addr.toLowerCase())) addrNet.set(addr.toLowerCase(), vnet);
  const isVal = !!vnet; const net = netOfAddr(addr);
  const label = nameOf(addr);
  view(`<div class="panel"><h2>${isVal ? 'Validator wallet' : isContract ? 'Contract' : 'Account'}${label ? ` · ${esc(label)}` : ''} ${netTag(net)}</h2>${kv([
    ['Address', `<span class="mono">${addr}</span>${copyBtn(addr)}`], ['Balance', `${gen(bal, 6)} GEN`], ['Nonce', String(nonce), 'Number of transactions sent from this address'],
    ['Type', isContract ? `contract · ${num((code.length - 2) / 2)} bytes of bytecode` : 'externally owned account'],
    labels.has(addr.toLowerCase()) && !isVal ? ['GenLayer system contract', `<span class="tag">${esc(labels.get(addr.toLowerCase()))}</span> ${netTag(net)} <a class="small" href="#/contracts/${net || 'clarke'}">all system contracts →</a>`] : null,
    ['Elsewhere', `<a href="${OFFICIAL}/address/${addr}" target="_blank" rel="noopener">official explorer ↗</a>`],
  ])}</div><div id="valbox"></div><div class="panel"><h2>Recent activity <span class="muted small" id="scanNote">scanning recent blocks…</span></h2><div id="act" class="muted"><div class="spin"></div></div><button id="more" hidden>Scan 50 more blocks</button></div>`);
  if (isVal) validatorBox(t, addr, vnet).catch(() => {});
  let from = await client.getBlockNumber(); const found = []; let scanned = 0;
  const lc = addr.toLowerCase();
  const scan = async (count) => {
    $('#more').disabled = true;
    const blocks = await getBlocks(from, count); from -= BigInt(count); scanned += count;
    if (t !== token) return;
    for (const b of blocks) for (const tx of b.transactions) if (tx.from?.toLowerCase() === lc || tx.to?.toLowerCase() === lc) found.push({ tx, b, d: decodeCall(tx.input), net: netOfAddr(tx.to) });
    $('#scanNote').textContent = `${found.length} txs in the last ${scanned} blocks (scanned live; no indexer)`;
    $('#act').innerHTML = found.length ? `<div class="scroll"><table><thead><tr><th>Tx</th><th>Block</th><th>Action</th><th>Direction</th><th>GenLayer tx</th><th class="num">GEN</th></tr></thead><tbody>${found.map(({ tx, b, d, net: n2 }) => `<tr><td>${tLink(tx.hash)}</td><td>${bLink(b.number)} <span class="muted small">${ago(b.timestamp)}</span></td><td>${methodTag(d)} ${netTag(n2)}</td><td>${tx.from?.toLowerCase() === lc ? `<span class="dir out">out</span> → ${aLink(tx.to)}` : `<span class="dir in">in</span> ← ${aLink(tx.from)}`}</td><td>${d.txId ? gLink(d.txId, n2) : '—'}</td><td class="num">${gen(tx.value, 4)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="muted">No transactions from or to this address in the last ${scanned} blocks.</div>`;
    $('#more').hidden = from <= 0n; $('#more').disabled = false;
  };
  $('#more').onclick = () => scan(50);
  await scan(50);
}

async function validatorBox(t, addr, net = 'clarke') {
  const [v, owner, operator, ident, dels, banned, all] = await Promise.all([
    sread('validatorView', [addr], net), wread(addr, 'owner').catch(() => null), wread(addr, 'operator').catch(() => null),
    wread(addr, 'getIdentity').catch(() => null), sread('validatorDelegatorCount', [addr], net).catch(() => null), sread('isValidatorBanned', [addr], net).catch(() => false), loadValidators(net).catch(() => null)]);
  if (t !== token) return;
  const row = all?.rows.find((r) => r.addr.toLowerCase() === addr.toLowerCase());
  const rank = all ? all.rows.indexOf(row) + 1 : 0;
  const safe = (u) => (/^https?:\/\//i.test(u || '') ? `<a href="${esc(u)}" target="_blank" rel="noopener nofollow">${esc(u)}</a>` : null);
  $('#valbox').innerHTML = `<div class="panel"><h2>Validator${ident?.moniker ? ` · ${esc(ident.moniker)}` : ''} ${netTag(net)} ${row ? `<span class="st ${row.status === 'selectable' ? 'active' : row.status === 'joined' ? 'pending' : 'banned'}">${row.status}</span>` : ''}</h2>${kv([
    rank ? ['Rank by stake', `#${rank} of ${all.rows.length} on <a href="#/validators/${net}">${esc(NET[net].name)}</a>`] : null,
    all?.minStake != null ? ['Activation threshold', `${gen(all.minStake, 0)} GEN minimum self-stake · ${v.vStake >= all.minStake ? '<span class="st active">met</span>' : `<span class="st pending">${gen(all.minStake - v.vStake, 0)} GEN short</span>`}`] : null,
    ['Self stake', `${gen(v.vStake, 2)} GEN`], ['Delegated', `${gen(v.dStake, 2)} GEN`],
    all && all.total > 0n ? ['Share of network stake', `${((100 * Number(v.vStake + v.dStake)) / Number(all.total)).toFixed(3)}%`] : null,
    ['Pending deposit / withdrawal', `${gen(v.vDeposit, 2)} / ${gen(v.vWithdrawal, 2)} GEN`], ['Delegators', dels != null ? dels.toString() : '—'],
    ['Primed epoch', String(v.ePrimed)], ['Owner', aLink(owner)], ['Operator', aLink(operator)],
    ['Banned', banned ? '<span class="st banned">yes</span>' : 'no'],
    ident?.description ? ['About', esc(ident.description)] : null,
    safe(ident?.website) ? ['Website', safe(ident.website)] : null,
    ident?.twitter ? ['X / Twitter', esc(ident.twitter)] : null, ident?.github ? ['GitHub', esc(ident.github)] : null,
  ])}</div>`;
}

const netTabs = (page, cur) => `<div class="tabs">${NETS.map((n) => `<a class="${n.key === cur ? 'on' : ''}" href="#/${page}/${n.key}">${esc(n.name)}</a>`).join('')}</div>`;
let vSort = { key: 'total', dir: -1 }; let vFilter = '';
async function validatorsPage(t, net = 'clarke') {
  if (!NET[net]) net = 'clarke';
  setTitle(`${NET[net].name} validators`); view(netTabs('validators', net) + loading(`${NET[net].name} validators from the staking contract`));
  const cached = cachedVals(net);
  const fresh = loadValidators(net);
  if (cached) { renderValidators(t, net, cached); fresh.then((d) => { if (t === token) renderValidators(t, net, d); }).catch(() => {}); return; }
  renderValidators(t, net, await fresh);
}
function renderValidators(t, net, data) {
  if (t !== token) return;
  const keepFilter = $('#vf')?.value ?? vFilter; const keepStatus = $('#vs')?.value || '';
  vFilter = keepFilter;
  const { rows, total, S, Q, epoch, minStake } = data;
  view(`${netTabs('validators', net)}<div class="panel"><h2>${netTag(net)} validators <span class="muted small">${rows.length} joined · ${S.size} selectable · ${Q.size} quarantined · epoch ${epoch ?? '—'}</span> ${data.cached ? `<span class="muted small"><span class="spin"></span>showing data from ${ago(Math.floor(data.at / 1000))}, refreshing from chain…</span>` : '<span class="muted small"><span class="live"></span>live</span>'}</h2>
    <div class="kpis small4">${[['Total staked', `${gen(total, 0)} GEN`], ['Median stake', rows.length ? `${gen([...rows].sort((a, b) => (a.total > b.total ? 1 : -1))[Math.floor(rows.length / 2)].total, 0)} GEN` : '—'], ['Top 10 share', total > 0n ? `${((100 * Number(rows.slice(0, 10).reduce((a, r) => a + r.total, 0n))) / Number(total)).toFixed(1)}%` : '—'], ['Minimum stake', minStake != null ? `${gen(minStake, 0)} GEN` : '—']].map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('')}</div>
    <p class="muted small">Staking contract ${aLink(NET[net].staking)}${NET[net].note ? ` · ${esc(NET[net].note)}` : ''}${epoch === 0n ? ' · Epoch 0 is the genesis epoch: no validator becomes selectable until it ends.' : ''}</p>
    <div class="tools"><input id="vf" placeholder="Filter by name or address" value="${esc(vFilter)}"><select id="vs"><option value="">All statuses</option><option>selectable</option><option>joined</option><option>quarantined</option><option>banned</option></select><button id="csv">Download CSV</button></div>
    <div class="scroll"><table id="vt"><thead><tr><th data-k="rank">#</th><th data-k="name">Validator</th><th data-k="status">Status</th><th class="num" data-k="self">Self stake</th><th class="num" data-k="del">Delegated</th><th class="num" data-k="total">Total</th><th class="num" data-k="total">Share</th></tr></thead><tbody></tbody></table></div></div>`);
  $('#vs').value = keepStatus;
  const ranked = rows.map((r, i) => ({ ...r, rank: i + 1 }));
  const draw = () => {
    const f = vFilter.toLowerCase(); const s = $('#vs').value;
    const list = ranked.filter((r) => (!f || r.name.toLowerCase().includes(f) || r.addr.toLowerCase().includes(f)) && (!s || r.status === s))
      .sort((a, b) => { const x = a[vSort.key]; const y = b[vSort.key]; return (x > y ? 1 : x < y ? -1 : 0) * vSort.dir; });
    $('#vt tbody').innerHTML = list.map((r) => `<tr><td class="muted">${r.rank}</td><td><a href="#/address/${r.addr}">${esc(r.name || short(r.addr))}</a><div class="mono small muted">${short(r.addr)}</div></td><td><span class="st ${r.status === 'selectable' ? 'active' : r.status === 'joined' ? 'pending' : 'banned'}">${r.status}</span></td><td class="num">${gen(r.self, 0)}</td><td class="num">${gen(r.del, 0)}</td><td class="num">${gen(r.total, 0)}</td><td class="num">${total > 0n ? ((100 * Number(r.total)) / Number(total)).toFixed(2) : '0'}%</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No match.</td></tr>';
    document.querySelectorAll('#vt th').forEach((th) => th.classList.toggle('sorted', th.dataset.k === vSort.key));
  };
  $('#vf').oninput = (e) => { vFilter = e.target.value; draw(); };
  $('#vs').onchange = draw;
  document.querySelectorAll('#vt th').forEach((th) => { th.style.cursor = 'pointer'; th.onclick = () => { const k = th.dataset.k; vSort = { key: k, dir: vSort.key === k ? -vSort.dir : k === 'name' || k === 'rank' ? 1 : -1 }; draw(); }; });
  $('#csv').onclick = () => {
    const lines = [['rank', 'moniker', 'address', 'status', 'self_stake_gen', 'delegated_gen', 'total_gen'].join(',')].concat(ranked.map((r) => [r.rank, `"${r.name.replace(/"/g, '""')}"`, r.addr, r.status, formatEther(r.self), formatEther(r.del), formatEther(r.total)].join(',')));
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const el = Object.assign(document.createElement('a'), { href: url, download: `${net}-validators-epoch-${epoch ?? 'x'}.csv` }); el.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  draw(); stamp();
}

async function contractsPage(t, net = 'clarke') {
  if (!NET[net]) net = 'clarke';
  setTitle(`${NET[net].name} system contracts`); view(netTabs('contracts', net) + loading('system contracts from the AddressManager'));
  const { am, list } = await loadRegistry(net);
  const sizes = await Promise.all(list.map((c) => (c.alias ? Promise.resolve(-1) : client.getCode({ address: c.addr }).then((x) => (x ? (x.length - 2) / 2 : 0)).catch(() => null))));
  if (t !== token) return;
  view(`${netTabs('contracts', net)}<div class="panel"><h2>${netTag(net)} system contracts <span class="muted small">${list.length} registry entries</span></h2><p class="muted small">Read live from this deployment's protocol AddressManager ${aLink(am)} (resolved from ConsensusMain ${aLink(NET[net].main)}). These contracts run staking, consensus rounds, fees, appeals and messaging.</p>
  <div class="tools"><input id="cf" placeholder="Filter by name or address"></div>
  <div class="scroll"><table id="ct"><thead><tr><th>Key</th><th>Address</th><th class="num">Code</th></tr></thead><tbody>${list.map((c, i) => `<tr data-q="${esc(`${c.key} ${c.addr}`.toLowerCase())}"><td><span class="tag">${esc(c.key)}</span></td><td><a class="mono" href="#/address/${c.addr}">${c.addr}</a>${copyBtn(c.addr)}</td><td class="num">${sizes[i] === -1 ? '<span class="muted small">alias</span>' : sizes[i] == null ? '—' : sizes[i] ? `${num(sizes[i])} B` : '<span class="muted">none</span>'}</td></tr>`).join('')}</tbody></table></div></div>`);
  $('#cf').oninput = (e) => { const f = e.target.value.toLowerCase(); document.querySelectorAll('#ct tbody tr').forEach((r) => { r.hidden = !!f && !r.dataset.q.includes(f); }); };
}

function aboutPage() {
  setTitle('About');
  view(`<div class="panel prose"><h2>About Clarke Explorer</h2>
  <p>An open-source explorer for the GenLayer Clarke testnet (chain 4221). It reads everything live from the public JSON-RPC: there is no backend, no database and no indexer, so it can't go stale and anyone can host a copy.</p>
  <h3>What makes it GenLayer-specific</h3><ul>
  <li>Every call to the consensus and staking contracts is decoded with the official genlayer-js ABIs and named by its step in GenLayer's optimistic-democracy flow (submit, activate, leader proposal, commit vote, reveal vote, finalize).</li>
  <li>Consensus calls are linked to the <b>intelligent-contract transaction</b> they act on. That page is decoded with genlayer-js <code>getTransaction</code> and shows status, rounds, leader, each validator's vote, and the trail of on-chain votes.</li>
  <li>Validator wallets are labelled with their on-chain monikers; system contracts are labelled from each protocol AddressManager.</li>
  <li><b>Deployment-aware.</b> Chain 4221 currently hosts ${NETS.length} GenLayer consensus deployments side by side (${NETS.map((n) => esc(n.name)).join(', ')}), each with its own staking contract, consensus contracts and validator set, all through the same RPC. Every address, vote and GenLayer transaction is tagged with its deployment, so Clarke's numbers are never mixed with another deployment's.</li></ul>
  <h3>Pages</h3><ul><li><a href="#/">Home</a>: live stats, charts, consensus activity, latest blocks and transactions (auto-refresh 15s).</li><li><a href="#/network">Network</a>: 100-block statistics (block time percentiles, throughput, votes per block, busiest contracts).</li><li><a href="#/validators">Validators</a>: per deployment, sortable and filterable, with stake shares, activation threshold and CSV export.</li><li><a href="#/contracts">System contracts</a>: each deployment's AddressManager registry (about 90 contracts each).</li><li>Block, transaction, GenLayer transaction and address pages, linked from everywhere and from search.</li></ul>
  <h3>Limits, stated plainly</h3><ul><li>Address history scans recent blocks on demand (50 at a time) because there is no indexer.</li><li>The public RPC rate-limits bursts; requests are queued and retried, so a page may take a few seconds.</li><li>Use <code>?rpc=YOUR_URL</code> to point it at your own node.</li></ul>
  <p>Version ${VERSION} · <a href="https://github.com/yoyoblair333-wq/clarke-network-dashboard/tree/main/explorer">source and docs</a> · MIT licence · built by ForeignRiches Capital (Blair White), who runs Clarke validators.</p></div>`);
}

// ---------------------------------------------------------------------------------------------
// router, search, refresh
// ---------------------------------------------------------------------------------------------
let timer = null; let paused = false;
function stamp() { const u = $('#updated'); if (u) u.textContent = `Updated ${new Date().toLocaleTimeString()}`; }
async function route() {
  const t = ++token; clearInterval(timer); window.scrollTo(0, 0);
  const [, page, arg, arg2] = (location.hash || '#/').split('/');
  document.querySelectorAll('nav.top a[data-p]').forEach((a) => a.classList.toggle('on', a.dataset.p === (page || '')));
  try {
    if (page === 'block' && /^\d+$/.test(arg || '')) await blockPage(t, arg);
    else if (page === 'tx' && isHash(arg || '')) await txPage(t, arg);
    else if (page === 'gltx' && isHash(arg || '')) await glPage(t, arg, arg2);
    else if (page === 'address' && isAddress(arg || '', { strict: false })) await addressPage(t, arg);
    else if (page === 'validators') await validatorsPage(t, arg);
    else if (page === 'network') await networkPage(t);
    else if (page === 'contracts') await contractsPage(t, arg);
    else if (page === 'about') aboutPage();
    else {
      await home(t);
      timer = setInterval(() => { if (t === token && !paused && document.visibilityState === 'visible') home(t, true).catch(() => {}); }, 15000);
    }
  } catch (e) { if (t === token) fail(e); }
}
async function search(e) {
  e.preventDefault();
  const v = $('#q').value.trim().replace(/,/g, '');
  const bad = (msg) => { $('#q').setCustomValidity(msg); $('#q').reportValidity(); setTimeout(() => $('#q').setCustomValidity(''), 2500); };
  if (!v) return;
  if (/^\d+$/.test(v)) location.hash = `#/block/${v}`;
  else if (isHash(v)) location.hash = `#/tx/${v}`; // falls through to the GenLayer tx page if no EVM tx has this hash
  else if (isAddress(v, { strict: false })) location.hash = `#/address/${v}`;
  else {
    // names already known (cache + anything loaded) answer instantly; otherwise load the tables once
    const q = v.toLowerCase();
    const pick = (pairs) => pairs.find(([, n]) => n.toLowerCase() === q) || pairs.find(([, n]) => n.toLowerCase().includes(q));
    let hit = pick([...validatorNames.entries()]);
    if (!hit) {
      $('#q').disabled = true;
      await Promise.allSettled(NETS.map((n) => loadValidators(n.key)));
      $('#q').disabled = false;
      hit = pick([...validatorNames.entries()]);
    }
    if (hit) location.hash = `#/address/${getAddress(hit[0])}`; else bad('No match. Enter a block number, tx hash, GenLayer tx id, address or validator name');
  }
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]'); if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = '✓'; setTimeout(() => { b.textContent = '⧉'; }, 1200); } catch { /* clipboard blocked */ }
});
$('#search').addEventListener('submit', search);
$('#pause').addEventListener('click', () => { paused = !paused; $('#pause').textContent = paused ? '▶ Resume live' : '❚❚ Pause live'; $('#pause').setAttribute('aria-pressed', String(paused)); });
$('#theme').addEventListener('click', () => { const l = document.documentElement.classList.toggle('light'); try { localStorage.setItem('theme', l ? 'light' : 'dark'); } catch {} });
try { if (localStorage.getItem('theme') === 'light') document.documentElement.classList.add('light'); } catch {}
$('#rpcnote').textContent = RPC === DEFAULT_RPC ? 'public Clarke RPC' : `custom RPC ${RPC}`;
// Power users: the live clients are available in the browser console as `clarkeExplorer`.
window.clarkeExplorer = { version: VERSION, rpc: RPC, client, deployments: NET, decodeCall, decodeLog, loadValidators, loadRegistry };
window.addEventListener('hashchange', route);
loadSystemContracts();
for (const n of NETS) loadWallets(n.key).catch(() => {});
loadValidators('clarke').catch(() => {});
route();
