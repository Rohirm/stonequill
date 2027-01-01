// Tapahtumat: tulipalo, tulva tai sortuma valmiin scenen päälle kesken pelin.
// Tapahtuma on oma läpinäkyvä kuvansa (tiili) kerroksen päällä, omine alueineen, valoineen ja seinineen. Kartan kuvaan, tokeneihin,
// oviin ja muistiinpanoihin ei kosketa, joten tapahtuman voi pahentaa, laannuttaa tai perua milloin vain.
import { eventGround, makeRng, makeNoise, buildMap, render, floorOptions, lightConfig, SCALES, mainIndex } from './generator.mjs';
const ID = 'stonequill', INK = '#1a1816', TAU = Math.PI * 2, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const EVENTS = ['fire', 'flood', 'collapse'];
const D4 = [[1, 0], [-1, 0], [0, 1], [0, -1]], D8 = [...D4, [1, 1], [1, -1], [-1, 1], [-1, -1]];
const RADIUS = { fire: [2.6, 5.5, 10], collapse: [2.2, 3.8, 6] }, BURNT = [0, 0.42, 0.58], CORE = [1.1, 2.1, 3.6], FLOOD = [0.18, 0.5, 1];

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

/** Mihin tapahtuma ulottuu. q = { kind, stage 1–3, over, x, y, seed }; keep = ruudut, joiden päälle ei saa sortua mitään (tokenit). */
export function eventPlan(g, q, keep = new Set()) {
  const { C, R, open } = g, kind = q.kind, st = clamp(q.stage || 1, 1, 3) - 1, start = kind === 'flood' ? nearestOpen(g, q.x + 0.5, q.y + 0.5, 30, g.afloat) : nearestOpen(g, q.x + 0.5, q.y + 0.5); if (!start) return null;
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
  const zone = new Uint8Array(C * R), burnt = kind === 'fire' ? (q.over ? rad + 99 : rad * BURNT[st]) : 0, coreR = kind === 'collapse' ? CORE[st] : 0;   // 1 = alue, 2 = palanut tai umpeen sortunut
  for (let k = 0; k < C * R; k++) { if (!open[k] || dist[k] === Infinity) continue; const v = k === s0 ? 0 : at(k % C + 0.5, ((k / C) | 0) + 0.5); if (v > rad) continue;
    zone[k] = kind === 'collapse' ? (v <= coreR && !g.stairs[k] && !keep.has(k) ? 2 : 1) : kind === 'fire' && (v < burnt || q.over) ? 2 : 1; }
  const p = { ...g, kind, stage: st + 1, over: !!q.over && kind !== 'collapse', seed: q.seed, rad, burnt, coreR, dist, at, zone, noise, walls: [], lights: [], cut: [], buried: [] };
  let x0 = C, y0 = R, x1 = 0, y1 = 0; zone.forEach((z, k) => { if (!z) return; const x = k % C, y = (k / C) | 0; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); });
  p.box = [Math.max(0, x0 - 1), Math.max(0, y0 - 1), Math.min(C, x1 + 1), Math.min(R, y1 + 1)];
  if (kind === 'fire' && !p.over) {
    const list = []; zone.forEach((z, k) => { if (z === 1) list.push(k); }); const gap = 2 + st;
    for (let n = list.length - 1; n > 0; n--) { const r = rng.ri(0, n); [list[n], list[r]] = [list[r], list[n]]; }
    for (const k of [s0, ...list]) { if (zone[k] !== 1 || p.lights.length >= 12) continue; const x = k % C + 0.5, y = ((k / C) | 0) + 0.5; if (p.lights.every(l => Math.hypot(l.x - x, l.y - y) >= gap)) p.lights.push({ x, y }); }
  }
  if (kind === 'collapse') {
    p.walls = rubbleWalls(p);
    const before = components(g, () => true), after = components(g, k => zone[k] !== 2), L = g.labels.filter(l => l.text && g.open[l.k]);
    const most = (comp, list) => { const n = {}; for (const l of list) { const c = comp[l.k]; if (c >= 0) n[c] = (n[c] ?? 0) + 1; } return Number(Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1); };
    const main = most(before, L), mine = L.filter(l => before[l.k] === main), now = most(after, mine);
    for (const l of mine) if (zone[l.k] === 2) p.buried.push(l.text); else if (after[l.k] !== now) p.cut.push(l.text);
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
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const u = bx + (px + 0.5) / Q, v = by + (py + 0.5) / Q; if (!on(u, v)) continue; const w = p.at(u, v); if (!(w <= p.rad)) continue;
    const e = p.rad - w, n = nz.fbm(u * 1.7 + 50, v * 1.7 + 9, 2), o = (py * W + px) * 4; let r, g, b, a;
    if (p.kind === 'fire') {
      const hot = p.over ? 0 : smooth(p.burnt - 0.5, p.burnt + 0.3, w);
      const cA = (0.5 + n * 0.45) * smooth(0, p.over ? 1.4 : 0.5, e), heat = clamp(n * 1.25 + (hot ? 0.1 : 0), 0, 1), fl = [236 + 19 * heat, 92 + 130 * heat, 24 + 50 * heat];
      r = 34 + (fl[0] - 34) * hot; g = 27 + (fl[1] - 27) * hot; b = 23 + (fl[2] - 23) * hot; a = cA * (1 - hot) + (0.5 + 0.25 * heat) * smooth(0, 0.45, e) * hot;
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
  } else if (p.kind === 'collapse') {
    const st = []; for (const [x, y, z] of cells) { const n = z === 2 ? 9 : 2; for (let a = 0; a < n; a++) { const u = z === 2 ? x + ((a % 3) + rng.rf(0.1, 0.9)) / 3 : x + rng.f(), v = z === 2 ? y + (Math.floor(a / 3) + rng.rf(0.1, 0.9)) / 3 : y + rng.f(); if (on(u, v) && (z === 2 || rng.chance(0.75))) st.push([u, v, z === 2 ? rng.rf(0.19, 0.36) : rng.rf(0.06, 0.17)]); } }
    st.sort((a, b) => a[2] - b[2]); for (const [u, v, r] of st) boulder(ctx, rng, u, v, r);
  }
  ctx.restore();
  if (!colour) { const im = ctx.getImageData(0, 0, W, H), q = im.data; for (let o = 0; o < q.length; o += 4) q[o] = q[o + 1] = q[o + 2] = q[o] * 0.3 + q[o + 1] * 0.59 + q[o + 2] * 0.11; ctx.putImageData(im, 0, 0); }
  return cv;
}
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
/** Alueet, seinät ja valot dokumenttien tietoina. */
export function eventDocs(p, { P, units, level, elevation = 0, name }) {
  const flags = { [ID]: { event: p.kind } }, levels = [level], docs = { Region: [], Wall: [], AmbientLight: [] };
  const want = p.over ? null : p.kind === 'fire' ? 1 : p.kind === 'collapse' ? 1 : 1, shapes = [];
  if (want) for (let y = 0; y < p.R; y++) for (let x = 0, s = -1; x <= p.C; x++) { const k = y * p.C + x, on = x < p.C && p.zone[k] === want && !p.wet[k]; if (on && s < 0) s = x; else if (!on && s >= 0) { shapes.push({ type: 'rectangle', x: s * P, y: y * P, width: (x - s) * P, height: P, rotation: 0, hole: false }); s = -1; } }
  if (shapes.length) docs.Region.push({ name, color: { fire: '#e2601c', flood: '#3a7bd5', collapse: '#8a6a3a' }[p.kind], shapes, levels, flags, behaviors: [{ name, type: 'modifyMovementCost', system: { difficulties: { walk: p.kind === 'flood' && p.stage === 3 ? 3 : 2 } } }] });
  docs.Wall = p.walls.map(c => ({ c: c.map(v => Math.round(v * P)), move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0, dir: 0, levels, flags }));
  docs.AmbientLight = p.lights.map(l => ({ x: Math.round(l.x * P), y: Math.round(l.y * P), elevation, levels, walls: true, hidden: false, config: lightConfig(p.stage > 1 ? 'bonfire' : 'hearth', units), flags }));
  return docs;
}
/** Mitkä kartan valot sammuvat ja mitkä katot sortuvat (dokumenttien tunnukset). */
export function eventEffects(p, scene, P, level) {
  const on = doc => { const l = [...(doc.levels ?? [])]; return !l.length || l.includes(level); }, cell = (x, y) => { const i = Math.floor(x / P), j = Math.floor(y / P); return i < 0 || j < 0 || i >= p.C || j >= p.R ? 0 : p.zone[j * p.C + i]; };
  const lights = scene.lights.filter(l => l.flags?.[ID]?.gen && on(l) && (p.kind === 'flood' ? p.stage > 1 && cell(l.x, l.y) : cell(l.x, l.y) === 2)).map(l => l.id);
  const roofs = p.kind === 'flood' ? [] : scene.tiles.filter(q => { if (!q.flags?.[ID]?.roof || !on(q)) return false; let all = 0, hit = 0;
    for (let y = q.y - q.height / 2 + P / 2; y < q.y + q.height / 2; y += P) for (let x = q.x - q.width / 2 + P / 2; x < q.x + q.width / 2; x += P) { const i = Math.floor(x / P), j = Math.floor(y / P); if (i < 0 || j < 0 || i >= p.C || j >= p.R || !p.open[j * p.C + i]) continue; all++; if (p.zone[j * p.C + i] === 2) hit++; }
    return all && hit / all >= (p.kind === 'fire' ? 0.4 : 0.2); }).map(q => q.id);
  return { lights, roofs };
}
const stateOf = (scene, kind) => scene.flags?.[ID]?.events?.[kind] ?? null;
const mine = (scene, kind) => [['Region', 'regions'], ['Wall', 'walls'], ['AmbientLight', 'lights'], ['Tile', 'tiles']].map(([type, key]) => [type, scene[key].filter(x => x.flags?.[ID]?.event === kind).map(x => x.id)]);
// Sammutetut valot ja poistetut katot: muuttuneet piiloon, vapautuneet takaisin
async function swapHidden(scene, type, key, was, now) {
  const have = new Set(scene[key].map(x => x.id)), upd = [...was.filter(i => !now.includes(i)).map(_id => ({ _id, hidden: false })), ...now.filter(i => !was.includes(i)).map(_id => ({ _id, hidden: true }))].filter(u => have.has(u._id));
  if (upd.length) await scene.updateEmbeddedDocuments(type, upd);
}
/** Käynnistää tapahtuman tai vie sen uuteen vaiheeseen. file = kuvan polku. */
export async function applyEvent(scene, p, q, src, { P, units, level, elevation, name }) {
  const old = mine(scene, q.kind), st = stateOf(scene, q.kind), docs = eventDocs(p, { P, units, level, elevation, name }), fx = eventEffects(p, scene, P, level), [x0, y0, x1, y1] = p.box;
  // Jo valmiiksi sammutettu valo ei syty, kun tapahtuma päättyy
  const own = (key, list, was) => list.filter(id => was.includes(id) || !scene[key].get(id).hidden), lights = own('lights', fx.lights, st?.lights ?? []), roofs = own('tiles', fx.roofs, st?.roofs ?? []);
  docs.Tile = [{ texture: { src, anchorX: 0.5, anchorY: 0.5, fit: 'fill' }, x: Math.round((x0 + x1) / 2 * P), y: Math.round((y0 + y1) / 2 * P), width: (x1 - x0) * P, height: (y1 - y0) * P, elevation, levels: [level], sort: EVENTS.indexOf(q.kind) + 1, locked: true, flags: { [ID]: { event: q.kind } } }];
  for (const [type, list] of Object.entries(docs)) if (list.length) await scene.createEmbeddedDocuments(type, list);
  for (const [type, ids] of old) if (ids.length) await scene.deleteEmbeddedDocuments(type, ids);
  await swapHidden(scene, 'AmbientLight', 'lights', st?.lights ?? [], lights); await swapHidden(scene, 'Tile', 'tiles', st?.roofs ?? [], roofs);
  await scene.setFlag(ID, 'events', { [q.kind]: { ...q, level, lights, roofs } });
}
/** Peruu tapahtuman: scene palaa ennalleen. */
export async function endEvent(scene, kind) {
  const st = stateOf(scene, kind), docs = mine(scene, kind); if (!st && !docs.some(([, l]) => l.length)) return false;
  for (const [type, ids] of docs) if (ids.length) await scene.deleteEmbeddedDocuments(type, ids);
  await swapHidden(scene, 'AmbientLight', 'lights', st?.lights ?? [], []); await swapHidden(scene, 'Tile', 'tiles', st?.roofs ?? [], []);
  if (st) await scene.setFlag(ID, 'events', { [kind]: null }); return true;
}
export const activeEvents = scene => EVENTS.filter(k => stateOf(scene, k));
export const endEvents = async scene => { for (const k of EVENTS) await endEvent(scene, k); };

