// Message Explorer: every internal and external message on Bradbury and Clarke (chain 4221), and studionet message
// trees. No DOM access in this file, so it runs unchanged in the browser bundle and in the node tests.
//
// Where everything comes from:
//   * Event fragments and addresses: genlayer-networks f1f0c92, folders bradbury-phase-3 (the deployment the other pages
//     call Bradbury: same ConsensusMain 0x0f4f…0926) and clarke. Copied by scripts/extract-message-abis.mjs into
//     ./abi.mjs: all 20 Messages events, all 26 MessagePayments events, and the ten creation, message and finalisation
//     events of ConsensusMainWithFees. The tests re-derive every topic0 from its signature.
//   * Semantics: genlayer-docs a171ba9 features/messages.mdx (internal messages create a child transaction when the
//     parent is accepted or finalized; external messages run on finalization through the IC's ghost contract).
//     Event meanings beyond that are read from the event and field names in the ABI, and are labelled as such.
//   * RPC pacing, block times and the bounded scanner are the shared ones (src/consensus/core.mjs createRpc and
//     TimeIndex, src/chooser/core.mjs scanRange, src/appeals/core.mjs scanBack and contextBatches). Studionet
//     transactions are read with eth_getTransactionByHash as in src/autopsy/core.mjs, and calldata is decoded there.
//
// Decoding is per deployment and per emitting contract: a log is decoded only when its address is one of the
// deployment's Messages, MessagePayments or ConsensusMain contracts AND that contract's ABI declares its topic0, AND its
// topic count and data length fit the fragment exactly. Anything else is not ours and is skipped (never guessed).
import ABI from './abi.mjs';
import { createRpc, TimeIndex, hex, DEFAULT_RPC } from '../consensus/core.mjs';
import { scanBack as apScanBack, contextBatches } from '../appeals/core.mjs';
import { scanRange, SCAN_FLOOR } from '../chooser/core.mjs';
import { decodeCalldata, callSignature, STUDIO_RPC, fetchStudio, isNotFound } from '../autopsy/core.mjs';

export { createRpc, TimeIndex, hex, DEFAULT_RPC, STUDIO_RPC, SCAN_FLOOR, scanRange, contextBatches, ABI };
export const VERSION = '1.0.0';
export const CHAIN_ID = 4221;
export const STUDIO_CHAIN_ID = 61999;
export const SOURCE_COMMIT = ABI.source.commit;

export const NETS = {
  bradbury: { key: 'bradbury', name: 'Bradbury', kind: 'chain' },
  clarke: { key: 'clarke', name: 'Clarke', kind: 'chain' },
  studionet: { key: 'studionet', name: 'Studionet', kind: 'studio' },
};
export const DEPLOYMENTS = ABI.deployments;
export const DEP_KEYS = Object.keys(DEPLOYMENTS);
export const WINDOWS = { '24h': { label: '24 hours', sec: 86400 }, '3d': { label: '3 days', sec: 3 * 86400 }, '7d': { label: '7 days', sec: 7 * 86400 } };

// ------------------------------------------------------------------------------------------------
// Catalogue of every decoded event kind
// ------------------------------------------------------------------------------------------------
/**
 * role: tree (parent -> child), external (one external message), value (value and refunds of a transaction),
 * failure, config (contract settings), lifecycle (creation and finalisation from ConsensusMain).
 * headline: the four failure kinds the page counts first.
 */
export const KINDS = {
  // Messages (20)
  MessagesOnAcceptance: { role: 'tree', label: 'Message issued on acceptance' },
  MessagesOnFinalization: { role: 'tree', label: 'Message issued on finalization' },
  InternalMessageEffectCommitted: { role: 'tree', label: 'Internal message created a child transaction' },
  AcceptanceMessageUnbacked: { role: 'failure', label: 'On-acceptance message not backed by budget' },
  ExternalOnAcceptanceMessageCancelled: { role: 'failure', label: 'External message on acceptance cancelled' },
  ExternalMessageFailedRefundable: { role: 'failure', label: 'External message failed, value refundable' },
  MessageExternalError: { role: 'failure', label: 'External message reverted' },
  MessageExternalGasLimitExceeded: { role: 'failure', label: 'External message gas limit above capacity' },
  MessageExternalOutOfGas: { role: 'failure', label: 'External message ran out of gas', headline: true },
  ExternalGasCeilingBpsSet: { role: 'config', label: 'External gas ceiling set' },
  GenConsensusSet: { role: 'config', label: 'Consensus address set' },
  GenManagerSet: { role: 'config', label: 'Manager address set' },
  Initialized: { role: 'config', label: 'Contract initialized' },
  MaxAllocatedMessagesSet: { role: 'config', label: 'Max allocated messages set' },
  MaxInternalMessageBatchSizeSet: { role: 'config', label: 'Max internal message batch size set' },
  MinGasPerMessageSet: { role: 'config', label: 'Min gas per message set' },
  MinGasToCatchAndHandleSet: { role: 'config', label: 'Min gas to catch and handle set' },
  OwnershipTransferStarted: { role: 'config', label: 'Ownership transfer started' },
  OwnershipTransferred: { role: 'config', label: 'Ownership transferred' },
  UseMinGasPerMessageSet: { role: 'config', label: 'Use min gas per message set' },
  // MessagePayments (26; NewTransaction, CreatedTransaction, ValueWithdrawalFailed, Initialized and the two ownership
  // events are shared with other contracts and listed once)
  CreatedTransaction: { role: 'lifecycle', label: 'Transaction created' },
  NewTransaction: { role: 'lifecycle', label: 'New transaction' },
  InternalMessageProcessed: { role: 'tree', label: 'Internal message processed into a transaction' },
  InternalMessageCreationFailed: { role: 'failure', label: 'Internal message could not be created', headline: true },
  InternalChildFeeSetupFailed: { role: 'failure', label: 'Child transaction fee setup failed' },
  InternalChildValueRefunded: { role: 'value', label: 'Child value refunded to the ghost' },
  ExternalMessageExecutionReserved: { role: 'external', label: 'Execution fee reserved' },
  ExternalMessageExecutionReleased: { role: 'external', label: 'Reservation released' },
  ExternalMessageExecutionReimbursed: { role: 'external', label: 'Executor reimbursed' },
  ExternalMessageExecutionUnfunded: { role: 'failure', label: 'External message execution unfunded' },
  ExternalMessageReimbursementFailed: { role: 'failure', label: 'Executor reimbursement failed', headline: true },
  ExternalMessageRefundOwed: { role: 'value', label: 'Refund owed' },
  ExternalMessagesFrozen: { role: 'value', label: 'External messages frozen' },
  ExternalMessageFreezeReleased: { role: 'value', label: 'Freeze released' },
  ExternalMessageValueClaimed: { role: 'value', label: 'Value claimed' },
  ExternalMessageValueRefunded: { role: 'value', label: 'Value refunded to supplier' },
  ExternalMessageValueReturnedToGhost: { role: 'value', label: 'Value returned to the ghost contract' },
  GhostValueRefunded: { role: 'value', label: 'Ghost value refunded' },
  ExternalExecRemainderSettled: { role: 'value', label: 'Execution remainder settled to origin' },
  ExternalExecRemainderSettlementFailed: { role: 'failure', label: 'Execution remainder settlement failed' },
  TerminalSettlementArmed: { role: 'value', label: 'Terminal settlement armed' },
  UnissuedMessagesAtFinalization: { role: 'failure', label: 'Messages left unissued at finalization', headline: true },
  ValueWithdrawalFailed: { role: 'failure', label: 'Value withdrawal failed' },
  // ConsensusMainWithFees (the ten kept; three above are shared)
  TransactionAccepted: { role: 'lifecycle', label: 'Transaction accepted' },
  TransactionFinalized: { role: 'lifecycle', label: 'Transaction finalized' },
  TransactionUndetermined: { role: 'lifecycle', label: 'Transaction undetermined' },
  TransactionCancelled: { role: 'lifecycle', label: 'Transaction cancelled' },
  FinalizationEffectsDeferred: { role: 'lifecycle', label: 'Finalization effects deferred' },
  UserValueRefunded: { role: 'value', label: 'User value refunded' },
};
export const HEADLINE_FAILURES = ['InternalMessageCreationFailed', 'MessageExternalOutOfGas', 'ExternalMessageReimbursementFailed', 'UnissuedMessagesAtFinalization'];
export const FAILURE_KINDS = Object.keys(KINDS).filter((k) => KINDS[k].role === 'failure');

