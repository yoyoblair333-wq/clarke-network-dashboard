// ForeignRiches Capital — non-custodial delegation page for GenLayer Clarke validators.
// Every transaction is built here and signed by the visitor's own wallet (MetaMask etc.).
import { createPublicClient, createWalletClient, custom, http, formatEther, parseEther, getAddress, isAddress, BaseError, ContractFunctionRevertedError } from 'viem';
import ABIS from '../stake-abis.json';

const RPC = 'https://rpc.testnet-chain.genlayer.com';
const EXPLORER = 'https://scan.testnet-chain.genlayer.com';
const STAKING = ABIS.staking;
const DEFAULT_VALIDATORS = ['0x0C1200dEDB4B2663a9ff082EFfC7183BA652d261', '0x74BA5d8A0dc03c48BC2dD102C716816D400ADF7F', '0x37be9b048d2eB5D45E396d1D559154D8711eA8Ed', '0x919043425497b85BC5940d49b63917Ec053a1B3C'];
const BRAND = { name: 'ForeignRiches Capital', roman: ['I', 'II', 'III', 'IV', 'V'] };
const chain = { id: 4221, name: 'GenLayer Clarke Testnet', nativeCurrency: { name: 'GEN', symbol: 'GEN', decimals: 18 }, rpcUrls: { default: { http: [RPC] } }, blockExplorers: { default: { name: 'GenLayer Explorer', url: EXPLORER } } };
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 4, retryDelay: 800 }) });

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (wei, d = 2) => Number(formatEther(wei ?? 0n)).toLocaleString(undefined, { maximumFractionDigits: d });
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const q = new URLSearchParams(location.search);
const VALIDATORS = (q.get('v') ? q.get('v').split(',') : DEFAULT_VALIDATORS).map((a) => a.trim()).filter(isAddress).map((a) => getAddress(a));

let wallet = null; let account = null;
const state = { vals: [], minDelegation: parseEther('42') };

const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const st = (fn, args) => read(STAKING, ABIS.stakingAbi, fn, args);
const vw = (addr, fn, args) => read(addr, ABIS.walletAbi, fn, args);

function toast(msg, kind = 'info') { const t = $('#toast'); t.className = `toast ${kind}`; t.innerHTML = msg; t.hidden = false; if (kind !== 'error') setTimeout(() => (t.hidden = true), 9000); }
function why(e) {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r) return r.data?.errorName ? `${r.data.errorName}${r.data.args?.length ? ` (${r.data.args.join(', ')})` : ''}` : r.reason || r.shortMessage;
    return e.shortMessage;
  }
  return e?.message || String(e);
}

async function loadValidators() {
  const [selectable, minD] = await Promise.all([st('selectableValidators').catch(() => []), st('delegatorMinStake').catch(() => parseEther('42'))]);
  state.minDelegation = minD;
  const sel = new Set(selectable.map((a) => a.toLowerCase()));
  state.vals = [];
  for (let i = 0; i < VALIDATORS.length; i++) {
    const v = VALIDATORS[i];
    const [view, delegators, owner, identity] = await Promise.all([
      st('validatorView', [v]).catch(() => null), st('validatorDelegatorCount', [v]).catch(() => 0n),
      vw(v, 'owner').catch(() => null), vw(v, 'getIdentity').catch(() => null),
    ]);
    const self = view?.vStake ?? 0n; const del = view?.dStake ?? 0n;
    state.vals.push({
      address: v, owner, identity, self, del, delegators: Number(delegators),
      name: identity?.moniker || `${BRAND.name} | ${BRAND.roman[i] || i + 1}`,
      status: sel.has(v.toLowerCase()) ? 'Active' : self >= parseEther('42000') ? 'Pending activation (next epoch)' : self + (view?.vDeposit ?? 0n) >= parseEther('42000') ? 'Activating (stake pending)' : 'Awaiting self-stake top-up',
    });
  }
  renderValidators();
}

