// Writes test/fixtures/messages-chain.json: the chain-4221 event logs the Message Explorer tests decode.
// The public chain RPC was not reachable from the machine that built the page, so these logs are encoded with viem
// from the genlayer-networks f1f0c92 event fragments in src/messages/abi.mjs, in exactly the shape eth_getLogs returns
// (address, topics, data, blockNumber, logIndex, transactionHash, blockTimestamp). test/messages.test.mjs checks that
// running this script again produces the same file, and scripts/messages_crosscheck.py decodes the same file
// independently. Run: node test/fixtures/make-messages-chain.mjs
import { writeFileSync } from 'node:fs';
import { encodeAbiParameters, encodeEventTopics, keccak256, toHex } from 'viem';
import ABI from '../../src/messages/abi.mjs';

const D = ABI.deployments;
const frag = (dep, group, name) => { const f = ABI.events[dep][group].find((x) => x.name === name); if (!f) throw new Error(`${dep} ${group} has no ${name}`); return { type: 'event', name: f.name, inputs: f.inputs }; };
const id = (tag) => keccak256(toHex(`msgx:${tag}`));
const A = (tag) => ('0x' + keccak256(toHex(`addr:${tag}`)).slice(26));
export const BASE_TS = Date.UTC(2026, 11, 1) / 1000; // 1 Dec 2026 00:00 UTC
export const tsOf = (b) => BASE_TS + (b - 1000) * 60; // one block a minute from block 1000
let logIndex = 0; let lastBlock = -1;
function log(dep, group, name, args, block, evm) {
  if (block !== lastBlock) { logIndex = 0; lastBlock = block; }
  const f = frag(dep, group, name);
  const indexed = Object.fromEntries(f.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name]]));
  const plain = f.inputs.filter((i) => !i.indexed);
  for (const i of f.inputs) if (!(i.name in args)) throw new Error(`${name}: missing ${i.name}`);
  return { address: D[dep][group], topics: encodeEventTopics({ abi: [f], eventName: name, args: indexed }), data: plain.length ? encodeAbiParameters(plain, plain.map((i) => args[i.name])) : '0x',
    blockNumber: toHex(block), logIndex: toHex(logIndex++), transactionHash: evm || id(`evm:${dep}:${block}`), blockTimestamp: toHex(tsOf(block)), blockHash: id(`block:${block}`), removed: false };
}
const G = 10n ** 18n;
const ids = {
  P1: id('P1'), C1a: id('C1a'), C1b: id('C1b'), G1: id('G1'), P2: id('P2'), P3: id('P3'), P4: id('P4'), P5: id('P5'), P6: id('P6'), P7: id('P7'),
  P8: id('P8'), C8: id('C8'), P9: id('P9'), O9: id('O9'), Pb: id('Pb'), Cb: id('Cb'), P12: id('P12'), C12: id('C12'),
  msgX: id('msgX'), msgY: id('msgY'), occ1: id('occ1'), eff1: id('eff1'), occ2: id('occ2'), eff2: id('eff2'), occ3: id('occ3'), eff3: id('eff3'), occ8: id('occ8'), occ9: id('occ9'), eff9: id('eff9'), occB: id('occB'), effB: id('effB'), occ12: id('occ12'), eff12: id('eff12'), callKey: id('callKey'),
};
const R = { sink: A('sink'), sink2: A('sink2'), ext: A('externalRecipient'), exec: A('executor'), ghost: A('ghost'), origin: A('origin'), supplier: A('supplier'), act: A('activator'), owner: A('owner'), owner2: A('owner2'), unrelated: A('unrelatedContract') };
const L = [];
const c = (g, n, a, b, evm) => L.push(log('clarke', g, n, a, b, evm));
const br = (g, n, a, b, evm) => L.push(log('bradbury', g, n, a, b, evm));
const evm = (tag) => id(`evmtx:${tag}`);

