// Synthetic chain 4221 for the weather tests: real log encodings (viem, from the genlayer-js ABI) on a clock
// with one block every 6 seconds, plus a fake JSON-RPC fetch that serves them. Used by test/weather.test.mjs
// and, through test/weather-preload.mjs, by the scripts/weather-report.mjs run in a child process.
import { encodeAbiParameters, encodeEventTopics, toEventSelector, pad, encodeFunctionResult, decodeFunctionData } from 'viem';
import { testnetBradbury, testnetClarke } from 'genlayer-js/chains';
import * as C from '../src/consensus/core.mjs';

export const MAIN_ABI = testnetBradbury.consensusMainContract.abi;
export const STK_ABI = testnetBradbury.stakingContract.abi;
export const ADDR = {
  bradbury: { main: testnetBradbury.consensusMainContract.address, staking: testnetBradbury.stakingContract.address, slashing: C.ADDR.slashing },
  clarke: { main: testnetClarke.consensusMainContract.address, staking: testnetClarke.stakingContract.address, slashing: '0x00000000000000000000000000000000000dead1' },
};
export const FLOOR = 695000; // SCAN_FLOOR
export const T0 = Date.parse('2026-11-23T00:00:00Z') / 1000; // timestamp of block FLOOR
export const BLOCK_SEC = 6;
export const blockOf = (ts) => FLOOR + Math.ceil((ts - T0) / BLOCK_SEC);
export const tsOf = (b) => T0 + (b - FLOOR) * BLOCK_SEC;
const day = (date) => Date.parse(`${date}T00:00:00Z`) / 1000;
export const addr = (tag, n) => '0x' + tag.repeat(9) + n.toString(16).padStart(4, '0');
export const VAL = { bradbury: Array.from({ length: 8 }, (_, k) => addr('b0b0', k + 1)), clarke: Array.from({ length: 6 }, (_, k) => addr('c1c1', k + 1)) };
const CONTRACT = addr('feed', 1);

/** Defaults for one deployment-day; scenarios override per date. */
export const CALM = { tx: 40, finality: 1800, noReveal: [0, 20], timeouts: 0, appeals: 1, appealsChanged: 0, strikes: 1, bans: 0, epochHour: 12 };

