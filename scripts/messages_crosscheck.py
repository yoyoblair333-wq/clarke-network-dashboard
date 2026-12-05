#!/usr/bin/env python3
"""Independent second decoder for the Message Explorer (standard library only).

Reads the event fragments' names, types and indexed flags from src/messages/abi.mjs (not its topic0 values: every
topic0 is recomputed here with a Keccak-256 written from the specification), decodes every log in a fixture file the
way an ABI decoder must, and prints one JSON object per log. test/messages.test.mjs runs this script and compares its
output with src/messages/core.mjs field by field.

    python3 -I scripts/messages_crosscheck.py test/fixtures/messages-chain.json
    python3 -I scripts/messages_crosscheck.py --networks <genlayer-networks checkout>   # fragments vs the artifacts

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
_M = (1 << 64) - 1


def _rol(v, n):
    return ((v << n) | (v >> (64 - n))) & _M if n else v


def _f(a):
    for rc in _RC:
        c = [a[x][0] ^ a[x][1] ^ a[x][2] ^ a[x][3] ^ a[x][4] for x in range(5)]
        d = [c[(x - 1) % 5] ^ _rol(c[(x + 1) % 5], 1) for x in range(5)]
        a = [[a[x][y] ^ d[x] for y in range(5)] for x in range(5)]
        b = [[0] * 5 for _ in range(5)]
        for x in range(5):
            for y in range(5):
                b[y][(2 * x + 3 * y) % 5] = _rol(a[x][y], _ROT[x][y])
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
            x, y = i % 5, i // 5
            a[x][y] ^= int.from_bytes(block[8 * i:8 * i + 8], "little")
        a = _f(a)
    out = b"".join(a[i % 5][i // 5].to_bytes(8, "little") for i in range(4))
    return out


assert keccak256(b"").hex() == "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
assert keccak256(b"Transfer(address,address,uint256)").hex() == "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"

# ---------------------------------------------------------------- fragments
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_fragments():
    text = open(os.path.join(ROOT, "src", "messages", "abi.mjs"), encoding="utf-8").read()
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


def decode_data(inputs, data):
    raw = data[2:]
    if len(raw) % 64:
        raise ValueError("not whole words")
    words = [raw[k:k + 64] for k in range(0, len(raw), 64)]
    if len(words) < len(inputs):
        raise ValueError("short")
    out, end = {}, len(inputs)
    for k, inp in enumerate(inputs):
        if inp["type"] == "bytes":
            off = int(words[k], 16)
            if off % 32 or off // 32 < len(inputs) or off // 32 >= len(words):
                raise ValueError("offset")
            at = off // 32
            n = int(words[at], 16)
            nw = (n + 31) // 32
            if at + 1 + nw > len(words):
                raise ValueError("bytes past end")
            blob = "".join(words[at + 1:at + 1 + nw])
            if blob[2 * n:].strip("0"):
                raise ValueError("padding")
            out[inp["name"]] = "0x" + blob[:2 * n].lower()
            end = max(end, at + 1 + nw)
        else:
            out[inp["name"]] = word_value(inp["type"], words[k])
    if end != len(words):
        raise ValueError("data longer than fields")
    return out


def build_table(abi):
    table = {}
    for dep, d in abi["deployments"].items():
        for group in ("messages", "payments", "main"):
            by = {}
            for f in abi["events"][dep][group]:
                t = topic0(f)
                if t != f["topic0"]:
                    raise SystemExit("topic0 mismatch for %s: %s vs %s" % (signature(f), t, f["topic0"]))
                by[t] = f
            table[d[group].lower()] = (dep, group, by)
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
    tx = args.get("txId") or args.get("tx_id") or args.get("parentTxId") or ""
    return {"decoded": True, "dep": dep, "src": group, "e": f["name"], "b": int(log["blockNumber"], 16),
            "i": int(log["logIndex"], 16), "h": log["transactionHash"].lower(), "tx": tx, "args": args}


def summary(decoded):
    """Per deployment: failure counts by kind, parent->child edges, and external message keys."""
    fail = {"InternalMessageCreationFailed", "InternalChildFeeSetupFailed", "MessageExternalOutOfGas", "MessageExternalGasLimitExceeded",
            "MessageExternalError", "ExternalMessageFailedRefundable", "ExternalMessageReimbursementFailed", "ExternalMessageExecutionUnfunded",
            "ExternalExecRemainderSettlementFailed", "UnissuedMessagesAtFinalization", "ValueWithdrawalFailed", "AcceptanceMessageUnbacked",
            "ExternalOnAcceptanceMessageCancelled"}
    out = {}
    for ev in decoded:
        if not ev["decoded"]:
            continue
        s = out.setdefault(ev["dep"], {"failures": {}, "edges": [], "external": []})
        if ev["e"] in fail:
            s["failures"][ev["e"]] = s["failures"].get(ev["e"], 0) + 1
        a = ev["args"]
        if ev["e"] == "InternalMessageEffectCommitted":
            s["edges"].append([a["txId"], a["childTxId"]])
        if ev["e"] == "InternalChildFeeSetupFailed":
            s["edges"].append([a["parentTxId"], a["childTxId"]])
        if "msgIdx" in a:
            key = [ev["tx"], a["msgIdx"]]
            if key not in s["external"]:
                s["external"].append(key)
    for s in out.values():
        s["edges"] = sorted({tuple(e) for e in s["edges"]})
        s["edges"] = [list(e) for e in s["edges"]]
        s["external"].sort()
    return out


def check_networks(abi, root):
    """Compare every stored fragment with the Hardhat artifact it was copied from."""
    n = 0
    names = {"messages": "Messages", "payments": "MessagePayments", "main": "ConsensusMainWithFees"}
    for dep, d in abi["deployments"].items():
        for group, cname in names.items():
            art = json.load(open(os.path.join(root, d["folder"], "abi", cname + ".sol", cname + ".json"), encoding="utf-8"))
            evs = {e["name"]: e for e in art["abi"] if e["type"] == "event"}
            for f in abi["events"][dep][group]:
                e = evs[f["name"]]
                got = [{"name": i["name"], "type": i["type"], "indexed": bool(i["indexed"])} for i in e["inputs"]]
                if got != f["inputs"]:
                    raise SystemExit("fragment differs: %s %s %s" % (dep, group, f["name"]))
                n += 1
            if group != "main" and len(evs) != len(abi["events"][dep][group]):
                raise SystemExit("event count differs: %s %s" % (dep, group))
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
    res["summary"] = summary(res["scenario"])
    print(json.dumps(res, sort_keys=True))


if __name__ == "__main__":
    main(sys.argv)
