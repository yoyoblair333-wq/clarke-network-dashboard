// Unit tests for the Protocol Change Explorer (src/protocol-changes/decode.mjs and core.mjs). Run: npm test (no network).
// Chain 4221: test/fixtures/protocol-chain.json, logs encoded with viem from the genlayer-networks f1f0c92 fragments
// and head states (test/fixtures/make-protocol-chain.mjs): the 12 hand-worked cases and the negative controls fixed in
// the pre-registration (docs/PROTOCOL_CHANGES.md). Every log is also decoded by viem's decodeEventLog and by
// scripts/protocol_crosscheck.py (standard-library Python, its own Keccak).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { toEventSelector, toFunctionSelector, decodeEventLog, keccak256, toHex, encodeFunctionData } from 'viem';
import * as M from '../src/protocol-changes/core.mjs';
import * as PEN from '../src/penalties/core.mjs';

const FXURL = new URL('./fixtures/protocol-chain.json', import.meta.url);
const FX = JSON.parse(readFileSync(FXURL, 'utf8'));
const C = M.DEPLOYMENTS.clarke; const B = M.DEPLOYMENTS.bradbury;
const proxy = (d, k) => d.proxies.find((p) => p.keys.includes(k));
const adminOf = (d, k) => d.admins.find((a) => a.keys.includes(`${k}ProxyAdmin`));
// The page registers Bradbury's admins once it has read their slots; the tests do the same from the scenario state.
for (const p of B.proxies) M.registerSlotAdmin('bradbury', FX.state.scenario.bradbury.proxies[p.address].admin, p.key);
const EVENTS = M.mergeEvents([], FX.logs.map(M.decodeLog));
const AC = M.analyse(EVENTS, { dep: 'clarke', state: FX.state.scenario.clarke });
const AB = M.analyse(EVENTS, { dep: 'bradbury', state: FX.state.scenario.bradbury });
const row = (a, b, e) => a.rows.find((r) => r.ev.b === b && (!e || r.ev.e === e));

