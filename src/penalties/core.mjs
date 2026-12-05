// Penalty and Tribunal Explorer: lifecycles, rule checks and per-validator summaries (Bradbury and Clarke, chain 4221).
// No DOM access in this file, so it runs unchanged in the browser bundle and in the node tests, and other pages and
// tools can import it (DelegatorCover reuses decode.mjs and the pending-slash logic here).
//
// Where everything comes from (details: docs/PENALTY_EXPLORER.md, whose "Pre-registration" section was committed
// before this file was written):
//   * Event fragments and addresses: ./abi.mjs (genlayer-networks f1f0c92), decoded by ./decode.mjs.
//   * Lifecycle rules: genlayer-docs a171ba9, slashing.mdx and deterministic-violations-and-tribunals.mdx; every rule
//     below carries its docs line (RULES).
//   * Strikes counted in the epoch they are recorded in: clarke-validator-kit research/three-strikes. Slashes filed
//     under the strike event's epoch field and applied inside validatorPrime: research/slash-enforcement.
//   * RPC pacing and the bounded scanners are the shared ones (src/consensus/core.mjs createRpc and TimeIndex,
//     src/chooser/core.mjs scanRange, src/appeals/core.mjs scanBack).
import * as D from './decode.mjs';
import { createRpc, TimeIndex, hex, DEFAULT_RPC } from '../consensus/core.mjs';
import { scanRange, SCAN_FLOOR } from '../chooser/core.mjs';
import { scanBack } from '../appeals/core.mjs';

export * from './decode.mjs';
export { createRpc, TimeIndex, hex, DEFAULT_RPC, scanRange, scanBack, SCAN_FLOOR };
export const VERSION = '1.0.0';
export const CHAIN_ID = 4221;
export const NETS = { clarke: { key: 'clarke', name: 'Clarke' }, bradbury: { key: 'bradbury', name: 'Bradbury' } };
export const WINDOWS = { '24h': { label: '24 hours', sec: 86400 }, '3d': { label: '3 days', sec: 3 * 86400 }, '7d': { label: '7 days', sec: 7 * 86400 } };

// Documented defaults, used only when the chain gives nothing better (each with its docs line).
export const DOCS = {
  delayEpochs: 2, // slashing.mdx:40
  strikesToBan: 3, // slashing.mdx:21
  delegatedShare: 0.2, // slashing.mdx:36 (80% self-stake, 20% delegated stake)
  idlenessPct: 1, // slashing.mdx:31
};
/** TribunalAppealFinalized.result: the node API's result enum (api-references/genlayer-node/gen/gen_getTransactionData.mdx:23). */
export const VERDICT = { 0: 'Idle', 1: 'MajorityAgree', 2: 'MajorityDisagree', 3: 'MajorityTimeout', 4: 'DeterministicViolation', 5: 'NoMajority' };
export const TRIBUNAL_VERDICTS = ['MajorityAgree', 'MajorityDisagree', 'NoMajority']; // tribunals.mdx:40-42
export const verdictName = (r) => VERDICT[r] || `result ${r}`;

export const RULES = {
  B1: { title: 'Ban before the third strike', docs: 'slashing.mdx:21', text: 'a ban comes after three strikes in an epoch' },
  B2: { title: 'Three strikes, no ban', docs: 'slashing.mdx:14,21', text: 'three strikes in an epoch lead to a ban' },
  S1: { title: 'Slash enforced before its delay', docs: 'slashing.mdx:40; deterministic-violations-and-tribunals.mdx:58', text: 'a recorded slash waits the epoch delay before it can be enforced' },
  S2: { title: 'Slash applied outside validatorPrime', docs: 'slashing.mdx:40', text: 'the deduction is applied when someone calls validatorPrime()' },
  T1: { title: 'Tribunal opened without a restriction', docs: 'deterministic-violations-and-tribunals.mdx:48; slashing.mdx:23', text: 'opening a tribunal immediately restricts the accused leader' },
  T2: { title: 'Accused leader voted', docs: 'deterministic-violations-and-tribunals.mdx:27', text: 'the accused leader cannot vote' },
  T3: { title: 'Vote out of order', docs: 'deterministic-violations-and-tribunals.mdx:27,36', text: 'one commit, then one reveal, per voter' },
  T4: { title: 'Vote outside the voting window', docs: 'deterministic-violations-and-tribunals.mdx:36,44,54', text: 'votes follow initialization and stop at the verdict' },
  T5: { title: 'Settlement before verdict', docs: 'deterministic-violations-and-tribunals.mdx:54', text: 'settlement finishes the work after the verdict' },
  T6: { title: 'Conviction without MajorityDisagree', docs: 'deterministic-violations-and-tribunals.mdx:50-52,67', text: 'only a MajorityDisagree verdict convicts' },
};

