// GenLayer Network Weather: a daily plain-English briefing for Bradbury and Clarke (chain 4221).
// Pure logic: no DOM, no fetch of its own. The same file runs in the GitHub Actions job
// (scripts/weather-report.mjs), in the browser fallback (src/weather.js) and in the node tests.
//
// Nothing here is a new decoder. It reuses:
//   * src/consensus/core.mjs  decodeLog (consensus-main and staking events), aggregate (rounds, finality, appeals,
//                              timeouts, strikes, bans), TimeIndex, createRpc, percentile, VOTE_CLASS.
//   * src/validator/core.mjs  decodeMainLog (the consensus page's decoder applied to either deployment's ConsensusMain).
//   * src/chooser/core.mjs    DEPLOYMENTS (both deployments' addresses), decodeStrikeLog + STRIKE_TOPIC (idleness
//                              strikes from any contract), epochIndex (block -> epoch), scanRange (bounded eth_getLogs).
// What this file adds: day windows, an "idle seat" count from the same replay rules, a 7-day baseline, a
// sunny / partly cloudy / cloudy / stormy rating with documented thresholds, and deterministic template text.
import * as C from '../consensus/core.mjs';
import { DEPLOYMENTS, DEP_LIST, SCAN_FLOOR, STRIKE_TOPIC, decodeStrikeLog, epochIndex, scanRange } from '../chooser/core.mjs';
import { decodeMainLog } from '../validator/core.mjs';

export { DEPLOYMENTS, DEP_LIST, SCAN_FLOOR };
export const CHAIN_ID = C.CHAIN_ID;
export const DEFAULT_RPC = C.DEFAULT_RPC;
export const REPO = 'yoyoblair333-wq/clarke-network-dashboard';
export const SITE = 'https://yoyoblair333-wq.github.io/clarke-network-dashboard/';
export const USER_AGENT = `genlayer-network-weather/1.0 (+https://github.com/${REPO}; one daily run)`;
export const VERSION = 1;
export const DAY = 86400;
export const BASELINE_DAYS = 7;
export const LEAD_SEC = 6 * 3600; // scanned before the first day, so finality of early transactions can be timed

// ------------------------------------------------------------------------------------------------
// Decoding: one entry point for every log the report reads
// ------------------------------------------------------------------------------------------------
const STAKING_TOPICS = Object.keys(C.TOPICS.staking); // ValidatorBannedIdleness, EpochAdvance
export const FILTERS = {
  consensus: { address: DEP_LIST.flatMap((d) => [d.main, d.staking]), topics: [[...Object.keys(C.TOPICS.main), ...STAKING_TOPICS]] },
  strikes: { topics: [[STRIKE_TOPIC]] }, // from any contract, as the chooser reads them (Clarke's slashing contract is not documented)
};

/**
 * Raw eth_getLogs entry -> compact consensus event (the consensus page's shape) with `dep`, or null.
 * Staking events of Clarke go through the consensus page's decoder under Bradbury's staking address: both
 * deployments share the staking ABI (the chooser decodes both with one topic table). Strikes get `dep` later.
 */
export function decodeWeatherLog(log) {
  const address = (log.address || '').toLowerCase();
  const t0 = log.topics?.[0];
  if (t0 === STRIKE_TOPIC) {
    const s = decodeStrikeLog(log); if (!s) return null;
    const ts = log.blockTimestamp ? parseInt(log.blockTimestamp, 16) : null;
    const base = { b: s.b, i: s.i, tx: s.tx || '', a: s.v || '', c: '', src: s.src, dep: null };
    if (Number.isFinite(ts) && ts > 0) base.ts = ts;
    return s.e === 'Strike' ? { ...base, e: 'Strike', d: [s.epochField, s.type] } : { ...base, e: 'Undecoded', d: ['Strike', s.why] };
  }
  if (DEP_LIST.some((d) => d.main === address)) return decodeMainLog(log);
  const stk = DEP_LIST.find((d) => d.staking === address);
  if (stk && STAKING_TOPICS.includes(t0)) { const ev = C.decodeLog({ ...log, address: C.ADDR.staking }); return ev ? { ...ev, dep: stk.key } : null; }
  return null;
}

/**
 * Give each strike a deployment. A strike from Bradbury's documented slashing contract is Bradbury's (the
 * consensus page's rule). Any other strike belongs to the deployment whose validators include the struck address
 * (validator wallets are not shared between deployments: research/three-deployments, as in the chooser).
 * `members` optionally adds addresses per deployment from the staking views. Returns the number left unattributed.
 */
export function attributeStrikes(events, members = {}) {
  const sets = Object.fromEntries(DEP_LIST.map((d) => [d.key, new Set(members[d.key] || [])]));
  for (const ev of events) {
    const s = ev.dep && sets[ev.dep]; if (!s) continue;
    if (ev.a) s.add(ev.a); if (ev.c && ev.e === 'ValRepl') s.add(ev.c);
    if ((ev.e === 'Proposed' || ev.e === 'Appeal') && Array.isArray(ev.d)) for (const a of ev.d) s.add(a);
  }
  let unattributed = 0;
  for (const ev of events) {
    if (ev.e !== 'Strike' || ev.dep) continue;
    if (ev.src === C.ADDR.slashing) { ev.dep = 'bradbury'; continue; }
    const hits = DEP_LIST.filter((d) => sets[d.key].has(ev.a));
    if (hits.length === 1) ev.dep = hits[0].key; else unattributed++;
  }
  return unattributed;
}

