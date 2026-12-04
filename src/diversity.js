// Model Diversity Meter: browser entry. All parsing and arithmetic live in ./diversity/core.mjs (unit-tested offline in
// test/diversity.test.mjs); this file finds recent studionet transactions, reads their receipts through the paced client
// the autopsy page uses, loads the kit files it cites (checking their hashes), and draws the page. Read-only.
import * as D from './diversity/core.mjs';

const qs = new URLSearchParams(location.search);
const RPC_URL = qs.get('rpc') || D.STUDIO_RPC;
const CACHE_KEY = 'diversity-cache-v1';
const HIST_KEY = 'diversity-history-v1';
const FIRST_WALK = 240; // seconds of studionet walked on the first visit (one request each, about a minute)
const MORE_WALK = 600; // seconds added by "Read further back"
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return e; } },
};

const S = { version: D.VERSION, rpc: RPC_URL, source: qs.get('source') === 'saved' ? 'saved' : 'live', validators: [], txs: [], saved: null, reading: null,
  curves: { flip: D.FLIP_CURVE, stall: D.STALL_CURVE }, curveState: 'bundled', calRows: D.parseCsv(D.CALENDAR_CSV), calState: 'bundled', discovery: null,
  scanned: null, errors: [], filter: null, busy: false };
window.__diversity = S;
const rpc = D.createRpc({ url: RPC_URL, onEvent: (e) => setStatus(`Studionet asked us to slow down; retrying (${e.attempt})…`) });
const fail = (where, e) => { S.errors.push({ where, message: String(e?.message || e) }); console.warn('[diversity]', where, e); };

const $ = (q) => document.querySelector(q);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'text') el.textContent = v; else if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const tag = (kind) => h('span', { class: `tag ${kind}`, text: { obs: 'observed', cit: 'cited', inf: 'inferred' }[kind] });
const ext = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
const setStatus = (t) => { $('#status').textContent = t; };
const utc = (ts) => (ts == null ? '–' : new Date(ts * 1000).toISOString().slice(0, 16).replace('T', ' '));
const todayUtc = () => new Date().toISOString().slice(0, 10);

async function sha256Hex(text) {
  if (!globalThis.crypto?.subtle) return null;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function fetchText(url, ms = 15000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error(`http ${r.status}`); return await r.text(); } finally { clearTimeout(t); }
}

// ---- kit files: live copy if reachable, checked against the bundled hash --------------------------------
async function loadKitFiles() {
  try {
    const txt = await fetchText(D.fileUrl('sweep', 'raw'));
    const hash = await sha256Hex(txt);
    if (hash === D.FILES.sweep.sha256) S.curveState = 'verified';
    else { S.curves = D.parseSweep(txt); S.curveState = hash ? 'changed' : 'unchecked'; }
  } catch (e) { fail('sweep', e); S.curveState = 'bundled'; }
  try {
    const txt = await fetchText(D.fileUrl('calendar', 'raw'));
    const hash = await sha256Hex(txt);
    if (hash === D.FILES.calendar.sha256) S.calState = 'verified';
    else { S.calRows = D.parseCsv(txt); S.calState = hash ? 'changed' : 'unchecked'; }
  } catch (e) { fail('calendar', e); S.calState = 'bundled'; }
}

