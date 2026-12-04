// Unit tests for the Intelligent Contract explorer (src/contracts/core.mjs).
// Run: npm test     (node --test, no network needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, toEventSelector, pad, toHex } from 'viem';
import { testnetBradbury, testnetClarke } from 'genlayer-js/chains';
import { abi as GLABI } from 'genlayer-js';
import * as K from '../src/contracts/core.mjs';

const FX = JSON.parse(readFileSync(new URL('./fixtures/contracts.json', import.meta.url)));
const require = createRequire(import.meta.url);
const SDK_SRC = readFileSync(require.resolve('genlayer-js').replace(/index\.c?js$/, 'index.js'), 'utf8');
const MAIN_ABI = testnetBradbury.consensusMainContract.abi;
const evAbi = (name) => MAIN_ABI.find((x) => x.type === 'event' && x.name === name);
const addr = (s) => '0x' + s.toLowerCase().padStart(40, '0').slice(-40);
const txid = (n) => pad(toHex(0xc0de000 + n), { size: 32 });
const ZERO = '0x0000000000000000000000000000000000000000';

let li = 0;
/** A raw eth_getLogs entry exactly as a node would return it, encoded from the genlayer-js ABI. */
function rawLog(net, name, args, block, extra = {}) {
  const item = evAbi(name);
  const indexed = Object.fromEntries(item.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
  const topics = encodeEventTopics({ abi: [item], eventName: name, args: indexed });
  const plain = item.inputs.filter((i) => !i.indexed);
  const data = plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x';
  const address = net === 'clarke' ? testnetClarke.consensusMainContract.address : testnetBradbury.consensusMainContract.address;
  return { address, topics, data, blockNumber: K.hex(block), logIndex: K.hex(li++), transactionHash: pad(toHex(block * 1000 + li), { size: 32 }), ...extra };
}
const newTx = (n, recipient, block, ts, net = 'bradbury') => rawLog(net, 'NewTransaction', { txId: txid(n), recipient, activator: addr('ac7') }, block, ts ? { blockTimestamp: K.hex(ts) } : {});
const ev = (name, n, block, ts, args = {}) => rawLog('bradbury', name, { txId: txid(n), ...args }, block, ts ? { blockTimestamp: K.hex(ts) } : {});

/** getStoredTransactionDataLight answer, encoded with the SDK's ABI string. */
function lightResult({ sender = addr('5e0d'), recipient = ZERO, status = 7, result = 1, calldata = '0x', rounds = 1, appealBond = 0n, created = 1764900000 } = {}) {
  const tx = {
    observedAt: 0n, sender, recipient, initialRotations: 0n, txSlot: 0n, createdTimestamp: BigInt(created), lastVoteTimestamp: BigInt(created + 20), randomSeed: pad('0x01', { size: 32 }),
    result, txExecutionHash: pad('0x02', { size: 32 }), txCalldata: calldata, eqBlocksOutputs: '0x', messages: [], queueType: 0, queuePosition: 0n, activator: addr('ac7'), lastLeader: addr('1ead'),
    status, txId: txid(0), readStateBlockRange: { activationBlock: 0n, processingBlock: 0n, proposalBlock: 0n }, numOfRounds: BigInt(rounds),
    lastRound: { round: 0n, leaderIndex: 0n, votesCommitted: 5n, votesRevealed: 5n, appealBond, rotationsLeft: 0n, result, validatorsCount: 5n }, consumedValidatorsCount: 0n,
  };
  return encodeFunctionResult({ abi: K.ABI.rounds, functionName: 'getStoredTransactionDataLight', result: tx });
}
// Deploy and call calldata built with the SDK's own encoders, the way deployContract / writeContract build them.
const deployData = (code, args = [], leaderOnly = false) => GLABI.transactions.serialize([code, GLABI.calldata.encode(GLABI.calldata.makeCalldataObject(undefined, args, undefined)), leaderOnly]);
const callData = (method, args = [], leaderOnly = false) => GLABI.transactions.serialize([GLABI.calldata.encode(GLABI.calldata.makeCalldataObject(method, args, undefined)), leaderOnly]);

// ------------------------------------------------------------------------------------------------
test('deployment addresses match genlayer-js testnetBradbury and testnetClarke', () => {
  assert.equal(testnetBradbury.id, K.CHAIN_ID); assert.equal(testnetClarke.id, K.CHAIN_ID);
  for (const [key, chain] of [['bradbury', testnetBradbury], ['clarke', testnetClarke]]) {
    assert.equal(K.DEPLOYMENTS[key].main, chain.consensusMainContract.address.toLowerCase(), `${key} ConsensusMain`);
    assert.equal(K.DEPLOYMENTS[key].data, chain.consensusDataContract.address.toLowerCase(), `${key} ConsensusData`);
  }
});

test('every topic is an event of the SDK ConsensusMain ABI on both deployments', () => {
  const expected = { New: 'NewTransaction', Accepted: 'TransactionAccepted', Finalized: 'TransactionFinalized', Appeal: 'AppealStarted', Undetermined: 'TransactionUndetermined', Cancelled: 'TransactionCancelled', LeaderTimeout: 'TransactionLeaderTimeout' };
  for (const chain of [testnetBradbury, testnetClarke]) {
    const sdk = new Map(chain.consensusMainContract.abi.filter((x) => x.type === 'event').map((x) => [toEventSelector(x), x]));
    for (const [topic, code] of Object.entries(K.TOPICS)) {
      assert.equal(sdk.get(topic)?.name, expected[code], `${chain.name} ${code}`);
      assert.ok(sdk.get(topic).inputs[0].indexed && sdk.get(topic).inputs[0].type === 'bytes32', 'txId is the first indexed field');
    }
    const nt = sdk.get(Object.keys(K.TOPICS)[0]);
    assert.deepEqual(nt.inputs.map((i) => [i.name, i.type, !!i.indexed]), [['txId', 'bytes32', true], ['recipient', 'address', true], ['activator', 'address', true]]);
  }
});

test('the read path is the SDK getTransaction path, copied verbatim from genlayer-js', () => {
  for (const s of Object.values(K.SDK_ABI_STRINGS)) assert.ok(SDK_SRC.includes(`"${s}"`), `SDK still contains: ${s.slice(0, 60)}…`);
  assert.ok(SDK_SRC.includes(`args: ["${K.BIG_ROUNDS_KEY}"]`), 'SDK resolves ConsensusDataBigRounds through the AddressManager');
  assert.ok(SDK_SRC.includes('functionName: "getStoredTransactionDataLight"'));
  // gen_getContractCode / gen_getContractSchema request shapes on non-Studio chains
  assert.match(SDK_SRC, /const params = client\.chain\.isStudio \? \[address\] : \[\{ address \}\];\s*const result = await client\.request\(\{\s*method: "gen_getContractCode"/);
  assert.match(SDK_SRC, /method: "gen_getContractSchema",\s*params: \[\{ code: codeB64 \}\]/);
  assert.match(SDK_SRC, /type: "deploy",\s*contractAddress: recipient/);
});

test('decodeLog reads NewTransaction and lifecycle events and ignores foreign logs', () => {
  const r = addr('c0ffee');
  const e = K.decodeLog(newTx(1, r, 800000, 1764900000));
  assert.deepEqual({ k: e.k, net: e.net, tx: e.tx, r: e.r, b: e.b, ts: e.ts }, { k: 'New', net: 'bradbury', tx: txid(1), r, b: 800000, ts: 1764900000 });
  assert.equal(K.decodeLog(newTx(2, r, 800001, null, 'clarke')).net, 'clarke');
  assert.equal(K.decodeLog(newTx(3, r, 800001)).ts, undefined, 'no timestamp when the node omits it');
  const ap = K.decodeLog(ev('AppealStarted', 1, 800010, 0, { appellant: addr('a99'), bond: 1400n, validators: [addr('1'), addr('2')] }));
  assert.equal(ap.k, 'Appeal'); assert.equal(ap.tx, txid(1));
  assert.equal(K.decodeLog({ ...newTx(4, r, 1), address: addr('dead') }), null, 'another contract emitting the same event');
  assert.equal(K.decodeLog({ ...newTx(5, r, 1), topics: [pad('0x99', { size: 32 }), txid(5)] }), null, 'unknown topic');
});

test('decodeLight: a deploy record yields the source, deployer and SDK status names', () => {
  const rec = K.decodeLight(lightResult({ sender: addr('de91'), recipient: addr('c0ffee'), calldata: deployData(FX.sources.storage, ['hello']) }));
  assert.equal(rec.kind, 'deploy'); assert.equal(rec.code, FX.sources.storage); assert.equal(rec.sender, addr('de91')); assert.equal(rec.recipient, addr('c0ffee'));
  assert.equal(rec.statusName, 'FINALIZED'); assert.equal(rec.resultName, 'MAJORITY_AGREE'); assert.equal(rec.leaderOnly, false); assert.equal(rec.rounds, 1);
  assert.ok(!('code' in K.slimRecord(rec)), 'cached records drop the source');
});

test('decodeLight: a call record yields the method; odd records are labelled, not guessed', () => {
  const rec = K.decodeLight(lightResult({ recipient: addr('c0ffee'), calldata: callData('update_storage', ['x']), status: 5, result: 2, rounds: 2, appealBond: 1400n }));
  assert.deepEqual([rec.kind, rec.method, rec.statusName, rec.resultName, rec.appealBond], ['call', 'update_storage', 'ACCEPTED', 'MAJORITY_DISAGREE', '1400']);
  assert.equal(K.decodeLight(lightResult({ recipient: addr('c0ffee'), calldata: callData('ping', [], true) })).leaderOnly, true);
  assert.equal(K.decodeLight(lightResult({ calldata: callData(undefined) })).method, null);
  assert.equal(K.decodeLight(lightResult({ sender: ZERO, status: 0 })).kind, 'missing');
  assert.equal(K.decodeLight(lightResult({ calldata: '0xdeadbeef' })).kind, 'unknown');
  assert.equal(K.decodeLight(lightResult({ status: 42 })).statusName, 'status 42');
});

function scenario() {
  li = 0;
  const A = addr('a1'); const B = addr('b2');
  const day1 = 1764892800; // 2025-12-05T00:00Z in seconds (any midnight works)
  const logs = [
    newTx(1, A, 800000, day1 + 100), ev('TransactionAccepted', 1, 800005, day1 + 120), ev('TransactionFinalized', 1, 800100, day1 + 1900),
    newTx(2, A, 800200, day1 + 2000), ev('TransactionAccepted', 2, 800210, day1 + 2030),
    ev('AppealStarted', 2, 800220, day1 + 2100, { appellant: addr('a99'), bond: 1400n, validators: [addr('1')] }), ev('TransactionFinalized', 2, 800400, day1 + 5000),
    newTx(3, ZERO, 900000, day1 + 3 * 86400 + 50), // a deploy announced with a zero recipient
    newTx(4, B, 900100, day1 + 3 * 86400 + 900), ev('TransactionLeaderTimeout', 4, 900110, day1 + 3 * 86400 + 950),
    newTx(5, A, 900200, day1 + 3 * 86400 + 1000),
    ev('TransactionFinalized', 99, 900300, day1 + 3 * 86400 + 2000), // finalisation of a tx submitted before the scan
  ];
  const events = logs.map(K.decodeLog);
  const recs = new Map([
    [txid(1), K.decodeLight(lightResult({ sender: addr('de91'), recipient: A, calldata: deployData(FX.sources.storage, ['a']) }))],
    [txid(2), K.decodeLight(lightResult({ recipient: A, calldata: callData('update_storage', ['b']) }))],
    [txid(3), K.decodeLight(lightResult({ sender: addr('de92'), recipient: B, calldata: deployData(FX.sources.oracle) }))],
    [txid(5), K.decodeLight(lightResult({ recipient: A, calldata: callData('update_storage', ['c']) }))],
  ]);
  return { A, B, day1, events, recs };
}

test('buildIndex: contracts, deployers, tx counts, appeals, finality and last activity', () => {
  const { A, B, day1, events, recs } = scenario();
  const ix = K.buildIndex(events, recs);
  assert.equal(ix.contracts.size, 2); assert.deepEqual(ix.unresolved, []);
  const a = ix.contracts.get(A);
  assert.equal(a.txCount, 3); assert.deepEqual(a.txIds, [txid(5), txid(2), txid(1)], 'newest first');
  assert.deepEqual(a.deploy, { tx: txid(1), block: 800000, ts: day1 + 100, deployer: addr('de91'), leaderOnly: false });
  assert.equal(a.appealed, 1); assert.deepEqual(a.finality.sort((x, y) => x - y), [1800, 3000]); assert.equal(a.finalityP50, 1800);
  assert.equal(a.lastB, 900200); assert.equal(a.lastTs, day1 + 3 * 86400 + 1000); assert.deepEqual(a.methods, { update_storage: 2 });
  const b = ix.contracts.get(B);
  assert.equal(b.txCount, 2, 'zero-recipient deploy is attributed to the address in its stored record');
  assert.equal(b.deploy.deployer, addr('de92')); assert.equal(b.deploy.block, 900000); assert.equal(b.origin, 'deployed');
  assert.equal(ix.txs.get(txid(4)).leaderTimeouts, 1);
  assert.equal(ix.txs.get(txid(99)).contract, null, 'events without a NewTransaction in range are not counted');
});

test('buildIndex without records: zero-recipient submissions wait for their record, and recordsNeeded asks for them first', () => {
  const { A, B, events, recs } = scenario();
  const ix = K.buildIndex(events, new Map());
  assert.deepEqual(ix.unresolved, [txid(3)]);
  assert.equal(ix.contracts.get(B).txCount, 1); assert.equal(ix.contracts.get(A).origin, 'pending');
  const need = K.recordsNeeded(ix, new Map());
  assert.equal(need[0], txid(3)); assert.deepEqual(new Set(need), new Set([txid(3), txid(4), txid(1)]));
  // once everything is read nothing more is needed; a contract whose first tx is a call is "not-a-deploy"
  const partial = new Map(recs); partial.set(txid(4), K.decodeLight(lightResult({ recipient: B, calldata: callData('judge_claim') })));
  partial.delete(txid(3));
  const ix2 = K.buildIndex(events, partial);
  assert.equal(ix2.contracts.get(B).origin, 'not-a-deploy');
  assert.deepEqual(K.recordsNeeded(K.buildIndex(events, recs), recs), [], 'every contract\'s first transaction has its record');
});

test('timestamps fall back to the TimeIndex when logs carry none', () => {
  const { A, events, recs } = scenario();
  const bare = events.map(({ ts, ...e }) => e);
  const time = new K.TimeIndex([[800000, 10], [800100, 70]]);
  const a = K.buildIndex(bare, recs, time).contracts.get(A);
  assert.equal(a.deploy.ts, 10); assert.deepEqual(a.finality, [60], 'only transactions with both exact timestamps are timed');
});

test('statistics: deploys per UTC day with gaps filled, most active contracts, summary', () => {
  const { A, B, day1, events, recs } = scenario();
  const ix = K.buildIndex(events, recs);
  const days = K.perDay(ix);
  assert.deepEqual(days.map((d) => d.day), ['2025-12-05', '2025-12-06', '2025-12-07', '2025-12-08']);
  assert.deepEqual(days.map((d) => d.deploys), [1, 0, 0, 1]); assert.deepEqual(days.map((d) => d.txs), [2, 0, 0, 3]); assert.deepEqual(days.map((d) => d.active), [1, 0, 0, 2]);
  assert.deepEqual(K.mostActive(ix, 5), [{ addr: A, txs: 3 }, { addr: B, txs: 2 }]);
  assert.deepEqual(K.mostActive(ix, 5, day1 + 3 * 86400), [{ addr: B, txs: 2 }, { addr: A, txs: 1 }]);
  const s = K.summary(ix, day1 + 3 * 86400 + 2000);
  assert.equal(s.contracts, 2); assert.equal(s.deploys, 2); assert.equal(s.transactions, 5); assert.equal(s.accepted, 2); assert.equal(s.finalized, 2);
  assert.equal(s.appealed, 1); assert.equal(s.appealRate, 0.5); assert.equal(s.finality.p50, 1800); assert.equal(s.tx24h, 3); assert.equal(s.active24h, 2); assert.equal(s.deploys24h, 1);
  assert.deepEqual(s.byNet, { bradbury: 2 });
});

test('public methods and features are read from source with the studio-ecosystem rules', () => {
  const pm = K.publicMethods(FX.sources.oracle);
  assert.deepEqual(pm.map((m) => [m.name, m.kind]), [['judge_claim', 'write'], ['tip', 'write (payable)'], ['get_verdict', 'view']]);
  assert.deepEqual(pm[0].params, ['claim_id: str', 'evidence_url: str', 'extra: dict[str, int] = {}'], 'multi-line signature, nested commas');
  assert.equal(pm[2].ret, 'str');
  assert.ok(!pm.some((m) => m.name === '_fetch' || m.name === 'leader' || m.name === '__init__'), 'private and nested functions are not public');
  const f = K.features(FX.sources.oracle);
  assert.deepEqual(f.classes, ['PriceJudge']); assert.equal(f.header, 'v0.1.0'); assert.equal(f.depends, 'test');
  assert.deepEqual(f.tags, ['LLM', 'web', 'comparative', 'payable']);
  assert.deepEqual(K.features(FX.sources.storage).tags, []);
  assert.deepEqual(K.publicMethods(FX.sources.storage).map((m) => m.name), ['get_storage', 'update_storage']);
});

test('schemaMethods renders the SDK ContractSchema shape', () => {
  const rows = K.schemaMethods(FX.schema);
  assert.deepEqual(rows.map((r) => [r.name, r.kind, r.params.join(', '), r.ret]), [
    ['get_storage', 'view', '', 'string'], ['tip', 'write (payable)', 'note=: string', 'null'], ['update_storage', 'write', 'new_storage: string', 'null']]);
  assert.equal(K.schemaMethods({ nope: 1 }), null);
  assert.equal(K.isMethodMissing({ code: -32601, message: 'x' }), true);
  assert.equal(K.isMethodMissing(new Error('the method gen_getContractCode does not exist/is not available')), true);
  assert.equal(K.isMethodMissing(new Error('rpc -32017: rate limited')), false);
});

test('gen_getContractCode base64 answers decode to UTF-8 source', () => {
  const src = FX.sources.oracle + '\n# naïve ✓ 日本\n';
  assert.equal(K.decodeCodeB64(K.encodeCodeB64(src)), src);
  assert.throws(() => K.decodeCodeB64({}), /base64/);
});

test('full-text search: every term must match, phrases, case, line numbers and ranking', () => {
  const S = new Map([[addr('a1'), FX.sources.storage], [addr('b2'), FX.sources.oracle], [addr('c3'), ''], [addr('d4'), null]]);
  assert.deepEqual(K.parseQuery('  Exec_Prompt "give coin"  exec_prompt '), ['exec_prompt', 'give coin']);
  assert.deepEqual(K.searchSources(S, 'storage').map((r) => r.addr), [addr('a1')]);
  const r = K.searchSources(S, 'EXEC_PROMPT web.render');
  assert.equal(r.length, 1); assert.equal(r[0].addr, addr('b2'));
  assert.deepEqual(r[0].lines.map((l) => l.n), [15, 26]);
  assert.match(r[0].lines[0].text, /web\.render/);
  assert.equal(K.searchSources(S, '"give coin"')[0].addr, addr('b2'));
  assert.deepEqual(K.searchSources(S, 'storage nothing-like-this'), []);
  assert.deepEqual(K.searchSources(S, '   '), []);
  const both = K.searchSources(S, 'gl.public');
  assert.deepEqual(both.map((x) => x.addr), [addr('b2'), addr('a1')], 'more hits rank first');
  assert.equal(both[0].lines.length, 3, 'snippets are capped');
});

test('hashSource de-duplicates identical sources only', () => {
  assert.equal(K.hashSource(FX.sources.storage), K.hashSource(String(FX.sources.storage)));
  assert.notEqual(K.hashSource(FX.sources.storage), K.hashSource(FX.sources.storage + ' '));
});

test('event cache round-trips and rejects other versions', () => {
  const { events } = scenario();
  const packed = JSON.parse(JSON.stringify(K.packEvents({ lo: 800000, hi: 900300, events, savedAt: 1 })));
  const back = K.unpackEvents(packed);
  assert.equal(back.lo, 800000); assert.equal(back.events.length, events.length);
  assert.deepEqual(back.events.map((e) => [e.k, e.net, e.tx, e.r ?? null, e.b, e.ts ?? null]), events.map((e) => [e.k, e.net, e.tx, e.r ?? null, e.b, e.ts ?? null]));
  assert.equal(K.unpackEvents({ ...packed, v: 99 }), null); assert.equal(K.unpackEvents({ ...packed, lo: 5, hi: 1 }), null);
});

test('scanLogs covers the range newest first with no gaps, asks for both contracts and all topics, and shrinks on errors', async () => {
  const calls = []; let failOnce = true;
  const rpc = { call: async (m, [f]) => {
    calls.push(f);
    assert.equal(m, 'eth_getLogs'); assert.deepEqual(f.address, K.MAIN_ADDRESSES); assert.deepEqual(f.topics, [K.TOPIC_LIST]);
    if (failOnce) { failOnce = false; throw new Error('range too large'); }
    return [];
  } };
  const seen = [];
  await K.scanLogs(rpc, { from: 1000, to: 20000, onChunk: ({ from, to }) => { seen.push([from, to]); } });
  assert.equal(seen[0][1], 20000); assert.equal(seen.at(-1)[0], 1000);
  for (let i = 1; i < seen.length; i++) assert.equal(seen[i][1], seen[i - 1][0] - 1, 'contiguous');
  assert.equal(parseInt(calls[1].toBlock, 16) - parseInt(calls[1].fromBlock, 16) + 1, 1000, 'halved after the error');
  const stopped = []; await K.scanLogs({ call: async () => [] }, { from: 0, to: 99999, onChunk: (c) => { stopped.push(c); return false; } });
  assert.equal(stopped.length, 1, 'onChunk can stop the scan');
});
