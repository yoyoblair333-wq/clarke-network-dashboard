// Protocol Change Explorer: the log decoder. No DOM, no network, no dependencies, so it runs in the browser bundle,
// in the node tests, and anywhere else that imports it.
//
// Roles, addresses and the 15 event fragments: ./abi.mjs, written by scripts/extract-protocol-abis.mjs from
// genlayer-networks f1f0c92 (folders bradbury-phase-3 and clarke). Decoding rules (docs/PROTOCOL_CHANGES.md,
// pre-registration): a log is decoded only when (1) its address has a role in one deployment, (2) that role declares
// its topic0, and (3) its topics and data fit the fragment exactly. An ERC-1967 event (Upgraded, AdminChanged,
// BeaconUpgraded) from an address with no role is returned as `unknown`, never joined to a book key. Anything else is
// skipped with a reason.
import ABI from './abi.mjs';

export { ABI };
export const SOURCE_COMMIT = ABI.source.commit;
export const DEPLOYMENTS = ABI.deployments;
export const DEP_KEYS = ['clarke', 'bradbury'];
export const WATCHED = ABI.watched;
export const EVENTS = ABI.events;
export const TOPIC = Object.fromEntries(Object.values(EVENTS).map((f) => [f.name, f.topic0]));
export const NAME_OF = Object.fromEntries(Object.values(EVENTS).map((f) => [f.topic0, f.name]));
export const ALL_TOPICS = WATCHED.map((n) => TOPIC[n]);
export const ERC1967 = ABI.erc1967;
/** ERC-1967 storage slots: keccak256('eip1967.proxy.implementation') - 1, '…admin' - 1, '…beacon' - 1 (the tests re-derive them). */
export const SLOTS = {
  implementation: '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc',
  admin: '0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103',
  beacon: '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50',
};
export const ZERO = '0x' + '0'.repeat(40);

function fragFor(name, fieldNames) {
  const f = EVENTS[name]; const names = fieldNames?.[name];
  return names ? { ...f, inputs: f.inputs.map((i, k) => ({ ...i, name: names[k] })) } : f;
}

/** address (lowercase) -> { dep, role, key, keys, byTopic: Map(topic0 -> fragment) } */
export const EMITTERS = {};
function addEmitter(address, e) {
  if (EMITTERS[address]) { const o = EMITTERS[address]; if (o.dep === e.dep && o.role === e.role) return false; throw new Error(`address ${address} has two roles`); }
  EMITTERS[address] = e; return true;
}
for (const dep of DEP_KEYS) {
  const d = DEPLOYMENTS[dep];
  const mk = (x, role) => ({ dep, role, key: x.key, keys: x.keys || [x.key], byTopic: new Map(x.events.map((n) => [TOPIC[n], fragFor(n, x.fieldNames)])) });
  for (const p of d.proxies) addEmitter(p.address, mk(p, 'proxy'));
  for (const a of d.admins) addEmitter(a.address, mk(a, 'admin'));
  for (const b of d.beacons) addEmitter(b.address, mk(b, 'beacon'));
  for (const x of d.plain) addEmitter(x.address, mk(x, 'plain'));
}
export const STATIC_ADDRESSES = Object.keys(EMITTERS);
/**
 * A ProxyAdmin found in a proxy's admin slot and not in the book (all of Bradbury's): watched for OwnershipTransferred
 * from then on, labelled "admin from slot". Returns true when it was added.
 */
export function registerSlotAdmin(dep, address, proxyKey) {
  const a = String(address).toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(a) || a === ZERO) return false;
  if (EMITTERS[a]) return false;
  EMITTERS[a] = { dep, role: 'admin-slot', key: `${proxyKey} admin (from slot)`, keys: [`${proxyKey}ProxyAdmin`], proxyKey, byTopic: new Map([[TOPIC.OwnershipTransferred, EVENTS.OwnershipTransferred]]) };
  return true;
}
export const slotAdmins = (dep) => Object.entries(EMITTERS).filter(([, e]) => e.role === 'admin-slot' && (!dep || e.dep === dep)).map(([a]) => a);
export const addressesOf = (deps = DEP_KEYS) => Object.entries(EMITTERS).filter(([, e]) => deps.includes(e.dep) && e.role !== 'admin-slot').map(([a]) => a);