// ---- studionet ---------------------------------------------------------------------------------------
async function loadValidators() {
  try { S.validators = D.parseValidators(await rpc.call('sim_getAllValidators', [])); } catch (e) { fail('validators', e); }
}
async function explorerHashes() {
  try { const body = JSON.parse(await fetchText(`${D.EXPLORER_LIST}?page=1&limit=100`, 8000)); const hs = D.hashesFromExplorer(body); return hs.length ? hs : null; } catch (e) { fail('explorer list', e); return null; }
}
async function readReceipts(hashes) {
  const have = new Map(S.txs.map((t) => [t.hash, t]));
  const todo = hashes.filter((x) => { const t = have.get(x); return !t || !D.FINAL.has(t.status); });
  const prog = $('#prog'); prog.hidden = !todo.length; prog.max = todo.length || 1; let done = 0;
  for (const hash of todo) {
    try { const raw = await D.fetchStudio(rpc, hash); if (raw) S.txs = D.mergeTxs(S.txs, [D.compactTx(raw)]); } catch (e) { fail('receipt', e); }
    prog.value = ++done; setStatus(`Read ${done} of ${todo.length} receipts…`);
    if (done % 10 === 0) render();
  }
  prog.hidden = true;
}
async function discover(budget) {
  // 1. The Studio explorer's list endpoint, if this browser may read it (one request, newest 100).
  if (!S.scanned && S.discovery !== 'blocks') {
    const hs = await explorerHashes();
    if (hs) { S.discovery = 'explorer'; await readReceipts(hs); return; }
  }
  // 2. Walk Studio's one-second "blocks" backwards (always available, slower).
  S.discovery = 'blocks';
  const head = parseInt(await rpc.call('eth_blockNumber', []), 16);
  const sc = S.scanned || { lo: head + 1, hi: head };
  const found = [];
  // new seconds since the last visit first, then further back
  const fresh = Math.max(0, head - sc.hi);
  const walk = async (to, n) => D.walkSeconds(rpc, { to, budget: n, onHit: (s, list) => { found.push(...list); }, onStep: (s, k) => { if (k % 20 === 0) setStatus(`Walking studionet second by second: ${utc(s)} UTC, ${found.length} transactions found…`); } });
  if (fresh) await walk(head, Math.min(fresh, budget));
  const back = Math.max(0, budget - Math.min(fresh, budget));
  if (back) await walk(sc.lo - 1, back);
  S.scanned = { lo: Math.min(sc.lo, (sc.lo - 1) - back + 1), hi: head };
  await readReceipts([...new Set(found.map((x) => x.toLowerCase()))]);
}
async function loadSaved() {
  if (S.saved) return;
  setStatus('Downloading the saved study sample (2.9 MB)…');
  const txt = await fetchText(D.fileUrl('seats', 'raw'), 60000);
  const hash = await sha256Hex(txt);
  S.saved = { txs: txt.trim().split('\n').map((l) => D.compactSaved(JSON.parse(l))), hash, verified: hash === D.FILES.seats.sha256 };
}

// ---- drawing -----------------------------------------------------------------------------------------
function tile(k, v, d, src, kind, cls = '') {
  return h('div', { class: 'tile' }, h('span', { class: 'k' }, k, kind ? tag(kind) : null), h('span', { class: `v ${cls}`, text: v }), d ? h('span', { class: 'd', text: d }) : null, src ? h('span', { class: 'src' }, src) : null);
}
const toRc = (label) => h('a', { href: '#rc' }, label);
function barRow(label, share, right, onclick) {
  return h('div', { class: 'bar' }, onclick ? h('a', { href: '#rc', onclick }, label) : h('span', { text: label }), h('div', { class: 't' }, h('i', { style: `width:${(share * 100).toFixed(1)}%` })), h('span', { class: 'n', text: right }));
}
const currentTxs = () => (S.source === 'saved' ? S.saved?.txs || [] : S.txs);
const sourceLabel = () => (S.source === 'saved' ? `the saved ai-monoculture sample (${D.BASELINE.from.slice(0, 16).replace('T', ' ')} to ${D.BASELINE.to.slice(11, 16)} UTC)` : 'live studionet receipts');

