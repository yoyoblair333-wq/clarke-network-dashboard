// GenLayer Clarke Network Dashboard — reads everything live from the public Clarke RPC.
import { createPublicClient, http, formatEther, getAddress } from 'viem';
import ABIS from '../abis.json';

const DEFAULT_RPC = 'https://rpc.testnet-chain.genlayer.com';
const RPC_KEY = 'clarke-dash-rpc-v1';
const RPC = (new URLSearchParams(location.search).get('rpc')) || (() => { try { return localStorage.getItem(RPC_KEY); } catch { return null; } })() || DEFAULT_RPC;
const EXPLORER = 'https://scan.testnet-chain.genlayer.com';
const STAKING = ABIS.staking;
const REFRESH_MS = 60000;
const HISTORY_KEY = 'clarke-dash-history-v2';
const UPTIME_KEY = 'clarke-dash-uptime-v1';

const chain = { id: 4221, name: 'GenLayer Clarke Testnet', nativeCurrency: { name: 'GEN', symbol: 'GEN', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const client = createPublicClient({ chain, transport: http(RPC, { batch: false, retryCount: 0, timeout: 20000 }) });

// The public RPC is rate-limited (Conduit -32017). Every call goes through a small queue
// with limited concurrency and exponential backoff on rate-limit errors.
const CONCURRENCY = RPC === DEFAULT_RPC ? 2 : 8;
let active = 0; const waiting = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function limited(fn) {
  while (active >= CONCURRENCY) await new Promise((r) => waiting.push(r));
  active++;
  try {
    for (let attempt = 0; ; attempt++) {
      try { return await fn(); } catch (e) {
        let msg = ''; let code = null;
        for (let c = e, i = 0; c && i < 8; c = c.cause, i++) { msg += ` ${c.shortMessage || ''} ${c.message || ''} ${c.details || ''}`; if (c.code != null) code = c.code; }
        const reverted = /revert/i.test(msg) && !/rate limit/i.test(msg);
        const transient = code === -32017 || code === 429 || /rate limit|429|timed out|fetch|network|request failed/i.test(msg);
        if (reverted || !transient || attempt >= 7) throw e;
        await sleep(400 * 2 ** attempt + Math.random() * 250);
      }
    }
  } finally { active--; const next = waiting.shift(); if (next) next(); }
}
const CACHE_KEY = 'clarke-dash-static-v1';
const STATIC_TTL = 30 * 60 * 1000;

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const watch = new Set((params.get('watch') || '').split(',').map((a) => a.trim().toLowerCase()).filter(Boolean));
const state = { validators: [], filter: 'all', search: '', sort: 'stake', blocks: [], minStake: 0n };

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

const read = (functionName, args = []) => limited(() => client.readContract({ address: STAKING, abi: ABIS.stakingAbi, functionName, args }));
const wallet = (address, functionName) => limited(() => client.readContract({ address, abi: ABIS.walletAbi, functionName }));
const blockAt = (q) => limited(() => client.getBlock(q));
const gen = (wei) => Number(formatEther(wei ?? 0n));
const fmt = (n, d = 0) => Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');

const blockCache = new Map();
async function timed(fn) { const t = performance.now(); const v = await fn(); return [v, performance.now() - t]; }

async function loadNetwork() {
  const [[head, latency], epoch, minDur, epochZeroDur, minStake, dMinStake, finalized] = await Promise.all([
    timed(() => blockAt({ blockTag: 'latest' })),
    read('epoch'), read('epochMinDuration'), read('epochZeroMinDuration'), read('validatorMinStake'), read('delegatorMinStake'), read('finalized'),
  ]);
  state.minStake = minStake;
  // last 30 blocks for block time + throughput
  const n = 20n;
  const nums = []; for (let i = 0n; i < n && head.number - i >= 0n; i++) nums.push(head.number - i);
  const blocks = await Promise.all(nums.map((b) => blockCache.get(b) || blockAt({ blockNumber: b }).then((x) => (blockCache.set(b, x), x)).catch(() => null)));
  for (const k of blockCache.keys()) if (k < head.number - 40n) blockCache.delete(k);
  const ok = blocks.filter(Boolean).sort((a, b) => Number(a.number - b.number));
  const gaps = ok.slice(1).map((b, i) => Number(b.timestamp - ok[i].timestamp));
  const avgBlock = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
  const txs = ok.reduce((a, b) => a + b.transactions.length, 0);
  const span = ok.length > 1 ? Number(ok.at(-1).timestamp - ok[0].timestamp) : 0;
  state.blocks = ok.map((b) => ({ n: Number(b.number), t: Number(b.timestamp), tx: b.transactions.length }));
  let epochData = null;
  try { const raw = await read(epoch % 2n === 0n ? 'epochEven' : 'epochOdd'); epochData = { start: raw[0], end: raw[1], vcount: raw[6], weight: raw[3], slashed: raw[10] }; } catch { /* optional */ }
  return { head, latency, epoch, minDur, epochZeroDur, minStake, dMinStake, finalized, avgBlock, txs, span, epochData };
}

async function loadValidators() {
  const count = await read('validatorsJoinedCount');
  const addrs = count > 0n ? await read('getValidatorsJoined', [0n, count]) : [];
  const [selectable, quarantine, bannedList] = await Promise.all([
    read('selectableValidators').catch(() => []),
    read('getValidatorQuarantineList').catch(() => []),
    read('getAllBannedValidators', [0n, 500n]).catch(() => null),
  ]);
  const sel = new Set(selectable.map((a) => a.toLowerCase()));
  const qua = new Set(quarantine.map((a) => a.toLowerCase()));
  const ban = bannedList ? new Set(bannedList.map((b) => b.validator.toLowerCase())) : null;
  const cache = store.get(CACHE_KEY, {});
  const now = Date.now();
  const prev = new Map(state.validators.map((r) => [r.address.toLowerCase(), r]));
  const rows = await Promise.all(addrs.map(async (addr) => {
    const a = addr.toLowerCase();
    let st = cache[a];
    if (!st || now - st.t > STATIC_TTL) {
      const [owner, operator, identity, delegators] = await Promise.all([
        wallet(addr, 'owner').catch(() => null),
        wallet(addr, 'operator').catch(() => null),
        wallet(addr, 'getIdentity').catch(() => null),
        read('validatorDelegatorCount', [addr]).catch(() => 0n),
      ]);
      st = { t: now, owner, operator, moniker: identity?.moniker || '', website: safeUrl(identity?.website), logo: safeUrl(identity?.logoUri), delegators: Number(delegators) };
      cache[a] = st;
    }
    let view = null, err = false;
    try { view = await read('validatorView', [addr]); } catch { err = true; }
    const banned = ban ? ban.has(a) : await read('isValidatorBanned', [addr]).catch(() => false);
    const old = prev.get(a);
    const vStake = view ? gen(view.vStake) : old?.vStake ?? null;
    const dStake = view ? gen(view.dStake) : old?.dStake ?? null;
    let status = 'pending';
    if (banned) status = 'banned';
    else if (qua.has(a)) status = 'quarantined';
    else if (sel.has(a)) status = 'active';
    else if (vStake === null) status = 'unknown';
    else if (vStake < gen(state.minStake)) status = 'below-min';
    return {
      address: getAddress(addr), owner: st.owner, operator: st.operator, status, stale: err,
      moniker: st.moniker, website: st.website, logo: st.logo, delegators: st.delegators,
      vStake, dStake, pending: view ? gen(view.vDeposit) : old?.pending ?? null, ePrimed: view ? Number(view.ePrimed) : null,
      watched: watch.has(a) || (st.owner && watch.has(st.owner.toLowerCase())) || (st.operator && watch.has(st.operator.toLowerCase())),
    };
  }));
  store.set(CACHE_KEY, cache);
  return rows;
}

function recordHistory(net, rows) {
  const h = store.get(HISTORY_KEY, []);
  const counts = rows.reduce((m, r) => ((m[r.status] = (m[r.status] || 0) + 1), m), {});
  h.push({ t: Date.now(), block: Number(net.head.number), epoch: Number(net.epoch), joined: rows.length, active: counts.active || 0, banned: counts.banned || 0, stake: rows.reduce((a, r) => a + (r.vStake || 0) + (r.dStake || 0), 0), avgBlock: net.avgBlock, latency: Math.round(net.latency) });
  store.set(HISTORY_KEY, h.slice(-2000));
  return h;
}

function recordUptime(ok) {
  const u = store.get(UPTIME_KEY, { ok: 0, fail: 0, since: Date.now() });
  ok ? u.ok++ : u.fail++;
  store.set(UPTIME_KEY, u);
  return u;
}

function spark(values, w = 260, h = 48, color = 'var(--accent)') {
  if (values.length < 2) return '<div class="muted small">collecting…</div>';
  const min = Math.min(...values), max = Math.max(...values), r = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - ((v - min) / r) * (h - 6) - 3}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" class="spark" preserveAspectRatio="none"><polyline fill="none" stroke="${color}" stroke-width="2" points="${pts}"/></svg>`;
}

function renderNetwork(net, uptime) {
  const tps = net.span ? net.txs / net.span : 0;
  const epochDur = net.epoch === 0n ? net.epochZeroDur : net.minDur;
  $('#kpis').innerHTML = [
    ['Latest block', fmt(Number(net.head.number)), `<a href="${EXPLORER}/block/${net.head.number}" target="_blank" rel="noopener">explorer ↗</a>`],
    ['Avg block time', `${fmt(net.avgBlock, 2)} s`, 'last 20 blocks'],
    ['Throughput', `${fmt(tps, 3)} tx/s`, `${net.txs} tx in last 20 blocks`],
    ['RPC latency', `${fmt(net.latency)} ms`, 'latest-block round trip'],
    ['Current epoch', fmt(Number(net.epoch)), `min length ${fmt(Number(epochDur) / 3600, 1)} h`],
    ['Validator min stake', `${fmt(gen(net.minStake))} GEN`, `delegator min ${fmt(gen(net.dMinStake))} GEN`],
    ['RPC availability', `${fmt((uptime.ok / Math.max(1, uptime.ok + uptime.fail)) * 100, 1)} %`, `${uptime.ok + uptime.fail} checks from this browser`],
    ['Finalized epoch', fmt(Number(net.finalized)), net.epochData ? `${fmt(Number(net.epochData.vcount))} validators in epoch` : ''],
  ].map(([k, v, s]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join('');
  const bt = state.blocks.slice(1).map((b, i) => b.t - state.blocks[i].t);
  $('#blockChart').innerHTML = `<div class="k">Block time (s), last 20 blocks</div>${spark(bt)}<div class="k">Transactions per block</div>${spark(state.blocks.map((b) => b.tx), 260, 48, 'var(--accent2)')}`;
}

function renderHistory(h) {
  const last = h.slice(-200);
  $('#history').innerHTML = `
    <div><div class="k">Active validators over time</div>${spark(last.map((x) => x.active))}</div>
    <div><div class="k">Total stake (GEN) over time</div>${spark(last.map((x) => x.stake), 260, 48, 'var(--accent2)')}</div>
    <div><div class="k">RPC latency (ms) over time</div>${spark(last.map((x) => x.latency), 260, 48, 'var(--warn)')}</div>
    <div class="muted small">${h.length} snapshots saved in this browser since ${h[0] ? new Date(h[0].t).toLocaleString() : '—'}. <button id="csv">Download CSV</button></div>`;
  $('#csv').onclick = () => {
    const rows = [['time', 'block', 'epoch', 'joined', 'active', 'banned', 'total_stake_gen', 'avg_block_s', 'rpc_latency_ms'], ...h.map((x) => [new Date(x.t).toISOString(), x.block, x.epoch, x.joined, x.active, x.banned, x.stake.toFixed(2), x.avgBlock.toFixed(2), x.latency])];
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' })); a.download = 'clarke-network-history.csv'; a.click();
  };
}

const LABEL = { active: 'Active', pending: 'Pending activation', 'below-min': 'Below min stake', quarantined: 'Quarantined', banned: 'Banned', unknown: 'Loading…' };

function renderValidators() {
  const rows = state.validators;
  const counts = rows.reduce((m, r) => ((m[r.status] = (m[r.status] || 0) + 1), m), {});
  const total = rows.reduce((a, r) => a + (r.vStake || 0) + (r.dStake || 0), 0);
  $('#statusBar').innerHTML = ['all', 'active', 'pending', 'below-min', 'quarantined', 'banned'].map((s) =>
    `<button class="chip ${state.filter === s ? 'on' : ''}" data-f="${s}">${s === 'all' ? 'All' : LABEL[s]} <b>${s === 'all' ? rows.length : counts[s] || 0}</b></button>`).join('') +
    `<span class="muted small">Total stake ${fmt(total)} GEN</span>`;
  document.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => { state.filter = b.dataset.f; renderValidators(); }));
  let list = rows.filter((r) => state.filter === 'all' || r.status === state.filter);
  const q = state.search.toLowerCase();
  if (q) list = list.filter((r) => [r.address, r.owner, r.operator, r.moniker].some((x) => (x || '').toLowerCase().includes(q)));
  const key = { stake: (r) => -((r.vStake || 0) + (r.dStake || 0)), name: (r) => (r.moniker || '~' + r.address).toLowerCase(), status: (r) => r.status }[state.sort];
  list.sort((a, b) => (b.watched - a.watched) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  $('#rows').innerHTML = list.map((r, i) => `
    <tr class="${r.watched ? 'watched' : ''}">
      <td>${i + 1}</td>
      <td class="name">${r.logo ? `<img src="${esc(r.logo)}" alt="" loading="lazy">` : ''}${r.moniker ? esc(r.moniker) : '<span class="muted">unnamed</span>'}${r.watched ? ' <span class="tag">watching</span>' : ''}<div class="mono small"><a href="${EXPLORER}/address/${r.address}" target="_blank" rel="noopener">${short(r.address)}</a></div></td>
      <td><span class="st ${r.status}">${LABEL[r.status]}</span></td>
      <td class="num">${r.vStake === null ? '…' : fmt(r.vStake)}${r.stale ? '<div class="small muted">retrying</div>' : ''}</td>
      <td class="num">${r.dStake === null ? '…' : fmt(r.dStake)}${r.delegators ? `<div class="small muted">${r.delegators} delegator${r.delegators > 1 ? 's' : ''}</div>` : ''}</td>
      <td class="num">${r.pending ? fmt(r.pending) : '—'}</td>
      <td class="mono small">${short(r.operator)}</td>
      <td class="mono small">${short(r.owner)}</td>
    </tr>`).join('') || '<tr><td colspan="8" class="muted">No validators match.</td></tr>';
}

let busy = false;
async function refresh() {
  if (busy) return; busy = true;
  $('#updated').textContent = 'Refreshing…';
  try {
    const net = await loadNetwork();
    state.validators = await loadValidators();
    const uptime = recordUptime(true);
    renderNetwork(net, uptime);
    renderValidators();
    renderHistory(recordHistory(net, state.validators));
    $('#updated').textContent = `Updated ${new Date().toLocaleTimeString()} · auto-refresh every ${REFRESH_MS / 1000}s`;
    $('#err').hidden = true;
  } catch (e) {
    recordUptime(false);
    console.error(e); let d = ''; for (let c = e, i = 0; c && i < 6; c = c.cause, i++) d += ` | ${c.shortMessage || c.message || ''} ${c.details || ''}`;
    $('#err').hidden = false; $('#err').textContent = `RPC error${d}. Retrying on next refresh…`;
    $('#updated').textContent = `Last attempt ${new Date().toLocaleTimeString()}`;
  } finally { busy = false; }
}

$('#search').oninput = (e) => { state.search = e.target.value; renderValidators(); };
$('#sort').onchange = (e) => { state.sort = e.target.value; renderValidators(); };
$('#watchHint').textContent = watch.size ? `Watching ${watch.size} address(es) from the ?watch= link.` : 'Tip: add ?watch=0xYourValidator,0xYourOwner to the URL to pin and highlight your validators.';
$('#rpcInfo').textContent = RPC === DEFAULT_RPC ? 'Using the public Clarke RPC (rate-limited, so the first load takes ~20s).' : 'Using your own RPC URL.';
$('#rpcSave').onclick = () => { const v = $('#rpcInput').value.trim(); try { v ? localStorage.setItem(RPC_KEY, v) : localStorage.removeItem(RPC_KEY); } catch {} location.reload(); };
refresh();
setInterval(refresh, REFRESH_MS);
