#!/usr/bin/env node
// Status probe: checks every GenLayer public endpoint once and appends the result to
// docs/status/history-YYYY-MM.json, then rewrites docs/status/latest.json.
// Run by .github/workflows/status-probe.yml every 15 minutes. No dependencies (Node 18+).
//
//   node scripts/status-probe.mjs            probe and write into docs/status/
//   node scripts/status-probe.mjs --dry-run  probe and print the run, write nothing
//   node scripts/status-probe.mjs --dir X    write into directory X instead
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from '../src/status/core.mjs';

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const di = args.indexOf('--dir');
const dir = di >= 0 ? args[di + 1] : join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'status');

const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };

const run = await S.probeAll(S.ENDPOINTS);
for (const ep of S.ENDPOINTS) {
  const x = run.r[ep.id];
  console.log(`${S.STATE_NAME[x.s].padEnd(8)} ${String(x.code).padStart(3)} ${String(x.ms ?? '-').padStart(6)} ms  ${ep.id}${x.head != null ? `  head ${x.head} age ${x.age}s` : ''}${x.note ? `  (${x.note})` : ''}`);
}
if (dry) { console.log(JSON.stringify(S.compactRun(run))); process.exit(0); }

mkdirSync(dir, { recursive: true });
const crun = S.compactRun(run);
const month = S.monthKey(crun.t);
const file = join(dir, `history-${month}.json`);
writeFileSync(file, S.serializeMonth(S.appendRun(readJson(file), crun)));

const present = readdirSync(dir).map((f) => /^history-(\d{4}-\d{2})\.json$/.exec(f)?.[1]).filter(Boolean);
const { keep, drop } = S.rotate(present, month);
for (const m of drop) { const p = join(dir, `history-${m}.json`); if (existsSync(p)) unlinkSync(p); console.log(`rotated out ${p}`); }

const prev = readJson(join(dir, 'latest.json'));
writeFileSync(join(dir, 'latest.json'), JSON.stringify(S.buildLatest(prev, crun, run, keep), null, 1) + '\n');
console.log(`appended run ${crun.t} to ${file}; months kept: ${keep.join(', ')}`);