// C9 first (oldest): P9 -> O9 edge at block 1000, i.e. before a window that starts at block 1100.
c('messages', 'InternalMessageEffectCommitted', { txId: ids.P9, logicalOccurrence: ids.occ9, generationEffectId: ids.eff9, childTxId: ids.O9 }, 1000);
// C1 three-level tree. P1 accepted at 1200 (EVM tx acc1), finalized at 1300 (EVM tx fin1).
c('main', 'TransactionAccepted', { txId: ids.P1 }, 1200, evm('acc1'));
c('messages', 'MessagesOnAcceptance', { tx_id: ids.P1, msgId: ids.C1a }, 1200, evm('acc1'));
c('messages', 'InternalMessageEffectCommitted', { txId: ids.P1, logicalOccurrence: ids.occ1, generationEffectId: ids.eff1, childTxId: ids.C1a }, 1200, evm('acc1'));
c('payments', 'InternalMessageProcessed', { txId: ids.C1a, recipient: R.sink, activator: R.act }, 1200, evm('acc1'));
c('main', 'TransactionAccepted', { txId: ids.C1a }, 1210, evm('acc1a'));
c('messages', 'MessagesOnAcceptance', { tx_id: ids.C1a, msgId: ids.eff3 }, 1210, evm('acc1a'));
c('messages', 'InternalMessageEffectCommitted', { txId: ids.C1a, logicalOccurrence: ids.occ3, generationEffectId: ids.eff3, childTxId: ids.G1 }, 1210, evm('acc1a'));
c('payments', 'InternalMessageProcessed', { txId: ids.G1, recipient: R.sink2, activator: R.act }, 1210, evm('acc1a'));
c('main', 'TransactionFinalized', { txId: ids.P1 }, 1300, evm('fin1'));
c('messages', 'InternalMessageEffectCommitted', { txId: ids.P1, logicalOccurrence: ids.occ2, generationEffectId: ids.eff2, childTxId: ids.C1b }, 1300, evm('fin1'));
c('payments', 'InternalMessageProcessed', { txId: ids.C1b, recipient: R.sink, activator: R.act }, 1300, evm('fin1'));
// C9 orphan's processing is inside the window
c('payments', 'InternalMessageProcessed', { txId: ids.O9, recipient: R.sink, activator: R.act }, 1310);
// C2 external message refunded (P2, message #0)
c('payments', 'ExternalMessageExecutionReserved', { txId: ids.P2, msgIdx: 0n, callKey: ids.callKey, gasLimit: 100000n, lockedGasPrice: 1000000000n, reservation: 100000000000000n }, 1400, evm('fin2'));
c('messages', 'MessageExternalError', { txId: ids.P2, msgId: ids.msgX, reason: '0x08c379a0deadbeef' }, 1400, evm('fin2'));
c('messages', 'ExternalMessageFailedRefundable', { txId: ids.P2, msgId: ids.msgX, msgIndex: 0n, value: G / 2n, recipient: R.ext }, 1400, evm('fin2'));
c('payments', 'ExternalMessageExecutionReimbursed', { txId: ids.P2, msgIdx: 0n, executor: R.exec, gasUsed: 40000n, lockedGasPrice: 1000000000n, reimbursement: 40000000000000n, refundToOrigin: 60000000000000n }, 1400, evm('fin2'));
c('payments', 'ExternalMessageRefundOwed', { txId: ids.P2, recipient: R.origin, value: G / 2n, toGhost: false }, 1400, evm('fin2'));
c('payments', 'ExternalMessageValueRefunded', { txId: ids.P2, supplier: R.supplier, value: G / 2n }, 1401);
// C3 freeze and release (P3, message #0)
c('payments', 'ExternalMessagesFrozen', { txId: ids.P3, declaredValue: 2n * G, availableLimit: G }, 1500);
c('payments', 'ExternalMessageExecutionReserved', { txId: ids.P3, msgIdx: 0n, callKey: ids.callKey, gasLimit: 50000n, lockedGasPrice: 2000000000n, reservation: 100000000000000n }, 1500);
c('payments', 'ExternalMessageFreezeReleased', { txId: ids.P3 }, 1600);
c('payments', 'ExternalMessageExecutionReleased', { txId: ids.P3, msgIdx: 0n, reservation: 100000000000000n }, 1600);
c('payments', 'ExternalMessageValueClaimed', { txId: ids.P3, supplier: R.supplier, to: R.ext, value: G }, 1600);
c('payments', 'ExternalMessageValueReturnedToGhost', { txId: ids.P3, ghost: R.ghost, value: G }, 1600);
// C4 internal message creation failed
c('payments', 'InternalMessageCreationFailed', { txId: ids.P4, recipient: R.sink, messageIndex: 2n }, 1700);
// C5 out of gas: message #1 reserved and reimbursed; the out-of-gas names only a msgId (no index link)
c('payments', 'ExternalMessageExecutionReserved', { txId: ids.P5, msgIdx: 1n, callKey: ids.callKey, gasLimit: 30000n, lockedGasPrice: 1000000000n, reservation: 30000000000000n }, 2600);
c('messages', 'MessageExternalOutOfGas', { txId: ids.P5, msgId: ids.msgY, gasRemaining: 0n }, 2600);
c('payments', 'ExternalMessageExecutionReimbursed', { txId: ids.P5, msgIdx: 1n, executor: R.exec, gasUsed: 30000n, lockedGasPrice: 1000000000n, reimbursement: 30000000000000n, refundToOrigin: 0n }, 2600);
// C6 reimbursement failed
c('payments', 'ExternalMessageExecutionReserved', { txId: ids.P6, msgIdx: 0n, callKey: ids.callKey, gasLimit: 21000n, lockedGasPrice: 1000000000n, reservation: 21000000000000n }, 2700);
c('payments', 'ExternalMessageReimbursementFailed', { txId: ids.P6, msgIdx: 0n, executor: R.exec, reimbursement: 21000000000000n }, 2700);
// C7 unissued messages at finalization, terminal settlement armed, remainder settled
c('payments', 'UnissuedMessagesAtFinalization', { txId: ids.P7, totalUnissuedValue: 3n * G / 10n, unissuedCount: 2n }, 2800);
c('payments', 'TerminalSettlementArmed', { txId: ids.P7, source: 1, entitlement: 5000n }, 2800);
c('payments', 'ExternalExecRemainderSettled', { txId: ids.P7, origin: R.origin, remainder: 5000n }, 2800);
// C8 edge known only from a failed fee setup
c('payments', 'InternalChildFeeSetupFailed', { parentTxId: ids.P8, childTxId: ids.C8, recipient: R.sink2, messageIndex: 0n }, 2900);
// C11 Bradbury: Pb -> Cb in the same EVM transaction as Pb's TransactionAccepted
br('main', 'TransactionAccepted', { txId: ids.Pb }, 3000, evm('accB'));
br('messages', 'InternalMessageEffectCommitted', { txId: ids.Pb, logicalOccurrence: ids.occB, generationEffectId: ids.effB, childTxId: ids.Cb }, 3000, evm('accB'));
br('payments', 'InternalMessageProcessed', { txId: ids.Cb, recipient: R.sink, activator: R.act }, 3000, evm('accB'));
br('payments', 'InternalMessageCreationFailed', { txId: ids.Pb, recipient: R.sink2, messageIndex: 1n }, 3000, evm('accB'));
// C12 phase conflict: MessagesOnAcceptance names the child, but the edge sits in the parent's TransactionFinalized tx
c('main', 'TransactionFinalized', { txId: ids.P12 }, 3100, evm('fin12'));
c('messages', 'MessagesOnAcceptance', { tx_id: ids.P12, msgId: ids.C12 }, 3100, evm('fin12'));
c('messages', 'InternalMessageEffectCommitted', { txId: ids.P12, logicalOccurrence: ids.occ12, generationEffectId: ids.eff12, childTxId: ids.C12 }, 3100, evm('fin12'));
// C12 config events
c('messages', 'MinGasPerMessageSet', { minGasPerMessage: 21000n }, 3200);
c('messages', 'ExternalGasCeilingBpsSet', { bps: 9000n }, 3200);
c('payments', 'OwnershipTransferred', { previousOwner: R.owner, newOwner: R.owner2 }, 3200);
// C10 negative controls: must not decode
const neg = [];
neg.push({ ...log('clarke', 'messages', 'InternalMessageEffectCommitted', { txId: ids.P1, logicalOccurrence: ids.occ1, generationEffectId: ids.eff1, childTxId: ids.C8 }, 3300), address: R.unrelated, why: 'unrelated contract, colliding topic' });
neg.push({ ...log('clarke', 'messages', 'MessagesOnAcceptance', { tx_id: ids.P1, msgId: ids.C8 }, 3300), address: D.clarke.main, why: 'topic declared by Messages, emitted by ConsensusMain' });
const bad = log('clarke', 'payments', 'InternalMessageProcessed', { txId: ids.C8, recipient: R.sink, activator: R.act }, 3300); bad.topics = bad.topics.slice(0, 3);
neg.push({ ...bad, why: 'one indexed topic missing' });
const badData = log('clarke', 'payments', 'ExternalMessageExecutionReleased', { txId: ids.P3, msgIdx: 0n, reservation: 1n }, 3300); badData.data += '00'.repeat(32);
neg.push({ ...badData, why: 'data longer than the fields' });
const badAddr = log('clarke', 'messages', 'ExternalMessageFailedRefundable', { txId: ids.P2, msgId: ids.msgX, msgIndex: 0n, value: 1n, recipient: R.ext }, 3300); badAddr.data = badAddr.data.slice(0, 2 + 64 * 2) + 'ff'.repeat(12) + badAddr.data.slice(2 + 64 * 2 + 24);
neg.push({ ...badAddr, why: 'address word with high bits set' });

