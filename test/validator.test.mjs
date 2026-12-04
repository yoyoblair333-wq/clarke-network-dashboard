// Unit tests for the validator profile pages (src/validator/core.mjs).
// Run: npm test     (node --test, no network needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeAbiParameters, encodeEventTopics, toEventSelector, pad, parseEther } from 'viem';
import { testnetBradbury, testnetClarke } from 'genlayer-js/chains';
import * as P from '../src/validator/core.mjs';
import * as C from '../src/consensus/core.mjs';
import * as K from '../src/chooser/core.mjs';

const FX = JSON.parse(readFileSync(new URL('./fixtures/validator-scenario.json', import.meta.url)));
const STK_ABI = testnetBradbury.stakingContract.abi;
const MAIN_ABI = testnetBradbury.consensusMainContract.abi;
const evAbi = (abi, name) => abi.find((x) => x.type === 'event' && x.name === name);
const G = (n) => parseEther(String(n));
const BR = P.DEPLOYMENTS.bradbury; const CL = P.DEPLOYMENTS.clarke;
const V = FX.validator; const O = FX.others; const D = FX.delegators;
let li = 0;
function rawLog(abi, address, name, args, block) {
  const item = evAbi(abi, name); assert.ok(item, `ABI has ${name}`);
  const indexed = Object.fromEntries(item.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
  const topics = encodeEventTopics({ abi: [item], eventName: name, args: indexed });
  const plain = item.inputs.filter((i) => !i.indexed);
  return { address, topics, data: plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x', blockNumber: C.hex(block), logIndex: C.hex(li++), transactionHash: pad(C.hex(block), { size: 32 }) };
}
const txId = (n) => pad(C.hex(0x7000 + n), { size: 32 });

// ---- scenario logs -----------------------------------------------------------------------------------
function stakingLogs(dep = BR) {
  const out = Object.entries(FX.epochs).map(([e, b]) => rawLog(STK_ABI, dep.staking, 'EpochAdvance', { epoch: BigInt(e) }, b));
  for (const [name, b, a] of FX.staking) {
    const args = { validator: V };
    for (const [k, v] of Object.entries(a)) args[k] = ['epoch', 'bannedAt', 'bannedUntil', 'quarantinedAt'].includes(k) ? BigInt(v) : k === 'delegator' ? D[v] : G(v);
    if (name === 'ValidatorJoin') args.operator = FX.operator;
    if (name === 'ValidatorBannedIdleness') args.txId = txId(99);
    out.push(rawLog(STK_ABI, dep.staking, name, args, b));
  }
  return out;
}
const STRIKE_SIG = 'SlashedFromIdleness(address,bytes32,uint256,uint256,uint8)';
function strikeLogs() {
  return FX.strikes.map(([b, epoch, type, who]) => {
    const v = who === 'validator' ? V : O[0];
    const w = [pad(v, { size: 32 }), pad('0x' + (0xdead00 + b).toString(16), { size: 32, dir: 'right' }), pad(C.hex(epoch), { size: 32 }), pad(C.hex(100), { size: 32 }), pad(C.hex(type), { size: 32 })];
    return { address: C.ADDR.slashing, topics: [toEventSelector(STRIKE_SIG), w[0], w[1]], data: '0x' + w.slice(2).map((x) => x.slice(2)).join(''), blockNumber: C.hex(b), logIndex: C.hex(li++) };
  });
}
const ZERO = '0x0000000000000000000000000000000000000000';
function ownershipLogs() {
  const item = evAbi(MAIN_ABI, 'OwnershipTransferred');
  return FX.ownership.map(([b, prev, next]) => rawLog([item], V, 'OwnershipTransferred', { previousOwner: prev == null ? ZERO : FX.owners[prev], newOwner: FX.owners[next] }, b));
}
const M = (name, args, b, dep = BR) => rawLog(MAIN_ABI, dep.main, name, args, b);
const reveal = (n, who, vt, last, res, b) => M('VoteRevealed', { tx_id: txId(n), txId: txId(n), validator: who, voteType: vt, isLastVote: last, result: res }, b);
const commit = (n, who, b) => M('VoteCommitted', { txId: txId(n), validator: who, isLastVote: false }, b);
function consensusLogs() {
  const L = [];
  // tx1, epoch 1: V leads, all agree
  L.push(M('NewTransaction', { txId: txId(1), recipient: FX.contracts[0], activator: O[3] }, 701290), M('TransactionActivated', { txId: txId(1), leader: V }, 701300),
    M('TransactionReceiptProposed', { txId: txId(1), validators: [V, O[0], O[1]] }, 701301), commit(1, V, 701302), commit(1, O[0], 701302),
    reveal(1, V, 1, false, 0, 701303), reveal(1, O[0], 1, false, 0, 701303), reveal(1, O[1], 4, true, 1, 701304), M('TransactionAccepted', { txId: txId(1) }, 701305), M('TransactionFinalized', { txId: txId(1) }, 701900));
  // tx2, epoch 2: V disagrees, the round is accepted, an appeal flips it to majority disagree while V times out
  L.push(M('NewTransaction', { txId: txId(2), recipient: FX.contracts[1], activator: O[3] }, 702090), M('TransactionActivated', { txId: txId(2), leader: O[0] }, 702100),
    M('TransactionReceiptProposed', { txId: txId(2), validators: [O[0], V, O[1]] }, 702101), commit(2, V, 702102),
    reveal(2, V, 4, false, 0, 702103), reveal(2, O[0], 1, false, 0, 702103), reveal(2, O[1], 1, true, 1, 702104), M('TransactionAccepted', { txId: txId(2) }, 702105),
    M('AppealStarted', { txId: txId(2), appellant: O[3], bond: 1n, validators: [V, O[2], O[3]] }, 702150), reveal(2, V, 3, false, 0, 702152), reveal(2, O[2], 4, false, 0, 702152), reveal(2, O[3], 4, true, 2, 702153));
  // tx3, epoch 2: V activated as leader, times out, another leader takes over; V is not seated
  L.push(M('NewTransaction', { txId: txId(3), recipient: FX.contracts[0], activator: O[3] }, 702190), M('TransactionActivated', { txId: txId(3), leader: V }, 702200), M('TransactionLeaderTimeout', { txId: txId(3) }, 702210),
    M('TransactionActivated', { txId: txId(3), leader: O[1] }, 702211), M('TransactionReceiptProposed', { txId: txId(3), validators: [O[1], O[2], O[3]] }, 702212), reveal(3, O[2], 1, true, 1, 702213));
  // tx4, epoch 3: V seated, replaced before voting
  L.push(M('NewTransaction', { txId: txId(4), recipient: FX.contracts[1], activator: O[3] }, 703015), M('TransactionActivated', { txId: txId(4), leader: O[0] }, 703019),
    M('TransactionReceiptProposed', { txId: txId(4), validators: [V, O[0], O[1]] }, 703020), M('ValidatorReplaced', { txId: txId(4), oldValidator: V, newValidator: O[2], validatorIndex: 0n }, 703021), reveal(4, O[1], 1, true, 1, 703022));
  // tx5, epoch 3: only V's own reveal is loaded (no context yet)
  L.push(reveal(5, V, 2, true, 1, 703600));
  return L;
}
// The two address-filtered scans, emulated on the raw logs: topic2 or topic3 equals the validator.
function ownOf(logs, addr) {
  const fs = P.ownFilters(BR, addr);
  return logs.filter((l) => fs.some((f) => f.address === l.address && f.topics[0].includes(l.topics[0]) && (f.topics[2] ? l.topics[2] === f.topics[2] : true) && (f.topics[3] ? l.topics[3] === f.topics[3] : true)));
}
const contextOf = (logs, ids) => logs.filter((l) => ids.includes(l.topics[1]));

function scenario({ withContextFor = [1, 2, 3, 4] } = {}) {
  const cons = consensusLogs();
  const own = ownOf(cons, V).map(P.decodeMainLog);
  const txInfo = new Map();
  for (const n of withContextFor) { const evs = contextOf(cons, [txId(n)]).map(P.decodeMainLog); txInfo.set(txId(n), P.summarizeTx(evs, V)); }
  return {
    addr: V, dep: 'bradbury', stakingEvents: stakingLogs().map(P.decodeProfileStakingLog).filter(Boolean), strikes: strikeLogs().map(K.decodeStrikeLog), own, txInfo,
    ownerEvents: ownershipLogs().map(P.decodeOwnershipLog),
    view: { vStake: G(FX.expected.self), dStake: G(FX.expected.delegated), delegators: 2, identity: { moniker: 'Test Node', website: 'https://example.org' }, owner: FX.owners[1], operator: FX.operator, selectable: true, bannedNow: false, quarantined: false, epoch: 3 },
  };
}

// ---- constants -------------------------------------------------------------------------------------------
test('extra staking topics and layouts are the genlayer-js 2.2.0 STAKING_ABI signatures', () => {
  const names = { Quarantined: 'ValidatorQuarantined', QuarantineRemoved: 'ValidatorQuarantineRemoved', BanRemoved: 'ValidatorBanRemoved', AllBansRemoved: 'AllValidatorBansRemoved', VClaim: 'ValidatorClaim' };
  for (const [topic, [code, types]] of Object.entries(P.EXTRA_STAKING_EVENTS)) {
    const ev = evAbi(STK_ABI, names[code]); assert.ok(ev, names[code]);
    assert.equal(toEventSelector(ev), topic, code);
    assert.deepEqual(ev.inputs.map((i) => i.type), types.map((t) => (t === 'uint' ? 'uint256' : t)), code);
    assert.ok(ev.inputs.every((i) => !i.indexed));
  }
  assert.equal(new Set(P.PROFILE_STAKING_TOPICS).size, P.PROFILE_STAKING_TOPICS.length);
});
test('OwnershipTransferred topic is the SDK event; Clarke and Bradbury share the ConsensusMain events', () => {
  assert.equal(toEventSelector(evAbi(MAIN_ABI, 'OwnershipTransferred')), P.OWNERSHIP_TOPIC);
  const sig = (abi) => abi.filter((x) => x.type === 'event').map((e) => toEventSelector(e)).sort();
  const cl = new Set(sig(testnetClarke.consensusMainContract.abi));
  for (const t of P.CONTEXT_TOPICS) assert.ok(cl.has(t), `Clarke ABI has ${t}`);
  assert.equal(P.DEPLOYMENTS.clarke.main, testnetClarke.consensusMainContract.address.toLowerCase());
});
test('own-event filters put the validator where the SDK marks it indexed', () => {
  const pos = { Committed: ['VoteCommitted', 'validator'], Revealed: ['VoteRevealed', 'validator'], Activated: ['TransactionActivated', 'leader'], ValRepl: ['ValidatorReplaced', 'oldValidator'], LeaderRot: ['TransactionLeaderRotated', 'newLeader'], LeaderRepl: ['TransactionLeaderReplaced', 'oldLeader'], LeaderIdle: ['LeaderIdlenessProcessed', 'oldLeader'] };
  for (const [code, [name, field]] of Object.entries(pos)) {
    const ev = evAbi(MAIN_ABI, name); const idx = ev.inputs.filter((i) => i.indexed).map((i) => i.name);
    assert.equal(idx.indexOf(field), 1, `${name}.${field} is topic2`);
    assert.equal(P.T[code], toEventSelector(ev));
  }
  for (const [name, field] of [['ValidatorReplaced', 'newValidator'], ['TransactionLeaderReplaced', 'newLeader'], ['LeaderIdlenessProcessed', 'newLeader']]) assert.equal(evAbi(MAIN_ABI, name).inputs.filter((i) => i.indexed).map((i) => i.name).indexOf(field), 2, `${name}.${field} is topic3`);
  const [f1, f2] = P.ownFilters(BR, V);
  assert.equal(f1.topics[2], P.addrTopic(V)); assert.equal(f2.topics[3], P.addrTopic(V)); assert.equal(f1.address, BR.main);
});

// ---- decoding --------------------------------------------------------------------------------------------
test('staking, ownership and Clarke consensus logs decode', () => {
  const evs = stakingLogs().map(P.decodeProfileStakingLog);
  assert.ok(evs.every(Boolean)); assert.equal(evs.filter((e) => e.e === 'Undecoded').length, 0);
  assert.deepEqual(evs.find((e) => e.e === 'Quarantined'), { dep: 'bradbury', b: 703150, i: evs.find((e) => e.e === 'Quarantined').i, e: 'Quarantined', v: V, at: 3 });
  assert.equal(evs.find((e) => e.e === 'VClaim').amount, G(500));
  const all = P.decodeProfileStakingLog(rawLog(STK_ABI, BR.staking, 'AllValidatorBansRemoved', {}, 703700)); assert.equal(all.e, 'AllBansRemoved');
  assert.equal(P.decodeProfileStakingLog(rawLog(STK_ABI, '0x' + '9'.repeat(40), 'ValidatorBanRemoved', { validator: V }, 1)), null, 'unknown contract');
  const own = ownershipLogs().map(P.decodeOwnershipLog);
  assert.deepEqual(own.map((x) => [x.prev, x.next]), [[ZERO, FX.owners[0]], [FX.owners[0], FX.owners[1]]]);
  const cl = P.decodeMainLog(rawLog(MAIN_ABI, CL.main, 'VoteRevealed', { txId: txId(1), validator: V, voteType: 4, isLastVote: true, result: 2 }, 5));
  assert.equal(cl.dep, 'clarke'); assert.equal(cl.e, 'Revealed'); assert.equal(cl.a, V); assert.deepEqual(cl.d, [4, 1, 2]);
  assert.equal(P.decodeMainLog(rawLog(MAIN_ABI, '0x' + '9'.repeat(40), 'VoteRevealed', { txId: txId(1), validator: V, voteType: 4, isLastVote: true, result: 2 }, 5)), null);
});

test('summarizeTx rebuilds rounds, outcome and leader timeouts from one transaction', () => {
  const cons = consensusLogs();
  const s2 = P.summarizeTx(contextOf(cons, [txId(2)]).map(P.decodeMainLog), V);
  assert.equal(s2.c, FX.contracts[1]); assert.equal(s2.ap, 1); assert.equal(s2.f, 2); assert.equal(s2.acc, true);
  assert.deepEqual(s2.r.map((r) => [r.k, r.s, r.vt, r.res]), [[0, true, 4, 1], [1, true, 3, 2]]);
  const s3 = P.summarizeTx(contextOf(cons, [txId(3)]).map(P.decodeMainLog), V);
  assert.equal(s3.lt, 1); assert.equal(s3.r.length, 0, 'not seated after its leader slot timed out');
  const s4 = P.summarizeTx(contextOf(cons, [txId(4)]).map(P.decodeMainLog), V);
  assert.deepEqual(s4.r.map((r) => [r.s, r.x, r.vt]), [[true, true, null]]);
  // a reveal with no proposal in range still becomes a round
  const lone = P.summarizeTx([P.decodeMainLog(reveal(9, V, 1, true, 1, 10))], V);
  assert.deepEqual(lone.r.map((r) => [r.k, r.vt, r.res]), [[null, 1, 1]]);
  assert.equal(P.matches(1, 1), true); assert.equal(P.matches(2, 1), true); assert.equal(P.matches(4, 1), false); assert.equal(P.matches(3, 3), true); assert.equal(P.matches(1, 5), null); assert.equal(P.matches(9, 1), null);
});

// ---- the profile -------------------------------------------------------------------------------------------
test('buildProfile matches the hand-worked scenario', () => {
  const pr = P.buildProfile(scenario()); const x = FX.expected; const t = pr.totals;
  assert.equal(pr.status, 'Selectable'); assert.equal(pr.epochNow, 3); assert.equal(pr.joinEpoch, 0);
  assert.ok(Math.abs(pr.recon.rebuiltSelf - x.self) < 1e-6); assert.ok(Math.abs(pr.recon.rebuiltDelegated - x.delegated) < 1e-6);
  assert.ok(Math.abs(pr.recon.diffSelf) < 1e-6 && Math.abs(pr.recon.diffDelegated) < 1e-6);
  for (const k of ['votes', 'agree', 'disagree', 'timeout', 'leaderSlots', 'leaderTimeouts', 'rounds', 'replaced', 'primedEpochs', 'strikes', 'bans', 'slashes', 'quarantined', 'delegatorsEver']) assert.equal(t[k], x[k], k);
  assert.ok(Math.abs(t.rewardsValidator - x.rewardsValidator) < 1e-6); assert.ok(Math.abs(t.rewardsDelegator - x.rewardsDelegator) < 1e-6);
  assert.deepEqual([pr.agreement.round.n, pr.agreement.round.agree], [x.agreementRound.n, x.agreementRound.agree]);
  assert.deepEqual([pr.agreement.final.n, pr.agreement.final.agree], [x.agreementFinal.n, x.agreementFinal.agree]);
  const e2 = pr.epochs.find((r) => r.epoch === 2);
  for (const [k, v] of Object.entries(x.epoch2)) assert.ok(Math.abs(e2[k] - v) < 1e-6, `epoch 2 ${k}`);
  assert.equal(pr.epochs[0].epoch, 3, 'newest epoch first');
  assert.equal(pr.owner.changes, x.ownerChanges); assert.equal(pr.owner.consistent, true);
  assert.equal(pr.operator.atJoin, FX.operator); assert.equal(pr.operator.changedSinceJoin, false);
  assert.equal(pr.bans[0].from, 3); assert.equal(pr.bans[0].until, 5); assert.equal(pr.banLifts.length, 1);
  assert.deepEqual(pr.quarantine.map((q) => q.e), ['in', 'out']);
  assert.equal(pr.strikes[0].epoch, 3); assert.equal(pr.strikes[0].typeName, C.STRIKE_TYPE[2]);
  assert.equal(pr.coverage.transactions, 5); assert.equal(pr.coverage.withContext, 4);
  const r5 = pr.rounds.find((r) => r.tx === txId(5)); assert.equal(r5.ctx, false); assert.equal(r5.agreeRound, true); assert.equal(r5.agreeFinal, null);
  const r1 = pr.rounds.find((r) => r.tx === txId(1)); assert.equal(r1.contract, FX.contracts[0]); assert.equal(r1.led, true);
  // stake chart points end at the rebuilt stake, epoch end values carry forward
  const last = pr.stake[pr.stake.length - 1]; assert.ok(Math.abs(last.V - x.self) < 1e-6);
  assert.ok(pr.epochs.every((r) => r.endSelf != null));
});

test('without context the profile still counts votes and leader slots, and marks outcomes unknown', () => {
  const pr = P.buildProfile(scenario({ withContextFor: [] }));
  assert.equal(pr.totals.votes, 4); assert.equal(pr.totals.leaderSlots, 2); assert.equal(pr.totals.leaderTimeouts, 0);
  assert.equal(pr.coverage.withContext, 0); assert.equal(pr.agreement.final.n, 0);
  assert.ok(pr.rounds.every((r) => !r.ctx));
});

test('a changed operator and an owner that disagrees with the last event are reported', () => {
  const s = scenario(); s.view = { ...s.view, operator: O[3], owner: O[2] };
  const pr = P.buildProfile(s);
  assert.equal(pr.operator.changedSinceJoin, true); assert.equal(pr.owner.consistent, false);
  const noView = P.buildProfile({ ...scenario(), view: null });
  assert.equal(noView.status, 'Unknown'); assert.equal(noView.recon, null);
});

test('summary text, paging, search and context batches', () => {
  const pr = P.buildProfile(scenario());
  const txt = P.summaryText(pr, { url: 'https://x/validator.html?addr=a&net=bradbury', at: '2026-12-03', depName: 'Bradbury' });
  assert.match(txt, /Test Node/); assert.match(txt, /Votes revealed: 4/); assert.match(txt, /Agreement with the final outcome: 66\.7% of 3/); assert.match(txt, /4 of 5 transactions/);
  assert.ok(!/<|>/.test(txt), 'plain text');
  const pg = P.page(pr.rounds, 2, 2); assert.equal(pg.pages, 3); assert.equal(pg.items.length, 2); assert.equal(P.page([], 5).page, 1);
  const rows = [{ addr: V, moniker: 'Alpha Node', owner: FX.owners[1] }, { addr: O[0], moniker: 'Beta' }];
  assert.equal(P.searchValidators(rows, 'alpha').length, 1); assert.equal(P.searchValidators(rows, FX.owners[1].slice(2, 10)).length, 1); assert.equal(P.searchValidators(rows, '').length, 2);
  const m = new Map([[txId(1), 701300], [txId(2), 702100], [txId(3), 702200]]);
  const b = P.contextBatches(m, { size: 2, head: 702500, priority: [txId(1)] });
  assert.equal(b.length, 2); assert.equal(b[0].txIds[0], txId(1), 'priority first'); assert.equal(b[0].to, 702500, 'clamped at head');
  assert.equal(P.profileUrl('', V.toUpperCase().replace('0X', '0x'), 'clarke'), `validator.html?addr=${V}&net=clarke`);
  assert.ok(P.isAddress(V)); assert.ok(!P.isAddress('0x12'));
});

test('own-event cache round-trips through the consensus page format', () => {
  const own = ownOf(consensusLogs(), V).map(P.decodeMainLog);
  const packed = JSON.parse(JSON.stringify(P.packOwn({ lo: 1, hi: 2, events: own, savedAt: 5 })));
  const back = P.unpackOwn(packed, 'bradbury');
  assert.equal(back.events.length, own.length);
  assert.deepEqual(back.events.map((e) => [e.b, e.e, e.tx, e.a, e.dep]), own.map((e) => [e.b, e.e, e.tx, e.a, 'bradbury']));
});