/** Event roles, for labels and grouping on the page. */
export const KINDS = {
  SlashedFromIdleness: { role: 'strike', label: 'Strike (idleness slash recorded)' },
  ValidatorReceivedStrike: { role: 'strike', label: 'Strike counter' },
  ValidatorsSlashed: { role: 'strike', label: 'Validators marked slashed for a transaction' },
  ValidatorBannedIdleness: { role: 'ban', label: 'Banned for idleness' },
  ValidatorBanRemoved: { role: 'ban', label: 'Ban removed' },
  AllValidatorBansRemoved: { role: 'ban', label: 'All bans removed' },
  TemporaryValidatorBansRemovalProgress: { role: 'ban', label: 'Temporary ban removal progress' },
  BulkUnbanStarted: { role: 'ban', label: 'Bulk unban started' },
  BulkUnbanProgress: { role: 'ban', label: 'Bulk unban progress' },
  BulkUnbanCanceled: { role: 'ban', label: 'Bulk unban cancelled' },
  SlashEnacted: { role: 'slash', label: 'Slash enacted' },
  ValidatorSlash: { role: 'slash', label: 'Slash applied to stake' },
  ValidatorSlashProgress: { role: 'slash', label: 'Slash work progress' },
  ValidatorSlashRewardReserved: { role: 'slash', label: 'Slash keeper reward reserved' },
  ValidatorSlashRewardClaimed: { role: 'slash', label: 'Slash keeper reward claimed' },
  ValidatorSlashRewardSwept: { role: 'slash', label: 'Slash keeper reward swept' },
  ValidatorSlashWorkCredited: { role: 'slash', label: 'Slash keeper work credited' },
  ValidatorQuarantined: { role: 'quarantine', label: 'Quarantined' },
  ValidatorQuarantineRemoved: { role: 'quarantine', label: 'Quarantine removed' },
  QuarantinesCleanedUp: { role: 'quarantine', label: 'Quarantines cleaned up' },
  JudiciallySuspended: { role: 'judicial', label: 'Judicially suspended' },
  JudicialCapacityReserved: { role: 'judicial', label: 'Judicial capacity reserved' },
  JudicialCapacityReleased: { role: 'judicial', label: 'Judicial capacity released' },
  JudicialConvictionQueued: { role: 'judicial', label: 'Conviction queued' },
  JudicialConvictionMaterialized: { role: 'judicial', label: 'Conviction materialised' },
  JudicialSuspensionSettled: { role: 'judicial', label: 'Judicial suspension settled' },
  ConvictedTribunalCausesCleared: { role: 'judicial', label: 'Convicted causes cleared (pardon)' },
  TribunalAppealTriggered: { role: 'tribunal', label: 'Tribunal triggered' },
  TribunalAppealStarted: { role: 'tribunal', label: 'Tribunal started' },
  TribunalInitializationProgress: { role: 'tribunal', label: 'Electorate materialised (page)' },
  TribunalAppealReady: { role: 'tribunal', label: 'Electorate frozen, ready' },
  TribunalAppealCommitting: { role: 'tribunal', label: 'Committing' },
  TribunalAppealVoteCommitted: { role: 'tribunal', label: 'Vote committed' },
  TribunalAppealCommittingFinalized: { role: 'tribunal', label: 'Commit window closed' },
  TribunalAppealRevealing: { role: 'tribunal', label: 'Revealing' },
  TribunalAppealVoteRevealed: { role: 'tribunal', label: 'Vote revealed' },
  TribunalAppealFinalized: { role: 'tribunal', label: 'Verdict' },
  TribunalSettlementQueued: { role: 'tribunal', label: 'Settlement queued' },
  TribunalSettlementCompleted: { role: 'tribunal', label: 'Settlement completed' },
  EpochSlashPolicyCaptured: { role: 'policy', label: 'Epoch slash policy captured' },
  TribunalSlashPolicyCaptured: { role: 'policy', label: 'Tribunal slash policy captured' },
  SlashGovernanceDelaySet: { role: 'policy', label: 'Slash governance delay set' },
  SlashPercentagesSet: { role: 'policy', label: 'Slash percentages set' },
  BanPeriodSet: { role: 'policy', label: 'Ban period set' },
  ValidatorPrime: { role: 'context', label: 'Validator primed' },
  EpochAdvance: { role: 'context', label: 'Epoch advanced' },
};

// View functions read at the head (Slash and Staking ABIs at f1f0c92). The page encodes them with viem.
export const VIEW_ABI = [
  { type: 'function', name: 'epoch', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'delayInEpochs', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'getSlashesPending', stateMutability: 'view', inputs: [{ name: 'validator', type: 'address' }], outputs: [{ type: 'uint256[]' }, { type: 'uint256[]' }] },
  { type: 'function', name: 'lastEnactedEpoch', stateMutability: 'view', inputs: [{ name: 'validator', type: 'address' }], outputs: [{ type: 'uint256' }] },
];

const B = (s) => { try { return BigInt(s ?? 0); } catch { return 0n; } };
const N = (s) => { const x = Number(s); return Number.isFinite(x) ? x : null; };
export const gen = (wei, d = 4) => { const w = B(wei); const neg = w < 0n; const a = neg ? -w : w; const i = a / 10n ** 18n; const f = (a % 10n ** 18n).toString().padStart(18, '0').slice(0, d).replace(/0+$/, ''); return `${neg ? '-' : ''}${i.toLocaleString('en-US')}${f ? '.' + f : ''}`; };
export const isAddress = (s) => /^0x[0-9a-fA-F]{40}$/.test(String(s || '').trim());
export const isTxId = (s) => /^0x[0-9a-fA-F]{64}$/.test(String(s || '').trim());
const ref = (x) => ({ b: x.b, i: x.i, h: x.h, e: x.ev || (typeof x.e === 'string' ? x.e : null), at: x.at });