function renderValidators() {
  $('#vals').innerHTML = state.vals.map((v) => `
    <article class="card">
      <div class="row"><img src="foreignriches-capital-512.jpg" alt="" class="mini"><div><h3>${esc(v.name)}</h3>
      <a class="mono small" href="${EXPLORER}/address/${v.address}" target="_blank" rel="noopener">${short(v.address)}</a></div></div>
      <div class="stats">
        <div><span>Status</span><b>${esc(v.status)}</b></div>
        <div><span>Self stake</span><b>${fmt(v.self, 0)} GEN</b></div>
        <div><span>Delegated</span><b>${fmt(v.del, 0)} GEN</b></div>
        <div><span>Delegators</span><b>${v.delegators}</b></div>
      </div>
    </article>`).join('');
  $('#valSelect').innerHTML = state.vals.map((v) => `<option value="${v.address}">${esc(v.name)} (${short(v.address)})</option>`).join('');
  $('#minNote').textContent = `Minimum delegation: ${fmt(state.minDelegation, 0)} GEN.`;
}

async function ensureChain() {
  const hex = `0x${chain.id.toString(16)}`;
  try { await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] }); }
  catch (e) {
    if (e.code === 4902 || /unrecognized|not added/i.test(e.message || '')) {
      await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hex, chainName: chain.name, nativeCurrency: chain.nativeCurrency, rpcUrls: [RPC], blockExplorerUrls: [EXPLORER] }] });
    } else throw e;
  }
}

async function connect() {
  if (!window.ethereum) { toast('No browser wallet found. Install MetaMask, then reload this page.', 'error'); return; }
  try {
    const [a] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    await ensureChain();
    account = getAddress(a);
    wallet = createWalletClient({ account, chain, transport: custom(window.ethereum) });
    $('#connect').textContent = short(account); $('#connect').classList.add('on');
    const bal = await pub.getBalance({ address: account });
    $('#bal').textContent = `Wallet balance: ${fmt(bal)} GEN`;
    await loadPositions(); renderOwnerTools();
  } catch (e) { toast(`Could not connect: ${esc(why(e))}`, 'error'); }
}

async function send({ to, abi, functionName, args = [], value }) {
  if (!wallet) { await connect(); if (!wallet) return null; }
  await ensureChain();
  // Simulate first so a revert shows a readable reason instead of a failed transaction.
  const { request } = await pub.simulateContract({ account, address: to, abi, functionName, args, value });
  const hash = await wallet.writeContract(request);
  toast(`Submitted… <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">view transaction</a>`);
  const rcpt = await pub.waitForTransactionReceipt({ hash });
  if (rcpt.status !== 'success') throw new Error('Transaction reverted');
  toast(`Confirmed in block ${rcpt.blockNumber}. <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">view</a>`, 'ok');
  return rcpt;
}

async function delegate(ev) {
  ev.preventDefault();
  const v = $('#valSelect').value; const amt = $('#amount').value.trim();
  let value; try { value = parseEther(amt); } catch { toast('Enter an amount in GEN, e.g. 42', 'error'); return; }
  if (value < state.minDelegation) { toast(`Minimum delegation is ${fmt(state.minDelegation, 0)} GEN.`, 'error'); return; }
  $('#delegateBtn').disabled = true;
  try { await send({ to: STAKING, abi: ABIS.stakingAbi, functionName: 'delegatorJoin', args: [v], value }); await refreshAll(); }
  catch (e) { toast(`Delegation failed: ${esc(why(e))}`, 'error'); }
  finally { $('#delegateBtn').disabled = false; }
}

