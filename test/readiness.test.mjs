// Unit tests for the Mainnet Readiness Scorecard (src/readiness/core.mjs).
// Run: npm test     (node --test, no network needed)
//
// The scenario in fixtures/readiness-scenario.json is encoded into raw logs with viem from the genlayer-js 2.2.0 ABIs,
// decoded with the chooser's and the validator page's decoders, run through the consensus page's aggregate(), and
// scored. Every expected value in the fixture was worked out by hand; the working is in the comments below.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { encodeAbiParameters, encodeEventTopics, toEventSelector, pad, parseEther } from 'viem';
import { testnetBradbury } from 'genlayer-js/chains';
import * as R from '../src/readiness/core.mjs';
import * as K from '../src/chooser/core.mjs';
import * as C from '../src/consensus/core.mjs';
import * as V from '../src/validator/core.mjs';

const FX = JSON.parse(readFileSync(new URL('./fixtures/readiness-scenario.json', import.meta.url)));
const X = FX.expected;
const STK_ABI = testnetBradbury.stakingContract.abi;
const MAIN_ABI = testnetBradbury.consensusMainContract.abi;
const BR = K.DEPLOYMENTS.bradbury;
const G = (n) => parseEther(String(n));
const near = (a, b, eps = 1e-9, msg) => assert.ok(Math.abs(a - b) < eps, `${msg || ''} expected ${b}, got ${a}`);
const who = (k) => (k === 'outsider' ? FX.outsider : FX.validators[k].addr);

