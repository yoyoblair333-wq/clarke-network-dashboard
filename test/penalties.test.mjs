// Unit tests for the Penalty and Tribunal Explorer (src/penalties/decode.mjs and core.mjs). Run: npm test (no network).
// Chain 4221: test/fixtures/penalties-chain.json, logs encoded with viem from the genlayer-networks f1f0c92 fragments
// (test/fixtures/make-penalties-chain.mjs): the 14 hand-worked cases and the negative controls fixed in the
// pre-registration (docs/PENALTY_EXPLORER.md), and one log of every decoded fragment on both deployments. Every log is
// also decoded by scripts/penalties_crosscheck.py (standard-library Python, its own Keccak) and by viem's decodeEventLog.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { toEventSelector, decodeEventLog } from 'viem';
import * as M from '../src/penalties/core.mjs';
import * as CH from '../src/chooser/core.mjs';
import * as CONS from '../src/consensus/core.mjs';
import * as VAL from '../src/validator/core.mjs';
import * as MSG from '../src/messages/core.mjs';

const FXURL = new URL('./fixtures/penalties-chain.json', import.meta.url);
const FX = JSON.parse(readFileSync(FXURL, 'utf8'));
const V = FX.validators; const T = FX.txIds;
const time = (b) => FX.baseTs + (b - FX.lo) * FX.secondsPerBlock;
const EVENTS = M.mergeEvents([], FX.scenario.map(M.decodeLog));
const run = (events, dep = 'clarke', o = {}) => M.analyse(events, { dep, headEpoch: FX.head[dep].epoch, viewDelay: FX.viewDelay, lo: FX.lo, time, ...o });
const A = run(EVENTS);
const lc = (s) => String(s).toLowerCase();

// ------------------------------------------------------------------------------------------------ provenance
test('fragments come from genlayer-networks f1f0c92: 12 tribunal, 2 main, 1 phases, 3 idleness, 6 slash, 24 staking per deployment', () => {
  assert.equal(M.ABI.source.commit, 'f1f0c92ab7503eb127c1b55d8e300359a08a9242');
  const want = { tribunal: 12, main: 2, phases: 1, idleness: 3, slash: 6, staking: 24 };
  for (const dep of ['bradbury', 'clarke']) for (const [g, n] of Object.entries(want)) assert.equal(M.ABI.events[dep][g].length, n, `${dep} ${g}`);
  assert.equal(M.DEPLOYMENTS.bradbury.folder, 'bradbury-phase-3');
  assert.equal(M.DEPLOYMENTS.clarke.folder, 'clarke');
});
test('every topic0 re-derives from its signature, and Bradbury and Clarke declare the same events', () => {
  for (const dep of ['bradbury', 'clarke']) for (const g of M.GROUPS) for (const f of M.ABI.events[dep][g]) {
    assert.equal(f.sig, `${f.name}(${f.inputs.map((i) => i.type).join(',')})`);
    assert.equal(toEventSelector(f.sig), f.topic0, f.sig);
  }
  for (const g of M.GROUPS) assert.deepEqual(M.ABI.events.bradbury[g], M.ABI.events.clarke[g], g);
  assert.equal(M.TOPIC.SlashPercentagesSet, toEventSelector('SlashPercentagesSet((uint256,uint256,uint256,uint256))'));
});
test('every decoded event kind has a catalogue entry and nothing else does (46 kinds)', () => {
  const names = new Set(M.GROUPS.flatMap((g) => M.ABI.events.clarke[g].map((f) => f.name)));
  assert.equal(names.size, 46);
  assert.deepEqual([...names].sort(), Object.keys(M.KINDS).sort());
});
test('addresses and topics agree with the other pages (staking, ConsensusMain, Bradbury slashing, strike, ban and quarantine topics)', () => {
  for (const dep of ['bradbury', 'clarke']) {
    assert.equal(M.DEPLOYMENTS[dep].addresses.staking[0], CH.DEPLOYMENTS[dep].staking, `${dep} staking`);
    assert.equal(M.DEPLOYMENTS[dep].addresses.main[0], MSG.DEPLOYMENTS[dep].main, `${dep} main`);
  }
  assert.equal(M.DEPLOYMENTS.bradbury.addresses.slash[0], CONS.ADDR.slashing);
  assert.equal(M.TOPIC.SlashedFromIdleness, CH.STRIKE_TOPIC);
  const chooserCode = (code) => Object.entries(CH.STAKING_EVENTS).find(([, v]) => v[0] === code)[0];
  const profileCode = (code) => Object.entries(VAL.EXTRA_STAKING_EVENTS).find(([, v]) => v[0] === code)[0];
  assert.equal(M.TOPIC.ValidatorBannedIdleness, chooserCode('Ban'));
  assert.equal(M.TOPIC.ValidatorSlash, chooserCode('Slash'));
  assert.equal(M.TOPIC.ValidatorPrime, chooserCode('Prime'));
  assert.equal(M.TOPIC.EpochAdvance, chooserCode('Epoch'));
  assert.equal(M.TOPIC.ValidatorQuarantined, profileCode('Quarantined'));
  assert.equal(M.TOPIC.ValidatorQuarantineRemoved, profileCode('QuarantineRemoved'));
  assert.equal(M.TOPIC.ValidatorBanRemoved, profileCode('BanRemoved'));
  assert.equal(M.TOPIC.AllValidatorBansRemoved, profileCode('AllBansRemoved'));
});
test('the fixture file is exactly what the generator writes', () => {
  const before = readFileSync(FXURL, 'utf8');
  execFileSync('node', [new URL('./fixtures/make-penalties-chain.mjs', import.meta.url).pathname]);
  assert.equal(readFileSync(FXURL, 'utf8'), before);
});

