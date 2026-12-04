// Model Diversity Meter: pure parsing and arithmetic. No DOM access in this file, so it runs unchanged in the browser
// bundle and in the node tests (test/diversity.test.mjs, offline, on captured studionet receipts).
//
// What it measures, and from what:
//   * Studionet (chain 61999, https://studio.genlayer.com/api) is the one GenLayer network whose receipts say which
//     model each seat ran. eth_getTransactionByHash returns every consensus round; each seat's record carries its
//     node_config (the configured model label and gateway) and execution_stats.llm.tokens, the token bill, keyed
//     "node-<address>/<label>". The bill is what this page counts. Field meanings and the seat rule (one leader-mode
//     record plus the validator_results of each round) follow clarke-validator-kit research/ai-monoculture
//     (monoculture/observed.py, scripts/fetch_receipts.py), so the live numbers and the study's numbers are the same
//     measurement on different receipts.
//   * sim_getAllValidators gives each validator's configured chain (router policy weights or OpenRouter model list),
//     read the way ai-monoculture's monoculture/chains.py reads it (_policy_order, family_of, MAKERS).
//   * Bradbury and Clarke (chain 4221) record votes, stake and strikes on chain, but no model, gateway or token bill.
//     Nothing on this page is computed for them; the page says so.
//
// Reused from the other pages: STUDIO_RPC, fetchStudio, createRpc (paced client) and short() from src/autopsy/core.mjs.
// What this file adds: seat extraction with token bills, family/maker/gateway shares, the effective number
// (1 / Herfindahl), rounds decided by one family, fallback evidence, the ai-monoculture risk curves (cited, bundled
// with their file hash), the model-sunset calendar join, hourly trend buckets and the reading history.
import { STUDIO_RPC, createRpc, fetchStudio, short } from '../autopsy/core.mjs';

export { STUDIO_RPC, createRpc, fetchStudio, short };
export const VERSION = '1.0.0';
export const STUDIO_CHAIN_ID = 61999;
export const KIT_REPO = 'yoyoblair333-wq/clarke-validator-kit';
export const KIT_TREE = `https://github.com/${KIT_REPO}/tree/main/research/`;
export const KIT_BLOB = `https://github.com/${KIT_REPO}/blob/main/research/`;
export const KIT_RAW = `https://raw.githubusercontent.com/${KIT_REPO}/main/research/`;
export const EXPLORER_TX = 'https://explorer-studio.genlayer.com/tx/';
export const EXPLORER_LIST = 'https://explorer-studio.genlayer.com/api/transactions';

/** Every file this page cites, with the SHA-256 it had when the bundled copies below were taken (kit main, 2026-12-04). */
export const FILES = {
  sweep: { path: 'ai-monoculture/data/share_sweep.csv', sha256: '7bbd66699032571cd6c55a3b16de7bed464f7aaf2f6db319211f1b006d371bb1' },
  summary: { path: 'ai-monoculture/data/summary.json', sha256: '3cc3bc66100ea38d763339d327ba157aa566243a604af4b742d79ae83a2f5443' },
  seats: { path: 'ai-monoculture/data/seats.jsonl', sha256: '075dc6ec2399f41d425e36450c52b4ef684cbcbc120ed5bee409a59f3b70bdc2' },
  calendar: { path: 'model-sunset/out/calendar.csv', sha256: '2b4f8c739748e6c05be37f425d9e175cc6d8f0b8f7b822727ae1046049d75fe9' },
  monocultureReadme: { path: 'ai-monoculture/README.md' },
  pomReadme: { path: 'proof-of-model/README.md' },
  sunsetReadme: { path: 'model-sunset/README.md' },
};
export const fileUrl = (k, kind = 'blob') => (kind === 'raw' ? KIT_RAW : KIT_BLOB) + FILES[k].path;

