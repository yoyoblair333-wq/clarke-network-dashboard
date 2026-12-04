// Unit tests for the Appeals Explorer (src/appeals/core.mjs).
// Run: npm test     (node --test, no network needed)
// The scenario below is synthetic: logs are encoded with viem from the genlayer-js 2.2.0 ConsensusMain ABI, exactly as a
// node returns them, and every expected number is worked out by hand in the comments.
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, toEventSelector, pad, parseEther } from 'viem';
import { testnetBradbury, testnetClarke } from 'genlayer-js/chains';
import * as A from '../src/appeals/core.mjs';
import * as CONS from '../src/consensus/core.mjs';

const MAIN_ABI = testnetBradbury.consensusMainContract.abi;
const evAbi = (name) => MAIN_ABI.find((x) => x.type === 'event' && x.name === name);
const addr = (s) => '0x' + s.toLowerCase().padStart(40, 'a1');
const txid = (n) => pad('0x' + (0xfee000 + n).toString(16), { size: 32, dir: 'right' }).toLowerCase();
const V = ['11', '22', '33', '44', '55', '66', '77', '88', '99', 'aa', 'bb', 'cc', 'dd'].map((s) => addr(s.repeat(3)));
const K1 = addr('c0ffee01'); const K2 = addr('c0ffee02'); const AP1 = addr('a99e1101'); const AP2 = addr('a99e1102');
const GEN = (n) => parseEther(String(n));

