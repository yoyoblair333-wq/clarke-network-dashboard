# Validator Profiles (Clarke and Bradbury)

`validator.html?addr=0x…&net=bradbury|clarke` is one page per GenLayer validator on chain 4221 with its whole history. `validator.html` with no address is an index of every joined validator on the chosen deployment, with search (moniker, validator, owner or operator address; paste a full address and press Enter to open it). Everything is read in the browser from the public RPC (`https://rpc.testnet-chain.genlayer.com`; override with `&rpc=`), with no backend and no wallet.

Source: `src/validator.js` (page), `src/validator/core.mjs` (decoding, reconstruction, summary text; no DOM), `src/validator.html`. It imports the paced RPC client, the consensus-event decoder and its cache format from `src/consensus/core.mjs`, and the deployments, staking-event decoder, strike decoder, epoch index, `scanRange` and JSON-RPC batcher from `src/chooser/core.mjs`. Tests: `test/validator.test.mjs` with `test/fixtures/validator-scenario.json` (`npm test`).

Linked from: the site nav on every page, the validator name in the chooser table (`chooser.html`, current deployment) and in the consensus table (`consensus.html`, Bradbury).

## Data sources

| Section | Source | Notes |
|---|---|---|
| Identity | `getIdentity()` on the validator wallet (moniker, logo, website, description, email, twitter, telegram, github) | Current value only (see Limits) |
| Status now | `selectableValidators()`, `getAllBannedValidators(0, 1000)`, `getValidatorQuarantineList()`, `epoch()` | Staking contract of the chosen deployment |
| Stake now | `validatorView(v)` (`vStake`, `dStake`, `vDeposit`, `vWithdrawal`, `hasUnclaimedRewards`), `validatorDelegatorCount(v)` | |
| Owner now / history | `owner()`; `OwnershipTransferred(previousOwner indexed, newOwner indexed)` logs emitted **by the wallet address** | See Limits on this event |
| Operator | `operator()` now; the `operator` field of `ValidatorJoin(operator, validator, amount)` at join | |
| Stake timeline | `ValidatorJoin`, `ValidatorDeposit`, `ValidatorExit`, `ValidatorClaim`, `DelegatorJoin`, `DelegatorExit`, `ValidatorPrime`, `ValidatorSlash` | Whole history from block 695,000 |
| Bans, quarantine | `ValidatorBannedIdleness`, `ValidatorBanRemoved`, `AllValidatorBansRemoved`, `ValidatorQuarantined`, `ValidatorQuarantineRemoved` | |
| Strikes | `SlashedFromIdleness(address,bytes32,uint256,uint256,uint8)` from any contract, decoded by the consensus page's layout check | Kept only when the validator field is this address |
| Votes, leader slots | `VoteCommitted`, `VoteRevealed`, `TransactionActivated`, `ValidatorReplaced`, `TransactionLeaderRotated/Replaced`, `LeaderIdlenessProcessed` with the validator as an indexed topic | Two address-filtered `eth_getLogs` passes (topic2, topic3), whole history |
| Round outcomes, contract | Every ConsensusMain event of each transaction found above (`topics[1]` = up to 25 txIds per request, range from 3,000 blocks before to 20,000 after the validator's first event in them) | Loaded newest first, current page first, 160 requests per run; "Load more outcomes" continues |

Topics: the five staking events the chooser does not read are keccak of the genlayer-js 2.2.0 `STAKING_ABI` signatures; `OwnershipTransferred` is the SDK ConsensusMain ABI event. Both are re-derived in the tests. The tests also check that every field filtered as topic2/topic3 is indexed at that position in the SDK ABI, and that Clarke's ConsensusMain ABI has every consensus topic used (Clarke logs are decoded with the consensus page's decoder).

## Formulas