// ------------------------------------------------------------------------------------------------
// Names
// ------------------------------------------------------------------------------------------------
/** Family -> [maker, open weight]. Copied from ai-monoculture monoculture/chains.py MAKERS: inferred from the model name. */
export const MAKERS = {
  'gpt-6.1-sol': ['OpenAI', false], 'gpt-oss-120b': ['OpenAI', true], 'gemini-3.5-flash-lite': ['Google', false],
  'gemma-4-31b-it': ['Google', true], 'gemma-4-26b-a4b-it': ['Google', true], 'claude-sonnet-5.5': ['Anthropic', false],
  'deepseek-v4.1-flash-1017': ['DeepSeek', true], 'grok-4.3': ['xAI', false], 'mistral-large-2512': ['Mistral', true],
  'kimi-k2.7-code': ['Moonshot', true], 'qwen3.8-27b': ['Alibaba', true], 'glm-5.3': ['Zhipu', true], 'minimax-m3': ['MiniMax', true],
  'minimax-m3.1-flash': ['MiniMax', true], 'llama-3.3-70b-instruct': ['Meta', true], 'gemini-2.5-flash': ['Google', false],
  'claude-haiku-4-5': ['Anthropic', false], 'grok-3': ['xAI', false], 'deepseek-v3.2': ['DeepSeek', true], 'qwen3-235b': ['Alibaba', true],
  'kimi-k2': ['Moonshot', true], 'glm-5': ['Zhipu', true],
};
export const makerOf = (family) => (MAKERS[family] ? MAKERS[family][0] : 'unknown');

/** 'openai/gpt-6.1-sol' -> 'gpt-6.1-sol'; 'policy:prd-glm-5.3' -> 'glm-5.3' (ai-monoculture family_of). */
export function familyOf(label) {
  if (!label) return null;
  let s = String(label);
  s = s.includes('/') ? s.slice(s.indexOf('/') + 1) : s;
  for (const p of ['policy:prd-', 'policy:dev-']) if (s.startsWith(p)) s = s.slice(p.length);
  return s;
}
/** Key used to match a family against the model-sunset calendar ('claude-sonnet-5.5' and 'claude-sonnet-5-5' match). */
export const sunsetKey = (s) => String(s || '').toLowerCase().replace(/\./g, '-');

/** The gateway a seat calls: from the provider name, else from the label shape (ai-monoculture observed.py). */
export function gatewayOf(provider, label) {
  if (provider === 'openrouter' || provider === 'llm-router') return provider;
  if (provider) return provider;
  if (!label) return null;
  return String(label).startsWith('policy:') ? 'llm-router' : 'openrouter';
}

// ------------------------------------------------------------------------------------------------
// Configured chains (sim_getAllValidators)
// ------------------------------------------------------------------------------------------------
/** Families of a router policy, highest gate weight first (ai-monoculture chains._policy_order). */
export function policyOrder(policyIr) {
  const w = new Map();
  const walk = (o) => {
    if (!Array.isArray(o)) return;
    if (o.length === 3 && o[0] === 'scale' && Array.isArray(o[2]) && o[2][0] === 'gate' && Array.isArray(o[2][1]) && o[2][1][0] === 'family_eq') w.set(o[2][1][1], Number(o[1]));
    for (const x of o) walk(x);
  };
  walk(policyIr);
  return [...w.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f);
}

/** sim_getAllValidators result -> [{ address, label, family, gateway, chain: [families], stake }]. */
export function parseValidators(list) {
  return (Array.isArray(list) ? list : []).map((v) => {
    const url = v?.plugin_config?.api_url || '';
    const gateway = /openrouter\.ai/.test(url) ? 'openrouter' : /router\.ygr\.ai/.test(url) ? 'llm-router' : v?.provider || url || null;
    const cfg = v?.config || {};
    let chain = cfg.policy_ir ? policyOrder(cfg.policy_ir) : (cfg.models || []).map(familyOf);
    if (!chain.length) chain = [familyOf(v?.model)];
    return { address: String(v?.address || '').toLowerCase(), label: v?.model || null, family: chain[0], gateway, chain, stake: Number(v?.stake) || 0, createdAt: v?.created_at || null };
  }).filter((v) => v.address);
}
/** Trim a validator record to what parseValidators reads (no key values are ever present; this keeps fixtures small). */
export const trimValidator = (v) => ({ address: v.address, stake: v.stake, provider: v.provider, model: v.model, config: v.config?.policy_ir ? { policy_ir: v.config.policy_ir } : v.config?.models ? { models: v.config.models } : {}, plugin_config: { api_url: v.plugin_config?.api_url || null }, created_at: v.created_at || null });

