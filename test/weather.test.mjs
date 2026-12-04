// Unit tests for GenLayer Network Weather (src/weather/core.mjs, scripts/weather-report.mjs).
// Run: npm test     (node --test, no network: the chain is synthetic, see test/weather-scenario.mjs)
//
// Hand-worked scenario (test/weather-scenario.mjs): one block every 6 s from 2026-11-23 00:00 UTC. Each Bradbury day
// has 40 transactions 2,130 s apart from 00:10, a 5-seat committee rotating over 8 validators, one missing reveal in
// transactions 0 and 20, one kept appeal (5 more seats), finality 30 min, one strike at 13:00 and an epoch advance at
// 12:00. So a calm day is: 40 finalized, 41 rounds, 205 seats, 2 idle (1%), 203 votes, 8 voting, 1 appeal kept.
// The stormy day (2026-12-02) changes Bradbury to finality 90 min, 30 timeout votes, 3 appeals (1 changed),
// 6 strikes and 2 bans: transactions 38 and 39 then finalize after midnight, so 38 are finalized that day;
// seats 43 x 5 = 215, idle 2 + 30 = 32 (14.9%), votes 200 - 2 + 15 = 213, timeouts 30 / 213 = 14.1%.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { toEventSelector } from 'viem';
import { testnetBradbury, testnetClarke } from 'genlayer-js/chains';
import * as W from '../src/weather/core.mjs';
import * as C from '../src/consensus/core.mjs';
import * as K from '../src/chooser/core.mjs';
import { buildChain, fakeRpcFetch, CALM, VAL, ADDR, MAIN_ABI } from './weather-scenario.mjs';

const run = promisify(execFile);
const STORM = (d) => (d === '2026-12-02' ? { finality: 5400, timeouts: 30, bans: 2, appeals: 3, appealsChanged: 1, strikes: 6 } : CALM);
async function report(date, opts = {}, { mode = 'daily' } = {}) {
  const chain = buildChain(opts);
  const f = fakeRpcFetch(chain);
  const rpc = C.createRpc({ fetchImpl: f, sleep: async () => {} });
  const windows = W.windowsFor({ date });
  const res = await W.collect(rpc, { windows });
  const w = windows[windows.length - 1];
  return { res, f, r: W.buildReport({ date, fromTs: w.fromTs, toTs: w.toTs, mode, perDep: res.perDep, generatedAt: '2026-12-03T00:21:00Z' }) };
}
const calmP = report('2026-12-02');
const stormP = report('2026-12-02', { bradbury: STORM });

