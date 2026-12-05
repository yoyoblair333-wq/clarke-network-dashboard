// Unit tests for the Message Explorer (src/messages/core.mjs). Run: npm test (no network).
// Chain 4221: test/fixtures/messages-chain.json, logs encoded with viem from the genlayer-networks f1f0c92 fragments
// (test/fixtures/make-messages-chain.mjs); twelve hand-worked cases, five negative controls and one log of every
// decoded event kind on both deployments. Every log is also decoded by scripts/messages_crosscheck.py (standard-library
// Python, its own Keccak) and by viem's decodeEventLog, and the three are compared field by field.
// Studionet: test/fixtures/messages-studionet.json, real transactions recorded with eth_getTransactionByHash
// (test/fixtures/capture-messages-studionet.mjs) from clarke-validator-kit research/accepted-messages-appeals.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { toEventSelector, decodeEventLog } from 'viem';
import * as M from '../src/messages/core.mjs';
import * as K from '../src/contracts/core.mjs';
import * as CONS from '../src/consensus/core.mjs';

const FX = JSON.parse(readFileSync(new URL('./fixtures/messages-chain.json', import.meta.url), 'utf8'));
const SN = JSON.parse(readFileSync(new URL('./fixtures/messages-studionet.json', import.meta.url), 'utf8'));
const I = FX.ids;
const name = (tx) => Object.entries(I).find(([, v]) => v === tx)?.[0] || tx;
const time = (b) => FX.baseTs + (b - 1000) * FX.secondsPerBlock;
const EVENTS = M.mergeEvents([], FX.scenario.map(M.decodeLog));

// ------------------------------------------------------------------------------------------------ provenance
test('fragments come from genlayer-networks f1f0c92: 20 Messages, 26 MessagePayments, 10 ConsensusMainWithFees events per deployment', () => {
  assert.equal(M.ABI.source.commit, 'f1f0c92ab7503eb127c1b55d8e300359a08a9242');
  for (const dep of ['bradbury', 'clarke']) {
    assert.equal(M.ABI.events[dep].messages.length, 20);
    assert.equal(M.ABI.events[dep].payments.length, 26);
    assert.equal(M.ABI.events[dep].main.length, 10);
  }
  assert.equal(M.ABI.deployments.bradbury.folder, 'bradbury-phase-3');
  assert.equal(M.ABI.deployments.clarke.folder, 'clarke');
});
test('every topic0 re-derives from its signature, and Bradbury and Clarke declare the same events', () => {
  for (const dep of ['bradbury', 'clarke']) for (const g of ['messages', 'payments', 'main']) for (const f of M.ABI.events[dep][g]) {
    assert.equal(f.sig, `${f.name}(${f.inputs.map((i) => i.type).join(',')})`);
    assert.equal(toEventSelector(f.sig), f.topic0, f.sig);
  }
  for (const g of ['messages', 'payments', 'main']) assert.deepEqual(M.ABI.events.bradbury[g], M.ABI.events.clarke[g], g);
});
test('every decoded event kind has a catalogue entry and nothing else does; four headline failures', () => {
  const names = new Set(Object.values(M.ABI.events.clarke).flat().map((f) => f.name));
  assert.equal(names.size, 49);
  assert.deepEqual([...names].sort(), Object.keys(M.KINDS).sort());
  assert.deepEqual(Object.keys(M.KINDS).filter((k) => M.KINDS[k].headline).sort(), [...M.HEADLINE_FAILURES].sort());
  assert.equal(M.FAILURE_KINDS.length, 13);
});
test('deployment addresses agree with the other pages (same ConsensusMain per deployment)', () => {
  for (const dep of ['bradbury', 'clarke']) assert.equal(M.DEPLOYMENTS[dep].main, K.DEPLOYMENTS[dep].main);
  assert.equal(M.DEPLOYMENTS.clarke.messages, '0x9340438064e2b0479427629b7f4766896445e2c7');
  assert.equal(M.DEPLOYMENTS.clarke.payments, '0xf3d9c608c8518c1932665bf451ab98fa6cce6e77');
  assert.equal(M.DEPLOYMENTS.bradbury.messages, '0x6de24de6299c81e4302d12a53191b204c8924c79');
  assert.equal(M.DEPLOYMENTS.bradbury.payments, '0x57edad932353136ca5b4763a10020faf9ae6107b');
});
test('the window read leaves out only the per-transaction lifecycle records; the context read asks for them by id', () => {
  const w = M.windowFilter();
  assert.equal(w.address.length, 6);
  assert.equal(w.topics[0].length, 49 - 6);
  for (const k of M.CONTEXT_ONLY) assert.ok(!w.topics[0].includes(M.TOPIC[k]), k);
  const c = M.contextFilter('clarke', [I.P1]);
  assert.deepEqual(c.address, [M.DEPLOYMENTS.clarke.payments, M.DEPLOYMENTS.clarke.main]);
  assert.deepEqual(c.topics[1], [I.P1]);
});

