// Penalty and Tribunal Explorer: the log decoder. No DOM, no network, no dependencies, so it runs in the browser
// bundle, in the node tests, and in any other page or tool that imports it (DelegatorCover reuses it).
//
// Event fragments and addresses: ./abi.mjs, written by scripts/extract-penalty-abis.mjs from genlayer-networks f1f0c92
// (folders bradbury-phase-3 and clarke). A log is decoded only when (1) its address belongs to a group of one
// deployment, (2) that group's ABI declares its topic0, and (3) its topic count and data fit the fragment exactly
// (clean address and bool words, integers inside their width, offsets and lengths inside the data, zero padding,
// nothing after the last field). Anything else is not ours and is skipped with a reason, never guessed.
import ABI from './abi.mjs';

export { ABI };
export const SOURCE_COMMIT = ABI.source.commit;
export const DEPLOYMENTS = ABI.deployments;
export const DEP_KEYS = Object.keys(DEPLOYMENTS);
export const GROUPS = ['tribunal', 'main', 'phases', 'idleness', 'slash', 'staking'];

/** address (lowercase) -> { dep, group, byTopic: Map(topic0 -> fragment) } */
export const EMITTERS = {};
for (const [dep, d] of Object.entries(DEPLOYMENTS)) {
  for (const group of GROUPS) {
    const byTopic = new Map(ABI.events[dep][group].map((f) => [f.topic0, f]));
    for (const a of d.addresses[group]) {
      if (EMITTERS[a]) throw new Error(`address ${a} is in two groups`);
      EMITTERS[a] = { dep, group, byTopic };
    }
  }
}
/** event name -> topic0 (the same on both deployments; the tests check it). */
export const TOPIC = {};
for (const g of GROUPS) for (const f of ABI.events.clarke[g]) TOPIC[f.name] = f.topic0;
export const ALL_TOPICS = [...new Set(Object.values(TOPIC))];
export const ADDRESSES = (deps = DEP_KEYS) => deps.flatMap((d) => GROUPS.flatMap((g) => DEPLOYMENTS[d].addresses[g]));
export const address = (dep, group, k = 0) => DEPLOYMENTS[dep].addresses[group][k];

// ------------------------------------------------------------------------------------------------
// ABI words (the types these events use: uintN, address, bool, bytes32, bytes, T[] of static T, static tuples)
// ------------------------------------------------------------------------------------------------
const isHex = (s) => typeof s === 'string' && /^0x[0-9a-fA-F]*$/.test(s);
function word(type, w) {
  const v = BigInt('0x' + w);
  if (type === 'address') return v >> 160n ? { bad: 'address word has high bits' } : { v: '0x' + w.slice(24).toLowerCase() };
  if (type === 'bool') return v > 1n ? { bad: 'bool word above 1' } : { v: v === 1n };
  if (type === 'bytes32') return { v: '0x' + w.toLowerCase() };
  const m = /^uint(\d+)$/.exec(type);
  if (m) return v >> BigInt(m[1]) ? { bad: `${type} overflows` } : { v: v.toString() };
  return { bad: `type ${type} not supported` };
}
const isTuple = (t) => t.startsWith('(') && t.endsWith(')');
const tupleTypes = (t) => t.slice(1, -1).split(',');
const headWords = (inp) => (isTuple(inp.type) ? tupleTypes(inp.type).length : 1);
const isDynamic = (t) => t === 'bytes' || t === 'string' || t.endsWith('[]');

