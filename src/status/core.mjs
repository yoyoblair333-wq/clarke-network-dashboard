// GenLayer public infrastructure status: probe classification, history storage, uptime and incidents.
// Pure logic with an injectable fetch, shared by the probe script (scripts/status-probe.mjs, run by
// .github/workflows/status-probe.yml) and the status page bundle (src/status.js). Tested in
// test/status.test.mjs without network.
//
// Where every endpoint comes from (also listed in docs/STATUS_PAGE.md):
//   * docs.genlayer.com/developers/networks ("Network URLs" table): chain RPC, chain explorer and
//     faucet for Testnet Clarke and Testnet Bradbury (both chain 4221, same three URLs), Studionet
//     GenLayer RPC (chain 61999) and Studionet explorer.
//   * genlayer-js 2.2.0 chain configs (node_modules/genlayer-js, `testnetClarke`, `testnetBradbury`,
//     `studionet`): the same chain RPC and explorer URLs, and the Studionet RPC. A test asserts they match.
//   * portal.genlayer.foundation/builders/resources: GenLayer Studio (studio.genlayer.com) and
//     the docs site (docs.genlayer.com/developers).
//   * The GenLayer Portal itself: https://portal.genlayer.foundation/

export const VERSION = 1;
export const REPO = 'yoyoblair333-wq/clarke-network-dashboard';
export const USER_AGENT = `genlayer-status-probe/1.0 (+https://github.com/${REPO}; one request per endpoint every 15 min)`;
export const INTERVAL_SEC = 900; // the workflow's cron: every 15 minutes
export const TIMEOUT_MS = 10000; // per request
export const SLOW_MS = 3000; // a successful answer slower than this is "degraded"
export const STALE_SEC = 900; // chain head older than this (no new block for 15 minutes) is "degraded"
export const MIN_FAILS = 2; // consecutive non-up probes that open an incident
export const KEEP_MONTHS = 3; // monthly history files kept in docs/status/

export const ENDPOINTS = [
  { id: 'chain-rpc', name: 'GenLayer Chain RPC', group: 'Testnet Bradbury + Clarke (chain 4221)', kind: 'rpc', url: 'https://rpc.testnet-chain.genlayer.com', chainId: 4221, head: true,
    source: 'docs.genlayer.com/developers/networks; genlayer-js testnetClarke/testnetBradbury rpcUrls' },
  { id: 'chain-explorer', name: 'Chain explorer', group: 'Testnet Bradbury + Clarke (chain 4221)', kind: 'http', url: 'https://scan.testnet-chain.genlayer.com/',
    source: 'docs.genlayer.com/developers/networks; genlayer-js testnetClarke/testnetBradbury blockExplorers' },
  { id: 'faucet', name: 'Testnet faucet', group: 'Testnet Bradbury + Clarke (chain 4221)', kind: 'http', url: 'https://testnet-faucet.genlayer.foundation',
    source: 'docs.genlayer.com/developers/networks' },
  { id: 'studionet-rpc', name: 'Studionet RPC', group: 'Studionet (chain 61999)', kind: 'rpc', url: 'https://studio.genlayer.com/api', chainId: 61999, head: false,
    source: 'docs.genlayer.com/developers/networks; genlayer-js studionet rpcUrls' },
  { id: 'studio', name: 'GenLayer Studio', group: 'Studionet (chain 61999)', kind: 'http', url: 'https://studio.genlayer.com',
    source: 'portal.genlayer.foundation/builders/resources; docs.genlayer.com/developers/networks' },
  { id: 'studionet-explorer', name: 'Studionet explorer', group: 'Studionet (chain 61999)', kind: 'http', url: 'https://explorer-studio.genlayer.com',
    source: 'docs.genlayer.com/developers/networks' },
  { id: 'docs', name: 'Documentation', group: 'Web', kind: 'http', url: 'https://docs.genlayer.com/developers',
    source: 'portal.genlayer.foundation/builders/resources' },
  { id: 'portal', name: 'GenLayer Portal', group: 'Web', kind: 'http', url: 'https://portal.genlayer.foundation/',
    source: 'portal.genlayer.foundation' },
];

export const STATE = { DOWN: 0, UP: 1, DEGRADED: 2 };
export const STATE_NAME = ['down', 'up', 'degraded'];

const short = (s, n = 90) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const hexNum = (h) => (typeof h === 'string' && /^0x[0-9a-f]+$/i.test(h) ? Number.parseInt(h, 16) : null);