// ------------------------------------------------------------------------------------------------
// Epochs
// ------------------------------------------------------------------------------------------------
/**
 * Epoch of each block on one deployment. EpochAdvance(epoch) events in the scanned blocks give exact boundaries;
 * before the first one the epoch is that epoch minus one; with none, the epoch read at the head (`headEpoch`).
 * `startedInWindow(e)`: an EpochAdvance for e is in the scanned blocks (so all of e's events were scanned).
 */
export function epochIndex(events, { dep, headEpoch = null } = {}) {
  const adv = events.filter((x) => x.dep === dep && x.e === 'EpochAdvance').map((x) => ({ epoch: N(x.args.epoch), b: x.b, i: x.i })).sort((x, y) => x.b - y.b || x.i - y.i);
  const epochAt = (b, i = Infinity) => {
    let e = null; for (const a of adv) { if (a.b < b || (a.b === b && a.i <= i)) e = a.epoch; else break; }
    if (e != null) return e;
    if (adv.length) return adv[0].epoch - 1;
    return headEpoch == null ? null : Number(headEpoch);
  };
  const started = new Map(adv.map((a) => [a.epoch, a.b]));
  const current = adv.length ? adv[adv.length - 1].epoch : headEpoch == null ? null : Number(headEpoch);
  const mismatch = headEpoch != null && adv.length && Number(headEpoch) !== current ? { headEpoch: Number(headEpoch), lastAdvance: current } : null;
  return { adv, epochAt, startedInWindow: (e) => started.has(e), startBlock: (e) => started.get(e) ?? null, current: headEpoch != null ? Number(headEpoch) : current, mismatch };
}

// ------------------------------------------------------------------------------------------------
// The whole picture for one deployment
// ------------------------------------------------------------------------------------------------
/**
 * events: decoded events (any deployments); dep: 'clarke' | 'bradbury'; headEpoch: epoch() at the head (or null);
 * viewDelay: delayInEpochs() at the head (or null); lo: first scanned block; time(b): seconds or null.
 */
