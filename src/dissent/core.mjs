// Dissent Explorer: every disagree or timeout vote on Bradbury and Clarke (chain 4221) and on studionet, one row each,
// with what the dissent did to the outcome. No DOM access in this file, so it runs unchanged in the browser bundle and
// in the node tests.
//
// Nothing here is a new decoder for data another page already reads. It reuses, by import:
//   * src/appeals/core.mjs    decodeLog (every ConsensusMain event of either deployment, itself built on the consensus
//                              and validator decoders), mergeEvents, replayTx + analyseAppeal (rounds, closing results,
//                              appeal outcomes), scanBack (newest-first bounded window scan), contextBatches,
//                              packCache/unpackCache (interned event cache), createRpc (250 ms pacing), TimeIndex,
//                              VOTE_CLASS (1 and 2 agree, 3 timeout, 4 disagree) and RESULT_NAME.
//   * src/autopsy/core.mjs    analyzeStudio (a studionet transaction -> rounds with round labels, each seat's vote,
//                              configured model and Studio's nondet_disagree), STUDIO_RPC.
// What this file adds:
//   * The studionet listing read: sim_getTransactionsForAddress(address), which returns every transaction to or from an
//     address with its full consensus_history (the same receipt shape eth_getTransactionByHash returns). Studionet has
//     no event log, so there is no network-wide index over JSON-RPC: the page reads a list of contract addresses.
//   * The billed model of a seat: execution_stats.llm.tokens keys look like "node-<address>/<model>" (same reading as
//     clarke-validator-kit tools/ai-audit-trail src/record.mjs tokensOf).
//   * The effect of each dissenting vote on the outcome (rules next to chainEffect() and studioEffect()).
//   * Per-contract and per-validator dissent rates, filters, CSV.
import * as AP from '../appeals/core.mjs';
import { analyzeStudio, STUDIO_RPC } from '../autopsy/core.mjs';

export const { VOTE_CLASS, RESULT_NAME, createRpc, TimeIndex, hex, DEFAULT_RPC, DEPLOYMENTS, DEP_LIST, SCAN_FLOOR, contextBatches, mergeEvents, packCache, unpackCache, scanBack, decodeLog, replayTx, MAIN_ADDRESSES } = AP;
export { STUDIO_RPC };
export const VERSION = '1.0.0';
export const CHAIN_ID = 4221;
export const STUDIO_CHAIN_ID = 61999;

export const NETS = {
  bradbury: { key: 'bradbury', name: 'Bradbury', kind: 'chain' },
  clarke: { key: 'clarke', name: 'Clarke', kind: 'chain' },
  studionet: { key: 'studionet', name: 'Studionet', kind: 'studio' },
};

// ------------------------------------------------------------------------------------------------
// Chain 4221: what to read
// ------------------------------------------------------------------------------------------------
const T = AP.T;
/**
 * Window scan topics: every reveal (the dissent itself and the denominator of every rate), the events that open a round
 * (proposal, appeal), the leader changes, and the transaction lifecycle. Commits are left out: they carry no vote.
 */
export const WINDOW_TOPICS = [T.New, T.Proposed, T.Revealed, T.Appeal, T.Accepted, T.Finalized, T.Undetermined, T.Cancelled, T.LeaderRot, T.LeaderRepl, T.LeaderIdle, T.LeaderTimeout];
export const windowFilter = () => ({ address: MAIN_ADDRESSES, topics: [WINDOW_TOPICS] });
/** Context fetch of transactions with dissent: the full consensus history (contract, earlier rounds, later appeals). */
export const contextFilter = (dep, txIds) => AP.contextFilter(dep, txIds);
export const CONTEXT = AP.CONTEXT;
export const WINDOWS = { '24h': { label: '24 hours', sec: 86400 }, '3d': { label: '3 days', sec: 3 * 86400 }, '7d': { label: '7 days', sec: 7 * 86400 } };

const isDissent = (cls) => cls === 'disagree' || cls === 'timeout';
export const voteClass = (vt) => (vt == null ? null : VOTE_CLASS[vt] || 'other');

