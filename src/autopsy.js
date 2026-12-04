// Transaction Autopsy: browser entry. All lookup, replay and verdict logic lives in ./autopsy/core.mjs (unit-tested in
// node); this file reads the input, runs the lookups with live progress and draws the result.
import * as A from './autopsy/core.mjs';

const qs = new URLSearchParams(location.search);
const CHAIN_RPC = qs.get('rpc') || A.DEFAULT_RPC;
const STUDIO_RPC = qs.get('studio') || A.STUDIO_RPC;
const BR_KEY = 'autopsy-bigrounds-v1';
const NAMES_KEY = 'appeals-explorer-names-v1'; // monikers the Appeals Explorer already cached, if any (read only)
const NET_CHOICES = [['auto', 'Auto'], ['studionet', 'Studionet'], ['bradbury', 'Bradbury'], ['clarke', 'Clarke']];

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota or privacy mode */ } },
};
const studioRpc = A.createRpc({ url: STUDIO_RPC });
const chainRpc = A.createRpc({ url: CHAIN_RPC });
const chainCache = { bigRounds: store.get(BR_KEY, {}) || {}, ts: new Map() };
const names = store.get(NAMES_KEY, {}) || {};
const done = new Map(); // `${net}:${hash}` -> final autopsy (final transactions never change)
let choice = NET_CHOICES.some(([k]) => k === qs.get('net')) ? qs.get('net') : 'auto';
let token = 0;

const S = { version: A.VERSION, rpc: { studio: STUDIO_RPC, chain: CHAIN_RPC }, last: null, errors: [], get stats() { return { studio: studioRpc.stats, chain: chainRpc.stats }; } };
window.__autopsy = S;