export function analyse(events, { dep, headEpoch = null, viewDelay = null, lo = null, time = () => null } = {}) {
  const evs = events.filter((x) => x.dep === dep).sort(D.byChain);
  const E = epochIndex(evs, { dep, headEpoch });
  const ep = (x) => E.epochAt(x.b, x.i);
  const ts = (x) => x.ts ?? time(x.b);
  const flags = [];
  const flag = (rule, detail, refs, extra = {}) => flags.push({ rule, ...RULES[rule], detail, refs: refs.map(ref), dep, ...extra });
  const byTx = new Map(); for (const x of evs) { if (!byTx.has(x.h)) byTx.set(x.h, []); byTx.get(x.h).push(x); }
  const sameTx = (x) => byTx.get(x.h) || [];

  // ---- policy
  const policyDelay = new Map(); let percentages = null; let governanceDelay = null; let banPeriod = null; const tribunalPolicy = new Map();
  for (const x of evs) {
    if (x.e === 'EpochSlashPolicyCaptured') policyDelay.set(N(x.args.epoch), { delay: N(x.args.delayInEpochs), maxPerEpoch: x.args.maxPerEpoch, b: x.b });
    if (x.e === 'SlashPercentagesSet') percentages = { ...x.args.arg0, b: x.b };
    if (x.e === 'SlashGovernanceDelaySet') governanceDelay = { delay: x.args.delay, b: x.b };
    if (x.e === 'BanPeriodSet') banPeriod = { banPeriod: x.args.banPeriod, b: x.b };
    if (x.e === 'TribunalSlashPolicyCaptured') tribunalPolicy.set(`${x.args.txId}|${x.args.index}`, { validatorRate: x.args.validatorRate, leaderRate: x.args.leaderRate, b: x.b });
  }
  const delayFor = (e) => {
    const p = policyDelay.get(e); if (p && p.delay != null) return { delay: p.delay, source: `EpochSlashPolicyCaptured for epoch ${e}` };
    if (viewDelay != null) return { delay: Number(viewDelay), source: 'delayInEpochs() at the head' };
    return { delay: DOCS.delayEpochs, source: 'docs default (slashing.mdx:40)' };
  };

  // ---- strikes and bans
  const strikes = evs.filter((x) => x.e === 'SlashedFromIdleness').map((x) => ({ ev: x.e, v: x.args.validator, tx: x.args.txId, epochField: N(x.args.epoch), pct: x.args.percentage, status: N(x.args.txStatus), epoch: ep(x), b: x.b, i: x.i, h: x.h, ts: ts(x) }));
  const counters = evs.filter((x) => x.e === 'ValidatorReceivedStrike').map((x) => ({ ev: x.e, v: x.args.validator, tx: x.args.txId, strikes: N(x.args.strikes), epoch: ep(x), b: x.b, i: x.i, h: x.h }));
  const bans = evs.filter((x) => x.e === 'ValidatorBannedIdleness').map((x) => ({ ev: x.e, v: x.args.validator, tx: x.args.txId, bannedAt: x.args.bannedAt, bannedUntil: x.args.bannedUntil, epoch: ep(x), b: x.b, i: x.i, h: x.h, ts: ts(x) }));
  const banLifts = evs.filter((x) => x.e === 'ValidatorBanRemoved' || x.e === 'AllValidatorBansRemoved').map((x) => ({ ev: x.e, v: x.args.validator || null, all: x.e === 'AllValidatorBansRemoved', epoch: ep(x), b: x.b, h: x.h, ts: ts(x) }));
  const strikeEpochs = new Map(); // `${v}|${epoch}` -> strikes in chain order
  for (const s of strikes) { const k = `${s.v}|${s.epoch}`; if (!strikeEpochs.has(k)) strikeEpochs.set(k, []); strikeEpochs.get(k).push(s); }
  for (const bn of bans) { // B1
    if (bn.epoch == null || !E.startedInWindow(bn.epoch)) { bn.judged = false; continue; }
    const n = (strikeEpochs.get(`${bn.v}|${bn.epoch}`) || []).filter((s) => s.b < bn.b || (s.b === bn.b && s.i < bn.i) || (s.b === bn.b && s.h === bn.h)).length;
    bn.strikesBefore = n; bn.judged = true;
    if (n < DOCS.strikesToBan) flag('B1', `${bn.v} banned in epoch ${bn.epoch} after ${n} strike${n === 1 ? '' : 's'} in that epoch`, [bn], { v: bn.v });
  }
  const strikeRows = [];
  for (const [k, list] of strikeEpochs) { // B2
    const [v, eStr] = k.split('|'); const e = eStr === 'null' ? null : Number(eStr);
    const banned = bans.filter((x) => x.v === v && x.epoch === e);
    const row = { v, epoch: e, strikes: list.length, bans: banned.length, firstB: list[0].b, judged: e != null && E.startedInWindow(e) };
    if (row.judged && list.length >= DOCS.strikesToBan) {
      const third = list[DOCS.strikesToBan - 1];
      if (!banned.some((x) => x.b >= third.b)) flag('B2', `${v} reached ${list.length} strikes in epoch ${e} with no ban in that epoch`, [third], { v });
    }
    strikeRows.push(row);
  }
  strikeRows.sort((x, y) => y.firstB - x.firstB);

  // ---- slashes: recorded (by validator and epoch field), enforced, pending
  const records = new Map(); // `${v}|${e}`
  const rec = (v, e) => { const k = `${v}|${e}`; let r = records.get(k); if (!r) { r = { v, e, kind: 'idleness', strikes: [], pctBps: 0n, firstB: Infinity, enacted: null, applied: null, recordedInWindow: false }; records.set(k, r); } return r; };
  for (const s of strikes) { const r = rec(s.v, s.epochField); r.strikes.push(s); r.pctBps += B(s.pct); r.firstB = Math.min(r.firstB, s.b); r.recordedInWindow = true; }
  const enacted = evs.filter((x) => x.e === 'SlashEnacted').map((x) => ({ ev: x.e, v: x.args.validator, e: N(x.args.epoch), epoch: ep(x), b: x.b, i: x.i, h: x.h, ts: ts(x) }));
  const applied = evs.filter((x) => x.e === 'ValidatorSlash').map((x) => {
    const vS = B(x.args.validatorSlashing); const dS = B(x.args.delegatorSlashing); const tot = vS + dS;
    return { ev: x.e, v: x.args.validator, e: N(x.args.epoch), self: vS.toString(), delegated: dS.toString(), total: tot.toString(), delegatedShare: tot > 0n ? Number((dS * 1000000n) / tot) / 1e6 : null, epoch: ep(x), b: x.b, i: x.i, h: x.h, ts: ts(x) };
  });
  for (const x of enacted) { const r = rec(x.v, x.e); r.enacted ??= x; r.firstB = Math.min(r.firstB, x.b); }
  for (const x of applied) { const r = rec(x.v, x.e); r.applied ??= x; r.firstB = Math.min(r.firstB, x.b); }
  const enforcements = [...enacted.map((x) => ({ ...x, kind: 'SlashEnacted' })), ...applied.map((x) => ({ ...x, kind: 'ValidatorSlash' }))];
  for (const x of enforcements) { // S1
    const d = delayFor(x.e); x.delay = d.delay; x.delaySource = d.source; x.due = x.e == null ? null : x.e + d.delay;
    if (x.epoch == null || x.e == null) { x.judged = false; continue; }
    x.judged = true;
    if (x.epoch < x.due) flag('S1', `${x.kind} for ${x.v}, epoch ${x.e}, landed in epoch ${x.epoch}; due no earlier than epoch ${x.due} (delay ${d.delay}, ${d.source})`, [x], { v: x.v });
  }
  for (const x of applied) { // S2
    const primed = sameTx(x).some((y) => y.e === 'ValidatorPrime' && y.args.validator === x.v);
    x.inPrime = primed;
    if (!primed) flag('S2', `ValidatorSlash for ${x.v}, epoch ${x.e}, is not in an EVM transaction with a ValidatorPrime for that validator`, [x], { v: x.v });
  }
  const now = E.current;
  const slashes = [...records.values()].map((r) => {
    const d = delayFor(r.e); const due = r.e == null ? null : r.e + d.delay;
    let state;
    if (r.enacted || r.applied) state = 'enforced';
    else if (now == null || due == null) state = 'recorded';
    else if (now < due) state = 'in delay';
    else state = 'due, not primed yet';
    const primes = evs.filter((x) => x.e === 'ValidatorPrime' && x.args.validator === r.v && due != null && ep(x) != null && ep(x) >= due);
    return { ...r, pctBps: r.pctBps.toString(), delay: d.delay, delaySource: d.source, due, epochsLeft: state === 'in delay' ? due - now : 0, state,
      primedSinceDue: primes.length, recordedBeforeWindow: !r.recordedInWindow,
      self: r.applied?.self ?? null, delegated: r.applied?.delegated ?? null, delegatedShare: r.applied?.delegatedShare ?? null };
  }).sort((x, y) => y.firstB - x.firstB);

  // ---- tribunals: one case per (txId, tribunalIndex); never joined across keys
  const cases = new Map();
  const kase = (tx, idx) => { const k = `${tx}|${idx}`; let c = cases.get(k); if (!c) { c = { key: k, dep, tx, index: idx, leader: null, started: null, triggered: null, init: [], ready: null, committing: [], commits: [], commitClosed: null, revealing: [], reveals: [], verdict: null, settleQueued: null, settled: null, restriction: [], release: [], convictions: [], firstB: Infinity, lastB: -1 }; cases.set(k, c); } return c; };
  const seenVote = new Set();
  for (const x of evs) {
    const a = x.args; if (KINDS[x.e]?.role !== 'tribunal') continue;
    const idx = a.tribunalIndex; if (a.txId == null || idx == null) continue;
    const c = kase(a.txId, idx); c.firstB = Math.min(c.firstB, x.b); c.lastB = Math.max(c.lastB, x.b);
    const r = { ...ref(x), ts: ts(x) };
    switch (x.e) {
      case 'TribunalAppealStarted': c.started ??= r; c.leader ??= a.leader; break;
      case 'TribunalAppealTriggered': c.triggered ??= r; c.leader ??= a.slashedLeader; break;
      case 'TribunalInitializationProgress': c.init.push({ ...r, electorateCursor: a.electorateCursor, electorateCount: a.electorateCount, originalCursor: a.originalCursor, originalCount: a.originalCount }); break;
      case 'TribunalAppealReady': c.ready ??= { ...r, quorum: a.quorumSnapshot }; break;
      case 'TribunalAppealCommitting': c.committing.push({ ...r, v: a.validator }); break;
      case 'TribunalAppealRevealing': c.revealing.push({ ...r, v: a.validator }); break;
      case 'TribunalAppealCommittingFinalized': c.commitClosed ??= r; break;
      case 'TribunalAppealVoteCommitted': case 'TribunalAppealVoteRevealed': {
        const k = `${x.e}|${x.h}|${a.validator}|${c.key}`; if (seenVote.has(k)) break; seenVote.add(k); // emitted by both TribunalAppeal and ConsensusMain: counted once
        (x.e === 'TribunalAppealVoteCommitted' ? c.commits : c.reveals).push({ ...r, v: a.validator, voteType: a.voteType ?? null }); break;
      }
      case 'TribunalAppealFinalized': c.verdict ??= { ...r, result: N(a.result), name: verdictName(N(a.result)), timestamp: a.timestamp }; break;
      case 'TribunalSettlementQueued': c.settleQueued ??= { ...r, queueIndex: a.queueIndex }; break;
      case 'TribunalSettlementCompleted': c.settled ??= r; break;
      default: break;
    }
  }
  const judicial = evs.filter((x) => KINDS[x.e]?.role === 'judicial').map((x) => ({ e: x.e, v: x.args.validator || x.args.leader, tx: x.args.txId || null, restored: x.args.restored ?? null, accusedAtEpoch: x.args.accusedAtEpoch ?? null, cleared: x.args.clearedCauses ?? null, epoch: ep(x), b: x.b, i: x.i, h: x.h, at: x.at, ts: ts(x) }));
  for (const c of cases.values()) {
    c.startedInWindow = !!c.started;
    c.policy = tribunalPolicy.get(`${c.tx}|${c.index}`) || null;
    if (c.leader) {
      const open = c.started || c.triggered;
      c.restriction = judicial.filter((j) => j.v === c.leader && (j.e === 'JudiciallySuspended' || j.e === 'JudicialCapacityReserved') && open && j.h === open.h);
      c.release = judicial.filter((j) => j.v === c.leader && (j.e === 'JudicialCapacityReleased' || j.e === 'JudicialSuspensionSettled') && j.b >= c.firstB);
    }
    c.convictions = judicial.filter((j) => (j.e === 'JudicialConvictionQueued' || j.e === 'JudicialConvictionMaterialized') && j.tx === c.tx && (!c.leader || j.v === c.leader));
    c.stage = c.settled ? 'settled' : c.verdict ? 'verdict' : c.reveals.length || c.revealing.length ? 'revealing' : c.commits.length || c.committing.length || c.commitClosed ? 'committing' : c.ready ? 'ready' : c.init.length ? 'initializing' : c.started || c.triggered ? 'started' : 'seen';
    c.outcome = c.verdict ? (c.verdict.name === 'MajorityDisagree' ? 'convicts' : TRIBUNAL_VERDICTS.includes(c.verdict.name) ? 'releases' : 'verdict outside the docs') : 'open';
    // T1
    if (c.started && c.leader && !c.restriction.length) flag('T1', `tribunal ${short(c.tx)} #${c.index}: no JudiciallySuspended or JudicialCapacityReserved for leader ${c.leader} in the opening transaction`, [c.started], { v: c.leader, caseKey: c.key });
    // T2
    if (c.leader) for (const v of [...c.commits, ...c.reveals]) if (v.v === c.leader) flag('T2', `tribunal ${short(c.tx)} #${c.index}: the accused leader ${c.leader} ${v.e === 'TribunalAppealVoteCommitted' ? 'committed' : 'revealed'} a vote`, [v], { v: c.leader, caseKey: c.key });
    // T3
    const cnt = (list) => { const m = new Map(); for (const v of list) m.set(v.v, (m.get(v.v) || 0) + 1); return m; };
    for (const [v, n] of cnt(c.commits)) if (n > 1) flag('T3', `tribunal ${short(c.tx)} #${c.index}: ${v} committed ${n} times`, c.commits.filter((x) => x.v === v), { v, caseKey: c.key });
    for (const [v, n] of cnt(c.reveals)) if (n > 1) flag('T3', `tribunal ${short(c.tx)} #${c.index}: ${v} revealed ${n} times`, c.reveals.filter((x) => x.v === v), { v, caseKey: c.key });
    if (c.startedInWindow) for (const r of c.reveals) if (!c.commits.some((x) => x.v === r.v && (x.b < r.b || (x.b === r.b && x.i < r.i)))) flag('T3', `tribunal ${short(c.tx)} #${c.index}: ${r.v} revealed without a commit`, [r], { v: r.v, caseKey: c.key });
    // T4
    const before = (a, b2) => a.b < b2.b || (a.b === b2.b && a.i < b2.i);
    if (c.ready) for (const v of c.commits) if (before(v, c.ready)) flag('T4', `tribunal ${short(c.tx)} #${c.index}: ${v.v} committed before the electorate was ready`, [v, c.ready], { v: v.v, caseKey: c.key });
    if (c.verdict) for (const v of [...c.commits, ...c.reveals]) if (before(c.verdict, v)) flag('T4', `tribunal ${short(c.tx)} #${c.index}: ${v.v} voted after the verdict`, [c.verdict, v], { v: v.v, caseKey: c.key });
    // T5
    if (c.settled && ((c.verdict && before(c.settled, c.verdict)) || (!c.verdict && c.startedInWindow))) flag('T5', `tribunal ${short(c.tx)} #${c.index}: settlement completed ${c.verdict ? 'before' : 'with no'} verdict`, [c.settled], { caseKey: c.key });
  }
  // T6 (per conviction event, against every case of its txId)
  for (const j of judicial) {
    if (j.e !== 'JudicialConvictionQueued' && j.e !== 'JudicialConvictionMaterialized') continue;
    const mine = [...cases.values()].filter((c) => c.tx === j.tx && c.verdict && (!c.leader || c.leader === j.v));
    if (!mine.length) { j.judged = false; continue; }
    j.judged = true;
    const dis = mine.filter((c) => c.verdict.name === 'MajorityDisagree');
    if (!dis.length) flag('T6', `${j.e} for ${j.v} on ${short(j.tx)}, but the verdict${mine.length > 1 ? 's are' : ' is'} ${mine.map((c) => c.verdict.name).join(', ')}`, [j, ...mine.map((c) => c.verdict)], { v: j.v, reading: 'verdict numbers follow the node API result enum' });
    else if (dis.every((c) => c.verdict.b > j.b || (c.verdict.b === j.b && c.verdict.i > j.i))) flag('T6', `${j.e} for ${j.v} on ${short(j.tx)} came before the MajorityDisagree verdict`, [j, dis[0].verdict], { v: j.v, reading: 'verdict numbers follow the node API result enum' });
  }
  const tribunals = [...cases.values()].sort((x, y) => y.firstB - x.firstB);

  // ---- quarantine
  const quarantine = [];
  const qOpen = new Map();
  for (const x of evs) {
    if (x.e === 'ValidatorQuarantined') { const r = { v: x.args.validator, quarantinedAt: x.args.quarantinedAt, in: { b: x.b, h: x.h, ts: ts(x), epoch: ep(x) }, out: null, enteredBeforeWindow: false }; quarantine.push(r); qOpen.set(r.v, r); }
    if (x.e === 'ValidatorQuarantineRemoved') { const r = qOpen.get(x.args.validator); const out = { b: x.b, h: x.h, ts: ts(x), epoch: ep(x) }; if (r && !r.out) { r.out = out; qOpen.delete(x.args.validator); } else quarantine.push({ v: x.args.validator, quarantinedAt: null, in: null, out, enteredBeforeWindow: true }); }
  }
  quarantine.sort((x, y) => (y.in?.b ?? y.out.b) - (x.in?.b ?? x.out.b));

  // ---- per-validator summary
  const V = new Map();
  const vrow = (v) => { if (!v) return null; let r = V.get(v); if (!r) { r = { v, strikes: 0, strikeEpochs: {}, bans: 0, banLifts: 0, recorded: 0, pending: 0, due: 0, enforced: 0, self: 0n, delegated: 0n, tribunalsAsLeader: 0, convictions: 0, tribunalVotes: 0, quarantined: null, judicial: null, flags: 0, lastB: 0 }; V.set(v, r); } return r; };
  for (const s of strikes) { const r = vrow(s.v); r.strikes++; r.strikeEpochs[s.epoch] = (r.strikeEpochs[s.epoch] || 0) + 1; r.lastB = Math.max(r.lastB, s.b); }
  for (const b2 of bans) { const r = vrow(b2.v); r.bans++; r.lastB = Math.max(r.lastB, b2.b); }
  for (const x of banLifts) if (x.v) { const r = vrow(x.v); r.banLifts++; }
  for (const s of slashes) { const r = vrow(s.v); r.recorded += s.recordedInWindow ? 1 : 0; if (s.state === 'in delay') r.pending++; if (s.state === 'due, not primed yet') r.due++; if (s.state === 'enforced') { r.enforced++; r.self += B(s.self); r.delegated += B(s.delegated); } r.lastB = Math.max(r.lastB, s.firstB); }
  for (const c of tribunals) { if (c.leader) { const r = vrow(c.leader); r.tribunalsAsLeader++; if (c.convictions.length) r.convictions++; r.lastB = Math.max(r.lastB, c.lastB); } for (const v of new Set([...c.commits, ...c.reveals].map((x) => x.v))) vrow(v).tribunalVotes++; }
  for (const q of quarantine) { const r = vrow(q.v); r.quarantined = q.out ? 'removed' : 'in'; }
  for (const j of judicial) { const r = vrow(j.v); if (r) r.judicial = KINDS[j.e].label; }
  for (const f of flags) if (f.v) vrow(f.v).flags++;
  const validators = [...V.values()].map((r) => ({ ...r, self: r.self.toString(), delegated: r.delegated.toString() })).sort((x, y) => y.flags - x.flags || (y.due + y.pending) - (x.due + x.pending) || y.strikes - x.strikes || y.lastB - x.lastB);

  const policy = { percentages, governanceDelay, banPeriod, epochPolicies: [...policyDelay.entries()].map(([e, p]) => ({ epoch: e, ...p })), viewDelay: viewDelay == null ? null : Number(viewDelay) };
  const counts = {
    events: evs.length, strikes: strikes.length, strikeCounters: counters.length, bans: bans.length, banLifts: banLifts.length,
    recorded: slashes.filter((s) => s.recordedInWindow).length, inDelay: slashes.filter((s) => s.state === 'in delay').length,
    due: slashes.filter((s) => s.state === 'due, not primed yet').length, enforced: slashes.filter((s) => s.state === 'enforced').length,
    enforcedSelf: slashes.reduce((s, x) => s + B(x.self), 0n).toString(), enforcedDelegated: slashes.reduce((s, x) => s + B(x.delegated), 0n).toString(),
    tribunals: tribunals.length, tribunalsStarted: tribunals.filter((c) => c.startedInWindow).length, tribunalsBeforeWindow: tribunals.filter((c) => !c.startedInWindow).length,
    convicted: tribunals.filter((c) => c.outcome === 'convicts').length, released: tribunals.filter((c) => c.outcome === 'releases').length, open: tribunals.filter((c) => c.outcome === 'open').length,
    quarantined: quarantine.filter((q) => q.in).length, quarantineRemoved: quarantine.filter((q) => q.out).length, judicial: judicial.length, primes: evs.filter((x) => x.e === 'ValidatorPrime').length,
    epochs: E.adv.length, flags: flags.length,
  };
  const judgedCounts = {
    B1: bans.filter((x) => x.judged).length, B2: strikeRows.filter((x) => x.judged && x.strikes >= DOCS.strikesToBan).length,
    S1: enforcements.filter((x) => x.judged).length, S2: applied.length,
    T1: tribunals.filter((c) => c.started && c.leader).length, T2: tribunals.filter((c) => c.leader).length, T3: tribunals.length, T4: tribunals.filter((c) => c.ready || c.verdict).length,
    T5: tribunals.filter((c) => c.settled).length, T6: judicial.filter((j) => j.judged).length,
  };
  return { dep, lo, epochs: E, currentEpoch: E.current, epochMismatch: E.mismatch, strikes, counters, bans, banLifts, strikeRows, slashes, enforcements, applied, tribunals, judicial, quarantine, validators, policy, flags, counts, judgedCounts };
}
const short = (h) => (h ? `${h.slice(0, 10)}…${h.slice(-4)}` : '–');

