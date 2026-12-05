// Protocol Change Explorer: state comparison against the deployment book, the change timeline, the watched items and
// the two hypotheses, for Bradbury Phase 3 and Clarke (chain 4221). No DOM access, so it runs unchanged in the browser
// bundle, the node tests and other tools.
//
// Every rule here is the one fixed in docs/PROTOCOL_CHANGES.md ("Pre-registration", committed before this file):
// drift rules P1-P6, timeline flags F1-F5, watched items W1-W2, hypotheses H1-H2. Books, README facts and event
// definitions: ./abi.mjs (genlayer-networks f1f0c92). RPC pacing and the bounded scanner are the shared ones
// (src/consensus/core.mjs createRpc, TimeIndex; src/chooser/core.mjs scanRange).
import * as D from './decode.mjs';
import { createRpc, TimeIndex, hex, DEFAULT_RPC } from '../consensus/core.mjs';
import { scanRange } from '../chooser/core.mjs';

export * from './decode.mjs';
export { createRpc, TimeIndex, hex, DEFAULT_RPC, scanRange };
export const VERSION = '1.0.0';
export const CHAIN_ID = 4221;
export const NETS = { clarke: { key: 'clarke', name: 'Clarke' }, bradbury: { key: 'bradbury', name: 'Bradbury' } };
/** First block scanned: below both live deployments' creation (694,504 and 713,931; kit research/upgrade-keys/README.md:91). */
export const SCAN_FROM = 694000;
/** Clarke epoch 0 cannot end before 2026-12-10 13:05:24 UTC and later epochs last 1 day (clarke/README.md:62-63), so
 * epoch 5 cannot start before 2026-12-14 13:05:24 UTC. */
export const CLARKE_EPOCH5_EARLIEST = Date.UTC(2026, 11, 14, 13, 5, 24) / 1000;
export const HANDOFF_EPOCH = 5; // clarke/README.md:72