// ------------------------------------------------------------------------------------------------
// Days
// ------------------------------------------------------------------------------------------------
export const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
export const utcDate = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);
export const dayStart = (date) => Date.parse(`${date}T00:00:00Z`) / 1000;
export const addDays = (date, n) => utcDate(dayStart(date) + n * DAY);
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "Wednesday, December 2" (UTC, locale-independent so the text is the same everywhere). */
export function longDate(date) { const d = new Date(dayStart(date) * 1000); return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`; }
const hhmm = (ts) => new Date(ts * 1000).toISOString().slice(11, 16);

/**
 * The windows one run reports on: the report window itself and the BASELINE_DAYS windows before it.
 * Daily mode: UTC calendar days ending with `date`. Rolling mode (browser fallback): 24-hour windows ending at `endTs`.
 */
export function windowsFor({ date = null, endTs = null, days = BASELINE_DAYS }) {
  const end = date ? dayStart(date) + DAY : endTs;
  const out = [];
  for (let k = days; k >= 0; k--) { const toTs = end - k * DAY; out.push({ fromTs: toTs - DAY, toTs, date: utcDate(toTs - DAY), current: k === 0 }); }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Metrics for one deployment and one window
// ------------------------------------------------------------------------------------------------
const ratio = (n, d) => (d > 0 ? n / d : null);
const VCLASS = (t) => C.VOTE_CLASS[t] || 'other';

/**
 * Seats in rounds that closed inside the window, replayed with the consensus page's rules (a round starts at
 * TransactionReceiptProposed or AppealStarted, ValidatorReplaced swaps a seat, the round closes on the VoteRevealed
 * with isLastVote). A seat is idle when its holder revealed a timeout vote or revealed nothing before the close.
 */
export function seatStats(events, { time, fromTs, toTs }) {
  const rounds = new Map(); const per = new Map();
  let seats = 0; let noReveal = 0; let timeoutSeat = 0; let closed = 0;
  for (const ev of events) {
    if (!ev.tx) continue;
    if (ev.e === 'Proposed' || ev.e === 'Appeal') { rounds.set(ev.tx, { seated: new Set(ev.d || []), votes: new Map(), done: false }); continue; }
    const r = rounds.get(ev.tx); if (!r || r.done) continue;
    if (ev.e === 'ValRepl') { r.seated.delete(ev.a); r.seated.add(ev.c); continue; }
    if (ev.e !== 'Revealed') continue;
    r.votes.set(ev.a, VCLASS(ev.d[0]));
    if (!ev.d[1]) continue;
    r.done = true;
    const ts = ev.ts ?? time.estimate(ev.b);
    if (ts == null || ts < fromTs || ts >= toTs) continue;
    closed++;
    for (const a of r.seated) {
      seats++; const v = r.votes.get(a); const idle = v == null || v === 'timeout';
      if (v == null) noReveal++; else if (v === 'timeout') timeoutSeat++;
      if (idle) per.set(a, (per.get(a) || 0) + 1);
    }
  }
  const idle = noReveal + timeoutSeat;
  const counts = [...per.values()].sort((x, y) => y - x);
  return { closedRounds: closed, seats, idleSeats: idle, idleNoReveal: noReveal, idleTimeout: timeoutSeat, idleShare: ratio(idle, seats),
    idleValidators: counts.length, idleTop2Share: idle ? (counts[0] + (counts[1] || 0)) / idle : null };
}

/** Epoch facts for a window: the epoch at its end, epochs that began inside it, and the last epoch that closed. */
export function epochStats(events, { time, fromTs, toTs, scanFrom = null }) {
  const adv = events.filter((e) => e.e === 'Epoch' && Array.isArray(e.d)).map((e) => ({ e: 'Epoch', epoch: e.d[0], b: e.b, ts: e.ts ?? time.estimate(e.b) }));
  const E = epochIndex(adv);
  const before = adv.filter((a) => a.ts != null && a.ts < toTs);
  const started = before.filter((a) => a.ts >= fromTs).map((a) => ({ epoch: a.epoch, ts: a.ts }));
  if (!before.length) return { epochAtEnd: null, started, last: null };
  const cur = before[before.length - 1];
  const prev = adv.find((a) => a.epoch === cur.epoch - 1) || null;
  const lastEpoch = cur.epoch - 1;
  if (lastEpoch < 0) return { epochAtEnd: cur.epoch, started, last: null };
  // Strikes count in the epoch current at their block (research/three-strikes, as the chooser and profiles do).
  const lo = prev ? prev.b : (scanFrom ?? 0); const hi = cur.b;
  const strikes = events.filter((e) => e.e === 'Strike' && e.b >= lo && e.b < hi).length;
  const bans = events.filter((e) => e.e === 'Ban' && Array.isArray(e.d) && e.d[0] === lastEpoch).length;
  return { epochAtEnd: cur.epoch, started, last: { epoch: lastEpoch, strikes, bans, covered: !!prev, closedTs: cur.ts } };
}

/** Every number the report uses for one deployment and one window. `events` = that deployment's, chain order. */
export function dayMetrics(events, { time, fromTs, toTs, scanFromTs = null, scanFrom = null }) {
  const agg = C.aggregate(events, { time, fromTs, toTs, bucketSec: 3600 });
  const T = agg.totals; const seat = seatStats(events, { time, fromTs, toTs }); const ep = epochStats(events, { time, fromTs, toTs, scanFrom });
  const o = agg.appeals.outcomes;
  return {
    fromTs, toTs, partial: scanFromTs != null && scanFromTs > fromTs, events: T.events, undecoded: T.undecoded,
    newTx: T.newTx, accepted: T.accepted, finalized: T.finalized, undetermined: T.undetermined, cancelled: T.cancelled, rounds: T.rounds,
    appeals: T.appeals, appealedTx: agg.appeals.transactionsAppealed, appealRate: agg.rates.appealRate, appealsKept: o.kept, appealsChanged: o.changed, appealsOpen: o.open,
    activations: T.activations, leaderTimeouts: T.leaderTimeouts, leaderTimeoutRate: agg.rates.leaderTimeoutRate,
    reveals: T.reveals, timeoutVotes: T.timeout, timeoutRate: agg.rates.validatorTimeoutRate,
    activeValidators: agg.validators.filter((v) => v.votes > 0).length, seatedValidators: agg.validators.filter((v) => v.seats > 0).length,
    ...seat, strikes: T.strikes, bans: T.bans,
    finalityP50: agg.timing.finality.p50, finalityP90: agg.timing.finality.p90, finalityN: agg.timing.finality.n, acceptP50: agg.timing.accept.p50, untimed: agg.timing.untimed,
    epochAtEnd: ep.epochAtEnd, epochsStarted: ep.started, lastEpoch: ep.last,
    hourly: { finalized: agg.buckets.map((b) => b.finalized), rounds: agg.buckets.map((b) => b.rounds) },
    needBlocks: agg.needBlocks,
  };
}

// ------------------------------------------------------------------------------------------------
// Baseline and assessment
// ------------------------------------------------------------------------------------------------
export const TRACKED = ['finalized', 'newTx', 'rounds', 'finalityP50', 'activeValidators', 'seats', 'idleShare', 'timeoutRate', 'leaderTimeoutRate', 'leaderTimeouts', 'strikes', 'bans', 'appeals', 'undetermined'];
export const median = (a) => { const s = a.filter((x) => x != null && Number.isFinite(x)).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Median of each tracked number over the earlier windows that were fully scanned. */
export function baselineOf(prev) {
  const days = (prev || []).filter((m) => m && !m.partial);
  if (!days.length) return null;
  const out = { n: days.length };
  for (const k of TRACKED) out[k] = median(days.map((m) => m[k]));
  return out;
}

// Thresholds. A rate is only rated once it rests on enough events (MIN). "cloud" marks a change worth a look,
// "storm" a large one. With fewer than MIN_BASE_DAYS of baseline only the absolute limits apply.
export const MIN = { finalized: 20, reveals: 100, seats: 100, activations: 50, finalityN: 10, active: 5 };
export const MIN_BASE_DAYS = 3;
export const ABS = { finalitySec: [2 * 3600, 6 * 3600], timeoutRate: [0.05, 0.15], idleShare: [0.06, 0.18], leaderTimeoutRate: [0.05, 0.15], strikes: [10, 40] };

function rateSignal(k, v, b, n, minN, abs, rel) {
  if (v == null || n < minN) return null;
  if (b != null) {
    if (v > Math.max(rel.storm[0] * b, rel.storm[1])) return { k, level: 'storm', value: v, norm: b };
    if (v > Math.max(rel.cloud[0] * b, b + rel.cloud[1]) && v >= abs[0] / 2) return { k, level: 'cloud', value: v, norm: b };
    if (b > 0 && v < b * 0.6 && b - v > rel.cloud[1] / 2) return { k, level: 'good', value: v, norm: b };
    return null;
  }
  if (v > abs[1]) return { k, level: 'storm', value: v, norm: null };
  if (v > abs[0]) return { k, level: 'cloud', value: v, norm: null };
  return null;
}

/**
 * Rate one window. Returns { condition, signals, quiet } with condition one of sunny | partly | cloudy | stormy | unknown.
 * Signals are sorted most serious first; 'good' ones are kept for the text but never change the condition.
 */
export function assess(m, base) {
  if (!m) return { condition: 'unknown', signals: [], quiet: false };
  const B = base && base.n >= MIN_BASE_DAYS ? base : null;
  const sig = [];
  const quiet = m.newTx < MIN.finalized && m.finalized < MIN.finalized && (!B || (B.finalized ?? 0) < MIN.finalized);
  // Throughput
  if (B && B.finalized >= MIN.finalized) {
    const r = m.finalized / B.finalized;
    if (m.finalized === 0) sig.push({ k: 'nothingFinal', level: 'storm', value: 0, norm: B.finalized });
    else if (r < 0.2) sig.push({ k: 'throughput', level: 'storm', value: m.finalized, norm: B.finalized });
    else if (r < 0.5) sig.push({ k: 'throughput', level: 'cloud', value: m.finalized, norm: B.finalized });
  } else if (!B && m.newTx >= MIN.finalized && m.finalized === 0) sig.push({ k: 'nothingFinal', level: 'storm', value: 0, norm: null });
  // Finality
  if (m.finalityP50 != null && m.finalityN >= MIN.finalityN) {
    const b = B?.finalityP50;
    if (b != null && b > 0) {
      const r = m.finalityP50 / b;
      if (r > 2.5 && m.finalityP50 - b > 900) sig.push({ k: 'finality', level: 'storm', value: m.finalityP50, norm: b });
      else if (r > 1.5 && m.finalityP50 - b > 300) sig.push({ k: 'finality', level: 'cloud', value: m.finalityP50, norm: b });
      else if (r < 0.8 && b - m.finalityP50 > 120) sig.push({ k: 'finality', level: 'good', value: m.finalityP50, norm: b });
    } else if (m.finalityP50 > ABS.finalitySec[1]) sig.push({ k: 'finality', level: 'storm', value: m.finalityP50, norm: null });
    else if (m.finalityP50 > ABS.finalitySec[0]) sig.push({ k: 'finality', level: 'cloud', value: m.finalityP50, norm: null });
  }
  // Rates
  sig.push(rateSignal('timeouts', m.timeoutRate, B?.timeoutRate, m.reveals, MIN.reveals, ABS.timeoutRate, { storm: [4, ABS.timeoutRate[1]], cloud: [2, 0.02] }));
  sig.push(rateSignal('idle', m.idleShare, B?.idleShare, m.seats, MIN.seats, ABS.idleShare, { storm: [4, ABS.idleShare[1]], cloud: [2, 0.03] }));
  sig.push(rateSignal('leaderTimeouts', m.leaderTimeoutRate, B?.leaderTimeoutRate, m.activations, MIN.activations, ABS.leaderTimeoutRate, { storm: [4, ABS.leaderTimeoutRate[1]], cloud: [2, 0.03] }));
  // Bans and strikes
  const bb = B?.bans ?? 0;
  if (m.bans >= 5 && m.bans > 3 * bb + 2) sig.push({ k: 'bans', level: 'storm', value: m.bans, norm: B ? bb : null });
  else if (m.bans >= 1 && m.bans > 2 * bb) sig.push({ k: 'bans', level: 'cloud', value: m.bans, norm: B ? bb : null });
  if (B) {
    const sb = B.strikes ?? 0;
    if (m.strikes >= 20 && m.strikes > 4 * sb + 5) sig.push({ k: 'strikes', level: 'storm', value: m.strikes, norm: sb });
    else if (m.strikes >= 5 && m.strikes > 2 * sb + 2) sig.push({ k: 'strikes', level: 'cloud', value: m.strikes, norm: sb });
    else if (sb >= 3 && m.strikes === 0) sig.push({ k: 'strikes', level: 'good', value: 0, norm: sb });
  } else if (m.strikes >= ABS.strikes[1]) sig.push({ k: 'strikes', level: 'storm', value: m.strikes, norm: null });
  else if (m.strikes >= ABS.strikes[0]) sig.push({ k: 'strikes', level: 'cloud', value: m.strikes, norm: null });
  // Turnout
  if (B && B.activeValidators >= MIN.active) {
    const r = m.activeValidators / B.activeValidators;
    if (r < 0.5) sig.push({ k: 'turnout', level: 'storm', value: m.activeValidators, norm: B.activeValidators });
    else if (r < 0.8) sig.push({ k: 'turnout', level: 'cloud', value: m.activeValidators, norm: B.activeValidators });
    else if (m.activeValidators - B.activeValidators >= Math.max(2, 0.1 * B.activeValidators)) sig.push({ k: 'turnout', level: 'good', value: m.activeValidators, norm: B.activeValidators });
  }
  // Undetermined
  if (m.undetermined >= 5 && m.undetermined > 2 * (B?.undetermined ?? 0) + 3) sig.push({ k: 'undetermined', level: 'cloud', value: m.undetermined, norm: B ? B.undetermined : null });

  const ORDER = { storm: 0, cloud: 1, good: 2 };
  const signals = sig.filter(Boolean).sort((x, y) => ORDER[x.level] - ORDER[y.level]);
  const storms = signals.filter((s) => s.level === 'storm').length; const clouds = signals.filter((s) => s.level === 'cloud').length;
  const condition = storms ? 'stormy' : clouds >= 2 ? 'cloudy' : clouds === 1 ? 'partly' : 'sunny';
  return { condition, signals, quiet };
}
export const CONDITION = { sunny: 'Sunny', partly: 'Partly cloudy', cloudy: 'Cloudy', stormy: 'Stormy', unknown: 'No reading' };
export const SEVERITY = { unknown: -1, sunny: 0, partly: 1, cloudy: 2, stormy: 3 };

// ------------------------------------------------------------------------------------------------
// Words: numbers, durations and comparisons, the same in every browser and in node
// ------------------------------------------------------------------------------------------------
export const num = (n, d = 0) => (n == null || !Number.isFinite(n) ? '–' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }));
const SMALL = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** Counts up to ten as words, larger ones as digits with separators (how a reporter writes them). */
export const count = (n) => (Number.isInteger(n) && n >= 0 && n <= 10 ? SMALL[n] : num(n));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
export function pct(r) { if (r == null) return '–'; const p = r * 100; if (p === 0) return '0%'; if (p < 0.1) return 'under 0.1%'; return `${p < 10 ? String(Math.round(p * 10) / 10) : num(Math.round(p))}%`; }
/** 45 seconds · 31 minutes · 1.5 hours · 2 hours */
export function dur(sec) {
  if (sec == null || !Number.isFinite(sec)) return '–';
  if (sec < 90) { const s = Math.round(sec); return `${s} second${s === 1 ? '' : 's'}`; }
  if (sec < 5400) { const m = Math.round(sec / 60); return `${m} minute${m === 1 ? '' : 's'}`; }
  const h = Math.round(sec / 360) / 10; return `${num(h, Number.isInteger(h) ? 0 : 1)} hour${h === 1 ? '' : 's'}`;
}
/** Relative change in words: 'flat' within ±10%, else percent or 'n times'. */
export function change(v, b) {
  if (v == null || b == null) return null;
  if (b === 0) return v === 0 ? { dir: 'flat', words: 'unchanged' } : { dir: 'up', words: 'up from zero' };
  const r = v / b;
  if (Math.abs(r - 1) < 0.1) return { dir: 'flat', words: 'about level', r };
  if (r >= 2) return { dir: 'up', words: r >= 2.95 && r < 3.05 ? 'three times' : r < 2.05 ? 'twice' : `${num(r, 1)} times`, r };
  return { dir: r > 1 ? 'up' : 'down', words: `${Math.round(Math.abs(r - 1) * 100)}%`, r };
}

// Deterministic variety: a small hash of (date, deployment, slot) picks one of several phrasings, so the same day
// always reads the same, neighbouring days read differently, and two slots in one report rarely echo each other.
export function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const pick = (seed, slot, arr) => arr[hash(`${seed}|${slot}`) % arr.length];
const fill = (t, v) => t.replace(/\{(\w+)\}/g, (_, k) => (v[k] == null ? '' : String(v[k])));

// ------------------------------------------------------------------------------------------------
// Sentences for one deployment
// ------------------------------------------------------------------------------------------------
/** Short phrases for a signal, used in the lead and in "also" sentences. Aggregates only, never a validator. */
export function signalPhrase(s) {
  const n = s.norm;
  const np = (f) => (n == null ? '' : n === 0 ? ' (usually none)' : ` (norm ${f(n)})`);
  switch (s.k) {
    case 'nothingFinal': return 'no transactions reached finality';
    case 'throughput': return `finalized transactions fell to ${num(s.value)}, against a norm of ${num(n)}`;
    case 'finality': return s.level === 'good' ? `finality quickened to ${dur(s.value)}${n != null ? ` from a norm of ${dur(n)}` : ''}` : `finality slowed to ${dur(s.value)}${n != null ? ` from a norm of ${dur(n)}` : ''}`;
    case 'timeouts': return s.level === 'good' ? `vote timeouts eased to ${pct(s.value)} of votes` : `vote timeouts rose to ${pct(s.value)} of votes${np(pct)}`;
    case 'idle': return s.level === 'good' ? `idle seats dropped to ${pct(s.value)}` : `${pct(s.value)} of committee seats went idle${np(pct)}`;
    case 'leaderTimeouts': return s.level === 'good' ? `leader timeouts eased to ${pct(s.value)} of activations` : `leader timeouts reached ${pct(s.value)} of activations${np(pct)}`;
    case 'bans': return `${count(s.value)} idleness ban${s.value === 1 ? ' was' : 's were'} issued${n ? ` (norm ${num(n, 1)})` : ''}`;
    case 'strikes': return s.level === 'good' ? 'no idleness strikes were recorded' : `idleness strikes climbed to ${num(s.value)}${np(num)}`;
    case 'turnout': return s.level === 'good' ? `turnout grew to ${num(s.value)} voting validators` : `only ${num(s.value)} validators voted, against a norm of ${num(n)}`;
    case 'undetermined': return `${num(s.value)} transactions ended undetermined`;
    default: return '';
  }
}

const idleSpread = (m) => (m.idleValidators === 1 ? 'all with one validator' : m.idleValidators >= 3 && m.idleTop2Share >= 0.75 ? `mostly with two of the ${count(m.idleValidators)} validators involved` : `spread across ${count(m.idleValidators)} validators`);

/** Day-over-day: the two clearest moves among throughput, finality, turnout and idle seats, or a calm line. */
function dodSentence(m, y, seed, mentioned = new Set(), condition = 'sunny') {
  if (!y || y.partial) return null;
  const skip = (k) => mentioned.has(k);
  const moves = [];
  const c1 = change(m.finalized, y.finalized);
  if (c1 && c1.dir !== 'flat' && Math.max(m.finalized, y.finalized) >= MIN.finalized && !skip('throughput') && !skip('nothingFinal')) {
    const t = c1.r == null ? 'throughput picked up from zero' : c1.r >= 2 ? `throughput reached ${c1.words} yesterday's level` : `throughput ${c1.dir === 'up' ? 'rose' : 'fell'} ${c1.words}`;
    moves.push({ w: Math.abs(Math.log((m.finalized + 1) / (y.finalized + 1))), t });
  }
  if (m.finalityP50 != null && y.finalityP50 != null && !skip('finality')) { const c = change(m.finalityP50, y.finalityP50); if (c && c.dir !== 'flat' && Math.abs(m.finalityP50 - y.finalityP50) >= 120) moves.push({ w: Math.abs(Math.log(m.finalityP50 / y.finalityP50)), t: `finality was ${c.dir === 'up' ? 'slower' : 'faster'} (${dur(m.finalityP50)} against ${dur(y.finalityP50)})` }); }
  const dv = m.activeValidators - y.activeValidators; if (Math.abs(dv) >= 2 && !skip('turnout')) moves.push({ w: Math.abs(dv) / Math.max(1, y.activeValidators), t: `${plural(Math.abs(dv), 'validator')} ${dv > 0 ? 'joined' : 'dropped out of'} the voting` });
  if (m.idleShare != null && y.idleShare != null && Math.abs(m.idleShare - y.idleShare) >= 0.01 && m.seats >= MIN.seats && !skip('idle')) moves.push({ w: Math.abs(m.idleShare - y.idleShare) * 10, t: `idle seats went from ${pct(y.idleShare)} to ${pct(m.idleShare)}` });
  if (!moves.length) return condition !== 'sunny' ? null : pick(seed, 'dodflat', ['Day over day, very little changed.', 'Next to yesterday, the readings barely moved.', 'It looked much like yesterday.']);
  moves.sort((a, b) => b.w - a.w);
  const parts = moves.slice(0, 2).map((x) => x.t);
  return `${pick(seed, 'dod', ['Since yesterday, ', 'Against yesterday, ', 'Compared with yesterday, '])}${parts.join(', and ')}.`;
}