// ------------------------------------------------------------------------------------------------ fixtures and decoding
test('the chain fixture is reproducible: regenerating it gives the same bytes', () => {
  const before = readFileSync(new URL('./fixtures/messages-chain.json', import.meta.url), 'utf8');
  execFileSync(process.execPath, [new URL('./fixtures/make-messages-chain.mjs', import.meta.url).pathname]);
  assert.equal(readFileSync(new URL('./fixtures/messages-chain.json', import.meta.url), 'utf8'), before);
});
test('every scenario and coverage log decodes; the five negative controls do not, each for its own reason', () => {
  assert.equal(FX.scenario.length, 45); assert.equal(FX.coverage.length, 112);
  for (const l of [...FX.scenario, ...FX.coverage]) assert.ok(M.decodeLog(l), JSON.stringify(l).slice(0, 120));
  const why = FX.negative.map((l) => M.decodeLogWhy(l).why);
  assert.deepEqual(why, [
    'address is not a Messages, MessagePayments or ConsensusMain contract of Bradbury or Clarke',
    'topic0 is not declared by clarke main',
    'InternalMessageProcessed: expected 4 topics, got 3',
    'ExternalMessageExecutionReleased: data longer than the fields',
    'ExternalMessageFailedRefundable: recipient: address word has high bits',
  ]);
});
test('coverage: one log of each of the 56 fragments on each deployment decodes to its own name and deployment', () => {
  const got = FX.coverage.map(M.decodeLog).map((e) => `${e.dep}:${e.src}:${e.e}`);
  const want = ['bradbury', 'clarke'].flatMap((dep) => ['messages', 'payments', 'main'].flatMap((g) => M.ABI.events[dep][g].map((f) => `${dep}:${g}:${f.name}`)));
  assert.deepEqual(got, want);
});
const norm = (v) => (typeof v === 'bigint' || typeof v === 'number' ? v.toString() : typeof v === 'string' ? v.toLowerCase() : v);
test("viem's decodeEventLog agrees with the page's decoder on every field of every log", () => {
  for (const l of [...FX.scenario, ...FX.coverage]) {
    const ev = M.decodeLog(l); const f = M.ABI.events[ev.dep][ev.src].find((x) => x.name === ev.e);
    const v = decodeEventLog({ abi: [{ type: 'event', name: f.name, inputs: f.inputs }], topics: l.topics, data: l.data, strict: true });
    assert.equal(v.eventName, ev.e);
    assert.deepEqual(Object.keys(ev.args).sort(), Object.keys(v.args).sort());
    for (const [k, x] of Object.entries(v.args)) assert.deepEqual(ev.args[k], norm(x), `${ev.e}.${k}`);
  }
});
const py = spawnSync('python3', ['-I', new URL('../scripts/messages_crosscheck.py', import.meta.url).pathname, new URL('./fixtures/messages-chain.json', import.meta.url).pathname], { encoding: 'utf8' });
const PY = py.status === 0 ? JSON.parse(py.stdout) : null;
test('independent Python decoder (own Keccak, standard library): identical output field by field', { skip: PY ? false : `python3 unavailable: ${py.error?.message || py.stderr}` }, () => {
  let fields = 0;
  for (const part of ['scenario', 'negative', 'coverage']) {
    FX[part].forEach((l, k) => {
      const js = M.decodeLog(l); const p = PY[part][k];
      assert.equal(p.decoded, !!js, `${part}[${k}] decoded`);
      if (!js) return;
      for (const key of ['dep', 'src', 'e', 'b', 'i', 'h', 'tx']) { assert.deepEqual(p[key], js[key], `${part}[${k}].${key}`); fields++; }
      assert.deepEqual(Object.keys(p.args).sort(), Object.keys(js.args).sort());
      for (const a of Object.keys(js.args)) { assert.deepEqual(p.args[a], js.args[a], `${part}[${k}].args.${a}`); fields++; }
    });
  }
  assert.ok(fields > 1000, `compared ${fields} fields`);
  // the Python summary: failure counts, edges and external message keys per deployment
  for (const dep of ['bradbury', 'clarke']) {
    const f = M.failures(EVENTS, { dep }).counts; const nonzero = Object.fromEntries(Object.entries(f).filter(([, n]) => n));
    assert.deepEqual(PY.summary[dep].failures, nonzero, dep);
    const t = M.buildTrees(EVENTS, { dep });
    assert.deepEqual(PY.summary[dep].edges, t.edges.map((e) => [e.parent, e.child]).sort((a, b) => (a.join() < b.join() ? -1 : 1)));
    const ext = [...t.nodes.values()].flatMap((n) => [...n.ext.values()].filter((m) => m.msgIdx != null).map((m) => [m.tx, m.msgIdx])).sort((a, b) => (a.join() < b.join() ? -1 : 1));
    assert.deepEqual(PY.summary[dep].external, ext);
  }
});

