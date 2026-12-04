// Mainnet Readiness Scorecard (Bradbury and Clarke, chain 4221): pure scoring and aggregation logic.
// No DOM access in this file, so it runs unchanged in the browser bundle and in the node tests.
//
// This page adds no decoder, address or topic of its own. It aggregates what the other pages already read:
//   * src/chooser/core.mjs    deployments (genlayer-js 2.2.0), staking-event decoder, strike decoder, epochIndex,
//                              walkBack (stake just before each ValidatorPrime), countToShare, scanRange, createBatcher.
//   * src/consensus/core.mjs  createRpc (one request at a time, 250 ms apart = 240 per minute, under the RPC's 300),
//                              aggregate() (the consensus page's window replay: timeouts, timing, appeals, leader slots),
//                              TimeIndex, percentile.
//   * src/validator/core.mjs  decodeMainLog (the consensus decoder for either deployment) and CONTEXT_TOPICS.
//   * src/appeals/core.mjs    scanBack (newest-first window scan with a timestamp read per segment edge).
// What this file adds: the ten criteria, their goals, a 0-100 progress score per criterion, per-epoch trends, and the
// numbers cited from the clarke-validator-kit research studies (each with its date and link).
import { countToShare, epochIndex, walkBack, toGen } from '../chooser/core.mjs';

export const KIT = 'https://github.com/yoyoblair333-wq/clarke-validator-kit/tree/main/research/';
export const SITE = 'https://yoyoblair333-wq.github.io/clarke-network-dashboard/';

// ------------------------------------------------------------------------------------------------
// Small statistics
// ------------------------------------------------------------------------------------------------
const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const ratio = (n, d) => (d > 0 ? n / d : null);
const mean = (a) => { const v = a.filter(finite); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };

/** Gini coefficient of non-negative amounts (0 = perfectly equal, towards 1 = one holder has everything). */
export function gini(values) {
  const v = values.filter((x) => finite(x) && x > 0).sort((a, b) => a - b);
  const n = v.length; const sum = v.reduce((s, x) => s + x, 0);
  if (!n || sum <= 0) return null;
  let acc = 0; v.forEach((x, i) => { acc += (i + 1) * x; });
  return (2 * acc) / (n * sum) - (n + 1) / n;
}

/** Nakamoto coefficient: the smallest number of holders whose combined share exceeds `threshold` (default one third). */
export function nakamoto(amounts, threshold = 1 / 3) {
  const v = amounts.filter((x) => finite(x) && x > 0); const sum = v.reduce((s, x) => s + x, 0);
  if (sum <= 0) return null;
  return countToShare(v.map((x) => x / sum), threshold);
}

/** Sum amounts per owner (owner() of the validator wallet; the validator itself when the owner is unknown). */
export function byOwner(entries) {
  const m = new Map();
  for (const e of entries) { const o = e.owner || e.addr; m.set(o, (m.get(o) || 0) + e.amount); }
  return m;
}

// ------------------------------------------------------------------------------------------------
// Progress score: where a value sits on the way from a starting point to the goal, 0 to 100.
// Works in both directions (higher-is-better when goal > start, lower-is-better when goal < start).
// ------------------------------------------------------------------------------------------------
export function progress(value, { start, goal }) {
  if (!finite(value) || start === goal) return null;
  return Math.round(clamp01((value - start) / (goal - start)) * 100);
}
export const LEVELS = [
  { min: 100, key: 'goal', label: 'At goal' },
  { min: 67, key: 'near', label: 'Nearly there' },
  { min: 34, key: 'progress', label: 'Making progress' },
  { min: 0, key: 'early', label: 'Early days' },
];
export function level(score, { sampleOk = true } = {}) {
  if (score == null) return { key: 'pending', label: 'Gathering data' };
  if (!sampleOk) return { key: 'pending', label: 'Small sample so far' };
  return LEVELS.find((l) => score >= l.min);
}