/**
 * The briefing for one deployment: { headline, lead, sentences[] }. Every sentence is short, built only from the
 * numbers in `m`, `base` and `y`, and chosen deterministically from a few phrasings by the seed.
 */
export function depBriefing(name, m, base, y, a, seed) {
  if (!m) {
    return { headline: `No reading for ${name}`, lead: `No reading for ${name} this time.`, sentences: [`No reading for ${name} this time: its consensus events could not be read, so there is nothing to rate.`] };
  }
  const B = base && base.n >= MIN_BASE_DAYS ? base : null;
  const S = []; const top = a.signals.filter((s) => s.level !== 'good');
  const good = a.signals.filter((s) => s.level === 'good');
  const V = { D: name };
  // 1. Lead
  let lead;
  if (a.quiet) {
    lead = m.newTx === 0 && m.rounds === 0
      ? pick(seed, 'quiet0', [`${name} was still: no transactions were submitted.`, `Calm air over ${name}, with no transactions at all.`])
      : pick(seed, 'quiet', [`${name} had a quiet day, with ${plural(m.newTx, 'new transaction')}.`, `Light traffic on ${name}: ${plural(m.newTx, 'new transaction')} all day.`]);
  } else if (a.condition === 'sunny') lead = fill(pick(seed, 'sunny', ['Clear skies over {D}.', '{D} had a bright, steady day.', 'Fair weather on {D}, with nothing out of the ordinary.', 'A calm, sunny day on {D}.']), V);
  else if (a.condition === 'partly') lead = `${pick(seed, 'partly', [`Mostly fair on ${name}, with one patch of cloud`, `Sun with a passing cloud on ${name}`, `A fair day on ${name}, with one thing to watch`])}: ${signalPhrase(top[0])}.`;
  else if (a.condition === 'cloudy') lead = `${pick(seed, 'cloudy', [`Clouds over ${name}`, `A grey day on ${name}`, `Overcast on ${name}`])}: ${signalPhrase(top[0])}, and ${signalPhrase(top[1])}.`;
  else lead = `${pick(seed, 'stormy', [`Stormy on ${name}`, `Rough weather on ${name}`, `A storm passed over ${name}`])}: ${signalPhrase(top[0])}.`;
  S.push(lead);
  const used = new Set(a.condition === 'cloudy' ? top.slice(0, 2).map((s) => s.k) : top.slice(0, 1).map((s) => s.k));

  // Body sentences: a topic with its own signal is told in the signal's words, once.
  const sigOf = (...ks) => top.find((x) => ks.includes(x.k) && !used.has(x.k));
  const told = (x) => { used.add(x.k); return `${cap(signalPhrase(x))}.`; };
  // 2. Throughput
  const tpSig = sigOf('throughput', 'nothingFinal');
  if (tpSig) S.push(told(tpSig));
  else if (!used.has('throughput') && !used.has('nothingFinal') && (m.finalized > 0 || m.newTx > 0)) {
    const c = B ? change(m.finalized, B.finalized) : null;
    const F = num(m.finalized);
    if (c && B.finalized >= MIN.finalized) {
      const cmp = Math.abs(m.finalized - B.finalized) <= Math.max(1, 0.02 * B.finalized) ? `matching the weekly norm of ${num(B.finalized)}` : c.dir === 'flat' ? pick(seed, 'tpflat', [`right in line with the 7-day norm of ${num(B.finalized)}`, `close to the weekly norm of ${num(B.finalized)}`, `about level with the week (${num(B.finalized)})`])
        : c.words === 'twice' || c.words.includes('times') ? `${c.words} the weekly norm of ${num(B.finalized)}` : `${c.words} ${c.dir === 'up' ? 'above' : 'below'} the weekly norm of ${num(B.finalized)}`;
      S.push(pick(seed, 'tp', [`It finalized ${F} transactions, ${cmp}.`, `Throughput came to ${F} finalized transactions, ${cmp}.`, `Finalized transactions came to ${F}, ${cmp}.`]));
    } else S.push(m.finalized === m.newTx && m.finalized > 1 ? `All ${count(m.newTx)} submitted transactions reached finality.` : m.finalized <= 10 ? `${cap(plural(m.finalized, 'transaction'))} reached finality, out of ${num(m.newTx)} submitted.` : `It finalized ${num(m.finalized)} of ${num(m.newTx)} submitted transactions.`);
  }
  // 3. Finality
  const fSig = sigOf('finality');
  if (fSig) S.push(told(fSig));
  else if (!used.has('finality') && m.finalityP50 != null && m.finalityN > 0) {
    const b = B?.finalityP50; const c = b != null ? change(m.finalityP50, b) : null;
    const D = dur(m.finalityP50);
    let t;
    if (!c) t = pick(seed, 'fin0', [`The median trip from submission to finality took ${D}.`, `Half of all transactions were final within ${D}.`]);
    else if (c.dir === 'flat' || Math.abs(m.finalityP50 - b) < 120) t = pick(seed, 'fin', [`Median finality held at ${D}, the usual pace.`, `Half of all transactions were final within ${D}, as usual.`, `Finality kept its normal rhythm at ${D}.`]);
    else if (c.dir === 'down') t = `Finality ran faster than usual: ${D} at the median, against ${dur(b)}.`;
    else t = `Finality was a little slower at ${D}, against a norm of ${dur(b)}.`;
    S.push(t);
  }
  // 4. Turnout
  const tSig = sigOf('turnout');
  if (tSig) S.push(told(tSig));
  else if (!used.has('turnout') && m.activeValidators > 0) {
    const dv = y && !y.partial ? m.activeValidators - y.activeValidators : null;
    const tail = dv == null ? `across ${num(m.seats)} committee seats` : dv === 0 ? 'the same as yesterday' : `${count(Math.abs(dv))} ${dv > 0 ? 'more' : 'fewer'} than yesterday`;
    const nv = count(m.activeValidators);
    S.push(pick(seed, 'turn', m.activeValidators <= 10 ? [`${cap(nv)} validators cast votes, ${tail}.`, `Turnout: ${nv} validators voted, ${tail}.`, `${cap(nv)} validators took part in voting, ${tail}.`] : [`Turnout: ${nv} validators voted, ${tail}.`, `Votes came from ${nv} validators, ${tail}.`, `In all, ${nv} validators cast votes, ${tail}.`]));
  }
  // 5. Idle seats
  const iSig = sigOf('idle');
  if (iSig) { used.add('idle'); S.push(`Idle seats rose to ${pct(m.idleShare)} (${num(m.idleSeats)} of ${num(m.seats)}${iSig.norm == null ? '' : iSig.norm === 0 ? ', usually none' : `, norm ${pct(iSig.norm)}`}), ${idleSpread(m)}.`); }
  else if (!used.has('idle') && m.seats > 0) {
    if (m.idleSeats === 0) S.push(pick(seed, 'idle0', ['Every committee seat delivered a vote.', 'Not one committee seat sat idle.']));
    else {
      const spread = idleSpread(m);
      const share = pct(m.idleShare);
      S.push(pick(seed, 'idle', [`Of ${num(m.seats)} committee seats, ${count(m.idleSeats)} went idle (${share}), ${spread}.`, `Idle seats came to ${count(m.idleSeats)} of ${num(m.seats)}, or ${share}, ${spread}.`, `Just ${share} of seats went idle (${count(m.idleSeats)} of ${num(m.seats)}), ${spread}.`].slice(0, m.idleShare != null && m.idleShare < 0.03 ? 3 : 2)));
    }
  }
  // 6. Epoch: strikes and bans
  const L = m.lastEpoch;
  if (L && !used.has('bans')) {
    const bans = L.bans === 0 ? 'no bans' : plural(L.bans, 'ban');
    if (!L.covered) S.push(`Epoch ${L.epoch} closed with at least ${plural(L.strikes, 'idleness strike')} in the scanned blocks and ${bans}.`);
    else if (L.strikes === 0 && L.bans === 0) S.push(pick(seed, 'ep0', [`Epoch ${L.epoch} closed clean: no idleness strikes, no bans.`, `The last full epoch, ${L.epoch}, ended without a single strike or ban.`]));
    else S.push(pick(seed, 'ep', [`Epoch ${L.epoch} closed with ${plural(L.strikes, 'idleness strike')} and ${bans}.`, `The last full epoch, ${L.epoch}, logged ${plural(L.strikes, 'idleness strike')} and ${bans}.`]));
  } else if (!L && !used.has('strikes') && !used.has('bans')) {
    S.push(m.strikes || m.bans ? `The day logged ${plural(m.strikes, 'idleness strike')} and ${m.bans ? plural(m.bans, 'ban') : 'no bans'}.` : 'No idleness strikes or bans were logged.');
  }
  if (m.epochsStarted.length) { const e = m.epochsStarted[m.epochsStarted.length - 1]; S.push(m.epochsStarted.length === 1 ? `Epoch ${e.epoch} began at ${hhmm(e.ts)} UTC.` : `${cap(count(m.epochsStarted.length))} epochs began; the latest, ${e.epoch}, at ${hhmm(e.ts)} UTC.`); }
  // 7. Appeals
  if (m.appeals === 0) S.push(pick(seed, 'ap0', ['No appeals were filed.', 'Not a single result was appealed.', 'The appeal desk had a day off.']));
  else {
    const parts = []; if (m.appealsKept) parts.push(`${count(m.appealsKept)} kept the original result`); if (m.appealsChanged) parts.push(`${count(m.appealsChanged)} changed it`); if (m.appealsOpen) parts.push(`${count(m.appealsOpen)} ${m.appealsOpen === 1 ? 'is' : 'are'} still open`);
    const rate = m.appealRate != null && m.accepted >= MIN.finalized ? ` (${pct(m.appealRate)} of accepted transactions)` : '';
    if (m.appeals === 1) S.push(`One appeal was started${rate}, and ${m.appealsKept ? 'the original result stood' : m.appealsChanged ? 'it changed the result' : 'it is still open'}.`);
    else S.push(`${cap(plural(m.appeals, 'appeal'))} were started${rate}${parts.length ? `: ${parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0]}` : ''}.`);
  }
  // 8. Other signals not yet mentioned, then one bright spot
  const rest = top.filter((s) => !used.has(s.k));
  if (rest.length === 1) S.push(`${pick(seed, 'also1', ['Also worth a look: ', 'One more thing stood out: ', 'Keep an eye on this too: '])}${signalPhrase(rest[0])}.`);
  else if (rest.length) { S.push(`${cap(count(rest.length))} more things stood out.`); for (const x of rest) S.push(`${cap(signalPhrase(x))}.`); }
  const mentioned = new Set([...used, ...rest.map((x) => x.k)]);
  const bright = good.find((s) => s.k !== 'finality' || used.has('finality')) || good[0];
  if (bright && a.condition !== 'sunny') S.push(`${pick(seed, 'bright', ['A bright spot: ', 'On the plus side, ', 'Some good news: '])}${signalPhrase(bright)}.`);
  else if (bright && a.condition === 'sunny' && bright.k !== 'finality') S.push(`${cap(signalPhrase(bright))}.`);
  // 9. Day over day
  const d = dodSentence(m, y, seed, mentioned, a.condition); if (d) S.push(d);
  // 10. Data notes
  if (m.partial) S.push('This day was only partly scanned, so its counts are a floor.');
  if (m.untimed > 0 && m.finalityN + m.untimed > 0 && m.untimed / (m.finalityN + m.untimed) > 0.2) S.push(`Finality times cover ${num(m.finalityN)} of ${num(m.finalityN + m.untimed)} finalized transactions.`);
  if (!B) S.push(base && base.n ? `The weekly baseline is still building (${plural(base.n, 'earlier day')}), so only fixed limits were checked.` : 'There is no earlier day to compare with yet, so only fixed limits were checked.');

  const facts = [m.finalized != null ? `${num(m.finalized)} finalized` : null, m.finalityP50 != null ? `finality ${dur(m.finalityP50)}` : null, m.idleShare != null ? `${pct(m.idleShare)} idle seats` : null].filter(Boolean).join(' · ');
  return { headline: `${CONDITION[a.condition]} on ${name}`, facts, lead, sentences: S };
}

