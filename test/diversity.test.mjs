// Unit tests for the Model Diversity Meter (src/diversity/core.mjs). Run: npm test (node --test, no network needed).
//
// fixtures/diversity-studionet.json holds real studionet data captured 2026-12-04 (see its "note"): 28 recent receipts,
// 26 receipts from the kit's ai-monoculture sample re-read live, the same 26 as stored in seats.jsonl, the validator list
// and the two kit CSVs. The hand-checkable cases use small synthetic receipts built below in the raw receipt shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as D from '../src/diversity/core.mjs';

const FX = JSON.parse(readFileSync(new URL('./fixtures/diversity-studionet.json', import.meta.url)));
const VALS = D.parseValidators(FX.validators);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `expected ${b}, got ${a}`);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const KIT = new URL('../../kit/research/', import.meta.url);

// ---- synthetic raw receipts ------------------------------------------------------------------------------
const A = (n) => '0x' + String(n).repeat(40).slice(0, 40);
const rec = (addr, model, provider, { mode = 'validator', vote = 'agree', bill = model, node = addr, out = 100 } = {}) => ({
  mode, vote, node_config: { address: addr, primary_model: { model, provider, fallback_validator: A(9) } },
  execution_stats: bill ? { llm: { tokens: { [`node-${node}/${bill}`]: { input: 10, output: out, total: 10 + out } } } } : {},
});
const rawTx = (hash, created, rounds) => ({ hash, created_at: created, status: 'FINALIZED', consensus_history: { consensus_results: rounds } });
const round = (leader, validators, label = 'Accepted') => ({ consensus_round: label, leader_result: [leader, { ...leader, mode: 'validator' }], validator_results: validators });