// ------------------------------------------------------------------------------------------------
// The ten criteria. Goals are mainnet ambitions for the network as a whole, not pass marks for any team or operator.
// `start` is the point where the progress bar begins; `goal` is where it is full.
// ------------------------------------------------------------------------------------------------
export const GOALS = {
  stake: { start: 1, goal: 7 },
  operators: { start: 5, goal: 50 },
  retention: { start: 0.5, goal: 0.95 },
  uptime: { start: 0.9, goal: 0.995 },
  strikes: { start: 20, goal: 1 },
  acceptance: { start: 300, goal: 30 },
  overturn: { start: 0.05, goal: 0.005 },
  leader: { start: 1, goal: 7 },
  fees: { start: 0.8, goal: 1 },
  docs: { start: 0.8, goal: 1 },
};
/** Smallest sample a live score is computed from; below it the number is shown but not scored. */
export const MIN_SAMPLE = { uptime: 50, acceptance: 20, overturn: 30, leader: 30, retention: 1, strikes: 1 };
export const TREND_EPOCHS = 12; // epochs shown in the per-epoch sparklines
export const SCORE_EPOCHS = 5; // epochs averaged for the retention and strike scores

export const CRITERIA = [
  { id: 'stake', title: 'Stake decentralization', source: 'live',
    why: 'GenLayer committees are drawn by stake. The more independent operators it would take to hold a third of all stake, the harder it is for any small group to dominate the validators that judge a transaction.',
    method: 'Nakamoto coefficient: the smallest number of operators whose stake together passes one third of the total. Stake is validatorView() self plus delegated stake of the selectable validators, grouped by the owner() of each validator wallet so one operator running several validators counts once. Gini of the same grouping is shown alongside. The trend rebuilds each validator\'s stake just before its ValidatorPrime in each epoch (the chooser\'s walk-back), grouped by today\'s owners.',
    goalText: 'at least 7 operators to pass one third',
    rationale: 'Byzantine-fault-tolerant consensus stays safe while less than one third of the voting weight misbehaves. A coefficient of 7 means no group of six operators could reach that third on its own. The bar starts at 1 (a single operator above one third).',
    links: [{ href: 'chooser.html', text: 'Validator chooser: stake, weight and owner groups' }, { href: KIT + 'committee-capture', text: 'Study: committee capture under square-root selection' }] },
  { id: 'operators', title: 'Independent operators', source: 'live',
    why: 'A wide, independent operator base is what makes a decentralized network resilient: more organisations, more infrastructure, fewer shared points of failure.',
    method: 'Distinct owner() addresses among validators in selectableValidators() today. The trend counts distinct owners among the validators primed (ValidatorPrime) in each completed epoch.',
    goalText: '50 independent operators',
    rationale: 'Fifty independent operators gives every five-seat committee and every appeal panel a deep pool to draw from. The bar starts at 5.',
    links: [{ href: 'chooser.html', text: 'Validator chooser: every validator and its owner' }, { href: 'validator.html', text: 'Validator profiles' }] },
  { id: 'retention', title: 'Validator-set stability', source: 'live',
    why: 'Operators who stay from one epoch to the next build the track record delegators rely on. New joiners are welcome and are not penalised here; only departures count.',
    method: 'For each completed epoch: the share of validators primed in the previous epoch that were primed again. The score uses the mean over the last five epoch transitions.',
    goalText: '95% of the active set returns each epoch',
    rationale: 'On a production network the active set changes slowly; 95% retention per epoch still leaves room for planned exits. The bar starts at 50%.',
    links: [{ href: 'chooser.html', text: 'Validator chooser: status and reward history' }] },
  { id: 'uptime', title: 'Vote uptime', source: 'live',
    why: 'Every timeout is a seat that did not judge the transaction. High uptime keeps committees at full strength and transactions moving.',
    method: 'One minus the share of revealed votes that were timeouts (VoteRevealed vote type 3), in the window shown, from the consensus page\'s replay. Leader timeouts (TransactionLeaderTimeout ÷ TransactionActivated) are shown alongside.',
    goalText: '99.5% of votes are real votes',
    rationale: 'At 99.5% fewer than one vote in 200 is lost. The bar starts at 90%. The kit\'s full-history study measured 98.8% (1.2% timeouts) over Bradbury\'s history.',
    links: [{ href: 'consensus.html', text: 'Consensus health: timeouts by validator' }, { href: KIT + 'validator-reliability', text: 'Study: a fair reliability score' }] },
  { id: 'strikes', title: 'Idleness strikes and bans', source: 'live',
    why: 'Strikes mark seats a validator missed; three in an epoch bring a two-epoch ban. Few strikes means operators keep their nodes healthy, and the rule shows the slashing system is working.',
    method: 'SlashedFromIdleness events naming this deployment\'s validators, counted by the epoch in which they were recorded (as in the three-strikes study), per 100 active validator-epochs (validators primed that epoch). The score uses the last five completed epochs. ValidatorBannedIdleness events are shown alongside.',
    goalText: 'at most 1 strike per 100 validator-epochs',
    rationale: 'One strike per hundred validator-epochs means a typical validator is struck less than once every hundred epochs. The bar starts at 20.',
    links: [{ href: 'consensus.html', text: 'Consensus health: strikes and bans' }, { href: KIT + 'three-strikes', text: 'Study: 441 of 441 first bans on the third strike' }] },
  { id: 'acceptance', title: 'Time to acceptance', source: 'live',
    why: 'Acceptance is when a transaction\'s result is agreed by its committee. Fast, predictable acceptance is what users and apps feel.',
    method: '90th percentile of seconds from NewTransaction to the first TransactionAccepted, using exact block timestamps, for transactions accepted in the window. The median and the time to finality are shown alongside. Finality adds the appeal window, a governance-set parameter, so it is not scored.',
    goalText: '90% accepted within 30 seconds',
    rationale: 'Thirty seconds at the 90th percentile keeps nine in ten transactions inside an interactive wait. The bar starts at 300 seconds. The kit\'s consensus-timing study measured a 36-second 90th percentile for ordinary transactions over Bradbury\'s history.',
    links: [{ href: 'consensus.html', text: 'Consensus health: timing charts' }, { href: KIT + 'consensus-timing', text: 'Study: 4,678 transactions timed' }] },
  { id: 'overturn', title: 'First-round accuracy', source: 'live',
    why: 'Appeals are a built-in safety net. How often an appeal changes a result shows how often the first committee got it wrong.',
    method: 'Appeals in the window whose appeal panel closed on a different result than the round before it, divided by transactions accepted in the window (the consensus page\'s kept-or-changed rule, which the appeals page shares). The appeal rate and kept / changed counts are shown alongside.',
    goalText: 'at most 1 overturned result in 200 accepted transactions',
    rationale: 'Overturns are healthy when they happen, and rare when first committees are accurate. 0.5% is the goal; the bar starts at 5%. Appeals whose earlier round is outside the scanned range count as open, not as kept or changed.',
    links: [{ href: 'appeals.html', text: 'Appeals explorer: every appeal, bond and outcome' }, { href: 'consensus.html', text: 'Consensus health' }] },
  { id: 'leader', title: 'Leader diversity', source: 'live',
    why: 'The leader proposes each transaction\'s result. Spreading leadership across many validators keeps any one node from shaping most proposals.',
    method: 'Nakamoto coefficient of leader slots: the smallest number of validators that together held more than one third of the TransactionActivated leader slots in the window. The busiest validator\'s share is shown alongside.',
    goalText: 'at least 7 validators to pass one third of leader slots',
    rationale: 'Same yardstick as stake: no group of six validators should lead a third of all transactions. The bar starts at 1.',
    links: [{ href: 'consensus.html', text: 'Consensus health: leader slots per validator' }, { href: 'validator.html', text: 'Validator profiles' }] },
  { id: 'fees', title: 'Fee-estimate reliability', source: 'research',
    why: 'Developers need an estimate they can trust: enough to cover the transaction, without locking far more than it costs.',
    method: 'From the kit\'s fee-estimate study (69 finalized studionet transactions, nine types, 3 December 2026): the share of sends funded with the SDK\'s simulation-based estimate whose execution budget covered the real charge.',
    goalText: 'every estimated send fully covered',
    rationale: 'An estimate that never runs short is the baseline for a good developer experience. The bar starts at 80%.',
    links: [{ href: KIT + 'fee-estimate-accuracy', text: 'Study: fee estimates vs actual charges' }, { href: 'labs-tests-fee-simulator.html', text: 'Labs fee-simulator tests' }] },
  { id: 'docs', title: 'Documentation accuracy', source: 'research',
    why: 'Validators and builders follow the docs line by line. Docs that match the shipped software mean faster onboarding and fewer support questions at launch.',
    method: 'From the kit\'s docs-versus-code audit (3 December 2026): of the 212 code references checked mechanically (165 CLI command lines in the docs, 19 genlayer-js and 28 genlayer-py client methods), the share that work as written. The audit\'s 21 verified discrepancies, each with a ready docs patch, are shown alongside.',
    goalText: 'every documented command and method works as written',
    rationale: 'Launch docs should be exact. The bar starts at 80%.',
    links: [{ href: KIT + 'docs-vs-code', text: 'Study: where the docs and the software disagree' }, { href: 'guide.html', text: 'Validator guide' }] },
];
export const CRITERION = Object.fromEntries(CRITERIA.map((c) => [c.id, c]));