// ------------------------------------------------------------------------------------------------ trees (hand-worked)
test('C1 three-level tree: P1 -> C1a (accepted, MessagesOnAcceptance) -> G1 (accepted, msgId = effect id); P1 -> C1b (finalized, same EVM tx)', () => {
  const t = M.buildTrees(EVENTS, { dep: 'clarke', time });
  const P1 = t.nodes.get(I.P1);
  assert.equal(P1.depth, 3); assert.equal(P1.size, 4); assert.equal(P1.parent, null);
  assert.deepEqual(P1.edges.map((e) => [name(e.child), e.phase, e.phaseWhy, e.kind]), [
    ['C1a', 'accepted', 'MessagesOnAcceptance names it', 'internal'],
    ['C1b', 'finalized', "same EVM transaction as the parent's TransactionFinalized", 'internal'],
  ]);
  const C1a = t.nodes.get(I.C1a);
  assert.equal(C1a.parent, I.P1); assert.equal(C1a.recipient, FX.addresses.sink);
  assert.deepEqual(C1a.edges.map((e) => [name(e.child), e.phase, e.phaseWhy]), [['G1', 'accepted', 'MessagesOnAcceptance names it']]);
  assert.equal(t.nodes.get(I.G1).recipient, FX.addresses.sink2);
  assert.equal(P1.life.accepted.b, 1200); assert.equal(P1.life.finalized.b, 1300);
  assert.equal(P1.edges[0].ts, time(1200));
});
test('C8 an edge known only from InternalChildFeeSetupFailed is kept, flagged, phase unknown; C12 conflicting phase evidence gives unknown', () => {
  const t = M.buildTrees(EVENTS, { dep: 'clarke' });
  const e8 = t.nodes.get(I.P8).edges[0];
  assert.deepEqual([name(e8.child), e8.feeSetupFailed, e8.phase, e8.messageIndex, e8.recipient], ['C8', true, 'unknown', '0', FX.addresses.sink2]);
  const e12 = t.nodes.get(I.P12).edges[0];
  assert.deepEqual([name(e12.child), e12.phase, e12.phaseWhy], ['C12', 'unknown', 'events disagree on the phase']);
});
test('roots on Clarke, newest first; Bradbury is decoded on its own and never mixed in', () => {
  const t = M.buildTrees(EVENTS, { dep: 'clarke' });
  assert.deepEqual(t.roots.map((r) => name(r.tx)), ['P12', 'P8', 'P7', 'P6', 'P5', 'P4', 'P3', 'P2', 'P1', 'P9']);
  assert.ok(!t.nodes.has(I.Pb));
  const b = M.buildTrees(EVENTS, { dep: 'bradbury' });
  assert.deepEqual(b.roots.map((r) => name(r.tx)), ['Pb']);
  assert.deepEqual(b.roots[0].edges.map((e) => [name(e.child), e.phase, e.phaseWhy]), [['Cb', 'accepted', "same EVM transaction as the parent's TransactionAccepted"]]);
  assert.deepEqual(b.roots[0].failures.map((f) => f.e), ['InternalMessageCreationFailed']);
});
test('negative control: a child whose parent edge is outside the window shows as "parent not in window", attached to nothing', () => {
  const full = M.buildTrees(EVENTS, { dep: 'clarke' });
  assert.equal(full.nodes.get(I.O9).parent, I.P9); assert.equal(full.orphans.length, 0);
  const fromTs = time(1100);
  const win = EVENTS.filter((x) => (x.ts ?? time(x.b)) >= fromTs);
  const t = M.buildTrees(win, { dep: 'clarke' });
  const O9 = t.nodes.get(I.O9);
  assert.equal(O9.parent, null); assert.equal(O9.parentMissing, true);
  assert.deepEqual(t.orphans.map((n) => name(n.tx)), ['O9']);
  assert.ok(!t.nodes.has(I.P9));
  for (const n of t.nodes.values()) assert.ok(!n.edges.some((e) => e.child === I.O9));
  assert.equal(M.summarize(EVENTS, { dep: 'clarke', time, fromTs }).orphans, 1);
});
test('negative control: a colliding topic from an unrelated contract adds nothing to any tree', () => {
  const extra = M.mergeEvents([...EVENTS], FX.negative.map(M.decodeLog).filter(Boolean));
  assert.equal(extra.length, EVENTS.length);
  assert.ok(!M.buildTrees(extra, { dep: 'clarke' }).nodes.get(I.C8).edges.length);
});

