// Kohtaamisen vesipaikat: suo ja pitkospuut, vesiputous ja astinkivet, lautta joella. Suunnitelmat ja piirto.
//   m.bog       (x, y) => etäisyys suon reunasta (< 0 = suota); tie on suolla pitkospuina
//   m.fall      { face, upper, hw, veil, ... }   putous kallion reunassa; veil = vesiverho, jonka läpi voi kulkea mutta ei näe
//   m.landings   [{ L, R }]   laiturien reunat kuten silloilla (streamBridges)
//   m.raft      { t: 'raft', x, y, w, h, a }   lautta, myös pelinjohtajan siirrettävä tile (loose.mjs)
const TAU = Math.PI * 2, INK = '#111', clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const css = c => `rgb(${c.map(Math.round).join(',')})`, trace = (x, p, P) => { x.beginPath(); p.forEach(([a, b], k) => k ? x.lineTo(a * P, b * P) : x.moveTo(a * P, b * P)); x.closePath(); };

/** Putous: kallio toisella pitkällä sivulla, sen reunalta putoava vesi, joki vastakkaiselle reunalle ja luola verhon takana. */
export function planFalls(sr, N, C, R, anchors, withRoad, { polyDist, wavyRoad, smoothLine }) {
  const horiz = C >= R, Q = horiz ? (a, b) => [a, b] : (a, b) => [b, a], LA = horiz ? C : R, LB = horiz ? R : C;
  const mid = anchors.map(q => [q.x + q.w / 2, q.y + q.h / 2]), along = mid.map(p => horiz ? p[0] : p[1]), deep = mid.map(p => horiz ? p[1] : p[0]), gap = s => Math.min(...deep.map(t => s ? t : LB - t), 1e9);
  const low = gap(1) === gap(0) ? sr.f() < 0.5 : gap(1) > gap(0), toB = t => low ? t : LB - t, D = clamp(LB * sr.rf(0.36, 0.42), 10, 17), open = LB - D, hw = 2.5;
  // Putouksen paikka kaukana portaista
  let best = null; for (let k = 0; k < 60; k++) {
    const a0 = Math.floor(LA * sr.rf(0.34, 0.66)) + 0.5, end = clamp(a0 + sr.rf(-7, 7), 4, LA - 4), pts = smoothLine([Q(a0, toB(D - 0.2)), Q(a0, toB(D + 3)), Q((a0 + end) / 2 + sr.rf(-1.5, 1.5), toB(D + open * 0.6)), Q(end, toB(LB + 1.5))], 3);
    const free = Math.min(12, ...mid.map(p => polyDist(pts, ...p) - hw), ...along.map(a => Math.abs(a - a0) - 2)); if (!best || free > best.free) best = { a0, pts, free }; if (free > 4) break;
  }
  const { a0, pts } = best, s = sr.f() < 0.5 ? 1 : -1, tb = D + open * sr.rf(0.42, 0.52), at = (a, t, r) => { const [x, y] = Q(clamp(a, r + 1.5, LA - r - 1.5), toB(Math.max(t, r + 1.3))); return { x, y, r }; };
  const line = wavyRoad(sr, Q(-1.5, toB(tb + sr.rf(-1, 2))), Q(LA + 1.5, toB(tb + sr.rf(-1, 2))), 1.2), A = at(a0 + s * 3.6, D - 4.4, 2.2), B = at(a0 + s * sr.rf(8, 9.5), sr.rf(3.9, Math.max(4, D - 5.8)), 2.5), mouth = Q(a0 + s * 1.3, toB(D + 1));
  const cave = (x, y) => { const n = (N.fbm(x * 0.5 + 13, y * 0.5 + 29) - 0.5) * 1.1; return Math.min(polyDist([[A.x, A.y], mouth], x, y) - 1.15, Math.hypot(x - A.x, y - A.y) - A.r + n, Math.hypot(x - B.x, y - B.y) - B.r + n, polyDist([[A.x, A.y], [B.x, B.y]], x, y) - 1.35); };
  let cross = pts[0], cd = Infinity; for (let k = 0; k + 1 < pts.length; k++) for (let t = 0; t < 1; t += 0.1) { const p = [0, 1].map(i => pts[k][i] + (pts[k + 1][i] - pts[k][i]) * t), d = polyDist(line, ...p); if (d < cd) { cd = d; cross = p; } }
  const holes = mid.flatMap(([x, y]) => { const n = Math.ceil(Math.hypot(cross[0] - x, cross[1] - y) / 1.5); return Array.from({ length: n + 1 }, (_, k) => [x + (cross[0] - x) * k / (n || 1), y + (cross[1] - y) * k / (n || 1), k ? 2 : 3.2]); });
  const rock = (x, y) => { const a = horiz ? x : y, b = horiz ? y : x, t = low ? b : LB - b, calm = clamp((Math.abs(a - a0) - 3.5) / 5, 0, 1); let d = t - D * (1 - 0.25 * ((a - a0) / LA * 2) ** 2) - (N.fbm(x * 0.2 + 9, y * 0.2 + 5) - 0.5) * 4 * calm; for (const [p, q, r] of holes) d = Math.max(d, r - Math.hypot(x - p, y - q)); return d; };
  const upper = smoothLine([Q(a0 - s * 1.3, toB(D + 0.2)), Q(a0 - s * 2, toB(D - 3)), Q(a0 - s * sr.rf(4.5, 7), toB(D * 0.5)), Q(a0 - s * sr.rf(7, 11), toB(-1.5))], 3), face = (a, t) => Q(a0 + a, toB(D + t));
  return { rock, cave, chambers: [A, B], mouth, cx: cross[0], cy: cross[1], road: withRoad ? { pts: line, hw: sr.rf(1, 1.2) } : null, clearR: open * 0.55, stream: { pts, hw }, line, fall: { face, upper, hw, uw: 1.05, seed: sr.ri(1, 1e9), veil: [...face(-s * 0.4, -0.05), ...face(s * 3.8, -0.05)] } };
}
/** Astinkivet: yhtenäinen ruutureitti rannalta toiselle linjan kohdalla. */
export function steppingStones(C, R, line, wDist, polyDist, usable) {
  const near = new Map(), sideOf = (x, y) => { let k = 0, d = Infinity; line.forEach((p, i) => { const e = Math.hypot(p[0] - x, p[1] - y); if (e < d) { d = e; k = i; } }); return k; };
  for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) { const x = i + 0.5, y = j + 0.5, w = wDist(x, y); if (w < 1.5 && polyDist(line, x, y) < 0.85 && usable(j * C + i)) near.set(j * C + i, w); }
  const wet = [...near].filter(([, w]) => w < 0), mid = wet.reduce((a, [k]) => a + sideOf(k % C + 0.5, Math.floor(k / C) + 0.5), 0) / (wet.length || 1), ahead = k => sideOf(k % C + 0.5, Math.floor(k / C) + 0.5) > mid;
  const from = new Map(), q = [...near].filter(([k, w]) => w >= 0 && !ahead(k)).map(([k]) => k); for (const k of q) from.set(k, -1);
  for (const k of q) { if (near.get(k) >= 0 && ahead(k)) { const path = []; for (let c = k; c >= 0; c = from.get(c)) path.push([c % C, Math.floor(c / C)]); return path.reverse(); }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = k % C + dx, y = Math.floor(k / C) + dy, n = y * C + x; if (x < 0 || y < 0 || x >= C || y >= R || from.has(n) || !near.has(n)) continue; from.set(n, k); q.push(n); } }
  return [];
}
/** Leveä joki lauttapaikalle: paikka, joka on kauimpana portaista. */
export function ferryRiver(sr, C, R, horiz, anchors, { polyDist, wavyRoad }) {
  const hw = clamp(Math.min(C, R) * sr.rf(0.14, 0.17), 4, 6); let best = null;
  for (let k = 0; k < 80; k++) { const a = horiz ? [C * sr.rf(0.32, 0.68), -1.5] : [-1.5, R * sr.rf(0.34, 0.66)], b = horiz ? [C * sr.rf(0.32, 0.68), R + 1.5] : [C + 1.5, R * sr.rf(0.34, 0.66)], pts = wavyRoad(sr, a, b, 1.6), free = Math.min(5, ...anchors.map(q => polyDist(pts, q.x + q.w / 2, q.y + q.h / 2) - hw)); if (!best || free > best.free) best = { pts, free }; if (free > 3) break; }
  return { pts: best.pts, hw };
}
/** Laiturit tien päissä, lautta toisen laiturin päässä ja köysi joen yli. */
export function planFerry(m, sr, road, cx, cy, wDist) {
  const T = []; for (let i = 0; i + 1 < road.pts.length; i++) { const [a, b] = [road.pts[i], road.pts[i + 1]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1)); for (let k = 0; k < n; k++) T.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); }
  let mid = 0, d = Infinity; T.forEach((p, k) => { const e = Math.hypot(p[0] - cx, p[1] - cy); if (e < d) { d = e; mid = k; } });
  let i = mid, j = mid; while (i > 0 && wDist(...T[i]) < 0.1) i--; while (j < T.length - 1 && wDist(...T[j]) < 0.1) j++;
  const E = [T[i], T[j]], W = Math.hypot(E[1][0] - E[0][0], E[1][1] - E[0][1]), u = [(E[1][0] - E[0][0]) / W, (E[1][1] - E[0][1]) / W], n = [-u[1], u[0]], len = 0.9   /* laituri juuri rannan yli: lautalle jää matkaa */, at = (k, t, o) => { const g = k ? -1 : 1; return [E[k][0] + u[0] * g * t + n[0] * o, E[k][1] + u[1] * g * t + n[1] * o]; };
  m.landings = [0, 1].map(k => { const ts = Array.from({ length: Math.round((len + 1.2) / 0.1) + 1 }, (_, q) => q * 0.1 - 1.2); return { L: ts.map(t => at(k, t, 0.85)), R: ts.map(t => at(k, t, -0.85)) }; });
  const side = sr.f() < 0.5 ? 0 : 1, w = Math.min(3.2, W - len * 2 - 2.1), [x, y] = at(side, len + 0.12 + w / 2, 0);
  m.raft = { t: 'raft', x, y, w, h: 2.6, a: Math.atan2(u[1], u[0]), s: sr.ri(1, 1e9), ends: [0, 1].map(k => at(k, len + 0.12 + w / 2, 0)) }; m.rope = [at(0, -0.3, 1.5), at(1, -0.3, 1.5)];
  // Kuivat ruudut: laiturit ja lautta
  const inRaft = (px, py) => { const a = (px - x) * u[0] + (py - y) * u[1], b = (px - x) * n[0] + (py - y) * n[1]; return Math.abs(a) < w / 2 + 0.2 && Math.abs(b) < 1.3; };
  m.deckAt = (px, py) => inRaft(px, py) || [0, 1].some(k => { const g = k ? -1 : 1, a = ((px - E[k][0]) * u[0] + (py - E[k][1]) * u[1]) * g, b = (px - E[k][0]) * n[0] + (py - E[k][1]) * n[1]; return a > -1.2 && a < len + 0.35 && Math.abs(b) < 0.86; });
  return { ends: E };
}

