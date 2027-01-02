// Vaikea maasto ja suojat sisätiloissa (luolat, luolastot, rakennukset, laivat). Ei käytä Foundrya.
// m.difficult = [{ kind, x, y, r, s, label, cells: [[x, y]…] }]  liike hidastuu
// m.cover     = [{ kind, x, y, r, w, h, a, s, label, cells }]    estää liikkeen, yli näkee
// Jokainen huone arvotaan omalla siemenellään, joten muutos yhdessä huoneessa ei siirrä muiden huoneiden kiviä.
import { drawSkull, drawBone } from './bones.mjs';
export const DIFFICULT = ['rubble', 'mud', 'shallows', 'bones', 'fungus', 'webs', 'litter', 'slush'];   // slush = matala vesi talvella ulkona
export const SPECIAL = ['rubble', 'shallows', 'bones', 'fungus', 'webs', 'litter'];   // kohtaamisen erikoismaasto
export const COVER = ['boulder', 'pillar', 'crates', 'table'];
export const CLUTTER_LEVELS = ['none', 'few', 'many'];
const TAU = Math.PI * 2, BUILT = 1, CAVE = 2, INK = '#1a1816';
const rngOf = s => { let a = s >>> 0; const f = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return { f, rf: (a, b) => a + (b - a) * f(), ri: (a, b) => a + Math.floor(f() * (b - a + 1)), pick: l => l[Math.floor(f() * l.length)] }; };

// Mitä mihinkin paikkaan sopii
const UNDER = { cave: [['rubble', 'fungus', 'mud', 'shallows', 'webs', 'bones'], ['boulder']], mine: [['rubble', 'rubble', 'mud', 'shallows'], ['boulder', 'boulder', 'crates']], sewer: [['shallows', 'mud', 'fungus', 'bones'], ['boulder', 'crates', 'pillar']],
  barrow: [['bones', 'webs', 'rubble'], ['boulder', 'pillar']], dungeon: [['rubble', 'bones', 'webs', 'shallows', 'fungus'], ['pillar', 'boulder', 'crates', 'table']] };
const HOUSE = [['litter', 'litter', 'webs'], ['crates', 'table']], HULL = [['litter', 'shallows'], ['crates']], RUIN = [['rubble', 'rubble', 'litter', 'webs'], ['pillar', 'boulder', 'crates', 'table']];
function palette(m, opt, cave) {
  if (cave) return opt.type === 'mine' ? UNDER.mine : UNDER.cave;
  if (opt.type === 'mixed') return UNDER.dungeon; if (UNDER[opt.type]) return UNDER[opt.type];
  if (opt.type === 'ship') return HULL; if (['ruin', 'siege'].includes(m.condition)) return RUIN;
  return opt.type === 'temple' && opt.templeRole && opt.templeRole !== 'hall' ? UNDER.barrow : HOUSE;
}
const BARE = ['roof', 'seacave', 'collapse', 'shaft', 'basin', 'cistern', 'minestair'];   // ei tavaraa katolle eikä altaisiin

