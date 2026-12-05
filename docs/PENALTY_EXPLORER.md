# Penalty and Tribunal Explorer

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/penalties.html
**Source:** [`src/penalties.js`](../src/penalties.js) (page), [`src/penalties/decode.mjs`](../src/penalties/decode.mjs) (log decoder, reusable), [`src/penalties/core.mjs`](../src/penalties/core.mjs) (lifecycles, rule checks, pending slashes), [`src/penalties/abi.mjs`](../src/penalties/abi.mjs) (event definitions, written by [`scripts/extract-penalty-abis.mjs`](../scripts/extract-penalty-abis.mjs)), [`src/penalties.html`](../src/penalties.html), [`test/penalties.test.mjs`](../test/penalties.test.mjs), [`scripts/penalties_crosscheck.py`](../scripts/penalties_crosscheck.py) · MIT

Every strike, ban, pending and enforced slash, quarantine, judicial restriction and tribunal on GenLayer Bradbury and Clarke (chain 4221), followed from cause to stake, with the clock that applies to each. A static page that reads the public RPC from your browser: no backend, no indexer, no tracking.

## Pre-registration (fixed before the page was written)

Everything in this section was committed before any page code. Sources: genlayer-networks `f1f0c92` (event definitions and addresses) and genlayer-docs `a171ba9` (lifecycle rules). Docs paths are shortened: `slashing.mdx` and `tribunals.mdx` are `pages/understand-genlayer-protocol/core-concepts/optimistic-democracy/slashing.mdx` and `…/deterministic-violations-and-tribunals.mdx`.

### Window

The last 7 days of blocks before the chain head, per deployment, read newest first (24 hours and 3 days are offered too). The epoch of a block is `epoch()` on the staking contract at the head minus the number of `EpochAdvance` events after that block. The same events are read for both deployments in one scan.

### Event list

Copied by `scripts/extract-penalty-abis.mjs`. Bradbury (`bradbury-phase-3`) and Clarke declare the same 48 fragments. A log is decoded only if it comes from an address of the group that declares it.

| Group | Emitting contract(s) | Events |
|---|---|---|
| tribunal | `TribunalAppeal` | `TribunalAppealStarted`, `TribunalInitializationProgress`, `TribunalAppealReady`, `TribunalAppealCommitting`, `TribunalAppealVoteCommitted`, `TribunalAppealCommittingFinalized`, `TribunalAppealRevealing`, `TribunalAppealVoteRevealed`, `TribunalAppealFinalized`, `TribunalSettlementQueued`, `TribunalSettlementCompleted`, `ConvictedTribunalCausesCleared` (12: all but `Initialized` and the two Ownable events) |
| main | `ConsensusMainWithFees` | `TribunalAppealVoteCommitted`, `TribunalAppealVoteRevealed` (it declares both) |
| phases | `RevealingPhase`, `FinalizationPhase`, `IdlenessPhase`, `IdlenessCrank` | `TribunalAppealTriggered` |
| idleness | `Idleness` | `ValidatorReceivedStrike`, `ValidatorsSlashed`, `BanPeriodSet` |
| slash | `Slash` | `SlashedFromIdleness`, `SlashEnacted`, `EpochSlashPolicyCaptured`, `TribunalSlashPolicyCaptured`, `SlashGovernanceDelaySet`, `SlashPercentagesSet` |
| staking | `Staking`, `StakingBan` | `ValidatorBannedIdleness`, `ValidatorBanRemoved`, `AllValidatorBansRemoved`, `TemporaryValidatorBansRemovalProgress`, `BulkUnbanStarted`, `BulkUnbanProgress`, `BulkUnbanCanceled`, `ValidatorQuarantined`, `ValidatorQuarantineRemoved`, `QuarantinesCleanedUp`, `JudiciallySuspended`, `JudicialCapacityReserved`, `JudicialCapacityReleased`, `JudicialConvictionQueued`, `JudicialConvictionMaterialized`, `JudicialSuspensionSettled`, `ValidatorSlash`, `ValidatorSlashProgress`, `ValidatorSlashRewardReserved`, `ValidatorSlashRewardClaimed`, `ValidatorSlashRewardSwept`, `ValidatorSlashWorkCredited`, `ValidatorPrime`, `EpochAdvance` |

### Readings taken from names, not from docs