test('familyOf, policyOrder and parseValidators follow ai-monoculture chains.py', () => {
  assert.equal(D.familyOf('openai/gpt-6.1-sol'), 'gpt-6.1-sol');
  assert.equal(D.familyOf('policy:prd-glm-5.3'), 'glm-5.3');
  assert.equal(D.familyOf('policy:dev-x'), 'x');
  assert.equal(D.sunsetKey('claude-sonnet-5.5'), D.sunsetKey('claude-sonnet-5-5'));
  assert.deepEqual(D.policyOrder(['policy', ['add', ['scale', 1, ['gate', ['family_eq', 'c'], ['lit', 1]]], ['scale', 100, ['gate', ['family_eq', 'a'], ['lit', 1]]], ['scale', 10, ['gate', ['family_eq', 'b'], ['lit', 1]]], ['scale', 0.25, ['neg', 'x']]]]), ['a', 'b', 'c']);
  // the captured list: 20 validators, 16 on the LLM router, 4 on OpenRouter, every chain with gpt-6.1-sol (ai-monoculture section 1)
  assert.equal(VALS.length, 20);
  const cfg = D.configured(VALS);
  assert.deepEqual(cfg.gateway.list.map((x) => [x.key, x.n / 100]), [['llm-router', 16], ['openrouter', 4]]);
  assert.equal(cfg.anywhere.find((x) => x.key === 'gpt-6.1-sol').n / 100, 20);
  assert.equal(cfg.first.list[0].key, 'gpt-6.1-sol'); assert.equal(cfg.first.list[0].n / 100, 5);
  assert.equal(cfg.first.members, 12);
  near(cfg.first.effective, 7.6923076923076925); // ai-monoculture: 7.7 effective first-choice families
  assert.equal(cfg.crossFamilyFallback, 20); assert.equal(cfg.crossGatewayFallback, 0);
  near(cfg.gateway.effective, 1 / (0.8 ** 2 + 0.2 ** 2)); // 1.47, as the study reports
  assert.deepEqual(VALS.find((v) => v.address === '0x534af64ffb6796bc69abf4c26c50788f1ffafe56').chain, ['gpt-6.1-sol', 'claude-sonnet-5.5', 'gemini-3.5-flash-lite']);
  assert.ok(FX.validators.every((v) => !JSON.stringify(v).match(/sk-|api_key"/)), 'no key values in the fixture');
});

test('billsOf parses node and label from the token bill key', () => {
  assert.deepEqual(D.billsOf({ 'node-0x19a02f95418A6c76091CDA37C4fc542CA82805c9/policy:prd-glm-5.3': { input: 2531, output: 3755 } }),
    [{ node: '0x19a02f95418a6c76091cda37c4fc542ca82805c9', label: 'policy:prd-glm-5.3', input: 2531, output: 3755 }]);
  assert.deepEqual(D.billsOf(null), []);
});

test('hand-worked synthetic reading: shares, effective number, borrowed and other-label bills, decided rounds, hours', () => {
  const t1 = rawTx('0x01', '2026-12-04T10:05:00Z', [
    round(rec(A(1), 'policy:prd-gpt-6.1-sol', 'llm-router', { mode: 'leader', vote: null }), [
      rec(A(2), 'policy:prd-gpt-6.1-sol', 'llm-router'),
      rec(A(3), 'openai/gpt-6.1-sol', 'openrouter'),
      rec(A(4), 'google/gemini-3.5-flash-lite', 'openrouter', { vote: 'idle', bill: null }),
      rec(A(5), 'policy:prd-glm-5.3', 'llm-router', { vote: 'idle', bill: null }),
    ]),
  ]);
  const t2 = rawTx('0x02', '2026-12-04T11:10:00Z', [
    round(rec(A(4), 'google/gemini-3.5-flash-lite', 'openrouter', { mode: 'leader', vote: null }), [
      rec(A(5), 'policy:prd-glm-5.3', 'llm-router', { node: A(6), bill: 'policy:prd-claude-sonnet-5.5' }), // borrowed and other label
      rec(A(1), 'policy:prd-gpt-6.1-sol', 'llm-router', { vote: 'disagree', out: 1800 }), // long router bill: the hint
      rec(A(2), 'policy:prd-gpt-6.1-sol', 'llm-router', { vote: 'timeout', bill: null }),
      rec(A(3), 'openai/gpt-6.1-sol', 'openrouter', { vote: 'idle', bill: null }),
    ]),
  ]);
  const txs = [t1, t2].map(D.compactTx);
  assert.equal(txs[0].rounds[0].seats.length, 5, 'leader-mode record + 4 validators; the leader\'s validator-mode record is not a seat');
  const r = D.analyze(txs, { validators: [{ address: A(6), gateway: 'openrouter', chain: [] }] });
  assert.equal(r.seats, 10); assert.equal(r.llmSeats, 6); assert.equal(r.bills, 6);
  // families: gpt-6.1-sol 4 (3 + 1), gemini 1, claude 1 -> shares 4/6, 1/6, 1/6; HHI = (16+1+1)/36 = 0.5; effective 2
  assert.deepEqual(r.family.list.map((x) => [x.key, x.n]), [['gpt-6.1-sol', 4], ['claude-sonnet-5.5', 1], ['gemini-3.5-flash-lite', 1]]);
  near(r.family.hhi, 0.5); near(r.family.effective, 2);
  assert.deepEqual(r.maker.list.map((x) => [x.key, x.n]), [['OpenAI', 4], ['Anthropic', 1], ['Google', 1]]);
  // gateways: router 3 (A1, A2, A1) + borrowed bill goes to node A6's gateway (openrouter); openrouter A3, A4 -> router 3, openrouter 3
  assert.deepEqual(r.gateway.list.map((x) => [x.key, x.n]), [['llm-router', 3], ['openrouter', 3]]);
  assert.equal(r.borrowed.n, 1); assert.deepEqual(r.borrowed.hashes, ['0x02']); assert.equal(r.nodeKnownBills, 6);
  assert.equal(r.otherLabel.n, 1);
  assert.deepEqual([r.routerHint.seats, r.routerHint.tokenSeats, r.routerHint.flagged], [3, 3, 1]);
  // decided rounds: t1 deciders A1 leader, A2, A3 all gpt-6.1-sol -> one family; t2 deciders gemini leader, glm (configured label), gpt -> three
  assert.deepEqual([r.decided.rounds, r.decided.one, r.decided.two, r.decided.threePlus], [2, 1, 0, 1]);
  assert.deepEqual(r.decided.oneHashes, ['0x01']);
  assert.deepEqual(r.hours.map((x) => [new Date(x.at * 1000).toISOString().slice(11, 13), x.seats]), [['10', 3], ['11', 3]]);
  near(r.hours[0].effective, 1);
  assert.equal(r.familyHashes['gpt-6.1-sol'].length, 2);
  assert.match(D.headline(r).text, /6 AI seats in 2 receipts answered with 3 model families\. That spread is worth about 2\.0 equally used families/);
});

test('captured live receipts: exact counts (studionet, 2026-12-04 20:00-20:13 UTC)', () => {
  const r = D.analyze(FX.live, { validators: VALS });
  assert.deepEqual([r.txs, r.rounds, r.seats, r.llmSeats, r.bills], [28, 44, 220, 111, 111]);
  assert.deepEqual(r.family.top, { key: 'gpt-6.1-sol', n: 28, share: 28 / 111 });
  near(r.family.effective, 7.028522532800914);
  assert.equal(r.family.members, 12);
  assert.deepEqual(r.gateway.list.map((x) => [x.key, x.n]), [['llm-router', 88], ['openrouter', 23]]);
  assert.equal(r.borrowed.n, 0); assert.equal(r.otherLabel.n, 0); assert.equal(r.nodeKnownBills, 111);
  assert.deepEqual([r.routerHint.tokenSeats, r.routerHint.flagged], [18, 0]);
  assert.deepEqual([r.decided.rounds, r.decided.one, r.decided.two, r.decided.threePlus], [44, 1, 9, 34]);
  // every seat in the captured receipts belongs to the current validator list
  const reg = new Set(VALS.map((v) => v.address));
  assert.ok(FX.live.every((t) => t.rounds.every((x) => x.seats.every((s) => reg.has(s.address)))));
});

test('the saved-sample parser and the live-receipt parser agree on the same 26 transactions', () => {
  const a = D.analyze(FX.savedReceipts); const b = D.analyze(FX.savedRows.map(D.compactSaved));
  assert.equal(FX.savedRows.length, 26);
  assert.deepEqual([a.txs, a.rounds, a.seats, a.llmSeats], [b.txs, b.rounds, b.seats, b.llmSeats]);
  assert.deepEqual(a.family.list, b.family.list);
  assert.equal(b.nodeKnownBills, 0, 'seats.jsonl kept no billed node');
  assert.equal(a.llmSeats, 58);
});

test('bundled risk curves equal the kit CSV, and the readings interpolate correctly', () => {
  assert.equal(sha(FX.sweepCsv), D.FILES.sweep.sha256);
  const p = D.parseSweep(FX.sweepCsv);
  assert.deepEqual(p.flip, D.FLIP_CURVE); assert.deepEqual(p.stall, D.STALL_CURVE);
  // README section 4.2 table rows
  assert.equal(D.interp(D.FLIP_CURVE, 0.2).y, 3.79); assert.equal(D.interp(D.STALL_CURVE, 0.25).y, 0.88);
  near(D.interp(D.FLIP_CURVE, 0.225).y, (3.79 + 7.07) / 2);
  const rk = D.riskReading(28 / 111);
  assert.deepEqual(rk.bracket, [0.25, 0.3]); near(rk.flippedPct, 7.07 + (11.83 - 7.07) * ((28 / 111 - 0.25) / 0.05));
  near(D.interp(D.STALL_CURVE, 0.8).y, 88.29);
  assert.equal(D.interp(D.FLIP_CURVE, 0.05, 2).y, null);
  assert.equal(D.riskReading(null), null);
});

test('calendar: bundled copy matches the kit file, and joins to studionet chains', () => {
  assert.equal(sha(FX.calendarCsv), D.FILES.calendar.sha256);
  assert.equal(D.CALENDAR_CSV, FX.calendarCsv);
  const rows = D.parseCsv(D.CALENDAR_CSV); assert.equal(rows.length, 9);
  const reading = D.analyze(FX.live, { validators: VALS });
  const j = D.retirements(rows, { validators: VALS, reading, today: '2026-12-04' });
  const mistral = j.find((x) => x.model_key === 'mistral-large-2512');
  assert.deepEqual([mistral.firstChoice, mistral.inChain, mistral.liveSeats, mistral.days], [1, 1, 11, 147]);
  const sonnet = j.find((x) => x.model_key === 'claude-sonnet-5-5');
  assert.deepEqual([sonnet.firstChoice, sonnet.inChain, sonnet.liveSeats], [3, 7, 18]); // model-sunset: 7 chains, 3 first choices
  assert.equal(j.find((x) => x.model_key === 'grok-3').past, true);
  assert.equal(j.filter((x) => x.onStudionet).length, 2);
});

test('kit files cited match the kit checkout when it is next to this repo', { skip: !existsSync(KIT) }, () => {
  for (const k of ['sweep', 'summary', 'seats', 'calendar']) assert.equal(sha(readFileSync(new URL(D.FILES[k].path, KIT))), D.FILES[k].sha256, k);
  const sum = JSON.parse(readFileSync(new URL(D.FILES.summary.path, KIT)));
  assert.deepEqual(sum.observed.answering_family_counts, D.BASELINE.familyCounts);
  assert.equal(sum.observed.llm_seats, D.BASELINE.llmSeats);
  near(sum.observed.answering_family_effective_n, D.BASELINE.effective);
  near(D.concentration(D.BASELINE.familyCounts).effective, D.BASELINE.effective);
  const pom = readFileSync(new URL(D.FILES.pomReadme.path, KIT), 'utf8');
  assert.match(pom, /7 of the 13 probe answers/); assert.match(pom, /1,520/);
  const mono = readFileSync(new URL(D.FILES.monocultureReadme.path, KIT), 'utf8');
  for (const s of ['92.8%', '50.9%', '5.6%', '10%', '25%']) assert.ok(mono.includes(s), s);
});

test('walkSeconds, explorer hashes, merge and history', async () => {
  const blocks = { [0x100]: ['0xaa'], [0xfd]: ['0xbb', '0xcc'] };
  const calls = [];
  const rpc = { call: async (m, [b]) => { calls.push(b); return { transactions: blocks[parseInt(b, 16)] || [] }; } };
  const got = []; const res = await D.walkSeconds(rpc, { to: 0x100, budget: 5, onHit: (s, l) => { got.push(...l); } });
  assert.deepEqual(res, { walked: 5, found: 3 }); assert.deepEqual(got, ['0xaa', '0xbb', '0xcc']); assert.equal(calls[0], '0x100');
  const stop = await D.walkSeconds(rpc, { to: 0x100, budget: 5, onHit: () => false }); assert.equal(stop.walked, 1);
  assert.deepEqual(D.hashesFromExplorer(FX.explorerSample), [FX.live.length ? FX.explorerSample.transactions[0].hash.toLowerCase() : null]);
  const m = D.mergeTxs([{ hash: 'a', at: 1, rounds: [1] }], [{ hash: 'a', at: 1, rounds: [1, 2] }, { hash: 'b', at: 2, rounds: [] }]);
  assert.deepEqual(m.map((t) => [t.hash, t.rounds.length]), [['b', 0], ['a', 2]]);
  const r = D.analyze(FX.live);
  let hist = D.pushHistory([], D.historyRow(r, { at: 1, source: 'live' }));
  hist = D.pushHistory(hist, D.historyRow(r, { at: 2, source: 'live' }));
  assert.equal(hist.length, 1, 'the same window is not recorded twice'); assert.equal(hist[0].at, 2);
});

test('the page cites only https sources and loads no third-party scripts', () => {
  const html = readFileSync(new URL('../src/diversity.html', import.meta.url), 'utf8');
  assert.ok(!/<script[^>]+src="https?:/i.test(html)); assert.ok(!/<link[^>]+stylesheet[^>]+https?:/i.test(html));
  assert.match(html, /<script src="diversity\.js"><\/script>/);
  for (const k of Object.keys(D.FILES)) assert.match(D.fileUrl(k), /^https:\/\/github\.com\/yoyoblair333-wq\/clarke-validator-kit\/blob\/main\/research\//);
});