/** walls = foundryGeometry(m, opt, 100); floorAt(x, y) = onko kohta lattiaa. */
function groundOf(m, walls, floorAt) {
  const C = m.cols, R = m.rows, N = C * R, at = (x, y) => Math.floor(y) * C + Math.floor(x), X = k => k % C, Y = k => (k / C) | 0, doors = [], near = new Map();
  for (const w of walls) { const c = w.c.map(v => v / 100); if (['door', 'secret', 'grate'].includes(w.type)) { doors.push([(c[0] + c[2]) / 2, (c[1] + c[3]) / 2]); continue; } if (w.type === 'bush') continue;
    for (let j = Math.max(0, Math.floor(Math.min(c[1], c[3])) - 1); j <= Math.min(R - 1, Math.max(c[1], c[3])); j++) for (let i = Math.max(0, Math.floor(Math.min(c[0], c[2])) - 1); i <= Math.min(C - 1, Math.max(c[0], c[2])); i++) { const k = j * C + i; if (!near.has(k)) near.set(k, []); near.get(k).push(c); } }
  for (const d of m.doors ?? []) doors.push([d.rx + 0.5 + d.dx * 0.5, d.ry + 0.5 + d.dy * 0.5]);
  for (const o of m.openings ?? []) if (o.kind !== 'window' && o.kind !== 'slit') doors.push([o.x, o.y]);
  if (m.entrance) doors.push([m.entrance[0] + 0.5, m.entrance[1] + 0.5]);
  const toDoor = (x, y) => doors.reduce((a, d) => Math.min(a, Math.hypot(d[0] - x, d[1] - y)), Infinity);
  // Kulku ruudun keskeltä viereiseen Foundryn seinillä
  const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])), hit = (a, b, c) => { const s = [c[0], c[1]], e = [c[2], c[3]]; return side(a, b, s) * side(a, b, e) <= 0 && side(s, e, a) * side(s, e, b) <= 0; };
  const memo = new Map(), step = (k, e) => { const dx = [1, -1, 0, 0][e], dy = [0, 0, 1, -1][e], x = X(k) + dx, y = Y(k) + dy; if (x < 0 || y < 0 || x >= C || y >= R || !open[y * C + x]) return -1; const id = k * 4 + e; let v = memo.get(id);
    if (v === undefined) { const a = [X(k) + 0.5, Y(k) + 0.5]; v = [-0.03, 0.03].some(o => { const p = [a[0] + o * Math.abs(dy), a[1] + o * Math.abs(dx)], q = [p[0] + dx, p[1] + dy]; return (near.get(k) ?? []).some(c => hit(p, q, c)) || (near.get(y * C + x) ?? []).some(c => hit(p, q, c)); }) ? -1 : y * C + x; memo.set(id, v); } return v; };
  const open = new Uint8Array(N), busy = new Uint8Array(N), full = new Uint8Array(N), skip = new Set((m.roomKinds ?? []).filter(q => BARE.includes(q.kind)).map(q => q.r.id));
  for (let k = 0; k < N; k++) { if (m.grid[k] !== BUILT && m.grid[k] !== CAVE) { if (m.grid[k] === 3) open[k] = 1; continue; } const x = X(k), y = Y(k); if (m.grid[k] === CAVE || floorAt(x + 0.5, y + 0.5)) open[k] = 1; else continue;
    if (!skip.has(m.room[k]) && [0.08, 0.5, 0.92].every(a => [0.08, 0.5, 0.92].every(b => floorAt(x + a, y + b)))) full[k] = 1; }
  const block = (x, y, w, h, g = 0) => { for (let j = Math.max(0, Math.floor(y - g)); j < Math.min(R, y + h + g); j++) for (let i = Math.max(0, Math.floor(x - g)); i < Math.min(C, x + w + g); i++) busy[j * C + i] = 1; };
  for (const [x, y] of m.pillars ?? []) block(x, y, 1, 1);
  for (const s of m.stairs ?? []) block(s.x, s.y, s.w, s.h, 1);
  for (const b of [...(m.rubble ?? []), ...(m.features ?? [])]) { const r = Math.max(0.5, b.r ?? 0, (b.w ?? 0) / 2, (b.h ?? 0) / 2); block(b.x - r, b.y - r, 2 * r, 2 * r); }
  for (const t of [...(m.hidden?.traps ?? []), ...(m.hidden?.treasure ?? [])]) block(Math.floor(t.x), Math.floor(t.y), 1, 1);
  for (const k of m.bridgeCells ?? []) busy[k] = 1;
  for (const r of m.rails ?? []) for (const [x, y] of r.pts) for (const a of [-0.3, 0.3]) for (const b of [-0.3, 0.3]) busy[at(x + a, y + b)] = 1;   // kaivoksen kiskot pysyvät vapaina
  const wet = k => !!m.wet?.[k], shut = new Uint8Array(N);   // shut = suoja tai vaikea maasto: vapaa reitti kiertää sen
  // Säilyykö reitti: ruudut, jotka olivat yhteydessä toisiinsa paikan ympärillä, ovat yhä
  const keeps = cells => {
    const gone = new Set(cells), xs = cells.map(X), ys = cells.map(Y), x0 = Math.min(...xs) - 2, x1 = Math.max(...xs) + 2, y0 = Math.min(...ys) - 2, y1 = Math.max(...ys) + 2, inBox = k => X(k) >= x0 && X(k) <= x1 && Y(k) >= y0 && Y(k) <= y1;
    const ring = new Set(); for (const k of cells) for (let e = 0; e < 4; e++) { const n = step(k, e); if (n >= 0 && !gone.has(n) && !shut[n] && !wet(n)) ring.add(n); } if (!ring.size) return false;
    const seen = new Set([ring.values().next().value]); for (const k of seen) for (let e = 0; e < 4; e++) { const n = step(k, e); if (n >= 0 && inBox(n) && !gone.has(n) && !shut[n] && !wet(n)) seen.add(n); }
    return [...ring].every(k => seen.has(k));
  };
  const ids = m.labels.map(l => l.anchor ? m.room[l.anchor[1] * C + l.anchor[0]] : -1);
  const labelAt = (x, y) => { const id = m.room[at(x, y)], own = id >= 0 ? ids.indexOf(id) : -1; if (own >= 0 || id >= 0) return own; let best = -1, far = 9; m.labels.forEach((l, n) => { const [i, j] = l.anchor ?? [l.x, l.y], d = Math.hypot(i + 0.5 - x, j + 0.5 - y); if (d < far && !(ids[n] >= 0)) { far = d; best = n; } }); return best; };
  return { C, R, N, at, X, Y, step, toDoor, open, full, busy, block, shut, wet, keeps, labelAt };
}
export function placeClutter(m, opt, walls, floorAt) {
  const rough = CLUTTER_LEVELS.indexOf(opt.hazards), cover = CLUTTER_LEVELS.indexOf(opt.cover); if (rough < 1 && cover < 1) return;
  const { C, N, X, Y, step, toDoor, full, busy, block, shut, wet, keeps, labelAt } = groundOf(m, walls, floorAt);
  // Alkuperäiset kalusteet: kalusteen siirto editorissa ei arvo maastoa uudelleen
  for (const f of m.beforeMoves ?? m.furniture ?? []) if (f.t !== 'rug') block(f.x, f.y, f.w, f.h);
  // Huoneet ja luolan palat
  const groups = new Map(); for (let k = 0; k < N; k++) if (full[k] && !wet(k)) { const cave = m.grid[k] === CAVE || !(m.room[k] >= 0), id = cave ? `c${X(k) >> 3},${Y(k) >> 3}` : `r${m.room[k]}`; if (!groups.has(id)) groups.set(id, { cave: m.grid[k] === CAVE, cells: [] }); groups.get(id).cells.push(k); }
  const clearLabel = (x, y, r) => m.labels.every(l => Math.hypot(l.x - x, l.y - y) > r);
  // Omat nopat: hazardSeed arpoo vain maaston, coverSeed suojat (maasto väistää niitä)
  const own = v => Math.imul(Number(v) || 0, 0x9e3779b1), rollCover = own(opt.coverSeed), rollRough = own(opt.hazardSeed);
  const H = id => { let h = (opt.seed ^ 0x3c6ef) >>> 0; for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0; return h; };
  const difficult = [], covers = [];
  // Suojat ensin kaikkiin huoneisiin, jotta maaston noppa ei siirrä niitä
  for (const turn of ['cover', 'rough']) for (const [id, g] of groups) {
    const [kinds, things] = palette(m, opt, g.cave), A = g.cells.length, own = new Set(g.cells);
    if (turn === 'cover' && cover > 0 && A >= 12) {
      const q = rngOf(H(id) ^ 0x51 ^ rollCover), want = q.f() < [0, 0.55, 0.95][cover] ? Math.max(1, Math.round(A / [0, 45, 20][cover] * q.rf(0.7, 1.2))) : 0;
      for (let n = 0, t = 0; n < want && t < want * 25; t++) {
        const k = q.pick(g.cells), kind = q.pick(things), long = kind === 'pillar' || kind === 'table', flip = q.f() < 0.5, cells = long ? [k, k + (flip ? C : 1)] : [k], turn = q.rf(-0.1, 0.1), ang = q.f() * TAU, s = q.ri(1, 1e9);
        if (cells.some(c => !own.has(c) || busy[c] || shut[c]) || (long && step(k, flip ? 2 : 0) < 0)) continue;
        const x = X(k) + (long && !flip ? 1 : 0.5), y = Y(k) + (long && flip ? 1 : 0.5); if (cells.some(c => toDoor(X(c) + 0.5, Y(c) + 0.5) < 1.75) || !clearLabel(x, y, long ? 1.5 : 1.1) || !keeps(cells)) continue;
        for (const c of cells) shut[c] = 1; n++;
        covers.push({ kind, x, y, r: long ? 0.9 : 0.42, w: kind === 'pillar' ? 1.8 : kind === 'table' ? 1.7 : 0.78, h: kind === 'pillar' ? 0.62 : kind === 'table' ? 0.4 : 0.78, a: kind === 'boulder' ? ang : (long && flip ? Math.PI / 2 : 0) + turn, s: 1 + s % 4, label: labelAt(X(k) + 0.5, Y(k) + 0.5), cells: cells.map(c => [X(c), Y(c)]) });   // neljä erilaista kutakin: irralliset tilet käyttävät samoja kuvia
      }
    }
    if (turn === 'rough' && rough > 0 && A >= 6) {
      const q = rngOf(H(id) ^ 0xa7 ^ rollRough), want = q.f() < [0, 0.45, 0.9][rough] ? Math.max(1, Math.round(A / [0, 70, 32][rough] * q.rf(0.7, 1.2))) : 0;
      for (let n = 0, t = 0; n < want && t < want * 20; t++) {
        const k = q.pick(g.cells), kind = q.pick(kinds), r = q.rf(1.1, 2.3) * (t < want * 10 ? 1 : 0.7), ph = q.f() * TAU, s = q.ri(1, 1e9), x = X(k) + 0.5, y = Y(k) + 0.5, free = c => own.has(c) && !busy[c] && !shut[c] && toDoor(X(c) + 0.5, Y(c) + 0.5) > 1.2; if (!free(k)) continue;
        const cells = [k], got = new Set(cells); for (const c of cells) for (let e = 0; e < 4; e++) { const b = step(c, e); if (b < 0 || got.has(b) || !free(b)) continue; const u = X(b) + 0.5 - x, v = Y(b) + 0.5 - y, a = Math.atan2(v, u); if (Math.hypot(u, v) < r * (0.85 + 0.2 * Math.sin(a * 2 + ph) + 0.12 * Math.sin(a * 5 + ph))) { got.add(b); cells.push(b); } }
        if (cells.length < 3 || !keeps(cells)) continue;
        for (const c of cells) shut[c] = 1; n++; difficult.push({ kind, x, y, r, s, label: labelAt(x, y), cells: cells.map(c => [X(c), Y(c)]) });
      }
    }
  }
  if (difficult.length) m.difficult = difficult; if (covers.length) m.cover = covers;
}
/** Kohtaamisen erikoismaasto: laikkuja ulkona tavallisen vaikean maaston ja esineiden välissä. free(x, y) = sopiva maa. */
export function placeSpecial(m, opt, { cx, cy, clearR, free }, snow) {
  const q = rngOf((opt.seed ^ 0x2c9b5) >>> 0), desert = m.land?.terrain === 'desert', roll = () => q.pick(['none', 'mix', ...SPECIAL]); let pick = opt.encSpecial ?? 'none';
  if (pick === 'random') { pick = roll(); if (desert && pick === 'shallows' && q.f() < 0.6) pick = roll(); }   // aavikolla vesi on harvinaisempaa
  if (pick !== 'mix' && !SPECIAL.includes(pick)) return;
  const C = m.cols, R = m.rows, S = Math.min(C, R), used = new Uint8Array(C * R), list = [], want = Math.max(3, Math.min(9, Math.round(C * R / 380))), deck = SPECIAL.map(k => [q.f(), k]).sort((a, b) => a[0] - b[0]).map(a => a[1]);
  const inRect = (s, x, y, g) => x > s.x - g && x < s.x + s.w + g && y > s.y - g && y < s.y + s.h + g;
  const ok = (x, y) => free(x, y) && !used[Math.floor(y) * C + Math.floor(x)] && !(m.rough?.[Math.floor(y) * C + Math.floor(x)]) && ![...(m.trees ?? []), ...(m.bushes ?? [])].some(t => Math.hypot(t.x - x, t.y - y) < t.r + 0.35) && !m.features.some(f => Math.hypot(f.x - x, f.y - y) < (f.r ?? 0.4) + 0.5) && !(m.stairs ?? []).some(s => inRect(s, x, y, 0.9)) && !(m.furniture ?? []).some(f => inRect(f, x, y, 0.5));
  for (const f of m.difficult ?? []) for (const [i, j] of f.cells) used[j * C + i] = 1;   // suon lammikot
  for (let n = 0, at = 0; n < want && at < 900; at++) {
    const w = 0.45 + at / 450, x = Math.floor(cx + q.rf(-w, w) * clearR * 1.5 * C / S) + 0.5, y = Math.floor(cy + q.rf(-w, w) * clearR * 1.5) + 0.5, r = q.rf(1.6, 2.9), ph = q.f() * TAU, s = q.ri(1, 1e9); if (x < 1 || y < 1 || x > C - 1 || y > R - 1 || !ok(x, y)) continue;
    const start = at2(x, y), cells = [start], got = new Set([start.join()]); for (const [i, j] of cells) for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const u = i + a, v = j + b, k = `${u},${v}`; if (u < 0 || v < 0 || u >= C || v >= R || got.has(k) || !ok(u + 0.5, v + 0.5)) continue; const g = Math.atan2(v + 0.5 - y, u + 0.5 - x); if (Math.hypot(u + 0.5 - x, v + 0.5 - y) < r * (0.85 + 0.2 * Math.sin(g * 2 + ph) + 0.12 * Math.sin(g * 5 + ph))) { got.add(k); cells.push([u, v]); } }
    if (cells.length < 5) continue; const kind = pick === 'mix' ? deck[n % deck.length] : pick; n++;
    for (const [i, j] of cells) used[j * C + i] = 1; list.push({ kind: snow && kind === 'shallows' ? 'slush' : kind, x, y, r, s, label: -1, cells });
  }
  if (list.length) m.difficult = [...(m.difficult ?? []), ...list];
}

