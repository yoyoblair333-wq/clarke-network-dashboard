// Clarke Explorer: an open-source block explorer for the GenLayer Clarke testnet (chain 4221).
// It is static, with no backend and no indexer: every page is read live from the public JSON-RPC.
// GenLayer-specific: consensus calls (commit / reveal / activate / finalize) are decoded and linked
// to the intelligent-contract transaction they act on, which is decoded with the official genlayer-js SDK.
import { createPublicClient, http, formatEther, formatGwei, getAddress, isAddress, isHash,
  decodeFunctionData, decodeEventLog, toFunctionSelector, toEventSelector } from 'viem';
import { createClient } from 'genlayer-js';
import { testnetClarke } from 'genlayer-js/chains';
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
const gl = createClient({ chain: testnetClarke, endpoint: RPC });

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
for (const [name, c] of Object.entries(SYS)) for (const item of c.abi || []) {
  try {
    if (item.type === 'function') { const s = toFunctionSelector(item); if (!FN.has(s)) FN.set(s, { item, name }); }
    if (item.type === 'event') { const t = toEventSelector(item); if (!EV.has(t)) EV.set(t, { item, name }); }
  } catch { /* skip malformed */ }
}
const ARBOS = '0x00000000000000000000000000000000000a4b05';
const labels = new Map([[STAKING.toLowerCase(), 'Staking'], [ARBOS, 'ArbOS (system)']]);
const validatorNames = new Map(); // validator wallet (lowercase) -> moniker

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
  return `<a class="mono addr" href="#/address/${a}" title="${a}">${n ? `<span class="lbl">${esc(n)}</span>` : ''}${full ? a : n ? `<span class="muted small">${short(a, 6, 4)}</span>` : short(a)}</a>`;
};
const bLink = (n) => `<a href="#/block/${n}">${num(n)}</a>`;
const tLink = (h) => `<a class="mono" href="#/tx/${h}" title="${h}">${short(h, 10, 6)}</a>`;
const gLink = (id) => `<a class="mono gl" href="#/gltx/${id}" title="GenLayer transaction ${id}">${short(id, 10, 6)}</a>`;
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
const sread = (functionName, args = []) => client.readContract({ address: STAKING, abi: STAKING_ABI, functionName, args });
const wread = (address, functionName) => client.readContract({ address, abi: WALLET.walletAbi, functionName });