// ---- DOM helpers (every chain or receipt string goes through textContent) ----------------------------------
const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const short = (a, x = 6, y = 4) => A.short(a, x, y);
const fmt = (n, d = 0) => (n == null || !Number.isFinite(n) ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
const clock = (ts) => (ts == null ? '' : new Date(ts * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
const rel = (ts, t0) => { if (ts == null || t0 == null) return ''; const d = ts - t0; return d < 0 ? '' : `+${A.duration(d)}`; };
function toast(msg) { const t = h('div', { class: 'toast', role: 'status', text: msg }); document.body.append(t); setTimeout(() => t.remove(), 1800); }
async function copy(text, what = 'Copied') { try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('Copy failed: select and copy by hand'); } }
const TONES = { ok: 't-ok', warn: 't-warn', bad: 't-bad', info: 't-info', muted: 't-muted' };
const VOTE_TONE = (v) => (v == null ? 'muted' : /^agree/.test(v) ? 'ok' : v === 'disagree' || v === 'deterministic violation' ? 'bad' : v === 'timeout' ? 'warn' : 'muted');
const voteLabel = (v) => (v === 'idle' ? 'stopped early' : v || 'no vote');

function addrLink(a, m, { validator = false } = {}) {
  if (!a) return h('span', { class: 'muted', text: 'unknown' });
  const n = m.net !== 'studionet' ? names[a]?.n : null;
  const href = m.net === 'studionet' ? `https://explorer-studio.genlayer.com/address/${a}` : validator ? `validator.html?addr=${a}&net=${m.net}` : `explorer.html#/address/${a}`;
  return h('a', { class: 'mono', href, title: a, target: m.net === 'studionet' ? '_blank' : null, rel: m.net === 'studionet' ? 'noopener' : null }, n ? `${n} ` : '', short(a));
}
function txLink(m) {
  if (m.net === 'studionet') return { href: `https://explorer-studio.genlayer.com/tx/${m.id}`, label: 'Open in the Studio explorer', ext: true };
  return { href: `explorer.html#/gltx/${m.id}/${m.net}`, label: 'Open in the Explorer', ext: false };
}

// ---- search form ---------------------------------------------------------------------------------------------
function drawNet() {
  const seg = $('#net'); seg.replaceChildren();
  for (const [k, label] of NET_CHOICES) seg.append(h('button', { type: 'button', 'aria-pressed': String(k === choice), onclick: () => { choice = k; drawNet(); } }, label));
  $('#nethint').textContent = choice === 'auto' ? 'Auto-detect tries studionet, Bradbury and Clarke.' : choice === 'studionet' ? 'Only studionet (chain 61999).' : `Only ${A.NETS[choice].name} (chain 4221). An EVM transaction hash works too.`;
}
function drawExamples() {
  const box = $('#examples'); box.replaceChildren(h('span', { class: 'lab', text: 'Try a real one:' }));
  for (const x of A.EXAMPLES) {
    box.append(h('button', { type: 'button', class: `chip ${TONES[x.tone] || ''}`, title: `${x.source}\n${x.hash}`, onclick: () => { $('#q').value = x.hash; choice = x.net === 'studionet' ? 'studionet' : 'auto'; drawNet(); run(x.hash, x.net === 'studionet' ? 'studionet' : 'chain'); } },
      h('i', { 'aria-hidden': 'true' }), x.label, h('span', { class: 'tg', text: x.net === 'studionet' ? 'studionet' : A.NETS[x.net].name })));
  }
}
$('#form').addEventListener('submit', (e) => {
  e.preventDefault();
  const p = A.parseInput($('#q').value);
  if (p.error) { showError('Check the hash', p.error); return; }
  let c = choice;
  if (c === 'auto' && p.net) c = p.net; // a link already says which network
  run(p.hash, c);
});

// ---- progress ------------------------------------------------------------------------------------------------
const prog = new Map();
function progress(key, text, state = 'busy') {
  prog.set(key, { text, state });
  const box = $('#progress'); box.replaceChildren();
  for (const [, p] of prog) box.append(h('div', { class: 'prow' }, p.state === 'busy' ? h('span', { class: 'spin', 'aria-hidden': 'true' }) : h('span', { class: 'tick', 'aria-hidden': 'true', text: p.state === 'ok' ? '✓' : '·' }), h('span', { class: p.state === 'busy' ? '' : 'muted', text: p.text })));
  $('#progressPanel').hidden = false;
}
function showError(title, text, extra) {
  const e = $('#err'); e.replaceChildren(h('h2', { text: title }), h('p', { style: 'margin:4px 0 0', text }), extra || null); e.hidden = false;
  $('#progressPanel').hidden = true;
}

// ---- lookup ----------------------------------------------------------------------------------------------------
class Aborted extends Error {}
async function run(hash, net) {
  const my = ++token; const alive = () => my === token;
  $('#err').hidden = true; $('#result').hidden = true; prog.clear();
  $('#go').disabled = true;
  const order = A.lookupOrder(net); const deps = order.filter((k) => k !== 'studionet');
  const cached = order.map((k) => done.get(`${k}:${hash}`)).find(Boolean) || (deps.length ? [...done.values()].find((m) => m.evmHash === hash) : null);
  try {
    if (cached) { finish(cached, hash); return; }
    let studioP = null; let chainP = null; let stop = false;
    if (order.includes('studionet')) {
      progress('studio', 'Studionet: asking for the transaction');
      studioP = A.autopsyStudio(studioRpc, hash, { onProgress: (p) => { if (alive()) progress('studio', `Studionet: ${p.phase.toLowerCase()}`); } })
        .then((m) => { if (alive()) progress('studio', m ? 'Studionet: found' : 'Studionet: not there', m ? 'ok' : 'idle'); return m; })
        .catch((e) => { if (alive()) progress('studio', `Studionet: could not be read (${e.message || e})`, 'idle'); S.errors.push(String(e.message || e)); return { error: e }; });
    }
    if (deps.length) {
      const label = deps.length > 1 ? 'Bradbury and Clarke' : A.NETS[deps[0]].name;
      progress('chain', `${label}: looking for the transaction`);
      chainP = A.autopsyChain(chainRpc, hash, deps, { cache: chainCache, onProgress: (p) => {
        if (stop || !alive()) throw new Aborted();
        const x = p.at != null && p.to != null ? ` (block ${fmt(p.at)} of ${fmt(p.to)})` : p.of ? ` (${p.done + 1} of ${p.of})` : '';
        progress('chain', `${label}: ${p.phase.charAt(0).toLowerCase()}${p.phase.slice(1)}${x}`);
      } })
        .then((m) => { store.set(BR_KEY, chainCache.bigRounds); if (alive()) progress('chain', m ? `${A.NETS[m.net].name}: found` : `${label}: not there`, m ? 'ok' : 'idle'); return m; })
        .catch((e) => { if (e instanceof Aborted) return null; if (alive()) progress('chain', `${label}: could not be read (${e.message || e})`, 'idle'); S.errors.push(String(e.message || e)); return { error: e }; });
    }
    let m = null; const errs = [];
    if (studioP) { const r = await studioP; if (r?.error) errs.push(['Studionet', r.error]); else if (r) { m = r; stop = true; } }
    if (!m && chainP) { const r = await chainP; if (r?.error) errs.push(['Bradbury / Clarke', r.error]); else if (r) m = r; }
    if (!alive()) return;
    if (!m) {
      const tried = order.map((k) => A.NETS[k].name).join(', ').replace(/, ([^,]*)$/, ' and $1');
      if (errs.length === (studioP ? 1 : 0) + (chainP ? 1 : 0)) showError('Could not reach the network', `The lookup failed before it could answer: ${errs.map(([w, e]) => `${w}: ${e.message || e}`).join('; ')}. Check your connection and try again.`);
      else showError('No transaction with that hash', `${tried} ${order.length > 1 ? 'do' : 'does'} not know ${short(hash, 10, 6)}.${errs.length ? ` (${errs.map(([w, e]) => `${w} could not be read: ${e.message || e}`).join('; ')})` : ''}`,
        h('ul', { class: 'small', style: 'margin:8px 0 0' }, h('li', { text: 'Transactions from GenLayer Studio Next (explorer-studio-next.genlayer.com) and local Studio instances live on networks this page does not read.' }), net === 'studionet' ? h('li', { text: 'Choose Auto to look on Bradbury and Clarke too.' }) : null, h('li', { text: 'A brand-new transaction can take a few seconds to appear; try again shortly.' })));
      return;
    }
    if (m.final) done.set(`${m.net}:${m.id}`, m);
    finish(m, hash);
  } finally { if (alive()) $('#go').disabled = false; }
}
function finish(m, input) {
  S.last = m;
  $('#progressPanel').hidden = true;
  const u = new URL(location.href); u.searchParams.set('tx', input); u.searchParams.set('net', m.net); history.replaceState(null, '', u);
  document.title = `${m.verdict.headline} · ${short(m.id, 8, 6)} · Transaction Autopsy`;
  render(m);
}

// ---- render ----------------------------------------------------------------------------------------------------
const ROUND_TITLE = { first: 'first attempt', rotation: 'new leader after a rejection', reproposal: 'new proposal after the appeal', retry: 'retry after a timeout', next: 'next attempt', unknown: 'round (start not in range)', 'validator-appeal': 'validator appeal: a fresh panel votes', 'leader-appeal': 'leader appeal: a new leader re-runs it', appeal: 'appeal: a fresh panel votes' };
const isAppeal = (r) => /appeal/.test(r.kind);
function roundNames(m) {
  let n = 0; let a = 0;
  return m.rounds.map((r) => (isAppeal(r) ? { short: `Appeal ${++a}`, long: `Appeal ${a}` } : { short: `Round ${++n}`, long: `Round ${n}` }));
}
function render(m) {
  const root = $('#result'); root.replaceChildren(); root.hidden = false;
  root.append(verdictCard(m), factsRow(m), callPanel(m));
  if (m.rounds.length > 1) root.append(roundStrip(m));
  root.append(timeline(m), h('div', { class: 'two' }, feesPanel(m), detailsPanel(m)));
  root.style.display = 'grid'; root.style.gap = '16px';
  $('#result').scrollIntoView({ block: 'start' });
}

function verdictCard(m) {
  const v = m.verdict; const t = txLink(m);
  const share = () => { const u = new URL(location.href); u.searchParams.set('tx', m.evmHash || m.id); u.searchParams.set('net', m.net); copy(u.toString(), 'Link copied'); };
  return h('section', { class: `panel ${TONES[v.tone] || ''}`, id: 'verdict', 'aria-labelledby': 'vh' },
    h('div', { class: 'vtop' }, h('div', { class: 'kicker' }, h('span', { text: 'Verdict' }), h('span', { class: 'tag', text: m.netName }), m.kind === 'deploy' ? h('span', { class: 'tag', text: 'deployment' }) : null)),
    h('h2', { class: 'vh', id: 'vh', text: v.headline }),
    h('p', { class: 'vt', text: v.text }),
    v.notes.length ? h('ul', { class: 'vnotes' }, v.notes.map((x) => h('li', { text: x }))) : null,
    v.links.length ? h('div', { class: 'vlinks' }, v.links.map((l) => h('a', { href: l.href, target: /^https?:/.test(l.href) ? '_blank' : null, rel: /^https?:/.test(l.href) ? 'noopener' : null, text: `${l.label} →` }))) : null,
    h('div', { class: 'vmeta' },
      h('span', { class: 'mono', title: m.id, text: `tx ${short(m.id, 10, 8)}` }), h('button', { class: 'icon-btn', type: 'button', onclick: () => copy(m.id, 'Transaction id copied') }, 'Copy id'),
      m.evmHash ? h('span', { title: m.evmHash }, 'from EVM tx ', h('a', { class: 'mono', href: `explorer.html#/tx/${m.evmHash}`, text: short(m.evmHash, 10, 6) })) : null,
      h('button', { class: 'icon-btn', type: 'button', onclick: share }, 'Copy share link'),
      h('button', { class: 'icon-btn', type: 'button', onclick: () => copy(textReport(m), 'Summary copied') }, 'Copy summary'),
      h('a', { href: t.href, target: t.ext ? '_blank' : null, rel: t.ext ? 'noopener' : null, text: `${t.label} →` })));
}

function factsRow(m) {
  const normal = m.rounds.filter((r) => !isAppeal(r)); const appeals = m.rounds.length - normal.length;
  const c = m.times.created;
  const fact = (k, v, s, title) => h('div', { class: 'fact', title }, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: v }), s ? h('div', { class: 's', text: s }) : null);
  const outcomeWord = { accepted: 'Accepted', undetermined: 'Undetermined', leader_timeout: 'Leader timeout', validators_timeout: 'Validators timeout', cancelled: 'Cancelled', pending: 'In progress' }[m.outcome] || m.outcome;
  const first = m.rounds[0];
  const fee = m.net === 'studionet'
    ? (m.fees.ratio != null ? fact('Fee', `${fmt(m.fees.ratio, 1)}×`, `one round's fee; ${A.baseUnits(m.fees.total)} base units in all`, `Execution fee ${m.fees.total} base units; one round = ${m.fees.oneRound} (first leader execution)`) : fact('Fee', m.fees.total === '0' ? 'none charged' : '–', m.fees.total === '0' ? 'no receipt was produced' : 'not in the record'))
    : fact('Work', `${m.fees.rounds} round${m.fees.rounds === 1 ? '' : 's'}`, `${m.fees.seats} validator seats`, m.fees.note);
  return h('section', { class: 'facts', 'aria-label': 'Key facts' },
    fact('Outcome', outcomeWord, [m.status, m.resultName].filter(Boolean).join(' · ')),
    fact('Rounds', String(normal.length), appeals ? `+ ${appeals} appeal round${appeals > 1 ? 's' : ''}` : 'no appeal'),
    fact('Decided', m.times.decided != null && c != null ? A.duration(m.times.decided - c) : '–', 'after submission'),
    fact('Final', m.times.finalized != null && c != null ? A.duration(m.times.finalized - c) : m.final ? '–' : 'not yet', m.times.finalized != null ? 'after submission' : m.final ? 'time not recorded' : 'appeal window open'),
    fee,
    fact('Committee', first ? `${first.seats} seats` : '–', m.initialValidators ? `${m.initialValidators} initial validators` : first?.leader ? `leader ${short(typeof first.leader === 'string' ? first.leader : first.leader.addr)}` : ''));
}