// ---------- Siirto ja poisto editorissa ----------
// Kerroksen clutEdits = { sign, seed, out: [avain], put: [{ k: avain, dx, dy, q }] }: siirto ruutuina ja neljänneskierrokset alkuperäisestä paikasta.
const r2 = v => Math.round(v * 100) / 100, CKEY = /^[rc]@\d{1,3}(\.\d{1,2})?,\d{1,3}(\.\d{1,2})?$/, MAX_EDITS = 300;
/** Pala uudessa paikassa. f voi olla jo siirretty: lasketaan aina alkuperäisestä (f.was). */
export function shiftPiece(f, dx, dy, turn = 0) {
  const b = f.was ?? f, e = { dx: (f.by?.dx ?? 0) + dx, dy: (f.by?.dy ?? 0) + dy, q: ((f.by?.q ?? 0) + turn) % 4 }, i = Math.floor(b.x), j = Math.floor(b.y);
  const spin = (x, y) => { for (let n = 0; n < e.q; n++) [x, y] = [-y, x]; return [x, y]; }, [x, y] = spin(b.x - i - 0.5, b.y - j - 0.5);
  return { ...b, was: b, by: e, x: i + 0.5 + x + e.dx, y: j + 0.5 + y + e.dy, ...(b.a !== undefined ? { a: b.a + e.q * Math.PI / 2 } : {}), cells: b.cells.map(([u, v]) => { const [p, q] = spin(u - i, v - j); return [i + p + e.dx, j + q + e.dy]; }) };
}
/** to = siirretty pala (shiftPiece) tai null, kun pala poistetaan. */
export function editPiece(e, f, to) {
  const put = e.put.filter(p => p.k !== f.ck), out = e.out.filter(k => k !== f.ck);
  if (!to) out.push(f.ck); else if (to.by.dx || to.by.dy || to.by.q) put.push({ k: f.ck, ...to.by }); return { ...e, out, put };
}
export function cleanPieces(e) {
  if (!e || typeof e !== 'object' || !/^[0-9a-z]{1,8}$/.test(e.sign) || !Number.isInteger(e.seed) || !Array.isArray(e.out) || !Array.isArray(e.put)) return null;
  const key = k => typeof k === 'string' && CKEY.test(k), num = v => Number.isInteger(v) && Math.abs(v) <= 200;
  const put = e.put.filter(p => p && typeof p === 'object' && key(p.k) && num(p.dx) && num(p.dy) && [0, 1, 2, 3].includes(p.q)).slice(0, MAX_EDITS).map(({ k, dx, dy, q }) => ({ k, dx, dy, q })), out = e.out.filter(key).slice(0, MAX_EDITS);
  return put.length || out.length ? { sign: e.sign, seed: e.seed, out, put } : null;
}
const overItem = (m, [i, j]) => (m.furniture ?? []).some(f => f.t !== 'rug' && i < f.x + f.w - 0.01 && i + 1 > f.x + 0.01 && j < f.y + f.h - 0.01 && j + 1 > f.y + 0.01);
/** Tehdään sijoittelun jälkeen: avaimet, omat muutokset ja m.pieceFits(pala), jota editori käyttää. */
export function arrangePieces(m, e, walls, floorAt) {
  if (!m.cover && !m.difficult) return;
  for (const f of m.cover ?? []) f.ck = `c@${r2(f.x)},${r2(f.y)}`; for (const f of m.difficult ?? []) f.ck = `r@${r2(f.x)},${r2(f.y)}`;
  let G; m.pieceFits = f => {
    G ??= groundOf(m, walls(), floorAt); const { C, R, step, toDoor, open, full, busy, shut, wet, keeps } = G, solid = f.ck[0] === 'c', rest = (solid ? m.cover : m.difficult).filter(q => q.ck !== f.ck), used = new Set(rest.flatMap(q => q.cells.map(([i, j]) => j * C + i)));
    if (f.cells.some(([i, j]) => i < 0 || j < 0 || i >= C || j >= R)) return false; const cells = f.cells.map(([i, j]) => j * C + i);
    if (cells.some((k, n) => !(m.encounter ? open[k] : full[k]) || busy[k] || wet(k) || used.has(k) || overItem(m, f.cells[n]) || toDoor(f.cells[n][0] + 0.5, f.cells[n][1] + 0.5) < (solid ? 1.75 : 1.2))) return false;
    const all = new Set(cells), seen = new Set([cells[0]]); for (const k of seen) for (let d = 0; d < 4; d++) { const n = step(k, d); if (all.has(n)) seen.add(n); } if (seen.size < all.size) return false;   // seinä ei jää palan keskelle
    if (!solid) return true; shut.fill(0); for (const k of used) shut[k] = 1; return keeps(cells);
  };
  if (e) {
    const rough0 = new Set((m.difficult ?? []).filter(f => f.kind === 'shallows' || f.kind === 'slush').flatMap(f => f.cells.map(([i, j]) => j * m.cols + i))), out = new Set(e.out), by = new Map(e.put.map(p => [p.k, p])); m.coverWas = m.cover;
    for (const k of ['cover', 'difficult']) if (m[k]) m[k] = m[k].filter(f => !out.has(f.ck));
    // Kaikki siirrettävät pois tieltä ensin, sitten yksi kerrallaan uuteen paikkaan; mahtumaton jää alkuperäiseen
    for (const k of ['cover', 'difficult']) if (m[k]) { const go = m[k].filter(f => by.has(f.ck)); m[k] = m[k].filter(f => !by.has(f.ck));
      for (const p of e.put) { const f = go.find(f => f.ck === p.k); if (!f) continue; const to = shiftPiece(f, p.dx, p.dy, p.q); if (m.pieceFits(to)) { if (!m.encounter) to.label = G.labelAt(to.cells[0][0] + 0.5, to.cells[0][1] + 0.5); m[k].push(to); } else if (m.pieceFits(f)) m[k].push(f); } }
    // Suolla lammikon tilalle jää mutaa
    if (m.rough) { if (m.bog) for (const k of rough0) m.rough[k] = 2; for (const f of m.difficult ?? []) for (const [i, j] of f.cells) m.rough[j * m.cols + i] = 0; }
  }
  // Siirretyn tai lisätyn kalusteen alta
  if (m.beforeMoves) { if (m.cover) m.cover = m.cover.filter(f => !f.cells.some(c => overItem(m, c))); if (m.difficult) m.difficult = m.difficult.map(f => f.cells.some(c => overItem(m, c)) ? { ...f, cells: f.cells.filter(c => !overItem(m, c)) } : f).filter(f => f.cells.length); }
  for (const k of ['cover', 'difficult']) if (m[k] && !m[k].length) delete m[k];
}
export function pieceAt(m, x, y) { const on = l => (l ?? []).find(f => f.cells.some(([i, j]) => i === Math.floor(x) && j === Math.floor(y))); return on(m.cover) ?? on(m.difficult) ?? null; }
const at2 = (x, y) => [Math.floor(x), Math.floor(y)];
/** Editorissa lisätyn oven edestä väistetään. */
export function clearDoors(m, doors) {
  const far = (c, r) => doors.every(d => Math.hypot(d[0] - c[0] - 0.5, d[1] - c[1] - 0.5) > r);
  if (m.cover) m.cover = m.cover.filter(f => f.cells.every(c => far(c, 1.75)));
  if (m.difficult) m.difficult = m.difficult.map(f => ({ ...f, cells: f.cells.filter(c => far(c, 1.2)) })).filter(f => f.cells.length);
}
/** Sama tieto käännetylle kartalle. p(x, y) kääntää pisteen. */
export function turnClutter(m, p, angle) {
  const q = f => { const [x, y] = p(f.x, f.y); return { ...f, x, y, ...(f.a !== undefined ? { a: f.a + angle } : {}), cells: f.cells.map(([i, j]) => p(i + 0.5, j + 0.5).map(Math.floor)) }; };
  return { difficult: m.difficult?.map(q), cover: m.cover?.map(q) };
}
/** Suojan ääriviiva: sama kuvassa ja Foundryn seinissä. */
export function coverShape(f) {
  const ca = Math.cos(f.a), sa = Math.sin(f.a), put = (x, y) => [f.x + x * ca - y * sa, f.y + x * sa + y * ca];
  if (f.kind === 'boulder') { const q = rngOf(f.s); return Array.from({ length: 8 }, (_, i) => { const a = i / 8 * TAU, d = f.r * q.rf(0.84, 1); return put(Math.cos(a) * d, Math.sin(a) * d * 0.9); }); }
  const w = f.w / 2, h = f.h / 2; return [[w, h], [-w, h], [-w, -h], [w, -h]].map(c => put(...c));
}

