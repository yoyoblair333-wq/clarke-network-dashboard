# GenLayer Clarke Network Dashboard

A live, real-time monitoring dashboard for the **GenLayer Clarke testnet** (chainId 4221). It is a single static page with no backend. It reads straight from the public Clarke RPC and the on-chain staking contract.

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/


## Seat math for Pre-Mainnet Staking (new)

A worked analysis of the Pre-Mainnet Staking seat rule: points as GEN × days, the 42k-per-seat cap against the share formula, the largest-remainder (Hamilton) method with its population and Alabama paradoxes, referrals, and an interactive seat calculator that runs the exact allocation against a simulated field. Scenarios, not predictions. Every number is recomputed by `research/seat-math/verify.py` (independent implementation, page strings, and the page's JavaScript allocator against Python on 400 random cases).

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/seat-math.html · **Source:** `src/pages/seat-math.html`, `docs/seat-math-core.js`, `research/seat-math/`

## Clarke Explorer (new)

A full block explorer for chain 4221 that understands GenLayer consensus: blocks, transactions, decoded consensus votes, GenLayer transaction pages with per-validator votes, validators, system-contract registries and live network statistics. It is also deployment-aware: Clarke, Bradbury and a third GenLayer deployment share this chain.

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/explorer.html · **Docs:** [explorer/README.md](explorer/README.md)

## Bradbury Consensus Health (new)

A consensus health dashboard for Bradbury on the same chain: consensus rounds per hour, transactions finalized, time from submission to acceptance and to finality (median and 90th percentile), appeal rate and outcomes, leader and validator timeouts, the share of unanimous rounds, a sortable per-validator table (rounds seated, votes, agree/disagree/timeout, idleness strikes, banned or active), rolling history charts and a data-freshness indicator. It reads consensus, staking and slashing events from the public RPC in the browser.

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/consensus.html · **Docs:** [docs/CONSENSUS_DASHBOARD.md](docs/CONSENSUS_DASHBOARD.md) · **Tests:** `npm test`

## Appeals Explorer (new)

A public explorer for appeals only, on Bradbury and Clarke (chain 4221). One row per appeal: when it started, the transaction (linked to the explorer's consensus view), the contract, who appealed and the bond, rounds before and after the appeal, the result before and after, whether the appeal overturned it, final status, time from submission to finality and from appeal to finality, and, per validator, its vote in the round before the appeal against its next vote. Aggregates: appeal rate, overturn rate, median added finality time (appealed transactions against unappealed ones finalized in the same window), median bond, the most appealed contracts, appellants, and a per-validator table of vote changes and appeal-panel votes. CSV download.

How it differs from consensus health: `consensus.html` counts appeals as part of Bradbury's overall consensus (appeal rate, kept or changed, panel sizes). `appeals.html` lists each appeal and adds appellant, bond, bond returns, rounds before and after, overturn rate, added finality time, vote changes per validator, top appealed contracts and appellants, and Clarke.

- **Method.** Two `eth_getLogs` passes on the two genlayer-js 2.2.0 `ConsensusMain` addresses. A window scan, newest first in 20,000-block segments (stops when a segment edge is older than the window, after 250,000 blocks per run, or at block 695,000), reads `NewTransaction`, `TransactionAccepted`, `TransactionFinalized`, `TransactionUndetermined`, `TransactionCancelled`, `AppealStarted`, `AppealBondReturned` and `AppealerProfitPayoutFailed`. A context fetch then reads every consensus event of each appealed transaction (25 ids per request, 6,000 blocks before to 20,000 after). Rounds, outcomes and vote classes follow the consensus page's replay; the outcome rule is the same, so the two pages agree on kept versus overturned. Added finality time = (finalized − submitted) for each appealed transaction − the median of the same for up to 200 unappealed transactions finalized in the window. The page reuses the consensus page's decoder, RPC client and vote classes, the validator page's context batching, and the chooser's bounded scanner; the only new decoding is the `bond` field of `AppealStarted`, the tribunal vote fields, and the two bond events, whose topics are re-derived from the SDK ABI in the tests.
- **Limits.** Requests go one at a time, 250 ms apart (240 a minute, under the RPC limit of 300), so long windows fill in over several refreshes; the page always shows which blocks and times are covered. A submission more than 6,000 blocks before its appeal is not timed. Appeals at the head stay "open" until their closing vote. Tribunal votes are listed, not used in the outcome. The appeal-window length and bond formula are not read.
- **Verified.** `npm test` (`test/appeals.test.mjs`, 17 tests) rebuilds a hand-worked synthetic scenario (logs encoded with viem from the SDK ABI) to exact numbers: appeal rate, overturn rate, added finality time, bonds, top contracts, appellants, vote changes, deployment separation, timestamp fallback, cache, CSV, scan tiling and pacing. The built page was also loaded in headless Chrome against a mocked RPC. It has not been checked against the live chain from the build machine, which cannot reach the RPC; open the page and use `__appeals` in the console to inspect a live run.

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/appeals.html · **Source:** `src/appeals.js`, `src/appeals/core.mjs`, `src/appeals.html` · **Tests:** `npm test`

## Protocol Change Explorer (new)

Did anyone change the rules? For Bradbury and Clarke (chain 4221): every proxy's ERC-1967 implementation and admin slot against the published deployment book, the owner of every ProxyAdmin, `AddressManager.isSealed()` and `manifestCommitment()` against the README, the pause state of `GovernancePause` and `FeeManager`, and a timeline of every upgrade, facet swap, address-book change, ownership move, role grant and pause since the deployments were created (old and new value, function names for a facet swap). Drift from the book is red. The reserve upgrade and the governance handoff the Clarke README announces are pending items that turn green when they happen. Validator operators can get the same events as phone alerts with `tools/glv-protocol-watch` in clarke-validator-kit.

- **Method.** Books, 15 event definitions, README facts, staking selectors and role names from genlayer-networks `f1f0c92` (`scripts/extract-protocol-abis.mjs`); ERC-1967 slots and events from the standard, re-derived in the tests. One `eth_getLogs` filter over 143 contracts from block 694,000, then about 160 paced state reads. The drift rules, flags, watched items and two hypotheses were committed before the page (docs, "Pre-registration").
- **Verified.** `npm test` (`test/protocol-changes.test.mjs`, 34 tests): 12 hand-worked cases and the negative controls (an `Upgraded` from an unknown address is never joined to a book key, colliding topics are not decoded, a slot equal to the book with no event reads "unchanged"), and three decoders compared field by field (the page's, viem's, and a standard-library Python decoder with its own Keccak, `scripts/protocol_crosscheck.py`). The built page was loaded in headless Chrome against a mocked RPC with no console errors. The chain-4221 path has not been run against the live chain from the build machine, which cannot reach the RPC.

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/protocol-changes.html · **Docs:** [`docs/PROTOCOL_CHANGES.md`](docs/PROTOCOL_CHANGES.md) · **Source:** `src/protocol-changes.js`, `src/protocol-changes/decode.mjs`, `src/protocol-changes/core.mjs`, `src/protocol-changes.html` · **Tests:** `npm test`

## Penalty and Tribunal Explorer

Every strike, ban, pending and enforced slash, quarantine, judicial restriction and deterministic-violation tribunal on Bradbury and Clarke (chain 4221), followed from cause to stake with its clock: a slash from the moment it is recorded, through its epoch delay, to the `validatorPrime()` call that takes it from self-stake and delegations; a tribunal from its frozen electorate through commits and reveals to its verdict, conviction or release, and settlement. Every sequence is checked against ten rules taken from the docs (`slashing.mdx`, `deterministic-violations-and-tribunals.mdx`, genlayer-docs `a171ba9`), and anything the docs do not allow is flagged with its transactions. A one-validator view shows what is pending against its stake and what share falls on its delegators; each validator profile links to it.

- **Method.** 48 event definitions per deployment from genlayer-networks `f1f0c92` (`TribunalAppeal`, the phase contracts, `Idleness`, `Slash`, `Staking`), one `eth_getLogs` filter, newest first, with the Appeals Explorer's scanner; `epoch()` and `delayInEpochs()` at the head. The event list, rules, window and hypothesis were committed before the page (docs, "Pre-registration"). The decoder (`src/penalties/decode.mjs`) has no dependencies and is meant to be reused.
- **Verified.** `npm test` (`test/penalties.test.mjs`, 30 tests): 14 hand-worked cases and negative controls in synthetic `eth_getLogs` fixtures encoded with viem, one log of every event kind on both deployments, every rule fired on its own minimal sequence, and three decoders compared field by field (the page's, viem's, and a standard-library Python decoder with its own Keccak, `scripts/penalties_crosscheck.py`). The built page was loaded in headless Chrome against a mocked RPC with no console errors. The chain-4221 path has not been run against the live chain from the build machine, which cannot reach the RPC.

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/penalties.html · **Docs:** [`docs/PENALTY_EXPLORER.md`](docs/PENALTY_EXPLORER.md) · **Source:** `src/penalties.js`, `src/penalties/decode.mjs`, `src/penalties/core.mjs`, `src/penalties.html` · **Tests:** `npm test`

## Message Explorer

Every internal and external message on Bradbury and Clarke (chain 4221), decoded from all 20 `Messages` and all 26 `MessagePayments` events plus the message, creation and finalisation events of `ConsensusMainWithFees` (definitions and addresses from genlayer-networks `f1f0c92`). Four views: a **message tree** per transaction (parent, children, grandchildren; each link labelled on accepted or on finalized, internal or external, with value and budget), the **external-message ledger** (reserved, released, reimbursed, refunds owed, freezes, value claimed or returned to the ghost contract), the **failures** (all 13 kinds, zeros shown), and **network totals per day**. A studionet mode reads the same trees from `eth_getTransactionByHash` (`triggered_by` / `triggered_transactions`) and flags children that came from an execution an appeal overturned.

- **Method.** One `eth_getLogs` filter over the six contracts of both deployments, newest first, with the Appeals Explorer's scanner; lifecycle events only for transactions in trees; the parent's stored record (`getStoredTransactionDataLight`) on request for value and budget per link. A link is drawn only where an event names both ends; the phase rules, the "parent not in window" rule and the ledger statuses are listed in the docs. Shared paced client (one request at a time, 250 ms apart).
- **Verified.** `npm test` (`test/messages.test.mjs`, 28 tests): twelve hand-worked chain cases and five negative controls in recorded `eth_getLogs` fixtures, one log of every event kind on both deployments, and three decoders compared field by field (the page's, viem's, and a standard-library Python decoder with its own Keccak, `scripts/messages_crosscheck.py`); four real studionet trees. The built page was loaded in headless Chrome (mocked chain RPC, live studionet) with no console errors. The chain-4221 path has not been run against the live chain from the build machine, which cannot reach the RPC.

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/messages.html · **Docs:** [docs/MESSAGE_EXPLORER.md](docs/MESSAGE_EXPLORER.md) · **Tests:** `npm test`

## Transaction Autopsy (new)

Paste any GenLayer transaction hash and get a step-by-step replay of its life (submitted, activated, leader proposal, commits, reveals, decision, rotations, appeals, finalized) with the time, block and address of each step, and a plain-English verdict on why it ended as it did, for example "Stalled on free AI text: the leaders' free-text answers changed from round to round and no validator agreed in any round". It reads **studionet** and **Bradbury and Clarke** (chain 4221), auto-detecting the network from the hash. On studionet it also shows the leader's output, each validator's vote, model label and run time, the equivalence principle found in the contract source, appeal bonds and payouts, and the fee as a multiple of one round (base units, never money). Shareable links (`?tx=…&net=…`), ten one-click real examples, dark and light, mobile layout, a copyable text summary and a JSON download.

- **Method.** Studionet: one `eth_getTransactionByHash` (the whole transaction, with `consensus_history` and `fee_accounting`) and `gen_getContractCode`. Chain 4221: `getStoredTransactionDataLight` through each deployment's AddressManager (as the contracts page), an EVM hash resolved through its receipt, the start block from the recorded activation block or a search on block times, then every `ConsensusMain` event with `topics[1]` = the id, decoded by `src/appeals/core.mjs` (which reuses the consensus and validator decoders) and replayed into rounds with its `replayTx`. Requests use the shared paced client (one at a time, 250 ms apart). Verdict rules are listed in `src/autopsy/core.mjs` next to `verdict()` and on the page.
- **Verified.** `npm test` (`test/autopsy.test.mjs`, 21 tests): 13 real studionet transactions captured by `scripts/capture-autopsy-fixtures.mjs` (stall on free text, accepted, rotated, appeal overturned, appeal upheld, leader appeal won and lost, leader timeout with and without a refunded appeal, validators timeout, a rollback, a deployment), with hand-worked timelines, tallies, fee ratios and verdict texts; and synthetic Bradbury and Clarke transactions whose logs, receipts and records are encoded with viem from the genlayer-js 2.2.0 ABIs and served through the real paced client. The studionet path was also run live. **The chain-4221 path is verified offline only**: the build machine cannot reach the chain RPC.

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/autopsy.html · **Source:** `src/autopsy.js`, `src/autopsy/core.mjs`, `src/autopsy.html` · **Tests:** `npm test`

## Validator Chooser for Delegators (new)

A neutral, on-chain comparison of Clarke and Bradbury validators for GEN holders deciding where to delegate. It shows self-stake and delegated stake, delegator count, selection weight under the documented square-root rule, stake and owner-group concentration, idleness strikes, bans, vote timeouts, and rewards per epoch. It also shows the reward rate per GEN that was observed in past `ValidatorPrime` events (past data, not a promise). Each validator has a list of on-chain facts to check, and a "what changes if I delegate X GEN here" panel. The staking contract has no commission setting, and the page says so. Delegation itself happens on the staking page.

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/chooser.html · **Docs:** [docs/DELEGATOR_CHOOSER.md](docs/DELEGATOR_CHOOSER.md) · **Tests:** `npm test`

## Intelligent Contract Explorer (new)

An explorer for the contracts themselves rather than blocks: every GenLayer Intelligent Contract on Bradbury and Clarke (chain 4221) with its deployer, deploy block and time, transaction count and last activity; a page per contract with its transaction history (method, sender, status, consensus result, appealed or not, time to finality, linked to the explorer's per-validator consensus view), its Python source, its public methods, and a check against `gen_getContractCode` / `gen_getContractSchema` when the node serves them; full-text search over every contract source cached in your browser; and network-wide stats (contracts deployed per day, transactions per day, most active contracts).

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/contracts.html · **Docs:** [docs/CONTRACT_EXPLORER.md](docs/CONTRACT_EXPLORER.md) · **Tests:** `npm test`

## Validator Profiles (new)

One page per validator on Clarke and Bradbury (chain 4221) with its whole history: current identity, owner and operator (and owner transfers), a stake timeline chart (joins, deposits, exits, delegations in and out, rewards, slashes), an epoch-by-epoch table (rounds, votes, agree/disagree/timeout, leader slots and timeouts, rewards, strikes), every consensus round it sat in with its vote and the round and final outcome (paged, linked to the explorer and the contract explorer), ban and quarantine history, its agreement rate with the final outcome, and a plain-text summary to copy. `validator.html` without an address lists every validator with search.

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/validator.html · **Docs:** [docs/VALIDATOR_PROFILES.md](docs/VALIDATOR_PROFILES.md) · **Tests:** `npm test`

## GenLayer Public Infrastructure Status (new)

A status page for GenLayer's public endpoints with recorded uptime history: the chain 4221 RPC (chain id, head block and its age), the Bradbury/Clarke explorer and faucet, Studionet RPC, Studio and explorer, the docs and the portal. A GitHub Actions workflow probes each endpoint once every 15 minutes and commits the result to `docs/status/`; the page shows current status, 24 h / 7 d / 30 d uptime, latency sparklines, a 30-day strip, incidents derived from consecutive failures, and data freshness.

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/status.html · **Docs:** [docs/STATUS_PAGE.md](docs/STATUS_PAGE.md) · **Tests:** `npm test`

## What it shows

**Network**
- Latest block, average block time and transactions per block over the last 30 blocks, with sparklines
- Throughput (tx/s) and RPC latency
- Current epoch, epoch minimum length, finalized epoch, and how many validators are in the epoch
- Validator and delegator minimum stake
- RPC availability (%) measured from your browser

**Validators** (every validator that has joined, from `getValidatorsJoined`)
- Name and logo from the on-chain validator identity, plus the validator, operator and owner addresses
- **Status**: Active (in the selectable set), Pending activation, Below minimum stake, Quarantined, or Banned
- Self stake, delegated stake, delegator count and pending deposits
- Search, status filters with counts, and sorting
- **Watch your own validators:** add `?watch=0xValidator,0xOwner` to the URL to pin and highlight them

**History**
- Every refresh saves a snapshot in your browser (active validators, total stake, epoch, block time, RPC latency). This builds historical charts over time and can be exported as **CSV**.

## How it works

- `viem` with batched JSON-RPC calls to `https://rpc.testnet-chain.genlayer.com`
- Staking contract `0x711d111510Af2Bb35c3929b709677a1E9f8ffce2`, plus each validator wallet's `owner()`, `operator()` and `getIdentity()`. The ABIs and addresses are taken from the official `genlayer-js` SDK (`testnetClarke` chain).
- Auto-refreshes every 60 seconds; calls are throttled with retry/backoff because the public RPC is rate-limited, and owner/operator/identity are cached for 30 min. You can paste your own Conduit RPC URL in the page for faster refreshes. Nothing is sent anywhere except read-only RPC calls.

## Run or build it yourself

```bash
npm install
npm run build   # bundles app.js and stamps a cache-busting version into docs/index.html
npm test        # unit tests for the consensus dashboard, appeals explorer, message explorer, contract explorer, chooser, validator profiles and status probe (no network)
# open docs/index.html, or serve the docs/ folder (GitHub Pages: Settings → Pages → main /docs)
```

## License

MIT