// ------------------------------------------------------------------------------------------------
// Topic tables
// ------------------------------------------------------------------------------------------------
/** address (lowercase) -> { dep, group, byTopic: Map(topic0 -> fragment) } */
export const EMITTERS = {};
for (const [dep, d] of Object.entries(DEPLOYMENTS)) {
  for (const group of ['messages', 'payments', 'main']) {
    const byTopic = new Map(ABI.events[dep][group].map((f) => [f.topic0, f]));
    EMITTERS[d[group]] = { dep, group, byTopic };
  }
}
/** Every topic0 the page decodes, and the subsets used by the two kinds of read. */
export const ALL_TOPICS = [...new Set(Object.values(ABI.events).flatMap((g) => Object.values(g).flat().map((f) => f.topic0)))];
const topicOf = (name) => ABI.events.clarke.messages.concat(ABI.events.clarke.payments, ABI.events.clarke.main).find((f) => f.name === name).topic0;
export const TOPIC = Object.fromEntries(Object.keys(KINDS).map((k) => [k, topicOf(k)]));
/** Per-transaction records every transaction has: read only in the context pass, never in the window scan. */
export const CONTEXT_ONLY = ['NewTransaction', 'CreatedTransaction', 'TransactionAccepted', 'TransactionFinalized', 'TransactionUndetermined', 'TransactionCancelled'];
export const WINDOW_TOPICS = ALL_TOPICS.filter((t) => !CONTEXT_ONLY.some((k) => TOPIC[k] === t));
export const CONTEXT_TOPICS = [...CONTEXT_ONLY, 'InternalMessageProcessed', 'FinalizationEffectsDeferred'].map((k) => TOPIC[k]);
export const ADDRESSES = (deps = DEP_KEYS) => deps.flatMap((d) => [DEPLOYMENTS[d].messages, DEPLOYMENTS[d].payments, DEPLOYMENTS[d].main]);
export const windowFilter = (deps = DEP_KEYS) => ({ address: ADDRESSES(deps), topics: [WINDOW_TOPICS] });
export const contextFilter = (dep, txIds) => ({ address: [DEPLOYMENTS[dep].payments, DEPLOYMENTS[dep].main], topics: [CONTEXT_TOPICS, txIds] });
export const CONTEXT = { size: 25, before: 6000, after: 20000 };

// ------------------------------------------------------------------------------------------------
// ABI word decoding (the subset of types these events use: uintN, address, bool, bytes32, bytes)
// ------------------------------------------------------------------------------------------------
const isHex = (s) => typeof s === 'string' && /^0x[0-9a-fA-F]*$/.test(s);
function decodeWord(type, w) {
  const v = BigInt('0x' + w);
  if (type === 'address') { if (v >> 160n) return { bad: 'address word has high bits' }; return { v: '0x' + w.slice(24).toLowerCase() }; }
  if (type === 'bool') { if (v > 1n) return { bad: 'bool word above 1' }; return { v: v === 1n }; }
  if (type === 'bytes32') return { v: '0x' + w.toLowerCase() };
  const m = /^uint(\d+)$/.exec(type);
  if (m) { const bits = BigInt(m[1]); if (v >> bits) return { bad: `${type} overflows` }; return { v: v.toString() }; }
  return { bad: `type ${type} not supported` };
}
/** Decode the non-indexed fields from `data`. Returns { values } or { bad }. Strict: the data must end where the fields end. */
export function decodeData(inputs, data) {
  if (!isHex(data) || (data.length - 2) % 64) return { bad: 'data is not whole words' };
  const ws = []; for (let k = 2; k < data.length; k += 64) ws.push(data.slice(k, k + 64));
  if (ws.length < inputs.length) return { bad: 'data too short' };
  const values = {}; let end = inputs.length;
  for (let k = 0; k < inputs.length; k++) {
    const inp = inputs[k];
    if (inp.type === 'bytes') {
      const off = BigInt('0x' + ws[k]); if (off % 32n || off / 32n < BigInt(inputs.length) || off / 32n >= BigInt(ws.length)) return { bad: 'bad bytes offset' };
      const at = Number(off / 32n); const len = BigInt('0x' + ws[at]); const words = Number((len + 31n) / 32n);
      if (at + 1 + words > ws.length) return { bad: 'bytes run past data' };
      const hexs = ws.slice(at + 1, at + 1 + words).join('').slice(0, Number(len) * 2);
      if (ws.slice(at + 1, at + 1 + words).join('').slice(Number(len) * 2).replace(/0/g, '')) return { bad: 'bytes padding not zero' };
      values[inp.name] = '0x' + hexs.toLowerCase(); end = Math.max(end, at + 1 + words);
    } else {
      const r = decodeWord(inp.type, ws[k]); if (r.bad) return { bad: `${inp.name}: ${r.bad}` }; values[inp.name] = r.v;
    }
  }
  if (end !== ws.length) return { bad: 'data longer than the fields' };
  return { values };
}