// ------------------------------------------------------------------------------------------------
// Speech: the same sentences, made comfortable to hear
// ------------------------------------------------------------------------------------------------
export function toSpeech(t) {
  return String(t)
    .replace(/\s*·\s*/g, ', ')
    .replace(/;/g, ',')
    .replace(/under 0\.1%/g, 'under a tenth of a percent')
    .replace(/(\d)%/g, '$1 percent')
    .replace(/\b7-day\b/g, 'seven-day')
    .replace(/\b0(\d):(\d{2}) UTC/g, '$1:$2 UTC')
    .replace(/\(norm ([^)]*)\)/g, '(against a norm of $1)')
    .replace(/, norm ([^),]*)\)/g, ', against a norm of $1)')
    .replace(/\s*\(([^)]*)\)/g, ', $1,')
    .replace(/–/g, ' to ')
    .replace(/,(\s*,)+/g, ',')
    .replace(/,\s*([.:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// ------------------------------------------------------------------------------------------------
// The report
// ------------------------------------------------------------------------------------------------
const KEEP = ['partial', 'newTx', 'accepted', 'finalized', 'undetermined', 'cancelled', 'rounds', 'appeals', 'appealedTx', 'appealRate', 'appealsKept', 'appealsChanged', 'appealsOpen',
  'activations', 'leaderTimeouts', 'leaderTimeoutRate', 'reveals', 'timeoutVotes', 'timeoutRate', 'activeValidators', 'seatedValidators', 'closedRounds', 'seats', 'idleSeats', 'idleNoReveal', 'idleTimeout',
  'idleShare', 'idleValidators', 'idleTop2Share', 'strikes', 'bans', 'finalityP50', 'finalityP90', 'finalityN', 'acceptP50', 'untimed', 'epochAtEnd', 'epochsStarted', 'lastEpoch', 'hourly', 'events', 'undecoded'];
const slim = (m) => (m ? Object.fromEntries(KEEP.map((k) => [k, m[k] ?? null])) : null);
const roundNums = (o) => (o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1e6) / 1e6 : v])) : null);

