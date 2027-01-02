// Tapahtumat: tulipalo, savu, maaginen pimeys, tulva, sortuma, seinän murtuminen tai lattian pettäminen valmiin scenen päälle kesken pelin.
// Tapahtuma on oma läpinäkyvä kuvansa (tiili) kerroksen päällä, omine alueineen, valoineen ja seinineen. Kartan kuvaan, tokeneihin,
// oviin ja muistiinpanoihin ei kosketa, joten tapahtuman voi pahentaa, laannuttaa tai perua milloin vain.
import { eventGround, makeRng, makeNoise, buildMap, render, floorOptions, lightConfig, SCALES, mainIndex } from './generator.mjs';
export const DARK_PRIORITY = 10;   // maaginen pimeys voittaa valot, joiden prioriteetti on enintään tämä
const ID = 'stonequill', INK = '#1a1816', TAU = Math.PI * 2, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const EVENTS = ['fire', 'smoke', 'flood', 'collapse', 'breach', 'fall', 'dark'], FADES = ['fire', 'smoke', 'flood'];   // FADES: tapahtuma voi laantua, ja jäljet jäävät
const D4 = [[1, 0], [-1, 0], [0, 1], [0, -1]], D8 = [...D4, [1, 1], [1, -1], [-1, 1], [-1, -1]];
const RADIUS = { fire: [2.6, 5.5, 10], collapse: [2.2, 3.8, 6], smoke: [3.2, 6.5, 11], dark: [5.5, 6.5, 11], fall: [1.7, 2.3, 3.5] }, HOLE = [0, 1.25, 2.4], GAP = [0.14, 0.6, 1.55], BURNT = [0, 0.42, 0.58], CORE = [1.1, 2.1, 3.6], FLOOD = [0.18, 0.5, 1];

/** Lähin lattiaruutu pisteelle (ruutuina) tai null, jos lähellä ei ole lattiaa. */
export function nearestOpen(g, x, y, reach = 3, no = null) {
  let best = null, bd = reach * reach + 0.01;
  for (let j = Math.floor(y - reach); j <= y + reach; j++) for (let i = Math.floor(x - reach); i <= x + reach; i++) {
    if (i < 0 || j < 0 || i >= g.C || j >= g.R || !g.open[j * g.C + i] || no?.[j * g.C + i]) continue; const d = (i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2; if (d < bd) { bd = d; best = [i, j]; } }
  return best;
}
/** Satunnainen paikka kerroksesta: yleensä jokin huone, muuten mikä tahansa kohta suurimmasta yhtenäisestä alueesta; ei portaiden vieressä. */
export function randomSpot(g, seed) {
  const comp = components(g, () => true), n = {}; for (const c of comp) if (c >= 0) n[c] = (n[c] ?? 0) + 1;
  const main = Number(Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1), list = []; comp.forEach((c, k) => { if (c === main && !g.stairs[k] && !g.wet[k]) list.push(k); });
  const rng = makeRng(Math.imul((seed ^ 0x5bd1) >>> 0, 0x9e3779b1) >>> 0), rooms = list.filter(k => g.labels.some(l => l.text && l.k === k));
  if (!list.length) return null; const k = rng.pick(rooms.length && rng.chance(0.75) ? rooms : list); return [k % g.C, (k / g.C) | 0];
}
function components(g, pass) {
  const comp = new Int32Array(g.C * g.R).fill(-1); let id = 0;
  for (let s = 0; s < comp.length; s++) { if (comp[s] >= 0 || !g.open[s] || !pass(s)) continue; const q = [s]; comp[s] = id;
    for (const k of q) for (const [dx, dy] of D4) { if (!g.step(k, dx, dy, true)) continue; const n = k + dx + dy * g.C; if (comp[n] < 0 && pass(n)) { comp[n] = id; q.push(n); } } id++; }
  return comp;
}

// Viereisten ruutujen väliset reunat, joissa edge(k, n) on tosi, yhdistettynä pitkiksi janoiksi
function edgeLines(g, edge) {
  const H = new Map(), V = new Map(), out = [], put = (M, l, v) => { if (!M.has(l)) M.set(l, []); M.get(l).push(v); };
  for (let k = 0; k < g.C * g.R; k++) { if (!g.open[k]) continue; const x = k % g.C, y = (k / g.C) | 0; if (g.step(k, 1, 0) && edge(k, k + 1)) put(V, x + 1, y); if (g.step(k, 0, 1) && edge(k, k + g.C)) put(H, y + 1, x); }
  for (const [M, hor] of [[H, true], [V, false]]) for (const [l, list] of M) { list.sort((a, b) => a - b); for (let a = 0; a < list.length;) { let b = a; while (list[b + 1] === list[b] + 1) b++; out.push(hor ? [list[a], l, list[b] + 1, l] : [l, list[a], l, list[b] + 1]); a = b + 1; } }
  return out;
}

// ---------- Seinän murtuminen ----------
const isFloor = (g, u, v) => u >= 0 && v >= 0 && u < g.C && v < g.R && !!g.mask[Math.floor(v * g.Q) * g.C * g.Q + Math.floor(u * g.Q)];
// Seinät suoran (x, y) + t·n matkalla: paikat t, joissa seinän tai kallion kummallakin puolella on lattiaa. null = reitillä on ovi.
function spansOn(g, x, y, nx, ny, far) {
  const hits = []; for (const { type, c } of g.walls) { const ex = c[2] - c[0], ey = c[3] - c[1], den = nx * ey - ny * ex; if (Math.abs(den) < 1e-9) continue; const wx = c[0] - x, wy = c[1] - y, t = (wx * ey - wy * ex) / den, s = (wx * ny - wy * nx) / den; if (s < -1e-6 || s > 1 + 1e-6 || Math.abs(t) > far || type === 'bush') continue; hits.push([t, type]); }
  hits.sort((a, b) => a[0] - b[0]); const at = t => isFloor(g, x + nx * t, y + ny * t), out = [];
  for (let a = 0; a < hits.length; a++) { if (!at(hits[a][0] - 0.12)) continue; let b = a; while (b + 1 < hits.length && (hits[b + 1][0] - hits[b][0] < 0.02 || !at((hits[b][0] + hits[b + 1][0]) / 2))) b++;
    if (at(hits[b][0] + 0.12)) out.push({ a: hits[a][0], b: hits[b][0], bad: hits.slice(a, b + 1).some(h => ['door', 'grate', 'secret', 'rail'].includes(h[1])) }); a = b; }
  return out;
}
/** Aukko lähimpään seinään: { x, y (seinän keskikohta), nx, ny (seinän läpi), a, b (paksuus), hw (puolikas leveys) } tai null. */
export function findGap(g, px, py, stage = 2) {
  const fit = (x, y, nx, ny, mid, hw) => { let a = Infinity, b = -Infinity, A = -Infinity, B = Infinity; for (const o of [-1, -0.5, 0, 0.5, 1]) { const list = spansOn(g, x - ny * o * hw, y + nx * o * hw, nx, ny, 7); const s = list.filter(q => q.b - q.a <= 4 && Math.abs((q.a + q.b) / 2 - mid) < 0.25 + hw * 0.8)[0]; if (!s || s.bad) return null; a = Math.min(a, s.a); b = Math.max(b, s.b); A = Math.max(A, s.a); B = Math.min(B, s.b); } return A - a > hw * 1.1 || b - B > hw * 1.1 ? null : { a, b }; };   // vinosti tai nurkan yli ei murreta
  // Aukon eteen ei saa jäädä ovea, kaidetta eikä toista seinää
  const clear = (q, r, hw) => { const m = (r.a + r.b) / 2, G = { x: q.x + q.nx * m, y: q.y + q.ny * m, nx: q.nx, ny: q.ny, a: r.a - m, b: r.b - m, hw }, wide = { ...G, a: G.a - 0.5, b: G.b + 0.5 }, slim = { ...wide, hw: hw - 0.08 };
    if ([-1, 1].every(s => isFloor(g, G.x - G.ny * s * (hw + 0.5), G.y + G.nx * s * (hw + 0.5)))) return false;   // pelkkä pilari
    return g.walls.every(({ type, c }) => type === 'bush' || (['door', 'grate', 'secret', 'rail'].includes(type) ? !clipWall(wide, c, 0).cut : !clipWall(slim, c, 0).cut || (clipWall(G, c).cut && clipWall(G, c).out.every(o => !clipWall(slim, o, 0).cut)))); };
  const list = [], i = Math.floor(px), j = Math.floor(py), D = Math.SQRT1_2;
  const look = (x, y, nx, ny, cost) => { for (const s of spansOn(g, x, y, nx, ny, 5)) { const t = (s.a + s.b) / 2, d = Math.hypot(x + nx * t - px, y + ny * t - py) - (s.b - s.a) / 2 + cost; if (s.bad || s.b - s.a > 4 || d > 3) continue; list.push({ x, y, nx, ny, t, d }); } };
  for (let o = -2; o <= 2; o++) { look(px, j + 0.5 + o, 1, 0, 0); look(i + 0.5 + o, py, 0, 1, 0); look(px - D * o / 2, py + D * o / 2, D, D, 0.35); look(px + D * o / 2, py + D * o / 2, D, -D, 0.35); }
  for (const q of list.sort((a, b) => a.d - b.d)) { const ok = fit(q.x, q.y, q.nx, q.ny, q.t, GAP[1]); if (!ok || !clear(q, ok, GAP[1])) continue;
    const ends = [ok.a - 0.5, ok.b + 0.5].map(t => Math.floor(q.y + q.ny * t) * g.C + Math.floor(q.x + q.nx * t)); if (ends.some(k => !g.open[k] || g.stairs[k] || g.afloat[k])) continue;
    let hw = stage === 1 ? GAP[0] : GAP[1], got = ok; if (stage === 3) for (const h of [GAP[2], 1.1]) { const w = fit(q.x, q.y, q.nx, q.ny, q.t, h); if (w && clear(q, w, h)) { hw = h; got = w; break; } }
    const mid = (got.a + got.b) / 2; return { x: q.x + q.nx * mid, y: q.y + q.ny * mid, nx: q.nx, ny: q.ny, a: got.a - mid, b: got.b - mid, hw }; }
  return null;
}
/** Leikkaa aukon seinäjanoista: cut = koskeeko aukko janaan, out = ulos jäävät palat, mid = aukon kohdalla oleva pala. */
export function clipWall(gap, c, pad = 0.1) {
  const L = (x, y) => [(x - gap.x) * gap.nx + (y - gap.y) * gap.ny, -(x - gap.x) * gap.ny + (y - gap.y) * gap.nx], [u0, v0] = L(c[0], c[1]), [u1, v1] = L(c[2], c[3]); let t0 = 0, t1 = 1;
  for (const [p, d, lo, hi] of [[u0, u1 - u0, gap.a - pad, gap.b + pad], [v0, v1 - v0, -gap.hw, gap.hw]]) { if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return { cut: false }; continue; } const a = (lo - p) / d, b = (hi - p) / d; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
  if (t1 - t0 < 1e-6) return { cut: false }; const at = t => [c[0] + (c[2] - c[0]) * t, c[1] + (c[3] - c[1]) * t], len = Math.hypot(c[2] - c[0], c[3] - c[1]);
  return { cut: true, mid: [...at(t0), ...at(t1)], out: [[0, t0], [t1, 1]].filter(([a, b]) => (b - a) * len > 0.01).map(([a, b]) => [...at(a), ...at(b)]) };
}
/** Aukon sivuseinät paksussa muurissa: leikattujen seinien väli aukon kummallakin reunalla. */
export function gapSides(gap, walls) {
  const out = []; for (const v of [-gap.hw, gap.hw]) { const us = []; for (const c of walls) { const q = clipWall(gap, c); if (!q.cut) continue; for (const [x, y] of [[q.mid[0], q.mid[1]], [q.mid[2], q.mid[3]]]) if (Math.abs(-(x - gap.x) * gap.ny + (y - gap.y) * gap.nx - v) < 1e-4) us.push((x - gap.x) * gap.nx + (y - gap.y) * gap.ny); }
    const a = Math.min(...us), b = Math.max(...us); if (b - a > 0.02) out.push([a, b].flatMap(u => [gap.x + gap.nx * u - gap.ny * v, gap.y + gap.ny * u + gap.nx * v])); }
  return out;
}
function breachPlan(g, q) {
  const { C, R } = g, stage = clamp(q.stage || 1, 1, 3), gap = findGap(g, q.x + 0.5, q.y + 0.5, stage); if (!gap) return null;
  const zone = new Uint8Array(C * R), reach = Math.max(-gap.a, gap.b) + gap.hw + 2, x0 = Math.max(0, Math.floor(gap.x - reach)), y0 = Math.max(0, Math.floor(gap.y - reach)), x1 = Math.min(C, Math.ceil(gap.x + reach)), y1 = Math.min(R, Math.ceil(gap.y + reach));
  if (stage > 1) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const dx = x + 0.5 - gap.x, dy = y + 0.5 - gap.y, u = dx * gap.nx + dy * gap.ny, v = Math.abs(-dx * gap.ny + dy * gap.nx), inner = u > gap.a && u < gap.b; if (v <= gap.hw + (inner ? 0 : 0.3) && u > gap.a - 1 && u < gap.b + 1 && (inner || g.open[y * C + x])) zone[y * C + x] = 1; }
  return { ...g, kind: 'breach', stage, over: false, seed: q.seed, rad: 0, gap, zone, noise: makeNoise((q.seed ^ 0x3e7) >>> 0), at: () => Infinity, box: [x0, y0, x1, y1], walls: [], veil: [], lights: [], cut: [], buried: [] };
}
/** Satunnainen seinänkohta, johon aukko mahtuu. */
export function randomWall(g, seed) {
  const rng = makeRng((seed ^ 0x8d21) >>> 0), list = g.walls.filter(w => w.type === 'wall' && Math.hypot(w.c[2] - w.c[0], w.c[3] - w.c[1]) > 0.8); if (!list.length) return null;
  for (let n = 0; n < 60; n++) { const c = rng.pick(list).c, t = rng.f(), x = c[0] + (c[2] - c[0]) * t, y = c[1] + (c[3] - c[1]) * t, s = findGap(g, x, y); if (s) return [s.x - 0.5, s.y - 0.5]; }
  return null;
}