export const VIEW_ABI = [
  { type: 'function', name: 'owner', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'pendingOwner', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'isSealed', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'manifestCommitment', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'protocolPause', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'paused', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'implementation', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'epoch', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
];
/** Selectors of the zero-argument views above (the tests re-derive them with viem). */
export const VIEW_SELECTOR = { owner: '0x8da5cb5b', pendingOwner: '0xe30c3978', isSealed: '0x631f9852', manifestCommitment: '0xeeb9bc2a', protocolPause: '0x37269db1', paused: '0x5c975abb', implementation: '0x5c60da1b', epoch: '0x900cf0cf' };

export const RULES = {
  P1: { title: 'Implementation slot against the book', src: 'testnet_deployments.json (KImplementation)' },
  P2: { title: 'Admin slot against the book', src: 'testnet_deployments.json (KProxyAdmin)' },
  P3: { title: 'ProxyAdmin owner', src: 'README.md (deployer and owner)' },
  P4: { title: 'Address book sealed with the published manifest', src: 'README.md (sealed, manifest commitment)' },
  P5: { title: 'Pause state', src: 'GovernancePause, FeeManager paused()' },
  P6: { title: 'Beacon implementation against the book', src: 'testnet_deployments.json (…Blueprint), a reading from names' },
  F1: { title: 'Implementation or admin changed', sev: 'red' },
  F2: { title: 'Address book changed after sealing', sev: 'red' },
  F3: { title: 'Facet swap after sealing', sev: 'red' },
  F4: { title: 'Ownership or role change', sev: 'amber' },
  F5: { title: 'Pause state changed', sev: 'red' },
};

const lc = (s) => (s == null ? s : String(s).toLowerCase());
export const isAddress = (s) => /^0x[0-9a-fA-F]{40}$/.test(String(s || '').trim());
export const wordToAddress = (w) => (typeof w === 'string' && /^0x[0-9a-fA-F]{64}$/.test(w) ? '0x' + w.slice(26).toLowerCase() : null);

const ADDR_INDEX = {};
for (const dep of D.DEP_KEYS) { const m = {}; for (const [k, a] of Object.entries(D.DEPLOYMENTS[dep].book)) (m[a] ||= []).push(k); ADDR_INDEX[dep] = m; }
/** Book keys at an address in one deployment ([] when none). */
export const keysAt = (dep, a) => (a ? ADDR_INDEX[dep][lc(a)] || [] : []);
/** "Key" or "KeyA = KeyB" for a book address, null otherwise. */
export const nameOf = (dep, a) => { const k = keysAt(dep, a); return k.length ? k.join(' = ') : null; };
export const roleName = (dep, r) => D.DEPLOYMENTS[dep].roles[lc(r)] || null;
export const keyName = (dep, h) => D.DEPLOYMENTS[dep].keyHashes[lc(h)] || null;
export const selectorNames = (dep, s) => D.DEPLOYMENTS[dep].selectors[lc(s)] || [];
export const deployerOf = (dep) => D.DEPLOYMENTS[dep].readme.deployer.address;

/** The setup boundary: the first ProtocolSealed from the deployment's AddressManager (null when not scanned). */
export function sealOf(events, dep) {
  const am = D.DEPLOYMENTS[dep].addressManager;
  return events.find((x) => x.dep === dep && x.at === am && x.e === 'ProtocolSealed') || null;
}

/** Creation events: a proxy's first Upgraded whose transaction has its AdminChanged from zero; a beacon's first
 * Upgraded whose transaction has its OwnershipTransferred from zero; an AdminChanged from zero. */
function creationSet(events) {
  const out = new Set(); const firstUp = new Map();
  for (const x of events) if (x.e === 'Upgraded' && !firstUp.has(x.at)) firstUp.set(x.at, x);
  for (const [at, up] of firstUp) {
    const same = events.filter((y) => y.at === at && y.h === up.h);
    if (up.role === 'proxy' && same.some((y) => y.e === 'AdminChanged' && y.args.previousAdmin === D.ZERO)) out.add(up);
    if (up.role === 'beacon' && same.some((y) => y.e === 'OwnershipTransferred' && y.args.previousOwner === D.ZERO)) out.add(up);
  }
  for (const x of events) if (x.e === 'AdminChanged' && x.args.previousAdmin === D.ZERO) out.add(x);
  return out;
}

/** One timeline row per decoded event of `dep`, newest first, with its old and new value, phase and flag. */
export function timeline(events, dep) {
  const evs = events.filter((x) => x.dep === dep).sort(D.byChain);
  const seal = sealOf(evs, dep); const created = creationSet(evs);
  const lastImpl = new Map(); const lastAdmin = new Map(); const lastFacet = new Map(); const started = new Map();
  const rows = [];
  for (const x of evs) {
    const phase = !seal ? 'unknown' : x.b <= seal.b ? 'setup' : 'after';
    const a = x.args; const r = { ev: x, phase, flag: null, sev: null, what: x.e, old: null, new: null, note: '' };
    const after = phase === 'after';
    switch (x.e) {
      case 'Upgraded': {
        r.old = lastImpl.get(x.at) || null; r.new = a.implementation; lastImpl.set(x.at, a.implementation);
        r.creation = created.has(x);
        r.what = x.role === 'beacon' ? (r.old ? 'Beacon implementation changed' : 'Beacon implementation set') : r.creation ? 'Proxy created with implementation' : r.old ? 'Implementation upgraded' : 'First implementation in the scanned blocks';
        if (after && !r.creation) { r.flag = 'F1'; r.sev = 'red'; }
        break;
      }
      case 'AdminChanged': {
        r.old = a.previousAdmin; r.new = a.newAdmin; lastAdmin.set(x.at, a.newAdmin); r.creation = created.has(x);
        r.what = r.creation ? 'Proxy admin set at creation' : 'Proxy admin changed';
        if (after && !r.creation) { r.flag = 'F1'; r.sev = 'red'; }
        break;
      }
      case 'BeaconUpgraded': {
        const v = a.beacon ?? a.newImplementation ?? a.implementation; const k = `bu:${x.at}`;
        r.old = lastImpl.get(k) || null; r.new = v; lastImpl.set(k, v);
        r.what = a.beacon != null ? 'Proxy beacon changed (ERC-1967)' : "Factory's beacon now points at a new implementation";
        r.field = Object.keys(a)[0];
        if (after) { r.flag = 'F1'; r.sev = 'red'; }
        break;
      }
      case 'Initialized': r.new = a.version; r.what = `Initialized (version ${a.version})`; break;
      case 'OwnershipTransferStarted': {
        r.old = a.previousOwner; r.new = a.newOwner; started.set(`${x.at}:${a.newOwner}`, r); r.what = 'Ownership transfer started (two-step)';
        if (after) { r.flag = 'F4'; r.sev = 'amber'; }
        break;
      }
      case 'OwnershipTransferred': {
        r.old = a.previousOwner; r.new = a.newOwner;
        const s = started.get(`${x.at}:${a.newOwner}`); if (s) { r.pairedWith = s.ev; s.acceptedBy = x; started.delete(`${x.at}:${a.newOwner}`); }
        r.what = a.previousOwner === D.ZERO ? 'Owner set at creation' : s ? 'Ownership accepted (two-step)' : 'Ownership transferred';
        if (after && a.previousOwner !== D.ZERO) { r.flag = 'F4'; r.sev = 'amber'; }
        break;
      }
      case 'RoleGranted': case 'RoleRevoked': {
        r.role = a.role; r.roleName = roleName(dep, a.role); r.new = a.account; r.sender = a.sender;
        r.what = `${x.e === 'RoleGranted' ? 'Role granted' : 'Role revoked'}: ${r.roleName || 'unnamed role'}`;
        if (after) { r.flag = 'F4'; r.sev = 'amber'; }
        break;
      }
      case 'AddressUpdated': {
        r.keyHash = a.key; r.keyName = keyName(dep, a.key); r.old = a.oldAddr; r.new = a.newAddr;
        r.what = `Address book entry ${r.keyName ? `"${r.keyName}"` : '(unnamed key)'} set`;
        if (r.keyName && D.DEPLOYMENTS[dep].book[r.keyName]) r.bookValue = D.DEPLOYMENTS[dep].book[r.keyName];
        if (after) { r.flag = 'F2'; r.sev = 'red'; }
        break;
      }
      case 'ProtocolSealed': {
        r.new = a.commitment; r.version = a.version; const want = D.DEPLOYMENTS[dep].readme.manifestCommitment.value;
        r.what = `Address book sealed (manifest version ${a.version})`; r.matchesReadme = a.commitment === want;
        break;
      }
      case 'ProtocolPauseBound': { r.new = a.pause; r.what = 'Protocol pause contract bound'; r.matchesBook = a.pause === D.DEPLOYMENTS[dep].governancePause; break; }
      case 'FacetSet': {
        const k = `${x.at}:${a.selector}`; r.selector = a.selector; r.fns = selectorNames(dep, a.selector);
        r.old = lastFacet.get(k) || null; r.new = a.facet; lastFacet.set(k, a.facet);
        r.what = `Facet set for ${r.fns.length ? r.fns.join(' / ') : `selector ${a.selector}`}`;
        if (after) { r.flag = 'F3'; r.sev = 'red'; }
        break;
      }
      case 'FacetBatchApplied': { r.new = a.count; r.what = `Facet batch applied (${a.count} selectors)`; if (after) { r.flag = 'F3'; r.sev = 'red'; } break; }
      case 'Paused': case 'Unpaused': {
        r.new = a.account; r.what = x.e === 'Paused' ? 'Paused' : 'Unpaused';
        if (after) { r.flag = 'F5'; r.sev = x.e === 'Paused' ? 'red' : 'amber'; }
        break;
      }
      default: break;
    }
    rows.push(r);
  }
  return { rows: rows.reverse(), seal };
}

const isWord = (s) => typeof s === 'string' && /^0x[0-9a-f]{40}$/.test(s);
/** P1 or P2 for one proxy: compare a slot value against the book entries at that address, explained by events. */
function judgeSlot({ slot, entries, events, field, eventName, creation }) {
  if (slot == null) return { result: 'not read' };
  if (!entries.length) return { result: 'no book entry', slot };
  const match = entries.filter((x) => x.value === slot); const others = entries.filter((x) => x.value !== slot);
  const changes = events.filter((x) => x.e === eventName && !creation.has(x));
  if (match.length) return { result: changes.length ? 'matches book, upgraded since creation' : 'unchanged', slot, match, others, changes };
  const all = events.filter((x) => x.e === eventName); const newest = all[all.length - 1];
  if (newest && newest.args[field] === slot) return { result: 'changed by a logged upgrade', slot, others, by: newest, byCreation: creation.has(newest), changes };
  return { result: 'drift', slot, others, changes };
}
export const SEVERITY = { unchanged: 'ok', 'no book entry': 'none', 'not read': 'none', 'matches book, upgraded since creation': 'amber', 'changed by a logged upgrade': 'amber', drift: 'red' };

/**
 * Compare the state read at the head against the book (P1-P6), and judge W1, W2, H1, H2.
 * state: { proxies: { addr: { impl, admin } }, owners: { addr: owner }, am: { isSealed, commitment, protocolPause },
 *          paused: { GovernancePause, FeeManager }, beacons: { addr: impl }, epoch }   (anything missing = not read)
 */
export function analyse(events, { dep, state = {}, unknown = [] } = {}) {
  const d = D.DEPLOYMENTS[dep]; const evs = events.filter((x) => x.dep === dep).sort(D.byChain);
  const tl = timeline(evs, dep); const created = creationSet(evs);
  const at = (a) => evs.filter((x) => x.at === a);
  const deployer = deployerOf(dep);
  const proxies = d.proxies.map((p) => {
    const s = state.proxies?.[p.address] || {}; const pe = at(p.address);
    const impl = judgeSlot({ slot: isWord(s.impl) ? s.impl : null, entries: p.entries.map((x) => ({ key: x.key, value: x.implementation })), events: pe, field: 'implementation', eventName: 'Upgraded', creation: created });
    const admin = judgeSlot({ slot: isWord(s.admin) ? s.admin : null, entries: p.entries.filter((x) => x.admin).map((x) => ({ key: x.key, value: x.admin })), events: pe, field: 'newAdmin', eventName: 'AdminChanged', creation: created });
    if (isWord(s.admin) && !p.entries.some((x) => x.admin)) admin.slot = s.admin;
    const adminAddr = (admin.slot && admin.slot !== D.ZERO ? admin.slot : null) || p.entries.find((x) => x.admin)?.admin || null;
    const owner = adminAddr ? state.owners?.[adminAddr] ?? null : null;
    return { key: p.key, keys: p.keys, address: p.address, impl, admin, adminAddr, adminOwner: isWord(owner) ? owner : null, ownerIsDeployer: isWord(owner) ? owner === deployer : null, events: pe.length };
  });
  const admins = [...new Map([...d.admins.map((a) => [a.address, { address: a.address, keys: a.keys, fromSlot: false }]),
    ...proxies.filter((p) => p.admin.slot && p.admin.slot !== D.ZERO && !d.admins.some((a) => a.address === p.admin.slot)).map((p) => [p.admin.slot, { address: p.admin.slot, keys: [`${p.key} admin (from slot)`], fromSlot: true }])]).values()]
    .map((a) => { const o = state.owners?.[a.address]; return { ...a, owner: isWord(o) ? o : null, isDeployer: isWord(o) ? o === deployer : null }; });

  // P4, P5, P6
  const facts = [];
  const am = state.am || {};
  facts.push({ rule: 'P4', what: 'AddressManager.isSealed()', read: am.isSealed ?? null, want: true, src: `${d.folder}/README.md:${d.readme.sealed.line}`, result: am.isSealed == null ? 'not read' : am.isSealed === true ? 'unchanged' : 'drift' });
  facts.push({ rule: 'P4', what: 'AddressManager.manifestCommitment()', read: am.commitment ?? null, want: d.readme.manifestCommitment.value, src: `${d.folder}/README.md:${d.readme.manifestCommitment.line}`, result: am.commitment == null ? 'not read' : lc(am.commitment) === d.readme.manifestCommitment.value ? 'unchanged' : 'drift' });
  if (d.governancePause) facts.push({ rule: 'P4', what: 'AddressManager.protocolPause()', read: am.protocolPause ?? null, want: d.governancePause, src: `${d.folder}/testnet_deployments.json (GovernancePause)`, result: am.protocolPause == null ? 'not read' : lc(am.protocolPause) === d.governancePause ? 'unchanged' : 'drift' });
  for (const k of ['GovernancePause', 'FeeManager']) {
    if (k === 'GovernancePause' && !d.governancePause) continue;
    const v = state.paused?.[k]; facts.push({ rule: 'P5', what: `${k}.paused()`, read: v ?? null, want: null, src: 'not in the book', result: v == null ? 'not read' : v === true ? 'paused' : 'not paused' });
  }
  const beacons = d.beacons.map((b) => { const v = state.beacons?.[b.address]; const read = isWord(v) ? v : null; return { ...b, read, result: read == null ? 'not read' : !b.blueprint ? 'no book entry' : read === b.blueprint.address ? 'unchanged' : 'differs from the book (reading)' }; });

  // Watched items
  const W = {};
  if (dep === 'clarke') {
    const r = d.reserve; const slot = proxies.find((p) => p.address === r.proxy)?.impl.slot ?? null;
    const ups = at(r.proxy).filter((x) => x.e === 'Upgraded' && x.args.implementation !== r.placeholder);
    W.W1 = { title: 'Reserve upgraded from the placeholder to DeepthoughtReserve', src: 'clarke/README.md:22,51-53', placeholder: r.placeholder, slot,
      status: ups.length || (slot && slot !== r.placeholder) ? 'done' : slot === r.placeholder ? 'pending' : 'pending (slot not read)', by: ups[ups.length - 1] || null };
    const owned = new Set([...admins.map((a) => a.address), d.addressManager, d.governancePause].filter(Boolean));
    const moves = evs.filter((x) => owned.has(x.at) && x.e === 'OwnershipTransferred' && x.args.previousOwner === deployer && x.args.newOwner !== deployer && x.args.newOwner !== D.ZERO);
    const starts = evs.filter((x) => owned.has(x.at) && x.e === 'OwnershipTransferStarted' && x.args.previousOwner === deployer && x.args.newOwner !== deployer);
    const readOwners = [...owned].map((a) => ({ a, o: state.owners?.[a] })).filter((x) => isWord(x.o));
    const notDeployer = readOwners.filter((x) => x.o !== deployer);
    const gov = d.book.Governance;
    const when = (x) => (x.ts == null ? 'time unknown' : x.ts < CLARKE_EPOCH5_EARLIEST ? 'before epoch 5 (epoch 5 cannot start before 14 Dec 13:05 UTC)' : state.epoch != null && Number(state.epoch) < HANDOFF_EPOCH ? 'before epoch 5' : 'epoch not determined from the timestamp');
    W.W2 = { title: 'Governance handoff (and the transfer to a Safe)', src: 'clarke/README.md:72,86-88', epoch: state.epoch ?? null, handoffEpoch: HANDOFF_EPOCH,
      status: moves.length || notDeployer.length ? 'done' : starts.length ? 'started' : readOwners.length ? 'pending' : 'pending (owners not read)',
      moves: moves.map((x) => ({ ev: x, to: x.args.newOwner, toName: x.args.newOwner === gov ? 'Governance' : nameOf(dep, x.args.newOwner), contract: nameOf(dep, x.at) || x.key, when: when(x) })),
      starts, owned: owned.size, ownersRead: readOwners.length, notDeployer: notDeployer.map((x) => ({ contract: nameOf(dep, x.a) || x.a, owner: x.o, ownerName: x.o === gov ? 'Governance' : nameOf(dep, x.o) })) };
  }

  // Hypotheses (pre-registered for Clarke; the same counts are shown for Bradbury for reference)
  const read = proxies.filter((p) => p.impl.result !== 'not read');
  const drift = proxies.filter((p) => p.impl.result === 'drift');
  const H = {
    H1: { text: 'Every implementation slot equals the book except where a logged Upgraded explains it', preregistered: dep === 'clarke', read: read.length, total: proxies.length, drift: drift.map((p) => p.key),
      verdict: !read.length ? 'not judged' : drift.length ? 'fails' : read.length < proxies.length ? 'holds so far' : 'holds' },
  };
  if (dep === 'clarke') H.H2 = { text: 'The reserve still holds the placeholder', preregistered: true, verdict: W.W1.status === 'pending' ? 'holds' : W.W1.status === 'done' ? 'fails' : 'not judged', by: W.W1.by };

  const flags = tl.rows.filter((r) => r.flag);
  const counts = {
    events: evs.length, afterSealing: tl.rows.filter((r) => r.phase === 'after').length, flags: flags.length, red: flags.filter((r) => r.sev === 'red').length + proxies.filter((p) => p.impl.result === 'drift' || p.admin.result === 'drift').length + facts.filter((f) => f.result === 'drift' || f.result === 'paused').length,
    upgrades: tl.rows.filter((r) => r.flag === 'F1').length, facetSwaps: tl.rows.filter((r) => r.flag === 'F3').length, bookChanges: tl.rows.filter((r) => r.flag === 'F2').length, ownership: tl.rows.filter((r) => r.flag === 'F4').length, pauses: tl.rows.filter((r) => r.flag === 'F5').length,
    proxies: proxies.length, implRead: read.length, implDrift: drift.length, implExplained: proxies.filter((p) => SEVERITY[p.impl.result] === 'amber').length,
    adminDrift: proxies.filter((p) => p.admin.result === 'drift').length, unknown: unknown.length,
  };
  return { dep, seal: tl.seal, rows: tl.rows, flags, proxies, admins, facts, beacons, watched: W, hypotheses: H, counts, unknown, deployer };
}

/** A short, plain reading of the whole state for the top of the page. */
export function reading(a) {
  const c = a.counts; const parts = [];
  if (!a.seal) parts.push('The sealing event is not in the scanned blocks yet, so no event is judged as "after sealing".');
  else if (!c.afterSealing) parts.push(`Nothing has changed since the address book was sealed at block ${a.seal.b.toLocaleString('en-US')}: every watched event is part of the setup.`);
  else parts.push(`${c.afterSealing} watched event${c.afterSealing === 1 ? '' : 's'} after sealing: ${c.upgrades} upgrade or admin change${c.upgrades === 1 ? '' : 's'}, ${c.facetSwaps} facet change${c.facetSwaps === 1 ? '' : 's'}, ${c.bookChanges} address-book change${c.bookChanges === 1 ? '' : 's'}, ${c.ownership} ownership or role change${c.ownership === 1 ? '' : 's'}, ${c.pauses} pause event${c.pauses === 1 ? '' : 's'}.`);
  if (c.implRead) parts.push(`${c.implRead} of ${c.proxies} implementation slots read: ${c.implDrift} drift, ${c.implExplained} explained by a logged upgrade.`);
  return parts.join(' ');
}

/** CSV of the timeline rows (newest first). */
export function timelineCsv(a) {
  const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['deployment', 'block', 'log_index', 'evm_tx', 'contract', 'address', 'event', 'what', 'old', 'new', 'phase', 'flag'];
  return [head.join(','), ...a.rows.map((r) => [a.dep, r.ev.b, r.ev.i, r.ev.h, nameOf(a.dep, r.ev.at) || r.ev.key, r.ev.at, r.ev.e, r.what, r.old, r.new, r.phase, r.flag].map(esc).join(','))].join('\n') + '\n';
}

// ------------------------------------------------------------------------------------------------
// Reads (the page and the tests share them)
// ------------------------------------------------------------------------------------------------
/** The list of state reads for one deployment, in order: [{ id, method, params, kind, addr }]. */
export function stateRequests(dep, { slotAdminList = [] } = {}) {
  const d = D.DEPLOYMENTS[dep]; const out = [];
  const call = (to, fn) => ({ method: 'eth_call', params: [{ to, data: VIEW_SELECTOR[fn] }, 'latest'] });
  out.push({ id: 'epoch', kind: 'epoch', ...call(d.staking, 'epoch') });
  out.push({ id: 'am.isSealed', kind: 'am', field: 'isSealed', ...call(d.addressManager, 'isSealed') });
  out.push({ id: 'am.commitment', kind: 'am', field: 'commitment', ...call(d.addressManager, 'manifestCommitment') });
  if (d.governancePause) out.push({ id: 'am.protocolPause', kind: 'am', field: 'protocolPause', ...call(d.addressManager, 'protocolPause') });
  if (d.governancePause) out.push({ id: 'paused.GovernancePause', kind: 'paused', field: 'GovernancePause', ...call(d.governancePause, 'paused') });
  out.push({ id: 'paused.FeeManager', kind: 'paused', field: 'FeeManager', ...call(d.feeManager, 'paused') });
  for (const p of d.proxies) {
    out.push({ id: `impl.${p.address}`, kind: 'impl', addr: p.address, method: 'eth_getStorageAt', params: [p.address, D.SLOTS.implementation, 'latest'] });
    out.push({ id: `admin.${p.address}`, kind: 'admin', addr: p.address, method: 'eth_getStorageAt', params: [p.address, D.SLOTS.admin, 'latest'] });
  }
  for (const b of d.beacons) out.push({ id: `beacon.${b.address}`, kind: 'beacon', addr: b.address, ...call(b.address, 'implementation') });
  const owners = [...new Set([...d.admins.map((a) => a.address), ...slotAdminList, d.addressManager, d.governancePause].filter(Boolean))];
  for (const a of owners) out.push({ id: `owner.${a}`, kind: 'owner', addr: a, ...call(a, 'owner') });
  return out;
}
/** Fold one answer into the state object. Returns the value stored (or undefined for an unusable answer). */
export function applyAnswer(state, req, result) {
  const w = typeof result === 'string' && /^0x[0-9a-fA-F]{64}$/.test(result) ? result.toLowerCase() : null;
  if (!w) return undefined;
  const asAddr = wordToAddress(w); const asBool = BigInt(w) === 1n ? true : BigInt(w) === 0n ? false : undefined;
  switch (req.kind) {
    case 'epoch': state.epoch = Number(BigInt(w)); return state.epoch;
    case 'am': (state.am ||= {})[req.field] = req.field === 'isSealed' ? asBool : req.field === 'commitment' ? w : asAddr; return state.am[req.field];
    case 'paused': (state.paused ||= {})[req.field] = asBool; return asBool;
    case 'impl': ((state.proxies ||= {})[req.addr] ||= {}).impl = asAddr; return asAddr;
    case 'admin': ((state.proxies ||= {})[req.addr] ||= {}).admin = asAddr; return asAddr;
    case 'beacon': (state.beacons ||= {})[req.addr] = asAddr; return asAddr;
    case 'owner': (state.owners ||= {})[req.addr] = asAddr; return asAddr;
    default: return undefined;
  }
}
export const curlOf = (url, req) => `curl -s ${url} -H 'content-type: application/json' -d '${JSON.stringify({ jsonrpc: '2.0', id: 1, method: req.method, params: req.params })}'`;
export const logsRequest = (from, to, filter) => ({ method: 'eth_getLogs', params: [{ ...filter, fromBlock: hex(from), toBlock: hex(to) }] });

export const CACHE_VERSION = 1;
export function packCache(c) { return { v: CACHE_VERSION, chain: CHAIN_ID, commit: D.SOURCE_COMMIT, ...c }; }
/** A cache written by another version or for another book commit is dropped. */
export function unpackCache(c) { return c && c.v === CACHE_VERSION && c.chain === CHAIN_ID && c.commit === D.SOURCE_COMMIT && Array.isArray(c.events) ? c : null; }