function callPanel(m) {
  const P = m.principles;
  const what = m.kind === 'deploy' ? 'Deployed a contract' : m.signature ? 'Called' : 'Sent a transaction';
  return h('section', { class: 'panel', 'aria-label': 'What the transaction did' },
    h('div', { class: 'call' },
      h('span', { class: 'muted small', text: what }),
      m.signature ? h('code', { title: m.args ? JSON.stringify(m.args) : null, text: m.signature }) : null,
      m.contract ? h('span', { class: 'small' }, m.kind === 'deploy' ? 'at ' : 'on ', m.net === 'studionet' ? addrLink(m.contract, m) : h('a', { class: 'mono', href: `contracts.html#/contract/${m.contract}`, title: m.contract, text: short(m.contract) })) : null,
      m.sender ? h('span', { class: 'small' }, 'sent by ', addrLink(m.sender, m)) : null,
      m.leaderOnly ? h('span', { class: 'tag t-warn', text: 'leader-only' }) : null),
    h('div', { class: 'small muted', style: 'margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center' },
      h('span', { text: 'Equivalence principle:' }),
      P == null ? h('span', { text: m.kind === 'deploy' ? 'not applicable to a deployment' : 'source not readable' })
        : (P.method || P.contract).length ? (P.method || P.contract).map((x) => h('span', { class: 'tag', text: x })) : h('span', { text: 'none found (deterministic code only)' }),
      P && P.method && P.method.length > 1 ? h('span', { text: `(all reachable from ${P.methodName}(); the one used depends on the call)` }) : null,
      P ? [P.llm ? h('span', { class: 'tag', text: 'LLM call' }) : null, P.web ? h('span', { class: 'tag', text: 'web read' }) : null] : null));
}

