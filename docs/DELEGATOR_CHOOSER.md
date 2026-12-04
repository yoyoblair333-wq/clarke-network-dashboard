# Validator Chooser for Delegators (Clarke and Bradbury)

`chooser.html` helps a GEN holder compare GenLayer validators **before** delegating. It does not delegate; the staking page (`stake.html`, Clarke only) does that. Everything is read in the browser from the public RPC (`https://rpc.testnet-chain.genlayer.com`, chain 4221), with no backend and no wallet.

Source: `src/chooser.js` (page), `src/chooser/core.mjs` (all decoding and maths, no DOM), `src/chooser.html`. Tests: `test/chooser.test.mjs` with `test/fixtures/chooser-research.json` (`npm test`).

## Data sources

| What | Where it is read | Notes |
|---|---|---|
| Validator list | `getValidatorsJoined(start, 100)` paged by `validatorsJoinedCount()` | Staking contract of the chosen deployment |
| Selectable / banned / quarantined now | `selectableValidators()`, `getAllBannedValidators(0, 1000)`, `getValidatorQuarantineList()` | |
| Self and delegated stake | `validatorView(v).vStake`, `.dStake` | |
| Delegator count | `validatorDelegatorCount(v)` | |
| Minimums | `validatorMinStake()`, `delegatorMinStake()` | |
| Moniker, website | `getIdentity()` on the validator wallet | Cached 30 min in localStorage |
| Owner | `owner()` on the validator wallet | Cached 30 min |
| Epochs | `EpochAdvance(epoch)` events + `epoch()` view | |
| Rewards | `ValidatorPrime(validator, epoch, validatorRewards, delegatorRewards, feeRewards, feePenalties)` | Whole history from block 695,000 |
| Slashes | `ValidatorSlash(validator, validatorSlashing, delegatorSlashing, epoch)` | |
| Bans | `ValidatorBannedIdleness(validator, txId, bannedAt, bannedUntil)` | |
| Stake movements | `ValidatorJoin`, `ValidatorDeposit`, `ValidatorExit`, `DelegatorJoin`, `DelegatorExit` | Only used to rebuild past stake |
| Weight parameters | `SetValidatorWeightParams(alpha, beta)` | Shown raw if found; not used in the maths |
| Idleness strikes | `SlashedFromIdleness(address,bytes32,uint256,uint256,uint8)` from **any** contract | Kept only if the struck validator belongs to the deployment shown (validator wallets are not shared between deployments, research/three-deployments) |
| Votes | `VoteRevealed` on the deployment's ConsensusMain | Last 10 epochs at most (160,000-block bound) |

Addresses: staking and ConsensusMain for both deployments from genlayer-js 2.2.0 (`testnetClarke`, `testnetBradbury`), asserted in the tests. Event topics are the keccak of the SDK `STAKING_ABI` signatures, re-derived in the tests. The SDK marks no staking-event field as indexed. The decoder still tries every placement of fields into topics and accepts one only when exactly one placement passes the type checks. Anything else is counted as `undecoded` in `window.__chooser.counts` and reported in `errors`. Nothing is guessed.

Three scans run in this order: both staking contracts (whole history), strikes (whole history, topic only), and votes (window only). Each scan is paced, one request at a time (`createRpc` from `src/consensus/core.mjs`). View reads go in JSON-RPC batches of 10, which fall back to single calls if the node refuses batches.

## Columns

Notation: V = self-stake, D = delegated stake (GEN, from `validatorView`). The **window** is the last N epochs (3, 5 or 10; default 5): epochs `current − N + 1 … current`. It starts at the block of the `EpochAdvance` into the first window epoch.