/** Mainnet goals this page cannot measure on chain yet: listed, never scored. */
export const ROADMAP = [
  { id: 'clients', title: 'Client and version diversity',
    text: 'No contract event or RPC answer this page can read reports which node or GenVM version a validator runs, so version spread is not measurable from the browser yet. A version field in the validator identity, or a signed heartbeat, would make it measurable.',
    links: [{ href: 'status.html', text: 'Status: public endpoints' }] },
  { id: 'models', title: 'LLM provider and model diversity',
    text: 'GenLayer\'s security argument rests on validators judging independently, ideally on different models. Which provider or model a validator uses is not on chain. The kit\'s AI-monoculture study (research/ai-monoculture, in preparation) will measure it; the vote-independence study already shows that dissent is mostly a property of the transaction, as a working jury should.',
    links: [{ href: KIT + 'vote-independence', text: 'Study: do validators vote independently?' }] },
  { id: 'upgrades', title: 'Upgrade authority',
    text: 'The kit\'s upgrade-keys study found all 30 staking, consensus and strike contracts it checked are upgradeable proxies, 23 of them by an address with no contract code and no on-chain delay. A single operator key is normal on a testnet; a multisig with a timelock is the usual mainnet goal.',
    links: [{ href: KIT + 'upgrade-keys', text: 'Study: who can change the rules?' }] },
];

