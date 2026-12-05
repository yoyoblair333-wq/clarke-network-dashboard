// Protocol Change Explorer: browser entry. Decoding, state comparison, timeline flags, watched items and hypotheses
// live in ./protocol-changes/core.mjs and ./protocol-changes/decode.mjs (unit-tested in node); this file reads the
// chain through the shared paced client and draws the page. Same loading pattern as penalties.js.
import * as M from './protocol-changes/core.mjs';

const qs = new URLSearchParams(location.search);
const RPC_URL = qs.get('rpc') || M.DEFAULT_RPC;
const CACHE_KEY = 'protocol-changes-cache-v1';
const PREF_KEY = 'protocol-changes-prefs';
const REFRESH_MS = 300000;
const TS_BUDGET = 80;

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return e; } },
};
const prefs = store.get(PREF_KEY, {}) || {};
let net = M.NETS[qs.get('net')] ? qs.get('net') : M.NETS[prefs.net] ? prefs.net : 'clarke';
let view = ['all', 'after', 'flags'].includes(qs.get('show')) ? qs.get('show') : 'all';

const S = { version: M.VERSION, abiCommit: M.SOURCE_COMMIT, rpc: RPC_URL, state: 'init', phase: 'starting', progress: null, head: null, headTime: null,
  counts: { rawLogs: 0, decoded: 0, skipped: 0, unknown: 0 }, skippedWhy: {}, errors: [], lastOkAt: null, stateReadAt: {} };
window.__protocol = S;
const fail = (where, e) => { const m = `${where}: ${e?.message || e}`; S.errors.push({ at: new Date().toISOString(), where, message: String(e?.message || e) }); if (S.errors.length > 50) S.errors.shift(); console.warn('[protocol]', m); return m; };
const rpc = M.createRpc({ url: RPC_URL });

let events = []; let unknown = []; let hi = null; let time = new M.TimeIndex();
const heads = { clarke: {}, bradbury: {} }; // dep -> state object for core.analyse
const slotScan = { clarke: { addrs: [], hi: null }, bradbury: { addrs: [], hi: null } };
let busy = false; let runId = 0; let A = null;

// ---- DOM helpers (chain strings only go through textContent) ----
const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const fmt = (n) => (n == null || !Number.isFinite(Number(n)) ? '–' : Number(n).toLocaleString());
const short = (a, x = 6, y = 4) => (a ? `${a.slice(0, x)}…${a.slice(-y)}` : '–');
const clock = (ts) => (ts == null ? '–' : new Date(ts * 1000).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }));
function ago(ms) { if (ms == null) return '–'; const x = Math.max(0, Math.round(ms / 1000)); if (x < 90) return `${x} s ago`; if (x < 5400) return `${Math.round(x / 60)} min ago`; return `${(x / 3600).toFixed(1)} h ago`; }
const tag = (cls, text, title) => h('span', { class: `tag ${cls}`, title: title || null, text });
const td = (v, cls) => h('td', { class: cls || null }, v);
const empty = (tb, cols, text) => tb.replaceChildren(h('tr', {}, h('td', { colspan: cols, class: 'muted', text })));
const evmLink = (x) => (x ? h('a', { class: 'mono small', href: `explorer.html#/tx/${x}`, title: `EVM transaction ${x}`, text: short(x, 10, 4) }) : '–');
const deployer = () => M.deployerOf(net);
/** An address with its book name (or "deployer" / "Governance"), linked to the explorer. */
function addr(a, dep = net) {
  if (!a) return h('span', { class: 'muted', text: '–' });
  if (a === M.ZERO) return h('span', { class: 'muted mono', text: 'zero address' });
  const name = a === M.deployerOf(dep) ? 'deployer' : M.nameOf(dep, a);
  return h('span', {}, name ? h('b', { text: name }) : null, name ? ' ' : null, h('a', { class: 'mono small', href: `explorer.html#/address/${a}`, title: a, text: short(a) }));
}
const SEV_TAG = { ok: 'fin', amber: 'warn', red: 'bad', none: 'unk' };
const resultTag = (r) => tag(SEV_TAG[M.SEVERITY[r] || (r === 'paused' || r === 'drift' ? 'red' : r === 'not paused' ? 'ok' : r.startsWith('differs') ? 'amber' : 'none')], r);