| Column | Formula | Source / caveat |
|---|---|---|
| Validator | moniker, short address (links to the explorer), website (only `http(s)://` links are made clickable) | `getIdentity`. Self-chosen text |
| Status | Banned if in `getAllBannedValidators`; else Quarantined; else Selectable if in `selectableValidators`; else "Below minimum self-stake" if V < `validatorMinStake`; else "Not selectable yet" | Current state only |
| Self stake | V | |
| Delegated | D | |
| Delegators | `validatorDelegatorCount` | |
| Weight share | w = (0.6·V + 0.4·D)^0.5 for selectable validators, else 0; share = w / Σw | α = 0.6, β = 0.5 from the GenLayer staking docs (quoted in research/validator-earnings). β = 0.5 was tested on chain for self-staked validators in research/stake-economics; α has no on-chain test (Bradbury has no delegated stake). The share is of **weight**, not the probability of a seat: committees draw several distinct validators |
| Stake share | (V + D) / Σ(V + D) over all joined validators | |
| Owner share | Σ(V + D) of all validators with the same `owner()` address / total. "×n" = n validators share that owner | One owner address does not prove one organisation, and different owners may still be one |
| Strikes | strikes in window / all strikes since block 695,000 | A strike counts in the epoch current at its block, not its epoch field (research/three-strikes) |
| Bans | number of `ValidatorBannedIdleness` events, all time | |
| Timeouts | timeout votes / revealed votes in the window; vote type 3 = timeout (research/full-history) | Raw rate. It is not the context-adjusted score from research/validator-reliability: a slow transaction raises every seated validator's count |
| Rewards by epoch | for each `ValidatorPrime` in the window, grouped by its epoch field: validatorRewards + delegatorRewards (bars; the tooltip shows the delegator part) | Which epoch's work a prime pays for is not verified (research/validator-earnings) |
| Observed pool reward | Σ(vR + dR) / Σ(V_before + D_before) over primes in the window, shown per 1,000 GEN per prime | **Past observed, not a promise.** Includes the flat per-validator part of the reward (about 1/6 of the validator pool, research/stake-economics), so small pools show higher rates by design |
| Observed delegator reward | Σ dR / Σ D_before over primes in the window where D_before > 0, per 1,000 GEN per prime | Blank when no delegated stake was primed in the window (all of Bradbury as of Dec 3 2026: 0 GEN delegated, research/three-deployments) |
| Facts to check | see below | On-chain facts only |

**Stake before a prime (V_before, D_before).** The walk starts from the current `validatorView` stake and goes through that validator's events newest first, one block at a time. It undoes each event: a prime subtracts vR and dR, a slash adds vS and dS back, joins and deposits are subtracted, exits are added back. The stake recorded for a prime is the value before its whole block, which also undoes a slash applied in the same transaction. If V or D goes negative at any point, the rebuild is marked inconsistent and no rate is shown. In the tests this exactly reproduces the stake-economics history for GenLayer Labs 1 and Labs 4 (Labs 4 includes the 1,008 GEN slash).

**Facts to check.** Each note is generated only from the data above, in fixed neutral wording:
- banned now (until epoch N) / quarantined now / not in the selectable set now / self-stake below the validator minimum
- "Banned in epoch A (until epoch B), block X" for every ban event
- "N idleness strike(s) in epoch E"
- "Slashed X GEN self-stake (and Y GEN delegated) (event epoch E)"
- "T of n revealed votes were timeouts (network r%)" when T > 0
- "Same owner address as k other validators (s% of stake together)"
- "No on-chain moniker set"
- "No reward primed in epochs A–B" (selectable validators only, and only from epoch 2 on)

A test fails if any note contains words such as risk, avoid, unreliable or recommend.

## Commission