let li = 0;
const tsOf = (b) => b * 10; // every block in the scenario is 10 s after the previous one
function rawLog(dep, name, args, block) {
  const item = evAbi(name); assert.ok(item, `ABI has ${name}`);
  const indexed = Object.fromEntries(item.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
  const topics = encodeEventTopics({ abi: [item], eventName: name, args: indexed });
  const plain = item.inputs.filter((i) => !i.indexed);
  const data = plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x';
  const main = dep === 'clarke' ? testnetClarke.consensusMainContract.address : testnetBradbury.consensusMainContract.address;
  return { address: main, topics, data, blockNumber: A.hex(block), logIndex: A.hex(li++), blockTimestamp: A.hex(tsOf(block)) };
}

/** Builder for one transaction's lifecycle. */
function txLogs(dep, n, contract) {
  const t = txid(n); const out = [];
  const L = (name, args, b) => out.push(rawLog(dep, name, { txId: t, ...args }, b));
  return {
    t, out,
    submit: (b) => L('NewTransaction', { recipient: contract, activator: V[0] }, b),
    propose: (vals, b) => L('TransactionReceiptProposed', { validators: vals }, b),
    votes: (pairs, result, b) => pairs.forEach(([v, vt], k) => L('VoteRevealed', { validator: v, voteType: vt, isLastVote: k === pairs.length - 1 && result != null, result: result ?? 0 }, b)),
    accept: (b) => L('TransactionAccepted', {}, b),
    appeal: (who, bond, vals, b) => L('AppealStarted', { appellant: who, bond, validators: vals }, b),
    replace: (oldV, newV, b) => L('ValidatorReplaced', { oldValidator: oldV, newValidator: newV, validatorIndex: 6n }, b),
    finalize: (b) => L('TransactionFinalized', {}, b),
    bondBack: (who, amount, b) => L('AppealBondReturned', { appealer: who, amount }, b),
  };
}
const agreeAll = (vals, vt = 1) => vals.map((v) => [v, vt]);

// ---- the hand-worked scenario (Bradbury unless noted; window [1000, 5000) s) -----------------------------------
// T1 (K1) submitted b100 (1000 s); committee V0..V4 all agree, closes with result 1 (Majority agree) b102; accepted.
//    Appeal by AP1, bond 5 GEN, panel V5..V11 at b110 (1100 s): 5 disagree, 2 agree -> result 2. OVERTURNED (1 -> 2).
//    New proposal V0,V1,V5,V6,V7 at b113: V0 disagree (was agree: CHANGED), V1 agree (same), others agree -> result 1.
//    Finalized b340 (3400 s), bond returned. Time to final 2400 s, appeal to final 2300 s, rounds before 1, after 1.
// T2 (K1) submitted b200; all agree, result 1; appeal by AP2, bond 3 GEN at b210 (2100 s), panel V5..V10 + V2.
//    V2 voted 1 before and 2 after: both are "agree", so compared but not changed. Panel result 1: KEPT.
//    Finalized b400 (4000 s): time to final 2000 s, appeal to final 1900 s, rounds after 0.
// T3 (K2) submitted b250; result 1; appeal by AP1, bond 4 GEN at b260 (2600 s); V11 replaced by V12; one timeout
//    reveal, no closing vote: OPEN. Not final.
// T4 (K1), T5, T6 (K2): no appeal; submitted b150/b160/b170, accepted, finalized b330/b360/b390:
//    1800, 2000, 2200 s. Baseline median (nearest rank) = 2000 s.
// T8: appealed at b90 (900 s), before the window: not counted. T7: a Clarke appeal at b120: only in the Clarke view.
function scenario() {
  li = 0; const logs = [];
  const t1 = txLogs('bradbury', 1, K1);
  t1.submit(100); t1.propose(V.slice(0, 5), 101); t1.votes(agreeAll(V.slice(0, 5)), 1, 102); t1.accept(102);
  t1.appeal(AP1, GEN(5), V.slice(5, 12), 110); t1.votes([...V.slice(5, 10).map((v) => [v, 4]), [V[10], 1], [V[11], 1]], 2, 112);
  t1.propose([V[0], V[1], V[5], V[6], V[7]], 113); t1.votes([[V[0], 4], [V[1], 1], [V[5], 1], [V[6], 1], [V[7], 1]], 1, 114); t1.accept(114);
  t1.finalize(340); t1.bondBack(AP1, GEN(5), 340);
  const t2 = txLogs('bradbury', 2, K1);
  t2.submit(200); t2.propose(V.slice(0, 5), 201); t2.votes(agreeAll(V.slice(0, 5)), 1, 202); t2.accept(202);
  const panel2 = [...V.slice(5, 11), V[2]];
  t2.appeal(AP2, GEN(3), panel2, 210); t2.votes([...V.slice(5, 11).map((v) => [v, 1]), [V[2], 2]], 1, 211); t2.finalize(400);
  const t3 = txLogs('bradbury', 3, K2);
  t3.submit(250); t3.propose(V.slice(0, 5), 251); t3.votes(agreeAll(V.slice(0, 5)), 1, 252); t3.accept(252);
  t3.appeal(AP1, GEN(4), V.slice(5, 12), 260); t3.replace(V[11], V[12], 260); t3.votes([[V[5], 3]], null, 261);
  const plain = [[4, K1, 150, 151, 330], [5, K2, 160, 161, 360], [6, K2, 170, 171, 390]].map(([n, k, s, a, f]) => { const x = txLogs('bradbury', n, k); x.submit(s); x.accept(a); x.finalize(f); return x; });
  const t8 = txLogs('bradbury', 8, K2); t8.submit(80); t8.accept(85); t8.appeal(AP2, GEN(9), V.slice(5, 12), 90);
  const t7 = txLogs('clarke', 7, K1); t7.submit(115); t7.accept(118); t7.appeal(AP1, GEN(2), V.slice(0, 7), 120);
  for (const x of [t1, t2, t3, ...plain, t8, t7]) logs.push(...x.out);
  return { logs, t1, t2, t3, t7 };
}
function load(logs) {
  const time = new A.TimeIndex(); const evs = [];
  for (const l of logs) { const e = A.decodeLog(l); if (!e) continue; if (e.ts != null) { time.set(e.b, e.ts); delete e.ts; } evs.push(e); }
  return { events: A.mergeEvents([], evs), time };
}

// ------------------------------------------------------------------------------------------------
test('ConsensusMain addresses are genlayer-js testnetBradbury / testnetClarke', () => {
  assert.equal(A.DEPLOYMENTS.bradbury.main, testnetBradbury.consensusMainContract.address.toLowerCase());
  assert.equal(A.DEPLOYMENTS.clarke.main, testnetClarke.consensusMainContract.address.toLowerCase());
  assert.equal(testnetBradbury.id, A.CHAIN_ID); assert.equal(testnetClarke.id, A.CHAIN_ID);
  assert.deepEqual(A.MAIN_ADDRESSES.slice().sort(), [A.DEPLOYMENTS.bradbury.main, A.DEPLOYMENTS.clarke.main].sort());
});

test('every topic used is an event of the SDK ConsensusMain ABI of both deployments; the two new ones are re-derived', () => {
  for (const chain of [testnetBradbury, testnetClarke]) {
    const sdk = new Map(chain.consensusMainContract.abi.filter((x) => x.type === 'event').map((x) => [toEventSelector(x), x.name]));
    for (const t of [...A.WINDOW_TOPICS, ...A.CONTEXT_FETCH_TOPICS]) assert.ok(sdk.has(t), `${chain.name}: ${t}`);
    assert.equal(sdk.get(Object.keys(A.EXTRA_TOPICS)[0]), 'AppealBondReturned');
    assert.equal(sdk.get(Object.keys(A.EXTRA_TOPICS)[1]), 'AppealerProfitPayoutFailed');
  }
  const names = new Map(MAIN_ABI.filter((x) => x.type === 'event').map((x) => [toEventSelector(x), x.name]));
  assert.deepEqual(A.WINDOW_TOPICS.map((t) => names.get(t)), ['NewTransaction', 'TransactionAccepted', 'TransactionFinalized', 'TransactionUndetermined', 'TransactionCancelled', 'AppealStarted', 'AppealBondReturned', 'AppealerProfitPayoutFailed']);
  // The appeal and tribunal topics are the consensus page's own entries, not new ones.
  assert.equal(A.T.Appeal, Object.keys(CONS.TOPICS.main).find((k) => CONS.TOPICS.main[k] === 'Appeal'));
  assert.equal(A.CONTEXT_FETCH_TOPICS.length, Object.keys(CONS.TOPICS.main).length + 2);
  const f = A.windowFilter(); assert.deepEqual(f.address, A.MAIN_ADDRESSES); assert.deepEqual(f.topics, [A.WINDOW_TOPICS]);
  const cf = A.contextFilter('clarke', [txid(1)]); assert.equal(cf.address, A.DEPLOYMENTS.clarke.main); assert.deepEqual(cf.topics[1], [txid(1)]);
});

test('the AppealStarted fields sit where the decoder reads them in the SDK ABI', () => {
  const ap = evAbi('AppealStarted');
  assert.deepEqual(ap.inputs.map((i) => [i.name, i.type, !!i.indexed]), [['txId', 'bytes32', true], ['appellant', 'address', true], ['bond', 'uint256', false], ['validators', 'address[]', false]]);
  const tr = evAbi('TribunalAppealVoteRevealed');
  assert.deepEqual(tr.inputs.map((i) => [i.name, i.type, !!i.indexed]), [['txId', 'bytes32', true], ['tribunalIndex', 'uint256', false], ['validator', 'address', true], ['voteType', 'uint8', false]]);
});

test('decodeLog: appeal bond and panel, bond returned, payout failed, tribunal vote; foreign logs ignored', () => {
  const t = txid(9);
  const ap = A.decodeLog(rawLog('bradbury', 'AppealStarted', { txId: t, appellant: AP1, bond: GEN(7.5), validators: V.slice(0, 7) }, 500));
  assert.equal(ap.e, 'Appeal'); assert.equal(ap.dep, 'bradbury'); assert.equal(ap.a, AP1); assert.equal(ap.bond, GEN(7.5).toString()); assert.deepEqual(ap.d, V.slice(0, 7)); assert.equal(ap.ts, 5000); assert.equal(ap.tx, t);
  const br = A.decodeLog(rawLog('clarke', 'AppealBondReturned', { txId: t, appealer: AP2, amount: 123n }, 501));
  assert.deepEqual([br.dep, br.e, br.a, br.amount], ['clarke', 'BondReturned', AP2, '123']);
  const pf = A.decodeLog(rawLog('bradbury', 'AppealerProfitPayoutFailed', { txId: t, appealer: AP1, bondReturned: 50n, profitUnpaid: 7n }, 502));
  assert.deepEqual([pf.e, pf.a, pf.amount, pf.unpaid], ['ProfitFailed', AP1, '50', '7']);
  const tv = A.decodeLog(rawLog('bradbury', 'TribunalAppealVoteRevealed', { txId: t, tribunalIndex: 2n, validator: V[3], voteType: 4 }, 503));
  assert.deepEqual([tv.e, tv.a, tv.d], ['TribReveal', V[3], [2, 4]]);
  assert.equal(A.decodeLog({ ...rawLog('bradbury', 'AppealStarted', { txId: t, appellant: AP1, bond: 1n, validators: [] }, 1), address: addr('beef') }), null);
  const short = A.decodeLog({ ...rawLog('bradbury', 'AppealBondReturned', { txId: t, appealer: AP1, amount: 1n }, 1), data: '0x' });
  assert.equal(short.e, 'Undecoded');
});

test('replayTx: rounds, the overturned appeal, vote changes and timing (T1)', () => {
  const { logs, t1 } = scenario(); const { events, time } = load(logs);
  const tx = A.replayTx(events.filter((e) => e.tx === t1.t), (b) => time.exact(b));
  assert.equal(tx.contract, K1); assert.equal(tx.status, 'finalized'); assert.deepEqual(tx.rounds.map((r) => r.k), ['proposal', 'appeal', 'proposal']);
  assert.equal(tx.appeals.length, 1); const a = tx.appeals[0];
  assert.equal(a.appellant, AP1); assert.equal(a.bond, GEN(5).toString()); assert.equal(a.panelSize, 7); assert.equal(a.index, 1);
  assert.deepEqual([a.before, a.after, a.outcome], [1, 2, 'overturned']);
  assert.deepEqual([a.roundsBefore, a.roundsAfter, a.reproposed], [1, 1, true]);
  assert.deepEqual([a.timeToFinal, a.appealToFinal, a.ts], [2400, 2300, 1100]);
  assert.deepEqual(a.tally, { agree: 2, disagree: 5, timeout: 0, other: 0 });
  assert.deepEqual(a.voteChanges, [{ validator: V[0], before: 1, after: 4, round: 'proposal', changed: true }, { validator: V[1], before: 1, after: 1, round: 'proposal', changed: false }]);
  assert.equal(a.changed, 1); assert.equal(a.bondReturned, GEN(5).toString());
});

test('replayTx: kept appeal with a vote type 1 -> 2 that stays "agree" (T2); open appeal with a replaced seat (T3)', () => {
  const { logs, t2, t3 } = scenario(); const { events, time } = load(logs);
  const a2 = A.replayTx(events.filter((e) => e.tx === t2.t), (b) => time.exact(b)).appeals[0];
  assert.deepEqual([a2.outcome, a2.roundsAfter, a2.reproposed, a2.timeToFinal, a2.appealToFinal], ['kept', 0, false, 2000, 1900]);
  assert.deepEqual(a2.voteChanges, [{ validator: V[2], before: 1, after: 2, round: 'appeal', changed: false }]);
  const tx3 = A.replayTx(events.filter((e) => e.tx === t3.t), (b) => time.exact(b)); const a3 = tx3.appeals[0];
  assert.deepEqual([a3.outcome, a3.after, a3.status, a3.timeToFinal], ['open', null, 'open', null]);
  assert.equal(a3.panelSize, 7); assert.ok(a3.panelSeated.includes(V[12])); assert.ok(!a3.panelSeated.includes(V[11]));
  assert.deepEqual(a3.tally, { agree: 0, disagree: 0, timeout: 1, other: 0 }); assert.equal(a3.voteChanges.length, 0);
});

test('aggregate: Bradbury window numbers match the hand-worked scenario', () => {
  const { logs } = scenario(); const { events, time } = load(logs);
  const S = A.aggregate(events, { dep: 'bradbury', fromTs: 1000, toTs: 5000, time });
  // Appeals in window: T1, T2, T3 (T8 at 900 s is outside). Accepted in window: T1..T6 = 6 (T8 accepted at 850 s).
  assert.deepEqual([S.totals.appeals, S.totals.appealedTx, S.totals.acceptedTx], [3, 3, 6]);
  assert.equal(S.rates.appealRate, 0.5);
  assert.deepEqual([S.totals.kept, S.totals.overturned, S.totals.open, S.totals.closed], [1, 1, 1, 2]);
  assert.equal(S.rates.overturnRate, 0.5);
  assert.equal(S.totals.reproposed, 1); assert.equal(S.totals.bondsReturned, 1);
  // Finality: appealed T1 2400, T2 2000 -> median (nearest rank) 2000; baseline 1800/2000/2200 -> 2000;
  // added = 400 and 0 -> median 0, 90th 400. Appeal to final 2300, 1900 -> median 1900.
  assert.deepEqual([S.timing.appealedToFinal.n, S.timing.appealedToFinal.p50, S.timing.appealedToFinal.p90], [2, 2000, 2400]);
  assert.deepEqual([S.timing.baseline.n, S.timing.baseline.p50], [3, 2000]);
  assert.deepEqual([S.timing.added.n, S.timing.added.p50, S.timing.added.p90], [2, 0, 400]);
  assert.equal(S.timing.appealToFinal.p50, 1900);
  // Bonds 5, 3, 4 GEN: median 4, total 12.
  assert.equal(S.bonds.median, GEN(4).toString()); assert.equal(S.bonds.total, GEN(12).toString());
  // Vote changes: T1 compared 2 changed 1, T2 compared 1 changed 0, T3 none -> 1 of 3.
  assert.deepEqual([S.totals.voteChanges, S.totals.votesCompared], [1, 3]); assert.equal(S.rates.voteChangeRate, 1 / 3);
  // Newest appeal first.
  assert.deepEqual(S.appeals.map((a) => a.b), [260, 210, 110]);
  assert.deepEqual(S.needBlocks, []); // every log carried blockTimestamp
});

test('aggregate: top contracts, appellants and per-validator records', () => {
  const { logs } = scenario(); const { events, time } = load(logs);
  const S = A.aggregate(events, { dep: 'bradbury', fromTs: 1000, toTs: 5000, time });
  // K1: appeals T1, T2; accepted T1, T2, T4 -> 2/3. K2: appeal T3; accepted T3, T5, T6 -> 1/3.
  assert.deepEqual(S.topContracts.map((c) => [c.contract, c.appeals, c.appealedTx, c.acceptedTx, c.overturned, c.kept, c.open]), [[K1, 2, 2, 3, 1, 1, 0], [K2, 1, 1, 3, 0, 0, 1]]);
  assert.equal(S.topContracts[0].appealRate, 2 / 3); assert.equal(S.topContracts[1].appealRate, 1 / 3);
  assert.deepEqual(S.topAppellants.map((p) => [p.appellant, p.appeals, p.bondTotal, p.overturned, p.kept, p.open, p.returned]),
    [[AP1, 2, GEN(9).toString(), 1, 0, 1, 1], [AP2, 1, GEN(3).toString(), 0, 1, 0, 0]]);
  const v = Object.fromEntries(S.validators.map((r) => [r.validator, r]));
  assert.deepEqual([v[V[0]].compared, v[V[0]].changed, v[V[0]].changedToDisagree], [1, 1, 1]);
  assert.deepEqual([v[V[2]].compared, v[V[2]].changed, v[V[2]].panelVotes, v[V[2]].panelSeats], [1, 0, 1, 1]);
  // V5 sat on all three panels: disagree (T1), agree (T2), timeout (T3).
  assert.deepEqual([v[V[5]].panelSeats, v[V[5]].panelVotes, v[V[5]].panelAgree, v[V[5]].panelDisagree, v[V[5]].panelTimeout], [3, 3, 1, 1, 1]);
  assert.equal(v[V[11]].panelSeats, 1); assert.equal(v[V[12]].panelSeats, 1); // replaced on T3's panel
  assert.equal(S.validators[0].validator, V[0]); // most vote changes first
});

test('aggregate: deployments are kept apart', () => {
  const { logs } = scenario(); const { events, time } = load(logs);
  const S = A.aggregate(events, { dep: 'clarke', fromTs: 1000, toTs: 5000, time });
  assert.deepEqual([S.totals.appeals, S.totals.acceptedTx, S.totals.open, S.rates.appealRate, S.rates.overturnRate], [1, 1, 1, 1, null]);
  assert.equal(S.appeals[0].bond, GEN(2).toString()); assert.equal(S.appeals[0].dep, 'clarke');
});

test('aggregate: without block timestamps nothing is estimated; appeal blocks are requested first', () => {
  const { logs } = scenario();
  const bare = logs.map(({ blockTimestamp, ...l }) => l);
  const { events } = load(bare); const time = new A.TimeIndex();
  let S = A.aggregate(events, { dep: 'bradbury', fromTs: 1000, toTs: 5000, time });
  assert.equal(S.totals.appeals, 0);
  assert.deepEqual(S.needBlocks.slice(0, 4), [260, 210, 110, 90]);
  for (const b of S.needBlocks) time.set(b, tsOf(b));
  S = A.aggregate(events, { dep: 'bradbury', fromTs: 1000, toTs: 5000, time });
  assert.equal(S.totals.appeals, 3);
  for (const b of S.needBlocks) time.set(b, tsOf(b));
  S = A.aggregate(events, { dep: 'bradbury', fromTs: 1000, toTs: 5000, time });
  assert.deepEqual([S.timing.added.p50, S.timing.baseline.p50, S.rates.appealRate], [0, 2000, 0.5]);
  assert.deepEqual(S.needBlocks, []);
});

test('context: which appealed transactions still need their full history, batched by the validator-page helper', () => {
  const { logs, t1, t2, t3 } = scenario(); const { events } = load(logs);
  const want = A.contextWanted(events, 'bradbury');
  assert.deepEqual([...want.keys()].sort(), [t1.t, t2.t, t3.t, txid(8)].sort());
  assert.equal(want.get(t1.t), 100);
  const done = A.finalTxIds(events, 'bradbury'); assert.ok(done.has(t1.t) && done.has(t2.t) && !done.has(t3.t));
  assert.deepEqual([...A.contextWanted(events, 'bradbury', done).keys()].sort(), [t3.t, txid(8)].sort());
  const batches = A.contextBatches(want, { ...A.CONTEXT, head: 1000 });
  assert.equal(batches.length, 1); assert.equal(batches[0].txIds.length, 4); assert.equal(batches[0].to, 1000); assert.equal(batches[0].from, A.SCAN_FLOOR);
});

test('cache round-trips events, bonds, timestamps and the finished set; rejects other versions', () => {
  const { logs, t1 } = scenario(); const { events, time } = load(logs);
  const packed = JSON.parse(JSON.stringify(A.packCache({ lo: 80, hi: 400, events, time, done: new Set([t1.t]), savedAt: 5 })));
  const u = A.unpackCache(packed);
  assert.equal(u.events.length, events.length); assert.deepEqual(u.events, events);
  assert.equal(u.time.exact(110), 1100); assert.ok(u.done.has(t1.t)); assert.deepEqual([u.lo, u.hi], [80, 400]);
  assert.equal(A.unpackCache({ ...packed, v: 99 }), null); assert.equal(A.unpackCache({ ...packed, chain: 1 }), null);
});

test('csvRows: one row per appeal, header and row lengths agree, GEN amounts', () => {
  const { logs } = scenario(); const { events, time } = load(logs);
  const rows = A.csvRows(A.aggregate(events, { dep: 'bradbury', fromTs: 1000, toTs: 5000, time }).appeals);
  assert.equal(rows.length, 4); for (const r of rows) assert.equal(r.length, rows[0].length);
  const last = rows[3]; const h = rows[0];
  assert.equal(last[h.indexOf('outcome')], 'overturned'); assert.equal(last[h.indexOf('bond_gen')], 5); assert.equal(last[h.indexOf('time_to_final_s')], 2400); assert.equal(last[h.indexOf('bond_returned_gen')], 5);
});

// ------------------------------------------------------------------------------------------------
function fakeNet(responder) {
  const log = { calls: [], sleeps: [] };
  const fetchImpl = async (url, init) => { const req = JSON.parse(init.body); log.calls.push(req); const out = responder(req); return { status: out.status ?? 200, json: async () => out.body }; };
  return { log, fetchImpl, sleep: async (ms) => { log.sleeps.push(ms); } };
}

test('pacing: the shared client stays under the RPC limit of 300 requests a minute', async () => {
  assert.ok(60000 / CONS.PACE_MS <= 300, `${60000 / CONS.PACE_MS} per minute`);
  const net = fakeNet((req) => ({ body: { jsonrpc: '2.0', id: req.id, result: [] } }));
  const rpc = A.createRpc({ fetchImpl: net.fetchImpl, sleep: net.sleep });
  await Promise.all([1, 2, 3].map(() => rpc.call('eth_getLogs', [{}])));
  assert.deepEqual(net.log.sleeps, [CONS.PACE_MS, CONS.PACE_MS]);
});

test('scanBack: newest segment first, tiles the range with no gaps, stops once a segment edge is older than the window', async () => {
  const net = fakeNet((req) => ({ body: { jsonrpc: '2.0', id: req.id, result: [] } }));
  const rpc = A.createRpc({ fetchImpl: net.fetchImpl, sleep: net.sleep });
  const edges = []; const tiles = [];
  const res = await A.scanBack(rpc, { to: 100000, fromTs: 55000, floor: 0, blockTime: async (b) => { edges.push(b); return b; }, onLogs: ({ from, to }) => { tiles.push([from, to]); } });
  assert.deepEqual(edges, [80001, 60001, 40001]); assert.deepEqual(res, { lo: 40001, loTs: 40001, complete: true });
  const sorted = tiles.slice().sort((x, y) => x[0] - y[0]);
  assert.equal(sorted[0][0], 40001); assert.equal(sorted.at(-1)[1], 100000);
  for (let k = 1; k < sorted.length; k++) assert.equal(sorted[k][0], sorted[k - 1][1] + 1);
  for (const c of net.log.calls) { assert.equal(c.method, 'eth_getLogs'); assert.deepEqual(c.params[0].address, A.MAIN_ADDRESSES); assert.deepEqual(c.params[0].topics, [A.WINDOW_TOPICS]); assert.ok(parseInt(c.params[0].toBlock, 16) - parseInt(c.params[0].fromBlock, 16) < 20000); }
  // A block budget leaves the window partial and says so.
  const part = await A.scanBack(rpc, { to: 100000, fromTs: 55000, floor: 0, maxBlocks: 30000, blockTime: async (b) => b, onLogs: () => {} });
  assert.deepEqual(part, { lo: 60001, loTs: 60001, complete: false });
  // Reaching the floor counts as complete.
  const fl = await A.scanBack(rpc, { to: 30000, fromTs: 0, floor: 25000, blockTime: async (b) => b + 1, onLogs: () => {} });
  assert.deepEqual(fl, { lo: 25000, loTs: 25001, complete: true });
});

test('window presets', () => {
  assert.deepEqual(Object.keys(A.WINDOWS), ['24h', '3d', '7d', '14d']);
  assert.equal(A.WINDOWS['7d'].sec, 604800);
});

test('scanBack: an interrupted segment is not reported as covered; onSegment reports each finished one', async () => {
  const net = fakeNet((req) => ({ body: { jsonrpc: '2.0', id: req.id, result: [] } }));
  const rpc = A.createRpc({ fetchImpl: net.fetchImpl, sleep: net.sleep });
  let chunks = 0; const segs = [];
  const res = await A.scanBack(rpc, { to: 100000, fromTs: 0, floor: 0, blockTime: async (b) => b, onSegment: (s) => segs.push(s.lo),
    onLogs: () => { chunks++; }, keepGoing: () => chunks < 5 });
  assert.deepEqual(segs, [80001]); // the first segment (3 ranges: 4,000 + 8,000 + 8,000 blocks) finished; the second did not
  assert.deepEqual(res, { lo: 80001, loTs: 80001, complete: false });
});
