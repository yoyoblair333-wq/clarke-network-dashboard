// Writes test/fixtures/penalties-chain.json: the chain-4221 event logs the Penalty and Tribunal Explorer tests decode.
// The public chain RPC was not reachable from the machine that built the page, so these logs are encoded with viem from
// the genlayer-networks f1f0c92 event fragments in src/penalties/abi.mjs, in exactly the shape eth_getLogs returns
// (address, topics, data, blockNumber, logIndex, transactionHash, blockTimestamp). test/penalties.test.mjs checks that
// running this script again produces the same file, and scripts/penalties_crosscheck.py decodes the same file
// independently. Run: node test/fixtures/make-penalties-chain.mjs
//
// The 14 hand-worked cases and the negative controls are the ones listed in docs/PENALTY_EXPLORER.md (pre-registration).
import { writeFileSync } from 'node:fs';
import { encodeAbiParameters, encodeEventTopics, keccak256, toHex } from 'viem';
import ABI from '../../src/penalties/abi.mjs';

const D = ABI.deployments;
const toViem = (i) => (i.components ? { name: i.name, type: 'tuple', components: i.components.map((c) => ({ name: c.name, type: c.type })), indexed: i.indexed } : { name: i.name, type: i.type, indexed: i.indexed });
const frag = (dep, group, name) => { const f = ABI.events[dep][group].find((x) => x.name === name); if (!f) throw new Error(`${dep} ${group} has no ${name}`); return { type: 'event', name: f.name, inputs: f.inputs.map(toViem) }; };
const id = (tag) => keccak256(toHex(`pen:${tag}`));
const A = (tag) => ('0x' + keccak256(toHex(`addr:${tag}`)).slice(26));
export const BASE_TS = Date.UTC(2026, 10, 28) / 1000; // 28 Nov 2026 00:00 UTC
export const SECONDS_PER_BLOCK = 60;
export const tsOf = (b) => BASE_TS + (b - 1000) * SECONDS_PER_BLOCK;
let logIndex = 0; let lastBlock = -1;
function log(dep, group, name, args, block, evm, at) {
  if (block !== lastBlock) { logIndex = 0; lastBlock = block; }
  const f = frag(dep, group, name);
  for (const i of f.inputs) if (!(i.name in args)) throw new Error(`${name}: missing ${i.name || '(unnamed)'}`);
  const indexed = Object.fromEntries(f.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
  const plain = f.inputs.filter((i) => !i.indexed);
  return { address: at || D[dep].addresses[group][0], topics: encodeEventTopics({ abi: [f], eventName: name, args: indexed }), data: plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x',
    blockNumber: toHex(block), logIndex: toHex(logIndex++), transactionHash: evm || id(`evm:${dep}:${block}`), blockTimestamp: toHex(tsOf(block)), blockHash: id(`block:${block}`), removed: false };
}
const ev = (tag) => id(`evmtx:${tag}`);
const V = Object.fromEntries(['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'L7', 'L8', 'L9', 'L14', 'L15', 'J1', 'J2', 'J3', 'BV1', 'unrelated'].map((k) => [k, A(k)]));
const T = Object.fromEntries(['T1', 'T2', 'T3', 'T4', 'T5', 'T7', 'T8', 'T9', 'T14', 'T15', 'TB', 'TN'].map((k) => [k, id(k)]));
const G = 10n ** 18n;

const L = []; // scenario: cases 1-14
const c = (g, n, a, b, h, at) => L.push(log('clarke', g, n, a, b, h, at));
const br = (g, n, a, b, h, at) => L.push(log('bradbury', g, n, a, b, h, at));
const prime = (v, epoch) => ({ validator: v, epoch, validatorRewards: 5n * G, delegatorRewards: G, feeRewards: 0n, feePenalties: 0n });
const strike = (v, tx, epoch) => ({ validator: v, txId: tx, epoch, percentage: 100n, txStatus: 4 });

// Epochs. Clarke: 10 from block 1000, 11 from 2000, 12 from 3000, 13 from 4000; head 4500. Bradbury: 20 from 1000, 21 from 2500.
c('staking', 'EpochAdvance', { epoch: 10n }, 1000);
br('staking', 'EpochAdvance', { epoch: 20n }, 1000);
// 13. Policy events
c('slash', 'SlashGovernanceDelaySet', { delay: 2n }, 1005);
c('slash', 'SlashPercentagesSet', { '': { idleness: 100n, deterministicViolationValidator: 100n, deterministicViolationLeader: 500n, maxPerEpoch: 1000n } }, 1006);
c('idleness', 'BanPeriodSet', { banPeriod: 2n }, 1007);
// 1. Three strikes reaching a ban (V1, epoch 10): the third strike and the ban share an EVM transaction.
c('slash', 'SlashedFromIdleness', strike(V.V1, T.T1, 10n), 1100); c('idleness', 'ValidatorReceivedStrike', { txId: T.T1, validator: V.V1, strikes: 1n }, 1100);
c('slash', 'SlashedFromIdleness', strike(V.V1, T.T2, 10n), 1200); c('idleness', 'ValidatorReceivedStrike', { txId: T.T2, validator: V.V1, strikes: 2n }, 1200);
c('slash', 'SlashedFromIdleness', strike(V.V1, T.T3, 10n), 1300, ev('ban1')); c('idleness', 'ValidatorReceivedStrike', { txId: T.T3, validator: V.V1, strikes: 3n }, 1300, ev('ban1'));
c('staking', 'ValidatorBannedIdleness', { validator: V.V1, txId: T.T3, bannedAt: 10n, bannedUntil: 12n }, 1300, ev('ban1'));
// 2. Two strikes, no ban (V2, epoch 10). Case 6 uses the same slash: due at epoch 12, never primed.
c('slash', 'SlashedFromIdleness', strike(V.V2, T.T4, 10n), 1150);
c('slash', 'SlashedFromIdleness', strike(V.V2, T.T5, 10n), 1250);
// 7. A tribunal that convicts (T7 #0, leader L7).
c('phases', 'TribunalAppealTriggered', { txId: T.T7, slashedLeader: V.L7, tribunalIndex: 0n }, 1500, ev('open7'), D.clarke.addresses.phases[0]);
c('tribunal', 'TribunalAppealStarted', { txId: T.T7, leader: V.L7, tribunalIndex: 0n }, 1500, ev('open7'));
c('staking', 'JudiciallySuspended', { validator: V.L7, accusedAtEpoch: 10n }, 1500, ev('open7'));
c('staking', 'JudicialCapacityReserved', { validator: V.L7 }, 1500, ev('open7'));
c('tribunal', 'TribunalInitializationProgress', { txId: T.T7, tribunalIndex: 0n, electorateCursor: 3n, electorateCount: 3n, originalCursor: 5n, originalCount: 5n }, 1501);
c('tribunal', 'TribunalAppealReady', { txId: T.T7, tribunalIndex: 0n, quorumSnapshot: 3n }, 1502);
c('tribunal', 'TribunalAppealCommitting', { txId: T.T7, tribunalIndex: 0n, validator: V.J1 }, 1503);
c('tribunal', 'TribunalAppealVoteCommitted', { txId: T.T7, tribunalIndex: 0n, validator: V.J1 }, 1510, ev('c7j1'));
c('main', 'TribunalAppealVoteCommitted', { txId: T.T7, tribunalIndex: 0n, validator: V.J1 }, 1510, ev('c7j1')); // the same vote, also emitted by ConsensusMain
c('tribunal', 'TribunalAppealVoteCommitted', { txId: T.T7, tribunalIndex: 0n, validator: V.J2 }, 1511);
c('tribunal', 'TribunalAppealVoteCommitted', { txId: T.T7, tribunalIndex: 0n, validator: V.J3 }, 1512);
c('tribunal', 'TribunalAppealCommittingFinalized', { txId: T.T7, tribunalIndex: 0n, timestamp: BigInt(tsOf(1520)) }, 1520);
c('tribunal', 'TribunalAppealRevealing', { txId: T.T7, tribunalIndex: 0n, validator: V.J1 }, 1521);
c('tribunal', 'TribunalAppealVoteRevealed', { txId: T.T7, tribunalIndex: 0n, validator: V.J1, voteType: 2 }, 1530);
c('tribunal', 'TribunalAppealVoteRevealed', { txId: T.T7, tribunalIndex: 0n, validator: V.J2, voteType: 2 }, 1531);
c('tribunal', 'TribunalAppealVoteRevealed', { txId: T.T7, tribunalIndex: 0n, validator: V.J3, voteType: 1 }, 1532);
c('tribunal', 'TribunalAppealFinalized', { txId: T.T7, result: 2, tribunalIndex: 0n, timestamp: BigInt(tsOf(1540)) }, 1540, ev('fin7'));
c('slash', 'TribunalSlashPolicyCaptured', { txId: T.T7, index: 0n, validatorRate: 100n, leaderRate: 500n }, 1540, ev('fin7'));
c('staking', 'JudicialConvictionQueued', { validator: V.L7, txId: T.T7 }, 1540, ev('fin7'));
c('tribunal', 'TribunalSettlementQueued', { txId: T.T7, tribunalIndex: 0n, queueIndex: 0n }, 1541);
c('tribunal', 'TribunalSettlementCompleted', { txId: T.T7, tribunalIndex: 0n }, 1550, ev('set7'));
c('staking', 'JudicialConvictionMaterialized', { validator: V.L7, txId: T.T7 }, 1550, ev('set7'));
// 10. Quarantine in and out (V6); a removal with no entry in the window (V7).
c('staking', 'ValidatorQuarantined', { validator: V.V6, quarantinedAt: 10n }, 1600);
c('staking', 'EpochAdvance', { epoch: 11n }, 2000);
// 13. Epoch policy for epoch 11.
c('slash', 'EpochSlashPolicyCaptured', { epoch: 11n, maxPerEpoch: 1000n, delayInEpochs: 2n }, 2000);
// Negative control: a slash primed before its delay (V8, epoch 11, enforced in epoch 11).
c('slash', 'SlashedFromIdleness', strike(V.V8, T.TN, 11n), 2050);
// 3. A ban after only two strikes (V3, epoch 11).
c('slash', 'SlashedFromIdleness', strike(V.V3, T.T1, 11n), 2100);
c('slash', 'SlashedFromIdleness', strike(V.V3, T.T2, 11n), 2200, ev('ban3'));
c('staking', 'ValidatorBannedIdleness', { validator: V.V3, txId: T.T2, bannedAt: 11n, bannedUntil: 13n }, 2200, ev('ban3'));
// 8. A tribunal that releases (T8 #0, leader L8).
c('tribunal', 'TribunalAppealStarted', { txId: T.T8, leader: V.L8, tribunalIndex: 0n }, 2300, ev('open8'));
c('staking', 'JudiciallySuspended', { validator: V.L8, accusedAtEpoch: 11n }, 2300, ev('open8'));
c('tribunal', 'TribunalAppealReady', { txId: T.T8, tribunalIndex: 0n, quorumSnapshot: 2n }, 2301);
c('tribunal', 'TribunalAppealVoteCommitted', { txId: T.T8, tribunalIndex: 0n, validator: V.J1 }, 2310);
c('tribunal', 'TribunalAppealVoteCommitted', { txId: T.T8, tribunalIndex: 0n, validator: V.J2 }, 2311);
c('tribunal', 'TribunalAppealVoteRevealed', { txId: T.T8, tribunalIndex: 0n, validator: V.J1, voteType: 1 }, 2320);
c('tribunal', 'TribunalAppealVoteRevealed', { txId: T.T8, tribunalIndex: 0n, validator: V.J2, voteType: 1 }, 2321);
c('tribunal', 'TribunalAppealFinalized', { txId: T.T8, result: 1, tribunalIndex: 0n, timestamp: BigInt(tsOf(2400)) }, 2400);
c('staking', 'JudicialCapacityReleased', { validator: V.L8, restored: true }, 2410, ev('set8'));
c('tribunal', 'TribunalSettlementCompleted', { txId: T.T8, tribunalIndex: 0n }, 2410, ev('set8'));
c('staking', 'ValidatorQuarantineRemoved', { validator: V.V6 }, 2600);
c('staking', 'ValidatorQuarantineRemoved', { validator: V.V7 }, 2700);
// Negative control (continued): V8's slash for epoch 11 primed in epoch 11.
c('staking', 'ValidatorPrime', prime(V.V8, 11n), 2900, ev('early8'));
c('staking', 'ValidatorSlash', { validator: V.V8, validatorSlashing: 400n * G, delegatorSlashing: 100n * G, epoch: 11n }, 2900, ev('early8'));
c('slash', 'SlashEnacted', { validator: V.V8, epoch: 11n }, 2900, ev('early8'));
c('staking', 'EpochAdvance', { epoch: 12n }, 3000);
// 11. A ban removed (V1).
c('staking', 'ValidatorBanRemoved', { validator: V.V1 }, 3050);
// 4. V1's epoch-10 slash enforced at its delay (epoch 12), 80/20.
c('staking', 'ValidatorPrime', prime(V.V1, 12n), 3100, ev('prime1'));
c('staking', 'ValidatorSlash', { validator: V.V1, validatorSlashing: 800n * G, delegatorSlashing: 200n * G, epoch: 10n }, 3100, ev('prime1'));
c('slash', 'SlashEnacted', { validator: V.V1, epoch: 10n }, 3100, ev('prime1'));
// 7 (continued). The convicted leader's slash, recorded before the window's strikes, enforced in epoch 12.
c('staking', 'ValidatorPrime', prime(V.L7, 12n), 3200, ev('prime7'));
c('staking', 'ValidatorSlash', { validator: V.L7, validatorSlashing: 4000n * G, delegatorSlashing: 1000n * G, epoch: 10n }, 3200, ev('prime7'));
c('slash', 'SlashEnacted', { validator: V.L7, epoch: 10n }, 3200, ev('prime7'));
// 9. A tribunal that stalls (T9 #0, leader L9): ready, one commit, no verdict.
c('tribunal', 'TribunalAppealStarted', { txId: T.T9, leader: V.L9, tribunalIndex: 0n }, 3300, ev('open9'));
c('staking', 'JudicialCapacityReserved', { validator: V.L9 }, 3300, ev('open9'));
c('tribunal', 'TribunalAppealReady', { txId: T.T9, tribunalIndex: 0n, quorumSnapshot: 4n }, 3301);
c('tribunal', 'TribunalAppealVoteCommitted', { txId: T.T9, tribunalIndex: 0n, validator: V.J1 }, 3310);
// 14. The accused leader votes in its own case (T14 #0, leader L14).
c('tribunal', 'TribunalAppealStarted', { txId: T.T14, leader: V.L14, tribunalIndex: 0n }, 3400, ev('open14'));
c('staking', 'JudiciallySuspended', { validator: V.L14, accusedAtEpoch: 12n }, 3400, ev('open14'));
c('tribunal', 'TribunalAppealReady', { txId: T.T14, tribunalIndex: 0n, quorumSnapshot: 3n }, 3401);
c('tribunal', 'TribunalAppealVoteCommitted', { txId: T.T14, tribunalIndex: 0n, validator: V.L14 }, 3410);
// Negative control: case T15 #0 starts in the window; case T15 #1 started before it (only its votes and verdict are here).
c('tribunal', 'TribunalAppealStarted', { txId: T.T15, leader: V.L15, tribunalIndex: 0n }, 3500, ev('open15'));
c('staking', 'JudiciallySuspended', { validator: V.L15, accusedAtEpoch: 12n }, 3500, ev('open15'));
c('tribunal', 'TribunalAppealVoteRevealed', { txId: T.T15, tribunalIndex: 1n, validator: V.J2, voteType: 1 }, 3600);
c('tribunal', 'TribunalAppealVoteRevealed', { txId: T.T15, tribunalIndex: 1n, validator: V.J3, voteType: 1 }, 3601);
c('tribunal', 'TribunalAppealFinalized', { txId: T.T15, result: 5, tribunalIndex: 1n, timestamp: BigInt(tsOf(3650)) }, 3650);
// 12. Bradbury: three strikes and a ban (BV1, epoch 20), decoded against Bradbury's addresses.
br('slash', 'SlashedFromIdleness', strike(V.BV1, T.TB, 20n), 1100);
br('slash', 'SlashedFromIdleness', strike(V.BV1, T.T1, 20n), 1200);
br('slash', 'SlashedFromIdleness', strike(V.BV1, T.T2, 20n), 1300, ev('bban'));
br('staking', 'ValidatorBannedIdleness', { validator: V.BV1, txId: T.T2, bannedAt: 20n, bannedUntil: 22n }, 1300, ev('bban'));
br('staking', 'EpochAdvance', { epoch: 21n }, 2500);
c('staking', 'EpochAdvance', { epoch: 13n }, 4000);
// 5. A slash recorded in the head epoch (V4, epoch 13): in its delay until epoch 15.
c('slash', 'SlashedFromIdleness', strike(V.V4, T.T3, 13n), 4100);

// Negative controls that must not decode.
const N = [];
N.push({ ...log('clarke', 'slash', 'SlashEnacted', { validator: V.V1, epoch: 12n }, 4200), address: V.unrelated, why: 'unrelated contract, colliding topic' });
N.push({ ...log('clarke', 'slash', 'SlashEnacted', { validator: V.V1, epoch: 12n }, 4201), address: D.clarke.addresses.staking[0], why: 'Slash topic emitted by the staking contract' });
{ const x = log('clarke', 'tribunal', 'TribunalAppealStarted', { txId: T.T9, leader: V.L9, tribunalIndex: 3n }, 4202); N.push({ ...x, topics: x.topics.slice(0, 3), why: 'a missing topic' }); }
{ const x = log('clarke', 'staking', 'ValidatorSlash', { validator: V.V1, validatorSlashing: 1n, delegatorSlashing: 1n, epoch: 1n }, 4203); N.push({ ...x, data: x.data + '00'.repeat(32), why: 'extra data' }); }
{ const x = log('clarke', 'staking', 'ValidatorBanRemoved', { validator: V.V1 }, 4204); N.push({ ...x, data: '0x' + 'ff'.repeat(12) + x.data.slice(26), why: 'address word with high bits' }); }
{ const x = log('clarke', 'tribunal', 'TribunalAppealVoteRevealed', { txId: T.T9, tribunalIndex: 0n, validator: V.J1, voteType: 1 }, 4205); N.push({ ...x, data: x.data.slice(0, 66) + 'ff'.repeat(32), why: 'uint8 overflow' }); }
const NEG_WHY = N.map((x) => x.why); for (const x of N) delete x.why;

// Coverage: one log of every fragment of every group on each deployment (and each address of a multi-address group).
const COV = []; let cb = 9000;
const sample = (t, k) => {
  if (t === 'address') return A(`cov${k}`); if (t === 'bool') return k % 2 === 0; if (t === 'bytes32') return id(`cov${k}`);
  if (t === 'address[]') return [A(`covA${k}`), A(`covB${k}`)]; if (t === 'uint8') return 3;
  if (/^uint\d+$/.test(t)) return BigInt(1000 + k) * 10n ** 15n; throw new Error(`no sample for ${t}`);
};
for (const dep of ['bradbury', 'clarke']) {
  for (const [group, list] of Object.entries(ABI.events[dep])) {
    for (const [ax, at] of D[dep].addresses[group].entries()) {
      for (const f of list) {
        if (ax > 0 && f !== list[0]) continue; // second and later addresses of a group: one log each
        const args = {}; f.inputs.forEach((i, k) => { args[i.name] = i.components ? Object.fromEntries(i.components.map((cc, j) => [cc.name, sample(cc.type, k * 10 + j)])) : sample(i.type, k); });
        COV.push(log(dep, group, f.name, args, cb++, null, at));
      }
    }
  }
}

const out = {
  note: 'Synthetic chain-4221 logs encoded with viem from src/penalties/abi.mjs (genlayer-networks f1f0c92). Not live data.',
  baseTs: BASE_TS, secondsPerBlock: SECONDS_PER_BLOCK, lo: 1000, head: { clarke: { block: 4500, epoch: 13 }, bradbury: { block: 4500, epoch: 21 } }, viewDelay: 2,
  validators: V, txIds: T, scenario: L, negative: N, negativeWhy: NEG_WHY, coverage: COV,
};
const replacer = (k, v) => (typeof v === 'bigint' ? v.toString() : v);
writeFileSync(new URL('./penalties-chain.json', import.meta.url), JSON.stringify(out, replacer, 1) + '\n');
console.log(`scenario ${L.length} logs, negative ${N.length}, coverage ${COV.length}`);
