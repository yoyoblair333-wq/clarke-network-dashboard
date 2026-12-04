// Unit tests for the GenLayer public infrastructure status page (src/status/core.mjs) and its probe.
// Run: npm test     (node --test, no network: fetch is mocked)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { testnetClarke, testnetBradbury, studionet } from 'genlayer-js/chains';
import * as S from '../src/status/core.mjs';

const FX = JSON.parse(readFileSync(new URL('./fixtures/status-runs.json', import.meta.url)));
const EP = Object.fromEntries(S.ENDPOINTS.map((e) => [e.id, e]));
const NOW = 1764720000;
const hex = (n) => '0x' + n.toString(16);

/** A fake fetch that records every call and answers from a handler. */
function fakeFetch(handler) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    const r = await handler(url, init);
    if (r instanceof Error) throw r;
    const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? '');
    let cancelled = false;
    return { status: r.status ?? 200, text: async () => body, body: { cancel: async () => { cancelled = true; } }, get cancelled() { return cancelled; } };
  };
  f.calls = calls;
  return f;
}
const clock = (startMs, stepMs) => { let t = startMs; return () => (t += stepMs); };

test('endpoints match the genlayer-js chain configs', () => {
  assert.equal(testnetClarke.id, 4221); assert.equal(testnetBradbury.id, 4221); assert.equal(studionet.id, 61999);
  assert.equal(EP['chain-rpc'].url, testnetClarke.rpcUrls.default.http[0]);
  assert.equal(EP['chain-rpc'].url, testnetBradbury.rpcUrls.default.http[0]);
  assert.equal(EP['chain-rpc'].chainId, testnetClarke.id);
  assert.equal(EP['chain-explorer'].url.replace(/\/$/, ''), testnetClarke.blockExplorers.default.url.replace(/\/$/, ''));
  assert.equal(EP['chain-explorer'].url.replace(/\/$/, ''), testnetBradbury.blockExplorers.default.url.replace(/\/$/, ''));
  assert.equal(EP['studionet-rpc'].url, studionet.rpcUrls.default.http[0]);
  assert.equal(EP['studionet-rpc'].chainId, studionet.id);
  assert.equal(new Set(S.ENDPOINTS.map((e) => e.id)).size, S.ENDPOINTS.length);
  for (const e of S.ENDPOINTS) { assert.match(e.url, /^https:\/\//); assert.ok(e.source, `${e.id} cites a source`); }
});

test('chain RPC probe: one batched request, chain id, head block and its age', async () => {
  const f = fakeFetch((url, init) => {
    const body = JSON.parse(init.body);
    assert.ok(Array.isArray(body)); assert.deepEqual(body.map((x) => x.method), ['eth_chainId', 'eth_blockNumber', 'eth_getBlockByNumber']);
    return { body: [{ id: 3, result: { number: hex(1500), timestamp: hex(NOW - 6) } }, { id: 1, result: hex(4221) }, { id: 2, result: hex(1500) }] };
  });
  const r = await S.probe(EP['chain-rpc'], { fetchImpl: f, now: clock(NOW * 1000, 150) });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].init.method, 'POST');
  assert.match(f.calls[0].init.headers['user-agent'], /clarke-network-dashboard/);
  assert.deepEqual({ s: r.s, code: r.code, ms: r.ms, head: r.head }, { s: S.STATE.UP, code: 200, ms: 150, head: 1500 });
  assert.ok(r.age >= 6 && r.age <= 7);
});