// ------------------------------------------------------------------------------------------------
// Receipts -> compact transactions -> seats
// ------------------------------------------------------------------------------------------------
const lc = (a) => (a ? String(a).toLowerCase() : null);
const BILL = /^node-(0x[0-9a-fA-F]{40})\/(.+)$/;

/** execution_stats.llm.tokens -> [{ node, label, input, output }]. */
export function billsOf(tokens) {
  if (!tokens || typeof tokens !== 'object') return [];
  return Object.entries(tokens).map(([k, t]) => {
    const m = BILL.exec(k);
    return { node: m ? m[1].toLowerCase() : null, label: m ? m[2] : k.includes('/') ? k.slice(k.indexOf('/') + 1) : k, input: Number(t?.input) || 0, output: Number(t?.output) || 0 };
  });
}
function seatOf(rec) {
  const nc = rec?.node_config || {};
  const p = nc.primary_model || null;
  return {
    address: lc(nc.address), mode: rec?.mode || null, vote: rec?.vote ?? null,
    label: p ? p.model || null : nc.model || null, provider: p ? p.provider || null : nc.provider || null,
    fallback: lc(p ? p.fallback_validator : nc.fallback_validator),
    bills: billsOf(rec?.execution_stats?.llm?.tokens), err: rec?.genvm_result?.error_code || null,
  };
}
const createdTs = (t) => {
  const c = Number(t?.created_timestamp); if (Number.isFinite(c) && c > 0) return c;
  const p = t?.created_at ? Date.parse(t.created_at) : NaN; return Number.isFinite(p) ? Math.round(p / 1000) : null;
};

/**
 * One raw studionet transaction (eth_getTransactionByHash) -> the compact shape the page keeps and the tests use:
 * { hash, at, status, leaderOnly, rounds: [{ label, seats: [seat] }] }, where a round's seats are its leader-mode
 * record followed by its validator_results (ai-monoculture's seat rule).
 */
export function compactTx(t) {
  const rounds = (t?.consensus_history?.consensus_results || []).map((r) => {
    const leaders = Array.isArray(r.leader_result) ? r.leader_result : r.leader_result ? [r.leader_result] : [];
    const lead = leaders.filter((x) => x?.mode === 'leader').slice(0, 1).map(seatOf);
    return { label: r.consensus_round || null, seats: [...lead, ...(r.validator_results || []).map(seatOf)] };
  });
  return { hash: lc(t?.hash || t?.tx_id), at: createdTs(t), status: t?.status || null, leaderOnly: !!t?.leader_only, rounds, src: 'receipt' };
}

/**
 * One row of ai-monoculture data/seats.jsonl (the saved study sample) -> the same compact shape. That file kept the
 * billed labels (llm_labels_used) but not the billed node, so borrowed-provider bills cannot be told apart there
 * (the study reports none: llm_label_used_is_other = 0).
 */
export function compactSaved(row) {
  const s = (x) => ({ address: lc(x.address), mode: x.mode || null, vote: x.vote ?? null, label: x.label || null, provider: x.provider || null, fallback: lc(x.fallback_validator),
    bills: (x.llm_labels_used || []).map((label) => ({ node: null, label, input: null, output: null })), err: x.genvm_error_code || null });
  const rounds = (row?.rounds || []).map((r) => ({ label: r.consensus_round || null, seats: [...(r.leader || []).filter((x) => x.mode === 'leader').slice(0, 1).map(s), ...(r.validators || []).map(s)] }));
  const p = row?.created_at ? Date.parse(row.created_at) : NaN;
  return { hash: lc(row?.hash), at: Number.isFinite(p) ? Math.round(p / 1000) : null, status: row?.status || null, leaderOnly: !!row?.leader_only, rounds, src: 'saved' };
}

