# Message Explorer

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/messages.html
**Source:** [`src/messages.js`](../src/messages.js) (page), [`src/messages/core.mjs`](../src/messages/core.mjs) (decoding, trees, ledger, failures, totals, studionet), [`src/messages/abi.mjs`](../src/messages/abi.mjs) (event definitions, written by scripts/extract-message-abis.mjs), [`src/messages.html`](../src/messages.html), [`test/messages.test.mjs`](../test/messages.test.mjs), [`scripts/messages_crosscheck.py`](../scripts/messages_crosscheck.py) · MIT

Every internal and external message on GenLayer Bradbury and Clarke (chain 4221), decoded from the `Messages` and `MessagePayments` contracts, plus message trees on studionet. A static page that reads the public RPC from your browser: no backend, no indexer, no tracking.

- An **internal message** is one Intelligent Contract calling another. It is recorded during execution and becomes a child transaction when the parent is accepted (`on='accepted'`) or finalized (`on='finalized'`, the default).
- An **external message** is an Intelligent Contract calling the EVM layer (an EOA or an EVM contract). Its ghost contract executes it on finalization; it can carry value and is paid for out of a reservation.

Source for both: genlayer-docs `a171ba9`, `pages/developers/intelligent-contracts/features/messages.mdx`.

## Views

| View | What it shows |
|---|---|
| Headline numbers | Message events decoded in the window, trees and child transactions, link phases (on accepted / on finalized / unknown), external messages, failures |
| The window reading | Whether any of the four headline failure events fired in the window, with each count. Zero is reported as zero |
| Message trees | One card per root transaction: parent → children → grandchildren. Each link is labelled on accepted or on finalized (or phase unknown, with the reason), internal or external, with value and budget once the parent's stored record has been read (button on each card). External messages are leaves with their reservation, reimbursement and state. Transaction-level failures are flagged on the node. Search by transaction or address; filter to trees with children, external messages, failures, or "parent not in window" |
| External-message ledger | One row per transaction with external-message payments or value movements: reserved, released, reimbursed, refund to origin, refund owed, freeze (declared value and limit, released or not), value claimed, value returned to the ghost contract, and a status. Each row opens to its messages and every value movement |
| Failures | Every failure event, newest first, and a count for all 13 failure kinds (zeros shown) |
| Network totals per day | Per UTC day: events, child transactions, messages issued on accepted and on finalized, external messages reserved, GEN reimbursed, failures |
| Settings | Configuration events of the two contracts (gas floors and ceilings, batch sizes, owners) |
| Studionet | Paste any studionet hash. The page climbs `triggered_by` to the root and reads every `triggered_transactions` child; each child is paired with the message of its parent's final execution that has the same recipient, phase and calldata |

## What is decoded