/** JSON-RPC body for one endpoint: a single HTTP request (batched when we need more than the chain id). */
export function rpcBody(ep) {
  if (ep.head) {
    return [
      { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] },
      { jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] },
      { jsonrpc: '2.0', id: 3, method: 'eth_getBlockByNumber', params: ['latest', false] },
    ];
  }
  return { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] };
}

/**
 * Turn a raw measurement into a result. Pure.
 * m: { error?: string, timeout?: bool, status?: number, ms?: number, json?: any }
 * returns { s: 0|1|2, code, ms, head?, age?, note? }
 */
export function classify(ep, m, nowSec) {
  const r = { s: STATE.DOWN, code: m.status ?? 0, ms: m.ms == null ? null : Math.round(m.ms) };
  if (m.timeout) return { ...r, code: 0, note: `timeout after ${TIMEOUT_MS / 1000} s` };
  if (m.error) return { ...r, code: 0, note: short(m.error) };
  if (!(m.status >= 200 && m.status < 400)) return { ...r, note: `HTTP ${m.status}` };
  const notes = [];
  if (ep.kind === 'rpc') {
    const j = m.json;
    if (j == null) return { ...r, note: 'response is not JSON' };
    const arr = Array.isArray(j) ? j : [j];
    const byId = Object.fromEntries(arr.filter((x) => x && typeof x === 'object').map((x) => [x.id, x]));
    const first = byId[1];
    if (!first) return { ...r, note: ep.head && !Array.isArray(j) ? 'batch request not answered as a batch' : 'no JSON-RPC result' };
    if (first.error) return { ...r, note: short(`RPC error ${first.error.code}: ${first.error.message}`) };
    const cid = hexNum(first.result);
    if (cid !== ep.chainId) return { ...r, note: `eth_chainId ${cid ?? first.result}, expected ${ep.chainId}` };
    if (ep.head) {
      const bn = hexNum(byId[2]?.result);
      const blk = byId[3]?.result;
      const head = hexNum(blk?.number) ?? bn;
      const ts = hexNum(blk?.timestamp);
      if (head == null) return { ...r, note: short(byId[2]?.error?.message || byId[3]?.error?.message || 'no head block') };
      r.head = head;
      if (ts != null) {
        r.age = Math.max(0, nowSec - ts);
        if (r.age > STALE_SEC) notes.push(`head block ${fmtDur(r.age)} old`);
      } else notes.push('head block has no timestamp');
    }
  }
  if (r.ms != null && r.ms > SLOW_MS) notes.push(`slow: ${r.ms} ms`);
  r.s = notes.length ? STATE.DEGRADED : STATE.UP;
  if (notes.length) r.note = short(notes.join('; '));
  return r;
}

/** Probe one endpoint with exactly one HTTP request. fetchImpl and clock are injectable for tests. */
export async function probe(ep, { fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = TIMEOUT_MS, userAgent = USER_AGENT } = {}) {
  const t0 = now();
  const m = {};
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const init = { headers: { 'user-agent': userAgent, accept: ep.kind === 'rpc' ? 'application/json' : 'text/html,*/*' }, redirect: 'follow', signal: ctrl.signal };
    if (ep.kind === 'rpc') { init.method = 'POST'; init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(rpcBody(ep)); }
    const res = await fetchImpl(ep.url, init);
    m.status = res.status;
    if (ep.kind === 'rpc') {
      const text = await res.text();
      m.ms = now() - t0;
      try { m.json = JSON.parse(text); } catch { m.json = null; }
    } else {
      m.ms = now() - t0; // time to response headers
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
    }
  } catch (e) {
    m.ms = now() - t0;
    if (e?.name === 'AbortError' || ctrl.signal.aborted) m.timeout = true;
    else m.error = e?.cause?.code || e?.cause?.message || e?.message || String(e);
  } finally { clearTimeout(timer); }
  return classify(ep, m, Math.floor(now() / 1000));
}

/** Probe every endpoint once, in parallel. Returns a run: { t, r: { id: result } }. */
export async function probeAll(endpoints = ENDPOINTS, opts = {}) {
  const now = opts.now || (() => Date.now());
  const t = Math.floor(now() / 1000);
  const results = await Promise.all(endpoints.map((ep) => probe(ep, opts)));
  return { t, r: Object.fromEntries(endpoints.map((ep, i) => [ep.id, results[i]])) };
}

