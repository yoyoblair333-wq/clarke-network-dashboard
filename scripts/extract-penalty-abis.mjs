// Writes src/penalties/abi.mjs: the event fragments the Penalty and Tribunal Explorer decodes, copied from a
// genlayer-networks checkout, with the deployment addresses of each emitting contract.
// Run: node scripts/extract-penalty-abis.mjs <path to a genlayer-networks checkout at f1f0c92>
//
// Groups (per deployment folder; addresses from testnet_deployments.json):
//   tribunal  TribunalAppeal                abi/transactions/TribunalAppeal.sol: every event except Initialized and the two
//                                           Ownable events (12)
//   main      ConsensusMainWithFees         the two tribunal vote events it declares (TribunalAppealVoteCommitted/Revealed)
//   phases    Revealing/Finalization/IdlenessPhase, IdlenessCrank: TribunalAppealTriggered, the one event they declare
//                                           about tribunals
//   idleness  Idleness                      ValidatorReceivedStrike, ValidatorsSlashed, BanPeriodSet
//   slash     Slash                         every event except Initialized, Ownable and AccessControl events (6)
//   staking   Staking and StakingBan        the ban, quarantine, judicial, slash-application, prime and epoch events (24),
//                                           taken from IGenLayerStaking and the facet and library artifacts that declare
//                                           them; every declaration of one event must agree, or the script stops.
// topic0 is keccak256 of the canonical signature (viem toEventSelector); tuples are written as (t1,t2,...).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { toEventSelector } from 'viem';

const root = process.argv[2];
if (!root) { console.error('usage: node scripts/extract-penalty-abis.mjs <genlayer-networks checkout>'); process.exit(2); }
const commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD']).toString().trim();
const FOLDERS = { bradbury: 'bradbury-phase-3', clarke: 'clarke' };
const ADMIN = ['Initialized', 'OwnershipTransferStarted', 'OwnershipTransferred', 'RoleAdminChanged', 'RoleGranted', 'RoleRevoked'];
const STAKING_KEEP = ['ValidatorBannedIdleness', 'ValidatorBanRemoved', 'AllValidatorBansRemoved', 'TemporaryValidatorBansRemovalProgress',
  'BulkUnbanStarted', 'BulkUnbanProgress', 'BulkUnbanCanceled', 'ValidatorQuarantined', 'ValidatorQuarantineRemoved', 'QuarantinesCleanedUp',
  'JudiciallySuspended', 'JudicialCapacityReserved', 'JudicialCapacityReleased', 'JudicialConvictionQueued', 'JudicialConvictionMaterialized',
  'JudicialSuspensionSettled', 'ValidatorSlash', 'ValidatorSlashProgress', 'ValidatorSlashRewardReserved', 'ValidatorSlashRewardClaimed',
  'ValidatorSlashRewardSwept', 'ValidatorSlashWorkCredited', 'ValidatorPrime', 'EpochAdvance'];
const STAKING_SOURCES = ['interfaces/IGenLayerStaking.sol/IGenLayerStaking.json', 'staking/StakingBan.sol/StakingBan.json', 'staking/StakingEpoch.sol/StakingEpoch.json',
  'staking/StakingValidators.sol/StakingValidators.json', 'utils/ValidatorPrimeUtils.sol/ValidatorPrimeUtils.json', 'utils/ValidatorSlashProgress.sol/ValidatorSlashProgress.json',
  'utils/ValidatorSlashSettlement.sol/ValidatorSlashSettlement.json'];
const PHASES = ['RevealingPhase', 'FinalizationPhase', 'IdlenessPhase', 'IdlenessCrank'];

