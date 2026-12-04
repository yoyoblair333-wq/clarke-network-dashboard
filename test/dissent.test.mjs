// Unit tests for the Dissent Explorer (src/dissent/core.mjs). Run: npm test (no network).
// Chain 4221: a synthetic scenario whose logs are encoded with viem from the genlayer-js 2.2.0 ConsensusMain ABI (as in
// test/appeals.test.mjs); every expected number is worked out by hand in the comments.
// Studionet: 211 real transactions recorded with sim_getTransactionsForAddress (test/fixtures/dissent-studionet.json.gz,
// see test/fixtures/capture-dissent-studionet.mjs) and the Transaction Autopsy's curated studionet cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { encodeAbiParameters, encodeEventTopics, toEventSelector, pad } from 'viem';
import { testnetBradbury, testnetClarke } from 'genlayer-js/chains';
import * as D from '../src/dissent/core.mjs';
import * as AP from '../src/appeals/core.mjs';
import * as AU from '../src/autopsy/core.mjs';

const MAIN_ABI = testnetBradbury.consensusMainContract.abi;
const evAbi = (name) => MAIN_ABI.find((x) => x.type === 'event' && x.name === name);
const addr = (s) => '0x' + s.toLowerCase().padStart(40, 'a1');
const txid = (n) => pad('0x' + (0xd15000 + n).toString(16), { size: 32, dir: 'right' }).toLowerCase();
const V = ['11', '22', '33', '44', '55', '66', '77', '88', '99', 'aa', 'bb', 'cc'].map((s) => addr(s.repeat(3)));
const K1 = addr('c0ffee01'); const K2 = addr('c0ffee02'); const AP1 = addr('a99e1101');
let li = 0;
function rawLog(dep, name, args, block) {
  const item = evAbi(name); assert.ok(item, `ABI has ${name}`);
  const indexed = Object.fromEntries(item.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
  const topics = encodeEventTopics({ abi: [item], eventName: name, args: indexed });
  const plain = item.inputs.filter((i) => !i.indexed);
  const data = plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x';
  const main = dep === 'clarke' ? testnetClarke.consensusMainContract.address : testnetBradbury.consensusMainContract.address;
  return { address: main, topics, data, blockNumber: D.hex(block), logIndex: D.hex(li++), blockTimestamp: D.hex(block * 10) };
}
function txLogs(dep, n, contract) {
  const t = txid(n); const out = [];
  const L = (name, args, b) => out.push(rawLog(dep, name, { txId: t, ...args }, b));
  return {
    t, out,
    submit: (b) => L('NewTransaction', { recipient: contract, activator: V[0] }, b),
    propose: (vals, b) => L('TransactionReceiptProposed', { validators: vals }, b),
    votes: (pairs, result, b) => pairs.forEach(([v, vt], k) => L('VoteRevealed', { validator: v, voteType: vt, isLastVote: k === pairs.length - 1 && result != null, result: result ?? 0 }, b)),
    accept: (b) => L('TransactionAccepted', {}, b),
    appeal: (vals, b) => L('AppealStarted', { appellant: AP1, bond: 5n, validators: vals }, b),
    finalize: (b) => L('TransactionFinalized', {}, b),
    undetermined: (b) => L('TransactionUndetermined', {}, b),
  };
}
const V5 = V.slice(0, 5);
// Range scanned: blocks [100, 1000]. Time = block × 10 s.
// T1 (K1) b100: V0-2 agree, V3 disagree, V4 timeout -> Majority agree. 2 dissent, both outvoted (minority).
// T2 (K1) b110: V0-2 disagree, V3-4 agree -> Majority disagree; new proposal V5-9 all agree. 3 dissent rejected (rotated).
// T3 (K2) b120: V4 disagree, rest agree -> Majority agree; appeal panel V5-11: V5-9 disagree, V10-11 agree -> Majority
//    disagree, overturned. V4 vindicated; V5-9 overturned (5). 12 votes.
// T4 (K2) b140: V0 disagree, round not closed -> open. 1 vote.
// T5 (K2) b150: all agree. 5 votes.
// T6 (K1) submitted b50 (before the range), reveals b105: V4 disagree, outvoted. rateOk false (5 votes).
// T8 (K1) b170: all five disagree -> Majority disagree, then TransactionUndetermined. 5 rejected (undetermined).
// T9 (no NewTransaction, no proposal seen) b180: V0 disagree, last vote, result 2 -> "unknown" round, rejected, next not seen.
// T7 (Clarke, K1) b160: V0 disagree, rest agree -> outvoted. Only in the Clarke view.
function scenario() {
  li = 0; const logs = [];
  const t1 = txLogs('bradbury', 1, K1); t1.submit(100); t1.propose(V5, 101); t1.votes([[V[0], 1], [V[1], 1], [V[2], 1], [V[3], 4], [V[4], 3]], 1, 102); t1.accept(102); t1.finalize(300);
  const t2 = txLogs('bradbury', 2, K1); t2.submit(110); t2.propose(V5, 111); t2.votes([[V[0], 4], [V[1], 4], [V[2], 4], [V[3], 1], [V[4], 1]], 2, 112); t2.propose(V.slice(5, 10), 113); t2.votes(V.slice(5, 10).map((v) => [v, 1]), 1, 114); t2.accept(114);
  const t3 = txLogs('bradbury', 3, K2); t3.submit(120); t3.propose(V5, 121); t3.votes([[V[0], 1], [V[1], 1], [V[2], 1], [V[3], 1], [V[4], 4]], 1, 122); t3.accept(122);
  t3.appeal(V.slice(5, 12), 130); t3.votes([...V.slice(5, 10).map((v) => [v, 4]), [V[10], 1], [V[11], 1]], 2, 132); t3.finalize(400);
  const t4 = txLogs('bradbury', 4, K2); t4.submit(140); t4.propose(V5, 141); t4.votes([[V[0], 4]], null, 142);
  const t5 = txLogs('bradbury', 5, K2); t5.submit(150); t5.propose(V5, 151); t5.votes(V5.map((v) => [v, 1]), 1, 152); t5.accept(152);
  const t6 = txLogs('bradbury', 6, K1); t6.submit(50); t6.propose(V5, 55); t6.votes([[V[0], 1], [V[1], 1], [V[2], 1], [V[3], 1], [V[4], 4]], 1, 105);
  const t8 = txLogs('bradbury', 8, K1); t8.submit(170); t8.propose(V5, 171); t8.votes(V5.map((v) => [v, 4]), 2, 172); t8.undetermined(173);
  const t9 = txLogs('bradbury', 9, K1); t9.votes([[V[0], 4]], 2, 180);
  const t7 = txLogs('clarke', 7, K1); t7.submit(160); t7.propose(V5, 161); t7.votes([[V[0], 4], [V[1], 1], [V[2], 1], [V[3], 1], [V[4], 1]], 1, 162);
  for (const x of [t1, t2, t3, t4, t5, t6, t8, t9, t7]) logs.push(...x.out);
  return { logs, ids: { t1: t1.t, t2: t2.t, t3: t3.t, t4: t4.t, t6: t6.t, t8: t8.t, t9: t9.t } };
}
const decoded = (logs) => AP.mergeEvents([], logs.map(D.decodeLog).filter(Boolean).map((e) => { delete e.ts; return e; }));
const time = (b) => b * 10;

test('reuses the Appeals Explorer and Transaction Autopsy cores by import, not by copy', () => {
  for (const k of ['decodeLog', 'replayTx', 'mergeEvents', 'scanBack', 'contextBatches', 'packCache', 'unpackCache', 'createRpc', 'TimeIndex']) assert.equal(D[k], AP[k], k);
  assert.equal(D.STUDIO_RPC, AU.STUDIO_RPC);
  const src = readFileSync(new URL('../src/dissent/core.mjs', import.meta.url), 'utf8');
  assert.match(src, /import \{ analyzeStudio, STUDIO_RPC \} from '\.\.\/autopsy\/core\.mjs'/);
  assert.doesNotMatch(src, /function (decodeLog|replayTx|analyzeStudio|createRpc)\b/);
  const js = readFileSync(new URL('../src/dissent.js', import.meta.url), 'utf8');
  assert.match(js, /from '\.\/dissent\/core\.mjs'/);
});

test('window filter: both ConsensusMain addresses, VoteRevealed topic re-derived from the SDK ABI', () => {
  const f = D.windowFilter();
  assert.deepEqual(f.address, [...AP.MAIN_ADDRESSES]);
  assert.ok(f.topics[0].includes(toEventSelector(evAbi('VoteRevealed'))));
  for (const t of D.WINDOW_TOPICS) assert.ok(AP.CONTEXT_FETCH_TOPICS.includes(t));
  const r = D.chainRequest(100, 200); assert.equal(r.method, 'eth_getLogs'); assert.equal(r.params[0].fromBlock, '0x64'); assert.equal(r.params[0].toBlock, '0xc8');
  assert.match(D.curlOf('https://x', r), /^curl -s https:\/\/x .*"eth_getLogs"/);
});

test('chain scenario: every vote, effect and rate worked out by hand', () => {
  const { logs, ids } = scenario(); const ev = decoded(logs);
  const { votes, txs } = D.chainVotes(ev, { dep: 'bradbury', lo: 100, hi: 1000, time });
  assert.equal(txs, 8);
  const s = D.aggregate(votes);
  assert.deepEqual({ ...s.totals, leaderChecks: undefined }, { votes: 44, dissent: 19, disagree: 18, timeout: 1, changed: 15, unchanged: 3, open: 1, txs: 8, dissentTxs: 7, contracts: 3, validators: 10, allValidators: 12, leaderChecks: undefined });
  assert.deepEqual(s.byEffect, { rejected: 9, overturned: 5, vindicated: 1, minority: 3, upheld: 0, open: 1 });
  assert.equal(s.rates.dissent, 19 / 44); assert.equal(s.rates.changed, 15 / 18);
  const of = (id) => s.rows.filter((v) => v.tx === id);
  assert.deepEqual(of(ids.t1).map((v) => [v.validator, v.cls, v.effect]).sort(), [[V[3], 'disagree', 'minority'], [V[4], 'timeout', 'minority']]);
  assert.ok(of(ids.t2).every((v) => v.effect === 'rejected' && v.next === 'rotated' && v.round === 0));
  assert.deepEqual(of(ids.t3).filter((v) => v.round === 0).map((v) => [v.validator, v.effect]), [[V[4], 'vindicated']]);
  assert.ok(of(ids.t3).filter((v) => v.round === 1).every((v) => v.effect === 'overturned' && v.kind === 'appeal'));
  assert.equal(of(ids.t4)[0].effect, 'open'); assert.equal(of(ids.t4)[0].changed, null);
  assert.ok(of(ids.t8).every((v) => v.next === 'undetermined'));
  assert.deepEqual(of(ids.t9).map((v) => [v.kind, v.effect, v.next, v.contract]), [['unknown', 'rejected', 'not seen', null]]);
  assert.equal(of(ids.t6)[0].rateOk, false);
  // K1: T1 5 + T2 10 + T6 5 + T8 5 = 25 votes; rate excludes T6 (submitted before the range): 10 / 20.
  const k1 = s.topContracts.find((c) => c.contract === K1.toLowerCase());
  assert.deepEqual([k1.votes, k1.dissent, k1.rateVotes, k1.rate, k1.changed], [25, 11, 20, 0.5, 8]);
  const k2 = s.topContracts.find((c) => c.contract === K2.toLowerCase());
  assert.deepEqual([k2.votes, k2.dissent, k2.rate], [18, 7, 7 / 18]);
  assert.equal(s.topContracts.find((c) => c.contract == null).rate, null);
  // Validators: V4 4 of 6 votes; V0 4 of 8 (T1,T2,T3,T4,T5,T6,T8,T9).
  assert.deepEqual(s.validators.slice(0, 2).map((v) => [v.validator, v.dissent, v.votes]), [[V[4], 4, 6], [V[0], 4, 8]]);
  const csv = D.csvRows(s.rows); assert.equal(csv.length, 20); assert.equal(csv[0].length, csv[1].length);
});

test('filters narrow the denominators; type and effect narrow only the rows', () => {
  const { votes } = D.chainVotes(decoded(scenario().logs), { dep: 'bradbury', lo: 100, hi: 1000, time });
  const k2 = D.aggregate(votes, { contract: K2.toLowerCase() }); assert.deepEqual([k2.totals.votes, k2.totals.dissent], [18, 7]);
  const ch = D.aggregate(votes, { effect: 'changed' }); assert.equal(ch.rows.length, 15); assert.equal(ch.totals.dissent, 19);
  assert.equal(D.aggregate(votes, { type: 'timeout' }).rows.length, 1);
  assert.equal(D.aggregate(votes, { effect: 'vindicated' }).rows.length, 1);
  const late = D.aggregate(votes, { from: 1700 }); assert.deepEqual([late.totals.votes, late.totals.dissent], [6, 6]); // T8 (5) + T9 (1)
  const v4 = D.aggregate(votes, { validator: V[4] }); assert.deepEqual([v4.totals.votes, v4.rows.length], [6, 4]);
  assert.equal(D.aggregate(votes, { q: 'c0ffee02' }).totals.votes, 18);
});

test('Clarke is read from the same scan but kept separate; context wanted only for dissent', () => {
  const ev = decoded(scenario().logs);
  const c = D.aggregate(D.chainVotes(ev, { dep: 'clarke', lo: 100, hi: 1000, time }).votes);
  assert.deepEqual([c.totals.votes, c.totals.dissent, c.byEffect.minority], [5, 1, 1]);
  const { ids } = scenario();
  const want = D.dissentContextWanted(ev, 'bradbury', { lo: 100, hi: 1000 }, new Set([ids.t1]));
  assert.deepEqual([...want.keys()].sort(), [ids.t2, ids.t3, ids.t4, ids.t6, ids.t8, ids.t9].sort());
  assert.equal(want.get(ids.t6), 50);
});

const FX = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/dissent-studionet.json.gz', import.meta.url))));
test('studionet fixture: totals, effects and nondet_disagree on 211 real transactions', () => {
  assert.equal(Object.keys(FX.txs).length, 211);
  const votes = Object.values(FX.txs).flatMap(D.studioVotes);
  const s = D.aggregate(votes);
  assert.deepEqual([s.totals.votes, s.totals.dissent, s.totals.disagree, s.totals.timeout, s.totals.dissentTxs, s.totals.contracts], [839, 219, 213, 6, 51, 6]);
  assert.deepEqual(s.byEffect, { rejected: 189, overturned: 6, vindicated: 0, minority: 24, upheld: 0, open: 0 });
  assert.deepEqual(s.nondet, { disagree: 213, carried: 213, byBlock: { 0: 208, 1: 5 } });
  // Independent count straight from the raw receipts (idle seats excluded, leader's own validator-mode check included).
  let dis = 0; let nd = 0; let nonIdle = 0;
  for (const t of Object.values(FX.txs)) for (const r of t.consensus_history.consensus_results) {
    const lv = (r.leader_result || []).find((x) => x?.mode === 'validator');
    for (const x of [...(lv ? [lv] : []), ...(r.validator_results || [])]) { const v = String(x.vote ?? '').toLowerCase(); if (!v || v === 'idle') continue; nonIdle++; if (v === 'disagree') { dis++; if (x.nondet_disagree != null) nd++; } }
  }
  assert.deepEqual([nonIdle, dis, nd], [839, 213, 213]);
});

test('studionet ReleaseAttest attestation 0x62ce2710: the two dissenters ai-audit-trail describes', () => {
  const rows = D.studioVotes(FX.txs['0x62ce271037aace34e6a1fccf1638a5307df5e28ff3a15f359c40cdf5d86a6f6b']).filter((v) => v.effect);
  assert.deepEqual(rows.map((v) => [v.validator.slice(0, 8), v.cls, v.nondet, v.effect, v.label]).sort(),
    [['0x88e148', 'disagree', 1, 'minority', 'Accepted'], ['0xe74a90', 'disagree', 1, 'minority', 'Accepted']]);
  assert.equal(rows.find((v) => v.validator.startsWith('0xe74a90')).model, 'policy:prd-gemini-3.5-flash-lite');
});

test('studionet: the Transaction Autopsy curated cases get the expected effects; trimming changes nothing', () => {
  const A = JSON.parse(readFileSync(new URL('./fixtures/autopsy-studionet.json', import.meta.url)));
  const eff = (h) => D.studioVotes(A.txs[h]).filter((v) => v.effect);
  assert.equal(eff('0x6f3f7153ac8cece18840429357b47081c7d34f172f8126d446ee19ca01c86f64').length, 0); // accepted in round 1
  const ov = eff('0xe748d7d39bfe2b74e508ea7efffae6c1f69661ad35cda677c7d92e1abf0219f9');
  assert.equal(ov.length, 6); assert.ok(ov.every((v) => v.effect === 'overturned' && v.label === 'Validator Appeal Successful'));
  const vt = eff('0x4229dfd78872f8f78b77c1ed1135dc005a0d316ecaf4fe38f32aa24fcc2c541b');
  assert.ok(vt.length === 3 && vt.every((v) => v.cls === 'timeout' && v.effect === 'rejected'));
  const st = eff('0x2318af5be292cb88d6f9f29011a427fec6512f476a2fffef051980948061ed36');
  assert.equal(st.length, 12); assert.deepEqual(st.slice(-3).map((v) => v.next), ['undetermined', 'undetermined', 'undetermined']);
  for (const t of Object.values(A.txs)) assert.deepEqual(D.studioVotes(D.trimStudioTx(t)), D.studioVotes(t));
});

test('studionet read: one sim_getTransactionsForAddress call per address, lower-cased', async () => {
  const calls = []; const rpc = { call: async (m, p) => { calls.push([m, p]); return m === 'sim_getTransactionsForAddress' && p[0].endsWith('1') ? [{ hash: '0x1' }] : { nope: 1 }; } };
  assert.deepEqual(await D.fetchStudioAddress(rpc, '0x' + 'A'.repeat(39) + '1'), [{ hash: '0x1' }]);
  assert.deepEqual(calls[0], ['sim_getTransactionsForAddress', ['0x' + 'a'.repeat(39) + '1']]);
  await assert.rejects(D.fetchStudioAddress(rpc, '0x' + 'b'.repeat(40)), /unexpected answer/);
  assert.equal(D.STUDIO_SEEDS.length, 6); assert.ok(D.STUDIO_SEEDS.every((s) => D.isAddress(s.address) && s.address === s.address.toLowerCase()));
});

test('page: no third-party scripts or styles, explains the difference and why dissent is healthy', () => {
  const html = readFileSync(new URL('../src/dissent.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /<script[^>]+src="https?:/); assert.doesNotMatch(html, /<link[^>]+rel="stylesheet"[^>]+href="https?:/);
  assert.match(html, /<script src="dissent\.js"><\/script>/);
  assert.match(html, /How this page differs from the others/); assert.match(html, /Why dissent is healthy/);
  assert.match(html, /unverified/); assert.match(html, /id="sources"/);
});