// ---------- Piirto ----------
export function drawBoards(x, list, P) {
  x.save(); x.strokeStyle = INK; x.fillStyle = '#fff'; x.lineCap = x.lineJoin = 'round';
  for (const b of list) {
    trace(x, [...b.L, ...[...b.R].reverse()], P); x.fill(); x.lineWidth = Math.max(0.7, P * 0.026);
    x.beginPath(); for (let k = 0; k < b.L.length; k += 3) { x.moveTo(b.L[k][0] * P, b.L[k][1] * P); x.lineTo(b.R[k][0] * P, b.R[k][1] * P); } x.stroke();
    x.lineWidth = Math.max(1, P * 0.05); x.beginPath(); for (const E of [b.L, b.R]) E.forEach(([u, v], k) => k ? x.lineTo(u * P, v * P) : x.moveTo(u * P, v * P)); x.stroke();
  }
  x.restore();
}
export const tintBoards = (x, list, P, col) => { x.fillStyle = css(col); for (const b of list) { trace(x, [...b.L, ...[...b.R].reverse()], P); x.fill(); } };
export function drawRaft(x, f, P, tint = false) {
  const w = f.w / 2, h = f.h / 2, n = 7, box = (a, b, c, d) => { x.beginPath(); x.rect(a * P, b * P, c * P, d * P); x.fill(); if (!tint) x.stroke(); };
  x.save(); x.translate(f.x * P, f.y * P); x.rotate(f.a); x.strokeStyle = INK; x.lineJoin = 'round';
  if (tint) { x.fillStyle = 'rgba(20,40,60,0.3)'; x.fillRect((-w - 0.07) * P, (-h - 0.07) * P, (f.w + 0.14) * P, (f.h + 0.14) * P); }
  for (let k = 0; k < n; k++) { const o = ((f.s >> k) & 3) * 0.05; x.fillStyle = tint ? css([[196, 150, 98], [184, 138, 88], [204, 160, 108]][k % 3]) : '#fff'; x.lineWidth = Math.max(1, P * 0.045); box(-w + o, -h + f.h * k / n, f.w - o * 1.6, f.h / n); }
  x.fillStyle = tint ? css([160, 116, 72]) : '#fff'; for (const a of [-w * 0.68, w * 0.68]) box(a - 0.11, -h, 0.22, f.h);
  x.restore();
}
export function drawRope(x, m, P) {
  const [a, b] = m.rope; x.save(); x.strokeStyle = INK; x.fillStyle = '#fff'; x.lineWidth = Math.max(0.8, P * 0.04); x.beginPath(); x.moveTo(a[0] * P, a[1] * P); x.lineTo(b[0] * P, b[1] * P); x.stroke();
  for (const p of [a, b]) { x.beginPath(); x.arc(p[0] * P, p[1] * P, 0.17 * P, 0, TAU); x.fill(); x.stroke(); } x.restore();
}
export function drawSteps(x, cells, P, rngOf, tint = null) {
  x.save(); x.strokeStyle = INK; x.lineWidth = Math.max(1, P * 0.05); x.fillStyle = tint ? css(tint) : '#fff';
  for (const [i, j] of cells.slice(1, -1)) { const q = rngOf(i * 733 + j * 97 + 5), r = q.rf(0.34, 0.42), ph = q.f() * TAU, p = Array.from({ length: 7 }, (_, k) => { const a = ph + k / 7 * TAU, d = r * q.rf(0.86, 1.08); return [i + 0.5 + Math.cos(a) * d, j + 0.5 + Math.sin(a) * d * 0.9]; }); trace(x, p, P); x.fill(); if (tint) continue; x.stroke(); x.save(); x.lineWidth = Math.max(0.6, P * 0.025); x.beginPath(); x.moveTo((i + 0.35) * P, (j + 0.42) * P); x.lineTo((i + 0.6) * P, (j + 0.38) * P); x.stroke(); x.restore(); }
  x.restore();
}
const fallArea = f => { const e = f.hw, top = [-e, -0.5 * e, 0, 0.5 * e, e].map((a, k) => f.face(a, -0.55 - 0.12 * (k % 2))); return [...top, f.face(e + 0.15, 1), f.face(-e - 0.15, 1)]; };
const ribbon = (pts, hw) => { const nrm = pts.map((_, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; }), side = s => pts.map((p, i) => { const w = hw + Math.sin(i * 1.3 + s) * 0.1; return [p[0] + nrm[i][0] * w * s, p[1] + nrm[i][1] * w * s]; }); return [side(1), side(-1)]; };
/** Yläjuoksu kallion päällä, putoava vesi ja vaahto. */
export function drawFall(x, f, P, rngOf) {
  const q = rngOf(f.seed), [L, R] = ribbon(f.upper, f.uw), to = (a, t) => f.face(a, t).map(v => v * P); x.save(); x.strokeStyle = INK; x.fillStyle = '#fff'; x.lineCap = x.lineJoin = 'round';
  trace(x, [...L, ...[...R].reverse()], P); x.fill(); x.lineWidth = Math.max(1, P * 0.055); x.beginPath(); for (const B of [L, R]) B.forEach(([a, b], k) => k ? x.lineTo(a * P, b * P) : x.moveTo(a * P, b * P)); x.stroke();
  x.lineWidth = Math.max(0.7, P * 0.03); x.beginPath(); for (let k = 2; k + 2 < f.upper.length; k++) for (const o of [-0.5, 0, 0.5]) if (q.f() < 0.5) { const [ax, ay] = f.upper[k], [bx, by] = f.upper[k + 1], l = Math.hypot(bx - ax, by - ay) || 1, n = [-(by - ay) / l * o, (bx - ax) / l * o], e = Math.min(1, 0.7 / l); x.moveTo((ax + n[0]) * P, (ay + n[1]) * P); x.lineTo((ax + (bx - ax) * e + n[0]) * P, (ay + (by - ay) * e + n[1]) * P); } x.stroke();
  trace(x, fallArea(f), P); x.fill();
  // Putouksen huuli, vesisäikeet ja vaahtokaaret
  x.lineWidth = Math.max(1.4, P * 0.08); x.beginPath(); fallArea(f).slice(0, 5).forEach(([a, b], k) => k ? x.lineTo(a * P, b * P) : x.moveTo(a * P, b * P)); x.stroke();
  x.lineWidth = Math.max(0.7, P * 0.032); x.beginPath(); for (let a = -f.hw + 0.1; a < f.hw; a += q.rf(0.14, 0.24)) { x.moveTo(...to(a, -0.45 + q.rf(0, 0.25))); x.lineTo(...to(a + q.rf(-0.05, 0.05), q.rf(0.35, 0.95))); } x.stroke();
  x.lineWidth = Math.max(0.8, P * 0.035); for (let a = -f.hw; a < f.hw; a += 0.36) { x.beginPath(); x.arc(...to(a + 0.18, 1.1 + q.rf(-0.12, 0.25)), P * q.rf(0.16, 0.26), 0, TAU); x.fill(); x.stroke(); }
  x.restore();
}
export function tintFall(x, f, P, col) {
  const [L, R] = ribbon(f.upper, f.uw); x.save(); x.fillStyle = css(col); trace(x, [...L, ...[...R].reverse()], P); x.fill(); trace(x, fallArea(f), P); x.fill();
  x.fillStyle = 'rgba(255,255,255,0.55)'; trace(x, fallArea(f), P); x.fill(); x.filter = `blur(${(P * 0.2).toFixed(1)}px)`; x.fillStyle = 'rgba(255,255,255,0.8)'; trace(x, [f.face(-f.hw, 0.8), f.face(f.hw, 0.8), f.face(f.hw * 0.9, 1.9), f.face(-f.hw * 0.9, 1.9)], P); x.fill(); x.restore();
}