/** Mihin tapahtuma ulottuu. q = { kind, stage 1–3, over, x, y, seed }; keep = ruudut, joiden päälle ei saa sortua mitään (tokenit); below = alemman kerroksen maasto (lattian pettäminen). */
/** Onko ruutujen keskipisteiden välillä suora linja ilman seinää (suljettu ovi ei estä, koska sen voi avata). */
function clearLine(g, a, b) {
  const C = g.C, x0 = a % C + 0.5, y0 = ((a / C) | 0) + 0.5, dx = b % C + 0.5 - x0, dy = ((b / C) | 0) + 0.5 - y0, n = Math.ceil(Math.hypot(dx, dy) * 12); let k = a;
  for (let s = 1; s <= n; s++) { const i = Math.floor(x0 + dx * s / n), j = Math.floor(y0 + dy * s / n), to = j * C + i, sx = i - k % C, sy = j - ((k / C) | 0); if (!sx && !sy) continue;
    if (sx && sy ? !((g.step(k, sx, 0) && g.step(k + sx, 0, sy)) || (g.step(k, 0, sy) && g.step(k + sy * C, sx, 0))) : !g.step(k, sx, sy)) return false; k = to; }
  return true;
}
/**
 * Maagisen pimeyden lähteet. Foundryn pimeys ulottuu lähteestä vain suoraan, joten pylväiden taakse ja kulmien ympärille
 * tulee lisälähteitä, kunnes koko alue peittyy. Alue ja esikatselu lasketaan lähteistä, eli ne näyttävät todellisen pimeyden.
 */