// ---- compact storage ---------------------------------------------------------------------------
// A stored run is { t, p: { id: [s, code, ms, head?, age?] }, n?: { id: note } }.
// Notes are kept only for probes that were not up, so a healthy run is about 250 bytes.

export function compactRun(run) {
  const p = {}; const n = {};
  for (const [id, x] of Object.entries(run.r)) {
    const a = [x.s, x.code, x.ms];
    if (x.head != null || x.age != null) a.push(x.head ?? null, x.age ?? null);
    p[id] = a;
    if (x.note && x.s !== STATE.UP) n[id] = x.note;
  }
  const out = { t: run.t, p };
  if (Object.keys(n).length) out.n = n;
  return out;
}

export function expandResult(run, id) {
  const a = run.p?.[id];
  if (!a) return null;
  return { t: run.t, s: a[0], code: a[1], ms: a[2], head: a[3] ?? null, age: a[4] ?? null, note: run.n?.[id] ?? null };
}

export const monthKey = (tSec) => new Date(tSec * 1000).toISOString().slice(0, 7);

/** Append a run to a month document (creating it if needed). Keeps runs sorted and unique by t. */
export function appendRun(doc, crun) {
  const d = doc && Array.isArray(doc.runs) ? { ...doc, runs: doc.runs.slice() } : { v: VERSION, month: monthKey(crun.t), runs: [] };
  if (d.runs.some((r) => r.t === crun.t)) return d;
  d.runs.push(crun);
  d.runs.sort((a, b) => a.t - b.t);
  return d;
}

/** Calendar month `n` months before 'YYYY-MM'. */
export function monthBack(month, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - n, 1));
  return d.toISOString().slice(0, 7);
}

/** Which month files to keep and which to delete: the current calendar month and the `keep - 1` before it. */
export function rotate(months, currentMonth, keep = KEEP_MONTHS) {
  const all = [...new Set([...months, currentMonth])].sort();
  const oldest = monthBack(currentMonth, keep - 1);
  const kept = all.filter((m) => m >= oldest && m <= currentMonth);
  return { keep: kept, drop: all.filter((m) => !kept.includes(m)) };
}

/** Serialise a month document with one run per line, so each probe commit is a one-line diff. */
export function serializeMonth(doc) {
  const head = JSON.stringify({ v: doc.v, month: doc.month });
  const lines = doc.runs.map((r) => JSON.stringify(r));
  return `${head.slice(0, -1)},"runs":[\n${lines.join(',\n')}\n]}\n`;
}

/** The small index file the page reads first. */
export function buildLatest(prev, crun, run, months, endpoints = ENDPOINTS) {
  return {
    v: VERSION,
    repo: REPO,
    generatedAt: new Date(crun.t * 1000).toISOString(),
    firstRun: prev?.firstRun ?? crun.t,
    runs: (prev?.runs ?? 0) + 1,
    intervalSec: INTERVAL_SEC,
    thresholds: { timeoutMs: TIMEOUT_MS, slowMs: SLOW_MS, staleSec: STALE_SEC, minFails: MIN_FAILS },
    months,
    endpoints: endpoints.map(({ id, name, group, kind, url, chainId, head, source }) => ({ id, name, group, kind, url, chainId: chainId ?? null, head: !!head, source })),
    last: { t: run.t, r: run.r },
  };
}

// ---- analysis (used by the page) ---------------------------------------------------------------

/** Merge month documents into one sorted run list. */
export function mergeRuns(docs) {
  const seen = new Map();
  for (const d of docs) for (const r of d?.runs || []) seen.set(r.t, r);
  return [...seen.values()].sort((a, b) => a.t - b.t);
}

/**
 * Uptime of one endpoint over [from, to]. Up and degraded both count as available; degraded is
 * reported separately. coverage = probes actually recorded ÷ probes the schedule would have made.
 */
export function uptime(runs, id, from, to, intervalSec = INTERVAL_SEC) {
  let probes = 0, up = 0, degraded = 0, down = 0, first = null;
  for (const run of runs) {
    if (run.t < from || run.t > to) continue;
    const a = run.p?.[id]; if (!a) continue;
    probes++; if (first == null) first = run.t;
    if (a[0] === STATE.UP) up++; else if (a[0] === STATE.DEGRADED) degraded++; else down++;
  }
  const expected = Math.max(1, Math.floor((to - from) / intervalSec));
  return { probes, up, degraded, down, first, pct: probes ? ((up + degraded) / probes) * 100 : null, coverage: Math.min(1, probes / expected), partial: first == null || first - from > intervalSec * 2 };
}

