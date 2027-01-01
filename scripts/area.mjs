// Aluekartta: laaja maasto vinosti ylhäältä piirrettynä (vuoret, kukkulat, metsät, joet, suot, rannikko).
// Paikat, tieverkko ja nimet lasketaan samasta siemenestä. Yksikkö on pikseli mittakaavassa 1; scale suurentaa piirroksen.
import { textWidth, drawLetters } from './lettering.mjs';
const TAU = Math.PI * 2, G = 5, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t, step = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function rngOf(seed) { let s = seed >>> 0; const f = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return { f, rf: (a, b) => a + (b - a) * f(), ri: (a, b) => a + Math.floor(f() * (b - a + 1)) }; }
function noiseOf(seed) {
  const h = (x, y) => { let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const v = (x, y) => { const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), w = b * b * (3 - 2 * b); return mix(mix(h(i, j), h(i + 1, j), u), mix(h(i, j + 1), h(i + 1, j + 1), u), w); };
  return (x, y, o = 4) => { let s = 0, a = 0.5, t = 0; for (let k = 0; k < o; k++) { s += a * v(x + k * 17.3, y - k * 9.1); t += a; a *= 0.5; x *= 2; y *= 2; } return s / t; };
}
// ---------- Saaret ----------
export const AREA_ISLES = ['island', 'mainisle', 'isles'];   // yksi iso saari, pääsaari ja pikkusaaria, saaristo
// Saarten paikat: soikioita, jotka eivät osu toisiinsa; kohina muotoilee rannat
function islePlan(side, W, H, seed) {
  const r = rngOf(seed ^ 0x15a9d), A = W * H / (1568 * 1120), out = [], fits = q => q.x - q.a > 50 && q.x + q.a < W - 50 && q.y - q.b > 50 && q.y + q.b < H - 50 && out.every(o => { const t = Math.atan2(q.y - o.y, q.x - o.x), ray = z => 1 / Math.hypot(Math.cos(t) / z.a, Math.sin(t) / z.b); return Math.hypot(q.x - o.x, q.y - o.y) > ray(o) + ray(q) + 38; });
  if (side === 'island') return [{ x: W * r.rf(0.46, 0.54), y: H * r.rf(0.46, 0.54), a: W * r.rf(0.35, 0.4), b: H * r.rf(0.34, 0.39) }];
  if (side === 'mainisle') out.push({ x: W * r.rf(0.36, 0.64), y: H * r.rf(0.4, 0.6), a: W * r.rf(0.24, 0.29), b: H * r.rf(0.27, 0.32) });
  const want = out.length + (side === 'mainisle' ? r.ri(3, 5) : Math.round(r.rf(3.6, 6.4) * clamp(A, 0.75, 1.25)));
  for (let t = 0; t < 1500 && out.length < want; t++) { const z = (side === 'mainisle' ? r.rf(95, 165) : r.rf(160, 285)) * Math.sqrt(clamp(A, 0.55, 1.5)) * (1 - t / 2600), k = r.rf(0.72, 1.3), q = { x: r.f() * W, y: r.f() * H, a: z * k, b: z / k }; if (fits(q)) out.push(q); }
  return out;
}
// Maa-alueet: T.land = saaren numero ruuduittain (0 = meri), T.isles = saaret suurimmasta pienimpään
function findIsles(T) {
  const { C, R, sea } = T, land = T.land = new Uint16Array(C * R), list = []; let id = 0;
  for (let s = 0; s < land.length; s++) { if (land[s] || sea[s] <= 0) continue; const q = [s]; land[s] = ++id; for (const k of q) { const i = k % C; for (const n of [i && k - 1, i < C - 1 && k + 1, k - C, k + C]) if (n !== false && n >= 0 && n < land.length && !land[n] && sea[n] > 0) { land[n] = id; q.push(n); } }
    let x = 0, y = 0; for (const k of q) { x += (k % C) * G; y += ((k / C) | 0) * G; } list.push({ id, n: q.length, x: x / q.length, y: y / q.length }); }
  // Avomeren ranta: lammen tai suljetun lahden rannalta ei pääse laivalla
  const open = openSea(T); T.port = (x, y) => { const i = Math.round(x / G), j = Math.round(y / G); if (T.sea[cellOf(T, x, y)] > 36) return false; for (let b = -8; b <= 8; b++) for (let a = -8; a <= 8; a++) if (i + a >= 0 && j + b >= 0 && i + a < C && j + b < R && open[(j + b) * C + i + a] && Math.hypot(a, b) < 8.5) return true; return false; };
  T.isles = list.filter(q => q.n > 420).sort((a, b) => b.n - a.n);
}
// Laivareitit: satamat yhteen lyhimmin mahdollisin reitein ja pääsatamasta kartan reunan yli
function seaLanes(T) {
  const { W, H, places } = T, C = Math.floor(W / RS) + 1, R = Math.floor(H / RS) + 1, N = C * R, at = k => [(k % C) * RS, ((k / C) | 0) * RS], isleOf = p => T.land[cellOf(T, p.x, p.y)], coastal = p => T.port(p.x, p.y); T.lanes = [];
  const ports = T.isles.flatMap(q => { const on = places.filter(p => isleOf(p) === q.id && coastal(p)), main = on.filter(p => p.kind === 'harbor' || p.kind === 'city'); return (main.length ? main : on.filter(p => p.kind === 'village').slice(0, 1)).map(p => ({ p, isle: q.id })); }); if (!ports.length) return;
  const route = (from, goal, to) => { const d = new Float64Array(N).fill(Infinity), par = new Int32Array(N).fill(-1), h = [[0, from]], near = k => [from, to].some(q => q >= 0 && Math.hypot(at(k)[0] - at(q)[0], at(k)[1] - at(q)[1]) < 62); d[from] = 0;
    while (h.length) { const [v, k] = h[0], l = h.pop(); if (h.length) { h[0] = l; for (let i = 0; ;) { let q = 2 * i + 1; if (q >= h.length) break; if (q + 1 < h.length && h[q + 1][0] < h[q][0]) q++; if (h[q][0] >= h[i][0]) break; [h[q], h[i]] = [h[i], h[q]]; i = q; } } if (v > d[k]) continue; if (goal(k)) { const p = [k]; for (let q = k; par[q] >= 0; q = par[q]) p.push(par[q]); return p.reverse(); }
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = k % C + a, y = ((k / C) | 0) + b, q = y * C + x; if ((!a && !b) || x < 0 || y < 0 || x >= C || y >= R) continue; const z = T.sea[cellOf(T, ...at(q))]; if (z > -2 && !near(q)) continue; const w = (z > -2 ? 9 : z > -16 ? 3 : 1) * (a && b ? 1.41 : 1); if (v + w < d[q]) { d[q] = v + w; par[q] = k; h.push([d[q], q]); for (let i = h.length - 1; i;) { const u = (i - 1) >> 1; if (h[u][0] <= h[i][0]) break; [h[u], h[i]] = [h[i], h[u]]; i = u; } } } } return null; };
  const node = p => clamp(Math.round(p.y / RS), 0, R - 1) * C + clamp(Math.round(p.x / RS), 0, C - 1);
  // Reitti oikaistaan avoveden yli ja alkaa vasta vedestä
  const lay = (p, a, b) => { if (!p) return false; const q = p.map(at), clear = (u, v) => { const n = Math.ceil(Math.hypot(v[0] - u[0], v[1] - u[1]) / 5); for (let t = 0; t <= n; t++) if (seaAt(T, mix(u[0], v[0], t / n), mix(u[1], v[1], t / n)) > -11) return false; return true; }, s = [q[0]];
    for (let i = 0; i < q.length - 1;) { let j = i + 1; for (let z = q.length - 1; z > i + 1; z--) if (clear(q[i], q[z])) { j = z; break; } s.push(q[j]); i = j; }
    const pts = []; let len = 0; for (let i = 1; i < s.length; i++) len += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]); walk(smooth(s, 3), 4, (x, y) => pts.push([x, y])); const wet = pts.map(([x, y]) => seaAt(T, clamp(x, 0, W - 6), clamp(y, 0, H - 6)) < -4), i = wet.indexOf(true), j = wet.lastIndexOf(true); if (i < 0 || j - i < 4) return false;
    T.lanes.push({ pts: pts.slice(i, j + 1).filter((_, k) => wet[i + k]), a, b, len }); return true; };
  const joined = new Set([ports[0].isle]), isles = [...new Set(ports.map(q => q.isle))], tried = new Set();
  for (let t = 0; t < 40 && joined.size < isles.length; t++) { let best = null; for (const u of ports) if (joined.has(u.isle)) for (const v of ports) if (!joined.has(v.isle) && !tried.has(u.p.x * 1e4 + v.p.x)) { const d = Math.hypot(u.p.x - v.p.x, u.p.y - v.p.y); if (!best || d < best.d) best = { d, u, v }; }
    if (!best) break; const e = node(best.v.p), ok = lay(route(node(best.u.p), k => k === e, e), best.u.p, best.v.p); if (ok) joined.add(best.v.isle); else tried.add(best.u.p.x * 1e4 + best.v.p.x); }
  for (const head of ports.slice().sort((a, b) => (b.p.kind === 'city') - (a.p.kind === 'city'))) if (lay(route(node(head.p), k => { const i = k % C, j = (k / C) | 0; return !i || !j || i === C - 1 || j === R - 1; }, -1), head.p, null)) break;
}
function lanesInk(x, T) { for (const { pts } of T.lanes ?? []) { x.save(); x.strokeStyle = 'rgba(52,62,110,0.8)'; x.lineWidth = 1.25; x.setLineDash([6.5, 4.5]); x.beginPath(); poly(x, pts); x.stroke(); x.restore(); } }
// o = { seed, w, h, mountains, hills, forest, marsh, settle (0–1), coast: 'none'|'n'|'s'|'e'|'w', river, names: 'main'|'all'|'none', title, cell, unit }
export function areaTerrain(o) {
  const W = o.w ?? 1500, H = o.h ?? 1100, C = Math.ceil(W / G) + 1, R = Math.ceil(H / G) + 1, N = C * R, r = rngOf(o.seed), nz = [1, 2, 3, 4, 5, 6].map(k => noiseOf(o.seed * 31 + k * 977)), D = Math.hypot(W, H);
  const mAmt = o.mountains ?? 0.5, sea = new Float32Array(N).fill(1e3), mt = new Float32Array(N), e = new Float32Array(N), who = new Uint8Array(N);
  // Rannikko: etäisyys rantaviivasta (negatiivinen = meri), lahtia ja saaria kohinasta
  const isle = AREA_ISLES.includes(o.coast), blobs = isle ? islePlan(o.coast, W, H, o.seed) : null, side = isle ? 'isle' : o.coast ?? 'none', off = (side === 'n' || side === 's' ? H : W) * r.rf(0.2, 0.32);
  // Vuorijonot: mutkittelevia selkiä
  const spines = [], nS = mAmt <= 0 ? 0 : Math.max(1, Math.round(mAmt * 4));
  const away = { n: [0, 1], s: [0, -1], e: [-1, 0], w: [1, 0] }[side];
  if (isle && nS) { const q = rngOf(o.seed ^ 0x77b1), span = blobs.reduce((a, b) => a + Math.sqrt(b.a * b.b), 0); blobs.forEach((b, i) => { const z = Math.sqrt(b.a * b.b), n = blobs.length === 1 ? nS : Math.round(nS * 1.6 * z / span + q.rf(-0.35, 0.35)) || (i ? 0 : 1);
    for (let k = 0; k < n; k++) { let a = q.f() * TAU, x = b.x + Math.cos(a) * b.a * q.rf(0.1, 0.5), y = b.y + Math.sin(a) * b.b * q.rf(0.1, 0.5); a = Math.atan2(b.y - y, b.x - x) + q.rf(-0.6, 0.6); const pts = [[x, y]], len = z * q.rf(0.7, 1.25); for (let l = 0; l < len; l += 40) { a += q.rf(-0.35, 0.35); x += Math.cos(a) * 40; y += Math.sin(a) * 40; pts.push([x, y]); } spines.push({ pts, wd: q.rf(48, 85) * (0.75 + mAmt * 0.6) * clamp(z / 260, 0.55, 1) }); } }); }
  for (let k = 0; k < (isle ? 0 : nS); k++) {
    let x = r.rf(0.05, 0.95) * W, y = r.rf(0.1, 0.9) * H; if (away) { x = mix(x, away[0] > 0 ? W : away[0] < 0 ? 0 : x, 0.45); y = mix(y, away[1] > 0 ? H : away[1] < 0 ? 0 : y, 0.45); }
    if (!away && k < 2) { if (r.f() < 0.5) x = r.f() < 0.5 ? r.rf(0, 0.15) * W : r.rf(0.85, 1) * W; else y = r.rf(0, 0.25) * H; }
    const len = D * r.rf(0.22, 0.42) * (0.6 + mAmt * 0.6); let a = Math.atan2(H / 2 - y, W / 2 - x) + r.rf(0.7, 1.5) * (r.f() < 0.5 ? -1 : 1);
    const pts = [[x, y]]; for (let l = 0; l < len; l += 40) { a += r.rf(-0.35, 0.35); x += Math.cos(a) * 40; y += Math.sin(a) * 40; pts.push([x, y]); } spines.push({ pts, wd: r.rf(48, 85) * (0.75 + mAmt * 0.6) });
  }
  const tilt = r.f() * TAU, tx = away ? -away[0] : Math.cos(tilt), ty = away ? -away[1] : Math.sin(tilt);
  for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) {
    const x = i * G, y = j * G, k = j * C + i;
    if (isle) { let v = -1e3; for (const b of blobs) { const z = Math.min(b.a, b.b); v = Math.max(v, (1 - Math.hypot((x - b.x) / b.a, (y - b.y) / b.b)) * z + (nz[0](x / 210, y / 210, 4) - 0.5) * Math.min(z * 2, 380)); }
      const q = Math.min(v + (nz[5](x / 62, y / 62, 4) - 0.5) * 150, Math.min(x, y, W - x, H - y) - 34 - 40 * nz[3](x / 90, y / 90, 2)), isl = (nz[4](x / 95, y / 95, 4) - 0.735) * 420; sea[k] = q < -25 ? Math.max(q, Math.min(isl, -25 - q, Math.min(x, y, W - x, H - y) - 30)) : q; }
    else if (side !== 'none') { const d = { n: y, s: H - y, e: W - x, w: x }[side]; const q = d - off + (nz[0](x / 300, y / 300, 5) - 0.5) * 620 + (nz[5](x / 70, y / 70, 4) - 0.5) * 120, isl = (nz[4](x / 95, y / 95, 4) - 0.7) * 420; sea[k] = q < -25 ? Math.max(q, Math.min(isl, -25 - q)) : q; }
    let m = 0; for (const s of spines) { let d = 1e9; for (let q = 1; q < s.pts.length; q++) { const [ax, ay] = s.pts[q - 1], [bx, by] = s.pts[q], dx = bx - ax, dy = by - ay, t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy), 0, 1); d = Math.min(d, Math.hypot(x - ax - dx * t, y - ay - dy * t)); } const w = s.wd * (0.65 + 0.8 * nz[1](x / 130, y / 130, 3)); const g = Math.exp(-((d / w) ** 2)); if (g > m) { m = g; who[k] = spines.indexOf(s); } }
    if (sea[k] < 70) m *= step(0, 70, sea[k]);
    mt[k] = m;
    e[k] = sea[k] <= 0 ? -1 : isle ? 0.04 + Math.min(sea[k], 260) / 260 * 0.35 + (nz[2](x / 200, y / 200, 4) - 0.5) * 0.3 + m * 0.9 : 0.3 - (tx * (x / W - 0.5) + ty * (y / H - 0.5)) * 0.42 + (nz[2](x / 260, y / 260, 5) - 0.5) * 0.5 + m * 0.9; if (sea[k] > 0 && sea[k] < 160) e[k] = Math.max(0.01, e[k] * mix(0.15, 1, sea[k] / 160));
  }
  // Saarten rannalla kentän arvo on enintään etäisyys veteen, jotta paikat pysyvät kuivalla
  if (isle) { const d = new Float32Array(N); for (let k = 0; k < N; k++) d[k] = sea[k] <= 0 ? 0 : 1e3; spread({ C, R }, d); for (let k = 0; k < N; k++) if (sea[k] > 0) sea[k] = Math.min(sea[k], d[k]); }
  const T = { W, H, C, R, sea, mt, e, nz, r, side, o, who, dark: spines.map(() => r.f() < 0.4) };
  rivers(T);
  // Metsä, suo ja kukkulat
  const fr = T.forest = new Float32Array(N), ms = T.marsh = new Float32Array(N), hl = T.hill = new Float32Array(N), fa = o.forest ?? 0.5, rd = T.riverDist;
  const fv = []; for (let k = 0; k < N; k++) { const x = (k % C) * G, y = ((k / C) | 0) * G; fr[k] = nz[3](x / 165, y / 165, 5) + nz[1](x / 52, y / 52, 2) * 0.16; fv.push(fr[k]); } fv.sort((a, b) => a - b); const cut = fv[Math.floor((N - 1) * (1 - fa * 0.5))];
  for (let k = 0; k < N; k++) {
    const x = (k % C) * G, y = ((k / C) | 0) * G, wd = T.riverW[k];
    fr[k] = sea[k] < 14 ? -1 : Math.min((fr[k] - cut) * 8, (0.3 - mt[k]) * 3, (rd[k] - 4 - wd * 0.6) / 10);
    ms[k] = sea[k] < 8 || mt[k] > 0.1 ? 0 : step(0.57, 0.68, nz[4](x / 170, y / 170, 3) + (o.marsh ?? 0.3) * 0.25 - 0.1) * step(75, 20, rd[k]) * step(0.42, 0.25, e[k]) * ((o.marsh ?? 0.3) > 0 ? 1 : 0); if (T.deltaDist && sea[k] > 3) ms[k] = Math.max(ms[k], step(24, 10, T.deltaDist[k]) * step(70, 30, sea[k]) * 0.85 * step(0.25, 0.1, mt[k])); if (ms[k] > 0.3) fr[k] = Math.min(fr[k], -0.1);
    hl[k] = sea[k] < 22 ? 0 : Math.max(step(0.05, 0.2, mt[k]) * step(0.5, 0.32, mt[k]), step(0.6 - (o.hills ?? 0.5) * 0.14, 0.68 - (o.hills ?? 0.5) * 0.14, nz[5](x / 190, y / 190, 3)) * step(0.3, 0.1, mt[k])) * ((o.hills ?? 0.5) > 0 ? 1 : 0);
  }
  areaPlaces(T);
  return T;
}
// Joet: vesi laskee korkeuskarttaa pitkin mereen tai kartan reunalle; leveys seuraa valuma-aluetta
// Kartan reunaan yhteydessä oleva meri (1); muut merialueet ovat lampareita
export function openSea({ C, R, sea }) {
  const o = new Uint8Array(C * R), q = []; const add = k => { if (sea[k] <= 0 && !o[k]) { o[k] = 1; q.push(k); } };
  for (let i = 0; i < C; i++) { add(i); add((R - 1) * C + i); } for (let j = 0; j < R; j++) { add(j * C); add(j * C + C - 1); }
  while (q.length) { const k = q.pop(), i = k % C; if (i) add(k - 1); if (i < C - 1) add(k + 1); if (k >= C) add(k - C); if (k < C * (R - 1)) add(k + C); }
  return o;
}
function rivers(T) {
  const { C, R, e, mt, sea, nz } = T, N = C * R, par = new Int32Array(N).fill(-2), heap = [], order = [], acc = new Float32Array(N), lvl = new Float32Array(N);
  const push = (k, v) => { let i = heap.push([v, k]) - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const t = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= heap[i][0]) break; [heap[c], heap[i]] = [heap[i], heap[c]]; i = c; } } return t; };
  for (let k = 0; k < N; k++) { const i = k % C, j = (k / C) | 0; if (sea[k] <= 0) { par[k] = -1; lvl[k] = -1; let edge = false; for (const q of [k - 1, k + 1, k - C, k + C]) if (q >= 0 && q < N && sea[q] > 0) edge = true; if (edge) push(k, -1); } else if (!i || !j || i === C - 1 || j === R - 1) { par[k] = -1; lvl[k] = e[k] + 0.06; push(k, lvl[k]); } }
  while (heap.length) { const [v, k] = pop(); order.push(k); const i = k % C, j = (k / C) | 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b, q = y * C + x; if ((!a && !b) || x < 0 || y < 0 || x >= C || y >= R || par[q] !== -2) continue; par[q] = k; lvl[q] = Math.max(e[q], v + 1e-5 * (1 + nz[2](x * 0.3, y * 0.3, 1))); push(q, lvl[q]); } }
  for (let z = order.length - 1; z >= 0; z--) { const k = order[z]; if (sea[k] <= 0) continue; acc[k] += 0.5 + mt[k] * 3; if (par[k] >= 0 && sea[par[k]] > 0) acc[par[k]] += acc[k]; else if (par[k] >= 0) acc[par[k]] = Math.max(acc[par[k]], acc[k]); }
  // Valtavirta: iso joki tulee kartan reunalta ja kulkee pisintä reittiä
  let inj = -1; if (T.o.river !== false) { const len = new Float32Array(N), c = []; for (const k of order) if (par[k] >= 0 && sea[k] > 0) len[k] = len[par[k]] + 1; for (let k = 0; k < N; k++) { const i = k % C, j = (k / C) | 0, d = Math.min(i, j, C - 1 - i, R - 1 - j); if (d === 3 && mt[k] < 0.15 && sea[k] > 60) c.push(k); } c.sort((a, b) => len[b] - len[a]); if (c.length && len[c[0]] > 90) inj = c[Math.floor(T.r.f() * Math.max(1, c.length * 0.04))];
    // Suuri joki ei saa päättyä rannan lampareeseen: silloin valitaan pisin reitti, joka vie avomereen tai kartan reunalle
    if (inj >= 0) { const open = openSea(T), ok = k => { while (par[k] >= 0 && sea[k] > 0) k = par[k]; return sea[k] > 0 || open[k] === 1; }; if (!ok(inj)) inj = c.find(k => len[k] > 40 && ok(k)) ?? inj; }
    for (let k = inj; k >= 0 && sea[k] > 0; k = par[k]) acc[k] += 620 * (N / 66000) * 230; }
  const min = 620 * (N / 66000) * (T.side === 'isle' ? 0.42 : 1), on = k => acc[k] > min, kids = new Map(); for (const k of order) if (sea[k] > 0 && on(k) && par[k] >= 0) { if (!kids.has(par[k])) kids.set(par[k], []); kids.get(par[k]).push(k); }
  const wOf = a => clamp(0.9 + Math.sqrt((a - min) / min) * 0.95, 0.9, 24), disp = (x, y) => [x + (nz[0](x / 38, y / 38, 2) - 0.5) * 40, y + (nz[1](x / 38, y / 38, 2) - 0.5) * 40];
  T.rivers = []; const todo = order.filter(k => (par[k] === -1) && (sea[k] <= 0 ? kids.has(k) : on(k)));
  for (const r0 of todo) { const st = []; if (sea[r0] <= 0) for (const q of kids.get(r0)) st.push([r0, q]); else st.push([-1, r0]);
    while (st.length) { let [from, k] = st.pop(); let ends = null; const cells = from >= 0 ? [from, k] : [k]; for (;;) { const c = (kids.get(k) ?? []).slice().sort((a, b) => acc[b] - acc[a]); if (k === inj) { for (const q of c) st.push([k, q]); const i = k % C, j = (k / C) | 0, m = Math.min(i, j, C - 1 - i, R - 1 - j), dx = m === i ? -1 : m === C - 1 - i ? 1 : 0, dy = dx ? 0 : m === j ? -1 : 1; ends = [dx, dy]; break; } if (!c.length) break; for (const q of c.slice(1)) st.push([k, q]); k = c[0]; cells.push(k); }
      if (cells.length < 9) continue;
      const pts = []; cells.forEach((q, z) => { if (z % (acc[q] > min * 40 ? 7 : 3) && z !== cells.length - 1) return; const [x, y] = disp((q % C) * G, ((q / C) | 0) * G); pts.push([x, y, wOf(sea[q] <= 0 ? acc[cells[1]] : acc[q])]); });
      if (ends) { const z = pts[pts.length - 1]; for (const t of [25, 50, 75]) pts.push([z[0] + ends[0] * t, z[1] + ends[1] * t, z[2]]); }
      // Alkulähde ohenee; liitoskohdan leveys on sivujoen oma
      if (from >= 0 && pts.length > 1) pts[0][2] = pts[1][2]; let s = pts; for (let z = 0; z < 2; z++) { const n = [s[0]]; for (let i = 1; i < s.length; i++) { const a = s[i - 1], b = s[i]; n.push(a.map((v, t) => mix(v, b[t], 0.25)), a.map((v, t) => mix(v, b[t], 0.75))); } n.push(s[s.length - 1]); s = n; } s.mouth = from >= 0 && sea[from] <= 0; T.rivers.push(s); } }
  if (T.o.delta) delta(T);
  // Etäisyys jokeen ja joen leveys ruuduittain
  const rw = T.riverW = new Float32Array(N), rd = T.riverDist = new Float32Array(N).fill(1e3);
  for (const s of T.rivers) for (const [x, y, w] of s) { const k = clamp(Math.round(y / G), 0, R - 1) * C + clamp(Math.round(x / G), 0, C - 1); rd[k] = 0; rw[k] = Math.max(rw[k], w); }
  // Lammet: jokien latvoilla ja pienten jokien varrella
  T.lakes = []; for (const s of T.rivers) { if (s.arm) continue; if (T.r.f() > 0.3 || T.lakes.length > 5) continue; const z = T.r.f() < 0.6 ? s[s.length - 1] : s[Math.floor(s.length * T.r.rf(0.3, 0.8))]; if (z[2] > 3.5 || z[0] < 30 || z[1] < 30 || z[0] > T.W - 30 || z[1] > T.H - 30) continue; const l = { a: z[0], b: z[1], s: T.r.rf(5, 12), t: T.r.rf(-0.9, 0.9) }; T.lakes.push(l); const k = Math.round(l.b / G) * C + Math.round(l.a / G); rd[k] = 0; rw[k] = l.s * 3; }
  spread(T, rd, rw);
}
// Jokisuisto: levein mereen laskeva joki haarautuu viuhkaksi matalalle maalle, joka työntyy mereen. Oma arpansa, joten muu kartta pysyy samana.
function delta(T) {
  const { C, R, sea, e, nz } = T, r = rngOf(T.o.seed ^ 0x5de17a), s = T.rivers.filter(q => q.mouth && q[0][2] >= 2.6 && q.length > 20).sort((a, b) => b[0][2] - a[0][2])[0]; if (!s) return;
  const old = riverPath(T, s), from = old.indexOf(old.at), w = s[0][2], [mx, my] = old.at, inMap = (x, y, m) => x > m && y > m && x < T.W - m && y < T.H - m; T.open = null; if (from < 0 || !inMap(mx, my, 45)) return;
  // Haarautumiskohta ylävirrassa ja suunta siitä merelle
  const far = 52 + w * 4; let ap = from, l = 0; while (ap < old.length - 6 && l < far) { ap++; l += Math.hypot(old[ap][0] - old[ap - 1][0], old[ap][1] - old[ap - 1][1]); } if (l < far * 0.8) return;
  const [ax, ay] = old[ap], head = Math.atan2(my - ay, mx - ax), B = 30 + w * 2.6, cx = mx + Math.cos(head) * 4, cy = my + Math.sin(head) * 4, before = sea.slice();
  for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) { const k = j * C + i, x = i * G, y = j * G, d = Math.hypot(x - cx, y - cy); if (d > B * 1.6) continue;
    const v = B * (0.72 + 0.62 * nz[3](x / 34, y / 34, 3)) - d; if (v > sea[k] && sea[k] < 20) { sea[k] = Math.min(v, 20); if (v > 0) e[k] = Math.max(e[k], 0.012); } }
  // Uuden maan sisään jääneet merenpalat täytetään
  { const was = openSea({ C, R, sea: before }), now = openSea(T); for (let k = 0; k < sea.length; k++) if (was[k] && !now[k] && sea[k] <= 0) { sea[k] = 5; e[k] = 0.012; } }
  // Uudella rannalla kentän arvo on etäisyys veteen, jotta paikat pysyvät irti rannasta
  { const d = new Float32Array(C * R); for (let k = 0; k < d.length; k++) d[k] = sea[k] <= 0 ? 0 : 1e3; spread(T, d); for (let k = 0; k < d.length; k++) if (sea[k] > 0 && Math.hypot((k % C) * G - cx, ((k / C) | 0) * G - cy) < B * 1.6) sea[k] = Math.min(sea[k], d[k]); }
  const others = T.rivers.filter(q => q !== s), open = openSea(T), ways = [], cell = (x, y) => clamp(Math.round(y / G), 0, R - 1) * C + clamp(Math.round(x / G), 0, C - 1);
  // Haara kulkee viuhkan suuntaan ja kääntyy rannan lähellä kohti merta; null = ei mahdu
  const arm = (x, y, a, aim, w0, seed) => { const p = [[x, y, w0]]; let deep = 0;
    for (let i = 0; i < 90; i++) { const z = seaAt(T, x, y); let t = aim + (nz[1](seed + i * 0.11, 3.7, 2) - 0.5) * 1.5; if (z < 14) { const gx = seaAt(T, x - 4, y) - seaAt(T, x + 4, y), gy = seaAt(T, x, y - 4) - seaAt(T, x, y + 4); if (Math.hypot(gx, gy) > 0.5) t += Math.atan2(Math.sin(Math.atan2(gy, gx) - t), Math.cos(Math.atan2(gy, gx) - t)) * 0.6; }
      a += Math.atan2(Math.sin(t - a), Math.cos(t - a)) * 0.24; x += Math.cos(a) * 4; y += Math.sin(a) * 4; if (!inMap(x, y, 12) || T.mt[cell(x, y)] > 0.22) return null; p.push([x, y, w0]);
      if (i > 7) for (const o of ways) for (const q of o) if (Math.hypot(q[0] - x, q[1] - y) < (q[2] + w0) / 2 + 7) return null;
      for (const o of others) for (const q of o) if (Math.abs(q[0] - x) < 20 && Math.hypot(q[0] - x, q[1] - y) < (q[2] + w0) / 2 + 6) return null;
      if (seaAt(T, x, y) < 0 && open[cell(x, y)]) { deep += 4; if (deep > 14 + w0) return p; } else if (deep || seaAt(T, x, y) < 0) return null; }
    return null; };
  const flow = i => { const a = old[Math.min(old.length - 1, i + 3)], b = old[Math.max(0, i - 3)]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
  // Pääuoma pidentyy uuden rannan yli
  let main = null; for (let t = 0; t < 30 && !main; t++) main = arm(mx, my, flow(from), head + r.rf(-0.1, 0.1) * (1 + t / 5), w, r.f() * 99); if (!main) { sea.set(before); return; }
  const trunk = [...main.slice(1).reverse(), ...old.slice(from)]; ways.push(trunk.slice(0, main.length + ap - from + 1));
  const want = w > 7 ? r.ri(3, 4) : r.ri(2, 3), arms = []; let side = r.f() < 0.5 ? 1 : -1;
  for (let n = 0; n < want; n++) { side = -side; for (let t = 0; t < 40; t++) { const host = n > 1 ? arms.find(q => q.side === side) : null, path = host ? host.p : null, i0 = path ? Math.floor(path.length * r.rf(0.25, 0.5)) : Math.round(ap - (ap - from) * (n ? r.rf(0, 0.45) : r.rf(0, 0.2))), [x, y] = path ? path[i0] : old[i0], a = path ? Math.atan2(path[i0 + 1][1] - y, path[i0 + 1][0] - x) : flow(i0);
    const p = arm(x, y, a + side * 0.5, head + side * (n > 1 ? r.rf(0.9, 1.4) : r.rf(0.45, 0.95)), Math.max(1.5, w * (n > 1 ? r.rf(0.26, 0.36) : r.rf(0.36, 0.52))), r.f() * 99); if (p) { ways.push(p); arms.push({ p, side }); break; } } }
  if (!arms.length) { sea.set(before); return; }
  // Leveys jakautuu haaroille; suuri virta pysyy suurena (yli 9)
  const thin = Math.max(0.74, w >= 9 ? 9.1 / w : 0), cut = main.length - 1 + ap - from; trunk.forEach((q, i) => { trunk[i] = [q[0], q[1], i <= cut ? q[2] * mix(thin, 1, clamp((i - cut + 12) / 12, 0, 1)) : q[2]]; });
  s.splice(0, s.length, ...trunk.map(q => [q[0], q[1], q[2]])); s.mouth = true;
  for (const { p } of arms) { const q = p.reverse(); q.mouth = true; q.arm = true; T.rivers.push(q); }
  T.delta = { x: cx, y: cy, r: B, apex: [ax, ay], head, arms: arms.length };
  // Suistomaa: haarojen ympäristö on alavaa kosteikkoa
  const d = T.deltaDist = new Float32Array(C * R).fill(1e3); for (const o of ways) for (const [x, y] of o) d[cell(x, y)] = 0; spread(T, d); T.open = null;
}
// Etäisyysmuunnos kahdella pyyhkäisyllä (kantaa mukanaan lisäarvon)
function spread({ C, R }, d, w) {
  const go = (k, q, c) => { if (d[q] + c < d[k]) { d[k] = d[q] + c; if (w) w[k] = w[q]; } };
  for (let z = 0; z < 2; z++) { for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) { const k = j * C + i; if (i) go(k, k - 1, G); if (j) go(k, k - C, G); if (i && j) go(k, k - C - 1, G * 1.41); if (j && i < C - 1) go(k, k - C + 1, G * 1.41); }
    for (let j = R - 1; j >= 0; j--) for (let i = C - 1; i >= 0; i--) { const k = j * C + i; if (i < C - 1) go(k, k + 1, G); if (j < R - 1) go(k, k + C, G); if (i < C - 1 && j < R - 1) go(k, k + C + 1, G * 1.41); if (i && j < R - 1) go(k, k + C - 1, G * 1.41); } }
}
// Tasa-arvokäyrät viivoina [[x,y]…]; pad = reunan ulkopuoli luetaan pieneksi, jolloin alueet sulkeutuvat. Suurempi arvo on vasemmalla.
function contours({ C, R }, f, lv, pad = false) {
  const o = pad ? 1 : 0, A = C + 2 * o, B = R + 2 * o, v = (i, j) => { i -= o; j -= o; return i < 0 || j < 0 || i >= C || j >= R ? lv - 1 : f[j * C + i]; }, nx = new Map(), P = new Map(), key = (i, j, h) => (j * A + i) * 2 + h;
  const pt = (i, j, h) => { const k = key(i, j, h); if (!P.has(k)) { const a = v(i, j), b = h ? v(i, j + 1) : v(i + 1, j), t = clamp((lv - a) / (b - a || 1), 0.02, 0.98); P.set(k, [(i - o + (h ? 0 : t)) * G, (j - o + (h ? t : 0)) * G]); } return k; };
  for (let j = 0; j < B - 1; j++) for (let i = 0; i < A - 1; i++) {
    const c = (v(i, j) > lv ? 8 : 0) | (v(i + 1, j) > lv ? 4 : 0) | (v(i + 1, j + 1) > lv ? 2 : 0) | (v(i, j + 1) > lv ? 1 : 0); if (!c || c === 15) continue;
    const t = () => pt(i, j, 0), b = () => pt(i, j + 1, 0), l = () => pt(i, j, 1), q = () => pt(i + 1, j, 1), s = (x, y) => nx.set(x, y);
    ({ 1: () => s(b(), l()), 2: () => s(q(), b()), 3: () => s(q(), l()), 4: () => s(t(), q()), 5: () => { s(t(), l()); s(b(), q()); }, 6: () => s(t(), b()), 7: () => s(t(), l()), 8: () => s(l(), t()), 9: () => s(b(), t()), 10: () => { s(l(), b()); s(q(), t()); }, 11: () => s(q(), t()), 12: () => s(l(), q()), 13: () => s(b(), q()), 14: () => s(l(), b()) })[c]();
  }
  const has = new Set(nx.values()), out = [], run = k0 => { const p = [P.get(k0)]; let k = k0; while (nx.has(k)) { const n = nx.get(k); nx.delete(k); k = n; p.push(P.get(k)); if (k === k0) break; } out.push(p); };
  for (const k of [...nx.keys()]) if (!has.has(k)) run(k); while (nx.size) run(nx.keys().next().value);
  return out.filter(p => p.length > 3);
}
const smooth = (p, n = 1) => { for (let z = 0; z < n; z++) { const c = p[0] === p[p.length - 1], q = c ? [] : [p[0]]; for (let i = 1; i < p.length; i++) { const a = p[i - 1], b = p[i]; q.push([mix(a[0], b[0], 0.25), mix(a[1], b[1], 0.25)], [mix(a[0], b[0], 0.75), mix(a[1], b[1], 0.75)]); } if (c) q.push(q[0]); else q.push(p[p.length - 1]); p = q; } return p; };
const walk = (p, d, f) => { let left = d / 2; for (let i = 1; i < p.length; i++) { const [a, b] = p[i - 1], [c, e] = p[i], L = Math.hypot(c - a, e - b); let s = left; for (; s < L; s += d) f(a + (c - a) * s / L, b + (e - b) * s / L, (c - a) / L, (e - b) / L); left = s - L; } };
const poly = (x, p) => p.forEach(([a, b], i) => i ? x.lineTo(a, b) : x.moveTo(a, b));