function voteBar(t) {
  const total = (t.agree || 0) + (t.disagree || 0) + (t.timeout || 0) + (t.idle || 0) + (t.other || 0);
  if (!total) return null;
  const seg = (n, tone) => (n ? h('span', { class: TONES[tone], style: `flex:${n};background:var(--tone)` }) : null);
  return h('div', { class: 'vbar', role: 'img', 'aria-label': A.tallyText(t) }, seg(t.agree, 'ok'), seg(t.disagree, 'bad'), seg(t.timeout, 'warn'), seg(t.other, 'bad'), seg(t.idle, 'muted'));
}
function roundStrip(m) {
  const nm = roundNames(m);
  const kids = [];
  m.rounds.forEach((r, i) => {
    if (i) kids.push(h('span', { class: 'rarrow', 'aria-hidden': 'true', text: '→' }));
    const leader = typeof r.leader === 'string' ? r.leader : r.leader?.addr;
    kids.push(h('button', { type: 'button', class: `rnode ${TONES[r.outcome.tone] || ''}`, onclick: () => document.getElementById(`round-${i}`)?.scrollIntoView({ block: 'start' }) },
      h('span', { class: 'rk', text: nm[i].short }), h('span', { class: 'rt', text: r.outcome.text }), h('span', { class: 'rv', text: leader ? `leader ${short(leader)}` : isAppeal(r) ? `panel of ${r.seats}` : '' }), voteBar(r.tally || {})));
  });
  return h('section', { class: 'panel', 'aria-label': 'Rounds at a glance' }, h('h2', { text: 'Rounds at a glance' }), h('p', { class: 'sub', text: 'Each card is one attempt or appeal, coloured by how it ended. Select one to jump to it below.' }), h('div', { class: 'rstrip' }, kids));
}