- **Stake timeline**: self V and delegated D start at 0. In chain order: `ValidatorJoin`/`ValidatorDeposit` add to V, `ValidatorExit` subtracts from V, `DelegatorJoin` adds to D, `DelegatorExit` subtracts from D, `ValidatorPrime` adds `validatorRewards` to V and `delegatorRewards` to D, `ValidatorSlash` subtracts `validatorSlashing` from V and `delegatorSlashing` from D. `ValidatorClaim` is listed but changes neither (the stake left at exit). This is the forward version of the chooser's walk-back. The page prints the rebuilt values against `validatorView` and the difference.
- **Rounds**: in each transaction a round starts at `TransactionReceiptProposed` or `AppealStarted` (same replay as the consensus page). The validator is *seated* if it is in that event's address list or is `newValidator` of a `ValidatorReplaced` in the round, *replaced* if it is `oldValidator`, *leader* if it is the most recently activated leader at a proposal. Its vote is its `VoteRevealed.voteType` in the round. The round outcome is the `result` of the round's `VoteRevealed` with `isLastVote`; the final outcome is the last such result in the transaction. A reveal or commit with no proposal in range opens an "unknown kind" round. Without context yet, each own reveal is a row and its outcome is known only if it was the last vote.
- **Vote classes** (consensus page): 1 and 2 agree, 3 timeout, 4 disagree, anything else other.
- **Agreement with the final outcome** = rounds where the vote class equals the final outcome's class (result 1 agree, 2 disagree, 3 timeout) ÷ rounds where both are known and the result is 1–3. Results 4 (deterministic violation) and 5 (no majority) are not comparable. The same is shown against the round's own outcome.
- **Epoch table**: an event's epoch is the latest `EpochAdvance` at or before its block (`epochIndex`). Rewards are grouped by the `ValidatorPrime` epoch field, slashes by the `ValidatorSlash` epoch field, bans by `bannedAt`, strikes by the epoch current at their block (three-strikes study). Leader timeouts: `TransactionLeaderTimeout` while this validator was the most recently activated leader (the consensus page's rule), counted in the epoch of its first activation in that transaction. Stake at end of epoch carries forward through epochs without a stake event.
- **Summary card**: `summaryText()` in the core module; plain text, no image.

## Verify

1. `npm test`: `test/validator.test.mjs` builds raw logs from the SDK ABIs for the scenario in `test/fixtures/validator-scenario.json` (five transactions: a led and agreed round, a disagree vote overturned on appeal while the validator times out, a leader timeout, a replacement, and a reveal without context; plus joins, deposits, delegations in and out, two primes, a slash, a ban and its removal, quarantine in and out, a strike and two owner transfers) and checks every total against the hand-worked `expected` block: stake 50,660 self and 13,035 delegated, 4 votes (2/1/1), 2 leader slots and 1 leader timeout, 5 rounds, agreement with the final outcome 2 of 3.
2. Live: open `validator.html?net=bradbury`, pick a validator, wait for the bar to say "Up to date", and in the console read `window.__validator` (`state`, `counts`, `errors`, `profile`, `summaryText`). `window.__validator.loadMoreContext()` loads another batch of round outcomes.
3. Cross-checks: votes/agree/disagree/timeout for a window should match `consensus.html` for the same validator once all outcomes are loaded; the rewards per epoch should match the chooser's "Rewards by epoch"; `recon.diffSelf`/`diffDelegated` should be near 0 when nothing is pending.

## Limits

- **Identity change history is not shown.** The genlayer-js 2.2.0 validator-wallet ABI declares `setIdentity()` but no event. Only the current `getIdentity()` is read.
- **Owner history depends on an event the wallet ABI does not declare.** The wallet ABI lists OpenZeppelin Ownable's errors (`OwnableUnauthorizedAccount`, `OwnableInvalidOwner`), so the page scans the wallet for Ownable's `OwnershipTransferred`. This was not confirmed on the live chain from this repo. If none is found the page says so and shows `owner()` only; if the last event disagrees with `owner()` it says that too.
- **Intermediate operator changes are not shown.** `initiateOperatorTransfer()` / `completeOperatorTransfer()` declare no event; only the operator at join and now are compared.
- **Past membership of the selectable set** is not readable (view for now only, no event), so the epoch table has no "selected" column; "Rounds" counts rounds seated or voted in.
- **Rounds the validator was seated in but never committed, revealed, led or was replaced from** are found only via committees of transactions it otherwise touched; a seat with no own event at all is not found.
- **Exit amounts.** `validatorExit()` takes shares; the SDK names the event field `amount`. The rebuild treats it as GEN (as the chooser does). A persistent difference against `validatorView` would show if that is wrong.
- **Context window.** Outcomes come from 3,000 blocks before to 20,000 blocks after the validator's first event in a transaction; an appeal or finalization outside that is not seen. Non-final summaries are re-read on later runs while recent.
- **Storage.** The shared staking/strike cache and the last 4 profiles are kept in localStorage; if round outcomes do not fit they are kept in memory only and an error entry says so.
- **Not live-tested from this repo's build shell** (the RPC is not reachable there). It was run in headless Chromium against a local mock RPC that serves the test scenario.

## First live check (3 Dec 2026, published page, public RPC)

Profile of a Bradbury validator (GenLayer Labs 1) on the published page: 3,672 of its own events and 584 staking events decoded with 0 undecoded and 0 errors in 59 RPC requests. It found 1,670 transactions and 1,680 rounds over 10 epochs (1,673 votes revealed: 98.5% agree, 0.7% disagree, 0.8% timeout; 322 leader activations, 1 leader timeout), and round outcomes kept loading in the background (350 of 1,670 after the first 40 seconds), as designed.