/** Kerros niin, että scenessä juuri nyt kiinni olevat ovet estävät leviämisen. */
export function shutDoors(g, scene, P, level) {
  const { C, R } = g, E = new Uint8Array(C * R), on = w => { const l = [...(w.levels ?? [])]; return !l.length || l.includes(level); }, side = (a, b, c, d, x, y) => Math.sign((c - a) * (y - b) - (d - b) * (x - a));
  for (const w of scene.walls) { if (!w.door || w.ds === 1 || !on(w)) continue; const [a, b, c, d] = [...w.c].map(v => v / P);
    for (let j = Math.max(0, Math.floor(Math.min(b, d)) - 1); j <= Math.min(R - 1, Math.max(b, d) + 1); j++) for (let i = Math.max(0, Math.floor(Math.min(a, c)) - 1); i <= Math.min(C - 1, Math.max(a, c) + 1); i++)
      for (const [dx, dy, bit] of [[1, 0, 1], [0, 1, 2]]) { const x = i + 0.5, y = j + 0.5; if (side(a, b, c, d, x, y) * side(a, b, c, d, x + dx, y + dy) <= 0 && side(x, y, x + dx, y + dy, a, b) * side(x, y, x + dx, y + dy, c, d) <= 0) E[j * C + i] |= bit; } }
  return { ...g, step: (k, dx, dy) => g.step(k, dx, dy) && !(dx > 0 && E[k] & 1) && !(dx < 0 && E[k - 1] & 1) && !(dy > 0 && E[k] & 2) && !(dy < 0 && E[k - C] & 2) };
}
const MAX_GLOOM = 8;
function gloomSources(g, zone, dist, rad, s0) {
  const C = g.C, want = []; zone.forEach((z, k) => { if (z) want.push(k); });
  const gap = (a, b) => Math.hypot(a % C - b % C, ((a / C) | 0) - ((b / C) | 0)), reach = c => Math.min(rad, Math.max(1.5, rad - dist[c] + 1)), sees = c => { const r = reach(c), on = new Set(); for (let b = Math.floor(-r); b <= r; b++) for (let a = Math.floor(-r); a <= r; a++) { const x = c % C + a, y = ((c / C) | 0) + b, k = y * C + x; if (x >= 0 && y >= 0 && x < C && y < g.R && g.open[k] && gap(c, k) <= r && clearLine(g, c, k)) on.add(k); } return { k: c, r, on }; };
  const list = [sees(s0)], left = new Set(want.filter(k => !list[0].on.has(k))), step = Math.max(1, Math.ceil(want.length / 90)), tries = want.filter((k, n) => n % step === 0).map(sees);
  while (left.size && list.length < MAX_GLOOM) { let best = null, n = 1; for (const q of tries) { let hit = 0; for (const k of q.on) if (left.has(k)) hit++; if (hit > n) { n = hit; best = q; } } if (!best) break; list.push(best); for (const k of best.on) left.delete(k); }
  const out = new Uint8Array(zone.length); for (const q of list) for (const k of q.on) out[k] = 1;
  const at = (u, v) => { const i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i >= C || j >= g.R) return Infinity; const k = j * C + i; let d = Infinity; for (const q of list) if (q.on.has(k)) d = Math.min(d, Math.hypot(u - q.k % C - 0.5, v - ((q.k / C) | 0) - 0.5) - q.r + rad); return d; };
  return { zone: out, at, left: left.size / want.length, list: list.map(q => ({ x: q.k % C + 0.5, y: ((q.k / C) | 0) + 0.5, r: q.r })) };
}
export function eventPlan(g, q, keep = new Set(), below = null) {
  if (q.kind === 'breach') return breachPlan(g, q);
  const { C, R, open } = g, kind = q.kind, st = clamp(q.stage || 1, 1, 3) - 1, start = kind === 'flood' ? nearestOpen(g, q.x + 0.5, q.y + 0.5, 30, g.afloat) : kind === 'fall' ? nearestOpen(g, q.x + 0.5, q.y + 0.5, 6, g.open.map((o, k) => g.stairs[k] || g.wet[k] || (below && !below.open[k]) ? 1 : 0)) : nearestOpen(g, q.x + 0.5, q.y + 0.5); if (!start) return null;
  const noise = makeNoise((q.seed ^ 0x3e7) >>> 0), rng = makeRng((q.seed ^ 0x91b7) >>> 0), dist = new Float64Array(C * R).fill(Infinity), s0 = start[1] * C + start[0];
  const blocked = k => (kind === 'fire' && g.wet[k]) || (kind === 'flood' && g.afloat[k]);   // satamassa kelluvat laivat nousevat veden mukana
  // Leviäminen lattiaa pitkin: ovista läpi, seinien ja salaovien ohi ei
  const buckets = [[s0]]; dist[s0] = 0;
  for (let b = 0; b < buckets.length; b++) for (const k of buckets[b] ?? []) {
    if (Math.floor(dist[k] * 2) !== b) continue;
    for (const [dx, dy] of D8) {
      if (dx && dy ? !(g.step(k, dx, 0) && g.step(k + dx, 0, dy) && g.step(k, 0, dy) && g.step(k + dy * C, dx, 0)) : !g.step(k, dx, dy)) continue;
      const n = k + dx + dy * C, d = dist[k] + (dx && dy ? Math.SQRT2 : 1); if (blocked(n) || d >= dist[n] - 1e-9) continue;
      dist[n] = d; (buckets[Math.floor(d * 2)] ??= []).push(n); }
  }
  let rad = RADIUS[kind]?.[st];
  if (kind === 'flood') { const all = [...dist].filter(Number.isFinite).sort((a, b) => a - b); rad = FLOOD[st] === 1 ? all[all.length - 1] + 9 : Math.max(2.5, all[Math.floor(all.length * FLOOD[st])]); }
  const amp = Math.min(3, rad * 0.45), wob = (u, v) => (noise.fbm(u * 0.45, v * 0.45, 3) - 0.5) * amp;
  // Jatkuva etäisyys pisteessä; seinän taakse jäävä naapuri ei vaikuta
  const near = (k, dx, dy) => { const n = k + dx + dy * C; return g.step(k, dx, dy) && dist[n] < Infinity ? dist[n] : dist[k] + 0.5; };
  const at = (u, v) => {
    let i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i >= C || j >= R) return Infinity; let k = j * C + i;
    if (!open[k]) { let bd = 9; for (const [dx, dy] of D4) { const a = i + dx, b = j + dy, n = b * C + a; if (a < 0 || b < 0 || a >= C || b >= R || !open[n] || dist[n] === Infinity) continue; const d = Math.hypot(a + 0.5 - u, b + 0.5 - v); if (d < bd) { bd = d; k = n; } } return bd === 9 ? Infinity : dist[k] + wob(u, v); }
    if (dist[k] === Infinity) return Infinity;
    const fx = u - i - 0.5, fy = v - j - 0.5, sx = Math.sign(fx) || 1, sy = Math.sign(fy) || 1, ax = Math.abs(fx), ay = Math.abs(fy), a = dist[k], b = near(k, sx, 0), c = near(k, 0, sy), d = Math.max(b, c, (b + c) / 2);
    return a * (1 - ax) * (1 - ay) + b * ax * (1 - ay) + c * (1 - ax) * ay + d * ax * ay + wob(u, v);
  };
  const zone = new Uint8Array(C * R), burnt = kind === 'fire' ? (q.over ? rad + 99 : rad * BURNT[st]) : 0, coreR = kind === 'collapse' ? CORE[st] : kind === 'fall' ? HOLE[st] : 0;   // 1 = alue, 2 = palanut tai umpeen sortunut
  for (let k = 0; k < C * R; k++) { if (!open[k] || dist[k] === Infinity) continue; const v = k === s0 ? 0 : at(k % C + 0.5, ((k / C) | 0) + 0.5); if (v > rad) continue;
    zone[k] = kind === 'collapse' ? (v <= coreR && !g.stairs[k] && !keep.has(k) ? 2 : 1) : kind === 'fall' ? (v < coreR && !g.stairs[k] && (!below || below.open[k]) ? 2 : 1) : kind === 'fire' && (v < burnt || q.over) ? 2 : 1; }
  const p = { ...g, from: [start[0] + 0.5, start[1] + 0.5], kind, stage: st + 1, over: !!q.over && FADES.includes(kind), seed: q.seed, rad, burnt, coreR, dist, at, zone, noise, walls: [], veil: [], lights: [], cut: [], buried: [] };
  if (kind === 'fall') p.firm = g.open.map((o, k) => g.stairs[k] || (below && !below.open[k]) ? 1 : 0);
  if (kind === 'dark' && st) { p.gloom = gloomSources(g, zone, dist, rad, s0); zone.set(p.gloom.zone); p.at = p.gloom.at; }
  let x0 = C, y0 = R, x1 = 0, y1 = 0; zone.forEach((z, k) => { if (!z) return; const x = k % C, y = (k / C) | 0; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); });
  p.box = [Math.max(0, x0 - 1), Math.max(0, y0 - 1), Math.min(C, x1 + 1), Math.min(R, y1 + 1)];
  if (kind === 'fire' && !p.over) {
    const list = []; zone.forEach((z, k) => { if (z === 1) list.push(k); }); const gap = 2 + st;
    for (let n = list.length - 1; n > 0; n--) { const r = rng.ri(0, n); [list[n], list[r]] = [list[r], list[n]]; }
    for (const k of [s0, ...list]) { if (zone[k] !== 1 || p.lights.length >= 12) continue; const x = k % C + 0.5, y = ((k / C) | 0) + 0.5; if (p.lights.every(l => Math.hypot(l.x - x, l.y - y) >= gap)) p.lights.push({ x, y }); }
  }
  if (kind === 'smoke' && !p.over) {   // rajoitetun näkyvyyden kehät: yhden läpi näkee, kahden ei
    const band = Int8Array.from(zone, (z, k) => { const v = z ? at(k % C + 0.5, ((k / C) | 0) + 0.5) : Infinity; return v <= rad - 0.7 ? 1 + Math.floor((rad - 0.7 - Math.max(0, v)) / 3) : 0; });
    p.veil = edgeLines(g, (a, b) => band[a] !== band[b]);
  }
  if (kind === 'collapse' || (kind === 'fall' && coreR)) {
    if (kind === 'collapse') p.walls = rubbleWalls(p);
    const before = components(g, () => true), after = components(g, k => zone[k] !== 2), L = g.labels.filter(l => l.text && g.open[l.k]);
    const most = (comp, list) => { const n = {}; for (const l of list) { const c = comp[l.k]; if (c >= 0) n[c] = (n[c] ?? 0) + 1; } return Number(Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1); };
    const main = most(before, L), mine = L.filter(l => before[l.k] === main), now = most(after, mine);
    for (const l of mine) if (zone[l.k] === 2) { if (kind === 'collapse') p.buried.push(l.text); } else if (after[l.k] !== now) p.cut.push(l.text);
  }
  return p;
}
// Umpeen sortuneen kasan reunat: neljännesruudun sisempänä kuin kasa, jotta sen reuna näkyy; kalliota ja muureja vasten tiivis.
function rubbleWalls(p) {
  const { C, R, open, zone } = p, n = 4, W = C * n, solid = new Set(), set = (i, j) => { if (i >= 0 && j >= 0 && i < W && j < R * n) solid.add(j * W + i); };
  const core = (x, y) => x >= 0 && y >= 0 && x < C && y < R && zone[y * C + x] === 2, isOpen = (x, y) => x >= 0 && y >= 0 && x < C && y < R && !!open[y * C + x];
  for (let k = 0; k < C * R; k++) { if (zone[k] !== 2) continue; const x = k % C, y = (k / C) | 0, soft = (dx, dy) => !core(x + dx, y + dy) && p.step(k, dx, dy);
    const E = soft(1, 0), Wt = soft(-1, 0), S = soft(0, 1), N = soft(0, -1), diag = (dx, dy) => isOpen(x + dx, y + dy) && !core(x + dx, y + dy) && p.step(k, dx, 0) && p.step(k + dx, 0, dy);
    const se = diag(1, 1), ne = diag(1, -1), sw = diag(-1, 1), nw = diag(-1, -1);
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) if (!((E && a === 3) || (Wt && a === 0) || (S && b === 3) || (N && b === 0) || (a === 3 && b === 3 && se) || (a === 3 && b === 0 && ne) || (a === 0 && b === 3 && sw) || (a === 0 && b === 0 && nw))) set(x * n + a, y * n + b);
    for (const [dx, dy] of D4) if (!isOpen(x + dx, y + dy)) for (let b = 0; b < n; b++) for (let a = 0; a < 2; a++) { const u = dx > 0 ? n + a : dx < 0 ? -1 - a : b, v = dy > 0 ? n + a : dy < 0 ? -1 - a : b; set(x * n + u, y * n + v); }
  }
  const H = new Map(), V = new Map(), put = (M, line, at) => { if (!M.has(line)) M.set(line, []); M.get(line).push(at); }, out = [];
  for (const q of solid) { const i = q % W, j = (q / W) | 0, has = (a, b) => a >= 0 && a < W && solid.has(b * W + a);
    if (!has(i, j - 1)) put(H, j, i); if (!has(i, j + 1)) put(H, j + 1, i); if (!has(i - 1, j)) put(V, i, j); if (!has(i + 1, j)) put(V, i + 1, j); }
  for (const [M, hor] of [[H, true], [V, false]]) for (const [line, list] of M) { list.sort((a, b) => a - b); for (let a = 0; a < list.length;) { let b = a; while (list[b + 1] <= list[b] + 1) b++; const f = list[a] / n, e = (list[b] + 1) / n, l = line / n; out.push(hor ? [f, l, e, l] : [l, f, l, e]); a = b + 1; } }
  return out;
}