// ------------------------------------------------------------------------------------------------ external ledger
test('C2 external message refunded: reserved 1e14, reimbursed 4e13 + 6e13 to origin, refund owed 0.5 GEN, error linked through msgId', () => {
  const r = M.ledger(EVENTS, { dep: 'clarke', time }).find((x) => x.tx === I.P2);
  assert.equal(r.status, 'message failed');
  assert.deepEqual([r.reserved, r.reimbursed, r.refundToOrigin, r.refundOwedTotal, r.refundedTotal], ['100000000000000', '40000000000000', '60000000000000', '500000000000000000', '500000000000000000']);
  assert.equal(r.messages.length, 1);
  const m = r.messages[0];
  assert.deepEqual([m.key, m.msgId, m.recipient, m.value, m.state, m.phase, m.kind], ['0', I.msgX, FX.addresses.ext, '500000000000000000', 'reimbursed', 'finalized', 'external']);
  assert.deepEqual(m.failures.map((f) => f.e), ['MessageExternalError', 'ExternalMessageFailedRefundable']);
  assert.equal(m.reimbursed.gasUsed, '40000'); assert.equal(m.reserved.gasLimit, '100000');
  assert.equal(M.gen(r.refundOwedTotal), '0.5'); assert.equal(r.ts, time(1400));
});
test('C3 freeze and release; C5 an out-of-gas with no index link stays under its msgId; C6 reimbursement failed; C7 unissued', () => {
  const L = Object.fromEntries(M.ledger(EVENTS, { dep: 'clarke' }).map((r) => [name(r.tx), r]));
  assert.deepEqual(Object.keys(L), ['P7', 'P6', 'P5', 'P3', 'P2']);
  assert.equal(L.P3.status, 'frozen, then released');
  assert.deepEqual(L.P3.frozen, { declaredValue: '2000000000000000000', availableLimit: '1000000000000000000', b: 1500 });
  assert.deepEqual([L.P3.released, L.P3.claimedTotal, L.P3.toGhostTotal, L.P3.messages[0].state], ['100000000000000', '1000000000000000000', '1000000000000000000', 'released']);
  assert.deepEqual(L.P5.messages.map((m) => [m.key, m.state]), [['1', 'reimbursed'], [`id:${I.msgY}`, 'failed']]);
  assert.equal(L.P5.status, 'message failed');
  assert.deepEqual([L.P6.status, L.P6.messages[0].state], ['payment failed', 'reimbursement failed']);
  assert.deepEqual([L.P7.status, L.P7.unissued, L.P7.remainder, L.P7.armed], ['unissued at finalization', { value: '300000000000000000', count: '2' }, { origin: FX.addresses.origin, value: '5000' }, { source: '1', entitlement: '5000' }]);
});