async function loadPositions() {
  if (!account) return;
  const rows = await Promise.all(state.vals.map(async (v) => {
    const [stake, shares, pendW, pendD] = await Promise.all([
      st('stakeOf', [account, v.address]).catch(() => 0n), st('sharesOf', [account, v.address]).catch(() => 0n),
      st('getPendingDelegatorWithdrawals', [account, v.address]).catch(() => 0n), st('getPendingDelegatorDeposits', [account, v.address]).catch(() => 0n),
    ]);
    return { v, stake, shares, pendW, pendD };
  }));
  const any = rows.some((r) => r.stake > 0n || r.shares > 0n || r.pendW > 0n || r.pendD > 0n);
  $('#positions').innerHTML = any ? rows.filter((r) => r.stake > 0n || r.shares > 0n || r.pendW > 0n || r.pendD > 0n).map((r) => `
    <div class="pos">
      <div><b>${esc(r.v.name)}</b><div class="small muted">Staked ${fmt(r.stake)} GEN · ${r.pendD > 0n ? `pending deposit ${fmt(r.pendD)} GEN · ` : ''}${r.pendW > 0n ? `pending withdrawal ${fmt(r.pendW)} GEN` : 'no pending withdrawal'}</div></div>
      <div class="btns">
        ${r.shares > 0n ? `<button data-exit="${r.v.address}" data-shares="${r.shares}">Withdraw all</button>` : ''}
        ${r.pendW > 0n ? `<button data-claim="${r.v.address}">Claim</button>` : ''}
      </div>
    </div>`).join('') : '<p class="muted">No delegations from this wallet yet.</p>';
  document.querySelectorAll('[data-exit]').forEach((b) => (b.onclick = async () => {
    if (!confirm('Withdraw your whole delegation from this validator? It goes through the unbonding period before you can claim it.')) return;
    try { await send({ to: STAKING, abi: ABIS.stakingAbi, functionName: 'delegatorExit', args: [b.dataset.exit, BigInt(b.dataset.shares)] }); await refreshAll(); }
    catch (e) { toast(`Withdraw failed: ${esc(why(e))}`, 'error'); }
  }));
  document.querySelectorAll('[data-claim]').forEach((b) => (b.onclick = async () => {
    try { await send({ to: STAKING, abi: ABIS.stakingAbi, functionName: 'delegatorClaim', args: [account, b.dataset.claim] }); await refreshAll(); }
    catch (e) { toast(`Claim failed: ${esc(why(e))}`, 'error'); }
  }));
}

// Owner tools: only shown when the connected wallet owns one of the validators.
function renderOwnerTools() {
  const mine = state.vals.filter((v) => account && v.owner && v.owner.toLowerCase() === account.toLowerCase());
  const box = $('#owner');
  if (!mine.length) { box.hidden = true; return; }
  box.hidden = false;
  const logo = new URL('foreignriches-capital-512.jpg', location.href).href;
  box.innerHTML = `<h2>Validator owner tools</h2><p class="muted small">You're connected with the owner wallet of ${mine.map((v) => esc(v.name)).join(', ')}. Publish its public profile on-chain (name, logo, links). This is one transaction, signed by you.</p>` +
    mine.map((v, i) => { const id = v.identity || {}; const idx = state.vals.indexOf(v); return `
    <form class="idform" data-v="${v.address}">
      <label>Name<input name="moniker" required maxlength="64" value="${esc(id.moniker || `${BRAND.name} | ${BRAND.roman[idx] || idx + 1}`)}"></label>
      <label>Logo URL<input name="logoUri" value="${esc(id.logoUri || logo)}"></label>
      <label>Website<input name="website" value="${esc(id.website || 'https://foreignriches.com')}"></label>
      <label>Description<input name="description" maxlength="280" value="${esc(id.description || 'Institutional-grade GenLayer validators: 24/7 monitoring and alerts, self-healing nodes, open-source tooling.')}"></label>
      <label>Email<input name="email" value="${esc(id.email || 'info@foreignriches.com')}"></label>
      <label>X / Twitter<input name="twitter" value="${esc(id.twitter || '')}" placeholder="handle (optional)"></label>
      <label>Telegram<input name="telegram" value="${esc(id.telegram || '')}" placeholder="handle (optional)"></label>
      <label>GitHub<input name="github" value="${esc(id.github || 'yoyoblair333-wq')}"></label>
      <button type="submit">Publish profile for ${esc(short(v.address))}</button>
    </form>`; }).join('');
  box.querySelectorAll('.idform').forEach((f) => (f.onsubmit = async (e) => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(f));
    try {
      await send({ to: f.dataset.v, abi: ABIS.walletAbi, functionName: 'setIdentity', args: [d.moniker, d.logoUri, d.website, d.description, d.email, d.twitter, d.telegram, d.github, '0x'] });
      await refreshAll();
    } catch (err) { toast(`Profile update failed: ${esc(why(err))}`, 'error'); }
  }));
}

async function refreshAll() { await loadValidators(); await loadPositions(); renderOwnerTools(); }

$('#connect').onclick = connect;
$('#delegateForm').onsubmit = delegate;
if (window.ethereum) window.ethereum.on?.('accountsChanged', () => location.reload());
loadValidators().catch((e) => toast(`Could not load validators: ${esc(why(e))}`, 'error'));