// Numbers cited from the kit (read-only). test/readiness.test.mjs checks them against the study READMEs when the kit is
// checked out next to this repo.
export const RESEARCH = {
  fees: { date: '2026-12-03', network: 'studionet (chain 61999)', covered: 52, sends: 52, transactions: 69, types: 9, maxPredictionErrorPct: 0.0051,
    studioDefaultShort: 3, studioDefaultProbes: 3, staticOverLock: '1,267 to 1,272' },
  docs: { date: '2026-12-03', cliChecked: 165, cliFailing: 4, jsChecked: 19, jsMissing: 0, pyChecked: 28, pyMissing: 0,
    discrepancies: 21, high: 3, medium: 7, low: 11, agree: 16, patches: 9 },
};

// ------------------------------------------------------------------------------------------------
// Staking-side inputs
// ------------------------------------------------------------------------------------------------
/**
 * Stake concentration today. validators: [{ addr, vStake, dStake (wei, bigint or string), owner, selectable }].
 * Uses the selectable set; if nobody is selectable yet (e.g. a deployment still in epoch 0) it falls back to every joined
 * validator with stake and says so in `basis`.
 */
export function stakeNow(validators) {
  const staked = (validators || []).map((v) => ({ addr: v.addr, owner: v.owner || null, selectable: !!v.selectable, amount: toGen(v.vStake ?? 0n) + toGen(v.dStake ?? 0n) })).filter((v) => v.amount > 0);
  const sel = staked.filter((v) => v.selectable);
  const set = sel.length ? sel : staked; const basis = sel.length ? 'selectable' : 'joined';
  if (!set.length) return null;
  const owners = byOwner(set); const amounts = [...owners.values()]; const total = amounts.reduce((s, x) => s + x, 0);
  return { basis, validators: set.length, owners: owners.size, total,
    nakamoto: nakamoto(amounts), nakamotoValidators: nakamoto(set.map((v) => v.amount)),
    gini: gini(amounts), topShare: total > 0 ? Math.max(...amounts) / total : null };
}

/** Prime events of one deployment -> Map epoch -> Set of validators primed for that epoch (the epoch field). */
export function primedSets(stakingEvents) {
  const m = new Map();
  for (const x of stakingEvents || []) if (x.e === 'Prime' && finite(x.epoch)) { let s = m.get(x.epoch); if (!s) m.set(x.epoch, (s = new Set())); s.add(x.v); }
  return m;
}

/**
 * Per-epoch series from staking events and strikes.
 * opts: { currentEpoch (the view's epoch(); epochs at or after it are still in progress and left out), owners: Map addr -> owner,
 *         validators (views, for the stake walk-back; optional), deploymentValidators: Set (to attribute strikes), epochs: TREND_EPOCHS }
 * Returns [{ epoch, active, operators, retention, strikes, bans, strikeRate, stakeNakamoto }] oldest first.
 */
