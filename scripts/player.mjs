// Pelaajien kartta: salahuoneiden ja tuntemattomien paikkojen piilotus sekä vanhan pergamentin ulkoasu.
// Ei käytä Foundrya. Piilotus muuttaa vain sille annettua karttaa, joten kutsujan pitää rakentaa oma kappale (buildMap).
const rngOf = s => { let a = s >>> 0; const f = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return { f, rf: (a, b) => a + (b - a) * f() }; };
const ROCK = 0, WALL = 4, MASONRY = 4, WALK = v => v === 1 || v === 2 || v === 3;
const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1];

// Yhtenäiset alueet, kun annetut ruutujen välit ovat kiinni
function areasOf(m, shut) {
  const C = m.cols, R = m.rows;
  const comp = new Int32Array(C * R).fill(-1), size = [];
  for (let s = 0; s < C * R; s++) { if (comp[s] >= 0 || !WALK(m.grid[s])) continue; const id = size.length, q = [s]; comp[s] = id;
    for (let h = 0; h < q.length; h++) { const k = q[h], x = k % C, y = (k / C) | 0; for (let d = 0; d < 4; d++) { const a = x + DX[d], b = y + DY[d], n = b * C + a; if (a < 0 || b < 0 || a >= C || b >= R || comp[n] >= 0 || !WALK(m.grid[n]) || shut.has(`${k}|${n}`) || (m.blocked?.has(`${k}|${n}`) && !m.doors.some(o => o.type !== 'secret' && o.ry * C + o.rx === Math.min(k, n) && (o.ry + o.dy) * C + o.rx + o.dx === Math.max(k, n)) && !m.doors.some(o => o.type !== 'secret' && o.ry * C + o.rx === Math.max(k, n) && (o.ry + o.dy) * C + o.rx + o.dx === Math.min(k, n)))) continue; comp[n] = id; q.push(n); } }
    size.push(q.length); }
  return { comp, size };
}

// Kallioon tehtyjen salaovien (ja umpeen muurattujen aukkojen) piirto: seinän paksuinen muuripala täsmälleen huoneen seinän tasalla.
// wall = puoli, jonne pala piirretään (1 = (rx, ry), 2 = toinen puoli): käytävään, ei koskaan huoneeseen, jos toinen puoli on käytävää.
export function secretWalls(m) {
  const room = (x, y) => { const r = m.room[y * m.cols + x]; return r >= 0 && !m.rooms[r]?.corridor; };
  return [...m.doors.filter(d => d.type === 'secret'), ...(m.plugs ?? [])].filter(d => !d.partition)
    .map(d => ({ d, wall: room(d.rx + d.dx, d.ry + d.dy) && !room(d.rx, d.ry) ? 1 : 2 }));
}

// Ruudut, joihin pääsee vain salaovesta: kaikki salaovet kiinni → erilliset alueet. Näkyviin jäävät suurin alue ja
// se, jossa on huone 1 (sisäänkäynti). Palauttaa Uint8Arrayn tai null, jos salahuoneita ei ole.
export function secretCells(m) {
  if (m.area || m.orientOf) return null;
  const C = m.cols, R = m.rows, secret = m.doors.filter(d => d.type === 'secret'); if (!secret.length) return null;
  const shut = new Set(); for (const d of secret) { const a = d.ry * C + d.rx, b = (d.ry + d.dy) * C + d.rx + d.dx; shut.add(`${a}|${b}`); shut.add(`${b}|${a}`); }
  const { comp, size } = areasOf(m, shut);
  const keep = new Set([size.indexOf(Math.max(...size))]), first = m.labels[0]?.anchor; if (first) keep.add(comp[first[1] * C + first[0]]);
  // Salaovien yhdistämät alueet ryhmiksi; ryhmä, josta mikään ei ole tunnettu, on erillinen rakennus: sen isoin osa näkyy
  const pairs = secret.map(d => [comp[d.ry * C + d.rx], comp[(d.ry + d.dy) * C + d.rx + d.dx]]).filter(([a, b]) => a >= 0 && b >= 0 && a !== b), group = size.map((_, i) => i), root = i => { while (group[i] !== i) i = group[i]; return i; };
  for (const [a, b] of pairs) group[root(a)] = root(b);
  const known = new Set([...keep].map(root)), gone = new Set(), all = [...new Set(pairs.flat())];
  for (const c of all) if (!known.has(root(c))) { known.add(root(c)); keep.add(all.filter(o => root(o) === root(c)).sort((a, b) => size[b] - size[a])[0]); }
  for (const c of all) if (!keep.has(c)) gone.add(c);
  if (!gone.size) return null;
  const out = new Uint8Array(C * R); comp.forEach((c, k) => { if (gone.has(c)) out[k] = 1; }); return out;
}