// ---------- Piirto ----------
const TONE = { slush: [186, 208, 222], rubble: [170, 164, 156], mud: [142, 106, 72], shallows: [128, 178, 200], bones: [214, 206, 188], fungus: [164, 170, 128], webs: [214, 216, 222], litter: [204, 178, 128] };
const COVER_TONE = { boulder: [188, 184, 178], pillar: [206, 202, 194], crates: [206, 160, 100], table: [190, 138, 84] };
const css = (c, a = 1) => `rgba(${c.map(Math.round).join()},${a})`;
const trace = (x, p, P) => { x.beginPath(); p.forEach(([a, b], i) => i ? x.lineTo(a * P, b * P) : x.moveTo(a * P, b * P)); x.closePath(); };
/** tint = väritys (kerrotaan kuvaan); muuten musteviivat. floorAt rajaa sävyn lattiaan. */
export function drawDifficult(x, m, P, tint = false) {
  x.save(); x.lineCap = x.lineJoin = 'round';
  // Ulkona pohjan sävy seuraa vuodenaikaa: talvella lähes lumen värinen, aavikolla kuiva
  const desert = m.encounter && m.land?.terrain === 'desert', winter = m.encounter && m.land?.season === 'winter' && !desert;
  for (const f of m.difficult) {
    const base = m.sewer && f.kind === 'shallows' ? [132, 160, 150] : desert && f.kind === 'fungus' ? [204, 182, 122] : TONE[f.kind], col = winter && f.kind !== 'slush' ? base.map((v, k) => v * 0.38 + [226, 232, 236][k] * 0.62) : base, set = new Set(f.cells.map(c => c.join()));
    if (tint) { x.save(); x.beginPath(); for (const [i, j] of f.cells) for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) { const u = i + a, v = j + b; if (u < 0 || v < 0 || u >= m.cols || v >= m.rows || ![BUILT, CAVE, ...(m.encounter ? [3] : [])].includes(m.grid[v * m.cols + u])) continue; if (m.grid[v * m.cols + u] === BUILT && m.room[v * m.cols + u] !== m.room[j * m.cols + i]) continue;   // sävy ei leviä seinän taakse
        const g = 0.55; x.rect((a < 0 ? u + 1 - g : u) * P, (b < 0 ? v + 1 - g : v) * P, (a ? g : 1) * P, (b ? g : 1) * P); } x.clip();
      x.filter = `blur(${(P * 0.16).toFixed(1)}px)`; x.beginPath(); for (const [i, j] of f.cells) { x.moveTo((i + 1.16) * P, (j + 0.5) * P); x.arc((i + 0.5) * P, (j + 0.5) * P, 0.66 * P, 0, TAU); } x.fillStyle = css(col, { webs: 0.35, bones: 0.4, litter: 0.45, rubble: 0.5 }[f.kind] ?? 0.72); x.fill(); x.restore(); }
    x.strokeStyle = INK; x.lineWidth = Math.max(0.6, P * 0.028);
    for (const [i, j] of f.cells) {
      const q = rngOf(f.s ^ (i * 7919 + j * 104729)), spot = (e = 0.16) => [(i + q.rf(e, 1 - e)) * P, (j + q.rf(e, 1 - e)) * P], put = fill => { if (tint) { if (fill) { x.fillStyle = css(fill); x.fill(); } } else { if (fill) { x.fillStyle = '#fff'; x.fill(); } x.stroke(); } };
      if (f.kind === 'rubble') for (let n = 0; n < 5; n++) { const [a, b] = spot(), r = q.rf(0.07, 0.19) * P, ph = q.f() * TAU, k = q.ri(5, 6); x.beginPath(); for (let t = 0; t < k; t++) { const d = r * q.rf(0.75, 1.05), g = ph + t / k * TAU; t ? x.lineTo(a + Math.cos(g) * d, b + Math.sin(g) * d) : x.moveTo(a + Math.cos(g) * d, b + Math.sin(g) * d); } x.closePath(); put([196, 190, 182]); }
      else if (f.kind === 'mud') { for (let n = 0; n < 2; n++) { const [a, b] = spot(0.25), w = q.rf(0.12, 0.22) * P; x.beginPath(); x.moveTo(a - w, b); x.quadraticCurveTo(a - w / 2, b - w * 0.4, a, b); x.quadraticCurveTo(a + w / 2, b + w * 0.4, a + w, b); put(); } const [a, b] = spot(); x.beginPath(); x.arc(a, b, P * 0.06, 0, TAU); put(); }
      else if (f.kind === 'shallows' || f.kind === 'slush') for (let n = 0; n < 2; n++) { const [a, b] = spot(0.24), w = q.rf(0.12, 0.24) * P; x.beginPath(); x.moveTo(a - w, b); x.bezierCurveTo(a - w * 0.5, b - w * 0.35, a - w * 0.3, b - w * 0.35, a, b); x.bezierCurveTo(a + w * 0.3, b + w * 0.35, a + w * 0.5, b + w * 0.35, a + w, b); put(); }
      else if (f.kind === 'bones') for (const skull of Array.from({ length: q.ri(1, 3) }, () => q.f() < 0.3).sort()) {   // kallot piirretään luiden päälle
        const [a, b] = spot(0.26), look = { fill: tint ? css([246, 240, 224]) : '#fff', ink: tint ? null : INK, lw: x.lineWidth };
        if (skull) { drawSkull(x, a, b, q.rf(0.15, 0.18) * P, q.rf(-0.5, 0.5), look); continue; }
        const g = q.f() * TAU, l = q.rf(0.14, 0.22) * P, u = Math.cos(g) * l, v = Math.sin(g) * l; drawBone(x, a - u, b - v, a + u, b + v, 0.065 * P, look);
      }
      else if (f.kind === 'fungus') for (let n = q.ri(2, 4); n > 0; n--) { const [a, b] = spot(0.2), r = q.rf(0.08, 0.17) * P, c = q.pick([[206, 120, 96], [178, 146, 196], [226, 196, 130]]); x.beginPath(); x.moveTo(a - r * 0.3, b); x.lineTo(a - r * 0.25, b + r * 0.9); x.lineTo(a + r * 0.25, b + r * 0.9); x.lineTo(a + r * 0.3, b); put([240, 234, 216]); x.beginPath(); x.ellipse(a, b, r, r * 0.8, 0, Math.PI, TAU); x.closePath(); put(c); }
      else if (f.kind === 'litter') for (let n = q.ri(2, 4); n > 0; n--) { const [a, b] = spot(0.22), g = q.f() * TAU, u = Math.cos(g), v = Math.sin(g), l = q.rf(0.14, 0.26) * P; if (q.f() < 0.5) { const w = 0.045 * P; x.beginPath(); x.moveTo(a - u * l - v * w, b - v * l + u * w); x.lineTo(a + u * l - v * w, b + v * l + u * w); x.lineTo(a + u * l * 0.9 + v * w, b + v * l * 0.9 - u * w); x.lineTo(a - u * l + v * w, b - v * l - u * w); x.closePath(); put([214, 170, 112]); } else { x.beginPath(); for (const o of [-0.5, 0, 0.5]) { const c = Math.cos(g + o), d = Math.sin(g + o); x.moveTo(a - c * l * 0.6, b - d * l * 0.6); x.lineTo(a + c * l * 0.6, b + d * l * 0.6); } put(); } }
    }
    if (f.kind === 'webs' && !tint) { const q = rngOf(f.s), n = 11, ph = q.f() * TAU, ends = Array.from({ length: n }, (_, k) => { const a = ph + (k + q.rf(-0.2, 0.2)) / n * TAU; let d = 0.3; while (d < f.r * 1.4 && set.has(`${Math.floor(f.x + Math.cos(a) * (d + 0.1))},${Math.floor(f.y + Math.sin(a) * (d + 0.1))}`)) d += 0.1; return [a, d]; });
      x.lineWidth = Math.max(0.5, P * 0.02); x.beginPath(); for (const [a, d] of ends) { x.moveTo(f.x * P, f.y * P); x.lineTo((f.x + Math.cos(a) * d) * P, (f.y + Math.sin(a) * d) * P); }
      for (const t of [0.25, 0.48, 0.72, 0.94]) ends.forEach(([a, d], k) => { const [b, e] = ends[(k + 1) % n], p = [f.x + Math.cos(a) * d * t, f.y + Math.sin(a) * d * t], o = [f.x + Math.cos(b) * e * t, f.y + Math.sin(b) * e * t], c = [(p[0] + o[0]) / 2 * 0.86 + f.x * 0.14, (p[1] + o[1]) / 2 * 0.86 + f.y * 0.14]; x.moveTo(p[0] * P, p[1] * P); x.quadraticCurveTo(c[0] * P, c[1] * P, o[0] * P, o[1] * P); }); x.stroke(); }
  }
  x.restore();
}
/** Irrallinen suoja omana kuvanaan (w × h ruutua, suoja keskellä ja suorassa). */
export function coverPicture(f, w, h, P, colour) {
  const make = tint => { const c = document.createElement('canvas'); c.width = Math.round(w * P); c.height = Math.round(h * P); drawCover(c.getContext('2d'), { cover: [{ ...f, x: w / 2, y: h / 2, a: 0 }] }, P, tint, true); return c; }, ink = make(false); if (!colour) return ink;
  const out = make(true), x = out.getContext('2d'); x.globalCompositeOperation = 'multiply'; x.drawImage(ink, 0, 0); return out;
}
// loose = varjo joka puolella, koska tile kääntyy
export function drawCover(x, m, P, tint = false, loose = false) {
  x.save(); x.lineCap = x.lineJoin = 'round';
  for (const f of m.cover) {
    if (m.looseOut?.items.has(f)) continue;   // omana tilenään
    const shape = coverShape(f), ca = Math.cos(f.a), sa = Math.sin(f.a), put = (a, b) => [(f.x + a * ca - b * sa) * P, (f.y + a * sa + b * ca) * P], line = (...l) => { x.beginPath(); for (const [a, b, c, d] of l) { x.moveTo(...put(a, b)); x.lineTo(...put(c, d)); } x.stroke(); }, w = f.w / 2, h = f.h / 2, q = rngOf(f.s ^ 0x77), thin = Math.max(0.6, P * 0.028);
    if (tint) { x.fillStyle = 'rgba(50,46,50,0.35)'; trace(x, shape.map(([a, b]) => loose ? [a + Math.sign(a - f.x) * 0.06, b + Math.sign(b - f.y) * 0.06] : [a + 0.09, b + 0.11]), P); x.fill(); x.fillStyle = '#fff'; x.globalCompositeOperation = 'source-over'; trace(x, shape, P); x.fill(); x.fillStyle = css(COVER_TONE[f.kind]); x.fill(); continue; }
    x.strokeStyle = INK; x.fillStyle = '#fff'; x.lineWidth = Math.max(1.2, P * 0.06);
    if (f.kind === 'table') { x.lineWidth = Math.max(1, P * 0.07); line([-w * 0.82, -h * 0.2, -w * 0.82, h], [w * 0.82, -h * 0.2, w * 0.82, h], [-w * 0.82, h, -w * 0.66, h], [w * 0.82, h, w * 0.66, h]); x.lineWidth = Math.max(1.2, P * 0.055); trace(x, [[-w, -h], [w, -h], [w, h * 0.1], [-w, h * 0.1]].map(([a, b]) => put(a, b).map(v => v / P)), P); x.fill(); x.stroke(); x.lineWidth = thin; line([-w, -h * 0.45, w, -h * 0.45]); continue; }
    trace(x, shape, P); x.fill(); x.stroke(); x.lineWidth = thin;
    if (f.kind === 'boulder') { const c = [f.x + q.rf(-0.08, 0.08), f.y + q.rf(-0.1, 0.02)]; x.beginPath(); for (const k of [0, 3, 5]) { x.moveTo(c[0] * P, c[1] * P); x.lineTo((c[0] + (shape[k][0] - c[0]) * 0.8) * P, (c[1] + (shape[k][1] - c[1]) * 0.8) * P); } x.stroke(); }
    else if (f.kind === 'crates') { line([-w, 0, w, 0], [0, -h, 0, 0], [-w, 0, w, h], [-w, h, w, 0], [-w, -h, 0, 0], [0, 0, w, -h]); }
    else if (f.kind === 'pillar') { line([-w, -h * 0.5, w, -h * 0.5], [-w, 0, w, 0], [-w, h * 0.5, w, h * 0.5]); x.lineWidth = Math.max(1, P * 0.045); const c = q.rf(-0.25, 0.25); line([c - 0.06, -h, c + 0.05, -h * 0.3], [c + 0.05, -h * 0.3, c - 0.05, h * 0.3], [c - 0.05, h * 0.3, c + 0.06, h], [-w + 0.16, -h, -w + 0.16, h], [w - 0.16, -h, w - 0.16, h]); }
  }
  x.restore();
}