export function epochSeries(stakingEvents, strikes, opts = {}) {
  const evs = (stakingEvents || []).filter((x) => x.e !== 'Undecoded');
  const sets = primedSets(evs);
  const cur = opts.currentEpoch;
  let epochs = [...sets.keys()].sort((a, b) => a - b);
  if (finite(cur)) epochs = epochs.filter((e) => e < cur);
  epochs = epochs.slice(-(opts.epochs ?? TREND_EPOCHS) - 1); // one extra epoch so the first shown has a retention value
  const owners = opts.owners || new Map(); const ownerOf = (a) => owners.get(a) || a;
  const E = epochIndex(evs);
  const members = opts.deploymentValidators || new Set([...sets.values()].flatMap((s) => [...s]));
  const strikeCount = new Map(); const banCount = new Map();
  for (const s of strikes || []) if (s.e === 'Strike' && members.has(s.v)) { const e = E.epochAt(s.b); strikeCount.set(e, (strikeCount.get(e) || 0) + 1); }
  for (const x of evs) if (x.e === 'Ban') { const e = E.epochAt(x.b); banCount.set(e, (banCount.get(e) || 0) + 1); }
  // Stake just before each prime, per validator, from the chooser's walk-back (needs today's stake from the views).
  const stakeAt = new Map(); // epoch -> Map addr -> GEN
  if (opts.validators) {
    for (const v of opts.validators) {
      const wb = walkBack(v, evs); if (wb.negative) continue;
      for (const p of wb.primes) { let m = stakeAt.get(p.epoch); if (!m) stakeAt.set(p.epoch, (m = new Map())); m.set(v.addr, toGen(p.baseV) + toGen(p.baseD)); }
    }
  }
  const out = [];
  epochs.forEach((e, k) => {
    const s = sets.get(e); const prev = k > 0 && epochs[k - 1] === e - 1 ? sets.get(e - 1) : null;
    let kept = 0; if (prev) for (const a of prev) if (s.has(a)) kept++;
    const st = stakeAt.get(e);
    const stakeNk = st && st.size ? nakamoto([...byOwner([...st.entries()].map(([addr, amount]) => ({ addr, owner: owners.get(addr) || null, amount }))).values()]) : null;
    const strikesE = strikeCount.get(e) || 0;
    out.push({ epoch: e, active: s.size, operators: new Set([...s].map(ownerOf)).size, retention: prev && prev.size ? kept / prev.size : null,
      strikes: strikesE, bans: banCount.get(e) || 0, strikeRate: s.size ? (strikesE / s.size) * 100 : null, stakeNakamoto: stakeNk });
  });
  return out.length > (opts.epochs ?? TREND_EPOCHS) ? out.slice(1) : out;
}

// ------------------------------------------------------------------------------------------------
// Consensus-side inputs (the consensus page's aggregate() output for the window)
// ------------------------------------------------------------------------------------------------
export function consensusMetrics(agg) {
  if (!agg) return null;
  const T = agg.totals; const vals = agg.validators || [];
  const slots = vals.map((v) => v.leaderSlots).filter((x) => x > 0); const slotSum = slots.reduce((s, x) => s + x, 0);
  const o = agg.appeals?.outcomes || { kept: 0, changed: 0, open: 0 };
  const accepted = agg.appeals?.transactionsAccepted ?? 0;
  return {
    reveals: T.reveals, timeouts: T.timeout, uptime: T.reveals > 0 ? 1 - T.timeout / T.reveals : null,
    activations: T.activations, leaderTimeouts: T.leaderTimeouts, leaderTimeoutRate: ratio(T.leaderTimeouts, T.activations),
    accept: agg.timing.accept, finality: agg.timing.finality, untimed: agg.timing.untimed,
    accepted, appealed: agg.appeals?.transactionsAppealed ?? 0, appealsStarted: agg.appeals?.started ?? 0, outcomes: o,
    overturnShare: accepted > 0 ? o.changed / accepted : null, appealRate: agg.rates.appealRate,
    leaderSlots: slotSum, leaderValidators: slots.length, leaderNakamoto: nakamoto(slots), leaderTopShare: slotSum ? Math.max(...slots) / slotSum : null,
    buckets: (agg.buckets || []).map((b) => ({ t: b.t, reveals: b.reveals, voteTimeouts: b.voteTimeouts, acceptP90: b.acceptP90, acceptN: b.acceptN, appeals: b.appeals, accepted: b.accepted })),
  };
}

