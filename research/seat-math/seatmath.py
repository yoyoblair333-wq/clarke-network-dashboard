#!/usr/bin/env python3
"""Seat math for GenLayer Pre-Mainnet Staking (Mission 104).

Rules used (quoted from "Testnet Clarke and Pre-Mainnet Staking"):
  * 1 Staking Point per GEN per day, same rate for everyone, no minimum.
  * Eligible for N seats with >= 42k GEN x N staked.
  * share = seats_in_program x your_points / total_points.
  * Whole seats first; leftover seats go to the largest fractional parts.
  * Referral: +10% of referees' points daily, only if referrer has >= 42k GEN staked.
  * Mainnet: 1,543 consensus seats; ~1/3 reserved for early participants.

Everything the post does not pin down (seat count in the program, total
points, snapshot day, how the 42k cap and the share formula combine, tie
breaks) is a scenario input here, never a prediction.

Exact integer arithmetic throughout: points are integers (GEN x whole days),
referral bonuses are handled by working in tenths of a point.

Run: python3 seatmath.py   -> writes results.json, prints a summary.
"""
import json, math, random, sys
from fractions import Fraction

SEAT_GEN = 42_000
MAINNET_SEATS = 1_543
COMMUNITY_SEATS_UPPER = MAINNET_SEATS // 3          # 514 (1,543 / 3 = 514.33)

# ---------------------------------------------------------------- core
def points(gen, start_day, snapshot_day):
    """Staking Points accrued by `gen` GEN staked from start_day to snapshot_day."""
    return gen * max(0, snapshot_day - start_day)

def gen_to_match(gen, start_day, late_day, snapshot_day):
    """GEN a staker starting on late_day needs to equal `gen` staked from start_day."""
    return Fraction(gen * (snapshot_day - start_day), snapshot_day - late_day)

def cap(gen):
    return gen // SEAT_GEN

