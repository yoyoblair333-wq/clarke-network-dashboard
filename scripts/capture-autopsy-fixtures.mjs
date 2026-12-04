// Records the studionet transactions the Transaction Autopsy tests replay (test/fixtures/autopsy-studionet.json).
// Every hash comes from data saved in clarke-validator-kit (research/equivalence-benchmark, research/gas-simulator-scenarios,
// integrations/glevm). Each answer is fetched live from https://studio.genlayer.com/api with eth_getTransactionByHash,
// trimmed to the fields src/autopsy/core.mjs reads, and checked: the autopsy of the trimmed record must equal the
// autopsy of the full one, or the script stops. Contract sources come from gen_getContractCode.
// Run: node scripts/capture-autopsy-fixtures.mjs
import { writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import * as A from '../src/autopsy/core.mjs';

const CASES = [
  ...A.EXAMPLES.filter((x) => x.net === 'studionet').map((x) => ({ hash: x.hash, why: x.label, source: x.source })),
  { hash: '0x8e4947d3404ea5974d3116d5f21b351ac4925ad1440061bc65ac785b5e8bd0c2', why: 'Undetermined after two rotations, same output each time', source: 'research/gas-simulator-scenarios S04' },
  { hash: '0x4e9ad36ffc51dbe1d7bd8f82f7575db2127ec3856190be498e4327ac69ebf73e', why: 'Leader appeal failed', source: 'research/gas-simulator-scenarios S09' },
  { hash: '0x4229dfd78872f8f78b77c1ed1135dc005a0d316ecaf4fe38f32aa24fcc2c541b', why: 'Validators timed out', source: 'research/gas-simulator-scenarios S11' },
  { hash: '0xcff06f6f9ee8913b8f43d2321814d354b4e2cfae6b0e9c15939bc602ea8c42a4', why: 'Leader timeout, appeal refunded', source: 'research/gas-simulator-scenarios S12' },
  { hash: '0xe08ff506baf0268e74289cb45359d09148aa76545da7e180ce3d1b503dcfb234', why: 'A deployment', source: 'integrations/glevm live evidence #1' },
];

// Fields kept (everything src/autopsy/core.mjs reads). Nothing is rewritten except: genvm_result keeps error_code and
// stderr, node_config keeps address/model/provider and the primary/secondary model labels, monitoring keeps the phase
// timestamps plus PROPOSING.LEADER.RUN_END / EXECUTION_FINISHED, appeal_bonds drop admissionRollback/fundingBreakdown,
// and a deployment's contract_code is cut to 64 characters.
const pick = (o, keys) => (o && typeof o === 'object' ? Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]])) : o);
const node = (nc) => nc && ({ ...pick(nc, ['address', 'model', 'provider']), ...(nc.primary_model ? { primary_model: pick(nc.primary_model, ['model', 'provider']) } : {}), ...(nc.secondary_model ? { secondary_model: pick(nc.secondary_model, ['model']) } : {}) });
const receipt = (x) => x && ({ ...pick(x, ['mode', 'vote', 'result', 'eq_outputs', 'processing_time', 'execution_result', 'nondet_disagree']), node_config: node(x.node_config), genvm_result: x.genvm_result && typeof x.genvm_result === 'object' ? pick(x.genvm_result, ['error_code', 'stderr']) : x.genvm_result ?? null });
const MON = ['PROPOSING.LEADER.RUN_END', 'PROPOSING.LEADER.EXECUTION_FINISHED'];
function trim(t) {
  const fa = t.data?.fee_accounting || {};
  return {
    ...pick(t, ['hash', 'tx_id', 'from_address', 'to_address', 'type', 'status', 'result_name', 'txExecutionResultName', 'leader_only', 'execution_mode', 'created_timestamp', 'created_at', 'num_of_initial_validators', 'appealed', 'appeal_failed', 'timestamp_appeal']),
    fees: pick(t.fees, ['consumed', 'distribution']),
    data: {
      ...pick(t.data, ['calldata']), ...(t.data?.contract_code ? { contract_code: String(t.data.contract_code).slice(0, 64) + '…[trimmed]' } : {}),
      fee_accounting: { ...pick(fa, ['historical_execution_attempts', 'settlement_rounds', 'appeal_bond_settlements', 'refunds', 'fees_distribution', 'execution_fee_consumed']), appeal_bonds: (fa.appeal_bonds || []).map((b) => { const { admissionRollback, fundingBreakdown, ...rest } = b; return rest; }) },
    },
    consensus_history: {
      ...pick(t.consensus_history, ['latestDecision', 'current_monitoring', 'current_status_changes']),
      consensus_results: (t.consensus_history?.consensus_results || []).map((r) => ({
        ...pick(r, ['consensus_round', 'status_changes']),
        monitoring: Object.fromEntries(Object.entries(r.monitoring || {}).filter(([k]) => !k.includes('.') || MON.includes(k))),
        leader_result: r.leader_result ? r.leader_result.map(receipt) : r.leader_result,
        validator_results: (r.validator_results || []).map(receipt),
      })),
    },
  };
}

const rpc = A.createRpc({ url: A.STUDIO_RPC });
const txs = {}; const codes = {}; const notes = {};
for (const c of CASES) {
  const t = await A.fetchStudio(rpc, c.hash);
  if (!t) throw new Error(`studionet does not know ${c.hash}`);
  const to = t.to_address;
  if (to && !(to in codes)) codes[to] = await A.fetchStudioCode(rpc, to);
  const tt = trim(t);
  const full = A.analyzeStudio(t, { code: codes[to] }); const small = A.analyzeStudio(tt, { code: codes[to] });
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(full)), JSON.parse(JSON.stringify(small)))) throw new Error(`trimming changed the autopsy of ${c.hash}`);
  txs[c.hash] = tt; notes[c.hash] = { why: c.why, source: c.source, verdict: full.verdict.code, bytesFull: JSON.stringify(t).length, bytesKept: JSON.stringify(tt).length };
  process.stdout.write(`ok ${c.hash.slice(0, 12)} ${full.verdict.code.padEnd(22)} ${full.verdict.headline}\n`);
}
// Keep only the sources a test reads (the contract with strict_eq, the FeeLab contract, and the glevm escrow).
const out = {
  _about: 'Recorded live from studionet (https://studio.genlayer.com/api) by scripts/capture-autopsy-fixtures.mjs with eth_getTransactionByHash and gen_getContractCode. Records are trimmed to the fields src/autopsy/core.mjs reads (see the script); the script checks that the autopsy of each trimmed record equals the autopsy of the full answer.',
  recordedAt: new Date().toISOString(), rpc: A.STUDIO_RPC, cases: notes, txs, codes,
};
writeFileSync(new URL('../test/fixtures/autopsy-studionet.json', import.meta.url), JSON.stringify(out));
console.log(`wrote ${Object.keys(txs).length} transactions, ${Object.keys(codes).length} sources, ${JSON.stringify(out).length} bytes; ${rpc.stats.requests} requests`);