// ------------------------------------------------------------------------------------------------
// Effects
// ------------------------------------------------------------------------------------------------
/**
 * effect codes, and whether each counts as "changed the outcome":
 *   rejected     yes  the round closed without accepting the leader's result (the dissent was part of that): the
 *                     leader was rotated, or the transaction ended undetermined / timed out
 *   overturned   yes  the vote was on an appeal panel whose majority voted the same way, and the appeal overturned
 *                     the earlier result
 *   vindicated   yes  the vote was in the minority of an accepted round, and the appeal right after that round
 *                     overturned it
 *   minority     no   the round accepted the leader's result anyway (or the appeal panel kept it)
 *   upheld       no   an appeal panel whose majority voted the same way, where that agreed with the earlier result
 *   open         ?    the round has not closed in the data read
 */
export const EFFECTS = {
  rejected: { label: 'Leader result rejected', changed: true },
  overturned: { label: 'Appeal overturned the result', changed: true },
  vindicated: { label: 'Later appeal sided with it', changed: true },
  minority: { label: 'Outvoted', changed: false },
  upheld: { label: 'Appeal panel majority, nothing changed', changed: false },
  open: { label: 'Round still open', changed: null },
};
export const changedOf = (effect) => EFFECTS[effect]?.changed ?? null;
const RESULT_CLASS = { 1: 'agree', 2: 'disagree', 3: 'timeout' }; // same rule as src/validator/core.mjs

/**
 * Chain rule for vote class `cls` in round k of a replayed transaction (appeals/core replayTx).
 *  proposal or unknown round: result null -> open; result other than 1 (Majority agree) -> rejected; result 1 ->
 *    vindicated when the next round is an appeal that overturned it and the appeal result has the vote's class, else minority.
 *  appeal round: result null -> open; the panel majority has the vote's class -> overturned / upheld by the appeal
 *    outcome (analyseAppeal: kept / overturned / open); otherwise minority.
 * `next` says what followed a rejection: 'rotated' (a later proposal round), 'undetermined', 'cancelled', or 'not seen'.
 */
export function chainEffect(tx, k, cls) {
  const r = tx.rounds[k];
  if (!r || r.result == null) return { effect: 'open', next: null };
  if (r.k === 'appeal') {
    const a = tx.appeals.find((x) => x.b === r.b);
    if (RESULT_CLASS[r.result] !== cls) return { effect: 'minority', next: null };
    if (a?.outcome === 'overturned') return { effect: 'overturned', next: tx.rounds.slice(k + 1).some((x) => x.k === 'proposal') ? 'rotated' : null };
    if (a?.outcome === 'kept') return { effect: 'upheld', next: null };
    return { effect: 'open', next: null };
  }
  if (r.result !== 1) {
    const later = tx.rounds.slice(k + 1);
    const next = later.some((x) => x.k === 'proposal') ? 'rotated' : tx.undB != null ? 'undetermined' : tx.canB != null ? 'cancelled' : 'not seen';
    return { effect: 'rejected', next };
  }
  const nx = tx.rounds[k + 1];
  if (nx && nx.k === 'appeal') {
    const a = tx.appeals.find((x) => x.b === nx.b);
    if (a?.outcome === 'overturned' && RESULT_CLASS[nx.result] === cls) return { effect: 'vindicated', next: null };
  }
  return { effect: 'minority', next: null };
}

/**
 * Every vote revealed in [lo, hi] of one deployment -> { votes, txs }. A vote is
 *   { net, tx, contract, round, kind, b, ts, validator, vt, cls, result, effect, next, changed, rateOk, model, billed, nondet, role }
 * where only disagree/timeout votes carry effect/next/changed. rateOk: the transaction's NewTransaction is inside the
 * scanned range, so its contract is known from the same scan; per-contract rates use only those votes, so transactions
 * whose submission predates the scan are not under-counted in the denominator.
 * Rounds are counted exactly as replayTx opens them (TransactionReceiptProposed or AppealStarted; a reveal before any
 * of them opens an "unknown" round).
 */