// ------------------------------------------------------------------------------------------------ provenance
test('books and fragments come from genlayer-networks f1f0c92, with the pre-registered counts', () => {
  assert.equal(M.ABI.source.commit, 'f1f0c92ab7503eb127c1b55d8e300359a08a9242');
  assert.equal(C.folder, 'clarke'); assert.equal(B.folder, 'bradbury-phase-3');
  assert.equal(C.proxies.length, 49); assert.equal(B.proxies.length, 40);
  assert.equal(C.admins.length, 49); assert.equal(C.admins.flatMap((a) => a.keys).length, 50); assert.equal(B.admins.length, 0);
  assert.equal(Object.keys(C.book).filter((k) => k.endsWith('ProxyAdmin')).length, 50);
  assert.equal(Object.keys(C.book).filter((k) => k.endsWith('Implementation')).length, 52);
  assert.equal(C.beacons.length, 2); assert.equal(B.beacons.length, 2);
  assert.deepEqual(C.plain.map((x) => x.key), ['GovernancePause']); assert.equal(B.plain.length, 0);
  assert.equal(M.WATCHED.length, 15);
  assert.equal(C.addressManager, '0xa79da7c238905fd0f10298cd579b0733ad1b1d0e');
  assert.equal(C.reserve.proxy, '0x567d914c21e6ea98c4f59a0d4a6f984ff0595dea'); assert.equal(C.reserve.placeholder, '0x4c8d40b6f3d762f54c7975989141b4d7e4facb8e');
  assert.equal(C.readme.deployer.address, '0x913c8ca13923bff9f6459e1f2630c39a1e15a2ee'); assert.equal(C.readme.deployer.line, 49);
  assert.equal(C.readme.manifestCommitment.value, '0x15635882835f7f64d6f33d865910c36ec2c79f51a23d951c19556e0e3108f185'); assert.equal(C.readme.manifestCommitment.line, 77);
  assert.equal(B.readme.manifestCommitment.value, '0xebfcdbf8479a0f6984eee7b8feb97bff1dd8e599f5983c54f76a9203dfb18478'); assert.equal(B.readme.sealed.line, 25);
});
test('every topic0 re-derives from its signature; the ERC-1967 slots and view selectors re-derive from their definitions', () => {
  for (const f of Object.values(M.EVENTS)) { assert.equal(f.sig, `${f.name}(${f.inputs.map((i) => i.type).join(',')})`); assert.equal(toEventSelector(f.sig), f.topic0, f.sig); }
  assert.equal(M.TOPIC.Upgraded, toEventSelector('Upgraded(address)'));
  assert.equal(M.TOPIC.AdminChanged, toEventSelector('AdminChanged(address,address)'));
  assert.equal(M.TOPIC.BeaconUpgraded, toEventSelector('BeaconUpgraded(address)'));
  assert.equal(M.TOPIC.Initialized, toEventSelector('Initialized(uint64)'));
  const slot = (s) => '0x' + (BigInt(keccak256(toHex(s))) - 1n).toString(16).padStart(64, '0');
  assert.equal(M.SLOTS.implementation, slot('eip1967.proxy.implementation'));
  assert.equal(M.SLOTS.admin, slot('eip1967.proxy.admin'));
  assert.equal(M.SLOTS.beacon, slot('eip1967.proxy.beacon'));
  for (const [fn, sel] of Object.entries(M.VIEW_SELECTOR)) { assert.equal(toFunctionSelector(`${fn}()`), sel, fn); assert.equal(encodeFunctionData({ abi: M.VIEW_ABI, functionName: fn }), sel); }
});
test('roles, key hashes and selectors are derived, not typed: role 0x155e7f76… is QUARANTINE_MANAGER_ROLE', () => {
  for (const d of [C, B]) for (const [h, n] of Object.entries(d.roles)) if (n !== 'DEFAULT_ADMIN_ROLE') assert.equal(keccak256(toHex(n)), h);
  assert.equal(M.roleName('clarke', '0x155e7f76c52e49fe8308e62eabe3ce449c978443b7d8beb86992427229ec386f'), 'QUARANTINE_MANAGER_ROLE');
  for (const d of [C, B]) { assert.equal(Object.keys(d.keyHashes).length, Object.keys(d.book).length); for (const [h, k] of Object.entries(d.keyHashes)) assert.equal(keccak256(toHex(k)), h); }
  for (const [s, sigs] of Object.entries(C.selectors)) for (const sig of sigs) assert.equal(toFunctionSelector(sig), s, sig);
});
test('the factories name BeaconUpgraded their own way; the decoder uses their names', () => {
  assert.deepEqual(proxy(C, 'ValidatorWalletFactory').fieldNames, { BeaconUpgraded: ['newImplementation'] });
  assert.deepEqual(proxy(C, 'GhostFactory').fieldNames, { BeaconUpgraded: ['implementation'] });
  const r = row(AC, 720950, 'BeaconUpgraded'); assert.equal(r.field, 'newImplementation'); assert.equal(r.what, "Factory's beacon now points at a new implementation");
});
test('addresses agree with the other pages (staking, Slash, TribunalAppeal, Idleness)', () => {
  for (const dep of ['clarke', 'bradbury']) {
    const d = M.DEPLOYMENTS[dep];
    assert.equal(d.staking, PEN.DEPLOYMENTS[dep].addresses.staking[0]);
    assert.equal(proxy(d, 'Slash').address, PEN.DEPLOYMENTS[dep].addresses.slash[0]);
    assert.equal(proxy(d, 'TribunalAppeal').address, PEN.DEPLOYMENTS[dep].addresses.tribunal[0]);
    assert.equal(proxy(d, 'Idleness').address, PEN.DEPLOYMENTS[dep].addresses.idleness[0]);
  }
});
test('the fixture file is exactly what the generator writes', () => {
  const before = readFileSync(FXURL, 'utf8');
  execFileSync('node', [new URL('./fixtures/make-protocol-chain.mjs', import.meta.url).pathname]);
  assert.equal(readFileSync(FXURL, 'utf8'), before);
});