/** The hypothesis: every observed sequence fits the documented lifecycle (zero flags). */
export function windowReading(a) {
  const byRule = Object.fromEntries(Object.keys(RULES).map((k) => [k, a.flags.filter((f) => f.rule === k).length]));
  const judged = Object.values(a.judgedCounts).reduce((s, n) => s + n, 0);
  return { holds: a.flags.length === 0, flags: a.flags.length, byRule, judged: a.judgedCounts, sequencesJudged: judged,
    text: a.flags.length === 0
      ? `Every observed sequence fits the documented lifecycle: ${judged} sequence check${judged === 1 ? '' : 's'} under B1–B2, S1–S2 and T1–T6, zero flags.`
      : `${a.flags.length} sequence${a.flags.length === 1 ? '' : 's'} did not fit the documented lifecycle (${Object.entries(byRule).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ')}). Each is listed with its transactions as a possible docs or contract issue.` };
}

/**
 * One validator's penalties, for its profile and for its delegators. `pending` is the getSlashesPending(v) view
 * ({ epochs: [], amounts: [] }) when it was read; the page shows it raw beside the events.
 */
export function validatorPenalties(a, v, { pending = null, lastEnacted = null } = {}) {
  v = String(v || '').toLowerCase();
  const mine = (x) => x.v === v;
  const slashes = a.slashes.filter(mine);
  const enforced = slashes.filter((s) => s.state === 'enforced' && s.self != null);
  const obs = enforced.reduce((o, s) => ({ self: o.self + B(s.self), del: o.del + B(s.delegated) }), { self: 0n, del: 0n });
  const tot = obs.self + obs.del;
  return {
    v, summary: a.validators.find(mine) || null,
    strikes: a.strikes.filter(mine), bans: a.bans.filter(mine), banLifts: a.banLifts.filter((x) => x.v === v || x.all), slashes,
    tribunalsAsLeader: a.tribunals.filter((c) => c.leader === v), tribunalVotes: a.tribunals.filter((c) => [...c.commits, ...c.reveals].some((x) => x.v === v)),
    quarantine: a.quarantine.filter(mine), judicial: a.judicial.filter(mine), flags: a.flags.filter((f) => f.v === v),
    delegators: {
      docsShare: DOCS.delegatedShare,
      pendingCount: slashes.filter((s) => s.state === 'in delay' || s.state === 'due, not primed yet').length,
      observedShare: tot > 0n ? Number((obs.del * 1000000n) / tot) / 1e6 : null, observedSelf: obs.self.toString(), observedDelegated: obs.del.toString(),
    },
    pendingView: pending, lastEnactedView: lastEnacted,
  };
}