function render() {
  const txs = currentTxs();
  const r = D.analyze(txs, { validators: S.validators }); S.reading = r;
  const cfg = D.configured(S.validators); S.config = cfg;
  const hl = D.headline(r);
  $('#headline').textContent = hl.text + (r.llmSeats ? ` Source: ${sourceLabel()}.` : '');
  const top = r.family.top;
  const n = $('#notice');
  if (S.source === 'live' && r.llmSeats && r.llmSeats < 50) { n.hidden = false; n.className = 'notice warn'; n.textContent = `Small sample: ${r.llmSeats} AI seats so far. Shares can swing a lot until more receipts are read; use "Read further back" or the saved study sample.`; } else n.hidden = true;

  // headline tiles
  $('#tiles').replaceChildren(
    tile('Effective families', D.num(r.family.effective, 1), `out of ${r.family.members} families seen. 1 / (sum of squared shares): the number of equally used families that would give the same spread.`, toRc(`${D.num(r.llmSeats)} AI seats, ${D.num(r.txs)} receipts`), 'obs'),
    tile('Largest family', top ? D.pct(top.share) : '–', top ? `${top.key}, ${D.num(top.n)} of ${D.num(r.family.total)} AI seats. Budget from ai-monoculture: about ${D.pct(D.BUDGET.firstChoiceFamily, 0)}.` : '', toRc('receipts'), 'obs', top && top.share > 0.25 ? 'bad' : top && top.share > D.BUDGET.firstChoiceFamily ? 'warn' : 'good'),
    tile('Effective makers', D.num(r.maker.effective, 1), r.maker.top ? `${r.maker.members} makers; largest ${r.maker.top.key} at ${D.pct(r.maker.top.share)}. Maker inferred from the model name.` : '', toRc('receipts'), 'inf'),
    tile('Effective gateways', D.num(r.gateway.effective, 1), r.gateway.top ? `${r.gateway.top.key} carried ${D.pct(r.gateway.top.share)} of AI seats.` : '', toRc('receipts'), 'obs'),
    tile('Rounds decided by one family', r.decided.rounds ? D.pct(r.decided.one / r.decided.rounds) : '–', `${r.decided.one} of ${r.decided.rounds} rounds where every counted vote (leader, agree, disagree) came from the same configured family.`, toRc('receipts'), 'obs'),
    tile('Configured first choices', D.num(cfg.first.effective, 1), cfg.first.top ? `effective families over ${cfg.validators} validators; largest ${cfg.first.top.key} at ${D.pct(cfg.first.top.share)}.` : 'validator list not loaded', ext(`#cTitle`, 'sim_getAllValidators'), 'obs'),
  );

  // family bars
  const fl = r.family.list || [];
  $('#famBars').replaceChildren(...(fl.length ? fl.map((x) => barRow(x.key, x.share, `${D.pct(x.share)} · ${D.num(x.n)}`, () => { S.filter = x.key; renderReceipts(); })) : [h('p', { class: 'muted small', text: 'No AI seats in the receipts read yet.' })]));
  const cl = cfg.first.list || [];
  const nFirst = (k) => S.validators.filter((v) => v.family === k).length; const nChain = (k) => S.validators.filter((v) => v.chain.includes(k)).length;
  $('#cfgBars').replaceChildren(...(cl.length ? cl.map((x) => barRow(x.key, x.share, `${nFirst(x.key)} first · ${nChain(x.key)} in chain`)) : [h('p', { class: 'muted small', text: 'Validator list not loaded.' })]),
    ...cfg.anywhere.filter((x) => !cl.some((c) => c.key === x.key)).map((x) => barRow(x.key, 0, `0 first · ${nChain(x.key)} in chain`)));

  // risk
  const curveSrc = h('span', {}, ext(D.fileUrl('sweep'), 'share_sweep.csv'), ` (${S.curveState === 'verified' ? 'hash matches the kit file' : S.curveState === 'changed' ? 'kit file changed since this page was built; using the live copy' : 'bundled copy'})`);
  const rk = top ? D.riskReading(top.share, S.curves) : null;
  const gwTop = cfg.gateway.top; const stall = gwTop ? D.interp(S.curves.stall, gwTop.share) : null;
  $('#riskTiles').replaceChildren(
    tile('If the largest family changes its answers', rk ? D.pct(rk.flippedPct / 100) : '–', rk ? `of transactions would be accepted with the changed model's answer, at a ${D.pct(top.share)} share (between the curve's ${D.pct(rk.bracket[0], 0)} and ${D.pct(rk.bracket[1], 0)} points). A 7-seat appeal would reverse about ${D.pct((rk.appealReversesPct ?? 0) / 100, 0)} of those, if filed. Studionet's own simulation for gpt-6.1-sol: ${D.STUDIONET_SIM.gptChangesFlipped}%.` : '', curveSrc, 'cit'),
    tile('If the largest gateway stops answering', stall ? D.pct(stall.y / 100) : '–', gwTop ? `of transactions would stall, with ${D.pct(gwTop.share)} of validators (${gwTop.key}) on one gateway and no second gateway in any chain. Studionet's own simulation: ${D.STUDIONET_SIM.routerHangStalled}% if calls hang, ${D.STUDIONET_SIM.routerFailFastStalled}% if they fail fast.` : '', h('span', {}, ext(D.fileUrl('monocultureReadme'), 'ai-monoculture section 4'), ' · gateway share from sim_getAllValidators'), 'cit'),
    tile('Diversity budget', `≤ ${D.pct(D.BUDGET.firstChoiceFamily, 0)}`, `largest first-choice family for under 1% of results decided by one model's new behaviour; ≤ ${D.pct(D.BUDGET.providerNoFallback, 0)} of validators on one provider without a working fallback for under 1% stalled.`, ext(D.fileUrl('monocultureReadme'), 'ai-monoculture section 5'), 'cit'),
  );

  // fallback
  const known = r.nodeKnownBills;
  $('#fbTiles').replaceChildren(
    tile('Billed to another validator', known ? D.pct(r.borrowed.n / known) : '–', known ? `${r.borrowed.n} of ${known} bills went to a different node's provider (Studio's borrowed fallback, used when a seat's whole chain fails).` : 'Not recorded in this source: the saved sample kept billed labels but not the billed node.', toRc('receipts'), known ? 'obs' : null),
    tile('Billed to another model label', r.bills ? D.pct(r.otherLabel.n / r.bills) : '–', `${r.otherLabel.n} of ${r.bills} bills name a model other than the seat's configured first choice.`, toRc('receipts'), 'obs'),
    tile('Router fallback inside a policy', 'not visible', `A router bills every call to its policy name, so a stand-in model looks the same in the receipt. proof-of-model probed it once: 7 of 13 answers from router "gpt-6.1-sol" seats were written by Gemini, the policy's second choice.`, ext(D.fileUrl('pomReadme'), 'proof-of-model'), 'cit'),
    tile('Hint: long gpt-6.1-sol router bills', r.routerHint.tokenSeats ? D.pct(r.routerHint.flagged / r.routerHint.tokenSeats) : '–', r.routerHint.tokenSeats ? `${r.routerHint.flagged} of ${r.routerHint.tokenSeats} router gpt-6.1-sol seats billed ≥ ${D.num(D.ROUTER_FALLBACK_HINT.minOutput)} output tokens, Gemini's hidden-reasoning signature in proof-of-model. Task length also moves this, so treat it as a hint.` : 'Needs token counts (live receipts only).', toRc('receipts'), 'inf'),
    tile('Chains with a second family', cfg.validators ? `${cfg.crossFamilyFallback} of ${cfg.validators}` : '–', 'validators whose configured chain falls back to a different model family.', null, 'obs'),
    tile('Chains with a second gateway', cfg.validators ? `${cfg.crossGatewayFallback} of ${cfg.validators}` : '–', 'each studionet validator names one gateway URL for its whole chain.', null, 'obs'),
  );

  // retirements
  const rows = D.retirements(S.calRows, { validators: S.validators, reading: r, today: todayUtc() });
  $('#calState').textContent = S.calState === 'verified' ? 'Hash matches the kit file.' : S.calState === 'changed' ? 'The kit file changed since this page was built; showing the live copy.' : 'Showing the bundled copy.';
  $('#cal').replaceChildren(...rows.map((x) => h('tr', {},
    h('td', { class: 'mono' }, x.date, h('div', { class: 'small muted', text: x.past ? `${-x.days} days ago` : `in ${x.days} days` })),
    h('td', { class: 'mono', text: x.model_key }),
    h('td', {}, `${D.EVENT_WORDS[x.event] || x.event} (${x.provider})`, x.on_retirement ? h('div', { class: 'small muted', text: `old id ${x.on_retirement === 'redirect' ? 'is answered by a newer model' : x.on_retirement === 'reject' ? 'is rejected, so the chain moves on' : 'behaviour not stated'}${x.replacement ? `; replacement ${x.replacement}` : ''}` }) : null),
    h('td', { class: 'num', text: x.firstChoice ? `${x.firstChoice}` : '0' }), h('td', { class: 'num', text: x.inChain ? `${x.inChain}` : '0' }),
    h('td', { class: 'num', text: x.liveSeats ? `${D.pct(x.liveShare)} (${x.liveSeats})` : '0' }),
    h('td', {}, ext(x.source_url, x.source_id), h('span', { class: 'small muted', text: ` read ${x.fetched}` })))));

  renderTrend(r); renderReceipts(); renderMethod();
}