// ------------------------------------------------------------------------------------------------ failures, totals
test('failures: every kind counted (zeros kept), headline 4 on Clarke and 1 on Bradbury, newest first', () => {
  const f = M.failures(EVENTS, { dep: 'clarke', time });
  assert.equal(f.total, 7); assert.equal(f.headline, 4);
  assert.deepEqual(Object.keys(f.counts).sort(), [...M.FAILURE_KINDS].sort());
  assert.deepEqual(Object.fromEntries(Object.entries(f.counts).filter(([, n]) => n)), {
    ExternalMessageFailedRefundable: 1, MessageExternalError: 1, MessageExternalOutOfGas: 1, InternalMessageCreationFailed: 1, InternalChildFeeSetupFailed: 1, ExternalMessageReimbursementFailed: 1, UnissuedMessagesAtFinalization: 1,
  });
  assert.deepEqual(f.rows.map((r) => r.b), [2900, 2800, 2700, 2600, 1700, 1400, 1400]);
  assert.equal(f.rows.find((r) => r.e === 'InternalMessageCreationFailed').detail, `message #2 to ${FX.addresses.sink}`);
  assert.equal(M.failures(EVENTS, { dep: 'bradbury' }).headline, 1);
});
test('network totals per UTC day (hand-worked from the fixture)', () => {
  assert.deepEqual(M.dailyTotals(EVENTS, { dep: 'clarke', time }), [
    { day: '2026-12-02', events: 14, children: 2, issuedAccepted: 1, issuedFinalized: 0, reserved: 2, reimbursed: '30000000000000', failures: 4, headline: 3 },
    { day: '2026-12-01', events: 23, children: 4, issuedAccepted: 2, issuedFinalized: 0, reserved: 2, reimbursed: '40000000000000', failures: 3, headline: 1 },
  ]);
});
test('window summary and hypothesis: held when a headline failure fired, "zero" otherwise', () => {
  const s = M.summarize(EVENTS, { dep: 'clarke', time });
  assert.deepEqual([s.roots, s.children, s.orphans, s.external, s.maxDepth, s.ledgerRows, s.failures, s.headlineFailures, s.hypothesis], [10, 6, 0, 5, 3, 5, 7, 4, 'held']);
  assert.deepEqual(s.phases, { accepted: 2, finalized: 1, unknown: 3 });
  const late = M.summarize(EVENTS, { dep: 'clarke', time, fromTs: time(3000) });
  assert.equal(late.hypothesis, 'zero'); assert.equal(late.headlineFailures, 0);
  assert.equal(M.configLog(EVENTS, { dep: 'clarke' }).length, 3);
});
test('declared messages from the stored record pair with edges by recipient and phase, in order', () => {
  const t = M.buildTrees(EVENTS, { dep: 'clarke' });
  const declared = M.declaredMessages([
    { messageType: 1, recipient: FX.addresses.sink, value: 7n, onAcceptance: true, declaredBudget: 100n, callKey: '0x', useBalance: false, data: '0x1234' },
    { messageType: 0, recipient: FX.addresses.ext, value: 9n, onAcceptance: false, declaredBudget: 5n, callKey: '0x', useBalance: true, data: '0x' },
    { messageType: 1, recipient: FX.addresses.sink, value: 0n, onAcceptance: false, declaredBudget: 50n, callKey: '0x', useBalance: false, data: '0x' },
  ]);
  assert.deepEqual(declared.map((d) => [d.type, d.dataBytes]), [['internal', 2], ['external', 0], ['internal', 0]]);
  const m = M.matchDeclared(t.nodes.get(I.P1), declared, t.nodes);
  assert.deepEqual(m.pairs.map((p) => [name(p.edge.child), p.msg?.index, p.edge.value, p.edge.fee]), [['C1a', 0, '7', '100'], ['C1b', 2, '0', '50']]);
  assert.deepEqual(m.unmatched.map((d) => d.index), [1]);
});