/**
 * One raw eth_getLogs entry -> { ev } or { why } (why it is not decoded). ev:
 * { dep, src: 'messages'|'payments'|'main', e: event name, b, i, h: EVM tx hash, ts?, tx: GenLayer tx id it is about, args }
 * Integers are decimal strings, addresses and hashes lowercase hex, bools booleans, bytes 0x hex.
 */
export function decodeLogWhy(log) {
  const em = EMITTERS[String(log?.address || '').toLowerCase()];
  if (!em) return { why: 'address is not a Messages, MessagePayments or ConsensusMain contract of Bradbury or Clarke' };
  const t0 = (log.topics?.[0] || '').toLowerCase();
  const f = em.byTopic.get(t0);
  if (!f) return { why: `topic0 is not declared by ${em.dep} ${em.group}` };
  const idx = f.inputs.filter((x) => x.indexed); const plain = f.inputs.filter((x) => !x.indexed);
  if (log.topics.length !== idx.length + 1) return { why: `${f.name}: expected ${idx.length + 1} topics, got ${log.topics.length}` };
  const args = {};
  for (let k = 0; k < idx.length; k++) {
    const tp = log.topics[k + 1]; if (!isHex(tp) || tp.length !== 66) return { why: `${f.name}: topic ${k + 1} is not 32 bytes` };
    const r = decodeWord(idx[k].type, tp.slice(2)); if (r.bad) return { why: `${f.name}.${idx[k].name}: ${r.bad}` }; args[idx[k].name] = r.v;
  }
  const d = decodeData(plain, log.data || '0x'); if (d.bad) return { why: `${f.name}: ${d.bad}` };
  Object.assign(args, d.values);
  const ev = { dep: em.dep, src: em.group, e: f.name, b: parseInt(log.blockNumber, 16), i: parseInt(log.logIndex ?? '0x0', 16), h: String(log.transactionHash || '').toLowerCase(), tx: args.txId || args.tx_id || args.parentTxId || '', args };
  if (log.blockTimestamp) { const ts = parseInt(log.blockTimestamp, 16); if (Number.isFinite(ts) && ts > 0) ev.ts = ts; }
  return { ev };
}
export const decodeLog = (log) => decodeLogWhy(log).ev || null;

export const evKey = (x) => `${x.dep}:${x.b}:${x.i}`;
/** Merge new events into `base` (sorted by block, then log index; duplicates by deployment+block+index dropped). */
export function mergeEvents(base, extra) {
  const seen = new Set(base.map(evKey)); let added = 0;
  for (const x of extra) { const k = evKey(x); if (!seen.has(k)) { seen.add(k); base.push(x); added++; } }
  if (added) base.sort((a, b) => a.b - b.b || a.i - b.i || (a.dep < b.dep ? -1 : a.dep > b.dep ? 1 : 0));
  return base;
}

// ------------------------------------------------------------------------------------------------
// Chain 4221: trees
// ------------------------------------------------------------------------------------------------
/**
 * Tree rules (frozen before the page was written; the tests hand-work each one):
 *  1. An edge parent -> child exists only where an event names both: InternalMessageEffectCommitted (txId = parent,
 *     childTxId = child) or InternalChildFeeSetupFailed (parentTxId, childTxId). Nothing is inferred from timing or
 *     addresses, so a child is never attached to a parent no event names.
 *  2. Edge phase: "accepted" if a MessagesOnAcceptance of the parent has msgId equal to the child id, the logical
 *     occurrence or the generation effect id; "finalized" likewise for MessagesOnFinalization. Otherwise, from the EVM
 *     transaction that created the edge: the same transaction as the parent's TransactionAccepted -> accepted, as its
 *     TransactionFinalized -> finalized. Otherwise "unknown". Both rules agreeing on different phases -> "unknown".
 *  3. A transaction that is evidently a message child (InternalMessageProcessed names it, or rule 1 names it as a
 *     child somewhere outside the scanned blocks) but has no edge in the scanned blocks is a root marked
 *     "parent not in window".
 *  4. External messages are leaves of their parent, one per message index (MessagePayments msgIdx; the Messages
 *     events that carry only a msgId are attached to an index through ExternalMessageFailedRefundable, which names both,
 *     or else shown under the msgId). Their phase is "finalized" (docs: external messages run only on finalization).
 *  5. Value and fee on an edge: internal edges carry the child's value only when the parent's stored record has been
 *     read (declared messages), never from timing. External leaves carry the reservation and reimbursement from their
 *     MessagePayments events.
 */