// ---------- Piirto ----------
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Läpinäkyvä kuva tapahtuman alueesta p.box; Q = pikseliä ruutua kohden. */
export function drawEvent(p, Q, colour = true) {
  const [bx, by, ex, ey] = p.box, W = Math.round((ex - bx) * Q), H = Math.round((ey - by) * Q), cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), d = img.data, nz = p.noise, floor = p.mask, MQ = p.Q, MW = p.C * MQ;
  const rng = makeRng((p.seed ^ 0x77a1) >>> 0), on = (u, v) => u >= 0 && v >= 0 && u < p.C && v < p.R && !!floor[Math.floor(v * MQ) * MW + Math.floor(u * MQ)], deep = [0.42, 0.55, 0.68][p.stage - 1];
  // Rantaviiva: onko kuivaa lattiaa aivan vieressä (1 = viiva, 2 = vaahto)
  const dry = (u, v, r) => [[r, 0], [-r, 0], [0, r], [0, -r], [r * 0.7, r * 0.7], [-r * 0.7, r * 0.7], [r * 0.7, -r * 0.7], [-r * 0.7, -r * 0.7]].some(([a, b]) => on(u + a, v + b) && p.at(u + a, v + b) > p.rad && p.at(u + a, v + b) < Infinity);
  const shore = (u, v) => dry(u, v, 0.05) ? 1 : dry(u, v, 0.14) ? 2 : 0;
  // Etäisyys lähimpään ruutuun, jossa lattia kestää: portaat tai alakerran seinä
  const firm = (u, v) => { let d = 9; const i = Math.floor(u), j = Math.floor(v); for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) { const k = b * p.C + a; if (a < 0 || b < 0 || a >= p.C || b >= p.R || !p.open[k] || !p.firm?.[k]) continue; d = Math.min(d, Math.hypot(Math.max(a - u, 0, u - a - 1), Math.max(b - v, 0, v - b - 1))); } return d; };
  const low = p.lowPic ? { S: p.lowPic.S, w: p.lowPic.pic.width, h: p.lowPic.pic.height, d: p.lowPic.pic.getContext('2d').getImageData(0, 0, p.lowPic.pic.width, p.lowPic.pic.height).data } : null;
  if (p.kind === 'breach') drawGap(d, p, W, H, Q, on);
  else for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const u = bx + (px + 0.5) / Q, v = by + (py + 0.5) / Q; if (!on(u, v)) continue; const w = p.at(u, v); if (!(w <= p.rad)) continue;
    const e = p.rad - w, n = nz.fbm(u * 1.7 + 50, v * 1.7 + 9, 2), o = (py * W + px) * 4; let r, g, b, a;
    if (p.kind === 'fire') {
      const hot = p.over ? 0 : smooth(p.burnt - 0.5, p.burnt + 0.3, w);
      const cA = (0.5 + n * 0.45) * smooth(0, p.over ? 1.4 : 0.5, e), heat = clamp(n * 1.25 + (hot ? 0.1 : 0), 0, 1), fl = [236 + 19 * heat, 92 + 130 * heat, 24 + 50 * heat];
      r = 34 + (fl[0] - 34) * hot; g = 27 + (fl[1] - 27) * hot; b = 23 + (fl[2] - 23) * hot; a = cA * (1 - hot) + (0.5 + 0.25 * heat) * smooth(0, 0.45, e) * hot;
    } else if (p.kind === 'dark') {   // vain ikkunan esikatselu: pelissä pimeyden piirtää Foundry
      const n2 = nz.fbm(u * 0.8 + 3, v * 0.8 + 17, 3); r = 20 + 34 * n2; g = 14 + 20 * n2; b = 34 + 52 * n2; a = (p.gloom ? 0.88 : 0.42) * smooth(0, 0.9, e);
    } else if (p.kind === 'smoke') {
      const n2 = nz.fbm(u * 0.7 + 7, v * 0.7 + 31, 3), c = 92 + 120 * clamp(n * 0.5 + n2 * 0.55, 0, 1); r = c; g = c * 0.985; b = c * 0.96; a = (p.over ? 0.1 + n2 * 0.22 : 0.52 + n2 * 0.5) * smooth(0, p.over ? 2.2 : 1.1, e + (n - 0.5));
    } else if (p.kind === 'fall') {
      const c = p.coreR ? Math.min(p.coreR - w, firm(u, v) - 0.12) + (n - 0.5) * 0.3 : 0;
      if (c > 0 && p.zone[Math.floor(v) * p.C + Math.floor(u)]) { const i = low ? (Math.min(low.h - 1, Math.floor(v * low.S)) * low.w + Math.min(low.w - 1, Math.floor(u * low.S))) * 4 : -1, L = i < 0 ? [70, 60, 52] : [low.d[i], low.d[i + 1], low.d[i + 2]], f = c < 0.07 ? 0.05 : 0.16 + 0.32 * smooth(0.1, 1, c); r = L[0] * f; g = L[1] * f; b = L[2] * f * 1.06; a = 1; }
      else { r = 58; g = 48; b = 40; a = (0.12 + n * 0.3) * smooth(0, 0.9, e); }
    } else if (p.kind === 'flood') {
      if (p.over) { const pool = n > 0.6; [r, g, b] = pool ? [84, 116, 138] : [112, 88, 58]; a = pool ? 0.5 : (0.16 + n * 0.4) * smooth(0, 1, e); }
      else { const t = smooth(0, 3, e), m = 0.85 + n * 0.3; r = (118 - 62 * t) * m; g = (164 - 58 * t) * m; b = (186 - 34 * t) * m; a = deep * (0.72 + 0.28 * t) ; const s = e < 2 ? shore(u, v) : 0; if (s === 1) { r = 46; g = 72; b = 90; a = 0.85; } else if (s === 2) { r = g = b = 242; a = 0.55; } }
    } else { r = 126; g = 114; b = 98; a = (0.25 + n * 0.35) * smooth(0, 1.2, e); }
    d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = a * 255;
  }
  ctx.putImageData(img, 0, 0); ctx.save(); ctx.scale(Q, Q); ctx.translate(-bx, -by); ctx.lineJoin = ctx.lineCap = 'round'; ctx.strokeStyle = INK;
  const cells = []; p.zone.forEach((z, k) => { if (z) cells.push([k % p.C, (k / p.C) | 0, z]); });
  if (p.kind === 'fire') {
    for (const [x, y, z] of cells) for (let n = z === 2 ? 2 : 0; n > 0; n--) { const u = x + rng.f(), v = y + rng.f(); if (!on(u, v)) continue; const s = rng.rf(0.03, 0.09); ctx.fillStyle = p.over || rng.chance(0.6) ? INK : '#f0802c'; ctx.globalAlpha = 0.8; ctx.beginPath(); ctx.ellipse(u, v, s * 1.6, s, rng.f() * TAU, 0, TAU); ctx.fill(); }
    ctx.globalAlpha = 1;
    if (!p.over) { const fl = []; for (const [x, y, z] of cells) if (z === 1) for (let n = rng.ri(1, 2); n > 0; n--) fl.push([x + rng.rf(0.15, 0.85), y + rng.rf(0.3, 0.95), rng.rf(0.3, 0.55), rng.rf(-0.16, 0.16)]);
      fl.sort((a, b) => a[1] - b[1]); for (const [u, v, s, lean] of fl) if (on(u, v) && on(u, v - s * 0.5)) flame(ctx, u, v, s, lean); }
  } else if (p.kind === 'flood' && !p.over) {
    ctx.lineWidth = 0.035; ctx.globalAlpha = 0.55;
    for (const [x, y] of cells) if (rng.chance(0.3)) { const u = x + rng.rf(0.2, 0.6), v = y + rng.rf(0.2, 0.8), l = rng.rf(0.25, 0.5); if (!on(u - 0.1, v) || !on(u + l + 0.1, v) || p.at(u, v) > p.rad - 0.5 || p.at(u + l, v) > p.rad - 0.5) continue; ctx.beginPath(); ctx.moveTo(u, v); ctx.quadraticCurveTo(u + l * 0.25, v - 0.09, u + l * 0.5, v); ctx.quadraticCurveTo(u + l * 0.75, v + 0.09, u + l, v); ctx.stroke(); }
  } else if (p.kind === 'fall') {   // halkeamat reiästä (tai alkukohdasta) ulospäin
    const c0 = p.coreR, [sx, sy] = p.from;
    for (let n = 7 + p.stage * 3, k = 0; k < n; k++) { let a = (k + rng.rf(0.1, 0.9)) / n * TAU, u = sx + Math.cos(a) * Math.max(0, c0 - 0.5), v = sy + Math.sin(a) * Math.max(0, c0 - 0.5); ctx.lineWidth = rng.rf(0.03, 0.07); ctx.beginPath(); let pen = false;
      for (let q = 0; q < 14; q++) { a += rng.rf(-0.55, 0.55); u += Math.cos(a) * 0.24; v += Math.sin(a) * 0.24; const w = on(u, v) ? p.at(u, v) : Infinity; if (w > p.rad) break; if (w < c0 - 0.05) continue; if (pen) ctx.lineTo(u, v); else ctx.moveTo(u, v); pen = true; } ctx.stroke(); }
    for (const [x, y, z] of cells) if (z === 1 && p.stage > 1 && rng.chance(0.6)) { const u = x + rng.f(), v = y + rng.f(); if (on(u, v) && p.at(u, v) > c0 + 0.15) boulder(ctx, rng, u, v, rng.rf(0.06, 0.13)); }
  } else if (p.kind === 'breach') {
    const G = p.gap, L = (u, v) => [G.x + G.nx * u - G.ny * v, G.y + G.ny * u + G.nx * v];
    for (let n = [7, 22, 46][p.stage - 1]; n > 0; n--) { const side = rng.chance(0.5) ? 1 : -1, inner = p.stage > 1 && rng.chance(0.25), u = inner ? rng.rf(G.a, G.b) : side > 0 ? G.b + rng.f() * rng.f() * 1.5 + 0.1 : G.a - rng.f() * rng.f() * 1.5 - 0.1, v = (inner ? 0.9 : 1.25) * G.hw * rng.rf(-1, 1) + (p.stage === 1 ? rng.rf(-0.3, 0.3) : 0), [x, y] = L(u, v); if (inner || on(x, y)) boulder(ctx, rng, x, y, p.stage === 1 ? rng.rf(0.04, 0.08) : rng.rf(0.07, 0.2)); }
  } else if (p.kind === 'collapse' || p.kind === 'debris') {
    const st = []; for (const [x, y, z] of cells) { const n = z === 2 ? 9 : 2; for (let a = 0; a < n; a++) { const u = z === 2 ? x + ((a % 3) + rng.rf(0.1, 0.9)) / 3 : x + rng.f(), v = z === 2 ? y + (Math.floor(a / 3) + rng.rf(0.1, 0.9)) / 3 : y + rng.f(); if (on(u, v) && (z === 2 || rng.chance(0.75))) st.push([u, v, z === 2 ? rng.rf(0.19, 0.36) : rng.rf(0.06, 0.17)]); } }
    st.sort((a, b) => a[2] - b[2]); for (const [u, v, r] of st) boulder(ctx, rng, u, v, r);
  }
  ctx.restore();
  if (!colour) { const im = ctx.getImageData(0, 0, W, H), q = im.data; for (let o = 0; o < q.length; o += 4) q[o] = q[o + 1] = q[o + 2] = q[o] * 0.3 + q[o + 1] * 0.59 + q[o + 2] * 0.11; ctx.putImageData(im, 0, 0); }
  return cv;
}
// Aukko muuriin: repaleinen reuna, kivimurskan värinen pohja. Halkeama on kapea ja mutkainen.
function drawGap(d, p, W, H, Q, on) {
  const G = p.gap, nz = p.noise, [bx, by] = p.box, thin = G.b - G.a < 0.3, pad = thin ? 0.16 : 0.06, crack = p.stage === 1;
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const x = bx + (px + 0.5) / Q, y = by + (py + 0.5) / Q, dx = x - G.x, dy = y - G.y, u = dx * G.nx + dy * G.ny, v = -dx * G.ny + dy * G.nx; if (u < G.a - pad || u > G.b + pad || Math.abs(v) > G.hw + 0.35 || (!thin && on(x, y))) continue;
    const s = v < 0 ? 40 : 0, edge = crack ? 0.05 + 0.09 * nz.fbm(u * 3 + 5, 2, 2) : G.hw + 0.32 * (nz.fbm(u * 2.6 + s, 3 + s, 2) - 0.35), w = Math.abs(crack ? v - (nz.fbm(u * 2.2 + 9, 8, 2) - 0.5) * 0.35 : v); if (w > edge) continue;
    const o = (py * W + px) * 4, n = 0.84 + 0.3 * nz.fbm(x * 3, y * 3, 2), ink = !crack && edge - w < 0.06; d[o] = ink ? 26 : 178 * n; d[o + 1] = ink ? 24 : 168 * n; d[o + 2] = ink ? 22 : 152 * n; d[o + 3] = 255;
  }
}
/** Pudonneet kivet alemmassa kerroksessa reiän kohdalla. */
export function debrisPlan(p, low) { const zone = p.zone.map((z, k) => z === 2 && low.open[k] ? 1 : 0); return { ...low, kind: 'debris', stage: p.stage, seed: p.seed ^ 0x51, rad: p.coreR + 0.8, at: (u, v) => Math.max(Math.hypot(u - p.from[0], v - p.from[1]) + (p.noise.fbm(u * 0.9, v * 0.9, 2) - 0.5), p.coreR + 0.8 - Math.min(u - p.box[0], v - p.box[1], p.box[2] - u, p.box[3] - v)), noise: p.noise, zone, box: p.box }; }
function flame(ctx, x, y, s, lean) {
  const path = (k, dy) => { const w = s * 0.42 * k, h = s * 1.25 * k; ctx.beginPath(); ctx.moveTo(x + lean * k, y - h + dy); ctx.bezierCurveTo(x + w * 0.5, y - h * 0.6 + dy, x + w * 1.5, y - h * 0.35 + dy, x, y + dy); ctx.bezierCurveTo(x - w * 1.5, y - h * 0.3 + dy, x - w * 0.9, y - h * 0.55 + dy, x + lean * k, y - h + dy); };
  ctx.fillStyle = '#ef6a1f'; path(1, 0); ctx.fill(); ctx.lineWidth = 0.035; ctx.stroke(); ctx.fillStyle = '#ffcf4a'; path(0.55, -0.02); ctx.fill();
}
function boulder(ctx, rng, x, y, r) {
  const n = rng.ri(5, 8), a0 = rng.f() * TAU, pts = Array.from({ length: n }, (_, k) => { const a = a0 + k / n * TAU, q = r * rng.rf(0.75, 1.1); return [x + Math.cos(a) * q, y + Math.sin(a) * q * 0.9]; }), c = rng.ri(168, 214);
  ctx.beginPath(); pts.forEach(([u, v], k) => k ? ctx.lineTo(u, v) : ctx.moveTo(u, v)); ctx.closePath(); ctx.fillStyle = `rgb(${c},${c - 5},${c - 14})`; ctx.fill(); ctx.lineWidth = Math.min(0.045, r * 0.2); ctx.stroke();
  if (r > 0.17) { ctx.lineWidth = 0.02; ctx.beginPath(); ctx.moveTo(x - r * 0.35, y - r * 0.2); ctx.lineTo(x + r * 0.1, y + r * 0.05); ctx.lineTo(x + r * 0.25, y + r * 0.5); ctx.stroke(); }
}

