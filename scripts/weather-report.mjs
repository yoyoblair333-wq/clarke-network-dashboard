#!/usr/bin/env node
// GenLayer Network Weather: reads Bradbury and Clarke (chain 4221) for the last UTC day and the seven before it,
// writes docs/weather/YYYY-MM-DD.json, docs/weather/latest.json and docs/weather/index.json.
// Run once a day by .github/workflows/weather-report.yml. Logic: src/weather/core.mjs (shared with the page).
//
//   node scripts/weather-report.mjs                    report on yesterday (UTC)
//   node scripts/weather-report.mjs --date 2026-12-02  report on that day
//   node scripts/weather-report.mjs --dry-run          print the briefing, write nothing
//   node scripts/weather-report.mjs --dir X            write into directory X instead
//   node scripts/weather-report.mjs --rpc URL          read another RPC endpoint
// Earlier days of the scanned week that have no file yet (or only a "no reading" file) are written too, marked backfilled.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../src/consensus/core.mjs';
import * as W from '../src/weather/core.mjs';
import { readViews } from '../src/weather/views.mjs';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const dry = args.includes('--dry-run');
const dir = opt('--dir') || join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'weather');
const url = opt('--rpc') || W.DEFAULT_RPC;
const nowTs = Math.floor(Date.now() / 1000);
const date = opt('--date') || W.utcDate(nowTs - W.DAY);
if (!W.isDate(date)) { console.error(`bad --date ${date}`); process.exit(2); }
if (W.dayStart(date) + W.DAY > nowTs) { console.error(`${date} has not ended yet (UTC)`); process.exit(2); }

const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const write = (name, obj) => writeFileSync(join(dir, name), JSON.stringify(obj, null, 1) + '\n');

// A normal User-Agent: the RPC answers 403 to some library defaults.
const fetchImpl = (u, init = {}) => fetch(u, { ...init, headers: { ...(init.headers || {}), 'user-agent': W.USER_AGENT, accept: 'application/json' } });
const rpc = C.createRpc({ url, fetchImpl, onEvent: (e) => { if (e.type === 'retry') console.log(`retry ${e.method} #${e.attempt}: ${e.message}`); } });
const windows = W.windowsFor({ date });
let lastPhase = '';
const onPhase = (p, pc) => { const line = pc == null ? p : `${p} ${pc}%`; if (p !== lastPhase || (pc != null && pc % 20 === 0)) { console.log(line); lastPhase = p; } };

let res = null; let error = null;
try { res = await W.collect(rpc, { windows, onPhase, readViews: () => readViews(rpc) }); } catch (e) { error = String(e?.message || e); console.error(`chain read failed: ${error}`); }

const generatedAt = new Date().toISOString();
const reports = [];
if (res) {
  const coverage = { rpc: url, head: res.head, headTs: res.headTs, scanFrom: res.scanFrom, scanTo: res.scanTo, scanFromTs: res.scanFromTs, logsCarryTimestamps: res.logsCarryTimestamps,
    rawLogs: res.counts.rawLogs, events: res.counts.events, undecoded: res.counts.undecoded, headerReads: res.counts.headerReads, unattributedStrikes: res.unattributed,
    rpcRequests: res.rpc?.requests ?? null, rateLimited: res.rpc?.rateLimited ?? null };
  windows.forEach((w, k) => {
    const perDep = Object.fromEntries(W.DEP_LIST.map((d) => [d.key, res.perDep[d.key].slice(0, k + 1)]));
    const r = W.buildReport({ date: w.date, fromTs: w.fromTs, toTs: w.toTs, mode: 'daily', perDep, views: w.current ? res.views : {}, generatedAt, source: 'github-actions', coverage });
    if (!w.current) r.backfilled = true;
    reports.push(r);
  });
} else {
  const w = windows[windows.length - 1];
  const r = W.buildReport({ date: w.date, fromTs: w.fromTs, toTs: w.toTs, mode: 'daily', perDep: {}, generatedAt, source: 'github-actions', coverage: { rpc: url }, notes: [`The chain could not be read: ${error}`] });
  reports.push(r);
}

const current = reports[reports.length - 1];
console.log(`\n${current.headline} (${current.date})`);
for (const d of W.DEP_LIST) console.log(`\n[${d.name}] ${current.deployments[d.key].text.sentences.join(' ')}`);
if (dry) process.exit(0);

mkdirSync(dir, { recursive: true });
let index = readJson(join(dir, 'index.json')); let wroteCurrent = false;
for (const r of reports) {
  const file = `${r.date}.json`;
  const old = readJson(join(dir, file));
  if (old && old.condition !== 'unknown' && (r.backfilled || r.condition === 'unknown')) continue; // never replace a reading with a backfill or with no reading
  write(file, r); if (r === current) wroteCurrent = true; index = W.mergeIndex(index, W.indexRow(r)); console.log(`wrote ${file}${r.backfilled ? ' (backfilled)' : ''}`);
}
write('index.json', index);
const latest = readJson(join(dir, 'latest.json'));
if (wroteCurrent && (!latest || !latest.date || latest.date <= current.date)) write('latest.json', current);
if (error) console.log(`::warning::weather report for ${current.date} has no reading: ${error}`);
