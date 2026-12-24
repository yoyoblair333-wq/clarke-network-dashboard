// Live validator stats widget for foreignriches.com/validators (embedded in an iframe).
import { createPublicClient, http, formatEther, parseEther } from 'viem';
import ABIS from '../stake-abis.json';
const RPC = 'https://rpc.testnet-chain.genlayer.com';
const STAKING = ABIS.staking;
const VALS = [['ForeignRiches Capital | I', '0x0C1200dEDB4B2663a9ff082EFfC7183BA652d261'], ['ForeignRiches Capital | II', '0x74BA5d8A0dc03c48BC2dD102C716816D400ADF7F'], ['ForeignRiches Capital | III', '0x37be9b048d2eB5D45E396d1D559154D8711eA8Ed'], ['ForeignRiches Capital | IV', '0x919043425497b85BC5940d49b63917Ec053a1B3C']];
const chain = { id: 4221, name: 'GenLayer Clarke Testnet', nativeCurrency: { name: 'GEN', symbol: 'GEN', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 5, retryDelay: 900 }) });
const st = (fn, args = []) => pub.readContract({ address: STAKING, abi: ABIS.stakingAbi, functionName: fn, args });
const fmt = (w) => Number(formatEther(w ?? 0n)).toLocaleString(undefined, { maximumFractionDigits: 0 });
const $ = (s) => document.querySelector(s);
async function load() {
  try {
    const sel = new Set((await st('selectableValidators').catch(() => [])).map((a) => a.toLowerCase()));
    const rows = [];
    for (const [name, v] of VALS) {
      const [view, dc] = await Promise.all([st('validatorView', [v]).catch(() => null), st('validatorDelegatorCount', [v]).catch(() => 0n)]);
      const pend = view?.vDeposit ?? 0n, self = view?.vStake ?? 0n, del = view?.dStake ?? 0n;
      const status = sel.has(v.toLowerCase()) ? ['Active', 'ok'] : self >= parseEther('42000') ? ['Ready · activates at next epoch', 'ok'] : self + pend >= parseEther('42000') ? ['Activating · stake pending', 'wait'] : ['Awaiting self-stake top-up', 'wait'];
      rows.push(`<div class="v"><div class="h"><img src="foreignriches-capital-512.jpg" alt=""><div><b>${name}</b><a href="https://scan.testnet-chain.genlayer.com/address/${v}" target="_blank" rel="noopener">${v.slice(0, 6)}…${v.slice(-4)}</a></div><span class="s ${status[1]}">${status[0]}</span></div>
      <div class="g"><div><span>${self === 0n && pend > 0n ? 'Stake pending' : 'Self-stake'}</span><b>${fmt(self === 0n && pend > 0n ? pend : self)}</b><i>GEN</i></div><div><span>Delegated</span><b>${fmt(del)}</b><i>GEN</i></div><div><span>Delegators</span><b>${Number(dc)}</b><i>wallets</i></div></div></div>`);
    }
    $('#w').innerHTML = rows.join('');
    $('#t').textContent = 'Live from the GenLayer staking contract · ' + new Date().toLocaleTimeString();
  } catch (e) { $('#t').textContent = 'Live data is busy right now (public RPC limit). Refresh in a minute.'; }
}
load(); setInterval(load, 120000);