// ------------------------------------------------------------------------------------------------
// ABI words (address, bool, uintN, bytes32, bytes4, string as an indexed hash)
// ------------------------------------------------------------------------------------------------
const isHex = (s) => typeof s === 'string' && /^0x[0-9a-fA-F]*$/.test(s);
function word(type, w, indexed) {
  if (type === 'string' || type === 'bytes') return indexed ? { v: '0x' + w.toLowerCase() } : { bad: `${type} in data not supported` };
  const v = BigInt('0x' + w);
  if (type === 'address') return v >> 160n ? { bad: 'address word has high bits' } : { v: '0x' + w.slice(24).toLowerCase() };
  if (type === 'bool') return v > 1n ? { bad: 'bool word above 1' } : { v: v === 1n };
  if (type === 'bytes32') return { v: '0x' + w.toLowerCase() };
  const b = /^bytes(\d+)$/.exec(type);
  if (b) { const n = Number(b[1]) * 2; return /^0*$/.test(w.slice(n)) ? { v: '0x' + w.slice(0, n).toLowerCase() } : { bad: `${type} has a non-zero tail` }; }
  const m = /^uint(\d+)$/.exec(type);
  if (m) return v >> BigInt(m[1]) ? { bad: `${type} overflows` } : { v: v.toString() };
  return { bad: `type ${type} not supported` };
}
function decodeData(inputs, data) {
  if (!isHex(data) || (data.length - 2) % 64) return { bad: 'data is not whole words' };
  const ws = []; for (let k = 2; k < data.length; k += 64) ws.push(data.slice(k, k + 64));
  if (ws.length < inputs.length) return { bad: 'data too short' };
  if (ws.length > inputs.length) return { bad: 'data longer than the fields' };
  const values = {};
  for (const [k, inp] of inputs.entries()) { const r = word(inp.type, ws[k], false); if (r.bad) return { bad: `${inp.name}: ${r.bad}` }; values[inp.name] = r.v; }
  return { values };
}
function decodeWith(f, log) {
  const idx = f.inputs.filter((x) => x.indexed); const plain = f.inputs.filter((x) => !x.indexed);
  if (log.topics.length !== idx.length + 1) return { why: `${f.name}: expected ${idx.length + 1} topics, got ${log.topics.length}` };
  const args = {};
  for (let k = 0; k < idx.length; k++) {
    const tp = log.topics[k + 1]; if (!isHex(tp) || tp.length !== 66) return { why: `${f.name}: topic ${k + 1} is not 32 bytes` };
    const r = word(idx[k].type, tp.slice(2), true); if (r.bad) return { why: `${f.name}.${idx[k].name}: ${r.bad}` }; args[idx[k].name] = r.v;
  }
  const d = decodeData(plain, log.data || '0x'); if (d.bad) return { why: `${f.name}: ${d.bad}` };
  Object.assign(args, d.values);
  return { args };
}
const meta = (log) => {
  const o = { at: String(log.address || '').toLowerCase(), b: parseInt(log.blockNumber, 16), i: parseInt(log.logIndex ?? '0x0', 16), h: String(log.transactionHash || '').toLowerCase() };
  if (log.blockTimestamp) { const ts = parseInt(log.blockTimestamp, 16); if (Number.isFinite(ts) && ts > 0) o.ts = ts; }
  return o;
};

/**
 * One raw eth_getLogs entry -> { ev } | { unknown } | { why }.
 * ev: { dep, role, key, keys, at, e, b, i, h, ts?, args }. unknown: { at, e, b, i, h, ts?, args } (ERC-1967 events from
 * an address with no role, decoded with the standard fragment). Integers are decimal strings, addresses and hashes
 * lowercase hex.
 */
export function decodeLogWhy(log) {
  if (!log || !Array.isArray(log.topics) || !log.topics.length) return { why: 'no topics' };
  const at = String(log.address || '').toLowerCase();
  const t0 = String(log.topics[0] || '').toLowerCase();
  const em = EMITTERS[at];
  if (!em) {
    const n = NAME_OF[t0];
    if (n && ERC1967.includes(n)) { const r = decodeWith(EVENTS[n], log); if (r.why) return { why: `unknown address: ${r.why}` }; return { unknown: { ...meta(log), e: n, args: r.args } }; }
    return { why: n ? `${n} from an address that is not in either book` : 'topic0 is not watched' };
  }
  const f = em.byTopic.get(t0);
  if (!f) return { why: NAME_OF[t0] ? `${NAME_OF[t0]} is not declared by ${em.dep} ${em.key} (${em.role})` : `topic0 is not watched` };
  const r = decodeWith(f, log); if (r.why) return { why: r.why };
  return { ev: { dep: em.dep, role: em.role, key: em.key, keys: em.keys, ...meta(log), e: f.name, args: r.args } };
}
export const decodeLog = (log) => decodeLogWhy(log).ev || null;

export const evKey = (x) => `${x.b}:${x.i}:${x.at}`;
export const byChain = (x, y) => x.b - y.b || x.i - y.i;
export function mergeEvents(base, extra) {
  const seen = new Set(base.map(evKey)); let added = 0;
  for (const x of extra) { const k = evKey(x); if (!seen.has(k)) { seen.add(k); base.push(x); added++; } }
  if (added) base.sort(byChain);
  return base;
}
/** eth_getLogs filter: every watched address of the given deployments (book roles), all 15 topics. */
export const logFilter = (deps = DEP_KEYS) => ({ address: addressesOf(deps), topics: [ALL_TOPICS] });
/** The second pass: ProxyAdmins found in admin slots (OwnershipTransferred only). */
export const slotAdminFilter = (dep) => ({ address: slotAdmins(dep), topics: [[TOPIC.OwnershipTransferred]] });