// ------------------------------------------------------------------------------------------------ decoding
test('every scenario and coverage log decodes; every negative control is skipped with its reason', () => {
  for (const l of [...FX.scenario, ...FX.coverage]) assert.ok(M.decodeLog(l), JSON.stringify(M.decodeLogWhy(l)));
  const why = FX.negative.map((l) => M.decodeLogWhy(l));
  assert.ok(why.every((r) => !r.ev && r.why));
  assert.match(why[0].why, /not a penalty, slash, staking or tribunal contract/);
  assert.match(why[1].why, /topic0 is not declared by clarke staking/);
  assert.match(why[2].why, /expected 4 topics, got 3/);
  assert.match(why[3].why, /data longer than the fields/);
  assert.match(why[4].why, /address word has high bits/);
  assert.match(why[5].why, /uint8 overflows/);
  assert.equal(FX.coverage.length, 104); // 48 fragments x 2 deployments + one log for each extra address (3 phases + 1 staking) x 2
});
const viemNorm = (v) => (typeof v === 'bigint' ? v.toString() : typeof v === 'number' ? String(v) : typeof v === 'string' ? v.toLowerCase() : Array.isArray(v) ? v.map(viemNorm) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, viemNorm(x)])) : v);
test('viem decodes every log to the same fields (strict)', () => {
  let fields = 0;
  for (const l of [...FX.scenario, ...FX.coverage]) {
    const ev = M.decodeLog(l);
    const f = M.ABI.events[ev.dep][ev.src].find((x) => x.name === ev.e);
    const abi = [{ type: 'event', name: f.name, inputs: f.inputs.map((i) => (i.components ? { name: i.name, type: 'tuple', indexed: i.indexed, components: i.components } : i)) }];
    const d = decodeEventLog({ abi, data: l.data, topics: l.topics, strict: true });
    assert.equal(d.eventName, ev.e);
    const args = viemNorm(d.args);
    if (f.inputs.length === 1 && f.inputs[0].name === '') { assert.deepEqual(viemNorm(Array.isArray(d.args) ? d.args[0] : d.args), ev.args.arg0); fields += 4; continue; }
    for (const i of f.inputs) { assert.deepEqual(typeof args[i.name] === 'boolean' ? args[i.name] : args[i.name], ev.args[i.name], `${ev.e}.${i.name}`); fields++; }
  }
  assert.ok(fields > 500, `${fields} fields`);
});
test('the standard-library Python decoder agrees field by field, and on the B1 and S1 flags, applied slashes and tribunal cases', () => {
  const py = spawnSync('python3', ['-I', new URL('../scripts/penalties_crosscheck.py', import.meta.url).pathname, FXURL.pathname], { encoding: 'utf8' });
  assert.equal(py.status, 0, py.stderr);
  const R = JSON.parse(py.stdout);
  for (const part of ['scenario', 'coverage']) FX[part].forEach((l, k) => {
    const js = M.decodeLog(l); const p = R[part][k];
    assert.ok(p.decoded, `${part} ${k}`);
    assert.deepEqual({ dep: p.dep, src: p.src, e: p.e, b: p.b, i: p.i, h: p.h, args: p.args }, { dep: js.dep, src: js.src, e: js.e, b: js.b, i: js.i, h: js.h, args: js.args });
  });
  assert.ok(R.negative.every((x) => !x.decoded));
  const s = R.summary.clarke;
  assert.deepEqual(s.B1, A.flags.filter((f) => f.rule === 'B1').map((f) => [V.V3, 11, 2]));
  assert.deepEqual(s.S1.map((x) => x.slice(0, 2)).sort(), A.flags.filter((f) => f.rule === 'S1').map((f) => [f.refs[0].e, f.v]).sort());
  assert.deepEqual(s.applied.map(([v, e, self, del]) => `${v}|${e}|${self}|${del}`).sort(), A.applied.map((x) => `${x.v}|${x.e}|${x.self}|${x.delegated}`).sort());
  assert.deepEqual(Object.keys(s.cases).sort(), A.tribunals.map((c) => c.key).sort());
  for (const c of A.tribunals) { assert.equal(s.cases[c.key].started, c.startedInWindow); assert.equal(s.cases[c.key].verdict, c.verdict ? c.verdict.result : null); }
  assert.deepEqual(R.summary.bradbury.B1, []);
});