export function chainVotes(events, { dep, lo, hi, time = () => null }) {
  const byTx = new Map();
  for (const ev of events) { if (ev.dep !== dep || !ev.tx || ev.e === 'Undecoded') continue; let l = byTx.get(ev.tx); if (!l) byTx.set(ev.tx, (l = [])); l.push(ev); }
  const votes = []; let txCount = 0;
  for (const list of byTx.values()) {
    const evs = list.sort((x, y) => x.b - y.b || x.i - y.i);
    if (!evs.some((e) => e.e === 'Revealed' && e.b >= lo && e.b <= hi)) continue;
    txCount++;
    const tx = replayTx(evs, time);
    let k = -1;
    for (const ev of evs) {
      if (ev.e === 'Proposed' || ev.e === 'Appeal') { k++; continue; }
      if (ev.e !== 'Revealed') continue;
      if (k < 0) k = 0; // replayTx opened an "unknown" round for this reveal
      if (ev.b < lo || ev.b > hi) continue;
      const vt = ev.d?.[0]; const cls = voteClass(vt); const r = tx.rounds[k];
      const v = { net: dep, tx: tx.id, contract: tx.contract, round: k, kind: r?.k || 'unknown', b: ev.b, i: ev.i, ts: time(ev.b), validator: ev.a, vt, cls, result: r?.result ?? null,
        rateOk: tx.newB != null && tx.newB >= lo, model: null, billed: null, nondet: null, role: 'validator' };
      if (isDissent(cls)) { const e = chainEffect(tx, k, cls); v.effect = e.effect; v.next = e.next; v.changed = changedOf(e.effect); v.status = tx.status; }
      votes.push(v);
    }
  }
  return { votes, txs: txCount };
}

/** Transactions with a dissenting reveal in range whose context is not complete yet: txId -> first block seen. */
export function dissentContextWanted(events, dep, { lo, hi }, done = new Set()) {
  const first = new Map(); const want = new Set();
  for (const ev of events) {
    if (ev.dep !== dep || !ev.tx) continue;
    if (!first.has(ev.tx) || ev.b < first.get(ev.tx)) first.set(ev.tx, ev.b);
    if (ev.e === 'Revealed' && ev.b >= lo && ev.b <= hi && isDissent(voteClass(ev.d?.[0]))) want.add(ev.tx);
  }
  const out = new Map(); for (const id of want) if (!done.has(id)) out.set(id, first.get(id));
  return out;
}
export const finalTxIds = AP.finalTxIds;

// ------------------------------------------------------------------------------------------------
// Studionet
// ------------------------------------------------------------------------------------------------
/**
 * Contract addresses read by default: every studionet contract that clarke-validator-kit's saved studionet evidence
 * touches (the Transaction Autopsy's curated cases, test/fixtures/autopsy-studionet.json "codes", and the ReleaseAttest
 * contract of tools/ai-audit-trail examples/decision-studionet-0x62ce271037.json). Anyone can add more on the page.
 */
export const STUDIO_SEEDS = [
  { address: '0xd130dfa78e120bfb639d7972bc88aa69f4560e80', label: 'ReleaseAttest (kit contracts/release-attest)', source: 'tools/ai-audit-trail example 0x62ce2710…' },
  { address: '0xc343b3c4c11042b69346657bd6c43eeba5366482', label: 'Autopsy example contract', source: 'research/equivalence-benchmark' },
  { address: '0xaeadbf5eee5acd0388a34f05a21f3414c99b32b8', label: 'Autopsy example contract', source: 'research/equivalence-benchmark' },
  { address: '0xba700ea3243a418ed34938f702342df3a80d6ad8', label: 'FeeLab (gas-simulator scenarios)', source: 'research/gas-simulator-scenarios' },
  { address: '0x6f7f9e6d84442d7bead40016e6a5b1ebc59dcd61', label: 'Autopsy example contract', source: 'research/equivalence-benchmark' },
  { address: '0x239d289a074c44f9cd04b76f31b0ed4d8170005b', label: 'glevm escrow', source: 'integrations/glevm live evidence' },
];
export const isAddress = (s) => /^0x[0-9a-fA-F]{40}$/.test(String(s || '').trim());
export const studioRequest = (address) => ({ method: 'sim_getTransactionsForAddress', params: [String(address).toLowerCase()] });
export async function fetchStudioAddress(rpc, address) {
  const r = studioRequest(address);
  const out = await rpc.call(r.method, r.params);
  if (!Array.isArray(out)) throw new Error('sim_getTransactionsForAddress: unexpected answer');
  return out;
}

/** Models that billed tokens for one receipt: execution_stats.llm.tokens keys "node-<address>/<model>". */
export function billedModels(receipt) {
  const t = receipt?.execution_stats?.llm?.tokens; if (!t || typeof t !== 'object') return [];
  return [...new Set(Object.keys(t).map((k) => (k.includes('/') ? k.slice(k.indexOf('/') + 1) : k)))];
}