test('chain RPC: stale head, wrong chain, RPC error and non-batch answers', () => {
  const ep = EP['chain-rpc'];
  const ok = (blk, cid = 4221) => ({ status: 200, ms: 100, json: [{ id: 1, result: hex(cid) }, { id: 2, result: hex(10) }, { id: 3, result: blk }] });
  const stale = S.classify(ep, ok({ number: hex(10), timestamp: hex(NOW - 1800) }), NOW);
  assert.equal(stale.s, S.STATE.DEGRADED); assert.match(stale.note, /head block 30 min old/); assert.equal(stale.age, 1800);
  const fresh = S.classify(ep, ok({ number: hex(10), timestamp: hex(NOW - S.STALE_SEC) }), NOW);
  assert.equal(fresh.s, S.STATE.UP);
  const wrong = S.classify(ep, ok({ number: hex(10), timestamp: hex(NOW) }, 1), NOW);
  assert.equal(wrong.s, S.STATE.DOWN); assert.match(wrong.note, /expected 4221/);
  const err = S.classify(ep, { status: 200, ms: 50, json: [{ id: 1, error: { code: -32017, message: 'rate limited' } }] }, NOW);
  assert.equal(err.s, S.STATE.DOWN); assert.match(err.note, /-32017/);
  const single = S.classify(ep, { status: 200, ms: 50, json: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'batch not supported' } } }, NOW);
  assert.equal(single.s, S.STATE.DOWN); assert.match(single.note, /batch/);
  const noJson = S.classify(ep, { status: 200, ms: 50, json: null }, NOW);
  assert.equal(noJson.s, S.STATE.DOWN);
  const noTs = S.classify(ep, ok({ number: hex(10) }), NOW);
  assert.equal(noTs.s, S.STATE.DEGRADED); assert.equal(noTs.head, 10);
  const slow = S.classify(ep, { ...ok({ number: hex(10), timestamp: hex(NOW) }), ms: S.SLOW_MS + 1 }, NOW);
  assert.equal(slow.s, S.STATE.DEGRADED); assert.match(slow.note, /slow/);
});

test('studionet RPC: single eth_chainId call, no head freshness', async () => {
  const f = fakeFetch((url, init) => { const b = JSON.parse(init.body); assert.equal(b.method, 'eth_chainId'); return { body: { jsonrpc: '2.0', id: 1, result: hex(61999) } }; });
  const r = await S.probe(EP['studionet-rpc'], { fetchImpl: f, now: clock(NOW * 1000, 80) });
  assert.equal(r.s, S.STATE.UP); assert.equal(r.head, undefined); assert.equal(f.calls.length, 1);
});

test('web probes: status codes, body not downloaded, network errors and timeouts', async () => {
  const ep = EP.docs;
  let resp;
  const f0 = fakeFetch(() => ({ status: 200, body: '<html>' }));
  const f = async (u, i) => (resp = await f0(u, i)); f.calls = f0.calls;
  const up = await S.probe(ep, { fetchImpl: f, now: clock(NOW * 1000, 200) });
  assert.equal(up.s, S.STATE.UP); assert.equal(resp.cancelled, true, 'body cancelled after headers'); assert.equal(f.calls[0].init.method, undefined); assert.equal(f.calls[0].init.redirect, 'follow');
  for (const [status, s] of [[301, S.STATE.UP], [404, S.STATE.DOWN], [500, S.STATE.DOWN], [503, S.STATE.DOWN]]) {
    const r = await S.probe(ep, { fetchImpl: fakeFetch(() => ({ status })), now: clock(0, 10) });
    assert.equal(r.s, s, `HTTP ${status}`); assert.equal(r.code, status);
  }
  const dns = await S.probe(ep, { fetchImpl: fakeFetch(() => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })), now: clock(0, 10) });
  assert.deepEqual([dns.s, dns.code, dns.note], [S.STATE.DOWN, 0, 'ENOTFOUND']);
  const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  const to = await S.probe(ep, { fetchImpl: hang, timeoutMs: 30, now: clock(0, 10) });
  assert.equal(to.s, S.STATE.DOWN); assert.match(to.note, /timeout/);
});

test('probeAll makes exactly one request per endpoint', async () => {
  const f = fakeFetch((url, init) => {
    if (url === EP['chain-rpc'].url) return { body: [{ id: 1, result: hex(4221) }, { id: 2, result: hex(5) }, { id: 3, result: { number: hex(5), timestamp: hex(NOW) } }] };
    if (url === EP['studionet-rpc'].url) return { body: { id: 1, result: hex(61999) } };
    return { status: 200 };
  });
  const run = await S.probeAll(S.ENDPOINTS, { fetchImpl: f, now: clock(NOW * 1000, 1) });
  assert.equal(f.calls.length, S.ENDPOINTS.length);
  assert.deepEqual(new Set(f.calls.map((c) => c.url)), new Set(S.ENDPOINTS.map((e) => e.url)));
  assert.ok(Object.values(run.r).every((x) => x.s === S.STATE.UP));
  assert.equal(S.overall(run.r), 'operational');
});