/**
 * Build the report for one window. `perDep[dep] = [metrics of the BASELINE_DAYS earlier windows (oldest first,
 * null where missing)..., metrics of this window (or null when it could not be read)]`.
 */
export function buildReport({ date, fromTs, toTs, mode = 'daily', perDep, views = {}, generatedAt, source = 'github-actions', coverage = {}, notes = [] }) {
  const seedBase = mode === 'daily' ? date : `${date}r`;
  const deployments = {};
  for (const d of DEP_LIST) {
    const list = perDep[d.key] || [];
    const m = list.length ? list[list.length - 1] : null;
    const prev = list.slice(0, -1);
    const base = baselineOf(prev);
    const y = prev.length ? prev[prev.length - 1] : null;
    const a = assess(m, base);
    const text = depBriefing(d.name, m, base, y, a, `${seedBase}|${d.key}`);
    deployments[d.key] = {
      name: d.name, condition: a.condition, quiet: a.quiet, signals: a.signals.map(roundNums),
      metrics: roundNums(slim(m)), baseline: roundNums(base), yesterday: roundNums(slim(y) && { ...slim(y), hourly: undefined, epochsStarted: undefined }),
      views: views[d.key] || null, text: { ...text, speech: text.sentences.map(toSpeech) },
    };
  }
  const deps = DEP_LIST.map((d) => deployments[d.key]);
  const read = deps.filter((x) => x.condition !== 'unknown');
  const worst = read.length ? read.reduce((w, x) => (SEVERITY[x.condition] > SEVERITY[w.condition] ? x : w)) : null;
  const condition = worst ? worst.condition : 'unknown';
  let headline;
  if (!read.length) headline = 'No reading today';
  else if (deps.every((x) => x.condition === deps[0].condition)) headline = `${CONDITION[condition]} over ${[...DEP_LIST].reverse().map((d) => d.name).join(' and ')}`;
  else { const sorted = [...deps].reverse().sort((x, y) => SEVERITY[y.condition] - SEVERITY[x.condition]); headline = `${CONDITION[sorted[0].condition]} on ${sorted[0].name}, ${CONDITION[sorted[1].condition].toLowerCase()} on ${sorted[1].name}`; }
  const order = [...DEP_LIST].reverse().sort((x, y) => SEVERITY[deployments[y.key].condition] - SEVERITY[deployments[x.key].condition]).map((d) => d.key);
  const when = mode === 'daily' ? longDate(date) : 'the last 24 hours';
  const intro = mode === 'daily' ? `Here is the GenLayer network weather for ${when}, in UTC.` : 'Here is the GenLayer network weather for the last 24 hours.';
  const outro = 'That was the network weather. Thanks for listening.';
  return {
    v: VERSION, kind: mode, date, fromTs, toTs, chainId: CHAIN_ID, generatedAt, source, condition, headline,
    order, intro, outro, speech: [toSpeech(intro), `${headline}.`, ...order.flatMap((k) => deployments[k].text.speech), outro],
    deployments, coverage, notes,
  };
}