const INKC = '#38232c', BROWN = '#9a6a50', NAVY = '#2b2b4e', BLUE = '#4f68a4';
export function drawArea(T, scale = 1) {
  const { W, H, C, R, o } = T, cv = document.createElement('canvas'); cv.width = Math.round(W * scale); cv.height = Math.round(H * scale); const x = cv.getContext('2d'); x.scale(scale, scale); x.lineJoin = x.lineCap = 'round';
  const r = rngOf(o.seed ^ 0xd4a3), at = (f, a, b) => f[clamp(Math.round(b / G), 0, R - 1) * C + clamp(Math.round(a / G), 0, C - 1)];
  // Paperi: kermankeltainen tasanko, joka punertaa vuoria ja reunoja kohti; suo vaalean vihertävä
  const warm = new Float32Array(C * R); { const d = new Float32Array(C * R); for (let k = 0; k < d.length; k++) d[k] = T.mt[k] > 0.3 ? 0 : 1e3; spread(T, d); for (let k = 0; k < d.length; k++) warm[k] = d[k]; }
  { const s = document.createElement('canvas'); s.width = C; s.height = R; const q = s.getContext('2d'), im = q.createImageData(C, R);
    for (let k = 0; k < C * R; k++) { const a = (k % C) * G, b = ((k / C) | 0) * G, n = T.nz[4](a / 260, b / 260, 4) - 0.5; let c = [255, 246, 208]; const to = (t, w) => { c = c.map((z, i) => mix(z, t[i], clamp(w, 0, 1))); };
      to([252, 236, 200], 0.35 + n * 2); to([254, 236, 222], step(190, 0, warm[k]) * 0.95); to([236, 216, 190], step(60, 0, Math.min(a, b, T.W - a, T.H - b)) * 0.45);
      to([246, 251, 232], T.marsh[k] * 0.9); if (T.sea[k] < 0) c = [250, 249, 246]; im.data.set([...c, 255], k * 4); }
    q.putImageData(im, 0, 0); x.imageSmoothingQuality = 'high'; x.drawImage(s, 0, 0, W + G, H + G); }
  rim(x, T, r, at); coast(x, T, r); forests(x, T, r, at); riversInk(x, T, r); marsh(x, T, r, at); lakes(x, T, r); lanesInk(x, T); roadsInk(x, T);
  relief(x, T, r, at);
  for (const p of T.places.slice().sort((a, b) => a.y - b.y)) placeInk(x, p, r);
  textsInk(x, T); legend(x, T, r);
  // Paperin rakeisuus
  for (let k = 0; k < W * H / 26; k++) { x.fillStyle = r.f() < 0.5 ? 'rgba(120,80,60,0.05)' : 'rgba(255,255,255,0.09)'; x.fillRect(r.f() * W, r.f() * H, r.rf(0.6, 2), r.rf(0.6, 2)); }
  x.strokeStyle = INKC; x.lineWidth = 3; x.strokeRect(1.5, 1.5, W - 3, H - 3);
  return cv;
}
const dry = (T, at, a, b, m) => at(T.riverDist, a, b) > at(T.riverW, a, b) / 2 + m;
// Rinteet: pehmeä keltainen hehku ja tiheät ruskeat hapsut alamäkeen
function rim(x, T, r, at) {
  for (let lv = 0.12; lv < 0.62; lv += 0.085) for (const p0 of contours(T, T.e, lv)) {
    const runs = []; let cur = null; walk(smooth(p0, 1), 3, (a, b, dx, dy) => { const ok = T.nz[5](a / 90 + lv * 50, b / 90, 2) > 0.52 && at(T.mt, a, b) < 0.22 && at(T.sea, a, b) > 20 && at(T.forest, a, b) < -0.1 && dry(T, at, a, b, 8); if (!ok) { cur = null; return; } if (!cur) runs.push(cur = []); cur.push([a, b, dx, dy]); });
    for (const q of runs) { if (q.length < 9) continue;
      x.strokeStyle = 'rgba(246,216,156,0.26)'; x.lineWidth = 8; x.beginPath(); q.forEach(([a, b, dx, dy], i) => { const u = a - dy * 3, v = b + dx * 3; i ? x.lineTo(u, v) : x.moveTo(u, v); }); x.stroke();
      x.strokeStyle = BROWN; x.lineWidth = 0.65; x.globalAlpha = 0.62; x.beginPath(); q.forEach(([a, b, dx, dy], i) => { const f = Math.min(1, i / 6, (q.length - i) / 6), l = (3.5 + r.f() * 3.5) * f; x.moveTo(a + r.rf(-0.4, 0.4), b); x.lineTo(a - dy * l + r.rf(-0.8, 0.8), b + dx * l + r.rf(-0.8, 0.8)); }); x.stroke(); x.globalAlpha = 1; } }
}
function coast(x, T, r) {
  if (T.side === 'none') return; const d = new Float32Array(T.C * T.R); for (let k = 0; k < d.length; k++) d[k] = T.sea[k] > 0 ? 0 : 1e3; spread(T, d);
  for (let k = 0; k < d.length; k++) { const a = (k % T.C) * G, b = ((k / T.C) | 0) * G; if (d[k] > 0) d[k] += (T.nz[3](a / 45, b / 45, 2) - 0.5) * Math.min(26, d[k] * 0.7); }
  [9, 19, 33, 52, 78].forEach((v, i) => { x.strokeStyle = `rgba(92,116,170,${0.85 - i * 0.13})`; x.lineWidth = 0.95 - i * 0.07; for (const p of contours(T, d, v)) { x.beginPath(); poly(x, smooth(p, 2)); x.stroke(); } });
  for (const p0 of contours(T, T.sea, 0)) { const p = smooth(p0, 1); x.strokeStyle = BLUE; x.lineWidth = 6.5; x.beginPath(); poly(x, p); x.stroke(); x.strokeStyle = NAVY; x.lineWidth = 2.2; x.beginPath(); walk(p, 5, (a, b) => x.lineTo(a + r.rf(-0.8, 0.8), b + r.rf(-0.8, 0.8))); x.stroke(); }
}
// Merenpinnan kenttä ruutujen välistä: < 0 = meri
export function seaAt(T, a, b) { const u = clamp(a / G, 0, T.C - 1.001), v = clamp(b / G, 0, T.R - 1.001), i = u | 0, j = v | 0, k = j * T.C + i; return mix(mix(T.sea[k], T.sea[k + 1], u - i), mix(T.sea[k + T.C], T.sea[k + T.C + 1], u - i), v - j); }
// Joen piirrettävä reitti: suu katkaistaan rantaan tai jatketaan mereen asti ja levitetään hieman
export function riverPath(T, s) {
  if (!s.mouth) return s;
  // Suurelle joelle kelpaa vain avomeri, ei rannan lampare
  const big = s[0][2] >= 9, open = big ? T.open ??= openSea(T) : null, isOpen = (u, v) => !big || [-1, 0, 1].some(b => [-1, 0, 1].some(a => { const i = Math.round(u / G) + a, j = Math.round(v / G) + b; return i >= 0 && j >= 0 && i < T.C && j < T.R && open[j * T.C + i]; })), wet = (u, v) => seaAt(T, u, v) < 0 && isOpen(u, v);
  let cut = 0, l = 0; for (let i = 1; i < s.length - 4; i++) { l += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]); if (l > 80) break; if (wet(s[i][0], s[i][1])) cut = i; }
  const p = s.slice(cut), w = p[0][2], out = []; let [x, y] = p[0], dx = x - p[3][0], dy = y - p[3][1], deep = 0; const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
  // Maalla suunnataan lähimpään mereen
  let aim = null, near = 1e9; if (!wet(x, y)) for (let j = -24; j <= 24; j++) for (let i = -24; i <= 24; i++) { const u = Math.round(x / G) + i, v = Math.round(y / G) + j, d = Math.hypot(u * G - x, v * G - y); if (u >= 0 && v >= 0 && u < T.C && v < T.R && d < near && T.sea[v * T.C + u] < -2 && (!big || open[v * T.C + u])) { near = d; aim = [u * G, v * G]; } }
  for (let i = 0; i < 60 && deep < 16 + w; i++) { if (aim && !deep) { const a = aim[0] - x, b = aim[1] - y, l = Math.hypot(a, b) || 1, t = Math.min(1, 0.25 + i * 0.06); dx = mix(dx, a / l, t); dy = mix(dy, b / l, t); } let gx = seaAt(T, x - 4, y) - seaAt(T, x + 4, y), gy = seaAt(T, x, y - 4) - seaAt(T, x, y + 4); const g = Math.hypot(gx, gy) || 1; if (!aim || deep) { dx = mix(dx, gx / g, 0.22); dy = mix(dy, gy / g, 0.22); } const m = Math.hypot(dx, dy) || 1; dx /= m; dy /= m; if (deep && seaAt(T, x + dx * (w * 0.8 + 3), y + dy * (w * 0.8 + 3)) > 0) break; x += dx * 3; y += dy * 3; if (x < -20 || y < -20 || x > T.W + 20 || y > T.H + 20) break; out.push([x, y, w]); if (wet(x, y)) deep += 3; }
  const q = [...out.reverse(), ...p].map(z => z.slice()), L = 14 + w * 2.2; let from = q.findIndex(z => seaAt(T, z[0], z[1]) > 0), d = 0; if (from < 0) from = 0;
  for (let i = 0; i < q.length && d < L; i++) { if (i > from) d += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]); q[i][2] *= 1 + 0.55 * (1 - Math.min(1, d / L)) ** 2; }
  const a = q[Math.max(0, from - 2)], b = q[Math.min(q.length - 1, from + 3)], g = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
  return Object.assign(q, { mouth: true, at: q[from], dir: [(a[0] - b[0]) / g, (a[1] - b[1]) / g] });
}
function riversInk(x, T, r) {
  const main = x, scale = x.getTransform().a, rivers = T.rivers.map(s => riverPath(T, s)), land = new Path2D(); for (const p of contours(T, T.sea, 0, true)) { smooth(p, 1).forEach(([a, b], i) => i ? land.lineTo(a, b) : land.moveTo(a, b)); land.closePath(); }
  let list = rivers, skip = null; const seg = (c, k, min, max = 99) => { x.strokeStyle = c; for (const s of list) for (let i = 1; i < s.length; i++) { const w = (s[i - 1][2] + s[i][2]) / 2; if (w < min || w >= max || skip?.(s[i], w)) continue; x.lineWidth = k(w, i); x.beginPath(); x.moveTo(s[i - 1][0], s[i - 1][1]); x.lineTo(s[i][0], s[i][1]); x.stroke(); } };
  // Vaalea rantakaista, tumma epätasainen ääriviiva ja sininen vesi
  const water = () => { seg('#5f80bb', w => w + 0.45, 0, 1.9); seg(BLUE, (w, i) => Math.max(0.8, w - 1.4 - (w > 6 ? 0.8 * T.nz[1](i * 0.7, w, 1) : 0)), 1.9); };
  x.save(); x.clip(land, 'evenodd');   // joen ääriviiva päättyy rantaviivaan
  skip = (p, w) => T.side !== 'none' && seaAt(T, p[0], p[1]) < w / 2 + 9; seg('rgba(253,238,214,0.9)', w => w < 1.9 ? 4.5 : w + 5, 0); skip = null;
  seg(NAVY, (w, i) => w + Math.min(1.1, 0.5 + (w - 1.9) * 0.5) + 0.7 * T.nz[0](i * 0.9, w, 1), 1.9); water();
  // Vesivärin läikät leveässä virrassa
  for (const s of T.rivers) for (const [a, b, w] of s) if (w > 7) for (let k = 0; k < 3; k++) { x.fillStyle = r.f() < 0.5 ? 'rgba(112,140,196,0.22)' : 'rgba(44,58,112,0.16)'; const q = (w / 2 - 2.5) * 0.9; x.beginPath(); x.ellipse(a + r.rf(-q, q) * 0.7, b + r.rf(-q, q) * 0.7, r.rf(0.8, 2.6), r.rf(0.8, 2.2), r.f() * 3, 0, TAU); x.fill(); }
  x.restore();
  // Suu: joen vesi avaa rantaviivan ja häipyy mereen
  for (const s of rivers) { if (!s.mouth) continue; const [a, b, w] = s.at, h = w * 1.3 + 16, n = Math.ceil(h * 2 * scale), c = document.createElement('canvas'), m = document.createElement('canvas'), M = Math.ceil(h * 1.4), X = Math.round((a - h) * scale), Y = Math.round((b - h) * scale); c.width = c.height = n; m.width = m.height = M;
    x = c.getContext('2d'); x.setTransform(scale, 0, 0, scale, -X, -Y); x.lineJoin = x.lineCap = 'round'; list = [s]; water(); x.setTransform(1, 0, 0, 1, 0, 0);
    const q = m.getContext('2d'), im = q.createImageData(M, M); for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { const u = (i + 0.5) / M * 2 - 1, v = (j + 0.5) / M * 2 - 1; const z = seaAt(T, a + u * h, b + v * h), f = (u * s.dir[0] + v * s.dir[1]) * h, o = Math.hypot(u, v) * h; im.data[(j * M + i) * 4 + 3] = 255 * (z > 0 ? step(w * 0.55 + 7, w * 0.55 + 2, f) : step(-5 - w * 0.5, 0, z) * step(w * 0.85 + 9, w * 0.25, f)) * step(h, h * 0.8, o); } q.putImageData(im, 0, 0);
    x.globalCompositeOperation = 'destination-in'; x.imageSmoothingQuality = 'high'; x.drawImage(m, 0, 0, n, n); x = main; x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(c, X, Y); x.restore(); }
}
function lakes(x, T, r) {
  for (const { a, b, s, t } of T.lakes) { const q = Array.from({ length: 11 }, (_, k) => { const g = k * TAU / 11, l = s * r.rf(0.75, 1.15), u = Math.cos(g) * l * 1.5, v = Math.sin(g) * l * 0.62; return [a + u * Math.cos(t) - v * Math.sin(t), b + u * Math.sin(t) + v * Math.cos(t)]; }); q.push(q[0]); x.beginPath(); poly(x, smooth(q, 2)); x.closePath(); x.fillStyle = '#43578f'; x.fill(); x.strokeStyle = NAVY; x.lineWidth = 1.5; x.stroke(); }
}
// Suo: punaisia pisteitä ja pieniä vihreitä mättäitä
function marsh(x, T, r, at) {
  for (let b = 4; b < T.H; b += 6.5) for (let a = 4; a < T.W; a += 8) { const u = a + r.rf(-3, 3), v = b + r.rf(-2.4, 2.4); if (at(T.marsh, u, v) < r.rf(0.15, 0.6) || !dry(T, at, u, v, 2)) continue;
    if (r.f() < 0.4) { x.fillStyle = 'rgba(196,92,84,0.75)'; x.beginPath(); x.arc(u, v, 0.75, 0, TAU); x.fill(); continue; }
    x.strokeStyle = r.f() < 0.75 ? '#7d9c72' : '#6f8fb4'; x.lineWidth = 0.75; x.beginPath(); x.moveTo(u - 2.6, v); x.lineTo(u + 2.6, v); for (const t of [-1.4, 0, 1.4]) { x.moveTo(u + t * 0.6, v); x.lineTo(u + t * 1.3, v - 2.6 - r.f() * 1.4); } x.stroke(); }
}
function forests(x, T, r, at) {
  const loops = contours(T, T.forest, 0, true).map(p => smooth(p, 1)).filter(p => { let s = 0; for (let i = 1; i < p.length; i++) s += p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1]; return Math.abs(s) > 260; }); if (!loops.length) return;
  const path = new Path2D(), edge = []; for (const p of loops) { const q = []; walk(p, 5.2, (a, b) => q.push([a + r.rf(-1, 1), b + r.rf(-1, 1)])); if (q.length < 4) continue; path.moveTo(...q[0]); for (let i = 1; i <= q.length; i++) { const a = q[i - 1], b = q[i % q.length], dx = b[0] - a[0], dy = b[1] - a[1]; path.quadraticCurveTo((a[0] + b[0]) / 2 - dy * 0.6, (a[1] + b[1]) / 2 + dx * 0.6, b[0], b[1]); edge.push([a, b]); } path.closePath(); }
  // Punaruskeat rungot etureunassa
  x.strokeStyle = '#8d4f45'; x.lineWidth = 0.9; x.beginPath(); for (const [a, b] of edge) { const nx = -(b[1] - a[1]), ny = b[0] - a[0]; if (ny > -Math.abs(nx) * 0.25) for (const t of [0.15, 0.5, 0.85]) { const u = mix(a[0], b[0], t), v = mix(a[1], b[1], t); x.moveTo(u, v - 1); x.lineTo(u + r.rf(-0.5, 0.5), v + 3.5 + r.f() * 2.5); } } x.stroke();
  x.fillStyle = '#98b78c'; x.fill(path, 'evenodd'); x.save(); x.clip(path, 'evenodd');
  for (let k = 0; k < T.W * T.H / 4200; k++) { const a = r.f() * T.W, b = r.f() * T.H, s = r.rf(18, 70), g = x.createRadialGradient(a, b, 0, a, b, s), c = ['62,112,88', '164,184,120', '84,128,112'][r.ri(0, 2)]; g.addColorStop(0, `rgba(${c},0.3)`); g.addColorStop(1, `rgba(${c},0)`); x.fillStyle = g; x.fillRect(a - s, b - s, 2 * s, 2 * s); }
  // Värikynän pinta: lyhyitä limittäisiä kaaria kolmessa sävyssä
  for (const [c, n, lw] of [['rgba(70,116,86,0.5)', 1, 1.3], ['rgba(172,192,132,0.45)', 0.4, 1.1], ['rgba(42,74,62,0.45)', 0.65, 0.75]]) { x.strokeStyle = c; x.lineWidth = lw; x.beginPath(); for (let b = 1; b < T.H; b += 3.6) for (let a = r.f() * 6; a < T.W; a += 6.2) { if (r.f() > n || at(T.forest, a, b) < -0.3) continue; const u = a + r.rf(-2, 2), v = b + r.rf(-1.4, 1.4), w = r.rf(1.4, 3); x.moveTo(u - w, v + 0.9); x.quadraticCurveTo(u, v - 2.2, u + w, v + 0.9); } x.stroke(); }
  // Jyrkänteet ja harjut metsän sisällä
  x.strokeStyle = 'rgba(40,40,44,0.85)'; for (let lv = 0.13; lv < 0.75; lv += 0.085) for (const p of contours(T, T.e, lv)) { let n = 0; x.lineWidth = 0.8; x.beginPath(); walk(smooth(p, 1), 2.6, (a, b, dx, dy) => { const k = T.nz[5](a / 62 + lv * 40, b / 62, 2); if (k < 0.55 || at(T.forest, a, b) < 0.25) { n = 0; return; } n++; const l = Math.min(4.6, n * 0.6, (k - 0.55) * 90) * r.rf(0.8, 1.1); x.moveTo(a, b); x.lineTo(a - dy * l, b + dx * l); }); x.stroke(); }
  const put = []; for (let t = 0; t < T.W * T.H / 500; t++) { const a = r.f() * T.W, b = r.f() * T.H; if (at(T.forest, a, b) < 0.35 || T.nz[2](a / 120, b / 120, 3) < 0.5 || put.some(q => Math.abs(q[0] - a) < 27 && Math.abs(q[1] - b) < 8)) continue; put.push([a, b]); ridgeLine(x, a, b, r.rf(18, 34), r.rf(3, 6), r, 'rgba(38,40,42,0.85)', 0.9); }
  x.restore(); x.strokeStyle = 'rgba(66,62,52,0.9)'; x.lineWidth = 0.75; x.stroke(path);
}
// Matala harjuviiva: 1–3 kumpua, viiva alkaa vasemmalta ja venyy oikealle hännäksi
function ridgeLine(x, a, b, w, h, r, col, lw, fill) {
  const n = w > 30 ? r.ri(2, 3) : r.ri(1, 2), p = [[a - w / 2, b]], bump = []; let u = a - w / 2; const s = w / (n + 0.35);
  for (let k = 0; k < n; k++) { const t = h * r.rf(0.6, 1.15), c = u + s * r.rf(0.45, 0.6); p.push([c - s * 0.16, b - t * 0.86], [c + s * 0.08, b - t], [u + s * 0.9, b - t * 0.25]); bump.push([c, t, s]); u += s; } p.push([a + w / 2, b + 0.4]);
  const q = smooth(p, 2); if (fill) { x.beginPath(); poly(x, q); x.closePath(); x.fillStyle = fill; x.fill();
    for (const [c, t, z] of bump) { const g = x.createLinearGradient(c, b - t, c, b + 1.5); g.addColorStop(0, 'rgba(78,140,108,0.95)'); g.addColorStop(1, 'rgba(120,172,130,0.35)'); x.fillStyle = g; x.beginPath(); x.moveTo(c, b - t * 0.85); x.quadraticCurveTo(c + z * 0.1, b - t * 0.4, c - z * 0.08, b + 1.5); x.lineTo(c - z * 0.45, b + 1); x.quadraticCurveTo(c - z * 0.25, b - t * 0.5, c, b - t * 0.85); x.fill(); } }
  x.strokeStyle = col; x.lineWidth = lw; x.beginPath(); poly(x, q); x.stroke();
}
// Vuoret ja kukkulat takaa eteen; kukin peittää takanaan olevan
function relief(x, T, r, at) {
  const S = [], free = (a, b, w, h, lim) => { for (let v = b - h * 0.6; v <= b + 3; v += 5) for (let u = a - w * 0.46; u <= a + w * 0.46; u += 6) if (at(T.riverW, u, v) > lim && !dry(T, at, u, v, 3) || at(T.sea, u, v) < 6 || at(T.placeDist, u, v) < 8 || at(T.roadDist, u, v) < 4 && v > b - h * 0.35) return false; return true; };
  for (let t = 0; t < 6000; t++) { const a = r.rf(-20, T.W + 20), b = r.rf(0, T.H + 30), m = at(T.mt, a, Math.min(b, T.H - 1)); if (m < 0.32) continue; const s = step(0.28, 1, m), w = mix(56, 215, s) * r.rf(0.6, 1.25), h = mix(14, 54, s) * r.rf(0.7, 1.2); if (S.some(q => q.m && Math.abs(q.a - a) < (q.w + w) * 0.32 && Math.abs(q.b - b) < (q.h + h) * 0.3)) continue; if (!free(a, b, w, h, 1.5)) continue; S.push({ a, b, w, h, m: true, dark: T.dark[at(T.who, a, Math.min(b, T.H - 1))] }); }
  for (let t = 0; t < 9000; t++) { const a = r.rf(14, T.W - 14), b = r.rf(12, T.H - 6), v = at(T.hill, a, b); if (v < r.rf(0.35, 0.95) || at(T.forest, a, b) > -0.12 || at(T.marsh, a, b) > 0.2) continue; const big = r.f() < 0.12, w = big ? r.rf(34, 46) : r.rf(15, 32), h = big ? r.rf(8, 11) : r.rf(4, 7); if (S.some(q => Math.abs(q.a - a) < (q.w + w) * 0.56 && Math.abs(q.b - b) < (q.m ? q.h * 0.3 + 8 : 11)) || !free(a, b, w + 4, h, 0)) continue; S.push({ a, b, w, h }); }
  S.sort((p, q) => p.b - q.b); for (const q of S) q.m ? mountain(x, q, r) : ridgeLine(x, q.a, q.b, q.w, q.h, r, INKC, 0.95, '#fdf0dc');
}
function mountain(x, { a, b, w, h, dark }, r) {
  // Harja: huippuja, pyöreitä olkapäitä ja satuloita yhtenäisenä viivana, päissä matalat hännät
  const n = w > 150 ? r.ri(4, 6) : w > 105 ? r.ri(3, 4) : w > 68 ? r.ri(2, 3) : r.ri(1, 2), main = r.ri(n > 2 ? 1 : 0, n > 2 ? n - 2 : n - 1), L = a - w / 2, s = w / (n + 0.5), P = [[L, 0]], tops = [];
  for (let k = 0; k < n; k++) { const c = L + s * (k + 0.75 + r.rf(-0.14, 0.14)), v = h * (k === main ? 1 : r.rf(0.5, 0.85)), round = r.f() < 0.5, z = r.rf(0.2, 0.3) * s; tops.push([c, v]);
    if (round) P.push([c - z * 1.3, v * 0.72], [c - z * 0.6, v * 0.97], [c, v], [c + z * 0.7, v * 0.93], [c + z * 1.3, v * 0.66]); else P.push([c - z * 1.5, v * r.rf(0.58, 0.72)], [c - z * 0.55, v * 0.88], [c, v], [c + z * 0.5, v * r.rf(0.82, 0.9)], [c + z * 1.4, v * r.rf(0.54, 0.7)]);
    if (k < n - 1) P.push([c + s * r.rf(0.42, 0.56), v * r.rf(0.4, 0.58)]); } P.push([a + w * 0.42, h * 0.1], [a + w / 2, 0]);
  P.sort((p, q) => p[0] - q[0]); const ridge = smooth(P.map(([u, v], i) => [u, i && i < P.length - 1 ? v + r.rf(-1, 1) * h * 0.02 : v]), 1);
  const top = u => { for (let i = 1; i < ridge.length; i++) if (u <= ridge[i][0]) { const p = ridge[i - 1], q = ridge[i]; return mix(p[1], q[1], (u - p[0]) / (q[0] - p[0] || 1)); } return 0; };
  const low = h * 0.16, body = () => { x.beginPath(); ridge.forEach(([u, v], i) => i ? x.lineTo(u, b - v) : x.moveTo(u, b - v)); x.quadraticCurveTo(a + w * 0.3, b + low * 1.6, a, b + low * 1.3); x.quadraticCurveTo(a - w * 0.3, b + low * 1.6, a - w / 2, b); x.closePath(); };
  const A = dark ? '108,78,80' : '190,128,106', B = dark ? '78,50,58' : '140,86,74';
  body(); { const g = x.createLinearGradient(0, b - h * 0.25, 0, b + low * 1.2); g.addColorStop(0, '#fff0e6'); g.addColorStop(1, 'rgba(254,238,224,0.2)'); x.fillStyle = g; x.fill(); } x.save(); body(); x.clip();
  // Huipuilta laskevat selät viistosti oikealle
  const spurs = tops.filter((q, i) => q[1] > h * 0.55 && (i === main || r.f() < 0.6)).map(([p, q]) => { const m = r.ri(4, 6), dir = r.rf(0.25, 0.75) * (r.f() < 0.8 ? 1 : -1), t = [[p, b - q]]; for (let k = 1; k <= m; k++) { const f = k / m * 0.95; t.push([p + q * dir * f + (k % 2 ? -1 : 1) * q * 0.04, b - q + (q + low * 0.6) * f]); } return { p, q, dir, t: smooth(t, 1) }; });
  for (const { q, dir, t } of spurs) { const e = Math.sign(dir) * q * 0.62; x.fillStyle = `rgba(${A},${dark ? 0.3 : 0.24})`; x.beginPath(); poly(x, t); const z = t[t.length - 1]; x.lineTo(z[0] + e, z[1]); x.quadraticCurveTo(t[0][0] + e * 0.9, mix(t[0][1], z[1], 0.5), t[0][0], t[0][1]); x.fill(); }
  // Lyijykynä: pehmeät leveät vedot, sitten ohuet tummemmat; varjo jokaisen kummun oikealla puolella
  for (const [c, lw, al, dens] of [[A, 2.2, 0.2, 1.5], [B, 0.75, dark ? 0.8 : 0.5, dark ? 1.5 : 1.8]]) for (let u = L + 2; u < a + w / 2 - 1; u += dens * r.rf(0.7, 1.3)) { const v = top(u); if (v < 2.5) continue; const d = (top(u + 3) - top(u - 3)) / 6, sh = d < -0.12 ? 1 : d < 0.25 ? 0.45 : 0.25; if (r.f() > sh + 0.12) continue;
    const l = (v + low) * r.rf(0.25, 0.5 + sh * 0.45), y0 = b - v + v * (sh > 0.9 ? r.rf(0, 0.08) : r.rf(0.05, 0.4)), sl = clamp(-d, -1, 1) * 0.28 + 0.05; x.strokeStyle = `rgba(${c},${al * r.rf(0.6, 1)})`; x.lineWidth = lw; x.beginPath(); x.moveTo(u, y0); x.quadraticCurveTo(u + sl * l * 0.3, y0 + l * 0.5, u + sl * l, y0 + l); x.stroke(); }
  for (const { dir, q, t } of spurs) walk(t, dark ? 1.5 : 2, (u, v) => { const l = q * r.rf(0.18, 0.42) * clamp((b + low - v) / q + 0.35, 0.3, 1); x.strokeStyle = `rgba(${B},${dark ? 0.85 : 0.5})`; x.lineWidth = 0.75; x.beginPath(); x.moveTo(u, v); x.lineTo(u + Math.sign(dir) * l * 0.55, v + l * 0.8); x.stroke(); });
  x.restore();
  // Juuren hapsut
  x.strokeStyle = `rgba(${B},${dark ? 0.7 : 0.45})`; x.lineWidth = 0.65; x.beginPath(); for (let u = L + w * 0.06; u < a + w * 0.46; u += r.rf(1.8, 4)) { const k = (u - a) / (w / 2), y = b + low * 1.15 * (1 - k * k) - 2.5; x.moveTo(u, y + r.rf(-1, 1)); x.lineTo(u + r.rf(-0.6, 0.9), y + r.rf(2, 4.5)); } x.stroke();
  x.strokeStyle = INKC; x.lineWidth = w > 90 ? 1.45 : 1.15; for (const { t } of spurs) { x.beginPath(); poly(x, t.slice(0, Math.ceil(t.length * r.rf(0.5, 0.95)))); x.stroke(); }
  x.beginPath(); ridge.forEach(([u, v], i) => i ? x.lineTo(u, b - v) : x.moveTo(u, b - v)); x.stroke();
}
// ---------- Paikat, tiet ja nimet ----------
export const AREA_K = 28;   // luonnoksen pikseliä ruutua kohti
const HEADS = ['Ar', 'Bren', 'Cal', 'Dun', 'Esk', 'Fen', 'Gar', 'Hal', 'Irr', 'Kel', 'Lan', 'Mar', 'Nev', 'Orm', 'Per', 'Ras', 'Sel', 'Tarv', 'Ulv', 'Ver', 'Wen', 'Yst', 'Aust', 'Bar', 'Crom', 'Drev', 'Hask', 'Jor', 'Kard', 'Lum', 'Mosk', 'Rav', 'Skel', 'Tor', 'Vald'], MIDS = ['a', 'e', 'i', 'o', 'u', 'an', 'en', 'in', 'er', 'ol'], TAILS = ['dal', 'by', 'sted', 'mor', 'nes', 'holt', 'vik', 'gard', 'ford', 'run', 'lin', 'mund', 'wick', 'dun', 'ras', 'vell', 'tun', 'berg', 'eth', 'os'], WATER = ['a', 'el', 'is', 'en', 'une', 'ava', 'ir'], LANDS = ['ia', 'mark', 'land', 'or', 'ara', 'ene', 'mar', 'eth'];
const ISLE_TAILS = ['ey', 'holm', 'ea', 'skar', 'ay', 'sund', 'oya', 'ness'];
const TAKEN = /^(eldamar|gondor|rohan|arnor|mordor|valinor|eriador|arda|aman|morgoth|isen|bree|moria|lorien|dorthonion|dale)$/i;
// Siemenestä arvottu nimi on paikan pysyvä tunnus (key). Kartalla näkyy pelinjohtajan oma nimi (o.renames), nimien nopan antama (o.nameSeed) tai tunnus.
function naming(T, next, other) { T.names = []; return kind => { const key = next(kind), own = T.o.renames?.[key], base = other ? other(kind) : key, name = typeof own === 'string' && own.trim() ? own.trim().slice(0, 40) : base; T.names.push({ key, kind, base, name }); return name; }; }
function namer(r) { const used = new Set(), pick = a => a[Math.floor(r.f() * a.length)]; return kind => { for (let t = 0; t < 60; t++) { const h = pick(HEADS), e = kind === 'river' ? pick(WATER) : kind === 'isle' ? pick(ISLE_TAILS) : kind === 'region' ? (r.f() < 0.5 ? pick(MIDS) : '') + pick(LANDS) : (r.f() < 0.35 ? pick(MIDS) : '') + pick(TAILS), n = (h + e).replace(/([aeiou])\1/, '$1').replace(/(.)\1\1/, '$1$1'); if (!used.has(h) && !used.has(n) && !TAKEN.test(n)) { used.add(n); if (used.size < 26) used.add(h); return n; } } const n = pick(HEADS) + pick(TAILS) + pick(WATER); used.add(n); return n; }; }
const SIZE = { city: 15, town: 11, harbor: 11, castle: 11, village: 6, inn: 6, tower: 7, ruin: 6, mine: 7, cave: 7, temple: 7, barrow: 7 };
export const AREA_PLACES = Object.keys(SIZE);
const cellOf = (T, a, b) => clamp(Math.round(b / G), 0, T.R - 1) * T.C + clamp(Math.round(a / G), 0, T.C - 1);
function areaPlaces(T) {
  const { W, H, o } = T, r = rngOf(o.seed ^ 0x51ac3), A = W * H / (1568 * 1120), set = o.settle ?? 0.5, places = T.places = [], name = T.name = naming(T, namer(rngOf(o.seed ^ 0x7e11)), o.nameSeed ? namer(rngOf((Math.imul(o.seed, 31) + o.nameSeed * 977) ^ 0x2c1b)) : null), c = [];
  for (let b = 42; b < H - 36; b += 9) for (let a = 42; a < W - 42; a += 9) { const k = cellOf(T, a, b); if (T.sea[k] < 11) continue; c.push({ a, b, bank: T.riverDist[k] - T.riverW[k] / 2, rw: T.riverW[k], sea: T.sea[k], mt: T.mt[k], fo: T.forest[k], ms: T.marsh[k], hl: T.hill[k], lim: Math.min(a, b, W - a, H - b), island: false }); }
  const home = q => q.mt > 0.2 || q.fo > -0.2 || q.ms > 0.15 || q.bank < 7 ? -9 : (q.bank < 24 ? 2 + Math.min(q.rw, 9) * 0.12 : q.bank < 60 ? 0.6 : 0) + (q.sea < 34 ? 1.3 : 0) - (q.hl > 0.4 ? 0.3 : 0), wild = q => q.bank < 8 || q.ms > 0.4 ? -9 : 1;
  const put = (kind, n, score, own, any, jit = 1.2) => { const l = c.map(q => ({ q, s: score(q) })).filter(q => q.s > -5).map(q => ({ q: q.q, s: q.s + r.f() * jit })).sort((p, q) => q.s - p.s); for (const { q } of l) { if (n <= 0) break; if (places.some(p => Math.hypot(p.x - q.a, p.y - q.b) < (p.kind === kind ? own : any) + (SIZE[p.kind] > 9 ? 12 : 0))) continue; places.push({ kind: kind === 'town' && q.sea < 34 ? 'harbor' : kind, x: q.a + r.rf(-2, 2), y: q.b + r.rf(-2, 2) }); n--; } };
  const isleAt = q => T.land[cellOf(T, q.a ?? q.x, q.b ?? q.y)], shore = p => T.port(p.x, p.y); if (T.side === 'isle') findIsles(T);
  const some = v => Math.floor(v) + (r.f() < v % 1 ? 1 : 0), core = q => home(q) - (q.lim < 130 ? 1.4 : 0) - (q.hl > 0.3 ? 0.4 : 0);
  if (set > 0) { put('city', Math.max(1, some(A * set * 1.5)), q => core(q) + (q.rw > 5 && q.bank < 24 ? 0.8 : 0), 420, 60, 0.9); put('town', Math.max(1, some(A * set * 9)), home, 175, 110);
    // Jokaisella isommalla saarella on satama, pienellä ainakin kylä
    if (T.side === 'isle') for (const z of T.isles) { if (places.some(p => isleAt(p) === z.id && shore(p) && ['city', 'harbor'].includes(p.kind))) continue; const by = q => isleAt(q) === z.id && q.sea < 30 && T.port(q.a, q.b) ? home(q) : -9; if (z.n > 1300) put('harbor', 1, by, 70, 50); if (!places.some(p => isleAt(p) === z.id)) put('village', 1, by, 50, 40); }
    put('castle', Math.max(1, some(A * set * 6)), q => q.fo > -0.1 || q.bank < 9 || q.ms > 0.1 || q.mt > 0.3 ? -9 : (q.hl > 0.3 ? 1 : 0) + (q.mt > 0.05 ? 1 : 0) + (q.bank < 30 ? 0.5 : 0), 190, 62); put('village', some(A * set * 44), home, 66, 46, 1.8); }
  put('mine', some(A * 1.8), q => q.mt > 0.14 && q.mt < 0.36 && q.bank > 9 ? 1 : -9, 200, 50); put('cave', some(A * 1.8), q => q.mt > 0.2 && q.mt < 0.5 && q.bank > 9 ? 1 : -9, 200, 50);
  put('ruin', Math.max(1, some(A * 7)), q => wild(q) + (q.fo > 0.3 ? 0.5 : 0) - (q.mt > 0.35 ? 9 : 0), 130, 56); put('tower', Math.max(1, some(A * 3.5)), q => wild(q) + (q.hl > 0.3 ? 0.8 : 0) - (q.mt > 0.3 || q.fo > 0 ? 9 : 0), 190, 56); put('barrow', some(A * 1.7), q => wild(q) - (q.mt > 0.15 || q.fo > -0.1 ? 9 : 0), 220, 50); put('temple', some(A * 1.7), q => wild(q) - (q.mt > 0.3 ? 9 : 0), 220, 50);
  areaRoads(T, r, set, A);
  if (T.side === 'isle' && set > 0) seaLanes(T);
  for (const p of places) { p.name = name(p.kind); p.key = T.names[T.names.length - 1].key; } places.forEach((p, i) => { p.id = i + 1; });
  // Tiet ja paikat raivaavat metsää ympäriltään
  const N = T.C * T.R, pd = new Float32Array(N).fill(1e3), rd = T.roadDist = new Float32Array(N).fill(1e3), big = new Float32Array(N).fill(1e3);
  for (const p of places) pd[cellOf(T, p.x, p.y)] = -SIZE[p.kind] * 0.5; for (const q of T.roads) walk(q.pts, 4, (a, b) => { const k = cellOf(T, a, b); rd[k] = 0; if (q.kind !== 'path') big[k] = 0; });
  spread(T, pd); spread(T, rd); spread(T, big); T.placeDist = pd; for (let k = 0; k < N; k++) T.forest[k] = Math.min(T.forest[k], (big[k] - 5) / 9, (pd[k] - 9) / 7);
  areaTexts(T);
}
// Tieverkko: halvin reitti maaston läpi; valmis tie houkuttelee, joen ylitys ja vuoret maksavat
const RS = 14;
function areaRoads(T, r, set, A) {
  const { W, H, places } = T, C = Math.floor(W / RS) + 1, R = Math.floor(H / RS) + 1, N = C * R, cost = new Float32Array(N), wet = new Float32Array(N), pos = new Map(), on = new Uint8Array(N), edges = new Set(); T.roads = []; T.crossings = [];
  for (let k = 0; k < N; k++) { const q = cellOf(T, (k % C) * RS, ((k / C) | 0) * RS); cost[k] = T.sea[q] < 9 ? Infinity : 1 + T.mt[q] * T.mt[q] * 26 + (T.forest[q] > 0 ? 0.9 : 0) + T.marsh[q] * 3 + T.hill[q] * 0.3; wet[k] = T.riverDist[q] < T.riverW[q] / 2 + 6 ? 1 + T.riverW[q] : 0; }
  const node = p => clamp(Math.round(p.y / RS), 0, R - 1) * C + clamp(Math.round(p.x / RS), 0, C - 1); for (const p of places) { const k = node(p); pos.set(k, [p.x, p.y]); cost[k] = Math.min(cost[k], 2); wet[k] = 0; }
  const xy = k => { if (pos.has(k)) return pos.get(k); const a = (k % C) * RS, b = ((k / C) | 0) * RS, e = !(k % C) || k % C === C - 1 || k < C || k >= N - C; return e ? [clamp(a, 0, W), clamp(b, 0, H)] : [a + (T.nz[0](a / 30, b / 30, 2) - 0.5) * 15, b + (T.nz[1](a / 30, b / 30, 2) - 0.5) * 15]; };
  const find = (s, goal, keen = 0.4) => { const d = new Float64Array(N).fill(Infinity), par = new Int32Array(N).fill(-1), h = [[0, s]]; d[s] = 0; const up = i => { while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } };
    while (h.length) { const [v, k] = h[0], l = h.pop(); if (h.length) { h[0] = l; for (let i = 0; ;) { let q = 2 * i + 1; if (q >= h.length) break; if (q + 1 < h.length && h[q + 1][0] < h[q][0]) q++; if (h[q][0] >= h[i][0]) break; [h[q], h[i]] = [h[i], h[q]]; i = q; } } if (v > d[k]) continue; if (k !== s && goal(k)) { const p = [k]; for (let q = k; par[q] >= 0; q = par[q]) p.push(par[q]); return p.reverse(); }
      const i = k % C, j = (k / C) | 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b; if ((!a && !b) || x < 0 || y < 0 || x >= C || y >= R) continue; const q = y * C + x; if (cost[q] === Infinity) continue; const has = edges.has(Math.min(k, q) * N + Math.max(k, q)), w = (cost[k] + cost[q]) / 2 * (a && b ? 1.41 : 1) * (has ? keen : 1) + (has ? 0 : wet[q] ? (wet[k] ? 9 : 3 + wet[q] * 0.9) : 0); if (v + w < d[q]) { d[q] = v + w; par[q] = k; h.push([d[q], q]); up(h.length - 1); } } } return null; };
  const lay = (p, kind) => { if (!p) return false; let run = null; const end = () => { if (run && run.length > 1) T.roads.push({ kind, pts: smooth(run.map(xy), 2) }); run = null; }; for (let i = 1; i < p.length; i++) { const e = Math.min(p[i - 1], p[i]) * N + Math.max(p[i - 1], p[i]); if (edges.has(e)) { end(); continue; } edges.add(e); run ??= [p[i - 1]]; run.push(p[i]); } end(); for (const k of p) on[k] = 1; return true; };
  const big = places.filter(p => ['city', 'town', 'harbor'].includes(p.kind)), hub = big[0] ?? null;
  if (hub) {
    on[node(hub)] = 1; const sides = ['n', 's', 'e', 'w'].filter(s => s !== T.side).map(s => [r.f(), s]).sort((a, b) => a[0] - b[0]).slice(0, 2 + (A > 1.5 ? 1 : 0));
    for (const [, s] of sides) lay(find(node(hub), k => { const i = k % C, j = (k / C) | 0; return ({ n: !j, s: j === R - 1, e: i === C - 1, w: !i })[s] && !wet[k] && (s === 'n' || s === 's' ? i > 4 && i < C - 5 : j > 4 && j < R - 5); }), 'high');
    const by = l => l.slice().sort((p, q) => Math.hypot(p.x - hub.x, p.y - hub.y) - Math.hypot(q.x - hub.x, q.y - hub.y)), link = (l, kind) => { for (const p of by(l)) { const k = node(p); if (on[k]) { p.road = true; continue; } p.road = lay(find(k, q => on[q]), kind); } };
    // Saaret: kullakin oma tieverkkonsa, joka alkaa saaren tärkeimmästä paikasta
    const first = [], isle = p => zone[node(p)], zone = new Int32Array(N).fill(-1); if (T.side === 'isle') {
      for (let s = 0; s < N; s++) { if (zone[s] >= 0 || cost[s] === Infinity) continue; const q = [s]; zone[s] = s; for (const k of q) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = k % C + a, y = ((k / C) | 0) + b, n = y * C + x; if (x < 0 || y < 0 || x >= C || y >= R || zone[n] >= 0 || cost[n] === Infinity) continue; zone[n] = s; q.push(n); } }
      const seen = new Set([isle(hub)]); for (const p of [...big, ...places.filter(p => p.kind === 'castle'), ...places.filter(p => p.kind === 'village')]) if (!seen.has(isle(p))) { seen.add(isle(p)); on[node(p)] = 1; first.push([p, isle(p)]); } }
    hub.road = true; link(big.slice(1), 'road'); link(places.filter(p => p.kind === 'castle'), 'road');
    // Majatalot valtateiden ja teiden varteen
    let n = Math.max(1, Math.round(A * set * 7)); const spots = []; for (const q of T.roads) walk(q.pts, 30, (a, b, dx, dy) => spots.push([r.f() - (q.kind === 'high' ? 0.4 : 0), a, b, dx, dy])); spots.sort((a, b) => a[0] - b[0]);
    for (const [, a, b, dx, dy] of spots) { if (n <= 0) break; const x = a - dy * 8, y = b + dx * 8, k = cellOf(T, x, y); if (Math.min(x, y, W - x, H - y) < 40 || T.sea[k] < 12 || T.mt[k] > 0.3 || T.marsh[k] > 0.3 || T.riverDist[k] - T.riverW[k] / 2 < 9 || places.some(p => Math.hypot(p.x - x, p.y - y) < (p.kind === 'inn' ? 200 : 62))) continue; places.push({ kind: 'inn', x, y, road: true }); n--; }
    link(places.filter(p => p.kind === 'village'), 'track'); link(places.filter(p => p.kind === 'mine' || p.kind === 'temple'), 'path'); link(places.filter(p => ['tower', 'ruin', 'barrow', 'cave'].includes(p.kind) && r.f() < 0.45), 'path');
    for (const [p, z] of first) p.road = places.some(q => q !== p && q.road && isle(q) === z);
    // Poikkiteitä, jotta verkko ei ole pelkkä puu
    const ends = places.filter(p => p.road && ['town', 'harbor', 'castle', 'village'].includes(p.kind)); for (let t = 0; t < A * set * 9; t++) { const p = ends[Math.floor(r.f() * ends.length)], q = ends.filter(z => z !== p).sort((u, v) => Math.hypot(u.x - p.x, u.y - p.y) - Math.hypot(v.x - p.x, v.y - p.y))[r.ri(1, 3)]; if (q) { const e = node(q); lay(find(node(p), k => k === e, 0.75), r.f() < 0.5 ? 'track' : 'path'); } }
  }
  // Sillat ja kahlaamot teiden ja jokien leikkauksiin
  for (const q of T.roads) for (let i = 1; i < q.pts.length; i++) { const [a, b] = q.pts[i - 1], [c, d] = q.pts[i], k = cellOf(T, (a + c) / 2, (b + d) / 2); if (T.riverDist[k] > 16) continue;
    for (const s of T.rivers) for (let z = 1; z < s.length; z++) { const [e, f, w] = s[z - 1], [g, h] = s[z]; if (Math.abs(e - a) > 40 || Math.abs(f - b) > 40) continue; const den = (c - a) * (h - f) - (d - b) * (g - e); if (!den) continue; const t = ((e - a) * (h - f) - (f - b) * (g - e)) / den, u = ((e - a) * (d - b) - (f - b) * (c - a)) / den; if (t < 0 || t > 1 || u < 0 || u > 1) continue; const x = a + (c - a) * t, y = b + (d - b) * t; if (T.crossings.some(v => Math.hypot(v.x - x, v.y - y) < 15)) continue; T.crossings.push({ x, y, a: Math.atan2(h - f, g - e) + Math.PI / 2, w, kind: q.kind === 'path' || (q.kind === 'track' && r.f() < 0.4) ? 'ford' : 'bridge' }); } }
}
// Nimien paikat: vältä paikkoja, toisia nimiä, jokia ja rantaviivaa
function areaTexts(T) {
  const { o } = T, r = rngOf(o.seed ^ 0x3f0d), N = T.C * T.R, occ = new Float32Array(N), texts = T.texts = [], show = o.names ?? 'main';
  const mark = (x, y, rad, v) => { for (let b = y - rad; b <= y + rad; b += G) for (let a = x - rad; a <= x + rad; a += G) if (a >= 0 && b >= 0 && a <= T.W && b <= T.H) { const k = cellOf(T, a, b); occ[k] = Math.max(occ[k], v); } };
  for (const p of T.places) mark(p.x, p.y - 2, SIZE[p.kind] * 0.8 + 2, 6); for (const q of T.crossings) mark(q.x, q.y, 6, 3); for (const q of T.lanes ?? []) for (const [a, b] of q.pts) mark(a, b, 3, 2.5);
  const cost = (at, w, h, soft) => { let s = 0, n = 0; for (let u = 0; u <= w; u += 5) for (let v = -h * 0.3; v <= h * 1.5; v += 5) { const [x, y, a] = at(u), X = x + v * Math.sin(a), Y = y - v * Math.cos(a); n++; if (X < 14 || Y < 14 || X > T.W - 14 || Y > T.H - 14) { s += 12; continue; } const k = cellOf(T, X, Y); s += occ[k] + (T.riverDist[k] < T.riverW[k] / 2 + 2 ? 2.2 : 0) + (Math.abs(T.sea[k]) < 7 ? 2 : 0) + (T.mt[k] > 0.3 ? soft : 0) + (T.forest[k] > 0 ? soft * 0.7 : 0) + (T.roadDist[k] < 5 ? soft * 0.6 : 0) + (T.hill[k] > 0.35 ? soft * 0.35 : 0); } return s / n; };
  const line = (x, y, a, w, bend = 0) => s => { const t = s / w - 0.5, u = s, v = bend * w * (1 - 4 * t * t), g = a + Math.atan(8 * bend * t) * 1; return [x + u * Math.cos(a) + v * Math.sin(a), y + u * Math.sin(a) - v * Math.cos(a), g]; };
  const add = (text, size, at, w, style) => { texts.push({ text, size, at, style }); for (let u = 0; u <= w; u += 4) { const [x, y, a] = at(u); for (const v of [0, size * 0.6, size * 1.2]) mark(x + v * Math.sin(a), y - v * Math.cos(a), 3, 9); } };
  const label = (p, size, limit) => { const w = textWidth(p.name, size), d = SIZE[p.kind] * 0.75 + 4, c = [[d, size * 0.4], [-d - w, size * 0.4], [-w / 2, -d - 2], [-w / 2, d + size * 1.4], [d * 0.7, -d * 0.7], [d * 0.7, d + size * 0.8], [-d * 0.7 - w, -d * 0.7], [-d * 0.7 - w, d + size * 0.8]].map(([a, b], i) => { const at = line(p.x + a, p.y + b, 0, w); return { at, s: cost(at, w, size, 0.6) + i * 0.05 }; }).sort((a, b) => a.s - b.s)[0]; if (c.s > limit) return; p.labelled = true; add(p.name, size, c.at, w, 'place'); };
  if (show !== 'none') { for (const p of T.places) if (['city', 'town', 'harbor', 'castle'].includes(p.kind)) label(p, p.kind === 'city' ? 9 : 6.6, 9); }
  // Alueiden nimet suurina punaisina; kartan oma nimi tulee ensimmäiseksi
  const A = T.W * T.H / (1568 * 1120), title = (o.title || '').trim(), nR = Math.max(1, Math.round(1 + A * 1.2));
  // Saarten nimet: saaren keskelle tai pienen saaren viereen
  if (T.side === 'isle' && show !== 'none') T.isles.forEach((z, i) => { z.name = T.name('isle'); z.key = T.names[T.names.length - 1].key; const reach = Math.sqrt(z.n) * G, size0 = clamp(reach / 26, 8.5, 21); let best = null; for (let t = 0; t < 260; t++) { const size = size0 * (t > 170 ? 0.78 : 1), w = textWidth(z.name, size), a = r.rf(-0.3, 0.2), x = z.x + r.rf(-0.75, 0.75) * reach, y = z.y + r.rf(-0.75, 0.75) * reach, at = line(x - w / 2 * Math.cos(a), y - w / 2 * Math.sin(a) + size / 2, a, w, r.rf(-0.04, 0.04)), s = cost(at, w, size, 1.1) + Math.hypot(x - z.x, y - z.y) / reach * 0.8; if (!best || s < best.s) best = { at, s, w, size }; } add(z.name, best.size, best.at, best.w, 'region'); });
  if (T.side === 'isle' ? title : show !== 'none' || title) for (let i = 0; i < (show === 'none' || T.side === 'isle' ? 1 : nR); i++) { const text = i || !title ? T.name('region') : title, size0 = (i ? 17 : 23) * Math.min(1.15, 0.75 + A * 0.25); let best = null; for (let t = 0; t < 420; t++) { const size = size0 * (t > 300 ? 0.75 : 1), w = textWidth(text, size), a = r.rf(-0.55, 0.3), at = line(r.rf(20, T.W - 20), r.rf(50, T.H - 30), a, w, r.rf(-0.05, 0.05)), s = cost(at, w, size, 1.1) + (T.sea[cellOf(T, ...at(w / 2))] < 0 && T.side !== 'isle' ? 3 : 0); if (!best || s < best.s) best = { at, s, w, size }; } if (best.w < T.W * 0.8 && (i || !title || !o.hideTitle)) add(text, best.size, best.at, best.w, 'region'); }   // piilotettu otsikko ei muuta muita nimiä
  if (show !== 'none') {
    // Joet: kirjaimet seuraavat uomaa
    const long = T.rivers.filter(s => !s.arm).map(s => { let l = 0; for (let i = 1; i < s.length; i++) l += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]); return { s, l }; }).filter(q => q.l > 200).sort((a, b) => b.l * (1 + b.s[2][2]) - a.l * (1 + a.s[2][2])).slice(0, Math.round(2 + A * 3));
    for (const { s } of long) { const p = []; walk(s.map(q => [q[0], q[1]]), 6, (a, b) => p.push([a, b])); const q = p.map((_, i) => { let a = 0, b = 0, n = 0; for (let z = Math.max(0, i - 7); z <= Math.min(p.length - 1, i + 7); z++) { a += p[z][0]; b += p[z][1]; n++; } return [a / n, b / n]; }), W0 = Math.max(...s.map(z => z[2])), size = clamp(6.5 + W0 * 0.22, 7, 10.5), text = T.name('river'), w = textWidth(text, size), n = Math.ceil(w / 6) + 2; let best = null;
      for (let i = 8; i + n < q.length - 8; i += 3) for (const sd of [-1, 1]) { const seg = q.slice(i, i + n + 1); if (seg[seg.length - 1][0] < seg[0][0]) seg.reverse(); const off = W0 / 2 + 4, at = u => { const z = clamp(u / 6, 0, seg.length - 1.01), f = Math.floor(z), A0 = seg[f], B0 = seg[f + 1], a = Math.atan2(seg[Math.min(seg.length - 1, f + 2)][1] - seg[Math.max(0, f - 1)][1], seg[Math.min(seg.length - 1, f + 2)][0] - seg[Math.max(0, f - 1)][0]), d = sd < 0 ? -off : off + size * 1.1; return [mix(A0[0], B0[0], z - f) - Math.sin(a) * d, mix(A0[1], B0[1], z - f) + Math.cos(a) * d, a]; }; const turn = Math.abs(at(0)[2] - at(w)[2]), c = cost(at, w, size, 0.5) + turn * 1.5 + Math.abs(at(w / 2)[2]) * 0.5; if (!best || c < best.c) best = { c, at }; } if (best && best.c < 4) add(text, size, best.at, w, 'river'); }
    // Suurten metsien nimet
    const d = new Float32Array(N); for (let k = 0; k < N; k++) d[k] = T.forest[k] > 0 ? 1e3 : 0; spread(T, d); for (let t = 0; t < 1 + A * 2; t++) { let b = -1, v = 52; for (let k = 0; k < N; k++) { const x = (k % T.C) * G, y = ((k / T.C) | 0) * G; if (x < 60 || y < 30 || x > T.W - 60 || y > T.H - 30) continue; if (d[k] > v) { v = d[k]; b = k; } } if (b < 0) break; const x = (b % T.C) * G, y = ((b / T.C) | 0) * G, text = T.name('region'), size = clamp(v / 8, 8, 13), w = textWidth(text, size), at = line(x - w / 2, y + size / 2, 0, w); if (cost(at, w, size, 0) < 2) add(text, size, at, w, 'forest'); for (let k = 0; k < N; k++) if (Math.hypot((k % T.C) * G - x, ((k / T.C) | 0) * G - y) < 260) d[k] = 0; }
    for (const p of T.places) if (!p.labelled && (show === 'all' || (!['village', 'inn'].includes(p.kind) && r.f() < 0.5))) label(p, 5.2, show === 'all' ? 2.2 : 1.2);
  }
  T.occ = occ;
}
function roadsInk(x, T) {
  // Valtatie: kaksi puuriviä; tie: yhtenäinen viiva; kärrytie: katkoviiva; polku: pisteet
  for (const { kind, pts } of T.roads) { x.save(); x.strokeStyle = 'rgba(255,244,214,0.8)'; x.lineWidth = kind === 'high' ? 7 : 3; x.beginPath(); poly(x, pts); x.stroke(); x.restore(); }
  for (const { kind, pts } of T.roads) { x.save();
    if (kind === 'high') { x.strokeStyle = 'rgba(176,104,84,0.9)'; x.lineWidth = 0.8; x.beginPath(); poly(x, pts); x.stroke(); x.fillStyle = '#4d6a4a'; walk(pts, 6.2, (a, b, dx, dy) => { for (const s of [-1, 1]) { x.beginPath(); x.arc(a - dy * 4.4 * s, b + dx * 4.4 * s, 1.15, 0, TAU); x.fill(); } }); }
    else { x.strokeStyle = { road: '#b0685a', track: '#8c5a50', path: '#4a3a3a' }[kind]; x.lineWidth = { road: 1.15, track: 0.95, path: 1.35 }[kind]; x.setLineDash({ road: [], track: [6, 3.6], path: [0.1, 4] }[kind]); x.beginPath(); poly(x, pts); x.stroke(); } x.restore(); }
  for (const { x: a, y: b, a: g, w, kind } of T.crossings) { x.save(); x.translate(a, b); x.rotate(g); const l = w / 2 + 3.5; x.strokeStyle = INKC; if (kind === 'bridge') { x.fillStyle = '#e9cdb0'; x.fillRect(-l, -1.8, 2 * l, 3.6); x.lineWidth = 1.5; x.beginPath(); for (const s of [-2.3, 2.3]) { x.moveTo(-l - 1.5, s * 1.35); x.lineTo(-l, s); x.lineTo(l, s); x.lineTo(l + 1.5, s * 1.35); } x.stroke(); } else { x.fillStyle = '#f5ead0'; x.lineWidth = 0.6; for (let u = -l + 1.5; u < l; u += 3) { x.beginPath(); x.ellipse(u, 0, 1.15, 0.9, 0, 0, TAU); x.fill(); x.stroke(); } } x.restore(); }
}
// Paikkojen merkit: punaruskeat rakennukset ja musteviiva
function placeInk(x, { kind, x: X, y: Y }, r) {
  const RED = '#b4453c', DARK = '#6d2a2a', PALE = '#f0c9a8'; x.save(); x.translate(X, Y); x.strokeStyle = INKC; x.lineWidth = 0.8; x.fillStyle = 'rgba(255,244,216,0.75)'; const s = SIZE[kind]; if (s > 6) { x.beginPath(); x.ellipse(0, 0, s * 0.95, s * 0.6, 0, 0, TAU); x.fill(); }
  const box = (a, b, w, h, roof = RED) => { x.fillStyle = PALE; x.fillRect(a, b - h, w, h); x.strokeRect(a, b - h, w, h); x.fillStyle = roof; x.beginPath(); x.moveTo(a - 0.8, b - h); x.lineTo(a + w / 2, b - h - w * 0.55); x.lineTo(a + w + 0.8, b - h); x.closePath(); x.fill(); x.stroke(); }, flag = (a, b, h) => { x.beginPath(); x.moveTo(a, b); x.lineTo(a, b - h); x.stroke(); x.fillStyle = INKC; x.beginPath(); x.moveTo(a, b - h); x.lineTo(a + 4, b - h + 1.3); x.lineTo(a, b - h + 2.6); x.fill(); }, tower = (a, b, w, h) => { x.fillStyle = PALE; x.fillRect(a - w / 2, b - h, w, h); x.fillStyle = 'rgba(109,42,42,0.45)'; x.fillRect(a, b - h, w / 2, h); x.strokeRect(a - w / 2, b - h, w, h); x.fillStyle = RED; x.beginPath(); x.moveTo(a - w / 2 - 0.7, b - h); x.lineTo(a, b - h - w * 1.3); x.lineTo(a + w / 2 + 0.7, b - h); x.closePath(); x.fill(); x.stroke(); };
  if (kind === 'city') { x.fillStyle = PALE; x.beginPath(); x.ellipse(0, 1, 14, 8, 0, 0, TAU); x.fill(); x.stroke(); tower(0, -2, 4.4, 11); for (const [a, b] of [[-8, -1], [6, -1.5], [-10.5, 3], [-4.5, 3.2], [2, 3.4], [7, 3], [-2, 7], [3.6, 6.6]]) box(a, b, 4.2, 3); flag(0, -18, 6); x.lineWidth = 1.5; x.beginPath(); x.ellipse(0, 1, 14, 8, 0, 0.15, Math.PI - 0.15); x.stroke(); for (const a of [-13.5, 13.5]) { x.fillStyle = DARK; x.fillRect(a - 1.3, -3, 2.6, 5); } }
  else if (kind === 'town' || kind === 'harbor') { box(-7.5, 0, 4.6, 3.2); box(2.6, -0.5, 4.6, 3.2); tower(0, 0.5, 3.6, 7); box(-4.6, 4.6, 4.6, 3.2); box(1.2, 4.8, 5, 3.2); flag(0, -9, 5); if (kind === 'harbor') { x.strokeStyle = NAVY; x.lineWidth = 1.1; x.beginPath(); x.moveTo(10, -3); x.lineTo(10, 4); x.moveTo(8.2, -1); x.lineTo(11.8, -1); x.moveTo(7, 1.8); x.quadraticCurveTo(10, 6.4, 13, 1.8); x.stroke(); } }
  else if (kind === 'castle') { x.fillStyle = PALE; x.fillRect(-7, -3, 14, 7); x.strokeRect(-7, -3, 14, 7); tower(-7, 4.5, 4, 10); tower(7, 4.5, 4, 10); tower(0, 0, 5, 9); x.fillStyle = INKC; x.beginPath(); x.arc(0, 4, 1.9, Math.PI, TAU); x.fill(); flag(0, -15, 5); }
  else if (kind === 'village') { x.fillStyle = DARK; x.beginPath(); x.arc(0, 1.5, 4.2, Math.PI, TAU); x.closePath(); x.fill(); x.fillStyle = '#c9564a'; x.beginPath(); x.moveTo(0, 1.5); x.arc(0, 1.5, 4.2, -Math.PI * 0.45, 0); x.closePath(); x.fill(); x.stroke(); }
  else if (kind === 'inn') { box(-3, 2.5, 6, 3.4); x.beginPath(); x.moveTo(5, 2.5); x.lineTo(5, -4); x.lineTo(8, -4); x.stroke(); x.fillStyle = RED; x.fillRect(6, -3.6, 2.6, 2.4); }
  else if (kind === 'tower') { tower(0, 4, 3.4, 10); x.beginPath(); x.moveTo(-4.5, 4.4); x.lineTo(4.5, 4.4); x.stroke(); }
  else if (kind === 'ruin') { x.fillStyle = INKC; for (const [a, b] of [[0, -2.6], [-3, 1.6], [3, 1.6]]) { x.beginPath(); x.arc(a, b, 1.35, 0, TAU); x.fill(); } }
  else if (kind === 'mine') { x.lineWidth = 1.2; for (const d of [-1, 1]) { x.beginPath(); x.moveTo(-3.8 * d, 4); x.lineTo(3 * d, -3.6); x.stroke(); x.beginPath(); x.moveTo(0.4 * d, -4.9); x.quadraticCurveTo(3.8 * d, -4.6, 5 * d, -0.8); x.stroke(); } }
  else if (kind === 'cave') { x.fillStyle = '#d8b8a2'; x.beginPath(); x.moveTo(-6, 3.5); x.quadraticCurveTo(-4, -5, 0, -5.4); x.quadraticCurveTo(5, -4.6, 6, 3.5); x.closePath(); x.fill(); x.stroke(); x.fillStyle = INKC; x.beginPath(); x.moveTo(-2.8, 3.5); x.quadraticCurveTo(-2.6, -2.4, 0.2, -2.6); x.quadraticCurveTo(2.8, -2, 3, 3.5); x.fill(); }
  else if (kind === 'temple') { x.fillStyle = PALE; x.fillRect(-5, -2, 10, 5.6); x.beginPath(); for (const a of [-4, -1.4, 1.4, 4]) { x.moveTo(a, -2); x.lineTo(a, 3.6); } x.moveTo(-6, 3.8); x.lineTo(6, 3.8); x.stroke(); x.fillStyle = RED; x.beginPath(); x.moveTo(-6.2, -2); x.lineTo(0, -6.2); x.lineTo(6.2, -2); x.closePath(); x.fill(); x.stroke(); }
  else if (kind === 'barrow') { x.fillStyle = '#a9bb8a'; x.beginPath(); x.moveTo(-7, 3); x.quadraticCurveTo(0, -7.5, 7, 3); x.closePath(); x.fill(); x.stroke(); x.fillStyle = INKC; x.fillRect(-1.5, 0, 3, 3); }
  x.restore();
}
function textsInk(x, T) { const S = { place: { color: INKC, weight: 0.19, halo: 'rgba(255,245,216,0.5)' }, region: { color: '#bb3f3c', weight: 0.17, halo: 'rgba(255,245,216,0.35)' }, river: { color: '#2f4a86', weight: 0.18, halo: 'rgba(255,245,216,0.4)' }, forest: { color: '#22382c', weight: 0.18 } }; for (const q of T.texts) drawLetters(x, q.text, q.size, q.at, S[q.style]); }
// Editorin esikatselu: Foundryn ruudukko (ei osa kuvaa)
export function drawAreaGrid(x, W, H, P, kind) {
  if (kind !== 'hex' && kind !== 'square') return; x.save(); x.strokeStyle = 'rgba(40,30,40,0.4)'; x.lineWidth = 1; x.beginPath();
  if (kind === 'square') { for (let a = P; a < W; a += P) { x.moveTo(a, 0); x.lineTo(a, H); } for (let b = P; b < H; b += P) { x.moveTo(0, b); x.lineTo(W, b); } }
  else { const h = P * 2 / Math.sqrt(3); for (let j = 0, y = h / 2; y < H + h; j++, y += h * 0.75) for (let a = (j % 2 ? P : P / 2); a < W + P; a += P) { x.moveTo(a - P / 2, y + h / 4); x.lineTo(a - P / 2, y - h / 4); x.lineTo(a, y - h / 2); x.lineTo(a + P / 2, y - h / 4); } }
  x.stroke(); x.restore();
}
// Kompassi ja mittajana rauhallisimpaan kohtaan
function legend(x, T, r) {
  let best = null; for (let t = 0; t < 900; t++) { const a = r.rf(95, T.W - 95), b = r.rf(95, T.H - 120); let s = Math.hypot(a - T.W / 2, b - T.H / 2) * -0.0008; for (let v = b - 78; v <= b + 105; v += 9) for (let u = a - 78; u <= a + 78; u += 9) { const k = cellOf(T, u, v); s += (T.mt[k] > 0.15 ? 1 : 0) + (T.forest[k] > -0.05 ? 1.2 : 0) + (T.riverDist[k] < 12 ? 1 : 0) + (T.hill[k] > 0.3 ? 0.3 : 0) + (Math.abs(T.sea[k]) < 15 ? 1 : 0) + (T.occ[k] ? 2 : 0) + (T.roadDist[k] < 7 ? 0.8 : 0) + (T.marsh[k] > 0.2 ? 0.5 : 0); } if (!best || s < best.s) best = { a, b, s }; }
  const { a, b } = best, star = (L, w, off, c1, c2) => { for (let k = 0; k < 4; k++) { const t = k * TAU / 4 + off, u = Math.cos(t), v = Math.sin(t); for (const s of [-1, 1]) { x.beginPath(); x.moveTo(a + u * L, b + v * L); x.lineTo(a + (u - v * s) * w, b + (v + u * s) * w); x.lineTo(a, b); x.closePath(); x.fillStyle = s > 0 ? c1 : c2; x.fill(); x.lineWidth = 0.9; x.strokeStyle = INKC; x.stroke(); } } };
  star(28, 7, TAU / 8, INKC, '#f3e3b6'); star(54, 8, 0, INKC, '#b8413a'); const put = (s, X, Y, z) => { const w = textWidth(s, z); drawLetters(x, s, z, u => [X - w / 2 + u, Y, 0], { color: INKC, weight: 0.18 }); };
  put('N', a, b - 59, 7); const y = b + 74, d = T.o.cell ?? 5, L = AREA_K; ['#3a3560', '#b8413a', '#3a3560', '#e0a85a'].forEach((c, k) => { x.fillStyle = c; x.fillRect(a + (k - 2) * L, y, L, 5); x.strokeRect(a + (k - 2) * L, y, L, 5); }); for (const k of [0, 1, 2, 4]) put(String(+(k * d).toFixed(1)), a + (k - 2) * L, y + 16, 5); put(T.o.unit ?? 'mi', a + 2 * L + 17, y + 5.5, 5);
}