const pick = (o, keys) => (o && typeof o === 'object' ? Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]])) : o);
const rcpt = (x) => x && ({ ...pick(x, ['mode', 'vote', 'processing_time', 'execution_result', 'nondet_disagree']),
  node_config: x.node_config && { ...pick(x.node_config, ['address', 'model', 'provider']), ...(x.node_config.primary_model ? { primary_model: pick(x.node_config.primary_model, ['model', 'provider']) } : {}) },
  ...(x.execution_stats?.llm?.tokens ? { execution_stats: { llm: { tokens: Object.fromEntries(Object.keys(x.execution_stats.llm.tokens).map((k) => [k, {}])) } } } : {}),
  genvm_result: x.genvm_result && typeof x.genvm_result === 'object' ? pick(x.genvm_result, ['error_code']) : null });
/**
 * A full studionet transaction -> only the fields this page reads (votes, models, round labels, times). The browser
 * trims each answer as soon as it arrives (answers run to about 115 KB a transaction) and the test fixture is trimmed
 * the same way; the tests check that trimming does not change any dissent row.
 */
export function trimStudioTx(t) {
  return {
    ...pick(t, ['hash', 'tx_id', 'from_address', 'to_address', 'type', 'status', 'created_timestamp', 'created_at', 'leader_only', 'appealed']),
    data: {},
    consensus_history: {
      ...pick(t.consensus_history, ['latestDecision']),
      consensus_results: (t.consensus_history?.consensus_results || []).map((r) => ({
        ...pick(r, ['consensus_round', 'status_changes']),
        monitoring: Object.fromEntries(Object.entries(r.monitoring || {}).filter(([k, v]) => !k.includes('.') && typeof v === 'number')),
        leader_result: r.leader_result ? r.leader_result.map(rcpt) : r.leader_result,
        validator_results: (r.validator_results || []).map(rcpt),
      })),
    },
  };
}

const NOT_ACCEPTED = /^(Leader Rotation|Undetermined|Validators Timeout|Leader Timeout|Leader Rotation Appeal|Leader Appeal Failed|Leader Timeout Appeal Failed|Validators Timeout Appeal Failed)$/;
const KEPT_LEADER = /^(Accepted|Leader Appeal Successful|Leader Timeout Appeal Successful|Validator Timeout Appeal Successful)$/;
/**
 * Studionet rule, from genlayer-studio ConsensusRound labels (the labels say how a round ended; meanings as in
 * src/autopsy/core.mjs ROUND_OUTCOME):
 *   Validator Appeal Successful: a disagree vote -> overturned (the panel majority disagreed); else minority.
 *   Validator Appeal Failed: minority.
 *   A label where the leader's result was not accepted (Leader Rotation, Undetermined, Validators Timeout, Leader
 *   Rotation Appeal, Leader Appeal Failed, the failed timeout appeals) -> rejected.
 *   Accepted and the successful leader/timeout appeals -> vindicated when the next round is a Validator Appeal
 *   Successful and the vote is disagree, else minority.
 *   No label -> open.
 */
export function studioEffect(rounds, k, cls) {
  const r = rounds[k]; const lab = r?.label || null;
  if (!lab) return { effect: 'open', next: null };
  if (lab === 'Validator Appeal Successful') return cls === 'disagree' ? { effect: 'overturned', next: rounds[k + 1] ? 'rotated' : null } : { effect: 'minority', next: null };
  if (lab === 'Validator Appeal Failed') return { effect: 'minority', next: null };
  if (NOT_ACCEPTED.test(lab)) {
    const next = /Rotation/.test(lab) ? 'rotated' : /Undetermined|Failed/.test(lab) && !rounds[k + 1] ? 'undetermined' : rounds[k + 1] ? 'next round' : /Timeout/.test(lab) ? 'timed out' : 'not seen';
    return { effect: 'rejected', next };
  }
  if (KEPT_LEADER.test(lab)) {
    if (rounds[k + 1]?.label === 'Validator Appeal Successful' && cls === 'disagree') return { effect: 'vindicated', next: null };
    return { effect: 'minority', next: null };
  }
  return { effect: 'open', next: null };
}

const lc = (s) => (s ? String(s).toLowerCase() : null);
const sec = (x) => { if (x == null) return null; const n = Number(x); if (!Number.isFinite(n)) return null; return n > 1e12 ? n / 1000 : n; };
/**
 * One studionet transaction (full or trimmed) -> its votes. Idle seats (Studio cancels them once the majority is fixed,
 * research/studio-validators) are not votes and are left out of every count. The leader's own validator-mode receipt is
 * kept with role 'leader-check'. Time of a vote: the round's REVEALING timestamp, else its decision, else its start,
 * else the transaction's creation.
 */