// ------------------------------------------------------------------------------------------------ decoding
test('every scenario log decodes once its admin is known; every negative control is skipped or listed as unknown', () => {
  for (const l of FX.logs) assert.ok(M.decodeLog(l), JSON.stringify(M.decodeLogWhy(l)));
  assert.equal(EVENTS.length, FX.logs.length);
  const r = FX.negative.map((n) => M.decodeLogWhy(n.log));
  assert.ok(r[0].unknown && !r[0].ev); assert.equal(r[0].unknown.e, 'Upgraded'); assert.equal(r[0].unknown.at, FX.new.unknown);
  assert.match(r[1].why, /FacetSet is not declared by clarke AddressManager/);
  assert.match(r[2].why, /AddressUpdated from an address that is not in either book/);
  assert.match(r[3].why, /RoleGranted is not declared by clarke FeeManager/);
  assert.match(r[4].why, /expected 2 topics, got 1/);
  assert.match(r[5].why, /address word has high bits/);
  assert.match(r[6].why, /data longer than the fields/);
  assert.match(r[7].why, /bytes4 has a non-zero tail/);
  assert.match(r[8].why, /not in either book/); // a Bradbury admin that was never in a slot
});
test('NC1: an Upgraded from an address not in the book is never joined to a book key', () => {
  const u = M.decodeLogWhy(FX.negative[0].log).unknown;
  const a = M.analyse(EVENTS, { dep: 'clarke', state: FX.state.scenario.clarke, unknown: [u] });
  assert.equal(a.counts.unknown, 1);
  assert.ok(!a.rows.some((x) => x.ev.at === u.at));
  assert.deepEqual(a.proxies.map((p) => p.impl.result), AC.proxies.map((p) => p.impl.result));
  assert.equal(M.keysAt('clarke', u.at).length, 0);
});
const viemNorm = (v) => (typeof v === 'bigint' ? v.toString() : typeof v === 'number' ? String(v) : typeof v === 'string' ? v.toLowerCase() : v);
test('viem decodes every log to the same fields (strict)', () => {
  let fields = 0;
  for (const l of FX.logs) {
    const ev = M.decodeLog(l); const em = M.EMITTERS[ev.at]; const f = em.byTopic.get(l.topics[0]);
    const d = decodeEventLog({ abi: [{ type: 'event', name: f.name, inputs: f.inputs }], data: l.data, topics: l.topics, strict: true });
    assert.equal(d.eventName, ev.e);
    for (const i of f.inputs) { assert.equal(i.type === 'string' ? l.topics[1 + f.inputs.filter((x) => x.indexed).indexOf(i)] : viemNorm(d.args[i.name]), ev.args[i.name], `${ev.e}.${i.name}`); fields++; }
  }
  assert.equal(fields, 119);
});
test('the standard-library Python decoder agrees field by field, and on P1, the flags and the names', () => {
  const py = spawnSync('python3', ['-I', new URL('../scripts/protocol_crosscheck.py', import.meta.url).pathname, FXURL.pathname], { encoding: 'utf8' });
  assert.equal(py.status, 0, py.stderr);
  const R = JSON.parse(py.stdout);
  assert.deepEqual(R.slots, M.SLOTS);
  for (const [n, t] of Object.entries(R.topics)) assert.equal(t, M.TOPIC[n], n);
  FX.logs.forEach((l, k) => {
    const js = M.decodeLog(l); const p = R.logs[k];
    assert.equal(p.kind, 'ev', `log ${k}`);
    assert.deepEqual({ dep: p.dep, role: p.role, key: p.key, e: p.e, b: p.b, i: p.i, h: p.h, at: p.at, args: p.args }, { dep: js.dep, role: js.role, key: js.key, e: js.e, b: js.b, i: js.i, h: js.h, at: js.at, args: js.args });
  });
  assert.deepEqual(R.negative.map((x) => x.kind), ['unknown', 'skip', 'skip', 'skip', 'skip', 'skip', 'skip', 'skip', 'skip']);
  for (const [dep, A] of [['clarke', AC], ['bradbury', AB]]) {
    assert.equal(R.judged[dep].seal, A.seal.b);
    assert.deepEqual(R.judged[dep].flags, A.flags.map((r) => [r.ev.b, r.ev.i, r.flag]).sort((x, y) => x[0] - y[0] || x[1] - y[1]));
    assert.deepEqual(R.judged[dep].p1, Object.fromEntries(A.proxies.map((p) => [p.key, p.impl.result])));
  }
  for (const r of AC.rows.filter((x) => x.roleName || x.keyName)) assert.equal(R.judged.clarke.names[`${r.ev.b}:${r.ev.i}`], r.roleName || r.keyName);
  const D = M.analyse(EVENTS, { dep: 'clarke', state: FX.state.plantedDrift.clarke });
  assert.deepEqual(R.judged_drift, Object.fromEntries(D.proxies.map((p) => [p.key, p.impl.result])));
  assert.equal(R.role_hashes.QUARANTINE_MANAGER_ROLE, '0x155e7f76c52e49fe8308e62eabe3ce449c978443b7d8beb86992427229ec386f');
});