// ---- chain reads ----
function loadCache() {
  const c = M.unpackCache(store.get(CACHE_KEY)); if (!c) return false;
  events = c.events; unknown = c.unknown || []; hi = c.hi; time = new M.TimeIndex(c.time || []);
  for (const dep of M.DEP_KEYS) { if (c.heads?.[dep]) heads[dep] = c.heads[dep]; if (c.slotScan?.[dep]) slotScan[dep] = c.slotScan[dep]; for (const a of slotScan[dep].addrs) M.registerSlotAdmin(dep, a, (c.slotKeys || {})[a] || 'proxy'); }
  return true;
}
function saveCache() {
  const slotKeys = {}; for (const dep of M.DEP_KEYS) for (const a of M.slotAdmins(dep)) slotKeys[a] = M.EMITTERS[a].proxyKey;
  const r = store.set(CACHE_KEY, M.packCache({ events, unknown, hi, time: time.toJSON(), heads, slotScan, slotKeys, savedAt: Date.now() }));
  if (r !== true) fail('cache', r);
}
function ingest(logs) {
  S.counts.rawLogs += logs.length; const out = [];
  for (const l of logs) {
    const r = M.decodeLogWhy(l);
    if (r.unknown) { if (!unknown.some((u) => u.b === r.unknown.b && u.i === r.unknown.i)) unknown.push(r.unknown); S.counts.unknown++; continue; }
    if (!r.ev) { S.counts.skipped++; S.skippedWhy[r.why] = (S.skippedWhy[r.why] || 0) + 1; continue; }
    if (r.ev.ts != null) time.set(r.ev.b, r.ev.ts); out.push(r.ev);
  }
  S.counts.decoded += out.length; M.mergeEvents(events, out);
}
async function blockTime(n) {
  const k = time.exact(n); if (k != null) return k;
  const b = await rpc.call('eth_getBlockByNumber', [M.hex(n), false]); const ts = b && parseInt(b.timestamp, 16);
  if (!Number.isFinite(ts)) throw new Error(`block ${n}: no timestamp`); time.set(n, ts); return ts;
}
function setPhase(p, progress) { S.phase = p; S.progress = progress ?? null; renderFresh(); }
async function scan(from, to, filter, label) {
  if (from > to || !filter.address.length) return;
  setPhase(label, 0);
  await M.scanRange(rpc, { from, to, filter, onChunk: ({ to: b, logs }) => { ingest(logs); setPhase(label, Math.min(99, Math.round((100 * (b - from)) / Math.max(1, to - from)))); } });
}
async function readState(dep, alive) {
  const st = {}; const reqs = M.stateRequests(dep); let n = 0;
  for (const r of reqs) {
    if (!alive()) return;
    try { const v = M.applyAnswer(st, r, await rpc.call(r.method, r.params)); if (v === undefined) fail(r.id, 'unexpected answer'); } catch (e) { fail(r.id, e); }
    if (++n % 8 === 0) { heads[dep] = { ...heads[dep], ...st }; setPhase(`reading the state of ${M.NETS[dep].name}`, Math.round((100 * n) / reqs.length)); render(); }
  }
  // admins found in admin slots and not in the book (all of Bradbury's): owner() and a log pass for each
  const found = [];
  for (const p of M.DEPLOYMENTS[dep].proxies) { const a = st.proxies?.[p.address]?.admin; if (a && a !== M.ZERO && !M.DEPLOYMENTS[dep].admins.some((x) => x.address === a)) { M.registerSlotAdmin(dep, a, p.key); found.push(a); } }
  for (const a of [...new Set(found)]) {
    if (!alive()) return;
    const r = { id: `owner.${a}`, kind: 'owner', addr: a, method: 'eth_call', params: [{ to: a, data: M.VIEW_SELECTOR.owner }, 'latest'] };
    try { M.applyAnswer(st, r, await rpc.call(r.method, r.params)); } catch (e) { fail(r.id, e); }
  }
  heads[dep] = st; S.stateReadAt[dep] = Date.now();
}
async function runChain(id) {
  const alive = () => id === runId;
  setPhase('reading the chain head');
  const head = parseInt(await rpc.call('eth_blockNumber'), 16);
  if (!Number.isFinite(head)) throw new Error('eth_blockNumber: unexpected answer');
  S.head = head; S.headTime = await blockTime(head); S.lastOkAt = Date.now();
  if (hi != null && head < hi) { events = []; unknown = []; hi = null; }
  await scan(hi == null ? M.SCAN_FROM : hi + 1, head, M.logFilter(), 'scanning protocol events since creation'); hi = head; render(); saveCache();
  if (!alive()) return;
  await readState(net, alive); if (!alive()) return; render(); saveCache();
  const want = M.slotAdmins(net).sort(); const ss = slotScan[net];
  if (want.length) {
    const fresh = want.join() !== ss.addrs.join();
    await scan(fresh || ss.hi == null ? M.SCAN_FROM : ss.hi + 1, head, M.slotAdminFilter(net), 'reading the admins found in slots');
    slotScan[net] = { addrs: want, hi: head }; render(); saveCache();
  }
  const need = [...new Set(events.filter((e) => e.dep === net && e.ts == null && !time.has(e.b)).map((e) => e.b))].sort((x, y) => y - x).slice(0, TS_BUDGET);
  for (const b of need) { if (!alive()) return; try { await blockTime(b); } catch (e) { fail('blockTime', e); break; } }
  if (need.length) saveCache();
}
async function run() {
  if (busy) return; busy = true; const id = ++runId; $('#err').hidden = true; if (S.state !== 'ready') S.state = 'loading';
  try { await runChain(id); S.state = 'ready'; setPhase('idle'); render(); } catch (e) {
    const msg = fail('run', e); S.state = 'error'; const box = $('#err'); box.hidden = false;
    box.textContent = `${e?.rateLimited ? 'The public RPC is rate-limiting this browser.' : 'The RPC did not answer.'} Showing whatever was already loaded; it retries on the next refresh. (${msg})`;
    setPhase('error'); render();
  } finally { busy = false; renderFresh(); }
}