// ------------------------------------------------------------------------------------------------ studionet
function studioRpc(records) {
  const calls = [];
  return { calls, call: async (method, params) => { calls.push([method, params[0]]); if (method !== 'eth_getTransactionByHash') throw new Error('unexpected'); const r = records[String(params[0]).toLowerCase()]; if (!r) { const e = new Error('rpc -32001: transaction not found'); e.code = -32001; throw e; } return r; } };
}
test('studionet: the overturned-appeal parent has 4 children, 2 of them not in its final message list (orphans of the overturned execution)', async () => {
  const h = '0x64c55fbdac46e1e86f2f4ab4f32ec16cf970a3833eedfcc9b81960e81cbe383c';
  const rpc = studioRpc(SN.records);
  const r = await M.fetchStudioTree(rpc, h);
  assert.equal(r.root, h); assert.equal(r.byHash.size, 5); assert.equal(r.truncated, false);
  const s = M.studioTree(r.byHash, r.root);
  assert.deepEqual([s.nodes, s.depth, s.edges, s.notInFinal, s.unissued, s.missing], [5, 2, 4, 2, 0, 0]);
  assert.deepEqual(s.phases, { accepted: 3, finalized: 1, unknown: 0 });
  assert.deepEqual(s.tree.edges.map((e) => [e.child.slice(0, 10), e.phase, e.matched, e.node.node.call]), [
    ['0x8d035617', 'accepted', null, 'deliver(3, 0, "ping:odd")'],
    ['0x51235ec1', 'accepted', null, 'deliver(3, 1, "approve")'],
    ['0xf0399dba', 'accepted', 0, 'deliver(3, 0, "ping:even")'],
    ['0x9ed299d4', 'finalized', 1, 'commit(3, "[[0, \\"ping:even\\"]]")'],
  ]);
  const P = s.tree.node;
  assert.deepEqual([M.gen(P.fees.budget), M.gen(P.fees.consumed), M.gen(P.fees.refunded), P.fees.extReserved, P.status], ['0.6', '0.48', '0.12', '0', 'FINALIZED']);
  assert.equal(P.to, '0x969fca10c906b1ecb1f1dd6857cc942e66b88be1');
  for (const e of s.tree.edges) assert.equal(e.node.node.to, '0x82863e2aa18403a0673d1e76da4d2efe3a422e8c');
});
test('studionet: starting from a child climbs to the same root; the no-appeal parent matches all 3 children; a plain transaction is one node', async () => {
  const rpc = studioRpc(SN.records);
  const fromChild = await M.fetchStudioTree(rpc, '0x9ed299d4b38ba9c1e1eb61c8bc4ff45a7d0d34224bb6e0d90f7f4908e2208878');
  assert.equal(fromChild.root, '0x64c55fbdac46e1e86f2f4ab4f32ec16cf970a3833eedfcc9b81960e81cbe383c'); assert.equal(fromChild.byHash.size, 5);
  const a0 = M.studioTree((await M.fetchStudioTree(rpc, '0x65511ff9fd85e875f3608f6a42de9d89a3adee0e54ff7ac6a6923ce5bcc4d75f')).byHash, '0x65511ff9fd85e875f3608f6a42de9d89a3adee0e54ff7ac6a6923ce5bcc4d75f');
  assert.deepEqual([a0.edges, a0.notInFinal, a0.unissued, a0.phases.accepted, a0.phases.finalized], [3, 0, 0, 2, 1]);
  const ctl = await M.fetchStudioTree(rpc, '0x8e4947d3404ea5974d3116d5f21b351ac4925ad1440061bc65ac785b5e8bd0c2');
  const c = M.studioTree(ctl.byHash, ctl.root);
  assert.deepEqual([c.nodes, c.edges, c.tree.node.declared.length], [1, 0, 0]);
  assert.equal(await M.fetchStudioTree(rpc, '0x' + '0'.repeat(64)), null);
});
test('studionet: the node budget truncates and the unread children show as "child not read"', async () => {
  const rpc = studioRpc(SN.records);
  const r = await M.fetchStudioTree(rpc, '0x64c55fbdac46e1e86f2f4ab4f32ec16cf970a3833eedfcc9b81960e81cbe383c', { limits: { up: 8, nodes: 3 } });
  assert.equal(r.truncated, true); assert.equal(r.byHash.size, 3);
  const s = M.studioTree(r.byHash, r.root);
  assert.deepEqual(s.tree.edges.map((e) => e.why === 'child not read'), [false, false, true, true]);
  assert.equal(s.missing, 2);
  assert.equal(rpc.calls.length, 3);
});