// Poistaa salahuoneet kartasta: niiden kohdalla on umpikalliota tai umpimuuria
export function hideSecrets(m) {
  const H = secretCells(m); if (!H) return 0;
  const C = m.cols, R = m.rows, at = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i >= 0 && j >= 0 && i < C && j < R && H[j * C + i] === 1; };
  const solid = m.classify && !m.cliff ? WALL : ROCK, rooms = new Set();
  // Myös salahuoneen omat seinät pois: ruudut, joiden vieressä on salahuone mutta ei mitään näkyvää
  const ring = new Uint8Array(C * R); for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) { let sec = false, seen = false; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b; if (x < 0 || y < 0 || x >= C || y >= R) continue; const k = y * C + x; if (H[k]) sec = true; else if (WALK(m.grid[k])) seen = true; } if (sec && !seen) ring[j * C + i] = 1; }
  for (let k = 0; k < C * R; k++) if (H[k]) { if (m.room[k] >= 0) rooms.add(m.room[k]); m.grid[k] = solid; m.room[k] = -1; if (m.wet) m.wet[k] = 0; if (m.sewWater) m.sewWater[k] = 0; }
  for (const r of m.rooms) if (rooms.has(r.id)) { r.shape = 'rect'; r.cells = []; r.w = r.h = 0; }
  const mid = q => at(q.x + (q.w ?? 0) / 2, q.y + (q.h ?? 0) / 2), drop = (key, f) => { if (Array.isArray(m[key])) m[key] = m[key].filter(q => !f(q)); };
  drop('labels', l => at(...l.anchor)); drop('roomKinds', k => rooms.has(k.r.id)); drop('doors', d => at(d.rx, d.ry) || at(d.rx + d.dx, d.ry + d.dy));
  for (const k of ['stairs', 'furniture']) drop(k, mid);
  for (const k of ['difficult', 'cover']) drop(k, q => q.cells.some(c => at(c[0], c[1])));
  for (const k of ['rubble', 'chambers', 'features', 'growth', 'scorch', 'cracks']) drop(k, q => Number.isFinite(q?.x) && at(q.x, q.y));
  drop('pillars', p => at(p[0], p[1])); drop('rails', q => q.pts?.every(p => at(p[0], p[1]))); drop('props', p => Number.isFinite(p.x) && Number.isFinite(p.y0) && at(p.x, (p.y0 + p.y1) / 2));
  drop('ore', q => Array.isArray(q) && [[0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]].some(([a, b]) => at(q[0] + a, q[1] + b)) && ![[0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]].some(([a, b]) => { const k = Math.floor(q[1] + b) * C + Math.floor(q[0] + a); return WALK(m.grid[k]); }));
  if (m.lights) { const left = m.lights.map((l, k) => [l, k]).filter(([l]) => !at(l.x, l.y)), out = new Set(m.outLit ?? []); m.lights = left.map(([l]) => l); if (m.outLit) m.outLit = left.flatMap(([, k], i) => out.has(k) ? [i] : []); }
  for (const k of ['glow', 'fires']) drop(k, q => at(q.x, q.y));
  if (m.classify) { const base = m.classify; m.classify = (u, v) => { const k = Math.floor(v) * C + Math.floor(u); return u >= 0 && v >= 0 && u < C && v < R && (H[k] || ring[k]) ? (m.cliff ? 0 : MASONRY) : base(u, v); };
    if (m.cliff) {   // hautakumpu: muuria vain näkyvien huoneiden ympärille, myös salahuoneen umpeen muurattuun suuhun
      const near = new Uint8Array(C * R), T = 0.45; for (let k = 0; k < C * R; k++) if (H[k]) for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const x = k % C + a, y = ((k / C) | 0) + b; if (x >= 0 && y >= 0 && x < C && y < R) near[y * C + x] = 1; }
      const open = k => WALK(m.grid[k]) || [1, -1, C, -C].some(s => k + s >= 0 && k + s < C * R && WALK(m.grid[k + s]));   // pelkkä salahuoneen reunaviiva ei ole lattiaa
      const floor = (u, v) => { const k = Math.floor(v) * C + Math.floor(u); return u >= 0 && v >= 0 && u < C && v < R && !H[k] && open(k) && base(u, v) === 1; }, dirs = Array.from({ length: 20 }, (_, i) => [Math.cos(i * Math.PI / 10), Math.sin(i * Math.PI / 10)]);
      m.classify = (u, v) => { const k = Math.floor(v) * C + Math.floor(u); if (!(u >= 0 && v >= 0 && u < C && v < R) || !near[k]) return base(u, v); if (floor(u, v)) return 1; const c = base(u, v); if (c !== 1 && c !== MASONRY && !H[k]) return c; return [T, T * 0.6, T * 0.25].some(q => dirs.some(([a, b]) => floor(u + a * q, v + b * q))) ? MASONRY : 0; };
    }
    drop('openings', o => at(o.x - o.nx * (o.hd + 0.4), o.y - o.ny * (o.hd + 0.4)) || at(o.x + o.nx * (o.hd + 0.4), o.y + o.ny * (o.hd + 0.4))); }
  return rooms.size;
}

