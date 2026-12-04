# Bradbury Consensus Health dashboard

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/consensus.html
**Source:** [`src/consensus.js`](../src/consensus.js) (page), [`src/consensus/core.mjs`](../src/consensus/core.mjs) (decoding and aggregation), [`src/consensus.html`](../src/consensus.html), [`test/consensus.test.mjs`](../test/consensus.test.mjs) · MIT

A single static page that shows how GenLayer's consensus is performing on **Bradbury** (chain 4221): how many rounds run, how long acceptance and finality take, how often results are appealed, who times out, and each validator's voting record. It reads the public RPC `https://rpc.testnet-chain.genlayer.com/` from your browser. There is no backend, no indexer and no tracking.

It is a different tool from the other two pages in this repository. The [network dashboard](../README.md) shows validator stake and status, block time and RPC latency. The [explorer](../explorer/README.md) shows single blocks and transactions. This page aggregates consensus events over a time window (6 hours, 24 hours, 3 days or 7 days).

## Where the data comes from

| Contract (Bradbury) | Address | Read for |
|---|---|---|
| ConsensusMain | `0x0f4F0e05475723790E4a2ed0598370783C300926` | 19 consensus events |
| Staking | `0xcE16862EAf10B97A0619BeBb662991fb4a52e346` | `ValidatorBannedIdleness`, `EpochAdvance`, and four view calls |
| Slashing | `0x3927c3a6ced5de740f02f29c59eb9c253c735b6d` | `SlashedFromIdleness` (idleness strikes) |