export function buildTrees(events, { dep, time = () => null } = {}) {
  const evs = events.filter((x) => x.dep === dep);
  const nodes = new Map();
  const node = (tx) => { let n = nodes.get(tx); if (!n) { n = { tx, dep, parent: null, edges: [], ext: new Map(), issued: { accepted: [], finalized: [] }, life: {}, values: [], failures: [], processed: null, recipient: null, activator: null, messageChild: false, firstB: Infinity }; nodes.set(tx, n); } return n; };
  const lifeEvh = {}; // tx -> { accepted: evmHash, finalized: evmHash }
  for (const x of evs) {
    if (!x.tx) continue;
    const n = node(x.tx); n.firstB = Math.min(n.firstB, x.b);
    const a = x.args;
    switch (x.e) {
      case 'TransactionAccepted': n.life.accepted ??= { b: x.b, ts: x.ts ?? time(x.b) }; (lifeEvh[x.tx] ||= {}).accepted ??= x.h; break;
      case 'TransactionFinalized': n.life.finalized ??= { b: x.b, ts: x.ts ?? time(x.b) }; (lifeEvh[x.tx] ||= {}).finalized ??= x.h; break;
      case 'TransactionUndetermined': n.life.undetermined ??= { b: x.b }; break;
      case 'TransactionCancelled': n.life.cancelled ??= { b: x.b }; break;
      case 'NewTransaction': case 'CreatedTransaction': n.life.created ??= { b: x.b, ts: x.ts ?? time(x.b) }; if (a.recipient) n.recipient ??= a.recipient; if (a.activator) n.activator ??= a.activator; break;
      case 'InternalMessageProcessed': n.processed ??= { b: x.b, recipient: a.recipient, activator: a.activator }; n.messageChild = true; n.recipient ??= a.recipient; n.activator ??= a.activator; break;
      case 'MessagesOnAcceptance': n.issued.accepted.push(a.msgId); break;
      case 'MessagesOnFinalization': n.issued.finalized.push(a.msgId); break;
      case 'FinalizationEffectsDeferred': n.life.deferred = { b: x.b, decisionId: a.decisionId, recipient: a.recipient }; break;
      default:
        // failures that belong to the transaction, not to one external message or one child edge
        if (KINDS[x.e]?.role === 'failure' && a.msgIdx == null && a.msgId == null && x.e !== 'InternalChildFeeSetupFailed') n.failures.push({ e: x.e, b: x.b, detail: failureDetail(x) });
        break;
    }
  }
  const edges = [];
  for (const x of evs) {
    let p; let c; let extra = {};
    if (x.e === 'InternalMessageEffectCommitted') { p = x.args.txId; c = x.args.childTxId; extra = { occurrence: x.args.logicalOccurrence, effect: x.args.generationEffectId }; }
    else if (x.e === 'InternalChildFeeSetupFailed') { p = x.args.parentTxId; c = x.args.childTxId; extra = { feeSetupFailed: true, recipient: x.args.recipient, messageIndex: x.args.messageIndex }; }
    else continue;
    const P = node(p); const C = node(c); C.messageChild = true;
    let e = P.edges.find((y) => y.child === c);
    if (!e) {
      e = { parent: p, child: c, kind: 'internal', b: x.b, i: x.i, h: x.h, ts: x.ts ?? time(x.b), phase: 'unknown', phaseWhy: 'no event names the phase', value: null, fee: null, feeSetupFailed: false, occurrence: null, effect: null, recipient: null, messageIndex: null };
      P.edges.push(e); edges.push(e);
    }
    for (const [k, v] of Object.entries(extra)) if (v != null && v !== false) e[k] = v;
    if (C.parent && C.parent !== p) C.conflict = true; // two different parents named: shown, never merged
    C.parent ??= p; if (e.recipient) C.recipient ??= e.recipient;
  }
  for (const e of edges) {
    const P = nodes.get(e.parent); const ids = [e.child, e.occurrence, e.effect].filter(Boolean);
    const byAcc = P.issued.accepted.some((m) => ids.includes(m)); const byFin = P.issued.finalized.some((m) => ids.includes(m));
    const lh = lifeEvh[e.parent] || {};
    const txAcc = !!lh.accepted && lh.accepted === e.h; const txFin = !!lh.finalized && lh.finalized === e.h;
    const say = byAcc || byFin ? (byAcc && byFin ? 'conflict' : byAcc ? 'accepted' : 'finalized') : null;
    const tim = txAcc || txFin ? (txAcc && txFin ? 'conflict' : txAcc ? 'accepted' : 'finalized') : null;
    if (say && say !== 'conflict' && (!tim || tim === say)) { e.phase = say; e.phaseWhy = say === 'accepted' ? 'MessagesOnAcceptance names it' : 'MessagesOnFinalization names it'; }
    else if (!say && tim && tim !== 'conflict') { e.phase = tim; e.phaseWhy = `same EVM transaction as the parent's ${tim === 'accepted' ? 'TransactionAccepted' : 'TransactionFinalized'}`; }
    else if (say === 'conflict' || tim === 'conflict' || (say && tim && say !== tim)) { e.phase = 'unknown'; e.phaseWhy = 'events disagree on the phase'; }
  }
  // external leaves (rule 4)
  const idOfMsg = new Map(); // `${tx}|${msgId}` -> msgIndex
  for (const x of evs) if (x.e === 'ExternalMessageFailedRefundable') idOfMsg.set(`${x.tx}|${x.args.msgId}`, x.args.msgIndex);
  const ext = (tx, key) => { const n = node(tx); let m = n.ext.get(key); if (!m) { m = { tx, key, msgIdx: /^\d+$/.test(key) ? key : null, msgId: null, phase: 'finalized', kind: 'external', recipient: null, value: null, reserved: null, released: null, reimbursed: null, reimbursementFailed: null, unfunded: null, failures: [], b: Infinity }; n.ext.set(key, m); } return m; };
  for (const x of evs) {
    const a = x.args; let m = null;
    if (a.msgIdx != null) m = ext(x.tx, a.msgIdx);
    else if (a.msgId != null && x.src === 'messages' && /^(External|MessageExternal)/.test(x.e)) { const k = a.msgIndex ?? idOfMsg.get(`${x.tx}|${a.msgId}`); m = ext(x.tx, k != null ? k : `id:${a.msgId}`); m.msgId ??= a.msgId; }
    if (!m) continue;
    m.b = Math.min(m.b, x.b);
    switch (x.e) {
      case 'ExternalMessageExecutionReserved': m.reserved = { callKey: a.callKey, gasLimit: a.gasLimit, lockedGasPrice: a.lockedGasPrice, reservation: a.reservation, b: x.b }; break;
      case 'ExternalMessageExecutionReleased': m.released = { reservation: a.reservation, b: x.b }; break;
      case 'ExternalMessageExecutionReimbursed': m.reimbursed = { executor: a.executor, gasUsed: a.gasUsed, lockedGasPrice: a.lockedGasPrice, reimbursement: a.reimbursement, refundToOrigin: a.refundToOrigin, b: x.b }; break;
      case 'ExternalMessageReimbursementFailed': m.reimbursementFailed = { executor: a.executor, reimbursement: a.reimbursement, b: x.b }; break;
      case 'ExternalMessageExecutionUnfunded': m.unfunded = { required: a.required, b: x.b }; break;
      case 'ExternalMessageFailedRefundable': m.recipient = a.recipient; m.value = a.value; m.failures.push({ e: x.e, value: a.value }); break;
      case 'MessageExternalOutOfGas': m.failures.push({ e: x.e, gasRemaining: a.gasRemaining }); break;
      case 'MessageExternalGasLimitExceeded': m.failures.push({ e: x.e, requestedGas: a.requestedGas, executionCapacity: a.executionCapacity }); break;
      case 'MessageExternalError': m.failures.push({ e: x.e, reason: a.reason }); break;
      default: break;
    }
  }
  for (const n of nodes.values()) for (const m of n.ext.values()) m.state = extState(m);
  // roots: parents of something with no parent, plus message children whose parent is not in the scanned blocks
  const roots = []; const orphans = [];
  for (const n of nodes.values()) {
    const hasTree = n.edges.length || n.ext.size || n.failures.length;
    if (n.parent) continue;
    if (n.messageChild) { n.parentMissing = true; orphans.push(n); roots.push(n); } else if (hasTree) roots.push(n);
  }
  const depthOf = (n, seen = new Set()) => { if (seen.has(n.tx)) return 0; seen.add(n.tx); return 1 + Math.max(0, ...n.edges.map((e) => depthOf(nodes.get(e.child), seen))); };
  const sizeOf = (n, seen = new Set()) => { if (seen.has(n.tx)) return 0; seen.add(n.tx); return 1 + n.ext.size + n.failures.length + n.edges.reduce((s, e) => s + sizeOf(nodes.get(e.child), seen), 0); };
  for (const r of roots) { r.depth = depthOf(r); r.size = sizeOf(r); }
  roots.sort((x, y) => (x.firstB === y.firstB ? (x.tx < y.tx ? -1 : 1) : y.firstB - x.firstB));
  return { nodes, roots, edges, orphans };
}
/** External message state, in this order of precedence. */
export function extState(m) {
  if (m.reimbursementFailed) return 'reimbursement failed';
  if (m.reimbursed) return 'reimbursed';
  if (m.released) return 'released';
  if (m.unfunded) return 'unfunded';
  if (m.reserved) return 'reserved';
  if (m.failures.length) return 'failed';
  return 'seen';
}