// ------------------------------------------------------------------------------------------------
// Formatting (shared by the page and the tests, so the tests check the exact text a reader sees)
// ------------------------------------------------------------------------------------------------
export const fmtInt = (n) => (finite(n) ? Math.round(n).toLocaleString('en-US') : '–');
export const fmtPct = (r, d = 1) => (finite(r) ? `${(r * 100).toFixed(d)}%` : '–');
export const fmtSec = (s) => (!finite(s) ? '–' : s < 120 ? `${Math.round(s)} s` : s < 7200 ? `${(s / 60).toFixed(1)} min` : `${(s / 3600).toFixed(1)} h`);
const plural = (n, one, many = one + 's') => `${fmtInt(n)} ${n === 1 ? one : many}`;

// ------------------------------------------------------------------------------------------------
// The scorecard
// ------------------------------------------------------------------------------------------------
/**
 * input: { dep: 'bradbury' | 'clarke', views: { epoch, validators } | null, stakingEvents (this deployment) | null,
 *          strikes | null, consensus: aggregate() output | null, windowLabel }
 * Every input may be missing: the matching cards then say "Gathering data" and the overall score uses the rest.
 */
export function buildScorecard(input = {}) {
  const views = input.views || null; const vals = views?.validators || null;
  const owners = new Map((vals || []).filter((v) => v.owner).map((v) => [v.addr, v.owner]));
  const series = input.stakingEvents ? epochSeries(input.stakingEvents, input.strikes, {
    currentEpoch: views?.epoch, owners, validators: vals, deploymentValidators: vals ? new Set(vals.map((v) => v.addr)) : undefined }) : [];
  const stake = vals ? stakeNow(vals) : null;
  const cm = consensusMetrics(input.consensus);
  const win = input.windowLabel ? `in the last ${input.windowLabel}` : 'in the window';
  const ep = (k) => series.map((r) => ({ x: `epoch ${r.epoch}`, y: r[k] }));
  const bk = (f) => (cm ? cm.buckets.map((b) => ({ x: b.t, y: f(b) })) : []);
  const last = series.slice(-SCORE_EPOCHS);
  const cards = [];
  const card = (id, o) => {
    const c = CRITERION[id]; const sampleOk = o.sampleOk ?? true;
    const score = o.value == null ? null : progress(o.value, GOALS[id]);
    cards.push({ id, title: c.title, source: c.source, why: c.why, method: c.method, goalText: c.goalText, rationale: c.rationale, links: c.links,
      value: o.value ?? null, display: o.value == null ? '–' : o.display, unit: o.unit || '', secondary: (o.secondary || []).filter(Boolean),
      score: sampleOk ? score : null, rawScore: score, level: level(score, { sampleOk }), sampleOk, note: o.note || '',
      trend: o.trend && o.trend.filter((p) => finite(p.y)).length >= 2 ? { points: o.trend, label: o.trendLabel, kind: o.trendKind || 'epoch', fmt: o.trendFmt || 'num', goal: o.trendGoal ?? null, lowerIsBetter: GOALS[id].goal < GOALS[id].start } : null,
      trendNote: o.trend && o.trend.filter((p) => finite(p.y)).length >= 2 ? '' : (o.noTrend || 'Trend appears once two periods have data.') });
  };

  // 1. Stake
  card('stake', stake ? {
    value: stake.nakamoto, display: plural(stake.nakamoto, 'operator'),
    secondary: [`Gini ${stake.gini == null ? '–' : stake.gini.toFixed(2)} across ${plural(stake.owners, 'operator')}`,
      `${plural(stake.nakamotoValidators, 'validator')} if each validator counted separately`,
      `Largest operator holds ${fmtPct(stake.topShare)} of ${fmtInt(stake.total)} GEN`,
      stake.basis === 'joined' ? 'No validator is selectable yet, so every joined validator with stake is used' : ''],
    trend: ep('stakeNakamoto'), trendLabel: 'Operators to pass one third, per epoch', trendGoal: GOALS.stake.goal, noTrend: 'Trend appears once validators have been primed in two completed epochs.',
  } : { value: null, note: vals ? 'No validator holds stake on this deployment yet.' : 'Waiting for the staking views.' });

  // 2. Operators
  const selOwners = vals ? new Set(vals.filter((v) => v.selectable).map((v) => v.owner || v.addr)) : null;
  const selCount = vals ? vals.filter((v) => v.selectable).length : 0;
  card('operators', vals && vals.length ? {
    value: selCount ? selOwners.size : (series.length ? series[series.length - 1].operators : 0),
    display: plural(selCount ? selOwners.size : (series.length ? series[series.length - 1].operators : 0), 'operator'),
    secondary: [selCount ? `${plural(selCount, 'selectable validator')} of ${fmtInt(vals.length)} joined` : `${fmtInt(vals.length)} joined, none selectable yet`,
      series.length ? `${plural(series[series.length - 1].active, 'validator')} primed in epoch ${series[series.length - 1].epoch}` : ''],
    trend: ep('operators'), trendLabel: 'Distinct operators primed, per epoch', trendGoal: GOALS.operators.goal,
  } : { value: null, note: vals ? 'No validator has joined this deployment yet.' : 'Waiting for the staking views.' });

  // 3. Retention
  const ret = last.map((r) => r.retention).filter(finite);
  card('retention', {
    value: ret.length ? mean(ret) : null, display: fmtPct(mean(ret)), sampleOk: ret.length >= MIN_SAMPLE.retention,
    secondary: [ret.length ? `Mean of the last ${plural(ret.length, 'epoch transition')}` : '',
      series.length ? `${plural(series[series.length - 1].active, 'validator')} active in epoch ${series[series.length - 1].epoch}` : ''],
    note: ret.length ? '' : 'Needs two consecutive completed epochs with primed validators.',
    trend: ep('retention'), trendLabel: 'Share of last epoch\'s validators active again', trendFmt: 'pct', trendGoal: GOALS.retention.goal,
  });

  // 4. Uptime
  card('uptime', cm && cm.reveals > 0 ? {
    value: cm.uptime, display: fmtPct(cm.uptime, 2), sampleOk: cm.reveals >= MIN_SAMPLE.uptime,
    secondary: [`${plural(cm.timeouts, 'timeout')} in ${plural(cm.reveals, 'revealed vote')} ${win}`,
      cm.activations ? `Leader timeouts: ${fmtPct(cm.leaderTimeoutRate, 2)} of ${plural(cm.activations, 'activation')}` : ''],
    trend: bk((b) => (b.reveals > 0 ? 1 - b.voteTimeouts / b.reveals : null)), trendKind: 'time', trendFmt: 'pct', trendLabel: 'Vote uptime per period', trendGoal: GOALS.uptime.goal,
  } : { value: null, note: cm ? `No revealed votes ${win} yet.` : 'Waiting for the consensus scan.' });

  // 5. Strikes
  const sumStrikes = last.reduce((s, r) => s + r.strikes, 0); const sumActive = last.reduce((s, r) => s + r.active, 0);
  const sumBans = last.reduce((s, r) => s + r.bans, 0);
  card('strikes', last.length && sumActive ? {
    value: (sumStrikes / sumActive) * 100, display: `${((sumStrikes / sumActive) * 100).toFixed(1)} per 100`,
    secondary: [`${plural(sumStrikes, 'strike')} over ${plural(sumActive, 'validator-epoch')} (epochs ${last[0].epoch}–${last[last.length - 1].epoch})`,
      `${plural(sumBans, 'ban')} in the same epochs`],
    trend: ep('strikeRate'), trendLabel: 'Strikes per 100 validator-epochs', trendGoal: GOALS.strikes.goal,
  } : { value: null, note: input.stakingEvents ? 'Needs a completed epoch with primed validators.' : 'Waiting for the staking scan.' });

  // 6. Acceptance
  card('acceptance', cm && cm.accept.n > 0 ? {
    value: cm.accept.p90, display: fmtSec(cm.accept.p90), sampleOk: cm.accept.n >= MIN_SAMPLE.acceptance,
    secondary: [`Median ${fmtSec(cm.accept.p50)} over ${plural(cm.accept.n, 'timed transaction')} ${win}`,
      cm.finality.n ? `Submission to finality: median ${fmtSec(cm.finality.p50)} (includes the appeal window)` : '',
      cm.untimed ? `${plural(cm.untimed, 'more timing')} to fill in from block timestamps on later refreshes` : ''],
    trend: bk((b) => (b.acceptN > 0 ? b.acceptP90 : null)), trendKind: 'time', trendFmt: 'sec', trendLabel: '90th percentile per period', trendGoal: GOALS.acceptance.goal,
  } : { value: null, note: cm ? 'Waiting for block timestamps of accepted transactions.' : 'Waiting for the consensus scan.' });

  // 7. Overturns
  card('overturn', cm && cm.accepted > 0 ? {
    value: cm.overturnShare, display: fmtPct(cm.overturnShare, 2), sampleOk: cm.accepted >= MIN_SAMPLE.overturn,
    secondary: [`${plural(cm.outcomes.changed, 'result')} changed, ${fmtInt(cm.outcomes.kept)} kept, ${fmtInt(cm.outcomes.open)} open, of ${plural(cm.appealsStarted, 'appeal')} ${win}`,
      `Appeal rate ${fmtPct(cm.appealRate, 2)} of ${plural(cm.accepted, 'accepted transaction')}`],
    trend: bk((b) => (b.accepted > 0 ? b.appeals / b.accepted : null)), trendKind: 'time', trendFmt: 'pct', trendLabel: 'Appeals per accepted transaction, per period',
  } : { value: null, note: cm ? `No transaction accepted ${win} yet.` : 'Waiting for the consensus scan.' });

  // 8. Leader diversity
  card('leader', cm && cm.leaderSlots > 0 ? {
    value: cm.leaderNakamoto, display: plural(cm.leaderNakamoto, 'validator'), sampleOk: cm.leaderSlots >= MIN_SAMPLE.leader,
    secondary: [`${plural(cm.leaderSlots, 'leader slot')} across ${plural(cm.leaderValidators, 'validator')} ${win}`,
      `Busiest leader: ${fmtPct(cm.leaderTopShare)} of slots`],
    noTrend: 'Not tracked over time: a window holds too few slots per period to rank leaders.',
  } : { value: null, note: cm ? `No leader activation ${win} yet.` : 'Waiting for the consensus scan.' });

  // 9. Fees (research)
  const F = RESEARCH.fees;
  card('fees', { value: F.covered / F.sends, display: `${F.covered} of ${F.sends}`,
    secondary: [`Each leader attempt predicted to within ${F.maxPredictionErrorPct}%`,
      `Next step: Studio's default fee preset ran 0.09% short on a web fetch (${F.studioDefaultShort} of ${F.studioDefaultProbes} probes, accepted anyway)`,
      `Next step: the no-simulation default locks ${F.staticOverLock} times a single-attempt cost`],
    noTrend: `One study so far (${F.date}, ${F.network}).` });

  // 10. Docs (research)
  const D = RESEARCH.docs; const checked = D.cliChecked + D.jsChecked + D.pyChecked; const ok = checked - D.cliFailing - D.jsMissing - D.pyMissing;
  card('docs', { value: ok / checked, display: fmtPct(ok / checked),
    secondary: [`${ok} of ${checked} documented commands and SDK methods work as written`,
      `${D.discrepancies} verified discrepancies (${D.high} high, ${D.medium} medium, ${D.low} low), each with a proposed docs patch`,
      `${D.agree} areas confirmed correct`],
    noTrend: `One audit so far (${D.date}).` });

  const scored = cards.filter((c) => c.score != null);
  const avg = (l) => (l.length ? Math.round(l.reduce((s, c) => s + c.score, 0) / l.length) : null);
  const overall = {
    score: scored.length >= 3 ? avg(scored) : null, scored: scored.length, total: cards.length,
    atGoal: cards.filter((c) => c.level.key === 'goal').length, live: avg(scored.filter((c) => c.source === 'live')), research: avg(scored.filter((c) => c.source === 'research')),
    pending: cards.filter((c) => c.score == null).map((c) => c.id),
  };
  overall.level = level(overall.score);
  return { dep: input.dep || 'bradbury', cards, overall, series, stake, consensus: cm };
}

/** One-paragraph plain-text summary (for sharing and for the page's screen-reader summary). */
export function summaryText(sc, depName = 'Bradbury') {
  const o = sc.overall;
  if (o.score == null) return `${depName}: the scorecard is still gathering data (${o.scored} of ${o.total} criteria measured so far).`;
  const top = sc.cards.filter((c) => c.level.key === 'goal').map((c) => c.title.toLowerCase());
  return `${depName} is ${o.score}% of the way to its mainnet goals across ${o.scored} measured criteria`
    + (top.length ? `, already at goal on ${top.join(', ')}.` : '.');
}