// Aluekartta: vain tunnetut paikat. Tuntemattomaan paikkaan vievä polku tai kärrytie ja ylitykset, joille ei jää tietä, lähtevät myös.
export const KNOWN_KINDS = ['city', 'town', 'harbor', 'castle', 'village', 'inn', 'tower', 'temple'];
export function hidePlaces(T, known) {
  const gone = T.places.filter(p => !known.has(p.key)), names = new Set(gone.map(p => p.name)), near = (p, q) => Math.hypot(p.x - q[0], p.y - q[1]) < 16;
  T.places = T.places.filter(p => known.has(p.key));
  T.texts = T.texts.filter(q => q.style !== 'place' || !names.has(q.text));
  T.roads = T.roads.filter(q => !['path', 'track'].includes(q.kind) || ![q.pts[0], q.pts[q.pts.length - 1]].some(e => gone.some(p => near(p, e)) && !T.places.some(p => near(p, e))));
  const toSeg = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p.x - a[0] - t * dx, p.y - a[1] - t * dy); };
  if (T.lanes) T.lanes = T.lanes.filter(q => !gone.includes(q.a) && !gone.includes(q.b));
  T.crossings = T.crossings.filter(c => T.roads.some(q => q.pts.some((p, i) => i && toSeg(c, q.pts[i - 1], p) < 8)));
  return gone.length;
}

// Pehmeä kohina 0–1 pienestä satunnaisruudukosta
const noiseOf = seed => { const r = rngOf(seed), N = 64, g = Float32Array.from({ length: N * N }, () => r.f()), s = t => t * t * (3 - 2 * t), v = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = s(x - i), w = s(y - j), q = (a, b) => g[((b % N + N) % N) * N + ((a % N + N) % N)]; return (q(i, j) * (1 - u) + q(i + 1, j) * u) * (1 - w) + (q(i, j + 1) * (1 - u) + q(i + 1, j + 1) * u) * w; }; return (x, y) => v(x, y) * 0.55 + v(x * 2.1 + 9, y * 2.1 + 5) * 0.28 + v(x * 4.3 + 3, y * 4.3 + 17) * 0.17; };

// Seuraava palanut nurkka: mikä tahansa muu kuin edellinen, jotta vaihdos näkyy
export const nextCorner = (last, rnd = Math.random) => last == null ? Math.floor(rnd() * 4) : (last + 1 + Math.floor(rnd() * 3)) % 4;