// ------------------------------------------------------------------------------------------------ plumbing
test('reads go through the shared paced client: one at a time, 250 ms apart', async () => {
  const sleeps = []; const calls = [];
  const fetchImpl = async (url, init) => { const req = JSON.parse(init.body); calls.push(req); return { status: 200, json: async () => ({ jsonrpc: '2.0', id: req.id, result: [] }) }; };
  const rpc = M.createRpc({ fetchImpl, sleep: async (ms) => { sleeps.push(ms); } });
  await M.scanRange(rpc, { from: 1000, to: 1000 + 3 * 4000 - 1, filter: M.windowFilter(['clarke']), onChunk: () => true, size: 4000, max: 4000 });
  assert.equal(calls.length, 3); assert.deepEqual(sleeps, [CONS.PACE_MS, CONS.PACE_MS]);
  assert.deepEqual(calls[0].params[0].address, [M.DEPLOYMENTS.clarke.messages, M.DEPLOYMENTS.clarke.payments, M.DEPLOYMENTS.clarke.main]);
});
test('cache round trip keeps every event and refuses a cache from other addresses or another ABI commit', () => {
  const tix = new M.TimeIndex([[1000, FX.baseTs]]);
  const packed = JSON.parse(JSON.stringify(M.packCache({ lo: 1000, hi: 3200, events: EVENTS, time: tix, done: new Set([I.P1]), savedAt: 1 })));
  const u = M.unpackCache(packed);
  assert.deepEqual(u.events, EVENTS); assert.equal(u.time.exact(1000), FX.baseTs); assert.ok(u.done.has(I.P1));
  assert.equal(M.unpackCache({ ...packed, commit: 'other' }), null);
  assert.equal(M.unpackCache({ ...packed, addrs: [] }), null);
});
test('base units format exactly as GEN', () => {
  assert.equal(M.gen('600000000000051760'), '0.6'); assert.equal(M.gen('600000000000051760', 18), '0.60000000000005176');
  assert.equal(M.gen('1'), '0'); assert.equal(M.gen('12345000000000000000'), '12.345'); assert.equal(M.gen(null), '0');
});
test('page wiring: the page imports the core (no copy), is in the build and in the shared navigation', () => {
  const page = readFileSync(new URL('../src/messages.js', import.meta.url), 'utf8');
  assert.match(page, /from '\.\/messages\/core\.mjs'/);
  assert.ok(!/function decodeLogWhy|function buildTrees/.test(page));
  assert.match(readFileSync(new URL('../build.sh', import.meta.url), 'utf8'), /src\/messages\.js/);
  assert.match(readFileSync(new URL('../src/_head.txt', import.meta.url), 'utf8'), /href="messages\.html"/);
  assert.ok(existsSync(new URL('../src/messages.html', import.meta.url)));
});
