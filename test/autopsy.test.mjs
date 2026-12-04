// Unit tests for Transaction Autopsy (src/autopsy/core.mjs).
// Run: npm test     (node --test, no network needed)
// Studionet: 13 real transactions captured from https://studio.genlayer.com/api by scripts/capture-autopsy-fixtures.mjs
// (test/fixtures/autopsy-studionet.json). Expected timelines and verdicts below were worked out by hand from those
// records (round labels, vote lists and monitoring timestamps are quoted in the comments).
// Chain 4221: the RPC is not reachable from the build machine, so the Bradbury and Clarke cases are SYNTHETIC: logs,
// receipts and eth_call answers are encoded with viem from the genlayer-js 2.2.0 ABIs exactly as a node returns them,
// served by a fake JSON-RPC endpoint through the real paced client (createRpc).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, pad, toHex, parseEther, decodeFunctionData } from 'viem';
import { abi as GLABI } from 'genlayer-js';
import { testnetBradbury, testnetClarke } from 'genlayer-js/chains';
import * as A from '../src/autopsy/core.mjs';
import * as K from '../src/contracts/core.mjs';

const FX = JSON.parse(readFileSync(new URL('./fixtures/autopsy-studionet.json', import.meta.url)));
const studio = (h) => { const t = FX.txs[h]; assert.ok(t, `fixture has ${h}`); return A.analyzeStudio(t, { code: FX.codes[t.to_address] ?? null }); };
const H = {
  stall: '0x2318af5be292cb88d6f9f29011a427fec6512f476a2fffef051980948061ed36',
  ok: '0x6f3f7153ac8cece18840429357b47081c7d34f172f8126d446ee19ca01c86f64',
  rotated: '0x34c4586cd46a96482b3a3a4dd19c90bdc2d8fe782423990fb86dc30dce3303c2',
  overturned: '0xe748d7d39bfe2b74e508ea7efffae6c1f69661ad35cda677c7d92e1abf0219f9',
  kept: '0xc30c2a95e14230bf5b48d96c744eb929cb7e9a23a2084bee837c05156a40395d',
  rescued: '0x327471189473e4bf4d562b488914a115da953ca22568f876c188830135d8071c',
  leaderTimeout: '0x5967ee9d933c3f4ee5b9e0cbfd9a81b4bb62e893a23191a342e4ba45b2d823cd',
  rollback: '0x22565a583d58ad94e9dfebe77ad9bddde9e5df80101dbec8a8a7c978f20bf202',
  sameOutput: '0x8e4947d3404ea5974d3116d5f21b351ac4925ad1440061bc65ac785b5e8bd0c2',
  leaderAppealFailed: '0x4e9ad36ffc51dbe1d7bd8f82f7575db2127ec3856190be498e4327ac69ebf73e',
  validatorsTimeout: '0x4229dfd78872f8f78b77c1ed1135dc005a0d316ecaf4fe38f32aa24fcc2c541b',
  refunded: '0xcff06f6f9ee8913b8f43d2321814d354b4e2cfae6b0e9c15939bc602ea8c42a4',
  deploy: '0xe08ff506baf0268e74289cb45359d09148aa76545da7e180ce3d1b503dcfb234',
};
const tallies = (m) => m.rounds.map((r) => Object.fromEntries(Object.entries(r.tally).filter(([, n]) => n)));

// ------------------------------------------------------------------------------------------------
// Input
// ------------------------------------------------------------------------------------------------
test('parseInput: bare hashes, this page\'s links, explorer links, and helpful errors', () => {
  const h = H.stall;
  assert.deepEqual(A.parseInput(`  ${h.toUpperCase().replace('0X', '0x')} `), { hash: h, net: null, error: null });
  assert.deepEqual(A.parseInput(`https://yoyoblair333-wq.github.io/clarke-network-dashboard/autopsy.html?tx=${h}&net=studionet`), { hash: h, net: 'studionet', error: null });
  assert.equal(A.parseInput(`https://explorer-studio.genlayer.com/tx/${h}`).net, 'studionet');
  assert.equal(A.parseInput(`https://scan.testnet-chain.genlayer.com/tx/${h}`).net, 'chain');
  assert.deepEqual(A.parseInput(`explorer.html#/gltx/${h}/clarke`), { hash: h, net: 'clarke', error: null });
  assert.match(A.parseInput('0x1234').error, /4 hex characters after 0x; a transaction hash has 64/);
  assert.match(A.parseInput('0x22Eda431B7fBC1216baE3b077a78c973a8719c58').error, /address/);
  assert.match(A.parseInput('').error, /Paste a transaction hash/);
  assert.match(A.parseInput('hello').error, /No hex hash/);
  assert.deepEqual(A.lookupOrder('auto'), ['studionet', 'bradbury', 'clarke']);
  assert.deepEqual(A.lookupOrder('chain'), ['bradbury', 'clarke']);
  assert.deepEqual(A.lookupOrder('clarke'), ['clarke']);
});

