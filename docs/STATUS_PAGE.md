# GenLayer Public Infrastructure Status

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/status.html
**Source:** [`scripts/status-probe.mjs`](../scripts/status-probe.mjs) (probe), [`src/status/core.mjs`](../src/status/core.mjs) (classification, storage, uptime, incidents), [`src/status.js`](../src/status.js) + [`src/status.html`](../src/status.html) (page), [`.github/workflows/status-probe.yml`](../.github/workflows/status-probe.yml) (schedule), [`test/status.test.mjs`](../test/status.test.mjs) · MIT

A status page for GenLayer's public endpoints, in the style of a cloud provider's status page: current state of each endpoint, uptime over 24 hours, 7 days and 30 days, response-time sparklines, a 30-day strip, an incident list and a data-freshness bar. Unlike the other pages in this repository, nothing here is measured from your browser. A GitHub Actions workflow probes the endpoints every 15 minutes and commits the result to the repository, so the history is public, versioned and reproducible.

This is a community page. It is not run by GenLayer.

## What is probed

Every URL is taken from an official source, and a unit test checks the RPC and explorer URLs against the `genlayer-js` 2.2.0 chain configs.

| Endpoint | URL | Check | Source |
|---|---|---|---|
| GenLayer Chain RPC (Bradbury and Clarke, chain 4221) | `https://rpc.testnet-chain.genlayer.com` | One batched JSON-RPC POST: `eth_chainId` (must be 4221), `eth_blockNumber`, `eth_getBlockByNumber("latest")` for the head block's timestamp | [docs.genlayer.com/developers/networks](https://docs.genlayer.com/developers/networks); `genlayer-js` `testnetClarke` and `testnetBradbury` |
| Chain explorer (Bradbury and Clarke) | `https://scan.testnet-chain.genlayer.com/` | GET | same two sources |
| Testnet faucet | `https://testnet-faucet.genlayer.foundation` | GET | docs.genlayer.com/developers/networks |
| Studionet RPC (chain 61999) | `https://studio.genlayer.com/api` | JSON-RPC POST `eth_chainId` (must be 61999) | docs.genlayer.com/developers/networks; `genlayer-js` `studionet` |
| GenLayer Studio | `https://studio.genlayer.com` | GET | [portal.genlayer.foundation/builders/resources](https://portal.genlayer.foundation/builders/resources) |
| Studionet explorer | `https://explorer-studio.genlayer.com` | GET | docs.genlayer.com/developers/networks |
| Documentation | `https://docs.genlayer.com/developers` | GET | portal.genlayer.foundation/builders/resources |
| GenLayer Portal | `https://portal.genlayer.foundation/` | GET | the portal itself |

Bradbury and Clarke are two deployments on the same chain (4221). The docs and the SDK give them the same RPC, explorer and faucet URLs, so each of those is probed once. Studionet has no head-freshness check, because Studio's chain only makes blocks when there are transactions.

## How a probe is classified

Each run sends **one request per endpoint** (redirects followed), all in parallel, with a 10-second timeout and the User-Agent `genlayer-status-probe/1.0 (+https://github.com/yoyoblair333-wq/clarke-network-dashboard; one request per endpoint every 15 min)`. Web pages are timed to the response headers and the body is cancelled, not downloaded.

| State | When |
|---|---|
| **Down** | No answer (DNS, TLS or connection error), a timeout, HTTP status 400 or above, a body that is not JSON (RPCs), a JSON-RPC error, a batch request not answered as a batch, or the wrong chain id |
| **Degraded** | Answered correctly but slower than 3,000 ms, or (chain RPC) the head block is older than 15 minutes (no new block for 15 minutes), or the head block has no timestamp |
| **Up** | Everything else |

## How the numbers are computed

- **Uptime %** = (up + degraded probes) ÷ all recorded probes of that endpoint in the window. Degraded counts as available; it is shown separately in the strip, the incidents and the tooltips. The window ends at the newest recorded probe, so a paused workflow does not make the uptime decay.
- **Collecting since.** Until the history covers a window, its uptime cell says "since <first run> · N probes" instead of pretending to cover the whole window. Before the first run the page says "waiting for the first workflow run". No history is seeded.
- **Coverage.** If fewer than 90% of the scheduled probes were recorded in a window (GitHub delays or skips scheduled runs under load), the cell says so.
- **Incidents** are two or more consecutive probes of one endpoint that were not up. The incident starts at the first of them and ends at the next up probe; with no up probe yet it is "ongoing". It is an **outage** if any of those probes was down, otherwise **degraded**. A single bad probe between two good ones is a blip and is not listed. Durations therefore have 15-minute resolution.
- **30-day strip:** one bar per UTC day, coloured by the worst probe that day (a single blip makes the day red; the tooltip gives the counts).
- **Sparkline:** response time of every probe in the last 24 hours, one axis from zero; failed probes are red ticks and break the line.
- **Freshness bar:** "Recording" if the newest probe is at most 30 minutes old, "Late" up to 60 minutes, "Stale" after that.

## Data files

All in `docs/status/`, written only by the workflow:

- `history-YYYY-MM.json`: `{"v":1,"month":"2026-12","runs":[...]}` with **one run per line**, so each probe commit is a one-line diff. A run is `{"t":<unix s>,"p":{"<id>":[state,http,ms,head?,age?]},"n":{"<id>":"note"}}`, with state 0 down, 1 up, 2 degraded. Notes are stored only for probes that were not up. A healthy run is about 280 bytes, so a month is about 0.8 MB.
- `latest.json`: the newest run with full detail, the first-run time, the run count, the thresholds, the endpoint list with sources, and the months on disk.
- **Rotation:** the probe keeps the current calendar month and the two before it (enough for the 30-day window) and deletes older month files. Older data stays in git history.

The page reads `latest.json` from both GitHub Pages and `raw.githubusercontent.com` and uses whichever is newer (Pages can lag a commit by a minute or two). `?data=<base URL>` points it at another copy.

## Verify it yourself

1. Open the live page. The freshness bar shows the newest probe and "Collecting since".
2. Open `docs/status/latest.json` and the month file in the repository: every number on the page comes from them. The commit log (`status: probe …` commits) shows one commit per run.
3. Repeat a probe by hand:
   ```bash
   curl -s -A 'manual-check' -H 'content-type: application/json' https://rpc.testnet-chain.genlayer.com \
     -d '[{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]},{"jsonrpc":"2.0","id":2,"method":"eth_blockNumber","params":[]},{"jsonrpc":"2.0","id":3,"method":"eth_getBlockByNumber","params":["latest",false]}]'
   curl -s -o /dev/null -w '%{http_code} %{time_starttransfer}\n' https://testnet-faucet.genlayer.foundation
   ```
4. Run the probe locally without writing anything: `node scripts/status-probe.mjs --dry-run`.
5. In the browser console, `__status` holds what the page loaded (`state`, `base`, `latest`, `runs`, `incidents`, `errors`).
6. Run the tests: `npm test`. The status tests use a mocked `fetch` (no network): they check the endpoint URLs against `genlayer-js`, that a run makes exactly one request per endpoint, every classification rule, storage round-trips, rotation, uptime, incident derivation on a fixture, and that the probe script writes and rotates files.

## Limits

- **One vantage point.** Every probe comes from a GitHub-hosted runner (usually in a US Azure region). A problem between GitHub and an endpoint looks like an outage here even if users elsewhere are fine, and a regional outage elsewhere is not seen.
- **15-minute resolution**, and GitHub may delay or skip scheduled runs when it is busy. An outage shorter than the gap between two probes is not seen, and incident start and end times are accurate to the probe interval.
- **Availability, not correctness.** A web page that answers 200 with an error message counts as up. The RPC check confirms the chain id and a fresh head, not that every method works.
- **Head freshness uses block timestamps.** Blocks on chain 4221 are not evenly spaced, so the 15-minute threshold is a judgement; a quiet but healthy chain could be marked degraded.
- **Scheduled workflows** in public repositories can be disabled by GitHub after long inactivity, and only run on the default branch. The freshness bar turns "Stale" if that happens.
- One commit every 15 minutes means about 96 small commits a day on `main`.
