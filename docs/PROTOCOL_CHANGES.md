# Protocol Change Explorer

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/protocol-changes.html
**Source:** [`src/protocol-changes.js`](../src/protocol-changes.js) (page), [`src/protocol-changes/decode.mjs`](../src/protocol-changes/decode.mjs) (log decoder), [`src/protocol-changes/core.mjs`](../src/protocol-changes/core.mjs) (state comparison, timeline, watched items, hypotheses), [`src/protocol-changes/abi.mjs`](../src/protocol-changes/abi.mjs) (books, event definitions, written by [`scripts/extract-protocol-abis.mjs`](../scripts/extract-protocol-abis.mjs)), [`src/protocol-changes.html`](../src/protocol-changes.html), [`test/protocol-changes.test.mjs`](../test/protocol-changes.test.mjs), [`scripts/protocol_crosscheck.py`](../scripts/protocol_crosscheck.py) · MIT

Did anyone change the rules? For Bradbury Phase 3 and Clarke (chain 4221): every proxy's implementation and admin against the deployment book, who owns each ProxyAdmin, whether the address book is still sealed with the published manifest, whether the protocol is paused, and a timeline of every upgrade, facet swap, address-book change, ownership move, role grant and pause since the deployments were created. A matching alert for validator operators is `tools/glv-protocol-watch` in [clarke-validator-kit](https://github.com/yoyoblair333-wq/clarke-validator-kit).

## Pre-registration (fixed before the page was written)

Everything in this section was committed before any page or decoder code. Source: genlayer-networks `f1f0c92` (`clarke/` and `bradbury-phase-3/`: `testnet_deployments.json`, `README.md`, `abi/`). The ERC-1967 slots and events, ProxyAdmin and UpgradeableBeacon are not in that repo; they come from the ERC-1967 standard and OpenZeppelin Contracts 5.x, which clarke-validator-kit `research/upgrade-keys/README.md:24,28,58` identified on these proxies, and the tests re-derive every slot and topic from its definition.

### What is watched

Written to `src/protocol-changes/abi.mjs` by `scripts/extract-protocol-abis.mjs`; every count below is checked by the tests.

| Role | Clarke | Bradbury | Events decoded from it |
|---|---|---|---|
| Proxy: a book key `K` with a `KImplementation` key (keys at one address are one proxy with aliases) | 49 addresses (51 keys plus plain aliases such as `IGenLayerStaking`) | 40 | `Upgraded`, `AdminChanged`, `BeaconUpgraded` (ERC-1967, any proxy), plus the watched events its own artifact declares (`DeepthoughtReserve` also takes `DeepthoughtReservePlaceholder`, the code it runs now) |
| ProxyAdmin: every `…ProxyAdmin` key | 49 addresses (50 keys; ConsensusMain and ConsensusMainWithFees share one) | none in the book | `OwnershipTransferred` (OpenZeppelin v5 ProxyAdmin is plain `Ownable`) |
| ProxyAdmin found in a proxy's admin slot and not in the book | 0 expected | read at the head | the same, read in a second log pass and labelled "admin from slot" |
| Beacon: `VestingBeacon`, `ValidatorWalletBeacon` | 2 | 2 | `Upgraded`, `OwnershipTransferred` (OpenZeppelin v5 UpgradeableBeacon) |
| `GovernancePause` | 1 | not deployed | `OwnershipTransferred`, `Paused`, `Unpaused` (its artifact) |

The 15 watched events (topic0 = keccak256 of the signature): `Upgraded(address)`, `AdminChanged(address,address)`, `BeaconUpgraded(address)`, `Initialized(uint64)`, `OwnershipTransferStarted(address,address)`, `OwnershipTransferred(address,address)`, `RoleGranted(bytes32,address,address)`, `RoleRevoked(bytes32,address,address)`, `AddressUpdated(string,address,address)`, `ProtocolSealed(uint256,bytes32)`, `ProtocolPauseBound(address)`, `FacetSet(bytes4,address)`, `FacetBatchApplied(uint256)`, `Paused(address)`, `Unpaused(address)`. Every declaration of one of them in any artifact of both folders has the same signature and indexed flags, or the extraction stops.

