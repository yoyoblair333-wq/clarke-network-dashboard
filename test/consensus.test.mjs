// Unit tests for the Bradbury consensus health dashboard (src/consensus/core.js).
// Run: npm test     (node --test, no network needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeAbiParameters, encodeEventTopics, toEventSelector, pad } from 'viem';
import { testnetBradbury } from 'genlayer-js/chains';
import * as C from '../src/consensus/core.mjs';

const FX = JSON.parse(readFileSync(new URL('./fixtures/bradbury-research.json', import.meta.url)));
const MAIN_ABI = testnetBradbury.consensusMainContract.abi;
const STK_ABI = testnetBradbury.stakingContract.abi;
const evAbi = (abi, name) => abi.find((x) => x.type === 'event' && x.name === name);
const addr = (suffix) => '0x' + suffix.toLowerCase().padStart(40, 'a1');
const txid = (n) => pad('0x' + (0xabc000 + n).toString(16), { size: 32, dir: 'right' });
const V = ['11', '22', '33', '44', '55', '66', '77', '88', '99', 'aa', 'bb', 'cc'].map((s) => addr(s.repeat(3)));

let logIndex = 0;
/** Encode a raw eth_getLogs entry exactly as a node would return it, from a genlayer-js ABI event. */
function rawLog(abi, address, name, args, block, extra = {}) {
  const item = evAbi(abi, name); assert.ok(item, `ABI has ${name}`);
  const indexed = Object.fromEntries(item.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
  const topics = encodeEventTopics({ abi: [item], eventName: name, args: indexed });
  const plain = item.inputs.filter((i) => !i.indexed);
  const data = plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x';
  return { address, topics, data, blockNumber: C.hex(block), logIndex: C.hex(logIndex++), ...extra };
}
const main = (name, args, block, extra) => rawLog(MAIN_ABI, testnetBradbury.consensusMainContract.address, name, args, block, extra);
const stk = (name, args, block) => rawLog(STK_ABI, testnetBradbury.stakingContract.address, name, args, block);
const STRIKE_SIG = 'SlashedFromIdleness(address,bytes32,uint256,uint256,uint8)';
/** Strike log with a chosen set of indexed fields (the research does not say which are indexed). */
function strikeLog({ validator, tx, epoch, pct = 100, type }, block, indexedFields = [0, 1]) {
  const w = [pad(validator, { size: 32 }), tx, pad(C.hex(epoch), { size: 32 }), pad(C.hex(pct), { size: 32 }), pad(C.hex(type), { size: 32 })];
  const topics = [toEventSelector(STRIKE_SIG), ...indexedFields.map((k) => w[k])];
  const data = '0x' + w.filter((_, k) => !indexedFields.includes(k)).map((x) => x.slice(2)).join('');
  return { address: C.ADDR.slashing, topics, data, blockNumber: C.hex(block), logIndex: C.hex(logIndex++) };
}
const decodeAll = (logs) => C.sortEvents(logs.map(C.decodeLog).filter(Boolean));

// ------------------------------------------------------------------------------------------------
test('addresses and every consensus/staking topic match the genlayer-js Bradbury chain definition', () => {
  assert.equal(C.ADDR.main, testnetBradbury.consensusMainContract.address.toLowerCase());
  assert.equal(C.ADDR.staking, testnetBradbury.stakingContract.address.toLowerCase());
  assert.equal(testnetBradbury.id, C.CHAIN_ID);
  const sdk = new Map([...MAIN_ABI, ...STK_ABI].filter((x) => x.type === 'event').map((x) => [toEventSelector(x), x.name]));
  const expected = { New: 'NewTransaction', Activated: 'TransactionActivated', Proposed: 'TransactionReceiptProposed', Committed: 'VoteCommitted', Revealed: 'VoteRevealed',
    AllCommitted: 'AllVotesCommitted', Accepted: 'TransactionAccepted', Finalized: 'TransactionFinalized', Undetermined: 'TransactionUndetermined', Cancelled: 'TransactionCancelled',
    LeaderTimeout: 'TransactionLeaderTimeout', LeaderRot: 'TransactionLeaderRotated', LeaderRepl: 'TransactionLeaderReplaced', LeaderIdle: 'LeaderIdlenessProcessed', ValRepl: 'ValidatorReplaced',
    ActRepl: 'ActivatorReplaced', Appeal: 'AppealStarted', IdleAccepted: 'ProcessIdlenessAccepted', TribReveal: 'TribunalAppealVoteRevealed', Ban: 'ValidatorBannedIdleness', Epoch: 'EpochAdvance' };
  const mine = { ...C.TOPICS.main, ...C.TOPICS.staking };
  assert.equal(Object.keys(mine).length, 21);
  for (const [topic, code] of Object.entries(mine)) assert.equal(sdk.get(topic), expected[code], `${code} topic`);
});

test('strike topic is the keccak of the five-field signature documented in the idleness study', () => {
  assert.equal(Object.keys(C.TOPICS.slashing)[0], toEventSelector(STRIKE_SIG));
  assert.notEqual(Object.keys(C.TOPICS.slashing)[0], toEventSelector('SlashedFromIdleness(address,bytes32,uint256,uint256)'));
});

test('staking read fragments are the SDK entries', () => {
  for (const f of C.STAKING_ABI) {
    const sdk = STK_ABI.find((x) => x.type === 'function' && x.name === f.name);
    assert.ok(sdk, f.name);
    assert.deepEqual(sdk.inputs.map((i) => i.type), f.inputs.map((i) => i.type));
    assert.deepEqual(JSON.parse(JSON.stringify(sdk.outputs, ['type', 'components'])), JSON.parse(JSON.stringify(f.outputs, ['type', 'components'])));
  }
});

test('decodeLog reads each consensus event the way the node encodes it', () => {
  const t = txid(1);
  const ev = (name, args, b = 10, extra) => C.decodeLog(main(name, args, b, extra));
  assert.deepEqual(ev('NewTransaction', { txId: t, recipient: V[0], activator: V[1] }), { b: 10, i: logIndex - 1, e: 'New', tx: t, a: V[0], c: V[1], d: null });
  const act = ev('TransactionActivated', { txId: t, leader: V[2] }); assert.equal(act.e, 'Activated'); assert.equal(act.a, V[2]);
  const prop = ev('TransactionReceiptProposed', { txId: t, validators: V.slice(0, 5) }); assert.deepEqual(prop.d, V.slice(0, 5));
  const com = ev('VoteCommitted', { txId: t, validator: V[3], isLastVote: true }); assert.equal(com.a, V[3]); assert.deepEqual(com.d, [1]);
  const rev = ev('VoteRevealed', { txId: t, validator: V[3], voteType: 3, isLastVote: true, result: 1 }); assert.deepEqual(rev.d, [3, 1, 1]); assert.equal(rev.a, V[3]);
  const app = ev('AppealStarted', { txId: t, appellant: V[9], bond: 4200n, validators: V.slice(5, 12) }); assert.equal(app.a, V[9]); assert.deepEqual(app.d, V.slice(5, 12));
  const rep = ev('ValidatorReplaced', { txId: t, oldValidator: V[1], newValidator: V[7], validatorIndex: 2n }); assert.equal(rep.a, V[1]); assert.equal(rep.c, V[7]);
  for (const [n, code] of [['TransactionAccepted', 'Accepted'], ['TransactionFinalized', 'Finalized'], ['TransactionLeaderTimeout', 'LeaderTimeout'], ['TransactionUndetermined', 'Undetermined']]) assert.equal(ev(n, { txId: t }).e, code);
  assert.equal(ev('TransactionAccepted', { txId: t }, 77, { blockTimestamp: '0x6930a000' }).ts, 0x6930a000);
});

test('decodeLog reads staking ban and epoch events, and ignores other contracts and topics', () => {
  const ban = C.decodeLog(stk('ValidatorBannedIdleness', { validator: V[0], txId: txid(9), bannedAt: 2n, bannedUntil: 4n }, 706494));
  assert.equal(ban.e, 'Ban'); assert.equal(ban.a, V[0]); assert.equal(ban.tx, txid(9)); assert.deepEqual(ban.d, [2, 4]);
  assert.deepEqual(C.decodeLog(stk('EpochAdvance', { epoch: 9n }, 800000)).d, [9]);
  assert.equal(C.decodeLog(stk('ValidatorQuarantined', { validator: V[0], quarantinedAt: 2n }, 1)), null);
  // The same topic from another deployment's consensus contract (chain 4221 hosts several) must be dropped.
  const foreign = { ...main('TransactionAccepted', { txId: txid(1) }, 5), address: '0x2e2766cbc3e5e61ce93bbcdcbb3eacb82082a019' };
  assert.equal(C.decodeLog(foreign), null);
  const wrongHome = { ...main('TransactionAccepted', { txId: txid(1) }, 5), address: C.ADDR.staking };
  assert.equal(C.decodeLog(wrongHome), null);
});

test('decodeStrike handles any indexed layout and refuses what it cannot verify', () => {
  const s = { validator: addr('78a75e'), tx: txid(3), epoch: 2, type: 3 };
  for (const layout of [[], [0], [0, 1], [0, 1, 2], [1], [0, 2], [0, 4], [0, 1, 2, 3, 4]]) {
    const d = C.decodeStrike(strikeLog(s, 706494, layout));
    assert.deepEqual({ validator: d.validator, txId: d.txId, epoch: d.epoch, type: d.type }, { validator: s.validator, txId: s.tx, epoch: 2, type: 3 }, `layout ${layout}`);
  }
  assert.equal(C.decodeStrike(strikeLog({ ...s, pct: 80 }, 1)), null, 'percentage is 100 bps in every documented event');
  const short = strikeLog(s, 1); short.data = short.data.slice(0, -64);
  assert.equal(C.decodeStrike(short), null, 'four fields: the SDK 1.1.8 shape matches nothing on chain');
  assert.equal(C.decodeLog(short).e, 'Undecoded');
});

// ------------------------------------------------------------------------------------------------
test('research fixture: 24 Bradbury strikes and 6 bans, every ban on the third strike', () => {
  const logs = []; const layouts = [[0, 1], [0], []]; let n = 0;
  for (const [key, list] of Object.entries(FX.strikes_by_validator_epoch)) {
    const [suffix, epoch] = key.split('|');
    for (const [block, type] of list) logs.push(strikeLog({ validator: addr(suffix), tx: txid(1000 + n), epoch: Number(epoch), type }, block, layouts[n++ % 3]));
    if (FX.bans[key]) logs.push(stk('ValidatorBannedIdleness', { validator: addr(suffix), txId: txid(999 + n), bannedAt: BigInt(epoch), bannedUntil: BigInt(Number(epoch) + FX.ban_length_epochs) }, FX.bans[key]));
  }
  const events = decodeAll(logs);
  assert.equal(events.filter((e) => e.e === 'Strike').length, FX.strike_total);
  const types = {}; for (const e of events) if (e.e === 'Strike') types[e.d[1]] = (types[e.d[1]] || 0) + 1;
  assert.deepEqual(types, Object.fromEntries(Object.entries(FX.strike_types).map(([k, v]) => [k, v])));
  // Bans share the block of the validator's third strike in that epoch.
  for (const ban of events.filter((e) => e.e === 'Ban')) {
    const upTo = events.filter((e) => e.e === 'Strike' && e.a === ban.a && e.d[0] === ban.d[0] && e.b <= ban.b);
    assert.equal(upTo.length, 3); assert.equal(Math.max(...upTo.map((e) => e.b)), ban.b); assert.equal(ban.d[1] - ban.d[0], 2);
  }
  const time = new C.TimeIndex([[706000, 1000], [781000, 1000 + 75000]]); // 1 block = 1 s for this fixture
  const out = C.aggregate(events, { time, fromTs: 0, toTs: 100000, bucketSec: 3600, epoch: 8 });
  assert.equal(out.totals.strikes, 24); assert.equal(out.totals.bans, 6); assert.equal(out.validators.length, 11);
  const v = out.validators.find((x) => x.addr === addr('84ad2d'));
  assert.equal(v.strikes, 4); assert.equal(v.strikesEpoch, 3); assert.equal(v.bans, 1); assert.equal(v.bannedUntil, 10);
  assert.deepEqual(v.strikeTypes, { 1: 1, 2: 1, 4: 2 });
  // A window that ends before epoch 8 still reports this epoch's strikes, but not the in-window count.
  const early = C.aggregate(events, { time, fromTs: 0, toTs: 60000, bucketSec: 3600, epoch: 8 });
  assert.equal(early.totals.strikes, 20); assert.equal(early.totals.bans, 5);
  assert.equal(early.validators.find((x) => x.addr === addr('84ad2d')).strikesEpoch, 3);
});

// ------------------------------------------------------------------------------------------------
// A small hand-built consensus history. 1 block = 1 second, block 1000 = t 1000.
function scenario() {
  const L = []; const T = FX.timing_seconds;
  const round = (t, committee, votes, b0, result) => {
    L.push(main('TransactionReceiptProposed', { txId: t, validators: committee }, b0));
    committee.forEach((v, k) => L.push(main('VoteCommitted', { txId: t, validator: v, isLastVote: k === committee.length - 1 }, b0 + 1)));
    committee.forEach((v, k) => L.push(main('VoteRevealed', { txId: t, validator: v, voteType: votes[k], isLastVote: k === committee.length - 1, result }, b0 + 2)));
  };
  const five = V.slice(0, 5);
  // tx1: ordinary. Accepted after the study's median (17 s), finalized 1,814 s after acceptance.
  const t1 = txid(1); const a1 = 1000 + T.submit_to_accepted.p50;
  L.push(main('NewTransaction', { txId: t1, recipient: V[10], activator: V[0] }, 1000), main('TransactionActivated', { txId: t1, leader: V[0] }, 1001));
  round(t1, five, [1, 1, 2, 1, 1], 1005, 1);
  L.push(main('TransactionAccepted', { txId: t1 }, a1), main('TransactionFinalized', { txId: t1 }, a1 + T.accepted_to_finalized.p50));
  // tx2: ordinary but split vote (timeout + disagree), accepted after the study's 90th percentile (36 s).
  const t2 = txid(2); const a2 = 2000 + T.submit_to_accepted.p90;
  L.push(main('NewTransaction', { txId: t2, recipient: V[10], activator: V[1] }, 2000), main('TransactionActivated', { txId: t2, leader: V[1] }, 2001));
  round(t2, five, [1, 1, 1, 3, 4], 2005, 1);
  L.push(main('TransactionAccepted', { txId: t2 }, a2), main('TransactionFinalized', { txId: t2 }, a2 + T.accepted_to_finalized.p90));
  // tx3: leader V[2] times out, the leader rotates to V[3], then the round is unanimous.
  const t3 = txid(3);
  L.push(main('NewTransaction', { txId: t3, recipient: V[10], activator: V[0] }, 3000), main('TransactionActivated', { txId: t3, leader: V[2] }, 3001),
    main('TransactionLeaderTimeout', { txId: t3 }, 3050), main('TransactionLeaderRotated', { txId: t3, newLeader: V[3] }, 3050), main('TransactionActivated', { txId: t3, leader: V[3] }, 3051));
  round(t3, five, [1, 1, 1, 1, 1], 3060, 1);
  L.push(main('TransactionAccepted', { txId: t3 }, 3100));
  // tx4: accepted, appealed by V[9] with a 7-validator panel that keeps the result.
  const t4 = txid(4);
  L.push(main('NewTransaction', { txId: t4, recipient: V[10], activator: V[0] }, 4000), main('TransactionActivated', { txId: t4, leader: V[4] }, 4001));
  round(t4, five, [1, 1, 1, 1, 1], 4005, 1);
  L.push(main('TransactionAccepted', { txId: t4 }, 4020), main('AppealStarted', { txId: t4, appellant: V[9], bond: 4200n, validators: V.slice(5, 12) }, 4100));
  V.slice(5, 12).forEach((v, k) => L.push(main('VoteRevealed', { txId: t4, validator: v, voteType: 1, isLastVote: k === 6, result: 1 }, 4110)));
  // tx5: accepted, appealed, and the appeal panel changes the result to majority disagree.
  const t5 = txid(5);
  L.push(main('NewTransaction', { txId: t5, recipient: V[10], activator: V[0] }, 5000), main('TransactionActivated', { txId: t5, leader: V[0] }, 5001));
  round(t5, five, [1, 1, 1, 4, 4], 5005, 1);
  L.push(main('TransactionAccepted', { txId: t5 }, 5020), main('AppealStarted', { txId: t5, appellant: V[9], bond: 4200n, validators: V.slice(5, 12) }, 5100));
  V.slice(5, 12).forEach((v, k) => L.push(main('VoteRevealed', { txId: t5, validator: v, voteType: 4, isLastVote: k === 6, result: 2 }, 5110)));
  // tx6: appealed, no closing vote yet. Also a replaced validator in its first round.
  const t6 = txid(6);
  L.push(main('NewTransaction', { txId: t6, recipient: V[10], activator: V[0] }, 6000), main('TransactionActivated', { txId: t6, leader: V[0] }, 6001),
    main('TransactionReceiptProposed', { txId: t6, validators: five }, 6005), main('ValidatorReplaced', { txId: t6, oldValidator: V[4], newValidator: V[5], validatorIndex: 4n }, 6010));
  [V[0], V[1], V[2], V[3], V[5]].forEach((v, k) => L.push(main('VoteRevealed', { txId: t6, validator: v, voteType: 1, isLastVote: k === 4, result: 1 }, 6012)));
  L.push(main('TransactionAccepted', { txId: t6 }, 6020), main('AppealStarted', { txId: t6, appellant: V[9], bond: 4200n, validators: V.slice(6, 12) }, 6100));
  L.push(main('TransactionUndetermined', { txId: txid(7) }, 6500), main('TransactionCancelled', { txId: txid(8), cancelledBy: V[0] }, 6600));
  return decodeAll(L);
}
const fullTime = () => new C.TimeIndex(Array.from({ length: 9000 }, (_, k) => [k, k]));

test('aggregate: rounds, finalized, timeouts, unanimity, appeals and timing', () => {
  const out = C.aggregate(scenario(), { time: fullTime(), fromTs: 0, toTs: 7200, bucketSec: 3600 });
  const T = out.totals;
  assert.equal(T.newTx, 6); assert.equal(T.proposals, 6); assert.equal(T.appeals, 3); assert.equal(T.rounds, 9);
  assert.equal(out.rates.roundsPerHour, 4.5); assert.equal(T.finalized, 2); assert.equal(out.rates.finalizedPerHour, 1);
  assert.equal(T.accepted, 6); assert.equal(T.undetermined, 1); assert.equal(T.cancelled, 1);
  assert.equal(T.activations, 7); assert.equal(T.leaderTimeouts, 1); assert.equal(T.leaderRotations, 1); assert.equal(out.rates.leaderTimeoutRate, 1 / 7);
  assert.equal(T.reveals, 44); assert.equal(T.timeout, 1); assert.equal(T.disagree, 10); assert.equal(T.agree, 33); assert.equal(out.rates.validatorTimeoutRate, 1 / 44);
  // Closed rounds: 6 first rounds + 2 appeal panels. Unanimous: tx1 (types 1 and 2 both count as agree), tx3, tx4, tx4 appeal, tx5 appeal (all disagree), tx6.
  assert.equal(T.closedRounds, 8); assert.equal(T.unanimous, 6); assert.equal(T.unanimousAgree, 5); assert.equal(out.rates.unanimousShare, 0.75);
  assert.deepEqual(out.results, { 1: 7, 2: 1 }); assert.deepEqual(out.committeeSizes, { 5: 6, 6: 1, 7: 2 });
  assert.deepEqual(out.appeals.outcomes, { kept: 1, changed: 1, open: 1 }); assert.equal(out.rates.appealRate, 0.5); assert.deepEqual(out.appeals.sizes, { 6: 1, 7: 2 });
  // Timing (exact timestamps): acceptance 17, 36, 100, 20, 20, 20 s.
  assert.equal(out.timing.accept.n, 6); assert.equal(out.timing.accept.p50, 20); assert.equal(out.timing.accept.p90, 100);
  assert.deepEqual(out.timing.acceptOrdinary, { n: 2, p50: 17, p90: 36, max: 36 });
  assert.deepEqual(out.timing.finality, { n: 2, p50: 17 + 1814, p90: 36 + 1817, max: 36 + 1817 });
  assert.equal(out.timing.appealWindow.p50, 1814); assert.deepEqual(out.needBlocks, []);
  assert.deepEqual(out.buckets.map((b) => [b.rounds, b.finalized, b.leaderTimeouts, b.voteTimeouts, b.appeals]), [[3, 1, 1, 1, 0], [6, 1, 0, 0, 3]]);
  assert.equal(out.buckets[0].acceptP50, 36); assert.equal(out.buckets[1].acceptN, 3);
});

test('aggregate: per-validator table', () => {
  const out = C.aggregate(scenario(), { time: fullTime(), fromTs: 0, toTs: 7200, bucketSec: 3600 });
  const by = Object.fromEntries(out.validators.map((v) => [v.addr, v]));
  assert.equal(by[V[3]].seats, 6); assert.equal(by[V[3]].votes, 6); assert.equal(by[V[3]].timeout, 1); assert.equal(by[V[3]].disagree, 1); assert.equal(by[V[3]].agree, 4);
  assert.equal(by[V[3]].timeoutRate, 1 / 6); assert.equal(by[V[3]].leaderSlots, 1); assert.equal(by[V[3]].leaderTimeouts, 0);
  assert.equal(by[V[2]].leaderSlots, 1); assert.equal(by[V[2]].leaderTimeouts, 1, 'timeout goes to the most recently activated leader');
  assert.equal(by[V[4]].seats, 6); assert.equal(by[V[4]].votes, 5, 'replaced before voting in tx6');
  assert.equal(by[V[5]].seats, 3, 'two appeal panels plus one replacement seat'); assert.equal(by[V[5]].votes, 3);
  assert.equal(by[V[6]].seats, 3); assert.equal(by[V[6]].votes, 2); assert.equal(by[V[6]].disagree, 1);
  assert.equal(by[V[0]].commits, 5); assert.equal(by[V[9]].seats, 3, 'seated on three appeal panels; being the appellant adds nothing');
});

test('aggregate: the window filters counts, and missing timestamps are requested instead of estimated', () => {
  const ev = scenario();
  const late = C.aggregate(ev, { time: fullTime(), fromTs: 3600, toTs: 7200, bucketSec: 3600 });
  assert.equal(late.totals.newTx, 3); assert.equal(late.totals.rounds, 6); assert.equal(late.totals.finalized, 1);
  assert.equal(late.timing.finality.n, 1, 'tx2 was submitted before the window and finalized inside it');
  // Only two anchors known: events are still placed in buckets by interpolation, but no duration is reported.
  const sparse = C.aggregate(ev, { time: new C.TimeIndex([[0, 0], [9000, 9000]]), fromTs: 0, toTs: 7200, bucketSec: 3600 });
  assert.equal(sparse.totals.rounds, 9); assert.equal(sparse.timing.accept.n, 0); assert.equal(sparse.timing.accept.p50, null);
  assert.ok(sparse.needBlocks.includes(1000) && sparse.needBlocks.includes(1017) && sparse.needBlocks.includes(1017 + 1814));
  assert.deepEqual(sparse.needBlocks, [...sparse.needBlocks].sort((a, b) => b - a), 'newest first');
  // Log-supplied timestamps (optional blockTimestamp field) take priority over the index for bucketing.
  const stamped = ev.map((e) => ({ ...e, ts: e.b + 3600 }));
  assert.equal(C.aggregate(stamped, { time: fullTime(), fromTs: 0, toTs: 3600, bucketSec: 3600 }).totals.rounds, 0);
});

test('aggregate: vote classes follow the full-history study (1 and 2 agree, 3 timeout, 4 disagree)', () => {
  const t = txid(50); const L = [main('TransactionReceiptProposed', { txId: t, validators: V.slice(0, 5) }, 10)];
  [1, 2, 3, 4, 5].forEach((vt, k) => L.push(main('VoteRevealed', { txId: t, validator: V[k], voteType: vt, isLastVote: k === 4, result: 5 }, 11)));
  const out = C.aggregate(decodeAll(L), { time: fullTime(), fromTs: 0, toTs: 3600, bucketSec: 3600 });
  assert.deepEqual([out.totals.agree, out.totals.timeout, out.totals.disagree, out.totals.other], [2, 1, 1, 1]);
  assert.equal(out.totals.unanimous, 0); assert.deepEqual(out.results, { 5: 1 });
  const v = FX.bradbury_votes; // sanity: the documented network rate is what the formula gives
  assert.equal(Math.round((1000 * v.timeout) / (v.agree_return + v.agree_error + v.timeout + v.disagree)) / 10, 1.2);
});

// ------------------------------------------------------------------------------------------------
test('percentile uses nearest rank', () => {
  assert.equal(C.percentile([], 0.5), null);
  assert.equal(C.percentile([5], 0.9), 5);
  assert.equal(C.percentile([4, 1, 3, 2], 0.5), 2);
  assert.equal(C.percentile(Array.from({ length: 10 }, (_, k) => k + 1), 0.9), 9);
  assert.equal(C.percentile(Array.from({ length: 11 }, (_, k) => k + 1), 0.9), 10);
});

test('TimeIndex interpolates between known blocks and finds the widest gap', () => {
  const t = new C.TimeIndex([[100, 1000], [200, 2000], [300, 2100]]);
  assert.equal(t.exact(150), null); assert.equal(t.estimate(150), 1500); assert.equal(t.estimate(50), 1000); assert.equal(t.estimate(999), 2100); assert.equal(t.estimate(200), 2000);
  assert.deepEqual(t.widestGap(0, 1000), { gap: 1000, mid: 150 });
  t.set(150, 1900); assert.equal(t.estimate(125), 1450); assert.deepEqual(t.widestGap(0, 1000), { gap: 900, mid: 125 });
  assert.equal(new C.TimeIndex([[1, 5], [2, 9]]).widestGap(0, 10), null, 'adjacent blocks cannot be split');
  assert.equal(new C.TimeIndex().estimate(5), null);
});

test('cache round-trips events and timestamps, and rejects other versions or chains', () => {
  const events = scenario(); const time = new C.TimeIndex([[1000, 1000], [2000, 2000]]);
  const packed = JSON.parse(JSON.stringify(C.packCache({ lo: 900, hi: 7000, events, time, savedAt: 42 })));
  const back = C.unpackCache(packed);
  assert.deepEqual(back.events, events); assert.equal(back.lo, 900); assert.equal(back.hi, 7000); assert.equal(back.time.exact(2000), 2000);
  assert.ok(JSON.stringify(packed).length < JSON.stringify(events).length / 2, 'interning shrinks the cache');
  assert.equal(C.unpackCache({ ...packed, v: 99 }), null); assert.equal(C.unpackCache({ ...packed, main: '0x00' }), null); assert.equal(C.unpackCache(null), null);
  const merged = C.mergeEvents([...events], [...events.slice(0, 5), { b: 9999, i: 0, e: 'Accepted', tx: txid(1), a: '', c: '', d: null }]);
  assert.equal(merged.length, events.length + 1);
});

// ------------------------------------------------------------------------------------------------
function fakeNet(responder) {
  const log = { calls: [], sleeps: [], active: 0, maxActive: 0 };
  const fetchImpl = async (url, init) => {
    log.active++; log.maxActive = Math.max(log.maxActive, log.active);
    const req = JSON.parse(init.body); log.calls.push(req);
    await new Promise((r) => setImmediate(r));
    const out = responder(req, log.calls.length); log.active--;
    return { status: out.status ?? 200, json: async () => out.body };
  };
  const sleep = async (ms) => { log.sleeps.push(ms); };
  return { log, fetchImpl, sleep };
}

test('rpc: one request at a time, paced 250 ms apart, even when callers fire together', async () => {
  const net = fakeNet((req) => ({ body: { jsonrpc: '2.0', id: req.id, result: req.params[0] } }));
  const rpc = C.createRpc({ fetchImpl: net.fetchImpl, sleep: net.sleep });
  const out = await Promise.all([1, 2, 3, 4, 5].map((n) => rpc.call('eth_test', [n])));
  assert.deepEqual(out, [1, 2, 3, 4, 5]); assert.equal(net.log.maxActive, 1);
  assert.deepEqual(net.log.sleeps, [250, 250, 250, 250]); assert.equal(rpc.stats.requests, 5); assert.equal(rpc.stats.ok, 5);
});

test('rpc: backs off 2.5 s x attempt on HTTP 429 and on Conduit error -32017, then succeeds', async () => {
  const net = fakeNet((req, n) => (n === 1 ? { status: 429, body: null } : n === 2 ? { body: { error: { code: -32017, message: 'rate limit exceeded' } } } : { body: { result: '0x10' } }));
  const rpc = C.createRpc({ fetchImpl: net.fetchImpl, sleep: net.sleep });
  assert.equal(await rpc.call('eth_blockNumber'), '0x10');
  assert.deepEqual(net.log.sleeps, [2500, 250, 5000, 250]); assert.equal(rpc.stats.rateLimited, 2); assert.equal(rpc.stats.retries, 2);
});

test('rpc: gives up after the attempt limit, fails fast on a real RPC error, and keeps working afterwards', async () => {
  const limited = fakeNet(() => ({ status: 429, body: null }));
  const r1 = C.createRpc({ fetchImpl: limited.fetchImpl, sleep: limited.sleep, maxAttempts: 4 });
  await assert.rejects(r1.call('eth_getLogs', [{}]), (e) => e.rateLimited === true);
  assert.deepEqual(limited.log.sleeps.filter((s) => s >= 2500), [2500, 5000, 7500]); assert.equal(limited.log.calls.length, 4);
  let n = 0;
  const bad = fakeNet(() => (n++ === 0 ? { body: { error: { code: -32602, message: 'invalid params' } } } : { body: { result: 'ok' } }));
  const r2 = C.createRpc({ fetchImpl: bad.fetchImpl, sleep: bad.sleep });
  await assert.rejects(r2.call('eth_call', []), /invalid params/);
  assert.equal(bad.log.calls.length, 1, 'no retry on a non-transient error');
  assert.equal(await r2.call('eth_call', []), 'ok'); assert.equal(r2.stats.failed, 1);
  const down = fakeNet(() => { throw new Error('boom'); });
  const r3 = C.createRpc({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); }, sleep: down.sleep, maxAttempts: 2 });
  await assert.rejects(r3.call('eth_blockNumber'), /network/);
});

