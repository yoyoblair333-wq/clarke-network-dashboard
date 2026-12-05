// Records the studionet message trees the Message Explorer tests replay (test/fixtures/messages-studionet.json).
// The hashes come from clarke-validator-kit research/accepted-messages-appeals (data/runs.json): parents whose
// on-accepted and on-finalized messages created child transactions on studionet on 5 Dec 2026, one of them with an
// appeal that overturned the outcome. Each record is fetched live from https://studio.genlayer.com/api with
// eth_getTransactionByHash (the read the page makes), trimmed to the fields src/messages/core.mjs studioNode() reads,
// and checked: studioNode of the trimmed record must equal studioNode of the full one, or the script stops.
// Run: node test/fixtures/capture-messages-studionet.mjs
import { writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import * as M from '../../src/messages/core.mjs';

const CASES = [
  { hash: '0x64c55fbdac46e1e86f2f4ab4f32ec16cf970a3833eedfcc9b81960e81cbe383c', why: 'Parent whose appeal overturned the outcome: 4 children, 2 of them from the overturned execution (arm A3)' },
  { hash: '0x9ed299d4b38ba9c1e1eb61c8bc4ff45a7d0d34224bb6e0d90f7f4908e2208878', why: 'A child (the on-finalized commit of the parent above): the reader climbs to the root' },
  { hash: '0x65511ff9fd85e875f3608f6a42de9d89a3adee0e54ff7ac6a6923ce5bcc4d75f', why: 'Parent with no appeal: 3 children, 2 on accepted and 1 on finalized (arm A0)' },
  { hash: '0x8e4947d3404ea5974d3116d5f21b351ac4925ad1440061bc65ac785b5e8bd0c2', why: 'Control: a transaction with no messages (Transaction Autopsy example)' },
];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && k in o).map((k) => [k, o[k]]));
const FA = ['message_fee_budget', 'message_fee_consumed', 'message_fee_refunded', 'external_message_fee_reserved', 'external_message_fee_reimbursed', 'external_message_fee_settled', 'external_message_fee_remainder', 'external_message_events'];
const trim = (t) => ({
  ...pick(t, ['hash', 'tx_id', 'status', 'result_name', 'from_address', 'to_address', 'value', 'triggered_by', 'triggered_on', 'triggered_transactions', 'created_at', 'appealed', 'messages']),
  data: { ...pick(t.data, ['calldata']), fee_accounting: pick(t.data?.fee_accounting || {}, FA) },
  consensus_history: { consensus_results: (t.consensus_history?.consensus_results || []).map(() => ({})) },
});
const rpc = M.createRpc({ url: M.STUDIO_RPC, pace: 500 });
const records = {}; const cache = new Map(); const raw = new Map();
const realGet = rpc.call; rpc.call = async (m, p) => { const r = await realGet(m, p); if (m === 'eth_getTransactionByHash' && r) raw.set(String(p[0]).toLowerCase(), r); return r; };
const trees = {};
for (const c of CASES) {
  const t = await M.fetchStudioTree(rpc, c.hash, { cache });
  if (!t) throw new Error(`studionet does not know ${c.hash}`);
  trees[c.hash] = { why: c.why, root: t.root, nodes: t.byHash.size };
  process.stdout.write(`ok ${c.hash.slice(0, 12)} root ${t.root.slice(0, 12)} nodes ${t.byHash.size}\n`);
}
for (const [h, t] of raw) {
  const tt = trim(t);
  if (!isDeepStrictEqual(M.studioNode(t), M.studioNode(tt))) throw new Error(`trimming changed studioNode of ${h}`);
  records[h] = tt;
}
writeFileSync(new URL('./messages-studionet.json', import.meta.url), JSON.stringify({
  _about: 'Studionet transactions recorded for test/messages.test.mjs by test/fixtures/capture-messages-studionet.mjs (eth_getTransactionByHash, trimmed).',
  recordedAt: new Date().toISOString(), rpc: M.STUDIO_RPC, cases: trees, records,
}));
console.log('records', Object.keys(records).length);