genlayer-js 2.2.0's `STAKING_ABI` and `VALIDATOR_WALLET_ABI` (and the Clarke chain config's staking ABI) contain **no commission or fee-rate function, view, setter or event**. A test asserts this. There is therefore no per-validator commission column. The contract reports the operator/delegator split of each reward itself, as `validatorRewards` and `delegatorRewards` in `ValidatorPrime`. The page computes the observed delegator rate from those numbers. Internally it also computes `delegatorRewardShare` (delegators' share of the pool's rewards) and `delegatedStakeShare` (their share of the pool's stake) for each row. Both are available in `window.__chooser.rows` for anyone who wants to compare them.

## "What changes if I delegate X GEN here"

With every other validator unchanged:
- new D = D + X; new weight w' = (0.6·V + 0.4·(D + X))^0.5 (0 if the validator is not selectable now);
- new weight share = w' / (Σ others' w + w');
- new stake share = (V + D + X) / (total + X); new owner-group share = (owner stake + X) / (total + X);
- weight multiplier w'/w, shown next to the stake multiplier to show the square-root effect.

The panel also lists four notes. The delegator minimum (`delegatorMinStake`) is checked. The docs' two-epoch activation delay applies. Delegated GEN counts at 0.4 against 0.6 for self-stake. The staking ABI also defines an error named `DelegatorMayNotJoinTwoValidatorsSimultaneously`; its exact condition is not documented, so the page doesn't interpret it. On Clarke the panel links to `stake.html?v=<validator>`. On Bradbury there is no link, because the staking page targets Clarke's contract.

## Network numbers (top row)

Selectable / joined; current epoch and window; total and delegated stake; the largest owner group's share of stake and the number of distinct owners; how many validators it takes to pass 1/3 and 1/2 of selection weight; the network timeout rate in the window; the median observed pool reward; and both minimums.

## Testing hooks

`window.__chooser` exposes:
- `state` (`init | loading | partial | ready | error`), `phase`, `deployment`, `windowEpochs`, `head`, `scanned` (block ranges per scan);
- `counts` (validators, selectable, stakingEvents, primes, slashes, bans, strikes, reveals, undecoded, rpcRequests, rpcRetries, rpcFailed, batches, batchFallback);
- `views` (per deployment: epoch, validators, selectable, banned, quarantined, minimums, failed reads), `network`, `rows`, `errors`;
- `whatIf(address, gen)`.

URL parameters: `?net=clarke|bradbury`, `?epochs=3|5|10`, `?rpc=<url>`.

## Limits

- **Testnet, short history.** Bradbury had 10 epochs at the time of writing. Clarke was still in epoch 0 (14-day minimum, research/three-deployments), so its reward, timeout and weight columns stay empty until epoch 1.
- **Pending stake.** It is not verified whether `validatorView` stake includes deposits that are not yet active. If it excludes them, a deposit made in the last two epochs lowers the rebuilt base and raises the observed rate for that pool.
- **Exit units.** `delegatorExit` takes a share amount. Whether the `DelegatorExit` and `ValidatorExit` event amounts are GEN or shares is not verified. The rebuild treats them as GEN, and `recon.exitsUndone` counts how many exits a row's rebuild crossed.
- **Weight parameters.** α = 0.6 and β = 0.5 come from the docs. There is no view for them in the SDK ABI, and any `SetValidatorWeightParams` event found is shown raw because its scale is not documented.
- **Strikes on Clarke.** Clarke's slashing contract is not documented. Strikes are attributed by validator address from every contract that emits the event.
- **Strike types** (1 missed activation, 2 leader idle, 3 replaced before commit, 4 no reveal) are an inference from research/idleness-bans. They appear in data, not in notes.
- **Timeouts** are raw, not context-adjusted, and votes are only kept for the last 10 epochs (at most 160,000 blocks).
- **Owner grouping** reads `owner()` only; operators and organisations behind it are not known.
- No prices, no dollar figures, no forecasts. Rates are past observations on testnet GEN.

## First live check (3 Dec 2026, published page, public RPC)

Bradbury loaded fully: 49 validators (48 selectable), 578 staking events, 437 reward (ValidatorPrime) events, 26,765 vote reveals, 24 idleness strikes, 12 slashes and 6 bans, with 0 undecoded events, 0 errors, 147 RPC requests and batching accepted (no fallback). The 24 strikes and 6 bans match the earlier idleness-bans study. Clarke loads after Bradbury in the same session.