// ---------- Foundryn osat ----------
const newId = () => Array.from({ length: 16 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 62)]).join('');
const SIDES = ['move', 'sight', 'light', 'sound'];
/** Murtuva seinä: off = kartan seinät, jotka lakkaavat estämästä, was = niiden ennallistus, add = jäljelle jäävät palat ja aukon reunat. */
export function breachWalls(p, scene, P, level) {
  const flags = { [ID]: { event: 'breach' } }, was = [], add = [], hit = [];
  for (const w of scene.walls) { const lv = [...(w.levels ?? [])]; if (!w.flags?.[ID]?.gen || w.flags[ID].cover || w.door || (lv.length && !lv.includes(level))) continue; const c = [...w.c].map(v => v / P), q = clipWall(p.gap, c); if (!q.cut) continue;
    const base = { ...Object.fromEntries(SIDES.map(k => [k, w[k]])), door: 0, ds: 0, dir: w.dir ?? 0, levels: lv, flags, ...(w.threshold ? { threshold: structuredClone(w.threshold.toObject?.() ?? w.threshold) } : {}) };
    hit.push(c); was.push({ _id: w.id, ...Object.fromEntries(SIDES.map(k => [k, w[k]])) }); for (const o of q.out) add.push({ ...base, c: o.map(v => Math.round(v * P)) });
    if (p.stage === 1) add.push({ ...base, sight: 0, light: 0, sound: 0, c: q.mid.map(v => Math.round(v * P)) }); }   // halkeamasta näkee läpi, mutta ei mahdu
  for (const c of gapSides(p.gap, hit)) add.push({ c: c.map(v => Math.round(v * P)), move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0, dir: 0, levels: [level], flags });
  return { was, off: was.map(w => ({ _id: w._id, move: 0, sight: 0, light: 0, sound: 0 })), add: add.filter(w => w.c[0] !== w.c[2] || w.c[1] !== w.c[3]) };
}
const restoreWalls = async (scene, st) => { const have = new Set(scene.walls.map(w => w.id)), list = (st?.walls ?? []).filter(w => have.has(w._id)); if (list.length) await scene.updateEmbeddedDocuments('Wall', list); };
/** Alueet, seinät ja valot dokumenttien tietoina. */
export function eventDocs(p, { P, units, dist = units === 'm' ? 1.5 : 5, level, elevation = 0, name, below = null, scene = '' }) {
  const flags = { [ID]: { event: p.kind } }, levels = [level], docs = { Region: [], Wall: [], AmbientLight: [] };
  const want = p.over || p.kind === 'smoke' || p.gloom ? null : 1, rects = want => { const shapes = []; for (let y = 0; y < p.R; y++) for (let x = 0, s = -1; x <= p.C; x++) { const k = y * p.C + x, on = x < p.C && p.zone[k] === want && (p.kind === 'dark' || !p.wet[k]); if (on && s < 0) s = x; else if (!on && s >= 0) { shapes.push({ type: 'rectangle', x: s * P, y: y * P, width: (x - s) * P, height: P, rotation: 0, hole: false }); s = -1; } } return shapes; }, shapes = want ? rects(want) : [];
  if (shapes.length) docs.Region.push({ name, color: { fire: '#e2601c', flood: '#3a7bd5', collapse: '#8a6a3a', breach: '#8a6a3a', fall: '#8a6a3a', dark: '#2a1a48' }[p.kind], shapes, levels, flags, behaviors: [p.kind === 'dark' ? { name, type: 'adjustDarknessLevel', system: { mode: 2, modifier: 0.6 } } : { name, type: 'modifyMovementCost', system: { difficulties: { walk: p.kind === 'flood' && p.stage === 3 ? 3 : 2 } } }] });
  const hole = p.kind === 'fall' ? rects(2) : [];
  if (hole.length) { const to = newId(); if (below) docs.Region.push({ _id: to, name, color: '#8a6a3a', shapes: structuredClone(hole), levels: [below.level], flags, behaviors: [] });
    docs.Region.push({ _id: newId(), name, color: '#222222', shapes: hole, levels, flags, behaviors: [below ? { name, type: 'teleportToken', system: { destinations: [`${scene}.Region.${to}`], placement: 'relative', snap: true, choice: false } } : { name, type: 'modifyMovementCost', system: { difficulties: { walk: 3 } } }] }); }
  docs.Wall = p.walls.map(c => ({ c: c.map(v => Math.round(v * P)), move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0, dir: 0, levels, flags }));
  docs.Wall.push(...p.veil.map(c => ({ c: c.map(v => Math.round(v * P)), move: 0, sight: 10, light: 0, sound: 0, door: 0, ds: 0, dir: 0, levels, flags })));
  docs.AmbientLight = p.lights.map(l => ({ x: Math.round(l.x * P), y: Math.round(l.y * P), elevation, levels, walls: true, hidden: false, config: lightConfig(p.stage > 1 ? 'bonfire' : 'hearth', units), flags }));
  for (const [n, l] of (p.gloom?.list ?? []).entries()) docs.AmbientLight.push({ x: Math.round(l.x * P), y: Math.round(l.y * P), elevation, levels, walls: true, hidden: false, flags: n ? flags : { [ID]: { event: p.kind, core: true } }, config: { negative: true, priority: DARK_PRIORITY, dim: Math.round(l.r * dist * 10) / 10, bright: Math.round(l.r * dist * 10) / 10, alpha: 0.5, angle: 360, animation: { type: 'magicalGloom', speed: 2, intensity: 4 } } });
  return docs;
}
const HALF = 0.5;   // varjo puolittaa valojen kantaman
/** Mitkä kartan valot sammuvat ja mitkä katot sortuvat (dokumenttien tunnukset). */
export function eventEffects(p, scene, P, level) {
  const on = doc => { const l = [...(doc.levels ?? [])]; return !l.length || l.includes(level); }, cell = (x, y) => { const i = Math.floor(x / P), j = Math.floor(y / P); return i < 0 || j < 0 || i >= p.C || j >= p.R ? 0 : p.zone[j * p.C + i]; };
  const lights = scene.lights.filter(l => p.kind !== 'dark' && l.flags?.[ID]?.gen && on(l) && (p.kind === 'flood' ? p.stage > 1 && cell(l.x, l.y) : cell(l.x, l.y) === 2)).map(l => l.id);
  const roofs = !['fire', 'collapse'].includes(p.kind) ? [] : scene.tiles.filter(q => { if (!q.flags?.[ID]?.roof || !on(q)) return false; let all = 0, hit = 0;
    for (let y = q.y - q.height / 2 + P / 2; y < q.y + q.height / 2; y += P) for (let x = q.x - q.width / 2 + P / 2; x < q.x + q.width / 2; x += P) { const i = Math.floor(x / P), j = Math.floor(y / P); if (i < 0 || j < 0 || i >= p.C || j >= p.R || !p.open[j * p.C + i]) continue; all++; if (p.zone[j * p.C + i] === 2) hit++; }
    return all && hit / all >= (p.kind === 'fire' ? 0.4 : 0.2); }).map(q => q.id);
  const dims = p.kind !== 'dark' || p.gloom ? [] : scene.lights.filter(l => l.flags?.[ID]?.gen && !l.config?.negative && on(l) && cell(l.x, l.y)).map(l => l.id);
  return { lights, roofs, dims };
}
const setDims = async (scene, list, k = 1) => { const have = new Set(scene.lights.map(l => l.id)), upd = (list ?? []).filter(l => have.has(l._id)).map(l => ({ _id: l._id, config: { dim: l.dim * k, bright: l.bright * k } })); if (upd.length) await scene.updateEmbeddedDocuments('AmbientLight', upd); };
const stateOf = (scene, kind) => scene.flags?.[ID]?.events?.[kind] ?? null;
const mine = (scene, kind) => [['Region', 'regions'], ['Wall', 'walls'], ['AmbientLight', 'lights'], ['Tile', 'tiles']].map(([type, key]) => [type, scene[key].filter(x => x.flags?.[ID]?.event === kind).map(x => x.id)]);
// Sammutetut valot ja poistetut katot: muuttuneet piiloon, vapautuneet takaisin
async function swapHidden(scene, type, key, was, now) {
  const have = new Set(scene[key].map(x => x.id)), upd = [...was.filter(i => !now.includes(i)).map(_id => ({ _id, hidden: false })), ...now.filter(i => !was.includes(i)).map(_id => ({ _id, hidden: true }))].filter(u => have.has(u._id));
  if (upd.length) await scene.updateEmbeddedDocuments(type, upd);
}
/** Käynnistää tapahtuman tai vie sen uuteen vaiheeseen. file = kuvan polku. */
export async function applyEvent(scene, p, q, src, { P, units, level, elevation, name, dist, below = null }) {
  const old = mine(scene, q.kind), st = stateOf(scene, q.kind), docs = eventDocs(p, { P, units, dist, level, elevation, name, below, scene: scene.uuid ?? '' }), fx = eventEffects(p, scene, P, level), [x0, y0, x1, y1] = p.box;
  // Jo valmiiksi sammutettu valo ei syty, kun tapahtuma päättyy
  const own = (key, list, was) => list.filter(id => was.includes(id) || !scene[key].get(id).hidden), lights = own('lights', fx.lights, st?.lights ?? []), roofs = own('tiles', fx.roofs, st?.roofs ?? []);
  if (src) docs.Tile = [{ texture: { src, anchorX: 0.5, anchorY: 0.5, fit: 'fill' }, x: Math.round((x0 + x1) / 2 * P), y: Math.round((y0 + y1) / 2 * P), width: (x1 - x0) * P, height: (y1 - y0) * P, elevation: elevation + (q.kind === 'smoke' ? 0.5 : 0), levels: [level], sort: EVENTS.indexOf(q.kind) + 1, locked: true, flags: { [ID]: { event: q.kind } } }];
  if (below?.src) docs.Tile.push({ ...structuredClone(docs.Tile[0]), texture: { ...docs.Tile[0].texture, src: below.src }, elevation: below.elevation, levels: [below.level] });
  let walls = null; if (p.gap) { await restoreWalls(scene, st); const b = breachWalls(p, scene, P, level); walls = b.was; docs.Wall = b.add; }
  for (const [type, list] of Object.entries(docs)) if (list.length) await scene.createEmbeddedDocuments(type, list, { keepId: true });
  if (walls?.length) await scene.updateEmbeddedDocuments('Wall', walls.map(w => ({ _id: w._id, move: 0, sight: 0, light: 0, sound: 0 })));
  for (const [type, ids] of old) if (ids.length) await scene.deleteEmbeddedDocuments(type, ids);
  await swapHidden(scene, 'AmbientLight', 'lights', st?.lights ?? [], lights); await swapHidden(scene, 'Tile', 'tiles', st?.roofs ?? [], roofs);
  let dims = null; if (q.kind === 'dark') { await setDims(scene, st?.dims); dims = fx.dims.map(id => { const c = scene.lights.get(id).config; return { _id: id, dim: c.dim, bright: c.bright }; }); await setDims(scene, dims, HALF); }
  await scene.setFlag(ID, 'events', { [q.kind]: { ...q, ...(dims ? { dims } : {}), level, lights, roofs, ...(walls ? { walls } : {}) } });
}
/** Peruu tapahtuman: scene palaa ennalleen. */
export async function endEvent(scene, kind) {
  const st = stateOf(scene, kind), docs = mine(scene, kind); if (!st && !docs.some(([, l]) => l.length)) return false;
  for (const [type, ids] of docs) if (ids.length) await scene.deleteEmbeddedDocuments(type, ids);
  await restoreWalls(scene, st); await setDims(scene, st?.dims); await swapHidden(scene, 'AmbientLight', 'lights', st?.lights ?? [], []); await swapHidden(scene, 'Tile', 'tiles', st?.roofs ?? [], []);
  if (st) await scene.setFlag(ID, 'events', { [kind]: null }); return true;
}
export const activeEvents = scene => EVENTS.filter(k => stateOf(scene, k));
export const endEvents = async scene => { for (const k of EVENTS) await endEvent(scene, k); };