export function studioVotes(t) {
  const m = analyzeStudio(t);
  const raw = t?.consensus_history?.consensus_results || [];
  const created = sec(t?.created_timestamp) ?? (t?.created_at ? Date.parse(t.created_at) / 1000 : null);
  const votes = [];
  m.rounds.forEach((r, k) => {
    const rr = raw[k] || {};
    const lv = (rr.leader_result || []).find((x) => x?.mode === 'validator'); // same order as analyzeStudio: leader's own check first
    const recs = [...(lv ? [lv] : []), ...(rr.validator_results || [])];
    const ts = sec(r.times.revealing) ?? sec(r.times.decided) ?? sec(r.times.start) ?? created;
    r.votes.forEach((x, j) => {
      if (x.vote == null || x.vote === 'idle') return;
      const cls = x.vote === 'agree' || x.vote === 'disagree' || x.vote === 'timeout' ? x.vote : 'other';
      const billed = billedModels(recs[j]);
      const v = { net: 'studionet', tx: lc(m.id), contract: lc(m.contract), round: k, kind: r.appeal ? 'appeal' : 'proposal', label: r.label, b: null, ts, validator: lc(x.addr), vt: x.vote, cls, result: r.label,
        rateOk: true, model: x.model || null, billed: billed.length ? billed : null, nondet: x.nondetDisagree ?? null, role: x.self ? 'leader-check' : 'validator' };
      if (isDissent(cls)) { const e = studioEffect(m.rounds, k, cls); v.effect = e.effect; v.next = e.next; v.changed = changedOf(e.effect); v.status = m.status; }
      votes.push(v);
    });
  });
  return votes;
}

// ------------------------------------------------------------------------------------------------
// Aggregate and filter
// ------------------------------------------------------------------------------------------------
const ratio = (n, d) => (d > 0 ? n / d : null);
/**
 * filters: { q (text in tx / contract / validator / model), contract, validator, model, from, to (unix s), type
 * ('disagree'|'timeout'), effect ('changed'|'unchanged'|'open'|an effect code) }.
 * Filters other than type/effect narrow the denominators too, so every rate stays "dissent ÷ votes in the same slice".
 */