// ------------------------------------------------------------------------------------------------
// Ledger, failures, daily totals
// ------------------------------------------------------------------------------------------------
const B = (s) => { try { return BigInt(s ?? 0); } catch { return 0n; } };
const sumOf = (list, k) => list.reduce((s, x) => s + B(x[k]), 0n).toString();
/** One row per transaction with external-message or value activity on `dep`. Sums are base units (decimal strings). */
export function ledger(events, { dep, time = () => null } = {}) {
  const t = buildTrees(events, { dep, time });
  const rows = new Map();
  const row = (tx) => { let r = rows.get(tx); if (!r) { r = { tx, dep, b: Infinity, ts: null, messages: [], reserved: '0', released: '0', reimbursed: '0', refundToOrigin: '0', refundOwed: [], frozen: null, freezeReleased: false, claimed: [], refunded: [], toGhost: [], ghostRefunded: [], remainder: null, remainderFailed: null, armed: null, unissued: null, withdrawalFailed: [], childRefunded: [], userRefunded: [], unbacked: [], cancelledOnAcceptance: [] }; rows.set(tx, r); } return r; };
  for (const x of events) {
    if (x.dep !== dep || !x.tx) continue; const a = x.args; let r = null;
    switch (x.e) {
      case 'ExternalMessageRefundOwed': r = row(x.tx); r.refundOwed.push({ recipient: a.recipient, value: a.value, toGhost: a.toGhost }); break;
      case 'ExternalMessagesFrozen': r = row(x.tx); r.frozen = { declaredValue: a.declaredValue, availableLimit: a.availableLimit, b: x.b }; break;
      case 'ExternalMessageFreezeReleased': r = row(x.tx); r.freezeReleased = true; break;
      case 'ExternalMessageValueClaimed': r = row(x.tx); r.claimed.push({ supplier: a.supplier, to: a.to, value: a.value }); break;
      case 'ExternalMessageValueRefunded': r = row(x.tx); r.refunded.push({ supplier: a.supplier, value: a.value }); break;
      case 'ExternalMessageValueReturnedToGhost': r = row(x.tx); r.toGhost.push({ ghost: a.ghost, value: a.value }); break;
      case 'GhostValueRefunded': r = row(x.tx); r.ghostRefunded.push({ ghost: a.ghost, to: a.to, value: a.amount }); break;
      case 'ExternalExecRemainderSettled': r = row(x.tx); r.remainder = { origin: a.origin, value: a.remainder }; break;
      case 'ExternalExecRemainderSettlementFailed': r = row(x.tx); r.remainderFailed = { origin: a.origin, value: a.remainder }; break;
      case 'TerminalSettlementArmed': r = row(x.tx); r.armed = { source: a.source, entitlement: a.entitlement }; break;
      case 'UnissuedMessagesAtFinalization': r = row(x.tx); r.unissued = { value: a.totalUnissuedValue, count: a.unissuedCount }; break;
      case 'ValueWithdrawalFailed': r = row(x.tx); r.withdrawalFailed.push({ recipient: a.recipient, value: a.value }); break;
      case 'InternalChildValueRefunded': r = row(x.tx); r.childRefunded.push({ ghost: a.ghost, value: a.amount }); break;
      case 'UserValueRefunded': r = row(x.tx); r.userRefunded.push({ recipient: a.recipient, value: a.amount }); break;
      case 'AcceptanceMessageUnbacked': r = row(x.tx); r.unbacked.push(a.messageIndex); break;
      case 'ExternalOnAcceptanceMessageCancelled': r = row(x.tx); r.cancelledOnAcceptance.push(a.messageIndex); break;
      default: break;
    }
    if (r) { r.b = Math.min(r.b, x.b); }
  }
  for (const n of t.nodes.values()) {
    if (!n.ext.size) continue; const r = row(n.tx);
    r.messages = [...n.ext.values()].sort((x, y) => (x.msgIdx != null && y.msgIdx != null ? Number(x.msgIdx) - Number(y.msgIdx) : x.b - y.b));
    r.b = Math.min(r.b, ...r.messages.map((m) => m.b));
    r.reserved = r.messages.reduce((s, m) => s + B(m.reserved?.reservation), 0n).toString();
    r.released = r.messages.reduce((s, m) => s + B(m.released?.reservation), 0n).toString();
    r.reimbursed = r.messages.reduce((s, m) => s + B(m.reimbursed?.reimbursement), 0n).toString();
    r.refundToOrigin = r.messages.reduce((s, m) => s + B(m.reimbursed?.refundToOrigin), 0n).toString();
  }
  const out = [...rows.values()];
  for (const r of out) {
    r.ts = time(r.b);
    r.refundOwedTotal = sumOf(r.refundOwed, 'value'); r.claimedTotal = sumOf(r.claimed, 'value'); r.refundedTotal = sumOf(r.refunded, 'value');
    r.toGhostTotal = sumOf(r.toGhost, 'value'); r.ghostRefundedTotal = sumOf(r.ghostRefunded, 'value');
    r.status = ledgerStatus(r);
  }
  return out.sort((x, y) => y.b - x.b || (x.tx < y.tx ? -1 : 1));
}
/** A short status per ledger row (first that applies). */
export function ledgerStatus(r) {
  if (r.frozen && !r.freezeReleased) return 'frozen';
  if (r.messages.some((m) => m.state === 'reimbursement failed') || r.remainderFailed || r.withdrawalFailed.length) return 'payment failed';
  if (r.messages.some((m) => m.failures.length)) return 'message failed';
  if (r.unissued) return 'unissued at finalization';
  if (r.messages.some((m) => m.state === 'reserved')) return 'reserved, not settled';
  if (r.frozen && r.freezeReleased) return 'frozen, then released';
  if (r.messages.length) return 'settled';
  return 'value only';
}