// ------------------------------------------------------------------------------------------------
// Concentration
// ------------------------------------------------------------------------------------------------
/** Shares of a count map, largest first: [{ key, n, share }]. */
export function shares(counts) {
  const total = Object.values(counts).reduce((s, x) => s + x, 0);
  return Object.entries(counts).filter(([, n]) => n > 0).map(([key, n]) => ({ key, n, share: total ? n / total : 0 })).sort((a, b) => b.n - a.n || (a.key < b.key ? -1 : 1));
}
/** Herfindahl index (sum of squared shares) and its inverse, the effective number of equal-sized members. */
export function concentration(counts) {
  const s = shares(counts); const total = s.reduce((a, x) => a + x.n, 0);
  if (!total) return { total: 0, hhi: null, effective: null, top: null, members: 0 };
  const hhi = s.reduce((a, x) => a + x.share * x.share, 0);
  return { total, hhi, effective: 1 / hhi, top: s[0], members: s.length, list: s };
}
const bump = (m, k, n = 1) => { if (k != null) m[k] = (m[k] || 0) + n; };

// ------------------------------------------------------------------------------------------------
// The reading
// ------------------------------------------------------------------------------------------------
/**
 * The inferred router-fallback signal (see proof-of-model): on probe prompts, the LLM router's gpt-6.1-sol policy seats
 * that were really answered by Gemini billed 1,520-2,270 output tokens (Gemini's hidden reasoning) where GPT billed
 * 190-310. On ordinary transactions output length also depends on the task, so this is only a hint and is labelled so.
 */
export const ROUTER_FALLBACK_HINT = { label: 'policy:prd-gpt-6.1-sol', minOutput: 1500 };

/**
 * compact transactions (+ parsed validators) -> every number the page shows, each with the hashes it came from.
 * opts.hourly: bucket seats by the transaction's creation hour for the trend.
 */
export function analyze(txs, { validators = [] } = {}) {
  const reg = new Map(validators.map((v) => [v.address, v]));
  const fam = {}; const maker = {}; const gw = {}; const famHashes = {};
  const out = { txs: 0, rounds: 0, seats: 0, llmSeats: 0, bills: 0, validatorsSeen: 0, leaderOnly: 0, from: null, to: null,
    borrowed: { n: 0, hashes: [] }, otherLabel: { n: 0, hashes: [] }, nodeKnownBills: 0,
    routerHint: { seats: 0, flagged: 0, hashes: [], tokenSeats: 0 },
    decided: { rounds: 0, one: 0, two: 0, threePlus: 0, oneHashes: [] }, hours: [] };
  const seen = new Set(); const hours = new Map();
  for (const t of txs) {
    out.txs++; if (t.leaderOnly) out.leaderOnly++;
    if (t.at != null) { out.from = out.from == null ? t.at : Math.min(out.from, t.at); out.to = out.to == null ? t.at : Math.max(out.to, t.at); }
    const hk = t.at != null ? Math.floor(t.at / 3600) * 3600 : null;
    for (const r of t.rounds) {
      out.rounds++;
      const deciders = new Set(); let deciderCount = 0;
      for (const s of r.seats) {
        out.seats++; if (s.address) seen.add(s.address);
        const v = s.vote || (s.mode === 'leader' ? 'leader' : null);
        if ((v === 'leader' || v === 'agree' || v === 'disagree') && s.label) { deciders.add(familyOf(s.label)); deciderCount++; }
        if (!s.bills.length) continue;
        out.llmSeats++;
        for (const b of s.bills) {
          out.bills++;
          const f = familyOf(b.label);
          bump(fam, f); bump(maker, makerOf(f)); bump(gw, gatewayOf(b.node && b.node !== s.address ? reg.get(b.node)?.gateway : s.provider, b.label));
          (famHashes[f] ||= new Set()).add(t.hash);
          if (hk != null) { const h = hours.get(hk) || { at: hk, fam: {}, n: 0 }; bump(h.fam, f); h.n++; hours.set(hk, h); }
          if (b.node) { out.nodeKnownBills++; if (s.address && b.node !== s.address) { out.borrowed.n++; out.borrowed.hashes.push(t.hash); } }
          if (s.label && b.label !== s.label) { out.otherLabel.n++; out.otherLabel.hashes.push(t.hash); }
          if (b.label === ROUTER_FALLBACK_HINT.label) {
            out.routerHint.seats++;
            if (b.output != null) { out.routerHint.tokenSeats++; if (b.output >= ROUTER_FALLBACK_HINT.minOutput) { out.routerHint.flagged++; out.routerHint.hashes.push(t.hash); } }
          }
        }
      }
      if (!t.leaderOnly && deciderCount >= 2) {
        out.decided.rounds++;
        if (deciders.size === 1) { out.decided.one++; out.decided.oneHashes.push(t.hash); } else if (deciders.size === 2) out.decided.two++; else out.decided.threePlus++;
      }
    }
  }
  out.validatorsSeen = seen.size;
  out.family = concentration(fam); out.maker = concentration(maker); out.gateway = concentration(gw);
  out.familyHashes = Object.fromEntries(Object.entries(famHashes).map(([k, v]) => [k, [...v]]));
  for (const k of ['borrowed', 'otherLabel', 'routerHint']) out[k].hashes = [...new Set(out[k].hashes)];
  out.decided.oneHashes = [...new Set(out.decided.oneHashes)];
  out.hours = [...hours.values()].sort((a, b) => a.at - b.at).map((h) => { const c = concentration(h.fam); return { at: h.at, seats: h.n, effective: c.effective, topFamily: c.top?.key ?? null, topShare: c.top?.share ?? null }; });
  return out;
}

