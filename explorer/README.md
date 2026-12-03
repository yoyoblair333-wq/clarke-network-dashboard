# Clarke Explorer

**An open-source block explorer for the GenLayer Clarke testnet (chain 4221) that understands GenLayer consensus.**

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/explorer.html
**Source:** [`src/explorer.js`](../src/explorer.js) · [`src/explorer.html`](../src/explorer.html) · built with [`build.sh`](../build.sh) · MIT licence

It is a single static page with no backend, no database and no indexer. Every number is read live from the public Clarke JSON-RPC (`https://rpc.testnet-chain.genlayer.com`), so the data can't go stale and anyone can host a copy. GenLayer data is decoded with the official [`genlayer-js`](https://www.npmjs.com/package/genlayer-js) SDK (v2.2.0).

| Home: live stats | Charts and consensus activity | GenLayer transaction | Validators |
|---|---|---|---|
| ![home](screenshots/home.jpg) | ![charts](screenshots/charts.jpg) | ![genlayer tx](screenshots/genlayer-tx.jpg) | ![validators](screenshots/validators.jpg) |

---

## What it covers

The explorer brief asks for four things. Here is where each one lives.

| Requirement | Where | What you get |
|---|---|---|
| **Transaction history** | Home, Block, Address and Transaction pages | Latest transactions (auto-refresh 15 s); every transaction in a block; per-address history scanned live from recent blocks, 50 at a time ("Scan 50 more"); full transaction detail with status, confirmations, gas, fee, decoded input and decoded events |
| **Block details** | `#/block/N` | Time, confirmations, hash, parent, gas used vs limit, base fee, size, state root, prev/next navigation, and every transaction with its decoded action |
| **Validator information** | `#/validators`, `#/address/<validator>` | Every joined validator from the staking contract: on-chain moniker, status (selectable / joined / quarantined / banned), self stake, delegated stake, total, network share, sortable columns, filter, status filter, **CSV export**. Each validator page adds rank, activation threshold (met or GEN short), pending deposits and withdrawals, delegators, primed epoch, owner, operator, website, about, GitHub |
| **Real-time network statistics** | Home, `#/network` | Latest block, average block time, throughput (tx/s), active accounts, GenLayer transactions in flight, epoch, validator counts, total staked, gas price; bar charts of block time, transactions per block, gas per block and consensus votes per block; a 100-block window with block-time median, p95 and max; busiest contracts |

### What makes it GenLayer-native (not a generic EVM explorer)

1. **Consensus decoding.** Every call to the consensus and staking contracts is decoded with the genlayer-js ABIs and named by its step in GenLayer's Optimistic Democracy flow: *Submit → Activate → Leader proposal → Commit vote → Reveal vote → Finalize*, plus epoch advance, validator prime, join, deposit and delegate. Hover a label for a one-line explanation.
2. **GenLayer transaction pages** (`#/gltx/<id>`). Consensus calls carry the id of the intelligent-contract transaction they act on, and the explorer links straight to it. That page is decoded with genlayer-js `getTransaction`. It shows:
   - a lifecycle stepper (pending → proposing → committing → revealing → accepted → finalized)
   - the result (e.g. `MAJORITY_AGREE`) and execution result
   - the activator, the leader, rounds and rotations left
   - a **per-validator vote table** for the last round
   - the decoded calldata, including the **Python source of a deployed intelligent contract**
   - a button that finds every on-chain commit and reveal vote for that transaction in the last 200 blocks, so you can watch consensus happen step by step.
3. **Readable enums.** Vote types, results and statuses are shown as words (`1 · agree (finished with return)`), and addresses inside decoded arguments and events become links.
4. **System contract registry** (`#/contracts`). Every protocol contract is read live from the deployment's AddressManager (about 90 per deployment: Staking, ConsensusMain, RoundsStorage, Appeals, FeeManager, TransactionManager and others), with a filter. These names label addresses everywhere in the explorer.
5. **Validator monikers everywhere.** Validator wallets show their on-chain names instead of hex.

### Finding: chain 4221 hosts more than one GenLayer deployment

While building this I found that **chain 4221 is not only Clarke**. The same chain and the same RPC currently carry **three separate GenLayer consensus deployments**, each with its own staking contract, consensus contracts and validator set:

| Deployment | Staking | ConsensusMain | AddressManager | State on 2026-12-02 |
|---|---|---|---|---|
| **Clarke** (genlayer-js `testnetClarke`) | `0x711d…fce2` | `0xa442…02ee` | `0xa79d…1d0e` | epoch 0 (genesis), 48 validators joined, none selectable yet, no consensus traffic yet |
| **Bradbury** (genlayer-js `testnetBradbury`) | `0xcE16…e346` | `0x0f4F…0926` | `0x0192…1d79` | epoch 9, 49 validators, 47 selectable; carries the live commit/reveal/finalize traffic |
| **Deployment 3** (not in genlayer-js) | `0xd8FB…7113` | `0x2e27…a019` | `0x3f71…38e0` | epoch 27, 70 validators, 54 selectable, 55 quarantined; drives the `epochAdvance` / `validatorPrime` calls |