test('scanLogs: bounded ranges that tile the span exactly, newest first, with the three addresses and all topics', async () => {
  const net = fakeNet((req) => ({ body: { result: [] } }));
  const rpc = C.createRpc({ fetchImpl: net.fetchImpl, sleep: net.sleep });
  const seen = [];
  await C.scanLogs(rpc, { from: 790000, to: 807454, onChunk: (c) => { seen.push([c.from, c.to]); } });
  assert.equal(seen[0][1], 807454); assert.equal(seen.at(-1)[0], 790000);
  for (let k = 0; k < seen.length; k++) { assert.ok(seen[k][1] - seen[k][0] + 1 <= C.CHUNK.max); if (k) assert.equal(seen[k][1], seen[k - 1][0] - 1); }
  const f = net.log.calls[0].params[0];
  assert.deepEqual(f.address, [C.ADDR.main, C.ADDR.staking, C.ADDR.slashing]); assert.equal(f.topics.length, 1); assert.equal(f.topics[0].length, 22);
  assert.equal(parseInt(f.toBlock, 16) - parseInt(f.fromBlock, 16) + 1, C.CHUNK.start);
  assert.equal(net.log.maxActive, 1);
});

test('scanLogs: halves the range when the node refuses, shrinks after a large answer, can stop early, and scans forward', async () => {
  const net = fakeNet((req) => {
    const f = req.params[0]; const span = parseInt(f.toBlock, 16) - parseInt(f.fromBlock, 16) + 1;
    if (span > 500) return { body: { error: { code: -32005, message: 'query returned more than 10000 results' } } };
    return { body: { result: [] } };
  });
  const rpc = C.createRpc({ fetchImpl: net.fetchImpl, sleep: net.sleep });
  const seen = [];
  const res = await C.scanLogs(rpc, { from: 0, to: 9999, onChunk: (c) => { seen.push(c.to - c.from + 1); return seen.length < 3; } });
  assert.equal(seen[0], 500); assert.equal(seen.length, 3); assert.equal(res.stoppedAt, 10000 - seen.reduce((a, b) => a + b, 0));
  const big = fakeNet(() => ({ body: { result: new Array(7000).fill({ address: '0x0', topics: ['0x0'] }) } }));
  const sizes = [];
  await C.scanLogs(C.createRpc({ fetchImpl: big.fetchImpl, sleep: big.sleep }), { from: 0, to: 3999, direction: 'asc', onChunk: (c) => { sizes.push([c.from, c.to]); } });
  assert.deepEqual(sizes, [[0, 1999], [2000, 2999], [3000, 3499], [3500, 3749], [3750, 3999]]);
  const dead = fakeNet(() => ({ body: { error: { code: -32000, message: 'nope' } } }));
  await assert.rejects(C.scanLogs(C.createRpc({ fetchImpl: dead.fetchImpl, sleep: dead.sleep }), { from: 0, to: 100, onChunk() {} }), /nope/);
});

test('window presets: bucket sizes divide the window evenly', () => {
  for (const w of Object.values(C.WINDOWS)) assert.equal(w.sec % w.bucketSec, 0);
  assert.equal(C.WINDOWS['24h'].sec / C.WINDOWS['24h'].bucketSec, 24);
});