let sysPromise = null;
function loadSystemContracts() {
  if (!sysPromise) sysPromise = (async () => {
    const am = await client.readContract({ address: SYS.ConsensusMain.address, abi: SYS.ConsensusMain.abi, functionName: 'getAddressManager' });
    const list = await client.readContract({ address: am, abi: [{ name: 'getAllContractAddresses', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'tuple[]', components: [{ name: 'key', type: 'string' }, { name: 'addr', type: 'address' }] }] }], functionName: 'getAllContractAddresses' });
    labels.set(am.toLowerCase(), 'AddressManager');
    for (const { key, addr } of list) if (addr && !labels.has(addr.toLowerCase())) labels.set(addr.toLowerCase(), key);
    return { am, list };
  })().catch((e) => { sysPromise = null; throw e; });
  return sysPromise;
}
let valPromise = null; let valAt = 0;
function loadValidators(force = false) {
  if (!valPromise || force || Date.now() - valAt > 120000) {
    valAt = Date.now();
    valPromise = (async () => {
      const count = await sread('validatorsJoinedCount');
      const addrs = count > 0n ? await sread('getValidatorsJoined', [0n, count]) : [];
      const [sel, qua, banned, epoch, minStake] = await Promise.all([
        sread('selectableValidators').catch(() => []), sread('getValidatorQuarantineList').catch(() => []),
        sread('getAllBannedValidators', [0n, 500n]).catch(() => []), sread('epoch').catch(() => null), sread('validatorMinStake').catch(() => null)]);
      const S = new Set(sel.map((x) => x.toLowerCase())); const Q = new Set(qua.map((x) => x.toLowerCase()));
      const B = new Map(banned.map((b) => [b.validator.toLowerCase(), b]));
      const rows = await Promise.all(addrs.map(async (a) => {
        const [v, id] = await Promise.all([sread('validatorView', [a]).catch(() => null), wread(a, 'getIdentity').catch(() => null)]);
        const addr = getAddress(a); const lc = addr.toLowerCase();
        if (id?.moniker) validatorNames.set(lc, id.moniker);
        const status = B.has(lc) ? (B.get(lc).permanentlyBanned ? 'banned' : 'quarantined') : Q.has(lc) ? 'quarantined' : S.has(lc) ? 'selectable' : 'joined';
        const self = v?.vStake ?? 0n; const del = v?.dStake ?? 0n;
        return { addr, name: id?.moniker || '', id, v, status, self, del, total: self + del };
      }));
      const total = rows.reduce((a, r) => a + r.total, 0n);
      rows.sort((x, y) => (y.total > x.total ? 1 : y.total < x.total ? -1 : 0));
      return { rows, total, S, Q, B, epoch, minStake };
    })().catch((e) => { valPromise = null; throw e; });
  }
  return valPromise;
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
const loading = (what) => `<div class="panel"><div class="spin"></div> Loading ${esc(what)} from the Clarke RPC…</div>`;

function summarizeWindow(blocks) {
  const gaps = blocks.slice(0, -1).map((b, i) => Number(b.timestamp - blocks[i + 1].timestamp));
  const span = blocks.length > 1 ? Number(blocks[0].timestamp - blocks[blocks.length - 1].timestamp) : 0;
  const all = blocks.flatMap((b) => b.transactions.map((tx) => ({ tx, b, d: decodeCall(tx.input) })));
  const user = all.filter((x) => !x.d.system);
  const methods = {}; for (const x of user) methods[x.d.method] = (methods[x.d.method] || 0) + 1;
  const glIds = new Map(); for (const x of user) if (x.d.txId) { const g = glIds.get(x.d.txId) || { id: x.d.txId, n: 0, last: x }; g.n++; if (x.b.number >= g.last.b.number) g.last = x; glIds.set(x.d.txId, g); }
  const senders = new Set(user.map((x) => x.tx.from.toLowerCase()));
  return { gaps, span, all, user, methods, glIds, senders, avgGap: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0, tps: span > 0 ? user.length / span : 0 };
}

async function home(t, refresh = false) {
  setTitle('GenLayer Clarke testnet');
  if (!refresh) view(`<section class="kpis" id="kpis">${'<div class="kpi sk"></div>'.repeat(8)}</section>
    <section class="three" id="charts"></section>
    <section class="two"><div class="panel"><h2>GenLayer consensus activity <span class="muted small" title="Decoded from system-contract calls in the latest blocks">last 30 blocks</span></h2><div id="cons" class="muted">Loading…</div></div>
    <div class="panel"><h2>Active GenLayer transactions</h2><div id="gls" class="muted">Loading…</div></div></section>
    <section class="two"><div class="panel"><h2>Latest blocks <a class="small" href="#/network">network stats →</a></h2><div id="blocks" class="muted">Loading…</div></div>
    <div class="panel"><h2>Latest transactions <label class="small tog"><input type="checkbox" id="showsys"> show ArbOS system txs</label></h2><div id="txs" class="muted">Loading…</div></div></section>`);
  const head = await client.getBlockNumber();
  const [blocks, gasPrice, epoch, vals] = await Promise.all([getBlocks(head, 30), client.getGasPrice().catch(() => null), sread('epoch').catch(() => null), loadValidators().catch(() => null)]);
  if (t !== token) return;
  const w = summarizeWindow(blocks);
  const kpi = (k, v, s = '', tip = '') => `<div class="kpi"${tip ? ` title="${esc(tip)}"` : ''}><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  $('#kpis').innerHTML = [
    kpi('Latest block', bLink(head), blocks[0] ? `<span class="live"></span>${ago(blocks[0].timestamp)}` : ''),
    kpi('Avg block time', `${w.avgGap.toFixed(2)}s`, `last ${blocks.length} blocks`),
    kpi('Throughput', `${w.tps.toFixed(2)} tx/s`, `${w.user.length} txs in ${w.span}s`, 'Excludes the one ArbOS bookkeeping tx per block'),
    kpi('Active accounts', w.senders.size, 'distinct senders, last 30 blocks'),
    kpi('GenLayer txs in flight', w.glIds.size, 'intelligent-contract txs touched', 'Distinct GenLayer transaction IDs referenced by consensus calls in the window'),
    kpi('Epoch', epoch != null ? epoch.toString() : '—', 'staking contract'),
    kpi('Validators', vals ? `<a href="#/validators">${vals.rows.length}</a>` : '—', vals ? `${vals.S.size} selectable · ${vals.Q.size} quarantined` : ''),
    kpi('Total staked', vals ? `${gen(vals.total, 0)} GEN` : '—', gasPrice != null ? `gas ${Number(formatGwei(gasPrice)).toLocaleString(undefined, { maximumFractionDigits: 4 })} gwei` : ''),
  ].join('');
  const asc = [...blocks].reverse();
  $('#charts').innerHTML = chartPanel('Block time (s)', asc.slice(1).map((b, i) => ({ t: `#${b.number}`, y: Number(b.timestamp - asc[i].timestamp) })), { fmt: (v) => `${v.toFixed(2)}s` })
    + chartPanel('Transactions per block', asc.map((b) => ({ t: `#${b.number}`, y: b.transactions.filter((x) => !decodeCall(x.input).system).length })), { color: 'var(--ok)' })
    + chartPanel('Gas used per block', asc.map((b) => ({ t: `#${b.number}`, y: Number(b.gasUsed) })), { color: 'var(--warn)', fmt: (v) => Math.round(v).toLocaleString(), label: (v) => num(v) });
  const order = ['addTransaction', 'activateTransaction', 'leaderRevealVote', 'commitVote', 'revealVote', 'finalizeTransaction', 'epochAdvance'];
  const keys = [...order.filter((k) => w.methods[k]), ...Object.keys(w.methods).filter((k) => !order.includes(k))];
  const maxM = Math.max(1, ...Object.values(w.methods));
  $('#cons').innerHTML = keys.length ? `<table class="bars">${keys.map((k) => `<tr><td>${methodTag({ method: k, friendly: METHOD_INFO[k]?.[0] || k })}</td><td class="bar"><span style="width:${(100 * w.methods[k]) / maxM}%"></span></td><td class="num">${w.methods[k]}</td></tr>`).join('')}</table><p class="muted small">Each GenLayer transaction moves through submit → activate → leader proposal → commit votes → reveal votes → accepted → finalize. Hover a label for what it means.</p>` : '<div class="muted">No consensus calls in the window.</div>';
  const gls = [...w.glIds.values()].sort((a, b) => Number(b.last.b.number - a.last.b.number)).slice(0, 10);
  $('#gls').innerHTML = gls.length ? `<div class="scroll"><table><thead><tr><th>GenLayer tx</th><th>Latest step</th><th class="num">Calls</th><th>Seen</th></tr></thead><tbody>${gls.map((g) => `<tr><td>${gLink(g.id)}</td><td>${methodTag(g.last.d)} <span class="muted small">by ${aLink(g.last.tx.to)}</span></td><td class="num">${g.n}</td><td class="muted small">${ago(g.last.b.timestamp)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">None in the window.</div>';
  $('#blocks').innerHTML = `<div class="scroll"><table><thead><tr><th>Block</th><th>Age</th><th class="num">Txs</th><th class="num">Gas used</th></tr></thead><tbody>${blocks.slice(0, 12).map((b) => `<tr><td>${bLink(b.number)}</td><td class="muted">${ago(b.timestamp)}</td><td class="num">${b.transactions.length}</td><td class="num">${num(b.gasUsed)}</td></tr>`).join('')}</tbody></table></div>`;
  const renderTxs = () => {
    const show = $('#showsys')?.checked; const list = (show ? w.all : w.user).slice(0, 14);
    $('#txs').innerHTML = list.length ? `<div class="scroll"><table><thead><tr><th>Tx</th><th>Action</th><th>From → To</th><th>GenLayer tx</th></tr></thead><tbody>${list.map(({ tx, b, d }) => `<tr><td>${tLink(tx.hash)}<div class="muted small">${ago(b.timestamp)}</div></td><td>${methodTag(d)}</td><td>${aLink(tx.from)} → ${aLink(tx.to)}</td><td>${d.txId ? gLink(d.txId) : '<span class="muted">—</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">No transactions in the window.</div>';
  };
  const box = $('#showsys'); if (box && !box.dataset.bound) { box.dataset.bound = 1; box.checked = localStorage.getItem('showsys') === '1'; box.onchange = () => { try { localStorage.setItem('showsys', box.checked ? '1' : '0'); } catch {} renderTxs(); }; }
  renderTxs();
  stamp();
}

async function networkPage(t) {
  setTitle('Network statistics');
  view(`<div class="panel"><h2>Network statistics <span class="muted small">last 100 blocks, read live</span></h2><div id="nk" class="muted"><div class="spin"></div> Reading 100 blocks…</div></div><section class="two" id="nch"></section><div class="panel" id="nmix"></div>`);
  const head = await client.getBlockNumber();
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
  $('#nmix').innerHTML = `<h2>Most active contracts / validator wallets</h2><div class="scroll"><table><thead><tr><th>Address</th><th class="num">Txs received</th><th class="num">Share</th></tr></thead><tbody>${top.map(([a, n]) => `<tr><td>${aLink(getAddress(a))}</td><td class="num">${n}</td><td class="num">${((100 * n) / Math.max(1, w.user.length)).toFixed(1)}%</td></tr>`).join('')}</tbody></table></div>`;
  stamp();
}

async function blockPage(t, n) {
  setTitle(`Block ${n}`); view(loading(`block ${n}`));
  const [b, head] = await Promise.all([getBlock(n), client.getBlockNumber()]);
  if (t !== token) return;
  const txs = b.transactions.map((tx) => ({ tx, d: decodeCall(tx.input) }));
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
  ])}</div><div class="panel"><h2>Transactions (${txs.length})</h2>${txs.length ? `<div class="scroll"><table><thead><tr><th>#</th><th>Tx</th><th>Action</th><th>From</th><th>To</th><th>GenLayer tx</th><th class="num">GEN</th></tr></thead><tbody>${txs.map(({ tx, d }, i) => `<tr><td class="muted">${i}</td><td>${tLink(tx.hash)}</td><td>${methodTag(d)}</td><td>${aLink(tx.from)}</td><td>${aLink(tx.to)}</td><td>${d.txId ? gLink(d.txId) : '<span class="muted">—</span>'}</td><td class="num">${gen(tx.value)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">No transactions.</div>'}</div>`);
}

async function txPage(t, h) {
  setTitle(`Tx ${short(h)}`); view(loading('transaction'));
  let tx;
  try { tx = await client.getTransaction({ hash: h }); } catch (e) {
    if (/not found|could not be found/i.test(errText(e))) { location.replace(`#/gltx/${h}`); return; } // maybe a GenLayer tx id
    throw e;
  }
  const [rc, head] = await Promise.all([client.getTransactionReceipt({ hash: h }).catch(() => null), client.getBlockNumber()]);
  const b = tx.blockNumber != null ? await getBlock(tx.blockNumber).catch(() => null) : null;
  if (t !== token) return;
  const d = decodeCall(tx.input);
  const status = !rc ? '<span class="st pending">pending</span>' : rc.status === 'success' ? '<span class="st active">✓ success</span>' : '<span class="st banned">✗ reverted</span>';
  const price = rc?.effectiveGasPrice ?? tx.gasPrice;
  const logs = (rc?.logs || []).map((l) => ({ l, ev: decodeLog(l) }));
  const glFromLogs = logs.map((x) => x.ev?.txId).find(Boolean);
  const glId = d.txId || glFromLogs;
  view(`<div class="panel"><h2>Transaction ${status}</h2>${kv([
    ['Hash', `<span class="mono">${tx.hash}</span>${copyBtn(tx.hash)}`],
    ['Block', tx.blockNumber != null ? `${bLink(tx.blockNumber)} <span class="muted">· ${num(head - tx.blockNumber)} confirmations${b ? ` · ${when(b.timestamp)} (${ago(b.timestamp)})` : ''}</span>` : 'pending'],
    ['From', `${aLink(tx.from, true)}${copyBtn(tx.from)}`],
    ['To', rc?.contractAddress ? `contract created ${aLink(rc.contractAddress, true)}` : `${aLink(tx.to, true)}${tx.to ? copyBtn(tx.to) : ''}`],
    ['Action', `${methodTag(d)}${d.contract ? ` <span class="muted small">${esc(d.contract)}.${esc(d.method)}()</span>` : ''}${METHOD_INFO[d.method] ? `<div class="muted small">${esc(METHOD_INFO[d.method][1])}</div>` : ''}`],
    glId ? ['GenLayer transaction', `${gLink(glId)} <a class="small" href="#/gltx/${glId}">open consensus view →</a>`, 'The intelligent-contract transaction this call acts on'] : null,
    ['Value', `${gen(tx.value, 18)} GEN`], ['Nonce', String(tx.nonce)], ['Tx type', esc(tx.type)],
    rc ? ['Gas used / limit', `${num(rc.gasUsed)} / ${num(tx.gas)} <span class="muted">(${((100 * Number(rc.gasUsed)) / Number(tx.gas || 1n)).toFixed(1)}%)</span>`] : ['Gas limit', num(tx.gas)],
    price != null ? ['Gas price', `${formatGwei(price)} gwei`] : null,
    rc && price != null ? ['Fee', `${gen(rc.gasUsed * price, 18)} GEN`] : null,
  ])}</div>
  ${d.args ? `<div class="panel"><h2>Decoded input <span class="muted small">${esc(d.contract)} ABI (genlayer-js)</span></h2>${kv(Object.entries(d.args).map(([k, v]) => [esc(k), `<span class="mono small wrap">${esc(fmtArg(v))}</span>`]))}</div>` : ''}
  <div class="panel"><details><summary>Raw input (${(tx.input.length - 2) / 2} bytes)</summary><div class="mono small wrap">${esc(tx.input)}</div></details></div>
  ${logs.length ? `<div class="panel"><h2>Events (${logs.length})</h2>${logs.map(({ l, ev }, i) => `<div class="log"><div><span class="muted">#${i}</span> ${ev ? `<b>${esc(ev.name)}</b> <span class="muted small">${esc(ev.contract)}</span>` : '<span class="muted">unknown event</span>'} · ${aLink(l.address)}</div>${ev?.args ? kv(Object.entries(ev.args).map(([k, v]) => [esc(k), /txid/i.test(k) && isHash(String(v)) ? gLink(v) : `<span class="mono small wrap">${esc(fmtArg(v))}</span>`])) : `<div class="mono small wrap">${l.topics.map(esc).join('<br>')}<br>data ${esc(l.data)}</div>`}</div>`).join('')}</div>` : ''}`);
}

async function glPage(t, id) {
  setTitle(`GenLayer tx ${short(id)}`); view(loading('GenLayer transaction (consensus data)'));
  let g = null; let lastErr = null;
  for (let i = 0; i < 4 && !g; i++) { try { g = await gl.getTransaction({ hash: id }); } catch (e) { lastErr = e; await sleep(800 * (i + 1)); } }
  if (t !== token) return;
  if (!g || g.statusName === 'UNINITIALIZED' || /^0x0+$/.test(String(g.sender || ''))) {
    view(`<div class="panel err"><h2>Not found</h2><p>No EVM transaction or GenLayer transaction with id <span class="mono">${esc(id)}</span> on Clarke.</p>${lastErr ? `<p class="muted small">${esc(errText(lastErr))}</p>` : ''}<p><a href="#/">Home</a></p></div>`);
    return;
  }
  loadValidators().catch(() => {});
  const st = g.statusName || String(g.status);
  const step = GL_STEPS.indexOf(st === 'LEADER_REVEALING' ? 'PROPOSING' : /^APPEAL/.test(st) ? 'REVEALING' : st);
  const stepper = `<ol class="stepper">${GL_STEPS.map((s, i) => `<li class="${i < step ? 'done' : i === step ? 'now' : ''}">${s.toLowerCase()}</li>`).join('')}</ol>${step < 0 ? `<p><span class="st quarantined">${esc(st)}</span></p>` : ''}`;
  const lr = g.lastRound || {};
  const vals = lr.roundValidators || [];
  const votes = lr.validatorVotesName || [];
  const voteCls = (v) => (v === 'FINISHED_WITH_RETURN' || v === 'AGREE' ? 'active' : v === 'NOT_VOTED' ? 'pending' : 'banned');
  const leader = vals[Number(lr.leaderIndex || 0)];
  const data = g.txDataDecoded;
  view(`<div class="panel"><h2>GenLayer transaction <span class="st ${st === 'FINALIZED' || st === 'ACCEPTED' ? 'active' : /TIMEOUT|CANCELED|UNDETERMINED/.test(st) ? 'banned' : 'pending'}">${esc(st)}</span></h2>${stepper}${kv([
    ['Transaction id', `<span class="mono">${esc(id)}</span>${copyBtn(id)}`, 'GenLayer transaction ids are 32-byte hashes kept by the consensus contracts (different from EVM tx hashes)'],
    ['Intelligent contract', `${aLink(g.recipient, true)}`],
    ['Sender', aLink(g.sender, true)], g.txOrigin && g.txOrigin !== g.sender ? ['Origin', aLink(g.txOrigin)] : null,
    ['Result', `${esc(g.resultName || g.result)}${g.txExecutionResultName ? ` · execution ${esc(g.txExecutionResultName)}` : ''}`],
    ['Created', `${when(g.createdTimestamp)} <span class="muted">(${Number(g.createdTimestamp) ? ago(g.createdTimestamp) : '—'})</span>`],
    ['Last vote', Number(g.lastVoteTimestamp) ? `${when(g.lastVoteTimestamp)} <span class="muted">(${ago(g.lastVoteTimestamp)})</span>` : '—'],
    ['Activator', g.activator ? aLink(g.activator) : '—'], ['Leader (last round)', leader ? aLink(leader) : '—'],
    ['Rounds', `${esc(g.numOfRounds)} · last round ${esc(lr.round ?? '0')} · rotations left ${esc(lr.rotationsLeft ?? '0')}`],
    ['Validators', `${esc(g.numOfInitialValidators)} initial · ${vals.length} in last round · votes committed ${esc(lr.votesCommitted ?? 0)} / revealed ${esc(lr.votesRevealed ?? 0)}`],
    lr.appealBond && lr.appealBond !== '0' ? ['Appeal bond', `${gen(lr.appealBond)} GEN`] : null,
    ['Queue', `${esc(g.queueType ?? '')} position ${esc(g.queuePosition)} · slot ${esc(g.txSlot)}`],
  ])}</div>
  <div class="panel"><h2>Validator votes (last round)</h2>${vals.length ? `<div class="scroll"><table><thead><tr><th>#</th><th>Validator</th><th>Role</th><th>Vote</th></tr></thead><tbody>${vals.map((v, i) => `<tr><td class="muted">${i}</td><td>${aLink(v)}</td><td>${i === Number(lr.leaderIndex || 0) ? '<span class="tag">leader</span>' : 'validator'}</td><td>${votes[i] ? `<span class="st ${voteCls(votes[i])}">${esc(votes[i].toLowerCase().replace(/_/g, ' '))}</span>` : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">No validators recorded for this round yet.</div>'}</div>
  ${data ? `<div class="panel"><h2>Calldata (decoded by genlayer-js)</h2><pre class="mono small wrap">${esc(stringify(data))}</pre></div>` : ''}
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
  const [bal, nonce, code, isVal] = await Promise.all([client.getBalance({ address: addr }), client.getTransactionCount({ address: addr }),
    client.getCode({ address: addr }).catch(() => '0x'), sread('isValidator', [addr]).catch(() => false)]);
  await loadSystemContracts().catch(() => {});
  if (t !== token) return;
  const isContract = code && code !== '0x';
  const label = nameOf(addr);
  view(`<div class="panel"><h2>${isVal ? 'Validator wallet' : isContract ? 'Contract' : 'Account'}${label ? ` · ${esc(label)}` : ''}</h2>${kv([
    ['Address', `<span class="mono">${addr}</span>${copyBtn(addr)}`], ['Balance', `${gen(bal, 6)} GEN`], ['Nonce', String(nonce), 'Number of transactions sent from this address'],
    ['Type', isContract ? `contract · ${num((code.length - 2) / 2)} bytes of bytecode` : 'externally owned account'],
    labels.has(addr.toLowerCase()) ? ['GenLayer system contract', `<span class="tag">${esc(labels.get(addr.toLowerCase()))}</span> <a class="small" href="#/contracts">all system contracts →</a>`] : null,
    ['Elsewhere', `<a href="${OFFICIAL}/address/${addr}" target="_blank" rel="noopener">official explorer ↗</a>`],
  ])}</div><div id="valbox"></div><div class="panel"><h2>Recent activity <span class="muted small" id="scanNote">scanning recent blocks…</span></h2><div id="act" class="muted"><div class="spin"></div></div><button id="more" hidden>Scan 50 more blocks</button></div>`);
  if (isVal) validatorBox(t, addr).catch(() => {});
  let from = await client.getBlockNumber(); const found = []; let scanned = 0;
  const lc = addr.toLowerCase();
  const scan = async (count) => {
    $('#more').disabled = true;
    const blocks = await getBlocks(from, count); from -= BigInt(count); scanned += count;
    if (t !== token) return;
    for (const b of blocks) for (const tx of b.transactions) if (tx.from?.toLowerCase() === lc || tx.to?.toLowerCase() === lc) found.push({ tx, b, d: decodeCall(tx.input) });
    $('#scanNote').textContent = `${found.length} txs in the last ${scanned} blocks (scanned live; no indexer)`;
    $('#act').innerHTML = found.length ? `<div class="scroll"><table><thead><tr><th>Tx</th><th>Block</th><th>Action</th><th>Direction</th><th>GenLayer tx</th><th class="num">GEN</th></tr></thead><tbody>${found.map(({ tx, b, d }) => `<tr><td>${tLink(tx.hash)}</td><td>${bLink(b.number)} <span class="muted small">${ago(b.timestamp)}</span></td><td>${methodTag(d)}</td><td>${tx.from?.toLowerCase() === lc ? `<span class="dir out">out</span> → ${aLink(tx.to)}` : `<span class="dir in">in</span> ← ${aLink(tx.from)}`}</td><td>${d.txId ? gLink(d.txId) : '—'}</td><td class="num">${gen(tx.value, 4)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="muted">No transactions from or to this address in the last ${scanned} blocks.</div>`;
    $('#more').hidden = from <= 0n; $('#more').disabled = false;
  };
  $('#more').onclick = () => scan(50);
  await scan(50);
}

async function validatorBox(t, addr) {
  const [v, owner, operator, ident, dels, banned, all] = await Promise.all([
    sread('validatorView', [addr]), wread(addr, 'owner').catch(() => null), wread(addr, 'operator').catch(() => null),
    wread(addr, 'getIdentity').catch(() => null), sread('validatorDelegatorCount', [addr]).catch(() => null), sread('isValidatorBanned', [addr]).catch(() => false), loadValidators().catch(() => null)]);
  if (t !== token) return;
  const row = all?.rows.find((r) => r.addr.toLowerCase() === addr.toLowerCase());
  const rank = all ? all.rows.indexOf(row) + 1 : 0;
  const safe = (u) => (/^https?:\/\//i.test(u || '') ? `<a href="${esc(u)}" target="_blank" rel="noopener nofollow">${esc(u)}</a>` : null);
  $('#valbox').innerHTML = `<div class="panel"><h2>Validator${ident?.moniker ? ` · ${esc(ident.moniker)}` : ''} ${row ? `<span class="st ${row.status === 'selectable' ? 'active' : row.status === 'joined' ? 'pending' : 'banned'}">${row.status}</span>` : ''}</h2>${kv([
    rank ? ['Rank by stake', `#${rank} of ${all.rows.length}`] : null,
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

let vSort = { key: 'total', dir: -1 }; let vFilter = '';
async function validatorsPage(t) {
  setTitle('Validators'); view(loading('validators from the staking contract'));
  const data = await loadValidators();
  if (t !== token) return;
  const { rows, total, S, Q, epoch, minStake } = data;
  view(`<div class="panel"><h2>Validators <span class="muted small">${rows.length} joined · ${S.size} selectable · ${Q.size} quarantined · epoch ${epoch ?? '—'}</span></h2>
    <div class="kpis small4">${[['Total staked', `${gen(total, 0)} GEN`], ['Median stake', rows.length ? `${gen([...rows].sort((a, b) => (a.total > b.total ? 1 : -1))[Math.floor(rows.length / 2)].total, 0)} GEN` : '—'], ['Top 10 share', total > 0n ? `${((100 * Number(rows.slice(0, 10).reduce((a, r) => a + r.total, 0n))) / Number(total)).toFixed(1)}%` : '—'], ['Minimum stake', minStake != null ? `${gen(minStake, 0)} GEN` : '—']].map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('')}</div>
    <div class="tools"><input id="vf" placeholder="Filter by name or address" value="${esc(vFilter)}"><select id="vs"><option value="">All statuses</option><option>selectable</option><option>joined</option><option>quarantined</option><option>banned</option></select><button id="csv">Download CSV</button></div>
    <div class="scroll"><table id="vt"><thead><tr><th data-k="rank">#</th><th data-k="name">Validator</th><th data-k="status">Status</th><th class="num" data-k="self">Self stake</th><th class="num" data-k="del">Delegated</th><th class="num" data-k="total">Total</th><th class="num" data-k="total">Share</th></tr></thead><tbody></tbody></table></div></div>`);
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
    const el = Object.assign(document.createElement('a'), { href: url, download: `clarke-validators-epoch-${epoch ?? 'x'}.csv` }); el.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  draw(); stamp();
}

async function contractsPage(t) {
  setTitle('System contracts'); view(loading('system contracts from the AddressManager'));
  const { am, list } = await loadSystemContracts();
  const sizes = await Promise.all(list.map((c) => client.getCode({ address: c.addr }).then((x) => (x ? (x.length - 2) / 2 : 0)).catch(() => null)));
  if (t !== token) return;
  view(`<div class="panel"><h2>GenLayer system contracts <span class="muted small">${list.length} registered</span></h2><p class="muted small">Read live from the protocol AddressManager ${aLink(am)}, which ConsensusMain points to. These are the contracts that run staking, consensus rounds, fees and appeals on Clarke.</p>
  <div class="scroll"><table><thead><tr><th>Key</th><th>Address</th><th class="num">Code</th></tr></thead><tbody>${list.map((c, i) => `<tr><td><span class="tag">${esc(c.key)}</span></td><td><a class="mono" href="#/address/${c.addr}">${c.addr}</a>${copyBtn(c.addr)}</td><td class="num">${sizes[i] == null ? '—' : sizes[i] ? `${num(sizes[i])} B` : '<span class="muted">none</span>'}</td></tr>`).join('')}</tbody></table></div></div>`);
}

function aboutPage() {
  setTitle('About');
  view(`<div class="panel prose"><h2>About Clarke Explorer</h2>
  <p>An open-source explorer for the GenLayer Clarke testnet (chain 4221). It reads everything live from the public JSON-RPC: there is no backend, no database and no indexer, so it can't go stale and anyone can host a copy.</p>
  <h3>What makes it GenLayer-specific</h3><ul>
  <li>Every call to the consensus and staking contracts is decoded with the official genlayer-js ABIs and named by its step in GenLayer's optimistic-democracy flow (submit, activate, leader proposal, commit vote, reveal vote, finalize).</li>
  <li>Consensus calls are linked to the <b>intelligent-contract transaction</b> they act on. That page is decoded with genlayer-js <code>getTransaction</code> and shows status, rounds, leader, each validator's vote, and the trail of on-chain votes.</li>
  <li>Validator wallets are labelled with their on-chain monikers; system contracts are labelled from the protocol AddressManager.</li></ul>
  <h3>Pages</h3><ul><li><a href="#/">Home</a>: live stats, charts, consensus activity, latest blocks and transactions (auto-refresh 15s).</li><li><a href="#/network">Network</a>: 100-block statistics (block time percentiles, throughput, votes per block, busiest contracts).</li><li><a href="#/validators">Validators</a>: sortable and filterable table with stake shares and CSV export.</li><li><a href="#/contracts">System contracts</a>: the AddressManager registry.</li><li>Block, transaction, GenLayer transaction and address pages, linked from everywhere and from search.</li></ul>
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
  const [, page, arg] = (location.hash || '#/').split('/');
  document.querySelectorAll('nav.top a[data-p]').forEach((a) => a.classList.toggle('on', a.dataset.p === (page || '')));
  try {
    if (page === 'block' && /^\d+$/.test(arg || '')) await blockPage(t, arg);
    else if (page === 'tx' && isHash(arg || '')) await txPage(t, arg);
    else if (page === 'gltx' && isHash(arg || '')) await glPage(t, arg);
    else if (page === 'address' && isAddress(arg || '', { strict: false })) await addressPage(t, arg);
    else if (page === 'validators') await validatorsPage(t);
    else if (page === 'network') await networkPage(t);
    else if (page === 'contracts') await contractsPage(t);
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
    const data = await loadValidators().catch(() => null);
    const hit = data?.rows.find((r) => r.name && r.name.toLowerCase() === v.toLowerCase()) || data?.rows.find((r) => r.name && r.name.toLowerCase().includes(v.toLowerCase()));
    if (hit) location.hash = `#/address/${hit.addr}`; else bad('Enter a block number, tx hash, GenLayer tx id, address or validator name');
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
window.addEventListener('hashchange', route);
loadSystemContracts().catch(() => {});
loadValidators().catch(() => {});
route();