let li = 0;
function rawLog(abi, address, name, args, block) {
  const item = abi.find((x) => x.type === 'event' && x.name === name); assert.ok(item, `ABI has ${name}`);
  const indexed = Object.fromEntries(item.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
  const topics = encodeEventTopics({ abi: [item], eventName: name, args: indexed });
  const plain = item.inputs.filter((i) => !i.indexed);
  return { address, topics, data: plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x', blockNumber: C.hex(block), logIndex: C.hex(li++) };
}
const STRIKE_SIG = 'SlashedFromIdleness(address,bytes32,uint256,uint256,uint8)';
function strikeLog(validator, epoch, block) {
  const w = [pad(validator, { size: 32 }), pad('0x' + (0xdead00 + block).toString(16), { size: 32, dir: 'right' }), pad(C.hex(epoch), { size: 32 }), pad(C.hex(100), { size: 32 }), pad(C.hex(1), { size: 32 })];
  return { address: C.ADDR.slashing, topics: [toEventSelector(STRIKE_SIG), w[0], w[1]], data: '0x' + w.slice(2).map((x) => x.slice(2)).join(''), blockNumber: C.hex(block), logIndex: C.hex(li++) };
}

// ---- the scenario as the page would see it -------------------------------------------------------------
function views() {
  return { epoch: FX.currentEpoch, validators: Object.values(FX.validators).map((v) => ({ addr: v.addr, owner: v.owner, vStake: G(v.self), dStake: G(v.delegated), selectable: v.selectable })) };
}
function stakingLogs() {
  const logs = [];
  for (const [e, b] of Object.entries(FX.epochStartBlocks)) logs.push(rawLog(STK_ABI, BR.staking, 'EpochAdvance', { epoch: BigInt(e) }, b));
  for (const [e, list] of Object.entries(FX.primes)) for (const k of list) logs.push(rawLog(STK_ABI, BR.staking, 'ValidatorPrime', { validator: who(k), epoch: BigInt(e), validatorRewards: 0n, delegatorRewards: 0n, feeRewards: 0n, feePenalties: 0n }, FX.epochStartBlocks[e] + FX.primeBlockOffset));
  logs.push(rawLog(STK_ABI, BR.staking, 'ValidatorDeposit', { validator: who(FX.deposit.who), amount: G(FX.deposit.amount) }, FX.deposit.block));
  logs.push(rawLog(STK_ABI, BR.staking, 'ValidatorBannedIdleness', { validator: who(FX.ban.who), txId: pad('0xbeef', { size: 32 }), bannedAt: BigInt(FX.ban.from), bannedUntil: BigInt(FX.ban.until) }, FX.ban.block));
  return logs;
}
const stakingEvents = () => stakingLogs().map(K.decodeStakingLog).filter(Boolean).sort(K.byChain);
const strikeEvents = () => FX.strikes.map((s) => K.decodeStrikeLog(strikeLog(who(s.who), 2, s.block)));

// Consensus window (block n has timestamp n). Four transactions:
//  tx1 New 100, leader L1, 5 seats, V5 times out, closes result 1 at 110, Accepted 111, Finalized 1911
//  tx2 New 200, leader L1, 5 agree, closes result 1 at 210, Accepted 230, appeal at 300 (7 seats), panel closes result 2 at 320 -> changed
//  tx3 New 400, leader L2, 5 agree, closes result 1 at 410, Accepted 460, appeal at 500 (7 seats), panel closes result 1 at 520 -> kept
//  tx4 New 600, leader L3, leader timeout at 605, leader L1 at 606, 5 agree, closes at 620, Accepted 700
const L = FX.consensus.leaders;
const seat = (n) => Array.from({ length: n }, (_, k) => '0x' + String(k + 1).padStart(2, '0').repeat(20));
const txid = (n) => pad(C.hex(n), { size: 32 });
function consensusLogs() {
  const out = []; const m = (name, args, b) => out.push(rawLog(MAIN_ABI, BR.main, name, args, b));
  const round = (id, b, seats, votes, result, appeal = false) => {
    if (appeal) m('AppealStarted', { txId: id, appellant: L.L3, bond: G(1), validators: seats }, b); else m('TransactionReceiptProposed', { txId: id, validators: seats }, b);
    seats.forEach((v, k) => m('VoteRevealed', { txId: id, validator: v, voteType: votes[k], isLastVote: k === seats.length - 1, result: k === seats.length - 1 ? result : 0 }, b + 1 + k));
  };
  const S5 = seat(5); const S7 = seat(7); const agree = (n) => Array(n).fill(1);
  const t1 = txid(1); m('NewTransaction', { txId: t1, recipient: L.L3, activator: L.L3 }, 100); m('TransactionActivated', { txId: t1, leader: L.L1 }, 101); round(t1, 102, S5, [1, 1, 1, 1, 3], 1); m('TransactionAccepted', { txId: t1 }, 111); m('TransactionFinalized', { txId: t1 }, 1911);
  const t2 = txid(2); m('NewTransaction', { txId: t2, recipient: L.L3, activator: L.L3 }, 200); m('TransactionActivated', { txId: t2, leader: L.L1 }, 201); round(t2, 202, S5, agree(5), 1); m('TransactionAccepted', { txId: t2 }, 230); round(t2, 300, S7, agree(7), 2, true);
  const t3 = txid(3); m('NewTransaction', { txId: t3, recipient: L.L3, activator: L.L3 }, 400); m('TransactionActivated', { txId: t3, leader: L.L2 }, 401); round(t3, 402, S5, agree(5), 1); m('TransactionAccepted', { txId: t3 }, 460); round(t3, 500, S7, agree(7), 1, true);
  const t4 = txid(4); m('NewTransaction', { txId: t4, recipient: L.L3, activator: L.L3 }, 600); m('TransactionActivated', { txId: t4, leader: L.L3 }, 601); m('TransactionLeaderTimeout', { txId: t4 }, 605); m('TransactionActivated', { txId: t4, leader: L.L1 }, 606); round(t4, 607, S5, agree(5), 1); m('TransactionAccepted', { txId: t4 }, 700);
  return out;
}
function consensusAgg() {
  const events = C.sortEvents(consensusLogs().map(V.decodeMainLog).filter(Boolean));
  const time = new C.TimeIndex(); for (const e of events) time.set(e.b, e.b);
  return C.aggregate(events, { time, ...FX.consensus.window });
}
const fullInput = () => ({ dep: 'bradbury', views: views(), stakingEvents: stakingEvents(), strikes: strikeEvents(), consensus: consensusAgg(), windowLabel: '24 hours' });

// ---- statistics ---------------------------------------------------------------------------------------
test('gini: equal holdings are 0, one holder among many approaches 1, zeros are not holders', () => {
  assert.equal(R.gini([5, 5, 5, 5]), 0);
  near(R.gini([150, 200, 250, 400]), 0.2); // 2*(150 + 400 + 750 + 1600)/(4*1000) - 5/4
  near(R.gini([0, 0, 0, 1]), 0);
  near(R.gini([1, 1, 1, 97]), 2 * (1 + 2 + 3 + 388) / (4 * 100) - 5 / 4); // 0.72
  assert.equal(R.gini([]), null);
});

test('nakamoto: strictly more than one third, holders sorted largest first', () => {
  assert.equal(R.nakamoto(Array(10).fill(1)), 4); // 0.1, 0.2, 0.3, 0.4 > 1/3
  assert.equal(R.nakamoto([400, 250, 200, 150]), 1); // 0.40 > 1/3
  assert.equal(R.nakamoto([300, 250, 200, 150, 100]), 2); // 0.30, then 0.55
  assert.equal(R.nakamoto([1, 1, 1]), 2); // exactly 1/3 is not more than 1/3
  assert.equal(R.nakamoto([0, 0]), null);
  assert.equal(R.nakamoto(Array(20).fill(1), 0.5), 11);
});

test('progress: linear from start to goal, clamped, in either direction', () => {
  assert.equal(R.progress(4, R.GOALS.stake), 50); // (4-1)/(7-1)
  assert.equal(R.progress(7, R.GOALS.stake), 100);
  assert.equal(R.progress(12, R.GOALS.stake), 100);
  assert.equal(R.progress(0, R.GOALS.stake), 0);
  assert.equal(R.progress(10.5, R.GOALS.strikes), 50); // (10.5-20)/(1-20), lower is better
  assert.equal(R.progress(165, R.GOALS.acceptance), 50); // (165-300)/(30-300)
  assert.equal(R.progress(null, R.GOALS.stake), null);
  assert.equal(R.progress(NaN, R.GOALS.stake), null);
  assert.deepEqual([100, 67, 34, 0, 66].map((s) => R.level(s).label), ['At goal', 'Nearly there', 'Making progress', 'Early days', 'Making progress']);
  assert.equal(R.level(null).label, 'Gathering data');
  assert.equal(R.level(90, { sampleOk: false }).label, 'Small sample so far');
});

test('every goal has a start, a goal, a criterion card, rationale and at least one link', () => {
  assert.equal(R.CRITERIA.length, 10);
  for (const c of R.CRITERIA) {
    const g = R.GOALS[c.id]; assert.ok(g && g.start !== g.goal, c.id);
    for (const k of ['title', 'why', 'method', 'goalText', 'rationale']) assert.ok(c[k] && c[k].length > 10, `${c.id}.${k}`);
    assert.ok(c.links.length >= 1, `${c.id} links`);
    for (const l of c.links) assert.ok(/^(https:\/\/github\.com\/yoyoblair333-wq\/clarke-validator-kit\/tree\/main\/research\/[a-z0-9-]+|[a-z-]+\.html)$/.test(l.href), l.href);
  }
});

test('links to the dashboard\'s own pages point at pages that exist', () => {
  const pages = [...R.CRITERIA, ...R.ROADMAP].flatMap((c) => c.links).map((l) => l.href).filter((h) => !h.startsWith('http'));
  for (const p of new Set(pages)) assert.ok(existsSync(new URL(`../src/${p}`, import.meta.url)) || existsSync(new URL(`../src/pages/${p}`, import.meta.url)), p);
});

test('wording: no dollar values and no pass/fail language', () => {
  const text = JSON.stringify([R.CRITERIA, R.ROADMAP, R.LEVELS]);
  assert.ok(!/\$|USD|dollar/i.test(text), 'no dollar values');
  assert.ok(!/\b(fail(ed|s)?|pass(ed)?|grade [A-F])\b/i.test(text.replace(/passes one third|pass one third|to pass/g, '')), 'no pass/fail judgement');
});

// ---- staking side ---------------------------------------------------------------------------------------
test('stake today: owner-grouped Nakamoto, Gini and the unselectable validator left out', () => {
  // Selectable: A 300 + F 100 (same owner, 400), C 250, B 150+50 = 200, D 150; E (50, not selectable) is left out.
  // Owner shares 0.40 / 0.25 / 0.20 / 0.15 -> Nakamoto 1. Per validator 0.30 then 0.55 -> 2.
  // Gini of [150, 200, 250, 400]: 2*(150 + 400 + 750 + 1600)/(4*1000) - 5/4 = 0.2.
  const s = R.stakeNow(views().validators);
  for (const k of ['nakamoto', 'nakamotoValidators', 'owners', 'basis']) assert.equal(s[k], X.stake[k], k);
  near(s.gini, X.stake.gini); near(s.topShare, X.stake.topShare); near(s.total, X.stake.total);
});

test('stake today falls back to joined validators when none is selectable (a deployment in epoch 0)', () => {
  const vs = views().validators.map((v) => ({ ...v, selectable: false }));
  const s = R.stakeNow(vs);
  assert.equal(s.basis, 'joined'); assert.equal(s.validators, 6); near(s.total, 1050);
  assert.equal(R.stakeNow([]), null);
  const card = R.buildScorecard({ views: { epoch: 0, validators: vs } }).cards.find((c) => c.id === 'stake');
  assert.ok(card.secondary.some((t) => t.startsWith('No validator is selectable yet')));
});

test('per-epoch series from decoded staking events and strikes (hand-worked)', () => {
  // Epoch 5 is in progress and left out. Retention: e2 4/4, e3 4/5 (D missing), e4 4/4.
  // Strikes by recording epoch: D x3 in epoch 2, F in epoch 3; the outsider's strike is not this deployment's.
  // Stake before each prime (A deposited 200 at block 3900, so A had 100 before epoch 4's prime):
  //   e1 A100 B200 C250 D150 -> 250/700 = .357 -> 1; e2 O1(A+F)200 B200 C250 D150 -> .3125, .5625 -> 2;
  //   e3 O1 200 B200 C250 -> 250/650 = .385 -> 1; e4 O1 400 ... -> .40 -> 1.
  const owners = new Map(views().validators.map((v) => [v.addr, v.owner]));
  const s = R.epochSeries(stakingEvents(), strikeEvents(), { currentEpoch: FX.currentEpoch, owners, validators: views().validators, deploymentValidators: new Set(views().validators.map((v) => v.addr)) });
  assert.deepEqual(s, X.series);
});

test('series: without views the stake trend is empty but the rest still computes; an outsider strike is ignored', () => {
  const s = R.epochSeries(stakingEvents(), strikeEvents(), {});
  assert.equal(s.length, 4); // no prime for epoch 5 yet
  assert.ok(s.every((r) => r.stakeNakamoto === null));
  assert.deepEqual(s.map((r) => r.strikes), [0, 3, 1, 0]);
});

test('series keeps only the last TREND_EPOCHS completed epochs and still has a retention value for the first', () => {
  const evs = []; for (let e = 1; e <= 20; e++) for (const v of ['0x01', '0x02']) evs.push({ e: 'Prime', epoch: e, v, b: e * 10, i: 0 });
  const s = R.epochSeries(evs, [], { currentEpoch: 21 });
  assert.equal(s.length, R.TREND_EPOCHS); assert.equal(s[0].epoch, 20 - R.TREND_EPOCHS + 1); assert.equal(s[0].retention, 1);
});

// ---- consensus side --------------------------------------------------------------------------------------
test('consensus metrics come from the consensus page\'s own aggregate() (hand-worked window)', () => {
  const cm = R.consensusMetrics(consensusAgg());
  // Reveals 5 + 12 + 12 + 5 = 34, one timeout -> 33/34. Acceptance 11, 30, 60, 100 s -> p50 30, p90 100 (nearest rank).
  assert.equal(cm.reveals, X.uptime.reveals); near(cm.uptime, X.uptime.value);
  assert.equal(cm.accept.p50, X.acceptance.p50); assert.equal(cm.accept.p90, X.acceptance.p90); assert.equal(cm.accept.n, X.acceptance.n);
  assert.equal(cm.finality.p50, X.acceptance.finalityP50); // 1911 - 100
  // Two appeals on four accepted transactions: one changed (1 -> 2), one kept.
  assert.equal(cm.outcomes.changed, X.overturn.changed); assert.equal(cm.outcomes.kept, X.overturn.kept); assert.equal(cm.outcomes.open, X.overturn.open);
  near(cm.overturnShare, X.overturn.value); near(cm.appealRate, X.overturn.appealRate);
  // Leader slots: L1 3, L2 1, L3 1 -> 3/5 = 0.6 > 1/3 -> 1; one leader timeout in five activations.
  assert.equal(cm.leaderNakamoto, X.leader.value); assert.equal(cm.leaderSlots, X.leader.slots); near(cm.leaderTopShare, X.leader.topShare); near(cm.leaderTimeoutRate, X.leader.leaderTimeoutRate);
  assert.equal(R.consensusMetrics(null), null);
});

// ---- the scorecard -----------------------------------------------------------------------------------------
test('full scorecard: values, displays, scores, levels and the overall score (hand-worked)', () => {
  const sc = R.buildScorecard(fullInput());
  const c = Object.fromEntries(sc.cards.map((k) => [k.id, k]));
  assert.equal(sc.cards.length, 10);
  assert.equal(c.stake.display, X.stake.display); assert.equal(c.stake.score, 0);
  assert.equal(c.operators.value, X.operators.value); assert.equal(c.operators.score, 0); // 4 is below the bar's start of 5
  near(c.retention.value, X.retention.value); assert.equal(c.retention.score, X.retention.score); assert.equal(c.retention.level.label, X.retention.level); assert.equal(c.retention.display, X.retention.display);
  near(c.strikes.value, X.strikes.value); assert.equal(c.strikes.score, X.strikes.score); assert.equal(c.strikes.display, X.strikes.display);
  assert.ok(c.strikes.secondary.includes('4 strikes over 18 validator-epochs (epochs 1–4)')); assert.ok(c.strikes.secondary.includes('1 ban in the same epochs'));
  // Small samples are shown but not scored.
  assert.equal(c.uptime.display, X.uptime.display); assert.equal(c.uptime.score, null); assert.equal(c.uptime.rawScore, X.uptime.rawScore); assert.equal(c.uptime.level.label, X.uptime.level);
  assert.equal(c.acceptance.display, X.acceptance.display); assert.equal(c.acceptance.score, null);
  assert.equal(c.overturn.display, X.overturn.display); assert.equal(c.overturn.score, null);
  assert.equal(c.leader.value, X.leader.value); assert.equal(c.leader.score, null);
  // Research cards: 52 of 52 covered; 208 of 212 references work -> (0.98113 - 0.8) / 0.2 = 90.6 -> 91.
  assert.equal(c.fees.display, X.fees.display); assert.equal(c.fees.score, X.fees.score); assert.equal(c.fees.level.label, 'At goal');
  near(c.docs.value, X.docs.value); assert.equal(c.docs.score, X.docs.score); assert.equal(c.docs.display, X.docs.display);
  // Overall: (0 + 0 + 96 + 0 + 100 + 91) / 6 = 47.8 -> 48; live (0+0+96+0)/4 = 24; research (100+91)/2 = 95.5 -> 96.
  for (const k of ['score', 'scored', 'atGoal', 'live', 'research']) assert.equal(sc.overall[k], X.overall[k], `overall.${k}`);
  assert.equal(sc.overall.level.label, 'Making progress');
  assert.deepEqual(sc.overall.pending, ['uptime', 'acceptance', 'overturn', 'leader']);
  assert.match(R.summaryText(sc), /^Bradbury is 48% of the way to its mainnet goals across 6 measured criteria, already at goal on fee-estimate reliability\.$/);
});

test('trends: per-epoch sparklines where two points exist, an explanation where they do not', () => {
  const c = Object.fromEntries(R.buildScorecard(fullInput()).cards.map((k) => [k.id, k]));
  assert.deepEqual(c.stake.trend.points.map((p) => p.y), [1, 2, 1, 1]);
  assert.deepEqual(c.operators.trend.points.map((p) => p.y), [4, 4, 3, 4]);
  assert.deepEqual(c.strikes.trend.points.map((p) => p.y), [0, 60, 25, 0]);
  assert.equal(c.strikes.trend.lowerIsBetter, true); assert.equal(c.retention.trend.fmt, 'pct');
  // The consensus window has one populated 30-minute period, so no time trend yet.
  assert.equal(c.uptime.trend, null); assert.match(c.uptime.trendNote, /two periods/);
  assert.equal(c.leader.trend, null); assert.match(c.leader.trendNote, /Not tracked over time/);
  assert.equal(c.fees.trend, null); assert.match(c.fees.trendNote, /One study so far/);
});

test('partial data: nothing loaded yet still renders ten cards, scores only the cited studies, no overall score', () => {
  const sc = R.buildScorecard({});
  assert.equal(sc.cards.length, 10);
  assert.equal(sc.overall.score, null); assert.equal(sc.overall.level.label, 'Gathering data'); assert.equal(sc.overall.scored, 2);
  for (const c of sc.cards.filter((k) => k.source === 'live')) { assert.equal(c.score, null, c.id); assert.equal(c.display, '–'); assert.ok(c.note.length > 0, c.id); }
  assert.equal(sc.cards.find((k) => k.id === 'uptime').note, 'Waiting for the consensus scan.');
  assert.match(R.summaryText(sc, 'Clarke'), /^Clarke: the scorecard is still gathering data \(2 of 10/);
});

test('partial data: an empty deployment (no validator joined, epoch 0) is "gathering data", not scored as zero', () => {
  const sc = R.buildScorecard({ dep: 'clarke', views: { epoch: 0, validators: [] }, stakingEvents: [], strikes: [] });
  const c = Object.fromEntries(sc.cards.map((k) => [k.id, k]));
  assert.equal(c.operators.score, null); assert.equal(c.operators.note, 'No validator has joined this deployment yet.');
  assert.equal(c.stake.note, 'No validator holds stake on this deployment yet.');
  assert.equal(sc.overall.score, null); assert.equal(sc.overall.scored, 2);
});

test('partial data: staking side only (consensus scan still running) scores the staking cards', () => {
  const sc = R.buildScorecard({ ...fullInput(), consensus: null });
  assert.equal(sc.overall.scored, 6); assert.equal(sc.overall.score, 48);
  assert.equal(sc.cards.find((k) => k.id === 'acceptance').note, 'Waiting for the consensus scan.');
});

test('partial data: an empty consensus window explains itself instead of showing zeros', () => {
  const time = new C.TimeIndex();
  const agg = C.aggregate([], { time, fromTs: 0, toTs: 3600, bucketSec: 1800 });
  const c = Object.fromEntries(R.buildScorecard({ consensus: agg, windowLabel: '6 hours' }).cards.map((k) => [k.id, k]));
  assert.equal(c.uptime.note, 'No revealed votes in the last 6 hours yet.');
  assert.equal(c.overturn.note, 'No transaction accepted in the last 6 hours yet.');
  assert.equal(c.leader.note, 'No leader activation in the last 6 hours yet.');
  assert.equal(c.acceptance.note, 'Waiting for block timestamps of accepted transactions.');
});

test('a healthy network reaches "At goal" on the live criteria', () => {
  // 60 selectable validators of equal stake, each its own operator, all primed in epochs 1-6 with no strikes.
  const vs = Array.from({ length: 60 }, (_, k) => ({ addr: '0x' + (k + 1).toString(16).padStart(40, '0'), owner: '0x' + (k + 1001).toString(16).padStart(40, '0'), vStake: G(100), dStake: 0n, selectable: true }));
  const evs = []; for (let e = 1; e <= 6; e++) { evs.push({ e: 'Epoch', epoch: e, b: e * 100, i: 0 }); for (const v of vs) evs.push({ e: 'Prime', epoch: e, v: v.addr, b: e * 100 + 50, i: 1, vR: 0n, dR: 0n }); }
  const c = Object.fromEntries(R.buildScorecard({ views: { epoch: 7, validators: vs }, stakingEvents: evs, strikes: [] }).cards.map((k) => [k.id, k]));
  assert.equal(c.stake.value, 21); // 21/60 = .35 > 1/3
  for (const id of ['stake', 'operators', 'retention', 'strikes']) assert.equal(c[id].level.label, 'At goal', id);
  near(c.stake.secondary.length, 3); assert.equal(c.stake.secondary[0], 'Gini 0.00 across 60 operators');
});

test('display formatting', () => {
  assert.equal(R.fmtSec(17), '17 s'); assert.equal(R.fmtSec(1830), '30.5 min'); assert.equal(R.fmtSec(9000), '2.5 h'); assert.equal(R.fmtSec(null), '–');
  assert.equal(R.fmtPct(0.98765, 2), '98.77%'); assert.equal(R.fmtPct(null), '–'); assert.equal(R.fmtInt(12345.4), '12,345');
});

// ---- cited research numbers ------------------------------------------------------------------------------------
const KITDIR = new URL('../../kit/research/', import.meta.url);
test('cited numbers match the kit studies (skipped when the kit is not checked out next to this repo)', { skip: !existsSync(KITDIR) }, () => {
  const fee = readFileSync(new URL('fee-estimate-accuracy/README.md', KITDIR), 'utf8');
  assert.match(fee, /Targeted sends that exceeded their execution budget \| \*\*0\*\* \| 52 \|/);
  assert.match(fee, /within 0\.0051%/); assert.match(fee, /0\.09% short; accepted anyway, 72 Gwei uncollected\*\* \| 3 of 3/); assert.match(fee, /1,267 to 1,272/);
  assert.match(fee, /69 finalized studionet transactions/);
  const docs = readFileSync(new URL('docs-vs-code/README.md', KITDIR), 'utf8');
  assert.match(docs, /Verified discrepancies \| \*\*21\*\*/); assert.match(docs, /high \/ medium \/ low \| \*\*3 \/ 7 \/ 11\*\*/);
  assert.match(docs, /CLI command lines in docs prose that were checked \/ that fail \| 165 \/ 4/);
  assert.match(docs, /genlayer-js client methods named in docs \/ missing in 2\.2\.0 \| 19 \/ 0/);
  assert.match(docs, /genlayer-py client methods named in docs \/ missing in 0\.19\.2 \| 28 \/ 0/);
  assert.match(docs, /Areas confirmed correct \| 16/);
  const up = readFileSync(new URL('upgrade-keys/README.md', KITDIR), 'utf8'); assert.match(up, /For 23 of the 30 \(77%\)/);
  const timing = readFileSync(new URL('consensus-timing/README.md', KITDIR), 'utf8'); assert.match(timing, /36 seconds at the 90th percentile/);
  const fh = readFileSync(new URL('full-history/README.md', KITDIR), 'utf8'); assert.match(fh, /network rate of 1\.2%/);
});