// ------------------------------------------------------------------------------------------------ the 14 cases
test('1. three strikes reach a ban; B1 judged and fits; the contract counter reads 1, 2, 3', () => {
  const b = A.bans.find((x) => x.v === V.V1);
  assert.equal(b.epoch, 10); assert.equal(b.judged, true); assert.equal(b.strikesBefore, 3);
  assert.deepEqual(A.counters.filter((x) => x.v === V.V1).map((x) => x.strikes), [1, 2, 3]);
  assert.equal(A.strikeRows.find((r) => r.v === V.V1 && r.epoch === 10).strikes, 3);
});
test('2. two strikes and no ban: nothing flagged', () => {
  const r = A.strikeRows.find((x) => x.v === V.V2);
  assert.deepEqual([r.strikes, r.bans, r.judged], [2, 0, true]);
  assert.ok(!A.flags.some((f) => f.v === V.V2));
});
test('3. a ban after only two strikes: B1 flags it, and only it', () => {
  const f = A.flags.filter((x) => x.rule === 'B1');
  assert.equal(f.length, 1); assert.equal(f[0].v, V.V3); assert.match(f[0].detail, /after 2 strikes/); assert.equal(f[0].docs, 'slashing.mdx:21');
});
test('4. a slash enforced at its delay, inside validatorPrime, 80/20 between self-stake and delegations', () => {
  const s = A.slashes.find((x) => x.v === V.V1 && x.e === 10);
  assert.equal(s.state, 'enforced'); assert.equal(s.due, 12); assert.equal(s.delegatedShare, 0.2);
  assert.equal(s.self, String(800n * 10n ** 18n)); assert.equal(s.delegated, String(200n * 10n ** 18n));
  const ap = A.applied.find((x) => x.v === V.V1); assert.equal(ap.inPrime, true); assert.equal(ap.epoch, 12);
  assert.ok(A.enforcements.filter((x) => x.v === V.V1).every((x) => x.judged && x.epoch >= x.due));
});
test('5. a slash recorded in the head epoch is in its delay, two epochs left', () => {
  const s = A.slashes.find((x) => x.v === V.V4);
  assert.deepEqual([s.state, s.e, s.due, s.epochsLeft, s.delaySource], ['in delay', 13, 15, 2, 'delayInEpochs() at the head']);
});
test('6. a slash past its delay and not primed yet', () => {
  const s = A.slashes.find((x) => x.v === V.V2);
  assert.deepEqual([s.state, s.due, s.primedSinceDue], ['due, not primed yet', 12, 0]);
  assert.equal(A.slashes.find((x) => x.v === V.V3).state, 'due, not primed yet');
});
test('7. a tribunal that convicts: restriction at opening, frozen quorum, votes counted once, conviction after the verdict, settled', () => {
  const c = A.tribunals.find((x) => x.tx === T.T7);
  assert.deepEqual([c.stage, c.outcome, c.verdict.name, c.leader, c.ready.quorum], ['settled', 'convicts', 'MajorityDisagree', V.L7, '3']);
  assert.equal(c.restriction.length, 2); assert.equal(c.commits.length, 3); assert.equal(c.reveals.length, 3);
  assert.deepEqual(c.reveals.map((r) => r.voteType), ['2', '2', '1']);
  assert.deepEqual(c.convictions.map((x) => x.e), ['JudicialConvictionQueued', 'JudicialConvictionMaterialized']);
  assert.deepEqual(c.policy && [c.policy.validatorRate, c.policy.leaderRate], ['100', '500']);
  assert.ok(c.triggered && c.triggered.at === M.DEPLOYMENTS.clarke.addresses.phases[0]);
  assert.ok(!A.flags.some((f) => f.caseKey === c.key || f.v === V.L7));
  const ls = A.slashes.find((x) => x.v === V.L7); assert.equal(ls.state, 'enforced'); assert.equal(ls.recordedBeforeWindow, true);
});
test('8. a tribunal that releases: MajorityAgree, capacity released and restored', () => {
  const c = A.tribunals.find((x) => x.tx === T.T8);
  assert.deepEqual([c.stage, c.outcome, c.verdict.name, c.convictions.length], ['settled', 'releases', 'MajorityAgree', 0]);
  assert.deepEqual(c.release.map((x) => [x.e, x.restored]), [['JudicialCapacityReleased', true]]);
});
test('9. a tribunal that stalls: ready, one commit, no verdict, open and not flagged', () => {
  const c = A.tribunals.find((x) => x.tx === T.T9);
  assert.deepEqual([c.stage, c.outcome, c.commits.length, !!c.verdict], ['committing', 'open', 1, false]);
  assert.ok(!A.flags.some((f) => f.caseKey === c.key));
});
test('10. quarantine in and out; a removal whose entry is before the window', () => {
  const q6 = A.quarantine.find((x) => x.v === V.V6); assert.ok(q6.in && q6.out); assert.equal(q6.quarantinedAt, '10');
  const q7 = A.quarantine.find((x) => x.v === V.V7); assert.equal(q7.enteredBeforeWindow, true); assert.equal(q7.in, null);
});
test('11. a ban removed', () => { assert.deepEqual(A.banLifts.map((x) => [x.v, x.all, x.epoch]), [[V.V1, false, 12]]); });
test('12. Bradbury: three strikes and a ban, decoded against Bradbury and kept out of Clarke', () => {
  const b = run(EVENTS, 'bradbury');
  assert.deepEqual([b.counts.strikes, b.counts.bans, b.flags.length, b.bans[0].strikesBefore, b.bans[0].epoch], [3, 1, 0, 3, 20]);
  assert.ok(!A.strikes.some((s) => s.v === V.BV1));
  assert.ok(EVENTS.filter((x) => x.v === V.BV1 || x.args.validator === V.BV1).every((x) => x.dep === 'bradbury'));
});
test('13. policy events: percentages, governance delay, ban period and the epoch policy that sets epoch 11\'s delay', () => {
  assert.deepEqual(A.policy.percentages && [A.policy.percentages.idleness, A.policy.percentages.deterministicViolationLeader, A.policy.percentages.maxPerEpoch], ['100', '500', '1000']);
  assert.equal(A.policy.governanceDelay.delay, '2'); assert.equal(A.policy.banPeriod.banPeriod, '2');
  assert.deepEqual(A.policy.epochPolicies.map((p) => [p.epoch, p.delay]), [[11, 2]]);
  assert.equal(A.slashes.find((x) => x.v === V.V3).delaySource, 'EpochSlashPolicyCaptured for epoch 11');
});
test('14. the accused leader voting in its own case: T2 flags it', () => {
  const f = A.flags.filter((x) => x.rule === 'T2');
  assert.equal(f.length, 1); assert.equal(f[0].v, V.L14); assert.match(f[0].detail, /accused leader .* committed/);
});