// ---- rendering ----
let lastRender = 0; let timer = null;
function render() {
  const now = Date.now(); if (now - lastRender < 300) { clearTimeout(timer); timer = setTimeout(render, 330); return; } lastRender = now;
  const withTs = events.map((x) => (x.ts == null && time.exact(x.b) != null ? { ...x, ts: time.exact(x.b) } : x));
  A = M.analyse(withTs, { dep: net, state: heads[net] || {}, unknown });
  S.summary = { dep: net, counts: A.counts, hypotheses: Object.fromEntries(Object.entries(A.hypotheses).map(([k, v]) => [k, v.verdict])), watched: Object.fromEntries(Object.entries(A.watched).map(([k, v]) => [k, v.status])), seal: A.seal ? A.seal.b : null };
  if (S.state === 'init' && events.length) S.state = 'cached';
  renderKpis(); renderReading(); renderWatched(); renderTimeline(); renderState(); renderFacts(); renderAdmins(); renderSources(); renderFresh();
}
function renderFresh() {
  const pill = $('#pill'); let cls = 'loading'; let label = 'Loading';
  if (S.phase === 'error') { cls = 'stale'; label = 'RPC error'; } else if (busy && S.phase !== 'idle') label = S.state === 'ready' ? 'Updating' : 'Loading';
  else if (S.state === 'ready') { cls = 'live'; label = 'Live'; } else if (S.state === 'cached') { cls = 'stale'; label = 'Saved copy'; }
  pill.className = `pill ${cls}`; $('#pillText').textContent = label;
  const d = $('#fDetail'); d.textContent = '';
  const item = (k, v) => d.append(h('span', {}, `${k} `, h('b', { text: v })), ' · ');
  if (S.head != null) item('Head block', fmt(S.head));
  if (heads[net]?.epoch != null) item('Epoch', fmt(heads[net].epoch));
  if (S.lastOkAt) item('Last answer', ago(Date.now() - S.lastOkAt));
  item('Requests', fmt(rpc.stats.requests));
  d.append(busy && S.phase !== 'idle' ? `Now: ${S.phase}` : `Auto-refresh every ${REFRESH_MS / 60000} min`);
  const fp = $('#fProg'); const show = busy && S.progress != null; fp.hidden = !show; if (show) { $('#prog').value = S.progress; $('#progText').textContent = `${S.progress}%`; }
  $('#covered').textContent = hi == null ? 'Nothing scanned yet.' : `Blocks ${fmt(M.SCAN_FROM)} to ${fmt(hi)} scanned for the 15 watched events on ${fmt(M.logFilter().address.length)} contracts of both deployments: ${fmt(events.length)} decoded${S.counts.skipped ? `, ${fmt(S.counts.skipped)} skipped as not ours` : ''}${unknown.length ? `, ${fmt(unknown.length)} from unknown addresses` : ''}. State of ${M.NETS[net].name} ${S.stateReadAt[net] ? `read ${ago(Date.now() - S.stateReadAt[net])}` : heads[net]?.epoch != null ? 'from the saved copy' : 'not read yet'}.`;
}
function kpi(k, v, sub, cls) { return h('div', { class: `kpi${cls ? ` ${cls}` : ''}` }, h('div', { class: 'k', text: k }), h('div', { class: 'v' }, v), h('div', { class: 's', text: sub })); }
function renderKpis() {
  const c = A.counts; const notDep = A.admins.filter((a) => a.isDeployer === false).length; const ownersRead = A.admins.filter((a) => a.owner).length;
  const p4 = A.facts.filter((f) => f.rule === 'P4'); const p5 = A.facts.filter((f) => f.rule === 'P5');
  $('#kpis').replaceChildren(
    kpi('Changes after sealing', fmt(c.afterSealing), A.seal ? `${c.upgrades} upgrades · ${c.facetSwaps} facet · ${c.bookChanges} address book · ${c.ownership} ownership/role · ${c.pauses} pause` : 'sealing event not scanned yet', c.flags ? 'alert' : null),
    kpi('Implementation slots', `${fmt(c.implRead)}/${fmt(c.proxies)}`, `read · ${c.implDrift} drift · ${c.implExplained} explained by a logged upgrade`, c.implDrift ? 'alert' : null),
    kpi('ProxyAdmin owners', `${fmt(ownersRead)}/${fmt(A.admins.length)}`, `read · ${notDep} not the deployer`),
    kpi('Address book', p4.some((f) => f.result === 'drift') ? 'drift' : p4.every((f) => f.result === 'unchanged') ? 'sealed' : 'not read', `isSealed and manifest commitment against the README${net === 'clarke' ? ', pause binding against the book' : ''}`, p4.some((f) => f.result === 'drift') ? 'alert' : null),
    kpi('Pause', p5.some((f) => f.result === 'paused') ? 'paused' : p5.every((f) => f.result === 'not paused') ? 'not paused' : 'not read', p5.map((f) => f.what.replace('.paused()', '')).join(' · '), p5.some((f) => f.result === 'paused') ? 'alert' : null),
    kpi('Unknown-address upgrades', fmt(unknown.length), 'ERC-1967 events from addresses in neither book (listed in Sources)'),
  );
}
function renderReading() {
  const box = $('#reading'); box.textContent = '';
  const H = A.hypotheses; const held = Object.values(H).some((x) => x.verdict === 'fails');
  box.className = `reading${held ? ' held' : ''}`;
  box.append(h('p', {}, h('b', { text: `${M.NETS[net].name}: ` }), M.reading(A)));
  const ul = h('ul', { class: 'hyp' });
  for (const [k, x] of Object.entries(H)) {
    const t = x.verdict === 'holds' || x.verdict === 'holds so far' ? 'fin' : x.verdict === 'fails' ? 'bad' : 'unk';
    ul.append(h('li', {}, h('b', { text: `${k}${x.preregistered ? '' : ' (reference, not pre-registered for this deployment)'}: ` }), x.text, ' ', tag(t, x.verdict),
      k === 'H1' ? h('span', { class: 'small muted', text: ` ${x.read} of ${x.total} slots read${x.drift.length ? `; drift: ${x.drift.join(', ')}` : ''}` }) : null,
      k === 'H2' && x.by ? h('span', { class: 'small' }, ' · ', evmLink(x.by.h)) : null));
  }
  box.append(ul);
}
function renderWatched() {
  const box = $('#watched'); box.textContent = '';
  if (!Object.keys(A.watched).length) { box.append(h('p', { class: 'muted', text: `No upgrade or handoff is announced for ${M.NETS[net].name} (bradbury-phase-3/README.md: "Governance: not deployed"). The timeline and the state checks still apply.` })); return; }
  const W1 = A.watched.W1; const W2 = A.watched.W2;
  const card = (w, body) => h('div', { class: `watch ${w.status === 'done' ? 'done' : w.status === 'started' ? 'started' : ''}` }, h('div', {}, tag(w.status === 'done' ? 'fin' : w.status === 'started' ? 'warn' : 'unk', w.status), ' ', h('b', { text: w.title })), body, h('div', { class: 'small muted', text: `Source: genlayer-networks ${M.SOURCE_COMMIT.slice(0, 7)} ${w.src}` }));
  box.append(card(W1, h('p', { class: 'small' }, `Reserve proxy `, addr(M.DEPLOYMENTS.clarke.reserve.proxy, 'clarke'), ` holds `, W1.slot ? addr(W1.slot, 'clarke') : 'not read yet', ` · placeholder `, h('span', { class: 'mono small', text: short(W1.placeholder) }),
    W1.by ? h('span', {}, ' · upgraded at block ', fmt(W1.by.b), ' ', evmLink(W1.by.h)) : W1.status === 'pending' ? ' · the README\'s "later" has not happened yet' : '')));
  const b2 = h('div', { class: 'small' });
  b2.append(h('p', { style: 'margin:4px 0' }, `Clarke epoch at the head: `, h('b', { text: W2.epoch == null ? 'not read' : String(W2.epoch) }), ` (handoff not before epoch ${W2.handoffEpoch}) · ${W2.ownersRead} of ${W2.owned} handoff contracts' owners read (every ProxyAdmin, AddressManager, GovernancePause) · ${W2.notDeployer.length} not owned by the deployer`));
  for (const m of W2.moves) b2.append(h('p', { style: 'margin:4px 0' }, `${m.contract} moved to `, addr(m.to, 'clarke'), m.toName === 'Governance' ? ' (the book\'s Governance contract)' : '', ` · block ${fmt(m.ev.b)} `, evmLink(m.ev.h), ` · ${m.when}`));
  for (const s of W2.starts) b2.append(h('p', { style: 'margin:4px 0' }, `Two-step transfer started on ${M.nameOf('clarke', s.at) || s.key} to `, addr(s.args.newOwner, 'clarke'), ` · block ${fmt(s.b)} `, evmLink(s.h)));
  if (!W2.moves.length && W2.notDeployer.length) for (const x of W2.notDeployer.slice(0, 10)) b2.append(h('p', { style: 'margin:4px 0' }, `${x.contract} is owned by `, addr(x.owner, 'clarke'), ' at the head (no transfer event in the scan)'));
  box.append(card(W2, b2));
}
function valueCell(r) {
  const parts = [];
  if (r.old !== null && r.old !== undefined && r.ev.e !== 'Initialized') parts.push(h('span', {}, typeof r.old === 'string' && r.old.startsWith('0x') && r.old.length === 42 ? addr(r.old) : String(r.old)), ' → ');
  if (r.new != null) parts.push(typeof r.new === 'string' && r.new.startsWith('0x') && r.new.length === 42 ? addr(r.new) : h('span', { class: 'mono small', text: String(r.new).length > 20 ? short(String(r.new), 10, 6) : String(r.new) }));
  if (r.ev.e === 'FacetSet') parts.push(h('div', { class: 'small muted mono', text: `selector ${r.selector}` }));
  if (r.ev.e === 'RoleGranted' || r.ev.e === 'RoleRevoked') parts.push(h('div', { class: 'small muted' }, `role `, h('span', { class: 'mono', text: short(r.role, 10, 6) }), ' · by ', addr(r.sender)));
  if (r.ev.e === 'AddressUpdated') parts.push(h('div', { class: 'small muted' }, `key hash `, h('span', { class: 'mono', text: short(r.keyHash, 10, 6) }), r.bookValue ? h('span', {}, ' · book value ', addr(r.bookValue)) : ''));
  if (r.ev.e === 'ProtocolSealed') parts.push(h('div', { class: 'small' }, r.matchesReadme ? tag('fin', 'matches the README commitment') : tag('bad', 'differs from the README commitment')));
  if (r.ev.e === 'ProtocolPauseBound') parts.push(h('div', { class: 'small' }, r.matchesBook ? tag('fin', 'the book\'s GovernancePause') : tag('warn', 'not the book\'s GovernancePause')));
  if (r.pairedWith) parts.push(h('div', { class: 'small muted', text: `accepts the transfer started at block ${fmt(r.pairedWith.b)}` }));
  return h('span', {}, ...parts);
}
function renderTimeline() {
  const rows = A.rows.filter((r) => (view === 'all' ? true : view === 'after' ? r.phase === 'after' : !!r.flag));
  $('#tlsub').textContent = `${fmt(A.rows.length)} events on ${M.NETS[net].name} since block ${fmt(M.SCAN_FROM)}, newest first. ${A.seal ? `Setup ends at the first ProtocolSealed, block ${fmt(A.seal.b)}; events after it are judged (F1–F5).` : 'The sealing event is not in the scanned blocks, so no event is judged as after sealing.'}`;
  for (const b of document.querySelectorAll('#tlview button')) b.setAttribute('aria-pressed', String(b.dataset.v === view));
  const tb = $('#tlrows');
  if (!rows.length) return empty(tb, 6, view === 'all' ? 'No watched event in the scanned blocks yet.' : 'Nothing has changed since sealing. That is a reading: the value of this view is the day something does change.');
  tb.replaceChildren(...rows.slice(0, 400).map((r) => h('tr', { class: r.sev === 'red' ? 'sevred' : r.sev === 'amber' ? 'sevamber' : null },
    td(h('span', {}, h('span', { title: `block ${r.ev.b}`, text: clock(r.ev.ts ?? time.estimate(r.ev.b)) }), h('div', { class: 'small muted' }, `block ${fmt(r.ev.b)} `, evmLink(r.ev.h)))),
    td(h('span', {}, h('b', { text: M.nameOf(net, r.ev.at) || r.ev.key }), h('div', { class: 'small muted' }, r.ev.role === 'admin-slot' ? 'admin from slot' : r.ev.role, ' ', h('span', { class: 'mono', text: short(r.ev.at) })))),
    td(h('span', {}, h('code', { class: 'small', text: r.ev.e }), h('div', { class: 'small', text: r.what }))),
    td(valueCell(r), 'wrap'),
    td(r.phase === 'setup' ? tag('unk', 'setup') : r.phase === 'after' ? tag('acc', 'after sealing') : tag('unk', 'boundary unknown')),
    td(r.flag ? tag(r.sev === 'red' ? 'bad' : 'warn', `${r.flag} ${M.RULES[r.flag].title}`) : h('span', { class: 'muted', text: '–' })))));
}
function slotCell(j) {
  const kids = [resultTag(j.result)];
  if (j.slot) kids.push(h('div', { class: 'small' }, 'slot ', addr(j.slot)));
  if (j.by) kids.push(h('div', { class: 'small muted' }, `${j.byCreation ? 'set at creation' : 'logged'} at block ${fmt(j.by.b)} `, evmLink(j.by.h)));
  if (j.changes?.length && j.result !== 'changed by a logged upgrade') kids.push(h('div', { class: 'small muted', text: `${j.changes.length} change${j.changes.length === 1 ? '' : 's'} after creation` }));
  if (j.others?.length) kids.push(h('div', { class: 'small muted', text: `${j.match?.length ? 'other book entry at this address' : 'book'}: ${j.others.map((o) => `${o.key} ${short(o.value)}`).join(', ')}` }));
  if (j.slot === M.ZERO && j.result === 'no book entry') kids.push(h('div', { class: 'small muted', text: 'zero: not a transparent proxy (no ProxyAdmin)' }));
  return h('span', {}, ...kids);
}
function renderState() {
  const tb = $('#strows'); const order = { drift: 0, 'changed by a logged upgrade': 1, 'matches book, upgraded since creation': 2 };
  const rows = [...A.proxies].sort((x, y) => (order[x.impl.result] ?? 3) - (order[y.impl.result] ?? 3) || (order[x.admin.result] ?? 3) - (order[y.admin.result] ?? 3) || x.key.localeCompare(y.key));
  $('#stsub').textContent = `${A.proxies.length} proxy addresses in the ${M.DEPLOYMENTS[net].folder} book (keys at one address are one proxy). Rows that differ from the book come first.`;
  tb.replaceChildren(...rows.map((p) => h('tr', {},
    td(h('span', {}, h('b', { text: p.key }), p.keys.length > 1 ? h('div', { class: 'small muted', text: `= ${p.keys.slice(1).join(', ')}` }) : null, h('div', {}, h('a', { class: 'mono small', href: `explorer.html#/address/${p.address}`, title: p.address, text: short(p.address) })))),
    td(slotCell(p.impl), 'wrap'), td(slotCell(p.admin), 'wrap'),
    td(p.adminOwner ? addr(p.adminOwner) : h('span', { class: 'muted', text: p.adminAddr ? 'not read' : '–' })),
    td(fmt(p.events), 'num'))));
}
function renderFacts() {
  const dl = h('dl', { class: 'facts' }); const box = $('#facts'); box.textContent = '';
  for (const f of A.facts) dl.append(h('dt', {}, h('code', { text: f.what }), h('div', { class: 'small muted', text: f.want == null ? f.src : `want ${typeof f.want === 'string' ? short(f.want, 10, 6) : f.want} (${f.src})` })),
    h('dd', {}, f.read == null ? '' : h('span', { class: 'mono small', text: typeof f.read === 'string' ? short(f.read, 10, 6) : String(f.read) }), ' ', resultTag(f.result)));
  for (const b of A.beacons) dl.append(h('dt', {}, h('code', { text: `${b.key}.implementation()` }), h('div', { class: 'small muted', text: b.blueprint ? `book ${b.blueprint.key} ${short(b.blueprint.address)} (pairing read from the names)` : 'no book entry' })),
    h('dd', {}, b.read ? h('span', { class: 'mono small', text: short(b.read) }) : '', ' ', resultTag(b.result)));
  box.append(dl);
}
function renderAdmins() {
  const tb = $('#adrows'); const rows = [...A.admins].sort((x, y) => (x.isDeployer === false ? 0 : 1) - (y.isDeployer === false ? 0 : 1) || x.keys[0].localeCompare(y.keys[0]));
  if (!rows.length) return empty(tb, 3, net === 'bradbury' ? 'Bradbury\'s book has no ProxyAdmin keys: admins appear here once their proxies\' admin slots have been read.' : 'No ProxyAdmins.');
  tb.replaceChildren(...rows.map((a) => h('tr', {}, td(h('span', {}, h('b', { text: a.keys.join(' = ') }), a.fromSlot ? h('div', { class: 'small muted', text: 'found in an admin slot, not in the book' }) : null)), td(h('a', { class: 'mono small', href: `explorer.html#/address/${a.address}`, title: a.address, text: short(a.address) })),
    td(a.owner ? h('span', {}, addr(a.owner), a.isDeployer ? '' : ' ', a.isDeployer ? '' : tag('warn', 'not the deployer')) : h('span', { class: 'muted', text: 'not read' })))));
}
function renderSources() {
  const box = $('#srcList'); box.textContent = ''; const d = M.DEPLOYMENTS[net];
  box.append(h('p', {}, `Books and events: genlayer-networks ${M.SOURCE_COMMIT.slice(0, 7)}, ${d.folder}/testnet_deployments.json (${Object.keys(d.book).length} keys) and ${d.folder}/abi. Deployer and owner `, h('span', { class: 'mono', text: d.readme.deployer.address }), ` (${d.folder}/README.md:${d.readme.deployer.line}).`));
  box.append(h('p', { text: 'Log scan (both deployments, every book address with a role, the 15 watched topics), split into ranges by the shared scanner; the same request for the whole range:' }));
  box.append(h('pre', { class: 'req', text: M.curlOf(RPC_URL, M.logsRequest(M.SCAN_FROM, hi ?? M.SCAN_FROM, M.logFilter())) }));
  if (M.slotAdmins(net).length) box.append(h('p', { text: `Second pass: OwnershipTransferred from the ${M.slotAdmins(net).length} admins found in slots.` }), h('pre', { class: 'req', text: M.curlOf(RPC_URL, M.logsRequest(M.SCAN_FROM, hi ?? M.SCAN_FROM, M.slotAdminFilter(net))) }));
  const reqs = M.stateRequests(net);
  box.append(h('p', { text: `State reads (${reqs.length} requests, one at a time, 250 ms apart). Examples:` }));
  for (const k of ['am.isSealed', 'am.commitment', 'paused.FeeManager', `impl.${d.staking}`, `admin.${d.staking}`]) { const r = reqs.find((x) => x.id === k); if (r) box.append(h('pre', { class: 'req', text: M.curlOf(RPC_URL, r) })); }
  if (unknown.length) {
    box.append(h('h3', { text: 'Unknown addresses (never joined to a book key)' }));
    for (const u of unknown.slice(-50).reverse()) box.append(h('p', { class: 'small' }, h('code', { text: u.e }), ' from ', h('span', { class: 'mono', text: u.at }), ` · ${Object.entries(u.args).map(([k, v]) => `${k} ${v}`).join(', ')} · block ${fmt(u.b)} `, evmLink(u.h)));
  }
  if (S.counts.skipped) box.append(h('p', { class: 'muted', text: `Skipped logs: ${Object.entries(S.skippedWhy).map(([k, v]) => `${v} × ${k}`).join('; ')}` }));
  if (S.errors.length) box.append(h('p', { class: 'muted', text: `Errors: ${S.errors.slice(-5).map((e) => `${e.where}: ${e.message}`).join('; ')}` }));
}