Event definitions and addresses are copied from [genlayer-networks](https://github.com/genlayerlabs/genlayer-networks) commit `f1f0c92` by [`scripts/extract-message-abis.mjs`](../scripts/extract-message-abis.mjs). The folders are `bradbury-phase-3` (the deployment the other pages call Bradbury: same ConsensusMain `0x0f4F…0926`) and `clarke`.

| Contract | Bradbury | Clarke | Events |
|---|---|---|---|
| Messages | `0x6dE24De6299C81E4302D12a53191b204C8924c79` | `0x9340438064e2B0479427629b7F4766896445E2C7` | all 20 |
| MessagePayments | `0x57eDAd932353136cA5B4763A10020faf9ae6107b` | `0xF3d9C608c8518c1932665BF451ab98fa6ccE6e77` | all 26 |
| ConsensusMainWithFees | `0x0f4F0e05475723790E4a2ed0598370783C300926` | `0xa44222E0beDaB12329557499ae6E555b1c9D02ee` | 10: `NewTransaction`, `CreatedTransaction`, `InternalMessageProcessed`, `TransactionAccepted`, `TransactionFinalized`, `TransactionUndetermined`, `TransactionCancelled`, `FinalizationEffectsDeferred`, `UserValueRefunded`, `ValueWithdrawalFailed` |

Bradbury and Clarke declare identical events (test). Each log is decoded against its own deployment. It is decoded only if three things hold: it comes from one of that deployment's three contracts, that contract's ABI declares its topic0, and its topics and data fit the definition exactly (bool 0 or 1, clean address words, no extra data, zero padding). Anything else is counted as skipped, with the reason, and never guessed.

Reads: one `eth_getLogs` filter covers the six contracts and 43 topics, newest blocks first, with the Appeals Explorer's segment scanner. The six per-transaction lifecycle events (`NewTransaction`, `CreatedTransaction`, `TransactionAccepted`, `TransactionFinalized`, `TransactionUndetermined`, `TransactionCancelled`) are read in a second pass, only for transactions in trees. That pass asks for 25 ids per request, from 6,000 blocks before to 20,000 after. Requests go through the shared client in `src/consensus/core.mjs`: one at a time, 250 ms apart, with backoff on rate limits. Studionet requests are 500 ms apart. Results are cached in `localStorage`.

## Tree rules (fixed before the page was written)

1. A parent → child link exists only where an event names both ends: `InternalMessageEffectCommitted(txId → childTxId)` or `InternalChildFeeSetupFailed(parentTxId → childTxId)`. Nothing is inferred from timing or addresses.
2. Phase. The link is **on accepted** if a `MessagesOnAcceptance` of the parent has a `msgId` equal to the child id, the logical occurrence or the generation effect id. It is **on finalized** under the same test with `MessagesOnFinalization`. Failing that, the link takes the phase of the parent's `TransactionAccepted` or `TransactionFinalized` when it was created in the same EVM transaction. Otherwise the phase is **unknown**, and it is also unknown when the two tests disagree.
3. A transaction named by `InternalMessageProcessed` (created by an internal message) whose link is not in the scanned blocks becomes its own root, marked **parent not in window**. It is never attached to another parent.
4. External messages are leaves of their parent, one per message index. Events that carry only a `msgId` are tied to an index through `ExternalMessageFailedRefundable`, which names both; otherwise they are listed under the `msgId`. Their phase is on finalized (docs).
5. Value and budget on an internal link come from the parent's stored record: `getStoredTransactionDataLight`, whose `messages` list has type, recipient, value, on-acceptance and declared budget. The record is read on request. Messages are paired with children by recipient and phase, in order. Message type: genlayer-js 2.2.0 `MessageType`, External = 0, Internal = 1.

Ledger status, first that applies: frozen; payment failed; message failed; unissued at finalization; reserved, not settled; frozen, then released; settled; value only. External message state, first that applies: reimbursement failed; reimbursed; released; unfunded; reserved; failed; seen.

The four **headline failures** are `InternalMessageCreationFailed`, `MessageExternalOutOfGas`, `ExternalMessageReimbursementFailed` and `UnissuedMessagesAtFinalization`. The other nine failure kinds are counted too.

### Readings from names, not from docs

The docs describe messages, not these events. Where the page gives an event a meaning beyond its name and fields, the meaning is read from the ABI's event and field names, and the page shows the raw values beside it. Two such readings carry weight. First, that `InternalMessageEffectCommitted.txId` is the parent and `childTxId` the child. Second, that `InternalMessageProcessed.txId` is the child the message created. If live traffic shows otherwise, rules 1 and 3 are where to change it.

## Verification

`npm test` runs `test/messages.test.mjs`: 28 tests, no network.

- **Provenance.** The commit is `f1f0c92`. Every topic0 re-derives from its signature with viem. Bradbury and Clarke fragments are identical, and every event has a catalogue entry. The ConsensusMain addresses equal those used by the other pages. Before the genlayer-networks checkout was deleted, `python3 -I scripts/messages_crosscheck.py --networks <checkout>` compared all 112 stored fragments with the Hardhat artifacts. They matched.
- **Chain fixtures.** [`test/fixtures/messages-chain.json`](../test/fixtures/messages-chain.json) holds logs in the exact `eth_getLogs` shape, encoded with viem from the stored fragments by [`test/fixtures/make-messages-chain.mjs`](../test/fixtures/make-messages-chain.mjs). A test regenerates the file and checks that the bytes are the same. The file has three parts:
  - **Twelve hand-worked cases:** a three-level tree, an external message refunded, a freeze and release, a creation failure, an out-of-gas with no index link, a failed reimbursement, unissued messages with settlement, a link known only from a fee-setup failure, a child whose parent is outside the window, a Bradbury tree, a phase conflict, and settings changes.
  - **Five negative controls:** a colliding topic from an unrelated contract, a Messages topic emitted by ConsensusMain, a missing topic, extra data, and an address word with high bits.
  - **Coverage logs:** one log of every fragment on each deployment (112 logs).
- **Three decoders, field by field.** Every log is decoded three ways: by the page's decoder, by viem's `decodeEventLog` (strict), and by [`scripts/messages_crosscheck.py`](../scripts/messages_crosscheck.py). The Python decoder uses only the standard library, implements Keccak-256 itself, and recomputes every topic0. All three agree on every field of every log, more than 1,000 fields in all. The Python summary (failure counts, links, external message keys per deployment) also matches.
- **Studionet.** [`test/fixtures/messages-studionet.json`](../test/fixtures/messages-studionet.json) holds four real trees recorded with the page's own read by [`test/fixtures/capture-messages-studionet.mjs`](../test/fixtures/capture-messages-studionet.mjs). The parents come from clarke-validator-kit `research/accepted-messages-appeals`: an overturned appeal, a no-appeal parent, a child (to test climbing), and a transaction with no messages as a control. The tests check node budgets and truncation.
- **Browser.** The built page was loaded in headless Chrome four ways: Clarke and Bradbury against a mocked RPC that serves the fixture logs, studionet against the live endpoint, and a 390 px light-theme layout. Each run had zero console errors and no horizontal overflow. The declared-messages button was exercised against a mocked `getStoredTransactionDataLight`.
- **Not verified live:** the chain-4221 path. The build machine could not reach `rpc.testnet-chain.genlayer.com`, so the 7-day reading on Bradbury and Clarke has to be taken in a browser. Open the page and read "The window reading".

## Spot-check

Open the Studionet tab with
`messages.html?net=studionet&tx=0x64c55fbdac46e1e86f2f4ab4f32ec16cf970a3833eedfcc9b81960e81cbe383c`.
The parent's appeal overturned its first execution. The tree should show:

- The root `0x64c55fbd…be383c`, FINALIZED, calling `act(…)` on `0x969f…8be1`. Its final execution has 2 messages, with a message budget of 0.6 GEN: 0.48 consumed and 0.12 refunded.
- Four children, all on `0x8286…2e8c`:
  - `deliver(3, 0, "ping:odd")`, on accepted, **not in final execution**
  - `deliver(3, 1, "approve")`, on accepted, **not in final execution**
  - `deliver(3, 0, "ping:even")`, on accepted, declared message #0
  - `commit(3, …)`, on finalized, declared message #1
- The tiles read 5 transactions, 4 child transactions (3 on accepted, 1 on finalized), and 2 not in the final execution.

Pasting the child `0x9ed299d4b38ba9c1e1eb61c8bc4ff45a7d0d34224bb6e0d90f7f4908e2208878` gives the same tree. The header line adds "you entered … a descendant".

## Limits

- Message traffic on chain 4221 may be light in any given week. The page says what the window held.
- The trees cover the scanned window. A link created before the window is not shown (rule 3).
- Value and budget per internal link need one record read per parent, at most 12 per click.
- Studio has no ghost contracts and no external calls beyond value transfers, so studionet links are all internal. Its `messages[].messageType` is shown raw and not interpreted.