// ------------------------------------------------------------------------------------------------ negative controls
test('negative control: a slash primed before its delay is flagged (S1), on both enforcement events and nowhere else', () => {
  const f = A.flags.filter((x) => x.rule === 'S1');
  assert.deepEqual(f.map((x) => [x.v, x.refs[0].e]).sort(), [[V.V8, 'SlashEnacted'], [V.V8, 'ValidatorSlash']]);
  assert.match(f[0].detail, /landed in epoch 11; due no earlier than epoch 13/);
});
test('negative control: a tribunal that started before the window is its own case and is never joined to another', () => {
  const pre = A.tribunals.find((c) => c.tx === T.T15 && c.index === '1'); const cur = A.tribunals.find((c) => c.tx === T.T15 && c.index === '0');
  assert.equal(pre.startedInWindow, false); assert.equal(pre.leader, null); assert.equal(pre.reveals.length, 2); assert.equal(pre.verdict.name, 'NoMajority');
  assert.equal(cur.startedInWindow, true); assert.equal(cur.reveals.length, 0); assert.equal(cur.verdict, null);
  assert.ok(!A.flags.some((f) => f.caseKey === pre.key)); // reveal-without-commit is not judged for a case that started before the window
  assert.equal(A.counts.tribunalsBeforeWindow, 1);
});
test('the whole scenario: exactly the four planted flags (B1, S1 twice, T2); without the planted sequences every sequence fits', () => {
  assert.deepEqual(A.flags.map((f) => f.rule).sort(), ['B1', 'S1', 'S1', 'T2']);
  const r = M.windowReading(A); assert.equal(r.holds, false); assert.match(r.text, /4 sequences did not fit/);
  const planted = new Set([V.V3, V.V8, V.L14]);
  const clean = EVENTS.filter((x) => !planted.has(x.args.validator) && !planted.has(x.args.leader) && x.args.txId !== T.T14);
  const c = run(clean); const rc = M.windowReading(c);
  assert.equal(rc.holds, true, JSON.stringify(c.flags)); assert.ok(rc.sequencesJudged >= 10); assert.match(rc.text, /zero flags/);
});