test('compact storage round-trips and keeps notes only for problems', () => {
  const run = { t: NOW, r: { a: { s: 1, code: 200, ms: 120 }, b: { s: 2, code: 200, ms: 99, head: 7, age: 1000, note: 'head block 17 min old' }, c: { s: 0, code: 0, ms: 10000, note: 'timeout' }, d: { s: 1, code: 200, ms: 5, note: 'ignored' } } };
  const c = S.compactRun(run);
  assert.deepEqual(c.p.a, [1, 200, 120]); assert.deepEqual(c.p.b, [2, 200, 99, 7, 1000]);
  assert.deepEqual(c.n, { b: 'head block 17 min old', c: 'timeout' });
  assert.deepEqual(S.expandResult(c, 'b'), { t: NOW, s: 2, code: 200, ms: 99, head: 7, age: 1000, note: 'head block 17 min old' });
  assert.equal(S.expandResult(c, 'zz'), null);
  assert.ok(JSON.stringify(S.compactRun({ t: NOW, r: Object.fromEntries(S.ENDPOINTS.map((e) => [e.id, { s: 1, code: 200, ms: 1234, ...(e.head ? { head: 1234567, age: 12 } : {}) }])) })).length < 300);
});

test('month files: append is idempotent and sorted, serialised one run per line', () => {
  let d = S.appendRun(null, { t: NOW + 900, p: {} });
  d = S.appendRun(d, { t: NOW, p: {} });
  d = S.appendRun(d, { t: NOW, p: { dup: 1 } });
  assert.deepEqual(d.runs.map((r) => r.t), [NOW, NOW + 900]); assert.equal(d.month, '2025-12');
  const text = S.serializeMonth(d);
  assert.deepEqual(JSON.parse(text), d);
  assert.equal(text.trim().split('\n').length, 2 + d.runs.length);
});

test('rotation keeps the newest three months', () => {
  assert.deepEqual(S.rotate(['2026-09', '2026-10', '2026-11'], '2026-12'), { keep: ['2026-10', '2026-11', '2026-12'], drop: ['2026-09'] });
  assert.deepEqual(S.rotate([], '2026-12'), { keep: ['2026-12'], drop: [] });
  assert.deepEqual(S.rotate(['2026-12'], '2026-12'), { keep: ['2026-12'], drop: [] });
  assert.deepEqual(S.rotate(['2025-01', '2026-01', '2099-01'], '2026-02'), { keep: ['2026-01', '2026-02'], drop: ['2025-01', '2099-01'] });
  assert.equal(S.monthBack('2026-01', 2), '2025-11');
});

test('uptime counts degraded as available and reports coverage', () => {
  const runs = FX.runs; const from = runs[0].t; const to = runs.at(-1).t;
  const a = S.uptime(runs, 'a', from, to);
  assert.deepEqual([a.probes, a.up, a.degraded, a.down, a.pct], [10, 3, 3, 4, 60]);
  const b = S.uptime(runs, 'b', from, to);
  assert.deepEqual([b.probes, b.up, b.degraded, b.down, b.pct], [10, 5, 2, 3, 70]);
  assert.equal(a.coverage, 1); assert.equal(a.partial, false);
  const wide = S.uptime(runs, 'a', to - 86400, to);
  assert.equal(wide.partial, true); assert.ok(wide.coverage < 0.15);
  assert.equal(S.uptime(runs, 'none', from, to).pct, null);
  assert.equal(S.uptime([], 'a', from, to).probes, 0);
});

test('incidents come from consecutive failures; single blips are ignored', () => {
  const ia = S.incidents(FX.runs, 'a');
  assert.equal(ia.length, 2);
  assert.deepEqual({ kind: ia[0].kind, start: ia[0].start, end: ia[0].end, duration: ia[0].duration, probes: ia[0].probes, ongoing: ia[0].ongoing },
    { kind: 'outage', start: 1764722700, end: 1764725400, duration: 2700, probes: 3, ongoing: false });
  assert.deepEqual(ia[0].notes, ['ENOTFOUND', 'HTTP 503']);
  assert.deepEqual({ kind: ia[1].kind, ongoing: ia[1].ongoing, probes: ia[1].probes, end: ia[1].end }, { kind: 'degraded', ongoing: true, probes: 3, end: null });
  const ib = S.incidents(FX.runs, 'b');
  assert.deepEqual(ib.map((x) => [x.kind, x.start, x.end, x.down, x.degraded]), [['outage', 1764721800, 1764724500, 1, 2], ['outage', 1764727200, null, 2, 0]]);
  assert.equal(S.incidents(FX.runs, 'a', { minFails: 1 }).length, 3, 'with minFails 1 the blip counts');
  assert.equal(S.incidents(FX.runs, 'b', { minFails: 4 }).length, 0);
  const all = S.allIncidents(FX.runs, ['a', 'b']);
  assert.equal(all.length, 4); assert.ok(all.every((x, i) => i === 0 || all[i - 1].start >= x.start));
});