export function buildChain({ from = '2026-11-23', to = '2026-12-02', bradbury = () => CALM, clarke = () => ({ ...CALM, tx: 12, finality: 1200, noReveal: [], appeals: 0, strikes: 0, epochHour: 6 }), headTs = day('2026-12-03') + 25 * 60, timestamps = true } = {}) {
  const logs = []; let li = 0;
  const push = (address, topics, data, ts) => logs.push({ address, topics, data, blockNumber: C.hex(blockOf(ts)), logIndex: C.hex(li++), ...(timestamps ? { blockTimestamp: C.hex(tsOf(blockOf(ts))) } : {}) });
  const ev = (abi, address, name, args, ts) => {
    const item = abi.find((x) => x.type === 'event' && x.name === name);
    const indexed = Object.fromEntries(item.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
    const plain = item.inputs.filter((i) => !i.indexed);
    push(address, encodeEventTopics({ abi: [item], eventName: name, args: indexed }), plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x', ts);
  };
  const strike = (dep, validator, epoch, ts, k) => {
    const w = [pad(validator, { size: 32 }), txid(dep, 'strike', ts, k), pad(C.hex(epoch), { size: 32 }), pad(C.hex(100), { size: 32 }), pad(C.hex(4), { size: 32 })];
    push(ADDR[dep].slashing, [toEventSelector('SlashedFromIdleness(address,bytes32,uint256,uint256,uint8)'), w[0], w[1]], '0x' + w.slice(2).map((x) => x.slice(2)).join(''), ts);
  };
  let tn = 0;
  const txid = (dep, kind, ts, k) => pad(C.hex(((dep === 'clarke' ? 0xc0000000 : 0xb0000000) + (++tn)) >>> 0), { size: 32, dir: 'right' });
  for (const dep of ['bradbury', 'clarke']) {
    const M = ADDR[dep].main; const S = ADDR[dep].staking; const P = VAL[dep]; const cfgOf = dep === 'bradbury' ? bradbury : clarke;
    for (let t = day(from), dn = 0; t <= day(to); t += 86400, dn++) {
      const date = new Date(t * 1000).toISOString().slice(0, 10); const cfg = { ...CALM, ...cfgOf(date) };
      const epoch = dn + 1; // epoch `epoch` begins at epochHour on this date
      ev(STK_ABI, S, 'EpochAdvance', { epoch: BigInt(epoch) }, t + cfg.epochHour * 3600);
      const spacing = cfg.tx ? Math.floor((86400 - 1200) / cfg.tx / 6) * 6 : 0;
      for (let i = 0; i < cfg.tx; i++) {
        const ts = t + 600 + i * spacing; const id = txid(dep, 'tx', ts, i);
        const com = Array.from({ length: 5 }, (_, j) => P[(i + j) % P.length]);
        ev(MAIN_ABI, M, 'NewTransaction', { txId: id, recipient: CONTRACT, activator: com[0] }, ts);
        ev(MAIN_ABI, M, 'TransactionActivated', { txId: id, leader: com[0] }, ts + 6);
        ev(MAIN_ABI, M, 'TransactionReceiptProposed', { txId: id, validators: com }, ts + 12);
        com.forEach((v, j) => ev(MAIN_ABI, M, 'VoteCommitted', { txId: id, validator: v, isLastVote: j === 4 }, ts + 18));
        const skip = cfg.noReveal.includes(i) ? 1 : -1; const tmo = i < cfg.timeouts ? 2 : -1;
        com.forEach((v, j) => { if (j === skip) return; ev(MAIN_ABI, M, 'VoteRevealed', { txId: id, validator: v, voteType: j === tmo ? 3 : 1, isLastVote: j === 4, result: 1 }, ts + 24); });
        ev(MAIN_ABI, M, 'TransactionAccepted', { txId: id }, ts + 30);
        if (i < cfg.appeals) {
          const panel = Array.from({ length: 5 }, (_, j) => P[(i + j + 3) % P.length]); const changed = i < cfg.appealsChanged;
          ev(MAIN_ABI, M, 'AppealStarted', { txId: id, appellant: CONTRACT, bond: 10n ** 18n, validators: panel }, ts + 36);
          panel.forEach((v, j) => ev(MAIN_ABI, M, 'VoteRevealed', { txId: id, validator: v, voteType: changed ? 4 : 1, isLastVote: j === 4, result: changed ? 2 : 1 }, ts + 42));
        }
        ev(MAIN_ABI, M, 'TransactionFinalized', { txId: id }, ts + cfg.finality);
      }
      for (let k = 0; k < cfg.strikes; k++) strike(dep, P[(dn + k) % P.length], epoch, t + 13 * 3600 + k * 60, k);
      for (let k = 0; k < cfg.bans; k++) ev(STK_ABI, S, 'ValidatorBannedIdleness', { validator: P[(dn + k + 2) % P.length], txId: txid(dep, 'ban', t, k), bannedAt: BigInt(epoch), bannedUntil: BigInt(epoch + 3) }, t + 14 * 3600 + k * 60);
    }
  }
  logs.sort((x, y) => parseInt(x.blockNumber, 16) - parseInt(y.blockNumber, 16) || parseInt(x.logIndex, 16) - parseInt(y.logIndex, 16));
  return { logs, head: blockOf(headTs), headTs: tsOf(blockOf(headTs)) };
}

const STAKING_ABI = C.STAKING_ABI;
/** A fetch() that answers JSON-RPC for the synthetic chain, and records requests. */
export function fakeRpcFetch(chain, { views = {}, fail = null } = {}) {
  const calls = [];
  const lower = (a) => (Array.isArray(a) ? a.map((x) => x.toLowerCase()) : a ? [a.toLowerCase()] : null);
  const answer = (method, params) => {
    if (method === 'eth_blockNumber') return C.hex(chain.head);
    if (method === 'eth_getBlockByNumber') { const n = parseInt(params[0], 16); if (n > chain.head) return null; return { number: params[0], timestamp: C.hex(tsOf(n)) }; }
    if (method === 'eth_getLogs') {
      const f = params[0]; const lo = parseInt(f.fromBlock, 16); const hi = parseInt(f.toBlock, 16); const ads = lower(f.address); const t0 = f.topics?.[0] || null;
      return chain.logs.filter((l) => { const b = parseInt(l.blockNumber, 16); return b >= lo && b <= hi && (!ads || ads.includes(l.address.toLowerCase())) && (!t0 || t0.includes(l.topics[0])); });
    }
    if (method === 'eth_call') {
      const { to, data } = params[0]; const dep = Object.keys(ADDR).find((k) => ADDR[k].staking.toLowerCase() === to.toLowerCase());
      const { functionName } = decodeFunctionData({ abi: STAKING_ABI, data }); const v = views[dep] || {};
      const result = functionName === 'epoch' ? BigInt(v.epoch ?? 10) : functionName === 'selectableValidators' ? (v.selectable ?? VAL[dep])
        : functionName === 'getAllBannedValidators' ? (v.banned ?? []).map((a) => ({ validator: a, untilEpochBanned: 12n, permanentlyBanned: false })) : (v.quarantined ?? []);
      return encodeFunctionResult({ abi: STAKING_ABI, functionName, result });
    }
    throw new Error(`unexpected ${method}`);
  };
  const f = async (url, init) => {
    const body = JSON.parse(init.body); calls.push({ url, body, headers: init.headers });
    if (fail && fail(body)) return { status: 503, json: async () => ({ error: { code: -32000, message: 'unavailable' } }) };
    return { status: 200, json: async () => ({ jsonrpc: '2.0', id: body.id, result: answer(body.method, body.params) }) };
  };
  f.calls = calls;
  return f;
}