/** One archive row per day, small enough to draw a year of trend lines from a single file. */
export function indexRow(r) {
  const deps = {};
  for (const d of DEP_LIST) {
    const x = r.deployments[d.key]; const m = x?.metrics;
    deps[d.key] = { condition: x?.condition ?? 'unknown', finalized: m?.finalized ?? null, finalityP50: m?.finalityP50 ?? null, activeValidators: m?.activeValidators ?? null,
      idleShare: m?.idleShare ?? null, timeoutRate: m?.timeoutRate ?? null, strikes: m?.strikes ?? null, bans: m?.bans ?? null, appeals: m?.appeals ?? null, partial: !!m?.partial };
  }
  return { date: r.date, condition: r.condition, headline: r.headline, backfilled: !!r.backfilled, deps };
}
export const INDEX_MAX = 400;
export function mergeIndex(index, row) {
  const days = (index?.days || []).filter((d) => d.date !== row.date);
  days.push(row); days.sort((x, y) => (x.date < y.date ? 1 : -1));
  return { v: VERSION, updated: row.date > (index?.updated || '') ? row.date : index?.updated || row.date, days: days.slice(0, INDEX_MAX) };
}

// ------------------------------------------------------------------------------------------------
// Reading the chain (shared by the daily job and the browser fallback)
// ------------------------------------------------------------------------------------------------
/** Smallest block whose timestamp is >= ts, by bisection on block headers (cached in `time`). */
export async function blockAtOrAfter(getTime, ts, lo, hi) {
  if ((await getTime(lo)) >= ts) return lo;
  if ((await getTime(hi)) < ts) return hi + 1;
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if ((await getTime(mid)) >= ts) hi = mid; else lo = mid; }
  return hi;
}