/** The configured side, from sim_getAllValidators: first choices, chains and gateways, weighted by stake. */
export function configured(validators) {
  const first = {}; const anywhere = {}; const gws = {}; const firstMaker = {};
  let stake = 0;
  for (const v of validators) {
    const w = v.stake || 1; stake += w;
    bump(first, v.family, w); bump(firstMaker, makerOf(v.family), w); bump(gws, v.gateway, w);
    for (const f of new Set(v.chain)) bump(anywhere, f, w);
  }
  const fc = concentration(first);
  const anywhereList = Object.entries(anywhere).map(([key, n]) => ({ key, n, share: stake ? n / stake : 0 })).sort((a, b) => b.n - a.n);
  const crossFamilyFallback = validators.filter((v) => new Set(v.chain).size >= 2).length;
  const gatewaysPerValidator = validators.map(() => 1); // each studionet validator names one api_url for its whole chain
  return { validators: validators.length, stake, first: fc, maker: concentration(firstMaker), gateway: concentration(gws), anywhere: anywhereList,
    crossFamilyFallback, crossGatewayFallback: gatewaysPerValidator.filter((n) => n >= 2).length };
}

// ------------------------------------------------------------------------------------------------
// ai-monoculture risk curves (data/share_sweep.csv: Bradbury's 48 stakes, committees of 5 drawn by sqrt(stake),
// a share of validators depending only on X, 20 draws per point). Bundled from the file whose hash is FILES.sweep.
// ------------------------------------------------------------------------------------------------
// share, flipped % when X changes its answers, share of those flips a 7-seat appeal would reverse (%)
export const FLIP_CURVE = [[0, 0, null], [0.05, 0, null], [0.1, 0.33, 100], [0.15, 1.15, 98.9], [0.2, 3.79, 96.7], [0.25, 7.07, 92.7], [0.3, 11.83, 88.1], [0.35, 20.19, 78.7], [0.4, 26.99, 71.5], [0.45, 39.96, 57.5], [0.5, 49.04, 47.5], [0.55, 56.81, 39.8], [0.6, 71.33, 24.6], [0.65, 78.44, 17.8], [0.7, 87.48, 9.3], [0.75, 91.86, 5.6], [0.8, 95.81, 2.4], [0.85, 98.76, 0.4], [0.9, 99.64, 0.1], [0.95, 100, 0], [1, 100, 0]];
// share, stalled (undetermined) % when X stops answering
export const STALL_CURVE = [[0, 0], [0.05, 0], [0.1, 0.03], [0.15, 0.09], [0.2, 0.35], [0.25, 0.88], [0.3, 1.87], [0.35, 4.33], [0.4, 7.19], [0.45, 14.14], [0.5, 21.05], [0.55, 27.61], [0.6, 44.42], [0.65, 54.42], [0.7, 70.17], [0.75, 78.9], [0.8, 88.29], [0.85, 96.27], [0.9, 98.8], [0.95, 100], [1, 100]];
/** The thresholds ai-monoculture section 5 derives from those curves. */
export const BUDGET = { firstChoiceFamily: 0.10, providerNoFallback: 0.25 };
/** Studionet-specific simulations from the same README (section 4.1), quoted next to the curve reading as a cross-check. */
export const STUDIONET_SIM = { gptChangesFlipped: 5.6, routerHangStalled: 92.8, routerFailFastStalled: 50.9 };