// ---------- Pimeyden siirto ----------
/** Pelinjohtaja raahasi pimeyttä: lasketaan se uudestaan uudessa paikassa, jotta se noudattaa sen seiniä. */
export async function moveDark(scene, d, x, y) {
  const st = stateOf(scene, 'dark'), levels = scene.levels.contents.sort((a, b) => a.sort - b.sort).slice(0, d.floors.length), i = levels.findIndex(l => l.id === st?.level); if (i < 0) return false;
  const P = scene.flags[ID].gridPx ?? scene.grid.size, o = floorOptions({ ...d, numbers: true }, i), { level, lights, roofs, dims, walls, ...old } = st, q = { ...old, x: Math.floor(x / P), y: Math.floor(y / P) }, g = shutDoors(eventGround(buildMap(o), o, 20), scene, P, level), p = eventPlan(g, q);
  const same = p ? q : old, plan = p ?? eventPlan(g, old);   // seinän sisään raahattu pimeys palaa paikalleen
  await applyEvent(scene, plan, same, null, { P, units: (SCALES[d.scale] ?? [5, 'ft'])[1], dist: scene.grid.distance, level, elevation: levels[i].elevation?.bottom ?? 0, name: '' }); return !!p;
}
export function registerDark(move) {
  const from = new Map(), dark = l => l.flags?.[ID]?.event === 'dark' && l.config?.negative;
  Hooks.on('preUpdateAmbientLight', (l, change) => { from.delete(l.id); if (dark(l) && ('x' in change || 'y' in change)) from.set(l.id, [(l._source ?? l).x, (l._source ?? l).y]); });
  Hooks.on('updateAmbientLight', async (l, change, options, user) => {
    const was = from.get(l.id); from.delete(l.id); if (!was || user !== game.user.id) return; const s = l._source ?? l, core = l.parent.lights.find(q => q.flags?.[ID]?.core), c = core === l || !core ? { x: was[0], y: was[1] } : core._source ?? core;
    await move(l.parent, c.x + s.x - was[0], c.y + s.y - was[1]);
  });
}

