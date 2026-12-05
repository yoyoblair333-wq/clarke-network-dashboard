// Writes src/protocol-changes/abi.mjs: everything the Protocol Change Explorer compares and decodes, copied from a
// genlayer-networks checkout (Bradbury Phase 3 and Clarke), so the page and its tests never read the repo at run time.
// Run: node scripts/extract-protocol-abis.mjs <path to a genlayer-networks checkout at f1f0c92>
//
// Per deployment folder (bradbury-phase-3, clarke):
//   book       testnet_deployments.json, every key and address.
//   proxies    every book key K that has a "KImplementation" key. Keys that share one address are one proxy with
//              aliases. Each proxy carries its book implementation and, when the book has one, its "KProxyAdmin".
//   events     the 15 watched events. Per proxy, the watched events its own Hardhat artifact declares (abi/**/K.json,
//              for every alias; DeepthoughtReserve also takes abi/DeepthoughtReservePlaceholder, the code it runs
//              now), plus the three ERC-1967 events every proxy can emit. Every declaration of one event in any
//              artifact must have the same signature and indexed flags as the standard fragment below, or the
//              script stops. Field names may differ (the factories declare BeaconUpgraded(newImplementation), not the
//              ERC-1967 BeaconUpgraded(beacon)); a proxy whose own artifact names the fields differently carries
//              those names in fieldNames, and the page decodes its logs with them.
//   admins     every "…ProxyAdmin" key (OpenZeppelin v5 ProxyAdmin: plain Ownable, so OwnershipTransferred).
//   beacons    VestingBeacon and ValidatorWalletBeacon (OpenZeppelin v5 UpgradeableBeacon: Upgraded,
//              OwnershipTransferred), each paired with the book's "…Blueprint" entry.
//   pause      GovernancePause, from its own artifact (Clarke only).
//   readme     the deployer and owner, the manifest commitment and "(sealed)" from README.md, with line numbers.
//   selectors  4-byte selector -> function signature for every function in the staking artifacts (Staking,
//              IGenLayerStaking, abi/staking/**), to name the selectors a FacetSet moves.
//   roles      keccak256(name) -> name for every zero-argument "…_ROLE" getter in any artifact of the folder.
//   keyHashes  keccak256(key) -> key for every book key (AddressUpdated indexes its string key, so the topic is
//              the hash of the key).
// The ERC-1967 slots and events, ProxyAdmin and UpgradeableBeacon are not in the repo: they are written below from
// the ERC-1967 standard and OpenZeppelin Contracts 5.x, and test/protocol-changes.test.mjs re-derives every slot
// and topic from its definition.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { toEventSelector, toFunctionSelector, keccak256, toHex } from 'viem';

const root = process.argv[2];
if (!root) { console.error('usage: node scripts/extract-protocol-abis.mjs <genlayer-networks checkout>'); process.exit(2); }
const commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD']).toString().trim();
const FOLDERS = { bradbury: 'bradbury-phase-3', clarke: 'clarke' };
const WATCHED = ['Upgraded', 'AdminChanged', 'BeaconUpgraded', 'Initialized', 'OwnershipTransferStarted', 'OwnershipTransferred',
  'RoleGranted', 'RoleRevoked', 'AddressUpdated', 'ProtocolSealed', 'ProtocolPauseBound', 'FacetSet', 'FacetBatchApplied', 'Paused', 'Unpaused'];
const ERC1967 = ['Upgraded', 'AdminChanged', 'BeaconUpgraded'];
const BEACONS = { VestingBeacon: 'VestingBlueprint', ValidatorWalletBeacon: 'ValidatorWalletBlueprint' };

const canon = (i) => (i.type.startsWith('tuple') ? `(${i.components.map(canon).join(',')})${i.type.slice(5)}` : i.type);
const sigOf = (e) => `${e.name}(${e.inputs.map(canon).join(',')})`;
const frag = (e) => ({ name: e.name, sig: sigOf(e), topic0: toEventSelector(sigOf(e)), inputs: e.inputs.map((i) => ({ name: i.name, type: canon(i), indexed: !!i.indexed })) });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const I = (name, type, indexed) => ({ name, type, indexed });
// Standard fragments (ERC-1967; OpenZeppelin 5.x Ownable, Ownable2Step, AccessControl, Initializable, Pausable).
const STD = {
  Upgraded: { name: 'Upgraded', inputs: [I('implementation', 'address', true)] },
  AdminChanged: { name: 'AdminChanged', inputs: [I('previousAdmin', 'address', false), I('newAdmin', 'address', false)] },
  BeaconUpgraded: { name: 'BeaconUpgraded', inputs: [I('beacon', 'address', true)] },
  OwnershipTransferred: { name: 'OwnershipTransferred', inputs: [I('previousOwner', 'address', true), I('newOwner', 'address', true)] },
};
const EVENTS = {};
for (const [n, e] of Object.entries(STD)) EVENTS[n] = frag(e);