// ------------------------------------------------------------------------------------------------ each rule fires
const evm = (k) => '0x' + k.toString(16).padStart(64, '0');
let seq = 0;
const E = (e, args, b, h, src = 'tribunal') => ({ dep: 'clarke', src, at: '0x0', e, b, i: seq++, h: h || evm(b), args });
const adv = (epoch, b) => E('EpochAdvance', { epoch: String(epoch) }, b, null, 'staking');
const X = '0x' + 'ab'.repeat(32); const L1 = '0x' + '11'.repeat(20); const W1 = '0x' + '22'.repeat(20);
test('each rule fires on its own minimal sequence (B2, S2, T1, T3, T4, T5, T6)', () => {
  const rules = (evs) => M.analyse(evs, { dep: 'clarke', headEpoch: 5, viewDelay: 2, lo: 1 }).flags.map((f) => f.rule).sort();
  const s = (v, b) => E('SlashedFromIdleness', { validator: v, txId: X, epoch: '5', percentage: '100', txStatus: '4' }, b, null, 'slash');
  assert.deepEqual(rules([adv(5, 1), s(W1, 2), s(W1, 3), s(W1, 4)]), ['B2']);
  assert.deepEqual(rules([adv(3, 1), adv(5, 2), E('ValidatorSlash', { validator: W1, validatorSlashing: '8', delegatorSlashing: '2', epoch: '3' }, 3, null, 'staking')]), ['S2']);
  const open = (b) => E('TribunalAppealStarted', { txId: X, leader: L1, tribunalIndex: '0' }, b);
  const restrict = (b) => E('JudiciallySuspended', { validator: L1, accusedAtEpoch: '5' }, b, null, 'staking');
  const ready = (b) => E('TribunalAppealReady', { txId: X, tribunalIndex: '0', quorumSnapshot: '1' }, b);
  const commit = (b) => E('TribunalAppealVoteCommitted', { txId: X, tribunalIndex: '0', validator: W1 }, b);
  const reveal = (b) => E('TribunalAppealVoteRevealed', { txId: X, tribunalIndex: '0', validator: W1, voteType: '1' }, b);
  const fin = (b, r) => E('TribunalAppealFinalized', { txId: X, result: String(r), tribunalIndex: '0', timestamp: '0' }, b);
  assert.deepEqual(rules([adv(5, 1), open(2)]), ['T1']);
  assert.deepEqual(rules([adv(5, 1), open(2), restrict(2), ready(3), reveal(4)]), ['T3']);
  assert.deepEqual(rules([adv(5, 1), open(2), restrict(2), commit(3), ready(4)]), ['T4']);
  assert.deepEqual(rules([adv(5, 1), open(2), restrict(2), ready(3), commit(4), reveal(5), fin(6, 2), commit(7)]), ['T3', 'T4']);
  assert.deepEqual(rules([adv(5, 1), open(2), restrict(2), E('TribunalSettlementCompleted', { txId: X, tribunalIndex: '0' }, 3), fin(4, 1)]), ['T5']);
  const t6 = rules([adv(5, 1), open(2), restrict(2), fin(3, 1), E('JudicialConvictionQueued', { validator: L1, txId: X }, 4, null, 'staking')]);
  assert.deepEqual(t6, ['T6']);
  assert.deepEqual(rules([adv(5, 1), open(2), restrict(2), E('JudicialConvictionQueued', { validator: L1, txId: X }, 3, null, 'staking'), fin(4, 2)]), ['T6']);
  assert.deepEqual(rules([adv(5, 1), open(2), restrict(2), ready(3), commit(4), reveal(5), fin(6, 2), E('JudicialConvictionQueued', { validator: L1, txId: X }, 7, null, 'staking')]), []);
});
test('epochs: boundaries from EpochAdvance; the head epoch when none is scanned; a disagreement is reported; delay falls back to the docs', () => {
  const e1 = M.epochIndex([adv(7, 10), adv(8, 20)], { dep: 'clarke', headEpoch: 8 });
  assert.deepEqual([e1.epochAt(5), e1.epochAt(10), e1.epochAt(19), e1.epochAt(25), e1.startedInWindow(7), e1.startedInWindow(6), e1.mismatch], [6, 7, 7, 8, true, false, null]);
  assert.equal(M.epochIndex([], { dep: 'clarke', headEpoch: 4 }).epochAt(99), 4);
  assert.deepEqual(M.epochIndex([adv(7, 10)], { dep: 'clarke', headEpoch: 9 }).mismatch, { headEpoch: 9, lastAdvance: 7 });
  const a = M.analyse([E('SlashedFromIdleness', { validator: W1, txId: X, epoch: '4', percentage: '100', txStatus: '4' }, 3, null, 'slash')], { dep: 'clarke', headEpoch: 5, lo: 1 });
  assert.deepEqual([a.slashes[0].delay, a.slashes[0].delaySource, a.slashes[0].state, a.slashes[0].epochsLeft], [2, 'docs default (slashing.mdx:40)', 'in delay', 1]);
  const n = M.analyse([E('SlashedFromIdleness', { validator: W1, txId: X, epoch: '4', percentage: '100', txStatus: '4' }, 3, null, 'slash')], { dep: 'clarke', lo: 1 });
  assert.equal(n.slashes[0].state, 'recorded'); assert.equal(n.bans.length, 0);
});

