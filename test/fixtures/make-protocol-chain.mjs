// Writes test/fixtures/protocol-chain.json: the chain-4221 logs and head state the Protocol Change Explorer tests use.
// The public chain RPC was not reachable from the machine that built the page, so the logs are encoded with viem from
// the genlayer-networks f1f0c92 fragments in src/protocol-changes/abi.mjs, in exactly the shape eth_getLogs returns,
// and the state is what eth_getStorageAt / eth_call would answer. test/protocol-changes.test.mjs checks that running
// this script again gives the same file, and scripts/protocol_crosscheck.py decodes the same logs independently.
// Run: node test/fixtures/make-protocol-chain.mjs
//
// The 12 hand-worked cases and the negative controls are the ones in docs/PROTOCOL_CHANGES.md (pre-registration).
import { writeFileSync } from 'node:fs';
import { encodeAbiParameters, encodeEventTopics, keccak256, toHex, pad } from 'viem';
import ABI from '../../src/protocol-changes/abi.mjs';

const D = ABI.deployments; const C = D.clarke; const B = D.bradbury;
const id = (tag) => keccak256(toHex(`pcx:${tag}`));
export const A = (tag) => ('0x' + keccak256(toHex(`addr:${tag}`)).slice(26));
export const BASE = { clarke: { block: 714000, ts: Date.UTC(2026, 10, 26, 13, 0, 0) / 1000 }, bradbury: { block: 694500, ts: Date.UTC(2026, 10, 24, 17, 30, 0) / 1000 } };
export const SECONDS_PER_BLOCK = 60;
const tsOf = (dep, b) => BASE[dep].ts + (b - BASE[dep].block) * SECONDS_PER_BLOCK;
const ZERO = '0x' + '0'.repeat(40);
const frag = (name, fieldNames) => { const f = ABI.events[name]; const n = fieldNames?.[name]; return { type: 'event', name, inputs: f.inputs.map((i, k) => ({ name: n ? n[k] : i.name, type: i.type, indexed: i.indexed })) }; };
let logIndex = 0; let lastBlock = -1;
function raw(at, name, args, block, dep, evm, fieldNames) {
  if (block !== lastBlock) { logIndex = 0; lastBlock = block; }
  const f = frag(name, fieldNames);
  const indexed = Object.fromEntries(f.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
  const plain = f.inputs.filter((i) => !i.indexed);
  for (const i of f.inputs) if (!(i.name in args)) throw new Error(`${name}: missing ${i.name}`);
  return { address: at, topics: encodeEventTopics({ abi: [f], eventName: name, args: indexed }), data: plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x',
    blockNumber: toHex(block), logIndex: toHex(logIndex++), transactionHash: evm || id(`evm:${dep}:${block}`), blockTimestamp: toHex(tsOf(dep, block)), blockHash: id(`block:${dep}:${block}`), removed: false };
}
const L = []; const N = [];
const proxy = (d, key) => { const p = d.proxies.find((x) => x.keys.includes(key)); if (!p) throw new Error(`no proxy ${key}`); return p; };
const admin = (d, key) => d.admins.find((x) => x.keys.includes(`${key}ProxyAdmin`));
const dep0 = C.readme.deployer.address;
const tx = (t) => id(`tx:${t}`);
// creation set of a proxy (research/upgrade-keys/README.md:24): Upgraded, AdminChanged(0, admin), OwnershipTransferred(0, owner), Initialized(1)
function create(dep, d, key, block, { adminAddr } = {}) {
  const p = proxy(d, key); const e = p.entries[0]; const h = tx(`create:${dep}:${key}`); const ad = adminAddr || e.admin;
  L.push(raw(p.address, 'Upgraded', { implementation: e.implementation }, block, dep, h));
  if (ad) L.push(raw(p.address, 'AdminChanged', { previousAdmin: ZERO, newAdmin: ad }, block, dep, h));
  if (p.events.includes('OwnershipTransferred')) L.push(raw(p.address, 'OwnershipTransferred', { previousOwner: ZERO, newOwner: dep0 }, block, dep, h));
  if (p.events.includes('Initialized')) L.push(raw(p.address, 'Initialized', { version: 1n }, block, dep, h));
  const a = admin(d, key); if (a) L.push(raw(a.address, 'OwnershipTransferred', { previousOwner: ZERO, newOwner: dep0 }, block, dep, h));
}
export const NEW = { idleness: A('impl:Idleness:v2'), tribunalTmp: A('impl:TribunalAppeal:tmp'), facet: A('facet:new'), reserve: A('impl:DeepthoughtReserve'), owner6: A('owner:Messages'), roleAcct: A('role:account'), staking2: A('book:Staking:new'), unknown: A('unknown:proxy'), bAdmin0: A('bradbury:admin:Staking'), bAdmin1: A('bradbury:admin:Staking:new'), bOwner: A('bradbury:owner:new') };
export const SELECTOR = Object.keys(C.selectors).find((s) => C.selectors[s].length === 1);

// ---- Clarke ----
// 1. Creation sets (before sealing), for every proxy the cases touch, plus Queues (a proxy with only its creation).
for (const [k, key] of ['AddressManager', 'Slash', 'Idleness', 'TribunalAppeal', 'Staking', 'Messages', 'Queues', 'FeeManager'].entries()) create('clarke', C, key, 714010 + k);
// the reserve is a UUPS proxy (no ProxyAdmin key, proxiableUUID in the placeholder's artifact): Upgraded and its owner only
{ const p = proxy(C, 'DeepthoughtReserve'); const h = tx('create:reserve'); L.push(raw(p.address, 'Upgraded', { implementation: C.reserve.placeholder }, 714030, 'clarke', h)); L.push(raw(p.address, 'OwnershipTransferred', { previousOwner: ZERO, newOwner: dep0 }, 714030, 'clarke', h)); L.push(raw(p.address, 'Initialized', { version: 1n }, 714030, 'clarke', h)); }
for (const b of C.beacons) { const h = tx(`create:${b.key}`); L.push(raw(b.address, 'Upgraded', { implementation: b.blueprint.address }, 714040, 'clarke', h)); L.push(raw(b.address, 'OwnershipTransferred', { previousOwner: ZERO, newOwner: dep0 }, 714040, 'clarke', h)); }
L.push(raw(C.governancePause, 'OwnershipTransferred', { previousOwner: ZERO, newOwner: dep0 }, 714050, 'clarke'));
// 10. An address-book update during setup: not flagged
L.push(raw(C.addressManager, 'AddressUpdated', { key: 'Slash', oldAddr: ZERO, newAddr: C.book.Slash }, 714100, 'clarke'));
// 5. Facets set during setup: not flagged
L.push(raw(C.staking, 'FacetSet', { selector: SELECTOR, facet: C.book.StakingBan }, 714500, 'clarke', tx('facets')));
L.push(raw(C.staking, 'FacetBatchApplied', { count: 1n }, 714500, 'clarke', tx('facets')));
// sealing
L.push(raw(C.addressManager, 'ProtocolPauseBound', { pause: C.governancePause }, 715400, 'clarke'));
L.push(raw(C.addressManager, 'ProtocolSealed', { version: 1n, commitment: C.readme.manifestCommitment.value }, 715500, 'clarke'));
// 2. An upgrade after sealing
L.push(raw(proxy(C, 'Idleness').address, 'Upgraded', { implementation: NEW.idleness }, 720100, 'clarke'));
// 3. An upgrade and back
L.push(raw(proxy(C, 'TribunalAppeal').address, 'Upgraded', { implementation: NEW.tribunalTmp }, 720200, 'clarke', tx('upback')));
L.push(raw(proxy(C, 'TribunalAppeal').address, 'Upgraded', { implementation: proxy(C, 'TribunalAppeal').entries[0].implementation }, 720200, 'clarke', tx('upback')));
// 4. A facet swap after sealing
L.push(raw(C.staking, 'FacetSet', { selector: SELECTOR, facet: NEW.facet }, 720300, 'clarke'));
// 6. A two-step ownership move on a proxy
L.push(raw(proxy(C, 'Messages').address, 'OwnershipTransferStarted', { previousOwner: dep0, newOwner: NEW.owner6 }, 720400, 'clarke'));
L.push(raw(proxy(C, 'Messages').address, 'OwnershipTransferred', { previousOwner: dep0, newOwner: NEW.owner6 }, 720405, 'clarke'));
// 7. A ProxyAdmin moved from the deployer to Governance
L.push(raw(admin(C, 'Slash').address, 'OwnershipTransferred', { previousOwner: dep0, newOwner: C.book.Governance }, 720500, 'clarke'));
// 8. A role grant and a revoke
const QMR = Object.entries(C.roles).find(([, n]) => n === 'QUARANTINE_MANAGER_ROLE')[0];
L.push(raw(C.staking, 'RoleGranted', { role: QMR, account: NEW.roleAcct, sender: dep0 }, 720600, 'clarke'));
L.push(raw(C.staking, 'RoleRevoked', { role: QMR, account: NEW.roleAcct, sender: dep0 }, 720601, 'clarke'));
// 9. An address-book update after sealing
L.push(raw(C.addressManager, 'AddressUpdated', { key: 'Staking', oldAddr: C.book.Staking, newAddr: NEW.staking2 }, 720700, 'clarke'));
// 11. Pause, unpause, pause
L.push(raw(C.governancePause, 'Paused', { account: dep0 }, 720800, 'clarke'));
L.push(raw(C.governancePause, 'Unpaused', { account: dep0 }, 720810, 'clarke'));
L.push(raw(C.governancePause, 'Paused', { account: dep0 }, 720820, 'clarke'));
// 12. The reserve upgraded from the placeholder
L.push(raw(C.reserve.proxy, 'Upgraded', { implementation: NEW.reserve }, 720900, 'clarke'));
// a factory's own BeaconUpgraded (field newImplementation), after sealing
{ const p = proxy(C, 'ValidatorWalletFactory'); L.push(raw(p.address, 'BeaconUpgraded', { newImplementation: C.book.ValidatorWalletBlueprint }, 720950, 'clarke', null, p.fieldNames)); }

// ---- Bradbury (12b: an admin change on an admin found from the slot) ----
{ const p = proxy(B, 'Staking'); const h = tx('create:bradbury:Staking');
  L.push(raw(p.address, 'Upgraded', { implementation: p.entries[0].implementation }, 694600, 'bradbury', h));
  L.push(raw(p.address, 'AdminChanged', { previousAdmin: ZERO, newAdmin: NEW.bAdmin0 }, 694600, 'bradbury', h));
  L.push(raw(B.addressManager, 'ProtocolSealed', { version: 1n, commitment: B.readme.manifestCommitment.value }, 694900, 'bradbury'));
  L.push(raw(p.address, 'AdminChanged', { previousAdmin: NEW.bAdmin0, newAdmin: NEW.bAdmin1 }, 700000, 'bradbury'));
  L.push(raw(NEW.bAdmin1, 'OwnershipTransferred', { previousOwner: dep0, newOwner: NEW.bOwner }, 700100, 'bradbury')); }

// ---- Negative controls ----
N.push({ case: 'NC1 Upgraded from an address not in either book', expect: 'unknown', log: raw(NEW.unknown, 'Upgraded', { implementation: A('impl:unknown') }, 721000, 'clarke') });
{ const l = raw(C.addressManager, 'FacetSet', { selector: SELECTOR, facet: NEW.facet }, 721001, 'clarke'); N.push({ case: 'NC2 FacetSet topic from AddressManager (not declared there)', expect: 'skip', log: l }); }
N.push({ case: 'NC2 AddressUpdated topic from an unrelated contract', expect: 'skip', log: raw(A('unrelated'), 'AddressUpdated', { key: 'Staking', oldAddr: ZERO, newAddr: NEW.staking2 }, 721002, 'clarke') });
N.push({ case: 'NC2 RoleGranted topic from FeeManager (its artifact does not declare it)', expect: 'skip', log: raw(proxy(C, 'FeeManager').address, 'RoleGranted', { role: QMR, account: NEW.roleAcct, sender: dep0 }, 721003, 'clarke') });
{ const l = raw(proxy(C, 'Slash').address, 'Upgraded', { implementation: NEW.idleness }, 721004, 'clarke'); l.topics = [l.topics[0]]; N.push({ case: 'NC2 Upgraded with its indexed topic missing', expect: 'skip', log: l }); }
{ const l = raw(proxy(C, 'Slash').address, 'Upgraded', { implementation: NEW.idleness }, 721005, 'clarke'); l.topics = [l.topics[0], '0x' + 'f'.repeat(24) + l.topics[1].slice(26)]; N.push({ case: 'NC2 Upgraded with high bits in the address word', expect: 'skip', log: l }); }
{ const l = raw(proxy(C, 'Slash').address, 'AdminChanged', { previousAdmin: ZERO, newAdmin: NEW.idleness }, 721006, 'clarke'); l.data += '00'.repeat(32); N.push({ case: 'NC2 AdminChanged with extra data', expect: 'skip', log: l }); }
{ const l = raw(C.staking, 'FacetSet', { selector: SELECTOR, facet: NEW.facet }, 721007, 'clarke'); l.topics = [l.topics[0], l.topics[1].slice(0, 10) + '1' + l.topics[1].slice(11)]; N.push({ case: 'NC2 FacetSet whose bytes4 topic has a non-zero tail', expect: 'skip', log: l }); }
N.push({ case: 'NC2 OwnershipTransferred from a Bradbury admin before it is found in a slot', expect: 'skip-until-registered', log: raw(NEW.bAdmin0, 'OwnershipTransferred', { previousOwner: ZERO, newOwner: dep0 }, 694600, 'bradbury') });

// ---- Head state (what eth_getStorageAt / eth_call answer) ----
function headState(d, dep) {
  const s = { epoch: dep === 'clarke' ? 2 : 9, am: { isSealed: true, commitment: d.readme.manifestCommitment.value }, paused: { FeeManager: false }, proxies: {}, owners: {}, beacons: {} };
  if (d.governancePause) { s.am.protocolPause = d.governancePause; s.paused.GovernancePause = false; }
  for (const p of d.proxies) s.proxies[p.address] = { impl: p.entries[0].implementation, admin: p.entries[0].admin || (dep === 'bradbury' ? A(`bradbury:admin:${p.key}`) : ZERO) };
  for (const a of d.admins) s.owners[a.address] = dep0;
  for (const b of d.beacons) s.beacons[b.address] = b.blueprint.address;
  s.owners[d.addressManager] = dep0; if (d.governancePause) s.owners[d.governancePause] = dep0;
  if (dep === 'bradbury') for (const p of d.proxies) s.owners[s.proxies[p.address].admin] = dep0;
  return s;
}
const clean = { clarke: headState(C, 'clarke'), bradbury: headState(B, 'bradbury') };
// the scenario's head: what cases 2, 7, 11, 12 and 12b leave behind
const scen = JSON.parse(JSON.stringify(clean));
scen.clarke.proxies[proxy(C, 'Idleness').address].impl = NEW.idleness;
scen.clarke.proxies[C.reserve.proxy].impl = NEW.reserve;
scen.clarke.owners[admin(C, 'Slash').address] = C.book.Governance;
scen.clarke.paused.GovernancePause = true;
scen.bradbury.proxies[proxy(B, 'Staking').address].admin = NEW.bAdmin1;
delete scen.bradbury.owners[NEW.bAdmin0]; scen.bradbury.owners[NEW.bAdmin1] = NEW.bOwner;
// NC4: a slot that differs from the book with no event (positive control for "drift")
const drift = JSON.parse(JSON.stringify(scen)); drift.clarke.proxies[proxy(C, 'Appeals').address].impl = A('impl:Appeals:unlogged');

const out = { note: 'Synthetic chain-4221 logs and head state for the Protocol Change Explorer tests. Encoded with viem from src/protocol-changes/abi.mjs (genlayer-networks f1f0c92); see test/fixtures/make-protocol-chain.mjs.',
  base: BASE, secondsPerBlock: SECONDS_PER_BLOCK, new: NEW, selector: SELECTOR, logs: L, negative: N, state: { clean, scenario: scen, plantedDrift: drift } };
writeFileSync(new URL('./protocol-chain.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`logs ${L.length}, negative ${N.length}`);
