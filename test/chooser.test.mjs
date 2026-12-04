// Unit tests for the delegator's validator chooser (src/chooser/core.mjs).
// Run: npm test     (node --test, no network needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeAbiParameters, encodeEventTopics, toEventSelector, pad, parseEther } from 'viem';
import { testnetBradbury, testnetClarke } from 'genlayer-js/chains';
import { abi as SDK } from 'genlayer-js';
import * as K from '../src/chooser/core.mjs';
import * as C from '../src/consensus/core.mjs';
import * as X from '../src/contracts/core.mjs';

const FX = JSON.parse(readFileSync(new URL('./fixtures/chooser-research.json', import.meta.url)));
const STK_ABI = testnetBradbury.stakingContract.abi;
const MAIN_ABI = testnetBradbury.consensusMainContract.abi;
const evAbi = (abi, name) => abi.find((x) => x.type === 'event' && x.name === name);
const addr = (s) => '0x' + s.toLowerCase().padStart(40, 'b2');
const G = (n) => parseEther(String(n));
let li = 0;
function rawLog(abi, address, name, args, block) {
  const item = evAbi(abi, name); assert.ok(item, `ABI has ${name}`);
  const indexed = Object.fromEntries(item.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
  const topics = encodeEventTopics({ abi: [item], eventName: name, args: indexed });
  const plain = item.inputs.filter((i) => !i.indexed);
  return { address, topics, data: plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x', blockNumber: C.hex(block), logIndex: C.hex(li++) };
}
const BR = K.DEPLOYMENTS.bradbury; const CL = K.DEPLOYMENTS.clarke;
const stk = (dep, name, args, block) => rawLog(STK_ABI, dep.staking, name, args, block);
const prime = (dep, v, epoch, vR, dR, block) => stk(dep, 'ValidatorPrime', { validator: v, epoch: BigInt(epoch), validatorRewards: G(vR), delegatorRewards: G(dR), feeRewards: 0n, feePenalties: 0n }, block);
const epochAdv = (dep, epoch, block) => stk(dep, 'EpochAdvance', { epoch: BigInt(epoch) }, block);
const STRIKE_SIG = 'SlashedFromIdleness(address,bytes32,uint256,uint256,uint8)';
function strikeLog(validator, epoch, type, block, address = C.ADDR.slashing) {
  const w = [pad(validator, { size: 32 }), pad('0x' + (0xdead00 + block).toString(16), { size: 32, dir: 'right' }), pad(C.hex(epoch), { size: 32 }), pad(C.hex(100), { size: 32 }), pad(C.hex(type), { size: 32 })];
  return { address, topics: [toEventSelector(STRIKE_SIG), w[0], w[1]], data: '0x' + w.slice(2).map((x) => x.slice(2)).join(''), blockNumber: C.hex(block), logIndex: C.hex(li++) };
}
function reveal(dep, validator, voteType, block) {
  return rawLog(MAIN_ABI, dep.main, 'VoteRevealed', { tx_id: pad('0x01', { size: 32 }), validator, voteType, isLastVote: false, result: 1 }, block);
}
const decodeAll = (logs) => logs.map(K.decodeStakingLog).filter(Boolean).sort(K.byChain);
const epochLogs = (dep) => Object.entries(FX.epoch_start_blocks).map(([e, b]) => epochAdv(dep, Number(e), b));

// ---- constants --------------------------------------------------------------------------------------
test('deployment addresses match genlayer-js 2.2.0 and the other pages', () => {
  assert.equal(CL.staking, testnetClarke.stakingContract.address.toLowerCase());
  assert.equal(CL.main, testnetClarke.consensusMainContract.address.toLowerCase());
  assert.equal(BR.staking, testnetBradbury.stakingContract.address.toLowerCase());
  assert.equal(BR.main, testnetBradbury.consensusMainContract.address.toLowerCase());
  assert.equal(CL.main, X.DEPLOYMENTS.clarke.main);
  assert.equal(BR.main, X.DEPLOYMENTS.bradbury.main);
  assert.equal(CL.staking, JSON.parse(readFileSync(new URL('../abis.json', import.meta.url))).staking.toLowerCase());
});

test('staking topics and field layouts are the SDK event signatures', () => {
  const names = { Prime: 'ValidatorPrime', Slash: 'ValidatorSlash', Ban: 'ValidatorBannedIdleness', Epoch: 'EpochAdvance', DJoin: 'DelegatorJoin', DExit: 'DelegatorExit', VJoin: 'ValidatorJoin', VDeposit: 'ValidatorDeposit', VExit: 'ValidatorExit', WeightParams: 'SetValidatorWeightParams' };
  for (const [topic, [code, types]] of Object.entries(K.STAKING_EVENTS)) {
    const ev = evAbi(STK_ABI, names[code]); assert.ok(ev, names[code]);
    assert.equal(toEventSelector(ev), topic, code);
    assert.equal(ev.inputs.length, types.length, `${code} field count`);
    ev.inputs.forEach((inp, k) => assert.equal(types[k] === 'uint' ? 'uint256' : types[k], inp.type, `${code} field ${k}`));
    assert.ok(ev.inputs.every((i) => !i.indexed), `${code}: SDK marks no field indexed`);
  }
  assert.equal(K.REVEAL_TOPIC, toEventSelector(evAbi(MAIN_ABI, 'VoteRevealed')));
  assert.equal(K.STRIKE_TOPIC, toEventSelector(STRIKE_SIG));
});

test('no commission or fee-rate setting exists in the SDK staking or validator-wallet ABI', () => {
  const all = [...SDK.STAKING_ABI, ...SDK.VALIDATOR_WALLET_ABI, ...testnetClarke.stakingContract.abi];
  const hits = all.filter((x) => /commission|feerate|fee_rate|setfee|validatorfee|delegatorfee/i.test(x.name || ''));
  assert.deepEqual(hits.map((x) => x.name), []);
  // The per-epoch split is reported instead, in ValidatorPrime.
  assert.deepEqual(evAbi(STK_ABI, 'ValidatorPrime').inputs.map((i) => i.name), ['validator', 'epoch', 'validatorRewards', 'delegatorRewards', 'feeRewards', 'feePenalties']);
});

// ---- decoding ---------------------------------------------------------------------------------------
test('decodes every staking event encoded from the SDK ABI', () => {
  const v = addr('aa1'); const d = addr('dd1'); const op = addr('0e1');
  const evs = decodeAll([
    prime(BR, v, 7, 31760, 12.5, 754200), stk(BR, 'ValidatorSlash', { validator: v, validatorSlashing: G(832.1), delegatorSlashing: G(1), epoch: 6n }, 754201),
    stk(BR, 'ValidatorBannedIdleness', { validator: v, txId: pad('0x99', { size: 32 }), bannedAt: 8n, bannedUntil: 10n }, 780743), epochAdv(BR, 9, 794664),
    stk(CL, 'DelegatorJoin', { validator: v, delegator: d, amount: G(42) }, 800000), stk(CL, 'DelegatorExit', { validator: v, delegator: d, amount: G(2) }, 800001),
    stk(CL, 'ValidatorJoin', { operator: op, validator: v, amount: G(42000) }, 800002), stk(CL, 'ValidatorDeposit', { validator: v, amount: G(58000) }, 800003),
    stk(CL, 'ValidatorExit', { validator: v, amount: G(500) }, 800004), stk(BR, 'SetValidatorWeightParams', { alpha: 6000n, beta: 5000n }, 700000),
  ]);
  const by = Object.fromEntries(evs.map((e) => [e.e, e]));
  assert.equal(by.Prime.v, v); assert.equal(by.Prime.epoch, 7); assert.equal(by.Prime.vR, G(31760)); assert.equal(by.Prime.dR, G(12.5)); assert.equal(by.Prime.dep, 'bradbury');
  assert.equal(by.Slash.vS, G(832.1)); assert.equal(by.Slash.epoch, 6);
  assert.deepEqual([by.Ban.v, by.Ban.from, by.Ban.until], [v, 8, 10]);
  assert.equal(by.Epoch.epoch, 9);
  assert.deepEqual([by.DJoin.v, by.DJoin.who, by.DJoin.amount, by.DJoin.dep], [v, d, G(42), 'clarke']);
  assert.equal(by.DExit.amount, G(2));
  assert.deepEqual([by.VJoin.v, by.VJoin.who], [v, op], 'ValidatorJoin(operator, validator, amount): validator is the second field');
  assert.equal(by.VDeposit.amount, G(58000)); assert.equal(by.VExit.amount, G(500));
  assert.equal(by.WeightParams.alphaRaw, 6000n);
  // The Ban decoding agrees with the consensus page's decoder.
  const ban = stk(BR, 'ValidatorBannedIdleness', { validator: v, txId: pad('0x99', { size: 32 }), bannedAt: 8n, bannedUntil: 10n }, 780743);
  const cb = C.decodeLog(ban); assert.deepEqual([cb.a, cb.d[0], cb.d[1]], [by.Ban.v, by.Ban.from, by.Ban.until]);
});

test('an indexed layout is decoded only when exactly one placement fits; otherwise reported, not guessed', () => {
  const v = addr('aa2'); const w = (x) => pad(x, { size: 32 }).slice(2);
  // ValidatorPrime with the validator indexed: only one placement gives an address-shaped validator field.
  const pr = prime(BR, v, 7, 31760, 0, 1); const pw = pr.data.slice(2).match(/.{64}/g);
  const one = { ...pr, topics: [pr.topics[0], '0x' + pw[0]], data: '0x' + pw.slice(1).join('') };
  const d = K.decodeStakingLog(one); assert.equal(d.e, 'Prime'); assert.equal(d.v, v); assert.equal(d.epoch, 7); assert.equal(d.vR, G(31760));
  // DelegatorJoin with one address indexed: either address could be the indexed one, so it is not guessed.
  const dj = { address: BR.staking, topics: [Object.keys(K.STAKING_EVENTS)[4], '0x' + w(v)], data: '0x' + w(addr('dd2')) + w(C.hex(G(50))), blockNumber: '0x1', logIndex: '0x0' };
  assert.equal(K.decodeStakingLog(dj).e, 'Undecoded');
  // ValidatorDeposit with the amount indexed and address in data, versus address indexed: both fit the types
  // only if the amount word also looks like an address. A small amount cannot, so it stays unique.
  const dep = { address: BR.staking, topics: ['0x1ed371ca1748e85e2d9554206ef61b0e69b21d41f30b4d4987d7b006fb4801cc', '0x' + w(C.hex(G(1)))], data: '0x' + w(v), blockNumber: '0x2', logIndex: '0x0' };
  assert.equal(K.decodeStakingLog(dep).v, v);
  // EpochAdvance with one indexed field and no data is unambiguous; Prime with a missing word is not decodable.
  const bad = { ...prime(BR, v, 7, 1, 0, 3) }; bad.data = bad.data.slice(0, -64);
  const u = K.decodeStakingLog(bad); assert.equal(u.e, 'Undecoded'); assert.match(u.why, /Prime: layout not recognised/);
  // Not one of the two staking contracts: ignored.
  assert.equal(K.decodeStakingLog({ ...prime(BR, v, 7, 1, 0, 3), address: '0xd8fba96c0dbb0257028dbc0107060b958e5c7113' }), null);
});

test('revealed votes decode like the consensus page, for both deployments', () => {
  const v = addr('cc3');
  const b = reveal(BR, v, 3, 790000); const c = reveal(CL, v, 1, 790001);
  const kb = K.decodeRevealLog(b); const cb = C.decodeLog(b);
  assert.equal(kb.v, cb.a); assert.equal(kb.vote, cb.d[0]); assert.equal(kb.dep, 'bradbury');
  assert.equal(K.decodeRevealLog(c).dep, 'clarke');
  assert.equal(K.decodeRevealLog({ ...b, address: addr('123') }), null);
});

test('strikes decode from any contract and keep their emitter', () => {
  const v = addr('84ad2d');
  const s = K.decodeStrikeLog(strikeLog(v, 8, 2, 780507));
  assert.deepEqual([s.e, s.v, s.epochField, s.type, s.src], ['Strike', v, 8, 2, C.ADDR.slashing]);
  const other = K.decodeStrikeLog(strikeLog(v, 8, 2, 780508, '0x9c30189600000000000000000000000000000001'));
  assert.equal(other.src, '0x9c30189600000000000000000000000000000001');
});

// ---- maths ------------------------------------------------------------------------------------------
test('selection weight follows the documented formula', () => {
  assert.equal(K.weightOf(100, 0), Math.sqrt(60));
  assert.ok(Math.abs(K.weightOf(400, 0) / K.weightOf(100, 0) - 2) < 1e-12, 'four times the stake, twice the weight');
  assert.ok(Math.abs(K.weightOf(0, 100) - Math.sqrt(40)) < 1e-12, 'delegated stake counts at 0.4');
  assert.equal(K.weightOf(-5, 0), 0);
  assert.equal(K.countToShare([0.4, 0.3, 0.2, 0.1], 0.5), 2);
  assert.equal(K.countToShare([0.2, 0.2, 0.2], 1 / 3), 2);
  assert.equal(K.toGen(G(453936.5)), 453936.5); assert.equal(K.fromGen(42), G(42));
});

test('epoch index: latest advance at or before a block', () => {
  const E = K.epochIndex(decodeAll(epochLogs(BR)));
  assert.equal(E.epochAt(705570), 0); assert.equal(E.epochAt(705571), 1); assert.equal(E.epochAt(780743), 8); assert.equal(E.epochAt(900000), 10);
  assert.equal(E.startOf(7), 754166); assert.equal(E.startOf(2), null);
});

// Labs 1 and Labs 4 histories, rebuilt as events (primes at each epoch start).
function labsEvents(v, fx, { withSlash = false } = {}) {
  const logs = [stk(BR, 'ValidatorJoin', { operator: addr('0e'), validator: v, amount: G(fx.deposits[0]) }, 700000), stk(BR, 'ValidatorDeposit', { validator: v, amount: G(fx.deposits[1]) }, 700001)];
  for (const [e, r] of Object.entries(fx.rewards)) logs.push(prime(BR, v, Number(e), r, 0, FX.epoch_start_blocks[e]));
  if (withSlash) logs.push(stk(BR, 'ValidatorSlash', { validator: v, validatorSlashing: G(fx.slash), delegatorSlashing: 0n, epoch: 2n }, FX.epoch_start_blocks[String(fx.slash_applied_epoch)]));
  return logs;
}

test('walk-back rebuilds the research stake history exactly (Labs 1 and Labs 4)', () => {
  const v1 = addr('1ab1'); const v4 = addr('1ab4');
  const evs = decodeAll([...labsEvents(v1, FX.labs1), ...labsEvents(v4, FX.labs4, { withSlash: true })]);
  // The research's stake today equals deposits + rewards (- slash); feed it back as the current view.
  const s1 = 100000 + Object.values(FX.labs1.rewards).reduce((a, b) => a + b, 0);
  const s4 = 100000 + Object.values(FX.labs4.rewards).reduce((a, b) => a + b, 0) - FX.labs4.slash;
  assert.ok(Math.abs(s1 - FX.labs1.stake_today) <= 1, 'Labs 1 reconciles with the published stake');
  assert.equal(s4, FX.labs4.stake_today, 'Labs 4 reconciles with the published stake');
  const w1 = K.walkBack({ addr: v1, vStake: G(s1), dStake: 0n }, evs);
  assert.equal(w1.negative, false);
  let running = 100000;
  for (const p of w1.primes) { assert.equal(K.toGen(p.baseV), running, `Labs 1 stake before the epoch-${p.epoch} prime`); running += FX.labs1.rewards[p.epoch]; }
  const w4 = K.walkBack({ addr: v4, vStake: G(s4), dStake: 0n }, evs);
  // Slash and prime share the epoch-4 block: the base is the stake before that whole block.
  assert.equal(K.toGen(w4.primes.find((p) => p.epoch === 4).baseV), 100000);
  assert.equal(K.toGen(w4.primes.find((p) => p.epoch === 5).baseV), 100000 - FX.labs4.slash);
  // A view smaller than the events allow is caught instead of producing a rate.
  assert.equal(K.walkBack({ addr: v1, vStake: G(1000), dStake: 0n }, evs).negative, true);
});

function bradburyTable(extra = {}) {
  const v1 = addr('1ab1'); const v4 = addr('1ab4'); const vx = addr('84ad2d'); const vd = addr('de1');
  const owner = addr('0aa');
  const logs = [...epochLogs(BR), ...labsEvents(v1, FX.labs1), ...labsEvents(v4, FX.labs4, { withSlash: true }),
    stk(BR, 'ValidatorBannedIdleness', { validator: v4, txId: pad('0x42', { size: 32 }), bannedAt: 2n, bannedUntil: 4n }, 706494),
    stk(BR, 'ValidatorBannedIdleness', { validator: vx, txId: pad('0x43', { size: 32 }), bannedAt: 8n, bannedUntil: 10n }, FX.v84ad2d.ban.block),
    // A validator with delegators: 100,000 self, 50,000 delegated before epoch 9, rewards split by the contract.
    stk(BR, 'ValidatorJoin', { operator: addr('0f'), validator: vd, amount: G(100000) }, 700010),
    stk(BR, 'DelegatorJoin', { validator: vd, delegator: addr('d01'), amount: G(50000) }, 760000),
    prime(BR, vd, 9, 9000, 3000, FX.epoch_start_blocks['9']), prime(BR, vd, 10, 9300, 3100, FX.epoch_start_blocks['10']),
    stk(BR, 'DelegatorJoin', { validator: vd, delegator: addr('d02'), amount: G(1000) }, 805000),
  ];
  const evs = decodeAll(logs);
  const strikes = [...FX.v84ad2d.strikes.map(([b, t]) => strikeLog(vx, b < 776528 ? 7 : 8, t, b)),
    strikeLog(vd, 8, 3, 794700), // field lags one epoch: recorded in epoch 9 (three-strikes rule)
    strikeLog(addr('f00'), 9, 1, 794800, '0x46c7eab000000000000000000000000000000001')].map(K.decodeStrikeLog);
  const reveals = [];
  const pushVotes = (v, n, t, b0) => { for (let k = 0; k < n; k++) reveals.push(K.decodeRevealLog(reveal(BR, v, k < t ? 3 : 1, b0 + k))); };
  pushVotes(v1, FX.timeouts['GenLayer Labs 10'][0], FX.timeouts['GenLayer Labs 10'][1], 780000);
  pushVotes(vx, FX.timeouts.StakingCabin[0], FX.timeouts.StakingCabin[1], 781000);
  pushVotes(v4, 100, 0, 782000);
  pushVotes(v1, 5, 5, 700100); // before the window: ignored
  const s1 = 100000 + Object.values(FX.labs1.rewards).reduce((a, b) => a + b, 0);
  const validators = [
    { addr: v1, vStake: G(s1), dStake: 0n, delegators: 0, moniker: 'GenLayer Labs 1', owner, selectable: true },
    { addr: v4, vStake: G(FX.labs4.stake_today), dStake: 0n, delegators: 0, moniker: 'GenLayer Labs 4', owner, selectable: true },
    { addr: vx, vStake: G(85470), dStake: 0n, delegators: 0, moniker: '', owner: addr('0bb'), selectable: false, bannedNow: true, bannedUntil: 10 },
    { addr: vd, vStake: G(100000 + 18300), dStake: G(50000 + 6100 + 1000), delegators: 2, moniker: 'Pool D', owner: addr('0cc'), selectable: true },
    { addr: addr('10w'), vStake: G(30000), dStake: 0n, delegators: 0, moniker: 'Small', owner: addr('0dd'), selectable: false },
  ];
  return { v1, v4, vx, vd, owner, t: K.buildTable(validators, { dep: 'bradbury', epoch: 10, minSelf: G(42000), stakingEvents: evs, strikes, reveals, windowEpochs: 5, revealFrom: 700000, ...extra }) };
}

test('table: statuses, shares, owners and concentration', () => {
  const { t, v1, v4, vx, vd } = bradburyTable(); const R = Object.fromEntries(t.rows.map((r) => [r.addr, r]));
  assert.equal(R[v1].status, 'Selectable'); assert.equal(R[vx].status, 'Banned'); assert.equal(R[addr('10w')].status, 'Below minimum self-stake');
  const ws = t.rows.reduce((a, r) => a + r.weightShare, 0); assert.ok(Math.abs(ws - 1) < 1e-12, 'weight shares sum to 1');
  assert.equal(R[vx].weightShare, 0, 'not selectable: no weight');
  const ss = t.rows.reduce((a, r) => a + r.stakeShare, 0); assert.ok(Math.abs(ss - 1) < 1e-12);
  assert.ok(Math.abs(R[v1].ownerShare - (R[v1].stakeShare + R[v4].stakeShare)) < 1e-12, 'same owner grouped');
  assert.equal(R[v1].ownerValidators, 2);
  assert.equal(t.network.topOwner.validators, 2); assert.ok(Math.abs(t.network.topOwner.share - R[v1].ownerShare) < 1e-12);
  assert.equal(t.network.selectable, 3);
  // Delegated stake counts at 0.4: Pool D's weight uses 0.6*self + 0.4*delegated.
  assert.ok(Math.abs(R[vd].weight - Math.sqrt(0.6 * 118300 + 0.4 * 57100)) < 1e-9);
});

test('table: strikes by recording epoch, bans and timeouts from events', () => {
  const { t, v1, v4, vx, vd } = bradburyTable(); const R = Object.fromEntries(t.rows.map((r) => [r.addr, r]));
  assert.deepEqual(R[vx].strikesByEpoch, { 7: [4], 8: [2, 4, 1] });
  assert.equal(R[vx].strikesAll, 4); assert.equal(R[vx].strikesWindow, 4, 'window starts at epoch 6');
  assert.deepEqual(Object.keys(R[vd].strikesByEpoch), ['9'], 'lagging epoch field counted in the epoch of its block');
  assert.equal(t.network.strikesInScan, 5, 'strike for a validator of another deployment is dropped');
  assert.equal(R[v4].bansAll, 1); assert.equal(R[v4].bans[0].from, 2);
  assert.equal(R[vx].votes, 247); assert.equal(R[vx].timeouts, 50); assert.ok(Math.abs(R[vx].timeoutRate - 50 / 247) < 1e-12);
  assert.equal(R[v1].votes, 519, 'votes before the window are not counted'); assert.equal(R[v4].timeoutRate, 0);
  assert.ok(Math.abs(t.network.timeoutRate - 60 / (247 + 519 + 100)) < 1e-12);
  assert.equal(t.network.windowStartBlock, FX.epoch_start_blocks['6']);
});

test('table: observed reward rates come from primes and the rebuilt stake', () => {
  const { t, v1, vd } = bradburyTable(); const R = Object.fromEntries(t.rows.map((r) => [r.addr, r]));
  // Labs 1, epochs 6-10: rewards over the stake just before each prime.
  let base = 100000 + 81690 + 81689 + 35364; let num = 0; let den = 0;
  for (const e of [6, 7, 8, 9, 10]) { num += FX.labs1.rewards[e]; den += base; base += FX.labs1.rewards[e]; }
  assert.ok(Math.abs(R[v1].poolRate - num / den) < 1e-12);
  assert.equal(R[v1].delegatorRate, null, 'no delegated stake: no delegator rate');
  assert.deepEqual(R[v1].rewardsByEpoch.map((x) => x.epoch), [6, 7, 8, 9, 10]);
  // Pool D: delegated 50,000 before epoch 9, 53,000 before epoch 10; the late 1,000 GEN join is undone first.
  assert.ok(Math.abs(R[vd].delegatorRate - (3000 + 3100) / (50000 + 53000)) < 1e-12);
  assert.ok(Math.abs(R[vd].poolRate - (12000 + 12400) / (150000 + 162000)) < 1e-12);
  assert.ok(Math.abs(R[vd].delegatorRewardShare - 6100 / 24400) < 1e-12);
  assert.ok(Math.abs(R[vd].delegatedStakeShare - 103000 / 312000) < 1e-12);
  // A shorter window changes only the epochs counted.
  const t3 = bradburyTable({ windowEpochs: 3 }).t; assert.deepEqual(t3.rows.find((r) => r.addr === v1).rewardsByEpoch.map((x) => x.epoch), [8, 9, 10]);
});

test('risk notes state facts in neutral words', () => {
  const { t, vx, v4, v1 } = bradburyTable(); const R = Object.fromEntries(t.rows.map((r) => [r.addr, r]));
  const txt = (a) => R[a].notes.map((n) => n.t);
  assert.ok(txt(vx).includes('Banned now, until epoch 10'));
  assert.ok(txt(vx).includes('Banned in epoch 8 (until epoch 10), block 780,743'));
  assert.ok(txt(vx).includes('3 idleness strikes in epoch 8'));
  assert.ok(txt(vx).includes('No on-chain moniker set'));
  assert.ok(txt(vx).some((s) => /^50 of 247 revealed votes were timeouts/.test(s)));
  assert.ok(txt(v4).includes('Slashed 1,008 GEN self-stake (event epoch 2)'));
  assert.ok(txt(v1).some((s) => /^Same owner address as 1 other validator/.test(s)));
  const all = t.rows.flatMap((r) => r.notes.map((n) => n.t)).join(' ');
  assert.doesNotMatch(all, /risk|unsafe|avoid|bad|poor|unreliable|warning|danger|recommend/i);
});

test('what-if: weight, shares and documented caveats', () => {
  const { t, vd, vx } = bradburyTable();
  const w = K.whatIf(t.rows, vd, 10000, { minDelegation: 42 });
  const r = t.rows.find((x) => x.addr === vd);
  assert.ok(Math.abs(w.after.weight - Math.sqrt(0.6 * r.self + 0.4 * (r.delegated + 10000))) < 1e-9);
  const others = t.rows.filter((x) => x.addr !== vd).reduce((a, x) => a + x.weight, 0);
  assert.ok(Math.abs(w.after.weightShare - w.after.weight / (others + w.after.weight)) < 1e-12);
  assert.ok(w.after.weightShare > w.before.weightShare && w.weightMultiplier < (r.stake + 10000) / r.stake, 'sub-linear');
  const total = t.rows.reduce((a, x) => a + x.stake, 0);
  assert.ok(Math.abs(w.after.stakeShare - (r.stake + 10000) / (total + 10000)) < 1e-12);
  assert.ok(w.notes.some((n) => /2 epochs after/.test(n)));
  assert.ok(K.whatIf(t.rows, vd, 10, { minDelegation: 42 }).notes[0].startsWith('Below the delegator minimum of 42 GEN'));
  const b = K.whatIf(t.rows, vx, 5000); assert.equal(b.after.weight, 0); assert.ok(b.notes[0].includes('not in the selectable set'));
  assert.equal(K.whatIf(t.rows, addr('999'), 1), null);
});

test('Clarke in epoch 0: empty consensus data is handled', () => {
  const v = addr('c1a'); const evs = decodeAll([stk(CL, 'ValidatorJoin', { operator: addr('0e'), validator: v, amount: G(42000) }, 790000)]);
  const t = K.buildTable([{ addr: v, vStake: G(42000), dStake: 0n, delegators: 0, moniker: 'X', owner: addr('01'), selectable: false }], { dep: 'clarke', epoch: 0, minSelf: G(42000), stakingEvents: evs, strikes: [], reveals: [], windowEpochs: 5 });
  const r = t.rows[0];
  assert.equal(r.status, 'Not selectable yet'); assert.equal(r.poolRate, null); assert.equal(r.timeoutRate, null); assert.equal(t.network.timeoutRate, null);
  assert.ok(!r.notes.some((n) => n.k === 'reward'), 'no "no reward" note before rewards can exist');
});

// ---- RPC helpers ------------------------------------------------------------------------------------
const fakeRes = (status, body) => ({ status, json: async () => body });
test('batcher: batches, per-item retry, rate-limit retry and fallback to single calls', async () => {
  const sent = []; let n = 0;
  const fetchImpl = async (_u, o) => { const body = JSON.parse(o.body); sent.push(body); n++;
    if (n === 1) return fakeRes(429, { error: { message: 'rate limited' } });
    return fakeRes(200, body.map((q, k) => (k === 1 ? { jsonrpc: '2.0', id: q.id, error: { code: -32017, message: 'rate limit' } } : { jsonrpc: '2.0', id: q.id, result: '0x' + q.params[0] }))); };
  const singles = [];
  const b = K.createBatcher({ fetchImpl, sleep: async () => {}, size: 3, single: async (m, p) => { singles.push(p); return 'single:' + p[0]; } });
  const out = await b.run(['a', 'b', 'c', 'd'].map((x) => ({ method: 'm', params: [x] })));
  assert.deepEqual(out.map((x) => x.result), ['0xa', 'single:b', '0xc', '0xd']);
  assert.equal(b.stats.retries, 1); assert.deepEqual(singles, [['b']]);
  // A node that answers a batch with a single object: fall back for good.
  const f2 = async () => fakeRes(200, { jsonrpc: '2.0', id: 1, error: { code: -32600, message: 'batch not supported' } });
  const b2 = K.createBatcher({ fetchImpl: f2, sleep: async () => {}, single: async (_m, p) => p[0] + '!' });
  assert.deepEqual((await b2.run([{ method: 'm', params: ['x'] }, { method: 'm', params: ['y'] }])).map((x) => x.result), ['x!', 'y!']);
  assert.equal(b2.stats.fallback, true);
});

test('scanRange shrinks on errors and grows on small answers', async () => {
  const ranges = []; let refused = 0;
  const rpc = { call: async (_m, [f]) => { const a = parseInt(f.fromBlock, 16); const b = parseInt(f.toBlock, 16); if (b - a + 1 > 3000 && refused < 2) { refused++; throw new Error('range too large'); } ranges.push([a, b]); return []; } };
  await K.scanRange(rpc, { from: 0, to: 20000, filter: { topics: [] }, size: 8000, onChunk: () => {} });
  assert.equal(ranges[0][0], 0); assert.equal(ranges[ranges.length - 1][1], 20000);
  for (let k = 1; k < ranges.length; k++) assert.equal(ranges[k][0], ranges[k - 1][1] + 1, 'contiguous');
  assert.equal(ranges[0][1] - ranges[0][0] + 1, 2000, 'halved twice');
});

test('cache packing keeps bigints', () => {
  const evs = decodeAll([prime(BR, addr('aa'), 3, 81690, 1, 714238)]);
  const back = K.unpackEvents(JSON.parse(JSON.stringify(K.packEvents(evs))));
  assert.deepEqual(back, evs);
  const merged = K.mergeById([...evs], back); assert.equal(merged.length, 1);
});