// Coverage: one log of every decoded event kind on both deployments, with deterministic values per type.
const cov = [];
let k = 0;
const val = (t, n) => (t === 'address' ? A(`cov${n}`) : t === 'bool' ? n % 2 === 0 : t === 'bytes32' ? id(`cov${n}`) : t === 'bytes' ? (n % 3 === 0 ? '0x' : toHex(`reason ${n} `.repeat(n % 5 + 1))) : t === 'uint8' ? n % 256 : BigInt(n) * 1000000007n + (t === 'uint256' ? 10n ** 20n : 0n));
for (const dep of ['bradbury', 'clarke']) for (const group of ['messages', 'payments', 'main']) for (const f of ABI.events[dep][group]) {
  const args = Object.fromEntries(f.inputs.map((i, j) => [i.name, val(i.type, ++k * 7 + j)]));
  cov.push(log(dep, group, f.name, args, 5000 + k));
}
const bigint = (_, v) => (typeof v === 'bigint' ? v.toString() : v);
writeFileSync(new URL('./messages-chain.json', import.meta.url), JSON.stringify({
  _about: 'Chain-4221 logs for test/messages.test.mjs, encoded with viem from src/messages/abi.mjs (genlayer-networks f1f0c92) by test/fixtures/make-messages-chain.mjs. Synthetic: the chain RPC was not reachable when they were made.',
  baseTs: BASE_TS, secondsPerBlock: 60, ids, addresses: R, scenario: L, negative: neg, coverage: cov,
}, bigint, 1) + '\n');
console.log('scenario', L.length, 'negative', neg.length, 'coverage', cov.length);
