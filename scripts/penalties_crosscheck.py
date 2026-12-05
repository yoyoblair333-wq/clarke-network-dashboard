#!/usr/bin/env python3
"""Independent second decoder for the Penalty and Tribunal Explorer (standard library only).

Reads the event fragments' names, types and indexed flags from src/penalties/abi.mjs (not its topic0 values: every
topic0 is recomputed here with a Keccak-256 written from the specification), decodes every log in a fixture file the
way an ABI decoder must, and prints one JSON object. test/penalties.test.mjs runs this script and compares its output
with src/penalties/decode.mjs field by field, and its rule summary (B1 and S1 flags, slash pairs, tribunal cases) with
src/penalties/core.mjs.

    python3 -I scripts/penalties_crosscheck.py test/fixtures/penalties-chain.json
    python3 -I scripts/penalties_crosscheck.py --networks <genlayer-networks checkout>   # fragments vs the artifacts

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
GROUPS = ("tribunal", "main", "phases", "idleness", "slash", "staking")


def load_fragments():
    text = open(os.path.join(ROOT, "src", "penalties", "abi.mjs"), encoding="utf-8").read()
    body = text[text.index("export default") + len("export default"):].strip().rstrip(";")
    return json.loads(body)


def signature(f):
    return "%s(%s)" % (f["name"], ",".join(i["type"] for i in f["inputs"]))


def topic0(f):
    return "0x" + keccak256(signature(f).encode()).hex()


# ---------------------------------------------------------------- decoding
def word_value(typ, w):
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
    m = re.fullmatch(r"uint(\d+)", typ)
    if m:
        if v >> int(m.group(1)):
            raise ValueError("uint overflow")
        return str(v)
    raise ValueError("unsupported " + typ)


def head_size(inp):
    t = inp["type"]
    return len(t[1:-1].split(",")) if t.startswith("(") else 1


def decode_data(inputs, data):
    raw = data[2:]
    if len(raw) % 64:
        raise ValueError("not whole words")
    words = [raw[k:k + 64] for k in range(0, len(raw), 64)]
    head = sum(head_size(i) for i in inputs)
    if len(words) < head:
        raise ValueError("short")
    out, end, pos = {}, head, 0
    for n, inp in enumerate(inputs):
        name = inp["name"] or "arg%d" % n
        t = inp["type"]
        if t.startswith("("):
            types = t[1:-1].split(",")
            comps = [c["name"] for c in inp.get("components", [])]
            out[name] = {comps[k]: word_value(tt, words[pos + k]) for k, tt in enumerate(types)}
            pos += len(types)
        elif t.endswith("[]"):
            off = int(words[pos], 16)
            if off % 32 or off // 32 < head or off // 32 >= len(words):
                raise ValueError("offset")
            at = off // 32
            count = int(words[at], 16)
            if at + 1 + count > len(words):
                raise ValueError("array past end")
            out[name] = [word_value(t[:-2], words[at + 1 + k]) for k in range(count)]
            end = max(end, at + 1 + count)
            pos += 1
        else:
            out[name] = word_value(t, words[pos])
            pos += 1
    if end != len(words):
        raise ValueError("data longer than fields")
    return out


def build_table(abi):
    table = {}
    for dep, d in abi["deployments"].items():
        for group in GROUPS:
            by = {}
            for f in abi["events"][dep][group]:
                t = topic0(f)
                if t != f["topic0"]:
                    raise SystemExit("topic0 mismatch for %s: %s vs %s" % (signature(f), t, f["topic0"]))
                by[t] = f
            for addr in d["addresses"][group]:
                table[addr.lower()] = (dep, group, by)
    return table


def decode(table, log):
    em = table.get(log["address"].lower())
    if not em:
        return {"decoded": False}
    dep, group, by = em
    f = by.get(log["topics"][0].lower())
    if not f:
        return {"decoded": False}
    idx = [i for i in f["inputs"] if i["indexed"]]
    plain = [i for i in f["inputs"] if not i["indexed"]]
    if len(log["topics"]) != len(idx) + 1:
        return {"decoded": False}
    try:
        args = {}
        for k, inp in enumerate(idx):
            t = log["topics"][k + 1]
            if len(t) != 66:
                raise ValueError("topic size")
            args[inp["name"]] = word_value(inp["type"], t[2:])
        args.update(decode_data(plain, log["data"]))
    except ValueError:
        return {"decoded": False}
    return {"decoded": True, "dep": dep, "src": group, "e": f["name"], "b": int(log["blockNumber"], 16),
            "i": int(log["logIndex"], 16), "h": log["transactionHash"].lower(), "args": args}


# ---------------------------------------------------------------- rule summary (written separately from core.mjs)
def summary(decoded, heads, delay_default):
    out = {}
    for dep in sorted({e["dep"] for e in decoded if e["decoded"]}):
        evs = sorted([e for e in decoded if e["decoded"] and e["dep"] == dep], key=lambda e: (e["b"], e["i"]))
        adv = [(e["b"], e["i"], int(e["args"]["epoch"])) for e in evs if e["e"] == "EpochAdvance"]

        def epoch_at(b, i):
            cur = None
            for ab, ak, ae in adv:
                if (ab, ak) <= (b, i):
                    cur = ae
            if cur is None:
                cur = adv[0][2] - 1 if adv else heads[dep]["epoch"]
            return cur
        started = {ae for _, _, ae in adv}
        policy = {int(e["args"]["epoch"]): int(e["args"]["delayInEpochs"]) for e in evs if e["e"] == "EpochSlashPolicyCaptured"}
        strikes = [(e["args"]["validator"], epoch_at(e["b"], e["i"]), e["b"], e["i"], e["h"]) for e in evs if e["e"] == "SlashedFromIdleness"]
        b1 = []
        for e in evs:
            if e["e"] != "ValidatorBannedIdleness":
                continue
            v, ep = e["args"]["validator"], epoch_at(e["b"], e["i"])
            if ep not in started:
                continue
            n = sum(1 for s in strikes if s[0] == v and s[1] == ep and ((s[2], s[3]) < (e["b"], e["i"]) or s[4] == e["h"]))
            if n < 3:
                b1.append([v, ep, n])
        s1, pairs = [], []
        for e in evs:
            if e["e"] not in ("SlashEnacted", "ValidatorSlash"):
                continue
            v, field, ep = e["args"]["validator"], int(e["args"]["epoch"]), epoch_at(e["b"], e["i"])
            due = field + policy.get(field, delay_default)
            if ep < due:
                s1.append([e["e"], v, field, ep])
            if e["e"] == "ValidatorSlash":
                pairs.append([v, field, e["args"]["validatorSlashing"], e["args"]["delegatorSlashing"]])
        cases = {}
        for e in evs:
            a = e["args"]
            if e["e"].startswith("Tribunal") and "txId" in a and "tribunalIndex" in a and e["e"] != "TribunalSlashPolicyCaptured":
                c = cases.setdefault("%s|%s" % (a["txId"], a["tribunalIndex"]), {"started": False, "verdict": None})
                if e["e"] == "TribunalAppealStarted":
                    c["started"] = True
                if e["e"] == "TribunalAppealFinalized":
                    c["verdict"] = int(a["result"])
        counts = {}
        for e in evs:
            counts[e["e"]] = counts.get(e["e"], 0) + 1
        out[dep] = {"counts": counts, "B1": sorted(b1), "S1": sorted(s1), "applied": sorted(pairs), "cases": cases}
    return out


def check_networks(abi, root):
    """Compare every stored fragment with the Hardhat artifact(s) that declare it."""
    n = 0
    for dep, d in abi["deployments"].items():
        base = os.path.join(root, d["folder"], "abi")
        arts = {
            "tribunal": ["transactions/TribunalAppeal.sol/TribunalAppeal.json"],
            "main": ["ConsensusMainWithFees.sol/ConsensusMainWithFees.json"],
            "phases": ["phases/%s.sol/%s.json" % (p, p) for p in ("RevealingPhase", "FinalizationPhase", "IdlenessPhase", "IdlenessCrank")],
            "idleness": ["transactions/Idleness.sol/Idleness.json"],
            "slash": ["Slash.sol/Slash.json"],
            "staking": ["interfaces/IGenLayerStaking.sol/IGenLayerStaking.json", "staking/StakingBan.sol/StakingBan.json"],
        }
        for group, files in arts.items():
            declared = {}
            for rel in files:
                for e in json.load(open(os.path.join(base, rel), encoding="utf-8"))["abi"]:
                    if e["type"] == "event":
                        declared.setdefault(e["name"], e)
            for f in abi["events"][dep][group]:
                e = declared.get(f["name"])
                if e is None:
                    raise SystemExit("not declared: %s %s %s" % (dep, group, f["name"]))

                def canon(i):
                    return "(%s)" % ",".join(canon(c) for c in i["components"]) if i["type"] == "tuple" else i["type"]
                got = [(i["name"], canon(i), bool(i["indexed"])) for i in e["inputs"]]
                want = [(i["name"], i["type"], bool(i["indexed"])) for i in f["inputs"]]
                if got != want:
                    raise SystemExit("fragment differs: %s %s %s" % (dep, group, f["name"]))
                n += 1
        book = json.load(open(os.path.join(root, d["folder"], "testnet_deployments.json"), encoding="utf-8"))
        c = list(list(book.values())[0].values())[0]
        for group, names in (("tribunal", ["TribunalAppeal"]), ("idleness", ["Idleness"]), ("slash", ["Slash"]), ("staking", ["Staking", "StakingBan"]), ("main", ["ConsensusMainWithFees"])):
            if [c[k].lower() for k in names] != d["addresses"][group]:
                raise SystemExit("address differs: %s %s" % (dep, group))
    print(json.dumps({"fragments_checked": n}))


def main(argv):
    abi = load_fragments()
    if len(argv) == 3 and argv[1] == "--networks":
        check_networks(abi, argv[2])
        return
    table = build_table(abi)
    fx = json.load(open(argv[1], encoding="utf-8"))
    res = {}
    for part in ("scenario", "negative", "coverage"):
        res[part] = [decode(table, log) for log in fx[part]]
    res["summary"] = summary(res["scenario"], fx["head"], fx["viewDelay"])
    print(json.dumps(res, sort_keys=True))


if __name__ == "__main__":
    main(sys.argv)