/** Every failure event on `dep`, newest first, and a count per failure kind (zeros included: zero is a reading). */
export function failures(events, { dep, time = () => null } = {}) {
  const rows = []; const counts = Object.fromEntries(FAILURE_KINDS.map((k) => [k, 0]));
  for (const x of events) {
    if (x.dep !== dep || KINDS[x.e]?.role !== 'failure') continue;
    counts[x.e]++;
    rows.push({ dep, e: x.e, label: KINDS[x.e].label, headline: !!KINDS[x.e].headline, tx: x.tx, b: x.b, i: x.i, ts: x.ts ?? time(x.b), src: x.src, detail: failureDetail(x) });
  }
  rows.sort((a, b) => b.b - a.b || b.i - a.i);
  const headline = HEADLINE_FAILURES.reduce((s, k) => s + counts[k], 0);
  return { rows, counts, headline, total: rows.length };
}
export function failureDetail(x) {
  const a = x.args;
  switch (x.e) {
    case 'InternalMessageCreationFailed': return `message #${a.messageIndex} to ${a.recipient}`;
    case 'InternalChildFeeSetupFailed': return `message #${a.messageIndex} to ${a.recipient}, child ${a.childTxId}`;
    case 'MessageExternalOutOfGas': return `msgId ${a.msgId}, gas remaining ${a.gasRemaining}`;
    case 'MessageExternalGasLimitExceeded': return `msgId ${a.msgId}, requested ${a.requestedGas} gas, capacity ${a.executionCapacity}`;
    case 'MessageExternalError': return `msgId ${a.msgId}, reason ${a.reason === '0x' ? '(empty)' : a.reason.length > 74 ? `${a.reason.slice(0, 74)}…` : a.reason}`;
    case 'ExternalMessageFailedRefundable': return `message #${a.msgIndex} to ${a.recipient}, value ${a.value}`;
    case 'ExternalMessageReimbursementFailed': return `message #${a.msgIdx}, executor ${a.executor}, reimbursement ${a.reimbursement}`;
    case 'ExternalMessageExecutionUnfunded': return `message #${a.msgIdx}, required ${a.required}`;
    case 'ExternalExecRemainderSettlementFailed': return `origin ${a.origin}, remainder ${a.remainder}`;
    case 'UnissuedMessagesAtFinalization': return `${a.unissuedCount} message(s), value ${a.totalUnissuedValue}`;
    case 'ValueWithdrawalFailed': return `to ${a.recipient}, value ${a.value}`;
    case 'AcceptanceMessageUnbacked': case 'ExternalOnAcceptanceMessageCancelled': return `message #${a.messageIndex}`;
    default: return '';
  }
}

/** Configuration events of the Messages and MessagePayments contracts (both deployments), newest first. */
export function configLog(events, { dep } = {}) {
  return events.filter((x) => x.dep === dep && KINDS[x.e]?.role === 'config').map((x) => ({ e: x.e, label: KINDS[x.e].label, src: x.src, b: x.b, i: x.i, args: x.args })).sort((a, b) => b.b - a.b || b.i - a.i);
}

const utcDay = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);
/**
 * Totals per UTC day for `dep`: internal child edges, external messages reserved, reimbursed base units, failures
 * (headline and all), message issue events, and all decoded events. Days with no time are counted under "unknown".
 */
