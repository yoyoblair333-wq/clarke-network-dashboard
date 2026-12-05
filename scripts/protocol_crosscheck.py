#!/usr/bin/env python3
"""Independent second decoder for the Protocol Change Explorer (standard library only).

Reads the books, roles and event fragments' names, types and indexed flags from src/protocol-changes/abi.mjs (not
its topic0 values: every topic0, slot, role hash and key hash is recomputed here with a Keccak-256 written from the
specification), decodes every log in a fixture file the way an ABI decoder must, judges the implementation slots (P1)
and the timeline flags (F1-F5) on its own, and prints one JSON object. test/protocol-changes.test.mjs runs this script
and compares its output with src/protocol-changes/decode.mjs and core.mjs.

    python3 -I scripts/protocol_crosscheck.py test/fixtures/protocol-chain.json
    python3 -I scripts/protocol_crosscheck.py --networks <genlayer-networks checkout>   # abi.mjs vs the books and artifacts

Nothing here imports or shares code with the JavaScript decoder.
"""
import json
import os
import re
import sys

# ---------------------------------------------------------------- Keccak-256 (FIPS 202 permutation, pad 0x01)
_RC = [0x0000000000000001, 0x0000000000008082, 0x800000000000808A, 0x8000000080008000, 0x000000000000808B,
       0x0000000080000001, 0x8000000080008081, 0x8000000000008009, 0x000000000000008A, 0x0000000000000088,
       0x0000000080008009, 0x000000008000000A, 0x000000008000808B, 0x800000000000008B, 0x8000000000008089,
       0x8000000000008003, 0x8000000000008002, 0x8000000000000080, 0x000000000000800A, 0x800000008000000A,
       0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008]
_ROT = [[0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61], [28, 55, 25, 21, 56], [27, 20, 39, 8, 14]]
_MASK = (1 << 64) - 1


def _rotl(v, n):
    return ((v << n) | (v >> (64 - n))) & _MASK if n else v


def _permute(a):
    for rc in _RC:
        c = [a[x][0] ^ a[x][1] ^ a[x][2] ^ a[x][3] ^ a[x][4] for x in range(5)]
        d = [c[(x - 1) % 5] ^ _rotl(c[(x + 1) % 5], 1) for x in range(5)]
        a = [[a[x][y] ^ d[x] for y in range(5)] for x in range(5)]
        b = [[0] * 5 for _ in range(5)]
        for x in range(5):
            for y in range(5):
                b[y][(2 * x + 3 * y) % 5] = _rotl(a[x][y], _ROT[x][y])
        a = [[b[x][y] ^ ((~b[(x + 1) % 5][y]) & b[(x + 2) % 5][y]) for y in range(5)] for x in range(5)]
        a[0][0] ^= rc
    return a


