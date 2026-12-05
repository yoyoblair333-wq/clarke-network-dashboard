// Writes src/messages/abi.mjs: the event fragments the Message Explorer decodes, copied from a genlayer-networks checkout.
// Run: node scripts/extract-message-abis.mjs <path to a genlayer-networks checkout at f1f0c92>
// Sources (per deployment folder): testnet_deployments.json (addresses) and the Hardhat artifacts
//   abi/Messages.sol/Messages.json, abi/MessagePayments.sol/MessagePayments.json,
//   abi/ConsensusMainWithFees.sol/ConsensusMainWithFees.json.
// Every Messages and MessagePayments event is kept. From ConsensusMainWithFees only the transaction-creation, message and
// finalisation events are kept (MAIN_KEEP). topic0 is keccak256 of the canonical signature (viem toEventSelector).
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { toEventSelector } from 'viem';

const root = process.argv[2];
if (!root) { console.error('usage: node scripts/extract-message-abis.mjs <genlayer-networks checkout>'); process.exit(2); }
const commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD']).toString().trim();
const FOLDERS = { bradbury: 'bradbury-phase-3', clarke: 'clarke' };
const CONTRACTS = { messages: 'Messages', payments: 'MessagePayments', main: 'ConsensusMainWithFees' };
const MAIN_KEEP = ['NewTransaction', 'CreatedTransaction', 'InternalMessageProcessed', 'TransactionAccepted', 'TransactionFinalized',
  'TransactionUndetermined', 'TransactionCancelled', 'FinalizationEffectsDeferred', 'UserValueRefunded', 'ValueWithdrawalFailed'];

const canon = (i) => (i.type.startsWith('tuple') ? `(${i.components.map(canon).join(',')})${i.type.slice(5)}` : i.type);
const sigOf = (e) => `${e.name}(${e.inputs.map(canon).join(',')})`;
const out = { source: { repo: 'genlayerlabs/genlayer-networks', commit, files: {} }, deployments: {}, events: {} };
for (const [dep, folder] of Object.entries(FOLDERS)) {
  const book = JSON.parse(readFileSync(`${root}/${folder}/testnet_deployments.json`, 'utf8'));
  const [[network, sets]] = Object.entries(book); const [[set, c]] = Object.entries(sets);
  if (c.ConsensusMainWithFees.toLowerCase() !== c.ConsensusMain.toLowerCase()) throw new Error(`${folder}: ConsensusMain != ConsensusMainWithFees`);
  out.deployments[dep] = { folder, network, set, messages: c.Messages.toLowerCase(), payments: c.MessagePayments.toLowerCase(), main: c.ConsensusMainWithFees.toLowerCase() };
  out.events[dep] = {};
  for (const [group, name] of Object.entries(CONTRACTS)) {
    const rel = `${folder}/abi/${name}.sol/${name}.json`;
    const raw = readFileSync(`${root}/${rel}`);
    out.source.files[rel] = createHash('sha256').update(raw).digest('hex');
    const evs = JSON.parse(raw).abi.filter((x) => x.type === 'event' && (group !== 'main' || MAIN_KEEP.includes(x.name)));
    out.events[dep][group] = evs.map((e) => ({ name: e.name, sig: sigOf(e), topic0: toEventSelector(sigOf(e)), inputs: e.inputs.map((i) => ({ name: i.name, type: canon(i), indexed: !!i.indexed })) }));
  }
}
const body = `// Written by scripts/extract-message-abis.mjs from ${out.source.repo} at ${commit}. Do not edit by hand.\n`
  + '// Event fragments of Messages and MessagePayments (all) and ConsensusMainWithFees (message, creation and finalisation\n'
  + '// events only), per deployment, with the deployment addresses. sha256 of each source artifact is in source.files.\n'
  + `export default ${JSON.stringify(out, null, 1)};\n`;
writeFileSync(new URL('../src/messages/abi.mjs', import.meta.url), body);
for (const [dep, g] of Object.entries(out.events)) console.log(dep, Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.length])));
