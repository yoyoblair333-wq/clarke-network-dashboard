#!/usr/bin/env python3
"""Independent check of every number in the seat-math page, the visual and results.json.

Uses its own largest-remainder implementation (fractions.Fraction, no shared code with
seatmath.py), recomputes every example, checks the printed strings exist on the page and
visual, and runs the page's JavaScript allocator against this one on 400 random cases.
Usage (from the repo root): python3 research/seat-math/verify.py docs/seat-math.html research/seat-math/visual.html research/seat-math/results.json docs/seat-math-core.js
"""
import json, random, subprocess, sys, hashlib
from fractions import Fraction as F

page, visual, resf, corejs = sys.argv[1:5]
P = open(page).read(); V = open(visual).read(); R = json.load(open(resf))
fails = []; checks = 0
def ok(cond, msg):
    global checks; checks += 1
    if not cond: fails.append(msg)
def on_page(s): ok(s in P, f"page missing: {s!r}")
def on_visual(s): ok(s in V, f"visual missing: {s!r}")
fmt = lambda x: f"{round(x):,}"

def lr(points, S, caps=None, reshare=True):
    """Largest remainder with caps; Fraction quotas; tie: larger points, then index."""
    n = len(points); caps = caps or [10**9] * n
    seats = [0] * n; live = [i for i in range(n) if points[i] > 0 and caps[i] > 0]; left = S
    while reshare:
        tot = sum(points[i] for i in live)
        if not tot or left <= 0: break
        q = {i: F(left * points[i], tot) for i in live}
        full = [i for i in live if q[i] >= caps[i]]
        if not full: break
        for i in full: seats[i] = min(caps[i], left); left -= seats[i]
        live = [i for i in live if i not in full]
    tot = sum(points[i] for i in live)
    if not tot or left <= 0: return seats, 0
    q = {i: F(left * points[i], tot) for i in live}
    for i in live: seats[i] += q[i].numerator // q[i].denominator
    rem = left - sum(q[i].numerator // q[i].denominator for i in live)
    rank = sorted(live, key=lambda i: (-(q[i] - int(q[i])), -points[i], i))
    for i in rank[:rem]: seats[i] += 1
    cut = 0
    if not reshare:
        for i in range(n):
            if seats[i] > caps[i]: cut += seats[i] - caps[i]; seats[i] = caps[i]
    return seats, cut

pts = lambda g, s, t: g * max(0, t - s)
cap = lambda g: g // 42000

# 1. timing
tab = {(45, 7): "49,737", (45, 14): "60,968", (45, 30): "126,000", (60, 7): "47,547", (60, 14): "54,783",
       (60, 30): "84,000", (90, 7): "45,542", (90, 14): "49,737", (90, 30): "63,000"}
for (T, d), s in tab.items():
    v = F(42000 * T, T - d); ok(fmt(v) == s, f"timing {T},{d}: {fmt(v)} != {s}"); on_page(s)
ok(F(42000 * 60, 30) / 42000 == 2 and F(42000 * 45, 15) / 42000 == 3 and F(42000 * 90, 60) / 42000 == F(3, 2), "multiples")
for r in R["timing"]:
    ok(abs(r["gen_needed"] - float(F(42000 * r["snapshot_day"], r["snapshot_day"] - r["start_day"]))) < 1e-6, "results timing")
on_visual("84,000 GEN"); on_visual("84k (2×)")
# 2. crossover: quota of 42k day-0 staker = S*42k*T/(G*T) = 1  <=>  G = S*42k
for S, s in ((514, "21,588,000"), (400, "16,800,000"), (300, "12,600,000")):
    G = S * 42000; ok(F(S * 42000 * 60, G * 60) == 1 and fmt(G) == s, f"crossover {S}"); on_page(s)
    ok(R["crossover"][str(S)] == G, f"results crossover {S}")
ok(1543 // 3 == 514 and abs(1543 / 3 - 514.33) < 0.005, "514 bound"); on_page("514.33")
on_visual("21.6M GEN"); ok(round(514 * 42000 / 1e6, 1) == 21.6, "21.6M")
# 3. cap example
g, s, T, S = [84000, 126000, 84000], [0, 50, 40], 60, 5
p = [pts(g[i], s[i], T) for i in range(3)]; c = [cap(x) for x in g]
ok(p == [5040000, 1260000, 1680000] and c == [2, 3, 2], "cap example points/caps")
ok([round(float(F(S * x, sum(p))), 3) for x in p] == [3.158, 0.789, 1.053], "cap example quotas")
ok(lr(p, S)[0] == [3, 1, 1], "cap example uncapped")
ok(lr(p, S, c, True) == ([2, 1, 2], 0), "cap example reshare")
ok(lr(p, S, c, False) == ([2, 1, 1], 1), "cap example forfeit")
for x in ("5,040,000", "1,260,000", "1,680,000", "3.158", "0.789", "1.053", "1 (1 seat unfilled)"): on_page(x)
ok(R["cap_example"]["reshare"] == [2, 1, 2] and R["cap_example"]["forfeit"] == [2, 1, 1], "results cap")
# 4. population paradox
g, s = [126000, 84000, 420000], [4, 0, 4]
p5 = [pts(g[i], s[i], 5) for i in range(3)]; p6 = [pts(g[i], s[i], 6) for i in range(3)]
c = [cap(x) for x in g]
ok(p5 == [126000, 420000, 420000] and p6 == [252000, 504000, 840000], "paradox points")
ok(lr(p5, 3, c)[0] == [1, 1, 1] and lr(p6, 3, c)[0] == [0, 1, 2], "paradox seats")
ok(lr(p5, 3)[0] == [1, 1, 1] and lr(p6, 3)[0] == [0, 1, 2], "paradox seats uncapped (caps do not bind)")
sh5, sh6 = F(p5[0], sum(p5)), F(p6[0], sum(p6)); ok(sh6 > sh5, "A share rises")
ok(f"{float(sh5)*100:.1f}%" == "13.0%" and f"{float(sh6)*100:.1f}%" == "15.8%", "paradox shares")
q5 = [F(3 * x, sum(p5)) for x in p5]; q6 = [F(3 * x, sum(p6)) for x in p6]
ok([f"{float(x):.3f}" for x in q5] == ["0.391", "1.304", "1.304"], "paradox q5")
ok([f"{float(x):.3f}" for x in q6] == ["0.474", "0.947", "1.579"], "paradox q6")
for x in ("126,000 (13.0%)", "252,000 (15.8%)", "0.391", "1.304", "0.474", "0.947", "1.579"): on_page(x)
ok(R["population_paradox"]["alloc_next"] == [0, 1, 2], "results paradox")
# 5. Alabama
p = [42000 * 10, 126000 * 10, 126000 * 10]
ok(lr(p, 3)[0] == [1, 1, 1] and lr(p, 4)[0] == [0, 2, 2], "alabama")
ok([f"{float(F(3*x, sum(p))):.3f}" for x in p] == ["0.429", "1.286", "1.286"], "alabama q3")
ok([f"{float(F(4*x, sum(p))):.3f}" for x in p] == ["0.571", "1.714", "1.714"], "alabama q4")
for x in ("0.429, 1.286, 1.286", "0.571, 1.714, 1.714", "<b>1, 1, 1</b>", "<b>0, 2, 2</b>"): on_page(x)
# 6. ties
ok(f"{float(F(514, 600)):.3f}" == "0.857" and 514 // 600 == 0, "tie"); on_page("0.857")
# 7. referral
ok(F(42000, 1) / F(1, 10) == 420000, "referral"); on_page("420,000 GEN of referees")
# 8. cutoff simulation (same generator; allocation recomputed here)
rng = random.Random(104); mult = [1] * 60 + [2] * 20 + [3] * 10 + [5] * 6 + [10] * 4
gg = [42000 * rng.choice(mult) for _ in range(2000)]; ss = [rng.randrange(0, 60) for _ in range(2000)]
pp = [pts(gg[i], ss[i], 60) for i in range(2000)]; cc = [cap(x) for x in gg]
al, _ = lr(pp, 514, cc)
ok(sum(al) == 514 and sum(1 for x in al if x) == 462, f"sim seated {sum(1 for x in al if x)}")
live_tot = sum(pp)  # no caps bind in this field? check, then cutoff
ok(all(F(514 * pp[i], live_tot) < cc[i] for i in range(2000)), "sim: no caps bind")
q = [F(514 * x, live_tot) for x in pp]; fr = sorted((x - int(x) for x in q), reverse=True)
rem = 514 - sum(int(x) for x in q); ok(rem == 428, f"sim leftover {rem}")
ok(f"{float(fr[rem-1]):.3f}" == "0.286", f"sim cutoff {float(fr[rem-1])}")
for x in ("<b>428 of the 514 seats</b>", "<b>0.286 or more</b>", "462 holders"): on_page(x)
# 9. Clarke snapshot context
import csv
rows = list(csv.DictReader(open(__import__("os").path.join(__import__("os").path.dirname(page), "clarke-validators-snapshot-2026-12-02.csv"))))
okr = [r for r in rows if float(r["self_stake_gen"]) >= 42000]
ok(len(rows) == 47 and len(okr) == 32 and sum(float(r["self_stake_gen"]) for r in okr) == 1347024, "snapshot")
for x in ("47 validators registered", "<b>32 at or above 42,000 GEN</b>", "1,347,024"): on_page(x)
# 10. JS allocator vs this one
rng = random.Random(7); cases = []
for _ in range(400):
    n = rng.randint(1, 30); pts_ = [rng.choice([0, rng.randint(1, 50), 42000 * rng.randint(1, 5) * rng.randint(1, 60)]) for _ in range(n)]
    caps_ = [rng.randint(0, 6) for _ in range(n)]; S = rng.randint(1, 40); re = rng.random() < .5
    cases.append({"p": pts_, "c": caps_, "S": S, "re": re})
js = ("const {hamilton}=require(process.argv[1]);const cs=JSON.parse(require('fs').readFileSync(0));"
      "console.log(JSON.stringify(cs.map(c=>{const r=hamilton(c.p,c.S,c.c,c.re);return [r.seats,r.info.unfilled]})))")
out = json.loads(subprocess.run(["node", "-e", js, __import__("os").path.abspath(corejs)], input=json.dumps(cases), capture_output=True, text=True, check=True).stdout)
mism = 0
for c, o in zip(cases, out):
    py = lr(c["p"], c["S"], c["c"], c["re"])
    # unfilled = seats this rule leaves empty (no eligible holder, or cut by a cap)
    if o[0] != py[0] or o[1] != c["S"] - sum(py[0]): mism += 1
ok(mism == 0, f"JS vs Python mismatches: {mism}/400")
ok(len(out) == 400, "400 JS cases")
print(f"verify: {checks} checks, {len(fails)} failures")
for f_ in fails: print("  FAIL", f_)
sys.exit(1 if fails else 0)