const files = {};
function readArtifact(abs, rel) {
  const raw = readFileSync(abs);
  files[rel] = createHash('sha256').update(raw).digest('hex');
  return JSON.parse(raw).abi;
}
function walk(dir) { const out = []; for (const n of readdirSync(dir)) { const p = `${dir}/${n}`; if (statSync(p).isDirectory()) out.push(...walk(p)); else if (n.endsWith('.json')) out.push(p); } return out; }
function take(e, rel) {
  if (!WATCHED.includes(e.name)) return;
  const f = frag(e); const shape = (x) => x.inputs.map((i) => `${i.type}:${i.indexed}`).join(',');
  if (EVENTS[e.name] && (EVENTS[e.name].sig !== f.sig || shape(EVENTS[e.name]) !== shape(f))) throw new Error(`${rel}: ${e.name} is declared as ${f.sig} (${shape(f)}), expected ${EVENTS[e.name].sig} (${shape(EVENTS[e.name])})`);
  if (!EVENTS[e.name]) EVENTS[e.name] = f;
}
function readmeFacts(folder) {
  const lines = readFileSync(`${root}/${folder}/README.md`, 'utf8').split('\n');
  const find = (re) => { const k = lines.findIndex((l) => re.test(l)); if (k < 0) throw new Error(`${folder}/README.md: no line matches ${re}`); return { line: k + 1, text: lines[k] }; };
  const dep = find(/^\| Deployer and owner \|/); const com = find(/manifest commitment `0x[0-9a-f]{64}`/); const seal = find(/^\| AddressManager \(sealed\) \|/);
  files[`${folder}/README.md`] = createHash('sha256').update(readFileSync(`${root}/${folder}/README.md`)).digest('hex');
  return {
    deployer: { address: /0x[0-9a-fA-F]{40}/.exec(dep.text)[0].toLowerCase(), line: dep.line },
    manifestCommitment: { value: /0x[0-9a-f]{64}/.exec(com.text)[0], line: com.line },
    sealed: { value: true, line: seal.line, address: /0x[0-9a-fA-F]{40}/.exec(seal.text)[0].toLowerCase() },
  };
}