function outputBox(o, label) {
  if (!o || (!o.text && !o.status)) return null;
  const word = { return: 'returned', rollback: 'rolled back', contract_error: 'contract error', error: 'error', none: 'no result', no_leaders: 'no leaders' }[o.status] || o.status;
  const full = o.text || ''; const LIM = 320; let open = full.length <= LIM;
  const pre = h('pre', { text: open ? full : `${full.slice(0, LIM)}…` });
  const more = full.length > LIM ? h('button', { class: 'more', type: 'button', 'aria-expanded': 'false', onclick: () => { open = !open; pre.textContent = open ? full : `${full.slice(0, LIM)}…`; more.textContent = open ? 'Show less' : `Show all ${fmt(full.length)} characters`; more.setAttribute('aria-expanded', String(open)); } }, `Show all ${fmt(full.length)} characters`) : null;
  return h('div', { class: 'output' }, h('div', { class: 'ol' }, h('span', { text: `${label} · ${word}` }), full ? h('button', { class: 'more', type: 'button', style: 'margin:0', onclick: () => copy(full, 'Output copied') }, 'copy') : null), full ? pre : h('span', { class: 'muted small', text: 'empty' }), more);
}
function votesTable(m, step) {
  const studio = m.net === 'studionet';
  const head = studio ? ['Validator', 'Vote', 'Model label', 'Ran', 'Note'] : ['Validator', 'Vote', 'Block', 'Time'];
  const rows = step.votes.map((v) => {
    const tone = TONES[VOTE_TONE(v.vote)];
    const who = h('td', {}, addrLink(v.addr, m, { validator: true }), v.self ? h('span', { class: 'selfmark', title: studio ? "On Studio the leader also validates its own proposal; it counts as a seat" : 'This round\'s leader', text: studio ? "leader's own check" : 'leader' }) : null);
    const vote = h('td', {}, h('span', { class: `vote ${tone}`, text: voteLabel(v.vote) }));
    return studio ? h('tr', {}, who, vote, h('td', { title: v.provider ? `provider: ${v.provider}${v.fallback ? `; fallback: ${v.fallback}` : ''}` : null, class: 'mono small', text: v.model || '–' }), h('td', { class: 'num', text: v.ms ? A.duration(v.ms / 1000) : v.cancelled ? '–' : v.ms === 0 ? '0 s' : '–' }), h('td', { class: 'wrap small muted', text: v.note || '' }))
      : h('tr', {}, who, vote, h('td', { class: 'num' }, h('a', { href: `explorer.html#/block/${v.block}`, text: fmt(v.block) })), h('td', { class: 'small muted', text: clock(v.t) }));
  });
  return h('div', { class: 'votes scroll', tabindex: '0', role: 'region', 'aria-label': 'Votes, scrolls sideways' }, h('table', {}, h('thead', {}, h('tr', {}, head.map((x, i) => h('th', { class: (studio && i === 3) || (!studio && i === 2) ? 'num' : null, scope: 'col', text: x })))), h('tbody', {}, rows)));
}
function committeeList(m, list) {
  return h('details', { style: 'margin-top:6px' }, h('summary', { class: 'small', text: `Seated (${list.length})` }), h('div', { class: 'small', style: 'display:flex;flex-wrap:wrap;gap:4px 12px;padding:4px 0' }, list.map((a) => addrLink(a, m, { validator: true }))));
}
function timeline(m) {
  const nm = roundNames(m); const t0 = m.times.created ?? m.steps.find((s) => s.t != null)?.t ?? null;
  const ol = h('ol', { class: 'tl' }); let lastRound = null;
  for (const s of m.steps) {
    if (s.round != null && s.round !== lastRound) {
      const r = m.rounds[s.round]; lastRound = s.round;
      if (r) ol.append(h('li', { class: `rhead ${TONES[r.outcome.tone] || ''}` }, h('span', { class: 'node', 'aria-hidden': 'true', text: isAppeal(r) ? 'A' : String(nm.slice(0, s.round + 1).filter((x) => x.short.startsWith('Round')).length) }),
        h('div', { class: 'rh', id: `round-${s.round}` }, h('b', { text: nm[s.round].long }), h('span', { class: 'muted small', text: ROUND_TITLE[r.kind] || r.kind }), h('span', { class: 'small', text: `→ ${r.outcome.text}` }))));
    }
    const tone = TONES[s.tone] || '';
    const when = [s.t != null ? clock(s.t) : null, s.t != null && t0 != null && s.kind !== 'submitted' ? rel(s.t, t0) : null].filter(Boolean).join(' · ');
    const li = h('li', { class: tone }, h('span', { class: `node ${['decision', 'finalized', 'cancelled'].includes(s.kind) ? 'solid' : ''}`, 'aria-hidden': 'true' }),
      h('div', { class: 'st-head' }, h('span', { class: 'st-title', text: s.title }), when ? h('span', { class: 'st-time', text: when }) : null,
        s.block != null ? h('span', { class: 'st-time' }, 'block ', h('a', { href: `explorer.html#/block/${s.block}`, text: fmt(s.block) })) : null),
      s.text ? h('p', { class: 'st-text', text: s.text }) : null,
      s.who && !['reveals', 'commits'].includes(s.kind) ? h('div', { class: 'st-who' }, h('span', { text: s.kind === 'submitted' ? 'sender' : s.kind === 'appeal' ? 'appellant' : s.kind === 'payout' ? 'to' : s.kind === 'replace' ? 'new seat' : 'leader' }), addrLink(s.who, m, { validator: !['submitted', 'appeal', 'payout'].includes(s.kind) }),
        s.model ? h('span', { class: 'tag mono', title: s.provider ? `provider: ${s.provider}. A policy: label names a router policy, not the model that answered.` : null, text: s.model }) : null) : null,
      s.output ? outputBox(s.output, 'Leader output') : null,
      s.eq && s.eq.length && s.output && s.eq.some((e) => e.text !== s.output.text) ? s.eq.map((e) => outputBox(e, `Non-deterministic block ${e.block} (what validators compared)`)) : null,
      s.eq && s.eq.length && s.output && s.eq.every((e) => e.text === s.output.text) ? h('div', { class: 'small muted', style: 'margin-top:4px', text: 'This is also the non-deterministic block output the validators compared.' }) : null,
      s.votes ? votesTable(m, s) : null,
      s.committee && s.committee.length ? committeeList(m, s.committee) : null,
      s.commits ? h('details', { style: 'margin-top:6px' }, h('summary', { class: 'small', text: `Commits (${s.commits.length})` }), h('div', { class: 'small', style: 'display:grid;gap:2px;padding:4px 0' }, s.commits.map((c) => h('div', {}, addrLink(c.v, m, { validator: true }), ' ', h('span', { class: 'muted', text: `block ${fmt(c.b)}${c.t ? ` · ${clock(c.t)}` : ''}${c.last ? ' · last vote' : ''}` }))))) : null);
    ol.append(li);
  }
  return h('section', { class: 'panel', 'aria-labelledby': 'tlh' }, h('h2', { id: 'tlh', text: 'Timeline' }),
    h('p', { class: 'sub', text: m.net === 'studionet' ? "Times are Studio's own clock, shown in your time zone; + is time since submission." : 'Times are block timestamps in your time zone; + is time since submission. Each step links its block.' }), ol);
}