/** Parse share_sweep.csv text into { flip, stall } curves for committee 5 (used when the live kit file differs). */
export function parseSweep(text) {
  const rows = String(text || '').trim().split(/\r?\n/); const head = rows.shift().split(',');
  const ix = (k) => head.indexOf(k);
  const flip = []; const stall = [];
  for (const line of rows) {
    const c = line.split(',');
    if (c[ix('population')] !== 'bradbury_sqrt_stake' || c[ix('committee')] !== '5') continue;
    const share = Number(c[ix('share_dependent')]);
    if (c[ix('mode')] === 'changed') { const ap = c[ix('appeal_overturns_flip_pct')]; flip.push([share, Number(c[ix('flipped_pct')]), ap === '' ? null : Number(ap)]); }
    if (c[ix('mode')] === 'down') stall.push([share, Number(c[ix('undetermined_pct')])]);
  }
  return { flip, stall };
}
/** Linear interpolation on a [[x, y, ...]] curve; returns { x, y, lo, hi } with the two bracketing points. */
export function interp(curve, x, col = 1) {
  if (x == null || !curve.length) return null;
  const c = [...curve].sort((a, b) => a[0] - b[0]);
  if (x <= c[0][0]) return { x, y: c[0][col], lo: c[0], hi: c[0] };
  for (let i = 1; i < c.length; i++) {
    if (x <= c[i][0]) {
      const a = c[i - 1]; const b = c[i]; const ya = a[col]; const yb = b[col];
      if (x === b[0]) return { x, y: yb, lo: b, hi: b };
      if (ya == null || yb == null) return { x, y: ya ?? yb, lo: a, hi: b };
      return { x, y: ya + ((yb - ya) * (x - a[0])) / (b[0] - a[0]), lo: a, hi: b };
    }
  }
  const l = c[c.length - 1]; return { x, y: l[col], lo: l, hi: l };
}
/** The "one model goes wrong" number: the share of transactions accepted with the changed model's answer. */
export function riskReading(topShare, curves = { flip: FLIP_CURVE, stall: STALL_CURVE }) {
  const f = interp(curves.flip, topShare); const ap = interp(curves.flip, topShare, 2);
  return f ? { share: topShare, flippedPct: f.y, appealReversesPct: ap?.y ?? null, bracket: [f.lo[0], f.hi[0]] } : null;
}