// Piirtää valmiin karttakuvan vanhalle pergamentille: reunukset, rosoiset reunat, tahrat ja taitokset.
// colour = säilytä haalistuneet värit (aluekartta); torn = osa kartasta on palanut pois;
// corner = palanut nurkka 0–3 (vasen ylä, oikea ylä, vasen ala, oikea ala), ilman sitä siemenestä.
export function parchment(src, { seed = 1, colour = false, torn = false, corner = null, plain = false } = {}) {
  const pad = Math.round(Math.max(src.width, src.height) * 0.035), W = src.width + pad * 2, H = src.height + pad * 2, L = Math.max(W, H), U = L / 100;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(src, pad, pad);
  const n = noiseOf(seed ^ 0x9a7c), r = rngOf(seed ^ 0x51e7), im = x.getImageData(0, 0, W, H), d = im.data;
  // Hitaasti vaihtuvat arvot lasketaan harvaan ruudukkoon ja tasoitetaan
  const q = Math.max(4, Math.round(U * 0.35)), GW = Math.ceil(W / q) + 2, GH = Math.ceil(H / q) + 2, tone = new Float32Array(GW * GH), fade = new Float32Array(GW * GH), edge = new Float32Array(GW * GH), burn = new Float32Array(GW * GH).fill(99);
  const spots = Array.from({ length: 4 }, () => ({ x: r.f() * 100 * W / L, y: r.f() * 100 * H / L, r: r.rf(4, 11), ring: r.f() < 0.5 }));
  const own = (r.f() < 0.5 ? 0 : 1) + (r.f() < 0.5 ? 0 : 2), side = corner ?? own, cx = side & 1 ? W / U : 0, cy = side & 2 ? H / U : 0, far = Math.hypot(W, H) / U * 0.47;
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) { const u = i * q / U, v = j * q / U, k = j * GW + i; let t = (n(u / 16, v / 16) - 0.5) * 0.34;
    for (const s of spots) { const e = Math.hypot(u - s.x, v - s.y) / s.r + (n(u / 5 + 30, v / 5) - 0.5) * 0.3; t -= s.ring ? Math.exp(-(((e - 1) / 0.07) ** 2)) * 0.13 + (e < 1 ? 0.035 : 0) : Math.max(0, 1 - e) * 0.16; }
    const b = Math.min(u, v, W / U - u, H / U - v); edge[k] = b - 0.35 - n(u / 2.2, v / 2.2) * 1.5; t -= Math.max(0, 1 - b / 7) ** 2 * 0.28; tone[k] = t; fade[k] = 0.72 + Math.min(1, Math.max(0, n(u / 11 + 50, v / 11 + 8) * 1.5 - 0.2)) * 0.28;
    if (torn) burn[k] = Math.hypot(u - cx, v - cy) - far * (0.72 + n(u / 9 + 80, v / 9) * 0.5); }
  const at = (f, px, py) => { const a = px / q, b = py / q, i = a | 0, j = b | 0, u = a - i, w = b - j, k = j * GW + i; return (f[k] * (1 - u) + f[k + 1] * u) * (1 - w) + (f[k + GW] * (1 - u) + f[k + GW + 1] * u) * w; };
  const folds = [[W / 3, 0], [W * 2 / 3, 0], [0, H / 2]];
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const o = (py * W + px) * 4, e = at(edge, px, py), bn = torn ? at(burn, px, py) : 99, cut = Math.min(e, bn); if (cut < 0) { d[o + 3] = 0; continue; }
    let h = Math.imul(px + 7, 374761393) ^ Math.imul(py + 3, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); h = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    let g = 1 + at(tone, px, py) + (h - 0.5) * 0.045; for (const [a, b] of folds) { const f = a ? (px - a) / U : (py - b) / U; if (f > -0.5 && f < 0.5) g += f < 0 ? -0.1 * (1 - f * -2) : 0.05 * (1 - f * 2); }
    if (bn < 3.2) g *= 0.16 + 0.84 * Math.sqrt(Math.max(0, bn) / 3.2); if (e < 0.5) g *= 0.72 + 0.56 * e;
    if (plain) { const s = bn < 3.2 ? 0.16 + 0.84 * Math.sqrt(Math.max(0, bn) / 3.2) : 1; d[o] *= s; d[o + 1] *= s; d[o + 2] *= s; d[o + 3] = Math.min(255, cut * U * 110); continue; }
    const R = 232 * g, G = 210 * g, B = 164 * g, l = (d[o] * 0.3 + d[o + 1] * 0.59 + d[o + 2] * 0.11) / 255, f = at(fade, px, py);
    if (colour) { const c = 0.62 * f, s = [d[o], d[o + 1], d[o + 2]].map(z => { const y = (z * 0.72 + l * 255 * 0.28) / 250; return 1 - (1 - Math.min(1, y)) * (0.72 + c * 0.35); }); d[o] = R * s[0]; d[o + 1] = G * s[1]; d[o + 2] = B * s[2]; }
    else { const ink = (1 - l) * f; d[o] = R * (1 - ink) + 62 * ink; d[o + 1] = G * (1 - ink) + 38 * ink; d[o + 2] = B * (1 - ink) + 22 * ink; }
    d[o + 3] = Math.min(255, cut * U * 110);
  }
  x.putImageData(im, 0, 0); return cv;
}