function feesPanel(m) {
  const f = m.fees; const box = h('section', { class: 'panel', 'aria-labelledby': 'fh' }, h('h2', { id: 'fh', text: m.net === 'studionet' ? 'Fees' : 'Work and bonds' }));
  if (m.net === 'studionet') {
    box.append(h('p', { class: 'sub', text: 'Base units as studionet reports them. One round = the receipt fee of the first leader execution; every extra execution costs about one more.' }));
    if (f.ratio != null) {
      const whole = Math.floor(f.ratio + 0.05); const rest = f.ratio - whole;
      box.append(h('div', { class: 'ratio', role: 'img', 'aria-label': `${fmt(f.ratio, 1)} times one round` }, Array.from({ length: Math.min(whole, 30) }, (_, k) => h('span', { text: `${k + 1}` })), rest > 0.05 ? h('span', { class: 'part', text: `+${fmt(rest, 1)}` }) : null));
    }
    box.append(h('dl', { class: 'kv' },
      h('dt', { text: 'Execution fee' }), h('dd', { title: f.total, text: f.total != null ? `${A.baseUnits(f.total)} base units` : '–' }),
      h('dt', { text: 'One round' }), h('dd', { title: f.oneRound, text: f.oneRound ? `${A.baseUnits(f.oneRound)} base units` : 'no leader receipt to measure' }),
      h('dt', { text: 'Relative cost' }), h('dd', { text: f.ratio != null ? `${fmt(f.ratio, 1)}× one round (${f.executions} leader execution${f.executions === 1 ? '' : 's'})` : '–' }),
      f.fundedRotations != null ? [h('dt', { text: 'Rotations funded' }), h('dd', { text: String(f.fundedRotations) })] : null));
    if (f.timeUnits.length) box.append(h('div', { class: 'scroll', style: 'margin-top:12px' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Settled round' }), h('th', { text: 'Rule' }), h('th', { class: 'num', text: 'Time units' }))), h('tbody', {}, f.timeUnits.map((x) => h('tr', {}, h('td', { text: x.outcome || `round ${x.round}` }), h('td', { class: 'mono small', text: x.rule || '' }), h('td', { class: 'num', text: fmt(x.units) })))))));
    if (f.bonds.length) box.append(h('dl', { class: 'kv' }, f.bonds.map((b) => [h('dt', { text: 'Appeal bond' }), h('dd', { text: `${fmt(Number(b.bond))} units${b.payout != null ? ` → ${b.settlement === 'forfeited' ? 'forfeited to the validators' : `${fmt(Number(b.payout))} paid back`}` : ''}` })])));
    for (const r of f.refundedAppeals) box.append(h('p', { class: 'small muted', text: `An appeal bond of ${fmt(Number(r.amount))} units was refunded: no appeal committee was available.` }));
    box.append(h('p', { class: 'small' }, h('a', { href: A.LINKS.feeLab.href, target: '_blank', rel: 'noopener', text: `${A.LINKS.feeLab.label} →` })));
  } else {
    box.append(h('p', { class: 'sub', text: f.note }));
    box.append(h('dl', { class: 'kv' }, h('dt', { text: 'Rounds' }), h('dd', { text: `${f.rounds} (${f.proposals} proposal${f.proposals === 1 ? '' : 's'}, ${f.appealRounds} appeal${f.appealRounds === 1 ? '' : 's'})` }),
      h('dt', { text: 'Relative work' }), h('dd', { text: f.rounds ? `${f.rounds}× one round` : '–' }), h('dt', { text: 'Validator seats' }), h('dd', { text: String(f.seats) }),
      f.bonds.map((b) => [h('dt', { text: 'Appeal bond' }), h('dd', { title: b.bond, text: `${A.baseUnits(b.bond)} base units${b.payout != null ? ` → ${A.baseUnits(b.payout)} returned` : ''}` })])));
  }
  return box;
}
function detailsPanel(m) {
  const download = () => { const b = new Blob([JSON.stringify(m, null, 1)], { type: 'application/json' }); const a = h('a', { href: URL.createObjectURL(b), download: `autopsy-${m.net}-${m.id.slice(0, 12)}.json` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  const st = m.net === 'studionet' ? studioRpc.stats : chainRpc.stats;
  return h('section', { class: 'panel', 'aria-labelledby': 'dh' }, h('h2', { id: 'dh', text: 'Data read' }),
    h('dl', { class: 'kv' },
      h('dt', { text: 'Network' }), h('dd', { text: m.net === 'studionet' ? 'Studionet (chain 61999)' : `${m.netName} (chain 4221)` }),
      h('dt', { text: 'Transaction id' }), h('dd', { class: 'mono small', text: m.id }),
      m.evmHash ? [h('dt', { text: 'Looked up from' }), h('dd', { class: 'mono small', text: `EVM tx ${m.evmHash}` })] : null,
      m.blocks ? [h('dt', { text: 'Blocks read' }), h('dd', { text: m.blocks.scanned ? `${fmt(m.blocks.scanned.from)} to ${fmt(m.blocks.scanned.to)} (head ${fmt(m.blocks.head)})` : '–' })] : null,
      h('dt', { text: 'Requests' }), h('dd', { text: `${st.requests} to this network in this visit${st.retries ? `, ${st.retries} retried` : ''}` }),
      m.readAt ? [h('dt', { text: 'Read at' }), h('dd', { text: clock(m.readAt) })] : null),
    m.gaps.length ? [h('h2', { style: 'margin-top:14px;font-size:14px', text: 'Gaps' }), h('ul', { class: 'gaps' }, m.gaps.map((g) => h('li', { text: g })))] : h('p', { class: 'small muted', style: 'margin-top:12px', text: 'No gaps: every step above comes straight from the data read.' }),
    h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:12px' }, h('button', { type: 'button', class: 'icon-btn', onclick: download }, 'Download autopsy JSON'), h('button', { type: 'button', class: 'icon-btn', onclick: () => copy(textReport(m), 'Summary copied') }, 'Copy text summary')));
}

/** Plain-text autopsy for chats and issues. */
function textReport(m) {
  const t0 = m.times.created; const lines = [`Transaction Autopsy: ${m.netName} ${m.id}`, '', `${m.verdict.headline}. ${m.verdict.text}`, ...m.verdict.notes.map((x) => `- ${x}`), '', 'Timeline:'];
  const nm = roundNames(m); let last = null;
  for (const s of m.steps) {
    if (s.round != null && s.round !== last && m.rounds[s.round]) { last = s.round; lines.push(`${nm[s.round].long} (${ROUND_TITLE[m.rounds[s.round].kind] || ''})`); }
    lines.push(`  ${s.t != null && t0 != null ? `${rel(s.t, t0) || '+0'} ` : s.block != null ? `block ${s.block} ` : ''}${s.title}: ${s.text}`.replace(/\s+$/, ''));
  }
  const u = new URL(location.href); u.searchParams.set('tx', m.evmHash || m.id); u.searchParams.set('net', m.net);
  lines.push('', u.toString());
  return lines.join('\n');
}

// ---- theme and start ----------------------------------------------------------------------------------------------
$('#theme').addEventListener('click', () => { const root = document.documentElement; const light = root.classList.contains('light') || (!root.classList.contains('dark') && matchMedia('(prefers-color-scheme: light)').matches); root.classList.toggle('light', !light); root.classList.toggle('dark', light); try { localStorage.setItem('theme', light ? 'dark' : 'light'); } catch { /* ignore */ } });
try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.classList.add(t); } catch { /* ignore */ }
if (qs.get('rpc')) $('#rpcName').textContent = new URL(CHAIN_RPC).host;
drawNet(); drawExamples();
const start = qs.get('tx');
if (start) { const p = A.parseInput(start); $('#q').value = start; if (p.hash) run(p.hash, choice !== 'auto' ? choice : p.net || 'auto'); else showError('Check the hash', p.error); } else $('#q').focus();