const canon = (i) => (i.type.startsWith('tuple') ? `(${i.components.map(canon).join(',')})${i.type.slice(5)}` : i.type);
const sigOf = (e) => `${e.name}(${e.inputs.map(canon).join(',')})`;
const input = (i) => { const o = { name: i.name, type: canon(i), indexed: !!i.indexed }; if (i.components) o.components = i.components.map((c) => ({ name: c.name, type: canon(c) })); return o; };
const frag = (e) => ({ name: e.name, sig: sigOf(e), topic0: toEventSelector(sigOf(e)), inputs: e.inputs.map(input) });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const out = { source: { repo: 'genlayerlabs/genlayer-networks', commit, files: {} }, deployments: {}, events: {} };
function load(rel) {
  const raw = readFileSync(`${root}/${rel}`);
  out.source.files[rel] = createHash('sha256').update(raw).digest('hex');
  return JSON.parse(raw).abi.filter((x) => x.type === 'event');
}
for (const [dep, folder] of Object.entries(FOLDERS)) {
  const book = JSON.parse(readFileSync(`${root}/${folder}/testnet_deployments.json`, 'utf8'));
  const [[network, sets]] = Object.entries(book); const [[set, c]] = Object.entries(sets);
  if (c.ConsensusMainWithFees.toLowerCase() !== c.ConsensusMain.toLowerCase()) throw new Error(`${folder}: ConsensusMain != ConsensusMainWithFees`);
  const L = (k) => { if (!c[k]) throw new Error(`${folder}: no ${k} address`); return c[k].toLowerCase(); };
  out.deployments[dep] = { folder, network, set, addresses: {
    tribunal: [L('TribunalAppeal')], main: [L('ConsensusMainWithFees')], phases: PHASES.map(L), idleness: [L('Idleness')], slash: [L('Slash')], staking: [L('Staking'), L('StakingBan')] } };
  const ev = {};
  ev.tribunal = load(`${folder}/abi/transactions/TribunalAppeal.sol/TribunalAppeal.json`).filter((e) => !ADMIN.includes(e.name)).map(frag);
  ev.main = load(`${folder}/abi/ConsensusMainWithFees.sol/ConsensusMainWithFees.json`).filter((e) => e.name.startsWith('TribunalAppeal')).map(frag);
  const trig = PHASES.map((p) => load(`${folder}/abi/phases/${p}.sol/${p}.json`).filter((e) => e.name === 'TribunalAppealTriggered').map(frag));
  for (const t of trig) if (t.length !== 1 || !same(t[0], trig[0][0])) throw new Error(`${folder}: TribunalAppealTriggered differs between phase contracts`);
  ev.phases = trig[0];
  ev.idleness = load(`${folder}/abi/transactions/Idleness.sol/Idleness.json`).filter((e) => ['ValidatorReceivedStrike', 'ValidatorsSlashed', 'BanPeriodSet'].includes(e.name)).map(frag);
  ev.slash = load(`${folder}/abi/Slash.sol/Slash.json`).filter((e) => !ADMIN.includes(e.name)).map(frag);
  const st = new Map();
  for (const rel of STAKING_SOURCES) {
    if (!existsSync(`${root}/${folder}/abi/${rel}`)) throw new Error(`${folder}: missing ${rel}`);
    for (const e of load(`${folder}/abi/${rel}`)) {
      if (!STAKING_KEEP.includes(e.name)) continue;
      const f = frag(e); const had = st.get(e.name);
      if (had && !same(had, f)) throw new Error(`${folder}: ${e.name} declared differently in ${rel}`);
      st.set(e.name, f);
    }
  }
  for (const k of STAKING_KEEP) if (!st.has(k)) throw new Error(`${folder}: ${k} not declared`);
  ev.staking = STAKING_KEEP.map((k) => st.get(k));
  out.events[dep] = ev;
}
const body = `// Written by scripts/extract-penalty-abis.mjs from ${out.source.repo} at ${commit}. Do not edit by hand.\n`
  + '// Event fragments of the penalty, ban, quarantine, slash and tribunal events of Bradbury (bradbury-phase-3) and Clarke,\n'
  + '// grouped by emitting contract, with the addresses of each group. sha256 of each source artifact is in source.files.\n'
  + `export default ${JSON.stringify(out, null, 1)};\n`;
writeFileSync(new URL('../src/penalties/abi.mjs', import.meta.url), body);
for (const [dep, g] of Object.entries(out.events)) console.log(dep, Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.length])));
