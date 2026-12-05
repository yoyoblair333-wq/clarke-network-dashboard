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