// ---------- Ikkuna ----------
/** env = { t, design, ground, save(blob, name) → polku } */
export async function eventDialog(scene, { t, design: d, save }) {
  const esc = foundry.utils.escapeHTML, P = scene.flags[ID].gridPx ?? scene.grid.size, levels = scene.levels.contents.sort((a, b) => a.sort - b.sort).slice(0, d.floors.length), maps = new Map();
  const ground = i => { if (!maps.has(i)) { const o = floorOptions({ ...d, numbers: true }, i), m = buildMap(o), S = clamp(Math.floor(900 / Math.max(m.cols, m.rows)), 6, 30); maps.set(i, { g: eventGround(m, o, 20), pic: render(m, o, S), S, m }); } return maps.get(i); };
  const under = i => { let b = -1; levels.forEach((l, j) => { const e = l.elevation?.bottom ?? 0; if (e < (levels[i].elevation?.bottom ?? 0) && (b < 0 || e > levels[b].elevation.bottom)) b = j; }); return b; };   // seuraava kerros alapuolella
  const lowPic = i => { const q = ground(i); if (!q.bare) { const o = { ...floorOptions({ ...d, numbers: false, frame: false }, i), numbers: false, frame: false }, S = clamp(Math.floor(1800 / Math.max(q.m.cols, q.m.rows)), 10, 40); q.bare = { pic: render(buildMap(o), o, S), S }; } return q.bare; };
  const makePlan = () => { const i = q.kind === 'fall' ? under(q.floor) : -1, p = eventPlan(q.kind === 'dark' ? shutDoors(ground(q.floor).g, scene, P, levels[q.floor].id) : ground(q.floor).g, q, q.kind === 'collapse' ? keepOf(q.floor) : undefined, i >= 0 ? ground(i).g : null); if (p && i >= 0 && p.coreR) { p.lowPic = lowPic(i); p.lowFloor = i; } return p; };
  const words = p => [p.buried.length ? t('Event.Buried', { rooms: p.buried.join(', ') }) : '', p.cut.length ? t('Event.Cut', { rooms: p.cut.join(', ') }) : '', p.kind === 'dark' ? t(p.gloom ? 'Event.DarkInfo' : 'Event.ShadowInfo') : '', p.kind === 'fall' && p.coreR ? (p.lowFloor >= 0 ? t('Event.Falls', { floor: levels[p.lowFloor].name }) : t('Event.Pit')) : '', p.kind === 'fall' && p.coreR && [...keepOf(q.floor)].some(k => p.zone[k] === 2) ? t('Event.OnHole') : ''].filter(Boolean).join(' ');
  const anySpot = (kind, floor, seed) => kind === 'breach' ? randomWall(ground(floor).g, seed) : randomSpot(ground(floor).g, seed);
  const seen = canvas.scene?.id === scene.id ? levels.findIndex(l => l.id === canvas.level?.id) : -1, first = activeEvents(scene)[0] ?? 'fire', picked = canvas.scene?.id === scene.id ? canvas.tokens?.controlled[0]?.document : null;
  const fresh = (kind, floor) => { const seed = Math.floor(Math.random() * 1e6), tk = picked && levels[floor]?.id === picked.level ? [Math.floor((picked.x + picked.width * P / 2) / P), Math.floor((picked.y + picked.height * P / 2) / P)] : null; const s = (kind === 'breach' && tk && !findGap(ground(floor).g, tk[0] + 0.5, tk[1] + 0.5) ? null : tk) ?? anySpot(kind, floor, seed) ?? [0, 0]; return { kind, floor, stage: 1, over: false, x: s[0], y: s[1], seed }; };
  const load = kind => { const s = stateOf(scene, kind), i = s ? levels.findIndex(l => l.id === s.level) : -1; const o = kind === 'dark' && scene.lights.find(l => l.flags?.[ID]?.core);   // pelinjohtaja on voinut raahata pimeyttä
    return i >= 0 ? { kind, floor: i, stage: s.stage, over: !!s.over, x: o ? Math.floor(o.x / P) : s.x, y: o ? Math.floor(o.y / P) : s.y, seed: s.seed } : fresh(kind, seen >= 0 ? seen : mainIndex(d)); };
  let q = load(first), plan = null;
  const sel = (name, list, v) => `<select name="${name}">${list.map(([a, b]) => `<option value="${a}" ${String(a) === String(v) ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>`;
  const field = (label, body) => `<div class="sq-player-field"><label>${esc(t(label))}</label>${body}</div>`;
  const content = `<div class="sq-player"><div class="sq-player-opts">${field('Event.Kind', sel('kind', EVENTS.map(k => [k, t(`EventKind.${k}`)]), q.kind))}${levels.length > 1 ? field('Event.Floor', sel('floor', levels.map((l, i) => [i, l.name]), q.floor)) : ''}
    ${field('Event.Stage', '<select name="stage"></select>')}<label class="sq-check sq-event-over"><input type="checkbox" name="over"> <span></span></label>
    <button type="button" class="sq-event-dice"><i class="fa-solid fa-dice" inert></i> ${esc(t('Event.Random'))}</button><p class="hint">${esc(t('Event.ClickHint'))}</p><p class="hint sq-event-info"></p></div><div class="sq-player-view"></div></div>`;
  const keepOf = i => { const s = new Set(), g = ground(i).g; for (const tk of scene.tokens) if (tk.level === levels[i].id) for (let y = Math.floor(tk.y / P); y < (tk.y + tk.height * P) / P; y++) for (let x = Math.floor(tk.x / P); x < (tk.x + tk.width * P) / P; x++) s.add(y * g.C + x); return s; };
  const act = await foundry.applications.api.DialogV2.wait({
    window: { title: `${t('Event.Title')}: ${scene.name}`, resizable: true }, position: { width: 900, height: 640 }, rejectClose: false, content,
    render: (event, dialog) => {
      const el = dialog.element, form = el.querySelector('form') ?? el, $ = s => el.querySelector(s), cv = document.createElement('canvas'); cv.style.cursor = 'crosshair'; $('.sq-player-view').replaceChildren(cv);
      const sync = () => { form.querySelector('[name="stage"]').innerHTML = [1, 2, 3].map(n => `<option value="${n}" ${n === q.stage ? 'selected' : ''}>${esc(t(`EventStage.${q.kind}${n}`))}</option>`).join('');
        const f = form.querySelector('[name="floor"]'); if (f) f.value = q.floor; const o = $('.sq-event-over'); o.hidden = !FADES.includes(q.kind); o.style.display = o.hidden ? 'none' : ''; o.querySelector('input').checked = q.over; if (!o.hidden) o.querySelector('span').textContent = t(`Event.Over_${q.kind}`);
        const end = el.querySelector('button[data-action="end"]'); if (end) end.disabled = !stateOf(scene, q.kind); };
      const draw = () => { const { g, pic, S } = ground(q.floor); plan = makePlan(); cv.width = pic.width; cv.height = pic.height; const x = cv.getContext('2d'); x.drawImage(pic, 0, 0);
        const ok = el.querySelector('button[data-action="ok"]'); if (ok) ok.disabled = !plan; const info = $('.sq-event-info'); if (!plan) { info.textContent = t(q.kind === 'breach' ? 'Event.NoWall' : 'Event.NoFloor'); return; }
        x.drawImage(drawEvent(plan, S, d.colors !== 'off' && d.colors !== false), plan.box[0] * S, plan.box[1] * S);
        info.textContent = words(plan); };
      form.addEventListener('input', ev => { const n = ev.target.name, v = ev.target.value; if (n === 'kind') q = load(v); else if (n === 'floor') q = { ...fresh(q.kind, Number(v)), stage: q.stage, over: q.over }; else if (n === 'stage') q.stage = Number(v); else if (n === 'over') q.over = ev.target.checked; else return; sync(); draw(); });
      cv.addEventListener('click', ev => { const r = cv.getBoundingClientRect(), { g } = ground(q.floor), x = (ev.clientX - r.left) / r.width * g.C, y = (ev.clientY - r.top) / r.height * g.R, s = q.kind === 'breach' ? [x - 0.5, y - 0.5] : nearestOpen(g, x, y); if (!s) return; [q.x, q.y] = s; draw(); });
      $('.sq-event-dice').addEventListener('click', () => { q.seed = Math.floor(Math.random() * 1e6); const s = anySpot(q.kind, q.floor, q.seed); if (s) [q.x, q.y] = s; draw(); });
      sync(); draw();
    },
    buttons: [{ action: 'ok', label: t('Event.Apply'), icon: 'fa-solid fa-bolt', default: true, callback: () => 'ok' }, { action: 'end', label: t('Event.End'), icon: 'fa-solid fa-rotate-left', callback: () => 'end' }, { action: 'cancel', label: t('Cancel'), icon: 'fa-solid fa-xmark', callback: () => null }],
  });
  try {
    if (act === 'end') { await endEvent(scene, q.kind); ui.notifications.info(t('Event.Ended')); return; }
    if (act !== 'ok' || !plan) return;
    const [x0, y0, x1, y1] = plan.box, Q = Math.max(12, Math.min(P, 60, Math.floor(Math.sqrt(7e6 / ((x1 - x0) * (y1 - y0))))));
    plan = makePlan();   // tokenit ovat voineet liikkua ikkunan ollessa auki
    const paint = d.colors !== 'off' && d.colors !== false, put = async p => { const cv = drawEvent(p, Q, paint); return save(await new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error(t('PngFailed'))), 'image/webp', 0.92))); };
    const src = q.kind === 'dark' ? null : await put(plan), lo = plan.lowFloor >= 0 ? levels[plan.lowFloor] : null, below = lo ? { level: lo.id, elevation: lo.elevation?.bottom ?? 0, src: await put(debrisPlan(plan, ground(plan.lowFloor).g)) } : null, L = levels[q.floor], { floor, ...rest } = q;
    await applyEvent(scene, plan, rest, src, { P, units: (SCALES[d.scale] ?? [5, 'ft'])[1], dist: scene.grid.distance, level: L.id, elevation: L.elevation?.bottom ?? 0, name: t(`EventKind.${q.kind}`), below });
    const warn = q.kind === 'dark' ? '' : words(plan);
    ui.notifications.info([t('Event.Done', { kind: t(`EventKind.${q.kind}`) }), warn].filter(Boolean).join(' '));
  } catch (err) { console.error(err); ui.notifications.error(`Stonequill: ${err.message}`); }
}