// ------------------------------------------------------------------------------------------------
// model-sunset calendar (out/calendar.csv). Bundled copy; its hash is FILES.calendar.
// ------------------------------------------------------------------------------------------------
export const CALENDAR_CSV = `date,event,model_key,provider,announced,replacement,used_in,on_retirement,source_id,source_url,fetched
2026-05-15,ALREADY_RETIRED,grok-3,xAI,,grok-4.3,genvm_default,redirect,S04,https://docs.grok.com/developers/migration/may-15-retirement,2026-12-04
2026-10-15,WINDOW_OPEN,claude-haiku-4-5,Anthropic,,claude-haiku-5-5,docs_example;docs_greybox_default;genvm_default;kit_example,reject,S02,https://platform.claude.com/docs/en/about-claude/model-deprecations,2026-12-04
2026-12-11,SHUTDOWN,gpt-5,OpenAI,2026-06-11,gpt-6.2-sol,docs_prose,reject,S01,https://developers.openai.com/api/docs/deprecations,2026-12-04
2027-01-14,SHUTDOWN,gpt-4o,OpenAI,2026-10-14,gpt-6-luna,genvm_default,reject,S01,https://developers.openai.com/api/docs/deprecations,2026-12-04
2027-01-14,SHUTDOWN,gpt-4o-mini,OpenAI,2026-10-14,gpt-6-luna,kit_example,reject,S01,https://developers.openai.com/api/docs/deprecations,2026-12-04
2027-02-17,EARLIEST_RETIREMENT,claude-sonnet-4-6,Anthropic,,claude-sonnet-5-5,docs_prose,reject,S02,https://platform.claude.com/docs/en/about-claude/model-deprecations,2026-12-04
2027-04-01,SHUTDOWN,gpt-5.1,OpenAI,2026-10-01,gpt-6.2-sol,kit_example,reject,S01,https://developers.openai.com/api/docs/deprecations,2026-12-04
2027-04-30,SHUTDOWN,mistral-large-2512,Mistral AI,2026-10-31,Mistral Large 4,studionet_first_choice,unknown,S05,https://docs.mistral.ai/getting-started/models/,2026-12-04
2027-09-28,EARLIEST_RETIREMENT,claude-sonnet-5-5,Anthropic,,,studionet_fallback;studionet_first_choice,reject,S02,https://platform.claude.com/docs/en/about-claude/model-deprecations,2026-12-04
`;
/** Minimal CSV parser for the calendar (no field holds a comma or a quote). */
export function parseCsv(text) {
  const rows = String(text || '').trim().split(/\r?\n/); const head = rows.shift().split(',');
  return rows.filter(Boolean).map((l) => { const c = l.split(','); return Object.fromEntries(head.map((h, i) => [h, c[i] ?? ''])); });
}
export const EVENT_WORDS = {
  ALREADY_RETIRED: 'already retired', WINDOW_OPEN: 'past its earliest retirement date', SHUTDOWN: 'shutdown announced', EARLIEST_RETIREMENT: 'not retired before',
};
/**
 * Calendar rows joined to studionet: which configured validators name the model (first choice / anywhere in the chain)
 * and its share of the answering seats in the current reading. today: 'YYYY-MM-DD'.
 */
export function retirements(rows, { validators = [], reading = null, today }) {
  const t0 = Date.parse(`${today}T00:00:00Z`);
  const famShare = new Map((reading?.family?.list || []).map((x) => [sunsetKey(x.key), x]));
  return rows.map((r) => {
    const k = sunsetKey(r.model_key);
    const first = validators.filter((v) => sunsetKey(v.family) === k).length;
    const anywhere = validators.filter((v) => v.chain.some((f) => sunsetKey(f) === k)).length;
    const live = famShare.get(k) || null;
    const days = Math.round((Date.parse(`${r.date}T00:00:00Z`) - t0) / 86400000);
    return { ...r, days, past: days < 0, firstChoice: first, inChain: anywhere, liveSeats: live?.n ?? 0, liveShare: live?.share ?? 0, onStudionet: first > 0 || anywhere > 0 };
  }).sort((a, b) => a.date.localeCompare(b.date));
}

// ------------------------------------------------------------------------------------------------
// Saved baseline (ai-monoculture data/summary.json, observed block): the study's own reading of 906 receipts,
// 2026-12-04 02:00-04:00 UTC. Bundled so the trend has its first point without downloading the 2.9 MB sample.
// ------------------------------------------------------------------------------------------------
export const BASELINE = {
  label: 'ai-monoculture saved sample', from: '2026-12-04T02:00:01Z', to: '2026-12-04T03:59:57Z', txs: 906, rounds: 1045, seats: 5243, llmSeats: 2037,
  familyCounts: { 'gpt-6.1-sol': 513, 'gemini-3.5-flash-lite': 323, 'claude-sonnet-5.5': 311, 'gpt-oss-120b': 127, 'gemma-4-31b-it': 123, 'deepseek-v4.1-flash-1017': 117, 'mistral-large-2512': 116, 'kimi-k2.7-code': 98, 'minimax-m3': 96, 'qwen3.8-27b': 91, 'glm-5.3': 73, 'grok-4.3': 49 },
  effective: 7.443441868641841, borrowed: 0,
};

