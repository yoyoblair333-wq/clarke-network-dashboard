// Loaded with `node --import` by test/weather.test.mjs: replaces fetch() in the child process running
// scripts/weather-report.mjs with the synthetic chain from test/weather-scenario.mjs.
// WEATHER_SCENARIO = calm | storm | down; WEATHER_LOG = file that receives the request headers seen.
import { writeFileSync } from 'node:fs';
import { buildChain, fakeRpcFetch, CALM } from './weather-scenario.mjs';

const kind = process.env.WEATHER_SCENARIO || 'calm';
const chain = buildChain({ bradbury: (d) => (kind === 'storm' && d === '2026-12-02' ? { finality: 5400, timeouts: 30, bans: 2, appeals: 3, appealsChanged: 1, strikes: 6 } : CALM) });
const f = fakeRpcFetch(chain, { fail: kind === 'down' ? () => true : null });
globalThis.fetch = f;
// Retries in the RPC client wait 2.5 s x attempt; make the clock instant for the child.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, Math.min(ms, 1), ...a);
process.on('exit', () => { if (process.env.WEATHER_LOG) writeFileSync(process.env.WEATHER_LOG, JSON.stringify(f.calls.map((c) => c.headers))); });