/**
 * Scan everything the report needs and compute metrics for each window.
 * rpc: createRpc() client. windows: windowsFor(). Hooks: onPhase(text, pct?).
 * Returns { perDep, head, headTs, scanFrom, scanFromTs, counts, unattributed, logsCarryTimestamps, errors }.
 */
export async function collect(rpc, { windows, onPhase = () => {}, tsBudget = 1500, readViews = null } = {}) {
  const time = new C.TimeIndex();
  const counts = { rawLogs: 0, events: 0, undecoded: 0, headerReads: 0 };
  const getTime = async (n) => {
    const k = time.exact(n); if (k != null) return k;
    const b = await rpc.call('eth_getBlockByNumber', ['0x' + n.toString(16), false]);
    const ts = b && parseInt(b.timestamp, 16); if (!Number.isFinite(ts)) throw new Error(`block ${n}: no timestamp`);
    counts.headerReads++; time.set(n, ts); return ts;
  };
  onPhase('reading the chain head');
  const head = parseInt(await rpc.call('eth_blockNumber', []), 16);
  if (!Number.isFinite(head)) throw new Error('eth_blockNumber: unexpected answer');
  const headTs = await getTime(head);
  const wantFromTs = windows[0].fromTs - LEAD_SEC;
  const lastTo = windows[windows.length - 1].toTs;
  onPhase('finding the first block of the week');
  const scanFrom = await blockAtOrAfter(getTime, wantFromTs, SCAN_FLOOR, head);
  const scanFromTs = scanFrom <= head ? await getTime(Math.min(scanFrom, head)) : headTs;
  const scanTo = lastTo >= headTs ? head : Math.min(head, (await blockAtOrAfter(getTime, lastTo, scanFrom, head)) + 50);
  const events = []; let stamped = 0; let seen = 0;
  const ingest = (logs) => {
    counts.rawLogs += logs.length;
    for (const l of logs) { const ev = decodeWeatherLog(l); if (!ev) continue; seen++; if (ev.ts != null) { time.set(ev.b, ev.ts); delete ev.ts; stamped++; } events.push(ev); }
  };
  const span = Math.max(1, scanTo - scanFrom + 1);
  if (scanFrom <= scanTo) {
    await scanRange(rpc, { from: scanFrom, to: scanTo, filter: FILTERS.consensus, onChunk: async ({ to, logs }) => { ingest(logs); if (logs.length && !logs[0].blockTimestamp) await getTime(to); onPhase('reading consensus events', Math.round((80 * (to - scanFrom + 1)) / span)); } });
    await scanRange(rpc, { from: scanFrom, to: scanTo, filter: FILTERS.strikes, size: 20000, onChunk: ({ to, logs }) => { ingest(logs); onPhase('reading idleness strikes', 80 + Math.round((10 * (to - scanFrom + 1)) / span)); } });
  }
  C.sortEvents(events);
  counts.events = events.length; counts.undecoded = events.filter((e) => e.e === 'Undecoded').length;
  const logsCarryTimestamps = seen ? stamped === seen : null;
  let views = {};
  if (readViews) { onPhase('reading validator status'); try { views = await readViews(); } catch { views = {}; } }
  const members = Object.fromEntries(Object.entries(views).map(([k, v]) => [k, v?.members || []]));
  const unattributed = attributeStrikes(events, members);
  const byDep = Object.fromEntries(DEP_LIST.map((d) => [d.key, events.filter((e) => e.dep === d.key)]));
  // Without timestamps in the logs, anchor block times at most an hour apart before placing events in days.
  if (!logsCarryTimestamps) {
    let n = 0;
    for (;;) { const g = time.widestGap(scanFrom, scanTo); if (!g || g.gap <= 3600 || n >= 400) break; onPhase('placing blocks in time'); await getTime(g.mid); n++; }
  }
  const compute = () => Object.fromEntries(DEP_LIST.map((d) => [d.key, windows.map((w) => dayMetrics(byDep[d.key], { time, fromTs: w.fromTs, toTs: w.toTs, scanFromTs, scanFrom }))]));
  let perDep = compute();
  // Exact timestamps for submission and finality blocks the logs did not carry (newest windows first).
  const need = [...new Set(DEP_LIST.flatMap((d) => [...perDep[d.key]].reverse().flatMap((m) => m.needBlocks)))];
  let budget = tsBudget;
  if (need.length) {
    for (const b of need) { if (budget-- <= 0) break; onPhase('timing transactions'); try { await getTime(b); } catch { break; } }
    perDep = compute();
  }
  for (const d of DEP_LIST) for (const m of perDep[d.key]) delete m.needBlocks;
  return { perDep, views, head, headTs, scanFrom, scanTo, scanFromTs, counts, unattributed, logsCarryTimestamps, rpc: rpc.stats ? { ...rpc.stats } : null };
}