function renderReceipts() {
  const txs = currentTxs();
  const f = S.filter;
  $('#rcSub').textContent = f ? `Receipts where ${f} answered a seat (click a family again or reload to clear).` : `Every transaction read from ${sourceLabel()}, newest first.`;
  const list = txs.filter((t) => !f || t.rounds.some((r) => r.seats.some((s) => s.bills.some((b) => D.familyOf(b.label) === f)))).slice(0, 300);
  $('#rc').replaceChildren(...list.map((t) => {
    const fams = new Set(); let ai = 0;
    for (const r of t.rounds) for (const s of r.seats) if (s.bills.length) { ai++; s.bills.forEach((b) => fams.add(D.familyOf(b.label))); }
    return h('tr', {}, h('td', { class: 'mono', text: utc(t.at) }),
      h('td', { class: 'mono' }, ext(D.EXPLORER_TX + t.hash, D.short(t.hash, 10, 6)), ' ', h('a', { href: `autopsy.html?tx=${t.hash}&net=studionet`, class: 'small' }, 'autopsy')),
      h('td', { text: t.status || '–' }), h('td', { class: 'num', text: t.rounds.length }), h('td', { class: 'num', text: ai }), h('td', { class: 'small', text: [...fams].join(', ') || '–' }));
  }));
}