// ------------------------------------------------------------------------------------------------ the 12 cases
test('setup boundary: the first ProtocolSealed, with the README commitment', () => {
  assert.equal(AC.seal.b, 715500); assert.equal(row(AC, 715500).matchesReadme, true);
  assert.equal(row(AC, 715400).matchesBook, true); // ProtocolPauseBound names the book's GovernancePause
  assert.equal(AB.seal.b, 694900);
});
test('1. creation sets before sealing are not flagged; P1 and P2 read "unchanged" for an untouched proxy', () => {
  for (const r of AC.rows.filter((x) => x.ev.b < 715500)) { assert.equal(r.phase, 'setup'); assert.equal(r.flag, null); }
  const slash = AC.proxies.find((p) => p.key === 'Slash');
  assert.equal(slash.impl.result, 'unchanged'); assert.equal(slash.admin.result, 'unchanged');
  assert.equal(row(AC, 714011, 'Upgraded').creation, true); assert.equal(row(AC, 714011, 'Upgraded').what, 'Proxy created with implementation');
  assert.equal(row(AC, 714011, 'AdminChanged').what, 'Proxy admin set at creation');
});
test('2. an upgrade after sealing: F1, and P1 "changed by a logged upgrade" naming that transaction', () => {
  const r = row(AC, 720100); assert.equal(r.flag, 'F1'); assert.equal(r.sev, 'red'); assert.equal(r.old, proxy(C, 'Idleness').entries[0].implementation); assert.equal(r.new, FX.new.idleness);
  const p = AC.proxies.find((x) => x.key === 'Idleness'); assert.equal(p.impl.result, 'changed by a logged upgrade'); assert.equal(p.impl.by.b, 720100); assert.equal(p.impl.byCreation, false);
});
test('3. an upgrade and back: two F1, P1 "matches book, upgraded since creation"', () => {
  assert.equal(AC.rows.filter((r) => r.ev.b === 720200 && r.flag === 'F1').length, 2);
  const p = AC.proxies.find((x) => x.key === 'TribunalAppeal'); assert.equal(p.impl.result, 'matches book, upgraded since creation'); assert.equal(p.impl.changes.length, 2);
});
test('4. a facet swap after sealing: F3, the function name and the old facet', () => {
  const r = row(AC, 720300); assert.equal(r.flag, 'F3'); assert.deepEqual(r.fns, C.selectors[FX.selector]); assert.ok(r.fns.length === 1 && /\(/.test(r.fns[0]));
  assert.equal(r.old, C.book.StakingBan); assert.equal(M.nameOf('clarke', r.old), 'StakingBan'); assert.equal(r.new, FX.new.facet);
});
test('5. FacetSet and FacetBatchApplied during setup are not flagged', () => {
  assert.deepEqual(AC.rows.filter((r) => r.ev.b === 714500).map((r) => [r.ev.e, r.flag]).sort(), [['FacetBatchApplied', null], ['FacetSet', null]]);
});
test('6. a two-step ownership move on a proxy: Started paired with Transferred, both F4, and not the handoff', () => {
  const s = row(AC, 720400); const t = row(AC, 720405);
  assert.equal(s.flag, 'F4'); assert.equal(t.flag, 'F4'); assert.equal(t.pairedWith.b, 720400); assert.equal(s.acceptedBy.b, 720405); assert.equal(t.what, 'Ownership accepted (two-step)');
  const only = M.analyse(EVENTS.filter((x) => x.b <= 720405), { dep: 'clarke', state: FX.state.clean.clarke });
  assert.equal(only.watched.W2.status, 'pending'); // a proxy's owner is not one of the handoff contracts
});
test('7. a ProxyAdmin moved from the deployer to Governance: F4 and W2 done, before epoch 5', () => {
  const r = row(AC, 720500); assert.equal(r.flag, 'F4'); assert.equal(r.new, C.book.Governance);
  const W = AC.watched.W2; assert.equal(W.status, 'done'); assert.equal(W.moves.length, 1); assert.equal(W.moves[0].toName, 'Governance'); assert.equal(W.moves[0].contract, 'SlashProxyAdmin');
  assert.match(W.moves[0].when, /^before epoch 5/);
  assert.deepEqual(W.notDeployer.map((x) => x.contract), ['SlashProxyAdmin']);
  const slash = AC.admins.find((a) => a.keys.includes('SlashProxyAdmin')); assert.equal(slash.isDeployer, false);
});
test('8. a role grant and a revoke, named from the hash: F4', () => {
  const g = row(AC, 720600); const v = row(AC, 720601);
  assert.equal(g.roleName, 'QUARANTINE_MANAGER_ROLE'); assert.equal(g.flag, 'F4'); assert.equal(v.what, 'Role revoked: QUARANTINE_MANAGER_ROLE');
});
test('9. an address-book update after sealing: F2, the key named from its hash, with the book value', () => {
  const r = row(AC, 720700); assert.equal(r.flag, 'F2'); assert.equal(r.keyName, 'Staking'); assert.equal(r.bookValue, C.book.Staking); assert.equal(r.old, C.book.Staking); assert.equal(r.new, FX.new.staking2);
});
test('10. an address-book update before sealing is not flagged', () => {
  const r = row(AC, 714100); assert.equal(r.keyName, 'Slash'); assert.equal(r.flag, null); assert.equal(r.phase, 'setup');
});
test('11. pause, unpause, pause on GovernancePause: F5 red, amber, red; P5 "paused" at the head', () => {
  assert.deepEqual([720800, 720810, 720820].map((b) => [row(AC, b).flag, row(AC, b).sev]), [['F5', 'red'], ['F5', 'amber'], ['F5', 'red']]);
  assert.equal(AC.facts.find((f) => f.what === 'GovernancePause.paused()').result, 'paused');
  assert.equal(AC.facts.find((f) => f.what === 'FeeManager.paused()').result, 'not paused');
});
test('12. the reserve upgraded from the placeholder: F1, W1 done, H2 fails; H1 still holds (explained)', () => {
  assert.equal(row(AC, 720900).flag, 'F1');
  assert.equal(AC.watched.W1.status, 'done'); assert.equal(AC.watched.W1.by.b, 720900);
  assert.equal(AC.hypotheses.H2.verdict, 'fails'); assert.equal(AC.hypotheses.H1.verdict, 'holds');
  assert.equal(AC.proxies.find((p) => p.key === 'DeepthoughtReserve').impl.result, 'changed by a logged upgrade');
  assert.equal(AC.proxies.find((p) => p.key === 'DeepthoughtReserve').admin.result, 'no book entry');
});
test('12b. Bradbury: an admin change on an admin found from the slot; P2 "no book entry", its owner move decoded', () => {
  const st = AB.proxies.find((p) => p.key === 'Staking'); assert.equal(st.admin.result, 'no book entry'); assert.equal(st.admin.slot, FX.new.bAdmin1);
  const ac = row(AB, 700000); assert.equal(ac.flag, 'F1'); assert.equal(ac.old, FX.new.bAdmin0); assert.equal(ac.new, FX.new.bAdmin1);
  const ot = row(AB, 700100); assert.equal(ot.ev.role, 'admin-slot'); assert.equal(ot.flag, 'F4');
  assert.equal(AB.admins.filter((a) => a.fromSlot).length, 40); assert.equal(AB.watched.W1, undefined);
});
test('the scenario has exactly the pre-registered flags, and none on a clean history', () => {
  assert.deepEqual(AC.flags.map((r) => r.flag).sort(), ['F1', 'F1', 'F1', 'F1', 'F1', 'F2', 'F3', 'F4', 'F4', 'F4', 'F4', 'F4', 'F5', 'F5', 'F5']);
  const setupOnly = EVENTS.filter((x) => x.b <= 715500 || x.dep === 'bradbury' && x.b <= 694900);
  const a = M.analyse(setupOnly, { dep: 'clarke', state: FX.state.clean.clarke });
  assert.equal(a.flags.length, 0); assert.equal(a.counts.red, 0);
  assert.equal(a.hypotheses.H1.verdict, 'holds'); assert.equal(a.hypotheses.H2.verdict, 'holds'); assert.equal(a.watched.W1.status, 'pending'); assert.equal(a.watched.W2.status, 'pending');
  assert.match(M.reading(a), /Nothing has changed since the address book was sealed at block 715,500/);
});
test('without a ProtocolSealed in the scan nothing is flagged as after sealing', () => {
  const a = M.analyse(EVENTS.filter((x) => x.e !== 'ProtocolSealed'), { dep: 'clarke', state: FX.state.scenario.clarke });
  assert.equal(a.seal, null); assert.equal(a.flags.length, 0); assert.ok(a.rows.every((r) => r.phase === 'unknown'));
  assert.match(M.reading(a), /sealing event is not in the scanned blocks/);
});

// ------------------------------------------------------------------------------------------------ negative controls on the state
test('NC3: a slot equal to the book with no event reads "unchanged", never "drift"', () => {
  const q = AC.proxies.find((p) => p.key === 'Appeals'); assert.equal(q.events, 0); assert.equal(q.impl.result, 'unchanged'); assert.equal(q.admin.result, 'unchanged');
  const none = M.analyse([], { dep: 'clarke', state: FX.state.clean.clarke });
  assert.ok(none.proxies.every((p) => p.impl.result === 'unchanged'), 'every proxy unchanged with no events at all');
});
test('NC4 (positive control): a slot that differs with no event is "drift" and H1 fails', () => {
  const a = M.analyse(EVENTS, { dep: 'clarke', state: FX.state.plantedDrift.clarke });
  const p = a.proxies.find((x) => x.key === 'Appeals'); assert.equal(p.impl.result, 'drift');
  assert.equal(a.hypotheses.H1.verdict, 'fails'); assert.deepEqual(a.hypotheses.H1.drift, ['Appeals']);
});
test('an address with conflicting book entries (GhostManager = ConsensusMain) is judged against any of them, the others listed', () => {
  const p = AC.proxies.find((x) => x.keys.includes('ConsensusMain'));
  assert.deepEqual(p.keys.slice(0, 3), ['GhostManager', 'ConsensusMain', 'ConsensusMainWithFees']);
  const st = JSON.parse(JSON.stringify(FX.state.clean.clarke)); st.proxies[p.address].impl = proxy(C, 'ConsensusMain').entries[1].implementation;
  const a = M.analyse([], { dep: 'clarke', state: st }); const q = a.proxies.find((x) => x.address === p.address);
  assert.equal(q.impl.result, 'unchanged'); assert.deepEqual(q.impl.match.map((x) => x.key), ['ConsensusMain', 'ConsensusMainWithFees']); assert.deepEqual(q.impl.others.map((x) => x.key), ['GhostManager']);
});
test('unread values are "not read", and H1 is "not judged" with nothing read', () => {
  const a = M.analyse(EVENTS, { dep: 'clarke', state: {} });
  assert.ok(a.proxies.every((p) => p.impl.result === 'not read')); assert.equal(a.hypotheses.H1.verdict, 'not judged'); assert.equal(a.hypotheses.H2.verdict, 'fails'); // the logged reserve upgrade is enough
  assert.equal(M.analyse([], { dep: 'clarke', state: {} }).hypotheses.H2.verdict, 'not judged');
});
test('P4 and P6 drift when the head disagrees with the README or the book', () => {
  const st = JSON.parse(JSON.stringify(FX.state.clean.clarke)); st.am.isSealed = false; st.am.commitment = '0x' + '1'.repeat(64); st.beacons[C.beacons[0].address] = FX.new.facet;
  const a = M.analyse([], { dep: 'clarke', state: st });
  assert.deepEqual(a.facts.filter((f) => f.rule === 'P4').map((f) => f.result), ['drift', 'drift', 'unchanged']);
  assert.equal(a.beacons[0].result, 'differs from the book (reading)'); assert.equal(a.beacons[1].result, 'unchanged');
});

// ------------------------------------------------------------------------------------------------ reads
test('state requests and answers: every request kind folds back into the state the analysis reads', () => {
  const reqs = M.stateRequests('clarke');
  assert.equal(reqs.filter((r) => r.kind === 'impl').length, 49); assert.equal(reqs.filter((r) => r.kind === 'owner').length, 51); // 49 admins + AddressManager + GovernancePause
  const st = {}; const S = FX.state.clean.clarke; const w = (a) => '0x' + '0'.repeat(24) + a.slice(2);
  for (const r of reqs) {
    const v = r.kind === 'impl' ? w(S.proxies[r.addr].impl) : r.kind === 'admin' ? w(S.proxies[r.addr].admin) : r.kind === 'owner' ? w(S.owners[r.addr]) : r.kind === 'beacon' ? w(S.beacons[r.addr])
      : r.kind === 'epoch' ? '0x' + S.epoch.toString(16).padStart(64, '0') : r.field === 'isSealed' ? '0x' + '1'.padStart(64, '0') : r.field === 'commitment' ? S.am.commitment : r.field === 'protocolPause' ? w(S.am.protocolPause) : '0x' + '0'.repeat(64);
    assert.notEqual(M.applyAnswer(st, r, v), undefined, r.id);
  }
  assert.deepEqual(M.analyse([], { dep: 'clarke', state: st }).proxies.map((p) => p.impl.result), M.analyse([], { dep: 'clarke', state: S }).proxies.map((p) => p.impl.result));
  assert.equal(M.applyAnswer(st, reqs[0], '0x'), undefined);
  assert.equal(M.stateRequests('bradbury', { slotAdminList: [FX.new.bAdmin1] }).filter((r) => r.kind === 'owner').length, 2);
});
test('log filters: book addresses of both deployments and all 15 topics; slot admins in a second filter', () => {
  const f = M.logFilter(); assert.equal(f.topics[0].length, 15);
  assert.equal(f.address.length, 49 + 49 + 2 + 1 + 40 + 2);
  assert.ok(!f.address.includes(FX.new.bAdmin1));
  assert.deepEqual(M.slotAdminFilter('bradbury').topics, [[M.TOPIC.OwnershipTransferred]]); assert.ok(M.slotAdminFilter('bradbury').address.includes(FX.new.bAdmin1));
});
test('timeline CSV has one line per event', () => {
  const csv = M.timelineCsv(AC).trim().split('\n'); assert.equal(csv.length, AC.rows.length + 1); assert.match(csv[1], /^clarke,720950,/);
});