// ------------------------------------------------------------------------------------------------
// Reading history (kept in the browser, newest last) and helpers
// ------------------------------------------------------------------------------------------------
export const HISTORY_MAX = 200;
export function historyRow(reading, { at, source }) {
  return { at, source, txs: reading.txs, llmSeats: reading.llmSeats, effective: reading.family.effective, topFamily: reading.family.top?.key ?? null, topShare: reading.family.top?.share ?? null, from: reading.from, to: reading.to };
}
export function pushHistory(hist, row) {
  const h = (Array.isArray(hist) ? hist : []).filter((x) => !(x.from === row.from && x.to === row.to && x.llmSeats === row.llmSeats));
  h.push(row); return h.slice(-HISTORY_MAX);
}
/** Merge compact transactions by hash (newer copy wins when it has more rounds), newest first, capped. */
export function mergeTxs(base, extra, cap = 600) {
  const m = new Map((base || []).map((t) => [t.hash, t]));
  for (const t of extra || []) { const o = m.get(t.hash); if (!o || (t.rounds?.length || 0) >= (o.rounds?.length || 0)) m.set(t.hash, t); }
  return [...m.values()].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, cap);
}
/** Final statuses: a receipt in one of these will not change, so it can be cached for good. */
export const FINAL = new Set(['FINALIZED', 'ACCEPTED', 'UNDETERMINED', 'CANCELED', 'LEADER_TIMEOUT', 'VALIDATORS_TIMEOUT']);

export const pct = (x, d = 1) => (x == null || !Number.isFinite(x) ? '–' : `${(x * 100).toFixed(d)}%`);
export const num = (x, d = 0) => (x == null || !Number.isFinite(x) ? '–' : Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));

/** Plain-language headline for a reading. */
export function headline(r) {
  if (!r || !r.llmSeats) return { tone: 'muted', text: 'No AI seats in the receipts read yet.' };
  const e = r.family.effective; const top = r.family.top;
  const tone = top.share > 0.25 ? 'warn' : top.share > BUDGET.firstChoiceFamily ? 'mid' : 'good';
  const text = `${num(r.llmSeats)} AI seats in ${num(r.txs)} receipts answered with ${r.family.members} model families. That spread is worth about ${num(e, 1)} equally used families. The largest, ${top.key}, answered ${pct(top.share)} of them.`;
  return { tone, text };
}

// ------------------------------------------------------------------------------------------------
// Finding recent transactions on studionet
// ------------------------------------------------------------------------------------------------
/**
 * Studio's eth_getBlockByNumber(n) lists the transactions whose timestamp_awaiting_finalization equals n: a "block" is
 * one second (genlayer-studio backend/database_handler/transactions_processor.py get_transactions_for_block). Walking
 * seconds backwards from `to` therefore finds recent transactions without any index service. One request per second
 * walked; the paced client keeps it at 4 a second. Stops after `budget` seconds or when onHit returns false.
 */
export async function walkSeconds(rpc, { to, budget = 600, skip = () => false, onHit = () => true, onStep = () => {} }) {
  let walked = 0; let found = 0;
  for (let s = to; walked < budget; s--) {
    if (skip(s)) continue;
    walked++;
    const b = await rpc.call('eth_getBlockByNumber', ['0x' + s.toString(16), false]);
    const list = (b?.transactions || []).map((x) => (typeof x === 'string' ? x : x?.hash)).filter(Boolean);
    onStep(s, walked);
    if (list.length) { found += list.length; if (onHit(s, list) === false) break; }
  }
  return { walked, found };
}
/** The Studio explorer's list endpoint (same API shape as the Studio Next explorer the kit's studio-validators study read). */
export function hashesFromExplorer(body) {
  const list = body?.transactions || body?.data || (Array.isArray(body) ? body : []);
  return list.map((t) => lc(t?.hash)).filter((h) => /^0x[0-9a-f]{64}$/.test(h || ''));
}