function renderTrend(r) {
  const pts = [{ at: Date.parse(D.BASELINE.to) / 1000, effective: D.BASELINE.effective, topShare: D.BASELINE.familyCounts['gpt-6.1-sol'] / D.BASELINE.llmSeats, kind: 'saved study' }];
  for (const x of store.get(HIST_KEY, []) || []) if (x.source === 'live' && x.to) pts.push({ at: x.to, effective: x.effective, topShare: x.topShare, kind: 'earlier reading' });
  if (S.source === 'live') for (const x of r.hours) if (x.seats >= 10) pts.push({ at: x.at + 1800, effective: x.effective, topShare: x.topShare, kind: `hour, ${x.seats} seats` });
  const P = [...new Map(pts.filter((p) => p.effective != null).sort((a, b) => a.at - b.at).map((p) => [Math.round(p.at / 600), p])).values()];
  if (P.length < 2) { $('#trend').replaceChildren(h('p', { class: 'muted small', text: 'The trend appears once two or more readings exist.' })); return; }
  const W = 1000; const H = 150; const pad = 30; const t0 = P[0].at; const t1 = P[P.length - 1].at || t0 + 1;
  const ymax = Math.max(12, ...P.map((p) => p.effective));
  const X = (t) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * pad); const Y = (v) => H - 20 - (v / ymax) * (H - 40); const Y2 = (s) => H - 20 - s * (H - 40);
  const svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Effective number of model families over time">