/** Topics where a validator is indexed, for a narrow per-validator read (profile mode). */
export const VALIDATOR_INDEXED = {
  1: ['SlashEnacted', 'SlashedFromIdleness', 'JudiciallySuspended', 'JudicialCapacityReserved', 'JudicialCapacityReleased', 'JudicialConvictionQueued', 'JudicialConvictionMaterialized', 'JudicialSuspensionSettled', 'ValidatorSlashProgress', 'ConvictedTribunalCausesCleared'],
  2: ['TribunalAppealVoteCommitted', 'TribunalAppealVoteRevealed', 'TribunalAppealStarted'],
};

// ------------------------------------------------------------------------------------------------
// Daily totals and cache
// ------------------------------------------------------------------------------------------------
export function daily(a, events, { time = () => null } = {}) {
  const day = (t) => (t == null ? null : new Date(t * 1000).toISOString().slice(0, 10));
  const m = new Map(); const row = (d) => { let r = m.get(d); if (!r) { r = { day: d, strikes: 0, bans: 0, enforced: 0, tribunalEvents: 0, quarantine: 0, judicial: 0 }; m.set(d, r); } return r; };
  for (const x of events) {
    if (x.dep !== a.dep) continue; const d = day(x.ts ?? time(x.b)); if (!d) continue; const r = row(d);
    if (x.e === 'SlashedFromIdleness') r.strikes++; else if (x.e === 'ValidatorBannedIdleness') r.bans++; else if (x.e === 'ValidatorSlash' || x.e === 'SlashEnacted') r.enforced++;
    else if (KINDS[x.e]?.role === 'tribunal') r.tribunalEvents++; else if (KINDS[x.e]?.role === 'quarantine') r.quarantine++; else if (KINDS[x.e]?.role === 'judicial') r.judicial++;
  }
  return [...m.values()].sort((x, y) => (x.day < y.day ? 1 : -1));
}