A Clarke-only reader would count Bradbury's votes as Clarke activity, so the explorer is **deployment-aware**:
- every address, vote and GenLayer transaction gets a coloured deployment tag;
- the home page has a per-deployment table (epoch, validators, selectable, quarantined, transactions);
- Validators and System contracts have a tab for each deployment;
- GenLayer transaction lookups try the hinted deployment first, then the others.

Deployment 3 was found on chain: its staking contract is the target of `epochAdvance`, and its AddressManager resolves its ConsensusMain and ConsensusData. It is labelled neutrally because genlayer-js doesn't name it.

## Pages and routes

| Route | Page |
|---|---|
| `#/` | Home: KPIs, deployments, charts, consensus activity, active GenLayer txs, latest blocks and transactions (live, 15 s; pause button) |
| `#/network` | 100-block statistics |
| `#/validators` · `#/validators/bradbury` · `#/validators/d3` | Validator tables per deployment |
| `#/contracts` · `#/contracts/<deployment>` | AddressManager registries |
| `#/block/<number>` | Block |
| `#/tx/<hash>` | EVM transaction (decoded input and events, deployment, linked GenLayer tx) |
| `#/gltx/<id>[/<deployment>]` | GenLayer transaction (consensus view) |
| `#/address/<address>` | Account, contract, system contract or validator |
| `#/about` | What the explorer does and its limits |

**Search** accepts a block number, a transaction hash, a GenLayer transaction id (falls through automatically when no EVM transaction has that hash), an address, or a validator name (exact or partial, across all deployments).

## How it works

- **Stack:** plain JavaScript, [viem](https://viem.sh) and genlayer-js, bundled with esbuild into one file (`docs/explorer.js`). The SVG charts are hand-written (no chart library).
- **Rate limits:** the public RPC (Conduit) answers bursts with error `-32017` / HTTP 429. All RPC traffic from both viem and genlayer-js goes through a single queue (3 concurrent requests on the public RPC), with retry and exponential backoff. Pages get slower under load instead of breaking.
- **Caching:** blocks are cached in memory. Validator tables are cached in `localStorage` (stale-while-revalidate), so repeat visits paint instantly and then refresh from the chain. Monikers from the cache label addresses straight away.
- **Your own node:** add `?rpc=https://your-node` to use another RPC; concurrency rises to 8.
- **Safety:** it is read-only. There is no wallet connection, no keys and no tracking; the only network calls are JSON-RPC reads. All on-chain strings (monikers, descriptions, websites) are HTML-escaped, and links only open for `http(s)` URLs.

## Limits, stated plainly

- **No indexer, so address history is a live scan** of recent blocks (50 per click). For an address's full lifetime history, the address page links to the official explorer at `scan.testnet-chain.genlayer.com`.
- **The first load of a validator table takes a while** on the public RPC: about 100 calls for 48 validators, throttled. Later visits are instant from cache.
- **Clarke is at epoch 0 (genesis).** So its validators show as "joined", not "selectable", and Clarke has no consensus transactions yet. The explorer reports this directly rather than borrowing another deployment's numbers.
- **Clarke's live consensus reads depend on genlayer-js 2.2.0** matching the deployed contracts. Clarke and Bradbury both resolve through it today.

## Build and run locally

```bash
npm install
./build.sh                       # bundles src/explorer.js → docs/explorer.js, cache-busts docs/explorer.html
npx serve docs                   # or any static server; open /explorer.html
```

GitHub Pages serves `docs/` from `main`.

## Verify it yourself (2 minutes)

1. Open the live link. The latest block should be seconds to minutes old, and the "GenLayer deployments" table should show three rows.
2. Click a **Reveal vote** in Latest transactions. The transaction page names the deployment, links the GenLayer transaction, and decodes `_voteType` and the `VoteRevealed` event.
3. Click **open consensus view**. You should see the stepper, the result, the leader and a vote per validator; for a deploy, the contract's Python source. Press **Scan the last 200 blocks** to see its commit and reveal trail.
4. Open **Validators**, then switch between the Clarke, Bradbury and Deployment 3 tabs. Sort, filter and download the CSV.
5. Search `ForeignRiches` to jump to a Clarke validator page with its rank and activation threshold.

---

Built by **Blair White / ForeignRiches Capital**, who runs the Clarke validators "ForeignRiches Capital | I" and "| II". Part of the [clarke-network-dashboard](../README.md) repository; the network dashboard and the staking page are separate tools in the same repo.