- The ConsensusMain and Staking addresses and every event signature are the ones in genlayer-js 2.2.0 `testnetBradbury`. A unit test fails if they stop matching the SDK.
- The slashing address and the five-field strike signature `SlashedFromIdleness(address,bytes32,uint256,uint256,uint8)` (topic `0x8bff456e…d4e1`) come from the [idleness-bans](https://github.com/yoyoblair333-wq/clarke-validator-kit/tree/main/research/idleness-bans) and three-strikes studies in clarke-validator-kit. The SDK does not define this event.
- Chain 4221 carries several GenLayer deployments ([chain census](https://github.com/yoyoblair333-wq/clarke-validator-kit/tree/main/research/chain-census)). A log is used only if it comes from one of the three addresses above, so other deployments' traffic is not counted.

All events arrive through one `eth_getLogs` filter (three addresses, 22 topics) over bounded block ranges.

## What each panel shows

| Panel | Number | How it is computed |
|---|---|---|
| Freshness bar | Live / Loading / Stale / Error, head block and its age, last RPC answer, scanned block range, window coverage, request and rate-limit counts | From the page's own RPC calls. "Stale" means no RPC answer for three minutes. "Partial" coverage means the scan has not yet reached the start of the window |
| Consensus rounds per hour | Rounds ÷ hours in the window | A round is one `TransactionReceiptProposed` (a committee seated for a proposal) or one `AppealStarted` (an appeal panel) |
| Transactions finalized | Count and per hour | `TransactionFinalized` events |
| Submission to acceptance | Median and 90th percentile, seconds | Block timestamp of the first `TransactionAccepted` minus that of `NewTransaction`, for transactions accepted in the window |
| Submission to finality | Median and 90th percentile | Block timestamp of `TransactionFinalized` minus that of `NewTransaction`, for transactions finalized in the window. The subtitle gives accepted-to-finalized for ordinary transactions (one leader, one proposal, no rotation, replacement or appeal) |
| Appeal rate | Appealed ÷ accepted transactions | Distinct transactions with an `AppealStarted` in the window ÷ distinct transactions with a `TransactionAccepted` in the window |
| Appeal outcomes | Kept / changed / no closing vote yet | The round result at the last vote before the appeal, compared with the result at the last vote of the appeal panel |
| Leader timeouts | Count and rate | `TransactionLeaderTimeout` events ÷ `TransactionActivated` events |
| Validator timeouts | Count and rate | `VoteRevealed` with vote type 3 ÷ all `VoteRevealed` |
| Unanimous rounds | Share of closed rounds | A round closes on a `VoteRevealed` with `isLastVote`. It is unanimous when every seated validator revealed and all votes are in one class |
| Votes and round results | Agree / disagree / timeout, results, committee sizes | Vote types 1 and 2 are agree, 3 is timeout, 4 is disagree (full-history study). Results are the `result` field of the closing vote |
| Validators table | Rounds seated, votes cast, agree, disagree, timeout, timeout %, leader slots, leader timeouts, strikes, epoch strikes, status | Seats come from the validator lists in `TransactionReceiptProposed` and `AppealStarted`, plus `ValidatorReplaced`. A leader timeout goes to the most recently activated leader of that transaction. Strikes are `SlashedFromIdleness` events in the window; "epoch strikes" counts events whose epoch field equals the staking contract's current `epoch()`. Status comes from `getAllBannedValidators`, `getValidatorQuarantineList` and `selectableValidators` |
| Rolling history | Four charts and a table with CSV export | The same counts per period: 30 minutes (6 h window), 1 hour (24 h), 3 hours (3 d) or 6 hours (7 d). The newest bar is still in progress and drawn lighter |

Percentiles use the nearest-rank method. Validator names come from each validator wallet's `getIdentity()`, or from the explorer page's saved table if you have opened it.

## How it loads

1. A saved copy from your last visit is drawn at once, marked "Saved copy".
2. The page reads the head block, then scans backwards in ranges of 250 to 5,000 blocks until the window is covered. The first range is on screen within a few seconds.
3. Requests go strictly one at a time with a 250 ms pause. On a rate-limit answer (HTTP 429 or error -32017) it waits 2.5 s × the attempt number and retries, up to six attempts.
4. Durations need real block timestamps, because blocks on this chain are not evenly spaced. If the node includes `blockTimestamp` in logs, nothing more is fetched. If it does not, the page fetches one block header per submission, acceptance and finality block, newest first, up to 400 per run (about 100 seconds), and the timing tiles show how many transactions are timed so far.
5. It refreshes every 60 seconds while the tab is visible and only reads blocks it has not seen.

Events and timestamps are cached in `localStorage` (key `consensus-dash-cache-v1`, at most 80,000 events).

## Verify it yourself

1. Open the live page. Within a few seconds the bar should say "Loading" with a head block a few seconds or minutes old, and the tiles should fill in.
2. In the browser console, `__dash` holds the load state: `__dash.state` (`ready` when done), `__dash.counts` (logs, events, rounds, RPC requests, rate-limit hits, undecoded events), `__dash.scanned`, `__dash.errors`, `__dash.flags` and `__dash.summary` (every number on the page). `__dash.refresh()` reloads now and `__dash.clearCache()` starts from empty.
3. Pick a validator with timeouts and open its address link. The explorer shows the same validator.
4. Compare with the published studies: on Bradbury's full history the validator timeout rate was 1.2%, the leader timeout rate 1.6%, the median time to acceptance 17 seconds and to finality about 30.5 minutes. A recent window should be in the same range unless the network has changed.
5. Run the tests: `npm install && npm test` (20 tests, no network). They check the addresses and topics against genlayer-js, decode logs built with viem's ABI encoder, rebuild the 24 strikes and 6 bans documented in the idleness study, and check the pacing and back-off.

## Limits

- **Live check (3 Dec 2026, 6-hour window, blocks 808,720 to 812,719):** the published page loaded 4,075 consensus and staking events with 0 undecoded and 0 errors, using 10 RPC requests and no rate-limit hits. It showed 187 rounds, 182 accepted and 170 finalized transactions, 6 appeals, 8 leader timeouts, 156 unanimous rounds, and 48 selectable validators in epoch 10 with none banned or quarantined. Logs carried timestamps, so timing tiles filled without extra header fetches. Longer windows (24h, 7d) were not timed in that check.
- **Strike event layout.** The research documents the strike event's signature but not which fields are indexed. The decoder accepts a log only when exactly one layout gives a valid address, a hash, a percentage of 100 basis points and a type that fits a byte. Anything else is counted as undecoded and shown, never guessed.
- **Appeal outcomes** assume appeal panels vote through `VoteRevealed`. If they do not, appeals stay under "no closing vote seen yet".
- **Validator names** assume the address in vote events is the validator wallet. Where it is not, the row shows "unnamed".
- **Time to finality needs both ends inside the scanned range.** In the 6-hour window some transactions finalized early in the window were submitted before the scan starts and are not timed.
- **Event placement between known timestamps is interpolated** to within a quarter of a chart period when logs carry no timestamp. Durations never use interpolation.
- **No history beyond the cache.** The 7-day window can take several minutes on the public RPC the first time.
- **Not shown, because the sources do not document them:** per-validator commit latency in seconds, slash amounts, the appeal-window setting and anything from the other deployments on this chain.
- A timeout can come from a node, its LLM provider or its network. Nothing here is a judgement of an operator.