// ---------- Ikkuna ----------
/** env = { t, design, ground, save(blob, name) → polku } */
export async function eventDialog(scene, { t, design: d, save }) {
  const esc = foundry.utils.escapeHTML, P = scene.flags[ID].gridPx ?? scene.grid.size, levels = scene.levels.contents.sort((a, b) => a.sort - b.sort).slice(0, d.floors.length), maps = new Map();
  const ground = i => { if (!maps.has(i)) { const o = floorOptions({ ...d, numbers: true }, i), m = buildMap(o), S = clamp(Math.floor(900 / Math.max(m.cols, m.rows)), 6, 30); maps.set(i, { g: eventGround(m, o, 20), pic: render(m, o, S), S, m }); } return maps.get(i); };
  const seen = canvas.scene?.id === scene.id ? levels.findIndex(l => l.id === canvas.level?.id) : -1, first = activeEvents(scene)[0] ?? 'fire', picked = canvas.scene?.id === scene.id ? canvas.tokens?.controlled[0]?.document : null;
  const fresh = (kind, floor) => { const seed = Math.floor(Math.random() * 1e6), tk = picked && levels[floor]?.id === picked.level ? [Math.floor((picked.x + picked.width * P / 2) / P), Math.floor((picked.y + picked.height * P / 2) / P)] : null; const s = tk ?? randomSpot(ground(floor).g, seed) ?? [0, 0]; return { kind, floor, stage: 1, over: false, x: s[0], y: s[1], seed }; };
  const load = kind => { const s = stateOf(scene, kind), i = s ? levels.findIndex(l => l.id === s.level) : -1; return i >= 0 ? { kind, floor: i, stage: s.stage, over: !!s.over, x: s.x, y: s.y, seed: s.seed } : fresh(kind, seen >= 0 ? seen : mainIndex(d)); };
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
        const f = form.querySelector('[name="floor"]'); if (f) f.value = q.floor; const o = $('.sq-event-over'); o.hidden = q.kind === 'collapse'; o.style.display = o.hidden ? 'none' : ''; o.querySelector('input').checked = q.over; if (!o.hidden) o.querySelector('span').textContent = t(`Event.Over_${q.kind}`);
        const end = el.querySelector('button[data-action="end"]'); if (end) end.disabled = !stateOf(scene, q.kind); };
      const draw = () => { const { g, pic, S } = ground(q.floor); plan = eventPlan(g, q, q.kind === 'collapse' ? keepOf(q.floor) : undefined); cv.width = pic.width; cv.height = pic.height; const x = cv.getContext('2d'); x.drawImage(pic, 0, 0);
        const ok = el.querySelector('button[data-action="ok"]'); if (ok) ok.disabled = !plan; const info = $('.sq-event-info'); if (!plan) { info.textContent = t('Event.NoFloor'); return; }
        x.drawImage(drawEvent(plan, S, d.colors !== 'off' && d.colors !== false), plan.box[0] * S, plan.box[1] * S);
        info.textContent = [plan.buried.length ? t('Event.Buried', { rooms: plan.buried.join(', ') }) : '', plan.cut.length ? t('Event.Cut', { rooms: plan.cut.join(', ') }) : ''].filter(Boolean).join(' '); };
      form.addEventListener('input', ev => { const n = ev.target.name, v = ev.target.value; if (n === 'kind') q = load(v); else if (n === 'floor') q = { ...fresh(q.kind, Number(v)), stage: q.stage, over: q.over }; else if (n === 'stage') q.stage = Number(v); else if (n === 'over') q.over = ev.target.checked; else return; sync(); draw(); });
      cv.addEventListener('click', ev => { const r = cv.getBoundingClientRect(), { g } = ground(q.floor), s = nearestOpen(g, (ev.clientX - r.left) / r.width * g.C, (ev.clientY - r.top) / r.height * g.R); if (!s) return; [q.x, q.y] = s; draw(); });
      $('.sq-event-dice').addEventListener('click', () => { q.seed = Math.floor(Math.random() * 1e6); const s = randomSpot(ground(q.floor).g, q.seed); if (s) [q.x, q.y] = s; draw(); });
      sync(); draw();
    },
    buttons: [{ action: 'ok', label: t('Event.Apply'), icon: 'fa-solid fa-bolt', default: true, callback: () => 'ok' }, { action: 'end', label: t('Event.End'), icon: 'fa-solid fa-rotate-left', callback: () => 'end' }, { action: 'cancel', label: t('Cancel'), icon: 'fa-solid fa-xmark', callback: () => null }],
  });
  try {
    if (act === 'end') { await endEvent(scene, q.kind); ui.notifications.info(t('Event.Ended')); return; }
    if (act !== 'ok' || !plan) return;
    const [x0, y0, x1, y1] = plan.box, Q = Math.max(12, Math.min(P, 60, Math.floor(Math.sqrt(7e6 / ((x1 - x0) * (y1 - y0))))));
    plan = eventPlan(ground(q.floor).g, q, q.kind === 'collapse' ? keepOf(q.floor) : undefined);   // tokenit ovat voineet liikkua ikkunan ollessa auki
    const cv = drawEvent(plan, Q, d.colors !== 'off' && d.colors !== false), blob = await new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error(t('PngFailed'))), 'image/webp', 0.92));
    const src = await save(blob), L = levels[q.floor], { floor, ...rest } = q;
    await applyEvent(scene, plan, rest, src, { P, units: (SCALES[d.scale] ?? [5, 'ft'])[1], level: L.id, elevation: L.elevation?.bottom ?? 0, name: t(`EventKind.${q.kind}`) });
    const warn = [plan.buried.length ? t('Event.Buried', { rooms: plan.buried.join(', ') }) : '', plan.cut.length ? t('Event.Cut', { rooms: plan.cut.join(', ') }) : ''].filter(Boolean).join(' ');
    ui.notifications.info([t('Event.Done', { kind: t(`EventKind.${q.kind}`) }), warn].filter(Boolean).join(' '));
  } catch (err) { console.error(err); ui.notifications.error(`Stonequill: ${err.message}`); }
}