def hamilton(pts, seats, caps=None, redistribute=True):
    """Largest-remainder (Hamilton) apportionment with optional per-holder caps.

    pts   : list of non-negative integers
    caps  : list of max seats per holder (None = uncapped)
    redistribute=True  ("cap and re-share"): holders whose quota reaches their cap
        are fixed at the cap, removed, and the remaining seats are re-shared.
    redistribute=False ("cap and forfeit"): plain Hamilton, then each holder is
        cut to its cap; the cut seats are reported as unfilled.
    Ties in the fractional part break by larger points, then lower index
    (the post does not specify a tie break).
    Returns (seats_list, info dict).
    """
    n = len(pts)
    big = 10 ** 30
    caps = list(caps) if caps is not None else [big] * n
    out = [0] * n
    active = [i for i in range(n) if pts[i] > 0 and caps[i] > 0]
    remaining = seats
    if redistribute:
        while True:
            P = sum(pts[i] for i in active)
            if P == 0 or remaining <= 0:
                break
            hit = [i for i in active if remaining * pts[i] >= caps[i] * P]
            if not hit:
                break
            for i in hit:
                take = min(caps[i], remaining)
                out[i] = take
                remaining -= take
                active.remove(i)
    P = sum(pts[i] for i in active)
    info = {"cutoff_num": None, "cutoff_den": P, "remainder_seats": 0, "unfilled": 0, "tie_at_cutoff": False}
    if P == 0 or remaining <= 0:
        info["unfilled"] = remaining if P == 0 else 0
        return out, info
    whole = {i: (remaining * pts[i]) // P for i in active}
    frac = {i: (remaining * pts[i]) % P for i in active}
    R = remaining - sum(whole.values())
    order = sorted(active, key=lambda i: (-frac[i], -pts[i], i))
    for i in active:
        out[i] += whole[i]
    winners = order[:R]
    for i in winners:
        out[i] += 1
    info["remainder_seats"] = R
    if R and R < len(order):
        info["cutoff_num"] = frac[order[R - 1]]
        info["tie_at_cutoff"] = frac[order[R - 1]] == frac[order[R]]
    if not redistribute:
        cut = 0
        for i in range(n):
            if out[i] > caps[i]:
                cut += out[i] - caps[i]
                out[i] = caps[i]
        info["unfilled"] = cut
    return out, info

# ---------------------------------------------------------------- analyses
def timing_table():
    rows = []
    for T in (45, 60, 90):
        for d in (0, 7, 14, 30):
            if d >= T:
                continue
            need = gen_to_match(SEAT_GEN, 0, d, T)
            rows.append({"snapshot_day": T, "start_day": d,
                         "gen_needed": float(need), "multiple": float(need / SEAT_GEN)})
    return rows

def crossover():
    """Time-averaged program stake at which 42k from day 0 earns exactly one seat quota.
    quota = S * 42k*T / (G*T) = S*42k/G  -> 1 when G = S*42k."""
    return {S: S * SEAT_GEN for S in (300, 400, 514)}

def find_population_paradox():
    """Smallest toy where holder A's points AND share rise day-over-day, yet A loses a seat.
    All stakes are multiples of 42k and caps never bind (each holder's cap > its seats)."""
    best = None
    rng_g = [SEAT_GEN * k for k in (1, 2, 3, 4, 6, 10)]
    for S in range(3, 11):
        for gA in rng_g:
            for gB in rng_g:
                for gC in rng_g:
                    for sA in range(0, 5):
                        for sB in range(0, 5):
                            for sC in range(0, 5):
                                for t in range(max(sA, sB, sC) + 1, 12):
                                    g = (gA, gB, gC); s = (sA, sB, sC)
                                    p0 = [points(g[i], s[i], t) for i in range(3)]
                                    p1 = [points(g[i], s[i], t + 1) for i in range(3)]
                                    c = [cap(x) for x in g]
                                    a0, i0 = hamilton(p0, S, c)
                                    a1, i1 = hamilton(p1, S, c)
                                    if a1[0] >= a0[0]:
                                        continue
                                    if Fraction(p1[0], sum(p1)) <= Fraction(p0[0], sum(p0)):
                                        continue
                                    if any(a0[i] >= c[i] or a1[i] >= c[i] for i in range(3)):
                                        continue  # keep caps out of it
                                    if i0["tie_at_cutoff"] or i1["tie_at_cutoff"]:
                                        continue
                                    key = (S, sum(g), t)
                                    if best is None or key < best[0]:
                                        best = (key, dict(seats=S, gen=list(g), start=list(s), day=t,
                                                          pts_day=p0, pts_next=p1, alloc_day=a0, alloc_next=a1))
            if best:
                return best[1]
    return best and best[1]

def find_alabama():
    """Smallest toy: same points, one more seat in the program, someone loses a seat."""
    rng_g = [SEAT_GEN * k for k in (1, 2, 3, 4, 6, 10)]
    for S in range(3, 15):
        for gA in rng_g:
            for gB in rng_g:
                for gC in rng_g:
                    for sA in range(0, 6):
                        for sB in range(0, 6):
                            for sC in range(0, 6):
                                T = 10
                                g = (gA, gB, gC); s = (sA, sB, sC)
                                p = [points(g[i], s[i], T) for i in range(3)]
                                c = [cap(x) for x in g]
                                a0, i0 = hamilton(p, S, c)
                                a1, i1 = hamilton(p, S + 1, c)
                                if any(a1[i] >= c[i] for i in range(3)):
                                    continue
                                if i0["tie_at_cutoff"] or i1["tie_at_cutoff"]:
                                    continue
                                if any(a1[i] < a0[i] for i in range(3)):
                                    return dict(seats=S, seats_next=S + 1, gen=list(g), start=list(s), day=T,
                                                pts=p, alloc=a0, alloc_next=a1)
    return None

def cap_example():
    """Five seats, three holders. A has the most points but only 84k staked (cap 2)."""
    g = [84_000, 126_000, 84_000]            # caps 2, 3, 2
    s = [0, 50, 40]
    T = 60
    p = [points(g[i], s[i], T) for i in range(3)]
    c = [cap(x) for x in g]
    S = 5
    reshare, _ = hamilton(p, S, c, redistribute=True)
    forfeit, inf = hamilton(p, S, c, redistribute=False)
    plain, _ = hamilton(p, S, None)
    quotas = [float(Fraction(S * p[i], sum(p))) for i in range(3)]
    return dict(seats=S, gen=g, start=s, day=T, pts=p, caps=c, quotas=quotas, uncapped=plain,
                reshare=reshare, forfeit=forfeit, forfeit_unfilled=inf["unfilled"])

def tie_example():
    """600 identical 42k stakers from day 0, 514 seats: every fractional part ties."""
    n, S, T = 600, 514, 60
    p = [points(SEAT_GEN, 0, T)] * n
    q = Fraction(S, n)
    return dict(holders=n, seats=S, quota=float(q), whole_each=int(q), remainder_seats=S - n * int(q))

def referral():
    """Referral bonus = 10% of referees' points. GEN of referees needed to add the points of
    one extra 42k stake over the same window; plus: the bonus never raises the 42k cap."""
    return {"referee_gen_for_one_42k_equivalent": SEAT_GEN * 10}

def remainder_cutoff_sim(seed=104, holders=2000, S=514, T=60):
    """Exact Hamilton on a synthetic field; reports the fractional cutoff that won a remainder seat."""
    rng = random.Random(seed)
    mult = [1] * 60 + [2] * 20 + [3] * 10 + [5] * 6 + [10] * 4
    g = [SEAT_GEN * rng.choice(mult) for _ in range(holders)]
    s = [rng.randrange(0, T) for _ in range(holders)]
    p = [points(g[i], s[i], T) for i in range(holders)]
    c = [cap(x) for x in g]
    a, info = hamilton(p, S, c)
    P = info["cutoff_den"]
    return dict(seed=seed, holders=holders, seats=S, day=T, seated=sum(1 for x in a if x),
                seats_assigned=sum(a), remainder_seats=info["remainder_seats"],
                cutoff=float(Fraction(info["cutoff_num"], P)) if info["cutoff_num"] is not None else None)

def main():
    res = {
        "constants": {"seat_gen": SEAT_GEN, "mainnet_seats": MAINNET_SEATS,
                      "community_upper": COMMUNITY_SEATS_UPPER},
        "timing": timing_table(),
        "crossover": crossover(),
        "population_paradox": find_population_paradox(),
        "alabama": find_alabama(),
        "cap_example": cap_example(),
        "tie_example": tie_example(),
        "referral": referral(),
        "cutoff_sim": remainder_cutoff_sim(),
        "clarke_snapshot": {"source": "docs/clarke-validators-snapshot-2026-12-02.csv (block 799,243)",
                            "registered": 47, "at_or_above_42k": 32, "stake_at_or_above": 1_347_024},
    }
    json.dump(res, open(sys.argv[1] if len(sys.argv) > 1 else "results.json", "w"), indent=1)
    print(json.dumps(res, indent=1))

if __name__ == "__main__":
    main()