const out = { source: { repo: 'genlayerlabs/genlayer-networks', commit, files }, watched: WATCHED, erc1967: ERC1967, deployments: {}, events: EVENTS };
for (const [dep, folder] of Object.entries(FOLDERS)) {
  const bookRel = `${folder}/testnet_deployments.json`;
  const bookRaw = readFileSync(`${root}/${bookRel}`); files[bookRel] = createHash('sha256').update(bookRaw).digest('hex');
  const [[network, sets]] = Object.entries(JSON.parse(bookRaw)); const [[set, c]] = Object.entries(sets);
  const book = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.toLowerCase()]));
  const abiFiles = walk(`${root}/${folder}/abi`);
  const byName = {}; for (const p of abiFiles) { const n = p.split('/').pop().slice(0, -5); (byName[n] ||= []).push(p); }
  const abis = {}; // contract name -> abi (all artifacts read once, so every watched declaration is checked)
  for (const p of abiFiles) { const rel = p.slice(root.length + 1); const a = readArtifact(p, rel); abis[p] = a; for (const e of a.filter((x) => x.type === 'event')) take(e, rel); }
  const declared = (name) => {
    const ps = byName[name] || []; if (ps.length > 1) throw new Error(`${folder}: two artifacts named ${name}`); if (!ps.length) return null;
    const evs = abis[ps[0]].filter((x) => x.type === 'event' && WATCHED.includes(x.name));
    const names = {}; for (const e of evs) { const n = e.inputs.map((i) => i.name); if (!same(n, EVENTS[e.name].inputs.map((i) => i.name))) names[e.name] = n; }
    return { rel: ps[0].slice(root.length + 1), events: evs.map((x) => x.name), names };
  };

  // proxies, grouped by address
  const proxyKeys = Object.keys(book).filter((k) => book[`${k}Implementation`]);
  const byAddr = new Map();
  for (const k of proxyKeys) { const a = book[k]; if (!byAddr.has(a)) byAddr.set(a, []); byAddr.get(a).push(k); }
  for (const [a, ks] of byAddr) for (const k of Object.keys(book)) if (book[k] === a && !ks.includes(k)) ks.push(k); // plain aliases (e.g. IGenLayerStaking)
  const proxies = [];
  for (const [address, keys] of byAddr) {
    const withImpl = keys.filter((k) => book[`${k}Implementation`]);
    const entries = withImpl.map((k) => ({ key: k, implementation: book[`${k}Implementation`], admin: book[`${k}ProxyAdmin`] || null }));
    const artifacts = []; const ev = new Set(ERC1967); const fieldNames = {};
    for (const k of [...keys, ...(keys.includes('DeepthoughtReserve') ? ['DeepthoughtReservePlaceholder'] : [])]) {
      const d = declared(k); if (!d) continue; artifacts.push(d.rel); d.events.forEach((n) => ev.add(n));
      for (const [n, names] of Object.entries(d.names)) { if (fieldNames[n] && !same(fieldNames[n], names)) throw new Error(`${folder}: ${address} names ${n} fields two ways`); fieldNames[n] = names; }
    }
    const p = { key: withImpl[0], keys, address, entries, artifacts, events: WATCHED.filter((n) => ev.has(n)) }; if (Object.keys(fieldNames).length) p.fieldNames = fieldNames; proxies.push(p);
  }
  const admins = Object.keys(book).filter((k) => k.endsWith('ProxyAdmin')).map((k) => ({ key: k, address: book[k], proxy: k.slice(0, -'ProxyAdmin'.length), events: ['OwnershipTransferred'] }));
  const beacons = Object.entries(BEACONS).filter(([k]) => book[k]).map(([k, bp]) => ({ key: k, address: book[k], blueprint: book[bp] ? { key: bp, address: book[bp] } : null, events: ['Upgraded', 'OwnershipTransferred'] }));
  const plain = [];
  if (book.GovernancePause) { const d = declared('GovernancePause'); if (!d) throw new Error(`${folder}: GovernancePause has no artifact`); plain.push({ key: 'GovernancePause', address: book.GovernancePause, artifacts: [d.rel], events: d.events, ...(Object.keys(d.names).length ? { fieldNames: d.names } : {}) }); }
  // the same address must not have two roles
  const seen = new Map();
  for (const [role, list] of [['proxy', proxies], ['admin', admins], ['beacon', beacons], ['plain', plain]]) for (const x of list) {
    if (seen.has(x.address) && !(role === 'admin' && seen.get(x.address) === 'admin')) throw new Error(`${folder}: ${x.address} is both ${seen.get(x.address)} and ${role}`);
    seen.set(x.address, role);
  }
  // admins shared by two keys (ConsensusMainProxyAdmin = ConsensusMainWithFeesProxyAdmin) are one emitter
  const adminByAddr = new Map(); for (const x of admins) { const y = adminByAddr.get(x.address); if (y) y.keys.push(x.key); else adminByAddr.set(x.address, { ...x, keys: [x.key] }); }

  // selectors of the staking artifacts, roles, key hashes
  const selectors = {};
  for (const p of abiFiles.filter((p) => /\/abi\/(Staking\.sol|interfaces\/IGenLayerStaking\.sol|staking\/)/.test(p))) for (const f of abis[p].filter((x) => x.type === 'function')) {
    const sig = `${f.name}(${f.inputs.map(canon).join(',')})`; const s = toFunctionSelector(sig);
    selectors[s] = [...new Set([...(selectors[s] || []), sig])].sort();
  }
  const roles = { ['0x' + '0'.repeat(64)]: 'DEFAULT_ADMIN_ROLE' };
  for (const p of abiFiles) for (const f of abis[p]) if (f.type === 'function' && /_ROLE$/.test(f.name) && !f.inputs.length && f.name !== 'DEFAULT_ADMIN_ROLE') roles[keccak256(toHex(f.name))] = f.name;
  const keyHashes = Object.fromEntries(Object.keys(book).map((k) => [keccak256(toHex(k)), k]));

  out.deployments[dep] = {
    folder, network, set, readme: readmeFacts(folder), book,
    addressManager: book.AddressManager, staking: book.Staking, feeManager: book.FeeManager, governancePause: book.GovernancePause || null,
    reserve: { proxy: book.DeepthoughtReserve, placeholder: book.DeepthoughtReservePlaceholder || null, implementation: book.DeepthoughtReserveImplementation, targetArtifact: byName.DeepthoughtReserve ? byName.DeepthoughtReserve[0].slice(root.length + 1) : null },
    proxies, admins: [...adminByAddr.values()], beacons, plain, selectors, roles, keyHashes,
  };
}
for (const n of WATCHED) if (!EVENTS[n]) throw new Error(`no definition for ${n}`);
const body = `// Written by scripts/extract-protocol-abis.mjs from ${out.source.repo} at ${commit}. Do not edit by hand.\n`
  + '// The deployment books of Bradbury Phase 3 and Clarke, the proxies, ProxyAdmins, beacons and pause contract the Protocol\n'
  + '// Change Explorer watches, the 15 watched event fragments, README facts with line numbers, staking selectors, role names\n'
  + '// and book-key hashes. sha256 of each source file is in source.files.\n'
  + `export default ${JSON.stringify(out, null, 1)};\n`;
writeFileSync(new URL('../src/protocol-changes/abi.mjs', import.meta.url), body);
for (const [dep, d] of Object.entries(out.deployments)) console.log(dep, { proxies: d.proxies.length, admins: d.admins.length, beacons: d.beacons.length, plain: d.plain.length, selectors: Object.keys(d.selectors).length, roles: Object.values(d.roles), readme: d.readme });
console.log(Object.values(EVENTS).map((e) => e.sig).join('\n'));
