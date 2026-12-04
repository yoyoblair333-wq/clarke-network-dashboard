# GenLayer Network Weather

**Live:** https://yoyoblair333-wq.github.io/clarke-network-dashboard/weather.html
**Source:** [`src/weather/core.mjs`](../src/weather/core.mjs) (metrics, rating, wording), [`src/weather/views.mjs`](../src/weather/views.mjs), [`src/weather.js`](../src/weather.js) + [`src/weather.html`](../src/weather.html) (page), [`scripts/weather-report.mjs`](../scripts/weather-report.mjs) (daily job), [`.github/workflows/weather-report.yml`](../.github/workflows/weather-report.yml), [`test/weather.test.mjs`](../test/weather.test.mjs) · MIT

A daily plain-English briefing on Bradbury and Clarke (chain 4221), written like a weather report: a sunny / partly cloudy / cloudy / stormy rating, a few short sentences per deployment, what changed since yesterday, a 7-day norm, a "Listen" button that uses the browser's own speech synthesis, and an archive with trend lines.

How it differs from the other pages: [consensus health](../src/consensus.html) shows Bradbury over a rolling window, the [chooser](../src/chooser.html) and [validator profiles](../src/validator.html) show per-validator records, and [status](../src/status.html) shows endpoint uptime. This page tells one day's story for both deployments, compares it with the day before and the week before, and keeps a dated archive. It names no validator.

## How it is made

1. At 00:17 UTC the workflow runs `node scripts/weather-report.mjs`. It reads the chain head, finds the first block of the week by bisection on block headers, and scans from 6 hours before the first day to the end of the report day with bounded `eth_getLogs` ranges, one request at a time, 250 ms apart, with a normal User-Agent.
2. Two filters: both deployments' ConsensusMain and Staking contracts (the 19 consensus topics and `ValidatorBannedIdleness` / `EpochAdvance` from the consensus page), and `SlashedFromIdleness` from any contract (as the chooser reads it). Decoding is the consensus page's `decodeLog`, the validator page's `decodeMainLog` for Clarke, and the chooser's `decodeStrikeLog`. A strike from Bradbury's documented slashing contract is Bradbury's; any other strike goes to the deployment whose validators include the struck address, or is counted as unattributed.
3. For the report day and each of the seven days before it, the consensus page's `aggregate()` gives finalized, submitted, appeals and their outcomes, vote and leader timeouts, strikes, bans and finality times. The report adds idle seats and epoch facts (below).
4. It reads `epoch()`, `selectableValidators()`, `getAllBannedValidators()` and `getValidatorQuarantineList()` on both staking contracts.
5. It writes `docs/weather/YYYY-MM-DD.json`, `index.json` (one row per day for the archive) and `latest.json`, and commits them. Days of the scanned week with no file yet are written too, marked `backfilled`. A file with a reading is never replaced by a backfill or by a failed run; if the chain cannot be read and no file exists, the day gets an honest "no reading" report.

The page reads `latest.json` and `index.json` from Pages and from raw.githubusercontent.com (the newer wins). If nothing is published, or the newest report is more than 48 hours old, it computes a live reading of the last 24 hours in the browser with the same code. "Compute a live reading now" does that on request.

## Definitions

| Word | Meaning |
|---|---|
| Finalized | `TransactionFinalized` events in the day |
| Median finality | Block time of `TransactionFinalized` minus that of `NewTransaction`, median over the day's finalized transactions |
| Validators voting | Distinct validators with at least one `VoteRevealed` in the day |
| Idle seat | A committee seat (from `TransactionReceiptProposed` or `AppealStarted`, after `ValidatorReplaced`) in a round that closed in the day, whose holder revealed a timeout vote or no vote before the closing vote |
| Last full epoch | The epoch before the one current at the end of the day; strikes counted by the epoch current at their block, bans by their `bannedAt` field |
| 7-day norm | Median of the seven earlier days, fully scanned days only. Ratings use it once three earlier days exist; before that, fixed limits apply |

## Ratings

Thresholds are constants in `src/weather/core.mjs` (`assess`). Stormy: any large change (finality over 2.5× its norm and 15 min slower; vote timeouts, idle seats or leader timeouts over 4× the norm and over 15% / 18% / 15%; fewer than a fifth of the usual finalized transactions; nothing finalized; fewer than half the usual voting validators; 5+ bans; 20+ strikes and over 4× the norm). Cloudy: two or more moderate changes (finality 1.5×; a rate doubling plus 2–3 points; fewer than half the usual finalized; a ban; strikes doubling; turnout below 80%; 5+ undetermined). Partly cloudy: one. Sunny: none. Rates need at least 100 votes or seats, 50 activations, or 10 timed transactions behind them.

## Wording

Fixed templates, no AI and no API keys. A hash of the date, deployment and sentence slot picks one of a few phrasings, so the same day always reads the same and neighbouring days read differently. A topic with a signal is told once, in the signal's words. Speech uses the same sentences, with symbols spoken as words, one sentence at a time with short pauses, highlighted as it is read.

## Verify it yourself

1. `npm test` runs `test/weather.test.mjs` (no network): a synthetic chain (logs encoded with viem from the genlayer-js ABI) with hand-worked numbers for a calm week, a stormy day, a fresh archive, logs without timestamps, a deployment with no reading, and the daily script end to end (backfill, RPC down, dry run).
2. On the live page, `__weather` in the console holds the loaded report; every number on the page is in `__weather.report`.
3. Compare a day's numbers with the consensus page's 24 h window for Bradbury: finalized, appeals, timeouts and strikes use the same aggregation.

## Limits

- Not yet checked against the live chain: the build machine cannot reach the RPC. The first workflow run is the first live check.
- Backfilled days have a shorter baseline (the oldest has none), and the text says so.
- If logs do not carry `blockTimestamp`, finality needs one header read per block, up to 1,500 per run; the text notes when timing covers fewer than 80% of finalized transactions.
- A timeout or idle seat can come from a node, its model provider or its network. Nothing here judges an operator. No GEN prices are used.