/** Decode the non-indexed fields from `data`. Returns { values } or { bad }. The data must end where the fields end. */
export function decodeData(inputs, data) {
  if (!isHex(data) || (data.length - 2) % 64) return { bad: 'data is not whole words' };
  const ws = []; for (let k = 2; k < data.length; k += 64) ws.push(data.slice(k, k + 64));
  const head = inputs.reduce((s, i) => s + headWords(i), 0);
  if (ws.length < head) return { bad: 'data too short' };
  const values = {}; let end = head; let at = 0;
  for (const inp of inputs) {
    const key = inp.name || `arg${inputs.indexOf(inp)}`;
    if (isTuple(inp.type)) {
      if (tupleTypes(inp.type).some(isDynamic)) return { bad: 'dynamic tuple not supported' };
      const o = {}; const names = (inp.components || []).map((c) => c.name);
      for (const [k, t] of tupleTypes(inp.type).entries()) { const r = word(t, ws[at + k]); if (r.bad) return { bad: `${key}.${names[k] || k}: ${r.bad}` }; o[names[k] || String(k)] = r.v; }
      values[key] = o; at += headWords(inp); continue;
    }
    if (isDynamic(inp.type)) {
      const off = BigInt('0x' + ws[at]); if (off % 32n || off / 32n < BigInt(head) || off / 32n >= BigInt(ws.length)) return { bad: `${key}: bad offset` };
      const p = Number(off / 32n); const len = BigInt('0x' + ws[p]);
      if (inp.type === 'bytes') {
        const n = Number((len + 31n) / 32n); if (p + 1 + n > ws.length) return { bad: `${key}: bytes run past data` };
        const raw = ws.slice(p + 1, p + 1 + n).join('');
        if (raw.slice(Number(len) * 2).replace(/0/g, '')) return { bad: `${key}: bytes padding not zero` };
        values[key] = '0x' + raw.slice(0, Number(len) * 2).toLowerCase(); end = Math.max(end, p + 1 + n);
      } else if (inp.type.endsWith('[]') && !isDynamic(inp.type.slice(0, -2)) && !isTuple(inp.type.slice(0, -2))) {
        if (len > BigInt(ws.length)) return { bad: `${key}: array runs past data` };
        const n = Number(len); if (p + 1 + n > ws.length) return { bad: `${key}: array runs past data` };
        const arr = []; for (let k = 0; k < n; k++) { const r = word(inp.type.slice(0, -2), ws[p + 1 + k]); if (r.bad) return { bad: `${key}[${k}]: ${r.bad}` }; arr.push(r.v); }
        values[key] = arr; end = Math.max(end, p + 1 + n);
      } else return { bad: `type ${inp.type} not supported` };
      at += 1; continue;
    }
    const r = word(inp.type, ws[at]); if (r.bad) return { bad: `${key}: ${r.bad}` }; values[key] = r.v; at += 1;
  }
  if (end !== ws.length) return { bad: 'data longer than the fields' };
  return { values };
}

/**
 * One raw eth_getLogs entry -> { ev } or { why }. ev:
 * { dep, src: group, at: emitting address, e: event name, b: block, i: log index, h: EVM tx hash, ts?: seconds, args }
 * Integers are decimal strings, addresses and hashes lowercase hex, bools booleans, arrays arrays, tuples objects.
 */
export function decodeLogWhy(log) {
  const at = String(log?.address || '').toLowerCase();
  const em = EMITTERS[at];
  if (!em) return { why: 'address is not a penalty, slash, staking or tribunal contract of Bradbury or Clarke' };
  const t0 = String(log.topics?.[0] || '').toLowerCase();
  const f = em.byTopic.get(t0);
  if (!f) return { why: `topic0 is not declared by ${em.dep} ${em.group}` };
  const idx = f.inputs.filter((x) => x.indexed); const plain = f.inputs.filter((x) => !x.indexed);
  if (log.topics.length !== idx.length + 1) return { why: `${f.name}: expected ${idx.length + 1} topics, got ${log.topics.length}` };
  const args = {};
  for (let k = 0; k < idx.length; k++) {
    const tp = log.topics[k + 1]; if (!isHex(tp) || tp.length !== 66) return { why: `${f.name}: topic ${k + 1} is not 32 bytes` };
    const r = word(idx[k].type, tp.slice(2)); if (r.bad) return { why: `${f.name}.${idx[k].name}: ${r.bad}` }; args[idx[k].name] = r.v;
  }
  const d = decodeData(plain, log.data || '0x'); if (d.bad) return { why: `${f.name}: ${d.bad}` };
  Object.assign(args, d.values);
  const ev = { dep: em.dep, src: em.group, at, e: f.name, b: parseInt(log.blockNumber, 16), i: parseInt(log.logIndex ?? '0x0', 16), h: String(log.transactionHash || '').toLowerCase(), args };
  if (log.blockTimestamp) { const ts = parseInt(log.blockTimestamp, 16); if (Number.isFinite(ts) && ts > 0) ev.ts = ts; }
  return { ev };
}
export const decodeLog = (log) => decodeLogWhy(log).ev || null;

export const evKey = (x) => `${x.dep}:${x.b}:${x.i}`;
export const byChain = (x, y) => x.b - y.b || x.i - y.i || (x.dep < y.dep ? -1 : x.dep > y.dep ? 1 : 0);
/** Merge new events into `base` in chain order; duplicates (same deployment, block and log index) are dropped. */
export function mergeEvents(base, extra) {
  const seen = new Set(base.map(evKey)); let added = 0;
  for (const x of extra) { const k = evKey(x); if (!seen.has(k)) { seen.add(k); base.push(x); added++; } }
  if (added) base.sort(byChain);
  return base;
}

/** eth_getLogs filter for every decoded event of the given deployments (one address list, one topic0 list). */
export const logFilter = (deps = DEP_KEYS) => ({ address: ADDRESSES(deps), topics: [ALL_TOPICS] });
/** A narrower filter: one validator's events where the validator is an indexed topic (slash, judicial, tribunal votes). */
export const addrTopic = (a) => '0x' + '0'.repeat(24) + String(a).slice(2).toLowerCase();