export function aggregate(votes, f = {}) {
  const q = String(f.q || '').trim().toLowerCase();
  const inSlice = (v) => (!f.contract || v.contract === f.contract) && (!f.validator || v.validator === f.validator) && (!f.model || v.model === f.model || (v.billed || []).includes(f.model))
    && (f.from == null || (v.ts != null && v.ts >= f.from)) && (f.to == null || (v.ts != null && v.ts < f.to))
    && (!q || v.tx?.includes(q) || (v.contract || '').includes(q) || (v.validator || '').includes(q) || String(v.model || '').toLowerCase().includes(q) || (v.billed || []).some((x) => x.toLowerCase().includes(q)));
  const slice = votes.filter(inSlice);
  const dissent = slice.filter((v) => isDissent(v.cls));
  const want = (v) => (!f.type || v.cls === f.type) && (!f.effect || (f.effect === 'changed' ? v.changed === true : f.effect === 'unchanged' ? v.changed === false : f.effect === 'open' ? v.changed == null : v.effect === f.effect));
  const rows = dissent.filter(want).sort((x, y) => (y.ts ?? 0) - (x.ts ?? 0) || (y.b ?? 0) - (x.b ?? 0) || (x.tx < y.tx ? -1 : 1) || x.round - y.round);
  const n = (p) => dissent.filter(p).length;
  const byEffect = Object.fromEntries(Object.keys(EFFECTS).map((k) => [k, n((v) => v.effect === k)]));
  const contracts = new Map(); const vals = new Map(); const models = new Map(); const nondet = new Map();
  for (const v of slice) {
    const ck = v.contract || '(unknown)';
    let c = contracts.get(ck); if (!c) contracts.set(ck, (c = { contract: v.contract, votes: 0, rateVotes: 0, dissent: 0, rateDissent: 0, disagree: 0, timeout: 0, changed: 0, txs: new Set(), dissentTxs: new Set() }));
    c.votes++; c.txs.add(v.tx); if (v.rateOk) c.rateVotes++;
    let r = vals.get(v.validator); if (!r) vals.set(v.validator, (r = { validator: v.validator, votes: 0, dissent: 0, disagree: 0, timeout: 0, changed: 0, unchanged: 0, open: 0, models: new Set() }));
    r.votes++; if (v.model) r.models.add(v.model);
    if (v.model) { let mm = models.get(v.model); if (!mm) models.set(v.model, (mm = { model: v.model, votes: 0, dissent: 0 })); mm.votes++; if (isDissent(v.cls)) mm.dissent++; }
    if (!isDissent(v.cls)) continue;
    c.dissent++; c[v.cls]++; c.dissentTxs.add(v.tx); if (v.rateOk) c.rateDissent++; if (v.changed) c.changed++;
    r.dissent++; r[v.cls]++; if (v.changed === true) r.changed++; else if (v.changed === false) r.unchanged++; else r.open++;
    if (v.net === 'studionet' && v.cls === 'disagree') { const key = v.nondet == null ? 'none' : String(v.nondet); nondet.set(key, (nondet.get(key) || 0) + 1); }
  }
  const topContracts = [...contracts.values()].filter((c) => c.dissent > 0).map((c) => ({ contract: c.contract, votes: c.votes, dissent: c.dissent, disagree: c.disagree, timeout: c.timeout, changed: c.changed, txs: c.txs.size, dissentTxs: c.dissentTxs.size, rate: c.contract ? ratio(c.rateDissent, c.rateVotes) : null, rateVotes: c.rateVotes }))
    .sort((x, y) => y.dissent - x.dissent || String(x.contract).localeCompare(String(y.contract)));
  const validators = [...vals.values()].map((r) => ({ ...r, models: [...r.models].sort(), rate: ratio(r.dissent, r.votes) }))
    .sort((x, y) => y.dissent - x.dissent || (y.rate ?? 0) - (x.rate ?? 0) || (x.validator < y.validator ? -1 : 1));
  const disagreeN = n((v) => v.cls === 'disagree');
  const studioDisagree = dissent.filter((v) => v.net === 'studionet' && v.cls === 'disagree');
  return {
    rows,
    totals: { votes: slice.length, dissent: dissent.length, disagree: disagreeN, timeout: n((v) => v.cls === 'timeout'), changed: n((v) => v.changed === true), unchanged: n((v) => v.changed === false), open: n((v) => v.changed == null),
      txs: new Set(slice.map((v) => v.tx)).size, dissentTxs: new Set(dissent.map((v) => v.tx)).size, contracts: topContracts.length, validators: validators.filter((r) => r.dissent > 0).length, allValidators: validators.length, leaderChecks: n((v) => v.role === 'leader-check') },
    rates: { dissent: ratio(dissent.length, slice.length), changed: ratio(n((v) => v.changed === true), n((v) => v.changed != null)) },
    byEffect, topContracts, validators,
    models: [...models.values()].map((m) => ({ ...m, rate: ratio(m.dissent, m.votes) })).sort((x, y) => y.dissent - x.dissent || y.votes - x.votes || (x.model < y.model ? -1 : 1)),
    nondet: { disagree: studioDisagree.length, carried: studioDisagree.filter((v) => v.nondet != null).length, byBlock: Object.fromEntries([...nondet.entries()].sort()) },
  };
}

/** Rows for the CSV download (one per dissenting vote). */
export function csvRows(rows) {
  return [['network', 'time_utc', 'block', 'tx', 'contract', 'round', 'round_kind', 'round_result', 'validator', 'role', 'vote', 'vote_code', 'effect', 'changed_outcome', 'next_step', 'configured_model', 'billed_models', 'nondet_disagree'],
    ...rows.map((v) => [v.net, v.ts != null ? new Date(v.ts * 1000).toISOString() : '', v.b ?? '', v.tx, v.contract || '', v.round + 1, v.kind, typeof v.result === 'number' ? RESULT_NAME[v.result] || v.result : v.result ?? '', v.validator, v.role, v.cls, v.vt,
      v.effect, v.changed == null ? 'open' : v.changed ? 'yes' : 'no', v.next || '', v.model || '', (v.billed || []).join(' '), v.nondet ?? ''])];
}

/** The JSON-RPC request behind a chain window scan of [from, to], for the page's "source" links. */
export const chainRequest = (from, to) => ({ method: 'eth_getLogs', params: [{ ...windowFilter(), fromBlock: hex(from), toBlock: hex(to) }] });
export const curlOf = (url, req) => `curl -s ${url} -H 'content-type: application/json' -d '${JSON.stringify({ jsonrpc: '2.0', id: 1, method: req.method, params: req.params })}'`;