<line class="gr" x1="${pad}" x2="${W - pad}" y1="${H - 20}" y2="${H - 20}"/><text x="2" y="${Y(ymax) + 4}">${ymax.toFixed(0)}</text><text x="2" y="${H - 18}">0</text><text x="${W - pad + 2}" y="${Y2(1) + 4}">100%</text>
<polyline class="ln" points="${P.map((p) => `${X(p.at).toFixed(1)},${Y(p.effective).toFixed(1)}`).join(' ')}"/>
<polyline class="ln2" points="${P.filter((p) => p.topShare != null).map((p) => `${X(p.at).toFixed(1)},${Y2(p.topShare).toFixed(1)}`).join(' ')}"/>
${P.map((p) => `<circle cx="${X(p.at).toFixed(1)}" cy="${Y(p.effective).toFixed(1)}" r="3"><title>${utc(p.at)} UTC · ${p.kind} · ${p.effective.toFixed(1)} effective families · largest ${(p.topShare * 100).toFixed(1)}%</title></circle>`).join('')}
<text x="${pad}" y="${H - 4}">${utc(t0)}</text><text x="${W - pad - 110}" y="${H - 4}">${utc(t1)}</text></svg>`;
  const wrap = h('div'); wrap.innerHTML = svg;
  $('#trend').replaceChildren(wrap, h('p', { class: 'small muted' }, 'First point: ', ext(D.fileUrl('summary'), 'ai-monoculture summary.json'), ` (${D.BASELINE.txs} receipts, ${D.BASELINE.llmSeats} AI seats). Hover a point for its numbers.`));
}

function renderMethod() {
  if ($('#method').childElementCount) return;
  $('#method').append(
    h('p', {}, h('b', { text: 'What is counted. ' }), 'A seat is one validator\'s run in one consensus round: the leader\'s run plus each validator\'s vote, the rule the kit\'s ai-monoculture study used. An AI seat is a seat whose receipt bills LLM tokens (', h('span', { class: 'mono', text: 'execution_stats.llm.tokens' }), '). Its family is the model label on the bill. Seats cancelled once the majority was fixed ("idle") bill nothing and are not counted.'),
    h('p', {}, h('b', { text: 'Effective number, in plain words. ' }), 'Square each family\'s share and add them up (the Herfindahl index); one divided by that is the effective number. Ten families with 10% each give 10; one family at 50% and five at 10% give about 3.6. The higher it is, the less any single model can move the jury.'),
    h('p', {}, h('b', { text: 'Finding recent transactions. ' }), 'The page first asks the Studio explorer for its newest 100 transactions. If the browser may not read that list, it walks studionet second by second: Studio\'s ', h('span', { class: 'mono', text: 'eth_getBlockByNumber' }), ' treats each second as a block holding the transactions that reached "awaiting finalization" in it. Receipts come from ', h('span', { class: 'mono', text: 'eth_getTransactionByHash' }), ', one request at a time, and finished ones are cached in this browser.'),
    h('ul', {},
      h('li', {}, h('b', { text: 'Verified: ' }), 'seat counts, billed families, borrowed bills, gateways and configured chains come straight from studionet\'s answers; the offline tests replay captured receipts to exact counts.'),
      h('li', {}, h('b', { text: 'Cited, not re-measured: ' }), 'the risk curves and budget (ai-monoculture), the router stand-in finding (proof-of-model) and the retirement dates (model-sunset). Each kit file is checked against the SHA-256 it had when this page was built.'),
      h('li', {}, h('b', { text: 'Inferred: ' }), 'makers (from the model name) and the long-bill hint for router stand-ins.'),
      h('li', {}, h('b', { text: 'Not observable: ' }), 'the model that answered inside a router policy; anything about Bradbury or Clarke models.')),
    h('p', {}, h('b', { text: 'How this differs from the other pages. ' }), h('a', { href: 'weather.html' }, 'Network Weather'), ' is a daily health briefing for Bradbury and Clarke (finality, idle seats, strikes). ', h('a', { href: 'readiness.html' }, 'Readiness'), ' scores mainnet goals from stake, uptime and consensus on chain 4221, and lists model diversity as "not measurable yet". ', h('a', { href: 'consensus.html' }, 'Consensus Health'), ' replays Bradbury rounds and per-validator votes. ', h('a', { href: 'chooser.html' }, 'Validator Chooser'), ' compares stake, strikes and rewards for delegators. None of them reads which AI model answered; this page reads only that, and only where it is public (studionet). The one shared idea is a concentration score: Readiness measures stake with Nakamoto and Gini, this page measures models with the effective number.'),
  );
}

// ---- run ---------------------------------------------------------------------------------------------
async function run(extra = 0) {
  if (S.busy) return; S.busy = true; $('#more').disabled = true;
  try {
    if (S.source === 'saved') { await loadSaved(); setStatus(`Saved sample: ${S.saved.txs.length} receipts, ${S.saved.verified ? 'hash matches the kit file' : 'hash differs from the one this page was built with'}.`); }
    else {
      await discover(extra || (S.scanned ? 60 : FIRST_WALK));
      store.set(CACHE_KEY, { v: 1, txs: S.txs, scanned: S.scanned, discovery: S.discovery, savedAt: Date.now() });
      const r = D.analyze(S.txs, { validators: S.validators });
      if (r.llmSeats) store.set(HIST_KEY, D.pushHistory(store.get(HIST_KEY, []), D.historyRow(r, { at: Math.round(Date.now() / 1000), source: 'live' })));
      setStatus(`Live: ${S.txs.length} receipts read (${S.discovery === 'explorer' ? 'list from the Studio explorer' : `studionet walked back to ${utc(S.scanned?.lo)} UTC`}). Last update ${new Date().toLocaleTimeString()}.`);
    }
  } catch (e) { fail('run', e); setStatus(`Could not finish reading: ${e.message || e}. Numbers below use what was read.`); }
  S.busy = false; $('#more').disabled = S.source === 'saved';
  render();
}

function init() {
  const c = store.get(CACHE_KEY);
  if (c?.v === 1) { S.txs = c.txs || []; S.scanned = c.scanned || null; S.discovery = c.discovery || null; }
  $('#curveLink').href = D.fileUrl('sweep'); $('#calLink').href = D.fileUrl('calendar'); $('#budgetLink').href = D.fileUrl('monocultureReadme');
  for (const b of document.querySelectorAll('[data-src]')) {
    b.setAttribute('aria-pressed', String(b.dataset.src === S.source));
    b.addEventListener('click', () => { S.source = b.dataset.src; S.filter = null; document.querySelectorAll('[data-src]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); render(); run(); });
  }
  $('#more').addEventListener('click', () => run(MORE_WALK));
  $('#theme').addEventListener('click', () => { const r = document.documentElement; const dark = r.classList.contains('dark') || (!r.classList.contains('light') && matchMedia('(prefers-color-scheme: dark)').matches); r.classList.toggle('light', dark); r.classList.toggle('dark', !dark); });
  $('#dl').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ source: S.source, rpc: RPC_URL, readAt: new Date().toISOString(), validators: S.validators, txs: currentTxs() }, null, 1)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `diversity-${S.source}-${todayUtc()}.json` }); document.body.append(a); a.click(); a.remove();
  });
  render();
  Promise.all([loadValidators(), loadKitFiles()]).then(() => { render(); return run(); });
}
init();