### Decoding rules

- A log is decoded only if its address has a role above and that role declares its topic0, and its topic count and data fit the fragment exactly (clean address words, integers inside their width, a `bytes4` with zero tail, nothing after the last field). Anything else is skipped with its reason and listed, never guessed.
- **Unknown address.** An `Upgraded`, `AdminChanged` or `BeaconUpgraded` from an address with no role is listed as "unknown address" with the raw values and is never joined to a book key. Any other watched topic from an unknown address is skipped.
- **Field names.** The factories declare `BeaconUpgraded(address indexed newImplementation)` (VestingFactory, ValidatorWalletFactory) or `(… implementation)` (GhostFactory): same topic as ERC-1967 `BeaconUpgraded(address indexed beacon)`, other meaning. Logs from those proxies are decoded with their own artifact's field name and read as "the factory's beacon now points at this implementation".
- **Names shown beside raw values.** `AddressUpdated` indexes its `string key`, so the topic is keccak256(key); it is named when it equals the hash of a book key. A role is named when it equals keccak256 of a zero-argument `…_ROLE` getter in the folder's artifacts (`DEFAULT_ADMIN_ROLE` is zero). A `FacetSet` selector is named from the functions of `Staking`, `IGenLayerStaking` and `abi/staking/**`; a facet address is named from the book. Unnamed values are shown raw.

### Scan

From block 694,000 (below the creation blocks of both live deployments, 694,504 and 713,931, kit `research/upgrade-keys/README.md:91`) to the head, oldest first, cached in the browser and extended at each refresh. Times are block timestamps.

### Setup boundary

A deployment's setup ends at its `AddressManager`'s first `ProtocolSealed`. Events at or before that block are "setup" and are not flagged. If no `ProtocolSealed` is in the scanned logs, the boundary is "unknown" and no event is flagged as after sealing; the page says so.

### Drift rules for the current state (read at the head)

| Rule | Read | Book or README value | Result |
|---|---|---|---|
| P1 | ERC-1967 implementation slot `0x3608…2bbc` of each proxy | `KImplementation` of each key at the address | **unchanged**: equals the entry of at least one key, and no `Upgraded` after creation at that address. **matches book, upgraded since creation** (amber): equal, but an `Upgraded` after creation is logged. **changed by a logged upgrade** (amber): not equal, and the newest `Upgraded` at the address names the slot value. **drift** (red): not equal and no logged `Upgraded` explains it. Keys at the same address whose entry differs from the slot are listed as "other book entry at this address", not as drift |
| P2 | ERC-1967 admin slot `0xb531…6103` | `KProxyAdmin` (Clarke) | the same four results with `AdminChanged.newAdmin`. Bradbury and `DeepthoughtReserve` have no `…ProxyAdmin` key: the slot is shown raw as "no book entry" (the placeholder is a UUPS contract: `proxiableUUID` in its artifact) |
| P3 | `owner()` of each ProxyAdmin (book key or admin slot) | none | shown, labelled "deployer" when it equals the README's deployer and owner (`clarke/README.md:49`, `bradbury-phase-3/README.md:37`); not drift, feeds W2 |
| P4 | `AddressManager.isSealed()`, `manifestCommitment()`; Clarke also `protocolPause()` | sealed (`clarke/README.md:30`, `bradbury-phase-3/README.md:25`); commitment `0x15635882…f185` (`clarke/README.md:77`), `0xebfcdbf8…8478` (`bradbury-phase-3/README.md:58`); `GovernancePause` from the book | drift (red) when different |
| P5 | `paused()` of `GovernancePause` (Clarke) and `FeeManager` (both) | none | `true` is shown in red as "paused" (an alarm, not book drift) |
| P6 | `implementation()` of each beacon | the book's `…Blueprint` entry (a reading from the names) | amber when different |