/**
 * Incidents from consecutive failures. An incident is a streak of at least `minFails` consecutive
 * probes of one endpoint that are not "up". It starts at the first probe of the streak and ends at
 * the next "up" probe (resolved), or stays ongoing.
 * kind: 'outage' when any probe in the streak was down, otherwise 'degraded'.
 * A single bad probe between good ones is a blip and is not an incident.
 */
export function incidents(runs, id, { minFails = MIN_FAILS } = {}) {
  const out = []; let cur = null;
  const close = (endT) => {
    if (cur && cur.probes >= minFails) out.push({ ...cur, end: endT, ongoing: endT == null, duration: endT == null ? null : endT - cur.start });
    cur = null;
  };
  for (const run of runs) {
    const a = run.p?.[id]; if (!a) continue;
    if (a[0] === STATE.UP) { close(run.t); continue; }
    if (!cur) cur = { id, start: run.t, last: run.t, probes: 0, down: 0, degraded: 0, notes: [], kind: 'degraded' };
    cur.probes++; cur.last = run.t;
    if (a[0] === STATE.DOWN) { cur.down++; cur.kind = 'outage'; } else cur.degraded++;
    const note = run.n?.[id];
    if (note && !cur.notes.includes(note) && cur.notes.length < 3) cur.notes.push(note);
  }
  if (cur) close(null);
  return out;
}

export function allIncidents(runs, ids, opts) {
  return ids.flatMap((id) => incidents(runs, id, opts)).sort((a, b) => b.start - a.start);
}

/** Per-day buckets for the 30-day strip: worst state of each UTC day, or null with no data. */
export function dailyStrip(runs, id, endT, days = 30) {
  const dayEnd = Math.floor(endT / 86400) * 86400 + 86400;
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const from = dayEnd - (i + 1) * 86400; const to = dayEnd - i * 86400 - 1;
    const u = uptime(runs, id, from, to);
    out.push({ day: new Date(from * 1000).toISOString().slice(0, 10), probes: u.probes, pct: u.pct, down: u.down, degraded: u.degraded,
      state: u.probes === 0 ? null : u.down ? STATE.DOWN : u.degraded ? STATE.DEGRADED : STATE.UP });
  }
  return out;
}

/** Latency points for a sparkline: [{ t, ms, s }] within [from, to]. Down probes carry ms = null. */
export function latencySeries(runs, id, from, to = Infinity) {
  const out = [];
  for (const run of runs) {
    if (run.t < from || run.t > to) continue;
    const a = run.p?.[id]; if (!a) continue;
    out.push({ t: run.t, ms: a[0] === STATE.DOWN ? null : a[2], s: a[0] });
  }
  return out;
}

/** How fresh the recorded data is: 'fresh' (on schedule), 'late' (one or two runs missed), 'stale'. */
export function freshness(lastT, nowSec, intervalSec = INTERVAL_SEC) {
  if (lastT == null) return 'none';
  const age = nowSec - lastT;
  if (age <= intervalSec * 2) return 'fresh';
  if (age <= intervalSec * 4) return 'late';
  return 'stale';
}

/** Overall banner from the latest run. */
export function overall(lastResults) {
  const v = Object.values(lastResults || {});
  if (!v.length) return 'unknown';
  const down = v.filter((x) => x.s === STATE.DOWN).length;
  const deg = v.filter((x) => x.s === STATE.DEGRADED).length;
  if (down === 0 && deg === 0) return 'operational';
  if (down === 0) return 'degraded';
  return down === v.length ? 'major' : 'partial';
}

export function fmtDur(sec) {
  if (sec == null) return '—';
  sec = Math.round(sec);
  if (sec < 90) return `${sec} s`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  if (sec < 172800) { const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60); return m ? `${h} h ${m} min` : `${h} h`; }
  return `${Math.round(sec / 86400)} d`;
}

/** Months the page needs to load for a window ending at endT. */
export function monthsFor(endT, windowSec, available) {
  const need = new Set([monthKey(endT), monthKey(endT - windowSec)]);
  return (available || []).filter((m) => need.has(m) || (m >= monthKey(endT - windowSec) && m <= monthKey(endT)));
}