test('sparkline series, daily strip, freshness and overall banner', () => {
  const ls = S.latencySeries(FX.runs, 'a', 0);
  assert.equal(ls.length, 10); assert.equal(ls[1].ms, null); assert.equal(ls[7].ms, 3500);
  const strip = S.dailyStrip(FX.runs, 'a', FX.runs.at(-1).t, 30);
  assert.equal(strip.length, 30); assert.equal(strip.at(-1).state, S.STATE.DOWN); assert.equal(strip.at(-1).probes, 10);
  assert.ok(strip.slice(0, -1).every((d) => d.state === null && d.probes === 0));
  assert.equal(S.freshness(null, NOW), 'none');
  assert.equal(S.freshness(NOW - 900, NOW), 'fresh'); assert.equal(S.freshness(NOW - 2700, NOW), 'late'); assert.equal(S.freshness(NOW - 7200, NOW), 'stale');
  assert.equal(S.overall({}), 'unknown');
  assert.equal(S.overall({ a: { s: 1 }, b: { s: 2 } }), 'degraded');
  assert.equal(S.overall({ a: { s: 1 }, b: { s: 0 } }), 'partial');
  assert.equal(S.overall({ a: { s: 0 } }), 'major');
  assert.deepEqual(S.monthsFor(Date.UTC(2026, 11, 3) / 1000, 30 * 86400, ['2026-10', '2026-11', '2026-12']), ['2026-11', '2026-12']);
  assert.equal(S.fmtDur(2700), '45 min'); assert.equal(S.fmtDur(9000), '2 h 30 min');
});

test('buildLatest keeps the first run and counts runs', () => {
  const run = { t: NOW, r: { a: { s: 1, code: 200, ms: 1 } } };
  const l1 = S.buildLatest(null, S.compactRun(run), run, ['2025-12']);
  assert.equal(l1.firstRun, NOW); assert.equal(l1.runs, 1); assert.equal(l1.endpoints.length, S.ENDPOINTS.length);
  const l2 = S.buildLatest(l1, S.compactRun({ ...run, t: NOW + 900 }), { ...run, t: NOW + 900 }, ['2025-12']);
  assert.equal(l2.firstRun, NOW); assert.equal(l2.runs, 2); assert.equal(l2.last.t, NOW + 900);
});

test('the repository ships no recorded history (nothing seeded)', () => {
  const dir = new URL('../docs/status/', import.meta.url);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
  // Data files appear only once the workflow has run; any that exist must be real probe output.
  for (const f of files) {
    const j = JSON.parse(readFileSync(new URL(f, dir)));
    assert.ok(!('_comment' in j), `${f} looks like a fixture`);
  }
});

test('probe script writes month and latest files (offline, every endpoint down)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'status-'));
  writeFileSync(join(dir, 'history-2000-01.json'), '{"v":1,"month":"2000-01","runs":[]}');
  for (const m of ['2099-01']) writeFileSync(join(dir, `history-${m}.json`), '{"v":1,"month":"' + m + '","runs":[]}');
  // A proxy that refuses everything keeps the test offline even where the network is open.
  const pre = join(mkdtempSync(join(tmpdir(), 'pre-')), 'offline.mjs');
  writeFileSync(pre, 'globalThis.fetch = async () => { throw new TypeError("offline test"); };\n');
  execFileSync(process.execPath, ['--import', pre, 'scripts/status-probe.mjs', '--dir', dir], { cwd: new URL('..', import.meta.url), stdio: 'pipe' });
  const files = readdirSync(dir).sort();
  assert.ok(!files.includes('history-2000-01.json'), 'old month rotated out');
  assert.ok(!files.includes('history-2099-01.json'), 'future month rotated out');
  const latest = JSON.parse(readFileSync(join(dir, 'latest.json')));
  assert.equal(latest.runs, 1); assert.equal(latest.endpoints.length, S.ENDPOINTS.length);
  assert.ok(Object.values(latest.last.r).every((x) => x.s === S.STATE.DOWN && /offline test/.test(x.note)));
  const month = JSON.parse(readFileSync(join(dir, `history-${S.monthKey(latest.last.t)}.json`)));
  assert.equal(month.runs.length, 1);
});