// ---- controls ----
const savePrefs = () => store.set(PREF_KEY, { net });
const restart = () => { runId++; const wait = () => (busy ? setTimeout(wait, 150) : run()); wait(); };
const setUrl = () => { const u = new URL(location.href); u.searchParams.set('net', net); if (view !== 'all') u.searchParams.set('show', view); else u.searchParams.delete('show'); history.replaceState(null, '', u); };
function drawControls() {
  $('#net').replaceChildren(...Object.values(M.NETS).map((d) => h('button', { type: 'button', 'aria-pressed': String(d.key === net), text: d.name,
    onclick: () => { if (d.key === net) return; net = d.key; savePrefs(); setUrl(); drawControls(); render(); restart(); } })));
}
for (const b of document.querySelectorAll('#tlview button')) b.addEventListener('click', () => { view = b.dataset.v; setUrl(); render(); });
$('#refresh').addEventListener('click', () => run());
$('#csv').addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([M.timelineCsv(A)], { type: 'text/csv' })); a.download = `protocol-changes-${net}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); });
$('#theme').addEventListener('click', () => { const root = document.documentElement; const light = root.classList.contains('light') || (!root.classList.contains('dark') && matchMedia('(prefers-color-scheme: light)').matches); root.classList.toggle('light', !light); root.classList.toggle('dark', light); try { localStorage.setItem('theme', light ? 'dark' : 'light'); } catch { /* ignore */ } });
try { const t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.classList.add(t); } catch { /* ignore */ }
S.refresh = () => run();
S.clearCache = () => { try { localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ } location.reload(); };
S.core = M; S.events = () => events; S.analysis = () => A; S.heads = () => heads;

// ---- start ----
try { $('#rpcName').textContent = new URL(RPC_URL).host; } catch { /* keep default */ }
drawControls();
if (loadCache()) S.state = 'cached';
render(); renderFresh();
run();
setInterval(() => { if (!document.hidden) run(); else renderFresh(); }, REFRESH_MS);
