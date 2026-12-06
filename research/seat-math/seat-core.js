// Seat math core: largest-remainder (Hamilton) apportionment with per-holder caps.
// Exact integer arithmetic (BigInt). Mirrors seatmath.py; verify.py cross-checks the two.
const SEAT_GEN = 42000;
function hamilton(pts, seats, caps, redistribute) {
  const n = pts.length;
  const P0 = pts.map(x => BigInt(x));
  const BIG = 10n ** 30n;
  const C = caps ? caps.map(x => BigInt(x)) : P0.map(() => BIG);
  const out = new Array(n).fill(0n);
  let active = [];
  for (let i = 0; i < n; i++) if (P0[i] > 0n && C[i] > 0n) active.push(i);
  let remaining = BigInt(seats);
  if (redistribute) {
    while (true) {
      let P = 0n; for (const i of active) P += P0[i];
      if (P === 0n || remaining <= 0n) break;
      const hit = active.filter(i => remaining * P0[i] >= C[i] * P);
      if (!hit.length) break;
      for (const i of hit) { const take = C[i] < remaining ? C[i] : remaining; out[i] = take; remaining -= take; }
      active = active.filter(i => !hit.includes(i));
    }
  }
  let P = 0n; for (const i of active) P += P0[i];
  const info = { cutoffNum: null, cutoffDen: P, remainderSeats: 0, unfilled: 0, tieAtCutoff: false };
  if (P === 0n || remaining <= 0n) { info.unfilled = P === 0n ? Number(remaining) : 0; return { seats: out.map(Number), info }; }
  const whole = new Map(), frac = new Map(); let sumWhole = 0n;
  for (const i of active) { const q = remaining * P0[i]; whole.set(i, q / P); frac.set(i, q % P); sumWhole += q / P; }
  const R = Number(remaining - sumWhole);
  const order = active.slice().sort((a, b) => {
    const fa = frac.get(a), fb = frac.get(b);
    if (fa !== fb) return fa > fb ? -1 : 1;
    if (P0[a] !== P0[b]) return P0[a] > P0[b] ? -1 : 1;
    return a - b;
  });
  for (const i of active) out[i] += whole.get(i);
  for (let k = 0; k < R; k++) out[order[k]] += 1n;
  info.remainderSeats = R;
  if (R && R < order.length) { info.cutoffNum = frac.get(order[R - 1]); info.tieAtCutoff = frac.get(order[R - 1]) === frac.get(order[R]); }
  if (!redistribute) {
    let cut = 0n;
    for (let i = 0; i < n; i++) if (out[i] > C[i]) { cut += out[i] - C[i]; out[i] = C[i]; }
    info.unfilled = Number(cut);
  }
  return { seats: out.map(Number), info };
}
if (typeof module !== 'undefined') module.exports = { hamilton, SEAT_GEN };