// ------------------------------------------------------------------------------------------------ outputs
test('a validator\'s penalties and what its delegators carry', () => {
  const p = M.validatorPenalties(A, V.V1.toUpperCase().replace('0X', '0x'), { pending: { epochs: [], amounts: [] }, lastEnacted: '10' });
  assert.equal(p.strikes.length, 3); assert.equal(p.bans.length, 1); assert.equal(p.slashes.length, 1);
  assert.equal(p.delegators.docsShare, 0.2); assert.equal(p.delegators.observedShare, 0.2); assert.equal(p.delegators.pendingCount, 0);
  const q = M.validatorPenalties(A, V.V2); assert.equal(q.delegators.pendingCount, 1); assert.equal(q.delegators.observedShare, null);
  const l = M.validatorPenalties(A, V.L7); assert.equal(l.tribunalsAsLeader.length, 1); assert.equal(l.judicial.length, 4);
  const j = M.validatorPenalties(A, V.J1); assert.equal(j.tribunalVotes.length, 3);
  const row = A.validators.find((r) => r.v === V.V1); assert.deepEqual([row.strikes, row.bans, row.enforced, row.banLifts], [3, 1, 1, 1]);
  assert.equal(A.validators[0].flags, 2); // V8: the two S1 flags sort first
});
test('counts, daily totals, CSV and cache round trip', () => {
  assert.deepEqual([A.counts.strikes, A.counts.bans, A.counts.inDelay, A.counts.due, A.counts.enforced, A.counts.tribunals, A.counts.convicted, A.counts.open], [9, 2, 1, 2, 3, 6, 1, 3]);
  const d = M.daily(A, EVENTS, { time }); assert.ok(d.length >= 2); assert.equal(d.reduce((s, r) => s + r.strikes, 0), 9);
  const csv = M.flagsCsv(A.flags); assert.equal(csv.trim().split('\n').length, 5); assert.match(csv, /^deployment,rule/);
  const ti = new M.TimeIndex([[1000, 5]]);
  const back = M.unpackCache(JSON.parse(JSON.stringify(M.packCache({ lo: 1, hi: 2, events: EVENTS, time: ti, savedAt: 3 }))));
  assert.equal(back.events.length, EVENTS.length); assert.equal(back.time.exact(1000), 5);
  assert.equal(M.unpackCache({ v: 99 }), null);
  assert.equal(M.gen('1234500000000000000000'), '1,234.5');
});
test('filters: one request covers both deployments\' 18 addresses and 46 topics', () => {
  const f = M.logFilter();
  assert.equal(f.address.length, 2 * (1 + 1 + 4 + 1 + 1 + 2));
  assert.equal(f.topics[0].length, 46);
  assert.equal(new Set(f.address).size, f.address.length);
});