The docs describe the lifecycle, not these events. Where a rule needs an event to mean something, the meaning comes from the event and field names, and the page shows raw values beside it:

- a **strike** is one `SlashedFromIdleness` (as in the dashboard's chooser and in clarke-validator-kit `research/three-strikes`), counted in the epoch it is recorded in; `ValidatorReceivedStrike.strikes` is shown as the contract's own counter;
- a **recorded slash** for validator *v* and epoch *e* is a `SlashedFromIdleness(v, …, e, …)`; an **enforced slash** is a `SlashEnacted(v, e)` or a `ValidatorSlash(v, self, delegated, e)` (the second carries the amounts);
- the slash delay is `EpochSlashPolicyCaptured(e).delayInEpochs` when that event is in the window, else `delayInEpochs()` read from `Slash` at the head, else 2 (`slashing.mdx:40`);
- a **tribunal case** is the key (deployment, `txId`, `tribunalIndex`); a `JudicialConviction*` event (which has no index) belongs to every case of its `txId` whose leader it names;
- the verdict number in `TribunalAppealFinalized.result` follows the node API's result enum (`pages/api-references/genlayer-node/gen/gen_getTransactionData.mdx:23`: 1 MajorityAgree, 2 MajorityDisagree, 5 NoMajority). The tribunal vote number in `TribunalAppealVoteRevealed.voteType` is not documented and is shown raw.

### Lifecycle rules

Each rule is a sequence the docs do not allow. A sequence that breaks one is flagged with its transactions. A rule that needs an event from before the window is "not judged" for that sequence, never failed.

| Rule | The docs say | Flag when |
|---|---|---|
| B1 | "three strikes in an epoch" before a ban (`slashing.mdx:21`) | a `ValidatorBannedIdleness` comes with fewer than 3 strikes for that validator in that epoch up to its block. Judged only when the epoch began inside the window |
| B2 | the same (`slashing.mdx:14,21`) | a validator reaches 3 strikes in an epoch and no ban for it follows in that epoch. Judged only when the epoch began inside the window |
| S1 | a two-epoch delay before a slash "can be enforced" (`slashing.mdx:40`); tribunal slashes "after the configured epoch delay" (`tribunals.mdx:58`) | an enforced slash for epoch *e* lands in an epoch below *e* + delay |
| S2 | the deduction is applied "when someone calls `validatorPrime()`" (`slashing.mdx:40`) | a `ValidatorSlash` is not in an EVM transaction that also has a `ValidatorPrime` for the same validator |
| T1 | "Opening a tribunal immediately creates a judicial restriction for the accused leader" (`tribunals.mdx:48`; `slashing.mdx:23`) | a case's `TribunalAppealStarted` has no `JudiciallySuspended` or `JudicialCapacityReserved` naming the leader in the same EVM transaction |
| T2 | "The accused leader cannot vote" (`tribunals.mdx:27`) | a tribunal commit or reveal comes from the case's leader |
| T3 | voters "commit and then reveal" (`tribunals.mdx:36`); jurors "cannot cast a second tribunal vote" (`:27`) | a validator commits twice or reveals twice in one case, or reveals without a commit in a case that started in the window |
| T4 | commit and reveal follow initialization; the verdict is final (`tribunals.mdx:36,44,54`) | a commit comes before the case's `TribunalAppealReady`, or a commit or reveal comes after its `TribunalAppealFinalized` |
| T5 | settlement finishes "the remaining consequence work" after the verdict (`tribunals.mdx:54`) | `TribunalSettlementCompleted` comes before the case's `TribunalAppealFinalized` |
| T6 | only MajorityDisagree convicts (`tribunals.mdx:50–52,67`) | a `JudicialConvictionQueued` or `JudicialConvictionMaterialized` names a `txId` whose case in the window has a verdict other than MajorityDisagree, or comes before that verdict. Depends on the verdict reading above; such a flag says so |

Quarantine has no documented ordering beyond being time-bounded (`slashing.mdx:25`); entries and removals are shown, not judged.

### Hypothesis

On a 7-day window, every observed sequence on Bradbury and Clarke fits the documented lifecycle: zero flags under B1–B2, S1–S2 and T1–T6. A sequence that does not fit is reported, with its transactions, as a possible docs or contract issue.

### Tests and negative controls

Offline, as the other pages: synthetic `eth_getLogs` entries encoded with viem from the stored fragments, for 14 hand-worked cases:

1. three strikes reaching a ban (Clarke);
2. two strikes, no ban;
3. a ban after only two strikes (B1 must flag);
4. a slash recorded, then enforced at its delay with an 80/20 split;
5. a slash recorded and still in its delay at the head;
6. a slash past its delay and not yet primed;
7. a tribunal that convicts (MajorityDisagree, restriction, commits, reveals, conviction, settlement);
8. a tribunal that releases (MajorityAgree, capacity released, restored);
9. a tribunal that stalls (started, ready, commits, no verdict);
10. a quarantine entered and removed, and a removal with no entry in the window;
11. a ban removed;
12. a Bradbury strike-and-ban sequence (decoded against Bradbury's addresses);
13. policy events (delay, percentages, epoch policy);
14. the accused leader voting in its own case (T2 must flag).

Negative controls: a slash primed before its delay, built synthetically, must be flagged (S1); an event from an unrelated contract with a colliding topic must not be decoded; a Slash topic emitted by the staking contract must not be decoded; a tribunal whose start is outside the window must show as "started before window" and never be joined to the wrong case. Three decoders are compared field by field: the page's, viem's, and an independent standard-library Python decoder with its own Keccak.

The chain-4221 path is checked in a browser (5 minutes): the build machine cannot reach the chain RPC.

## Views

| View | What it shows |
|---|---|
| One validator | Paste an address (or open `penalties.html?addr=0x…&net=clarke`). Its strikes, bans, slashes with their clock, tribunals as accused leader or voter, quarantine and judicial events, any flag, and a line for its delegators: the docs' 20% share of each pending slash and the share delegations actually carried in slashes applied in the window. Also `getSlashesPending` and `lastEnactedEpoch` read straight from the Slash contract, shown raw. Each validator profile page links here ("Penalties tab") |
| Headline numbers | Strikes, bans, slashes pending (in their delay / due and waiting for a prime), slashes enforced with GEN taken from self-stake and from delegations, tribunals (convicted, released, open, started before the window), quarantine, judicial events, flags |
| The window reading | The hypothesis judged on the window: how many sequences each rule judged, every flag with its docs line, blocks and EVM transactions, and a CSV of the flags |
| Validators | One row per validator any penalty event names |
| Slashes and their clock | Each recorded or enforced slash: state (in delay, due and not primed yet, enforced), the clock (due epoch and epochs left, or the epoch it was applied in), strikes behind it, rate, GEN from self-stake and from delegations, and the delegations' share |
| Strikes by validator and epoch | Strike counts per validator and epoch against the three-strike rule |
| Bans and ban removals | Each ban with the strikes before it in its epoch, its clock (excluded through the following epoch) and the raw `bannedAt` / `bannedUntil` |
| Tribunals | One card per case: trigger, opening and restriction, electorate pages, frozen quorum, commits, reveals (raw vote numbers), verdict, slash policy, convictions, release, settlement, and any flag |
| Quarantine and judicial restrictions | Every quarantine entry and removal and every judicial event |
| Per day, Slash policy | Daily counts; delay, percentages and ban period from the window's events and the head views |

## Reads

One `eth_getLogs` filter covers the 18 emitting addresses of both deployments and the 46 topics, newest blocks first, with the Appeals Explorer's segment scanner. At the head the page reads `epoch()` on each `Staking` contract and `delayInEpochs()` on each `Slash` contract; for one validator it also reads `getSlashesPending(address)` and `lastEnactedEpoch(address)` (`Slash` ABI at `f1f0c92`). Requests go through the shared client in `src/consensus/core.mjs`: one at a time, 250 ms apart, with backoff on rate limits. Results are cached in `localStorage`.

## Reuse

`src/penalties/decode.mjs` has no DOM, network or package dependency. It exports the strict decoder (`decodeLogWhy`, `decodeLog`), the emitter table, the topic list and `logFilter()`. `src/penalties/core.mjs` adds `analyse()` (lifecycles and rule checks for one deployment), `windowReading()`, `validatorPenalties()` (one validator, with the delegators' share) and `VIEW_ABI`. DelegatorCover imports both.

## Verification

`npm test` runs `test/penalties.test.mjs`: 30 tests, no network.

- **Provenance.** The commit is `f1f0c92`. Every topic0 re-derives from its signature with viem, Bradbury and Clarke fragments are identical, and every event has a catalogue entry. The staking and ConsensusMain addresses equal those the chooser and Message Explorer use, Bradbury's Slash address equals the consensus page's slashing contract, and the strike, ban, slash, prime, epoch and quarantine topics equal the ones the chooser and validator pages decode. `python3 -I scripts/penalties_crosscheck.py --networks <checkout>` compared all 96 stored fragments and the group addresses with the Hardhat artifacts and `testnet_deployments.json`; they matched.
- **Chain fixtures.** [`test/fixtures/penalties-chain.json`](../test/fixtures/penalties-chain.json) holds logs in the exact `eth_getLogs` shape, encoded with viem from the stored fragments by [`test/fixtures/make-penalties-chain.mjs`](../test/fixtures/make-penalties-chain.mjs); a test regenerates it and checks the bytes. It has the 14 pre-registered cases (86 logs), 6 malformed or misplaced logs, and one log of every fragment on each deployment and each extra address (104 logs).
- **Each case.** Every one of the 14 cases has its own test. The whole scenario produces exactly the four planted flags (B1 for the early ban, S1 on both enforcement events of the early slash, T2 for the leader's vote); with the planted sequences removed, the reading holds with zero flags. Every rule also fires on a minimal sequence of its own (B2, S2, T1, T3, T4, T5, and T6 both ways), and a correct conviction is not flagged.
- **Negative controls.** The slash primed before its delay is flagged. An event from an unrelated contract with a colliding topic, a Slash topic emitted by the staking contract, a missing topic, extra data, an address word with high bits and an oversized `uint8` are not decoded, each with its reason. A tribunal that started before the window is its own case, keeps its own votes and verdict, and is not judged on rules that need its opening.
- **Three decoders, field by field.** Every log is decoded by the page's decoder, by viem's `decodeEventLog` (strict), and by [`scripts/penalties_crosscheck.py`](../scripts/penalties_crosscheck.py) (standard library only, its own Keccak, every topic0 recomputed). All three agree on every field. The Python script also computes the B1 and S1 flags, the applied slashes and the tribunal cases on its own, and they match `core.mjs`.
- **Browser.** The built page was loaded in headless Chrome against a mocked RPC that serves the fixture logs (shifted to recent blocks and times) and answers the four views: Clarke, Bradbury, one validator, a 390 px light layout, and the validator profile's link. Each run had zero console errors and no horizontal overflow; the page read the same counts and flags as the tests.
- **Not verified live:** the chain-4221 path. The build machine could not reach `rpc.testnet-chain.genlayer.com`, so the 7-day reading on Bradbury and Clarke, and the hypothesis, have to be taken in a browser (below).

## Live check (5 minutes, in a browser)

1. Open `penalties.html?net=clarke&window=7d` and wait for the green "Live" pill. The line under it should say "fully covered".
2. Note the window reading: the number of flags and the sequences judged per rule. Click "Download the flags as CSV" if there are any.
3. Check that "Epoch" in the status line matches the epoch the network dashboard shows, and that "Slash delay at the head" in the Slash policy panel reads a number (expected 2).
4. Open the Sources panel. If "Skipped logs" lists anything, note it: a known event from an address the page does not decode (for example `TribunalAppealTriggered` emitted by ConsensusMain) is a reading, not an error.
5. Paste one validator you know (your own) into "One validator". Its strikes and bans should match its validator profile page, and `getSlashesPending` should show a raw answer, not an error.
6. Switch to Bradbury and repeat step 2.

## Limits

- Tribunals may be rare or absent in a given week. The strike, ban and slash views carry the page; the tribunal view is tested on synthetic cases, and the page says how many real cases the window held.
- Rules that need an event from before the window are not judged for that sequence. A 24-hour window judges fewer sequences than a 7-day one.
- What `SlashEnacted` and `ValidatorSlash` mean, which vote number is Agree, and the verdict numbers are readings from names and from the node API's result enum, not from the contracts' documentation. A T6 flag says so.
- Bradbury and Clarke declare identical events at `f1f0c92`, so one decoder serves both; each log is still decoded against its own deployment's addresses.
