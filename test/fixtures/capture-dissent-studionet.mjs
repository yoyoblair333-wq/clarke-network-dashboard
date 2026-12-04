// Records the studionet transactions the Dissent Explorer tests replay (test/fixtures/dissent-studionet.json.gz).
// For each default contract in src/dissent/core.mjs STUDIO_SEEDS it calls sim_getTransactionsForAddress live on
// https://studio.genlayer.com/api (the same read the page makes), trims every transaction with trimStudioTx, and checks
// that the dissent rows of the trimmed record equal those of the full answer, or it stops.
// Run: node test/fixtures/capture-dissent-studionet.mjs        (reads only; about 25 MB of answers, paced 1 s)
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import * as D from '../../src/dissent/core.mjs';

const rpc = D.createRpc({ url: D.STUDIO_RPC, pace: 1000, timeoutMs: 180000 });
const byAddress = {}; const txs = {};
for (const s of D.STUDIO_SEEDS) {
  const list = await D.fetchStudioAddress(rpc, s.address);
  byAddress[s.address] = { count: list.length, bytes: JSON.stringify(list).length, hashes: list.map((t) => t.hash.toLowerCase()) };
  for (const t of list) {
    const tt = D.trimStudioTx(t);
    if (!isDeepStrictEqual(D.studioVotes(t), D.studioVotes(tt))) throw new Error(`trimming changed the votes of ${t.hash}`);
    txs[t.hash.toLowerCase()] = tt;
  }
  process.stdout.write(`ok ${s.address} ${list.length} transactions\n`);
}
const out = {
  _about: 'Recorded live from studionet (https://studio.genlayer.com/api) by test/fixtures/capture-dissent-studionet.mjs with sim_getTransactionsForAddress, one call per address in STUDIO_SEEDS. Transactions are trimmed with src/dissent/core.mjs trimStudioTx; the script checks that trimming does not change any vote row.',
  recordedAt: new Date().toISOString(), rpc: D.STUDIO_RPC, method: 'sim_getTransactionsForAddress', byAddress, txs,
};
writeFileSync(new URL('./dissent-studionet.json.gz', import.meta.url), gzipSync(JSON.stringify(out)));
console.log(`wrote ${Object.keys(txs).length} transactions; ${rpc.stats.requests} requests`);