export function dailyTotals(events, { dep, time = () => null, fromTs = null } = {}) {
  const days = new Map();
  const day = (k) => { let d = days.get(k); if (!d) { d = { day: k, events: 0, children: 0, issuedAccepted: 0, issuedFinalized: 0, reserved: 0, reimbursed: '0', failures: 0, headline: 0 }; days.set(k, d); } return d; };
  const childSeen = new Set();
  for (const x of events) {
    if (x.dep !== dep) continue;
    const ts = x.ts ?? time(x.b); if (fromTs != null && ts != null && ts < fromTs) continue;
    if (CONTEXT_ONLY.includes(x.e)) continue; // context reads cover only some transactions: not a network total
    const d = day(ts == null ? 'unknown' : utcDay(ts)); d.events++;
    if ((x.e === 'InternalMessageEffectCommitted' || x.e === 'InternalChildFeeSetupFailed') && !childSeen.has(x.args.childTxId)) { childSeen.add(x.args.childTxId); d.children++; }
    if (x.e === 'MessagesOnAcceptance') d.issuedAccepted++;
    if (x.e === 'MessagesOnFinalization') d.issuedFinalized++;
    if (x.e === 'ExternalMessageExecutionReserved') d.reserved++;
    if (x.e === 'ExternalMessageExecutionReimbursed') d.reimbursed = (B(d.reimbursed) + B(x.args.reimbursement)).toString();
    if (KINDS[x.e]?.role === 'failure') { d.failures++; if (KINDS[x.e].headline) d.headline++; }
  }
  return [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}

/** Window summary for the headline tiles and the hypothesis reading. */
export function summarize(events, { dep, time = () => null, fromTs = null } = {}) {
  const inWin = events.filter((x) => x.dep === dep && (fromTs == null || ((x.ts ?? time(x.b)) ?? Infinity) >= fromTs));
  const t = buildTrees(inWin, { dep, time }); const f = failures(inWin, { dep, time }); const l = ledger(inWin, { dep, time });
  const byKind = {}; for (const x of inWin) if (!CONTEXT_ONLY.includes(x.e)) byKind[x.e] = (byKind[x.e] || 0) + 1;
  const phases = { accepted: 0, finalized: 0, unknown: 0 }; for (const e of t.edges) phases[e.phase]++;
  const ext = [...t.nodes.values()].reduce((s, n) => s + n.ext.size, 0);
  return {
    dep, events: inWin.length, byKind, roots: t.roots.length, children: t.edges.length, orphans: t.orphans.length, phases, external: ext,
    maxDepth: Math.max(0, ...t.roots.map((r) => r.depth || 0)), ledgerRows: l.length, failures: f.total, headlineFailures: f.headline, failureCounts: f.counts,
    hypothesis: f.headline > 0 ? 'held' : 'zero',
  };
}

// ------------------------------------------------------------------------------------------------
// Chain 4221: the stored record's declared messages (genlayer-js 2.2.0 layout, same as the f1f0c92 ABI)
// ------------------------------------------------------------------------------------------------
export const MESSAGE_TYPE = { 0: 'external', 1: 'internal' }; // genlayer-js 2.2.0 MessageType: External = 0, Internal = 1
/** getStoredTransactionDataLight's decoded `messages` (viem output) -> plain rows. */
export function declaredMessages(list) {
  return (list || []).map((m, k) => ({ index: k, type: MESSAGE_TYPE[Number(m.messageType)] || `type ${m.messageType}`, recipient: String(m.recipient).toLowerCase(), value: B(m.value).toString(), onAcceptance: !!m.onAcceptance, declaredBudget: B(m.declaredBudget).toString(), callKey: m.callKey, useBalance: !!m.useBalance, dataBytes: m.data && m.data !== '0x' ? (m.data.length - 2) / 2 : 0 }));
}
/**
 * Attach declared internal messages to a parent's child edges (rule 5): for each phase, the parent's declared internal
 * messages with that phase and a recipient are paired in index order with that phase's children to the same recipient
 * in creation order. Children whose recipient is unknown, or extra on either side, are left unmatched.
 */
export function matchDeclared(node, declared, nodes) {
  const used = new Set(); const out = [];
  const kids = [...node.edges].sort((x, y) => x.b - y.b || x.i - y.i);
  for (const e of kids) {
    const rcp = nodes.get(e.child)?.recipient || e.recipient; if (!rcp || e.phase === 'unknown') { out.push({ edge: e, msg: null }); continue; }
    const m = declared.find((d) => !used.has(d.index) && d.type === 'internal' && d.recipient === rcp && (d.onAcceptance ? 'accepted' : 'finalized') === e.phase);
    if (m) { used.add(m.index); e.value = m.value; e.fee = m.declaredBudget; }
    out.push({ edge: e, msg: m || null });
  }
  return { pairs: out, unmatched: declared.filter((d) => !used.has(d.index)) };
}

// ------------------------------------------------------------------------------------------------
// Studionet: trees from eth_getTransactionByHash
// ------------------------------------------------------------------------------------------------
/**
 * Studionet records name their links: triggered_by (the parent hash), triggered_on ("accepted" or "finalized") and
 * triggered_transactions (the children, in creation order). The parent's `messages` is the message list of its final
 * execution (recipient, value, onAcceptance, calldata). Each child is paired with the declared message that has the
 * same recipient, the same phase and the same calldata; a child with no such message was emitted by an execution
 * that is not the final one (for example one an appeal overturned). Studio has no ghost contracts and runs no external
 * calls beyond value transfers, so every studionet edge is internal.
 */
const lc = (s) => (s ? String(s).toLowerCase() : s);
export function studioNode(t) {
  const fa = t?.data?.fee_accounting || {};
  const cd = t?.data?.calldata ?? null;
  const dec = decodeCalldata(cd);
  return {
    hash: lc(t.hash || t.tx_id), status: t.status, result: t.result_name ?? null, from: lc(t.from_address), to: lc(t.to_address), value: B(t.value).toString(),
    parent: lc(t.triggered_by) || null, on: t.triggered_on || null, children: (t.triggered_transactions || []).map(lc), created: t.created_at || null,
    appealed: !!t.appealed, rounds: (t.consensus_history?.consensus_results || []).length, calldata: cd, call: callSignature(dec.method, dec.args) || null,
    declared: (t.messages || []).map((m, k) => ({ index: k, recipient: lc(m.recipient), value: B(m.value).toString(), onAcceptance: !!m.onAcceptance, phase: m.onAcceptance ? 'accepted' : 'finalized', rawType: m.messageType, calldata: m.data ?? null, call: (() => { const d = decodeCalldata(m.data); return callSignature(d.method, d.args) || null; })() })),
    fees: {
      budget: B(fa.message_fee_budget).toString(), consumed: B(fa.message_fee_consumed).toString(), refunded: B(fa.message_fee_refunded).toString(),
      extReserved: B(fa.external_message_fee_reserved).toString(), extReimbursed: B(fa.external_message_fee_reimbursed).toString(), extSettled: B(fa.external_message_fee_settled).toString(), extRemainder: B(fa.external_message_fee_remainder).toString(),
      extEvents: Array.isArray(fa.external_message_events) ? fa.external_message_events.length : 0,
    },
  };
}
/** Build the tree under `rootHash` from a map hash -> studioNode. Missing records stay as "not read" leaves. */
export function studioTree(byHash, rootHash) {
  const seen = new Set();
  const walk = (h, depth) => {
    const n = byHash.get(h);
    if (!n || seen.has(h)) return { hash: h, missing: !n, repeat: seen.has(h), depth, edges: [] };
    seen.add(h);
    const used = new Set();
    const edges = n.children.map((ch) => {
      const c = byHash.get(ch);
      let match = null; let why = 'child not read';
      if (c) {
        match = n.declared.find((d) => !used.has(d.index) && d.recipient === c.to && d.phase === c.on && d.calldata === c.calldata) || null;
        if (match) { used.add(match.index); why = 'same recipient, phase and calldata as declared message'; } else why = "no message in the parent's final execution has this recipient, phase and calldata";
      }
      const sub = walk(ch, depth + 1);
      return { parent: h, child: ch, kind: 'internal', phase: c?.on || 'unknown', value: c ? c.value : null, matched: match ? match.index : null, why, node: sub };
    });
    const unissued = n.declared.filter((d) => !used.has(d.index));
    return { hash: h, node: n, depth, edges, unissued, missing: false };
  };
  const tree = walk(rootHash, 0);
  const all = []; const visit = (t) => { all.push(t); for (const e of t.edges || []) visit(e.node); }; visit(tree);
  const edges = all.flatMap((t) => t.edges || []);
  return {
    tree, nodes: all.length, depth: Math.max(...all.map((t) => t.depth)) + 1, edges: edges.length,
    phases: { accepted: edges.filter((e) => e.phase === 'accepted').length, finalized: edges.filter((e) => e.phase === 'finalized').length, unknown: edges.filter((e) => e.phase !== 'accepted' && e.phase !== 'finalized').length },
    notInFinal: edges.filter((e) => e.node && !e.node.missing && e.matched == null).length,
    unissued: all.reduce((s, t) => s + (t.unissued?.length || 0), 0), missing: all.filter((t) => t.missing).length,
  };
}
export const STUDIO_LIMITS = { up: 8, nodes: 120 };
/**
 * Read the whole tree around `hash`: climb triggered_by to the root (at most limits.up reads), then read every
 * descendant breadth-first (at most limits.nodes records). Returns { root, byHash, start, truncated } or null.
 */
export async function fetchStudioTree(rpc, hash, { limits = STUDIO_LIMITS, onProgress, cache = new Map() } = {}) {
  const get = async (h) => { if (cache.has(h)) return cache.get(h); const t = await fetchStudio(rpc, h); const n = t ? studioNode(t) : null; if (n) cache.set(h, n); return n; };
  const start = await get(lc(hash)); if (!start) return null;
  const byHash = new Map([[start.hash, start]]);
  let cur = start; let up = 0;
  while (cur.parent && up < limits.up) { onProgress?.({ phase: 'climbing to the root', n: byHash.size }); const p = await get(cur.parent); up++; if (!p) break; byHash.set(p.hash, p); cur = p; }
  const root = cur.hash; const queue = [root]; const visited = new Set(); let truncated = !!cur.parent;
  while (queue.length) {
    const h = queue.shift(); if (visited.has(h)) continue; visited.add(h);
    const n = byHash.get(h); if (!n) continue;
    for (const ch of n.children) {
      if (byHash.has(ch)) { queue.push(ch); continue; }
      if (byHash.size >= limits.nodes) { truncated = true; continue; }
      onProgress?.({ phase: 'reading children', n: byHash.size }); const c = await get(ch); if (c) { byHash.set(ch, c); queue.push(ch); }
    }
  }
  return { root, start: start.hash, byHash, truncated, rootHasParent: !!cur.parent };
}

// ------------------------------------------------------------------------------------------------
// Formatting helpers shared by the page and the tests
// ------------------------------------------------------------------------------------------------
/** Base units (decimal string) -> GEN with up to `dp` decimals, exact (string arithmetic, no float). */
export function gen(units, dp = 6) {
  const v = B(units); const neg = v < 0n; const a = neg ? -v : v; const w = a / 10n ** 18n; const f = (a % 10n ** 18n).toString().padStart(18, '0').slice(0, dp).replace(/0+$/, '');
  return `${neg ? '-' : ''}${w.toString()}${f ? `.${f}` : ''}`;
}
export const isTxId = (s) => /^0x[0-9a-fA-F]{64}$/.test(String(s || '').trim());
export const curlOf = (url, req) => `curl -s ${url} -H 'content-type: application/json' -d '${JSON.stringify({ jsonrpc: '2.0', id: 1, method: req.method, params: req.params })}'`;
export const windowRequest = (from, to, deps) => ({ method: 'eth_getLogs', params: [{ ...windowFilter(deps), fromBlock: hex(from), toBlock: hex(to) }] });

// ------------------------------------------------------------------------------------------------
// Reads (the page calls these; the tests drive them with a fake RPC)
// ------------------------------------------------------------------------------------------------
/** Newest-first window scan with the Appeals Explorer's bounded segment scanner, with this page's filter. */
export const scanBack = (rpc, o) => apScanBack(rpc, { ...o, filter: o.filter || windowFilter(), floor: o.floor ?? SCAN_FLOOR });
/** Transactions whose context (creation, acceptance, finalisation) the trees need, with the first block each was seen. */
export function contextWanted(events, dep, done = new Set()) {
  const t = buildTrees(events, { dep }); const want = new Map();
  for (const n of t.nodes.values()) {
    if (done.has(n.tx)) continue;
    if (!(n.edges.length || n.ext.size || n.messageChild || n.parent)) continue;
    want.set(n.tx, Number.isFinite(n.firstB) ? n.firstB : 0);
  }
  return want;
}
/** A transaction's context is complete once it has been seen final. */
export function finalTxIds(events, dep) { const s = new Set(); for (const x of events) if (x.dep === dep && (x.e === 'TransactionFinalized' || x.e === 'TransactionUndetermined' || x.e === 'TransactionCancelled')) s.add(x.tx); return s; }

// ------------------------------------------------------------------------------------------------
// Cache
// ------------------------------------------------------------------------------------------------
export const CACHE_VERSION = 1;
export function packCache({ lo, hi, events, time, done, savedAt }) {
  return { v: CACHE_VERSION, chain: CHAIN_ID, commit: SOURCE_COMMIT, addrs: ADDRESSES(), lo, hi, savedAt, ev: events, ts: time.toJSON(), done: [...(done || [])] };
}
export function unpackCache(c) {
  if (!c || c.v !== CACHE_VERSION || c.chain !== CHAIN_ID || c.commit !== SOURCE_COMMIT || JSON.stringify(c.addrs) !== JSON.stringify(ADDRESSES())) return null;
  if (!Number.isInteger(c.lo) || !Number.isInteger(c.hi) || !Array.isArray(c.ev)) return null;
  return { lo: c.lo, hi: c.hi, savedAt: c.savedAt || 0, events: mergeEvents([], c.ev.filter((x) => x && KINDS[x.e] && DEPLOYMENTS[x.dep])), time: new TimeIndex(Array.isArray(c.ts) ? c.ts : []), done: new Set(c.done || []) };
}
export { isNotFound };