def keccak256(data: bytes) -> bytes:
    rate = 136
    msg = bytearray(data) + b"\x01"
    while len(msg) % rate:
        msg += b"\x00"
    msg[-1] |= 0x80
    a = [[0] * 5 for _ in range(5)]
    for off in range(0, len(msg), rate):
        block = msg[off:off + rate]
        for i in range(rate // 8):
            a[i % 5][i // 5] ^= int.from_bytes(block[8 * i:8 * i + 8], "little")
        a = _permute(a)
    return b"".join(a[i % 5][i // 5].to_bytes(8, "little") for i in range(4))


assert keccak256(b"").hex() == "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
assert keccak256(b"Transfer(address,address,uint256)").hex() == "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ZERO = "0x" + "0" * 40


def h(s):
    return "0x" + keccak256(s.encode()).hex()


def slot(label):
    return "0x%064x" % (int(keccak256(label.encode()).hex(), 16) - 1)


SLOTS = {"implementation": slot("eip1967.proxy.implementation"), "admin": slot("eip1967.proxy.admin"), "beacon": slot("eip1967.proxy.beacon")}


def load_abi():
    text = open(os.path.join(ROOT, "src", "protocol-changes", "abi.mjs"), encoding="utf-8").read()
    body = text[text.index("export default") + len("export default"):].strip().rstrip(";")
    return json.loads(body)


def signature(f):
    return "%s(%s)" % (f["name"], ",".join(i["type"] for i in f["inputs"]))


# ---------------------------------------------------------------- decoding
def word_value(typ, w, indexed):
    if typ in ("string", "bytes"):
        if not indexed:
            raise ValueError("dynamic type in data")
        return "0x" + w.lower()
    v = int(w, 16)
    if typ == "address":
        if v >> 160:
            raise ValueError("address high bits")
        return "0x" + w[24:].lower()
    if typ == "bool":
        if v not in (0, 1):
            raise ValueError("bool")
        return v == 1
    if typ == "bytes32":
        return "0x" + w.lower()
    m = re.fullmatch(r"bytes(\d+)", typ)
    if m:
        n = int(m.group(1)) * 2
        if int(w[n:] or "0", 16):
            raise ValueError("bytesN tail")
        return "0x" + w[:n].lower()
    m = re.fullmatch(r"uint(\d+)", typ)
    if m:
        if v >> int(m.group(1)):
            raise ValueError("uint overflow")
        return str(v)
    raise ValueError("unsupported " + typ)


def build_table(abi):
    """address -> (deployment, role, key, {topic0: (name, inputs)}) and topic0 -> name, with topics recomputed."""
    frags = {}
    for name, f in abi["events"].items():
        frags[name] = f["inputs"]
    topics = {h(signature({"name": n, "inputs": ins})): n for n, ins in frags.items()}

    def with_names(name, field_names):
        ins = [dict(i) for i in frags[name]]
        if field_names and name in field_names:
            for k, n in enumerate(field_names[name]):
                ins[k]["name"] = n
        return ins

    table = {}
    for dep in ("clarke", "bradbury"):
        d = abi["deployments"][dep]
        for role, items in (("proxy", d["proxies"]), ("admin", d["admins"]), ("beacon", d["beacons"]), ("plain", d["plain"])):
            for x in items:
                by = {h(signature({"name": n, "inputs": frags[n]})): (n, with_names(n, x.get("fieldNames"))) for n in x["events"]}
                if x["address"] in table:
                    raise SystemExit("address in two roles: " + x["address"])
                table[x["address"]] = (dep, role, x["key"], by)
    return table, topics, frags


def register_slot_admin(table, frags, dep, address, proxy_key):
    if address == ZERO or address in table:
        return False
    table[address] = (dep, "admin-slot", proxy_key + " admin (from slot)", {h(signature({"name": "OwnershipTransferred", "inputs": frags["OwnershipTransferred"]})): ("OwnershipTransferred", frags["OwnershipTransferred"])})
    return True


def decode_with(name, inputs, log):
    idx = [i for i in inputs if i["indexed"]]
    plain = [i for i in inputs if not i["indexed"]]
    if len(log["topics"]) != len(idx) + 1:
        raise ValueError("topic count")
    args = {}
    for k, inp in enumerate(idx):
        t = log["topics"][k + 1]
        if not re.fullmatch(r"0x[0-9a-fA-F]{64}", t):
            raise ValueError("topic size")
        args[inp["name"]] = word_value(inp["type"], t[2:], True)
    raw = (log.get("data") or "0x")[2:]
    if len(raw) % 64 or len(raw) // 64 != len(plain):
        raise ValueError("data size")
    for k, inp in enumerate(plain):
        args[inp["name"]] = word_value(inp["type"], raw[64 * k:64 * k + 64], False)
    return args


def decode(table, topics, frags, log):
    at = log["address"].lower()
    t0 = log["topics"][0].lower() if log.get("topics") else ""
    base = {"at": at, "b": int(log["blockNumber"], 16), "i": int(log.get("logIndex", "0x0"), 16), "h": log["transactionHash"].lower()}
    if at not in table:
        name = topics.get(t0)
        if name in ("Upgraded", "AdminChanged", "BeaconUpgraded"):
            try:
                return dict(base, kind="unknown", e=name, args=decode_with(name, frags[name], log))
            except ValueError as e:
                return {"kind": "skip", "why": str(e)}
        return {"kind": "skip", "why": "address"}
    dep, role, key, by = table[at]
    if t0 not in by:
        return {"kind": "skip", "why": "topic not declared"}
    name, inputs = by[t0]
    try:
        args = decode_with(name, inputs, log)
    except ValueError as e:
        return {"kind": "skip", "why": str(e)}
    return dict(base, kind="ev", dep=dep, role=role, key=key, e=name, args=args)


# ---------------------------------------------------------------- rules, written separately from core.mjs
def judge(abi, events, dep, state):
    d = abi["deployments"][dep]
    evs = sorted([e for e in events if e["dep"] == dep], key=lambda e: (e["b"], e["i"]))
    seal = next((e for e in evs if e["at"] == d["addressManager"] and e["e"] == "ProtocolSealed"), None)
    creation = set()
    first = {}
    for e in evs:
        if e["e"] == "Upgraded" and e["at"] not in first:
            first[e["at"]] = e
    for at, up in first.items():
        same = [y for y in evs if y["at"] == at and y["h"] == up["h"]]
        if up["role"] == "proxy" and any(y["e"] == "AdminChanged" and y["args"]["previousAdmin"] == ZERO for y in same):
            creation.add((up["b"], up["i"]))
        if up["role"] == "beacon" and any(y["e"] == "OwnershipTransferred" and y["args"]["previousOwner"] == ZERO for y in same):
            creation.add((up["b"], up["i"]))
    for e in evs:
        if e["e"] == "AdminChanged" and e["args"]["previousAdmin"] == ZERO:
            creation.add((e["b"], e["i"]))
    flags = []
    for e in evs:
        if not seal or e["b"] <= seal["b"]:
            continue
        n = e["e"]
        f = None
        if n in ("Upgraded", "AdminChanged") and (e["b"], e["i"]) not in creation:
            f = "F1"
        elif n == "BeaconUpgraded":
            f = "F1"
        elif n == "AddressUpdated":
            f = "F2"
        elif n in ("FacetSet", "FacetBatchApplied"):
            f = "F3"
        elif n in ("OwnershipTransferStarted", "RoleGranted", "RoleRevoked") or (n == "OwnershipTransferred" and e["args"]["previousOwner"] != ZERO):
            f = "F4"
        elif n in ("Paused", "Unpaused"):
            f = "F5"
        if f:
            flags.append([e["b"], e["i"], f])
    p1 = {}
    for p in d["proxies"]:
        s = (state.get("proxies") or {}).get(p["address"], {}).get("impl")
        if s is None:
            p1[p["key"]] = "not read"
            continue
        ups = [e for e in evs if e["at"] == p["address"] and e["e"] == "Upgraded"]
        if any(x["implementation"] == s for x in p["entries"]):
            p1[p["key"]] = "matches book, upgraded since creation" if any((e["b"], e["i"]) not in creation for e in ups) else "unchanged"
        elif ups and ups[-1]["args"]["implementation"] == s:
            p1[p["key"]] = "changed by a logged upgrade"
        else:
            p1[p["key"]] = "drift"
    names = {}
    for e in evs:
        if e["e"] in ("RoleGranted", "RoleRevoked"):
            names["%d:%d" % (e["b"], e["i"])] = d["roles"].get(e["args"]["role"])
        if e["e"] == "AddressUpdated":
            names["%d:%d" % (e["b"], e["i"])] = next((k for k in d["book"] if h(k) == e["args"]["key"]), None)
    return {"seal": seal["b"] if seal else None, "flags": flags, "p1": p1, "names": names}


def check_networks(abi, root):
    """abi.mjs against a genlayer-networks checkout: every book address, proxy pairing and event fragment."""
    import glob
    problems = []
    for dep, folder in (("clarke", "clarke"), ("bradbury", "bradbury-phase-3")):
        d = abi["deployments"][dep]
        book = json.load(open(os.path.join(root, folder, "testnet_deployments.json")))
        (net, sets), = book.items()
        (name, c), = sets.items()
        c = {k: v.lower() for k, v in c.items()}
        if c != d["book"]:
            problems.append(dep + ": book differs")
        proxies = {k for k in c if k + "Implementation" in c}
        got = {k for p in d["proxies"] for k in p["keys"] if k in proxies}
        if proxies != got:
            problems.append(dep + ": proxy keys differ")
        for p in d["proxies"]:
            for e in p["entries"]:
                if c[e["key"] + "Implementation"] != e["implementation"] or c.get(e["key"] + "ProxyAdmin") != e["admin"]:
                    problems.append(dep + ": entry " + e["key"])
        if sorted(a for x in d["admins"] for a in x["keys"]) != sorted(k for k in c if k.endswith("ProxyAdmin")):
            problems.append(dep + ": admin keys differ")
        for p in glob.glob(os.path.join(root, folder, "abi", "**", "*.json"), recursive=True):
            for x in json.load(open(p))["abi"]:
                if x["type"] == "event" and x["name"] in abi["events"]:
                    want = abi["events"][x["name"]]
                    if signature({"name": x["name"], "inputs": [{"type": i["type"]} for i in x["inputs"]]}) != want["sig"] or [i["indexed"] for i in x["inputs"]] != [i["indexed"] for i in want["inputs"]]:
                        problems.append(p + ": " + x["name"])
        for r, n in d["roles"].items():
            if n != "DEFAULT_ADMIN_ROLE" and h(n) != r:
                problems.append(dep + ": role " + n)
    return problems


def main(argv):
    abi = load_abi()
    if len(argv) == 3 and argv[1] == "--networks":
        problems = check_networks(abi, argv[2])
        print(json.dumps({"problems": problems}))
        return 1 if problems else 0
    fx = json.load(open(argv[1]))
    table, topics, frags = build_table(abi)
    out = {"slots": SLOTS, "topics": {n: t for t, n in topics.items()}, "role_hashes": {n: h(n) for n in ("QUARANTINE_MANAGER_ROLE", "OPERATOR_ROLE", "VALIDATOR_ROLE")}}
    # Bradbury admins found in slots at the head (the scenario state), registered before decoding, as the page does
    for p in abi["deployments"]["bradbury"]["proxies"]:
        a = fx["state"]["scenario"]["bradbury"]["proxies"].get(p["address"], {}).get("admin")
        if a:
            register_slot_admin(table, frags, "bradbury", a, p["key"])
    out["logs"] = [decode(table, topics, frags, l) for l in fx["logs"]]
    out["negative"] = [decode(table, topics, frags, n["log"]) for n in fx["negative"]]
    evs = [x for x in out["logs"] if x["kind"] == "ev"]
    out["judged"] = {dep: judge(abi, evs, dep, fx["state"]["scenario"][dep]) for dep in ("clarke", "bradbury")}
    out["judged_drift"] = judge(abi, evs, "clarke", fx["state"]["plantedDrift"]["clarke"])["p1"]
    print(json.dumps(out))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