// ------------------------------------------------------------------------------------------------
test('reads only the deployments, contracts and topics the other pages already use', () => {
  const want = [testnetClarke.consensusMainContract.address, testnetClarke.stakingContract.address, testnetBradbury.consensusMainContract.address, testnetBradbury.stakingContract.address].map((a) => a.toLowerCase()).sort();
  assert.deepEqual([...W.FILTERS.consensus.address].sort(), want);
  const known = new Set([...Object.keys(C.TOPICS.main), ...Object.keys(C.TOPICS.staking)]);
  for (const t of W.FILTERS.consensus.topics[0]) assert.ok(known.has(t), t);
  assert.equal(W.FILTERS.consensus.topics[0].length, 21);
  assert.deepEqual(W.FILTERS.strikes.topics, [[K.STRIKE_TOPIC]]);
  assert.equal(K.STRIKE_TOPIC, toEventSelector('SlashedFromIdleness(address,bytes32,uint256,uint256,uint8)'));
  assert.equal(W.DEFAULT_RPC, testnetBradbury.rpcUrls.default.http[0]);
  assert.match(W.USER_AGENT, /^genlayer-network-weather\/1\.0 \(\+https:\/\/github\.com\//);
});

test('decodes Clarke through the shared decoders and attributes strikes by deployment', () => {
  const chain = buildChain({ from: '2026-12-01', to: '2026-12-01', clarke: () => ({ ...CALM, tx: 2, appeals: 0, strikes: 1, epochHour: 6 }), bradbury: () => ({ ...CALM, tx: 2, appeals: 0, strikes: 1 }) });
  const evs = chain.logs.map(W.decodeWeatherLog).filter(Boolean);
  assert.ok(evs.every((e) => e.e !== 'Undecoded'));
  const clarkeMain = evs.filter((e) => e.dep === 'clarke' && e.e === 'New');
  assert.equal(clarkeMain.length, 2);
  assert.equal(evs.find((e) => e.dep === 'clarke' && e.e === 'Epoch').d[0], 1);
  const strikes = evs.filter((e) => e.e === 'Strike');
  assert.equal(strikes.length, 2); assert.ok(strikes.every((s) => s.dep === null));
  // An unknown validator struck from an unknown contract stays unattributed.
  const stray = { ...strikes[0], a: '0x' + '9'.repeat(40), src: '0x' + '7'.repeat(40) };
  const all = [...evs, stray];
  assert.equal(W.attributeStrikes(all), 1);
  assert.equal(strikes.find((s) => s.src === C.ADDR.slashing).dep, 'bradbury');
  const cs = strikes.find((s) => s.src !== C.ADDR.slashing); assert.equal(cs.dep, 'clarke'); assert.ok(VAL.clarke.includes(cs.a));
  assert.equal(stray.dep, null);
  // A log from a contract we do not read is ignored.
  assert.equal(W.decodeWeatherLog({ ...chain.logs[0], address: '0x' + '1'.repeat(40) }), null);
});

test('seatStats: idle seats are timeout votes or no vote before the close, after replacements', () => {
  const [a, b, c, d] = ['0x' + 'a'.repeat(40), '0x' + 'b'.repeat(40), '0x' + 'c'.repeat(40), '0x' + 'd'.repeat(40)];
  const time = new C.TimeIndex([[1, 1000], [9, 1800], [20, 5000]]);
  const ev = (b0, e, tx, x = {}) => ({ b: b0, i: 0, e, tx, a: '', c: '', d: null, ...x });
  const evs = [
    ev(1, 'Proposed', 't1', { d: [a, b, c] }),
    ev(2, 'ValRepl', 't1', { a: c, c: d }), // c replaced by d
    ev(3, 'Revealed', 't1', { a: a, d: [1, 0, 0] }),
    ev(4, 'Revealed', 't1', { a: b, d: [3, 0, 0] }), // timeout vote
    ev(5, 'Revealed', 't1', { a: c, d: [1, 1, 1] }), // c's vote is not a seat any more; d never revealed
    ev(6, 'Revealed', 't1', { a: d, d: [1, 0, 1] }), // after the close: ignored
    ev(7, 'Appeal', 't2', { d: [a, b] }),
    ev(8, 'Revealed', 't2', { a: a, d: [4, 0, 0] }),
    ev(9, 'Revealed', 't2', { a: b, d: [4, 1, 2] }),
    ev(20, 'Proposed', 't3', { d: [a] }), ev(20, 'Revealed', 't3', { a, d: [1, 1, 1] }), // closes outside the window
  ];
  const s = W.seatStats(evs, { time, fromTs: 1000, toTs: 4000 });
  assert.deepEqual(s, { closedRounds: 2, seats: 5, idleSeats: 2, idleNoReveal: 1, idleTimeout: 1, idleShare: 0.4, idleValidators: 2, idleTop2Share: 1 });
});

test('epochStats: last full epoch counts strikes by block epoch and bans by their epoch field', () => {
  const time = new C.TimeIndex([[0, 0], [1000, 6000]]);
  const evs = [
    { b: 100, e: 'Epoch', d: [4] }, { b: 150, e: 'Strike', d: [3, 4] }, { b: 200, e: 'Epoch', d: [5] }, { b: 210, e: 'Strike', d: [5, 4] },
    { b: 220, e: 'Ban', d: [4, 7] }, { b: 230, e: 'Ban', d: [5, 8] }, { b: 600, e: 'Epoch', d: [6] },
  ];
  const s = W.epochStats(evs, { time, fromTs: 1000, toTs: 3000 }); // blocks ~167..500: epoch 5 began at block 200 (1200 s)
  assert.equal(s.epochAtEnd, 5);
  assert.deepEqual(s.started, [{ epoch: 5, ts: 1200 }]);
  assert.deepEqual(s.last, { epoch: 4, strikes: 1, bans: 1, covered: true, closedTs: 1200 });
  const early = W.epochStats(evs.slice(2), { time, fromTs: 1000, toTs: 3000, scanFrom: 120 }); // epoch 4's start was not scanned
  assert.equal(early.last.covered, false); assert.equal(early.last.strikes, 0);
});

test('calm week: every number matches the hand-worked scenario, and the day is sunny', async () => {
  const { r, res } = await calmP;
  assert.equal(res.counts.undecoded, 0); assert.equal(res.unattributed, 0); assert.equal(res.logsCarryTimestamps, true);
  const m = r.deployments.bradbury.metrics;
  for (const [k, v] of Object.entries({ newTx: 40, finalized: 40, rounds: 41, seats: 205, idleSeats: 2, idleNoReveal: 2, reveals: 203, timeoutVotes: 0, activeValidators: 8, appeals: 1, appealsKept: 1, strikes: 1, bans: 0, finalityP50: 1800, finalityN: 40, epochAtEnd: 10, partial: false })) assert.equal(m[k], v, k);
  assert.deepEqual(m.lastEpoch, { epoch: 9, strikes: 1, bans: 0, covered: true, closedTs: W.dayStart('2026-12-02') + 12 * 3600 });
  assert.equal(m.hourly.finalized.reduce((x, y) => x + y, 0), 40);
  assert.equal(r.deployments.bradbury.baseline.n, 7); assert.equal(r.deployments.bradbury.baseline.finalized, 40);
  assert.equal(r.condition, 'sunny'); assert.equal(r.headline, 'Sunny over Bradbury and Clarke');
  assert.deepEqual(r.order, ['bradbury', 'clarke']);
  assert.deepEqual(r.deployments.bradbury.text.sentences, [
    'Clear skies over Bradbury.',
    'Throughput came to 40 finalized transactions, matching the weekly norm of 40.',
    'Median finality held at 30 minutes, the usual pace.',
    'Eight validators cast votes, the same as yesterday.',
    'Of 205 committee seats, two went idle (1%), spread across two validators.',
    'Epoch 9 closed with one idleness strike and no bans.',
    'Epoch 10 began at 12:00 UTC.',
    'One appeal was started (2.5% of accepted transactions), and the original result stood.',
    'It looked much like yesterday.',
  ]);
  assert.deepEqual(r.deployments.clarke.text.sentences, [
    'Clarke had a quiet day, with 12 new transactions.',
    'All 12 submitted transactions reached finality.',
    'Half of all transactions were final within 20 minutes, as usual.',
    'Turnout: six validators voted, the same as yesterday.',
    'Every committee seat delivered a vote.',
    'The last full epoch, 9, ended without a single strike or ban.',
    'Epoch 10 began at 06:00 UTC.',
    'Not a single result was appealed.',
    'Day over day, very little changed.',
  ]);
  assert.equal(r.intro, 'Here is the GenLayer network weather for Wednesday, December 2, in UTC.');
  assert.equal(r.speech[1], 'Sunny over Bradbury and Clarke.');
  assert.ok(r.speech.includes('Of 205 committee seats, two went idle, 1 percent, spread across two validators.'));
  assert.ok(r.speech.includes('Epoch 10 began at 6:00 UTC.'));
});

test('stormy day: finality, timeouts, idle seats, bans and strikes are each rated and told once', async () => {
  const { r } = await stormP;
  const B = r.deployments.bradbury; const m = B.metrics;
  for (const [k, v] of Object.entries({ finalized: 38, seats: 215, idleSeats: 32, idleTimeout: 30, reveals: 213, timeoutVotes: 30, appeals: 3, appealsKept: 2, appealsChanged: 1, strikes: 6, bans: 2, finalityP50: 5400 })) assert.equal(m[k], v, k);
  assert.equal(Math.round(m.timeoutRate * 1e4), 1408); assert.equal(Math.round(m.idleShare * 1e4), 1488);
  assert.deepEqual(B.signals.map((s) => `${s.k}:${s.level}`), ['finality:storm', 'timeouts:cloud', 'idle:cloud', 'bans:cloud', 'strikes:cloud']);
  assert.equal(B.condition, 'stormy'); assert.equal(r.deployments.clarke.condition, 'sunny');
  assert.equal(r.headline, 'Stormy on Bradbury, sunny on Clarke');
  assert.deepEqual(B.text.sentences, [
    'Rough weather on Bradbury: finality slowed to 1.5 hours from a norm of 30 minutes.',
    'Throughput came to 38 finalized transactions, close to the weekly norm of 40.',
    'Eight validators cast votes, the same as yesterday.',
    'Idle seats rose to 15% (32 of 215, norm 1%), spread across eight validators.',
    'Epoch 9 closed with one idleness strike and no bans.',
    'Epoch 10 began at 12:00 UTC.',
    'Three appeals were started (7.5% of accepted transactions): two kept the original result and one changed it.',
    'Three more things stood out.',
    'Vote timeouts rose to 14% of votes (usually none).',
    'Two idleness bans were issued.',
    'Idleness strikes climbed to 6 (norm 1).',
  ]);
  assert.equal(B.text.headline, 'Stormy on Bradbury');
  assert.equal(B.text.facts, '38 finalized · finality 1.5 hours · 15% idle seats');
  // the yesterday block is the calm day
  assert.equal(B.yesterday.finalized, 40); assert.equal(B.yesterday.finalityP50, 1800);
  assert.ok(r.speech.includes('Idle seats rose to 15 percent, 32 of 215, against a norm of 1 percent, spread across eight validators.'));
});

test('no validator is ever named and no money is mentioned', async () => {
  for (const { r } of [await calmP, await stormP]) {
    const text = JSON.stringify([r.headline, r.speech, ...Object.values(r.deployments).map((d) => d.text)]);
    assert.doesNotMatch(text, /0x[0-9a-f]{6}/i); assert.doesNotMatch(text, /\$|USD|price/i);
  }
});

test('missing data: a deployment that could not be read is "no reading", never a guess', async () => {
  const { res } = await calmP;
  const w = W.windowsFor({ date: '2026-12-02' }).at(-1);
  const perDep = { bradbury: res.perDep.bradbury, clarke: [...res.perDep.clarke.slice(0, -1), null] };
  const r = W.buildReport({ date: '2026-12-02', fromTs: w.fromTs, toTs: w.toTs, perDep, generatedAt: 'x' });
  assert.equal(r.deployments.clarke.condition, 'unknown');
  assert.deepEqual(r.deployments.clarke.text.sentences, ['No reading for Clarke this time: its consensus events could not be read, so there is nothing to rate.']);
  assert.equal(r.condition, 'sunny'); assert.equal(r.headline, 'Sunny on Bradbury, no reading on Clarke');
  const none = W.buildReport({ date: '2026-12-02', fromTs: w.fromTs, toTs: w.toTs, perDep: {}, generatedAt: 'x', notes: ['The chain could not be read: http 503'] });
  assert.equal(none.condition, 'unknown'); assert.equal(none.headline, 'No reading today');
  assert.equal(W.indexRow(none).deps.bradbury.condition, 'unknown');
});

test('a fresh archive: days before the chain are partial and left out of the baseline, and the text says so', async () => {
  const { r } = await report('2026-11-24');
  const B = r.deployments.bradbury;
  assert.equal(B.baseline.n, 1); assert.equal(B.condition, 'sunny');
  assert.equal(B.text.sentences.at(-1), 'The weekly baseline is still building (one earlier day), so only fixed limits were checked.');
  const { r: first } = await report('2026-11-23');
  assert.equal(first.deployments.bradbury.baseline, null);
  assert.equal(first.deployments.bradbury.text.sentences.at(-1), 'There is no earlier day to compare with yet, so only fixed limits were checked.');
  assert.ok(!first.deployments.bradbury.text.sentences.some((t) => /yesterday/.test(t)), 'no comparison with a day before the chain');
});

test('logs without timestamps give the same numbers through block-header reads', async () => {
  const { r: a } = await calmP; const { r: b, res } = await report('2026-12-02', { timestamps: false });
  assert.equal(res.logsCarryTimestamps, false); assert.ok(res.counts.headerReads > 100);
  assert.deepEqual(b.deployments.bradbury.metrics, a.deployments.bradbury.metrics);
  assert.deepEqual(b.deployments.bradbury.text, a.deployments.bradbury.text);
});

test('rating thresholds: quiet, partly cloudy, cloudy and absolute limits without a baseline', () => {
  const base = { n: 7, finalized: 1000, newTx: 1000, finalityP50: 1800, activeValidators: 40, seats: 5000, idleShare: 0.01, timeoutRate: 0.01, leaderTimeoutRate: 0.01, strikes: 2, bans: 0, appeals: 5, undetermined: 0 };
  const day = { newTx: 1000, finalized: 1000, finalityP50: 1800, finalityN: 900, activeValidators: 40, seats: 5000, idleShare: 0.01, reveals: 5000, timeoutRate: 0.01, activations: 1000, leaderTimeoutRate: 0.01, strikes: 2, bans: 0, undetermined: 0 };
  assert.equal(W.assess(day, base).condition, 'sunny');
  assert.equal(W.assess({ ...day, finalityP50: 3000 }, base).condition, 'partly'); // 1.67x and +20 min
  assert.equal(W.assess({ ...day, finalityP50: 3000, bans: 1 }, base).condition, 'cloudy');
  assert.equal(W.assess({ ...day, finalized: 150 }, base).condition, 'stormy'); // under a fifth
  assert.equal(W.assess({ ...day, activeValidators: 30 }, base).condition, 'partly');
  assert.equal(W.assess({ ...day, timeoutRate: 0.025 }, base).condition, 'sunny'); // under 2x + 2 pts
  assert.equal(W.assess({ ...day, timeoutRate: 0.035 }, base).condition, 'partly');
  assert.equal(W.assess({ ...day, timeoutRate: 0.5, reveals: 50 }, base).condition, 'sunny'); // too few votes to rate
  assert.deepEqual(W.assess({ ...day, finalityP50: 1200 }, base).signals.map((s) => s.level), ['good']);
  // Without three earlier days only fixed limits apply.
  assert.equal(W.assess({ ...day, timeoutRate: 0.08 }, { ...base, n: 2 }).condition, 'partly');
  assert.equal(W.assess({ ...day, timeoutRate: 0.2 }, null).condition, 'stormy');
  assert.equal(W.assess({ ...day, finalityP50: 3 * 3600 }, null).condition, 'partly');
  const q = W.assess({ ...day, newTx: 3, finalized: 3, reveals: 10, seats: 10, activations: 3 }, { ...base, finalized: 4 });
  assert.equal(q.quiet, true); assert.equal(q.condition, 'sunny');
  assert.equal(W.assess(null, base).condition, 'unknown');
});

test('words: numbers, durations, changes and speech read naturally', () => {
  assert.equal(W.count(0), 'no'); assert.equal(W.count(7), 'seven'); assert.equal(W.count(11), '11'); assert.equal(W.count(4210), '4,210');
  assert.equal(W.pct(0.009756), '1%'); assert.equal(W.pct(0.140845), '14%'); assert.equal(W.pct(0.0004), 'under 0.1%'); assert.equal(W.pct(0.0123), '1.2%'); assert.equal(W.pct(0), '0%');
  assert.equal(W.dur(45), '45 seconds'); assert.equal(W.dur(1830), '31 minutes'); assert.equal(W.dur(5400), '1.5 hours'); assert.equal(W.dur(7200), '2 hours'); assert.equal(W.dur(60), '60 seconds');
  assert.deepEqual(W.change(105, 100).dir, 'flat'); assert.equal(W.change(150, 100).words, '50%'); assert.equal(W.change(200, 100).words, 'twice'); assert.equal(W.change(300, 100).words, 'three times'); assert.equal(W.change(5, 0).words, 'up from zero');
  assert.equal(W.toSpeech('Vote timeouts rose to 14% of votes (usually none).'), 'Vote timeouts rose to 14 percent of votes, usually none.');
  assert.equal(W.toSpeech('Idleness strikes climbed to 6 (norm 1).'), 'Idleness strikes climbed to 6, against a norm of 1.');
  assert.equal(W.toSpeech('right in line with the 7-day norm · under 0.1% idle; ok'), 'right in line with the seven-day norm, under a tenth of a percent idle, ok');
  assert.equal(W.toSpeech('Epoch 3 began at 09:30 UTC.'), 'Epoch 3 began at 9:30 UTC.');
  assert.equal(W.longDate('2026-12-02'), 'Wednesday, December 2');
});

test('wording is deterministic per day and varies across days', async () => {
  const { res } = await calmP;
  const ws = W.windowsFor({ date: '2026-12-02' }); const w = ws.at(-1);
  const a = W.buildReport({ date: '2026-12-02', fromTs: w.fromTs, toTs: w.toTs, perDep: res.perDep, generatedAt: 'x' });
  const b = W.buildReport({ date: '2026-12-02', fromTs: w.fromTs, toTs: w.toTs, perDep: res.perDep, generatedAt: 'y' });
  assert.deepEqual(a.speech, b.speech);
  const leads = new Set(); const firsts = new Set();
  for (let i = 0; i < 14; i++) { const date = W.addDays('2026-12-02', i); const r = W.buildReport({ date, fromTs: w.fromTs, toTs: w.toTs, perDep: res.perDep, generatedAt: 'x' }); leads.add(r.deployments.bradbury.text.sentences[0]); firsts.add(r.deployments.bradbury.text.sentences.slice(1).join('|')); }
  assert.ok(leads.size >= 3, `only ${leads.size} different leads over two weeks`); assert.ok(firsts.size >= 5);
  // No sentence repeats inside one report.
  for (const k of ['bradbury', 'clarke']) { const s = a.deployments[k].text.sentences; assert.equal(new Set(s).size, s.length); }
});

test('rolling mode (browser fallback) uses 24-hour windows ending now and its own intro', async () => {
  const ws = W.windowsFor({ endTs: 1796256000 + 3600 });
  assert.equal(ws.length, 8); assert.equal(ws.at(-1).toTs - ws.at(-1).fromTs, 86400); assert.equal(ws[0].toTs, ws[1].fromTs);
  const { res } = await calmP; const w = ws.at(-1);
  const r = W.buildReport({ date: w.date, fromTs: w.fromTs, toTs: w.toTs, mode: 'rolling', perDep: res.perDep, generatedAt: 'x', source: 'browser' });
  assert.equal(r.kind, 'rolling'); assert.equal(r.intro, 'Here is the GenLayer network weather for the last 24 hours.');
});

test('archive index keeps one row per day, newest first, capped', () => {
  let idx = null;
  for (const d of ['2026-12-01', '2026-11-30', '2026-12-02', '2026-12-01']) idx = W.mergeIndex(idx, { date: d, condition: 'sunny', headline: d, deps: {} });
  assert.deepEqual(idx.days.map((x) => x.date), ['2026-12-02', '2026-12-01', '2026-11-30']);
  assert.equal(idx.updated, '2026-12-02');
  for (let i = 0; i < W.INDEX_MAX + 5; i++) idx = W.mergeIndex(idx, { date: W.addDays('2025-01-01', i), condition: 'sunny', headline: '', deps: {} });
  assert.equal(idx.days.length, W.INDEX_MAX);
});

test('the RPC client sends one request at a time and the script sends a normal User-Agent', async () => {
  const { f } = await calmP;
  assert.ok(f.calls.length < 80, `${f.calls.length} requests`);
  assert.ok(f.calls.every((c) => c.body.method !== 'eth_getLogs' || parseInt(c.body.params[0].toBlock, 16) - parseInt(c.body.params[0].fromBlock, 16) < 20000));
});

// ------------------------------------------------------------------------------------------------
// The daily script, run as the workflow runs it (fetch replaced by the synthetic chain)
// ------------------------------------------------------------------------------------------------
const PRE = new URL('./weather-preload.mjs', import.meta.url).href;
const ROOT = new URL('..', import.meta.url);
const script = (dir, scen, extra = []) => {
  const log = join(dir, `headers-${scen}.json`);
  return run(process.execPath, ['--import', PRE, 'scripts/weather-report.mjs', '--dir', dir, '--date', '2026-12-02', ...extra], { cwd: ROOT, env: { ...process.env, WEATHER_SCENARIO: scen, WEATHER_LOG: log } }).then((o) => ({ ...o, headers: JSON.parse(readFileSync(log, 'utf8')) }));
};

test('daily script: writes the day, backfills the week, the index and latest.json', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wx-'));
  const out = await script(dir, 'storm');
  assert.match(out.stdout, /Stormy on Bradbury, sunny on Clarke \(2026-12-02\)/);
  assert.ok(out.headers.length > 10 && out.headers.every((h) => /^genlayer-network-weather\//.test(h['user-agent'])));
  const files = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  assert.deepEqual(files, ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'].map((d) => `${d}.json`));
  const day = JSON.parse(readFileSync(join(dir, '2026-12-02.json'), 'utf8'));
  assert.equal(day.condition, 'stormy'); assert.equal(day.backfilled, undefined); assert.equal(day.source, 'github-actions');
  assert.equal(day.deployments.bradbury.views.epoch, 10); assert.equal(day.deployments.bradbury.views.selectable, 8);
  assert.equal(day.coverage.undecoded, 0); assert.equal(day.coverage.unattributedStrikes, 0);
  const back = JSON.parse(readFileSync(join(dir, '2026-11-25.json'), 'utf8'));
  assert.equal(back.backfilled, true); assert.equal(back.deployments.bradbury.views, null);
  assert.equal(back.deployments.bradbury.baseline, null); // the oldest scanned day has no earlier day in the scan
  assert.equal(JSON.parse(readFileSync(join(dir, '2026-11-28.json'), 'utf8')).deployments.bradbury.baseline.n, 3);
  const latest = JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8')); assert.equal(latest.date, '2026-12-02');
  const idx = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
  assert.equal(idx.days.length, 8); assert.equal(idx.days[0].condition, 'stormy'); assert.equal(idx.days[0].deps.bradbury.finalized, 38); assert.equal(idx.days[1].deps.bradbury.finalized, 40);

  // The RPC goes down on a rerun: the good reading for the day is kept, nothing is overwritten.
  const before = readFileSync(join(dir, '2026-12-02.json'), 'utf8');
  const down = await script(dir, 'down');
  assert.match(down.stdout, /::warning::weather report for 2026-12-02 has no reading/);
  assert.equal(readFileSync(join(dir, '2026-12-02.json'), 'utf8'), before);
  assert.equal(JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8')).condition, 'stormy');
});

test('daily script: with the RPC down and no earlier file, the day gets an honest "no reading" report', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wx-'));
  const out = await script(dir, 'down');
  assert.match(out.stdout, /No reading today/);
  const day = JSON.parse(readFileSync(join(dir, '2026-12-02.json'), 'utf8'));
  assert.equal(day.condition, 'unknown'); assert.match(day.notes[0], /^The chain could not be read: /);
  // A later good run replaces it.
  await script(dir, 'calm');
  assert.equal(JSON.parse(readFileSync(join(dir, '2026-12-02.json'), 'utf8')).condition, 'sunny');
  assert.ok(existsSync(join(dir, '2026-11-25.json')));
});

test('daily script: --dry-run writes nothing; a day that has not ended is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wx-'));
  const out = await script(dir, 'calm', ['--dry-run']);
  assert.match(out.stdout, /\[Bradbury\] Clear skies over Bradbury\./);
  assert.deepEqual(readdirSync(dir).filter((f) => !f.startsWith('headers-')), []);
  const today = new Date().toISOString().slice(0, 10);
  await assert.rejects(run(process.execPath, ['scripts/weather-report.mjs', '--dir', dir, '--date', today], { cwd: ROOT }), /has not ended yet/);
});

test('page, build and workflow are wired up', () => {
  const html = readFileSync(new URL('../src/weather.html', import.meta.url), 'utf8');
  for (const href of ['consensus.html', 'chooser.html', 'validator.html', 'status.html']) assert.ok(html.includes(`href="${href}"`), href);
  assert.match(html, /<script src="weather.js"><\/script>/);
  assert.match(readFileSync(new URL('../build.sh', import.meta.url), 'utf8'), /src\/weather\.js .*--outfile=docs\/weather\.js/);
  assert.match(readFileSync(new URL('../src/_head.txt', import.meta.url), 'utf8'), /href="weather\.html"/);
  const wf = readFileSync(new URL('../.github/workflows/weather-report.yml', import.meta.url), 'utf8');
  assert.match(wf, /cron: '\d+ 0 \* \* \*'/); assert.match(wf, /node scripts\/weather-report\.mjs/); assert.match(wf, /git add -A docs\/weather/);
  void writeFileSync; void MAIN_ABI; void ADDR;
});