test('formatting helpers: base units, ratios and durations never print money', () => {
  assert.equal(A.baseUnits('319184000000000'), '3.19 × 10¹⁴');
  assert.equal(A.baseUnits('79864000000000'), '7.98 × 10¹³');
  assert.equal(A.baseUnits(parseEther('7').toString()), '7 × 10¹⁸');
  assert.equal(A.baseUnits(1400), '1,400');
  assert.equal(A.ratio('319184000000000', '79864000000000'), 3.996); // 319184 / 79864 = 3.9966, kept to 3 decimals (floor)
  assert.equal(A.duration(600.24), '10 min'); assert.equal(A.duration(4), '4.0 s'); assert.equal(A.duration(191), '3 min 11 s'); assert.equal(A.duration(7260), '2 h 1 min');
  // Our own words (verdicts, fee lines, step titles) never carry a currency; contract data may (the benchmark text mentions $412 million).
  for (const h of Object.values(H)) { const m = studio(h); assert.doesNotMatch(JSON.stringify([m.verdict, m.fees, m.steps.map((s) => s.title)]), /\$\s?\d|USD|dollar/i, `no money values in ${h}`); }
});

// ------------------------------------------------------------------------------------------------
// Studionet: hand-worked timelines and verdicts
// ------------------------------------------------------------------------------------------------
test('studionet: free-text summary under strict_eq stalls for four rounds (STALLED_FREE_TEXT)', () => {
  const m = studio(H.stall);
  // R0 Leader Rotation votes [agree(leader self), idle, disagree, disagree, disagree]; R1-R3 3 disagree + 2 idle each.
  assert.deepEqual(m.rounds.map((r) => r.label), ['Leader Rotation', 'Leader Rotation', 'Leader Rotation', 'Undetermined']);
  assert.deepEqual(m.rounds.map((r) => r.kind), ['first', 'rotation', 'rotation', 'rotation']);
  assert.deepEqual(tallies(m), [{ agree: 1, disagree: 3, idle: 1 }, { disagree: 3, idle: 2 }, { disagree: 3, idle: 2 }, { disagree: 3, idle: 2 }]);
  assert.equal(m.rounds[0].leader.addr, '0x813890bc5bedeb4f5437570962379f04738f18cb');
  assert.equal(m.rounds[0].leader.model, 'policy:prd-claude-sonnet-5.5');
  assert.match(m.rounds[0].leader.output.text, /^Northwind Labs reported third-quarter revenue of \$412 million/);
  assert.equal(m.method, 'summarize'); assert.match(m.signature, /^summarize\("Northwind Labs said/); assert.match(m.signature, /"strict"\)$/);
  assert.ok(m.principles.method.includes('strict_eq'), 'strict_eq reachable from summarize()');
  // Fee: executionConsumed 319,184×10⁹ over the first leader execution's 79,864×10⁹ = 3.996 rounds.
  assert.equal(m.fees.total, '319184000000000'); assert.equal(m.fees.oneRound, '79864000000000'); assert.equal(m.fees.ratio, 3.996); assert.equal(m.fees.executions, 4);
  // Timing: created 1796351677, decided (materializedAt) 1796351868 = 191 s, FINALIZED 1796351898.15.
  assert.equal(m.times.created, 1796351677); assert.equal(m.times.decided, 1796351868);
  const v = m.verdict;
  assert.equal(v.code, 'STALLED_FREE_TEXT'); assert.equal(v.headline, 'Stalled on free AI text');
  assert.match(v.text, /three different versions in four rounds/);
  assert.match(v.text, /strict_eq is one of the principles reachable from summarize\(\)/);
  assert.match(v.text, /Final 30 s later/);
  assert.deepEqual(v.links.map((l) => l.href.split('/').pop()), ['studio-validators', 'preflight', 'equivalence-benchmark']);
  // Timeline: submitted, activated, then per round (rotation), proposal, commits, reveals, decision; finalized last.
  assert.deepEqual(m.steps.map((s) => s.kind), ['submitted', 'activated', 'proposal', 'commits', 'reveals', 'decision',
    'rotation', 'proposal', 'commits', 'reveals', 'decision', 'rotation', 'proposal', 'commits', 'reveals', 'decision',
    'rotation', 'proposal', 'commits', 'reveals', 'decision', 'finalized']);
  const ts = m.steps.map((s) => s.t).filter((x) => x != null);
  assert.deepEqual(ts, [...ts].sort((a, b) => a - b), 'timeline is in time order');
});

test('studionet: accepted in round 1, with two seats stopped early (ACCEPTED)', () => {
  const m = studio(H.ok);
  assert.deepEqual(tallies(m), [{ agree: 3, idle: 2 }]); // [agree, agree, agree, idle, idle]
  assert.equal(m.verdict.code, 'ACCEPTED');
  // created 1796351643 -> ACCEPTED materialized 1796351663 = 20 s; FINALIZED 1796351695.32 = 32 s later.
  assert.equal(m.verdict.text, 'Accepted 20 s after submission: 3 of 3 finished votes agreed with the leader\'s result (2 more were stopped early once the majority was certain). Final 32 s later, when the appeal window closed.');
  assert.equal(m.fees.ratio, 1); assert.equal(m.fees.oneRound, '78672000000000');
  const idle = m.rounds[0].votes.filter((x) => x.vote === 'idle');
  assert.equal(idle.length, 2); assert.ok(idle.every((x) => x.cancelled && x.note === 'stopped early: the majority was already decided'));
  assert.ok(m.rounds[0].votes.every((x) => x.model), 'every seat carries a model label');
});

test('studionet: one rotation, then accepted (ROTATED_THEN_ACCEPTED)', () => {
  const m = studio(H.rotated);
  assert.deepEqual(m.rounds.map((r) => r.label), ['Leader Rotation', 'Accepted']);
  assert.deepEqual(tallies(m), [{ agree: 1, disagree: 3, idle: 1 }, { agree: 3, idle: 2 }]);
  assert.equal(m.verdict.code, 'ROTATED_THEN_ACCEPTED'); assert.equal(m.verdict.headline, 'Accepted after 1 rotation');
  assert.match(m.verdict.text, /^Validators rejected the first leader's result, then accepted the second leader's: 3 of 3 finished votes agreed/);
  assert.equal(m.fees.ratio, 1.999); // 157,344 / 78,676
});

test('studionet: validator appeal overturns an accepted result, then a new proposal is accepted (APPEAL_OVERTURNED)', () => {
  const m = studio(H.overturned);
  // R0 Accepted (5 agree); R1 Validator Appeal Successful, no leader, 6 disagree + 1 idle; R2 Accepted, 12 agree + 7 idle.
  assert.deepEqual(m.rounds.map((r) => r.kind), ['first', 'validator-appeal', 'reproposal']);
  assert.deepEqual(tallies(m), [{ agree: 5 }, { disagree: 6, idle: 1 }, { agree: 12, idle: 7 }]);
  assert.equal(m.appeals.length, 1);
  const a = m.appeals[0];
  assert.deepEqual({ kind: a.kind, before: a.before, outcome: a.outcome, bond: a.bond, payout: a.payout, panel: a.panel, appellant: a.appellant },
    { kind: 'validator', before: 'Accepted', outcome: 'overturned', bond: 1400, payout: 3500, panel: 7, appellant: '0x148dfebae636bce914aa393b791420bec19f1d0e' });
  assert.equal(m.verdict.code, 'APPEAL_OVERTURNED');
  assert.equal(m.verdict.text, 'The first decision (accepted) was appealed by 0x148d…1d0e; a fresh panel of 7 rejected that decision (6 disagree, 1 stopped early). A new leader then re-ran it and the transaction was accepted. The appellant got 3,500 units back for a bond of 1,400 units (2.5×). Final 32 s later, when the appeal window closed.');
  assert.deepEqual(m.steps.map((s) => s.kind), ['submitted', 'activated', 'proposal', 'commits', 'reveals', 'decision', 'appeal', 'commits', 'reveals', 'decision', 'rotation', 'proposal', 'commits', 'reveals', 'decision', 'finalized']);
  assert.equal(m.steps.find((s) => s.kind === 'rotation').title, 'New proposal after the appeal');
  assert.deepEqual(m.fees.timeUnits.map((x) => x.units), [0, 1200, 2500]);
  assert.ok(m.verdict.links.some((l) => l.href === 'appeals.html'));
});

test('studionet: validator appeal fails and the bond is forfeited (APPEAL_KEPT)', () => {
  const m = studio(H.kept);
  assert.deepEqual(tallies(m), [{ agree: 3, idle: 2 }, { agree: 4, idle: 3 }]);
  assert.equal(m.verdict.code, 'APPEAL_KEPT');
  assert.equal(m.verdict.text, '0x148d…1d0e appealed the accepted decision; a fresh panel of 7 upheld it (4 agree, 3 stopped early). The original outcome (accepted) stands and the bond was forfeited to the validators. Final 17 s later, when the appeal window closed.');
});

test('studionet: undetermined, rescued by a leader appeal (APPEAL_OVERTURNED, leader kind)', () => {
  const m = studio(H.rescued);
  assert.deepEqual(m.rounds.map((r) => r.kind), ['first', 'leader-appeal']);
  assert.deepEqual(tallies(m), [{ disagree: 4, idle: 1 }, { agree: 6, idle: 5 }]);
  assert.equal(m.appeals[0].kind, 'leader'); assert.equal(m.appeals[0].before, 'Undetermined');
  assert.equal(m.verdict.code, 'APPEAL_OVERTURNED');
  assert.match(m.verdict.text, /^The first decision \(undetermined\) was appealed by 0x148d…1d0e; a new leader re-ran it and 6 of 11 seats accepted the result \(6 agree, 5 stopped early\)\. The appellant got 5,750 units back for a bond of 2,300 units \(2\.5×\)\./);
});

test('studionet: leader appeal fails, still undetermined (APPEAL_KEPT, leader kind)', () => {
  const m = studio(H.leaderAppealFailed);
  assert.deepEqual(tallies(m), [{ disagree: 3, idle: 2 }, { disagree: 6, idle: 5 }]);
  assert.equal(m.verdict.code, 'APPEAL_KEPT');
  assert.match(m.verdict.text, /a new leader re-ran it with 11 seats and it still did not reach agreement \(6 disagree, 5 stopped early\)\. The original outcome \(undetermined\) stands and the bond was forfeited/);
});

test('studionet: leader timeout after 600 s; a later appeal is refunded (LEADER_TIMEOUT)', () => {
  const a = studio(H.leaderTimeout);
  // PROPOSING 1796352441.41 -> LEADER_TIMEOUT 1796353041.65 = 600.24 s.
  assert.equal(a.verdict.code, 'LEADER_TIMEOUT');
  assert.match(a.verdict.text, /^The leader ran for 10 min and never produced a result, so validators had nothing to vote on\./);
  assert.deepEqual(a.steps.map((s) => s.kind), ['submitted', 'activated', 'proposal', 'finalized']);
  assert.equal(a.steps[2].title, 'Leader timed out');
  assert.equal(a.fees.oneRound, null, 'a timed-out leader leaves no receipt fee to measure a round by');
  const b = studio(H.refunded);
  assert.equal(b.verdict.code, 'LEADER_TIMEOUT');
  assert.deepEqual(b.refundedAppeals, [{ amount: 1100 }]);
  assert.match(b.verdict.text, /no committee could be formed for it and its bond was refunded/);
});

test('studionet: validators timeout (VALIDATORS_TIMEOUT) and the same-input stall (STALLED)', () => {
  const v = studio(H.validatorsTimeout);
  assert.deepEqual(tallies(v), [{ timeout: 3, idle: 2 }]);
  assert.equal(v.verdict.code, 'VALIDATORS_TIMEOUT');
  assert.match(v.verdict.text, /but 3 of 5 seats ran out of time re-running it/);
  const s = studio(H.sameOutput);
  assert.deepEqual(tallies(s), [{ disagree: 3, idle: 2 }, { disagree: 3, idle: 2 }, { disagree: 3, idle: 2 }]);
  assert.equal(s.verdict.code, 'STALLED'); // short random outputs (not free text), all different
  assert.match(s.verdict.text, /^Validators re-ran it three times and no result won a majority \(last round: 3 disagree\)\. The leaders' outputs also differed \(three distinct in three rounds\)\./);
  assert.deepEqual(s.principles.method, ['custom validator']);
});

test('studionet: consensus agreed on a rollback (AGREED_ON_ERROR) and a deployment', () => {
  const m = studio(H.rollback);
  assert.equal(m.finalOutput.status, 'rollback'); assert.equal(m.finalOutput.text, '[EXPECTED] that transaction already settled an order');
  assert.equal(m.verdict.code, 'AGREED_ON_ERROR');
  assert.match(m.verdict.text, /But the contract itself stopped \(rollback\) with "\[EXPECTED\] that transaction already settled an order", so no state change was made\./);
  const d = studio(H.deploy);
  assert.equal(d.kind, 'deploy'); assert.equal(d.verdict.headline, 'Deployed in round 1');
  assert.match(d.verdict.text, /^Deployed 4\.0 s after submission: 3 of 3 finished votes agreed/); // created 1796356519, accepted 1796356523
});

test('studionet: every captured verdict still matches the one computed from the full live answer', () => {
  for (const [h, c] of Object.entries(FX.cases)) assert.equal(studio(h).verdict.code, c.verdict, `${h} (${c.why})`);
  for (const x of A.EXAMPLES.filter((e) => e.net === 'studionet')) assert.ok(FX.txs[x.hash], `example ${x.label} is in the fixture`);
  for (const x of A.EXAMPLES) assert.match(x.hash, /^0x[0-9a-f]{64}$/);
});

test('reachableSource follows a method into the helpers it calls', () => {
  const src = 'class C(gl.Contract):\n    @gl.public.write\n    def go(self, x):\n        return self._run(x)\n\n    def _run(self, x):\n        return gl.eq_principle.strict_eq(lambda: x)\n\n    def other(self):\n        return gl.eq_principle.prompt_comparative(f, principle="p")\n';
  const p = A.principlesFrom(src, 'go');
  assert.deepEqual(p.method, ['strict_eq']); assert.deepEqual(p.contract.sort(), ['comparative', 'strict_eq']);
  assert.equal(A.principlesFrom(null, 'go'), null);
});

// ------------------------------------------------------------------------------------------------
// Chain 4221: synthetic node
// ------------------------------------------------------------------------------------------------
const MAIN_ABI = testnetBradbury.consensusMainContract.abi;
const evAbi = (name) => { const x = MAIN_ABI.find((i) => i.type === 'event' && i.name === name); assert.ok(x, `ABI has ${name}`); return x; };
const addr = (s) => '0x' + s.toLowerCase().padStart(40, 'b2');
const TX_A = pad('0xa11ce', { size: 32, dir: 'right' }).toLowerCase(); // Bradbury: accepted, appealed and overturned, re-proposed, finalized
const TX_B = pad('0xb0b', { size: 32, dir: 'right' }).toLowerCase(); // Clarke: leader timeout, two rejected rounds, undetermined
const EVM_A = pad('0xe7e1', { size: 32 }).toLowerCase(); // the EVM transaction that finalized TX_A
const L1 = addr('1ead01'); const L2 = addr('1ead02'); const L3 = addr('1ead03'); const AP = addr('a99e11');
const V = Array.from({ length: 13 }, (_, k) => addr(`0a1${k.toString(16)}`));
const C = addr('c0ffee'); const SENDER = addr('5e0d');
const O = 800000; // scenario blocks are O + n, above the 695,000 scan floor
const TS0 = 1796000000; const tsOf = (b) => TS0 + (b - O) * 5; // 5 s blocks
const MAINS = { bradbury: testnetBradbury.consensusMainContract.address.toLowerCase(), clarke: testnetClarke.consensusMainContract.address.toLowerCase() };
let li = 0;
function rawLog(dep, name, args, block, withTs) {
  const item = evAbi(name);
  const indexed = Object.fromEntries(item.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
  const topics = encodeEventTopics({ abi: [item], eventName: name, args: indexed });
  const plain = item.inputs.filter((i) => !i.indexed);
  const data = plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x';
  return { address: MAINS[dep], topics, data, blockNumber: toHex(block), logIndex: toHex(li++), transactionHash: pad(toHex(block * 100 + li), { size: 32 }), ...(withTs ? { blockTimestamp: toHex(tsOf(block)) } : {}) };
}
function chainScenario() {
  li = 0; const logs = [];
  const A_ = (name, args, b) => logs.push(rawLog('bradbury', name, { txId: TX_A, ...args }, b, true));
  // TX_A (Bradbury, logs carry blockTimestamp)
  A_('NewTransaction', { recipient: C, activator: V[12] }, O + 1000);
  A_('TransactionActivated', { leader: L1 }, O + 1001);
  const c0 = [L1, V[0], V[1], V[2], V[3]];
  A_('TransactionReceiptProposed', { validators: c0 }, O + 1002);
  c0.forEach((v, k) => A_('VoteCommitted', { validator: v, isLastVote: k === 4 }, O + 1003));
  [[L1, 1], [V[0], 1], [V[1], 1], [V[2], 4], [V[3], 1]].forEach(([v, vt], k) => A_('VoteRevealed', { validator: v, voteType: vt, isLastVote: k === 4, result: k === 4 ? 1 : 0 }, O + 1004));
  A_('TransactionAccepted', {}, O + 1004);
  const panel = V.slice(4, 11);
  A_('AppealStarted', { appellant: AP, bond: parseEther('7'), validators: panel }, O + 1010);
  A_('ValidatorReplaced', { oldValidator: V[10], newValidator: V[11], validatorIndex: 6n }, O + 1010);
  const panelNow = [...V.slice(4, 10), V[11]];
  panelNow.forEach((v, k) => A_('VoteCommitted', { validator: v, isLastVote: k === 6 }, O + 1011));
  panelNow.forEach((v, k) => A_('VoteRevealed', { validator: v, voteType: k === 0 ? 1 : 4, isLastVote: k === 6, result: k === 6 ? 2 : 0 }, O + 1012));
  A_('TransactionActivated', { leader: L2 }, O + 1013);
  const c2 = [L2, V[0], V[1], V[4], V[5]];
  A_('TransactionReceiptProposed', { validators: c2 }, O + 1014);
  c2.forEach((v, k) => A_('VoteCommitted', { validator: v, isLastVote: k === 4 }, O + 1015));
  c2.forEach((v, k) => A_('VoteRevealed', { validator: v, voteType: 1, isLastVote: k === 4, result: k === 4 ? 1 : 0 }, O + 1016));
  A_('TransactionAccepted', {}, O + 1016);
  A_('AppealBondReturned', { appealer: AP, amount: parseEther('17.5') }, O + 1500);
  A_('TransactionFinalized', {}, O + 1500);
  // TX_B (Clarke, logs WITHOUT blockTimestamp: the page must read block headers)
  const B_ = (name, args, b) => logs.push(rawLog('clarke', name, { txId: TX_B, ...args }, b, false));
  B_('NewTransaction', { recipient: C, activator: V[12] }, O + 2000);
  B_('TransactionActivated', { leader: L1 }, O + 2000);
  B_('TransactionLeaderTimeout', {}, O + 2010);
  B_('TransactionLeaderRotated', { newLeader: L2 }, O + 2010);
  const d1 = [L2, V[0], V[1], V[2], V[3]];
  B_('TransactionReceiptProposed', { validators: d1 }, O + 2012);
  [[L2, 1], [V[0], 1], [V[1], 4], [V[2], 4], [V[3], 4]].forEach(([v, vt], k) => B_('VoteRevealed', { validator: v, voteType: vt, isLastVote: k === 4, result: k === 4 ? 2 : 0 }, O + 2014));
  B_('TransactionLeaderRotated', { newLeader: L3 }, O + 2015);
  const d2 = [L3, V[0], V[1], V[2], V[3]];
  B_('TransactionReceiptProposed', { validators: d2 }, O + 2016);
  [[L3, 1], [V[0], 4], [V[1], 4], [V[2], 4], [V[3], 3]].forEach(([v, vt], k) => B_('VoteRevealed', { validator: v, voteType: vt, isLastVote: k === 4, result: k === 4 ? 2 : 0 }, O + 2018));
  B_('TransactionUndetermined', {}, O + 2018);
  B_('TransactionFinalized', {}, O + 2400);
  // Noise: another transaction's events on the same contract must be ignored.
  logs.push(rawLog('bradbury', 'TransactionAccepted', { txId: TX_B }, O + 1004, true));
  return logs;
}
const callData = (method, args = []) => GLABI.transactions.serialize([GLABI.calldata.encode(GLABI.calldata.makeCalldataObject(method, args, undefined)), false]);
function lightResult({ sender = SENDER, recipient = C, status = 7, result = 1, created, activationBlock = 0n, method = 'update' }) {
  const tx = {
    observedAt: 0n, sender, recipient, initialRotations: 2n, txSlot: 0n, createdTimestamp: BigInt(created), lastVoteTimestamp: BigInt(created + 20), randomSeed: pad('0x01', { size: 32 }),
    result, txExecutionHash: pad('0x02', { size: 32 }), txCalldata: method ? callData(method, ['x']) : '0x', eqBlocksOutputs: '0x', messages: [], queueType: 0, queuePosition: 0n, activator: V[12], lastLeader: L2,
    status, txId: TX_A, readStateBlockRange: { activationBlock, processingBlock: 0n, proposalBlock: 0n }, numOfRounds: 3n,
    lastRound: { round: 2n, leaderIndex: 0n, votesCommitted: 5n, votesRevealed: 5n, appealBond: 0n, rotationsLeft: 0n, result, validatorsCount: 5n }, consumedValidatorsCount: 0n,
  };
  return encodeFunctionResult({ abi: K.ABI.rounds, functionName: 'getStoredTransactionDataLight', result: tx });
}
const ZERO = '0x0000000000000000000000000000000000000000';
const SRC = 'class C(gl.Contract):\n    @gl.public.write\n    def update(self, x):\n        self.v = gl.eq_principle.strict_eq(lambda: gl.nondet.exec_prompt(x))\n';
function fakeNode({ logs = chainScenario(), head = O + 5000 } = {}) {
  const AM = { bradbury: addr('a3a301'), clarke: addr('a3a302') }; const BR = { bradbury: addr('b1601'), clarke: addr('b1602') };
  const DATA = { [K.DEPLOYMENTS.bradbury.data]: 'bradbury', [K.DEPLOYMENTS.clarke.data]: 'clarke' };
  const calls = []; const headers = [];
  const answer = (method, params) => {
    calls.push(method);
    switch (method) {
      case 'eth_blockNumber': return toHex(head);
      case 'eth_getBlockByNumber': { const b = parseInt(params[0], 16); headers.push(b); return b <= head ? { number: params[0], timestamp: toHex(tsOf(b)) } : null; }
      case 'eth_call': {
        const to = params[0].to.toLowerCase(); const data = params[0].data;
        if (DATA[to]) return encodeFunctionResult({ abi: K.ABI.data, functionName: 'addressManager', result: AM[DATA[to]] });
        const amDep = Object.keys(AM).find((k) => AM[k] === to);
        if (amDep) return encodeFunctionResult({ abi: K.ABI.am, functionName: 'getAddress', result: BR[amDep] });
        const brDep = Object.keys(BR).find((k) => BR[k] === to);
        if (brDep) {
          const id = decodeFunctionData({ abi: K.ABI.rounds, data }).args[0].toLowerCase();
          if (brDep === 'bradbury' && id === TX_A) return lightResult({ created: tsOf(O + 1000), activationBlock: BigInt(O + 1001) });
          if (brDep === 'clarke' && id === TX_B) return lightResult({ created: tsOf(O + 2000), status: 7, result: 2 }); // no activation block: found by time
          return lightResult({ sender: ZERO, recipient: ZERO, status: 0, result: 0, created: 0, method: null }); // UNINITIALIZED
        }
        throw Object.assign(new Error('execution reverted'), { code: 3 });
      }
      case 'eth_getTransactionReceipt': {
        if (params[0] !== EVM_A) return null;
        return { transactionHash: EVM_A, blockNumber: toHex(O + 1500), status: '0x1', logs: [rawLog('bradbury', 'TransactionFinalized', { txId: TX_A }, O + 1500, false)] };
      }
      case 'eth_getLogs': {
        const f = params[0]; const from = parseInt(f.fromBlock, 16); const to = parseInt(f.toBlock, 16);
        const addrs = [].concat(f.address).map((x) => x.toLowerCase()); const [t0, t1] = f.topics;
        return logs.filter((l) => { const b = parseInt(l.blockNumber, 16); return b >= from && b <= to && addrs.includes(l.address) && (!t0 || t0.includes(l.topics[0])) && (!t1 || t1.includes(l.topics[1])); });
      }
      case 'gen_getContractCode': return K.encodeCodeB64(SRC);
      default: throw new Error(`unexpected ${method}`);
    }
  };
  const fetchImpl = async (url, init) => { const q = JSON.parse(init.body); let body; try { body = { jsonrpc: '2.0', id: q.id, result: answer(q.method, q.params) }; } catch (e) { body = { jsonrpc: '2.0', id: q.id, error: { code: e.code ?? -32000, message: e.message } }; } return { status: 200, json: async () => body }; };
  const pauses = [];
  const rpc = A.createRpc({ url: 'https://rpc.test', fetchImpl, sleep: async (ms) => { pauses.push(ms); } });
  return { rpc, calls, headers, pauses };
}

test('chain: a Bradbury txId is found, scanned from its activation block and replayed (APPEAL_OVERTURNED)', async () => {
  const node = fakeNode(); const progress = [];
  const m = await A.autopsyChain(node.rpc, TX_A, A.CHAIN_DEPS, { onProgress: (p) => progress.push(p.phase) });
  assert.equal(m.net, 'bradbury'); assert.equal(m.id, TX_A); assert.equal(m.evmHash, null);
  assert.equal(m.status, 'FINALIZED'); assert.equal(m.method, 'update'); assert.equal(m.sender, SENDER); assert.equal(m.contract, C);
  // Rounds: proposal (L1, 4 agree + 1 disagree -> result 1), appeal (7 seats after V10 -> V11, 1 agree + 6 disagree -> 2), re-proposal (5 agree -> 1).
  assert.deepEqual(m.rounds.map((r) => r.kind), ['first', 'appeal', 'reproposal']);
  assert.deepEqual(m.rounds.map((r) => r.result), [1, 2, 1]);
  assert.deepEqual(m.rounds.map((r) => r.leader), [L1, null, L2]);
  assert.deepEqual(tallies(m), [{ agree: 4, disagree: 1 }, { agree: 1, disagree: 6 }, { agree: 5 }]);
  assert.ok(m.rounds[1].seated.includes(V[11]) && !m.rounds[1].seated.includes(V[10]), 'the replaced seat is refilled');
  // Steps in chain order (block, then log index); commits and reveals folded into one step per round.
  assert.deepEqual(m.steps.map((s) => `${s.block - O}:${s.kind}`), ['1000:submitted', '1001:activated', '1002:proposal', '1003:commits', '1004:reveals', '1004:decision',
    '1010:appeal', '1010:replace', '1011:commits', '1012:reveals', '1013:rotation', '1014:proposal', '1015:commits', '1016:reveals', '1016:decision', '1500:payout', '1500:finalized']);
  assert.deepEqual(m.steps.map((s) => s.t), m.steps.map((s) => tsOf(s.block)), 'times come from the logs\' blockTimestamp');
  assert.deepEqual(m.steps.map((s) => s.round), [null, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, null]);
  assert.equal(m.steps.find((s) => s.kind === 'appeal').text, `${A.short(AP)} appealed with a bond of 7 × 10¹⁸ base units; a panel of 7 validators votes.`);
  // Appeal: before 1 (Majority agree), after 2 (Majority disagree) -> overturned; bond 7 GEN returned as 17.5 (2.5×).
  assert.deepEqual(m.appeals.map((a) => [a.before, a.after, a.outcome]), [['Majority agree', 'Majority disagree', 'overturned']]);
  assert.equal(m.verdict.code, 'APPEAL_OVERTURNED');
  // Submitted b1000, last decision b1016 (16 blocks = 80 s), finalized b1500 (484 blocks = 2,420 s = 40 min 20 s).
  assert.equal(m.verdict.text, `The first decision (majority agree) was appealed by ${A.short(AP)}; a fresh panel of 7 rejected that decision (1 agree, 6 disagree). A new leader then re-ran it and the transaction was accepted. The appellant got 1.75 × 10¹⁹ base units back for a bond of 7 × 10¹⁸ base units (2.5×). Final 40 min 20 s later, when the appeal window closed.`);
  assert.deepEqual(m.fees.rounds, 3); assert.equal(m.fees.seats, 17); assert.equal(m.fees.appealRounds, 1);
  assert.deepEqual(m.principles.method, ['strict_eq']);
  // Activation block 1001 matched the record's time, so one header read anchored the scan; logs had timestamps.
  assert.deepEqual(node.headers, [O + 1001]);
  assert.ok(progress.includes('Checking the recorded activation block') && !progress.includes('Finding the block at the submission time'));
  assert.equal(m.blocks.scanned.from, O + 1001 - A.CHAIN_SCAN.before);
});

test('chain: an EVM hash resolves to the GenLayer transaction it finalized', async () => {
  const node = fakeNode();
  const m = await A.autopsyChain(node.rpc, EVM_A);
  assert.equal(m.id, TX_A); assert.equal(m.evmHash, EVM_A); assert.equal(m.net, 'bradbury');
  assert.equal(m.verdict.code, 'APPEAL_OVERTURNED');
  assert.deepEqual(node.calls.slice(0, 9), ['eth_call', 'eth_call', 'eth_call', 'eth_call', 'eth_call', 'eth_call', 'eth_getTransactionReceipt', 'eth_call', 'eth_blockNumber']);
});

test('chain: a Clarke stall with a leader timeout, found by time, block times from headers (STALLED)', async () => {
  const node = fakeNode();
  const m = await A.autopsyChain(node.rpc, TX_B);
  assert.equal(m.net, 'clarke');
  assert.deepEqual(m.rounds.map((r) => [r.kind, r.leader, r.result]), [['first', L2, 2], ['rotation', L3, 2]]);
  assert.deepEqual(tallies(m), [{ agree: 2, disagree: 3 }, { agree: 1, disagree: 3, timeout: 1 }]);
  assert.deepEqual(m.steps.map((s) => `${s.block - O}:${s.kind}`), ['2000:submitted', '2000:activated', '2010:timeout', '2010:rotation', '2012:proposal', '2014:reveals', '2015:rotation', '2016:proposal', '2018:reveals', '2018:decision', '2400:finalized']);
  assert.equal(m.leaderTimeouts, 1); assert.equal(m.rotations, 2);
  // Set-up steps sit under the round they lead into: L1's activation, its timeout and the first rotation open round 1.
  assert.deepEqual(m.steps.map((s) => s.round), [null, 0, 0, 0, 0, 0, 1, 1, 1, 1, null]);
  assert.equal(m.verdict.code, 'STALLED');
  // Submitted b2000; Undetermined b2018 (90 s); finalized b2400 (382 blocks later = 1,910 s = 31 min 50 s).
  assert.equal(m.verdict.text, 'Validators re-ran it twice and no result won a majority (last round: 1 agree, 3 disagree, 1 timeout). Leader outputs are not in chain events; preflight can test the contract directly. Final 31 min 50 s later, when the appeal window closed.');
  assert.ok(m.verdict.notes.includes('One leader timed out before proposing, so leadership rotated.'));
  // No activation block in the record: the block at the creation time was found by search, then each event block's header read once.
  assert.ok(m.steps.every((s) => s.block == null || s.t === tsOf(s.block)));
  for (const b of [2000, 2010, 2012, 2014, 2015, 2016, 2018, 2400]) assert.ok(node.headers.includes(O + b), `header ${b} read`);
});

test('chain: an unknown hash returns null after checking both deployments and the receipt', async () => {
  const node = fakeNode();
  assert.equal(await A.autopsyChain(node.rpc, pad('0xdead', { size: 32 })), null);
  assert.ok(node.calls.includes('eth_getTransactionReceipt'));
});

test('chain: requests are paced one at a time, 250 ms apart (at most 240 a minute, under the RPC\'s 300)', async () => {
  const node = fakeNode();
  await A.autopsyChain(node.rpc, TX_B);
  assert.ok(node.pauses.length >= 10);
  assert.ok(node.pauses.every((ms) => ms >= 250), 'never faster than 250 ms between requests');
  assert.ok(60000 / 250 <= 300);
});

test('blockAtTime finds the last block at or before a time on irregular block spacing', async () => {
  const times = []; let t = 1000; for (let b = 0; b <= 100000; b++) { times.push(t); t += b % 7 === 0 ? 12 : b % 5 === 0 ? 1 : 4; }
  const getTs = async (b) => times[b];
  for (const target of [1000, 1005, 150000, 222222, times[99999] + 1, times[100000]]) {
    const { block, reads } = await A.blockAtTime(getTs, { ts: target, head: 100000, headTs: times[100000], floor: 0, floorTs: 1000, budget: 60 });
    assert.ok(times[block] <= target && (block === 100000 || times[block + 1] > target), `target ${target}: block ${block}`);
    assert.ok(reads <= 60);
  }
});

test('chain: a transaction with no events in range is reported as in progress, with the gap named', () => {
  const m = A.analyzeChain({ dep: 'bradbury', txId: TX_A, events: [], rec: null });
  assert.equal(m.verdict.code, 'IN_PROGRESS');
  assert.ok(m.gaps.some((g) => /No consensus events/.test(g)));
});