A slot equal to the book with no event must read "unchanged", never "drift".

### Timeline flags

Every decoded event is listed newest first with its old and new value. After the setup boundary:

| Flag | Event | Shown as |
|---|---|---|
| F1 | `Upgraded`, `AdminChanged`, `BeaconUpgraded` on a known address, other than its creation (the first `Upgraded` of a proxy, in a transaction that also has its `AdminChanged` from zero, `research/upgrade-keys/README.md:24`) | red: implementation or admin changed |
| F2 | `AddressUpdated` | red: address book changed after sealing |
| F3 | `FacetSet`, `FacetBatchApplied` on `Staking` | red: facet swap after sealing, with the function names of the selectors moved and the old facet (the previous `FacetSet` for that selector in the scan) |
| F4 | `OwnershipTransferStarted`, `OwnershipTransferred`, `RoleGranted`, `RoleRevoked` | amber: ownership or role change (a two-step move pairs Started with Transferred, `research/upgrade-keys/README.md:58`) |
| F5 | `Paused` / `Unpaused` | red / amber |

### Watched items (pending until they happen)

- **W1, reserve upgrade (Clarke).** "Its owner upgrades the same address to `DeepthoughtReserve` later" (`clarke/README.md:51-53`; `:22`). Pending while the reserve proxy `0x567D…5Dea` holds the placeholder `0x4c8d…cB8e`; green when an `Upgraded` at the reserve names another implementation or the slot at the head differs from the placeholder, with the transaction.
- **W2, governance handoff (Clarke).** "handoff not before epoch 5" (`clarke/README.md:72`); "A transfer to a Safe and the Governance handoff are planned and not done" (`:86-88`). Pending while every ProxyAdmin, the AddressManager and GovernancePause are owned by the deployer; amber on an `OwnershipTransferStarted` from the deployer; green on an `OwnershipTransferred` from the deployer to another address (named "Governance" when it is the book's `Governance` key). The page shows `epoch()` of Clarke's Staking beside it, and says whether a move came before epoch 5.

### Hypotheses

- **H1.** On Clarke since 26 Nov, every implementation slot equals the book except where a logged `Upgraded` explains it: zero P1 "drift" on Clarke.
- **H2.** The reserve still holds the placeholder: W1 pending on Clarke.

Either failing is reported with its transactions. If nothing changed since creation, the timeline holds only setup events and the page says that plainly.

### Tests and negative controls

Offline, as the other pages: synthetic `eth_getLogs` entries encoded with viem from the stored fragments, and a mocked state, for 12 hand-worked cases:

1. a proxy's creation set (`Upgraded`, `AdminChanged(0, admin)`, `Initialized(1)`, `OwnershipTransferred`) before sealing: not flagged, P1 and P2 "unchanged";
2. an upgrade after sealing, slot at the head = the new implementation: F1, P1 "changed by a logged upgrade";
3. an upgrade and back: P1 "matches book, upgraded since creation";
4. a facet swap after sealing: F3 with the function name and the old facet;
5. `FacetSet` and `FacetBatchApplied` during setup: not flagged;
6. a two-step ownership move on a proxy: F4, Started paired with Transferred;
7. a ProxyAdmin moved from the deployer to `Governance`: F4, W2 green;
8. a role grant (named from the hash) and a revoke: F4;
9. an address-book update after sealing: F2, key named from its hash;
10. an address-book update before sealing: not flagged;
11. a pause and an unpause on GovernancePause, `paused()` true at the head: F5, P5 red;
12. the reserve upgraded from the placeholder: F1, W1 green, H2 fails in that scenario; and a Bradbury admin change on an admin found from the slot.

Negative controls: an `Upgraded` log from an address not in the book is listed as "unknown address" and never joined to a book key; a `FacetSet` topic from `AddressManager`, an `AddressUpdated` topic from an unrelated contract and an `Upgraded` with a missing topic are not decoded; a slot equal to the book with no event reads "unchanged", not "drift"; a slot that differs with no event reads "drift" (positive control). Three decoders are compared field by field: the page's, viem's, and a standard-library Python decoder with its own Keccak.

The chain-4221 path is checked in a browser (5 minutes): the build machine cannot reach the chain RPC. `glv-protocol-watch` is tested against a fake JSON-RPC server, then run once on a standby (read-only, 5 minutes). Studionet budget: 0 transactions.

### Limits stated in advance

- Staking routes calls through a selector-to-facet router: a facet swap changes behaviour without any `Upgraded`, so the page reads `FacetSet` from Staking. Any other contract with a custom router would be missed.
- An implementation can change behaviour through its own storage or a write to the slot without an event; the state reads catch a slot change, not a behaviour change behind an unchanged slot.
- Nothing may have changed since 26 Nov. The value is the watcher for the day something does.

## Views

| View | What it shows |
|---|---|
| Headline numbers | Changes after sealing by kind, implementation slots read and drifting, ProxyAdmin owners read and not the deployer, the address book (P4), the pause state (P5), ERC-1967 events from unknown addresses |
| The reading | One plain paragraph, and H1 and H2 judged with their transactions (H1 is shown for Bradbury too, marked as not pre-registered there) |
| Watched items | W1 and W2 on Clarke, with the slot, the epoch at the head and the transactions that moved them |
| Timeline | Every decoded event, newest first: time, block and EVM transaction, contract (book name), event, old → new (book names for addresses, function names for a facet selector, role and key names from their hashes), setup or after sealing, flag. Filters: all, after sealing, flagged. CSV export |
| Current state against the book | One row per proxy address: P1 and P2 with the slot, the explaining transaction or the conflicting book entries, the ProxyAdmin's owner, and the number of watched events at that address. Rows that differ from the book come first |
| Address book, pause and beacons | P4, P5 and P6 with the README or book value and its line |
| ProxyAdmin owners | Every ProxyAdmin (book key, or "found in an admin slot" on Bradbury) and its `owner()` |
| Sources | The log filter and example state reads as `curl` commands, unknown addresses, skipped logs and errors |

## Reads

`eth_blockNumber`, one `eth_getLogs` filter over every watched address of both deployments (143 contracts, 15 topics) from block 694,000 to the head with the shared range scanner (cached; later refreshes read only new blocks), then, for the deployment on screen, `eth_getStorageAt` on the implementation and admin slot of each proxy and `eth_call` for `epoch()`, `isSealed()`, `manifestCommitment()`, `protocolPause()`, `paused()`, the beacons' `implementation()` and `owner()` of every ProxyAdmin, the AddressManager and GovernancePause (about 160 requests on Clarke). On Bradbury the admins found in the slots get `owner()` and a second log pass for `OwnershipTransferred`. Requests go through the shared client in `src/consensus/core.mjs`: one at a time, 250 ms apart, with backoff on rate limits. A first visit takes about a minute.

## Verification

`npm test` runs `test/protocol-changes.test.mjs`: 34 tests, no network.

- **Provenance.** The commit is `f1f0c92`. The counts in the pre-registration hold (49 and 40 proxy addresses, 49 ProxyAdmins from 50 keys, 2 beacons each, GovernancePause, 15 events). Every topic0, the three ERC-1967 slots and the view selectors re-derive with viem; every role name, key hash and staking selector re-derives from its text. `python3 -I scripts/protocol_crosscheck.py --networks <checkout>` compared both books, every proxy pairing, every admin key and every declaration of a watched event in both `abi/` trees with `abi.mjs`; no problems.
- **A finding from the derivation.** keccak256(`QUARANTINE_MANAGER_ROLE`) is `0x155e7f76…ec386f`, the role clarke-validator-kit `research/upgrade-keys` found the deployer still holding on all 17 staking contracts and could not name (`README.md:61-63`). The name comes from the `QUARANTINE_MANAGER_ROLE()` getter in the f1f0c92 artifacts; what it permits is still not read from code.
- **Chain fixtures.** [`test/fixtures/protocol-chain.json`](../test/fixtures/protocol-chain.json) holds 73 logs in the exact `eth_getLogs` shape, encoded with viem from the stored fragments by [`test/fixtures/make-protocol-chain.mjs`](../test/fixtures/make-protocol-chain.mjs) (a test regenerates it and checks the bytes), 9 negative-control logs, and three head states (clean, the scenario, the scenario with a planted drift).
- **Each case.** Every one of the 12 cases has its own test. The scenario produces exactly the planted flags (five F1, one F2, one F3, five F4, three F5); the setup alone produces none, with H1 and H2 holding and W1 and W2 pending; with no `ProtocolSealed` in the scan nothing is flagged.
- **Negative controls.** The unknown-address `Upgraded` is listed and joined to nothing; a `FacetSet` from AddressManager, an `AddressUpdated` from an unrelated contract, a `RoleGranted` from FeeManager (which does not declare it), a missing topic, an address word with high bits, extra data and a `bytes4` with a non-zero tail are not decoded, each with its reason; a slot equal to the book with no event reads "unchanged" on every proxy; a planted slot with no event reads "drift" and H1 fails.
- **Three decoders, field by field.** Every log is decoded by the page's decoder, by viem's `decodeEventLog` (strict) and by [`scripts/protocol_crosscheck.py`](../scripts/protocol_crosscheck.py) (standard library only, its own Keccak, every topic0, slot and hash recomputed). All three agree on every field; the Python script also judges P1, the setup boundary, F1-F5 and the role and key names on its own, and they match `core.mjs`.
- **Browser.** The built page was loaded in headless Chrome against a mocked RPC that answers `eth_getLogs` by its filter from the fixture and the state reads from the fixture states: Clarke and Bradbury at 1280 px dark, Clarke at 390 px light, and the planted-drift state. Each run had zero console errors and no horizontal overflow, and read the same counts, flags and verdicts as the tests.
- **Not verified live:** the chain-4221 path. The build machine could not reach `rpc.testnet-chain.genlayer.com`, so H1 and H2 have to be judged in a browser (below).

## Live check (5 minutes, in a browser)

1. Open `protocol-changes.html?net=clarke` and wait for the green "Live" pill (about a minute on a first visit). The line under it should say "State of Clarke read".
2. Read the reading panel: note H1 and H2 (holds or fails) and the number of changes after sealing. If either hypothesis fails, click its transaction and keep the link.
3. Check "Implementation slots" reads 49/49 and "ProxyAdmin owners" 49/49. If a row in "Current state against the book" is red, note its name and slot.
4. Check "Address book" reads "sealed" and "Pause" reads "not paused".
5. In the timeline, choose "After sealing". An empty list is a reading (nothing changed). Click "Download as CSV" either way.
6. Open the Sources panel and note anything under "Skipped logs" or "Errors".
7. Switch to Bradbury and repeat steps 2 to 6 (40 proxies; its admins are listed as "found in an admin slot").

## Limits

- Staking routes calls through a selector-to-facet router: a facet swap changes behaviour without an `Upgraded`, so the page reads `FacetSet` from Staking. Any other contract with a custom router would be missed.
- The state reads catch a slot change, not a behaviour change behind an unchanged slot, and not an upgrade path outside the ProxyAdmin route.
- The beacons' pairing with the book's `…Blueprint` entries is a reading from names (P6, amber, never red).
- If nothing changed since 26 Nov the timeline holds only setup events. The page and the watcher are for the day something does change.