export const CACHE_VERSION = 1;
export function packCache({ lo, hi, events, time, savedAt }) {
  return { v: CACHE_VERSION, chain: CHAIN_ID, commit: D.SOURCE_COMMIT, lo, hi, savedAt, ev: events, ts: time && typeof time.map !== 'undefined' ? [...time.map.entries()] : [] };
}
export function unpackCache(c) {
  if (!c || c.v !== CACHE_VERSION || c.chain !== CHAIN_ID || c.commit !== D.SOURCE_COMMIT || !Array.isArray(c.ev)) return null;
  return { lo: c.lo, hi: c.hi, events: c.ev, time: new TimeIndex(c.ts || []), savedAt: c.savedAt };
}

/** CSV of every flag, for a docs or contract issue. */
export function flagsCsv(flags) {
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  return ['deployment,rule,title,docs,detail,blocks,evm_transactions', ...flags.map((f) => [f.dep, f.rule, f.title, f.docs, f.detail, f.refs.map((r) => r.b).join(' '), f.refs.map((r) => r.h).join(' ')].map(q).join(','))].join('\n') + '\n';
}

// ------------------------------------------------------------------------------------------------
// Requests (shown on the page so every number can be re-run in a terminal)
// ------------------------------------------------------------------------------------------------
export const curlOf = (url, req) => `curl -s ${url} -H 'content-type: application/json' -d '${JSON.stringify({ jsonrpc: '2.0', id: 1, method: req.method, params: req.params })}'`;
export const windowRequest = (from, to, deps) => ({ method: 'eth_getLogs', params: [{ ...D.logFilter(deps), fromBlock: hex(from), toBlock: hex(to) }] });
/** Newest-first scan of the penalty events of both deployments, with the Appeals Explorer's segment scanner. */
export const scanPenalties = (rpc, o) => scanBack(rpc, { ...o, filter: o.filter || D.logFilter(), floor: o.floor ?? SCAN_FLOOR });
