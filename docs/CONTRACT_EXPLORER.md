# Intelligent Contract Explorer

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/contracts.html
**Source:** [`src/contracts.js`](../src/contracts.js) (page), [`src/contracts/core.mjs`](../src/contracts/core.mjs) (decoding, indexing, source analysis, search), [`src/contracts.html`](../src/contracts.html), [`test/contracts.test.mjs`](../test/contracts.test.mjs) · MIT

An explorer for GenLayer **Intelligent Contracts** on chain 4221 (the Bradbury and Clarke deployments). The [Clarke Explorer](../explorer/README.md) is organised around blocks, transactions and validators, and the [consensus dashboard](CONSENSUS_DASHBOARD.md) around consensus rounds. This page is organised around contracts: who deployed what, how busy each contract is, how its transactions fared in consensus, and what code it runs. It is a static page that reads the public RPC `https://rpc.testnet-chain.genlayer.com/` from your browser. There is no backend, no indexer and no tracking.

## Views

| View | Route | What it shows |
|---|---|---|
| Headline numbers | `#/` | Contracts seen, contracts deployed in the last 24 hours, transactions (all history and last 24 hours, with the number of contracts they touched), median and 90th-percentile time from submission to finality, share of accepted transactions that were appealed, unique contract sources cached |
| Contracts deployed per day | `#/` | Confirmed deploy transactions per UTC day. Today's bar is lighter and still filling |
| Contract transactions per day | `#/` | `NewTransaction` events per UTC day; the tooltip adds the distinct contracts touched and the deploys that day |
| Most active contracts | `#/` | Top 10 by transactions submitted, for the last 24 hours and for all history |
| Source search | `#/` or `#/search/<query>` | Full-text search over every contract source cached in your browser. Every word must occur (any case); a phrase in quotes must occur as written. Shows up to four matching lines per contract, with line numbers and highlighting |
| Contract table | `#/` | Every contract: class name (from its source), deployment, deployer, deploy time and block, transaction count, last activity, median time to finality, and what the source uses (LLM, web, equivalence-principle style, payable, EVM). Sortable, filterable by address, deployer, class name or tag, and downloadable as CSV. The Deployment menu in the header limits every view to Bradbury or Clarke |
| Contract page | `#/contract/<address>` | Address, deployment, deployer, deploy transaction, transaction count and appeals, last activity, time to finality, the methods called so far, source size and features, and links to the address in the block explorer and the official chain explorer |
| Transaction history | contract page | Newest first, 25 at a time: submission time and block, transaction id (opens the explorer's consensus view with the per-validator votes), method called (or "deploy"), sender, status (submitted / accepted / finalized / undetermined / cancelled, plus the stored status when it differs), consensus result (e.g. majority agree, with the round count when there was more than one), appealed or not (and leader timeouts), time to finality |
| GenVM source code | contract page | The Python source with line numbers, a copy button and a `.py` download. A line above it says whether the node's current code (`gen_getContractCode`) matched the deploy source, differed, or was not available |
| Public methods (schema) | contract page | From the node's `gen_getContractSchema` when it answers (name, view or write, payable, parameters, return type, and the raw schema). Otherwise read from the source: methods decorated `@gl.public.view`, `@gl.public.write` or `@gl.public.write.payable` |

## Where the data comes from

Nothing below is guessed. Each source is either in genlayer-js 2.2.0 or documented in this repository and in clarke-validator-kit's research, and the unit tests check the SDK parts against the installed SDK.

| Data | Source | How it is confirmed |
|---|---|---|
| Consensus contract addresses: Bradbury `0x0f4F…0926`, Clarke `0xa442…02ee` | genlayer-js `testnetBradbury` / `testnetClarke` `consensusMainContract` | Test: addresses equal the SDK's |
| ConsensusData addresses: Bradbury `0x2247…7f28`, Clarke `0x16Ef…0de9` | the same chain configs, `consensusDataContract` | Test |
| Which contracts exist, the transactions each received, submission block | `NewTransaction(bytes32 indexed txId, address indexed recipient, address indexed activator)` from both consensus contracts | Test: topic and field layout re-derived from both SDK ABIs |
| Accepted, finalized, appealed, undetermined, cancelled, leader timeouts | `TransactionAccepted`, `TransactionFinalized`, `AppealStarted`, `TransactionUndetermined`, `TransactionCancelled`, `TransactionLeaderTimeout` from the same contracts | Test: topics from both SDK ABIs |
| Times | The `blockTimestamp` field of each log, which the node includes (live check in CONSENSUS_DASHBOARD.md). If a node omits it, the page falls back to block headers | Test: TimeIndex fallback |
| Sender, deployer, deploy vs call, method, stored status, consensus result, rounds, appeal bond, source code at deployment | `getStoredTransactionDataLight(txId)` on the deployment's `ConsensusDataBigRounds` contract, resolved with `ConsensusData.addressManager()` then `AddressManager.getAddress("ConsensusDataBigRounds")`. This is the first read genlayer-js `getTransaction` makes on non-Studio chains, and the same path the explorer's GenLayer transaction pages use. The calldata is decoded with genlayer-js `decodeInputData`: three RLP items is a deploy (code, constructor arguments, leader-only), two is a call (calldata, leader-only). For a deploy, the SDK takes the stored `recipient` as the new contract's address | Tests: the three ABI strings and the `"ConsensusDataBigRounds"` lookup are still present verbatim in the SDK bundle; deploy and call records built with the SDK's own encoders decode back |
| Status and result names | genlayer-js `transactionsStatusNumberToName`, `transactionResultNumberToName` | imported from the SDK |
| Current code | `gen_getContractCode` with params `[{ address }]`, answer in base64, exactly as genlayer-js `getContractCode` sends it on non-Studio chains | Test: the SDK still sends this shape |
| Schema | `gen_getContractSchema` with params `[{ code: <base64> }]`, as genlayer-js `getContractSchema` sends it on non-Studio chains; rendered from the SDK's `ContractSchema` type | Test: SDK request shape; fixture in the SDK's schema shape |
| Public methods from source, class name, feature tags | The method splitter and feature rules of clarke-validator-kit `research/studio-ecosystem/analyze.js` | Tests on fixture sources (multi-line signatures, nested commas, private and nested functions excluded) |
| Scan start, block 695,000 | Bradbury's first staking event is at 695,044 (`research/full-history`); the consensus dashboard uses the same floor | — |

## How it loads

1. A saved copy from your last visit is drawn at once, marked "Saved copy".
2. It reads the head block, then scans both consensus contracts' events back to block 695,000 with bounded `eth_getLogs` ranges (250 to 5,000 blocks, newest first). This is the whole history of both deployments in a few dozen requests.
3. It then reads one stored record per contract (its first transaction): submissions announced with a zero recipient first, then the most recently active contracts. That gives the deployer, deploy time and source. Up to 400 records per run; the rest continue on the next run. The first visit takes a few minutes on the public RPC; later visits read only what is new.
4. On a contract page it reads the records of the 25 transactions on screen, then asks the node for the current code and the schema. If the node does not serve these methods, the page says so once and stops asking for the rest of the visit.
5. Requests go strictly one at a time, with a 250 ms pause. A rate-limit answer (HTTP 429 or error -32017) waits 2.5 s × the attempt number and retries, up to six attempts. This is the consensus dashboard's RPC client, reused.
6. It refreshes every 60 seconds while the tab is visible.

Cached in `localStorage`: events (`contracts-explorer-events-v1`), records of finished transactions and of deploys without their code (`contracts-explorer-records-v1`), sources de-duplicated by hash (`contracts-explorer-sources-v1`), and the resolved ConsensusDataBigRounds address for one day (`contracts-explorer-bigrounds-v1`).

## Verify it yourself

1. Open the live page. Within a few seconds the bar should say "Loading" and the scanned-blocks range should grow down to 695,000 ("full history").
2. In the browser console, `__contracts` holds the state:
   - `__contracts.state` (`ready` when the events are in) and `__contracts.phase` (`idle` when the run has finished)
   - `__contracts.counts`: raw logs, events, transactions, contracts, deploys, records read, records still pending, record errors, sources and unique sources, unresolved zero-recipient submissions, RPC requests, retries, rate-limit hits, failures
   - `__contracts.rpcMethods`: `ok`, `unsupported` or `error: …` for `eth_getLogs`, `getStoredTransactionDataLight`, `gen_getContractCode` and `gen_getContractSchema`
   - `__contracts.flags.bigRounds`: the AddressManager and ConsensusDataBigRounds addresses each deployment resolved to
   - `__contracts.errors`, `__contracts.summary`, `__contracts.scanned`, `__contracts.cache` (bytes stored and any quota error)
   - helpers: `__contracts.getContract(addr)`, `__contracts.getRecord(txId)`, `__contracts.source(addr)`, `__contracts.search('exec_prompt "web.render"')`, `__contracts.perDay()`, `__contracts.mostActive(10)`, `__contracts.refresh()`, `__contracts.clearCache()`
3. Pick a contract, open one of its transactions and compare the explorer's consensus view (status, result, votes) with the row.
4. Compare totals with the [chain census](https://github.com/yoyoblair333-wq/clarke-validator-kit/tree/main/research/chain-census): Bradbury's consensus contract had 4,996 `NewTransaction` events at block 807,573, so `__contracts.summary.byNet` and the transaction count should be at or above that (higher as the chain moves on). The census counts events and this page counts distinct transaction ids, so small differences are expected.
5. Run the tests: `npm install && npm test` (17 contract-explorer tests, no network). They check every address and topic against genlayer-js, that the SDK still contains the read path verbatim, decode logs and records built with viem and the SDK's own encoders, build the index (deployers, zero-recipient deploys, appeals, finality, last activity), the per-day and most-active statistics, source parsing, search, the cache and the log scanner.

## Limits

- **Not yet checked against the live RPC.** The page was built where the public RPC was not reachable. It was tested with unit tests and in a headless browser (Chrome, light and dark, desktop and phone width) against a local mock RPC that answers with SDK-encoded data, including a mock that rejects the `gen_` methods. The first live check should record `__contracts.counts`, `__contracts.rpcMethods` and `__contracts.flags.bigRounds` here.
- **`gen_getContractCode` and `gen_getContractSchema` on the public RPC are unverified.** genlayer-js sends them to `rpc.testnet-chain.genlayer.com` for `testnetBradbury`, but nothing in this repository or the research has called them there. If the node does not serve them, the page shows the source from the deploy transaction and the methods read from source, and says which it used.
- **The contract address of a deploy.** The page uses the `recipient` of `NewTransaction`. genlayer-js submits deploys with a zero recipient and reads the new address from the stored record, so a zero-recipient event is held as "unresolved" until its record is read and then attributed to the stored recipient. Which of the two the event actually carries for deploys has not been observed; both are handled.
- **Contracts that never received a transaction through these two consensus contracts are not listed.** Contracts on other GenLayer deployments on chain 4221 (17 staking and 8 consensus contracts in the chain census) are out of scope, because no public source names them as a network.
- **"Methods called" and the per-transaction method, sender and result need one record read per transaction**, so they fill in as you page through a contract's history. The table's counts, times and appeal flags come from events and are complete.
- **Appealed** means an `AppealStarted` event for that transaction is in the scanned range. **Time to finality** needs both the submission and the finalization inside the scanned range, with exact timestamps.
- **Public methods read from source** are a regex reading of Python, the same rules the studio-ecosystem audit used. Methods defined through unusual patterns can be missed.
- **Source search covers only sources cached in your browser.** If a source does not fit the `localStorage` quota it stays in memory for that visit, and `__contracts.cache.errors.sources` says so.
- **Left out because no documented source exists here:** contract storage and balances, event logs emitted by Intelligent Contracts, constructor arguments in readable form, gas or fee per transaction, and names for contracts other than their Python class name.

## First live check (3 Dec 2026, published page, public RPC)

- Loaded 16,007 consensus events with 0 errors, 0 rate-limit hits and 104 RPC requests: 1,138 contracts and 5,310 transactions on Bradbury, 5,294 finalized, 37 appealed (0.7%), median time to finality about 1,832 seconds. Clarke showed no contract transactions in the scanned range.
- `getStoredTransactionDataLight` on `ConsensusDataBigRounds` (found through `addressManager`) works. The first 75 deploy records resolved, giving 75 sources (18 distinct); the rest load in later runs at 400 records per run.
- The public RPC does **not** serve `gen_getContractCode` or `gen_getContractSchema` (error -32601, method not available). The page falls back as designed: source comes from the deploy transaction and public methods are read from the source's decorators, and each contract page labels which source it used.
