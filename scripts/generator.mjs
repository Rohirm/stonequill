// Stonequill – generaattori ja renderöijä.
// Puhdas JavaScript ilman Foundry-riippuvuuksia: tuottaa karttadatan, mustetyylisen kuvan
// ja Foundryn seinät/ovet. Foundry-integraatio on tiedostoissa main.mjs ja app.mjs.
import { AREA_ISLES, areaTerrain, drawArea, drawAreaGrid, AREA_K } from './area.mjs';
import { SK, SKETCH_TYPES, sketchUsed, sketchType, unpackSketch, fitSketch } from './sketch.mjs';
import { itemKey, editsFit } from './items.mjs';
import { doorKey, doorKind, setKind, doorsFit } from './doors.mjs';
import { drawSkull, drawBone } from './bones.mjs';
import { planFalls, steppingStones, ferryRiver, planFerry, drawBoards, tintBoards, drawRaft, drawRope, drawSteps, drawFall, tintFall } from './wilds.mjs';
import { stairKey, stairSign } from './stairs.mjs';
import { raftHole } from './raft.mjs';
import { secretWalls } from './player.mjs';
import { arrangePieces, pieceAt, placeClutter, placeSpecial, clearDoors, turnClutter, coverShape, coverPicture, drawDifficult, drawCover } from './clutter.mjs';

// ================= Apufunktiot: satunnaisluvut ja kohina =================
const TAU = Math.PI * 2;
// Kasvata yhdellä, kun sama siemen ja samat asetukset alkavat tuottaa eri kartan (tests/update-snapshots.mjs muistuttaa).
// Karttakoodi (mapcode.mjs) varoittaa, jos koodi on tehty eri versiolla.
const MAP_GENERATION = 5;
const DX4 = [1, 0, -1, 0], DY4 = [0, 1, 0, -1];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
// For comparators that draw random numbers. Array.sort may compare in any order, and JavaScript engines differ, so the
// same seed would draw a different map after an update. These are the steps the engines of the existing maps took:
// measure the ordered run at the start, then insert the rest by binary search. Right for short lists only (under 64).
export function steadySort(list, compare) {
  if (list.length < 2) return list;
  let run = 2;
  const descending = compare(list[1], list[0]) < 0;
  while (run < list.length && (compare(list[run], list[run - 1]) < 0) === descending) run++;
  if (descending) list.splice(0, run, ...list.slice(0, run).reverse());
  for (let i = run; i < list.length; i++) {
    const item = list[i];
    let left = 0, right = i;
    while (left < right) {
      const middle = left + ((right - left) >> 1);
      if (compare(item, list[middle]) < 0) right = middle; else left = middle + 1;
    }
    list.splice(i, 1);
    list.splice(left, 0, item);
  }
  return list;
}
function makeRng(seed) {
  const f = mulberry32(seed >>> 0);
  return {
    f,
    rf: (a, b) => a + f() * (b - a),
    ri: (a, b) => a + Math.floor(f() * (b - a + 1)),
    pick: arr => arr[Math.floor(f() * arr.length)],
    chance: p => f() < p,
  };
}
function makeNoise(seed) {
  const r = mulberry32(seed >>> 0), perm = new Uint16Array(512), vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) { perm[i] = i; vals[i] = r(); }
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  function v(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, X = xi & 255, Y = yi & 255;
    const a = vals[perm[X + perm[Y]]], b = vals[perm[X + 1 + perm[Y]]];
    const c = vals[perm[X + perm[Y + 1]]], d = vals[perm[X + 1 + perm[Y + 1]]];
    const u = xf * xf * (3 - 2 * xf), w = yf * yf * (3 - 2 * yf);
    return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
  }
  function fbm(x, y, oct = 3) {
    let s = 0, amp = 0.5, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += amp * v(x * f, y * f); n += amp; amp *= 0.5; f *= 2; }
    return s / n;
  }
  return { v, fbm };
}

class Heap {
  constructor() { this.p = []; this.v = []; }
  get size() { return this.p.length; }
  push(p, v) {
    const P = this.p, V = this.v; let i = P.length; P.push(p); V.push(v);
    while (i > 0) { const j = (i - 1) >> 1; if (P[j] <= p) break; P[i] = P[j]; V[i] = V[j]; i = j; }
    P[i] = p; V[i] = v;
  }
  pop() {
    const P = this.p, V = this.v, top = V[0], lp = P.pop(), lv = V.pop(), n = P.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1; if (l >= n) break;
        const r = l + 1, c = (r < n && P[r] < P[l]) ? r : l;
        if (P[c] >= lp) break;
        P[i] = P[c]; V[i] = V[c]; i = c;
      }
      P[i] = lp; V[i] = lv;
    }
    return top;
  }
}

// ================= Karttadata =================
// Ruudukko: 0 = kallio, 1 = rakennettu lattia, 2 = luolan lattia.
// Kaikki tämä on dataa, josta Foundry-versio voi myöhemmin luoda seinät, ovet ja muistiinpanot.
// Rakennukset: 3 = ulkona maassa (kuljettava), 4 = muuri (umpimusta), 5 = ulkona ilmassa (yläkerrokset).
const ROCK = 0, BUILT = 1, CAVE = 2, OUT = 3, WALL = 4, AIR = 5;
const walkable = v => v === BUILT || v === CAVE || v === OUT;
function makeMap(cols, rows) {
  return { cols, rows, grid: new Uint8Array(cols * rows), room: new Int16Array(cols * rows).fill(-1),
           rooms: [], chambers: [], doors: [], stairs: [], rubble: [], labels: [], windows: [], entrance: null,
           edges: [], openings: [], blocked: new Set(), tower: null, classify: null, features: [], lights: [], road: null };
}
const inb = (m, x, y) => x >= 0 && y >= 0 && x < m.cols && y < m.rows;
const get = (m, x, y) => inb(m, x, y) ? m.grid[y * m.cols + x] : ROCK;

// ---------- Huoneet ----------
function insideShape(r, u, v) {
  if (u < r.x || v < r.y || u > r.x + r.w || v > r.y + r.h) return false;
  if (r.shape === 'round') { const cx = r.x + r.w / 2, cy = r.y + r.h / 2; return (u - cx) ** 2 + (v - cy) ** 2 <= (r.w / 2) ** 2; }
  if (r.shape === 'oct') {
    const c = Math.max(1.5, Math.min(r.w, r.h) * 0.3);
    return Math.min(u - r.x, r.x + r.w - u) + Math.min(v - r.y, r.y + r.h - v) >= c;
  }
  return true;
}
function addRoom(m, x, y, w, h, shape) {
  const r = { id: m.rooms.length, x, y, w, h, shape, cells: [] };
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
    if (insideShape(r, i + 0.5, j + 0.5)) { const k = j * m.cols + i; m.grid[k] = BUILT; m.room[k] = r.id; r.cells.push([i, j]); }
  }
  m.rooms.push(r); return r;
}
function rectFree(m, x, y, w, h, gap) {
  for (let j = y - gap; j < y + h + gap; j++) for (let i = x - gap; i < x + w + gap; i++) {
    if (i < 1 || j < 1 || i >= m.cols - 1 || j >= m.rows - 1) return false;
    if (m.grid[j * m.cols + i] !== ROCK) return false;
  }
  return true;
}
function placeRooms(m, rng, target, shapes, sz = null, okRect = null) {
  const C = m.cols, R = m.rows;
  for (let at = 0; at < 700 && m.rooms.length < target; at++) {
    let w = rng.ri(3, 8), h = rng.ri(3, 7);
    if (rng.f() < 0.13) { w = rng.ri(7, 12); h = rng.ri(6, 10); }
    if (sz) { w = rng.ri(sz[0], sz[1]); h = rng.ri(sz[2], sz[3]); }
    const sr = rng.f(); let shape = 'rect';
    if (shapes && sr < 0.06 && w >= 5) { shape = 'round'; w = h = Math.min(9, w | 1); }
    else if (shapes && sr < 0.2 && w >= 5 && h >= 5) shape = 'oct';
    const x = rng.ri(2, C - w - 3), y = rng.ri(2, R - h - 3);
    if (x < 2 || y < 2 || x + w > C - 3 || y + h > R - 3) continue;
    if (okRect && !okRect(x, y, w, h)) continue;
    if (!rectFree(m, x, y, w, h, 2)) continue;
    addRoom(m, x, y, w, h, shape);
  }
}
function centerCell(r) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2; let best = r.cells[0], bd = Infinity;
  for (const c of r.cells) { const d = (c[0] + 0.5 - cx) ** 2 + (c[1] + 0.5 - cy) ** 2; if (d < bd) { bd = d; best = c; } }
  return best;
}

// ---------- Yhteydet: virittävä puu + silmukat ----------
function mst(pts) {
  const n = pts.length, inT = new Array(n).fill(false), best = new Array(n).fill(Infinity), par = new Array(n).fill(-1), edges = [];
  if (n < 2) return edges;
  best[0] = 0;
  for (let it = 0; it < n; it++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!inT[i] && (u < 0 || best[i] < best[u])) u = i;
    inT[u] = true; if (par[u] >= 0) edges.push([par[u], u]);
    for (let v = 0; v < n; v++) if (!inT[v]) {
      const d = Math.hypot(pts[u][0] - pts[v][0], pts[u][1] - pts[v][1]);
      if (d < best[v]) { best[v] = d; par[v] = u; }
    }
  }
  return edges;
}
function extraEdges(pts, edges, rng, loops) {
  const key = (a, b) => a < b ? a + ',' + b : b + ',' + a;
  const has = new Set(edges.map(([a, b]) => key(a, b))), out = [];
  for (let i = 0; i < pts.length; i++) {
    const near = pts.map((p, j) => [j, Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1])]).filter(e => e[0] !== i).sort((a, b) => a[1] - b[1]).slice(0, 3);
    for (const [j] of near) { const r = rng.f(), k = key(i, j); if (!has.has(k) && r < loops * 0.35) { has.add(k); out.push([i, j]); } }
  }
  return out;
}

// A*-reititys käytäville: kääntymisestä sakko, muiden huoneiden vierustoista iso sakko,
// olemassa olevat käytävät halpoja (käytävät yhdistyvät eivätkä kulje rinnakkain).
function findPath(m, sx, sy, goal, cost, heur) {
  const C = m.cols, R = m.rows, N = C * R, TURN = 3;
  const g = new Float32Array(N * 4).fill(Infinity), prev = new Int32Array(N * 4).fill(-1), closed = new Uint8Array(N * 4);
  const heap = new Heap(), s = sy * C + sx;
  for (let d = 0; d < 4; d++) { g[s * 4 + d] = 0; heap.push(heur(sx, sy), s * 4 + d); }
  while (heap.size) {
    const st = heap.pop(); if (closed[st]) continue; closed[st] = 1;
    const ci = st >> 2, d = st & 3, x = ci % C, y = (ci / C) | 0;
    if (goal(x, y)) {
      const path = []; let cur = st;
      while (cur !== -1) { path.push(cur >> 2); cur = prev[cur]; }
      return path.reverse().map(i => [i % C, (i / C) | 0]);
    }
    for (let nd = 0; nd < 4; nd++) {
      const nx = x + DX4[nd], ny = y + DY4[nd];
      if (nx < 1 || ny < 1 || nx >= C - 1 || ny >= R - 1) continue;
      const c = cost(nx, ny); if (!isFinite(c)) continue;
      const ng = g[st] + c + (nd !== d ? TURN : 0), ns = (ny * C + nx) * 4 + nd;
      if (ng < g[ns]) { g[ns] = ng; prev[ns] = st; heap.push(ng + heur(nx, ny), ns); }
    }
  }
  return null;
}
function corridorCost(m, a, b) {
  const C = m.cols, isCorr = k => m.grid[k] === BUILT && m.room[k] < 0;
  return (x, y) => {
    const k = y * C + x, r = m.room[k];
    if (r === a || r === b) return 1;
    if (r >= 0) return 40;
    if (m.grid[k] === BUILT) return 0.7;
    if (m.grid[k] === CAVE) return m.wet && m.wet[k] ? 8 : 0.8;
    let c = 1.3;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const rr = m.room[k + j * C + i];
      if (rr >= 0) c += (rr === a || rr === b) ? ((i === 0 || j === 0) ? 3 : 0) : 12;
    }
    if (isCorr(k + 1) || isCorr(k - 1) || isCorr(k + C) || isCorr(k - C)) c += 1.5;
    return c;
  };
}
function carvePath(m, path) { for (const [x, y] of path) { const k = y * m.cols + x; if (m.grid[k] === ROCK) m.grid[k] = BUILT; } }

// ---------- Ovet ----------
// Ovi syntyy, kun käytävä tulee suorakaidehuoneeseen kohtisuoraan (käytävän sivuilla kalliota).
function findDoors(m, rng) {
  const seen = new Set();
  for (const r of m.rooms) {
    if (r.shape !== 'rect' || r.corridor) continue;
    for (const [x, y] of r.cells) for (let d = 0; d < 4; d++) {
      const dx = DX4[d], dy = DY4[d], ox = x + dx, oy = y + dy;
      if (!inb(m, ox, oy)) continue;
      const ok = oy * m.cols + ox;
      if (m.grid[ok] !== BUILT || m.room[ok] >= 0) continue;
      const px = dy !== 0 ? 1 : 0, py = dx !== 0 ? 1 : 0;
      if (get(m, ox + px, oy + py) !== ROCK || get(m, ox - px, oy - py) !== ROCK) continue;
      const key = `${x},${y},${d}`; if (seen.has(key)) continue; seen.add(key);
      const t = rng.f();
      m.doors.push({ rx: x, ry: y, dx, dy, type: r.cell ? (t < 0.85 ? 'door' : 'open') : t < 0.12 ? 'secret' : t < 0.75 ? 'door' : 'open' });
    }
  }
}

// ---------- Portaat ----------
function addStairs(m, rng, count) {
  const cands = m.rooms.filter(r => r.shape === 'rect' && r.w >= 3 && r.h >= 3 && !r.anchor && !r.cell && !r.corridor).slice();
  for (let i = cands.length - 1; i > 0; i--) { const j = Math.floor(rng.f() * (i + 1)); [cands[i], cands[j]] = [cands[j], cands[i]]; }
  const doorCells = new Set(m.doors.map(d => d.rx + ',' + d.ry)), before = m.stairs.length;
  for (const r of cands) {
    if (m.stairs.length - before >= count) break;
    const side = rng.ri(0, 3), atStart = rng.chance(0.5); let s;
    if (side < 2) { const yy = atStart ? r.y : r.y + r.h - 1, x0 = side === 0 ? r.x : r.x + r.w - 2; s = { x: x0, y: yy, w: 2, h: 1, dir: side === 0 ? 'w' : 'e' }; }
    else { const xx = atStart ? r.x : r.x + r.w - 1, y0 = side === 2 ? r.y : r.y + r.h - 2; s = { x: xx, y: y0, w: 1, h: 2, dir: side === 2 ? 'n' : 's' }; }
    let blocked = false;
    for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) if (doorCells.has(i + ',' + j)) blocked = true;
    if (!blocked) { s.room = r.id; s.goes = m.stairs.length === 0 ? 'up' : 'down'; m.stairs.push(s); }
  }
}

// ---------- Monikerroskarttojen portaat ----------
// Portaiden paikat arvotaan koko kartalle yhteisellä siemenellä, joten kerroksen oma siemen ei siirrä niitä.
// links[l] = portaat kerrosten l ja l+1 välillä. dir = laskeutumissuunta ylemmästä kerroksesta katsottuna.
const MAX_FLOORS = 7;
// Pääkerros (taso 0): suunnitelman main, muuten kapakan katutaso, laivan pääkansi tai ensimmäinen kerros.
// Taso: + ylöspäin, − alaspäin. Kerrosten järjestys taulukossa: suunta 'down' = ylhäältä alas, 'up' = alhaalta ylös.
function mainIndex(design) {
  const n = design.floors.length;
  if (Number.isInteger(design.main) && design.main >= 0 && design.main < n) return design.main;
  const g = design.floors.findIndex(f => harborRole(f) === 'ground'); if (g >= 0) return g;
  const s = design.floors.findIndex(f => f.type === 'ship' && f.deck === 'deck'); if (s >= 0) return s;
  return 0;
}
const levelOf = (design, i) => design.direction === 'up' ? i - mainIndex(design) : mainIndex(design) - i;
const indexAtLevel = (design, lv) => { const i = design.direction === 'up' ? mainIndex(design) + lv : mainIndex(design) - lv; return i >= 0 && i < design.floors.length ? i : -1; };
const topLevel = design => design.floors.reduce((a, _, i) => Math.max(a, levelOf(design, i)), -Infinity);
const REV_DIR = { n: 's', s: 'n', e: 'w', w: 'e' };
// Portaiden uudelleensijoitus: paikat, joissa portaat osuivat jonkin kerroksen seinään (designLinks asettaa).
let STAIR_AVOID = null, LINKS_OVERRIDE = null, STAIR_GUARD = null;
const avoidOk = s => (!STAIR_GUARD || STAIR_GUARD(s)) && (!STAIR_AVOID || !STAIR_AVOID.some(r => s.x < r.x + r.w + 1 && r.x < s.x + s.w + 1 && s.y < r.y + r.h + 1 && r.y < s.y + s.h + 1));
function planStairs(cols, rows, floorCount, perLink, seed, fits0 = () => true, spiral = false) {
  const fits = s => avoidOk(s) && fits0(s);
  // spiral: tornin ja päälinnan kierreportaat (2×2 ruutua)
  const mk = (x, y, horiz, back, l) => spiral ? { x, y, w: 2, h: 2, dir: horiz ? (back ? 'w' : 'e') : (back ? 'n' : 's'), link: l, spiral: true }
    : { x, y, w: horiz ? 2 : 1, h: horiz ? 1 : 2, dir: horiz ? (back ? 'w' : 'e') : (back ? 'n' : 's'), link: l };
  const rng = makeRng((seed ^ 0x51a1c0de) >>> 0), placed = [], links = [];
  for (let l = 0; l < floorCount - 1; l++) {
    const list = [];
    for (let k = 0; k < perLink; k++) {
      // Väljä väli ensin; jos tila loppuu, väliä pienennetään, jotta jokainen kerrosväli saa portaat.
      for (let at = 0; at < 1500; at++) {
        const horiz = rng.f() < 0.5, back = rng.f() < 0.5, minD = Math.max(3, 11 - Math.floor(at / 150) * 2);
        const x = rng.ri(6, cols - 8), y = rng.ri(6, rows - 8);
        const s = mk(x, y, horiz, back, l);
        if (!fits(s) || placed.some(p => Math.hypot(p.x - x, p.y - y) < minD)) continue;
        placed.push(s); list.push(s); break;
      }
    }
    // Ahdas tila (pieni päälinna, monta kerrosta): vähintään yhdet portaat, kunhan ne eivät ole päällekkäin
    for (let at = 0; at < 3000 && !list.length; at++) {
      const horiz = rng.f() < 0.5, back = rng.f() < 0.5, x = rng.ri(6, cols - 8), y = rng.ri(6, rows - 8);
      const s = mk(x, y, horiz, back, l);
      if (!fits(s) || placed.some(p => x < p.x + p.w + 1 && p.x < x + s.w + 1 && y < p.y + p.h + 1 && p.y < y + s.h + 1)) continue;
      placed.push(s); list.push(s);
    }
    links.push(list);
  }
  return links;
}
// Tornin/päälinnan pohja suunnitelmassa: linnoituksen yläkerrokset (torni-tyyppi) ovat päälinnan kerroksia.
function designTower(design, seed) {
  const [cols, rows] = designDims(design);
  { const ff = design.floors.find(f => f.type === 'fortress'); if (ff) return triStep(design, fortressPlan(cols, rows, seed, ff.fortShape, ff.wallTowers, ff.keepShape).keep); }
  { const q = ruinTower(design); if (q) return q; }
  { const tf = design.floors.find(f => f.type === 'tower'); if (tf) return triStep(design, towerShape(cols, rows, seed, tf.towerShape)); }
  return null;
}
// Koko suunnitelman portaat. Jos jokin kerros on torni tai linnoitus, portaat sijoitetaan tornin/päälinnan sisälle.
// Eri tyyppisten kerrosten pinossa portaat tarkistetaan rakentamalla kerrokset: jos portaat osuvat jonkin kerroksen
// seinään, paikka kielletään ja portaat sijoitetaan uudelleen (enintään 6 kierrosta). Saman tyypin pinot eivät tarvitse tätä.
const linksCache = new Map();
const COMPAT_STACKS = [['fortress', 'tower']];
function mixedStack(design) {
  const ts = [...new Set(design.floors.map(f => f.type))];
  return ts.length > 1 && !COMPAT_STACKS.some(c => ts.every(t => c.includes(t)));
}
const stairHitsWall = (m, q) => { if (!m.classify) return false;
  for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4; b++) { const c = m.classify(q.x + 0.05 + (q.w - 0.1) * a / 4, q.y + 0.05 + (q.h - 0.1) * b / 4); if (c === M_MASONRY || c === 0) return true; }
  return false; };
function designLinks(design) {
  if (LINKS_OVERRIDE) return LINKS_OVERRIDE;
  if (design.floors.length < 2 || !mixedStack(design)) return rawDesignLinks(design);
  const key = JSON.stringify({ ...design, title: undefined, current: undefined, floors: design.floors.map(f => ({ ...f, name: undefined, roomDice: undefined, furnEdits: undefined, clutEdits: undefined, doorEdits: undefined })) });
  if (linksCache.has(key)) return linksCache.get(key);
  // Tornin tai linnoituksen muurit tunnetaan jo suunnitelmasta: portaat eivät saa osua niihin.
  const [cols, rows] = designDims(design), ff = design.floors.find(f => f.type === 'fortress');
  const F = ff ? fortressPlan(cols, rows, design.stairSeed, ff.fortShape, ff.wallTowers, ff.keepShape) : null, T = designTower(design, design.stairSeed);
  const ringHit = (K, x, y, pad) => { const d = towerDist(K, x, y); return d > K.ri - 0.3 && d < K.R + pad; };
  const towerLink = l => [design.floors[l], design.floors[l + 1]].some(f => f && f.type === 'tower');
  const guard = (T || F) ? st => {
    // Tornikerroksessa portaat tornin sisälle (ulkona on kalliota tai ilmaa)
    if (T && st.link != null && towerLink(st.link)) { for (let j = st.y; j < st.y + st.h; j++) for (let i = st.x; i < st.x + st.w; i++) if (towerDist(T, i + 0.5, j + 0.5) > T.ri - 1.3) return false; }
    for (let j = st.y; j < st.y + st.h; j++) for (let i = st.x; i < st.x + st.w; i++) for (const [a, b] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9], [0.5, 0.5]]) {
      const x = i + a, y = j + b;
      if (T && ringHit(T, x, y, 0.8)) return false;
      if (F && (F.towers.some(K => towerDist(K, x, y) < K.R + 0.8) || Math.abs(sdPoly(F.poly, x, y)) < F.t / 2 + 0.8)) return false;
    }
    return true;
  } : null;
  // Vaihtoehdot arvioidaan rakentamalla kerrokset: puuttuvat portaat ovat pahempi vika kuin seinään osuvat.
  const evaluate = links => {
    const bad = [];
    LINKS_OVERRIDE = links;
    try {
      for (let i = 0; i < design.floors.length; i++) {
        const m = buildMap(floorOptions(design, i));
        for (const q of m.stairs) if (stairHitsWall(m, q)) bad.push({ x: q.x, y: q.y, w: q.w, h: q.h });
      }
    } finally { LINKS_OVERRIDE = null; }
    const missing = links.filter(l => !l.length).length;
    return { bad, score: missing * 100 + bad.length };
  };
  const plan = (g, avoid) => { STAIR_GUARD = g; STAIR_AVOID = avoid; try { return rawDesignLinks(design); } finally { STAIR_GUARD = null; STAIR_AVOID = null; } };
  let best = null;
  const consider = links => { const e = evaluate(links); if (!best || e.score < best.score) best = { links, ...e }; return e; };
  // Ensin siirretään seinään osuneet portaat pois (kielletyt paikat), sitten kokeillaan tornin/muurien suojaa.
  for (const gd of guard ? [null, guard] : [null]) {
    const avoid = [];
    let e = consider(plan(gd, null));
    for (let it = 0; it < 10 && e.bad.length && best.score > 0; it++) { avoid.push(...e.bad); e = consider(plan(gd, avoid.slice())); }
    if (best.score === 0) break;
  }
  const links = best.links;
  if (linksCache.size > 30) linksCache.clear();
  linksCache.set(key, links);
  return links;
}
// Ilman portaita jääneet kerrosvälit: käydään kaikki paikat läpi. Vain viereisten kerrosvälien portaat
// ovat samassa kerroksessa, joten muiden kanssa paikka saa olla sama. tries: [ehto, väli, kierreportaat?].
function fillEmptyLinks(links, cols, rows, seed, tries) {
  const rng = makeRng((seed ^ 0x3e7711) >>> 0);
  for (let l = 0; l < links.length; l++) {
    if (links[l].length) continue;
    const near = [...(links[l - 1] ?? []), ...(links[l + 1] ?? [])];
    for (const [fits, gap, spiral] of tries) {
      if (links[l].length) break;
      const list = [];
      for (let y = 6; y <= rows - 8; y++) for (let x = 6; x <= cols - 8; x++) for (const dir of spiral ? ['s'] : ['s', 'e']) {
        const s = { x, y, w: spiral || dir === 'e' ? 2 : 1, h: spiral || dir === 's' ? 2 : 1, dir, link: l, ...(spiral ? { spiral: true } : {}) };
        if (near.some(p => x < p.x + p.w + gap && p.x < x + s.w + gap && y < p.y + p.h + gap && p.y < y + s.h + gap)) continue;
        if (avoidOk(s) && fits(s)) list.push(s);
      }
      if (list.length) links[l] = [rng.pick(list)];
    }
  }
  return links;
}
function rawDesignLinks(design) {
  const links = encounterLinks(design, baseDesignLinks(design)), [cols, rows] = designDims(design);
  return links.length && design.floors.some((f, i) => f.type === 'barrow' && levelOf(design, i) < 0) ? barrowChain(design, links.slice(), cols, rows) : links;
}
// Kohtaamisen portaat (caveStairs; vanhat kartat ennallaan): luolasta, tornista tai rauniosta, ulkoa vain jos muuta ei ole. Paikat haetaan valmiista
// kartasta, joten portaat eivät siirrä maastoa (s.fixed). Ylöspäin pääsee tornin yläkertaan, joka on samassa kohdassa kuin raunio.
const encCache = new Map();
const encFloor = design => design.floors.length > 1 ? design.floors.findIndex(f => f.type === 'encounter' && f.caveStairs) : -1;
const towerAbove = (design, l) => design.floors.some((f, i) => f.type === 'tower' && levelOf(design, i) > levelOf(design, l));
function encPlan(design, l) {
  const key = JSON.stringify([design.floors[l], design.size, design.terrain, design.season, design.direction, design.floors.map(f => f.type), l, design.main]); if (encCache.has(key)) return encCache.get(key);
  const was = LINKS_OVERRIDE; let m; LINKS_OVERRIDE = design.floors.slice(1).map(() => []);
  try { const o = floorOptions(design, l), [C, R] = o.dims || SIZES[o.size]; m = makeMap(C, R); genEncounter(m, makeRng(o.seed), o); } finally { LINKS_OVERRIDE = was; }
  if (encCache.size > 20) encCache.clear(); encCache.set(key, m); return m;
}
function ruinTower(design) {
  const l = encFloor(design); if (l < 0 || !towerAbove(design, l)) return null;
  const q = encPlan(design, l).encRuins.filter(r => r.round).sort((a, b) => b.ri - a.ri)[0]; return q ? { shape: 'round', cx: q.x, cy: q.y, ri: q.ri, R: q.ri + q.t, t: q.t, ox: 0, oy: 0 } : null;
}
function encounterLinks(design, links) {
  const l = encFloor(design); if (l < 0) return links;
  const m = encPlan(design, l), [C, R] = designDims(design), T = ruinTower(design), rng = makeRng((design.stairSeed ^ 0xca5e) >>> 0), out = links.slice(), lvl = i => levelOf(design, i), n = design.floors.length, far = (s, x, y) => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y);
  const corners = (s, ok) => [0, 0.5, 1].every(a => [0, 0.5, 1].every(b => ok(s.x + s.w * a, s.y + s.h * b))), hits = (s, p, gap) => s.x < p.x + p.w + gap && p.x < s.x + s.w + gap && s.y < p.y + p.h + gap && p.y < s.y + s.h + gap;
  const sdRuin = (q, x, y) => q.round ? Math.hypot(x - q.x, y - q.y) - q.ri : Math.max(q.x0 - x, x - q.x0 - q.w, q.y0 - y, y - q.y0 - q.h);
  const spots = (k, spiral, ok, cost = () => 0) => { const list = []; for (let y = 2; y <= R - 4; y++) for (let x = 2; x <= C - 4; x++) for (const dir of spiral ? ['s'] : ['s', 'n', 'e', 'w']) {
    const flat = dir === 'e' || dir === 'w', s = { x, y, w: spiral || flat ? 2 : 1, h: spiral || !flat ? 2 : 1, dir, link: k, fixed: true, ...(spiral ? { spiral: true } : {}) }; if (!avoidOk(s) || !ok(s)) continue;
    const edge = Math.min(x, y, C - x - s.w, R - y - s.h); list.push([(edge < 6 ? 6 - edge : 0) + cost(s) + rng.f(), s]); } return list.sort((a, b) => a[0] - b[0]).map(a => a[1]); };   // alakerrassa pitää olla tilaa reunaan
  const inCave = s => corners(s, (x, y) => m.encCave.cave(x, y) < -0.35 && m.encCave.rock(x, y) < -0.5) && m.encCave.chambers.some(q => far(s, q.x, q.y) < q.r - 0.9);
  const inRuin = s => m.encRuins.some(q => corners(s, (x, y) => sdRuin(q, x, y) < -0.1)) && !m.openings.some(o => far(s, o.x, o.y) < 1.5);
  const wet = (x, y) => m.streamDist ? m.streamDist(x, y) : 9, inOpen = s => s.x > 3 && s.y > 3 && corners(s, (x, y) => m.classify(x, y) === M_GROUND && wet(x, y) > 1 && m.roadDist(x, y) > 0.8) && !(m.cliff && m.cliff(s.x + 1, s.y + 1) < 2.5) && !m.encRuins.some(q => far(s, q.x, q.y) < q.ext + 1.8) && !m.features.some(f => f.prop && far(s, f.x, f.y) < (f.r ?? 1) + 1.8);
  // Kerrosvälit kohtaamisesta poispäin: ylös tornissa, alas luolasta ja rauniosta
  for (const step of [1, -1]) for (let i = l; ;) {
    const next = [i - 1, i + 1].find(q => q >= 0 && q < n && lvl(q) === lvl(i) + step); if (next === undefined) break;
    const k = Math.min(i, next), near = [...(k ? out[k - 1] : []), ...(out[k + 1] ?? [])].filter(s => s.fixed), up = step > 0 && T && design.floors[next].type === 'tower', want = up ? 1 : design.stairsPerLink || 1, got = [];
    if (i !== l && !(up && design.floors[i].type === 'tower')) break;
    const lists = up ? [spots(k, true, s => corners(s, (x, y) => Math.hypot(x - T.cx, y - T.cy) < T.ri - 0.1))]
      : [step < 0 && m.encCave ? spots(k, false, inCave, s => far(s, m.encCave.chambers[0].x, m.encCave.chambers[0].y) < m.encCave.chambers[0].r ? 0.5 : 0) : [], spots(k, false, inRuin, s => m.encRuins.some(q => q.round && far(s, q.x, q.y) < q.ri) ? 0 : 1)];
    const take = (list, gap) => { const s = got.length < want && list.find(s => !near.some(p => hits(s, p, Math.min(gap, 0.5))) && !got.some(p => hits(s, p, gap))); if (s) got.push(s); };
    for (const gap of [3, 1]) for (let a = 0; a < want; a++) for (const list of lists) take(list, gap); if (!up && got.length < want) { const list = spots(k, false, inOpen); for (let a = got.length; a < want; a++) take(list, 3); }
    if (got.length) out[k] = got; i = next;
  }
  return out;
}
function baseDesignLinks(design) {
  const [cols, rows] = designDims(design), n = design.floors.length;
  if (n < 2) return [];
  const T = designTower(design, design.stairSeed);
  { const TP = designTavernPlan(design, cols, rows); if (TP?.tav || TP?.roads) return harborStairs(design, cols, rows, TP); }
  if (design.floors.some(f => f.type === 'ship')) {
    // Peräkannelle portaat peräkastellin sisältä, muuten avokannelta (luukku)
    const S = shipPlan(cols, rows, design.stairSeed), kinds = design.floors.map((f, i) => shipDeckKind(f.deck, levelOf(design, i)));
    // Kahden kannenalaisen kerroksen välillä portaat voivat olla missä tahansa rungon sisällä.
    const fUp = shipFits(S, true), fDown = shipFits(S, false), fAny = shipFits(S, 'any');
    const pick = l => kinds[l] === 'castle' || kinds[l + 1] === 'castle' ? fUp : kinds[l] === 'deck' || kinds[l + 1] === 'deck' ? fDown : fAny;
    const inHull = st => pick(st.link)(st);
    const L = design.shipStairs === 'random' ? planStairs(cols, rows, n, design.stairsPerLink, design.stairSeed, inHull) : shipEndStairs(S, kinds, design.stairSeed, pick);
    return fillEmptyLinks(L, cols, rows, design.stairSeed, [[inHull, 1, false], [inHull, 0, false]]);
  }
  // Sekoitus erillään: portaat vain rakennetulle puolelle (ellei valittu "missä tahansa")
  const builtOnly = f => f && f.type === 'mixed' && (f.mixLayout ?? 'split') === 'split' && (f.mixStairs ?? 'built') === 'built';
  const Z = design.floors.some(builtOnly) ? mixZone({ cols, rows }, design.stairSeed) : null;
  const KP = design.floors.some(f => f.type === 'camp') ? campPlan(cols, rows, design.stairSeed) : null;
  const TPL = design.floors.some(f => f.type === 'temple') ? templePlan(cols, rows, design.stairSeed, templeShapeOf(design)) : null;
  if (TPL) {
    const inVestry = s => TPL.vestries.some(v => s.x >= v.x + 1 && s.y >= v.y && s.x + s.w <= v.x + v.w - 1 && s.y + s.h <= v.y + v.h - 1);
    return fillEmptyLinks(planStairs(cols, rows, n, design.stairsPerLink, design.stairSeed, inVestry), cols, rows, design.stairSeed, [[inVestry, 1, false], [inVestry, 0, false]]);
  }
  const BF = !T && !Z && !KP && design.floors.some(f => f.type === 'barrow') && barrowTop(design);
  if (BF) {   // hautakumpu: portaat pääkammiosta, muut kerrosvälit vapaita
    const BP = barrowPlan(cols, rows, design.stairSeed, BF.barrowShape, BF.density), ok = s => ![s.link, s.link + 1].some(k => design.floors[k]?.type === 'barrow' && levelOf(design, k) >= 0) || barrowStairOk(BP, s);
    return fillEmptyLinks(planStairs(cols, rows, n, design.stairsPerLink, design.stairSeed, ok), cols, rows, design.stairSeed, [[ok, 1, false], [ok, 0, false]]);
  }
  const TL = l => [design.floors[l], design.floors[l + 1]].some(f => f && (f.type === 'tower' || f.type === 'fortress'));
  const fits = T || Z || KP ? s => {
    if (KP) { const x = s.x + s.w / 2, y = s.y + s.h / 2;
      if (sdPoly(KP.poly, x, y) > -6 || Math.hypot(x - KP.cx, y - KP.cy) < KP.plazaR + 4.5 || KP.paths.some(p => polyDist(p.pts, x, y) < p.hw + 4)) return false; }
    // Tornin sisälle vain kerrosvälit, joissa on torni- tai linnoituskerros (esim. linnoituksen alla olevat luolastot ovat vapaita)
    if (T && TL(s.link)) for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) if (towerDist(T, i + 0.5, j + 0.5) > (T.minRi ?? T.ri) - 1.3) return false;
    if (Z && (builtOnly(design.floors[s.link]) || builtOnly(design.floors[s.link + 1])) && !Z.hall(s.x - 3, s.y - 3, s.w + 6, s.h + 6)) return false;
    return true;
  } : undefined;
  const links = planStairs(cols, rows, n, design.stairsPerLink, design.stairSeed, fits, !!T);
  if (!T && links.some(l => !l.length)) {
    // Kerrosväli, jossa ei ole leiriä eikä sekakarttaa, on vapaa; ahtaassa leirissä riittää pienempi väljyys
    const both = s => [design.floors[s.link], design.floors[s.link + 1]];
    const free = s => both(s).every(f => ['dungeon', 'cave', 'sewer', 'mine'].includes(f.type));
    const camp = s => { if (!KP || !both(s).some(f => f.type === 'camp')) return false;
      const x = s.x + s.w / 2, y = s.y + s.h / 2;
      return sdPoly(KP.poly, x, y) < -3 && Math.hypot(x - KP.cx, y - KP.cy) > KP.plazaR + 2 && KP.paths.every(p => polyDist(p.pts, x, y) > p.hw + 1.5); };
    fillEmptyLinks(links, cols, rows, design.stairSeed, [[fits ?? free, 1, false], [free, 1, false], [camp, 1, false], [fits ?? free, 0, false]]);
  }
  if (T && links.some(l => !l.length)) {
    const ff = design.floors.find(f => f.type === 'fortress'), F = ff ? fortressPlan(cols, rows, design.stairSeed, ff.fortShape, ff.wallTowers, ff.keepShape) : null;
    // Linnoituksen ja luolaston väli: portaat voivat olla myös pihalla
    const yard = s => {
      if (!F || [design.floors[s.link], design.floors[s.link + 1]].some(f => f.type === 'tower')) return false;
      for (const x of [s.x, s.x + s.w / 2, s.x + s.w]) for (const y of [s.y, s.y + s.h / 2, s.y + s.h])
        if (sdPoly(F.poly, x, y) > -(F.t / 2 + 1.5) || towerDist(T, x, y) < T.R + 1.5 || F.towers.some(K => towerDist(K, x, y) < K.R + 1.5)) return false;
      return true;
    };
    fillEmptyLinks(links, cols, rows, design.stairSeed, [[fits, 1, true], [yard, 1, false], [fits, 0, true]]);
    // Hyvin pieni torni: portaat vuorotellen kahdessa vierekkäisessä paikassa
    if (links.some((l, i) => !l.length && TL(i))) {
      const spots = [];
      for (let y = 1; y < rows - 2; y++) for (let x = 1; x < cols - 2; x++) {
        let ok = avoidOk({ x, y, w: 2, h: 2 });
        for (const a of [0, 1, 2]) for (const b of [0, 1, 2]) if (towerDist(T, x + a, y + b) > (T.minRi ?? T.ri) - 0.1) ok = false;
        if (ok) spots.push({ x, y });
      }
      let pair = null, far = 0;
      for (const a of spots) for (const b of spots) { const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y); if ((dx >= 2 || dy >= 2) && dx + dy > far) { far = dx + dy; pair = [a, b]; } }
      if (pair) links.forEach((l, i) => { if (TL(i)) links[i] = [{ ...pair[i % 2], w: 2, h: 2, dir: i % 2 ? 'n' : 's', link: i, spiral: true }]; });
    }
  }
  const fi = fortWalkLevel(design);
  if (fi >= 0) { const ai = indexAtLevel(design, levelOf(design, fi) + 1), l = Math.min(fi, ai); if (links[l]) links[l] = links[l].concat(wallTowerStairs(fortWalkPlan(design, ai), l)); }
  return links;
}
// Linnoituksen muurinharja: kerros i on suoraan linnoituskerroksen yläpuolella (suunta ylöspäin). Palauttaa linnoituksen pohjan.
function fortWalkLevel(design) {
  if (design.floors.length < 2) return -1;
  const fi = design.floors.findIndex(f => f.type === 'fortress'); if (fi < 0) return -1;
  const ai = indexAtLevel(design, levelOf(design, fi) + 1);
  return ai >= 0 && design.floors[ai].type === 'tower' ? fi : -1;
}
function fortWalkPlan(design, i) {
  const fi = fortWalkLevel(design); if (fi < 0 || i !== indexAtLevel(design, levelOf(design, fi) + 1)) return null;
  const [cols, rows] = designDims(design), ff = design.floors[fi];
  return fortressPlan(cols, rows, design.stairSeed, ff.fortShape, ff.wallTowers, ff.keepShape);
}
// Kierreportaat muuritorneihin (2×2 ruutua tornin keskellä), jos ne mahtuvat.
function wallTowerStairs(F, link) {
  const out = [];
  for (const T of F.towers) {
    let best = null, bd = Infinity;
    for (let y = Math.floor(T.cy) - 2; y <= Math.floor(T.cy); y++) for (let x = Math.floor(T.cx) - 2; x <= Math.floor(T.cx); x++) {
      let ok = true;
      for (const [a, b] of [[0.5, 0.5], [1.5, 0.5], [0.5, 1.5], [1.5, 1.5]]) if (towerDist(T, x + a, y + b) > T.ri - 0.2) ok = false;
      for (const [a, b] of [[0, 0], [2, 0], [0, 2], [2, 2], [1, 0], [0, 1], [2, 1], [1, 2]]) if (towerDist(T, x + a, y + b) > T.ri - 0.02) ok = false;
      // Muuritorni kiinni päälinnassa: portaat eivät saa osua päälinnan muuriin
      if (F.keep) for (const a of [0, 0.5, 1, 1.5, 2]) for (const b of [0, 0.5, 1, 1.5, 2]) if (towerDist(F.keep, x + a, y + b) < F.keep.R + 0.05) ok = false;
      const d = Math.hypot(x + 1 - T.cx, y + 1 - T.cy);
      if (ok && d < bd) { bd = d; best = [x, y]; }
    }
    if (!best) continue;
    const ang = Math.atan2(F.cy - T.cy, F.cx - T.cx), dir = Math.abs(Math.cos(ang)) > Math.abs(Math.sin(ang)) ? (Math.cos(ang) > 0 ? 'e' : 'w') : (Math.sin(ang) > 0 ? 's' : 'n');
    out.push({ x: best[0], y: best[1], w: 2, h: 2, dir, link, spiral: true, wallTower: true });
  }
  return out;
}
// Kerroksen i portaat (ankkurit). Nuoli osoittaa suuntaan, johon portaat vievät tästä kerroksesta pois.
// Itse siirretyt portaat (stairs.mjs). Kerrokset arvotaan alkuperäisillä portailla, joten kartat eivät muutu; portaat vaihdetaan vasta valmiiseen karttaan.
// Paikan pitää kelvata molemmissa kerroksissa, joten se tarkistetaan kummankin kartasta ilman portaiden muutoksia (bareFloor).
const bareCache = new Map(), finalCache = new Map();
const bareKey = design => JSON.stringify({ ...design, title: undefined, current: undefined, stairEdits: undefined, floors: design.floors.map(f => ({ ...f, name: undefined })) });
function bareFloor(design, i, key = bareKey(design)) {
  const k = `${i}|${key}`; if (bareCache.has(k)) return bareCache.get(k);
  const opt = floorOptions({ ...design, stairEdits: undefined }, i), m = planOf(buildMap(opt)), walls = foundryGeometryLocal(m, opt, 100).map(w => ({ door: ['door', 'secret', 'grate'].includes(w.type), c: w.c.map(v => v / 100) })), q = { m, walls };
  if (bareCache.size > 14) bareCache.clear(); bareCache.set(k, q); return q;
}
function stairOnFloor({ m, walls }, s) {
  const C = m.cols, x0 = s.x + 0.12, y0 = s.y + 0.12, x1 = s.x + s.w - 0.12, y1 = s.y + s.h - 0.12, over = (q, g = 0) => s.x < q.x + q.w + g - 0.01 && q.x < s.x + s.w + g - 0.01 && s.y < q.y + q.h + g - 0.01 && q.y < s.y + s.h + g - 0.01;
  if (s.x < 1 || s.y < 1 || s.x + s.w > C - 1 || s.y + s.h > m.rows - 1) return false;
  for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) { const k = j * C + i; if (![BUILT, CAVE, OUT].includes(m.grid[k]) || m.wet?.[k]) return false; }
  if (m.classify) for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4; b++) if (![1, 2, M_GROUND].includes(m.classify(x0 + (x1 - x0) * a / 4, y0 + (y1 - y0) * b / 4))) return false;
  if ((m.furniture ?? []).some(f => f.t !== 'rug' && over(f)) || (m.pillars ?? []).some(([x, y]) => over({ x: Math.floor(x), y: Math.floor(y), w: 1, h: 1 })) || m.stairs.some(q => q.link === undefined && over(q))) return false;
  if ([...(m.hidden?.traps ?? []), ...(m.hidden?.treasure ?? [])].some(t => over({ x: Math.floor(t.x), y: Math.floor(t.y), w: 1, h: 1 })) || (m.features ?? []).some(f => { const r = f.r ?? 0.5; return over({ x: f.x - r, y: f.y - r, w: 2 * r, h: 2 * r }); })) return false;
  // Yksikään seinä, este tai puu ei saa kulkea portaiden läpi, eikä ovi olla niissä kiinni
  return walls.every(({ door, c: [ax, ay, bx, by] }) => {
    if (door) { const mx = (ax + bx) / 2, my = (ay + by) / 2; if (Math.hypot(Math.max(s.x - mx, 0, mx - s.x - s.w), Math.max(s.y - my, 0, my - s.y - s.h)) < 0.6) return false; }
    let t0 = 0, t1 = 1; for (const [p, d, lo, hi] of [[ax, bx - ax, x0, x1], [ay, by - ay, y0, y1]]) { if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return true; } else { const u = (lo - p) / d, v = (hi - p) / d; t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v)); } } return t0 > t1;
  });
}
/** Mahtuuko porras (s.link) kumpaankin kerrokseen? others = muut portaat. */
function stairFits(design, s, others, key) {
  if (others.some(q => Math.abs(q.link - s.link) <= 1 && s.x < q.x + q.w && q.x < s.x + s.w && s.y < q.y + q.h && q.y < s.y + s.h)) return false;
  return [s.link, s.link + 1].every(i => stairOnFloor(bareFloor(design, i, key), s));
}
/** Lopulliset portaat kerrosväleittäin omien muutosten jälkeen. */
function finalLinks(design) {
  const raw = designLinks(design), e = design.stairEdits; if (!e || LINKS_OVERRIDE || e.sign !== stairSign(raw)) return raw;
  const key = bareKey(design), id = JSON.stringify(e) + key; if (finalCache.has(id)) return finalCache.get(id);
  const all = raw.flat(), by = new Map(all.map(s => [stairKey(s), s])), gone = new Set([...e.out, ...e.put.map(s => s.from)]), list = all.filter(s => !gone.has(stairKey(s)));
  e.put.forEach((p, n) => { const old = p.from && by.get(p.from); if ((p.from && !old) || p.l > raw.length - 1) return; const { l, ...q } = p, s = { ...q, link: l, put: n }; if (stairFits(design, s, list, key)) list.push(s); else if (old) list.push(old); });
  const out = raw.map((was, l) => { const now = list.filter(s => s.link === l); return now.length ? now : was; });   // kerrosten väliin jää aina portaat
  if (finalCache.size > 10) finalCache.clear(); finalCache.set(id, out); return out;
}
// Kerroksen muuttuneet portaat: gone = pois, put = tilalle
function floorStairEdits(design, i) {
  if (!design.stairEdits || LINKS_OVERRIDE) return null; const raw = designLinks(design), now = finalLinks(design);
  const upper = design.direction === 'up' ? 1 : 0, gone = [], put = [];
  for (const l of [i - 1, i]) { if (!raw[l]) continue; const top = i === l + upper; for (const s of raw[l]) if (!now[l].some(q => q.put === undefined && stairKey(q) === stairKey(s))) gone.push(stairKey(s)); for (const s of now[l]) if (s.put !== undefined) put.push({ x: s.x, y: s.y, w: s.w, h: s.h, link: l, dir: top ? s.dir : REV_DIR[s.dir], goes: top ? 'down' : 'up', ...(s.spiral ? { spiral: true } : {}) }); }
  return gone.length || put.length ? { gone, put } : null;
}
function changeStairs(m, e) {
  if (!e) return; const gone = new Set(e.gone); m.stairs = [...m.stairs.filter(s => s.link === undefined || !gone.has(stairKey(s))), ...e.put.map(s => ({ ...s }))];
  const on = ([i, j]) => e.put.some(s => i >= s.x && i < s.x + s.w && j >= s.y && j < s.y + s.h);
  if (m.cover) m.cover = m.cover.filter(f => !f.cells.some(on)); if (m.difficult) m.difficult = m.difficult.map(f => f.cells.some(on) ? { ...f, cells: f.cells.filter(c => !on(c)) } : f).filter(f => f.cells.length);
  if (m.rough) for (const s of e.put) for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) m.rough[j * m.cols + i] = 0;
  if (m.rubble) m.rubble = m.rubble.filter(b => !e.put.some(s => b.x > s.x - b.r && b.x < s.x + s.w + b.r && b.y > s.y - b.r && b.y < s.y + s.h + b.r));
}
function floorAnchors(design, i) {
  const up = design.direction === 'up';
  const links = designLinks(design);
  const out = [];
  links.forEach((list, l) => {
    if (l !== i && l !== i - 1) return;
    const upper = up ? l + 1 : l;
    for (const s of list) out.push({ ...s, dir: i === upper ? s.dir : REV_DIR[s.dir], goes: i === upper ? 'down' : 'up' });
  });
  return out;
}
// Kerroksen sisäänkäynti: luolasto none/stairs/gate, luola ja sekoitus none/edge. Oletus: 1. kerros kyllä, muut ei.
const ACCESS_OK = { dungeon: ['none', 'stairs', 'gate'], cave: ['none', 'edge'], mixed: ['none', 'edge'], mine: ['none', 'edge'] };
function floorAccess(f, isMain) {
  const ok = ACCESS_OK[f.type]; if (!ok) return null;
  let a = f.access ?? (isMain ? (f.type === 'dungeon' ? (f.entry === 'gate' ? 'gate' : 'stairs') : 'edge') : 'none');
  if (!ok.includes(a)) a = a === 'none' ? 'none' : f.type === 'dungeon' ? 'stairs' : 'edge';
  return a;
}
// Yhden kerroksen generointiasetukset koko kartan suunnitelmasta.
// Vuorokaudenaika ohjaa asukkaita ja scenen valoisuutta. Vanhoissa kartoissa on vain dark-valinta: pimeä ulkokartta = yö.
// Maan alla (luolasto, luola, sekoitus, luolaan rakennettu temppeli) on aina pimeää.
const TIMES = ['day', 'evening', 'night'];
const templeSiteOf = (site, seed) => site === 'random' ? (makeRng((seed ^ 0x7c4e) >>> 0).f() < 0.35 ? 'cave' : 'ground') : site;
function underground(design) {
  const f = design.floors[mainIndex(design)] ?? design.floors[0];
  return ['dungeon', 'cave', 'mixed', 'sewer', 'mine'].includes(f.type) || (f.type === 'temple' && templeSiteOf(f.templeSite ?? design.templeSite, design.floors.length > 1 ? design.stairSeed : f.seed) === 'cave');
}
const timeOf = design => TIMES.includes(design.time) ? design.time : design.dark && !underground(design) ? 'night' : 'day';
const darknessOf = design => underground(design) ? 1 : { day: 0, evening: 0.5, night: 1 }[timeOf(design)];
function floorOptions(design, i) {
  const multi = design.floors.length > 1, [cols, rows] = designDims(design), side = harborSideOf(design);
  let f = design.floors[i];
  // Kapakan yläkerta ja kellari seuraavat katutason tyyppiä (satama tai kylä).
  if (multi && TAVERN_TYPES.includes(f.type) && harborRole(f) !== 'ground') { const g = design.floors.find(x => TAVERN_TYPES.includes(x.type) && harborRole(x) === 'ground'); if (g && g.type !== f.type) f = { ...f, type: g.type }; }
  const lv = multi ? levelOf(design, i) : 0, isTop = multi && lv > 0 && lv === topLevel(design);
  const acc = floorAccess(f, lv === 0 && (f.type !== 'dungeon' || !multi || topLevel(design) === 0));
  return {
    ...design, ...f, ...(sketched(f) ? { type: sketchType(f.sketch, f.type), sketchBase: f.type } : {}), condition: conditionOf(design, i), time: timeOf(design), darkness: darknessOf(design), floors: undefined, floorIndex: i, floorLevel: lv, floorName: f.name, multiFloor: multi,
    ruinTower: f.type === 'encounter' && !!f.caveStairs && towerAbove(design, i), anchors: multi ? floorAnchors(design, i) : [], stairChange: multi ? floorStairEdits(design, i) : null, entrance: acc ? acc !== 'none' : lv === 0 && !(multi && f.type === 'sewer' && topLevel(design) > 0), entry: acc === 'gate' ? 'gate' : acc ? 'stairs' : f.entry,
    zoneSeed: multi ? design.stairSeed : f.seed,
    battlements: !!f.battlements && f.type === 'tower' && (!multi || isTop),
    // Linnoituksen yläpuolinen kerros: muurinharja ja muuritornien katot (kierreportaat muuritorneista)
    fortWalk: fortWalkPlan(design, i),
    // Tornin ja linnoituksen pohja on kaikissa kerroksissa sama (pohjan siemen); yksikerroksisessa kerroksen oma siemen.
    tower: f.type === 'tower' ? stepTower(designTower(design, multi ? design.stairSeed : f.seed), multi ? Math.max(0, f.battlements && isTop ? lv - 1 : lv) : 0) : null,
    ship: f.type === 'ship' ? shipPlan(cols, rows, multi ? design.stairSeed : f.seed) : null,
    fortress: f.type === 'fortress' ? fortressPlan(cols, rows, multi ? design.stairSeed : f.seed, f.fortShape, f.wallTowers, f.keepShape) : null,
    camp: f.type === 'camp' ? campPlan(cols, rows, multi ? design.stairSeed : f.seed) : null,
    temple: f.type === 'temple' ? templePlan(cols, rows, multi ? design.stairSeed : f.seed, templeShapeOf(design)) : null,
    barrow: f.type === 'barrow' ? (lv < 0 ? null : barrowPlan(cols, rows, multi ? design.stairSeed : f.seed, (multi ? barrowTop(design) : f).barrowShape, (multi ? barrowTop(design) : f).density)) : null,
    templeRole: f.type === 'temple' ? (multi ? templeRole(design, i) : 'hall') : undefined,
    harbor: f.type === 'harbor' ? (multi && designTavernPlan(design, cols, rows)?.Q ? designTavernPlan(design, cols, rows) : harborPlan(cols, rows, multi ? design.stairSeed : f.seed, design.tavernShape)) : null,
    village: f.type === 'village' ? (multi && designTavernPlan(design, cols, rows)?.hub ? designTavernPlan(design, cols, rows) : villagePlan(cols, rows, multi ? design.stairSeed : f.seed, f.density, design.tavernShape)) : null,
    city: f.type === 'city' ? (multi && designTavernPlan(design, cols, rows)?.city ? designTavernPlan(design, cols, rows) : cityPlan(cols, rows, multi ? design.stairSeed : f.seed, f.density, design.tavernShape, f.river, f.riverLife, f.cityMark, f.cityStreets)) : null,
    inn: f.type === 'inn' ? (multi && designTavernPlan(design, cols, rows)?.inn ? designTavernPlan(design, cols, rows) : innPlan(cols, rows, multi ? design.stairSeed : f.seed, f.innShape, design.tavernShape)) : null,
    mansion: f.type === 'mansion' ? (multi && designTavernPlan(design, cols, rows)?.mansion ? designTavernPlan(design, cols, rows) : mansionPlan(cols, rows, multi ? design.stairSeed : f.seed)) : null,
    castle: f.type === 'castle' ? (multi && designTavernPlan(design, cols, rows)?.castle ? designTavernPlan(design, cols, rows) : castlePlan(cols, rows, multi ? design.stairSeed : f.seed, castleMoatOf(f), castleKeepOf(f))) : null,
    part: harborRole(f) ?? undefined,
    groundSeed: f.type === 'harbor' ? design.floors.find(x => harborRole(x) === 'ground')?.seed : undefined,
    hasAttic: TAVERN_TYPES.includes(f.type) && design.floors.some(x => harborRole(x) === 'attic'),
    outside: TAVERN_TYPES.includes(f.type) ? ({ attic: 'air', upper: 'air', cellar: 'rock' })[harborRole(f)] ?? 'ground' : lv === 0 ? 'ground' : lv > 0 ? 'air' : 'rock',
    areaTitle: design.title, hideTitle: design.showTitle === false,
    title: design.showTitle === false ? '' : multi ? [design.title, f.name].filter(Boolean).join(' – ') : design.title,
    orient: side, dims: [cols, rows],
  };
}
// Sataman vesi muulla kuin alareunalla: koko kerrospino tehdään "vesi alhaalla" -kehyksessä ja käännetään.
const HARBOR_SIDES = ['bottom', 'top', 'left', 'right'];
function harborSideOf(design) {
  const hf = design.floors.find(f => f.type === 'harbor' && harborRole(f) === 'ground') || design.floors.find(f => f.type === 'harbor');
  const v = hf?.harborSide ?? 'bottom';
  if (v !== 'random') return HARBOR_SIDES.includes(v) ? v : 'bottom';
  return HARBOR_SIDES[makeRng(((design.floors.length > 1 ? design.stairSeed : hf.seed) ^ 0x51de5) >>> 0).ri(0, 3)];
}
function designDims(design) { const [c, r] = SIZES[design.size], sd = harborSideOf(design); return sd === 'left' || sd === 'right' ? [r, c] : [c, r]; }
// Paikallinen (vesi alhaalla, Cl × Rl) → maailma
function orientXf(side, Cl, Rl) {
  const p = side === 'top' ? (u, v) => [Cl - u, Rl - v] : side === 'left' ? (u, v) => [Rl - v, u] : side === 'right' ? (u, v) => [v, Cl - u] : (u, v) => [u, v];
  const n = side === 'top' ? (x, y) => [-x, -y] : side === 'left' ? (x, y) => [-y, x] : side === 'right' ? (x, y) => [y, -x] : (x, y) => [x, y];
  const rect = r => { const a = p(r.x, r.y), b = p(r.x + r.w, r.y + r.h); return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) }; };
  const DV = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }, dir = d => { if (!DV[d]) return d; const [x, y] = n(...DV[d]); return y < 0 ? 'n' : y > 0 ? 's' : x > 0 ? 'e' : 'w'; };
  // Kankaan muunnos pikseleinä (a, b, c, d, e, f)
  const canvas = P => side === 'top' ? [-1, 0, 0, -1, Cl * P, Rl * P] : side === 'left' ? [0, 1, -1, 0, Rl * P, 0] : side === 'right' ? [0, -1, 1, 0, 0, Cl * P] : [1, 0, 0, 1, 0, 0];
  const dims = side === 'left' || side === 'right' ? [Rl, Cl] : [Cl, Rl];
  return { side, p, n, rect, dir, canvas, dims };
}
function orientMap(m, side) {
  const X = orientXf(side, m.cols, m.rows), W = Object.create(m);
  W.orientOf = { m, X }; W.cols = X.dims[0]; W.rows = X.dims[1];
  W.labels = m.labels.map(l => { const [x, y] = X.p(l.x, l.y); return { ...l, x, y }; });
  W.lights = (m.lights || []).map(l => { const [x, y] = X.p(l.x, l.y); return { ...l, x, y }; });
  if (m.glow) W.glow = m.glow.map(l => { const [x, y] = X.p(l.x, l.y), [nx, ny] = X.n(l.nx ?? 0, l.ny ?? 0); return { ...l, x, y, ...(l.nx != null ? { nx, ny } : {}) }; });
  if (m.fires) W.fires = m.fires.map(l => { const [x, y] = X.p(l.x, l.y); return { ...l, x, y }; });
  W.openings = (m.openings || []).map(o => { const [x, y] = X.p(o.x, o.y), [nx, ny] = X.n(o.nx, o.ny); return { ...o, x, y, nx, ny }; });
  W.stairs = (m.stairs || []).map(s => ({ ...s, ...X.rect(s), dir: X.dir(s.dir) }));
  if (m.start) { const q = s => { const [x, y] = X.p(s.x, s.y); return { ...s, x, y }; }; W.start = { party: m.start.party && q(m.start.party), folk: m.start.folk.map(s => ({ ...q(s), cells: s.cells.map(([x, y]) => X.p(x, y)) })) }; }
  if (m.hidden) { const q = t => { const [x, y] = X.p(t.x, t.y); return { ...t, x, y }; }; W.hidden = { ...m.hidden, traps: m.hidden.traps.map(q), treasure: m.hidden.treasure.map(q) }; }
  if (m.houses) W.houses = m.houses.map(h => { const q = { ...h, ...X.rect(h) }; if (h.tilt) { const [cx, cy] = X.p(h.tilt.cx, h.tilt.cy), [u, v] = X.n(Math.cos(h.tilt.a), Math.sin(h.tilt.a)); q.tilt = { ...h.tilt, cx, cy, a: Math.atan2(v, u) }; } return q; });
  if (m.difficult || m.cover) { const [a, b] = X.n(1, 0); Object.assign(W, turnClutter(m, X.p, Math.atan2(b, a))); }
  return W;
}
// Rakennetuissa kartoissa portaiden ympärille tehdään sali ennen muita huoneita.
function anchorRooms(m, rng, anchors) {
  for (const s of anchors) {
    let x0 = Math.max(2, s.x - rng.ri(1, 2)), y0 = Math.max(2, s.y - rng.ri(1, 2));
    let x1 = Math.min(m.cols - 3, s.x + s.w - 1 + rng.ri(1, 3)), y1 = Math.min(m.rows - 3, s.y + s.h - 1 + rng.ri(1, 3));
    if (!rectFree(m, x0, y0, x1 - x0 + 1, y1 - y0 + 1, 1)) { x0 = s.x - 1; y0 = s.y - 1; x1 = s.x + s.w; y1 = s.y + s.h; }
    const r = addRoom(m, x0, y0, x1 - x0 + 1, y1 - y0 + 1, 'rect'); r.anchor = true;
    m.stairs.push({ x: s.x, y: s.y, w: s.w, h: s.h, dir: s.dir, room: r.id, link: s.link, goes: s.goes, spiral: s.spiral });
  }
}
// Luolissa portaiden kohdalle tulee kammio; portaiden ruudut ja niiden ympäristö kaiverretaan varmasti auki.
function anchorStairsCave(m, anchors) {
  for (const s of anchors) {
    for (let j = s.y - 1; j <= s.y + s.h; j++) for (let i = s.x - 1; i <= s.x + s.w; i++) {
      const k = j * m.cols + i; if (inb(m, i, j) && m.grid[k] === ROCK) m.grid[k] = CAVE;
    }
    m.stairs.push({ x: s.x, y: s.y, w: s.w, h: s.h, dir: s.dir, link: s.link, goes: s.goes, spiral: s.spiral });
  }
}

// ---------- Luola ----------
function carveDisk(m, x, y, r, edge) {
  for (let j = Math.floor(y - r); j <= y + r; j++) for (let i = Math.floor(x - r); i <= x + r; i++) {
    if (!inb(m, i, j)) continue;
    if (!edge && (i < 2 || j < 2 || i > m.cols - 3 || j > m.rows - 3)) continue;
    const k = j * m.cols + i;
    if ((i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2 <= r * r && m.grid[k] === ROCK) m.grid[k] = CAVE;
  }
}
function tunnel(m, rng, x0, y0, x1, y1, w, edge = false) {
  const lo = edge ? 0.5 : 2.5; let x = x0, y = y0, ang = Math.atan2(y1 - y0, x1 - x0), steps = 0;
  while (Math.hypot(x1 - x, y1 - y) > 0.8 && steps++ < 800) {
    let df = Math.atan2(y1 - y, x1 - x) - ang;
    while (df > Math.PI) df -= TAU; while (df < -Math.PI) df += TAU;
    ang += df * 0.3 + (rng.f() - 0.5) * 0.55;
    x = clamp(x + Math.cos(ang) * 0.6, lo, m.cols - lo); y = clamp(y + Math.sin(ang) * 0.6, lo, m.rows - lo);
    carveDisk(m, x, y, w + Math.sin(steps * 0.25) * 0.2, edge);
  }
  carveDisk(m, x1, y1, w, edge);
}
function carveBlob(m, noise, c) {
  const ext = c.r * 1.8;
  for (let j = Math.floor(c.y - ext); j <= c.y + ext; j++) for (let i = Math.floor(c.x - ext); i <= c.x + ext; i++) {
    if (i < 2 || j < 2 || i > m.cols - 3 || j > m.rows - 3) continue;
    const dx = (i + 0.5 - c.x) / c.asp, dy = (j + 0.5 - c.y) * c.asp;
    const t = c.r * (0.62 + 0.55 * noise.fbm(i * 0.28 + c.x * 3, j * 0.28 + c.y * 3, 2));
    const k = j * m.cols + i;
    if (Math.hypot(dx, dy) < t && m.grid[k] === ROCK) m.grid[k] = CAVE;
  }
}
function smoothCave(m) {
  const C = m.cols, R = m.rows, g = m.grid, out = g.slice();
  for (let j = 1; j < R - 1; j++) for (let i = 1; i < C - 1; i++) {
    const k = j * C + i; let n = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if ((a || b) && g[k + b * C + a] !== ROCK) n++;
    if (g[k] === ROCK && n >= 6 && i > 1 && j > 1 && i < C - 2 && j < R - 2) out[k] = CAVE;
    else if (g[k] === CAVE && n <= 1) out[k] = ROCK;
  }
  m.grid = out;
  fixDiagonals(m);
}
// Pelkästään kulmittain toisiinsa koskevat luolaruudut yhdistetään (ruudukko pysyy 4-yhtenäisenä).
function fixDiagonals(m) {
  const C = m.cols, g = m.grid;
  for (let j = 0; j < m.rows - 1; j++) for (let i = 0; i < C - 1; i++) {
    const a = g[j * C + i] === CAVE, b = g[j * C + i + 1] === CAVE, c = g[(j + 1) * C + i] === CAVE, d = g[(j + 1) * C + i + 1] === CAVE;
    if (a && d && g[j * C + i + 1] === ROCK && g[(j + 1) * C + i] === ROCK) g[j * C + i + 1] = CAVE;
    else if (b && c && g[j * C + i] === ROCK && g[(j + 1) * C + i + 1] === ROCK) g[j * C + i] = CAVE;
  }
}
function genCave(m, rng, noise, opt, factor = 1) {
  const C = m.cols, R = m.rows;
  let target = Math.max(3, Math.round(C * R / (320 - 40 * opt.density) * factor));
  const anchors = opt.anchors || [];
  const ch = anchors.map(s => ({ x: s.x + s.w / 2, y: s.y + s.h / 2, r: rng.rf(2.2, 3.2), asp: 1, anchor: true }));
  // Muoto ja vesi arvotaan omilla siemenillään (rng:n järjestys ennallaan tavallisessa luolassa)
  const wrng = makeRng((opt.seed ^ 0x7a7e2) >>> 0);
  let shape = resolveChoice(opt.caveShape, CAVE_SHAPES, opt.seed, 0x3c5a);
  const wv = opt.water ?? 'random', water = wv === 'random' && makeRng((opt.seed ^ 0x5ea1) >>> 0).f() < 1 / 6 ? 'sea' : resolveChoice(wv, WATER_KINDS, opt.seed, 0x9a11);
  let host = null;
  if (shape === 'cavern') {
    // Suuri sali: noin kolmannes kartan lyhyemmästä sivusta; pienennetään, jos ei mahdu portaiden väliin.
    for (let at = 0; at < 90 && !host; at++) {
      const Z = opt.zone, r = Math.min(C, R) * wrng.rf(0.3, 0.36) * Math.sqrt(factor) * (1 - Math.floor(at / 30) * 0.15) * (Z ? 0.8 : 1);
      const x = Z ? Z.cx + wrng.rf(-0.1, 0.1) * Z.w : C / 2 + wrng.rf(-0.15, 0.15) * C, y = Z ? Z.cy + wrng.rf(-0.1, 0.1) * Z.h : R / 2 + wrng.rf(-0.12, 0.12) * R;
      if (Z && !Z.cave(x, y, r * 0.9)) continue;
      // Portaat saavat olla salin sisällä; vain salin reunavyöhykkeelle osuvat portaat hylätään (reuna on epätasainen).
      if (x < r + 4 || y < r + 4 || x > C - r - 4 || y > R - r - 4 || ch.some(c => { const d = Math.hypot(c.x - x, c.y - y); return d > r * 0.45 && d < r * 1.25 + c.r + 1; })) continue;
      host = { x, y, r, asp: wrng.rf(0.85, 1.2), big: true }; ch.push(host);
    }
    if (host) target = Math.max(3, Math.round(target * 0.6)); else shape = 'chambers';
  }
  m.caveShape = shape; m.waterKind = water;
  // Meriluola: allas lähellä alareunaa ja kapea suu merelle kartan reunan yli
  const sea = water === 'sea' ? planSeaPool(m, wrng, ch, host, anchors, opt.zone) : null;
  let lake = sea ? sea.pool : water === 'lake' || water === 'both' ? planLake(m, wrng, ch, host, opt.zone) : null;
  if (lake && opt.zone && !opt.zone.cave(lake.x, lake.y, lake.r * 0.6)) lake = null;
  if (lake && !host) ch.push({ x: lake.x, y: lake.y, r: lake.r + 1.5, asp: 1, lake: true });
  const nAnch = ch.length;
  if (shape === 'tunnels') target = Math.round(target * 1.4);
  for (let at = 0; at < 600 && ch.length < target + nAnch; at++) {
    // Kammiot selvästi isompia kuin tunneliluolan pienet kammiot
    const r = (shape === 'tunnels' ? rng.rf(1.3, 2.4) : rng.rf(2, 3.6)) * (rng.f() < 0.15 ? 1.5 : 1);
    const x = rng.rf(3 + r, C - 3 - r), y = rng.rf(3 + r, R - 3 - r), asp = rng.rf(0.65, 1.35);
    if (opt.zone && !opt.zone.cave(x, y, r)) continue;
    if (ch.some(c => Math.hypot(c.x - x, c.y - y) < c.r + r + 2.5)) continue;
    ch.push({ x, y, r, asp });
  }
  for (const c of ch) if (!c.lake) carveBlob(m, noise, c);
  if (lake) { carveLake(m, noise, lake, sea ? 2.4 : 1.3); m.lake = lake; }   // meriluolan altaan ympäri leveä kuiva reunus
  const pts = ch.map(c => [c.x, c.y]), e = mst(pts), tw = shape === 'tunnels' ? 0.85 : 1;
  for (const [a, b] of e.concat(extraEdges(pts, e, rng, Math.min(1, opt.loops + (shape === 'tunnels' ? 0.3 : 0))))) tunnel(m, rng, ch[a].x, ch[a].y, ch[b].x, ch[b].y, rng.rf(0.95, 1.15) * tw);
  if (water === 'river' || water === 'both') { m.river = planRiver(m, wrng, noise, lake, opt.riverAvoid || anchors); carveRiver(m, noise, m.river); }
  if (sea) { m.river = sea.mouth; carveRiver(m, noise, m.river); m.seaPool = sea; }
  smoothCave(m);
  anchorStairsCave(m, anchors);
  m.chambers = ch;
}
function caveEntrance(m, rng) {
  const C = m.cols, R = m.rows; let opts = [];
  for (const c of m.chambers) {
    opts.push([c.y, c, c.x, 0.2], [R - c.y, c, c.x, R - 0.2], [c.x, c, 0.2, c.y], [C - c.x, c, C - 0.2, c.y]);
  }
  // Erillään-sekoituksessa sisäänkäynti tulee luolan puolelta
  if (m.zone) { const z = opts.filter(o => m.zone.cave(o[2], o[3], 0)); if (z.length) opts = z; }
  opts.sort((a, b) => a[0] - b[0]);
  const [, c, tx, ty] = opts[Math.min(opts.length - 1, rng.ri(0, 2))];
  tunnel(m, rng, c.x, c.y, tx, ty, 1.25, true);
  fixDiagonals(m);
  m.entrance = [clamp(Math.floor(tx), 0, C - 1), clamp(Math.floor(ty), 0, R - 1)];
}
function addRubble(m, rng, count) {
  const C = m.cols, cand = [];
  for (let j = 2; j < m.rows - 2; j++) for (let i = 2; i < C - 2; i++) {
    const k = j * C + i; if (m.grid[k] !== CAVE || (m.wet && m.wet[k])) continue;
    let n = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (m.grid[k + b * C + a] === ROCK) n++;
    if (n >= 2) cand.push([i, j]);
  }
  if (!cand.length) return;
  for (let i = 0; i < count; i++) {
    const c = rng.pick(cand);
    m.rubble.push({ x: c[0] + 0.5, y: c[1] + 0.5, r: rng.rf(0.7, 1.4), n: rng.ri(12, 24), seed: rng.ri(1, 1e9) });
  }
}

// ---------- Rakennetun luolaston pohjat, pylväät ----------
const DUNGEON_VARIANTS = { classic: 2, greathall: 1, halls: 1, cells: 1, maze: 1, dwarf: 1 };
const CAVE_SHAPES = { chambers: 2, cavern: 1, tunnels: 1 };
const WATER_KINDS = { none: 2, lake: 1, river: 1, both: 1, sea: 0 };   // meriluola Satunnaisessa omalla arvallaan (noin 1/6)
function pickWeighted(rng, w) {
  const tot = Object.values(w).reduce((a, b) => a + b, 0); let x = rng.f() * tot;
  for (const [k, v] of Object.entries(w)) if ((x -= v) < 0) return k;
  return Object.keys(w)[0];
}
// Valinta tai satunnainen; satunnainen arvotaan omalla siemenellään, jotta muu kartta ei muutu.
const resolveChoice = (val, weights, seed, salt) => val && val !== 'random' && val in weights ? val : pickWeighted(makeRng((seed ^ salt) >>> 0), weights);

function addHall(m, cx, cy, w, h, shape) {
  const x = Math.round(cx - w / 2), y = Math.round(cy - h / 2);
  if (x < 2 || y < 2 || x + w > m.cols - 3 || y + h > m.rows - 3 || !rectFree(m, x, y, w, h, 2)) return null;
  const r = addRoom(m, x, y, w, h, shape); r.hall = true; return r;
}
// Kääpiöhallien joki: kalliokanava kartan poikki yhden akselikäytävän kohdalla (käytävä ylittää sen kivisiltana).
// Oma siemen salin paikasta, joten muu pohja ei muutu. Palauttaa { pts, w } tai null.
function planDwRiver(m, hall, ok) {
  const C = m.cols, R = m.rows, rr = makeRng(((hall.x * 7919 + hall.y * 104729) ^ 0xd7a15) >>> 0);
  const cx = hall.x + Math.floor(hall.w / 2), cy = hall.y + Math.floor(hall.h / 2), cands = [];
  for (const vert of [true, false]) for (const s of [1, -1]) for (const d of [4, 5, 6, 7, 8, 9]) cands.push([vert, s, d]);
  for (let i = cands.length - 1; i > 0; i--) { const j = Math.floor(rr.f() * (i + 1)); [cands[i], cands[j]] = [cands[j], cands[i]]; }
  // Pystyjoki leveällä kartalla todennäköisempi (ylittää pidemmät itä–länsi-käytävät)
  cands.sort((a, b) => (a[0] === (C >= R) ? 0 : 1) - (b[0] === (C >= R) ? 0 : 1));
  for (const [vert, s, d] of cands) {
    const span = vert ? C : R, along = vert ? R : C, c = vert ? cy : cx;
    const p0 = vert ? (s > 0 ? hall.x + hall.w - 1 + d : hall.x - d) : (s > 0 ? hall.y + hall.h - 1 + d : hall.y - d);
    // Joen taakse pitää jäädä tilaa käytävän jatkolle ja sivuhuoneille
    if (s > 0 ? p0 > span - 14 : p0 < 13) continue;
    const amp = rr.rf(0.8, 2.4), k = rr.rf(0.5, 1.3) * TAU / along, ph = rr.f() * TAU, hw = rr.rf(1.0, 1.4), pts = [];
    for (let t = -1; t <= along + 1; t += 0.5) { const o = amp * (Math.sin(k * t + ph) - Math.sin(k * c + ph)); pts.push(vert ? [p0 + 0.5 + o, t] : [t, p0 + 0.5 + o]); }
    const Rv = { pts, w: pts.map(() => hw) }, cells = [];
    let good = true;
    for (let j = 0; j < R && good; j++) for (let i = 0; i < C; i++) {
      if (riverF(Rv, i + 0.5, j + 0.5) >= 0.45) continue;
      // Kanavan ja sen reunan pitää olla kalliota (ei salia, portaita eikä toisten kerrosten portaita)
      for (let b = -1; b <= 1 && good; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b; if (inb(m, x, y) && m.grid[y * C + x] !== ROCK) { good = false; break; } }
      if (good && ok && !ok(i, j, 1, 1)) good = false;
      cells.push(j * C + i);
    }
    if (!good) continue;
    Rv.cells = new Set(cells);
    for (const k2 of cells) m.grid[k2] = CAVE;
    return Rv;
  }
  return null;
}
// Vesi ja sillat: käytävän ruudut joen päällä ovat siltaa; kaiteet sillan reunoille veden puolelle (Foundryssa kaide).
function dwRiverFinish(m, opt) {
  const C = m.cols, RV = m.river;
  computeWater(m, makeNoise((opt.seed ^ 0xd7a2) >>> 0));
  m.crossings = []; m.parapets = [];
  const onBridge = k => m.grid[k] === BUILT && RV.cells.has(k), riverSide = k => RV.cells.has(k) && m.grid[k] === CAVE;
  for (const k of RV.cells) {
    if (!onBridge(k)) continue;
    const i = k % C, j = (k / C) | 0;
    if (inb(m, i, j - 1) && riverSide(k - C)) m.parapets.push([i, j, i + 1, j]);
    if (inb(m, i, j + 1) && riverSide(k + C)) m.parapets.push([i, j + 1, i + 1, j + 1]);
    if (inb(m, i - 1, j) && riverSide(k - 1)) m.parapets.push([i, j, i, j + 1]);
    if (inb(m, i + 1, j) && riverSide(k + 1)) m.parapets.push([i + 1, j, i + 1, j + 1]);
  }
  m.bridgeCells = [...RV.cells].filter(onBridge);
}
// Kääpiöhallit: keskellä kahdeksankulmainen sali, akselikäytävät pääilmansuuntiin, sivuhuoneet peilaten
// käytävien molemmin puolin, käytävien päissä luonnonluolat.
function dwarfHalls(m, rng, ok = null, zx = m.cols / 2, zy = m.rows / 2, zw = m.cols, zh = m.rows) {
  const C = m.cols, R = m.rows;
  let hall = null;
  // Keskelle; jos muiden kerrosten portaat ovat tiellä, siirretään ja pienennetään vähitellen.
  for (let at = 0; at < 120 && !hall; at++) { const s = Math.max(7, Math.round(Math.min(zw, zh) * (0.3 - Math.floor(at / 12) * 0.012))) | 1, k = at % 12 ? Math.min(0.22, 0.05 + at * 0.004) : 0;
    const hx = zx + rng.rf(-k, k) * zw, hy = zy + rng.rf(-k, k) * zh;
    if (ok && !ok(Math.round(hx - s / 2), Math.round(hy - s / 2), s, s)) continue;
    hall = addHall(m, hx, hy, s, s, 'oct'); }
  if (!hall) return false;
  hall.dwHub = true; const set = new Set([hall.id]); m.dwSet = set;
  const cx = hall.x + Math.floor(hall.w / 2), cy = hall.y + Math.floor(hall.h / 2);
  const RV = m.dwRiverWanted ? planDwRiver(m, hall, ok) : null; if (RV) m.river = RV;
  const rockAt = (i, j) => i >= 1 && j >= 1 && i < C - 1 && j < R - 1 && m.grid[j * C + i] === ROCK;
  const passAt = (i, j) => rockAt(i, j) || (!!RV && RV.cells.has(j * C + i));
  const freeRect = (x, y, w, h, own) => { for (let j = y - 1; j <= y + h; j++) for (let i = x - 1; i <= x + w; i++) { const inside = i >= x && i < x + w && j >= y && j < y + h; if (inside ? !rockAt(i, j) : !(rockAt(i, j) || (i >= 0 && j >= 0 && i < C && j < R && own.includes(m.room[j * C + i])))) return false; } return true; };
  // Sivuhuoneiden koot jaetaan vastakkaisille akseleille (itä–länsi, pohjoinen–etelä), jotta pohja on symmetrinen.
  const specs = [0, 1].map(() => Array.from({ length: 8 }, () => [rng.ri(3, 5), rng.ri(3, 5)]));
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const horiz = dx !== 0, spec = specs[horiz ? 0 : 1];
    const start = horiz ? (dx > 0 ? hall.x + hall.w : hall.x - 1) : (dy > 0 ? hall.y + hall.h : hall.y - 1);
    const room = 6, maxLen = horiz ? (dx > 0 ? C - 2 - room - start : start - 1 - room) : (dy > 0 ? R - 2 - room - start : start - 1 - room);
    let len = 0; while (len < maxLen) { const a = start + (horiz ? dx : dy) * len; const ok = horiz ? passAt(a, cy - 1) && passAt(a, cy) : passAt(cx - 1, a) && passAt(cx, a); if (!ok) break; len++; }
    if (RV) while (len > 0) { const a = start + (horiz ? dx : dy) * (len - 1), b = start + (horiz ? dx : dy) * len;
      const wetEnd = horiz ? RV.cells.has((cy - 1) * C + a) || RV.cells.has(cy * C + a) : RV.cells.has(a * C + cx - 1) || RV.cells.has(a * C + cx);
      const wetNext = horiz ? RV.cells.has((cy - 1) * C + b) || RV.cells.has(cy * C + b) : RV.cells.has(b * C + cx - 1) || RV.cells.has(b * C + cx);
      if (wetEnd || wetNext) len--; else break; }
    if (len < 4) continue;
    const a0 = Math.min(start, start + (horiz ? dx : dy) * (len - 1));
    const cor = horiz ? addRoom(m, a0, cy - 1, len, 2, 'rect') : addRoom(m, cx - 1, a0, 2, len, 'rect');
    cor.corridor = true; cor.dw = true; set.add(cor.id);
    // Sivuhuoneet peilaten käytävän molemmin puolin
    let pos = 1, k = 0;
    while (k < spec.length) {
      const [rw, rh] = spec[k], along = rw; if (pos + along > len - 1) break;
      const p0 = dx > 0 || dy > 0 ? start + pos : start - pos - along + 1;
      const rects = horiz ? [[p0, cy - 1 - rh, along, rh], [p0, cy + 1, along, rh]] : [[cx - 1 - rh, p0, rh, along], [cx + 1, p0, rh, along]];
      const ok = rects.filter(([x, y, w, h]) => freeRect(x, y, w, h, [cor.id]));
      if (ok.length === 2 || (ok.length === 1 && rng.f() < 0.3)) for (const [x, y, w, h] of ok) { const r = addRoom(m, x, y, w, h, 'rect'); r.dw = true; set.add(r.id); }
      pos += along + 1; k++;
    }
    // Luonnonluola käytävän päässä (vain jos käytävä ei jo päättynyt luolaan, veteen tai toiseen tilaan)
    if (len < maxLen) continue;
    const ex = horiz ? start + dx * len : cx, ey = horiz ? cy : start + dy * len, rad = rng.rf(2.4, 3.6);
    const lx = ex + dx * (rad - 0.5), ly = ey + dy * (rad - 0.5), ph = rng.f() * TAU;
    let got = 0;
    for (let j = Math.floor(ly - rad - 2); j <= ly + rad + 2; j++) for (let i = Math.floor(lx - rad - 2); i <= lx + rad + 2; i++) {
      if (!rockAt(i, j)) continue; const ang = Math.atan2(j + 0.5 - ly, i + 0.5 - lx), rr = rad * (1 + 0.28 * Math.sin(3 * ang + ph) + 0.14 * Math.sin(5 * ang + 2 * ph));
      if (Math.hypot(i + 0.5 - lx, j + 0.5 - ly) < rr) { m.grid[j * C + i] = CAVE; got++; }
    }
    // Käytävän pää luolaan
    for (let s = 0; s <= 1; s++) { const i = horiz ? ex + dx * s : cx - 1, j = horiz ? cy - 1 : ey + dy * s; for (const [ii, jj] of horiz ? [[i, j], [i, j + 1]] : [[i, j], [i + 1, j]]) if (rockAt(ii, jj)) m.grid[jj * C + ii] = CAVE; }
    if (got > 8) m.labels.push({ x: lx, y: ly, anchor: [Math.floor(lx), Math.floor(ly)] });
  }
  // Jos mikään käytävä ei ylittänyt jokea, joki jätetään pois (ei siltaa, ei jokea)
  if (RV && ![...RV.cells].some(k => m.grid[k] === BUILT)) { for (const k of RV.cells) if (m.grid[k] === CAVE) m.grid[k] = ROCK; m.river = null; }
  return set.size > 3;
}
// Sellikäytävä: kahden ruudun levyinen käytävä, jonka toisella tai molemmilla puolilla pieniä sellejä ovineen.
function addCellBlock(m, rng, ok = null, X0 = 0, W = m.cols) {
  const C = m.cols, R = m.rows;
  for (let at = 0; at < (ok ? 150 : 40); at++) {
    const len = Math.round(W * rng.rf(ok ? 0.55 : 0.45, ok ? 0.85 : 0.7)), ch = rng.ri(3, 4), both = rng.f() < 0.75;
    const x0 = rng.ri(X0 + 3, X0 + W - len - 3), y0 = rng.ri(ch + 4, R - ch - 7);
    const top = y0 - 1 - ch, bot = both ? y0 + 2 + ch : y0 + 1;
    if (x0 < 3 || len < 8 || !rectFree(m, x0, top, len, bot - top + 1, 1) || (ok && !ok(x0, top, len, bot - top + 1))) continue;
    const sp = addRoom(m, x0, y0, len, 2, 'rect'); sp.corridor = true;
    const n = Math.floor((len + 1) / 4), off = x0 + Math.floor((len - (n * 4 - 1)) / 2);
    for (let c = 0; c < n; c++) {
      const cx = off + c * 4;
      for (const side of both ? [-1, 1] : [-1]) {
        const cell = addRoom(m, cx, side < 0 ? top : y0 + 3, 3, ch, 'rect'); cell.cell = true;
        m.grid[(side < 0 ? y0 - 1 : y0 + 2) * C + cx + 1] = BUILT;     // oviaukko käytävään (ovi syntyy findDoorsissa)
      }
    }
    return true;
  }
  return false;
}
// Pylväät suuriin saleihin: kaksi riviä (tai kehä pyöreässä salissa), ei ovien, portaiden eikä keskikohdan päälle.
function addPillars(m, rng) {
  const C = m.cols, near = new Set();
  for (const s of m.stairs) for (let j = s.y - 1; j <= s.y + s.h; j++) for (let i = s.x - 1; i <= s.x + s.w; i++) near.add(j * C + i);
  for (const d of m.doors) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) near.add((d.ry + j) * C + d.rx + i);
  m.pillars = m.pillars || [];
  for (const r of m.rooms) {
    if (r.cell || r.corridor || r.anchor || r.w < 8 || r.h < 7) continue;
    if (!(r.hall || rng.f() < 0.4)) continue;
    const pts = [];
    if (r.shape === 'round') {
      const rr = r.w / 2 - 2.5, n = Math.max(4, Math.round(TAU * rr / 3)), cx = r.x + r.w / 2, cy = r.y + r.h / 2, a0 = rng.f() * TAU;
      for (let t = 0; t < n; t++) pts.push([Math.floor(cx + Math.cos(a0 + t / n * TAU) * rr), Math.floor(cy + Math.sin(a0 + t / n * TAU) * rr)]);
    } else {
      const n = Math.floor((r.w - 5) / 3) + 1, off = Math.floor(((r.w - 5) - (n - 1) * 3) / 2);
      const rows = r.h >= 12 && r.w >= 12 && rng.f() < 0.5 ? [2, Math.floor(r.h / 2) - 1, Math.ceil(r.h / 2), r.h - 3] : [2, r.h - 3];
      for (const dy of rows) for (let c = 0; c < n; c++) pts.push([r.x + 2 + off + c * 3, r.y + dy]);
    }
    const cc = centerCell(r);
    for (const [x, y] of pts) {
      const k = y * C + x;
      // Numeron paikka (salin keskikohta) pidetään vapaana
      if (near.has(k) || (x === cc[0] && y === cc[1]) || Math.hypot(x + 0.5 - r.x - r.w / 2, y + 0.5 - r.y - r.h / 2) < 1.4) continue;
      let ok = true;
      for (let j = -1; j <= 1 && ok; j++) for (let i = -1; i <= 1; i++) if (m.room[k + j * C + i] !== r.id) { ok = false; break; }
      if (!ok) continue;
      m.grid[k] = ROCK; m.room[k] = -1; m.pillars.push([x, y]);
    }
    r.cells = r.cells.filter(([x, y]) => m.grid[y * C + x] === BUILT);
  }
}

// ---------- Vesi: maanalainen järvi ja joki ----------
function lakeF(L, noise, u, v) {
  let f = Math.hypot((u - L.x) / L.asp, (v - L.y) * L.asp) - L.r * (0.85 + 0.5 * (noise.fbm(u * 0.3 + 11, v * 0.3 + 5, 2) - 0.5));
  if (L.isl) f = Math.max(f, L.isl.r - Math.hypot(u - L.isl.x, v - L.isl.y));
  return f;
}
function planLake(m, rng, ch, host, zone = null) {
  const C = m.cols, R = m.rows;
  for (let at = 0; at < 80; at++) {
    // Suuressa salissa järvi on salin toisella laidalla, jotta kuivaa lattiaa jää selvästi.
    const r = host ? host.r * rng.rf(0.48, 0.56) : clamp(Math.min(C, R) * rng.rf(0.13, 0.18), 3.5, 8);
    const ha = rng.f() * TAU, hd = host ? host.r * rng.rf(0.55, 0.65) : 0;
    const x = host ? host.x + Math.cos(ha) * hd * host.asp : rng.rf(r + 4, C - r - 4), y = host ? host.y + Math.sin(ha) * hd / host.asp : rng.rf(r + 4, R - r - 4);
    if (!host && ch.some(c => Math.hypot(c.x - x, c.y - y) < c.r + r + 3)) continue;
    if (!host && zone && !zone.cave(x, y, r + 1)) continue;
    const L = { x, y, r, asp: rng.rf(0.8, 1.25), isl: null };
    return L;
  }
  return null;
}
function planSeaPool(m, rng, ch, host, anchors, zone) {
  const C = m.cols, R = m.rows; let best = null, bestD = -Infinity;
  for (let at = 0; at < 30; at++) {
    const r = clamp(Math.min(C, R) * rng.rf(0.11, 0.15), 3, 6.5), asp = rng.rf(1.05, 1.4), x = rng.rf(C * 0.2, C * 0.8), y = R - r / asp - 3.2;
    if (zone && !zone.cave(x, y, r)) continue;
    const d = Math.min(99, ...anchors.map(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) - r - Math.max(s.w, s.h)));
    if (host && Math.hypot(host.x - x, host.y - y) < host.r * 0.3) continue;
    if (d > bestD) { bestD = d; best = { x, y, r, asp }; }
  }
  if (!best || bestD < 2) return null;
  // Suu alkaa altaan alareunasta (ei altaan keskeltä), jotta allas ja väylä erottuvat toisistaan
  const { x, y, r } = best, ex = clamp(x + rng.rf(-3, 3), 3, C - 3), y0 = y + r / best.asp * 0.6, pts = [], w = [];
  for (let k = 0; k <= 5; k++) { const t = k / 5; pts.push([x + (ex - x) * t + (k && k < 5 ? rng.rf(-0.6, 0.6) : 0), y0 + (R + 1 - y0) * t]); w.push(k === 0 ? 1.4 : rng.rf(1.0, 1.35)); }
  return { pool: { x, y, r, asp: best.asp, isl: null }, mouth: { pts, w }, ex };
}
// Meriluolan laituri: puulaituri altaan pohjoisrannalta veteen, lyhty rannalla
function seaPier(m) {
  const S = m.seaPool, C = m.cols, R = m.rows; if (!S || !m.wet) return;
  const busy = new Set(); for (const cr of m.crossings || []) for (const [x, y] of cr.cells) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) busy.add((y + b) * C + x + a);
  const ok = (i, j) => i >= 0 && j >= 0 && i < C && j < R;
  // Rannalta altaan keskustaa kohti: ensin pohjoisesta, sitten sivuilta; useampi sarake/rivi keskeltä
  const cx = Math.floor(S.pool.x), cy = Math.floor(S.pool.y);
  for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0]]) for (const off of [0, 1, -1, 2, -2]) {
    let i = cx + (dy ? off : 0), j = cy + (dx ? off : 0);
    if (!ok(i, j) || !m.wet[j * C + i]) continue;
    let n = 0; while (ok(i + dx, j + dy) && m.wet[(j + dy) * C + i + dx]) { i += dx; j += dy; n++; }
    const si = i + dx, sj = j + dy;   // rantaruutu
    if (!ok(si, sj) || m.grid[sj * C + si] !== CAVE || m.wet[sj * C + si]) continue;
    const len = Math.min(n + 1, Math.max(2, Math.round(S.pool.r * 0.8)));
    if (len < 2) continue;
    const cells = []; for (let t = 0; t < len; t++) cells.push([i - dx * t, j - dy * t]);
    if (cells.some(([a, b]) => busy.has(b * C + a))) continue;
    const xs = cells.map(c => c[0]), ys = cells.map(c => c[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs) + 1, y1 = Math.max(...ys) + 1;
    m.cavePier = dy ? { x: x0 + 0.1, y: y0 - 0.15, w: 0.8, h: y1 - y0 + 0.15 } : dx < 0 ? { x: x0 - 0.15, y: y0 + 0.1, w: x1 - x0 + 0.15, h: 0.8 } : { x: x0, y: y0 + 0.1, w: x1 - x0 + 0.15, h: 0.8 };
    m.cavePier.vert = !!dy;
    const lx = si + 0.5, ly = sj + 0.5;
    m.features.push({ kind: 'lantern', x: lx, y: ly }); m.lights.push({ kind: 'lantern', x: lx, y: ly });
    return;
  }
}
function drawCavePier(ctx, m, P) {
  const pr = m.cavePier, x0 = pr.x * P, y0 = pr.y * P, w = pr.w * P, h = pr.h * P;
  ctx.save(); ctx.fillStyle = '#fff'; ctx.fillRect(x0, y0, w, h);
  ctx.beginPath(); ctx.rect(x0, y0, w, h); ctx.clip();
  ctx.strokeStyle = 'rgba(26,24,22,0.45)'; ctx.lineWidth = Math.max(0.6, P * 0.018); ctx.beginPath();
  if (pr.vert !== false) for (let yy = y0 + P / 3; yy < y0 + h - 1; yy += P / 3) { ctx.moveTo(x0, yy); ctx.lineTo(x0 + w, yy); }
  else for (let xx = x0 + P / 3; xx < x0 + w - 1; xx += P / 3) { ctx.moveTo(xx, y0); ctx.lineTo(xx, y0 + h); }
  ctx.stroke(); ctx.restore();
  ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.05); ctx.strokeRect(x0, y0, w, h);
  // Paalut laiturin kulmissa
  ctx.fillStyle = INK; for (const [px, py] of [[x0, y0 + h], [x0 + w, y0 + h], [x0, y0 + h / 2], [x0 + w, y0 + h / 2]]) { ctx.beginPath(); ctx.arc(px, py, Math.max(1.2, P * 0.07), 0, TAU); ctx.fill(); }
}
function carveLake(m, noise, L, rim = 1.3) {
  const ext = L.r * 2 + 3;
  for (let j = Math.floor(L.y - ext); j <= L.y + ext; j++) for (let i = Math.floor(L.x - ext); i <= L.x + ext; i++) {
    if (i < 2 || j < 2 || i > m.cols - 3 || j > m.rows - 3) continue;
    const k = j * m.cols + i;
    if (m.grid[k] === ROCK && lakeF({ ...L, isl: null }, noise, i + 0.5, j + 0.5) < rim) m.grid[k] = CAVE;
  }
}
// Joki reunasta reunaan (järven kautta, jos järvi on); valitaan ehdokas, joka on kauimpana portaista.
function planRiver(m, rng, noise, L, anchors) {
  const C = m.cols, R = m.rows; let best = null, bestD = -Infinity;
  for (let at = 0; at < 12; at++) {
    const horiz = rng.f() < (C >= R ? 0.75 : 0.25);
    const A = horiz ? [-0.5, rng.rf(R * 0.2, R * 0.8)] : [rng.rf(C * 0.2, C * 0.8), -0.5];
    const B = horiz ? [C + 0.5, rng.rf(R * 0.2, R * 0.8)] : [rng.rf(C * 0.2, C * 0.8), R + 0.5];
    const ways = L ? [A, [L.x, L.y], B] : [A, B];
    let pts = [];
    for (let s = 0; s + 1 < ways.length; s++) {
      const [x0, y0] = ways[s], [x1, y1] = ways[s + 1], len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(3, Math.round(len / 3));
      const nx = -(y1 - y0) / len, ny = (x1 - x0) / len, amp = rng.rf(1.5, 4), fr = rng.rf(0.7, 1.6), ph = rng.f() * TAU;
      for (let k = 0; k < n; k++) {
        const t = k / n, o = Math.sin(t * Math.PI) * amp * Math.sin(t * fr * TAU + ph);
        pts.push([x0 + (x1 - x0) * t + nx * o, y0 + (y1 - y0) * t + ny * o]);
      }
    }
    pts.push(ways.at(-1));
    for (let it = 0; it < 3; it++) {
      const Q = [pts[0]];
      for (let i = 0; i + 1 < pts.length; i++) { const [ax, ay] = pts[i], [bx, by] = pts[i + 1]; Q.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]); }
      Q.push(pts.at(-1)); pts = Q;
    }
    const hw = rng.rf(0.85, 1.35), w = pts.map((p, i) => hw * (0.8 + 0.45 * noise.v(i * 0.04, 3.3)));
    let d = Infinity;
    for (const s of anchors) for (let i = 0; i < pts.length; i++) d = Math.min(d, Math.hypot(pts[i][0] - s.x - s.w / 2, pts[i][1] - s.y - s.h / 2) - w[i] - 1.5);
    if (d > bestD) { bestD = d; best = { pts, w }; }
    if (d > 2.5) break;
  }
  return best;
}
function carveRiver(m, noise, Rv) {
  Rv.pts.forEach(([x, y], i) => carveDisk(m, x, y, Rv.w[i] + 0.7 + 0.7 * noise.v(i * 0.07, 9.1), true));
}
function riverF(Rv, u, v) {
  let best = Infinity; const P = Rv.pts;
  for (let i = 0; i + 1 < P.length; i++) {
    const [ax, ay] = P[i], [bx, by] = P[i + 1];
    if (Math.abs(u - ax) > 4 && Math.abs(u - bx) > 4 && (u - ax) * (u - bx) > 0) continue;
    if (Math.abs(v - ay) > 4 && Math.abs(v - by) > 4 && (v - ay) * (v - by) > 0) continue;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1, t = clamp(((u - ax) * dx + (v - ay) * dy) / L2, 0, 1);
    const d = Math.hypot(u - ax - dx * t, v - ay - dy * t) - (Rv.w[i] + (Rv.w[i + 1] - Rv.w[i]) * t);
    if (d < best) best = d;
  }
  return best;
}
// Vesikenttä hienossa ruudukossa (q näytettä/ruutu): f < 0 = vettä. Portaiden ja sisäänkäynnin ympärys pidetään kuivana.
function computeWater(m, noise) {
  if (!m.lake && !m.river && !m.waterF) return;
  const C = m.cols, R = m.rows, q = 4, NX = C * q + 1, NY = R * q + 1, F = new Float32Array(NX * NY), FR = m.river || m.waterFlow ? new Float32Array(NX * NY) : null;
  const dry = m.stairs.map(s => [s.x - 1, s.y - 1, s.x + s.w + 1, s.y + s.h + 1]);
  if (m.entrance) dry.push([m.entrance[0] - 1, m.entrance[1] - 1, m.entrance[0] + 2, m.entrance[1] + 2]);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const u = i / q, v = j / q, k = j * NX + i; let f = 9;
    if (m.lake) f = lakeF(m.lake, noise, u, v);
    if (m.waterF) { f = m.waterF(u, v); if (FR) FR[k] = f; } else if (FR) { FR[k] = riverF(m.river, u, v); f = Math.min(f, FR[k]); }
    for (const [x0, y0, x1, y1] of dry) {
      const dx = Math.max(x0 - u, u - x1), dy = Math.max(y0 - v, v - y1), sd = dx > 0 || dy > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) : Math.max(dx, dy);
      f = Math.max(f, -sd);
    }
    F[k] = f;
  }
  m.water = { q, NX, NY, F, FR };
  m.wet = new Uint8Array(C * R);
  for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) {
    const k = j * C + i; if (m.grid[k] !== CAVE) continue;
    if (waterAt(m.water, F, i + 0.5, j + 0.5) < 0) m.wet[k] = 1;
  }
}
function waterAt(Wt, A, u, v) {
  const x = clamp(u * Wt.q, 0, Wt.NX - 1.001), y = clamp(v * Wt.q, 0, Wt.NY - 1.001), i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, k = j * Wt.NX + i;
  return (A[k] * (1 - fx) + A[k + 1] * fx) * (1 - fy) + (A[k + Wt.NX] * (1 - fx) + A[k + Wt.NX + 1] * fx) * fy;
}
// Isot kuivat luola-alueet (käytävät liitetään näihin, ei kapeille rantakaistaleille).
function bigDryCells(m) {
  const C = m.cols, N = C * m.rows, out = new Uint8Array(N), seen = new Uint8Array(N);
  const ok = k => m.grid[k] === CAVE && !(m.wet && m.wet[k]);
  for (let k = 0; k < N; k++) if (ok(k) && !seen[k]) {
    const q = [k]; seen[k] = 1;
    for (let h = 0; h < q.length; h++) { const x = q[h] % C, y = (q[h] / C) | 0; for (let d = 0; d < 4; d++) { const nx = x + DX4[d], ny = y + DY4[d]; if (!inb(m, nx, ny)) continue; const nk = ny * C + nx; if (ok(nk) && !seen[nk]) { seen[nk] = 1; q.push(nk); } } }
    if (q.length >= 60 || !m.wet) for (const c of q) out[c] = 1;
  }
  return out;
}
// Kuivat alueet yhteen: lyhin ylitys veden yli (silta tai astinkivet), kunnes jokaiseen isompaan kuivaan alueeseen pääsee kuivin jaloin.
function connectDry(m, start, kind) {
  m.crossings = [];
  if (!m.wet) return;
  const C = m.cols, N = C * m.rows, dry = k => walkable(m.grid[k]) && !m.wet[k];
  const nbrs = k => { const x = k % C, y = (k / C) | 0, out = []; for (let d = 0; d < 4; d++) { const nx = x + DX4[d], ny = y + DY4[d]; if (inb(m, nx, ny)) out.push(ny * C + nx); } return out; };
  const s0 = start[1] * C + start[0];
  for (let iter = 0; iter < 16; iter++) {
    const comp = new Int32Array(N).fill(-1), sizes = [];
    for (let k = 0; k < N; k++) if (dry(k) && comp[k] < 0) {
      const id = sizes.length, q = [k]; comp[k] = id;
      for (let h = 0; h < q.length; h++) for (const nk of nbrs(q[h])) if (dry(nk) && comp[nk] < 0) { comp[nk] = id; q.push(nk); }
      sizes.push(q.length);
    }
    const main = comp[s0]; if (main < 0) break;
    // Tärkeät pienet alueet: portaat tai rakennettu sali/käytävä
    const stairComp = new Set(m.stairs.map(s => comp[s.y * C + s.x]).filter(c => c >= 0));
    for (let k = 0; k < N; k++) if (comp[k] >= 0 && m.grid[k] === BUILT) stairComp.add(comp[k]);
    // Kammion keskikohta (numeroitava tila) tekee alueesta tärkeän; pelkät rantakaistaleet eivät tarvitse siltaa
    for (const c of m.chambers) { const ck = Math.floor(c.y) * C + Math.floor(c.x); if (comp[ck] >= 0) stairComp.add(comp[ck]); }
    // Ensisijaisesti suora ylitys: pysty, vaaka tai 45° (lyhin). Vinossa sillassa myös sivuruudut kuivaksi,
    // jotta ruudukko pysyy 4-yhtenäisenä; sivuruutujen pitää olla lattiaa (ei siltaa kallion kulman yli).
    const target = c => c >= 0 && c !== main && (sizes[c] >= 80 || stairComp.has(c));
    // Olemassa olevien ylitysten läheisyys (ei päällekkäisiä tai vierekkäisiä siltoja)
    const used = new Set(); for (const cr of m.crossings) for (const [x, y] of cr.cells) for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) used.add((y + b) * C + x + a);
    const Wt = m.water;
    let best = null;
    for (let k = 0; k < N; k++) {
      if (comp[k] !== main) continue;
      const x = k % C, y = (k / C) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const diag = dx && dy, cells = [], side = [];
        let cx = x + dx, cy = y + dy, ok = true;
        // Vettä tai pieniä kuivia luotoja ylityksen matkalla
        const passable = c => walkable(m.grid[c]) && (m.wet[c] || (comp[c] !== main && !target(comp[c]))) && !(m.seaPool && Wt.FR && m.wet[c] && waterAt(Wt, Wt.FR, c % C + 0.5, ((c / C) | 0) + 0.5) > 0.2);
        while (inb(m, cx, cy) && passable(cy * C + cx) && cells.length < 10) {
          if (diag) { const s = cy * C + cx - dx; if (!walkable(m.grid[s])) { ok = false; break; } side.push(s); }
          cells.push(cy * C + cx); cx += dx; cy += dy;
        }
        if (!ok || !cells.length || !inb(m, cx, cy)) continue;
        const end = cy * C + cx;
        if (diag && !walkable(m.grid[end - dx])) continue;
        if (!dry(end) || !target(comp[end]) || cells.some(c => used.has(c))) continue;
        // Silta veden poikki eikä virran suuntaisesti: suunta enintään ~35° vesikentän gradientista
        const mx = (x + cx) / 2 + 0.5, my = (y + cy) / 2 + 0.5, gx = waterAt(Wt, Wt.F, mx + 0.3, my) - waterAt(Wt, Wt.F, mx - 0.3, my), gy = waterAt(Wt, Wt.F, mx, my + 0.3) - waterAt(Wt, Wt.F, mx, my - 0.3), gl = Math.hypot(gx, gy);
        if (gl > 0.05 && Math.abs(gx * dx + gy * dy) / (gl * Math.hypot(dx, dy)) < 0.8) continue;
        const cost = cells.length * (diag ? 1.5 : 1);
        if (!best || cost < best.cost) best = { cost, path: [k, ...cells, end], side: diag ? [...side, end - dx] : [] };
      }
    }
    if (best) {
      for (const c of best.path.concat(best.side)) m.wet[c] = 0;
      m.crossings.push({ kind, cells: best.path.map(c => [c % C, (c / C) | 0]) });
      continue;
    }
    // Varalla (ei suoraa ylitystä): astinkivet, mutta vain alueisiin, joihin on pakko päästä (portaat, salit)
    const needed = new Set(m.stairs.map(s => comp[s.y * C + s.x]).filter(c => c >= 0 && c !== main));
    for (let k = 0; k < N; k++) if (comp[k] >= 0 && comp[k] !== main && m.grid[k] === BUILT) needed.add(comp[k]);
    if (!needed.size) break;
    const prev = new Int32Array(N).fill(-2), q = [];
    for (let k = 0; k < N; k++) if (comp[k] === main) { prev[k] = -1; q.push(k); }
    let hit = -1;
    for (let h = 0; h < q.length && hit < 0; h++) for (const nk of nbrs(q[h])) {
      if (prev[nk] !== -2) continue;
      if (dry(nk)) { if (needed.has(comp[nk])) { prev[nk] = q[h]; hit = nk; break; } continue; }
      if (m.wet[nk] && walkable(m.grid[nk])) { prev[nk] = q[h]; q.push(nk); }
    }
    if (hit < 0) break;
    const path = [hit]; let k = prev[hit];
    while (k >= 0) { path.push(k); if (prev[k] === -1) break; k = prev[k]; }
    for (const c of path) m.wet[c] = 0;
    // Mutkittelevaa siltaa ei tehdä: mutkareitille astinkivet
    m.crossings.push({ kind: 'stones', cells: path.reverse().map(c => [c % C, (c / C) | 0]) });
  }
  // Kuivin jaloin saavutettavat ruudut (numerot sijoitetaan vain näihin)
  const reach = new Uint8Array(N), q = [s0]; reach[s0] = 1;
  for (let h = 0; h < q.length; h++) for (const nk of nbrs(q[h])) if (!reach[nk] && dry(nk)) { reach[nk] = 1; q.push(nk); }
  m.dryReach = reach;
}

// ---------- Veden piirto ----------
function drawWater(ctx, m, P, mask, noise, rng) {
  const C = m.cols, R = m.rows, W = C * P, Wt = m.water, F = Wt.F, q = Wt.q;
  // Ruudut, joissa on vettä (tai rantaviiva)
  const wc = new Uint8Array(C * R);
  for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) {
    if (m.grid[j * C + i] === BUILT && !m.sewWater?.[j * C + i]) continue;
    let mn = Infinity;
    for (let b = 0; b <= q; b++) for (let a = 0; a <= q; a++) mn = Math.min(mn, F[(j * q + b) * Wt.NX + i * q + a]);
    if (mn < 0.35) wc[j * C + i] = 1;
  }
  // Rajaus pikselitarkasti lattiaan
  const clip = new Path2D();
  for (let py = 0; py < R * P; py++) {
    const cy = (py / P) | 0; let run = -1;
    for (let px = 0; px <= W; px++) {
      const ok = px < W && wc[cy * C + ((px / P) | 0)] && mask[py * W + px] !== 0;
      if (ok && run < 0) run = px; else if (!ok && run >= 0) { clip.rect(run, py, px - run, 1); run = -1; }
    }
  }
  ctx.save(); ctx.clip(clip);
  ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // Aallot: joessa virran suuntaan, järvessä vaakaan
  const waves = new Path2D();
  for (let cy = 0; cy < R; cy++) for (let cx = 0; cx < C; cx++) {
    if (!wc[cy * C + cx]) continue;
    for (let k = 0; k < 4; k++) {
      const u = cx + rng.f(), v = cy + rng.f(), c = rng.f(), e = rng.f(), f = waterAt(Wt, F, u, v);
      if (f > -0.3 || c > 0.5) continue;
      let ang = 0;
      if (Wt.FR && waterAt(Wt, Wt.FR, u, v) <= f + 0.01) {
        const gx = waterAt(Wt, Wt.FR, u + 0.15, v) - waterAt(Wt, Wt.FR, u - 0.15, v), gy = waterAt(Wt, Wt.FR, u, v + 0.15) - waterAt(Wt, Wt.FR, u, v - 0.15);
        ang = Math.atan2(gx, -gy);
      }
      const len = P * (0.22 + e * 0.18), a = len * 0.18, ca = Math.cos(ang), sa = Math.sin(ang), x = u * P, y = v * P;
      const p = (s, o) => [x + ca * s - sa * o, y + sa * s + ca * o];
      waves.moveTo(...p(-len / 2, 0));
      waves.quadraticCurveTo(...p(-len / 4, -a * 2), ...p(0, 0)); waves.quadraticCurveTo(...p(len / 4, a * 2), ...p(len / 2, 0));
    }
  }
  ctx.lineWidth = Math.max(0.8, P * 0.028); ctx.stroke(waves);
  // Rantaviivat (marching squares): yhtenäinen rantaviiva ja katkonainen viiva sen sisäpuolella
  const shore = (level, dash) => {
    const path = new Path2D(), NX = Wt.NX;
    for (let j = 0; j < Wt.NY - 1; j++) for (let i = 0; i < NX - 1; i++) {
      const cc = ((j / q) | 0) * C + ((i / q) | 0); if (!wc[Math.min(cc, C * R - 1)]) continue;
      const v0 = F[j * NX + i] - level, v1 = F[j * NX + i + 1] - level, v2 = F[(j + 1) * NX + i + 1] - level, v3 = F[(j + 1) * NX + i] - level;
      const pts = [];
      const edge = (a, b, ax, ay, bx, by) => { if ((a < 0) !== (b < 0)) { const t = a / (a - b); pts.push([(ax + (bx - ax) * t) / q * P, (ay + (by - ay) * t) / q * P]); } };
      edge(v0, v1, i, j, i + 1, j); edge(v1, v2, i + 1, j, i + 1, j + 1); edge(v2, v3, i + 1, j + 1, i, j + 1); edge(v3, v0, i, j + 1, i, j);
      if (dash && noise.v(i / q * 1.4 + 50, j / q * 1.4) < 0.42) continue;
      for (let s = 0; s + 1 < pts.length; s += 2) { path.moveTo(...pts[s]); path.lineTo(...pts[s + 1]); }
    }
    return path;
  };
  ctx.lineWidth = Math.max(1, P * 0.045); ctx.stroke(shore(0, false));
  ctx.lineWidth = Math.max(0.7, P * 0.022); ctx.stroke(shore(-0.3, true));
  ctx.restore();
  // Sillat ja astinkivet
  for (const cr of m.crossings || []) {
    const pts = cr.cells.map(([x, y]) => [(x + 0.5) * P, (y + 0.5) * P]), lw = Math.max(1, P * 0.045);
    if (cr.kind === 'bridge') {
      const line = new Path2D(); line.moveTo(...pts[0]); for (const p of pts.slice(1)) line.lineTo(...p);
      ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
      ctx.strokeStyle = INK; ctx.lineWidth = P * 0.9; ctx.stroke(line);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = P * 0.9 - 2 * lw; ctx.stroke(line);
      ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.6, P * 0.02); ctx.beginPath();
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[i + 1], L = Math.hypot(bx - ax, by - ay), nx = -(by - ay) / L, ny = (bx - ax) / L, n = Math.round(L / (P * 0.22)), hw = P * 0.45 - lw;
        for (let t = 1; t < n; t++) { const x = ax + (bx - ax) * t / n, y = ay + (by - ay) * t / n; ctx.moveTo(x - nx * hw, y - ny * hw); ctx.lineTo(x + nx * hw, y + ny * hw); }
      }
      ctx.stroke(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    } else {
      ctx.lineWidth = lw; ctx.strokeStyle = INK; ctx.fillStyle = '#fff';
      for (const [x, y] of pts.slice(1, -1)) for (let s = 0; s < 2; s++) {
        const r = P * rng.rf(0.17, 0.25), ox = rng.rf(-0.22, 0.22) * P, oy = rng.rf(-0.22, 0.22) * P;
        ctx.beginPath(); ctx.ellipse(x + ox, y + oy, r, r * rng.rf(0.65, 0.9), rng.f() * Math.PI, 0, TAU); ctx.fill(); ctx.stroke();
      }
    }
  }
}
// Ruudut, joissa vettä ei väritetä: sillat (luolan silta ja rakennettu käytävä joen päällä).
function dryOverWater(m) {
  const C = m.cols, out = new Uint8Array(C * m.rows);
  for (let k = 0; k < out.length; k++) if (m.grid[k] === BUILT && !m.sewWater?.[k]) out[k] = 1;
  return out;
}
// Luolan sillat: lankun värinen kaista sillan linjalla (vesi ei näy sillan läpi)
function tintBridges(x, m, S) {
  x.save(); x.lineCap = 'butt'; x.lineJoin = 'miter'; x.globalCompositeOperation = 'source-over';
  // Kaivon sisäympyrä vedenväriseksi
  x.fillStyle = rgb(PAL.water); for (const f of m.features) if (f.kind === 'well') { x.beginPath(); x.arc(f.x * S, f.y * S, 0.38 * S, 0, TAU); x.fill(); }
  // Nuotiot, tulisijat ja merkkitulet: hehkuva tulipesä, harmaa kivikehä; nuotion istuinpölkyt puun värisiksi (samat paikat kuin piirrossa)
  for (const f of m.features) {
    if (f.kind !== 'campfire' && f.kind !== 'firepit' && f.kind !== 'beacon') continue;
    const big = f.kind !== 'firepit', rr = f.kind === 'campfire' ? 0.62 : big ? 0.5 : 0.38, ns = big ? 11 : 8, cx = f.x * S, cy = f.y * S;
    const gr = x.createRadialGradient(cx, cy, 0, cx, cy, rr * S);
    gr.addColorStop(0, 'rgb(255,226,120)'); gr.addColorStop(0.55, 'rgb(246,168,84)'); gr.addColorStop(1, 'rgb(205,120,80)');
    x.fillStyle = gr; x.beginPath(); x.arc(cx, cy, rr * S, 0, TAU); x.fill();
    x.fillStyle = rgb(PAL.stone); for (let k = 0; k < ns; k++) { const a = k / ns * TAU; x.beginPath(); x.arc((f.x + Math.cos(a) * rr) * S, (f.y + Math.sin(a) * rr) * S, S * (big ? 0.13 : 0.09), 0, TAU); x.fill(); }
    if (f.kind === 'campfire') {
      const a0 = makeRng(Math.round(f.x * 131 + f.y * 977)).f() * TAU;
      for (let k = 0; k < 3; k++) {
        const a = a0 + k * TAU / 3, bx = f.x + Math.cos(a) * 1.9, by = f.y + Math.sin(a) * 1.9;
        x.save(); x.translate(bx * S, by * S); x.rotate(a + Math.PI / 2);
        const L = S * 1.3, H = S * 0.32; x.fillStyle = 'rgb(200,156,104)'; x.beginPath(); x.roundRect(-L / 2, -H / 2, L, H, H / 2); x.fill();
        x.fillStyle = 'rgb(226,196,146)'; for (const e of [-1, 1]) { x.beginPath(); x.ellipse(e * (L / 2 - H * 0.35), 0, H * 0.3, H * 0.42, 0, 0, TAU); x.fill(); }
        x.restore();
      }
    }
  }
  // Puron sillat: tien ja puron risteys lankun väriseksi (vesi ei näy sillan läpi)
  if (m.encounter) { if (m.bog) tintBoards(x, streamBridges(m, m.bog), S, PAL.plank); if (m.landings) tintBoards(x, m.landings, S, PAL.plank); if (m.fall && m.crossings?.length) drawSteps(x, m.crossings[0].cells, S, makeRng, PAL.stone); if (m.raft && !m.looseOut?.items.has(m.raft)) drawRaft(x, m.raft, S, true); }
  if (!m.ford && !m.noBridge && m.stream && m.roads?.length) {
    x.fillStyle = rgb(PAL.plank); for (const b of streamBridges(m)) { polyPath(x, [...b.L, ...[...b.R].reverse()], S); x.fill(); }
  }
  if (m.cavePier) { const p = m.cavePier; x.fillStyle = rgb(PAL.plank); x.fillRect(p.x * S, p.y * S, p.w * S, p.h * S); }
  for (const cr of m.crossings || []) {
    if (cr.kind !== 'bridge') continue;
    x.strokeStyle = rgb(PAL.plank); x.lineWidth = S * 0.9; x.beginPath();
    cr.cells.forEach(([i, j], k) => k ? x.lineTo((i + 0.5) * S, (j + 0.5) * S) : x.moveTo((i + 0.5) * S, (j + 0.5) * S)); x.stroke();
  }
  x.restore();
}
// Kivisillan kaiteet: kapea kivikaide sillan reunassa veden puolella
function drawParapets(ctx, m, P) {
  if (!m.parapets || !m.parapets.length) return;
  const C = m.cols, lw = Math.max(1, P * 0.045), cells = new Set(m.bridgeCells.map(k => k));
  ctx.save(); ctx.strokeStyle = INK; ctx.lineCap = 'butt';
  for (const [x0, y0, x1, y1] of m.parapets) {
    const nx = y1 === y0 ? 0 : 1, ny = y1 === y0 ? 1 : 0;   // kaiteen normaali (suunta ratkaistaan sillan puolelle)
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, ti = Math.floor(mx + nx * 0.3), tj = Math.floor(my + ny * 0.3), sgn = cells.has(tj * C + ti) ? 1 : -1;
    ctx.fillStyle = '#fff'; ctx.lineWidth = lw;
    const ax = x0 * P, ay = y0 * P, bx = x1 * P, by = y1 * P, o = P * 0.16 * sgn;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(bx + nx * o, by + ny * o); ctx.lineTo(ax + nx * o, ay + ny * o); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}
// Vesialueet Foundryyn: rivikohtaiset suorakaiteet märistä ruuduista (sillat ja kivet pois).
function waterRects(m) {
  if (!m.orientOf) return waterRuns(m).map(([x, y, w]) => [x, y, w, 1]);
  const X = m.orientOf.X; return waterRuns(m.orientOf.m).map(([x, y, w]) => { const r = X.rect({ x, y, w, h: 1 }); return [r.x, r.y, r.w, r.h]; });
}
// Haudan ja luolan pimeys [x, y, w, h]: ulottuu kaarevien seinien yli kallioon, mutta ei ulkomaalle. Suuaukon ruudut jaetaan neljännesruutuihin.
function darkRects(m) {
  const C = m.cols, R = m.rows, n = 8, q = 4, inside = new Uint8Array(C * R), out = new Uint8Array(C * R), sub = new Map();
  const isIn = m.encCave ? v => v === 2 : v => v === 1 || v === 2 || v === M_MASONRY, gridIn = m.encCave ? g => g === CAVE : g => g === BUILT || g === CAVE || g === WALL;
  const pillar = new Set((m.pillars || []).map(([x, y]) => y * C + x));
  for (let k = 0; k < C * R; k++) {
    const x = k % C, y = (k / C) | 0, open = new Uint8Array(q * q); if (gridIn(m.grid[k]) || pillar.has(k)) inside[k] = 1;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = m.classify(x + (i + 0.5) / n, y + (j + 0.5) / n); if (isIn(v)) inside[k] = 1; else if (v !== 0) { out[k] = 1; open[((j * q / n) | 0) * q + ((i * q / n) | 0)] = 1; } }
    if (out[k]) sub.set(k, open);
  }
  const near = k => { const x = k % C, y = (k / C) | 0; for (let b = Math.max(0, y - 1); b <= Math.min(R - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(C - 1, x + 1); a++) if (inside[b * C + a]) return true; return false; };
  const rects = waterRuns({ cols: C, rows: R, wet: Uint8Array.from(inside, (_, k) => !out[k] && near(k) ? 1 : 0) }).map(([x, y, w]) => [x, y, w, 1]);
  for (const [k, open] of sub) if (near(k)) for (const [x, y, w] of waterRuns({ cols: q, rows: q, wet: open.map(v => 1 - v) })) rects.push([k % C + x / q, ((k / C) | 0) + y / q, w / q, 1 / q]);
  return rects;
}
function waterRuns(m) {
  if (!m.wet) return [];
  const C = m.cols, out = [];
  for (let j = 0; j < m.rows; j++) { let s = -1; for (let i = 0; i <= C; i++) { const w = i < C && m.wet[j * C + i]; if (w && s < 0) s = i; else if (!w && s >= 0) { out.push([s, j, i - s]); s = -1; } } }
  return out;
}

// ---------- Numerointi tutkimusjärjestyksessä sisäänkäynnistä ----------
function bfs(m, starts) {
  const C = m.cols, dist = new Int32Array(C * m.rows).fill(-1), q = [];
  for (const [x, y] of starts) { const k = y * C + x; if (walkable(m.grid[k]) && dist[k] < 0) { dist[k] = 0; q.push(k); } }
  for (let h = 0; h < q.length; h++) {
    const k = q[h], x = k % C, y = (k / C) | 0;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX4[d], ny = y + DY4[d]; if (!inb(m, nx, ny)) continue;
      const nk = ny * C + nx;
      if (walkable(m.grid[nk]) && dist[nk] < 0 && !m.blocked.has(k + '|' + nk)) { dist[nk] = dist[k] + 1; q.push(nk); }
    }
  }
  return dist;
}
function chamberLabels(m) {
  const C = m.cols, rockCells = [];
  for (let k = 0; k < m.grid.length; k++) if (m.grid[k] === ROCK) rockCells.push([k % C, (k / C) | 0]);
  // Etäisyys kalliosta: BFS kalliosta lattialle (kallio = lähde)
  const inner = new Int32Array(C * m.rows).fill(-1), q = [];
  for (const [x, y] of rockCells) { const k = y * C + x; inner[k] = 0; q.push(k); }
  for (let h = 0; h < q.length; h++) {
    const k = q[h], x = k % C, y = (k / C) | 0;
    for (let d = 0; d < 4; d++) { const nx = x + DX4[d], ny = y + DY4[d]; if (!inb(m, nx, ny)) continue; const nk = ny * C + nx; if (inner[nk] < 0) { inner[nk] = inner[k] + 1; q.push(nk); } }
  }
  for (const c of m.chambers) {
    let best = null, bs = -Infinity;
    for (let j = Math.floor(c.y - c.r); j <= c.y + c.r; j++) for (let i = Math.floor(c.x - c.r); i <= c.x + c.r; i++) {
      if (!inb(m, i, j) || m.grid[j * C + i] !== CAVE) continue;
      if (m.wet && (m.wet[j * C + i] || (m.dryReach && !m.dryReach[j * C + i]))) continue;
      const s = inner[j * C + i] - 0.3 * Math.hypot(i + 0.5 - c.x, j + 0.5 - c.y);
      if (s > bs) { bs = s; best = [i, j]; }
    }
    if (best) m.labels.push({ x: best[0] + 0.5, y: best[1] + 0.5, anchor: best });
  }
}
// Salaoven "salainen puoli" = se puoli, jota ei saavuteta sisäänkäynnistä (tai joka on kauempana),
// kun kaikki salaovet ovat kiinni. S-merkintä piirretään sille puolelle, jottei pelaaja näe sitä etukäteen.
function assignSecretSides(m, start) {
  const C = m.cols, secret = m.doors.filter(d => d.type === 'secret');
  if (!secret.length) return;
  const blocked = new Set();
  for (const d of secret) { const a = d.ry * C + d.rx, b = (d.ry + d.dy) * C + d.rx + d.dx; blocked.add(a + '|' + b); blocked.add(b + '|' + a); }
  const dist = new Int32Array(C * m.rows).fill(-1), q = [];
  const s0 = start[1] * C + start[0];
  if (walkable(m.grid[s0])) { dist[s0] = 0; q.push(s0); }
  for (let h = 0; h < q.length; h++) {
    const k = q[h], x = k % C, y = (k / C) | 0;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX4[d], ny = y + DY4[d]; if (!inb(m, nx, ny)) continue;
      const nk = ny * C + nx;
      if (!walkable(m.grid[nk]) || dist[nk] >= 0 || blocked.has(k + '|' + nk) || m.blocked.has(k + '|' + nk)) continue;
      dist[nk] = dist[k] + 1; q.push(nk);
    }
  }
  const far = v => v < 0 ? Infinity : v;
  for (const d of secret) {
    const a = far(dist[d.ry * C + d.rx]), b = far(dist[(d.ry + d.dy) * C + d.rx + d.dx]);
    d.hidden = b > a ? 'out' : 'room';   // out = käytävän puoli, room = huoneen puoli
  }
}

function numberLabels(m, start) {
  assignSecretSides(m, start);
  const dist = bfs(m, [start]), C = m.cols;
  const dOf = l => { const d = dist[l.anchor[1] * C + l.anchor[0]]; return d < 0 ? 1e9 : d; };
  m.labels.sort((a, b) => dOf(a) - dOf(b) || a.y - b.y || a.x - b.x);
  m.labels.forEach((l, i) => l.text = String(i + 1));
}

// Tiheys 0–5 (askel 0,25). Alle 1:n tiheydellä vähimmäismäärät pienenevät suhteessa: 0 → ei yhtään.
const lowMin = (k, d) => d >= 1 ? k : Math.round(k * d);
// ---------- Generaattorit ----------
function genDungeon(m, rng, opt) {
  const anchors = opt.anchors || [], C = m.cols, R = m.rows;
  const extra = Math.round(C * R / (150 - 20 * opt.density) * Math.min(1, opt.density));   // tiheys 0: vain muutama huone
  const variant = resolveChoice(opt.variant, DUNGEON_VARIANTS, opt.seed, 0x6a11), vr = makeRng((opt.seed ^ 0x4b1d) >>> 0);
  m.variant = variant;
  // Kääpiöhallien joki: oletus vanhoissa tallennuksissa ei jokea; Satunnainen noin joka toinen
  m.dwRiverWanted = variant === 'dwarf' && (opt.dwRiver === 'river' || (opt.dwRiver === 'random' && makeRng((opt.seed ^ 0xd7a1) >>> 0).f() < 0.5));
  anchorRooms(m, rng, anchors);
  let factor = 1, sz = null, loops = opt.loops;
  if (variant === 'greathall') {
    for (let at = 0; at < 40; at++) {
      const sc = 1 - at * 0.015, shape = at < 30 ? vr.pick(['rect', 'rect', 'oct', 'round']) : 'rect';
      let w = Math.max(8, Math.round(C * vr.rf(0.26, 0.36) * sc)), h = Math.max(7, Math.round(R * vr.rf(0.32, 0.44) * sc));
      if (shape === 'round') w = h = Math.min(w, h) | 1;
      if (addHall(m, C / 2 + vr.rf(-0.12, 0.12) * C, R / 2 + vr.rf(-0.1, 0.1) * R, w, h, shape)) break;
    }
    factor = 0.8;
  } else if (variant === 'halls') {
    const n = clamp(Math.round(C * R / 900) + vr.ri(0, 1), 2, 5); let made = 0;
    for (let at = 0; at < 400 && made < n; at++) {
      const shape = vr.pick(['rect', 'rect', 'rect', 'oct', 'round']);
      let w = vr.ri(8, 13), h = vr.ri(7, 11); if (shape === 'round') w = h = Math.min(w, h) | 1;
      if (addHall(m, vr.rf(w / 2 + 3, C - w / 2 - 3), vr.rf(h / 2 + 3, R - h / 2 - 3), w, h, shape)) made++;
    }
    factor = 0.6;
  } else if (variant === 'cells') {
    if (addCellBlock(m, vr)) factor = 0.55; else m.variant = 'classic';
  } else if (variant === 'maze') { sz = [2, 4, 2, 4]; factor = 1.6; loops = Math.min(1, loops + 0.5); }
  else if (variant === 'dwarf') { if (dwarfHalls(m, vr)) factor = 0; else m.variant = 'classic'; }
  if (factor > 0) placeRooms(m, rng, m.rooms.length + Math.max(opt.density === 0 ? 1 : 2, Math.round(extra * factor)), variant !== 'maze', sz);
  // Yhteydet: sellit ja kääpiöhallien huoneet ovat jo käytävissä kiinni, joten ne jätetään verkon ulkopuolelle
  const net = m.rooms.filter(r => !r.cell && !r.dw), pts = net.map(r => [r.x + r.w / 2, r.y + r.h / 2]), e = mst(pts);
  for (const [ia, ib] of e.concat(extraEdges(pts, e, rng, loops))) {
    let a = net[ia].id, b = net[ib].id; if (m.rooms[a].dwHub) [a, b] = [b, a];
    const [sx, sy] = centerCell(m.rooms[a]), [bx, by] = centerCell(m.rooms[b]);
    const dwB = m.rooms[b].dwHub, base0 = corridorCost(m, a, b), dws = m.dwSet, RC = m.river?.cells;
    // Kääpiöhallien joki: ylitys kallis (lyhin mahdollinen silta), ylittävät ruudut silloiksi
    const base = RC ? (x, y) => RC.has(y * m.cols + x) ? base0(x, y) + 6 : base0(x, y) : base0;
    const p = findPath(m, sx, sy, (x, y) => dwB ? dws.has(m.room[y * m.cols + x]) : m.room[y * m.cols + x] === b, dwB ? (x, y) => dws.has(m.room[y * m.cols + x]) ? 1 : base(x, y) : base, (x, y) => (Math.abs(x - bx) + Math.abs(y - by)) * 0.7);
    if (p && RC) for (const [x, y] of p) { const k = y * m.cols + x; if (RC.has(k)) m.grid[k] = BUILT; }
    if (p) carvePath(m, p);
  }
  findDoors(m, rng);
  // Sisäänkäynti ulkoa: leveä käytävä kartan reunasta saliin ja pääportit (vain ensimmäinen kerros).
  const gate = opt.entrance && opt.entry === 'gate' && dungeonGate(m, makeRng((opt.seed ^ 0x6a7e) >>> 0));
  // Yksikerroksinen: 1–2 satunnaista portaikkoa. Monikerroksinen: ankkuriportaat + sisäänkäynti vain 1. kerrokseen.
  addStairs(m, rng, anchors.length ? (opt.entrance && !gate ? 1 : 0) : gate ? rng.ri(0, 1) : rng.ri(1, 2));
  // Monikerroksisen kerroksen sisäänkäyntiportaat johtavat ylös
  if (anchors.length) for (const st of m.stairs) if (st.link === undefined) st.goes = 'up';
  if (m.river && m.river.cells) dwRiverFinish(m, opt);
  addPillars(m, vr);
  for (const r of m.rooms) if (!r.corridor) m.labels.push({ x: r.x + r.w / 2, y: r.y + r.h / 2, anchor: centerCell(r) });
  const s = m.stairs.find(st => st.link === undefined) || m.stairs[0];
  numberLabels(m, m.entrance || (s ? [s.x, s.y] : centerCell(m.rooms[0])));
}
// ================= Viemäristö =================
// Holvatut kanavat: vesi keskellä, kävelyreunus molemmin puolin ja siltoja jokaisella kanavan osuudella, joten joka
// paikkaan pääsee kuivin jaloin. grid = risteävät kanavat, main = leveä pääviemäri ja sivuhaarat, cistern = pylväikkö-
// allas, josta lähtee kanavia. Huoneet ovat kanavien välissä; salakuljettajien piilo on salaoven takana.
const SEWER_SHAPES = { grid: 2, main: 2, cistern: 1 };
function genSewer(m, rng, opt) {
  const C = m.cols, R = m.rows, W0 = C * R, dens = clamp(opt.density ?? 3, 0, 5), at = (x, y) => y * C + x;
  let shape = resolveChoice(opt.sewerShape, SEWER_SHAPES, opt.seed, 0x5e3e);
  anchorRooms(m, rng, opt.anchors || []);
  const chans = [], pools = [], dams = [], basins = []; let hall = null;
  // Portaikkojen ja tunnelien väliin jää vähintään yksi ruutu kalliota
  const clear = (x, y, w, h, gap = 2) => { for (let j = Math.max(0, y - gap); j < Math.min(R, y + h + gap); j++) for (let i = Math.max(0, x - gap); i < Math.min(C, x + w + gap); i++) if (m.room[at(i, j)] >= 0) return false; return true; };
  const box = c => c.horiz ? [c.a, c.p, c.b - c.a, c.w] : [c.p, c.a, c.w, c.b - c.a];
  const wide = (q, d = 1) => [q[0] - d, q[1] - d, q[2] + 2 * d, q[3] + 2 * d];
  // Kanava: p = vasen tai ylin vesiruutu, a–b = alku ja loppu suunnassaan (kartan reunasta reunaan = virtaa ulos)
  const chan = (horiz, p, w, a, b) => ({ horiz, p, w, a, b });
  const fits = c => { const q = box(c); return (c.horiz ? c.p >= 2 && c.p + c.w <= R - 2 : c.p >= 2 && c.p + c.w <= C - 2) && clear(...wide(q)); };
  // Suora kanava mahdollisimman läheltä toivottua paikkaa; jos portaat ovat tiellä, pisin vapaa osuus
  const line = (horiz, want, slack, w, a, b) => {
    const tries = []; for (let d = -slack; d <= slack; d++) tries.push(Math.round(want) + d);
    for (const p of shuffled(rng, tries)) { const c = chan(horiz, p, w, a, b); if (fits(c)) return c; }
    let best = null;
    for (const p of tries) { let s = -1; for (let t = a; t <= b; t++) { const ok = t < b && fits(chan(horiz, p, w, t, t + 1)); if (ok && s < 0) s = t; else if (!ok && s >= 0) { if (t - s >= 6 && (!best || t - s > best.b - best.a)) best = chan(horiz, p, w, s, t); s = -1; } } }
    return best;
  };
  const edge = (lo, hi) => [rng.f() < 0.6 ? 0 : lo, rng.f() < 0.6 ? null : hi];

  if (shape === 'cistern') {
    for (let t = 0; t < 120 && !hall; t++) {
      const k = 1 - t * 0.004, w = Math.round(C * rng.rf(0.36, 0.48) * k), h = Math.round(R * rng.rf(0.4, 0.52) * k), x = Math.round((C - w) / 2 + rng.rf(-0.12, 0.12) * C), y = Math.round((R - h) / 2 + rng.rf(-0.1, 0.1) * R);
      if (w >= 12 && h >= 10 && x > 3 && y > 3 && x + w < C - 3 && y + h < R - 3 && clear(x, y, w, h)) hall = { x, y, w, h };
    }
    if (!hall) shape = 'grid';
    else {
      // Neljä allasta, väleissä kahden ruudun kivipadot
      const { x, y, w, h } = hall, cx = x + Math.floor(w / 2) - 1, cy = y + Math.floor(h / 2) - 1;
      pools.push([x + 1, y + 1, w - 2, h - 2]); dams.push([cx, y, 2, h], [x, cy, w, 2]);
      const sides = shuffled(rng, [0, 1, 2, 3]), n = dens < 1 ? 1 : rng.ri(2, 4);
      for (const s of sides.slice(0, n)) {
        const horiz = s < 2, lowHalf = rng.f() < 0.5, mid = horiz ? (lowHalf ? (y + 1 + cy) / 2 : (cy + 2 + y + h - 1) / 2) - 1 : (lowHalf ? (x + 1 + cx) / 2 : (cx + 2 + x + w - 1) / 2) - 1;
        const [a, b] = s === 0 ? [0, x + 2] : s === 1 ? [x + w - 2, C] : s === 2 ? [0, y + 2] : [y + h - 2, R];
        const c = chan(horiz, Math.round(mid), 2, a, b); if (fits(c)) chans.push(c);
      }
    }
  }
  if (shape === 'main') {
    const horiz = C >= R ? rng.f() < 0.75 : rng.f() < 0.3, L = horiz ? C : R, X = horiz ? R : C, w = opt.size === 's' ? 2 : 3; let got = null;
    for (let t = 0; t < 80 && !got; t++) {
      const q1 = Math.round(X * rng.rf(0.28, 0.66)), q2 = rng.f() < 0.35 ? q1 : Math.round(X * rng.rf(0.28, 0.66)), k = Math.round(L * rng.rf(0.35, 0.6));
      if (q1 !== q2 && Math.abs(q1 - q2) < w + 3) continue;
      const list = q1 === q2 ? [chan(horiz, q1, w, 0, L)] : [chan(horiz, q1, w, 0, k + w), chan(!horiz, k, w, Math.min(q1, q2), Math.max(q1, q2) + w), chan(horiz, q2, w, k, L)];
      if (list.every(fits)) got = list;
    }
    if (!got) { const c = line(horiz, X / 2, Math.floor(X * 0.3), w, 0, L); if (c) got = [c]; }
    if (!got) shape = 'grid';
    else {
      chans.push(...got);
      // Sivuhaarat pääkanavasta kohti reunoja
      const n = dens < 1 ? 1 : Math.round(L / 16) + rng.ri(0, 1), spots = [];
      for (let t = 0; t < 200 && spots.length < n; t++) {
        const main = rng.pick(got.filter(c => c.horiz === horiz)), p = rng.ri(5, L - 6), dirn = rng.f() < 0.5 ? -1 : 1;
        if (p < main.a + 3 || p > main.b - 4 || spots.some(q => Math.abs(q - p) < 7) || got.some(c => c.horiz !== horiz && Math.abs(c.p - p) < w + 4)) continue;
        const end = rng.f() < 0.6, c = dirn < 0 ? chan(!horiz, p, 1, end ? 0 : rng.ri(3, 5), main.p + 1) : chan(!horiz, p, 1, main.p + w - 1, end ? X : X - rng.ri(3, 5));
        if (c.b - c.a < 5 || !fits(c)) continue; spots.push(p); chans.push(c);
      }
    }
  }
  if (shape === 'grid') {
    const nV = dens < 1 ? 1 : clamp(Math.round(C / 19) - (dens < 2.5 ? 1 : 0), 1, 4), nH = dens < 1 ? 1 : clamp(Math.round(R / 19) - (dens < 2.5 ? 1 : 0), 1, 3);
    for (let k = 0; k < nV; k++) { const [a, b] = edge(4, R - 4), c = line(false, C * (k + 0.5) / nV, 3, rng.f() < 0.35 ? 2 : 1, a, b ?? R); if (c) chans.push(c); }
    for (let k = 0; k < nH; k++) { const [a, b] = edge(4, C - 4), c = line(true, R * (k + 0.5) / nH, 3, nH === 1 || rng.f() < 0.35 ? 2 : 1, a, b ?? C); if (c) chans.push(c); }
  }
  if (!chans.length && !hall) { const c = line(true, R / 2, Math.floor(R / 2) - 4, 1, 0, C) || line(false, C / 2, Math.floor(C / 2) - 4, 1, 0, R); if (c) chans.push(c); }
  // Kokooma-altaat kanavien risteyksiin
  if (shape !== 'cistern' && dens >= 1) for (const [c, d] of shuffled(rng, chans.flatMap(c => chans.filter(d => c.horiz && !d.horiz).map(d => [c, d])))) {
    if (basins.length >= (opt.size === 'l' ? 2 : 1)) break;
    const x = d.p - 1, y = c.p - 1, w = d.w + 2, h = c.w + 2;
    if (d.p < c.a - 1 || d.p > c.b || c.p < d.a - 1 || c.p > d.b || x < 4 || y < 4 || x + w > C - 4 || y + h > R - 4 || !clear(x - 1, y - 1, w + 2, h + 2)) continue;
    if (chans.some(e => e !== c && e !== d && (e.horiz === c.horiz ? Math.abs(e.p - c.p) < 9 && e.horiz === c.horiz && Math.min(e.b, x + w) > Math.max(e.a, x) : e.horiz ? false : Math.abs(e.p - d.p) < 9))) continue;
    pools.push([x, y, w, h]); basins.push([x - 1, y - 1, w + 2, h + 2]);
  }

  // Ruudukkoon: lattia, huoneet ja vesi
  const tun = { id: m.rooms.length, x: 0, y: 0, w: C, h: R, shape: 'rect', cells: [], corridor: true, tunnel: true }; m.rooms.push(tun);
  const fill = (q, id) => { for (let j = Math.max(0, q[1]); j < Math.min(R, q[1] + q[3]); j++) for (let i = Math.max(0, q[0]); i < Math.min(C, q[0] + q[2]); i++) { m.grid[at(i, j)] = BUILT; m.room[at(i, j)] = id; } };
  for (const c of chans) fill(wide(box(c)), tun.id);
  const big = (q, kind) => { const r = { id: m.rooms.length, x: q[0], y: q[1], w: q[2], h: q[3], shape: 'rect', cells: [], hall: true, pool: true, tkind: kind }; m.rooms.push(r); fill(q, r.id); return r; };
  const halls = [...basins.map(q => big(q, 'basin')), ...(hall ? [big([hall.x, hall.y, hall.w, hall.h], 'cistern')] : [])];
  const water = [...chans.map(box), ...pools], wet = m.wet = new Uint8Array(W0), inBox = (q, x, y) => x >= q[0] && y >= q[1] && x < q[0] + q[2] && y < q[1] + q[3];
  for (const q of water) for (let j = Math.max(0, q[1]); j < Math.min(R, q[1] + q[3]); j++) for (let i = Math.max(0, q[0]); i < Math.min(C, q[0] + q[2]); i++) wet[at(i, j)] = 1;
  for (const q of dams) for (let j = q[1]; j < q[1] + q[3]; j++) for (let i = q[0]; i < q[0] + q[2]; i++) wet[at(i, j)] = 0;
  const under = m.sewWater = wet.slice();   // vesi myös siltojen alla
  m.pillars = [];
  if (hall) for (let j = hall.y + 2; j < hall.y + hall.h - 2; j += 3) for (let i = hall.x + 2; i < hall.x + hall.w - 2; i += 3) {
    const k = at(i, j); if (!wet[k] || [k - 1, k + 1, k - C, k + C].some(q => !wet[q])) continue;
    m.grid[k] = ROCK; m.room[k] = -1; wet[k] = under[k] = 0; m.pillars.push([i, j]);
  }

  // Sillat: jokaiselle kanavan osuudelle risteysten välissä vähintään yksi, kohtisuoraan veden yli
  m.crossings = [];
  const dry = k => m.grid[k] === BUILT && !wet[k];
  const bridge = cells => { for (const [x, y] of cells) wet[at(x, y)] = 0; m.crossings.push({ kind: 'bridge', cells }); };
  for (const c of chans) {
    const runs = []; let run = [];
    for (let t = Math.max(1, c.a); t <= Math.min((c.horiz ? C : R) - 1, c.b); t++) {
      const cells = []; for (let s = -1; s <= c.w; s++) cells.push(c.horiz ? [t, c.p + s] : [c.p + s, t]);
      const ok = t < Math.min((c.horiz ? C : R) - 1, c.b) && cells.every(([x, y], q) => (q === 0 || q === cells.length - 1) ? dry(at(x, y)) && !halls.some(h => m.room[at(x, y)] === h.id) : wet[at(x, y)]);
      if (ok) run.push(cells); else if (run.length) { runs.push(run); run = []; }
    }
    for (const r of runs) { const n = Math.max(1, Math.round(r.length / 13)); for (let k = 0; k < n; k++) bridge(r[clamp(Math.floor(r.length * (k + 0.5) / n) + (r.length > 6 ? rng.ri(-1, 1) : 0), 0, r.length - 1)]); }
  }

  // Huoneet kanavien väliin
  const want = m.rooms.length + Math.max(1, Math.round(W0 / 150 * (0.08 + dens * 0.27))), had = m.rooms.length;
  placeRooms(m, rng, want, false, [3, 7, 3, 5]);
  if (m.rooms.length - had < 2) placeRooms(m, rng, had + 2, false, [3, 3, 3, 3]);
  const net = k => dry(k) && (m.room[k] === tun.id || halls.some(h => h.id === m.room[k]));
  const rooms = m.rooms.filter(r => r !== tun && !r.pool);
  const link = (r, goal, extra = () => 0) => {
    const [sx, sy] = centerCell(r), base = corridorCost(m, r.id, tun.id), edgeCell = (x, y) => x < 1 || y < 1 || x > C - 2 || y > R - 2;
    const p = findPath(m, sx, sy, (x, y) => goal(at(x, y)), (x, y) => edgeCell(x, y) ? 90 : base(x, y) + (wet[at(x, y)] ? 30 : 0) + extra(x, y), () => 0);
    if (p) carvePath(m, p); return p;
  };
  for (const r of rooms) {
    const p = link(r, net); if (!p || rng.f() > (opt.loops ?? 0) * 0.3) continue;
    const [ex, ey] = p[p.length - 1], used = new Set(p.map(([x, y]) => at(x, y))), far = k => net(k) && Math.hypot(k % C - ex, ((k / C) | 0) - ey) > 9;
    // Toinen uloskäynti muualle kuin samaan tunneliin: reitti ei saa kulkea kanavien kautta
    const back = [m.grid.slice(), m.room.slice()], p2 = link(r, far, (x, y) => used.has(at(x, y)) && m.room[at(x, y)] !== r.id ? 60 : net(at(x, y)) ? 200 : 0);
    if (p2 && (p2.length > 26 || p2.slice(0, -1).some(([x, y]) => net(at(x, y))))) { m.grid.set(back[0]); m.room.set(back[1]); }
  }
  // Varmistus: jos jokin osa jäi erilleen, se yhdistetään käytävällä ja sillalla
  for (let guard = 0; guard < 12; guard++) {
    const comp = new Int32Array(W0).fill(-1), list = [];
    for (let k = 0; k < W0; k++) if (dry(k) && comp[k] < 0) { const q = [k]; comp[k] = list.length; for (const a of q) for (let d = 0; d < 4; d++) { const x = a % C + DX4[d], y = ((a / C) | 0) + DY4[d], n = at(x, y); if (inb(m, x, y) && dry(n) && comp[n] < 0) { comp[n] = list.length; q.push(n); } } list.push(q); }
    if (list.length < 2) break;
    const main = list.reduce((a, b, i) => b.length > list[a].length ? i : a, 0), o = list.findIndex((_, i) => i !== main), s = list[o][list[o].length >> 1];
    const p = findPath(m, s % C, (s / C) | 0, (x, y) => comp[at(x, y)] === main, (x, y) => x < 1 || y < 1 || x > C - 2 || y > R - 2 ? 90 : wet[at(x, y)] ? 6 : m.grid[at(x, y)] === BUILT ? 0.6 : m.pillars.some(([a, b]) => a === x && b === y) ? 500 : 3, () => 0);
    if (!p) break;
    carvePath(m, p); let seg = [];
    p.forEach(([x, y], i) => { if (wet[at(x, y)]) { if (!seg.length && i) seg.push(p[i - 1]); seg.push([x, y]); } else if (seg.length) { bridge([...seg, [x, y]]); seg = []; } });
  }
  for (const r of m.rooms) { r.cells = []; }
  for (let k = 0; k < W0; k++) if (m.room[k] >= 0) m.rooms[m.room[k]].cells.push([k % C, (k / C) | 0]);

  // Ovet: puuovia, rautaristikoita ja avoimia aukkoja
  findDoors(m, rng);
  for (const d of m.doors) { if (d.type === 'secret') d.type = 'door'; if (d.type === 'door' && rng.f() < 0.35) d.grate = true; }
  const multi = (opt.anchors || []).length > 0;
  for (const h of halls) h.cell = true;   // altaiden reunoille ei portaita
  addStairs(m, rng, multi ? (opt.entrance ? 1 : 0) : rng.ri(1, 2));
  if (!multi || opt.entrance) for (let t = 0; t < 12 && !m.stairs.some(s => s.link === undefined); t++) addStairs(m, rng, 1);   // ovi oli tiellä: uusi yritys
  for (const h of halls) delete h.cell;
  for (const s of m.stairs) if (s.link === undefined) s.goes = 'up';
  // Salakuljettajien piilo: huone, johon on vain yksi aukko; oveksi salaovi
  const hasStair = new Set(m.stairs.map(s => s.room)), mouths = r => { const c = new Set(); for (const [x, y] of r.cells) for (let d = 0; d < 4; d++) { const k = at(x + DX4[d], y + DY4[d]); if (m.grid[k] === BUILT && m.room[k] !== r.id) c.add(k); } return c.size; };
  const lone = rooms.filter(r => !r.anchor && !hasStair.has(r.id) && mouths(r) === 1 && m.doors.filter(d => m.room[at(d.rx, d.ry)] === r.id).length === 1);
  if (lone.length && rooms.length > 2) { const r = lone.reduce((a, b) => b.cells.length > a.cells.length ? b : a); r.tkind = 'smugglers'; const d = m.doors.find(q => m.room[at(q.rx, q.ry)] === r.id); d.type = 'secret'; d.grate = false; }
  const bag = bagOf(rng, ['maintenance', 'sluice', 'collapse', 'store', 'maintenance', 'empty', 'guard']);
  for (const r of rooms) {
    r.tkind ??= hasStair.has(r.id) ? 'shaft' : bag();
    if (r.tkind === 'collapse') m.rubble.push({ x: r.x + rng.rf(0.8, r.w - 0.8), y: r.y + rng.rf(0.8, r.h - 0.8), r: rng.rf(1.1, 1.7), n: rng.ri(18, 30), seed: rng.ri(1, 1e9) });
  }
  sewerWater(m, water, dams);
  m.sewer = { shape, bridges: m.crossings.length };
  for (const r of m.rooms) {
    if (r.corridor) continue;
    // Altaan numero kuivalle reunukselle, pylväikössä patojen risteykseen
    const a = r.tkind === 'cistern' ? [r.x + Math.floor(r.w / 2), r.y + Math.floor(r.h / 2)] : r.pool ? r.cells.filter(([x, y]) => dry(at(x, y))).reduce((p, q) => q[0] - r.x + q[1] - r.y < p[0] - r.x + p[1] - r.y ? q : p) : centerCell(r);
    m.labels.push(r.pool ? { x: a[0] + (r.tkind === 'cistern' ? 0 : 0.5), y: a[1] + (r.tkind === 'cistern' ? 0 : 0.5), anchor: a } : { x: r.x + r.w / 2, y: r.y + r.h / 2, anchor: a });
  }
  const s = m.stairs.find(st => st.link === undefined) || m.stairs[0];
  numberLabels(m, s ? [s.x, s.y] : centerCell(rooms[0]));
}
// Vesikenttä suorakaiteista: etäisyys lähimmän kanavan tai altaan reunaan, padot kuivina (reunat pysyvät suorina)
function sewerWater(m, water, dams) {
  const q = 4, NX = m.cols * q + 1, NY = m.rows * q + 1, F = new Float32Array(NX * NY), FR = new Float32Array(NX * NY);
  const sd = ([x, y, w, h], u, v) => { const dx = Math.max(x - u, u - x - w), dy = Math.max(y - v, v - y - h); return dx > 0 || dy > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) : Math.max(dx, dy); };
  // Kartan reunasta ulos virtaavan kanavan pää jää auki
  const open = water.map(([x, y, w, h]) => { const a = x <= 0 ? 3 : 0, b = y <= 0 ? 3 : 0, c = x + w >= m.cols ? 3 : 0, d = y + h >= m.rows ? 3 : 0; return [x - a, y - b, w + a + c, h + b + d]; });
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const u = i / q, v = j / q; let f = 9; for (const r of open) f = Math.min(f, sd(r, u, v));
    for (const r of dams) f = Math.max(f, -sd(r, u, v));
    F[j * NX + i] = FR[j * NX + i] = f;
  }
  m.water = { q, NX, NY, F, FR };
}

// ================= Kaivos =================
// Louhitut tunnelit, louhokset malmisuonineen, kiskot, vaunut ja tukipuut sekä muuratut huoltohuoneet. drift = pääperä ja
// sivuperät, pillars = iso pilarilouhos, shaft = nostokuilun halli, josta tunnelit säteilevät. Pääkerroksessa suuaukko kartan reunalla.
const MINE_SHAPES = { drift: 2, pillars: 1, shaft: 1 };
const MINE_ORES = { iron: 3, copper: 2, silver: 2, gold: 1, gems: 1, coal: 2 };
const ORE_COL = { iron: [176, 84, 58], copper: [78, 158, 132], silver: [186, 200, 216], gold: [232, 186, 64], gems: [150, 92, 200], coal: [74, 72, 78] };
function genMine(m, rng, noise, opt) {
  const C = m.cols, R = m.rows, W0 = C * R, dens = clamp(opt.density ?? 3, 0, 5), at = (x, y) => y * C + x;
  const shape = resolveChoice(opt.mineShape, MINE_SHAPES, opt.seed, 0x3a1e), ore = resolveChoice(opt.mineOre, MINE_ORES, opt.seed, 0x0e5d);
  anchorRooms(m, rng, opt.anchors || []);
  // Ilman suuaukkoa ja muita kerroksia kaivokseen tullaan portaita: niille varataan huone kartan laidalta
  if (opt.entrance === false && !(opt.anchors || []).length) placeRooms(m, rng, 1, false, [5, 6, 4, 5], (x, y, w, h) => x + w < C * 0.26 || x > C * 0.74 || y + h < R * 0.26 || y > R * 0.74);
  // Huoneiden ympärille jää aina ruudun verran kalliota
  const nearRoom = (x, y, d) => { for (let j = y - d; j <= y + d; j++) for (let i = x - d; i <= x + d; i++) if (inb(m, i, j) && m.room[at(i, j)] >= 0) return true; return false; };
  const dig = (x, y, edge = false) => { if (!inb(m, x, y) || (!edge && (x < 2 || y < 2 || x > C - 3 || y > R - 3)) || m.grid[at(x, y)] !== ROCK || nearRoom(x, y, 1)) return; m.grid[at(x, y)] = CAVE; };
  const blob = c => { for (let j = Math.floor(c.y - c.r * 1.5); j <= c.y + c.r * 1.5; j++) for (let i = Math.floor(c.x - c.r * 1.5); i <= c.x + c.r * 1.5; i++) {
    const t = c.r * (0.72 + 0.5 * noise.fbm(i * 0.3 + c.x * 3, j * 0.3 + c.y * 3, 2)); if (Math.hypot((i + 0.5 - c.x) / c.asp, (j + 0.5 - c.y) * c.asp) < t) dig(i, j); } };
  const ch = m.chambers, chamber = (x, y, r, kind, asp = 1) => { const c = { x, y, r, kind, asp }; ch.push(c); blob(c); return c; };
  const roomy = (x, y, r) => { for (let j = Math.floor(y - r); j <= y + r; j++) for (let i = Math.floor(x - r); i <= x + r; i++) if (!inb(m, i, j) || (m.room[at(i, j)] >= 0 && Math.hypot(i + 0.5 - x, j + 0.5 - y) < r)) return false; return true; };
  // Tunneli: lyhin suora reitti huoneita vältellen. wide = kolme ruutua leveä pääperä, muuten kaksi.
  const tunnels = [], wob = (x, y) => 1 + 1.6 * noise.v(x * 0.21 + 40, y * 0.21 + 9);
  const drive = (x0, y0, goal, wide, rail, reuse = 0.5) => {
    const p = findPath(m, clamp(Math.floor(x0), 3, C - 4), clamp(Math.floor(y0), 3, R - 4), goal, (x, y) => (x < 3 || y < 3 || x > C - 4 || y > R - 4 ? 90 : 0) + (nearRoom(x, y, 2) ? 40 : 0) + (m.grid[at(x, y)] === CAVE ? reuse : wob(x, y)), () => 0);
    if (!p) return null;
    for (const [x, y] of p) { if (wide) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) dig(x + a, y + b); else for (let b = 0; b <= 1; b++) for (let a = 0; a <= 1; a++) dig(x + a, y + b); }
    const o = wide ? 0.5 : 1, t = { pts: p.map(([x, y]) => [x + o, y + o]), wide, rail }; tunnels.push(t); return t;
  };
  const to = (x, y) => { const gx = clamp(Math.floor(x), 3, C - 4), gy = clamp(Math.floor(y), 3, R - 4); return (a, b) => a === gx && b === gy; };
  const entrance = opt.entrance !== false, horiz = C >= R ? rng.f() < 0.8 : rng.f() < 0.2, flip = rng.f() < 0.5, L = horiz ? C : R, X = horiz ? R : C;
  const P = (l, x) => { const a = flip ? L - l : l; return horiz ? [a, x] : [x, a]; };
  // Suuaukko: suora tunneli kartan reunalta ensimmäiseen pisteeseen
  const mouth = (x) => { let [mx, my] = P(4, x); if (entrance) { for (let t = 0; t < 6; t++) for (let s = -1; s <= 1; s++) { const [a, b] = P(t + 0.5, x); dig(Math.floor(a) + (horiz ? 0 : s), Math.floor(b) + (horiz ? s : 0), true); }
    const [ex, ey] = P(0.5, x); m.entrance = [Math.floor(ex), Math.floor(ey)]; } return [mx, my]; };
  const freeLine = x => { for (let t = 0; t < 7; t++) { const [a, b] = P(t + 0.5, x); if (nearRoom(Math.floor(a), Math.floor(b), 3)) return false; } return true; };
  const pickX = (lo, hi) => { let x = Math.floor(X * rng.rf(lo, hi)) + 0.5; for (let k = 0; k < 30 && !freeLine(x); k++) x = Math.floor(X * rng.rf(0.15, 0.85)) + 0.5; return x; };

  const mx = pickX(0.3, 0.7), start = mouth(mx); let hub = null;
  if (shape === 'shaft') {
    for (let k = 0; k < 120 && !hub; k++) { const r = (opt.size === 's' ? 4 : 5) - k * 0.012, x = C * rng.rf(0.4, 0.6), y = R * rng.rf(0.4, 0.6); if (roomy(x, y, r + 2) || k > 110) hub = chamber(x, y, r, 'hoisthall'); }
  } else if (shape === 'pillars') {
    // Louhos, johon on jätetty kalliopilareita kattoa kannattelemaan
    const w = Math.round(C * rng.rf(0.34, 0.44)), h = Math.round(R * rng.rf(0.44, 0.56)), x0 = Math.round((C - w) / 2 + C * rng.rf(-0.1, 0.1)), y0 = Math.round((R - h) / 2 + R * rng.rf(-0.06, 0.06));
    const q = 6, ox = rng.ri(0, 2), oy = rng.ri(0, 2), keep = new Set();
    for (let j = 0; j * q + oy + 3 < h; j++) for (let i = 0; i * q + ox + 3 < w; i++) { if (rng.f() < 0.1) continue; const px = x0 + i * q + ox + 2, py = y0 + j * q + oy + 2; for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) keep.add(at(px + a, py + b)); }
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const e = Math.min(i, j, w - 1 - i, h - 1 - j), x = x0 + i, y = y0 + j; if (keep.has(at(x, y)) || (e < 2 && noise.v(x * 0.35, y * 0.35) > 0.62 - e * -0.16)) continue; dig(x, y); }
    hub = { x: x0 + w / 2, y: y0 + h / 2, r: Math.min(w, h) / 2.2, kind: 'pillarhall', asp: 1 }; ch.push(hub);
  }
  if (hub) drive(start[0], start[1], to(hub.x, hub.y), true, true);
  else {
    // Pääperä kartan poikki parilla mutkalla
    const n = rng.ri(1, 2), pts = [start]; for (let k = 1; k <= n; k++) pts.push(P(L * k / (n + 1) + rng.rf(-3, 3), X * rng.rf(0.3, 0.7)));
    pts.push(P(L * rng.rf(0.78, 0.9), X * rng.rf(0.25, 0.75)));
    let a = pts[0]; for (const b of pts.slice(1)) { const t = drive(a[0], a[1], to(...b), true, true); if (t) a = b; }
    if (roomy(a[0], a[1], 4)) chamber(a[0], a[1], rng.rf(2.6, 3.4), 'stope'); else chamber(a[0], a[1], 2.2, 'face');
  }

  // Louhokset ja perät tunnelien päihin
  const want = Math.max(1, Math.round(W0 / 150 * (0.05 + dens * 0.115))), ends = [], dist = (x, y) => Math.min(...ch.map(c => Math.hypot(c.x - x, c.y - y) - c.r), ...ends.map(c => Math.hypot(c.x - x, c.y - y) - c.r));
  const kinds = bagOf(rng, ['stope', 'face', 'stope', 'collapse', 'stope', 'face']);
  for (let t = 0; t < 900 && ends.length < want; t++) {
    const kind = ends.next ??= kinds(), r = kind === 'stope' ? rng.rf(2.4, opt.size === 's' ? 3.1 : 3.9) : rng.rf(1.7, 2.2), x = rng.rf(r + 3, C - r - 3), y = rng.rf(r + 3, R - r - 3);
    if (dist(x, y) < r + (t < 600 ? 5 : 3.5) || !roomy(x, y, r + 2)) continue;
    let crowd = 0; for (let j = Math.floor(y - r - 1); j <= y + r + 1; j++) for (let i = Math.floor(x - r - 1); i <= x + r + 1; i++) if (get(m, i, j) !== ROCK) crowd++;
    if (crowd) continue;
    ends.push({ x, y, r, kind }); delete ends.next;
  }
  const hubAt = hub ?? { x: start[0], y: start[1] };
  ends.sort((a, b) => Math.hypot(a.x - hubAt.x, a.y - hubAt.y) - Math.hypot(b.x - hubAt.x, b.y - hubAt.y));
  for (const e of ends) { const net = m.grid.slice(); if (drive(e.x, e.y, (x, y) => net[at(x, y)] === CAVE, false, e.kind !== 'collapse' && rng.f() < 0.75)) chamber(e.x, e.y, e.r, e.kind, rng.rf(0.85, 1.2)); }
  if (ends.length > 2) for (const e of ends) if (rng.f() < (opt.loops ?? 0) * 0.35) {
    const o = ends.filter(q => q !== e).sort((a, b) => Math.hypot(a.x - e.x, a.y - e.y) - Math.hypot(b.x - e.x, b.y - e.y))[rng.ri(0, 1)]; if (o) drive(e.x, e.y, to(o.x, o.y), false, false, 1.4);
  }
  fixDiagonals(m);

  // Irralliset pienet louhoksen palat täytetään; huoneet liitetään suurimpaan yhtenäiseen osaan
  const hull = new Int32Array(W0).fill(-1), parts = [];
  for (let k = 0; k < W0; k++) if (m.grid[k] === CAVE && hull[k] < 0) { const q = [k]; hull[k] = parts.length; for (const a of q) for (const n of [a - 1, a + 1, a - C, a + C]) if (m.grid[n] === CAVE && hull[n] < 0) { hull[n] = parts.length; q.push(n); } parts.push(q); }
  const body = parts.reduce((a, b, i) => b.length > parts[a].length ? i : a, 0);
  parts.forEach((q, i) => { if (i !== body && q.length < 24) for (const k of q) m.grid[k] = ROCK; });
  // Muuratut huoneet tunnelien varsille
  const had = m.rooms.length; placeRooms(m, rng, had + Math.round(W0 / 150 * dens * 0.1 + Math.min(1, dens) * 0.6), false, [3, 6, 3, 5]);
  const link = r => { const [sx, sy] = centerCell(r), base = corridorCost(m, r.id, -2), p = findPath(m, sx, sy, (x, y) => hull[at(x, y)] === body, (x, y) => base(x, y) + (x < 2 || y < 2 || x > C - 3 || y > R - 3 ? 60 : 0), () => 0); if (p) carvePath(m, p); };
  for (const r of m.rooms) link(r);
  // Varmistus: erilleen jääneet osat yhdistetään käytävällä
  for (let guard = 0; guard < 12; guard++) {
    const comp = new Int32Array(W0).fill(-1), list = [];
    for (let k = 0; k < W0; k++) if (walkable(m.grid[k]) && comp[k] < 0) { const q = [k]; comp[k] = list.length; for (const a of q) for (let d = 0; d < 4; d++) { const x = a % C + DX4[d], y = ((a / C) | 0) + DY4[d], n = at(x, y); if (inb(m, x, y) && walkable(m.grid[n]) && comp[n] < 0) { comp[n] = list.length; q.push(n); } } list.push(q); }
    if (list.length < 2) break;
    const main = list.reduce((a, b, i) => b.length > list[a].length ? i : a, 0), o = list.findIndex((_, i) => i !== main), s = list[o][list[o].length >> 1];
    const p = findPath(m, clamp(s % C, 1, C - 2), clamp((s / C) | 0, 1, R - 2), (x, y) => comp[at(x, y)] === main, (x, y) => walkable(m.grid[at(x, y)]) ? 0.6 : 2, () => 0); if (!p) break;
    carvePath(m, p);
  }
  findDoors(m, rng);
  for (const d of m.doors) if (d.type === 'secret') d.type = 'door';
  // Kaivosmiesten kätkö salaoven takana: huone, jolla on vain yksi aukko
  const rooms = m.rooms.filter(r => !r.anchor), doorsOf = r => m.doors.filter(d => m.room[at(d.rx, d.ry)] === r.id);
  const mouths = r => { const c = new Set(); for (const [x, y] of r.cells) for (let d = 0; d < 4; d++) { const k = at(x + DX4[d], y + DY4[d]); if (walkable(m.grid[k]) && m.room[k] !== r.id) c.add(k); } return c.size; };
  const lone = rooms.filter(r => mouths(r) === 1 && doorsOf(r).length === 1);
  if (rooms.length > 2 && lone.length) { const r = rng.pick(lone); r.tkind = 'stash'; r.cell = true; doorsOf(r)[0].type = 'secret'; }
  const multi = (opt.anchors || []).length > 0;
  if (!multi && (!entrance || rng.f() < 0.5)) { addStairs(m, rng, 1); for (const s of m.stairs) s.goes = entrance ? 'down' : 'up'; }
  for (const r of rooms) delete r.cell;
  const bag = bagOf(rng, ['toolroom', 'barracks', 'store', 'smithy', 'guard', 'toolroom', 'dining']), stairIn = new Set(m.stairs.map(s => s.room));
  for (const r of m.rooms) r.tkind ??= stairIn.has(r.id) ? 'minestair' : bag();

  // Numerot: louhoksille oma käyttö, huoneille keskelle
  const all = m.chambers;
  for (const c of all) { m.chambers = [c]; const n = m.labels.length; chamberLabels(m); if (m.labels.length > n) m.labels[n].kind = c.kind; }
  m.chambers = all;
  for (const r of m.rooms) m.labels.push({ x: r.x + r.w / 2, y: r.y + r.h / 2, anchor: centerCell(r) });
  for (const c of all) if (c.kind === 'collapse') for (let k = 0; k < 2; k++) { const a = rng.f() * TAU; m.rubble.push({ x: c.x + Math.cos(a) * c.r * 0.9, y: c.y + Math.sin(a) * c.r * 0.9, r: rng.rf(0.9, 1.4), n: rng.ri(16, 28), seed: rng.ri(1, 1e9) }); }
  mineFittings(m, rng, tunnels, hub);
  m.mine = { ore, shape, rails: m.rails.length };
  numberLabels(m, m.entrance || firstStair(m));
}
// Kiskot, tukipuut ja malmisuonet: pelkkää piirrosta, ei vaikuta kulkuun
function mineFittings(m, rng, tunnels, hub) {
  const C = m.cols, R = m.rows, cave = (x, y) => get(m, Math.floor(x), Math.floor(y)) === CAVE, used = new Map();
  m.rails = []; m.props = []; m.ore = [];
  for (const t of tunnels.filter(t => t.rail)) {
    let pts = [];
    for (const p of t.pts) { const k = Math.floor(p[0]) + ',' + Math.floor(p[1]); pts.push(p); if (used.has(k) && pts.length > 1) { pts[pts.length - 1] = used.get(k); break; } }
    // Liitos lähimpään kiskoon, jos tunneli päättyi sen viereen
    const e = pts[pts.length - 1]; let best = null; for (const q of used.values()) { const d = Math.hypot(q[0] - e[0], q[1] - e[1]); if (d > 0.1 && d < 3 && (!best || d < best.d)) best = { d, q }; }
    if (best) pts.push(best.q);
    if (m.entrance && t === tunnels[0]) { const [a, b] = [m.entrance[0] + 0.5, m.entrance[1] + 0.5], s = pts[0], ok = Math.abs(a - s[0]) < 0.6 || Math.abs(b - s[1]) < 0.6; if (ok) pts.unshift([a < 1 ? 0 : a > C - 1 ? C : s[0], b < 1 ? 0 : b > R - 1 ? R : s[1]]); }
    if (pts.length < 5) continue;
    for (const p of pts) used.set(Math.floor(p[0]) + ',' + Math.floor(p[1]), p);
    // Suorien päätepisteet; kulmat viistetään kaarteiksi
    const key = pts.filter((p, i) => !i || i === pts.length - 1 || Math.abs((p[0] - pts[i - 1][0]) * (pts[i + 1][1] - p[1]) - (p[1] - pts[i - 1][1]) * (pts[i + 1][0] - p[0])) > 1e-6);
    const out = [key[0]];
    for (let i = 1; i < key.length - 1; i++) { const a = key[i - 1], b = key[i], c = key[i + 1], la = Math.hypot(b[0] - a[0], b[1] - a[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]), ra = Math.min(0.9, la / 2), rc = Math.min(0.9, lc / 2);
      const A = [b[0] + (a[0] - b[0]) / la * ra, b[1] + (a[1] - b[1]) / la * ra], D = [b[0] + (c[0] - b[0]) / lc * rc, b[1] + (c[1] - b[1]) / lc * rc];
      for (const s of [0, 0.25, 0.5, 0.75, 1]) out.push([(1 - s) ** 2 * A[0] + 2 * s * (1 - s) * b[0] + s * s * D[0], (1 - s) ** 2 * A[1] + 2 * s * (1 - s) * b[1] + s * s * D[1]]); }
    out.push(key[key.length - 1]); m.rails.push({ pts: out, line: pts });
  }
  // Tukipuut poikittain suorille tunneliosuuksille
  for (const t of tunnels) for (let i = rng.ri(2, 4); i < t.pts.length - 2; i += rng.ri(4, 6)) {
    const [x, y] = t.pts[i], [a, b] = t.pts[i - 1], [c, d] = t.pts[i + 1], v = Math.abs(c - a) < 0.1, h = Math.abs(d - b) < 0.1; if (v === h) continue;
    const cx = Math.floor(v ? x - 0.01 : x - 0.5) + (v ? 0 : 0.5), cy = Math.floor(h ? y - 0.01 : y - 0.5) + (h ? 0 : 0.5), dx = v ? 1 : 0, dy = h ? 1 : 0;
    const px = Math.floor(v ? x - 0.01 : cx), py = Math.floor(h ? y - 0.01 : cy); let lo = 0, hi = 0; if (!cave(px, py)) continue;
    while (lo < 4 && cave(px - dx * (lo + 1), py - dy * (lo + 1))) lo++; while (hi < 4 && cave(px + dx * (hi + 1), py + dy * (hi + 1))) hi++;
    if (lo + hi + 1 > 4 || get(m, px - dx * (lo + 1), py - dy * (lo + 1)) !== ROCK || get(m, px + dx * (hi + 1), py + dy * (hi + 1)) !== ROCK) continue;
    const q = v ? { x0: px - lo, x1: px + hi + 1, y: py + 0.5, v } : { y0: py - lo, y1: py + hi + 1, x: px + 0.5, v }, mid = [v ? (q.x0 + q.x1) / 2 : q.x, v ? q.y : (q.y0 + q.y1) / 2];
    if (m.props.some(o => Math.hypot(o.mid[0] - mid[0], o.mid[1] - mid[1]) < 2.5) || m.labels.some(l => Math.hypot(l.x - mid[0], l.y - mid[1]) < 1.3)) continue;
    m.props.push({ ...q, mid });
  }
  // Suonet lähtevät louhoksen seinästä kallioon
  for (const c of m.chambers) {
    const wall = []; for (let j = Math.floor(c.y - c.r * 1.5); j <= c.y + c.r * 1.5; j++) for (let i = Math.floor(c.x - c.r * 1.5); i <= c.x + c.r * 1.5; i++) if (get(m, i, j) === ROCK && inb(m, i, j)) { let gx = 0, gy = 0; for (let d = 0; d < 4; d++) if (get(m, i + DX4[d], j + DY4[d]) === CAVE) { gx -= DX4[d]; gy -= DY4[d]; } if (gx || gy) wall.push([i + 0.5, j + 0.5, gx, gy]); }
    const n = c.kind === 'collapse' ? 1 : c.kind === 'pillarhall' ? 9 : c.kind === 'hoisthall' ? 2 : c.kind === 'face' ? 3 : rng.ri(3, 5);
    for (let k = 0; k < n && wall.length; k++) {
      let [x, y, gx, gy] = wall.splice(Math.floor(rng.f() * wall.length), 1)[0], a = Math.atan2(gy, gx) + rng.rf(-0.9, 0.9); const pts = [];
      for (let s = 0; s < rng.ri(5, 11); s++) { if (get(m, Math.floor(x), Math.floor(y)) !== ROCK || !inb(m, Math.floor(x), Math.floor(y))) break; pts.push([x, y, rng.rf(0.1, 0.24), rng.f() * Math.PI]); a += rng.rf(-0.5, 0.5); x += Math.cos(a) * 0.38; y += Math.sin(a) * 0.38; }
      if (pts.length > 1) m.ore.push(pts);
    }
  }
}
// Vaunut kiskoille: kalusteita, joten ne noudattavat Kalusteet-valintaa
function mineCarts(m, opt) {
  const rng = makeRng((opt.seed ^ 0xca27) >>> 0); m.furniture = m.furniture || [];
  for (const r of m.rails) {
    if (rng.f() < 0.25) continue;
    for (let t = 0; t < 20; t++) {
      const i = rng.ri(1, r.line.length - 2), [x, y] = r.line[i], [a, b] = r.line[i + 1], [c, d] = r.line[i - 1];
      if (x < 2 || y < 2 || x > m.cols - 2 || y > m.rows - 2 || (Math.abs(a - c) > 0.1 && Math.abs(b - d) > 0.1)) continue;
      if (m.labels.some(l => Math.hypot(l.x - x, l.y - y) < 1.5) || m.stairs.some(s => x > s.x - 1.5 && x < s.x + s.w + 1.5 && y > s.y - 1.5 && y < s.y + s.h + 1.5) || m.props.some(p => Math.hypot(p.mid[0] - x, p.mid[1] - y) < 1) || m.rubble.some(q => Math.hypot(q.x - x, q.y - y) < q.r + 0.6) || m.furniture.some(f => Math.hypot(f.x + f.w / 2 - x, f.y + f.h / 2 - y) < 1.3)) continue;
      m.furniture.push({ t: 'minecart', x: x - 0.5, y: y - 0.5, w: 1, h: 1, rot: Math.abs(a - c) > Math.abs(b - d) ? 0 : Math.PI / 2, full: rng.f() < 0.6, ore: m.mine.ore }); break;
    }
  }
}
// Muste: ratapölkyt ja kiskot, tukipuut, malmi
function drawMine(ctx, m, P) {
  ctx.save(); ctx.strokeStyle = INK; ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
  const each = (pts, step, f) => { let left = step / 2; for (let i = 1; i < pts.length; i++) { const [a, b] = pts[i - 1], [c, d] = pts[i], L = Math.hypot(c - a, d - b); if (!L) continue; let s = left; for (; s < L; s += step) f(a + (c - a) * s / L, b + (d - b) * s / L, (c - a) / L, (d - b) / L); left = s - L; } };
  ctx.fillStyle = '#fff'; ctx.lineWidth = Math.max(0.7, P * 0.025);
  for (const r of m.rails) each(r.pts, 0.42, (x, y, dx, dy) => { ctx.save(); ctx.translate(x * P, y * P); ctx.rotate(Math.atan2(dy, dx)); ctx.beginPath(); ctx.rect(-P * 0.07, -P * 0.42, P * 0.14, P * 0.84); ctx.fill(); ctx.stroke(); ctx.restore(); });
  ctx.lineWidth = Math.max(1.1, P * 0.06);
  for (const r of m.rails) for (const s of [-0.27, 0.27]) { ctx.beginPath(); r.pts.forEach(([x, y], i) => { const a = r.pts[Math.max(0, i - 1)], b = r.pts[Math.min(r.pts.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; const X = (x - (b[1] - a[1]) / L * s) * P, Y = (y + (b[0] - a[0]) / L * s) * P; i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); }); ctx.stroke(); }
  for (const p of m.props) { ctx.lineWidth = Math.max(1, P * 0.045); ctx.fillStyle = '#fff';
    const b = propBox(p); ctx.fillRect(...b.map(v => v * P)); ctx.strokeRect(...b.map(v => v * P));
    ctx.lineWidth = Math.max(0.6, P * 0.02); ctx.beginPath(); if (p.v) { ctx.moveTo(b[0] * P, p.y * P); ctx.lineTo((b[0] + b[2]) * P, p.y * P); } else { ctx.moveTo(p.x * P, b[1] * P); ctx.lineTo(p.x * P, (b[1] + b[3]) * P); } ctx.stroke(); }
  ctx.fillStyle = '#fff'; ctx.lineWidth = Math.max(0.9, P * 0.035);
  for (const v of m.ore) for (const q of v) { orePath(ctx, q, P); ctx.fill(); ctx.stroke(); }
  ctx.restore();
}
const propBox = p => p.v ? [p.x0 - 0.12, p.y - 0.11, p.x1 - p.x0 + 0.24, 0.22] : [p.x - 0.11, p.y0 - 0.12, 0.22, p.y1 - p.y0 + 0.24];
function orePath(ctx, [x, y, r, a], P) { ctx.beginPath(); for (let k = 0; k < 5; k++) { const t = a + k / 5 * TAU, d = r * (k % 2 ? 0.75 : 1.1); k ? ctx.lineTo((x + Math.cos(t) * d) * P, (y + Math.sin(t) * d) * P) : ctx.moveTo((x + Math.cos(t) * d) * P, (y + Math.sin(t) * d) * P); } ctx.closePath(); }
// Väri kertovana: puu ruskeaksi, malmi omaan sävyynsä
function tintMine(ctx, m, P) {
  ctx.save(); ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = 'rgb(214,170,116)'; for (const p of m.props) ctx.fillRect(...propBox(p).map(v => v * P));
  ctx.strokeStyle = 'rgba(190,140,90,0.55)'; ctx.lineWidth = P * 0.8; ctx.lineJoin = 'round'; for (const r of m.rails) { ctx.beginPath(); r.pts.forEach(([x, y], i) => i ? ctx.lineTo(x * P, y * P) : ctx.moveTo(x * P, y * P)); ctx.stroke(); }
  ctx.globalCompositeOperation = 'source-over'; const c = ORE_COL[m.mine.ore]; ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.9, P * 0.035);
  for (const v of m.ore) for (const q of v) { orePath(ctx, q, P); ctx.fillStyle = rgb(c); ctx.fill(); ctx.stroke(); ctx.fillStyle = 'rgba(255,255,255,0.45)'; orePath(ctx, [q[0] - q[2] * 0.25, q[1] - q[2] * 0.25, q[2] * 0.35, q[3]], P); ctx.fill(); }
  ctx.restore();
}

// Pääportti: suora, kahden ruudun levyinen käytävä huoneen seinästä kartan reunaan ja pariovet huoneeseen.
// Käytävän sivuilla pitää olla kalliota, jottei se sulaudu muihin tiloihin. Lyhin kelvollinen valitaan.
function dungeonGate(m, rng) {
  const C = m.cols, R = m.rows, best = [];
  const rock = (x, y) => !inb(m, x, y) || m.grid[y * C + x] === ROCK;
  for (const r of m.rooms) {
    if (r.shape !== 'rect' || r.cell || r.corridor || r.anchor) continue;
    for (let d = 0; d < 4; d++) {
      const dx = DX4[d], dy = DY4[d], horiz = dx !== 0, span = horiz ? r.h : r.w;
      if (span < 4) continue;
      for (let o = 1; o + 1 < span - 1; o++) {
        // Seinän ulkopuolinen ensimmäinen rivi ja kaksi rinnakkaista ruutua
        const sx = dx > 0 ? r.x + r.w : dx < 0 ? r.x - 1 : r.x + o, sy = dy > 0 ? r.y + r.h : dy < 0 ? r.y - 1 : r.y + o;
        const px = horiz ? 0 : 1, py = horiz ? 1 : 0, cells = [];
        let x = sx, y = sy, ok = true;
        while (inb(m, x, y)) {
          if (!rock(x, y) || !rock(x + px, y + py) || !rock(x - px, y - py) || !rock(x + 2 * px, y + 2 * py)) { ok = false; break; }
          cells.push([x, y], [x + px, y + py]); x += dx; y += dy;
        }
        if (!ok || cells.length < 4) continue;
        best.push({ len: cells.length / 2 + rng.f() * 3, r, d, sx, sy, px, py, cells, edge: [x - dx, y - dy] });
      }
    }
  }
  if (!best.length) return false;
  best.sort((a, b) => a.len - b.len);
  const g = best[Math.min(best.length - 1, rng.ri(0, 2))], dx = DX4[g.d], dy = DY4[g.d];
  for (const [x, y] of g.cells) m.grid[y * C + x] = BUILT;
  // Pariovet: huoneen kaksi reunaruutua, ovet ulospäin käytävään
  for (const k of [0, 1]) m.doors.push({ rx: g.sx - dx + k * g.px, ry: g.sy - dy + k * g.py, dx, dy, type: 'door', gate: true });
  m.entrance = g.edge; m.gate = { x: g.edge[0], y: g.edge[1], dx, dy, px: g.px, py: g.py };
  return true;
}
const firstStair = m => m.stairs[0] ? [m.stairs[0].x, m.stairs[0].y] : [Math.floor(m.chambers[0].x), Math.floor(m.chambers[0].y)];
function genCaveMap(m, rng, noise, opt) {
  genCave(m, rng, noise, opt, 1);
  if (opt.entrance !== false) caveEntrance(m, rng);
  computeWater(m, noise);
  seaPier(m);
  addRubble(m, rng, rng.ri(2, 4));
  connectDry(m, m.entrance || firstStair(m), 'stones');
  chamberLabels(m);
  numberLabels(m, m.entrance || firstStair(m));
}
function mixZone(m, seed) {
  const zr = makeRng((seed ^ 0x51d3) >>> 0), C = m.cols, R = m.rows, horiz = C >= R, first = zr.f() < 0.5;
  const L = horiz ? C : R, cut = L * zr.rf(0.44, 0.56), gap = 2.5;
  const lo = first ? 0 : cut, hi = first ? cut : L;
  const z = { horiz, cut, first,
    cave: (x, y, r) => { const v = horiz ? x : y; return first ? v + r < cut - gap / 2 : v - r > cut + gap / 2; },
    hall: (x, y, w, h) => { const a = horiz ? x : y, b = horiz ? x + w : y + h; return first ? a > cut + gap / 2 : b < cut - gap / 2; },
    cx: horiz ? (lo + hi) / 2 : C / 2, cy: horiz ? R / 2 : (lo + hi) / 2, w: horiz ? hi - lo : C, h: horiz ? R : hi - lo };
  return z;
}
// Varmistus: salit ja portaat, joihin ei päästä kuivin jaloin, liitetään käytävällä saavutettavaan osaan (ja sillat uudelleen).
function ensureHallsReachable(m, start) {
  const C = m.cols;
  for (let it = 0; it < 4; it++) {
    const R0 = m.dryReach; if (!R0) break;
    const lost = m.rooms.filter(r => { const [x, y] = centerCell(r); return !R0[y * C + x]; });
    for (const s of m.stairs) if (!R0[s.y * C + s.x]) { const r = m.rooms.find(o => o.id === m.room[s.y * C + s.x]); if (r && !lost.includes(r)) lost.push(r); }
    if (!lost.length) break;
    for (const r of lost) { const [sx, sy] = centerCell(r);
      const p = findPath(m, sx, sy, (x, y) => !!R0[y * C + x] && m.room[y * C + x] !== r.id, corridorCost(m, r.id, -2), () => 0); if (p) carvePath(m, p); }
    connectDry(m, start, 'bridge');
  }
}
// Sekoituksen tiheys: luolan kammioiden ja salien määrä (0 = vähän, 5 = paljon)
const mixCaveF = (d, blend) => blend ? 0.45 + 0.13 * d : 0.35 + 0.3 * d;   // sekoitetussa luola ei saa viedä salien tilaa
const mixHalls = (m, d, share, factor) => Math.max(d === 0 ? 1 : 2, Math.round(m.cols * m.rows * share / (150 - 20 * d) * Math.min(1, d) * factor));
function genMixed(m, rng, noise, opt) {
  if ((opt.mixLayout ?? 'split') === 'split') return genMixedSplit(m, rng, noise, opt);
  // Sellit ja kääpiöhallit tarvitsevat yhtenäistä kalliota: luola kaivetaan niille varatun alueen ulkopuolelle.
  const preV = resolveChoice(opt.variant, DUNGEON_VARIANTS, opt.seed, 0x6a11), MC = m.cols, MR = m.rows;
  let mz = null;
  if (preV === 'cells') mz = { cave: (x, y, r) => Math.abs(y - MR / 2) - r > 7 || x + r < MC * 0.12 || x - r > MC * 0.88, cx: MC / 2, cy: MR * 0.15, w: MC, h: MR * 0.25 };
  else if (preV === 'dwarf') { const hs = Math.min(MC, MR) * 0.3; mz = { cave: (x, y, r) => Math.abs(x - MC / 2) - r > hs || Math.abs(y - MR / 2) - r > hs, cx: MC * 0.13, cy: MR / 2, w: MC * 0.2, h: MR }; }
  if (mz) {
    // Jos varattu alue jättää luolalle liian vähän tilaa (pieni kartta), luola tehdään ilman varausta.
    const g0 = m.grid.slice(), r0 = m.room.slice(), s0 = m.stairs.slice(), rm0 = m.rooms.slice();
    genCave(m, rng, noise, { ...opt, zone: mz }, 0.6 * mixCaveF(opt.density, true));
    if (m.chambers.filter(c => !c.anchor).length < 3) { m.grid.set(g0); m.room.set(r0); m.stairs = s0; m.rooms = rm0; m.lake = null; m.river = null; m.seaPool = null; genCave(m, rng, noise, opt, 0.6 * mixCaveF(opt.density, true)); }
  } else genCave(m, rng, noise, opt, 0.6 * mixCaveF(opt.density, true));
  if (opt.entrance !== false) caveEntrance(m, rng);
  computeWater(m, noise);
  const bigDry = bigDryCells(m);
  const BV = builtVariant(m, opt, () => true, m.cols / 2, m.rows / 2, m.cols * 0.7, m.rows * 0.7);
  if (BV.factor > 0) placeRooms(m, rng, m.rooms.length + mixHalls(m, opt.density, 0.4, BV.factor), m.variant !== 'maze', BV.sz);
  // Liitä salit luolaan tai jo liitettyyn saliin, lähimmät ensin
  const C = m.cols, connected = new Set();
  const nearCave = r => Math.min(...m.chambers.map(c => Math.hypot(c.x - r.x - r.w / 2, c.y - r.y - r.h / 2)));
  for (const r of m.rooms.slice().sort((a, b) => nearCave(a) - nearCave(b))) {
    if (r.cell || r.dw) continue;
    const [sx, sy] = centerCell(r);
    const goal = (x, y) => { const k = y * C + x; return (m.grid[k] === CAVE && bigDry[k]) || (m.room[k] >= 0 && m.room[k] !== r.id && connected.has(m.room[k])); };
    const p = findPath(m, sx, sy, goal, corridorCost(m, r.id, -2), () => 0);
    if (p) { carvePath(m, p); connected.add(r.id); }
    if (rng.f() < opt.loops * 0.5) { const p2 = findPath(m, sx, sy, (x, y) => m.grid[y * C + x] === CAVE && bigDry[y * C + x], corridorCost(m, r.id, -2), () => 0); if (p2) carvePath(m, p2); }
  }
  findDoors(m, rng);
  addStairs(m, rng, (opt.anchors || []).length ? 0 : 1);
  addPillars(m, makeRng((opt.seed ^ 0x4b1d) >>> 0));
  addRubble(m, rng, rng.ri(1, 3));
  connectDry(m, m.entrance || firstStair(m), 'bridge');
  ensureHallsReachable(m, m.entrance || firstStair(m));
  seaPier(m);
  chamberLabels(m);
  for (const r of m.rooms) m.labels.push({ x: r.x + r.w / 2, y: r.y + r.h / 2, anchor: centerCell(r) });
  numberLabels(m, m.entrance || firstStair(m));
}
// Luolaston pohja sekoituksen rakennetulle alueelle: palauttaa kerroin- ja kokoasetukset placeRoomsille.
function builtVariant(m, opt, ok, zx, zy, zw, zh) {
  const variant = resolveChoice(opt.variant, DUNGEON_VARIANTS, opt.seed, 0x6a11), vr = makeRng((opt.seed ^ 0x4b1d) >>> 0);
  m.variant = variant; let factor = 1, sz = null;
  const hallAt = (w, h, shape, spread) => { for (let at = 0; at < 60; at++) { const x = zx + vr.rf(-spread, spread) * zw, y = zy + vr.rf(-spread, spread) * zh; if (!ok(Math.round(x - w / 2), Math.round(y - h / 2), w, h)) continue; if (addHall(m, x, y, w, h, shape)) return true; } return false; };
  if (variant === 'greathall') {
    for (let at = 0; at < 8; at++) { const sc = 1 - at * 0.06, shape = vr.pick(['rect', 'rect', 'oct', 'round']); let w = Math.max(7, Math.round(zw * vr.rf(0.45, 0.6) * sc)), h = Math.max(7, Math.round(zh * vr.rf(0.35, 0.5) * sc)); if (shape === 'round') w = h = Math.min(w, h) | 1; if (hallAt(w, h, shape, 0.1)) break; }
    factor = 0.6;
  } else if (variant === 'halls') {
    const n = clamp(Math.round(zw * zh / 700), 2, 4); let made = 0;
    for (let at = 0; at < 30 && made < n; at++) { const shape = vr.pick(['rect', 'rect', 'oct', 'round']); let w = vr.ri(7, 11), h = vr.ri(6, 9); if (shape === 'round') w = h = Math.min(w, h) | 1; if (hallAt(w, h, shape, 0.4)) made++; }
    factor = 0.5;
  } else if (variant === 'cells') {
    if (addCellBlock(m, vr, ok, Math.max(0, Math.round(zx - zw / 2)), Math.round(zw))) factor = 0.4; else m.variant = 'classic';
  } else if (variant === 'maze') { sz = [2, 4, 2, 4]; factor = 1.8; }
  else if (variant === 'dwarf') { if (dwarfHalls(m, vr, ok, zx, zy, zw, zh)) factor = 0; else m.variant = 'classic'; }
  return { factor, sz };
}
// Sekoitus "erillään": luola kartan toisella puolella, rakennetut salit toisella; 1–2 käytävää yhdistää ne.
function genMixedSplit(m, rng, noise, opt) {
  const Z = mixZone(m, opt.zoneSeed ?? opt.seed), C = m.cols; m.zone = Z;
  const anchors = opt.anchors || [];
  const onCave = s => (Z.horiz ? s.x + s.w / 2 : s.y + s.h / 2) < Z.cut === Z.first;
  genCave(m, rng, noise, { ...opt, anchors: anchors.filter(onCave), riverAvoid: anchors, zone: Z }, 0.5 * mixCaveF(opt.density));
  if (opt.entrance !== false) caveEntrance(m, rng);
  computeWater(m, noise);
  const bigDry = bigDryCells(m);
  anchorRooms(m, rng, anchors.filter(s => !onCave(s)));
  const L = Z.horiz ? m.cols : m.rows, hlo = Z.first ? Z.cut : 0, hhi = Z.first ? L : Z.cut, hc = (hlo + hhi) / 2, hs = hhi - hlo;
  const BV = builtVariant(m, opt, (x, y, w, h) => Z.hall(x, y, w, h), Z.horiz ? hc : m.cols / 2, Z.horiz ? m.rows / 2 : hc, Z.horiz ? hs : m.cols, Z.horiz ? m.rows : hs);
  if (BV.factor > 0) placeRooms(m, rng, m.rooms.length + mixHalls(m, opt.density, 0.5, BV.factor), m.variant !== 'maze', BV.sz, (x, y, w, h) => Z.hall(x, y, w, h));
  const distCut = r => Math.abs((Z.horiz ? r.x + r.w / 2 : r.y + r.h / 2) - Z.cut);
  const connected = new Set(), maxLinks = rng.ri(1, 2); let links = 0;
  const caveGoal = k => m.grid[k] === CAVE && bigDry[k];
  // Ensin luolaa lähimmät salit; liittymättä jääneitä yritetään uudelleen, ja viimeisenä mihin tahansa kuivaan luolaan (sillat liittävät sen).
  const dryCave = k => m.grid[k] === CAVE && !(m.wet && m.wet[k]);
  for (let pass = 0; pass < 3; pass++) for (const r of m.rooms.slice().sort((a, b) => distCut(a) - distCut(b))) {
    if (connected.has(r.id) || r.cell || r.dw) continue;
    const [sx, sy] = centerCell(r);
    const toRoom = k => m.room[k] >= 0 && m.room[k] !== r.id && connected.has(m.room[k]);
    const tiers = pass === 0 ? [k => toRoom(k) || (links < maxLinks && caveGoal(k)), k => toRoom(k) || caveGoal(k)] : [k => toRoom(k) || caveGoal(k), k => toRoom(k) || dryCave(k)];
    let p = null; for (const ok of tiers) { p = findPath(m, sx, sy, (x, y) => ok(y * C + x), corridorCost(m, r.id, -2), () => 0); if (p) break; }
    if (p) { const [ex, ey] = p[p.length - 1]; if (m.grid[ey * C + ex] === CAVE) links++; carvePath(m, p); connected.add(r.id); }
  }
  // Silmukat vain salien välillä
  for (const r of m.rooms) if (!r.cell && !r.dw && rng.f() < opt.loops * 0.6) {
    const [sx, sy] = centerCell(r), near = m.rooms.filter(o => o !== r).sort((a, b) => Math.hypot(a.x - r.x, a.y - r.y) - Math.hypot(b.x - r.x, b.y - r.y))[1];
    if (!near) continue;
    const p = findPath(m, sx, sy, (x, y) => m.room[y * C + x] === near.id, corridorCost(m, r.id, -2), () => 0); if (p) carvePath(m, p);
  }
  findDoors(m, rng);
  addStairs(m, rng, anchors.length ? 0 : 1);
  addPillars(m, makeRng((opt.seed ^ 0x4b1d) >>> 0));
  addRubble(m, rng, rng.ri(1, 3));
  const start = m.entrance || firstStair(m);
  connectDry(m, start, 'bridge');
  seaPier(m);
  ensureHallsReachable(m, start);
  chamberLabels(m);
  for (const r of m.rooms) m.labels.push({ x: r.x + r.w / 2, y: r.y + r.h / 2, anchor: centerCell(r) });
  numberLabels(m, start);
}
// ================= Oma luonnos kartan pohjana =================
// Käyttäjän maalaama ruudukko (sketch.mjs) antaa salit, luolat, käytävät ja veden. Generaattori siistii muodot, yhdistää irralliset osat,
// lisää ovet, portaat, sisäänkäynnin, sillat ja pylväät; kalusteet, väki ja ansat tulevat kuten muissakin kartoissa.
const sketched = o => SKETCH_TYPES.includes(o.type) && sketchUsed(o.sketch);
// Yhtenäinen maalattu sali suorakaiteiksi: suurin antaa huoneen paikan, muut liitetään siihen (esim. L-muoto)
function sketchHalls(m, grid) {
  const C = m.cols, left = new Uint8Array(C * m.rows), seen = new Uint8Array(C * m.rows);
  for (let y = 2; y < m.rows - 2; y++) for (let x = 2; x < C - 2; x++) if (grid[y * C + x] === SK.hall) left[y * C + x] = 1;
  const biggest = cells => {   // suurin täysi suorakaide annetuissa ruuduissa
    let best = null; const set = new Set(cells), run = new Map();
    for (const k of cells) run.set(k, 0);
    for (const k of cells.slice().sort((a, b) => b - a)) run.set(k, 1 + (set.has(k + 1) && (k + 1) % C ? run.get(k + 1) : 0));
    for (const k of cells) { let w = Infinity; for (let h = 1, q = k; set.has(q); h++, q += C) { w = Math.min(w, run.get(q)); if (!best || w * h > best.w * best.h) best = { x: k % C, y: (k / C) | 0, w, h }; } }
    return best;
  };
  for (let s = 0; s < left.length; s++) {
    if (!left[s] || seen[s]) continue; let comp = [s]; seen[s] = 1;
    for (const k of comp) for (const n of [k + 1, k - 1, k + C, k - C]) if (left[n] && !seen[n]) { seen[n] = 1; comp.push(n); }
    let hall = null;
    for (let i = 0; i < 12 && comp.length; i++) {
      const b = biggest(comp); if (!b) break; if (Math.min(b.w, b.h) < 2) { if (!i) for (const k of comp) grid[k] = SK.corridor; break; }
      if (!hall) hall = addRoom(m, b.x, b.y, b.w, b.h, 'rect');
      else for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) { m.grid[y * C + x] = BUILT; m.room[y * C + x] = hall.id; hall.cells.push([x, y]); }
      comp = comp.filter(k => { const x = k % C, y = (k / C) | 0; return x < b.x || y < b.y || x >= b.x + b.w || y >= b.y + b.h; });
    }
  }
}
// Pyöreät salit: neliön muotoinen alue on ympyrä, muu kahdeksankulmio
function sketchRounds(m, grid) {
  const C = m.cols, seen = new Uint8Array(C * m.rows), list = [];
  for (let s = 0; s < grid.length; s++) {
    if (grid[s] !== SK.round || seen[s]) continue; const comp = [s]; seen[s] = 1;
    for (const k of comp) for (const n of [k % C < C - 1 ? k + 1 : k, k % C ? k - 1 : k, k + C, k - C]) if (grid[n] === SK.round && !seen[n]) { seen[n] = 1; comp.push(n); }
    const xs = comp.map(k => k % C), ys = comp.map(k => (k / C) | 0), x0 = Math.max(2, Math.min(...xs)), y0 = Math.max(2, Math.min(...ys)), w = Math.min(C - 3, Math.max(...xs)) - x0 + 1, h = Math.min(m.rows - 3, Math.max(...ys)) - y0 + 1; list.push({ comp, x0, y0, w, h });
  }
  for (const o of list) {
    const { comp, x0, y0, w, h } = o, free = () => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (m.room[y * C + x] >= 0) return false; return true; }, touch = () => { for (let y = y0 - 1; y <= y0 + h; y++) for (let x = x0 - 1; x <= x0 + w; x++) if (m.room[y * C + x] >= 0) return true; return list.some(p => p !== o && p.x0 <= x0 + w && p.y0 <= y0 + h && p.x0 + p.w >= x0 && p.y0 + p.h >= y0); };   // kiinni toisessa salissa: suorakulmainen
    if (w < 3 || h < 3 || !free()) { for (const k of comp) grid[k] = SK.corridor; continue; }
    addRoom(m, x0, y0, w, h, touch() ? 'rect' : Math.abs(w - h) <= 1 && Math.min(w, h) >= 4 ? (w === h ? 'round' : 'oct') : Math.min(w, h) >= 5 ? 'oct' : 'rect');
  }
}
function genSketch(m, rng, noise, opt) {
  const C = m.cols, R = m.rows, N = C * R, anchors = opt.anchors || [], base = opt.sketchBase ?? opt.type, { grid } = fitSketch(unpackSketch(opt.sketch), C, R);
  const near = (k, r, ok) => { const x = k % C, y = (k / C) | 0; for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (inb(m, x + a, y + b) && ok((y + b) * C + x + a)) return true; return false; };
  m.sketch = true;
  // Kapeat luolan ja veden vedot vähintään kahden ruudun levyisiksi, jotta hahmo mahtuu
  for (const v of [SK.cave, SK.water]) for (let k = 0; k < N; k++) {
    if (grid[k] !== v) continue; const x = k % C, y = (k / C) | 0, sq = (a, b) => [[0, 0], [1, 0], [0, 1], [1, 1]].map(([p, q]) => inb(m, x + a + p, y + b + q) ? (y + b + q) * C + x + a + p : -1), all = [[0, 0], [-1, 0], [0, -1], [-1, -1]].map(([a, b]) => sq(a, b));
    if (all.some(s => s.every(n => n >= 0 && grid[n] === v))) continue;
    const s = all.find(q => q.every(n => n >= 0 && (grid[n] === v || !grid[n]))); if (s) for (const n of s) grid[n] = v;
  }
  // Kartan reunaan asti maalattu luola tai käytävä on sisäänkäynti
  let door = null, mouthCave = false; if (opt.entrance !== false) { const seen = new Set();
    for (let k = 0; k < N; k++) { const edge = q => { const x = q % C, y = (q / C) | 0; return (x === 0 || y === 0 || x === C - 1 || y === R - 1) && (grid[q] === SK.cave || grid[q] === SK.corridor); };
      if (seen.has(k) || !edge(k)) continue; const run = [k]; seen.add(k);
      for (const q of run) for (const n of [q % C < C - 1 ? q + 1 : q, q % C ? q - 1 : q, q + C, q - C]) if (n >= 0 && n < N && !seen.has(n) && edge(n)) { seen.add(n); run.push(n); }
      if (!door || run.length > door.length) door = run; } }
  if (door) { mouthCave = grid[door[door.length >> 1]] === SK.cave; const e = door[door.length >> 1], x = e % C, y = (e / C) | 0, side = x === 0 || x === C - 1; door = side ? [x, clamp(y, 3, R - 4)] : [clamp(x, 3, C - 4), y]; }   // ei kartan kulmassa
  const inside = k => { const x = k % C, y = (k / C) | 0; return x >= 2 && y >= 2 && x < C - 2 && y < R - 2; };   // reunalle asti tulee vain sisäänkäynti ja vesi
  sketchHalls(m, grid); sketchRounds(m, grid);
  // Vesi: kivetön ranta ympärille; veden reuna pehmennetään maalatusta alueesta
  const wet = new Uint8Array(N); let any = false;
  for (let k = 0; k < N; k++) if (grid[k] === SK.water && m.grid[k] === ROCK) { m.grid[k] = CAVE; wet[k] = 1; any = true; }
  if (any) {
    for (let k = 0; k < N; k++) if (m.grid[k] === ROCK && grid[k] !== SK.corridor && near(k, 1, n => wet[n])) m.grid[k] = CAVE;
    sketchWater(m, wet, noise);
  }
  for (let k = 0; k < N; k++) if (grid[k] === SK.cave && m.grid[k] === ROCK && inside(k)) m.grid[k] = CAVE;
  // Luolan reuna elää siemenen mukaan, mutta ei kasva kiinni muihin alueisiin
  const grown = []; for (let k = 0; k < N; k++) { const x = k % C, y = (k / C) | 0;
    if (m.grid[k] === ROCK && x > 2 && y > 2 && x < C - 3 && y < R - 3 && noise.fbm(x * 0.45 + 7, y * 0.45 + 3, 2) > 0.55 && near(k, 1, n => grid[n] === SK.cave && m.grid[n] === CAVE) && !near(k, 2, n => m.grid[n] === BUILT || grid[n] === SK.corridor)) grown.push(k); }
  for (const k of grown) m.grid[k] = CAVE;
  for (let k = 0; k < N; k++) if (grid[k] === SK.corridor && m.grid[k] === ROCK && inside(k)) m.grid[k] = BUILT;
  if (door) {
    const [x, y] = door, far = [x, C - 1 - x, y, R - 1 - y], d = far.indexOf(Math.min(...far)), dx = [1, -1, 0, 0][d], dy = [0, 0, 1, -1][d], cave = mouthCave && !near((y + dy * 2) * C + x + dx * 2, 2, k => m.room[k] >= 0);   // salin seinään avautuva suu on käytävä
    for (let n = 0; n < 3; n++) for (const o of cave ? [-1, 0, 1] : [0]) { const a = x + dx * n + (dy ? o : 0), b = y + dy * n + (dx ? o : 0), k = b * C + a; if (inb(m, a, b) && m.grid[k] === ROCK) m.grid[k] = cave ? CAVE : BUILT; }
  }
  sketchWalls(m);
  // Käytävän pää, joka jää ruudun tai parin päähän toisesta alueesta, jatketaan perille
  for (let k = 0; k < N; k++) {
    if (grid[k] !== SK.corridor || m.grid[k] !== BUILT || m.room[k] >= 0) continue;
    const x = k % C, y = (k / C) | 0, open = [0, 1, 2, 3].filter(d => walkable(get(m, x + DX4[d], y + DY4[d]))); if (open.length !== 1) continue;
    const dx = -DX4[open[0]], dy = -DY4[open[0]], gap = [1, 2, 3].find(n => walkable(get(m, x + dx * n, y + dy * n))); if (gap > 1) for (let n = 1; n < gap; n++) m.grid[(y + dy * n) * C + x + dx * n] = BUILT;
  }
  for (const s of anchors) sketchStair(m, rng, s);
  sketchWalls(m);
  const drawn = m.rooms.length;
  if (opt.sketchFill) placeRooms(m, rng, drawn + Math.max(1, Math.round(C * R / (150 - 20 * opt.density) * Math.min(1, opt.density))), true);
  sketchChambers(m, wet);
  // Sisäänkäynti: maalattu aukko, portti, luolan suu tai portaat
  if (door && walkable(get(m, ...door))) m.entrance = door;
  else if (opt.entrance !== false && opt.entry === 'gate') dungeonGate(m, makeRng((opt.seed ^ 0x6a7e) >>> 0));
  const mouth = () => { const e = sketchMouth(m, rng); if (e) { m.entrance = e; sketchWalls(m); } };
  if (opt.entrance !== false && !m.entrance && base !== 'dungeon' && m.chambers.length) mouth();
  joinSketch(m, rng, opt, drawn);
  if (m.waterF) computeWater(m, noise);
  findDoors(m, rng);
  if (opt.entrance !== false && !m.entrance) { const n = m.stairs.length; addStairs(m, rng, 1); if (m.stairs.length > n) { if (anchors.length) m.stairs.at(-1).goes = 'up'; } else { mouth(); joinSketch(m, rng, opt, m.rooms.length); m.doors = []; findDoors(m, rng); } if (m.waterF) computeWater(m, noise); }
  addPillars(m, makeRng((opt.seed ^ 0x4b1d) >>> 0));
  if (m.chambers.length) addRubble(m, rng, rng.ri(1, 3));
  const own = m.stairs.find(s => s.link === undefined) ?? m.stairs[0], any1 = () => { const k = m.grid.findIndex((v, i) => walkable(v) && !(m.wet && m.wet[i])); return [k % C, (k / C) | 0]; };
  const start = m.entrance ?? (own ? [own.x, own.y] : m.rooms[0] ? centerCell(m.rooms[0]) : any1());
  connectDry(m, start, 'bridge'); ensureHallsReachable(m, start);
  chamberLabels(m);
  for (const r of m.rooms) if (!r.corridor) m.labels.push({ x: r.x + r.w / 2, y: r.y + r.h / 2, anchor: centerCell(r) });
  numberLabels(m, start);
}
// Luolan ja salin välissä on aina seinä; yhteys on käytävä tai ovi kuten muissakin kartoissa (luolan reuna piirretään epätasaisena)
function sketchWalls(m) {
  for (let i = 0; i < 3; i++) { if (i) fixDiagonals(m); for (const r of m.rooms) for (const [x, y] of r.cells) for (let d = 0; d < 4; d++) { const k = (y + DY4[d]) * m.cols + x + DX4[d]; if (m.grid[k] === CAVE) m.grid[k] = ROCK; } }
}
// Vesikenttä maalatuista ruuduista: reunalla pehmennetty keskiarvo, syvemmällä etäisyys rannasta
function sketchWater(m, wet, noise) {
  const C = m.cols, R = m.rows, at = (x, y) => wet[clamp(y, 0, R - 1) * C + clamp(x, 0, C - 1)], dist = new Float32Array(C * R).fill(99), q = [];
  for (let k = 0; k < wet.length; k++) if (!wet[k]) { dist[k] = 0; q.push(k); }
  for (let h = 0; h < q.length; h++) { const x = q[h] % C, y = (q[h] / C) | 0; for (let d = 0; d < 4; d++) { const nx = x + DX4[d], ny = y + DY4[d], n = ny * C + nx; if (inb(m, nx, ny) && dist[n] > dist[q[h]] + 1) { dist[n] = dist[q[h]] + 1; q.push(n); } } }
  m.waterFlow = !dist.some(v => v > 3 && v < 99);   // kapea vesi virtaa, laaja lainehtii
  m.waterF = (u, v) => {
    const cx = Math.floor(u), cy = Math.floor(v); let s = 0, n = 0;
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const w = Math.exp(-((cx + a + 0.5 - u) ** 2 + (cy + b + 0.5 - v) ** 2) / 0.9); n += w; s += w * at(cx + a, cy + b); }
    if (!s) return 2; const deep = dist[clamp(cy, 0, R - 1) * C + clamp(cx, 0, C - 1)];
    return (0.45 - s / n) * 1.5 - (deep < 99 ? Math.max(0, deep - 2) * 0.5 : 2) + (noise.fbm(u * 0.8 + 31, v * 0.8 + 17, 2) - 0.5) * 0.35;
  };
}
// Portaat toisesta kerroksesta: salin sisään, luolaan tai omaan pieneen huoneeseen, jos kohdalle ei ole piirretty mitään
function sketchStair(m, rng, s) {
  const C = m.cols, ring = [], own = []; for (let y = s.y - 1; y <= s.y + s.h; y++) for (let x = s.x - 1; x <= s.x + s.w; x++) { ring.push(y * C + x); if (x >= s.x && y >= s.y && x < s.x + s.w && y < s.y + s.h) own.push(y * C + x); }
  const room = m.room[own[0]], whole = room >= 0 && own.every(k => m.room[k] === room) && !m.rooms[room].corridor;
  if (!whole && ring.every(k => m.grid[k] === ROCK)) return anchorRooms(m, rng, [s]);
  const kind = ring.some(k => m.grid[k] === CAVE) && !ring.some(k => m.grid[k] === BUILT) ? CAVE : BUILT;
  if (!whole) for (const k of ring) if (m.grid[k] === ROCK || (kind === BUILT && own.includes(k))) m.grid[k] = kind;
  m.stairs.push({ x: s.x, y: s.y, w: s.w, h: s.h, dir: s.dir, link: s.link, goes: s.goes, spiral: s.spiral, ...(whole ? { room } : {}) });
}
// Luolan kammiot: väljimmät kohdat, joihin numero, kalusteet ja väki tulevat
function sketchChambers(m, wet) {
  const C = m.cols, dist = new Int32Array(m.grid.length).fill(-1), q = [], dry = k => m.grid[k] === CAVE && !wet[k];
  for (let k = 0; k < dist.length; k++) if (!dry(k)) { dist[k] = 0; q.push(k); }
  for (let h = 0; h < q.length; h++) for (let d = 0; d < 4; d++) { const x = q[h] % C + DX4[d], y = ((q[h] / C) | 0) + DY4[d], n = y * C + x; if (inb(m, x, y) && dist[n] < 0) { dist[n] = dist[q[h]] + 1; q.push(n); } }
  const list = []; for (let k = 0; k < dist.length; k++) if (dist[k] >= 2) list.push(k);
  list.sort((a, b) => dist[b] - dist[a] || a - b);
  for (const k of list) { const c = { x: k % C + 0.5, y: ((k / C) | 0) + 0.5, r: dist[k] + 0.5, asp: 1 }; if (m.chambers.every(o => Math.hypot(o.x - c.x, o.y - c.y) > Math.max(5, (o.r + c.r) * 1.15))) m.chambers.push(c); }
  // Pieni tai kapea luola ilman väljää kohtaa saa silti yhden kammion
  const seen = new Uint8Array(dist.length); for (const c of m.chambers) seen[Math.floor(c.y) * C + Math.floor(c.x)] = 2;
  const done = new Uint8Array(dist.length); for (let s = 0; s < dist.length; s++) { if (!dry(s) || done[s]) continue; const comp = [s]; done[s] = 1; for (const k of comp) for (const n of [k + 1, k - 1, k + C, k - C]) if (n >= 0 && n < dist.length && dry(n) && !done[n]) { done[n] = 1; comp.push(n); }
    if (comp.length >= 6 && !comp.some(k => seen[k] === 2) && !comp.some(k => [k + 1, k - 1, k + C, k - C].some(n => wet[n]))) { const k = comp.reduce((a, b) => dist[b] > dist[a] ? b : a); m.chambers.push({ x: k % C + 0.5, y: ((k / C) | 0) + 0.5, r: 1.5, asp: 1 }); } }
}
// Sisäänkäyntitunneli lähimmältä reunalta niin, ettei se puhkaise muita tiloja
function sketchMouth(m, rng) {
  const C = m.cols, R = m.rows, from = m.chambers.length ? m.chambers.map(c => [Math.floor(c.x), Math.floor(c.y)]) : m.rooms.filter(r => !r.corridor).map(centerCell), cand = [];
  if (!from.length) for (let k = 0; k < m.grid.length; k++) if (walkable(m.grid[k]) && (k % 7 === 0 || from.length < 2)) from.push([k % C, (k / C) | 0]);   // pelkkä käytävä tai vesi
  for (const [x, y] of from) for (let d = 0; d < 4; d++) {
    const dx = DX4[d], dy = DY4[d], home = m.room[y * C + x]; let i = x, j = y, left = false, hits = 0, n = 0;
    for (; inb(m, i, j); i += dx, j += dy, n++) for (const o of [-2, -1, 0, 1, 2]) { const a = i + (dy ? o : 0), b = j + (dx ? o : 0), v = get(m, a, b); if (o === 0 && v === ROCK) left = true; if (left && v !== ROCK && !(home >= 0 && m.room[b * C + a] === home)) hits++; }
    cand.push({ x, y, ex: i - dx, ey: j - dy, n: n + hits * 20, cave: home < 0 });
  }
  if (!cand.length) return null; cand.sort((a, b) => a.n - b.n); const c = cand[0].n >= 20 ? cand[0] : cand[Math.min(cand.filter(q => q.n < 20).length - 1, rng.ri(0, 2))];
  if (c.cave) { tunnel(m, rng, c.x + 0.5, c.y + 0.5, c.ex + 0.5, c.ey + 0.5, 1.25, true); fixDiagonals(m); }
  else for (let x = c.x, y = c.y; ; x += Math.sign(c.ex - x), y += Math.sign(c.ey - y)) { const k = y * C + x; if (m.grid[k] === ROCK) m.grid[k] = BUILT; if (x === c.ex && y === c.ey) break; }
  return [c.ex, c.ey];
}
// Käytävä jokaiseen osaan, johon ei muuten pääse: lähin ensin. Täytettyjen alueiden huoneille myös vaihtoehtoisia reittejä.
function joinSketch(m, rng, opt, drawn) {
  const C = m.cols, N = m.grid.length, skip = new Set();   // kartan kulman irralliset rantaruudut, joihin ei voi kaivaa
  for (let it = 0; it < 200; it++) {
    const comp = new Int32Array(N).fill(-1), list = [];
    for (let s = 0; s < N; s++) if (walkable(m.grid[s]) && comp[s] < 0) { const q = [s]; comp[s] = list.length; for (const k of q) for (let d = 0; d < 4; d++) { const x = k % C + DX4[d], y = ((k / C) | 0) + DY4[d], n = y * C + x; if (inb(m, x, y) && walkable(m.grid[n]) && comp[n] < 0) { comp[n] = list.length; q.push(n); } } list.push(q); }
    if (list.length < 2) break;
    const mid = list.map(q => { const k = q.reduce((a, b) => (m.room[b] >= 0) > (m.room[a] >= 0) ? b : a), r = m.rooms[m.room[k]]; return r ? centerCell(r) : [q[q.length >> 1] % C, (q[q.length >> 1] / C) | 0]; });
    const main = m.entrance ? comp[m.entrance[1] * C + m.entrance[0]] : comp[list.reduce((a, b) => b.length > a.length ? b : a)[0]];
    let best = -1, bd = Infinity; for (let i = 0; i < list.length; i++) if (i !== main && !list[i].some(k => skip.has(k))) { let d = Infinity; for (const k of list[main]) d = Math.min(d, Math.hypot(k % C - mid[i][0], ((k / C) | 0) - mid[i][1])); if (d < bd) { bd = d; best = i; } }
    if (best < 0) break; const [sx, sy] = mid[best], p = findPath(m, sx, sy, (x, y) => comp[y * C + x] === main, corridorCost(m, m.room[sy * C + sx] >= 0 ? m.room[sy * C + sx] : -2, -2), () => 0);
    if (!p?.some(([x, y]) => comp[y * C + x] < 0)) { skip.add(list[best][0]); continue; } carvePath(m, p);
  }
  for (const r of m.rooms.slice(drawn)) if (!r.anchor && !r.corridor && rng.f() < opt.loops * 0.5) {
    const near = m.rooms.filter(o => o !== r && !o.corridor).sort((a, b) => Math.hypot(a.x - r.x, a.y - r.y) - Math.hypot(b.x - r.x, b.y - r.y))[1]; if (!near) continue;
    const [sx, sy] = centerCell(r), p = findPath(m, sx, sy, (x, y) => m.room[y * C + x] === near.id, corridorCost(m, r.id, near.id), () => 0); if (p) carvePath(m, p);
  }
}
// ---------- Torni ----------
// Pohja: pyöreä, neliö tai kahdeksankulmio kartan keskellä. ri = sisäseinän säde, R = ulkoseinän säde.
// pick: 'round' / 'oval' / 'square' / 'oct'; muuten (satunnainen, vanhat tallennukset) arvotaan kuten ennen.
function towerShape(cols, rows, seed, pick) {
  const rng = makeRng((seed ^ 0x70e3a5) >>> 0);
  const rolled = rng.pick(['round', 'round', 'square', 'oct']), t = rng.rf(1.0, 1.3);
  const shape = pick === 'round' || pick === 'oval' ? 'round' : pick === 'square' || pick === 'oct' ? pick : rolled;
  let ri = (Math.min(cols, rows) / 2 - 2.5) * rng.rf(0.62, 0.85) - t;
  if (shape === 'square') ri = Math.round(ri);          // suora seinä osuu ruudukon viivaan
  // Soikea torni (osa pyöreistä, oma arpa): kaksi puoliympyrää ja suorat sivut kartan pidemmän akselin suuntaan
  let sh = shape, ox = 0, oy = 0;
  const r2 = makeRng((seed ^ 0x0a1e5) >>> 0);
  const ovalRoll = r2.f();
  if (shape === 'round' && pick !== 'round' && (pick === 'oval' || ovalRoll < 0.35)) {
    const horiz = cols >= rows, room = (horiz ? cols : rows) / 2 - 2.5 - (ri + t), h = Math.min(room, ri * r2.rf(0.4, 0.65));
    if (h >= 1.5) { sh = 'oval'; if (horiz) ox = h; else oy = h; }
  }
  // Kaksoistorni: kaksi pyöreää tornia ja yhdyssali kartan pidemmän akselin suuntaan (Satunnaisessa noin 10 %, oma arpa)
  if (pick === 'twin' || ((!pick || pick === 'random') && makeRng((seed ^ 0x7e1b) >>> 0).f() < 0.1)) {
    const horiz = cols >= rows, A = (horiz ? cols : rows) / 2 - 2.5, B = (horiz ? rows : cols) / 2 - 2.5;
    let R = Math.min(B * rng.rf(0.75, 0.9), A / 3.2), L = Math.min(R * rng.rf(2.1, 2.6) - 0.0, A - R);
    const tri = Math.max(2.5, R - t);
    return { shape: 'twin', cx: cols / 2, cy: rows / 2, ri: tri, R: tri + t, t, ox: horiz ? L : 0, oy: horiz ? 0 : L, hh: hallHalf(clamp(tri * 0.5, 1.5, 2.6), horiz ? rows / 2 : cols / 2) };
  }
  // Kolmiotorni (kärki ylöspäin): sisäsäde = sivujen etäisyys keskipisteestä; korkeus 3 × säde. Satunnaisessa noin 15 % (oma arpa).
  const triRoll = makeRng((seed ^ 0x7e1a) >>> 0).f();
  if (pick === 'tri' || ((!pick || pick === 'random') && triRoll < 0.15)) {
    const a = Math.min((rows - 5) / 3, (cols - 5) / (2 * Math.sqrt(3))) * rng.rf(0.85, 0.97);
    return { shape: 'tri', cx: cols / 2, cy: rows / 2 + a * 0.5, ri: a - t, R: a, t, ox: 0, oy: 0 };
  }
  return { shape: sh, cx: cols / 2, cy: rows / 2, ri, R: ri + t, t, ox, oy };
}
// Porrastettu kolmiotorni: ylemmät kerrokset kapenevat tasaisin askelin; alemman kerroksen katolle jää terassi kaiteineen.
function triStep(design, T) {
  if (!T || T.shape !== 'tri') return T;
  const n = design.floors.filter((f, i) => (f.type === 'tower' || f.type === 'fortress') && levelOf(design, i) >= 0).length;
  if (n < 2) return T;
  const step = Math.min(1.8, Math.max(0, (T.ri - 5.2) / (n - 1)));   // ylimpään kerrokseen jää tilaa portaille
  return step < 0.9 ? T : { ...T, step, minRi: T.ri - step * (n - 1) };
}
function stepTower(T, lvl) {
  if (!T || !T.step || lvl <= 0) return T;
  const d = T.step * lvl;
  return { ...T, ri: T.ri - d, R: T.R - d, terrace: T.R - T.step * (lvl - 1) };
}
// Soikean tornin keskijana: lähin piste janalla (muilla muodoilla keskipiste).
// Yhdyssalin seinä ei saa kulkea ruudun keskeltä: reunimmaisesta ruuturivistä jäisi vain puolikas
const hallHalf = (hh, c) => { const e = c + hh, f = e - Math.floor(e); return Math.abs(f - 0.5) < 0.15 ? Math.ceil(e) - c : hh; };
// Kaksoistorni ('twin'): kaksi pyöreää tornia keskijanan päissä (±L) ja niiden välissä kapeampi yhdyssali (sisäleveys 2·hh).
const twinParts = (T, x, y) => { const L = T.ox || T.oy, al = T.ox ? x - T.cx : y - T.cy, ac = T.ox ? y - T.cy : x - T.cx;
  const dA = Math.hypot(Math.abs(al) - L, ac), dH = Math.abs(al) <= L ? Math.abs(ac) + (T.ri - T.hh) : Infinity; return { L, al, ac, dA, dH }; };
const towerCore = (T, x, y) => {
  if (T.shape === 'twin') { const { L, al, ac, dA, dH } = twinParts(T, x, y);
    if (dA <= dH) { const c = Math.sign(al || 1) * L; return T.ox ? [T.cx + c, T.cy] : [T.cx, T.cy + c]; }
    const o = -Math.sign(ac || 1) * (T.ri - T.hh); return T.ox ? [x, T.cy + o] : [T.cx + o, y]; }
  return [T.ox ? clamp(x, T.cx - T.ox, T.cx + T.ox) : T.cx, T.oy ? clamp(y, T.cy - T.oy, T.cy + T.oy) : T.cy]; };
// "Etäisyys" keskipisteestä tornin muodon mukaan (ympyrä, neliö tai kahdeksankulmio).
function towerDist(T, x, y) {
  if (T.shape === 'twin') { const p = twinParts(T, x, y); return Math.min(p.dA, p.dH); }
  if (T.shape === 'tri') { const rx = x - T.cx, ry = y - T.cy; return Math.max(ry, -0.8660254 * rx - 0.5 * ry, 0.8660254 * rx - 0.5 * ry); }
  const dx = Math.abs(x - T.cx), dy = Math.abs(y - T.cy);
  if (T.shape === 'round') return Math.hypot(dx, dy);
  if (T.shape === 'oval') return Math.hypot(Math.max(0, dx - (T.ox || 0)), Math.max(0, dy - (T.oy || 0)));
  if (T.shape === 'square') return Math.max(dx, dy);
  return Math.max(dx, dy, (dx + dy) * Math.SQRT1_2);
}
// Seinän ulospäin osoittava normaali pisteen kohdalla.
function towerNormal(T, x, y) {
  const rx = x - T.cx, ry = y - T.cy, sx = Math.sign(rx) || 1, sy = Math.sign(ry) || 1;
  if (T.shape === 'round') { const L = Math.hypot(rx, ry) || 1; return [rx / L, ry / L]; }
  if (T.shape === 'tri') { const ns = [[0, 1], [-0.8660254, -0.5], [0.8660254, -0.5]]; let b = ns[0], bv = -Infinity; for (const n of ns) { const v = n[0] * rx + n[1] * ry; if (v > bv) { bv = v; b = n; } } return b; }
  if (T.shape === 'oval' || T.shape === 'twin') {
    const [px, py] = towerCore(T, x, y), qx = x - px, qy = y - py, L = Math.hypot(qx, qy);
    return L > 1e-6 ? [qx / L, qy / L] : T.ox ? [0, sy] : [sx, 0];
  }
  const ax = Math.abs(rx), ay = Math.abs(ry), dg = (ax + ay) * Math.SQRT1_2;
  if (T.shape === 'oct' && dg >= ax && dg >= ay) return [sx * Math.SQRT1_2, sy * Math.SQRT1_2];
  return ax >= ay ? [sx, 0] : [0, sy];
}
// Aukko muurissa (ovi, ikkuna tai ampuma-aukko) sisäreunan ruudun (i, j) kohdalla.
// Aukko on muurin keskilinjalla; neliön ja kahdeksankulmion nurkkiin ei tehdä aukkoja.
// Viisto ovi levennetään noin puolentoista ruudun aukoksi, jotta Foundryssa pääsee läpi myös vaaka- ja pystysiirroin.
function towerOpening(T, i, j, kind, hw) {
  if (kind === 'door') { const [nx, ny] = towerNormal(T, i + 0.5, j + 0.5);
    if (Math.abs(nx) > 0.25 && Math.abs(ny) > 0.25) for (const hw2 of [0.78, 0.66]) { const w = towerOpening0(T, i, j, kind, hw2); if (w) return w; } }
  return towerOpening0(T, i, j, kind, hw);
}
function towerOpening0(T, i, j, kind, hw) {
  const u = i + 0.5, v = j + 0.5, [nx, ny] = towerNormal(T, u, v), [kx, ky] = towerCore(T, u, v), rx = u - kx, ry = v - ky;
  const dot = rx * nx + ry * ny, dmid = (T.ri + T.R) / 2;
  const x = kx + rx - nx * dot + nx * dmid, y = ky + ry - ny * dot + ny * dmid;
  if (T.shape !== 'round') for (const s of [-1, 1]) {
    const px = x - ny * s * (hw + 0.6), py = y + nx * s * (hw + 0.6);
    if (Math.abs(towerDist(T, px, py) - dmid) > 0.2) return null;
  }
  return { x, y, nx, ny, hw, hd: T.t / 2 + 0.25, kind };
}
// Sisäseinän pinta ruudun (i, j) kohdalla: [x, y, nx, ny] (normaali osoittaa muuriin).
function towerFace(T, i, j) {
  const u = i + 0.5, v = j + 0.5, [nx, ny] = towerNormal(T, u, v), [kx, ky] = towerCore(T, u, v), rx = u - kx, ry = v - ky, dot = rx * nx + ry * ny;
  return [kx + rx - nx * dot + nx * T.ri, ky + ry - ny * dot + ny * T.ri, nx, ny];
}

// Rakennukset kuvataan luokittelufunktiolla m.classify(u, v) → maskiarvo (1 lattia, 3 maa, 4 muuri, 5 ilma, 0 kallio).
// Samaa funktiota käytetään ruudukkoon, kuvan maskiin ja Foundry-seinien jäljitykseen.
function fillGrid(m) {
  const C = m.cols;
  for (let j = 0; j < m.rows; j++) for (let i = 0; i < C; i++) {
    const v = m.classify(i + 0.5, j + 0.5);
    m.grid[j * C + i] = v === 1 ? BUILT : v === 2 ? CAVE : v === M_GROUND ? OUT : v === M_MASONRY ? WALL : v === M_AIR ? AIR : ROCK;
  }
}
// Ovesta kulkuyhteys ruudukkoon (numerointi etenee ovien kautta).
// Kulkeeko aukon läpi jokin ruuturivi tai -sarake? Foundryssa token siirtyy ruudun keskeltä toiseen, joten ruutujen väliin
// osuvasta ovesta pääsisi vain viistosti. half = seinän paksuuden puolikas.
function laneOpen(o, half) {
  const fit = (pos, n, k) => Math.abs(n) >= 0.35 && Math.abs(pos - Math.floor(pos) - 0.5) / Math.abs(n) + half * Math.abs(k / n) + 0.12 <= o.hw;
  return fit(o.y, o.nx, o.ny) || fit(o.x, o.ny, o.nx);
}
// Sama tarkemmin: suora reitti huoneen ruudusta aukon läpi ulkoruudun keskelle ilman, että oven edessä on toinen seinä
function laneClear(m, o) {
  const free = (u, v) => { if (m.classify(u, v) !== M_MASONRY) return true; const a = u - o.x, b = v - o.y; return Math.abs(-a * o.ny + b * o.nx) < o.hw - 0.02 && Math.abs(a * o.nx + b * o.ny) < o.hd; };
  for (const horiz of [true, false]) {
    const n = horiz ? o.nx : o.ny; if (Math.abs(n) < 0.35) continue;
    const at = horiz ? o.y : o.x, dir = Math.sign(n), from = horiz ? o.x : o.y;
    for (const c of [Math.floor(at) + 0.5, Math.floor(at) - 0.5, Math.floor(at) + 1.5]) {
      if (Math.abs(c - at) / Math.abs(n) > o.hw) continue;
      const mid = from - (c - at) * (horiz ? o.ny : o.nx) / n, half = o.hd / Math.abs(n) + 0.1;
      const a = dir > 0 ? Math.floor(mid - half - 0.5) + 0.5 : Math.ceil(mid + half + 0.5) - 0.5, b = dir > 0 ? Math.ceil(mid + half + 0.5) - 0.5 : Math.floor(mid - half - 0.5) + 0.5;
      let ok = true; for (let t = Math.min(a, b); t <= Math.max(a, b) && ok; t += 0.1) for (const e of [-0.08, 0.08]) if (!(horiz ? free(t, c + e) : free(c + e, t))) { ok = false; break; }
      if (ok) return true;
    }
  }
  return false;
}
function openPassage(m, o) {
  const ts = o.kind === 'door' && o.hw > 0.6 ? [-o.hw * 0.5, 0, o.hw * 0.5] : [0];
  for (const t of ts) for (let s = -o.hd - 0.3; s <= o.hd + 0.3; s += 0.25) {
    const i = Math.floor(o.x + o.nx * s - o.ny * t), j = Math.floor(o.y + o.ny * s + o.nx * t);
    if (inb(m, i, j) && m.grid[j * m.cols + i] === WALL) m.grid[j * m.cols + i] = OUT;
  }
}
function placeAnchors(m, anchors) {
  for (const s of anchors || []) {
    for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) m.grid[j * m.cols + i] = BUILT;
    m.stairs.push({ x: s.x, y: s.y, w: s.w, h: s.h, dir: s.dir, link: s.link, goes: s.goes, spiral: s.spiral, ...(s.wallTower ? { wallTower: true } : {}) });
  }
}

// Sisätilan jako huoneiksi. inner = alueen lattiaruudut. A = { cx, cy, size (sisäsäde), layout, target, floorAt(u, v) }.
// Pohjaratkaisu: rooms = huoneet toisissaan kiinni, corridor = keskuskäytävä, hall = keskussali,
// mixed = käytävä tai sali, josta osa huoneista aukeaa ja osa on toisten huoneiden takana.
function layoutInterior(m, rng, opt, inner, A) {
  const C = m.cols, innerSet = new Set(inner.map(([i, j]) => j * C + i));
  const isIn = (i, j) => i >= 0 && i < C && j >= 0 && j < m.rows && innerSet.has(j * C + i);
  const cellsOf = s => { const out = []; for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) out.push(j * C + i); return out; };
  const stairs = m.stairs.filter(s => cellsOf(s).some(k => innerSet.has(k)));
  const stairCell = new Set(stairs.flatMap(cellsOf));
  const LAYOUTS = ['rooms', 'corridor', 'hall', 'mixed'];
  let layout = LAYOUTS.includes(A.layout) || A.layout === 'ring' ? A.layout : rng.pick(LAYOUTS);
  // Pyöreässä tornissa satunnainen pohja on joskus kehä (keskiydin, kehäkäytävä, kiilahuoneet).
  if (!A.parts && !A.noRing && A.layout !== layout && A.layout !== 'ring' && inner.length >= 90 && rng.f() < (A.round ? 0.3 : 0.15)) layout = 'ring';
  if (layout === 'ring' && (inner.length < 90 || A.parts || A.twin)) layout = 'hall';   // kaksoistornin yhdyssaliin kehä ei mahdu
  if (inner.length < 50 && !A.parts) layout = 'rooms';
  if (!A.parts) m.layoutsUsed = (m.layoutsUsed || []).concat(layout);
  const splitsStair = set => stairs.some(s => { const cs = cellsOf(s), n = cs.filter(k => set.has(k)).length; return n > 0 && n < cs.length; });
  const absorbStairs = set => { for (const s of stairs) { const cs = cellsOf(s); if (cs.some(k => set.has(k))) cs.forEach(k => set.add(k)); } return set; };
  let core = null, coreCorridor = false;
  const wantCorridor = !A.parts && (layout === 'corridor' || (layout === 'mixed' && rng.f() < 0.5));
  const coreP = A.parts?.find(p => p.core);
  if (A.parts) {
    // Valmiiksi jaettu pohja (esim. kapakka): ydin (tupa tai käytävä) ja huoneet annettu.
    if (coreP) { core = new Set(coreP.cells.map(([i, j]) => j * C + i)); coreCorridor = !!coreP.corridor; }
  } else if (wantCorridor) {
    // Käytävä keskeltä seinältä seinälle; isossa tilassa joskus myös poikittainen käytävä (risti).
    const w = A.size >= 9 ? 2 : 1;
    const corridor = (vertical, base) => {
      for (const off of [0, -1, 1, -2, 2, -3, 3]) {
        const lo = base - Math.floor(w / 2) + off, set = new Set();
        for (const [i, j] of inner) { const v = vertical ? i : j; if (v >= lo && v < lo + w) set.add(j * C + i); }
        if (!splitsStair(set)) return set;
      }
      const set = new Set(); for (const [i, j] of inner) { const v = vertical ? i : j; if (v >= base - Math.floor(w / 2) && v < base - Math.floor(w / 2) + w) set.add(j * C + i); }
      return absorbStairs(set);
    };
    const vertical = rng.f() < 0.5;
    core = corridor(vertical, Math.round(vertical ? A.cx : A.cy));
    if (A.size >= 10 && rng.f() < 0.45) for (const k of corridor(!vertical, Math.round(vertical ? A.cy : A.cx))) core.add(k);
    absorbStairs(core); coreCorridor = true;
  } else if (!A.parts && (layout === 'hall' || layout === 'mixed')) {
    // Suoraseinäinen sali keskellä (porrastettu ympyrä näyttäisi ruudukolla rumalta), joskus pitkänomainen.
    const hw = Math.max(2, Math.round(A.size * rng.rf(0.3, 0.42))), hh = rng.f() < 0.3 ? Math.max(2, hw - 1) : hw;
    const [hx, hy] = rng.f() < 0.5 ? [hw, hh] : [hh, hw], cx = Math.round(A.cx), cy = Math.round(A.cy);
    core = new Set(); for (const [i, j] of inner) if (i >= cx - hx && i < cx + hx && j >= cy - hy && j < cy + hy) core.add(j * C + i);
    absorbStairs(core);
    if (core.size < 4) core = null;
  }
  let ringParts = null;
  if (layout === 'ring') {
    // Kehä: keskellä ydinhuone, sen ympärillä nelikulmainen kehäkäytävä (ydin), ulkokehä jaetaan suorilla väliseinillä.
    const dist = ([i, j]) => Math.hypot(i + 0.5 - A.cx, j + 0.5 - A.cy), maxD = Math.max(...inner.map(dist));
    const cx = Math.round(A.cx), cy = Math.round(A.cy), h0 = maxD >= 8 ? 2 : 0, h1 = h0 + (maxD >= 10 ? 2 : 1) + (h0 ? 0 : 1);
    const cheb = ([i, j]) => Math.max(i < cx ? cx - 1 - i : i - cx, j < cy ? cy - 1 - j : j - cy);
    core = new Set(); const hub = [];
    for (const c of inner) { const d = cheb(c); if (d < h0) hub.push(c); else if (d < h1) core.add(c[1] * C + c[0]); }
    absorbStairs(core); coreCorridor = true;
    const hubCells = hub.filter(c => !core.has(c[1] * C + c[0]));
    const groups = new Map();
    for (const c of inner) {
      const k = c[1] * C + c[0]; if (core.has(k) || cheb(c) < h0) continue;
      const dy = c[1] < cy ? cy - 1 - c[1] : c[1] - cy, vert = dy >= h1, key = vert ? (c[1] < cy ? 'n' : 's') : (c[0] < cx ? 'w' : 'e');
      if (!groups.has(key)) groups.set(key, []); groups.get(key).push(c);
    }
    let pieces = [];
    for (const [key, cs] of groups) {
      const ax = key === 'n' || key === 's' ? 0 : 1, vs = cs.map(c => c[ax]), lo = Math.min(...vs), hi = Math.max(...vs) + 1;
      const n = Math.max(1, Math.round((hi - lo) / rng.rf(3.6, 4.6))), strips = Array.from({ length: n }, () => []);
      for (const c of cs) strips[Math.min(n - 1, Math.floor((c[ax] - lo) / ((hi - lo) / n)))].push(c);
      for (const st of strips) if (st.length) pieces.push(...components(st));
    }
    for (let guard = 0; guard < 60; guard++) {
      const small = pieces.find(p => p.length < 7); if (!small) break;
      const ks = new Set(small.map(c => c[1] * C + c[0]));
      const nb = pieces.find(p => p !== small && p.some(([i, j]) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => ks.has((j + dy) * C + i + dx))));
      if (!nb) { small.forEach(c => core.add(c[1] * C + c[0])); pieces.splice(pieces.indexOf(small), 1); continue; }
      nb.push(...small); pieces.splice(pieces.indexOf(small), 1);
    }
    if (hubCells.length >= 4) pieces.push(hubCells); else hubCells.forEach(c => core.add(c[1] * C + c[0]));
    // Kapeassa pohjassa (kaksoistorni) keskihuone voi katkaista kehän: irto-osat omiksi huoneikseen, jotta ne saavat ovet
    const loops = components([...core].map(k => [k % C, (k / C) | 0])).sort((a, b) => b.length - a.length);
    for (const part of loops.slice(1)) { part.forEach(([i, j]) => core.delete(j * C + i)); pieces.push(part); }
    ringParts = pieces.map(cells => ({ cells, ok: false }));
  }
  const rest = core ? inner.filter(([i, j]) => !core.has(j * C + i)) : inner;

  // Kaksoistornissa lohkojen välinen seinän kärki voi erottaa vierekkäiset ruudut
  function linked(i, j, dx, dy) { return !A.twin || [-0.12, 0, 0.12].every(o => A.floorAt(i + 0.5 + dx / 2 + o * dy, j + 0.5 + dy / 2 + o * dx)); }
  // Yhtenäiset alueet (tulvatäyttö solulistan sisällä)
  function components(cells) {
    const left = new Map(cells.map(c => [c[1] * C + c[0], c])), out = [];
    while (left.size) {
      const [k0, c0] = left.entries().next().value, comp = [c0], q = [k0]; left.delete(k0);
      while (q.length) { const k = q.pop(), x = k % C, y = (k / C) | 0;
        for (let d = 0; d < 4; d++) { const nk = (y + DY4[d]) * C + x + DX4[d]; if (x + DX4[d] < 0 || x + DX4[d] >= C) continue; const c = left.get(nk); if (c && linked(x, y, DX4[d], DY4[d])) { left.delete(nk); comp.push(c); q.push(nk); } } }
      out.push(comp);
    }
    return out;
  };

  // Väliseinät: jaetaan loppu sisätila suorilla viivoilla (ruudukon viivoja pitkin) huoneiksi.
  const target = A.target ?? clamp(Math.round(rest.length / (130 - 18 * opt.density)), 1, 12);
  const cutsStair = (vertical, L) => stairs.some(s => vertical ? (s.w === 2 && s.x === L - 1) : (s.h === 2 && s.y === L - 1));
  const bbox = cells => { let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1; for (const [i, j] of cells) { x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, j); y1 = Math.max(y1, j); } return { x0, x1, y0, y1 }; };
  function trySplit(cells) {
    const b = bbox(cells), w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1;
    // Pitkä alue jaetaan poikittain; lähes neliön suunta arvotaan.
    const first = w > h * 1.15 ? true : h > w * 1.15 ? false : rng.f() < 0.5;
    for (const vertical of [first, !first]) {
      const lo = vertical ? b.x0 : b.y0, span = vertical ? w : h;
      if (span < 6) continue;
      const mid = Math.round(lo + span * rng.rf(0.35, 0.65));
      for (const off of [0, 1, -1, 2, -2, 3, -3]) {
        const L = mid + off; if (L < lo + 3 || L > lo + span - 3 || cutsStair(vertical, L)) continue;
        const Ac = [], Bc = [];
        for (const c of cells) ((vertical ? c[0] : c[1]) < L ? Ac : Bc).push(c);
        // Keskussalin ympärillä viiva voi katkaista alueen useaksi palaksi: jokainen pala on oma huoneensa.
        const pieces = components(Ac).concat(components(Bc));
        // Ei pieniä eikä kaistaleen ohuita huoneita (keskileveys alle 2,2 ruutua)
        if (pieces.some(p => { const q = bbox(p); return p.length < 9 || p.length / Math.max(q.x1 - q.x0 + 1, q.y1 - q.y0 + 1) < 2.2; })) continue;
        return pieces;
      }
    }
    return null;
  }
  let parts = A.parts ? A.parts.filter(p => !p.core).map(p => ({ cells: p.cells, kind: p.kind, ok: false })) : ringParts ? ringParts : components(rest).map(cells => ({ cells, ok: true }));
  while (parts.length < target) {
    const cand = parts.filter(p => p.ok).sort((a, b) => b.cells.length - a.cells.length)[0];
    if (!cand) break;
    const sp = trySplit(cand.cells);
    if (!sp) { cand.ok = false; continue; }
    parts.splice(parts.indexOf(cand), 1, ...sp.map(cells => ({ cells, ok: true })));
  }
  if (core) parts.unshift({ cells: inner.filter(([i, j]) => core.has(j * C + i)), core: true, kind: coreP?.kind });
  const rooms = [];
  for (const p of parts) {
    const b = bbox(p.cells), r = { id: m.rooms.length, x: b.x0, y: b.y0, w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1, shape: 'tower', cells: p.cells };
    if (p.core) { r.core = true; r.corridor = coreCorridor; }
    if (p.kind) r.tkind = p.kind;
    for (const [i, j] of p.cells) m.room[j * C + i] = r.id;
    m.rooms.push(r); rooms.push(r);
  }

  // Naapurihuoneiden yhteiset reunat → ovet virittävällä puulla + silmukoita.
  const pairs = new Map();
  for (const [i, j] of inner) for (const [dx, dy] of [[1, 0], [0, 1]]) {
    if (!isIn(i + dx, j + dy) || !linked(i, j, dx, dy)) continue;
    const a = m.room[j * C + i], b = m.room[(j + dy) * C + i + dx]; if (a === b) continue;
    const key = Math.min(a, b) + ',' + Math.max(a, b);
    if (!pairs.has(key)) pairs.set(key, { a: Math.min(a, b), b: Math.max(a, b), edges: [] });
    pairs.get(key).edges.push({ rx: i, ry: j, dx, dy });
  }
  // Järjestys ratkaisee pohjan luonteen: käytävä/sali-pohjassa ovet keskukseen ensin (jokainen sen
  // vieressä oleva huone aukeaa siihen), sekoituksessa satunnaisesti, jolloin osa huoneista on toisten takana.
  const isCore = p => m.rooms[p.a].core || m.rooms[p.b].core, mixed = layout === 'mixed';
  const plist = [...pairs.values()].map(p => ({ ...p, prio: isCore(p) ? rng.f() * (mixed ? 1 : 0.1) : (mixed ? rng.f() * 1.2 : 1 + rng.f()) }))
    .sort((a, b) => a.prio - b.prio);
  const loopP = opt.loops * (layout === 'rooms' ? 0.5 : mixed ? 0.35 : 0.12);
  const par = new Map(rooms.map(r => [r.id, r.id])), find = x => par.get(x) === x ? x : (par.set(x, find(par.get(x))), par.get(x));
  const doorEdge = new Set(), edgeKey = e => `${e.rx},${e.ry},${e.dx}`;
  const interiorCell = (i, j) => DX4.every((_, d) => isIn(i + DX4[d], j + DY4[d]));
  // Vinon seinän kärjessä ruutu voi olla irti omasta huoneestaan: sellaiseen ei tehdä väliovea, jos muualta pääsee
  const roomy = (i, j) => { const id = m.room[j * C + i], ok = (x, y) => [[-0.12, -0.12], [0.12, -0.12], [-0.12, 0.12], [0.12, 0.12]].every(([a, b]) => A.floorAt(x + a, y + b));
    return ok(i + 0.5, j + 0.5) && DX4.some((_, d) => isIn(i + DX4[d], j + DY4[d]) && m.room[(j + DY4[d]) * C + i + DX4[d]] === id && ok(i + 0.5 + DX4[d] / 2, j + 0.5 + DY4[d] / 2)); };
  const usable = e => roomy(e.rx, e.ry) && roomy(e.rx + e.dx, e.ry + e.dy);
  for (const p of plist) if (!p.edges.some(usable)) p.prio += 10;
  plist.sort((a, b) => a.prio - b.prio);
  for (const p of plist) {
    const tree = find(p.a) !== find(p.b);
    if (!tree && rng.f() > loopP) continue;
    if (tree) par.set(find(p.a), find(p.b));
    let es = p.edges.filter(e => !stairCell.has(e.ry * C + e.rx) && !stairCell.has((e.ry + e.dy) * C + e.rx + e.dx));
    const inside = es.filter(e => interiorCell(e.rx, e.ry) && interiorCell(e.rx + e.dx, e.ry + e.dy));
    if (inside.length) es = inside;
    else if (es.some(usable)) es = es.filter(usable);
    if (!es.length) es = p.edges;
    es.sort((a, b) => (a.rx + a.ry) - (b.rx + b.ry));
    const e = es[Math.floor(es.length * rng.rf(0.3, 0.7))], t = rng.f(), dt = A.doorType?.(m.rooms[p.a], m.rooms[p.b]);
    m.doors.push({ ...e, type: dt ?? (t < 0.05 ? 'secret' : t < 0.75 ? 'door' : 'open'), partition: true });
    doorEdge.add(edgeKey(e));
  }
  // Väliseinät (ilman oviaukkoja) yhdistettyinä janoiksi; päät jatketaan seinän sisään, ettei jää rakoa.
  const vert = new Map(), hor = new Map();
  for (const p of plist) for (const e of p.edges) {
    const a = e.ry * C + e.rx, b = (e.ry + e.dy) * C + e.rx + e.dx;
    if (doorEdge.has(edgeKey(e))) continue;
    m.blocked.add(a + '|' + b); m.blocked.add(b + '|' + a);
    if (e.dx) { const L = e.rx + 1; if (!vert.has(L)) vert.set(L, []); vert.get(L).push(e.ry); }
    else { const L = e.ry + 1; if (!hor.has(L)) hor.set(L, []); hor.get(L).push(e.rx); }
  }
  const extend = (x, y, dx, dy) => { let s = 0; while (s < 1.6 && A.floorAt(x + dx * s, y + dy * s)) s += 0.05; return Math.min(1.6, s + 0.15); };
  for (const [vertical, map] of [[true, vert], [false, hor]]) for (const [L, list] of map) {
    list.sort((a, b) => a - b);
    let s0 = list[0], prev = list[0];
    const flush = (a, b) => {
      if (vertical) { const e0 = isIn(L - 1, a - 1) && isIn(L, a - 1) ? 0 : extend(L, a, 0, -1), e1 = isIn(L - 1, b + 1) && isIn(L, b + 1) ? 0 : extend(L, b + 1, 0, 1); m.edges.push([L, a - e0, L, b + 1 + e1]); }
      else { const e0 = isIn(a - 1, L - 1) && isIn(a - 1, L) ? 0 : extend(a, L, -1, 0), e1 = isIn(b + 1, L - 1) && isIn(b + 1, L) ? 0 : extend(b + 1, L, 1, 0); m.edges.push([a - e0, L, b + 1 + e1, L]); }
    };
    for (let n = 1; n < list.length; n++) { if (list[n] !== prev + 1) { flush(s0, prev); s0 = list[n]; } prev = list[n]; }
    flush(s0, prev);
  }
  const doorCell = new Set();
  for (const d of m.doors) if (innerSet.has(d.ry * C + d.rx)) { doorCell.add(d.ry * C + d.rx); doorCell.add((d.ry + d.dy) * C + d.rx + d.dx); }
  return { layout, core, rooms, stairCell, doorCell, isIn, inner };
}

// Yhdet portaat ylös/alas jonkin huoneen sisälle (kun portaat eivät tule muista kerroksista).
function addRoomStair(m, rng, L, ok, spiral = false) {
  const C = m.cols;
  for (let at = 0; at < 400; at++) {
    const [i, j] = rng.pick(L.inner), horiz = rng.f() < 0.5, w = horiz || spiral ? 2 : 1, h = horiz && !spiral ? 1 : 2;
    const cells = []; for (let b = 0; b < h; b++) for (let a = 0; a < w; a++) cells.push([i + a, j + b]);
    if (!cells.every(([x, y]) => L.isIn(x, y) && m.room[y * C + x] === m.room[j * C + i] && !L.doorCell.has(y * C + x) && ok(x, y))) continue;
    const s = { x: i, y: j, w, h, dir: horiz ? rng.pick(['e', 'w']) : rng.pick(['n', 's']), room: m.room[j * C + i], goes: m.outside === 'air' ? 'down' : 'up', spiral };
    m.stairs.push(s); for (const [x, y] of cells) L.stairCell.add(y * C + x);
    return s;
  }
  return null;
}

// Pyöreän/monikulmaisen rakennuksen (torni, päälinna) sisäänkäynti ja ikkunat.
// o = { entrance: bool, toward: [x, y] | null, windows: 'slit' | 'window' | null, count, outsideOk(o) }
function towerOpenings(m, rng, T, L, o) {
  const C = m.cols, { isIn, stairCell, doorCell, core } = L;
  const edgeCells = L.inner.filter(([i, j]) => !stairCell.has(j * C + i) && !doorCell.has(j * C + i) &&
    DX4.some((_, d) => !isIn(i + DX4[d], j + DY4[d])) &&
    DX4.every((_, d) => !isIn(i + DX4[d], j + DY4[d]) || m.room[(j + DY4[d]) * C + i + DX4[d]] === m.room[j * C + i]));
  const ang = ([i, j]) => Math.atan2(j + 0.5 - T.cy, i + 0.5 - T.cx);
  const angDiff = (a, b) => { const d = Math.abs(a - b) % TAU; return Math.min(d, TAU - d); };
  const used = [], ok = op => !o.outsideOk || o.outsideOk(op);
  let entrance = null;
  if (o.entrance) {
    // Käytävä- tai salipohjassa sisäänkäynti johtaa suoraan keskukseen.
    const coreEdge = core ? L.inner.filter(([i, j]) => core.has(j * C + i) && !stairCell.has(j * C + i) && !doorCell.has(j * C + i) &&
      DX4.some((_, d) => !isIn(i + DX4[d], j + DY4[d]))) : [];
    let cand = (coreEdge.length ? coreEdge.concat(edgeCells) : edgeCells).slice();
    if (o.toward) {
      const ta = Math.atan2(o.toward[1] - T.cy, o.toward[0] - T.cx);
      cand.sort((a, b) => angDiff(ang(a), ta) - angDiff(ang(b), ta));
      cand = cand.slice(0, 12);
    } else for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(rng.f() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
    if (!o.toward && coreEdge.length) cand.sort((a, b) => (core.has(b[1] * C + b[0]) ? 1 : 0) - (core.has(a[1] * C + a[0]) ? 1 : 0));
    if (o.toward) cand = cand.concat(edgeCells.filter(c => !cand.includes(c)));
    let spare = null;
    for (const c of cand) {
      const op = towerOpening(T, c[0], c[1], 'door', 0.5);
      if (!op || !ok(op)) continue;
      if (!laneOpen(op, T.t / 2)) { spare ??= [c, op]; continue; }
      spare = [c, op]; break;
    }
    if (spare) { const [c, op] = spare; m.openings.push(op); entrance = { cell: c, opening: op }; used.push(ang(c)); }
  }
  if (o.windows) {
    const cand = edgeCells.slice();
    for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(rng.f() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
    // Jokainen ulkoseinää koskettava huone saa vähintään yhden ikkunan/ampuma-aukon; sitten täytetään määrään asti.
    const rooms = [...new Set(cand.map(c => m.room[c[1] * C + c[0]]))];
    const count = Math.max(o.count, rooms.length), minA = TAU / (count * 1.5);
    let n = 0;
    const tryPlace = (c, spacing) => {
      const a = ang(c); if (!used.every(b => angDiff(a, b) >= spacing)) return false;
      const op = towerOpening(T, c[0], c[1], o.windows, o.windows === 'slit' ? 0.14 : 0.45);
      if (!op || !ok(op)) return false;
      m.openings.push(op); used.push(a); n++; return true;
    };
    for (const r of rooms) for (const sp of [minA * 0.6, minA * 0.3]) if (cand.some(c => m.room[c[1] * C + c[0]] === r && tryPlace(c, sp))) break;
    for (const sp of [minA, minA * 0.6]) for (const c of cand) { if (n >= count) break; tryPlace(c, sp); }
  }
  return entrance;
}

// Huonenumerot: huoneen väljin kohta (kauimpana seinistä), tasatilanteessa lähellä keskipistettä.
// Näin C-muotoisen huoneen numero ei osu keskussalin seinälle.
// Huoneen numero ei saa osua portaiden päälle: siirretään lähimpään vapaaseen ruutuun samassa huoneessa.
// Ullakon vinot kattolappeet: räystään puoleinen matala osa vinoviivoitettuna, polvipuun katkoviiva ja harjan pistekatkoviiva.
function drawAtticSlopes(ctx, m, P) {
  const A = m.attic, G0 = (a, b) => [(A.c0[0] + A.ea[0] * (a - 0.5) + A.eb[0] * (b - 0.5)) * P, (A.c0[1] + A.ea[1] * (a - 0.5) + A.eb[1] * (b - 0.5)) * P];
  // Harja rakennuksen pidempään suuntaan: s = harjan suunta, t = poikki
  const alongA = A.Wl >= A.Hl, L = alongA ? A.Wl : A.Hl, D = alongA ? A.Hl : A.Wl, G = (s2, t2) => alongA ? G0(s2, t2) : G0(t2, s2);
  const knee = Math.min(1.3, D * 0.2), lw = Math.max(0.7, P * 0.028);
  ctx.save(); ctx.strokeStyle = INK;
  for (const [t0, t1] of [[0, knee], [D - knee, D]]) {
    const q = [G(0, t0), G(L, t0), G(L, t1), G(0, t1)];
    ctx.save(); ctx.beginPath(); q.forEach(([x, y], k) => k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.clip();
    ctx.globalAlpha = 0.55; ctx.lineWidth = lw; ctx.beginPath();
    for (let s2 = -D; s2 < L + D; s2 += 0.33) { const [x0, y0] = G(s2, t0), [x1, y1] = G(s2 + (t1 - t0), t1); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
    ctx.stroke(); ctx.restore();
  }
  ctx.lineWidth = Math.max(0.9, P * 0.035); ctx.setLineDash([P * 0.22, P * 0.12]);
  for (const t2 of [knee, D - knee]) { const [x0, y0] = G(0, t2), [x1, y1] = G(L, t2); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); }
  ctx.setLineDash([P * 0.4, P * 0.12, P * 0.06, P * 0.12]); ctx.globalAlpha = 0.7;
  { const [x0, y0] = G(0, D / 2), [x1, y1] = G(L, D / 2); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); }
  ctx.restore();
}
function nudgeLabels(m) {
  const C = m.cols, R = m.rows, hw = 0.5, hh = 0.42;
  const hitStairs = (x, y) => m.stairs.some(s => x + hw > s.x - 0.1 && x - hw < s.x + s.w + 0.1 && y + hh > s.y - 0.1 && y - hh < s.y + s.h + 0.1);
  for (const l of m.labels) {
    if (!hitStairs(l.x, l.y)) continue;
    const [ai, aj] = l.anchor || [Math.floor(l.x), Math.floor(l.y)], rid = m.room && inb(m, ai, aj) ? m.room[aj * C + ai] : undefined, g0 = inb(m, ai, aj) ? m.grid[aj * C + ai] : null;
    let best = null, bd = Infinity;
    for (let j = Math.max(0, aj - 5); j <= Math.min(R - 1, aj + 5); j++) for (let i = Math.max(0, ai - 5); i <= Math.min(C - 1, ai + 5); i++) {
      const k = j * C + i; if (!walkable(m.grid[k]) || m.grid[k] !== g0 || (rid !== undefined && rid >= 0 && m.room[k] !== rid) || (m.sketch && m.dryReach && !m.dryReach[k])) continue;   // vanhat kartat ennallaan
      const x = i + 0.5, y = j + 0.5, d = Math.hypot(x - l.x, y - l.y); if (d >= bd || hitStairs(x, y)) continue;
      if (m.labels.some(o => o !== l && Math.abs(o.x - x) < 1.1 && Math.abs(o.y - y) < 0.9)) continue;
      best = [i, j]; bd = d;
    }
    if (best) { l.x = best[0] + 0.5; l.y = best[1] + 0.5; l.anchor = best; }
  }
}
function areaLabels(m, rooms, stairCell) {
  const C = m.cols;
  for (const r of rooms) {
    if (r.corridor) continue;                         // käytäviä ei numeroida
    let sx = 0, sy = 0; for (const [i, j] of r.cells) { sx += i + 0.5; sy += j + 0.5; }
    const cx = sx / r.cells.length, cy = sy / r.cells.length;
    const depth = new Map(), q = [];
    for (const [i, j] of r.cells) if (DX4.some((_, d) => !inb(m, i + DX4[d], j + DY4[d]) || m.room[(j + DY4[d]) * C + i + DX4[d]] !== r.id)) { depth.set(j * C + i, 0); q.push(j * C + i); }
    for (let h = 0; h < q.length; h++) { const k = q[h], x = k % C, y = (k / C) | 0;
      for (let d = 0; d < 4; d++) { const nk = (y + DY4[d]) * C + x + DX4[d]; if (m.room[nk] === r.id && !depth.has(nk)) { depth.set(nk, depth.get(k) + 1); q.push(nk); } } }
    let best = null, bs = -Infinity;
    for (const [i, j] of r.cells) {
      if (stairCell.has(j * C + i)) continue;
      const s = Math.min(depth.get(j * C + i) ?? 0, 3) - 0.12 * Math.hypot(i + 0.5 - cx, j + 0.5 - cy);
      if (s > bs) { bs = s; best = [i, j]; }
    }
    best ??= r.cells[0];
    m.labels.push({ x: best[0] + 0.5, y: best[1] + 0.5, anchor: best });
  }
}

// Tulisija suurimman huoneen seinälle: piirretään kuvaan ja siitä tulee valo.
function addHearth(m, rng, L, faceOf) {
  const C = m.cols, rooms = L.rooms.filter(r => !r.corridor).sort((a, b) => b.cells.length - a.cells.length);
  for (const r of rooms.slice(0, 1)) {
    const cand = r.cells.filter(([i, j]) => !L.stairCell.has(j * C + i) && !L.doorCell.has(j * C + i) && !(m.entrance && m.entrance[0] === i && m.entrance[1] === j) &&
      DX4.some((_, d) => !L.isIn(i + DX4[d], j + DY4[d])));
    for (let at = 0; at < 20 && cand.length; at++) {
      const c = rng.pick(cand), f = faceOf(c[0], c[1]);
      if (!f) continue;
      const [x, y, nx, ny] = f;
      if (m.openings.some(o => Math.hypot(o.x - x, o.y - y) < o.hw + 1.2)) continue;
      m.features.push({ kind: 'hearth', x: x - nx * 0.25, y: y - ny * 0.25, nx, ny });
      m.lights.push({ kind: 'hearth', x: x - nx * 0.5, y: y - ny * 0.5 });
      return;
    }
  }
}

// Vallituskerros: avoin katto, ohut harjamuuri (Foundryssa kaide) ja hammaskivet. Ei väliseiniä.
function genBattlements(m, rng, opt) {
  const T0 = opt.tower, pt = Math.min(0.6, T0.t * 0.55), T = { ...T0, ri: T0.R - pt, t: pt }, C = m.cols;
  m.tower = T; m.outside = 'air'; m.battlements = true;
  m.classify = (u, v) => { const d = towerDist(T, u, v); return d < T.ri ? 1 : d < T.R ? M_MASONRY : M_AIR; };
  m.wallTypeAt = () => 'rail';
  fillGrid(m);
  placeAnchors(m, opt.anchors);
  const r = { id: 0, x: 0, y: 0, w: C, h: m.rows, shape: 'roof', cells: [] };
  for (let j = 0; j < m.rows; j++) for (let i = 0; i < C; i++) if (m.grid[j * C + i] === BUILT) { m.room[j * C + i] = 0; r.cells.push([i, j]); }
  m.rooms.push(r);
  const set = new Set(r.cells.map(([i, j]) => j * C + i));
  const L = { rooms: [r], inner: r.cells, isIn: (i, j) => set.has(j * C + i), doorCell: new Set(), stairCell: new Set() };
  for (const s of m.stairs) for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) L.stairCell.add(j * C + i);
  if (!(opt.anchors || []).length) addRoomStair(m, rng, L, (x, y) => towerDist(T, x + 0.5, y + 0.5) < T.ri - 0.8, true);
  // Hälytyskokko: lähimmäs keskustaa, irti portaista; Foundryssa iso valo
  let bc = null, bs = Infinity;
  for (const [i, j] of r.cells) {
    const x = i + 0.5, y = j + 0.5;
    if (towerDist(T, x, y) > T.ri - 1.3 || m.stairs.some(s => x > s.x - 1.6 && x < s.x + s.w + 1.6 && y > s.y - 1.6 && y < s.y + s.h + 1.6)) continue;
    const d = Math.hypot(x - T.cx, y - T.cy); if (d < bs) { bs = d; bc = [i, j]; }
  }
  if (bc) {
    const [i, j] = bc; m.features.push({ kind: 'beacon', x: i + 0.5, y: j + 0.5 }); m.lights.push({ kind: 'bonfire', x: i + 0.5, y: j + 0.5 });
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) L.stairCell.add((j + b) * C + i + a);
  }
  areaLabels(m, L.rooms, L.stairCell);
  numberLabels(m, m.stairs[0] ? [m.stairs[0].x, m.stairs[0].y] : centerCell(r));
}
function genTower(m, rng, opt) {
  if (opt.battlements && opt.tower.shape !== 'twin') return genBattlements(m, rng, opt);
  const T = opt.tower, outside = opt.outside || 'ground', C = m.cols;
  const outV = outside === 'ground' ? M_GROUND : outside === 'air' ? M_AIR : 0;
  m.tower = T; m.outside = outside;
  // Terassi: alemman kerroksen katto tornin ympärillä, ulkoreunassa matala kaide (Foundryssa kaide)
  const TR = T.terrace;
  m.classify = TR ? (u, v) => { const d = towerDist(T, u, v); return d < T.ri ? 1 : d < T.R ? M_MASONRY : d < TR - 0.3 ? 1 : d < TR ? M_MASONRY : outV; }
    : (u, v) => { const d = towerDist(T, u, v); return d < T.ri ? 1 : d < T.R ? M_MASONRY : outV; };
  if (TR) { m.wallTypeAt = (x, y) => towerDist(T, x, y) > T.R + 0.15 ? 'rail' : 'wall'; m.terrace = true; }
  // Muurinharja ja muuritornien katot linnoituksen yläkerroksessa: matala kaide molemmin puolin (Foundryssa kaide)
  const FW = opt.fortWalk;
  if (FW) {
    const base = m.classify, CR = m.rows, PT = 0.3, wt = Math.max(FW.t / 2, 1.15);   // käytävä vähintään noin 1,7 ruutua leveä (Foundryssa kuljettava)
    const sdC = new Float32Array((C + 1) * (CR + 1));
    for (let j = 0; j <= CR; j++) for (let i = 0; i <= C; i++) sdC[j * (C + 1) + i] = sdPoly(FW.poly, i, j);
    const sdAt = (u, v) => { const i = clamp(Math.floor(u), 0, C - 1), j = clamp(Math.floor(v), 0, CR - 1), fx = u - i, fy = v - j, k = j * (C + 1) + i;
      const a = sdC[k] + (sdC[k + 1] - sdC[k]) * fx, b = sdC[k + C + 1] + (sdC[k + C + 2] - sdC[k + C + 1]) * fx, e = a + (b - a) * fy; return Math.abs(e) > 1.5 ? e : sdPoly(FW.poly, u, v); };
    m.classify = (u, v) => {
      const b = base(u, v); if (b !== outV) return b;
      let ring = false;
      for (const W of FW.towers) { if (Math.abs(u - W.cx) > W.R + 0.1 || Math.abs(v - W.cy) > W.R + 0.1) continue; const d = towerDist(W, u, v); if (d < W.R - PT) return 1; if (d < W.R) ring = true; }
      const sd = Math.abs(sdAt(u, v));
      if (sd < wt - PT) return 1;
      if (ring || sd < wt) return M_MASONRY;
      return outV;
    };
    m.wallTypeAt = (x, y) => towerDist(T, x, y) > T.R + 0.15 ? 'rail' : 'wall';
    m.fortWalk = FW;
  }
  fillGrid(m);
  placeAnchors(m, opt.anchors);
  const inner = [];
  for (let j = 0; j < m.rows; j++) for (let i = 0; i < C; i++) if (m.grid[j * C + i] === BUILT && (!(TR || FW) || towerDist(T, i + 0.5, j + 0.5) < T.ri)) inner.push([i, j]);
  const L = layoutInterior(m, rng, opt, inner, { cx: T.cx, cy: T.cy, size: T.ri, layout: opt.layout, round: T.shape !== 'square', twin: T.shape === 'twin', floorAt: (u, v) => towerDist(T, u, v) < T.ri });
  m.layout = L.layout;
  if (!(opt.anchors || []).length) addRoomStair(m, rng, L, (x, y) => towerDist(T, x + 0.5, y + 0.5) < T.ri - 0.8, true);
  const ground = outside === 'ground';
  const ent = towerOpenings(m, rng, T, L, { entrance: (opt.entrance !== false && ground) || !!TR,
    windows: outside === 'rock' ? null : ground ? 'slit' : 'window', count: ground ? rng.ri(3, 6) : rng.ri(4, 8) });
  if (ent) m.entrance = ent.cell;
  areaLabels(m, L.rooms, L.stairCell);
  for (const o of m.openings) if (o.kind === 'door') openPassage(m, o);
  numberLabels(m, m.entrance || (m.stairs[0] ? [m.stairs[0].x, m.stairs[0].y] : centerCell(m.rooms[0])));
}

// ---------- Temppeli ----------
// Pohja (yhteinen kaikille kerroksille): suorakaide kartan keskellä, pääovi toisessa päädyssä, alttari toisessa.
// Paikallinen a = etäisyys pääoven päädystä, b = poikittain. Sakaristot alttaripään kulmissa (portaat kryptaan niissä).
const templeCache = new Map();
// shape: 'cross' = ristikirkko (poikkilaiva kuorin edessä, sakaristot poikkilaivan päissä), 'random' = arvotaan
// (noin 40 %), muuten suorakaide (vanhat tallennukset).
const templeShapeOf = design => design.floors.find(x => x.type === 'temple' && x.templeShape)?.templeShape;
function templePlan(cols, rows, seed, shape) {
  const key = cols + 'x' + rows + ':' + seed + ':' + (shape || '');
  if (!templeCache.has(key)) {
    if (templeCache.size > 50) templeCache.clear();
    const rng = makeRng((seed ^ 0x7e3b1e) >>> 0);
    const w = Math.round((cols - 8) * rng.rf(0.62, 0.78)), h = clamp(Math.round((rows - 6) * rng.rf(0.6, 0.78)), 9, rows - 6);
    const T = { x: Math.floor((cols - w) / 2), y: Math.floor((rows - h) / 2), w, h }, flip = rng.f() < 0.5;
    const nw = w >= 24 ? 4 : 3, sw = w >= 26 ? 6 : 5, chapels = h >= 13, cd = chapels ? (h >= 18 ? 4 : 3) : 0, vb = clamp(Math.floor(h * 0.3), 3, 5);
    const toG = (a, b) => [flip ? T.x + w - 1 - a : T.x + a, T.y + b];
    const rectL = (a, b, aw, bh) => { const p = toG(a, b), q = toG(a + aw - 1, b + bh - 1); return { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: aw, h: bh }; };
    let vestries = [rectL(w - sw, 0, sw, vb), rectL(w - sw, h - vb, sw, vb)];
    const cross = cd >= 3 && (shape === 'cross' || (shape === 'random' && makeRng((seed ^ 0x7e3b2) >>> 0).f() < 0.4));
    let ta = 0, tw = 0, cdc = cd;
    // Ristissä laiva kapeampi (noin 40 % leveydestä) ja poikkilaiva leveämpi, jotta risti erottuu
    if (cross) { cdc = clamp(Math.round(h * 0.3), 3, Math.floor((h - 5) / 2)); tw = sw + 1; ta = w - sw - tw; vestries = [rectL(ta, 0, tw, cdc), rectL(ta, h - cdc, tw, cdc)]; }
    templeCache.set(key, { T, flip, nw, sw, cd: cdc, vb, chapels, toG, rectL, vestries, front: [flip ? 1 : -1, 0], cross, ta, tw });
  }
  return templeCache.get(key);
}
const TEMPLE_BT = 0.5;
// Luolapyhäkkö: luonnonluola temppelin julkisivun edessä ja mutkitteleva tunneli kartan reunaan.
// Palauttaa f(u, v) < 0 = luolaa. Oma siemen, joten temppelin pohja ja portaat eivät muutu.
function templeCave(TP, cols, rows, seed) {
  const T = TP.T, fn = TP.front[0], rr = makeRng((seed ^ 0x7c4e5) >>> 0), N = makeNoise((seed ^ 0x7c4e6) >>> 0);
  const fx = fn < 0 ? T.x - TEMPLE_BT : T.x + T.w + TEMPLE_BT, room = fn < 0 ? fx : cols - fx;
  const rx = clamp(room * 0.45, 2.5, 7), ry = T.h / 2 + rr.rf(1.5, 3.5), cx = fx + fn * rx * 0.55, cy = T.y + T.h / 2 + rr.rf(-1, 1);
  // Tunneli: luolasta kartan reunaan (julkisivun suuntaan, tai ylös/alas jos edessä ei ole tilaa)
  const ex = room > rx * 1.6 + 2 ? (fn < 0 ? -1 : cols + 1) : cx, ey = room > rx * 1.6 + 2 ? cy + rr.rf(-rows * 0.25, rows * 0.25) : (cy < rows / 2 ? -1 : rows + 1);
  const pts = [], n = 24, amp = rr.rf(1, 2.5), ph = rr.f() * TAU;
  for (let k = 0; k <= n; k++) { const t = k / n, L = Math.hypot(ex - cx, ey - cy) || 1, nx = -(ey - cy) / L, ny = (ex - cx) / L, o = Math.sin(t * Math.PI) * amp * Math.sin(t * 2.2 * TAU + ph);
    pts.push([cx + (ex - cx) * t + nx * o, cy + (ey - cy) * t + ny * o]); }
  const tw = rr.rf(1.1, 1.5);
  // Pari pientä sivuluolaa suuren luolan reunalle
  const side = [0, 1].map(() => { const a = rr.f() * TAU; return { x: cx + Math.cos(a) * rx * 0.95, y: cy + Math.sin(a) * ry * 0.95, r: rr.rf(1.6, 2.6) }; });
  // Luola kiertää koko temppelin epätasaisena kaistana (leveys 1–3 ruutua)
  const x0 = T.x - TEMPLE_BT, y0 = T.y - TEMPLE_BT, x1 = T.x + T.w + TEMPLE_BT, y1 = T.y + T.h + TEMPLE_BT;
  const mg = Math.min(3, Math.max(1.2, Math.min(x0, y0, cols - x1, rows - y1) - 0.8));
  return (u, v) => {
    const wob = 0.75 + 0.5 * N.fbm(u * 0.35, v * 0.35, 2);
    let f = Math.hypot((u - cx) / rx, (v - cy) / ry) - wob;
    const dx = Math.max(x0 - u, u - x1, 0), dy = Math.max(y0 - v, v - y1, 0);
    f = Math.min(f, (Math.hypot(dx, dy) - mg * (0.55 + 0.9 * N.fbm(u * 0.4 + 7, v * 0.4 + 3, 2))) / 2);
    for (const g of side) f = Math.min(f, Math.hypot(u - g.x, v - g.y) / g.r - wob);
    let d = Infinity; for (let k = 0; k < n; k++) { const [ax, ay] = pts[k], [bx, by] = pts[k + 1], dx = bx - ax, dy = by - ay, t = clamp(((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1); d = Math.min(d, Math.hypot(u - ax - dx * t, v - ay - dy * t)); }
    return Math.min(f, (d - tw * (0.8 + 0.4 * N.v(u * 0.5, v * 0.5))) / 2);
  };
}
// Temppelin kerros: ylin (alaspäin etenevässä ensimmäinen) temppelikerros on sali, muut kryptaa.
function templeRole(design, i) {
  const idx = design.floors.map((f, k) => f.type === 'temple' ? k : -1).filter(k => k >= 0);
  const hall = idx.reduce((a, k) => levelOf(design, k) > levelOf(design, a) ? k : a, idx[0]);
  return i === hall ? 'hall' : 'crypt';
}
function genTemple(m, rng, opt) {
  const TP = opt.temple, T = TP.T, C = m.cols, BT = TEMPLE_BT, { nw, sw, cd, vb } = TP, W = T.w, H = T.h;
  const crypt = opt.templeRole === 'crypt';
  const site = templeSiteOf(opt.templeSite, opt.zoneSeed ?? opt.seed);
  const caveF = !crypt && site === 'cave' ? templeCave(TP, m.cols, m.rows, opt.zoneSeed ?? opt.seed) : null;
  m.outside = crypt || caveF ? 'rock' : 'ground'; m.temple = TP;
  const outV = crypt ? 0 : M_GROUND;
  // Ristikirkko: laiva kapeampana (sivurivit pois), poikkilaiva täysleveänä kuorin edessä. Krypta on suorakaide.
  const inShape = !crypt && TP.cross ? (u, v) => {
    if (!(u >= T.x && u < T.x + W && v >= T.y && v < T.y + H)) return false;
    const b = v - T.y; if (b >= cd && b < H - cd) return true;
    const a = TP.flip ? T.x + W - u : u - T.x; return a >= TP.ta && a < TP.ta + TP.tw;
  } : (u, v) => u >= T.x && u < T.x + W && v >= T.y && v < T.y + H;
  m.classify = (u, v) => { if (inShape(u, v)) return 1;
    for (const dx of [-BT, 0, BT]) for (const dy of [-BT, 0, BT]) if (inShape(u + dx * 0.999, v + dy * 0.999)) return M_MASONRY;
    return caveF ? (caveF(u, v) < 0 ? 2 : 0) : outV; };
  fillGrid(m);
  placeAnchors(m, opt.anchors || []);
  const inner = []; for (let j = T.y; j < T.y + H; j++) for (let i = T.x; i < T.x + W; i++) if (m.grid[j * C + i] === BUILT) inner.push([i, j]);
  const floorAt = (u, v) => u > T.x && u < T.x + W && v > T.y && v < T.y + H && inShape(u, v);
  if (crypt) {
    // Krypta: keskikäytävä ja hautakammiot molemmin puolin
    const L = layoutInterior(m, rng, { ...opt, loops: Math.min(opt.loops, 0.25) }, inner, { cx: T.x + W / 2, cy: T.y + H / 2, size: Math.min(W, H) / 2, layout: 'corridor',
      target: clamp(Math.round(inner.length / 22), 4, 10), floorAt, doorType: () => rng.f() < 0.08 ? 'secret' : 'door' });
    const rs = L.rooms.filter(r => !r.corridor).sort((a, b) => b.cells.length - a.cells.length);
    rs.forEach((r, k) => { r.tkind = k === 0 && rs.length > 3 ? 'ossuary' : 'crypt'; });
    if (!(opt.anchors || []).length) addRoomStair(m, rng, L, (x, y) => floorAt(x + 0.5, y + 0.5));
    areaLabels(m, rs, L.stairCell);
    numberLabels(m, m.stairs[0] ? [m.stairs[0].x, m.stairs[0].y] : centerCell(m.rooms[0]));
    return;
  }
  // Sali: eteinen, laiva (ydin), kappelit sivuilla, kuori alttareineen ja sakaristot kuorin vieressä
  const nb0 = cd, nb1 = H - cd, groups = { nave: [], narthex: [], sanctum: [] }, chap = new Map(), vest = [[], []];
  const chapW = [];
  if (cd && !TP.cross) { const len = W - nw - sw, n = Math.max(1, Math.round(len / (cd >= 4 ? 5.5 : 4.2))), base = Math.floor(len / n); let extra = len - base * n, a = nw; for (let k = 0; k < n; k++) { const w = base + (extra-- > 0 ? 1 : 0); chapW.push([a, a + w]); a += w; } }
  for (let b = 0; b < H; b++) for (let a = 0; a < W; a++) {
    const [i, j] = TP.toG(a, b); if (m.grid[j * C + i] !== BUILT) continue;
    let g;
    if (TP.cross) g = a < nw ? groups.narthex : a >= W - sw ? groups.sanctum : b < cd ? vest[0] : b >= H - cd ? vest[1] : groups.nave;
    else if (a < nw) g = groups.narthex;
    else if (a >= W - sw) g = b < vb ? vest[0] : b >= H - vb ? vest[1] : groups.sanctum;
    else if (b < nb0 || b >= nb1) { const k = chapW.findIndex(([x0, x1]) => a >= x0 && a < x1) + (b < nb0 ? 0 : 100); if (!chap.has(k)) chap.set(k, []); g = chap.get(k); }
    else g = groups.nave;
    g.push([i, j]);
  }
  // Kuori on avoin laivan jatke (ei väliseinää): jaetaan samaksi tilaksi ja erotetaan omaksi huoneekseen vasta jaon jälkeen.
  const parts = [{ cells: groups.nave.concat(groups.sanctum), core: true, kind: 'nave' }, { cells: groups.narthex, kind: 'narthex' },
    ...vest.filter(c => c.length).map(cells => ({ cells, kind: 'vestry' })), ...[...chap.values()].filter(c => c.length).map(cells => ({ cells, kind: 'chapel' }))];
  const L = layoutInterior(m, rng, { ...opt, loops: 0 }, inner, { cx: T.x + W / 2, cy: T.y + H / 2, size: 3, layout: 'hall', parts, floorAt,
    doorType: (p, q) => { const ks = [p.tkind, q.tkind]; return ks.includes('nave') && (ks.includes('chapel') || ks.includes('sanctum')) ? 'open' : 'door'; } });
  { const nr0 = L.rooms.find(r => r.tkind === 'nave'), sk = new Set(groups.sanctum.map(([i, j]) => j * C + i));
    if (nr0 && sk.size) { const sr0 = { id: m.rooms.length, shape: 'tower', cells: groups.sanctum, tkind: 'sanctum' }, xs0 = groups.sanctum.map(c => c[0]), ys0 = groups.sanctum.map(c => c[1]);
      Object.assign(sr0, { x: Math.min(...xs0), y: Math.min(...ys0), w: Math.max(...xs0) - Math.min(...xs0) + 1, h: Math.max(...ys0) - Math.min(...ys0) + 1 }); m.rooms.push(sr0); L.rooms.push(sr0);
      nr0.cells = nr0.cells.filter(([i, j]) => !sk.has(j * C + i)); for (const k of sk) m.room[k] = sr0.id; } }
  // Pylväsrivit laivaan (sivulaivat), eivät ovien eikä portaiden kohdalle
  const nh = nb1 - nb0;
  if (nh >= 7) {
    const near = new Set();
    for (const d of m.doors) for (const [x, y] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { near.add((d.ry + y) * C + d.rx + x); near.add((d.ry + d.dy + y) * C + d.rx + d.dx + x); }
    m.pillars = m.pillars || [];
    const span = W - sw - nw - 2, np = Math.max(2, Math.round(span / (span > 20 ? 4 : 3)) + 1), step = span / (np - 1);
    for (const b of [nb0 + 1, nb1 - 2]) for (let q = 0; q < np; q++) { const a = nw + 1 + Math.round(q * step);
      for (const da of [0, 1, -1]) {
        const [i, j] = TP.toG(a + da, b), k = j * C + i;
        if (a + da < nw + 1 || a + da > W - sw - 2 || near.has(k) || L.stairCell.has(k) || m.grid[k] !== BUILT || m.pillars.some(([x, y]) => Math.abs(x - i) + Math.abs(y - j) <= 1)) continue;
        m.grid[k] = ROCK; m.room[k] = -1; m.pillars.push([i, j]); break;
      }
    }
  }
  // Pääovi eteiseen, sivuovi sakaristosta, ikkunat kappeleihin, laivaan ja kuoriin
  const sides = TP.cross ? tavernSides(T, BT).concat(tavernSides({ x: T.x, y: T.y + cd, w: W, h: H - 2 * cd }, BT).filter(sd => sd.n[1] !== 0)) : tavernSides(T, BT), used = new Set(), kindAt = (i, j) => m.rooms[m.room[j * C + i]]?.tkind;
  const free = c => !L.doorCell.has(c[1] * C + c[0]) && !L.stairCell.has(c[1] * C + c[0]) && !used.has(c.join()) && m.grid[c[1] * C + c[0]] === BUILT;
  const opening = (side, c, kind) => { const p = side.face(c); m.openings.push({ x: p[0], y: p[1], nx: side.n[0], ny: side.n[1], hw: kind === 'door' ? 0.5 : 0.4, hd: BT / 2 + 0.2, kind }); used.add(c.join()); return p; };
  const fn = TP.front, front = sides.find(s => s.n[0] === fn[0] && s.n[1] === fn[1]), back = sides.find(s => s.n[0] === -fn[0] && s.n[1] === fn[1]);
  const fc = front.cells.filter(c => free(c)).sort((p, q) => Math.abs(p[1] - (T.y + H / 2 - 0.5)) - Math.abs(q[1] - (T.y + H / 2 - 0.5)));
  if (fc.length) {
    const p = opening(front, fc[0], 'door'); m.entrance = fc[0];
    for (const s of [-1, 1]) { const tx = p[0] + fn[0] * 0.5, ty = p[1] + s * 1.1; m.features.push({ kind: 'lantern', x: tx, y: ty }); m.lights.push({ kind: 'torch', x: tx, y: ty }); }
  }
  const bc = back.cells.filter(c => free(c) && kindAt(...c) === 'sanctum'); if (bc.length) opening(back, bc[Math.floor(bc.length / 2)], 'window');
  for (const s of sides) {
    if (s === front || s === back) continue;
    const byRoom = new Map(); for (const c of s.cells) { if (!free(c)) continue; { const oi = c[0] + s.n[0], oj = c[1] + s.n[1]; if (inb(m, oi, oj) && m.grid[oj * C + oi] === BUILT) continue; } const id = m.room[c[1] * C + c[0]]; if (id < 0) continue; if (!byRoom.has(id)) byRoom.set(id, []); byRoom.get(id).push(c); }
    for (const [id, cs] of byRoom) {
      const k = m.rooms[id].tkind;
      if (k === 'vestry' && rng.f() < 0.5 && !m.openings.some(o => o.kind === 'door' && o !== m.openings[0])) { opening(s, cs[Math.floor(cs.length / 2)], 'door'); continue; }
      if (k === 'nave') { for (let q = 1; q < cs.length - 1; q += 3) opening(s, cs[q], 'window'); continue; }
      opening(s, cs[Math.floor(cs.length / 2)], 'window');
    }
  }
  // Luolassa: ei ikkunoita, ovet vain luolan puolelle
  if (caveF) { m.openings = m.openings.filter(o => o.kind === 'door' && m.classify(o.x + o.nx * (o.hd + 0.45), o.y + o.ny * (o.hd + 0.45)) === 2);
    m.caveTemple = true;
    // Luolan numero oven eteen
    const d0 = m.openings[0]; if (d0) { const x = Math.floor(d0.x + d0.nx * 2.6), y = Math.floor(d0.y + d0.ny * 2.6); if (inb(m, x, y) && m.grid[y * C + x] === CAVE) m.labels.push({ x: x + 0.5, y: y + 0.5, anchor: [x, y] }); } }
  for (const o of m.openings) if (o.kind === 'door') openPassage(m, o);
  // Valot: kuorin alttarin molemmin puolin
  const sr = L.rooms.find(r => r.tkind === 'sanctum');
  if (sr) { const xs = sr.cells.map(c => c[0]), ys = sr.cells.map(c => c[1]), ax = TP.flip ? Math.min(...xs) + 0.9 : Math.max(...xs) + 0.1, cy = (Math.min(...ys) + Math.max(...ys) + 1) / 2;
    for (const s of [-1, 1]) m.lights.push({ kind: 'torch', x: ax, y: cy + s * 1.6 }); }
  // Laivan numero eteisen puoleiseen päähän, ettei se ole penkkirivien keskellä
  areaLabels(m, L.rooms.filter(r => r.tkind !== 'nave'), L.stairCell);
  const nr = L.rooms.find(r => r.tkind === 'nave');
  if (nr) { const [i, j] = TP.toG(nw, Math.floor(H / 2)); if (m.room[j * C + i] === nr.id) m.labels.push({ x: i + 0.5, y: j + 0.5, anchor: [i, j] }); else areaLabels(m, [nr], L.stairCell); }
  numberLabels(m, m.entrance || (m.stairs[0] ? [m.stairs[0].x, m.stairs[0].y] : centerCell(m.rooms[0])));
}

// ---------- Hautakumpu ----------
// Pohja (yhteinen kaikille kerroksille): yksi tai useampi maakumpu, jonka sisällä kivestä muurattu käytävä ja hautakammioita.
// Paikallinen a = etäisyys suuaukon puoleisesta reunasta, b = poikittain. Muodot: passage = käytävähauta (pyöreä kammio ja sivukomerot),
// long = pitkäkumpu (kammioita käytävän varrella), royal = kuninkaan kumpu (esikammio, sali, aarrekammiot, hauta), field = useita pieniä kumpuja.
const BARROW_SHAPES = { passage: 1, long: 1, royal: 1, field: 1 }, BARROW_BT = 0.4;
const barrowCache = new Map();
function barrowPlan(cols, rows, seed, shape, density = 3) {
  const variant = resolveChoice(shape, BARROW_SHAPES, seed, 0x6b3a7), key = [cols, rows, seed, variant, density].join();
  if (!barrowCache.has(key)) { if (barrowCache.size > 50) barrowCache.clear(); barrowCache.set(key, makeBarrowPlan(cols, rows, seed, variant, density)); }
  return barrowCache.get(key);
}
// Kummun alla oleva hautakerros: oma pohja ilman kumpua ja suuaukkoa, siirretty niin, että ylhäältä tulevat portaat päätyvät pääkammioon
const BARROW_LOW = { passage: 1, long: 1, royal: 1 };
const barrowTop = design => design.floors.find((f, i) => f.type === 'barrow' && levelOf(design, i) >= 0) ?? design.floors.find(f => f.type === 'barrow');
const lowBarrowCache = new Map();
function lowBarrowPlan(cols, rows, seed, shape, density, stairs) {
  const key = [cols, rows, seed, shape, density, stairs.map(s => [s.x, s.y, s.w, s.h].join('.')).join('/')].join();
  if (lowBarrowCache.has(key)) return lowBarrowCache.get(key);
  const variant = resolveChoice(BARROW_LOW[shape] ? shape : 'random', BARROW_LOW, seed, 0x6b3a8);
  let best = null, top = -1;
  // Jos portaat eivät mahdu satunnaisen muodon pääkammioon, kokeillaan muita muotoja
  const forms = BARROW_LOW[shape] ? [variant] : [variant, ...['royal', 'passage'].filter(v => v !== variant)];
  for (const form of forms) for (let t = 0; t < 24 && top < stairs.length; t++) {
    const P = makeBarrowPlan(t < 6 ? cols : Math.max(34, cols - (t - 5) * 3), rows, (seed + Math.imul(t, 7919)) >>> 0, form, density, true), M = P.main, lo = k => Math.min(...P.shapes.map(s => s[k])), x0 = lo('x'), y0 = lo('y'), x1 = Math.max(...P.shapes.map(s => s.x + s.w)), y1 = Math.max(...P.shapes.map(s => s.y + s.h));
    const mid = (k, d) => (Math.min(...stairs.map(s => s[k])) + Math.max(...stairs.map(s => s[k] + s[d]))) / 2;
    const dx = clamp(stairs.length ? Math.round(mid('x', 'w') - M.x - M.w / 2) : 0, 2 - x0, cols - 2 - x1), dy = clamp(stairs.length ? Math.round(mid('y', 'h') - M.y - M.h / 2) : 0, 2 - y0, rows - 2 - y1);
    const Q = { ...P, shapes: P.shapes.map(s => ({ ...s, x: s.x + dx, y: s.y + dy })), doors: P.doors.map(d => ({ ...d, rx: d.rx + dx, ry: d.ry + dy })), mounds: [], low: true }; Q.main = Q.shapes.find(s => s.main);
    const n = stairs.filter(s => barrowStairOk(Q, s)).length; if (n > top) { top = n; best = Q; }
  }
  if (lowBarrowCache.size > 80) lowBarrowCache.clear(); lowBarrowCache.set(key, best); return best;
}
// Kumpukerrosten väliset portaat ylhäältä alas: kunkin hautakerroksen paikka riippuu sen yläpuolisista portaista
function barrowChain(design, links, cols, rows) {
  for (let lv = -1; ; lv--) {
    const i = indexAtLevel(design, lv), up = indexAtLevel(design, lv + 1), dn = indexAtLevel(design, lv - 1), f = design.floors[i]; if (i < 0) return links;
    if (f.type !== 'barrow' || dn < 0 || !['barrow', 'dungeon', 'cave', 'sewer', 'mine'].includes(design.floors[dn].type)) continue;
    const above = up >= 0 ? links[Math.min(i, up)] : [], P = lowBarrowPlan(cols, rows, f.seed, f.barrowShape, f.density, above), l = Math.min(i, dn), old = links[l], got = [], rng = makeRng((design.stairSeed ^ Math.imul(l + 1, 0x51f3)) >>> 0);
    for (let q = 0; q < design.stairsPerLink; q++) for (const gap of [1, 0]) {
      const list = []; for (let y = 2; y < rows - 3; y++) for (let x = 2; x < cols - 3; x++) for (const dir of ['s', 'e']) {
        const s = { x, y, w: dir === 'e' ? 2 : 1, h: dir === 's' ? 2 : 1, dir, link: l };
        if (barrowStairOk(P, s) && avoidOk(s) && ![...above, ...got].some(p => x < p.x + p.w + gap && p.x < x + s.w + gap && y < p.y + p.h + gap && p.y < y + s.h + gap)) list.push(s); }
      if (list.length) { got.push(rng.pick(list)); break; }
    }
    links[l] = got.length ? got : old;
  }
}
function makeBarrowPlan(cols, rows, seed, variant, density, low = false) {
  const rng = makeRng((seed ^ 0xba770) >>> 0), full = clamp(density / 5, 0, 1);
  const upright = (variant === 'passage' || (variant === 'royal' && rows >= 40)) && rng.f() < 0.4, flip = rng.f() < 0.5;
  const L = upright ? rows : cols, B = upright ? cols : rows;
  const pt = (a, b) => { const q = flip ? L - a : a; return upright ? [b, q] : [q, b]; };   // jatkuva piste
  const rectG = r => { const [x0, y0] = pt(r.a, r.b), [x1, y1] = pt(r.a + r.w, r.b + r.h); return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) }; };
  const out = [upright ? 0 : flip ? 1 : -1, upright ? (flip ? 1 : -1) : 0];   // suunta suuaukosta ulos
  const mounds = [], shapes = [], doors = [];
  const inMound = (M, a, b, pad) => Math.hypot((a - M.a) / (M.ra - pad), (b - M.b) / (M.rb - pad)) < 1;
  const clash = (r, skip, gap) => shapes.some(s => !skip.includes(s) && r.a < s.a + s.w + gap && s.a < r.a + r.w + gap && r.b < s.b + s.h + gap && s.b < r.b + r.h + gap);
  const fits = (M, r, skip, gap = 1) => [[0, 0], [r.w, 0], [0, r.h], [r.w, r.h]].every(([x, y]) => inMound(M, r.a + x, r.b + y, 1.2)) && !clash(r, skip, gap);
  const put = (M, r) => { shapes.push(r); r.M = M; return r; };
  // Uusi kammio vanhan seinälle: yhden ruudun levyinen kulkuaukko (len ruutua) ja sen takana kammio. shift siirtää aukkoa seinää pitkin.
  const attach = (M, p, side, w, h, kind, door, { len = 1, shift = 0, round = false } = {}) => {
    const s = side[1] === '+' ? 1 : -1, c = side[0] === 'a' ? p.b + Math.floor(p.h / 2) + shift : p.a + Math.floor(p.w / 2) + shift;
    const link = side[0] === 'a' ? { a: s > 0 ? p.a + p.w : p.a - len, b: c, w: len, h: 1 } : { a: c, b: s > 0 ? p.b + p.h : p.b - len, w: 1, h: len };
    const r = side[0] === 'a' ? { a: s > 0 ? link.a + len : link.a - w, b: c - Math.floor(h / 2), w, h } : { a: c - Math.floor(w / 2), b: s > 0 ? link.b + len : link.b - h, w, h };
    Object.assign(link, { corridor: true }); Object.assign(r, { kind, round });
    if (!fits(M, r, []) || clash(link, [p], 1)) return null;
    put(M, link); put(M, r);
    // Ovi kulkuaukon ja kammion rajalla; salaovi aukon toisessa päässä, vanhan huoneen seinässä
    r.way = { link, side, s, len, secret: door === 'secret', room: r }; if (door !== 'open') doors.push(r.way); return r;
  };
  const mound = (a, b, ra, rb) => { const M = { a, b, ra, rb, ph: rng.f() * TAU, k: rng.ri(2, 4) }; mounds.push(M); return M; };
  const portal = (M, len) => { const a0 = Math.round(M.a - M.ra) + 1, r = put(M, { a: a0, b: Math.round(M.b) - 1, w: len, h: 2, corridor: true }); M.portal = [a0, Math.round(M.b)]; return r; };
  const cb = Math.floor(B / 2); let main;
  if (variant === 'passage') {
    const rb = B / 2 - 2.5, ra = Math.min(L / 2 - 4.5, rb * 1.25), rr = Math.min(ra, rb), M = mound(L / 2 + 1.5, cb, ra, Math.min(rb, ra * 1.15));
    const d = 2 * clamp(Math.round(rr * 0.33), 3, 6), a0 = Math.round(M.a - ra) + 1, ca = Math.round(M.a + ra * 0.08), P = portal(M, ca - d / 2 - a0);
    main = put(M, { a: ca - d / 2, b: cb - d / 2, w: d, h: d, round: true, kind: rng.f() < 0.5 ? 'kingtomb' : 'shrine', main: true });
    const cw = () => rng.ri(3, rr > 13 ? 5 : 4), sides = shuffled(rng, ['a+', 'b+', 'b-']), n = Math.max(1, Math.round(1 + full * 2)); let hid = false;
    for (const [k, sd] of sides.entries()) { if (k >= n) break; const secret = !hid && k === n - 1 && n > 1, r = attach(M, main, sd, cw(), cw(), k === 0 ? 'crypt' : secret ? 'treasury' : 'crypt', secret ? 'secret' : rng.f() < 0.5 ? 'open' : 'door', { len: rng.ri(1, 2) }) ?? attach(M, main, sd, 3, 3, 'crypt', secret ? 'secret' : 'open'); if (r && secret) hid = true; }
    for (let a = Math.floor(P.w / 2) - 3; a >= -Math.floor(P.w / 2) + 2; a -= 5) for (const sd of ['b+', 'b-']) if (rng.f() < full) attach(M, P, sd, rng.ri(3, 4), 3, rng.pick(['crypt', 'ossuary', 'crypt']), rng.pick(['door', 'open', 'door']), { shift: a });
  } else if (variant === 'long') {
    const ra = L / 2 - 3.5, rb = clamp(B * 0.32, 8.5, B / 2 - 2), M = mound(L / 2 + 1, cb, ra, rb), mw = rows < 34 ? 5 : 6, a1 = Math.round(M.a + ra * 0.72) - mw, a0 = Math.round(M.a - ra) + 1, P = portal(M, a1 - 1 - a0);
    main = attach(M, P, 'a+', mw, 6, 'kingtomb', 'door'); main.main = true;
    let left = Math.max(1, Math.round(full * 2 * Math.floor(P.w / 5))), hid = 0; const at = [];
    for (let a = 4; a < P.w - 2; a += 5) for (const sd of ['b+', 'b-']) at.push([a, sd]);
    for (const [a, sd] of shuffled(rng, at)) { if (!left) break; const secret = !hid && left < at.length && rng.f() < 0.35, r = attach(M, P, sd, rng.ri(3, 4), rng.ri(3, rows < 34 ? 3 : 5), secret ? 'treasury' : rng.pick(['crypt', 'crypt', 'ossuary', 'shrine']), secret ? 'secret' : rng.pick(['door', 'door', 'open']), { shift: a - Math.floor(P.w / 2) }) ?? attach(M, P, sd, 3, 3, 'crypt', 'door', { shift: a - Math.floor(P.w / 2) }); if (r) { left--; if (r.way.secret) hid++; } }
    if (!hid && !attach(M, main, 'b+', 3, 3, 'treasury', 'secret') && !attach(M, main, 'b-', 3, 3, 'treasury', 'secret')) {   // ei tilaa: yksi käytävän kammioista salahuoneeksi
      const own = shapes.filter(q => q.way && q !== main); if (own.length > 1) { const d = rng.pick(own).way; d.secret = true; d.room.kind = 'treasury'; if (!doors.includes(d)) doors.push(d); }
    }
  } else if (variant === 'royal') {
    const rb = B / 2 - 2.2, ra = L / 2 - 3.5, M = mound(L / 2 + 1, cb, ra, rb), big = Math.min(L, B * 1.4) >= 50, a0 = Math.round(M.a - ra) + 1;
    const hw = big ? 10 : 7, kw = big ? 6 : 5, aw = big ? 5 : 4, P = portal(M, Math.max(4, Math.round(M.a + ra * 0.8) - kw - hw - aw - 3 - a0));
    const A = attach(M, P, 'a+', aw, 6, 'antechamber', 'open'); main = attach(M, A, 'a+', hw, big ? 8 : 6, 'tombhall', 'door'); main.main = true; main.posts = true;
    attach(M, main, 'a+', kw, 6, 'kingtomb', rng.f() < 0.45 ? 'secret' : 'door');
    const sp = big ? 3 : 0, spots = shuffled(rng, big ? [['b+', -sp], ['b-', -sp], ['b+', sp], ['b-', sp]] : [['b+', 0], ['b-', 0]]), n = Math.max(1, Math.round(full * spots.length));
    spots.slice(0, n).forEach(([sd, sh], k) => attach(M, main, sd, rng.ri(3, big ? 5 : 4), rng.ri(3, 4), k ? rng.pick(['crypt', 'ossuary', 'crypt']) : 'treasury', k ? 'door' : 'secret', { shift: sh }) ?? attach(M, main, sd, 3, 3, k ? 'crypt' : 'treasury', k ? 'door' : 'secret', { shift: sh }));
    for (const sd of ['b+', 'b-']) if (rng.f() < full) attach(M, A, sd, 3, 3, 'ossuary', 'door');
  } else {
    // Iso kumpu keskellä, pienempiä ympärillä
    const small = rows < 34, M0 = mound(L * rng.rf(0.45, 0.56), cb, small ? 11 : 11.5, small ? 8 : 8.4), P0 = portal(M0, small ? 5 : 6);
    main = attach(M0, P0, 'a+', small ? 5 : 6, 6, 'kingtomb', 'door'); main.main = true; if (!attach(M0, main, 'a+', 3, 3, 'treasury', 'secret')) attach(M0, main, 'b+', 3, 3, 'treasury', 'secret');
    const want = Math.max(1, Math.round(full * cols * rows / 420));
    for (let k = 0, t = 0; k < want && t < 900; t++) {
      const ra = rng.rf(6, 7.4), rb = rng.rf(4.8, 5.8), a = rng.rf(ra + 2.5, L - ra - 1), b = Math.round(rng.rf(rb + 1, B - rb - 1));
      if (mounds.some(o => Math.hypot((a - o.a) / (o.ra + ra + 1.6), (b - o.b) / (o.rb + rb + 1.6)) < 1) || (a < M0.a && Math.abs(b - cb) < rb + 2)) continue;
      const M = mound(a, b, ra, rb), P = portal(M, rng.ri(3, 4)); if (!attach(M, P, 'a+', 4, 4, rng.pick(['crypt', 'crypt', 'ossuary', 'shrine']), rng.pick(['door', 'door', 'open'])) && !attach(M, P, 'a+', 3, 3, 'crypt', 'door')) { shapes.splice(shapes.indexOf(P), 1); mounds.pop(); continue; }
      k++;
    }
  }
  if (low) {   // maan alla käytävä alkaa ensimmäisen kammion kohdalta; jos sen varrella ei ole kammioita, sitä ei ole
    const P = shapes[0], near = shapes.filter(q => q.corridor && q !== P && q.a >= P.a && q.a < P.a + P.w && (q.b === P.b + P.h || q.b + q.h === P.b));
    if (near.length) { const a = Math.max(P.a, Math.min(...near.map(q => q.a)) - 1); P.w -= a - P.a; P.a = a; }
    else { const end = shapes.find(q => q.way && q.way.link.a === P.a + P.w && q.way.side === 'a+')?.way; for (const q of [P, ...(end ? [end.link] : [])]) shapes.splice(shapes.indexOf(q), 1); if (end && doors.includes(end)) doors.splice(doors.indexOf(end), 1); }
  }
  // Maailman koordinaatteihin
  const dirOf = (side, s) => { const [x0, y0] = pt(0, 0), [x1, y1] = side[0] === 'a' ? pt(s, 0) : pt(0, s); return [Math.sign(x1 - x0), Math.sign(y1 - y0)]; };
  const G = shapes.map(s => ({ ...rectG(s), round: !!s.round, corridor: !!s.corridor, kind: s.kind, main: !!s.main, posts: !!s.posts }));
  const D = doors.map(({ link, side, s, len, secret }) => { const [dx, dy] = dirOf(side, s), g = rectG(link), near = [dx > 0 ? g.x : g.x + g.w - 1, dy > 0 ? g.y : g.y + g.h - 1];
    return secret ? { rx: near[0] - dx, ry: near[1] - dy, dx, dy, type: 'secret' } : { rx: near[0] + dx * (len - 1), ry: near[1] + dy * (len - 1), dx, dy, type: 'door' }; });
  const Ms = mounds.map(M => { const [cx, cy] = pt(M.a, M.b), [px, py] = pt(M.portal[0], M.portal[1]); return { cx, cy, rx: upright ? M.rb : M.ra, ry: upright ? M.ra : M.rb, ph: M.ph, k: M.k, portal: [px, py] }; });
  // Kummun reuna (< 0 = maata kummun sisällä), josta on kaivettu suuaukon eteen suppilomainen etupiha
  const moundAt = (u, v) => { let d = Infinity;
    for (const M of Ms) { const x = u - M.cx, y = v - M.cy, w = 1 + 0.035 * Math.sin(Math.atan2(y, x) * M.k + M.ph); let e = (Math.hypot(x / M.rx, y / M.ry) - w) * Math.min(M.rx, M.ry);
      const f = (u - M.portal[0]) * out[0] + (v - M.portal[1]) * out[1], s = Math.abs((u - M.portal[0]) * out[1]) + Math.abs((v - M.portal[1]) * out[0]);
      e = Math.max(e, Math.min(f + 0.05, 1.5 + Math.max(f, 0) * 0.7 - s)); d = Math.min(d, e); }
    return d; };
  return { variant, out, shapes: G, doors: D, mounds: Ms, moundAt, main: G.find(s => s.main) };
}
// Portaille sopiva paikka: pääkammion sisällä, ruudun päässä seinistä
function barrowStairOk(BP, s) {
  const M = BP.main; if (M.round) return [[0, 0], [s.w, 0], [0, s.h], [s.w, s.h]].every(([a, b]) => Math.hypot(s.x + a - M.x - M.w / 2, s.y + b - M.y - M.h / 2) < M.w / 2 - 0.6);
  return s.x >= M.x + 1 && s.y >= M.y + 1 && s.x + s.w <= M.x + M.w - 1 && s.y + s.h <= M.y + M.h - 1;
}
function genBarrow(m, rng, opt) {
  const C = m.cols, R = m.rows, anchors = opt.anchors || [], BP = opt.barrow || ((opt.floorLevel ?? 0) < 0 ? lowBarrowPlan(C, R, opt.seed, opt.barrowShape, opt.density, anchors.filter(s => s.goes === 'up')) : barrowPlan(C, R, opt.seed, opt.barrowShape, opt.density)), BT = BARROW_BT, open = (opt.outside ?? 'ground') === 'ground';
  m.barrow = BP; m.outside = open ? 'ground' : 'rock'; m.layoutsUsed = [BP.variant];
  const shapes = BP.shapes.slice(), M0 = BP.main;
  // Portaat muualla kuin pääkammiossa (sekalainen kerrospino): oma pieni kammio ja käytävä pääkammioon
  for (const s of anchors) if (!barrowStairOk(BP, s)) {
    const cx = Math.floor(M0.x + M0.w / 2), cy = Math.floor(M0.y + M0.h / 2), sx = clamp(s.x, 2, C - 3), sy = clamp(s.y, 2, R - 3), x = Math.max(1, s.x - 1), y = Math.max(1, s.y - 1);
    shapes.push({ x, y, w: Math.min(C - 1, s.x + s.w + 1) - x, h: Math.min(R - 1, s.y + s.h + 1) - y, corridor: true }, { x: Math.min(sx, cx), y: sy, w: Math.abs(cx - sx) + 1, h: 1, corridor: true }, { x: cx, y: Math.min(sy, cy), w: 1, h: Math.abs(cy - sy) + 1, corridor: true });
  }
  const sd = (s, u, v) => { if (s.round) return Math.hypot(u - s.x - s.w / 2, v - s.y - s.h / 2) - s.w / 2; const dx = Math.max(s.x - u, u - s.x - s.w), dy = Math.max(s.y - v, v - s.y - s.h); return Math.max(dx, dy); };
  const outer = open ? (u, v) => BP.moundAt(u, v) < 0 ? 0 : M_GROUND : () => 0;
  // Pyöreän kammion kaareva seinä ei saa jäädä kiilaksi kulkuaukon suulle: aukkoa jatketaan kammion sisään
  const necks = shapes.filter(s => s.corridor).flatMap(s => shapes.filter(r => r.round).flatMap(r => {
    const over = (a, aw, b, bw) => a < b + bw && b < a + aw, x = over(s.x, s.w, r.x, r.w), y = over(s.y, s.h, r.y, r.h), d = 2;
    if (x && s.y + s.h === r.y) return [{ x: s.x, y: r.y, w: s.w, h: d }]; if (x && s.y === r.y + r.h) return [{ x: s.x, y: s.y - d, w: s.w, h: d }];
    if (y && s.x + s.w === r.x) return [{ x: r.x, y: s.y, w: d, h: s.h }]; if (y && s.x === r.x + r.w) return [{ x: s.x - d, y: s.y, w: d, h: s.h }]; return []; }));
  const walls = [...shapes, ...necks];
  m.classify = (u, v) => { let d = Infinity; for (const s of walls) { const e = sd(s, u, v); if (e <= 0) return 1; if (e < d) d = e; } return d < BT ? M_MASONRY : outer(u, v); };
  fillGrid(m);
  // Huoneet ennen käytäviä, jotta kammio pysyy kokonaisena
  for (const s of shapes.slice().sort((a, b) => a.corridor - b.corridor)) {
    const r = { id: m.rooms.length, x: s.x, y: s.y, w: s.w, h: s.h, shape: s.round ? 'round' : 'rect', cells: [], ...(s.corridor ? { corridor: true } : { tkind: s.kind }), ...(s.main ? { core: true } : {}) };
    for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) { const k = j * C + i; if (m.grid[k] === BUILT && m.room[k] < 0 && sd(s, i + 0.5, j + 0.5) <= 0) { m.room[k] = r.id; r.cells.push([i, j]); } }
    if (r.cells.length) m.rooms.push(r);
  }
  placeAnchors(m, anchors);
  m.doors = BP.doors.map(d => ({ ...d }));
  // Kulkuaukkojen suut pidetään vapaina kalusteista
  m.mouths = shapes.filter(s => s.corridor);
  // Salin pylväät
  if (M0.posts) { m.pillars = []; const wide = M0.w >= M0.h, n = wide ? M0.w : M0.h; for (let q = 1; q < n - 1; q += 3) for (const e of [1, (wide ? M0.h : M0.w) - 2]) { const x = M0.x + (wide ? q : e), y = M0.y + (wide ? e : q), k = y * C + x;
    if (m.stairs.some(s => x >= s.x - 1 && x <= s.x + s.w && y >= s.y - 1 && y <= s.y + s.h) || m.doors.some(d => Math.hypot(d.rx + d.dx / 2 - x, d.ry + d.dy / 2 - y) < 2.3)) continue; m.grid[k] = ROCK; m.room[k] = -1; m.pillars.push([x, y]); } }
  const stairCell = new Set(m.stairs.flatMap(s => { const o = []; for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) o.push(j * C + i); return o; }));
  const [ox, oy] = BP.out, tr = makeRng((opt.seed ^ 0xba771) >>> 0);
  if (open) {
    // Suuaukot: kaksi ruutua leveä oviaukko kummun kyljessä, pystykivet molemmin puolin
    for (const M of BP.mounds) { const [px, py] = M.portal; m.openings.push({ x: px + ox * BT / 2, y: py + oy * BT / 2, nx: ox, ny: oy, hw: 0.8, hd: BT / 2 + 0.2, kind: 'door' });
      for (const s of [-1, 1]) m.features.push({ kind: 'menhir', x: px + ox * 0.95 + oy * 1.45 * s, y: py + oy * 0.95 + ox * 1.45 * s, r: 0.42, a: tr.rf(0, TAU), s: tr.ri(1, 1e6) }); }
    const E = BP.mounds[0].portal; m.entrance = [Math.floor(E[0] - ox * 0.5 - Math.abs(oy) * 0.5), Math.floor(E[1] - oy * 0.5 - Math.abs(ox) * 0.5)];
    for (const o of m.openings) openPassage(m, o);
    // Polku suurimman kummun suulta kartan reunaan
    const pts = [[E[0] + ox * 0.9, E[1] + oy * 0.9]], far = ox ? (ox > 0 ? C - E[0] : E[0]) : oy > 0 ? R - E[1] : E[1], n = Math.max(3, Math.ceil(far / 2)), am = tr.rf(-1.6, 1.6);
    for (let k = 1; k <= n; k++) { const t = 0.9 + (far + 1 - 0.9) * k / n, w = am * Math.sin(k / n * Math.PI * 1.3) * Math.min(1, k / 3); pts.push([E[0] + ox * t + oy * w, E[1] + oy * t + ox * w]); }
    m.roads = [{ pts, hw: 0.8 }]; m.roadDist = (x, y) => polyDist(pts, x, y) - 0.8; m.fields = []; m.fences = []; m.fenceRects = [];
    m.cliff = BP.moundAt;
    const clear = (x, y, r) => x > 0.3 && y > 0.3 && x < C - 0.3 && y < R - 0.3 && m.roadDist(x, y) > r + 0.2 && BP.mounds.every(M => { const f = (x - M.portal[0]) * ox + (y - M.portal[1]) * oy, s = Math.abs((x - M.portal[0]) * oy) + Math.abs((y - M.portal[1]) * ox); return f < -0.5 || f > 6 || s > 1.6 + f * 0.7 + r; });
    // Reunakivet kummun juurella
    for (const M of BP.mounds) { const len = TAU * Math.sqrt((M.rx ** 2 + M.ry ** 2) / 2), q = Math.round(len / 2.1);
      for (let k = 0; k < q; k++) { if (tr.f() < 0.25) continue; const a = (k + tr.rf(-0.2, 0.2)) / q * TAU, r = tr.rf(0.3, 0.48); let t = 0.9; while (t < 1.4 && BP.moundAt(M.cx + Math.cos(a) * M.rx * t, M.cy + Math.sin(a) * M.ry * t) < r + 0.05) t += 0.01;
        const x = M.cx + Math.cos(a) * M.rx * t, y = M.cy + Math.sin(a) * M.ry * t; if (clear(x, y, r) && !m.features.some(f => Math.hypot(f.x - x, f.y - y) < (f.r ?? 0.5) + r + 0.2)) m.features.push({ kind: 'boulder', x, y, r, a: tr.rf(0, TAU), s: tr.ri(1, 1e6) }); } }
    // Harvaa puustoa kumpujen ulkopuolella
    const trees = m.trees = []; for (let k = 0, at = 0; k < C * R / 60 && at < 1500; at++) { const x = tr.rf(0, C), y = tr.rf(0, R), r = tr.rf(0.7, 1.3); if (BP.moundAt(x, y) < r + 0.7 || !clear(x, y, r) || trees.some(t => Math.hypot(t.x - x, t.y - y) < (t.r + r) * 0.8) || m.features.some(f => Math.hypot(f.x - x, f.y - y) < r + 0.6)) continue; trees.push({ x, y, r, s: tr.ri(1, 1e6) }); k++; }
  }
  areaLabels(m, m.rooms.filter(r => !r.corridor), stairCell);
  numberLabels(m, m.entrance || (m.stairs[0] ? [m.stairs[0].x, m.stairs[0].y] : centerCell(m.rooms[0])));
  if (open && ['ruin', 'siege'].includes(opt.condition)) barrowTunnel(m, BP, shapes, sd, makeRng((opt.seed ^ 0xba772) >>> 0));
}
// Haudanryöstäjien (tai piirittäjien) kaivama tunneli kummun kyljestä kammioon; numerointi on jo tehty, joten se ei muutu
function barrowTunnel(m, BP, shapes, sd, rng) {
  const C = m.cols, R = m.rows, cand = [], HW = 0.8;
  for (const s of shapes) if (!s.corridor) for (let q = 0; q < 24; q++) {
    const a = q / 24 * TAU, dx = Math.cos(a), dy = Math.sin(a), x0 = s.x + s.w / 2, y0 = s.y + s.h / 2; let t = 0, from = 0, ok = true;
    for (; ok && t < 60; t += 0.25) {
      const x = x0 + dx * t, y = y0 + dy * t; if (sd(s, x, y) <= 0) from = t;
      else { if (shapes.some(o => o !== s && sd(o, x, y) < HW + 1)) ok = false; if (BP.moundAt(x, y) > 0.6) break; }
    }
    const x1 = x0 + dx * t, y1 = y0 + dy * t; if (!ok || t >= 60 || x1 < 2 || y1 < 2 || x1 > C - 2 || y1 > R - 2 || m.features.some(f => f.kind === 'menhir' && Math.hypot(f.x - x1, f.y - y1) < 3)) continue;
    cand.push({ x0, y0, x1, y1, dx, dy, from, len: t - from });
  }
  if (!cand.length) return;
  const T = rng.pick(cand.sort((a, b) => a.len - b.len).slice(0, 6)), w = rng.rf(0.2, 0.45), ph = rng.f() * TAU, base = m.classify;
  const inside = (u, v) => { const t = (u - T.x0) * T.dx + (v - T.y0) * T.dy, s = (v - T.y0) * T.dx - (u - T.x0) * T.dy, e = clamp((t - T.from) / 2, 0, 1); return t > T.from - 0.3 && t < T.from + T.len + 1 && Math.abs(s - Math.sin(t * 0.7 + ph) * w * e) < HW + 0.12 * Math.sin(t * 2.3 + ph); };
  m.classify = (u, v) => { const c = base(u, v); return (c === 0 || c === M_MASONRY) && inside(u, v) ? 2 : c; };
  for (let k = 0; k < m.grid.length; k++) if ([ROCK, WALL].includes(m.grid[k]) && m.classify(k % C + 0.5, ((k / C) | 0) + 0.5) === 2) m.grid[k] = CAVE;
  m.features = m.features.filter(f => f.kind !== 'boulder' || Math.hypot(f.x - T.x1, f.y - T.y1) > f.r + 1.4); m.trees = (m.trees ?? []).filter(t => Math.hypot(t.x - T.x1, t.y - T.y1) > t.r + 1.4);
  const e = T.from - 0.5; m.mouths.push({ x: Math.floor(T.x0 + T.dx * e), y: Math.floor(T.y0 + T.dy * e), w: 1, h: 1 }); m.tunnel = T;
}

// ---------- Linnoitus ----------
// Pohja (yhteinen kaikille kerroksille): ympärysmuurin monikulmio, kulmatornit, portti ja päälinna.
const fortressCache = new Map();
// Muurin muoto: classic = vapaa monikulmio, hex = säännöllinen kuusikulmio kulmatorneineen,
// tri = kolmio ja kolme isoa kulmatornia, ring = pyöreä kehämuuri neljällä tornilla ja pyöreällä päälinnalla.
const FORT_SHAPES = { classic: 2, hex: 1, tri: 1, ring: 1 };
// wallTowers: muuritornien muoto (round/square/oct), keepShape: päälinnan muoto (round/oval/square/oct); muuten arvotaan kuten ennen.
const FORT_TOWER_PICKS = ['round', 'square', 'oct'], FORT_KEEP_PICKS = ['round', 'oval', 'square', 'oct', 'twin', 'tri'];
function fortressPlan(cols, rows, seed, shape = 'random', wallTowers, keepShape) {
  const variant = resolveChoice(shape, FORT_SHAPES, seed, 0x5ab3);
  const wt = FORT_TOWER_PICKS.includes(wallTowers) ? wallTowers : '', ks = FORT_KEEP_PICKS.includes(keepShape) ? keepShape : '';
  const key = cols + 'x' + rows + ':' + seed + ':' + variant + ':' + wt + ':' + ks;
  if (!fortressCache.has(key)) { if (fortressCache.size > 50) fortressCache.clear(); fortressCache.set(key, makeFortressPlan(cols, rows, seed, variant, wt, ks)); }
  return fortressCache.get(key);
}
function makeFortressPlan(cols, rows, seed, variant = 'classic', wallTowers = '', keepShape = '') {
  const rng = makeRng((seed ^ 0x0f0e7a11) >>> 0);
  let cx = cols / 2, cy = rows / 2;
  const rx = cols / 2 - 3.8, ry = rows / 2 - 3.8;
  let n = rng.pick([4, 4, 5, 6, 6, 7]);
  let poly;
  if (variant === 'hex') {
    n = 6; const a0 = rng.f() < 0.5 ? 0 : Math.PI / 6;
    poly = Array.from({ length: n }, (_, k) => [cx + Math.cos(a0 + k / n * TAU) * rx * 0.97, cy + Math.sin(a0 + k / n * TAU) * ry * 0.97]);
  } else if (variant === 'tri') {
    n = 3; const up = rng.f() < 0.5 ? 1 : -1, y0 = cy - up * (ry - 0.8), y1 = cy + up * (ry - 0.8) * 0.9;
    poly = up > 0 ? [[cx, y0], [cx + rx * 0.9, y1], [cx - rx * 0.9, y1]] : [[cx, y0], [cx - rx * 0.9, y1], [cx + rx * 0.9, y1]];
    cx = poly.reduce((s, p) => s + p[0], 0) / 3; cy = poly.reduce((s, p) => s + p[1], 0) / 3;
  } else if (variant === 'ring') {
    n = 16; const a0 = rng.f() * TAU / n;
    poly = Array.from({ length: n }, (_, k) => [cx + Math.cos(a0 + k / n * TAU) * rx * 0.95, cy + Math.sin(a0 + k / n * TAU) * ry * 0.95]);
  } else if (n === 4) {
    const ax = rx * rng.rf(0.8, 0.97), ay = ry * rng.rf(0.8, 0.97);
    poly = [[cx - ax, cy - ay], [cx + ax, cy - ay], [cx + ax, cy + ay], [cx - ax, cy + ay]];
  } else {
    const a0 = rng.f() * TAU;
    poly = Array.from({ length: n }, (_, k) => {
      const a = a0 + (k + rng.rf(-0.22, 0.22)) / n * TAU, s = rng.rf(0.92, 1);
      return [cx + Math.cos(a) * rx * s, cy + Math.sin(a) * ry * s];
    });
  }
  const wr = makeRng((seed ^ 0x77a1) >>> 0), wOct = wr.f() < 0.2, wFree = wr.f() < 0.3;
  const t = rng.rf(1.0, 1.3), tShape0 = rng.pick(['round', 'round', 'square']), tShape = wallTowers || (wOct ? 'oct' : variant === 'classic' || wFree ? tShape0 : 'round');
  const Rt = rng.rf(2.4, 3.0) * clamp(Math.min(rx, ry) / 9, 0.8, 1) * (variant === 'tri' ? 1.3 : 1), tt = 0.8;
  const mkTower = (x, y, R) => ({ shape: tShape, cx: x, cy: y, ri: R - tt, R, t: tt });
  const towers = poly.filter((_, k) => variant !== 'ring' || k % 4 === 0).map(([x, y]) => mkTower(x, y, Rt));
  // Portti pisimmälle sivulle, porttitornit molemmin puolin
  let gi = 0, gl = 0;
  poly.forEach((p, i) => { const q = poly[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > gl) { gl = l; gi = i; } });
  if (variant === 'ring') { gi = 4 * rng.ri(0, 3) + 2; gl = Math.hypot(poly[(gi + 1) % n][0] - poly[gi][0], poly[(gi + 1) % n][1] - poly[gi][1]); }
  const [ax, ay] = poly[gi], [bx, by] = poly[(gi + 1) % n];
  const ex = (bx - ax) / gl, ey = (by - ay) / gl, gx = (ax + bx) / 2, gy = (ay + by) / 2;
  let nx = -ey, ny = ex; if (nx * (cx - gx) + ny * (cy - gy) < 0) { nx = -nx; ny = -ny; }
  const gate = { x: gx, y: gy, ex, ey, nx, ny, hw: 1 };
  const Rg = Rt * 0.9;
  if (gl > 2 * (1 + 2 * Rg) + 2 * Rt + 1) for (const s of [-1, 1]) towers.push({ ...mkTower(gx + ex * s * (1 + Rg), gy + ey * s * (1 + Rg), Rg), gate: true });
  // Päälinna keskellä, hieman portista poispäin
  // Satunnaisessa kaikki muodot mahdollisia kaikissa muurin muodoissa (omat arvat): rengas- ja kuusikulmiomuurissa
  // päälinna on useimmiten muurin muotoinen, mutta joskus mikä tahansa; kolmio noin 10 %.
  const kr = makeRng((seed ^ 0x7e1c) >>> 0), kFree = kr.f() < 0.35, kTri = kr.f() < 0.1;
  const kShape0 = rng.pick(['square', 'square', 'round', 'oct']), kShape = keepShape === 'oval' || keepShape === 'twin' ? 'round' : keepShape || (kTri ? 'tri' : variant === 'ring' && !kFree ? 'round' : variant === 'hex' && !kFree ? 'oct' : kShape0), kt = rng.rf(1.0, 1.3);
  const small = Math.min(rx, ry);
  let kri = Math.max(3, small * rng.rf(0.36, 0.46) - kt);
  if (kShape === 'square') kri = Math.round(kri);
  if (kShape === 'tri') kri = Math.max(3, kri * 0.8);   // kolmion sisäsäde (ympäröivä säde kaksinkertainen)
  // Soikea päälinna: puolet ympyröitä, suorat sivut kartan pidemmän akselin suuntaan (oma arpa)
  let kox = 0, koy = 0;
  // Satunnaisessa noin kolmannes pyöreistä päälinnoista on soikeita (ei rengasmuurissa).
  { const r2 = makeRng((seed ^ 0x0a1e6) >>> 0), roll = r2.f();
    if (keepShape === 'oval' || (!keepShape && kShape === 'round' && roll < 0.35)) { const h = Math.max(1.5, kri * r2.rf(0.4, 0.6)); kri = Math.max(3, kri * 0.85); if (cols >= rows) kox = h; else koy = h; } }
  const shift = variant === 'classic' ? small * rng.rf(0, 0.18) : variant === 'tri' ? 0 : small * rng.rf(0, 0.06);
  let keep = { shape: kox || koy ? 'oval' : kShape, cx: Math.round(cx - nx * shift), cy: Math.round(cy - ny * shift), ri: kri, R: kri + kt, t: kt, ox: kox, oy: koy };
  // Kaksoistorni: kaksi tornia ja yhdyssali kartan pidemmän akselin suuntaan (oma arpa; Satunnaisessa noin viidennes, ei rengasmuurissa)
  { const r3 = makeRng((seed ^ 0x7f1e) >>> 0), roll = r3.f();
    if (keepShape === 'twin' || (!keepShape && kShape !== 'tri' && roll < (variant === 'classic' ? 0.2 : 0.12))) {
      const tri = Math.max(2.5, small * r3.rf(0.26, 0.31) - kt), L = tri * r3.rf(2.1, 2.6), hh = clamp(tri * 0.5, 1.5, 2.2);
      keep = { ...keep, shape: 'twin', ri: tri, R: tri + kt, ox: cols >= rows ? L : 0, oy: cols >= rows ? 0 : L, hh: hallHalf(hh, cols >= rows ? keep.cy : keep.cx) }; } }
  // Päälinnan ympärille jää kulkuväylä: vähintään 2,5 ruutua muuriin ja torneihin, portin eteen enemmän.
  const gin = [gx + nx * (t / 2 + 1), gy + ny * (t / 2 + 1)];
  let clr = 2.5, inWall = false, triedWall = false;
  const fits = K => {
    if (inWall && sdPoly(poly, K.cx, K.cy) > -K.ri) return false;
    const E = K.shape === 'tri' ? 2 * K.R : K.R;   // kolmion kärki on kahden säteen päässä
    for (let j = Math.floor(K.cy - E - K.oy - 4); j <= K.cy + E + K.oy + 4; j++) for (let i = Math.floor(K.cx - E - K.ox - 4); i <= K.cx + E + K.ox + 4; i++) {
      const d = towerDist(K, i + 0.5, j + 0.5) - K.R; if (d > clr + 1) continue;
      if (!inWall && d < clr && sdPoly(poly, i + 0.5, j + 0.5) > -(t / 2)) return false;
      if (d < (inWall ? 1.3 : clr) && towers.some(T => towerDist(T, i + 0.5, j + 0.5) < T.R)) return false;
      if (Math.hypot(i + 0.5 - gin[0], j + 0.5 - gin[1]) < 1.5 && d < clr + 1) return false;
    }
    return true;
  };
  // Ensin pienennetään (vähintään 3 ruudun sisäsäde), sitten siirretään portista poispäin (enintään 4 ruutua).
  // Jos ei mahdu, haetaan koko pihalta lähin paikka toivotusta, johon päälinna mahtuu.
  const base = keep; let found = false;
  // Ahtaassa (pieni kartta) kulkuväylää kavennetaan vähitellen.
  search: for (let ri = base.ri; ri >= 2.49; ri -= base.shape === 'square' && ri > 3.5 ? 1 : 0.5) for (clr = 2.5; clr >= 1.2; clr -= 0.4) {
    const cand = [];
    for (let sh = 0; sh <= 4; sh++) cand.push([Math.round(base.cx - nx * sh), Math.round(base.cy - ny * sh)]);
    for (let y = 3; y < rows - 3; y++) for (let x = 3; x < cols - 3; x++) cand.push([x, y]);
    let best = null, bd = Infinity;
    for (const [x, y] of cand) {
      const d = Math.hypot(x - base.cx, y - base.cy); if (d >= bd) continue;
      const K = { ...base, ri, R: ri + kt, cx: x, cy: y };
      if (fits(K)) { best = K; bd = d; }
    }
    if (best) { keep = best; found = true; break search; }
    // Viimeinen keino ahtaassa linnoituksessa: päälinna rakennetaan kiinni muuriin, kauas portista.
    if (ri < 2.99 && clr < 1.5 && !triedWall) {
      const saved = clr; inWall = true; triedWall = true; clr = 1.6;
      let far = null, fd = -1;
      const pts = [];
      for (let y = 3; y < rows - 3; y++) for (let x = 3; x < cols - 3; x++) pts.push([x, y, Math.hypot(x - gin[0], y - gin[1])]);
      pts.sort((a, b) => b[2] - a[2]);
      for (const [x, y] of pts) {
        const K = { ...base, ri: 3, R: 3 + kt, cx: x, cy: y, ox: Math.min(base.ox, 2), oy: Math.min(base.oy, 2) };
        if (fits(K)) { far = K; break; }
      }
      inWall = false; clr = saved;
      if (far) { keep = far; found = true; break search; }
    }
  }
  // Kolmio ei mahtunut pihalle: päälinna kahdeksankulmaisena
  if (!found && base.shape === 'tri') return makeFortressPlan(cols, rows, seed, variant, wallTowers, 'oct');
  return { poly, t, towers, gate, keep, cx, cy, variant };
}
function sdPoly(poly, x, y) {
  let d = Infinity, s = 1;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], [bx, by] = poly[i], ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay;
    const h = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1), dx = wx - ex * h, dy = wy - ey * h;
    d = Math.min(d, dx * dx + dy * dy);
    const c1 = y >= ay, c2 = y < by, c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * Math.sqrt(d);
}

function genFortress(m, rng, opt) {
  const F = opt.fortress, K = F.keep, G = F.gate, C = m.cols, R = m.rows, BT = 0.3;
  m.outside = 'ground'; m.fortress = F;
  // Muurin etäisyys ruudukon kulmissa; pikselille lasketaan tarkasti vain muurin lähellä.
  const sdC = new Float32Array((C + 1) * (R + 1));
  for (let j = 0; j <= R; j++) for (let i = 0; i <= C; i++) sdC[j * (C + 1) + i] = sdPoly(F.poly, i, j);
  const sdAt = (u, v) => {
    const i = clamp(Math.floor(u), 0, C - 1), j = clamp(Math.floor(v), 0, R - 1), fx = u - i, fy = v - j, k = j * (C + 1) + i;
    const a = sdC[k] + (sdC[k + 1] - sdC[k]) * fx, b = sdC[k + C + 1] + (sdC[k + C + 2] - sdC[k + C + 1]) * fx, e = a + (b - a) * fy;
    return Math.abs(e) > 1.5 ? e : sdPoly(F.poly, u, v);
  };
  const buildings = [];
  m.classify = (u, v) => {
    let d = towerDist(K, u, v); if (d < K.ri) return 1; if (d < K.R) return M_MASONRY;
    for (const T of F.towers) {
      if (Math.abs(u - T.cx) > T.R + 0.1 || Math.abs(v - T.cy) > T.R + 0.1) continue;
      d = towerDist(T, u, v); if (d < T.ri) return 1; if (d < T.R) return M_MASONRY;
    }
    for (const b of buildings) {
      if (u >= b.x && u < b.x + b.w && v >= b.y && v < b.y + b.h) return 1;
      if (u > b.x - BT && u < b.x + b.w + BT && v > b.y - BT && v < b.y + b.h + BT) return M_MASONRY;
    }
    const gu = (u - G.x) * G.ex + (v - G.y) * G.ey, gv = (u - G.x) * G.nx + (v - G.y) * G.ny;
    if (Math.abs(gu) < G.hw && Math.abs(gv) < F.t / 2 + 0.5) return M_GROUND;
    return Math.abs(sdAt(u, v)) < F.t / 2 ? M_MASONRY : M_GROUND;
  };
  const inCourt = (u, v) => sdAt(u, v) < -(F.t / 2 + 0.2);
  // Tie portilta kartan reunaan
  m.road = { x: G.x - G.nx * (F.t / 2 + 0.4), y: G.y - G.ny * (F.t / 2 + 0.4), dx: -G.nx, dy: -G.ny, hw: 1.1 };
  // Portin sisäpuolelta päälinnaan pidetään vapaa kulkuväylä
  const pathA = [G.x + G.nx * F.t, G.y + G.ny * F.t], pathB = [K.cx, K.cy];
  const distPath = (x, y) => { const ex = pathB[0] - pathA[0], ey = pathB[1] - pathA[1], h = clamp(((x - pathA[0]) * ex + (y - pathA[1]) * ey) / (ex * ex + ey * ey), 0, 1); return Math.hypot(x - pathA[0] - ex * h, y - pathA[1] - ey * h); };

  // Sivurakennukset pihalle, mieluiten muurin viereen
  const nB = clamp(Math.round((rng.ri(1, 2) + opt.density - 1) * clamp(Math.sqrt(C * R / 2240), 0.7, 1.6)), lowMin(1, opt.density), opt.density < 1 ? Math.round(2 * opt.density) : 9);   // tiheys 0: vain päälinna
  for (let slot = 0; slot < nB; slot++) {
    let best = null, bs = Infinity;
    for (let at = 0; at < 120; at++) {
      let w = rng.ri(4, 9), h = rng.ri(3, 5); if (rng.f() < 0.5) [w, h] = [h, w];
      const x = rng.ri(2, C - w - 2), y = rng.ri(2, R - h - 2);
      // Ei päällekkäin eikä kiinni toisiin rakennuksiin (myös sisäkkäin)
      let ok = !buildings.some(b => x < b.x + b.w + 2 && b.x < x + w + 2 && y < b.y + b.h + 2 && b.y < y + h + 2), gap = Infinity;
      // Toisen kerroksen portaat eivät saa jäädä rakennuksen seinän alle
      if (ok && (opt.anchors || []).some(a => x - 2 < a.x + a.w && a.x < x + w + 2 && y - 2 < a.y + a.h && a.y < y + h + 2)) ok = false;
      for (let s = 0; s <= 1 && ok; s += 0.125) for (const [px, py] of [[x - 1 + (w + 2) * s, y - 1], [x - 1 + (w + 2) * s, y + h + 1], [x - 1, y - 1 + (h + 2) * s], [x + w + 1, y - 1 + (h + 2) * s]]) {
        if (!inCourt(px, py) || towerDist(K, px, py) < K.R + 1 || distPath(px, py) < 1.8 ||
          F.towers.some(T => towerDist(T, px, py) < T.R + 0.6) || buildings.some(b => px > b.x - 1.5 && px < b.x + b.w + 1.5 && py > b.y - 1.5 && py < b.y + b.h + 1.5)) { ok = false; break; }
        gap = Math.min(gap, -sdAt(px, py));
      }
      if (ok && gap < bs) { bs = gap; best = { x, y, w, h }; }
    }
    if (best) buildings.push(best);
  }
  fillGrid(m);
  placeAnchors(m, opt.anchors);
  const cellsWhere = f => { const out = []; for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) if (m.grid[j * C + i] === BUILT && f(i + 0.5, j + 0.5)) out.push([i, j]); return out; };
  const groundAt = (x, y) => m.classify(x, y) === M_GROUND;
  const allRooms = [], allStairCells = new Set();

  // Päälinna: sama sisätila kuin tornissa (pohjaratkaisu), ovi portin suuntaan
  const kInner = cellsWhere((u, v) => towerDist(K, u, v) < K.ri);
  const KL = layoutInterior(m, rng, opt, kInner, { cx: K.cx, cy: K.cy, size: K.ri, layout: opt.layout, twin: K.shape === 'twin', floorAt: (u, v) => towerDist(K, u, v) < K.ri });
  m.layout = KL.layout;
  if (!(opt.anchors || []).length) addRoomStair(m, rng, KL, (x, y) => towerDist(K, x + 0.5, y + 0.5) < K.ri - 0.8, true);
  const ent = towerOpenings(m, rng, K, KL, { entrance: true, toward: [G.x, G.y], windows: 'slit', count: rng.ri(3, 5),
    outsideOk: o => groundAt(o.x + o.nx * (o.hd + 0.5), o.y + o.ny * (o.hd + 0.5)) });
  if (ent) {
    m.entrance = ent.cell;
    const o = ent.opening; m.lights.push({ kind: 'torch', x: o.x - o.nx * (o.hd + 0.45), y: o.y - o.ny * (o.hd + 0.45) });
    m.features.push({ kind: 'torch', x: o.x - o.nx * (o.hd + 0.45), y: o.y - o.ny * (o.hd + 0.45) });
  }
  addHearth(m, rng, KL, (i, j) => towerFace(K, i, j));
  areaLabels(m, KL.rooms, KL.stairCell);
  KL.stairCell.forEach(k => allStairCells.add(k));

  // Muurin tornit: yksi huone, ovi pihalle ja ampuma-aukko ulos
  // Ahtaassa linnoituksessa päälinna voi jakaa pihan osiin: jokaiseen erilliseen osaan tehdään päälinnasta oma ovi.
  // reached = pihan ruudut, joihin portilta pääsee; muuritornien ovet avautuvat vain niihin (tai ulos).
  const court = new Map(), reached = new Set(), seen = new Set(), yards = [];
  for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) if (groundAt(x + 0.5, y + 0.5) && inCourt(x + 0.5, y + 0.5)) court.set(y * C + x, [x, y]);
  const yardStep = (k, d) => { const dx = Math.abs(d) === 1 ? d : 0, dy = dx ? 0 : Math.sign(d), x = k % C + 0.5, y = ((k / C) | 0) + 0.5;
    return [0.25, 0.5, 0.75].every(t => [-0.1, 0.1].every(o => groundAt(x + dx * t + o * dy, y + dy * t + o * dx))); };
  for (const k0 of court.keys()) {
    if (seen.has(k0)) continue; const q = [k0]; seen.add(k0);
    for (const k of q) for (const d of [1, -1, C, -C]) if (court.has(k + d) && !seen.has(k + d) && yardStep(k, d)) { seen.add(k + d); q.push(k + d); }
    yards.push(new Set(q));
  }
  const outCell = (o, s) => Math.floor(o.y + o.ny * (o.hd + s)) * C + Math.floor(o.x + o.nx * (o.hd + s));
  const E = ent?.opening, home = E && (yards.find(q => q.has(outCell(E, 0.6))) ?? yards.find(q => q.has(outCell(E, 1.2))));
  for (const yard of yards) {
    if (!E || yard === home) { yard.forEach(k => reached.add(k)); continue; }
    if (yard.size < 6) continue;
    let pick = null, far = 0;
    for (const [i, j] of kInner) {
      const k = j * C + i; if (KL.doorCell.has(k) || KL.stairCell.has(k)) continue;
      const op = towerOpening(K, i, j, 'door', 0.5); if (!op || !yard.has(outCell(op, 0.6)) || !laneOpen(op, K.t / 2)) continue;
      const d = Math.hypot(op.x - E.x, op.y - E.y); if (d > far) { pick = op; far = d; }
    }
    if (!pick) continue;
    m.openings = m.openings.filter(o => o.kind !== 'slit' || Math.hypot(o.x - pick.x, o.y - pick.y) > 1.6); m.openings.push(pick);
    yard.forEach(k => reached.add(k));
  }
  for (const T of F.towers) {
    const inner = cellsWhere((u, v) => Math.abs(u - T.cx) < T.R && Math.abs(v - T.cy) < T.R && towerDist(T, u, v) < T.ri);
    if (!inner.length) continue;
    const xs = inner.map(c => c[0]), ys = inner.map(c => c[1]);
    const r = { id: m.rooms.length, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1, shape: 'tower', cells: inner };
    for (const [i, j] of inner) m.room[j * C + i] = r.id;
    m.rooms.push(r);
    // Aukko kokeillaan tornin kehän eri kohtiin, lähimpänä pihan (ovi) tai ulkopuolen (ampuma-aukko) suuntaa.
    // Aukon on oltava kokonaan tornin muurissa: sisäpää lattialla, sivut muuria, ulkopää pihalla/ulkona.
    const toward = Math.atan2(F.cy - T.cy, F.cx - T.cx), dmid = (T.ri + T.R) / 2;
    // Jos pihalle ei mahdu ovea (torni kulmassa ahtaasti), tehdään varaovi ulos (sally port).
    let spare = null;   // huonosti osuva ovi vain, jos mikään suunta ei kelpaa
    for (const [kind, base, test] of [['door', toward, (x, y) => groundAt(x, y) && reached.has(Math.floor(y) * C + Math.floor(x))], ['door', toward, (x, y) => groundAt(x, y) && sdAt(x, y) > 0], ['door', toward, (x, y) => groundAt(x, y)], ['slit', toward + Math.PI, (x, y) => groundAt(x, y) && sdAt(x, y) > 0]]) {
      const hasDoor = m.openings.some(o => o.kind === 'door' && towerDist(T, o.x, o.y) < T.R + 0.1);
      if (kind === 'door' && hasDoor) continue;
      if (kind === 'slit' && !hasDoor && spare) m.openings.push(spare);
      const angs = [];
      for (let k = 0; k < 180; k++) angs.push(base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * TAU / 180);
      search: for (const hw of kind === 'door' ? [0.5, 0.4, 0.32] : [0.14]) for (const a of angs) {
        const px = T.cx + Math.cos(a) * T.R, py = T.cy + Math.sin(a) * T.R, [nx, ny] = towerNormal(T, px, py);
        const rx = px - T.cx, ry = py - T.cy, dot = rx * nx + ry * ny;
        const op = { x: T.cx + rx - nx * dot + nx * dmid, y: T.cy + ry - ny * dot + ny * dmid, nx, ny, hw, hd: T.t / 2 + 0.25, kind };
        const at = (s, t) => m.classify(op.x + nx * s - ny * t, op.y + ny * s + nx * t);
        if (at(-(op.hd + 0.3), 0) !== 1 || !test(op.x + nx * (op.hd + 0.6), op.y + ny * (op.hd + 0.6))) continue;
        if (at(0, hw + 0.15) !== M_MASONRY || at(0, -hw - 0.15) !== M_MASONRY) continue;
        if (at(-(op.hd + 0.3), hw) !== 1 || at(-(op.hd + 0.3), -hw) !== 1) continue;
        // Viisto ovi levennetään, jos muuria riittää (kulku Foundryssa myös vaaka- ja pystysiirroin)
        if (kind === 'door' && Math.abs(nx) > 0.25 && Math.abs(ny) > 0.25) for (const w of [0.78, 0.66]) {
          if (at(0, w + 0.15) === M_MASONRY && at(0, -w - 0.15) === M_MASONRY && at(-(op.hd + 0.3), w) === 1 && at(-(op.hd + 0.3), -w) === 1
            && test(op.x + nx * (op.hd + 0.6) - ny * w * 0.7, op.y + ny * (op.hd + 0.6) + nx * w * 0.7) && test(op.x + nx * (op.hd + 0.6) + ny * w * 0.7, op.y + ny * (op.hd + 0.6) - nx * w * 0.7)) { op.hw = w; break; } }
        if (kind === 'door' && !(laneOpen(op, T.t / 2) && laneClear(m, op))) { spare ??= op; continue; }   // ruutujen väliin osuva vain, jos parempaa ei löydy
        m.openings.push(op); break search;
      }
    }
    const lc = inner.reduce((a, c) => Math.hypot(c[0] + 0.5 - T.cx, c[1] + 0.5 - T.cy) < Math.hypot(a[0] + 0.5 - T.cx, a[1] + 0.5 - T.cy) ? c : a);
    m.labels.push({ x: lc[0] + 0.5, y: lc[1] + 0.5, anchor: lc });
  }

  // Sivurakennukset: 1–3 huonetta, ovi pihalle, ikkunoita, tulisija
  for (const b of buildings) {
    const inner = cellsWhere((u, v) => u >= b.x && u < b.x + b.w && v >= b.y && v < b.y + b.h);
    const L = layoutInterior(m, rng, opt, inner, { cx: b.x + b.w / 2, cy: b.y + b.h / 2, size: 3, layout: 'rooms',
      target: clamp(Math.round(inner.length / rng.rf(12, 18)), 1, 3), floorAt: (u, v) => u > b.x && u < b.x + b.w && v > b.y && v < b.y + b.h });
    // Sivut: [normaali, solut sivulla]
    const sides = [[[0, -1], (k) => [b.x + k, b.y], b.w], [[0, 1], (k) => [b.x + k, b.y + b.h - 1], b.w], [[-1, 0], (k) => [b.x, b.y + k], b.h], [[1, 0], (k) => [b.x + b.w - 1, b.y + k], b.h]];
    const face = ([nx, ny], [i, j]) => [i + 0.5 + nx * (0.5 + BT / 2), j + 0.5 + ny * (0.5 + BT / 2)];
    const outsideOk = ([nx, ny], [x, y]) => groundAt(x + nx * (BT / 2 + 0.6), y + ny * (BT / 2 + 0.6));
    const toKeep = ([nx, ny]) => nx * (K.cx - b.x - b.w / 2) + ny * (K.cy - b.y - b.h / 2);
    const used = new Set();
    const order = sides.slice().sort((a, c) => toKeep(c[0]) - toKeep(a[0]));
    let doorSide = null;
    for (const [n, cellAt, len] of order) {
      const ks = []; for (let k = 1; k < len - 1; k++) ks.push(k);
      for (let i = ks.length - 1; i > 0; i--) { const j = Math.floor(rng.f() * (i + 1)); [ks[i], ks[j]] = [ks[j], ks[i]]; }
      for (const k of ks) {
        const c = cellAt(k), p = face(n, c);
        if (L.doorCell.has(c[1] * C + c[0]) || L.stairCell.has(c[1] * C + c[0]) || !outsideOk(n, p)) continue;
        const op = { x: p[0], y: p[1], nx: n[0], ny: n[1], hw: 0.5, hd: BT / 2 + 0.2, kind: 'door' };
        m.openings.push(op); used.add(c.join()); doorSide = n;
        const tx = p[0] + n[0] * 0.45 + n[1] * 0.75, ty = p[1] + n[1] * 0.45 - n[0] * 0.75;
        m.features.push({ kind: 'torch', x: tx, y: ty }); m.lights.push({ kind: 'torch', x: tx, y: ty });
        break;
      }
      if (doorSide) break;
    }
    let nw = rng.ri(1, 3);
    for (const [n, cellAt, len] of sides) {
      if (nw <= 0) break;
      if (doorSide && n[0] === doorSide[0] && n[1] === doorSide[1] && rng.f() < 0.6) continue;
      const k = rng.ri(1, Math.max(1, len - 2)), c = cellAt(k), p = face(n, c);
      if (used.has(c.join()) || !outsideOk(n, p)) continue;
      m.openings.push({ x: p[0], y: p[1], nx: n[0], ny: n[1], hw: 0.4, hd: BT / 2 + 0.2, kind: 'window' }); used.add(c.join()); nw--;
    }
    addHearth(m, rng, L, (i, j) => {
      for (const [n, cellAt, len] of sides) for (let k = 0; k < len; k++) { const c = cellAt(k); if (c[0] === i && c[1] === j && !used.has(c.join())) return [...face(n, c).map((v, q) => v - n[q] * BT / 2), n[0], n[1]]; }
      return null;
    });
    areaLabels(m, L.rooms, L.stairCell);
  }

  // Portti: kaksiosainen portti (Foundryssa ovi), soihdut molemmin puolin sisä- ja ulkopuolella
  m.openings.push({ x: G.x, y: G.y, nx: G.nx, ny: G.ny, hw: G.hw, hd: F.t / 2 + 0.5, kind: 'gate' });
  for (const side of [-1, 1]) for (const io of [-1, 1]) {
    // Porttikäytävän suulle, porttitornien muurin viereen
    let x, y, ok = false;
    for (const [d, a] of [[F.t / 2 + 0.4, G.hw + 0.4], [F.t / 2 + 0.8, G.hw - 0.3], [F.t / 2 + 1.3, G.hw - 0.3], [F.t / 2 + 2.0, G.hw]]) {
      x = G.x + G.nx * d * io + G.ex * side * a; y = G.y + G.ny * d * io + G.ey * side * a;
      if (groundAt(x, y)) { ok = true; break; }
    }
    if (!ok) continue;
    m.features.push({ kind: 'torch', x, y }); m.lights.push({ kind: 'torch', x, y });
  }
  // Kaivo pihalle
  for (let at = 0; at < 200; at++) {
    const x = rng.rf(2, C - 2), y = rng.rf(2, R - 2);
    if (!inCourt(x, y) || sdAt(x, y) > -2.2 || distPath(x, y) < 2 || towerDist(K, x, y) < K.R + 1.5 || m.classify(x, y) !== M_GROUND ||
      buildings.some(b => x > b.x - 1.6 && x < b.x + b.w + 1.6 && y > b.y - 1.6 && y < b.y + b.h + 1.6)) continue;
    m.features.push({ kind: 'well', x, y }); break;
  }
  for (const o of m.openings) if (o.kind === 'door' || o.kind === 'gate') openPassage(m, o);
  numberLabels(m, [clamp(Math.floor(G.x - G.nx * (F.t / 2 + 1.2)), 0, C - 1), clamp(Math.floor(G.y - G.ny * (F.t / 2 + 1.2)), 0, R - 1)]);
}

// ---------- Kylä ----------
// Mutkittelevat tiet, talot teiden varsilla (1–3 huonetta, ovi tielle päin, ikkunat, tulisija), majatalo,
// aidatut pihat, pellot, puut ja kaivo. Aidat ovat Foundryssa kaiteita (estävät liikkumisen, eivät näkyvyyttä).
function polyDist(pts, x, y) {
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1], ex = bx - ax, ey = by - ay;
    const h = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1), 0, 1);
    const dd = (x - ax - ex * h) ** 2 + (y - ay - ey * h) ** 2; if (dd < d) d = dd;
  }
  return Math.sqrt(d);
}
function smoothLine(pts, n) {
  for (let it = 0; it < n; it++) {
    const Q = [pts[0]];
    for (let i = 0; i + 1 < pts.length; i++) { const [ax, ay] = pts[i], [bx, by] = pts[i + 1]; Q.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]); }
    Q.push(pts.at(-1)); pts = Q;
  }
  return pts;
}
// Mutkitteleva tie pisteestä a pisteeseen b.
function wavyRoad(rng, a, b, wob) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(2, Math.round(len / 7));
  const nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len, pts = [a];
  for (let k = 1; k < n; k++) { const t = k / n, o = rng.rf(-wob, wob) * Math.sin(t * Math.PI); pts.push([a[0] + (b[0] - a[0]) * t + nx * o, a[1] + (b[1] - a[1]) * t + ny * o]); }
  pts.push(b);
  return smoothLine(pts, 3);
}
// Päätie reunasta reunaan, joskus sivutie (T-risteys) tai risteys. Valitaan ehdokas kauimpana portaista.
function villageRoads(C, R, rng, anchors, density) {
  let best = null, bestD = -Infinity;
  for (let at = 0; at < 10; at++) {
    const horiz = C >= R ? rng.f() < 0.8 : rng.f() < 0.2, wob = Math.min(C, R) * 0.09, hw = 1.1;
    const a = horiz ? [-1, rng.rf(0.32, 0.68) * R] : [rng.rf(0.32, 0.68) * C, -1];
    const b = horiz ? [C + 1, rng.rf(0.32, 0.68) * R] : [rng.rf(0.32, 0.68) * C, R + 1];
    const main = wavyRoad(rng, a, b, wob), roads = [{ pts: main, hw }];
    const i0 = Math.floor(main.length * rng.rf(0.35, 0.65)), hub = main[i0];
    const branches = rng.f() < 0.35 + 0.08 * density ? (rng.f() < 0.35 ? [-1, 1] : [rng.f() < 0.5 ? -1 : 1]) : [];
    for (const s of branches) {
      const e = horiz ? [clamp(hub[0] + rng.rf(-0.2, 0.2) * C, 4, C - 4), s < 0 ? -1 : R + 1] : [s < 0 ? -1 : C + 1, clamp(hub[1] + rng.rf(-0.2, 0.2) * R, 4, R - 4)];
      roads.push({ pts: wavyRoad(rng, hub, e, wob * 0.6), hw: hw * 0.85 });
    }
    let d = Infinity;
    for (const s of anchors) for (const r of roads) d = Math.min(d, polyDist(r.pts, s.x + s.w / 2, s.y + s.h / 2) - r.hw - Math.max(s.w, s.h));
    if (d > bestD) { bestD = d; best = { roads, hub }; }
    if (!anchors.length || d > 3) break;
  }
  return best;
}
// Talojen sisätilat, ovi tielle päin, ikkunat ja tulisija (kylä ja satama). b.hall = yksi iso tila (makasiini).
// Talojen asettelu: riveissä katujen suuntaisesti tai sikin sokin (eri kokoisia, osa vinossa)
const HOUSE_PLANS = ['rows', 'messy'];
const messyOf = f => f.housePlan === 'messy' || (f.housePlan === 'random' && makeRng((Math.imul(f.seed ?? 0, 0x9e3779b1) ^ 0x51c1) >>> 0).f() < 0.5);
// Vinon talon koko ruudukossa: w × h = lattia talon omassa suunnassa, a = kulma; palauttaa ympäröivän suorakaiteen koon
function tiltSize(w, h, a) { const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)); return [Math.ceil(w * c + h * s - 0.05), Math.ceil(w * s + h * c - 0.05)]; }
// Täyttää alueen taloilla: ensin eri kokoisia, sitten pieniä väleihin. Vinot talot vievät ruudukosta enemmän tilaa, joten niillä
// on oma osuutensa. place(w, h, kulma) valitsee paikan kaikista sopivista ja palauttaa rakennettujen talojen määrän.
function packHouses(rng, want, share, place) {
  let n = 0, slant = 0;
  for (const small of [false, true]) for (let miss = 0, tiltMiss = 0; n < want && miss < 7;) {
    let w = rng.ri(small ? 3 : 4, small ? 4 : 7), h = rng.ri(3, small ? 4 : 6); if (rng.f() < 0.5) [w, h] = [h, w];
    const a = tiltMiss < 8 && slant < share * (n + 1) ? tiltAngle(rng, 8, 40) : 0, k = place(w, h, a);
    n += k; if (a) k ? slant++ : tiltMiss++; else if (!k) miss++; else miss = Math.max(0, miss - 1);
  }
}
const tiltAngle = (rng, lo, hi) => rng.rf(lo, hi) * Math.PI / 180 * (rng.f() < 0.5 ? -1 : 1);
// Vinon talon reunaruudut, joiden keskipiste on seinässä: ne saavat saman lattian kuin huone
function tiltEdges(m, fill) { const C = m.cols, M = m.orientOf?.m ?? m;
  for (const h of M.houses ?? []) if (h.tilt) { const inside = M.rooms.find(r => r.cells?.length && tiltSd(h.tilt, r.cells[0][0] + 0.5, r.cells[0][1] + 0.5) < 0); if (!inside) continue; const from = inside.cells[0][1] * C + inside.cells[0][0];
    for (let j = h.y - 1; j <= h.y + h.h; j++) for (let i = h.x - 1; i <= h.x + h.w; i++) if (i >= 0 && j >= 0 && i < C && j < M.rows && M.room[j * C + i] !== inside.id && tiltSd(h.tilt, i + 0.5, j + 0.5) < 0.75 && M.room[j * C + i] < 0) fill(j * C + i, from); } }
const tiltLocal = (t, x, y) => { const c = Math.cos(t.a), s = Math.sin(t.a), dx = x - t.cx, dy = y - t.cy; return [dx * c + dy * s, dy * c - dx * s]; };
function tiltSd(t, x, y) { const [u, v] = tiltLocal(t, x, y); return Math.max(Math.abs(u) - t.w / 2, Math.abs(v) - t.h / 2); }
// Vino talo: yksi huone, ovi kohtaan, josta token mahtuu suoraan läpi, ikkunat ja tulisija vinoille seinille
function tiltedInterior(m, rng, opt, b, BT, roadDist) {
  const T = b.tilt, C = m.cols, c = Math.cos(T.a), s = Math.sin(T.a), ground = (x, y) => m.classify(x, y) === M_GROUND;
  const inner = []; for (let j = b.y; j < b.y + b.h; j++) for (let i = b.x; i < b.x + b.w; i++) if (m.grid[j * C + i] === BUILT && tiltSd(T, i + 0.5, j + 0.5) < 0) inner.push([i, j]);
  const L = layoutInterior(m, rng, opt, inner, { cx: T.cx, cy: T.cy, size: 3, layout: 'rooms', target: 1, floorAt: (u, v) => tiltSd(T, u, v) < 0 });
  const sides = [[c, s, T.w, T.h], [-c, -s, T.w, T.h], [-s, c, T.h, T.w], [s, -c, T.h, T.w]].map(([nx, ny, deep, len]) => ({ nx, ny, deep, len, at: (t, d) => [T.cx + nx * (deep / 2 + d) - ny * t, T.cy + ny * (deep / 2 + d) + nx * t] }));
  const openAt = (q, t, hw, kind) => { const [x, y] = q.at(t, BT / 2); return { x, y, nx: q.nx, ny: q.ny, hw, hd: BT / 2 + 0.2, kind }; };
  const away = o => { if (!m.wayOut) return true; for (let d = 0.3; d < 4; d += 0.2) { const x = Math.floor(o.x + o.nx * d), y = Math.floor(o.y + o.ny * d); if (x < b.x || y < b.y || x >= b.x + b.w || y >= b.y + b.h) return !!m.wayOut[y * C + x]; } return false; };
  let reach = [0.6, 1.3];   // tilaa oven edessä; ahtaassa korttelissa riittää ruudun levyinen kuja
  const outside = o => reach.every(d => ground(o.x + o.nx * (BT / 2 + d), o.y + o.ny * (BT / 2 + d))) && away(o);
  const order = sides.slice().sort((p, q) => roadDist(...p.at(0, 1.5)) - roadDist(...q.at(0, 1.5)));
  let door = null, spare = null;
  for (const q of [...order, null, ...order]) {
    if (!q) { if (spare) break; reach = [0.3]; continue; }
    const hw = Math.min(Math.abs(q.nx), Math.abs(q.ny)) >= 0.25 ? 0.7 : 0.55, ts = []; for (let t = -q.len / 2 + hw + 0.3; t <= q.len / 2 - hw - 0.3; t += 0.1) ts.push([t, Math.abs(t) + rng.rf(0, 0.6)]);
    for (const [t] of ts.sort((p, r) => p[1] - r[1])) { const o = openAt(q, t, hw, 'door'); if (!outside(o) || !laneOpen(o, BT / 2)) continue; spare ??= o; if (laneClear(m, o)) { door = o; break; } }
    if (door) break;
  }
  door ??= spare; reach = [0.6, 1.3]; if (door) m.openings.push(door);
  b.door = door && { x: door.x, y: door.y, n: [door.nx, door.ny] };
  const mine = door ? [door] : [];
  for (let at = 0, n = rng.ri(1, 3); at < 14 && n > 0; at++) {
    const q = rng.pick(sides), o = openAt(q, rng.rf(-1, 1) * Math.max(0, q.len / 2 - 0.8), 0.4, 'window');
    if (!outside(o) || mine.some(p => Math.hypot(p.x - o.x, p.y - o.y) < 1.5)) continue;
    m.openings.push(o); mine.push(o); n--;
  }
  if (!b.hall) addHearth(m, rng, L, (i, j) => {
    const [u, v] = tiltLocal(T, i + 0.5, j + 0.5), q = sides.slice().sort((p, r) => near(p) - near(r))[0];
    function near(p) { return p.deep / 2 - ((i + 0.5 - T.cx) * p.nx + (j + 0.5 - T.cy) * p.ny); }
    if (near(q) > 1) return null;
    const t = clamp(-(i + 0.5 - T.cx) * q.ny + (j + 0.5 - T.cy) * q.nx, -q.len / 2 + 0.7, q.len / 2 - 0.7); void u; void v;
    return [...q.at(t, 0), q.nx, q.ny];
  });
  const big = L.rooms.filter(r => !r.corridor).sort((p, q) => q.cells.length - p.cells.length)[0];
  if (big) areaLabels(m, [big], L.stairCell);
}
function houseInteriors(m, rng, opt, houses, BT, roadDist) {
  const C = m.cols, groundAt = (x, y) => m.classify(x, y) === M_GROUND;
  // Talojen sisätilat, ovet, ikkunat ja tulisijat
  for (const b of houses) {
    if (b.tilt) { tiltedInterior(m, rng, opt, b, BT, roadDist); continue; }
    const inner = []; for (let j = b.y; j < b.y + b.h; j++) for (let i = b.x; i < b.x + b.w; i++) if (m.grid[j * C + i] === BUILT) inner.push([i, j]);
    const L = layoutInterior(m, rng, opt, inner, { cx: b.x + b.w / 2, cy: b.y + b.h / 2, size: 3, layout: 'rooms',
      target: b.hall ? 1 : b.inn ? clamp(Math.round(inner.length / 11), 2, 4) : clamp(Math.round(inner.length / rng.rf(9, 15)), 1, 3),
      floorAt: (u, v) => u > b.x && u < b.x + b.w && v > b.y && v < b.y + b.h });
    const sides = [[[0, -1], k => [b.x + k, b.y], b.w], [[0, 1], k => [b.x + k, b.y + b.h - 1], b.w], [[-1, 0], k => [b.x, b.y + k], b.h], [[1, 0], k => [b.x + b.w - 1, b.y + k], b.h]];
    const face = ([nx, ny], [i, j]) => [i + 0.5 + nx * (0.5 + BT / 2), j + 0.5 + ny * (0.5 + BT / 2)];
    let reach = 0.6;   // tilaa oven edessä
    const outsideOk = ([nx, ny], [x, y]) => groundAt(x + nx * (BT / 2 + reach), y + ny * (BT / 2 + reach)) && (!m.wayOut || b.kind === 'keep' || b.kind === 'barracks' || !!m.wayOut[Math.floor(y + ny * 0.5) * C + Math.floor(x + nx * 0.5)]);
    const sideRoad = ([nx, ny]) => roadDist(b.x + b.w / 2 + nx * (Math.abs(nx) * b.w / 2 + 1.5), b.y + b.h / 2 + ny * (Math.abs(ny) * b.h / 2 + 1.5));
    const used = new Set(), order = sides.slice().sort((a, c) => sideRoad(a[0]) - sideRoad(c[0]));
    let door = null;
    // Ahtaassa korttelissa ovi saa aueta myös ruudun levyiselle kujalle
    for (const [n, cellAt, len] of m.messy ? [...order, null, ...order].map(q => q ?? [null]) : order) {
      if (!n) { reach = 0.3; continue; }
      if (b.wheel && n[0] === b.wheel.nx && n[1] === b.wheel.ny) continue;   // myllyn ovi ei puron puolelle
      const ks = []; for (let k = 1; k < len - 1; k++) ks.push(k);
      steadySort(ks, (a, c) => Math.abs(a - (len - 1) / 2) - Math.abs(c - (len - 1) / 2) + rng.rf(-1.5, 1.5));
      for (const k of ks) {
        const c = cellAt(k), p = face(n, c);
        if (L.doorCell.has(c[1] * C + c[0]) || L.stairCell.has(c[1] * C + c[0]) || !outsideOk(n, p)) continue;
        m.openings.push({ x: p[0], y: p[1], nx: n[0], ny: n[1], hw: 0.5, hd: BT / 2 + 0.2, kind: 'door' });
        used.add(c.join()); door = { x: p[0], y: p[1], n }; break;
      }
      if (door) break;
    }
    b.door = door; reach = 0.6;
    if (b.inn && door) for (const s of [-1, 1]) {
      const tx = door.x + door.n[0] * 0.45 - door.n[1] * s * 0.85, ty = door.y + door.n[1] * 0.45 + door.n[0] * s * 0.85;
      m.features.push({ kind: 'lantern', x: tx, y: ty }); m.lights.push({ kind: 'lantern', x: tx, y: ty });
    }
    let nw = b.inn ? rng.ri(3, 5) : rng.ri(1, 3);
    for (let at = 0; at < 12 && nw > 0; at++) {
      const [n, cellAt, len] = rng.pick(sides), k = rng.ri(1, Math.max(1, len - 2)), c = cellAt(k), p = face(n, c);
      if (used.has(c.join()) || L.stairCell.has(c[1] * C + c[0]) || !outsideOk(n, p)) continue;
      if (door && Math.hypot(p[0] - door.x, p[1] - door.y) < 1.5) continue;
      m.openings.push({ x: p[0], y: p[1], nx: n[0], ny: n[1], hw: 0.4, hd: BT / 2 + 0.2, kind: 'window' }); used.add(c.join()); nw--;
    }
    if (!b.hall) addHearth(m, rng, L, (i, j) => {
      for (const [n, cellAt, len] of sides) for (let k = 0; k < len; k++) { const c = cellAt(k); if (c[0] === i && c[1] === j && !used.has(c.join())) return [...face(n, c).map((v, q) => v - n[q] * BT / 2), n[0], n[1]]; }
      return null;
    });
    // Yksi numero taloa kohden (suurimpaan huoneeseen)
    const big = L.rooms.filter(r => !r.corridor).sort((a, c) => c.cells.length - a.cells.length)[0];
    if (big) areaLabels(m, [big], L.stairCell);
  }
}
function genVillage(m, rng, opt) {
  const C = m.cols, R = m.rows, BT = 0.3, anchors = opt.anchors || [];
  const VP = opt.village || villagePlan(C, R, opt.seed, opt.density, opt.tavernShape);
  if (VP.tav && (opt.part === 'upper' || opt.part === 'attic')) return genTavernUpper(m, rng, { ...opt, village: VP });
  if (VP.tav && opt.part === 'cellar') return genTavernCellar(m, rng, { ...opt, village: VP });
  m.outside = 'ground'; m.village = true;
  const vr = makeRng((opt.seed ^ 0x7111a6e) >>> 0);
  // Tiet ja kapakka tulevat kylän pohjasta, jotta kapakan kerrokset osuvat kohdalleen.
  const roads = VP.roads.map(r => ({ pts: r.pts.map(p => p.slice()), hw: r.hw })), hub = VP.hub.slice();
  m.roads = roads;
  const roadDist = (x, y) => { let d = Infinity; for (const r of roads) d = Math.min(d, polyDist(r.pts, x, y) - r.hw); return d; };
  m.roadDist = roadDist;
  // Puro (ja vesimylly): kartan reunasta vastakkaiseen, kapakan ja kylän keskustan ohi; omalla arvallaan.
  const sr = makeRng((opt.seed ^ 0x57ea4) >>> 0), sPick = sr.f(), mPick = sr.f();
  const wantStream = opt.stream === 'stream' || opt.stream === 'mill' || (opt.stream === 'random' && sPick < 0.55);
  const wantMill = opt.stream === 'mill' || (opt.stream === 'random' && mPick < 0.5);
  let stream = null;
  if (wantStream) {
    let best = null;
    for (let at = 0; at < 120; at++) {
      const vert = sr.f() < 0.5, t0 = sr.rf(0.15, 0.85), t1 = clamp(t0 + sr.rf(-0.25, 0.25), 0.1, 0.9);
      const a = vert ? [t0 * C, -1.5] : [-1.5, t0 * R], b = vert ? [t1 * C, R + 1.5] : [C + 1.5, t1 * R];
      const pts = wavyRoad(sr, a, b, 2.2), hw = sr.rf(0.65, 0.95);
      const d = (x, y) => polyDist(pts, x, y) - hw;
      if (d(hub[0], hub[1]) < 3.5) continue;
      if (VP.tav) { const T = VP.tav; let bad = false; for (let k = 0; k <= 20 && !bad; k++) for (const [qx, qy] of [[T.x - 1.5 + (T.w + 3) * k / 20, T.y - 1.5], [T.x - 1.5 + (T.w + 3) * k / 20, T.y + T.h + 1.5], [T.x - 1.5, T.y - 1.5 + (T.h + 3) * k / 20], [T.x + T.w + 1.5, T.y - 1.5 + (T.h + 3) * k / 20]]) if (d(qx, qy) < 0) { bad = true; break; } if (bad || (d(T.x + T.w / 2, T.y + T.h / 2) < 0)) continue; }
      if (anchors.some(s => d(s.x + s.w / 2, s.y + s.h / 2) < Math.max(s.w, s.h) + 2)) continue;
      // Suositaan puroa, joka ylittää tien (silta) mutta ei kulje tien vartta pitkin
      let along = 0; for (let k = 0; k < pts.length - 1; k++) for (let q = 0; q < 4; q++) { const x = pts[k][0] + (pts[k + 1][0] - pts[k][0]) * q / 4, y = pts[k][1] + (pts[k + 1][1] - pts[k][1]) * q / 4; if (roadDist(x, y) < 1.2) along++; }
      const score = Math.abs(along - 3) * (along > 10 ? 3 : 1) + sr.f() * 2;
      if (!best || score < best.score) best = { pts, hw, score };
    }
    if (best) stream = { pts: best.pts, hw: best.hw };
  }
  const streamDist = stream ? (x, y) => polyDist(stream.pts, x, y) - stream.hw : () => Infinity;
  m.stream = stream; m.streamDist = stream ? streamDist : null;
  const houses = [];
  const overlaps = (b, o, gap) => b.x < o.x + o.w + gap && o.x < b.x + b.w + gap && b.y < o.y + o.h + gap && o.y < b.y + b.h + gap;
  const edgePts = (b, pad) => {
    const pts = [], nx = Math.max(2, Math.ceil((b.w + 2 * pad) / 0.8)), ny = Math.max(2, Math.ceil((b.h + 2 * pad) / 0.8));
    for (let k = 0; k <= nx; k++) { const x = b.x - pad + (b.w + 2 * pad) * k / nx; pts.push([x, b.y - pad], [x, b.y + b.h + pad]); }
    for (let k = 0; k <= ny; k++) { const y = b.y - pad + (b.h + 2 * pad) * k / ny; pts.push([b.x - pad, y], [b.x + b.w + pad, y]); }
    return pts;
  };
  const inMap = (b, pad) => b.x - pad >= 1.5 && b.y - pad >= 1.5 && b.x + b.w + pad <= C - 1.5 && b.y + b.h + pad <= R - 1.5;
  const clearOfRoad = (b, pad) => edgePts(b, pad).every(([x, y]) => roadDist(x, y) > 0 && streamDist(x, y) > 0.6) && roadDist(b.x + b.w / 2, b.y + b.h / 2) > 0 && streamDist(b.x + b.w / 2, b.y + b.h / 2) > 0;

  // Kapakka (aina, jos mahtuu) tien varteen keskustan lähelle
  if (VP.tav) houses.push({ ...VP.tav, inn: true, tavern: true });
  // Portaat (muista kerroksista) talon sisään: talo rakennetaan portaiden ympärille (kapakan portaat ovat jo sen sisällä).
  for (const s of anchors) {
    if (VP.tav && inRectC(VP.tav, s.x, s.y)) continue;
    let b = { x: s.x - vr.ri(1, 2), y: s.y - vr.ri(1, 2), anchor: true };
    b.w = Math.max(4, s.x + s.w + vr.ri(1, 2) - b.x); b.h = Math.max(3, s.y + s.h + vr.ri(1, 2) - b.y);
    b.x = clamp(b.x, 2, Math.max(2, C - 2 - b.w)); b.y = clamp(b.y, 2, Math.max(2, R - 2 - b.h));
    if (b.x > s.x) b.x = s.x; if (b.y > s.y) b.y = s.y;
    if (b.x + b.w < s.x + s.w) b.w = s.x + s.w - b.x; if (b.y + b.h < s.y + s.h) b.h = s.y + s.h - b.y;
    const o = houses.find(h => overlaps(b, h, 1.5));
    if (o) { const x1 = Math.max(o.x + o.w, b.x + b.w), y1 = Math.max(o.y + o.h, b.y + b.h); o.x = Math.min(o.x, b.x); o.y = Math.min(o.y, b.y); o.w = x1 - o.x; o.h = y1 - o.y; }
    else houses.push(b);
  }
  // Talo tien varteen: pitkä sivu tien suuntaisesti, ovi tielle päin.
  const lens = roads.map(r => r.pts.length), totLen = lens.reduce((a, b) => a + b, 0);
  const candidate = (W, H) => {
    let x = vr.f() * totLen, ri = 0; while (x >= lens[ri]) x -= lens[ri++];
    const pts = roads[ri].pts, i = clamp(Math.floor(x), 1, pts.length - 2), p = pts[i];
    const tx = pts[i + 1][0] - pts[i - 1][0], ty = pts[i + 1][1] - pts[i - 1][1], tl = Math.hypot(tx, ty) || 1;
    const nx = -ty / tl, ny = tx / tl, side = vr.f() < 0.5 ? -1 : 1;
    const [w, h] = Math.abs(tx) >= Math.abs(ty) ? [W, H] : [H, W];
    const depth = (Math.abs(nx) * w + Math.abs(ny) * h) / 2, set = roads[ri].hw + vr.rf(0.9, 2.2) + depth;
    const cx = p[0] + nx * side * set, cy = p[1] + ny * side * set;
    return { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h, near: Math.hypot(cx - hub[0], cy - hub[1]) };
  };
  const fits = b => inMap(b, 0.8) && !houses.some(o => overlaps(b, o, 2)) && clearOfRoad(b, 0.7) &&
    roadDist(b.x + b.w / 2, b.y + b.h / 2) <= Math.max(b.w, b.h) / 2 + 3.5;
  // Vesimylly puron rantaan: talon kylki puron vieressä, vesiratas purossa seinän vieressä
  if (stream && wantMill) {
    let mill = null;
    for (let at = 0; at < 1500 && !mill; at++) {
      const k = clamp(Math.floor(sr.f() * (stream.pts.length - 1)), 0, stream.pts.length - 2), t = sr.f();
      const p = [stream.pts[k][0] + (stream.pts[k + 1][0] - stream.pts[k][0]) * t, stream.pts[k][1] + (stream.pts[k + 1][1] - stream.pts[k][1]) * t];
      const tx = stream.pts[k + 1][0] - stream.pts[k][0], ty = stream.pts[k + 1][1] - stream.pts[k][1], horiz = Math.abs(tx) >= Math.abs(ty);
      const side = sr.f() < 0.5 ? -1 : 1, W = at < 700 ? sr.ri(6, 7) : 5, H = at < 700 ? sr.ri(5, 6) : 4, w = horiz ? W : H, h = horiz ? H : W;
      // Seinä (puron puolella) ~0,3 ruutua rannasta
      let b;
      if (horiz) { const y = side < 0 ? Math.round(p[1] - stream.hw - 0.6 - h) : Math.round(p[1] + stream.hw + 0.6); b = { x: Math.round(p[0] - w / 2), y, w, h }; }
      else { const x = side < 0 ? Math.round(p[0] - stream.hw - 0.6 - w) : Math.round(p[0] + stream.hw + 0.6); b = { x, y: Math.round(p[1] - h / 2), w, h }; }
      if (!inMap(b, at < 1100 ? 0.8 : 0.2) || houses.some(o => overlaps(b, o, at < 1100 ? 2 : 1.2)) || !edgePts(b, 0.7).every(([x, y]) => roadDist(x, y) > 0) || !edgePts(b, 0.2).every(([x, y]) => streamDist(x, y) > 0)) continue;
      // Seinän keskikohta oltava lähellä puroa (ratas mahtuu veteen)
      const wn = horiz ? [0, side < 0 ? 1 : -1] : [side < 0 ? 1 : -1, 0];
      const wx = b.x + b.w / 2 + wn[0] * (b.w / 2 + 0.15), wy = b.y + b.h / 2 + wn[1] * (b.h / 2 + 0.15);
      const wc = [wx + wn[0] * 0.5, wy + wn[1] * 0.5];
      if (streamDist(wc[0], wc[1]) > -0.15 || streamDist(wx, wy) > 1.1) continue;
      if (roadDist(b.x + b.w / 2, b.y + b.h / 2) > Math.max(b.w, b.h) / 2 + (at < 700 ? 6 : at < 1100 ? 12 : 99)) continue;
      mill = { ...b, mill: true, wheel: { x: wc[0], y: wc[1], nx: wn[0], ny: wn[1] } };
    }
    if (mill) houses.push(mill);
  }
  // Majatalo lähelle risteystä tai kylän keskustaa (jos iso kapakka ei mahtunut)
  let inn = null;
  for (let at = 0; at < (VP.tav ? 0 : 500); at++) {
    const b = candidate(vr.ri(7, 9), vr.ri(5, 6));
    if (fits(b) && (!inn || b.near < inn.near)) inn = b;
  }
  if (inn) { inn.inn = true; houses.push(inn); }
  const nH = opt.density < 1 ? lowMin(4, opt.density) : clamp(Math.round((3 + 2 * opt.density) * clamp(Math.sqrt(C * R / 2240), 0.7, 1.5)), 4, 18);   // tiheys 0: vain kapakka
  // Sikin sokin: eri kokoisia, usein vinoja taloja mihin vain mahtuu, kaukanakin tiestä
  const plots = [], messy = m.messy = messyOf({ housePlan: opt.villageHouses, seed: opt.seed }) && nH > 0;
  if (messy) {
    const mr = makeRng((opt.seed ^ 0x3e55a) >>> 0), clear = new Uint8Array(C * R);
    for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) clear[y * C + x] = roadDist(x + 0.5, y + 0.5) > 0.3 && streamDist(x + 0.5, y + 0.5) > 0.3 ? 1 : 0;
    // Pelloille varataan paikka ennen taloja, ja osa taloista saa väljemmän tontin aidatulle pihalle
    for (let at = 0, want = C * R > 1500 ? mr.ri(1, 2) + (C * R > 3000 ? 1 : 0) : 1; at < 300 && plots.length < want; at++) {
      const w = mr.ri(6, 10), h = mr.ri(4, 7), f = { x: mr.rf(1.5, C - 1.5 - w), y: mr.rf(1.5, R - 1.5 - h), w, h, vert: mr.f() < 0.5 };
      if (Math.hypot(f.x + w / 2 - hub[0], f.y + h / 2 - hub[1]) < 8 || houses.some(o => overlaps(f, o, 2)) || plots.some(o => overlaps(f, o, 1.5)) || anchors.some(s => overlaps(f, s, 3)) || !clearOfRoad(f, 1)) continue;
      plots.push(f);
    }
    packHouses(mr, nH < 4 ? nH : Math.round(nH * 1.15), 0.65, (w, h, a) => {
      const spots = [], [bw, bh] = a ? tiltSize(w, h, a) : [w, h], yard = mr.f() < 0.4, gap = o => Math.max(yard || o.yard ? 4 : 2, 2);
      for (let y = 2; y + bh < R - 1; y++) for (let x = 2; x + bw < C - 1; x++) {
        if (!clear[y * C + x] || !clear[y * C + x + bw - 1] || !clear[(y + bh - 1) * C + x] || !clear[(y + bh - 1) * C + x + bw - 1]) continue;
        const b = { x, y, w: bw, h: bh }; if (inMap(b, 0.8) && !houses.some(o => overlaps(b, o, gap(o))) && !plots.some(f => overlaps(b, f, yard ? 3 : 1.6)) && clearOfRoad(b, yard ? 2 : 0.7)) spots.push(b);
      }
      if (!spots.length) return 0;
      const b = mr.pick(spots); b.yard = yard; if (a) b.tilt = { cx: b.x + bw / 2, cy: b.y + bh / 2, w, h, a }; houses.push(b); return 1;
    });
  } else for (let n = 0; n < nH; n++) for (let at = 0; at < 150; at++) {
    const b = candidate(vr.ri(4, 7), vr.ri(3, 5));
    if (b.w < b.h + 1 && b.h < b.w + 1 && vr.f() < 0.5) continue;
    if (fits(b)) { houses.push(b); break; }
  }

  // Ruudukko: kunkin talon (seinineen) ruutuihin talon indeksi → luokittelu on nopea.
  const cellH = new Int16Array(C * R).fill(-1);
  houses.forEach((b, hi) => { for (let j = Math.floor(b.y - 1); j <= b.y + b.h; j++) for (let i = Math.floor(b.x - 1); i <= b.x + b.w; i++) if (inb(m, i, j)) cellH[j * C + i] = hi; });
  m.classify = (u, v) => {
    const i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i >= C || j >= R) return M_GROUND;
    const hi = cellH[j * C + i]; if (hi < 0) return M_GROUND;
    const b = houses[hi];
    if (b.tilt) { const d = tiltSd(b.tilt, u, v); return d < 0 ? 1 : d < BT ? M_MASONRY : M_GROUND; }
    if (u >= b.x && u < b.x + b.w && v >= b.y && v < b.y + b.h) return 1;
    if (u > b.x - BT && u < b.x + b.w + BT && v > b.y - BT && v < b.y + b.h + BT) return M_MASONRY;
    return M_GROUND;
  };
  fillGrid(m);
  placeAnchors(m, anchors);
  const groundAt = (x, y) => m.classify(x, y) === M_GROUND;
  const nearHouse = (x, y, pad) => houses.some(b => x > b.x - pad && x < b.x + b.w + pad && y > b.y - pad && y < b.y + b.h + pad);

  if (VP.tav) tavernGround(m, rng, opt, VP, BT);
  houseInteriors(m, rng, opt, houses.filter(b => !b.tavern), BT, roadDist);

  // Sikin sokin: ovien ja porttien edusta jää vapaaksi puista ja naapurien aidoista
  const laneOf = h => h.door ? [1, 2, 3, 4].map(d => [h.door.x + h.door.n[0] * d, h.door.y + h.door.n[1] * d]) : [], lanes = messy ? houses.flatMap(laneOf) : [];
  const inBox = (q, r) => q[0] > r.x - 0.5 && q[0] < r.x + r.w + 0.5 && q[1] > r.y - 0.5 && q[1] < r.y + r.h + 0.5;
  // Aidatut pihat: aita talon ympärillä, portti oven kohdalla. Jos tie on lähellä, piha on auki tielle päin.
  const fences = [], fenceRects = [];
  m.fences = fences;
  for (const b of houses) {
    if (b.inn || b.anchor || b.mill || !b.door || rng.f() > (b.yard ? 1 : 0.5)) continue;
    const pad = b.yard ? 1.5 : rng.ri(3, 5) / 2, T = b.tilt, wn = b.door.n;
    // Vinon talon piha lasketaan talon omassa suunnassa ja käännetään lopuksi
    const to = T ? (x, y) => [T.cx + x * Math.cos(T.a) - y * Math.sin(T.a), T.cy + x * Math.sin(T.a) + y * Math.cos(T.a)] : (x, y) => [x, y];
    const B = T ? { x: -T.w / 2, y: -T.h / 2, w: T.w, h: T.h } : b, dl = T ? tiltLocal(T, b.door.x, b.door.y) : [b.door.x, b.door.y];
    const n = T ? tiltLocal({ cx: 0, cy: 0, a: T.a }, wn[0], wn[1]).map(Math.round) : wn, put = ([ax, ay, bx, by]) => fences.push([...to(ax, ay), ...to(bx, by)]);
    const F = { x: B.x - pad, y: B.y - pad, w: B.w + 2 * pad, h: B.h + 2 * pad };
    // Etupuoli: kuinka paljon tilaa ovelta tielle
    let front = 0; while (front < pad && roadDist(b.door.x + wn[0] * (front + 0.5), b.door.y + wn[1] * (front + 0.5)) > 0.8) front += 0.25;
    const open = front < 1.2;
    if (n[0] < 0) { F.x = B.x - (open ? 0 : front); F.w = B.x + B.w + pad - F.x; } else if (n[0] > 0) F.w = B.w + pad + (open ? 0 : front);
    if (n[1] < 0) { F.y = B.y - (open ? 0 : front); F.h = B.y + B.h + pad - F.y; } else if (n[1] > 0) F.h = B.h + pad + (open ? 0 : front);
    const pts = T ? edgePts(F, 0).map(q => to(...q)) : edgePts(F, 0), xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
    const box = T ? { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } : F;
    if (!inMap(box, 0.3)) continue;
    if (pts.some(([x, y]) => roadDist(x, y) < 0.5 || streamDist(x, y) < 0.5 || houses.some(o => o !== b && x > o.x - 1 && x < o.x + o.w + 1 && y > o.y - 1 && y < o.y + o.h + 1) ||
      fenceRects.some(r => x > r.x - 1 && x < r.x + r.w + 1 && y > r.y - 1 && y < r.y + r.h + 1))) continue;
    if ((!T && houses.some(o => o !== b && overlaps(box, o, 1))) || plots.some(f => overlaps(box, f, 0.9)) || anchors.some(s => overlaps(box, s, 0.5) && !overlaps(b, s, 0))) continue;
    if (messy && (laneOf(b).some(q => fenceRects.some(r => inBox(q, r))) || houses.some(o => o !== b && laneOf(o).some(q => inBox(q, box))))) continue;
    fenceRects.push(box);
    const x0 = F.x, y0 = F.y, x1 = F.x + F.w, y1 = F.y + F.h;
    const seg = [[x0, y0, x1, y0, [0, -1]], [x0, y1, x1, y1, [0, 1]], [x0, y0, x0, y1, [-1, 0]], [x1, y0, x1, y1, [1, 0]]];
    for (const [ax, ay, bx, by, sn] of seg) {
      if (sn[0] === n[0] && sn[1] === n[1]) {
        if (open) continue;
        // Portti oven kohdalle (1,6 ruudun aukko)
        const g = n[0] ? dl[1] : dl[0], lo = n[0] ? ay : ax, hi = n[0] ? by : bx;
        if (g - 0.8 > lo + 0.2) put(n[0] ? [ax, ay, bx, g - 0.8] : [ax, ay, g - 0.8, by]);
        if (g + 0.8 < hi - 0.2) put(n[0] ? [ax, g + 0.8, bx, by] : [g + 0.8, ay, bx, by]);
      } else if (open && (sn[0] === -n[0] && sn[1] === -n[1])) put([ax, ay, bx, by]);
      else if (open) {
        // Sivuaidat alkavat talon etuseinän linjasta
        const cut = n[0] < 0 ? B.x : n[0] > 0 ? B.x + B.w : n[1] < 0 ? B.y : B.y + B.h;
        if (n[0]) put(n[0] < 0 ? [cut, ay, bx, by] : [ax, ay, cut, by]);
        else put(n[1] < 0 ? [ax, cut, bx, by] : [ax, ay, bx, cut]);
      } else put([ax, ay, bx, by]);
    }
  }
  m.fenceRects = fenceRects;
  const inFence = (x, y, pad) => fenceRects.some(r => x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad);

  // Kaivo ja lyhtypylväs kylän keskelle (risteykseen)
  for (let at = 0; at < 300; at++) {
    const a = rng.f() * TAU, d = rng.rf(1.5, 4.5), x = hub[0] + Math.cos(a) * d, y = hub[1] + Math.sin(a) * d, rd = roadDist(x, y);
    if (rd < 0.8 || rd > 2.6 || x < 2 || y < 2 || x > C - 2 || y > R - 2 || nearHouse(x, y, 1.6) || inFence(x, y, 1) || streamDist(x, y) < 1.2) continue;
    m.features.push({ kind: 'well', x, y }); m.well = [x, y];
    const lx = x + (x > hub[0] ? -0.95 : 0.95), ly = y;
    m.features.push({ kind: 'lantern', x: lx, y: ly }); m.lights.push({ kind: 'lantern', x: lx, y: ly });
    break;
  }
  // Pellot: viljelysarat kylän laidoilla
  const fields = plots;
  const nF = rng.ri(1, 3) + (C * R > 3000 ? 1 : 0);
  for (let at = 0; at < 400 && fields.length < nF; at++) {
    const w = rng.ri(6, 12), h = rng.ri(4, 8), x = rng.rf(1.5, C - 1.5 - w), y = rng.rf(1.5, R - 1.5 - h);
    let ok = x > 0 && y > 0;
    for (let yy = y; yy <= y + h + 0.01 && ok; yy += Math.min(1, h)) for (let xx = x; xx <= x + w + 0.01 && ok; xx += 1) {
      if (roadDist(xx, yy) < 0.9 || streamDist(xx, yy) < 1 || nearHouse(xx, yy, 1.5) || inFence(xx, yy, 0.9) || fields.some(f => xx > f.x - 1.2 && xx < f.x + f.w + 1.2 && yy > f.y - 1.2 && yy < f.y + f.h + 1.2) ||
        (m.well && Math.hypot(xx - m.well[0], yy - m.well[1]) < 2)) ok = false;
    }
    if (ok) fields.push({ x, y, w, h, vert: rng.f() < 0.5 });
  }
  m.fields = fields;
  // Puut: ryppäitä kylän laidoilla, yksittäisiä pihoilla
  const trees = [], nT = Math.round(C * R / 38 * rng.rf(0.7, 1.3));
  const groves = Array.from({ length: rng.ri(2, 4) }, () => { const e = rng.ri(0, 3); return e === 0 ? [rng.rf(0, C), rng.rf(0, 4)] : e === 1 ? [rng.rf(0, C), R - rng.rf(0, 4)] : e === 2 ? [rng.rf(0, 4), rng.rf(0, R)] : [C - rng.rf(0, 4), rng.rf(0, R)]; });
  for (let at = 0; at < nT * 8 && trees.length < nT; at++) {
    const r = rng.rf(0.6, 1.25);
    let x, y;
    if (rng.f() < 0.65) { const g = rng.pick(groves), a = rng.f() * TAU, d = Math.sqrt(rng.f()) * rng.rf(3, 8); x = g[0] + Math.cos(a) * d; y = g[1] + Math.sin(a) * d; }
    else { x = rng.rf(1, C - 1); y = rng.rf(1, R - 1); }
    if (x < r * 0.5 || y < r * 0.5 || x > C - r * 0.5 || y > R - r * 0.5) continue;
    if (messy && lanes.some(q => Math.hypot(q[0] - x, q[1] - y) < 1.2)) continue;
    if (roadDist(x, y) < r + 0.3 || streamDist(x, y) < r * 0.6 || nearHouse(x, y, r + 0.7) || inFence(x, y, r + 0.3) || fields.some(f => x > f.x - r && x < f.x + f.w + r && y > f.y - r && y < f.y + f.h + r) ||
      (m.well && Math.hypot(x - m.well[0], y - m.well[1]) < r + 1.8) || trees.some(t => Math.hypot(t.x - x, t.y - y) < (t.r + r) * 0.8)) continue;
    trees.push({ x, y, r, s: rng.ri(1, 1e6) });
  }
  // Hedelmätarha (oma arpa): noin joka toisessa kylässä yksi pelloista on puurivejä
  { const orr = makeRng((opt.seed ^ 0x0c4a2) >>> 0);
    if (fields.length && orr.f() < 0.5) {
      const f = fields[orr.ri(0, fields.length - 1)]; f.orchard = true;
      const sp = orr.pick([1.8, 2, 2.2]), nx = Math.max(1, Math.floor((f.w - 0.6) / sp)), ny = Math.max(1, Math.floor((f.h - 0.6) / sp));
      const ox = f.x + (f.w - (nx - 1) * sp) / 2, oy = f.y + (f.h - (ny - 1) * sp) / 2;
      for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) trees.push({ x: ox + a * sp + orr.rf(-0.08, 0.08), y: oy + b * sp + orr.rf(-0.08, 0.08), r: orr.rf(0.62, 0.78), s: orr.ri(1, 1e6), fruit: true });
    } }
  m.trees = trees;

  m.houses = houses.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h, inn: !!b.inn, tavern: !!b.tavern, mill: !!b.mill, ...(b.tilt ? { tilt: b.tilt } : {}) }));
  for (const b of houses) if (b.wheel) m.features.push({ kind: 'waterwheel', ...b.wheel });
  for (const o of m.openings) if (o.kind === 'door') openPassage(m, o);
  const e = roads[0].pts[0];
  m.entrance = [clamp(Math.floor(e[0]), 0, C - 1), clamp(Math.floor(e[1]), 0, R - 1)];
  numberLabels(m, m.entrance);
}

// ---------- Kaupunki ----------
// Muuri torneineen yhdellä reunalla, portti pääkadulle; suorat kadut, rivitalotontit kiinni toisissaan (väliseinät),
// tori kojuineen ja kaivoineen, kauppahuone torin laidalla, puoteja, iso kapakka kerroksineen (kuten kylässä).
// ---------- Joen elämä: laiturit, veneet ja saari (kaupungin joki) ----------
const RIVER_LIFE = ['none', 'piers', 'island', 'both'];
// Etäisyys saaren rantaan (negatiivinen = saarella); saari on pyöreäpäinen ja joen suuntainen
const isleDist = (I, a, b) => Math.hypot(a - clamp(a, I.a0 + I.h, I.a1 - I.h), b - I.b) - I.h;
// Laiturit: kaksi ruutua leveitä, kummaltakin rantakadulta jokeen; eivät sillan eikä saaren kohdalle
function riverJetties(r, A, RV, bridges, I) {
  const out = [], rw = RV.b1 - RV.b0, want = Math.max(2, Math.round(A / 13));
  for (let t = 0; t < 300 && out.length < want; t++) {
    const a0 = r.ri(2, A - 4), near = r.f() < 0.5, len = rw >= 6 ? r.ri(2, 3) : 2;
    if (bridges.some(g => a0 + 2 > g.a0 - 3 && a0 < g.a1 + 3) || (I && a0 + 2 > I.a0 - 1 && a0 < I.a1 + 1) || out.some(j => Math.abs(j.a0 - a0) < (j.near === near ? 7 : 4))) continue;
    out.push({ a0, a1: a0 + 2, b0: near ? RV.b0 : RV.b1 - len, b1: near ? RV.b0 + len : RV.b1, near });
  }
  return out;
}
// Veneen runko maailman koordinaatteina: keula teräväksi (proomulla tylpemmäksi), perä kapeammaksi
function boatHull(q, k = 1) {
  const L = q.l / 2 * k, w = q.w / 2 * k, c = Math.cos(q.an), s = Math.sin(q.an), n = q.barge ? 0.62 : 0.4;
  return [[L, 0], [L * (q.barge ? 0.93 : 0.78), w * (q.barge ? 0.6 : 0.5)], [L * n, w * 0.95], [0, w], [-L * 0.6, w * 0.92], [-L, w * 0.62], [-L, -w * 0.62], [-L * 0.6, -w * 0.92], [0, -w], [L * n, -w * 0.95], [L * (q.barge ? 0.93 : 0.78), -w * (q.barge ? 0.6 : 0.5)]].map(([x, y]) => [q.x + x * c - y * s, q.y + x * s + y * c]);
}
function riverBoats(m, r, CP) {
  const { A, toG, river: RV, isle: I, jetties } = CP, out = [], [ox, oy] = toG(0, 0), ang = (da, db) => { const [x, y] = toG(da, db); return Math.atan2(y - oy, x - ox); };
  const put = (a, b, along, size) => {
    const [x, y] = toG(a, b), flip = r.f() < 0.5 ? 1 : -1, q = { x, y, an: (along === 'a' ? ang(flip, 0) : ang(0, flip)) + r.rf(-0.07, 0.07), s: r.ri(1, 1e6), ...size };
    const ring = [...boatHull(q, 1.1), ...boatHull(q, 0.6), [x, y]];
    if (!ring.every(([u, v]) => u > 0.1 && v > 0.1 && u < m.cols - 0.1 && v < m.rows - 0.1 && m.isWater(u, v))) return false;
    if (out.some(o => boatHull(o, 1.12).some(([u, v]) => inHull(q, u, v)) || boatHull(q, 1.12).some(([u, v]) => inHull(o, u, v)))) return false;
    out.push(q); return true;
  };
  const row = () => ({ l: r.rf(1.75, 2.15), w: r.rf(0.72, 0.85) }), barge = () => ({ l: r.rf(3.6, 4.6), w: r.rf(1.25, 1.5), barge: true });
  // Laiturien kyljissä, rantamuurien ja saaren vieressä, leveässä joessa yksi matkalla virran keskellä
  for (const j of jetties) for (const side of [-1, 1]) if (r.f() < 0.75) { const k = row(); put(side < 0 ? j.a0 - k.w / 2 - 0.22 : j.a1 + k.w / 2 + 0.22, j.near ? RV.b0 + 0.25 + k.l / 2 : RV.b1 - 0.25 - k.l / 2, 'b', k); }
  const want = out.length + Math.max(2, Math.round(A / 15));
  for (let t = 0; t < 120 && out.length < want; t++) {
    const k = r.f() < 0.4 ? barge() : row(), gap = k.w / 2 + r.rf(0.25, 0.4), a = r.rf(2, A - 2), spots = [RV.b0 + gap, RV.b1 - gap];
    if (I) spots.push(I.b - I.h - gap - 0.1, I.b + I.h + gap + 0.1); else if (t < 12) spots.push((RV.b0 + RV.b1) / 2);
    put(a, r.pick(spots), 'a', k);
  }
  return out;
}
function inHull(q, x, y) { const c = Math.cos(q.an), s = Math.sin(q.an), u = (x - q.x) * c + (y - q.y) * s, v = -(x - q.x) * s + (y - q.y) * c; return Math.abs(u) < q.l / 2 && Math.abs(v) < q.w / 2; }
function drawRiverLife(ctx, m, P) {
  ctx.save(); ctx.lineJoin = ctx.lineCap = 'round'; const thin = Math.max(0.6, P * 0.025), bold = Math.max(1.1, P * 0.055);
  for (const r of m.jetties ?? []) {
    const x = r.x * P, y = r.y * P, w = r.w * P, h = r.h * P, across = r.n[0] !== 0; ctx.fillStyle = '#fff'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(26,24,22,0.5)'; ctx.lineWidth = thin; ctx.beginPath(); for (let t = P / 3; t < (across ? w : h) - 1; t += P / 3) if (across) { ctx.moveTo(x + t, y); ctx.lineTo(x + t, y + h); } else { ctx.moveTo(x, y + t); ctx.lineTo(x + w, y + t); } ctx.stroke();
    ctx.strokeStyle = INK; ctx.lineWidth = bold; ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = INK; for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { ctx.beginPath(); ctx.arc(x + a * w, y + b * h, Math.max(1.6, P * 0.1), 0, TAU); ctx.fill(); }
  }
  for (const q of m.boats ?? []) {
    ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; polyPath(ctx, boatHull(q), P); ctx.fill(); ctx.lineWidth = bold; ctx.stroke();
    ctx.lineWidth = thin; polyPath(ctx, boatHull(q, q.barge ? 0.86 : 0.78), P); ctx.stroke();
    ctx.save(); ctx.translate(q.x * P, q.y * P); ctx.rotate(q.an); ctx.scale(P, P); ctx.lineWidth = thin / P; const r = makeRng(q.s), L = q.l / 2, w = q.w / 2;
    if (q.barge) { for (let k = 0; k < 4; k++) { if (r.f() < 0.25) continue; const x = -L * 0.66 + k * L * 0.36, s = w * r.rf(0.42, 0.6), y = r.rf(-0.2, 0.2) * w; ctx.beginPath(); if (r.f() < 0.5) { ctx.rect(x - s / 2, y - s / 2, s, s); ctx.moveTo(x - s / 2, y - s / 2); ctx.lineTo(x + s / 2, y + s / 2); } else { ctx.arc(x, y, s / 2, 0, TAU); ctx.moveTo(x + s / 4, y); ctx.arc(x, y, s / 4, 0, TAU); } ctx.fill(); ctx.stroke(); } }
    else { ctx.beginPath(); for (const x of [-L * 0.45, L * 0.05, L * 0.45]) ctx.rect(x - 0.07, -w * 0.76, 0.14, w * 1.52); ctx.fill(); ctx.stroke(); ctx.lineWidth = bold * 0.8 / P; ctx.beginPath(); for (const s of [-1, 1]) { ctx.moveTo(-L * 0.55, s * w * 0.3); ctx.lineTo(L * 0.5, s * w * 0.42); } ctx.stroke(); }
    ctx.restore();
  }
  ctx.restore();
}
// ---------- Kaupungin temppeli ja linna ----------
const CITY_MARKS = ['none', 'temple', 'castle', 'both'];
// Paikka suorakaiteelle poikkikadun varrelta (kanoninen). Temppelin ympärillä on ruudun piha (oven edessä kaksi), linnan edessä ja sivuilla ruutu.
// Ensin yritetään isolla koolla; kujat väistyvät tarvittaessa tontin tieltä.
function placeMark(kind, r, A, B, b0, streets, square, river, taken) {
  const solid = streets.filter(s => !s.alley), block = [...solid, square, ...(river ? [river] : []), ...taken], along = solid.filter(s => s.cross || s.lane), sc = [(square.a0 + square.a1) / 2, (square.b0 + square.b1) / 2];
  const hits = (q, s) => q.a0 < s.a1 && q.a1 > s.a0 && q.b0 < s.b1 && q.b1 > s.b0;
  for (const [W, H] of kind === 'temple' ? [[19, 11], [17, 9], [15, 9], [14, 7], [12, 7], [11, 7]] : [[22, 14], [20, 13], [18, 12], [16, 12], [16, 11], [14, 11], [14, 10], [13, 10]]) {
    if (W > A * 0.42) continue; let best = null;
    for (const s of along) for (const f of [-1, 1]) for (let a = 1; a + W + 2 < A; a++) {
      if (s.lane && f < 0) continue;
      const door = kind === 'temple' ? (a + W / 2 < (square.a0 + square.a1) / 2 ? 1 : -1) : 0, back = kind === 'temple' ? 1 : 0;
      const q = { a0: a + (door < 0 ? 2 : 1), b0: f > 0 ? s.b1 + 1 : s.b0 - 1 - H }; q.a1 = q.a0 + W; q.b1 = q.b0 + H;
      const pad = { a0: q.a0 - (door < 0 ? 2 : 1), a1: q.a1 + (door > 0 ? 2 : 1), b0: q.b0 - (f > 0 ? 1 : back), b1: q.b1 + (f > 0 ? back : 1) };
      if (pad.a0 < 1 || pad.a1 > A - 1 || pad.b0 < b0 || pad.b1 > B - 1 || block.some(t => hits(pad, t))) continue;
      const cut = streets.filter(t => t.alley && hits(pad, t)).length, d = Math.hypot((q.a0 + q.a1) / 2 - sc[0], (q.b0 + q.b1) / 2 - sc[1]), score = (kind === 'temple' ? d : -d * 0.6) + cut * 7 + r.f() * 7;
      if (!best || score < best.score) best = { ...q, kind, pad, f, door, score };
    }
    if (best) return best;
  }
  return null;
}
// Linnan osat: kehämuuri (ruudun paksuinen), kulmatornit, portti kadulle, päärakennus ja kasarmi takamuuria vasten, piha edessä
function citadel(q, r) {
  const W = q.a1 - q.a0, H = q.b1 - q.b0, kd = clamp(H - 5, 4, 8), kw = Math.max(6, Math.round((W - 2) * r.rf(0.56, 0.66))), bw = W - 2 - kw, left = r.f() < 0.5, back = q.f > 0 ? q.b1 - 1 : q.b0 + 1;
  const box = (a, w, d) => ({ a0: a, a1: a + w, b0: q.f > 0 ? back - d : back, b1: q.f > 0 ? back : back + d }), bd = Math.max(3, kd - r.ri(1, 2));
  q.keep = box(left ? q.a0 + 1 : q.a1 - 1 - kw, kw, kd); q.hall = box(left ? q.a0 + 1 + kw : q.a0 + 1, bw, bd);
  q.gate = { a: q.a0 + Math.round(W / 2), b: q.f > 0 ? q.b0 + 0.5 : q.b1 - 0.5 };
  q.towers = [[q.a0, q.b0], [q.a1, q.b0], [q.a0, q.b1], [q.a1, q.b1]].map(([a, b]) => ({ a: a + (a === q.a0 ? 0.55 : -0.55), b: b + (b === q.b0 ? 0.55 : -0.55), r: 1.35 })).concat([-1, 1].map(s => ({ a: q.gate.a + s * 1.75, b: q.gate.b, r: 0.95 })));
  q.well = [(left ? q.hall.a0 + q.hall.a1 : q.hall.a0 + q.hall.a1) / 2, q.f > 0 ? q.b0 + 2.6 : q.b1 - 2.6];
  return q;
}
// Temppelin sisätilat: eteinen, laiva, kuori alttareineen ja sakaristot kuorin sivuilla; ovi lyhyellä sivulla
function cityTemple(m, rng, opt, CP, q, BT) {
  const C = m.cols, W = q.a1 - q.a0, H = q.b1 - q.b0, t = CP.rectG(q.a0, q.b0, q.a1, q.b1), sw = W >= 15 ? 5 : 4, vb = H >= 11 ? 3 : H >= 9 ? 2 : 0, nw = W >= 14 ? 3 : 2;
  const cellAt = (p, b) => { const [x, y] = CP.toG((q.door > 0 ? q.a1 - 1 - p : q.a0 + p) + 0.5, q.b0 + b + 0.5); return [Math.floor(x), Math.floor(y)]; };
  const gr = { narthex: [], nave: [], sanctum: [], v0: [], v1: [] }, inner = [];
  for (let p = 0; p < W; p++) for (let b = 0; b < H; b++) { const c = cellAt(p, b); inner.push(c); gr[p < nw ? 'narthex' : p < W - sw ? 'nave' : vb && b < vb ? 'v0' : vb && b >= H - vb ? 'v1' : 'sanctum'].push(c); }
  const floorAt = (u, v) => u > t.x && u < t.x + t.w && v > t.y && v < t.y + t.h;
  const L = layoutInterior(m, rng, { ...opt, loops: 0 }, inner, { cx: t.x + t.w / 2, cy: t.y + t.h / 2, size: 3, layout: 'hall', floorAt, parts: [{ cells: gr.nave.concat(gr.sanctum), core: true, kind: 'nave' }, { cells: gr.narthex, kind: 'narthex' }, ...[gr.v0, gr.v1].filter(c => c.length).map(cells => ({ cells, kind: 'vestry' }))], doorType: () => 'door' });
  const nave = L.rooms.find(r => r.tkind === 'nave'), sk = new Set(gr.sanctum.map(([i, j]) => j * C + i));
  if (nave) { const xs = gr.sanctum.map(c => c[0]), ys = gr.sanctum.map(c => c[1]), sr = { id: m.rooms.length, shape: 'tower', cells: gr.sanctum, tkind: 'sanctum', x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1 };
    m.rooms.push(sr); L.rooms.push(sr); nave.cells = nave.cells.filter(([i, j]) => !sk.has(j * C + i)); for (const k of sk) m.room[k] = sr.id; }
  const fn = CP.dirG(q.door, 0), sides = tavernSides(t, BT), open = (s, c, kind) => { const p = s.face(c); m.openings.push({ x: p[0], y: p[1], nx: s.n[0], ny: s.n[1], hw: kind === 'door' ? 0.5 : 0.4, hd: BT / 2 + 0.2, kind }); return p; };
  const side = n => sides.find(s => s.n[0] === n[0] && s.n[1] === n[1]), ground = (s, c) => { const p = s.face(c); return m.classify(p[0] + s.n[0] * 0.8, p[1] + s.n[1] * 0.8) === M_GROUND; };
  const front = side(fn), p0 = open(front, cellAt(0, (H - 1) / 2), 'door'); m.cityTemple = { back: [0, 1, 2, 3].find(d => DX4[d] === -fn[0] && DY4[d] === -fn[1]), vert: fn[0] === 0 };
  for (const s of [-1, 1]) { const x = p0[0] + fn[0] * 0.5 + fn[1] * s * 1.1, y = p0[1] + fn[1] * 0.5 + fn[0] * s * 1.1; m.features.push({ kind: 'lantern', x, y }); m.lights.push({ kind: 'lantern', x, y }); }
  for (const s of [-1, 1]) { const sd = side(CP.dirG(0, s)), b = s < 0 ? 0 : H - 1; for (let p = nw + 1; p < W - sw - 1; p += 3) { const c = cellAt(p, b); if (ground(sd, c)) open(sd, c, 'window'); } const c = cellAt(W - Math.ceil(sw / 2), b); if (ground(sd, c)) open(sd, c, 'window'); }
  const bs = side([-fn[0], -fn[1]]); for (const o of [-1, 1]) { const c = cellAt(W - 1, (H - 1) / 2 + o); if (ground(bs, c)) open(bs, c, 'window'); }
  areaLabels(m, L.rooms.filter(r => !['nave', 'sanctum'].includes(r.tkind)), L.stairCell);
  // Laivan ja kuorin numerot keskikäytävälle, pois penkeistä ja alttarilta
  for (const p of nave ? [nw, W - sw] : []) { const [i, j] = cellAt(p, (H - 1) / 2); m.labels.push({ x: i + 0.5, y: j + 0.5, anchor: [i, j] }); }
}
const cityCache = new Map();
// Mutkittelevat kadut. Kadun keskiviivan poikkeama off(t) on nolla torin, kapakan, temppelin, linnan, portin ja siltojen kohdalla.
const CITY_STREETS = ['straight', 'winding'];
function bendStreets(seed, { A, B, b0, streets, river, fixed }) {
  const q = makeRng((seed ^ 0x3d7b1) >>> 0), wave = () => { const k1 = TAU / q.rf(22, 30), k2 = TAU / q.rf(12, 16), p1 = q.f() * TAU, p2 = q.f() * TAU; return (t, lag) => 0.8 * Math.sin(t * k1 + p1 + lag) + 0.2 * Math.sin(t * k2 + p2 + lag); }, along = wave(), down = wave();
  for (const s of streets) {
    if (s.lane || s.quay) continue;
    const up = s.main || s.alley, [p0, p1, c0, c1] = up ? [s.b0, s.b1, s.a0, s.a1] : [s.a0, s.a1, s.b0, s.b1];
    const near = streets.filter(o => o !== s && !!(o.main || o.alley) === !!up).map(o => up ? Math.max(o.a0 - c1, c0 - o.a1) : Math.max(o.b0 - c1, c0 - o.b1));
    const amp = Math.min(3.2, 0.3 * Math.min(12, ...near), c0 - (up ? 2 : b0 + 1), (up ? A : B) - 2 - c1); if (amp < 0.8) continue;
    const pins = fixed.filter(r => up ? r.a1 > c0 - amp - 1 && r.a0 < c1 + amp + 1 : r.b1 > c0 - amp - 1 && r.b0 < c1 + amp + 1).map(r => up ? [r.b0 - 1, r.b1 + 1] : [r.a0 - 1, r.a1 + 1]);
    if (up) pins.push([-9, b0 + 1]); if (up && river) pins.push([river.b0 - 3, river.b1 + 3]);
    const f = up ? down : along, lag = c0 * 0.03, ease = t => { let d = 8; for (const [x, y] of pins) d = Math.min(d, Math.max(x - t, t - y, 0)); d /= 8; return d * d * (3 - 2 * d); };
    s.off = t => amp * f(t, lag) * ease(t);
    // Kadun vaatimat ruudut kohdassa t..t+1
    const mid = (c0 + c1) / 2, hw = (c1 - c0) / 2; s.cells = [];
    for (let t = Math.max(0, p0); t < p1; t++) { let lo = 1e9, hi = -1e9; for (let k = 0; k <= 4; k++) { const u = t + k / 4, o = s.off(u), w = hw * Math.hypot(1, (s.off(u + 0.1) - s.off(u - 0.1)) / 0.2); lo = Math.min(lo, mid + o - w); hi = Math.max(hi, mid + o + w); } s.cells[t] = [Math.floor(lo + 0.02), Math.ceil(hi - 0.02)]; }
  }
}
// Kadun reunat (ruutuina) välillä t0..t1
function streetEdge(s, t0, t1) {
  let lo = s.main || s.alley ? s.a0 : s.b0, hi = s.main || s.alley ? s.a1 : s.b1; if (!s.cells) return [lo, hi];
  lo = 1e9; hi = -1e9; for (let t = t0; t < t1; t++) { const c = s.cells[t]; if (c) { lo = Math.min(lo, c[0]); hi = Math.max(hi, c[1]); } } return [lo, hi];
}
function cityPlan(cols, rows, seed, density, shape, river, life, mark, streets) {
  const key = cols + 'x' + rows + ':' + seed + ':' + density + ':' + (shape || '') + ':' + (river || '') + ':' + (life || '') + ':' + (mark || '') + ':' + (streets || '');
  if (!cityCache.has(key)) { if (cityCache.size > 50) cityCache.clear(); cityCache.set(key, makeCityPlan(cols, rows, seed, density, shape, river, life, mark, streets)); }
  return cityCache.get(key);
}
function makeCityPlan(C, R, seed, density, shape, riverOpt, lifeOpt, markOpt, windOpt) {
  const cr = makeRng((seed ^ 0xc17e5) >>> 0), narrow = tavernNarrow(shape, seed), dens = clamp(density ?? 3, 1, 5);
  // Kanoninen koordinaatisto: a muurin suuntaan (0..A), b muurista kaupunkiin (0..B)
  const side = cr.pick(['top', 'bottom', 'left', 'right']), hz = side === 'top' || side === 'bottom';
  const A = hz ? C : R, B = hz ? R : C;
  const toG = (a, b) => side === 'top' ? [a, b] : side === 'bottom' ? [a, B - b] : side === 'left' ? [b, a] : [B - b, a];
  const toC = (u, v) => side === 'top' ? [u, v] : side === 'bottom' ? [u, B - v] : side === 'left' ? [v, u] : [v, B - u];
  const rectG = (a0, b0, a1, b1) => { const p = toG(a0, b0), q = toG(a1, b1); return { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(q[0] - p[0]), h: Math.abs(q[1] - p[1]) }; };
  const dirG = (da, db) => { const p = toG(0, 0), q = toG(da, db); return [Math.sign(q[0] - p[0]), Math.sign(q[1] - p[1])]; };
  const wb = cr.ri(3, 4), WT = 1.2, b0 = wb + 2;
  const streets = [];
  const am = Math.round(A * cr.rf(0.4, 0.6)), main = { a0: am - 1, a1: am + 2, b0: 0, b1: B, main: true };
  streets.push(main);
  let bb = b0;
  if (cr.f() < 0.6) { streets.push({ a0: 0, a1: A, b0: bb, b1: bb + 2, lane: true }); bb += 2; }
  const cross = [];
  // Joki muurin suuntaisesti kaupungin keskivaiheilla: rantakadut (laiturikadut) molemmin puolin; omalla arvallaan.
  const rr = makeRng((seed ^ 0x51e7) >>> 0), wantRiver = riverOpt === 'river' || (riverOpt === 'random' && rr.f() < 0.5);
  const rTarget = b0 + (B - b0) * rr.rf(0.35, 0.5), rw0 = rr.ri(4, 6);
  // Saari tarvitsee leveämmän joen; jos se ei mahdu, joki tulee ilman saarta
  const lr = makeRng((seed ^ 0x6b0a7) >>> 0), life = lifeOpt === 'random' ? lr.pick(RIVER_LIFE) : RIVER_LIFE.includes(lifeOpt) ? lifeOpt : 'none', wantIsle = wantRiver && (life === 'island' || life === 'both'), rw = wantIsle ? (B >= 50 ? 13 : 11) : rw0;
  let river = null;
  for (;;) {
    let depth = cr.ri(10, 13) + (dens <= 2 ? 2 : 0);
    if (wantRiver && !river && bb + depth + 2 + rw + 2 + 5 > B - 1) depth = Math.max(6, B - 1 - 5 - 2 - rw - 2 - bb);
    if (wantRiver && !river && bb + depth + 2 + rw + 2 + 5 <= B - 1 && (bb + depth >= rTarget || bb + depth + 2 + depth + 2 + rw + 10 > B - 1)) {
      bb += depth;
      const q1 = { a0: 0, a1: A, b0: bb, b1: bb + 2, cross: true, quay: true }; river = { a0: -1, a1: A + 1, b0: bb + 2, b1: bb + 2 + rw };
      const q2 = { a0: 0, a1: A, b0: river.b1, b1: river.b1 + 2, cross: true, quay: true };
      cross.push(q1, q2); streets.push(q1, q2); bb = q2.b1; continue;
    }
    if (bb + depth + 2 > B - 7) break; bb += depth; const s = { a0: 0, a1: A, b0: bb, b1: bb + 2, cross: true }; cross.push(s); streets.push(s); bb += 2;
  }
  const noIsle = () => makeCityPlan(C, R, seed, density, shape, riverOpt === 'random' ? 'river' : riverOpt, life === 'both' ? 'piers' : 'none', markOpt, windOpt);
  if (wantIsle && !river) return noIsle();
  // Tori pääkadun molemmin puolin ensimmäisen poikkikadun edessä
  const sh = cr.ri(4, 6), sqD = cr.ri(7, 9), cs = cross[0];
  const sqB1 = cs ? cs.b0 : Math.round((b0 + B) / 2) + 4;
  const square = { a0: main.a0 - sh, a1: main.a1 + sh, b0: Math.max(b0 + 2, sqB1 - sqD), b1: sqB1, square: true };
  // Kujat pääkadun suuntaisesti (eivät torin kohdalle)
  const nAl = Math.max(0, Math.floor(A / 20) - (cr.f() < 0.5 ? 1 : 0));
  for (let k = 0, n = 0; k < 40 && n < nAl; k++) {
    const a = cr.ri(6, A - 8);
    if (Math.abs(a - main.a0) < 10 || streets.some(s => s.alley && Math.abs(a - s.a0) < 9) || (a + 2 > square.a0 - 4 && a < square.a1 + 4)) continue;
    streets.push({ a0: a, a1: a + 2, b0: b0, b1: B, alley: true }); n++;
  }
  // Temppeli ja linna poikkikadun varrelle
  const mr = makeRng((seed ^ 0x7e9c1) >>> 0), markK = markOpt === 'random' ? mr.pick(CITY_MARKS) : CITY_MARKS.includes(markOpt) ? markOpt : 'none', marks = [];
  for (const kind of markK === 'both' ? ['castle', 'temple'] : markK === 'none' ? [] : [markK]) { const q = placeMark(kind, mr, A, B, b0, streets, square, river, marks.map(q => q.pad)); if (!q) continue; if (kind === 'castle') citadel(q, mr); marks.push(q); for (let k = streets.length - 1; k >= 0; k--) { const s = streets[k]; if (s.alley && s.a0 < q.pad.a1 && s.a1 > q.pad.a0) streets.splice(k, 1); } }
  // Kadut tienä (keskiviiva, puolileveys) maailman koordinaatteina
  const line = (s, along) => {
    const pts = [];
    if (s.off) { const mid = along === 'a' ? (s.b0 + s.b1) / 2 : (s.a0 + s.a1) / 2, p0 = along === 'a' ? s.a0 : s.b0, p1 = along === 'a' ? s.a1 : s.b1, end = along === 'a' ? A : B, t0 = p0 <= 0 ? -1 : p0, t1 = p1 >= end ? end + 1 : p1; for (let t = t0; t <= t1; t++) pts.push(along === 'a' ? toG(t, mid + s.off(t)) : toG(mid + s.off(t), t)); return { pts, hw: (along === 'a' ? s.b1 - s.b0 : s.a1 - s.a0) / 2 }; }
    if (along === 'a') { const bc = (s.b0 + s.b1) / 2, a0 = s.a0 <= 0 ? -1 : s.a0, a1 = s.a1 >= A ? A + 1 : s.a1, n = Math.max(2, Math.ceil((a1 - a0) / 3)); for (let k = 0; k <= n; k++) pts.push(toG(a0 + (a1 - a0) * k / n, bc)); return { pts, hw: (s.b1 - s.b0) / 2 }; }
    const ac = (s.a0 + s.a1) / 2, c0 = s.b0 <= 0 ? -1 : s.b0, c1 = s.b1 >= B ? B + 1 : s.b1, n = Math.max(2, Math.ceil((c1 - c0) / 3));
    for (let k = 0; k <= n; k++) pts.push(toG(ac, c0 + (c1 - c0) * k / n)); return { pts, hw: (s.a1 - s.a0) / 2 };
  };
  const roads = streets.map(s => line(s, s.main || s.alley ? 'b' : 'a'));
  roads.push({ ...line(square, 'a'), square: true });
  const sqC = [(square.a0 + square.a1) / 2, (square.b0 + square.b1) / 2], hub = toG(sqC[0], sqC[1]);
  // Kapakka: kadun varrelle torin lähelle, etuseinä kiinni kadussa
  const occ0 = new Uint8Array(A * B);
  for (const s of [...streets, square]) for (let b = Math.max(0, s.b0); b < Math.min(B, s.b1); b++) for (let a = Math.max(0, s.a0); a < Math.min(A, s.a1); a++) occ0[b * A + a] = 1;
  if (river) for (let b = river.b0; b < river.b1; b++) for (let a = 0; a < A; a++) occ0[b * A + a] = 1;
  for (const { pad: p } of marks) for (let b = p.b0; b < p.b1; b++) for (let a = p.a0; a < p.a1; a++) occ0[b * A + a] = 1;
  const freeC = (a0, b0_, a1, b1) => { if (a0 < 1 || b0_ < b0 || a1 > A - 1 || b1 > B - 1) return false; for (let b = b0_; b < b1; b++) for (let a = a0; a < a1; a++) if (occ0[b * A + a]) return false; return true; };
  const tr = makeRng((seed ^ 0x2b7e5) >>> 0);
  let tavC = null, spec = null;
  const lanes = streets.filter(s => s.lane || s.alley);
  for (const shrink of [0, 1, 2, 3, 4, 5]) {
    const h0 = tr.ri(8, 10), f0 = tr.rf(1.8, 2.1);
    const Hl = clamp(h0 + (narrow ? 4 : 0) - shrink, 6, 14), Wl = narrow ? clamp(Math.round(Hl * (f0 - 1.1)) - shrink, 10, 11) : clamp(Math.round(Hl * f0) - shrink, 10, 18);
    let best = null;
    for (let at = 0; at < 400; at++) {
      const s = tr.pick(shrink < 2 ? [main, ...cross, square, square] : [main, ...cross, square, ...lanes]);
      const dir = tr.pick(s.main || s.alley ? ['a-', 'a+'] : s.square ? ['b-', 'a-', 'a+'] : s.lane ? ['b+'] : ['b-', 'b+']);
      let r;
      if (dir === 'b-' || dir === 'b+') { const lo = s.square ? s.a0 : 1, hi = s.square ? s.a1 : A - 1; if (hi - lo < Wl) continue; const a = tr.ri(lo, hi - Wl); r = dir === 'b-' ? { a0: a, a1: a + Wl, b0: s.b0 - Hl, b1: s.b0 } : { a0: a, a1: a + Wl, b0: s.b1, b1: s.b1 + Hl }; }
      else { const lo = s.square ? s.b0 : b0, hi = s.square ? s.b1 : B - 1; if (hi - lo < Wl && !s.square) continue; const b = s.square ? tr.ri(s.b0 - 2, Math.max(s.b0 - 2, s.b1 - Wl)) : tr.ri(lo, hi - Wl); r = dir === 'a-' ? { a0: s.a0 - Hl, a1: s.a0, b0: b, b1: b + Wl } : { a0: s.a1, a1: s.a1 + Hl, b0: b, b1: b + Wl }; }
      if (!freeC(r.a0 - 1, r.b0 - 1, r.a1 + 1, r.b1 + 1) && !freeC(r.a0, r.b0, r.a1, r.b1)) continue;
      if (!freeC(r.a0, r.b0, r.a1, r.b1)) continue;
      const score = Math.hypot((r.a0 + r.a1) / 2 - sqC[0], (r.b0 + r.b1) / 2 - sqC[1]) + tr.f() * 4;
      if (!best || score < best.score) best = { r, dir, score };
    }
    if (best) {
      const { r, dir } = best, n = dir === 'b-' ? dirG(0, 1) : dir === 'b+' ? dirG(0, -1) : dir === 'a-' ? dirG(1, 0) : dirG(-1, 0);
      tavC = r; spec = tavernSpec(rectG(r.a0, r.b0, r.a1, r.b1), n, tr.f() < 0.5); break;
    }
  }
  // Jos kapakka ei mahdu joen kanssa (pieni kartta), joki jätetään pois
  if (marks.length && !spec) return makeCityPlan(C, R, seed, density, shape, riverOpt, lifeOpt, 'none', windOpt);
  if (wantIsle && !spec) return noIsle();
  if (river && !spec) return makeCityPlan(C, R, seed, density, shape, 'none', undefined, undefined, windOpt);
  // Sillat: pääkatu ja kujat joen yli
  const bridges = river ? streets.filter(s => s.main || s.alley).map(s => ({ a0: s.a0, a1: s.a1, main: !!s.main })) : [];
  // Saari pääkadun sillan kohdalla, kujien siltojen välissä
  let isle = null;
  if (river && wantIsle) { let a0 = main.a0 - lr.ri(6, 12), a1 = main.a1 + lr.ri(6, 12); for (const g of bridges) if (!g.main) { if (g.a1 <= main.a0) a0 = Math.max(a0, g.a1 + 2); else a1 = Math.min(a1, g.a0 - 2); } isle = { a0: Math.max(3, a0), a1: Math.min(A - 3, a1), b: (river.b0 + river.b1) / 2, h: rw / 2 - 2.25 }; }
  const jetties = river && (life === 'piers' || life === 'both') ? riverJetties(lr, A, river, bridges, isle) : null;
  const wind = windOpt === 'random' ? makeRng((seed ^ 0x3d7b0) >>> 0).pick(CITY_STREETS) : windOpt;
  if (wind === 'winding') { bendStreets(seed, { A, B, b0, streets, river, fixed: [square, ...(tavC ? [tavC] : []), ...marks.map(q => q.pad)] }); streets.forEach((s, k) => { if (s.off) roads[k] = line(s, s.main || s.alley ? 'b' : 'a'); }); }
  const CPo = { winding: streets.some(s => { if (!s.off) return false; const up = s.main || s.alley, o = []; for (let t = Math.max(0, up ? s.b0 : s.a0); t <= Math.min(up ? B : A, up ? s.b1 : s.a1); t++) o.push(s.off(t)); return Math.max(...o) - Math.min(...o) > 1; }), city: true, side, A, B, wb, WT, b0, toG, toC, rectG, dirG, streets, main, cross, square, roads, hub, narrow, tavC, river, bridges, isle, jetties, marks, ...(spec || { tav: null }) };
  CPo.merch = cityMerchant(CPo, seed);
  return CPo;
}
// Kaupungin varausruudukko (kanoninen): 0 vapaa, 1 katu/tori, 2 varattu, 3 rakennus. Sama kaupungin pohjassa ja katutasolla.
function cityOcc(CP) {
  const { A, B, b0, square } = CP, occ = new Uint8Array(A * B), oi = (a, b) => b * A + a;
  for (const s of [...CP.streets, square]) {
    if (s.cells) { const up = s.main || s.alley; s.cells.forEach(([lo, hi], t) => { for (let c = Math.max(0, lo); c < Math.min(up ? A : B, hi); c++) if (t < (up ? B : A)) occ[up ? oi(c, t) : oi(t, c)] = 1; }); continue; }
    for (let b = Math.max(0, s.b0); b < Math.min(B, s.b1); b++) for (let a = Math.max(0, s.a0); a < Math.min(A, s.a1); a++) occ[oi(a, b)] = 1;
  }
  for (let b = 0; b < B; b++) for (let a = 0; a < A; a++) if (!occ[oi(a, b)] && (b < b0 || a === 0 || a === A - 1 || b === B - 1)) occ[oi(a, b)] = 2;
  const RV = CP.river;
  if (RV) for (let b = RV.b0; b < RV.b1; b++) for (let a = 0; a < A; a++) if (CP.isle && isleDist(CP.isle, a + 0.5, b + 0.5) < -1.2) continue; else if (occ[oi(a, b)] !== 1 || !CP.bridges.some(g => a >= g.a0 && a < g.a1)) occ[oi(a, b)] = 2;
  for (const { pad: p } of CP.marks ?? []) for (let b = p.b0; b < p.b1; b++) for (let a = p.a0; a < p.a1; a++) if (!occ[oi(a, b)]) occ[oi(a, b)] = 2;
  if (CP.tavC) { const t = CP.tavC; for (let b = t.b0 - 1; b <= t.b1; b++) for (let a = t.a0 - 1; a <= t.a1; a++) if (a >= 0 && b >= 0 && a < A && b < B && !occ[oi(a, b)]) occ[oi(a, b)] = 2; for (let b = t.b0; b < t.b1; b++) for (let a = t.a0; a < t.a1; a++) occ[oi(a, b)] = 3; }
  return occ;
}
// Kauppahuone torin laidalle: sama arvonta kuin katutasolla (kaupungin siemen), jotta ylä- ja kellarikerros osuvat kohdalleen.
function cityMerchant(CP, seed) {
  const { A, B, square } = CP, occ = cityOcc(CP), cr = makeRng((seed ^ 0xc17e6) >>> 0);
  const freeRect = r => { if (r.a0 < 0 || r.b0 < 0 || r.a1 > A || r.b1 > B) return false; for (let b = r.b0; b < r.b1; b++) for (let a = r.a0; a < r.a1; a++) if (occ[b * A + a]) return false; return true; };
  const rectAt = (s, dir, t, tEnd, d) => dir === 'b-' ? { a0: t, a1: tEnd, b0: s.b0 - d, b1: s.b0 } : dir === 'a-' ? { a0: s.a0 - d, a1: s.a0, b0: t, b1: tEnd } : { a0: s.a1, a1: s.a1 + d, b0: t, b1: tEnd };
  for (let at = 0; at < 200; at++) {
    const dir = cr.pick(['b-', 'a-', 'a+']), w = cr.ri(8, 11), d = cr.ri(7, 8);
    const alongA = dir === 'b-', lo = alongA ? square.a0 : square.b0, hi = alongA ? square.a1 : square.b1;
    const t = cr.ri(lo - 2, Math.max(lo - 2, hi - w + 2)), r = rectAt(square, dir, t, t + w, d);
    if (freeRect(r)) return r;
  }
  return null;
}
function genCity(m, rng, opt) {
  const C = m.cols, R = m.rows, BT = 0.3, anchors = opt.anchors || [];
  const CP = opt.city || cityPlan(C, R, opt.seed, opt.density, opt.tavernShape, opt.river, opt.riverLife, opt.cityMark, opt.cityStreets);
  if (CP.tav && (opt.part === 'upper' || opt.part === 'attic')) return genTavernUpper(m, rng, { ...opt, village: CP });
  if (CP.tav && opt.part === 'cellar') return genTavernCellar(m, rng, { ...opt, village: CP });
  m.outside = 'ground'; m.village = true; m.city = true; m.winding = CP.winding;
  const { A, B, wb, WT, b0, toG, toC, rectG, main, square } = CP, cr = makeRng((opt.seed ^ 0xc17e6) >>> 0), dens = clamp(opt.density ?? 3, 1, 5);
  const roads = CP.roads.map(r => ({ pts: r.pts.map(p => p.slice()), hw: r.hw }));
  m.roads = roads;
  const roadDist = (x, y) => { let d = Infinity; for (const r of roads) d = Math.min(d, polyDist(r.pts, x, y) - r.hw); return d; };
  m.roadDist = roadDist;
  // Varausruudukko (kanoninen): 0 vapaa, 1 katu/tori, 2 varattu, 3 rakennus
  const occ = cityOcc(CP), oi = (a, b) => b * A + a, RV = CP.river;
  // Tontit
  const lots = [];
  const freeRect = r => { if (r.a0 < 0 || r.b0 < 0 || r.a1 > A || r.b1 > B) return false; for (let b = r.b0; b < r.b1; b++) for (let a = r.a0; a < r.a1; a++) if (occ[oi(a, b)]) return false; return true; };
  const take = (r, kind) => { for (let b = r.b0; b < r.b1; b++) for (let a = r.a0; a < r.a1; a++) occ[oi(a, b)] = 3; lots.push({ ...r, kind }); };
  const rectAt = (s, dir, t, tEnd, d) => { if (s.cells) { const [lo, hi] = streetEdge(s, t, tEnd); s = { a0: lo, a1: hi, b0: lo, b1: hi }; }
    return dir === 'b-' ? { a0: t, a1: tEnd, b0: s.b0 - d, b1: s.b0 } : dir === 'b+' ? { a0: t, a1: tEnd, b0: s.b1, b1: s.b1 + d }
    : dir === 'a-' ? { a0: s.a0 - d, a1: s.a0, b0: t, b1: tEnd } : { a0: s.a1, a1: s.a1 + d, b0: t, b1: tEnd }; };
  const wMin = dens >= 4 ? 3 : 4, wMax = dens >= 4 ? 6 : 7;
  const terrace = (s, dir, shopP) => {
    const alongA = dir === 'b-' || dir === 'b+', lo = alongA ? Math.max(0, s.a0) : Math.max(0, s.b0), hi = alongA ? Math.min(A, s.a1) : Math.min(B, s.b1);
    let t = lo;
    while (t < hi - 2) {
      const w0 = cr.ri(wMin, wMax), d0 = cr.ri(5, 7);
      let placed = false;
      for (const [w, d] of [[w0, d0], [w0, d0 - 1], [Math.max(3, w0 - 1), d0 - 1], [3, 4]]) {
        const tEnd = Math.min(t + w, hi); if (tEnd - t < 3) break;
        const r = rectAt(s, dir, t, tEnd, d);
        if (freeRect(r)) { take(r, cr.f() < shopP ? 'shop' : 'house'); t = tEnd; placed = true; break; }
      }
      if (!placed) t++;
      else if (cr.f() < (dens <= 2 ? 0.5 : dens <= 3 ? 0.5 - 0.3 * (dens - 2) : dens < 4 ? 0.2 - 0.15 * (dens - 3) : 0.05)) t++;   // väljemmin: rako talojen väliin
    }
  };
  // Kauppahuone torin laidalle
  let mr = null;
  for (let at = 0; at < 200; at++) {
    const dir = cr.pick(['b-', 'a-', 'a+']), w = cr.ri(8, 11), d = cr.ri(7, 8);
    const alongA = dir === 'b-', lo = alongA ? square.a0 : square.b0, hi = alongA ? square.a1 : square.b1;
    const t = cr.ri(lo - 2, Math.max(lo - 2, hi - w + 2)), r = rectAt(square, dir, t, t + w, d);
    if (freeRect(r)) { mr = r; break; }
  }
  // Monikerroksisessa kaupungissa kauppahuone tulee pohjasta (ylä- ja kellarikerros sen kohdalla)
  if (opt.density === 0) mr = null;   // tiheys 0: vain kapakka (paitsi monikerroksisen pohjan kauppahuone)
  if (CP.merch && freeRect(CP.merch) && (opt.density !== 0 || opt.multiFloor)) mr = CP.merch;
  if (mr) take(mr, 'merchant');
  const messy = m.messy = messyOf(opt) && opt.density !== 0;
  if (messy) {
    // Sikin sokin: eri kokoisia taloja kortteleihin, osa vinossa, osa toisiinsa kiinni rakennettuina; muiden väliin jää kulkutila
    for (const q of CP.marks) for (const T of q.towers ?? []) for (let b = Math.max(0, Math.floor(T.b - T.r - 0.5)); b < Math.min(B, T.b + T.r + 0.5); b++) for (let a = Math.max(0, Math.floor(T.a - T.r - 0.5)); a < Math.min(A, T.a + T.r + 0.5); a++) if (!occ[oi(a, b)] && Math.hypot(a + 0.5 - T.a, b + 0.5 - T.b) < T.r + 0.3) occ[oi(a, b)] = 2;
    const own = new Int16Array(A * B).fill(-1), ringOk = (r, parent, g = 2) => { for (let b = r.b0 - g; b < r.b1 + g; b++) for (let a = r.a0 - g; a < r.a1 + g; a++) if (a >= 0 && b >= 0 && a < A && b < B && occ[oi(a, b)] === 3 && (parent == null || own[oi(a, b)] !== parent)) return false; return true; };
    const nearWay = (r, d) => { for (let b = Math.max(0, r.b0 - d); b < Math.min(B, r.b1 + d); b++) for (let a = Math.max(0, r.a0 - d); a < Math.min(A, r.a1 + d); a++) if (occ[oi(a, b)] === 1) return true; return false; };
    const bySquare = r => r.a1 > square.a0 - 3 && r.a0 < square.a1 + 3 && r.b1 > square.b0 - 3 && r.b0 < square.b1 + 3;
    const add = (r, tilt) => { take(r, cr.f() < (bySquare(r) ? 0.6 : nearWay(r, 2) ? 0.25 : 0.05) ? 'shop' : 'house'); if (tilt) lots[lots.length - 1].tilt = tilt; for (let b = r.b0; b < r.b1; b++) for (let a = r.a0; a < r.a1; a++) own[oi(a, b)] = lots.length - 1; return lots.length - 1; };
    const want = Math.max(1, Math.round(A * (B - b0) * dens / 150));
    packHouses(cr, want, 0.7, (w, h, ang) => {
      const [bw, bh] = ang ? tiltSize(w, h, ang) : [w, h], g = dens >= 4 && (ang || cr.f() < 0.5) ? 1 : 2, spots = [];
      for (let b = b0; b + bh < B; b++) for (let a = 1; a + bw < A; a++) { const r = { a0: a, b0: b, a1: a + bw, b1: b + bh }; if (freeRect(r) && ringOk(r, null, g) && nearWay(r, dens >= 4 ? 14 : 4)) spots.push(r); }
      if (!spots.length) return 0;
      const r = cr.pick(spots); let n = 1;
      let id = add(r, ang ? { w, h, a: ang } : null), p = r;
      // Kylkeen rakennettu naapuri, joskus kaksi peräkkäin
      if (!ang) for (let k = 0; k < 2 && cr.f() < 0.6; k++) {
        let done = false;
        for (let t = 0; t < 8 && !done; t++) {
          const cw = cr.ri(3, 5), ch = cr.ri(3, 5), side = cr.ri(0, 3), sa = p.a0 + cr.ri(2 - cw, p.a1 - p.a0 - 2), sb = p.b0 + cr.ri(2 - ch, p.b1 - p.b0 - 2);
          const q = side === 0 ? { a0: p.a1, b0: sb } : side === 1 ? { a0: p.a0 - cw, b0: sb } : side === 2 ? { a0: sa, b0: p.b1 } : { a0: sa, b0: p.b0 - ch }; q.a1 = q.a0 + cw; q.b1 = q.b0 + ch;
          if (freeRect(q) && ringOk(q, id)) { id = add(q); p = q; n++; done = true; }
        }
        if (!done) break;
      }
      return n;
    });
    // Jokaiseen taloon pääsee kadulta: muurin, joen tai muiden talojen sulkemaan taskuun ei jää taloja eikä ovia
    for (let again = true; again;) {
      const way = new Uint8Array(A * B), q = []; for (let k = 0; k < A * B; k++) if (occ[k] === 1) { way[k] = 1; q.push(k); }
      for (const k of q) { const a = k % A, b = (k - a) / A; for (const [x, y] of [[a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]]) if (x >= 0 && y >= 0 && x < A && y < B && !way[oi(x, y)] && !occ[oi(x, y)]) { way[oi(x, y)] = 1; q.push(oi(x, y)); } }
      const open = l => { for (let a = l.a0 + 1; a < l.a1 - 1; a++) if ((l.b0 > 0 && way[oi(a, l.b0 - 1)]) || (l.b1 < B && way[oi(a, l.b1)])) return true; for (let b = l.b0 + 1; b < l.b1 - 1; b++) if ((l.a0 > 0 && way[oi(l.a0 - 1, b)]) || (l.a1 < A && way[oi(l.a1, b)])) return true; return false; };
      again = false;
      for (let k = lots.length - 1; k >= 0; k--) { const l = lots[k]; if (l.kind === 'merchant' || open(l)) continue; for (let y = l.b0; y < l.b1; y++) for (let x = l.a0; x < l.a1; x++) occ[oi(x, y)] = 0; lots.splice(k, 1); again = true; }
      if (!again) { m.wayOut = new Uint8Array(C * R); // tarkentuu, kun ruudukko on valmis
        for (let k = 0; k < A * B; k++) if (way[k]) { const a = k % A, [x, y] = toG(a + 0.5, (k - a) / A + 0.5); if (x >= 0 && y >= 0 && x < C && y < R) m.wayOut[Math.floor(y) * C + Math.floor(x)] = 1; } }
    }
  } else if (opt.density !== 0) {   // tiheys 0: ei talorivejä
  terrace(square, 'b-', 0.6); terrace(square, 'a-', 0.6); terrace(square, 'a+', 0.6);
  terrace(main, 'a-', 0.4); terrace(main, 'a+', 0.4);
  for (const s of CP.cross) { terrace(s, 'b-', 0.25); terrace(s, 'b+', 0.25); }
  for (const s of CP.streets.filter(s => s.alley)) { terrace(s, 'a-', 0.1); terrace(s, 'a+', 0.1); }
  for (const s of CP.streets.filter(s => s.lane)) terrace(s, 'b+', 0.1);
  }
  if (opt.density > 0 && opt.density < 1) { const kr = makeRng((opt.seed ^ 0x10751) >>> 0); for (let k = lots.length - 1; k >= 0; k--) if ((lots[k].kind === 'house' || lots[k].kind === 'shop') && kr.f() > opt.density) { const l = lots[k]; for (let y = l.b0; y < l.b1; y++) for (let x = l.a0; x < l.a1; x++) occ[oi(x, y)] = 0; lots.splice(k, 1); } }
  // Seppä portin lähelle
  { const near = lots.filter(l => l.kind === 'house' && l.b0 < b0 + 14 && Math.abs((l.a0 + l.a1) / 2 - (main.a0 + main.a1) / 2) < 12); if (near.length && cr.f() < 0.7) cr.pick(near).kind = 'smithy'; }
  const houses = lots.map(l => { const h = { ...rectG(l.a0, l.b0, l.a1, l.b1), kind: l.kind }; if (l.tilt) { const [x0, y0] = toG(0, 0), [x1, y1] = toG(Math.cos(l.tilt.a), Math.sin(l.tilt.a)), u = x1 - x0, v = y1 - y0; h.tilt = { cx: h.x + h.w / 2, cy: h.y + h.h / 2, w: l.tilt.w, h: l.tilt.h, a: Math.atan2(v, u) }; } return h; });
  // Toinen kapakka (oluttupa) isommassa kaupungissa: iso talo kadun varrella kaukana pääkapakasta; oma arpa
  { const ar = makeRng((opt.seed ^ 0xa1e55) >>> 0), roll = ar.f();
    if (A * B >= 1800 && (opt.alehouse === 'yes' || (opt.alehouse === 'random' && roll < 0.6))) {
      const tc = CP.tav ? [CP.tav.x + CP.tav.w / 2, CP.tav.y + CP.tav.h / 2] : [C / 2, R / 2];
      const big = houses.filter(h => h.kind === 'house' && !h.tilt && h.w >= 5 && h.h >= 5 && h.w * h.h >= 30);
      steadySort(big, (a, b) => Math.hypot(b.x + b.w / 2 - tc[0], b.y + b.h / 2 - tc[1]) - Math.hypot(a.x + a.w / 2 - tc[0], a.y + a.h / 2 - tc[1]) + ar.rf(-6, 6));
      if (big[0]) { big[0].kind = 'alehouse'; big[0].inn = true; } } }
  if (CP.tav) houses.push({ ...CP.tav, inn: true, tavern: true });
  const temple = CP.marks.find(q => q.kind === 'temple'), castle = CP.marks.find(q => q.kind === 'castle');
  if (temple) houses.push({ ...rectG(temple.a0, temple.b0, temple.a1, temple.b1), kind: 'temple' });
  if (castle) { houses.push({ ...rectG(castle.keep.a0, castle.keep.b0, castle.keep.a1, castle.keep.b1), kind: 'keep' }); if (castle.hall.a1 - castle.hall.a0 >= 3) houses.push({ ...rectG(castle.hall.a0, castle.hall.b0, castle.hall.a1, castle.hall.b1), kind: 'barracks' }); }
  const lotId = new Int16Array(C * R).fill(-1), tiltId = new Int16Array(C * R).fill(-1);
  houses.forEach((h, k) => { if (h.tilt) { for (let j = h.y - 1; j <= h.y + h.h; j++) for (let i = h.x - 1; i <= h.x + h.w; i++) if (i >= 0 && j >= 0 && i < C && j < R && (tiltId[j * C + i] < 0 || (i >= h.x && j >= h.y && i < h.x + h.w && j < h.y + h.h))) tiltId[j * C + i] = k; return; } for (let j = h.y; j < h.y + h.h; j++) for (let i = h.x; i < h.x + h.w; i++) if (i >= 0 && j >= 0 && i < C && j < R) lotId[j * C + i] = k; });
  // Muuri ja tornit (kanonisesti); porttitornit pääkadun molemmin puolin
  const towers = [], wc = wb + WT / 2, gA = (main.a0 + main.a1) / 2;
  towers.push({ a: main.a0 - 1.2, b: wc, r: 1.6 }, { a: main.a1 + 1.2, b: wc, r: 1.6 });
  const sp = cr.ri(11, 14);
  for (let a = gA % sp + 1; a < A - 1; a += sp) if (Math.abs(a - gA) > 6) towers.push({ a, b: wc, r: 1.35 });
  m.cityWall = { towers: towers.map(t => ({ ...t, g: toG(t.a, t.b) })) };
  const isLot = (x, y) => x >= 0 && y >= 0 && x < C && y < R && lotId[y * C + x] >= 0;
  m.classify = (u, v) => {
    const i = Math.floor(u), j = Math.floor(v);
    if (i >= 0 && j >= 0 && i < C && j < R) {
      if (lotId[j * C + i] >= 0) return 1;
      if (tiltId[j * C + i] >= 0) { const d = tiltSd(houses[tiltId[j * C + i]].tilt, u, v); if (d < 0) return 1; if (d < BT) return M_MASONRY; }
      const fu = u - i, fv = v - j, l = fu < BT, r = fu > 1 - BT, t = fv < BT, b = fv > 1 - BT;
      if ((l && isLot(i - 1, j)) || (r && isLot(i + 1, j)) || (t && isLot(i, j - 1)) || (b && isLot(i, j + 1)) ||
        (l && t && isLot(i - 1, j - 1)) || (r && t && isLot(i + 1, j - 1)) || (l && b && isLot(i - 1, j + 1)) || (r && b && isLot(i + 1, j + 1))) return M_MASONRY;
    }
    const [a, b] = toC(u, v);
    if (RV && b > RV.b0 - 0.25 && b < RV.b1 + 0.25) {
      const shore = CP.isle ? isleDist(CP.isle, a, b) : 9;
      const br = CP.bridges.find(g => a > g.a0 - 0.3 && a < g.a1 + 0.3);
      if (br) {
        // Silta: kaiteet (kivi) kadun reunoilla, joen yli ja hieman rannoille
        if (shore > 0 && (a < br.a0 + 0.05 || a > br.a1 - 0.05) && b > RV.b0 - 0.6 && b < RV.b1 + 0.6) return M_MASONRY;
        if (a >= br.a0 && a <= br.a1) return M_GROUND;
      }
      if (shore < 0.25) return shore <= 0 ? M_GROUND : M_MASONRY;
      if (CP.jetties?.some(j => a > j.a0 && a < j.a1 && (j.near ? b < j.b1 : b > j.b0))) return 1;
      if (b < RV.b0 || b > RV.b1) return M_MASONRY;   // kivetty rantamuuri
      return M_AIR;
    }
    for (const T of towers) if (Math.hypot(a - T.a, b - T.b) < T.r) return M_MASONRY;
    if (castle && ((a > castle.a0 && a < castle.a1 && b > castle.b0 && b < castle.b1 && !(a > castle.a0 + 1 && a < castle.a1 - 1 && b > castle.b0 + 1 && b < castle.b1 - 1)) || castle.towers.some(T => Math.hypot(a - T.a, b - T.b) < T.r))) return M_MASONRY;
    if (b >= wb && b <= wb + WT) return M_MASONRY;
    return M_GROUND;
  };
  if (RV) {
    m.river = true; { const mid = (RV.b0 + RV.b1) / 2, far = C + R, q = []; for (let a = -far; a <= far; a += 1) { const [x, y] = toG(a, mid); if (x > -2 && y > -2 && x < C + 2 && y < R + 2) q.push([x, y]); } m.iceRiver = { pts: q, hw: (RV.b1 - RV.b0) / 2, skip: CP.isle ? (x, y) => { const [a, b] = toC(x, y); return isleDist(CP.isle, a, b) < 2; } : null }; }
    m.isWater = (u, v) => m.classify(u, v) === M_AIR;
    m.wallTypeAt = (x, y) => [[0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]].some(([p, q]) => m.isWater(x + p, y + q)) ? 'rail' : 'wall';
  }
  fillGrid(m);
  placeAnchors(m, anchors);
  // Mihin ulkona pääsee kadulta valmiissa kartassa (linnan torneineen ja vinoine seinineen)
  if (m.wayOut) {
    const q = [], way = new Uint8Array(C * R); for (let k = 0; k < C * R; k++) if (m.wayOut[k] && m.grid[k] === OUT && roadDist(k % C + 0.5, Math.floor(k / C) + 0.5) < 0) { way[k] = 1; q.push(k); }
    for (const k of q) for (let d = 0; d < 4; d++) { const x = k % C + DX4[d], y = Math.floor(k / C) + DY4[d], n = y * C + x; if (inb(m, x, y) && !way[n] && (!CP.isle || m.wayOut[n]) && m.grid[n] === OUT) { way[n] = 1; q.push(n); } }
    m.wayOut = way;
  }
  // Siltojen kansi: poikittaiset kiviviivat
  if (RV) { m.bridgeLines = []; for (const g of CP.bridges) for (let b = RV.b0 + 0.35; b < RV.b1 - 0.1; b += 0.4) if (!CP.isle || !g.main || isleDist(CP.isle, (g.a0 + g.a1) / 2, b) > 0.1) m.bridgeLines.push([...toG(g.a0 + 0.05, b), ...toG(g.a1 - 0.05, b)]); }
  if (RV && CP.isle) { const [x, y] = toG(main.a1 - 0.35, CP.isle.b); m.isle = true; m.features.push({ kind: 'lantern', x, y }); m.lights.push({ kind: 'lantern', x, y }); }
  if (RV && CP.jetties) { m.jetties = CP.jetties.map(j => ({ ...rectG(j.a0, j.b0, j.a1, j.b1), n: CP.dirG(0, 1) })); m.woodRects = m.jetties.map(r => ({ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h })); m.boats = riverBoats(m, makeRng((opt.seed ^ 0xb0a75) >>> 0), CP); }
  // Lyhdyt siltojen päihin
  if (RV) for (const g of CP.bridges.filter(g => g.main)) for (const b of [RV.b0 - 0.9, RV.b1 + 0.9]) { const [x, y] = toG(g.a0 + 0.35, b); m.features.push({ kind: 'lantern', x, y }); m.lights.push({ kind: 'lantern', x, y }); }
  // Portti muurissa pääkadun kohdalla
  { const [gx, gy] = toG(gA, wc), n = CP.dirG(0, -1); m.openings.push({ x: gx, y: gy, nx: n[0], ny: n[1], hw: (main.a1 - main.a0) / 2, hd: WT / 2 + 0.05, kind: 'gate' }); }
  if (castle) { const [x, y] = toG(castle.gate.a, castle.gate.b), n = CP.dirG(0, -castle.f); m.openings.push({ x, y, nx: n[0], ny: n[1], hw: 1, hd: 0.55, kind: 'gate' }); const [wx, wy] = toG(...castle.well); m.features.push({ kind: 'well', x: wx, y: wy }); for (const s of [-1, 1]) { const [u, v] = toG(castle.gate.a + s * 1.3, castle.gate.b - castle.f * 1.05); m.features.push({ kind: 'lantern', x: u, y: v }); m.lights.push({ kind: 'lantern', x: u, y: v }); } m.cityCastle = rectG(castle.a0, castle.b0, castle.a1, castle.b1); }
  if (CP.tav) tavernGround(m, rng, opt, CP, BT);
  houseInteriors(m, rng, opt, houses.filter(h => !h.tavern && h.kind !== 'temple'), BT, roadDist);
  if (temple) cityTemple(m, makeRng((opt.seed ^ 0x7e9c2) >>> 0), opt, CP, temple, BT);
  // Väliseinät vierekkäisten talojen välillä (yhtenäisinä janoina; päät muurin sisään)
  const vert = new Map(), hor = new Map();
  for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) {
    const k = lotId[j * C + i]; if (k < 0) continue;
    if (i + 1 < C && lotId[j * C + i + 1] >= 0 && lotId[j * C + i + 1] !== k) { if (!vert.has(i + 1)) vert.set(i + 1, []); vert.get(i + 1).push(j); m.blocked.add((j * C + i) + '|' + (j * C + i + 1)); m.blocked.add((j * C + i + 1) + '|' + (j * C + i)); }
    if (j + 1 < R && lotId[(j + 1) * C + i] >= 0 && lotId[(j + 1) * C + i] !== k) { if (!hor.has(j + 1)) hor.set(j + 1, []); hor.get(j + 1).push(i); m.blocked.add((j * C + i) + '|' + ((j + 1) * C + i)); m.blocked.add(((j + 1) * C + i) + '|' + (j * C + i)); }
  }
  for (const [vertical, map] of [[true, vert], [false, hor]]) for (const [L, list] of map) {
    list.sort((a, b) => a - b);
    let s0 = list[0], prev = list[0];
    const flush = (a, b) => {
      if (vertical) { const e0 = isLot(L - 1, a - 1) || isLot(L, a - 1) ? 0 : BT - 0.1, e1 = isLot(L - 1, b + 1) || isLot(L, b + 1) ? 0 : BT - 0.1; m.edges.push([L, a - e0, L, b + 1 + e1]); }
      else { const e0 = isLot(a - 1, L - 1) || isLot(a - 1, L) ? 0 : BT - 0.1, e1 = isLot(b + 1, L - 1) || isLot(b + 1, L) ? 0 : BT - 0.1; m.edges.push([a - e0, L, b + 1 + e1, L]); }
    };
    for (let n = 1; n < list.length; n++) { if (list[n] !== prev + 1) { flush(s0, prev); s0 = list[n]; } prev = list[n]; }
    flush(s0, prev);
  }
  // Tori: kaivo, lyhty ja kauppakojut
  const sqCells = [];
  { const [wx, wy] = toG((square.a0 + square.a1) / 2 + (cr.f() < 0.5 ? -1 : 1) * ((main.a1 - main.a0) / 2 + 2), (square.b0 + square.b1) / 2);
    m.features.push({ kind: 'well', x: wx, y: wy }); m.well = [wx, wy];
    m.features.push({ kind: 'lantern', x: wx + 0.95, y: wy }); m.lights.push({ kind: 'lantern', x: wx + 0.95, y: wy });
    const stalls = [], nS = cr.ri(3, 6);
    for (let at = 0; at < 200 && stalls.length < nS; at++) {
      const a = cr.rf(square.a0 + 1, square.a1 - 3), b = cr.rf(square.b0 + 1, square.b1 - 2.5);
      if (a + 2 > main.a0 - 0.6 && a < main.a1 + 0.6) continue;
      const [cx, cy] = toG(a + 1, b + 0.6);
      if (Math.hypot(cx - wx, cy - wy) < 2.2 || stalls.some(s => Math.abs(s.a - a) < 2.8 && Math.abs(s.b - b) < 2)) continue;
      stalls.push({ a, b }); const g = rectG(a, b, a + 2, b + 1.2);
      m.features.push({ kind: 'stall', x: g.x + g.w / 2, y: g.y + g.h / 2, w: g.w, h: g.h });
    }
    void sqCells;
  }
  // Lyhdyt pääkadun varrella
  for (let b = b0 + 3, k = 0; b < B - 2; b += 9, k++) {
    const a = (k % 2 ? main.a1 - 0.35 : main.a0 + 0.35) + (main.off?.(b) ?? 0); if ((b > square.b0 - 1 && b < square.b1 + 1) || (RV && b > RV.b0 - 3 && b < RV.b1 + 3)) continue;
    const [x, y] = toG(a, b); m.features.push({ kind: 'lantern', x, y }); m.lights.push({ kind: 'lantern', x, y });
  }
  // Puut: muurin ulkopuolella ja korttelien sisäpihoilla
  const trees = [];
  const nearLot = (a, b, pad) => { for (let y = Math.floor(b - pad); y <= Math.floor(b + pad); y++) for (let x = Math.floor(a - pad); x <= Math.floor(a + pad); x++) if (x >= 0 && y >= 0 && x < A && y < B && occ[oi(x, y)] === 3) return true; return false; };
  const nearStreet = (a, b, pad) => { for (let y = Math.floor(b - pad); y <= Math.floor(b + pad); y++) for (let x = Math.floor(a - pad); x <= Math.floor(a + pad); x++) if (x >= 0 && y >= 0 && x < A && y < B && occ[oi(x, y)] === 1) return true; return false; };
  for (let at = 0; at < 600 && trees.length < Math.round(A * B / 90); at++) {
    const out = cr.f() < 0.45, r = out ? cr.rf(0.7, 1.2) : cr.rf(0.55, 0.85);
    const a = cr.rf(1, A - 1), b = out ? cr.rf(0.6, wb - 0.6) : cr.rf(b0 + 1, B - 1);
    if (out ? (Math.abs(a - gA) < 3.5 || b + r > wb - 0.2 || towers.some(T => Math.hypot(a - T.a, b - T.b) < T.r + r + 0.3)) : (nearLot(a, b, r + 0.5) || nearStreet(a, b, r + 0.6) || (RV && b > RV.b0 - r - 1 && b < RV.b1 + r + 1))) continue;
    if (CP.marks.some(({ pad: p }) => a > p.a0 - r - 0.9 && a < p.a1 + r + 0.9 && b > p.b0 - r - 0.9 && b < p.b1 + r + 0.9)) continue;
    const [x, y] = toG(a, b);
    if (x < r * 0.5 || y < r * 0.5 || x > C - r * 0.5 || y > R - r * 0.5 || trees.some(t => Math.hypot(t.x - x, t.y - y) < (t.r + r) * 0.85)) continue;
    trees.push({ x, y, r, s: cr.ri(1, 1e6) });
  }
  // Saaren puut talojen viereen; ranta jää vapaaksi kulkea
  if (CP.isle) { const ir = makeRng((opt.seed ^ 0x15e7) >>> 0), I = CP.isle; for (let t = 0, n = 0; t < 120 && n < 5; t++) { const a = ir.rf(I.a0 + 1, I.a1 - 1), b = I.b + ir.rf(-1, 1) * (I.h - 1), r = ir.rf(0.5, 0.75); if (isleDist(I, a, b) > -1.5 || nearLot(a, b, r + 0.5) || nearStreet(a, b, r + 0.5)) continue; const [x, y] = toG(a, b); if (trees.some(q => Math.hypot(q.x - x, q.y - y) < q.r + r + 0.4)) continue; trees.push({ x, y, r, s: ir.ri(1, 1e6) }); n++; } }
  m.trees = trees; m.fields = []; m.fences = []; m.fenceRects = [];
  m.houses = houses.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h, inn: !!b.inn, tavern: !!b.tavern, kind: b.kind, ...(b.tilt ? { tilt: b.tilt } : {}) }));
  for (const o of m.openings) if (o.kind === 'door' || o.kind === 'gate') openPassage(m, o);
  const e = toG(gA, 0.5);
  m.entrance = [clamp(Math.floor(e[0]), 0, C - 1), clamp(Math.floor(e[1]), 0, R - 1)];
  numberLabels(m, m.entrance);
}

// ---------- Satama ----------
// Vesi kartan alareunassa, kivetty laiturinreuna, puulaiturit (joskus T-pää), laivoja laiturissa laskusiltoineen,
// rantakatu ja kadut kartan yläreunasta, makasiinit, satamakapakka, satamakonttori ja asuintalot, lasti, nosturi, lyhdyt.
const harborQ = rows => Math.round(rows * 0.62);
// Kapakan kerrokset (satama ja kylä): yläkerta, katutaso, kellari.
const TAVERN_TYPES = ['harbor', 'village', 'city', 'mansion', 'castle', 'inn'];
const harborRole = f => f && TAVERN_TYPES.includes(f.type) ? (['attic', 'upper', 'ground', 'cellar'].includes(f.part) ? f.part : 'ground') : null;
// Kapakan muoto: leveä (oletus vanhoille tallennuksille) tai kapea ja syvä; satunnainen arvotaan omalla arvallaan.
const tavernNarrow = (shape, seed) => shape === 'narrow' || (shape === 'random' && makeRng((seed ^ 0x9a77e) >>> 0).f() < 0.35);
// Paikallinen koordinaatisto: a etuseinän suuntaan (0..Wl-1), b takaseinästä etuseinään (Hl-1 = etuseinän rivi).
function tavFrame(T, n) {
  const vert = n[0] === 0, Wl = vert ? T.w : T.h, Hl = vert ? T.h : T.w;
  const toG = (a, b) => n[1] === 1 ? [T.x + a, T.y + b] : n[1] === -1 ? [T.x + Wl - 1 - a, T.y + Hl - 1 - b] : n[0] === 1 ? [T.x + b, T.y + Wl - 1 - a] : [T.x + Hl - 1 - b, T.y + a];
  const toL = (x, y) => n[1] === 1 ? [x - T.x, y - T.y] : n[1] === -1 ? [T.x + Wl - 1 - x, T.y + Hl - 1 - y] : n[0] === 1 ? [T.y + Wl - 1 - y, x - T.x] : [y - T.y, T.x + Hl - 1 - x];
  const rectG = r => { if (!r) return null; const p = toG(r.a, r.b), q = toG(r.a + r.w - 1, r.b + r.h - 1); return { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(q[0] - p[0]) + 1, h: Math.abs(q[1] - p[1]) + 1 }; };
  return { Wl, Hl, toG, toL, rectG };
}
// Kapakan perustiedot: palvelusiipi (eteinen edessä) toisessa päädyssä; eteisen tuvan puoleinen sarake pidetään vapaana.
function tavernSpec(T, n, wingLeft) {
  const F = tavFrame(T, n), sw = 5, hd = F.Hl >= 10 ? 4 : 3, a0 = wingLeft ? 0 : F.Wl - sw;
  const hall = F.rectG({ a: a0, b: F.Hl - hd, w: sw, h: hd }), ia = wingLeft ? sw - 1 : F.Wl - sw, hallInner = [];
  for (let b = F.Hl - hd; b < F.Hl; b++) hallInner.push(F.toG(ia, b));
  return { tav: T, front: n, wingLeft, sw, hd, hall, hallInner };
}
// Kylän pohja: tiet ja kapakka tien varressa lähellä keskustaa, etuseinä tielle päin.
const villageCache = new Map();
function villagePlan(cols, rows, seed, density, shape) {
  const key = cols + 'x' + rows + ':' + seed + ':' + density + ':' + (shape || '');
  if (!villageCache.has(key)) { if (villageCache.size > 50) villageCache.clear(); villageCache.set(key, makeVillagePlan(cols, rows, seed, density, shape)); }
  return villageCache.get(key);
}
// Kapakan paikka tien varrella keskustan lähellä (kylä ja kaupunki); extraOk voi hylätä paikan.
function findTavernSpot(C, R, roads, roadDist, hub, tr, narrow, extraOk) {
  const lens = roads.map(r => r.pts.length), totLen = lens.reduce((a, b) => a + b, 0);
  const maxH = Math.floor(Math.min(C, R) * 0.3), maxW = Math.min(20, Math.floor(Math.max(C, R) * 0.4));
  for (const shrink of [0, 1, 2, 3]) {
    const h0 = tr.ri(8, 10), f0 = tr.rf(1.8, 2.1);
    const Hl = clamp(h0 + (narrow ? 4 : 0) - shrink, 6, maxH), Wl = narrow ? clamp(Math.round(Hl * (f0 - 1.1)) - shrink, 10, 11) : clamp(Math.round(Hl * f0) - shrink, 10, maxW);
    let best = null;
    for (let at = 0; at < 500; at++) {
      let x = tr.f() * totLen, ri = 0; while (x >= lens[ri]) x -= lens[ri++];
      const pts = roads[ri].pts, i = clamp(Math.floor(x), 1, pts.length - 2), p = pts[i];
      const tx = pts[i + 1][0] - pts[i - 1][0], ty = pts[i + 1][1] - pts[i - 1][1], tl = Math.hypot(tx, ty) || 1;
      const side = tr.f() < 0.5 ? -1 : 1, nx = -ty / tl * side, ny = tx / tl * side, horiz = Math.abs(tx) >= Math.abs(ty);
      const W = horiz ? Wl : Hl, H = horiz ? Hl : Wl, set = roads[ri].hw + tr.rf(1.2, 2.2) + Hl / 2;
      const T = { x: Math.round(p[0] + nx * set - W / 2), y: Math.round(p[1] + ny * set - H / 2), w: W, h: H };
      if (T.x < 2.5 || T.y < 2.5 || T.x + W > C - 2.5 || T.y + H > R - 2.5) continue;
      const n = horiz ? [0, ny > 0 ? -1 : 1] : [nx > 0 ? -1 : 1, 0];
      let ok = true;
      for (let k = 0; k <= 24 && ok; k++) { const fx = T.x - 0.9 + (W + 1.8) * k / 24, fy = T.y - 0.9 + (H + 1.8) * k / 24;
        for (const [qx, qy] of [[fx, T.y - 0.9], [fx, T.y + H + 0.9], [T.x - 0.9, fy], [T.x + W + 0.9, fy]]) if (roadDist(qx, qy) <= 0) { ok = false; break; } }
      if (!ok || (extraOk && !extraOk(T))) continue;
      // Etuseinän edessä tie (enintään ~3 ruudun päässä)
      const fcx = T.x + W / 2 + n[0] * (W / 2 + 1), fcy = T.y + H / 2 + n[1] * (H / 2 + 1);
      if (roadDist(fcx, fcy) > 2.2) continue;
      const score = Math.hypot(T.x + W / 2 - hub[0], T.y + H / 2 - hub[1]) + tr.f() * 3;
      if (!best || score < best.score) best = { T, n, score };
    }
    if (best) return tavernSpec(best.T, best.n, tr.f() < 0.5);
  }
  return null;
}
function makeVillagePlan(C, R, seed, density, shape) {
  const narrow = tavernNarrow(shape, seed);
  const vr = makeRng((seed ^ 0x7111a6e) >>> 0), { roads, hub } = villageRoads(C, R, vr, [], density);
  const roadDist = (x, y) => { let d = Infinity; for (const r of roads) d = Math.min(d, polyDist(r.pts, x, y) - r.hw); return d; };
  const spot = findTavernSpot(C, R, roads, roadDist, hub, makeRng((seed ^ 0x2b7e5) >>> 0), narrow);
  if (spot) return { roads, hub, narrow, ...spot };
  return { roads, hub, tav: null };
}
// ---------- Kartano ----------
// Muurin ympäröimä tila: päärakennus (kapakan pohjalla: eteinen portaineen, sali, keittiö, varasto, kirjasto tai ruokasali),
// etupiha ajoteineen, puutarha takana, ulkorakennukset. Kerrokset (yläkerta, ullakko, kellari) kuten kapakassa.
const mansionCache = new Map();
function mansionPlan(cols, rows, seed) {
  const key = cols + 'x' + rows + ':' + seed;
  if (!mansionCache.has(key)) { if (mansionCache.size > 50) mansionCache.clear(); mansionCache.set(key, makeMansionPlan(cols, rows, seed)); }
  return mansionCache.get(key);
}
function makeMansionPlan(C, R, seed) {
  const r = makeRng((seed ^ 0x3a4510) >>> 0);
  // Paikallinen koordinaatisto: a pitkin julkisivua, b syvyys; etuseinä +b-suuntaan.
  const xFace = R > C * 1.1 ? true : r.f() < 0.15, n = xFace ? [r.f() < 0.5 ? -1 : 1, 0] : [0, r.f() < 0.5 ? -1 : 1];
  const L = xFace ? R : C, D = xFace ? C : R;
  const P = (a, b) => n[1] === 1 ? [a, b] : n[1] === -1 ? [a, D - b] : n[0] === 1 ? [b, a] : [D - b, a];
  const RG = q => n[1] === 1 ? { x: q.a, y: q.b, w: q.w, h: q.h } : n[1] === -1 ? { x: q.a, y: D - q.b - q.h, w: q.w, h: q.h } : n[0] === 1 ? { x: q.b, y: q.a, w: q.h, h: q.w } : { x: D - q.b - q.h, y: q.a, w: q.h, h: q.w };
  for (const shrink of [0, 1, 2, 3, 4, 5, 6]) {
    const Hl = clamp(r.ri(10, 12) + (D >= 50 ? 2 : 0) - shrink, 7, Math.floor(D * 0.42)), Wl = clamp(Math.round(Hl * r.rf(1.8, 2.1)) - shrink, 11, Math.min(D >= 50 ? 30 : 26, Math.floor(L * 0.55)));
    const mf = clamp(Math.round(D * 0.18) - (shrink >> 1), 4, 9), mb = clamp(Math.round(D * 0.12) - (shrink >> 1), 3, 6), ms = clamp(Math.round(L * 0.13) - (shrink >> 1), 3, 10);
    const depth = mb + Hl + mf + 1, width = Wl + 2 * ms + 1;
    if (depth > D - 4 || width > L - 4) continue;
    const ea = 2 + Math.round((L - 4 - width) * r.rf(0.3, 0.7)), eb = 2 + Math.round((D - 4 - depth) * r.rf(0.15, 0.45));
    const E = { a: ea, b: eb, w: width, h: depth }, T = { a: ea + ms, b: eb + 1 + mb, w: Wl, h: Hl };
    const fy = T.b + Hl, ga = T.a + Wl / 2 + (r.f() < 0.5 ? -1 : 1) * r.ri(0, 2) * 0.5, gb = E.b + E.h;
    // Ajotie: kartan reunasta portille ja etupihan poikki; julkisivun edessä pihatie koko talon leveydeltä.
    const out = wavyRoad(r, P(ga + r.rf(-3, 3), D + 1.5), P(ga, gb + 1), 1.2);
    const drive = { pts: [...out, P(ga, gb - 0.5), P(ga, fy + 1.7)], hw: 1 };
    const court = { pts: [P(T.a - 0.4, fy + 1.7), P(T.a + Wl + 0.4, fy + 1.7)], hw: 0.9 };
    const Tg = RG(T), Eg = RG(E), gp = P(ga, gb);
    return { ...tavernSpec(Tg, n, r.f() < 0.5), roads: [drive, court], hub: P(ga, fy + 1.7), estate: Eg, gate: { x: gp[0], y: gp[1], nx: n[0], ny: n[1], hw: 1.1 }, mansion: true,
      local: { n, L, D, E, T, mb, mf, ms }, P, RG };
  }
  return { roads: [], hub: [C / 2, R / 2], tav: null, mansion: true };
}
function genMansion(m, rng, opt) {
  const C = m.cols, R = m.rows, BT = 0.3, WT = 0.55, anchors = opt.anchors || [];
  const MP = opt.mansion || mansionPlan(C, R, opt.seed);
  m.mansionCommons = makeRng((opt.stairSeed ?? opt.seed) ^ 0x5c0a1).f() < 0.5 ? 'library' : 'dining';
  if (MP.tav && (opt.part === 'upper' || opt.part === 'attic')) return genTavernUpper(m, rng, { ...opt, village: MP, innRooms: 'private', hasAttic: false });
  if (MP.tav && opt.part === 'cellar') return genTavernCellar(m, rng, { ...opt, village: MP });
  m.outside = 'ground'; m.village = true; m.mansion = true;
  const mr = makeRng((opt.seed ^ 0x3a4511) >>> 0);
  const roads = MP.roads.map(r => ({ pts: r.pts.map(p => p.slice()), hw: r.hw })), hub = MP.hub.slice();
  m.roads = roads;
  const roadDist = (x, y) => { let d = Infinity; for (const r of roads) d = Math.min(d, polyDist(r.pts, x, y) - r.hw); return d; };
  m.roadDist = roadDist; m.streamDist = null;
  const E = MP.estate, T = MP.tav, houses = [];
  const overlaps = (b, o, gap) => b.x < o.x + o.w + gap && o.x < b.x + b.w + gap && b.y < o.y + o.h + gap && o.y < b.y + b.h + gap;
  if (T) houses.push({ ...T, tavern: true });
  // Muun kerroksen portaat päärakennuksen ulkopuolella: pieni ulkorakennus niiden ympärille
  for (const s of anchors) {
    if (T && inRectC(T, s.x, s.y)) continue;
    const b = { x: s.x - 1, y: s.y - 1, w: Math.max(4, s.w + 2), h: Math.max(3, s.h + 2), out: 'store' };
    const o = houses.find(h => overlaps(b, h, 1.5));
    if (o) { const x1 = Math.max(o.x + o.w, b.x + b.w), y1 = Math.max(o.y + o.h, b.y + b.h); o.x = Math.min(o.x, b.x); o.y = Math.min(o.y, b.y); o.w = x1 - o.x; o.h = y1 - o.y; } else houses.push(b);
  }
  // Ulkorakennukset muurin sisälle (talli, vaunuvaja, palvelijoiden mökki); eivät ajotielle eivätkä päärakennuksen viereen
  const inner = E ? { x: E.x + WT / 2 + 1, y: E.y + WT / 2 + 1, w: E.w - WT - 2, h: E.h - WT - 2 } : { x: 2, y: 2, w: C - 4, h: R - 4 };
  const edgeOk = b => { for (let k = 0; k <= 16; k++) { const fx = b.x - 0.8 + (b.w + 1.6) * k / 16, fy = b.y - 0.8 + (b.h + 1.6) * k / 16;
    for (const [x, y] of [[fx, b.y - 0.8], [fx, b.y + b.h + 0.8], [b.x - 0.8, fy], [b.x + b.w + 0.8, fy]]) if (roadDist(x, y) < 0.2) return false; } return true; };
  const kinds = ['stable', 'cottage', 'store'], nOut = opt.density < 1 ? lowMin(2, opt.density) : clamp(Math.round(E ? E.w * E.h / 260 : 2), 1, 3);   // tiheys 0: vain päärakennus
  for (let k = 0; k < nOut; k++) {
    let best = null;
    for (let at = 0; at < 300; at++) {
      const big = kinds[k] === 'stable' && at < 200, W = big ? mr.ri(6, 8) : mr.ri(4, 6), H = big ? mr.ri(4, 5) : mr.ri(3, 4), rot = mr.f() < 0.5;
      const b = { x: Math.round(mr.rf(inner.x, inner.x + inner.w - (rot ? H : W))), y: Math.round(mr.rf(inner.y, inner.y + inner.h - (rot ? W : H))), w: rot ? H : W, h: rot ? W : H, out: kinds[k] };
      if (b.x < inner.x - 0.01 || b.y < inner.y - 0.01 || b.x + b.w > inner.x + inner.w + 0.01 || b.y + b.h > inner.y + inner.h + 0.01) continue;
      if (houses.some(o => overlaps(b, o, o.tavern ? 2.5 : 2)) || !edgeOk(b) || anchors.some(s => overlaps(b, s, 1))) continue;
      // Suositaan sivuja ja takapihaa (kauempana etupihan keskeltä)
      const score = -Math.hypot(b.x + b.w / 2 - hub[0], b.y + b.h / 2 - hub[1]) + mr.f() * 3;
      if (!best || score < best.score) best = { b, score };
    }
    if (best) houses.push(best.b);
  }
  // Ruudukko: talot nopeasti; muuri tilan ympäri (portti ajotien kohdalla)
  const cellH = new Int16Array(C * R).fill(-1);
  houses.forEach((b, hi) => { for (let j = Math.floor(b.y - 1); j <= b.y + b.h; j++) for (let i = Math.floor(b.x - 1); i <= b.x + b.w; i++) if (inb(m, i, j)) cellH[j * C + i] = hi; });
  const wallAt = (u, v) => { if (!E) return false; const dx = Math.max(E.x - u, u - E.x - E.w), dy = Math.max(E.y - v, v - E.y - E.h), d = dx > 0 || dy > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) : Math.max(dx, dy); return Math.abs(d) < WT / 2; };
  m.classify = (u, v) => {
    const i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i >= C || j >= R) return M_GROUND;
    const hi = cellH[j * C + i];
    if (hi >= 0) { const b = houses[hi];
      if (u >= b.x && u < b.x + b.w && v >= b.y && v < b.y + b.h) return 1;
      if (u > b.x - BT && u < b.x + b.w + BT && v > b.y - BT && v < b.y + b.h + BT) return M_MASONRY; }
    return wallAt(u, v) ? M_MASONRY : M_GROUND;
  };
  fillGrid(m);
  placeAnchors(m, anchors);
  if (MP.gate) { const G = MP.gate; m.openings.push({ x: G.x, y: G.y, nx: G.nx, ny: G.ny, hw: G.hw, hd: WT / 2 + 0.05, kind: 'gate' });
    for (const s of [-1, 1]) { const x = G.x + G.nx * 0.7 - G.ny * s * (G.hw + 0.55), y = G.y + G.ny * 0.7 + G.nx * s * (G.hw + 0.55); m.features.push({ kind: 'lantern', x, y }); m.lights.push({ kind: 'lantern', x, y }); } }
  if (T) tavernGround(m, rng, opt, MP, BT);
  houseInteriors(m, rng, opt, houses.filter(b => !b.tavern), BT, roadDist);
  const nearHouse = (x, y, pad) => houses.some(b => x > b.x - pad && x < b.x + b.w + pad && y > b.y - pad && y < b.y + b.h + pad);
  const inEstate = (x, y, pad) => !E || (x > E.x + pad && x < E.x + E.w - pad && y > E.y + pad && y < E.y + E.h - pad);
  const nearWall = (x, y, pad) => E && !inEstate(x, y, pad) && (x > E.x - pad && x < E.x + E.w + pad && y > E.y - pad && y < E.y + E.h + pad);
  // Etupihan kaivo (suihkulähde) ajotien sivuun
  for (let at = 0; at < 200; at++) {
    const x = hub[0] + mr.rf(-6, 6), y = hub[1] + mr.rf(-4, 4), rd = roadDist(x, y);
    if (rd < 0.9 || rd > 2.8 || nearHouse(x, y, 1.6) || !inEstate(x, y, 1.6)) continue;
    m.features.push({ kind: 'well', x, y }); m.well = [x, y]; break;
  }
  const trees = [], ok = (x, y, r, inside) => x > r * 0.5 && y > r * 0.5 && x < C - r * 0.5 && y < R - r * 0.5 && roadDist(x, y) > r + 0.3 && !nearHouse(x, y, r + 0.8) &&
    !nearWall(x, y, r + 0.4) && (inside === undefined || inEstate(x, y, r + 0.4) === inside) && !(m.well && Math.hypot(x - m.well[0], y - m.well[1]) < r + 1.6) && !trees.some(t => Math.hypot(t.x - x, t.y - y) < (t.r + r) * 0.85);
  // Puutarha talon takana: hedelmäpuurivit
  if (MP.local) {
    const { E: El, T: Tl, mb } = MP.local, sp = mr.pick([1.8, 2, 2.2]);
    for (let a = El.a + 1.6; a < El.a + El.w - 1.4; a += sp) for (let b = El.b + 1.4; b < Tl.b - 0.9; b += sp) {
      const [x, y] = MP.P(a, b), r = mr.rf(0.6, 0.75); if (mb >= 3 && ok(x, y, r * 0.8, true)) trees.push({ x, y, r, s: mr.ri(1, 1e6), fruit: true });
    }
    // Lehtokuja ajotien varteen muurin ulkopuolelle
    const dr = roads[0].pts;
    for (let k = 0; k < dr.length - 1; k++) for (let q = 0; q < 2; q++) {
      const [x0, y0] = dr[k], [x1, y1] = dr[k + 1], t = q / 2, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, l = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / l, ny = (x1 - x0) / l;
      for (const s of [-1, 1]) { const r = mr.rf(0.75, 0.95), tx = x + nx * s * 2.4, ty = y + ny * s * 2.4; if (ok(tx, ty, r * 0.7, false)) trees.push({ x: tx, y: ty, r, s: mr.ri(1, 1e6) }); }
    }
  }
  // Yksittäisiä puita nurmelle muurin sisällä ja ryhmiä muurin ulkopuolella
  const nT = Math.round(C * R / 45 * mr.rf(0.7, 1.2));
  for (let at = 0; at < nT * 10 && trees.length < nT + 30; at++) {
    const r = mr.rf(0.7, 1.3), x = mr.rf(1, C - 1), y = mr.rf(1, R - 1), inside = inEstate(x, y, 0);
    if (inside && mr.f() < 0.75) continue;
    if (ok(x, y, r, inside)) trees.push({ x, y, r, s: mr.ri(1, 1e6) });
  }
  m.trees = trees; m.fields = []; m.fences = []; m.fenceRects = [];
  m.houses = houses.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h, inn: false, tavern: !!b.tavern, mill: false, out: b.out }));
  for (const o of m.openings) if (o.kind === 'door') openPassage(m, o);
  const e = roads[0]?.pts[0] ?? [C / 2, R - 1];
  m.entrance = [clamp(Math.floor(e[0]), 0, C - 1), clamp(Math.floor(e[1]), 0, R - 1)];
  numberLabels(m, m.entrance);
}
// ---------- Majatalo tien varrella ----------
// Kapakan pohja (kerrokset kuten kylässä) valtatien varrella: piha talon ja tien välissä, talli pihan sivulla, paja tai vaja toisella.
// roadside = avoin piha, court = muurattu piha porttineen, crossroads = tienristeys viittoineen.
const INN_SHAPES = { roadside: 2, court: 2, crossroads: 1 };
const innCache = new Map();
function innPlan(cols, rows, seed, shape, tavernShape) {
  const s = resolveChoice(shape, INN_SHAPES, seed, 0x1221), key = [cols, rows, seed, s, tavernShape || ''].join(':');
  if (!innCache.has(key)) { if (innCache.size > 50) innCache.clear(); innCache.set(key, makeInnPlan(cols, rows, seed, s, tavernNarrow(tavernShape, seed))); }
  return innCache.get(key);
}
function makeInnPlan(C, R, seed, shape, narrow) {
  const r = makeRng((seed ^ 0x1229a7) >>> 0), turn = r.f() < 0.15, xFace = R > C * 1.1 || (turn && Math.min(C, R) >= 40), n = xFace ? [r.f() < 0.5 ? -1 : 1, 0] : [0, r.f() < 0.5 ? -1 : 1];
  const L = xFace ? R : C, D = xFace ? C : R, court = shape === 'court';
  const P = (a, b) => n[1] === 1 ? [a, b] : n[1] === -1 ? [a, D - b] : n[0] === 1 ? [b, a] : [D - b, a];
  const RG = q => n[1] === 1 ? { x: q.a, y: q.b, w: q.w, h: q.h } : n[1] === -1 ? { x: q.a, y: D - q.b - q.h, w: q.w, h: q.h } : n[0] === 1 ? { x: q.b, y: q.a, w: q.h, h: q.w } : { x: D - q.b - q.h, y: q.a, w: q.h, h: q.w };
  const wingLeft = r.f() < 0.5, left = r.f() < 0.5, f0 = r.rf(1.7, 2), h0 = r.ri(9, 11), ta = r.rf(0.35, 0.65), tb = r.rf(0.25, 0.6), ro = [r.rf(-2.5, 2.5), r.rf(-2.5, 2.5)], rs = r.ri(1, 1e9);
  for (let shrink = 0; shrink < 9; shrink++) {
    const Hl = clamp(h0 + (narrow ? 2 : 0) - shrink, 6, Math.floor(D * 0.34)), Wl = narrow ? clamp(Math.round(Hl * (f0 - 0.9)) - shrink, 10, 11) : clamp(Math.round(Hl * f0) - shrink, 10, Math.min(22, Math.floor(L * 0.42)));
    const yd = clamp(Math.round(D * 0.2) - (shrink >> 1), 5, 8), hw = 1.3, back = court ? 3 : 2, sw = shrink > 3 ? 4 : 5, gap = 2, side = sw + gap + (court ? 2 : 0), other = shape === 'crossroads' ? 5 : side;
    const width = Wl + side + other, depth = back + Hl + yd + (court ? 1.2 : 0) + hw * 2;
    if (width > L - 4 || depth > D - 6) continue;
    const a0 = 2 + Math.round((L - 4 - width) * ta), b0 = 2 + Math.round((D - 6 - depth) * tb), T = { a: a0 + (left ? side : other), b: b0 + back, w: Wl, h: Hl }, fy = T.b + Hl;
    const stable = { a: left ? T.a - gap - sw : T.a + Wl + gap, b: fy - 2, w: sw, h: yd + 1 }, shed = { a: left ? T.a + Wl + gap : T.a - gap - sw, b: fy - 2, w: sw, h: 4 };
    const E = court ? { a: a0, b: b0, w: width, h: T.b + Hl + yd - b0 } : null, rb = fy + yd + (court ? 1.2 : 0) + hw, rr = makeRng(rs), x0 = a0 - 1, x1 = a0 + width + 1;
    const lim = b => clamp(b, rb - 2, D - 2.5), main = { pts: [...wavyRoad(rr, P(-1.5, lim(rb + ro[0])), P(x0, rb), 0.8), ...wavyRoad(rr, P(x1, rb), P(L + 1.5, lim(rb + ro[1])), 0.8)], hw };
    // Piha: leveä tallattu alue julkisivun edessä, josta ajotiet tielle
    const yh = (yd - (court ? 1.6 : 0.6)) / 2, yb = fy + 0.9 + yh, yard = { pts: [P(T.a + yh - 0.5, yb), P(T.a + Wl - yh + 0.5, yb)], hw: yh };
    const ga = court ? [T.a + Wl / 2 + rr.ri(-2, 2)] : Wl > 13 ? [T.a + 2.5, T.a + Wl - 2.5] : [T.a + Wl / 2], drives = ga.map(a => ({ pts: [P(a, rb), P(a, yb)], hw: 1.2 })), roads = [main, yard, ...drives];
    let cross = null;
    if (shape === 'crossroads') { const ca = left ? T.a + Wl + 3.4 : T.a - 3.4, e = [rr.rf(-3, 3), rr.rf(-3, 3)].map(v => clamp(ca + v, 2.5, L - 2.5)); cross = [ca, rb];
      // Tie pysyy suorana talon vierellä ja mutkittelee vasta tien toisella puolella
      roads.push({ pts: [P(ca, -1.5), P(ca, rb), ...wavyRoad(rr, P(ca, rb + 1.5), P(e[1], D + 1.5), 0.6)], hw: 1.1 }); }
    const gp = court ? P(ga[0], E.b + E.h) : null;
    return { ...tavernSpec(RG(T), n, wingLeft), roads, hub: P(T.a + Wl / 2, yb), estate: E ? RG(E) : null, gate: gp ? { x: gp[0], y: gp[1], nx: n[0], ny: n[1], hw: 1.1 } : null, inn: shape, narrow, P, RG, yard: { a: T.a, b: fy, w: Wl, h: yd },
      built: [{ ...RG(stable), out: 'stable' }, ...(shape === 'crossroads' ? [] : [{ ...RG(shed), out: rr.f() < 0.5 ? 'smithy' : 'store' }])], cross: cross ? P(...cross) : null, n, mouth: P(ga[0], rb - hw), L, D };
  }
  return { roads: [{ pts: [[-1.5, R / 2], [C + 1.5, R / 2]], hw: 1.3 }], hub: [C / 2, R / 2], tav: null, inn: shape, built: [] };
}
function genInn(m, rng, opt) {
  const C = m.cols, R = m.rows, BT = 0.3, WT = 0.55, anchors = opt.anchors || [], IP = opt.inn || innPlan(C, R, opt.seed, opt.innShape, opt.tavernShape);
  if (IP.tav && (opt.part === 'upper' || opt.part === 'attic')) return genTavernUpper(m, rng, { ...opt, village: IP });
  if (IP.tav && opt.part === 'cellar') return genTavernCellar(m, rng, { ...opt, village: IP });
  m.outside = 'ground'; m.village = true; m.inn = IP.inn;
  const mr = makeRng((opt.seed ^ 0x1229a8) >>> 0), dens = opt.density ?? 3, roads = IP.roads.map(r => ({ pts: r.pts.map(p => p.slice()), hw: r.hw })), E = IP.estate, T = IP.tav, n = IP.n;
  const roadDist = (x, y) => { let d = Infinity; for (const r of roads) d = Math.min(d, polyDist(r.pts, x, y) - r.hw); return d; };
  m.roads = roads; m.roadDist = roadDist; m.streamDist = null;
  const houses = [], overlaps = (b, o, gap) => b.x < o.x + o.w + gap && o.x < b.x + b.w + gap && b.y < o.y + o.h + gap && o.y < b.y + b.h + gap;
  if (T) houses.push({ ...T, tavern: true, inn: true });
  // Tiheys 0: vain majatalo; tallista alkaen lisää rakennuksia
  const want = dens < 1 ? lowMin(IP.built.length, dens) : IP.built.length + clamp(Math.round((dens - 1) * C * R / 4200), 0, 4);
  for (const b of IP.built.slice(0, want)) houses.push({ ...b });
  // Muun kerroksen portaat talon ulkopuolella: pieni vaja niiden ympärille
  for (const s of anchors) if (!T || !inRectC(T, s.x, s.y)) houses.push({ x: s.x - 1, y: s.y - 1, w: Math.max(4, s.w + 2), h: Math.max(3, s.h + 2), out: 'store' });
  const ring = (b, pad) => { const q = []; for (let k = 0; k <= 16; k++) { const fx = b.x - pad + (b.w + 2 * pad) * k / 16, fy = b.y - pad + (b.h + 2 * pad) * k / 16; q.push([fx, b.y - pad], [fx, b.y + b.h + pad], [b.x - pad, fy], [b.x + b.w + pad, fy]); } return q; };
  const offWall = (b, pad) => !E || ring(b, 0).every(([x, y]) => Math.abs(rectSd(E, x, y)) > pad), inMap = b => b.x >= 2 && b.y >= 2 && b.x + b.w <= C - 2 && b.y + b.h <= R - 2;
  const extra = bagOf(mr, ['cottage', 'store', 'cottage', 'brewhouse']);
  for (let k = IP.built.length; k < want; k++) {
    let best = null; const kind = extra();
    for (let at = 0; at < 300; at++) {
      const W = mr.ri(4, 7), H = mr.ri(4, 5), rot = mr.f() < 0.5, b = { x: mr.ri(2, C - 9), y: mr.ri(2, R - 9), w: rot ? H : W, h: rot ? W : H, out: kind };
      if (!inMap(b) || houses.some(o => overlaps(b, o, 2)) || !offWall(b, 1.8) || ring(b, 0.8).some(([x, y]) => roadDist(x, y) < 0.3) || roadDist(b.x + b.w / 2, b.y + b.h / 2) < 0) continue;
      const score = Math.hypot(b.x + b.w / 2 - IP.hub[0], b.y + b.h / 2 - IP.hub[1]) + mr.f() * 8; if (!best || score < best.score) best = { b, score };
    }
    if (best) houses.push(best.b);
  }
  for (const b of houses) if (b.out === 'stable' || b.out === 'store') b.hall = true;   // yksi tila, ei tulisijaa
  const cellH = new Int16Array(C * R).fill(-1);
  houses.forEach((b, hi) => { for (let j = Math.floor(b.y - 1); j <= b.y + b.h; j++) for (let i = Math.floor(b.x - 1); i <= b.x + b.w; i++) if (inb(m, i, j)) cellH[j * C + i] = hi; });
  m.classify = (u, v) => {
    const i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i >= C || j >= R) return M_GROUND;
    const hi = cellH[j * C + i];
    if (hi >= 0) { const b = houses[hi];
      if (u >= b.x && u < b.x + b.w && v >= b.y && v < b.y + b.h) return 1;
      if (u > b.x - BT && u < b.x + b.w + BT && v > b.y - BT && v < b.y + b.h + BT) return M_MASONRY; }
    return E && Math.abs(rectSd(E, u, v)) < WT / 2 ? M_MASONRY : M_GROUND;
  };
  fillGrid(m);
  placeAnchors(m, anchors);
  const lamp = (x, y) => { m.features.push({ kind: 'lantern', x, y }); m.lights.push({ kind: 'lantern', x, y }); };
  if (IP.gate) { const G = IP.gate; m.openings.push({ x: G.x, y: G.y, nx: G.nx, ny: G.ny, hw: G.hw, hd: WT / 2 + 0.05, kind: 'gate' }); for (const s of [-1, 1]) lamp(G.x + G.nx * 0.7 - G.ny * s * (G.hw + 0.55), G.y + G.ny * 0.7 + G.nx * s * (G.hw + 0.55)); }
  if (T) tavernGround(m, rng, opt, IP, BT);
  // Ulkorakennusten ovet pihalle päin
  houseInteriors(m, rng, opt, houses.filter(b => !b.tavern), BT, (x, y) => Math.hypot(x - IP.hub[0], y - IP.hub[1]));
  const nearHouse = (x, y, pad) => houses.some(b => x > b.x - pad && x < b.x + b.w + pad && y > b.y - pad && y < b.y + b.h + pad), wallD = (x, y) => E ? Math.abs(rectSd(E, x, y)) : Infinity;
  const main = [roads[0], ...roads.slice(2)], travel = (x, y) => Math.min(...main.map(r => polyDist(r.pts, x, y) - r.hw));   // ajoväylät ilman pihaa
  const doors = m.openings.filter(o => o.kind !== 'window'), byDoor = (x, y, d) => doors.some(o => Math.hypot(o.x - x, o.y - y) < d), things = [];
  const clear = (x, y, r) => x > r + 0.6 && y > r + 0.6 && x < C - r - 0.6 && y < R - r - 0.6 && travel(x, y) > r + 0.1 && !nearHouse(x, y, r + 0.9) && wallD(x, y) > r + 0.9 && !byDoor(x, y, r + 1.7) && things.every(t => Math.hypot(t.x - x, t.y - y) > t.r + r + 0.9);
  const near = (list, tries, r, f, far = 1.6) => { for (let at = 0; at < tries; at++) { const a = mr.f() * TAU, d = at / tries * 9 + mr.f() * 2, x = list[0] + Math.cos(a) * d, y = list[1] + Math.sin(a) * d; if (polyDist(roads[1].pts, x, y) > roads[1].hw + far) continue; if (clear(x, y, r)) { things.push({ x, y, r }); f(x, y); return true; } } return false; };
  const prop = (kind, x, y, w, h, a) => m.features.push({ kind, prop: true, x, y, w, h, a, r: Math.hypot(w, h) / 2, s: mr.ri(1, 1e9) });
  if (IP.yard) {
    const Y = IP.yard, end = IP.P(Y.a + (mr.f() < 0.5 ? 1 : Y.w - 1), Y.b + Y.h / 2);
    near(end, 300, 0.7, (x, y) => { m.features.push({ kind: 'well', x, y }); m.well = [x, y]; });
    // Vaunuja pihalla; osa kuormasta vieressä
    const nW = mr.ri(1, 2) + (C > 50 ? 1 : 0), along = Math.atan2(n[1], n[0]);
    for (let k = 0; k < nW; k++) { const put = (x, y) => prop('wagon', x, y, 2.7, 1.5, along + (mr.f() < 0.6 ? 0 : Math.PI / 2) + mr.rf(-0.12, 0.12)); if (!near(IP.hub, 260, 1.5, put) && !k) near(IP.hub, 900, 1.5, put, 9); }
    for (let k = mr.ri(1, 3); k > 0; k--) near(IP.hub, 200, 0.45, (x, y) => prop('crate', x, y, 0.8, 0.8, mr.f() * 1.5));
  }
  // Tienviitta ajotien suulle tai risteykseen
  const sp = IP.cross ?? IP.mouth;
  if (sp) for (let at = 0; at < 300; at++) { const a = mr.f() * TAU, d = 1.5 + at / 60, x = sp[0] + Math.cos(a) * d, y = sp[1] + Math.sin(a) * d; if (roadDist(x, y) < 0.4 || nearHouse(x, y, 1) || wallD(x, y) < 1 || things.some(t => Math.hypot(t.x - x, t.y - y) < t.r + 0.8) || x < 1 || y < 1 || x > C - 1 || y > R - 1) continue; prop('signpost', x, y, 0.4, 0.4, mr.f() * TAU); things.push({ x, y, r: 0.4 }); break; }
  // Hevoshaka tallin lähelle ja kasvimaa: eivät tielle eivätkä rakennusten viereen
  m.fences = []; m.fenceRects = []; m.fields = [];
  const rects = [], spot = (w0, w1, h0, h1, from, tries = 400) => { let best = null; for (let at = 0; at < tries; at++) {
    const b = { x: mr.rf(1.5, C - 1.5 - w1), y: mr.rf(1.5, R - 1.5 - h1), w: mr.ri(w0, w1), h: mr.ri(h0, h1) }; if (mr.f() < 0.5) [b.w, b.h] = [b.h, b.w];
    if (b.x + b.w > C - 1.5 || b.y + b.h > R - 1.5 || rects.some(o => overlaps(b, o, 1.5)) || houses.some(o => overlaps(b, o, 1.6)) || !offWall(b, 1.2) || (E && overlaps(b, E, 0) && (b.x < E.x || b.y < E.y || b.x + b.w > E.x + E.w || b.y + b.h > E.y + E.h))) continue;
    if (things.some(t => t.x > b.x - t.r - 1 && t.x < b.x + b.w + t.r + 1 && t.y > b.y - t.r - 1 && t.y < b.y + b.h + t.r + 1) || byDoorRect(b)) continue;
    let ok = true; for (let y = b.y; y <= b.y + b.h + 0.01 && ok; y += b.h / 4) for (let x = b.x; x <= b.x + b.w + 0.01; x += b.w / 6) if (roadDist(x, y) < 0.8) { ok = false; break; } if (!ok) continue;
    const s = Math.hypot(b.x + b.w / 2 - from[0], b.y + b.h / 2 - from[1]) - b.w * b.h * 0.06; if (!best || s < best.s) best = { b, s }; } if (best) rects.push(best.b); return best?.b; };
  const byDoorRect = b => doors.some(o => o.x > b.x - 2 && o.x < b.x + b.w + 2 && o.y > b.y - 2 && o.y < b.y + b.h + 2), st = houses.find(b => b.out === 'stable');
  const pad = st && spot(6, 10, 5, 7, [st.x + st.w / 2, st.y + st.h / 2]);
  if (pad) { m.fenceRects.push(pad); const { x, y, w, h } = pad, x1 = x + w, y1 = y + h, dx = st.x + st.w / 2 - x - w / 2, dy = st.y + st.h / 2 - y - h / 2, sideK = Math.abs(dx) / w > Math.abs(dy) / h ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0;
    // Veräjä tallin puolelle
    [[x, y, x1, y], [x1, y, x1, y1], [x, y1, x1, y1], [x, y, x, y1]].forEach(([a, b, c, d], k) => { if (k !== sideK) { m.fences.push([a, b, c, d]); return; } const mx = (a + c) / 2, my = (b + d) / 2, ux = a === c ? 0 : 1, uy = 1 - ux; m.fences.push([a, b, mx - ux * 0.9, my - uy * 0.9], [mx + ux * 0.9, my + uy * 0.9, c, d]); }); m.paddock = true; }
  if (T && dens >= 1) { const g = spot(4, 7, 3, 4, [T.x + T.w / 2 - n[0] * (T.w / 2 + 3), T.y + T.h / 2 - n[1] * (T.h / 2 + 3)]); if (g) m.fields.push({ ...g, vert: mr.f() < 0.5 }); }
  const trees = [], nT = Math.round(C * R / 30 * mr.rf(0.8, 1.2));
  for (let at = 0; at < nT * 10 && trees.length < nT; at++) {
    const r = mr.rf(0.7, 1.3), x = mr.rf(1, C - 1), y = mr.rf(1, R - 1); if (E && rectSd(E, x, y) < 0 && mr.f() < 0.85) continue;
    if (roadDist(x, y) < r + 0.4 || nearHouse(x, y, r + 0.9) || wallD(x, y) < r + 0.5 || byDoor(x, y, r + 1.6) || things.some(t => Math.hypot(t.x - x, t.y - y) < t.r + r + 0.5) || rects.some(b => x > b.x - r - 0.3 && x < b.x + b.w + r + 0.3 && y > b.y - r - 0.3 && y < b.y + b.h + r + 0.3) || trees.some(t => Math.hypot(t.x - x, t.y - y) < (t.r + r) * 0.85)) continue;
    trees.push({ x, y, r, s: mr.ri(1, 1e6) });
  }
  m.trees = trees;
  m.houses = houses.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h, inn: !!b.inn, tavern: !!b.tavern, mill: false, out: b.out }));
  for (const o of m.openings) if (o.kind === 'door') openPassage(m, o);
  const e = roads[0].pts[0]; m.entrance = [clamp(Math.floor(e[0]), 0, C - 1), clamp(Math.floor(e[1]), 0, R - 1)];
  numberLabels(m, m.entrance);
}
// ---------- Linna ----------
// Asuinlinna: suorakaiteen muotoinen muuri kulmatorneineen ja porttitorneineen, päälinna (kapakan pohjalla:
// eteinen portaineen, valtaistuinsali, ruokasali, keittiö, varasto) takamuuria vasten, kappeli ja palvelusiipi sivumuureja
// vasten, linnanpiha kaivoineen. Yläkerrassa herran kamarit, muurinharja ja tornien katot; kellarissa tyrmä.
const castleCache = new Map();
// moat: 'none' | 'moat' | 'random' (vallihauta; satunnainen omalla arvallaan, joten vanhat linnat pysyvät ennallaan)
// keep: 'rect' | 'L' | 'random' (L-muotoinen päälinna: siipi päälinnan päästä pihalle; satunnainen omalla arvallaan)
function castlePlan(cols, rows, seed, moat = 'none', keep = 'rect') {
  const want = moat === 'moat' || (moat === 'random' && makeRng((seed ^ 0x30a7f1) >>> 0).f() < 0.5);
  const wantL = keep === 'L' || (keep === 'random' && makeRng((seed ^ 0x1ce11) >>> 0).f() < 0.5);
  const key = cols + 'x' + rows + ':' + seed + (want ? ':m' : '') + (wantL ? ':L' : '');
  if (!castleCache.has(key)) { if (castleCache.size > 50) castleCache.clear(); { const mp = want ? makeCastlePlan(cols, rows, seed, true, wantL) : null; castleCache.set(key, mp?.tav ? mp : makeCastlePlan(cols, rows, seed, false, wantL)); } }
  return castleCache.get(key);
}
const castleMoatOf = f => f?.moat ?? 'none';
const castleKeepOf = f => f?.castleKeep ?? 'rect';
const rectSd = (E, u, v) => { const dx = Math.max(E.x - u, u - E.x - E.w), dy = Math.max(E.y - v, v - E.y - E.h); return dx > 0 || dy > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) : Math.max(dx, dy); };
function makeCastlePlan(C, R, seed, moat = false, lwing = false) {
  const r = makeRng((seed ^ 0xca571e) >>> 0);
  const xFace = R > C * 1.1 ? true : r.f() < 0.15 && Math.min(C, R) >= 40, n = xFace ? [r.f() < 0.5 ? -1 : 1, 0] : [0, r.f() < 0.5 ? -1 : 1];
  const L = xFace ? R : C, D = xFace ? C : R;
  const P = (a, b) => n[1] === 1 ? [a, b] : n[1] === -1 ? [a, D - b] : n[0] === 1 ? [b, a] : [D - b, a];
  const RG = q => n[1] === 1 ? { x: q.a, y: q.b, w: q.w, h: q.h } : n[1] === -1 ? { x: q.a, y: D - q.b - q.h, w: q.w, h: q.h } : n[0] === 1 ? { x: q.b, y: q.a, w: q.h, h: q.w } : { x: D - q.b - q.h, y: q.a, w: q.h, h: q.w };
  const WT = 2, tShape = r.f() < 0.6 ? 'round' : 'square', wingLeft = r.f() < 0.5, chapelLeft = r.f() < 0.5;
  for (const shrink of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const Ew = clamp(Math.round(L * 0.68) - shrink * 2, 22, 56), Eh = clamp(Math.round(D * 0.68) - shrink * 2, 19, 42);
    if (Ew > L - 6 || Eh > D - 7) continue;
    const ea = Math.round((L - Ew) / 2 + r.rf(-1.5, 1.5)), eb0 = 3 + Math.round((D - 7 - Eh) * r.rf(0.2, 0.5));
    const TR = clamp(Math.round(Math.min(Ew, Eh) * 1.1) / 10, 2.6, 3.4);
    // Vallihauta: kaista muurin ympäri tornien ulkopuolella (keskiviiva etäisyydellä md muurin keskilinjasta)
    const mhw = 1.1, md = TR + 0.9 + mhw, mreq = md + mhw + 0.6;
    const eb = moat ? Math.max(eb0, Math.ceil(mreq)) : eb0;
    if (moat && (ea < mreq || L - ea - Ew < mreq || eb + Eh > D - mreq)) continue;
    const E = { a: ea, b: eb, w: Ew, h: Eh };
    const mk = (a, b) => { const [x, y] = P(a, b); return { shape: tShape, cx: x, cy: y, R: TR, ri: TR - 0.85, t: 0.85 }; };
    const ga = Math.round(E.a + E.w / 2), gb = E.b + E.h, ghw = 1.2;
    const inB = Math.ceil(E.b + WT / 2), inA0 = Math.ceil(E.a + WT / 2 + TR + 0.6), inA1 = Math.floor(E.a + E.w - WT / 2 - TR - 0.6);
    const Hl = clamp(Math.round(Eh * 0.36), 8, 11), Wl = Math.min(inA1 - inA0, 30), frontIn = Math.floor(gb - WT / 2);
    const T = { a: Math.round(E.a + (E.w - Wl) / 2), b: inB, w: Wl, h: Hl }, courtB = T.b + Hl;
    if (Wl < 12 || frontIn - courtB < 9) continue;
    // Kappeli ja palvelusiipi sivumuureja vasten (jos piha jää riittävän leveäksi)
    const sb0 = courtB + 1, sb1 = Math.floor(gb - TR - 0.8), sw = clamp(Math.round(Ew * 0.15), 5, 7), side = [];
    if (sb1 - sb0 >= 6 && Ew - WT - 2 * sw >= 10) {
      const lA = Math.ceil(E.a + WT / 2), rA = Math.floor(E.a + E.w - WT / 2) - sw;
      side.push({ a: chapelLeft ? lA : rA, b: sb0, w: sw, h: Math.min(sb1 - sb0, 10), out: 'chapel' });
      side.push({ a: chapelLeft ? rA : lA, b: sb0, w: sw, h: Math.min(sb1 - sb0, 14), out: 'service' });
    }
    // L-muotoinen päälinna: siipi päälinnan toisesta päästä pihalle; korvaa sen puolen sivurakennuksen ja ottaa sen tehtävän.
    let wing = null;
    if (lwing) {
      const wr = makeRng((seed ^ 0x51de11) >>> 0), left = wr.f() < 0.5, ww = clamp(Math.round(Wl * 0.3), 5, 7), wh = Math.min(sb1 - courtB, frontIn - courtB - 4, 12);
      const wa = left ? T.a : T.a + T.w - ww;
      if (wh >= 6 && Wl / 2 - ww >= 2.5) {
        const repl = side.findIndex(q => (q.a < E.a + E.w / 2) === left), out = repl >= 0 ? side[repl].out : 'service';
        if (repl >= 0) side.splice(repl, 1);
        wing = { a: wa, b: courtB, w: ww, h: wh, out, join: { a: wa, b: courtB - 0.3, w: ww, h: 0.6 }, door: [wa + ww / 2, courtB] };
      }
    }
    const towers = [[E.a, E.b], [E.a + E.w, E.b], [E.a, gb], [E.a + E.w, gb], [ga - ghw - TR * 0.9, gb], [ga + ghw + TR * 0.9, gb]].map(([a, b]) => mk(a, b));
    // Vallihaudan yli tie kulkee suoraan portille (nostosilta kohtisuoraan muuria vastaan)
    const out = moat ? [...wavyRoad(r, P(ga + r.rf(-3, 3), D + 1.5), P(ga, gb + md + mhw + 1.6), 1.2), P(ga, gb + WT / 2 + 0.8)]
      : wavyRoad(r, P(ga + r.rf(-3, 3), D + 1.5), P(ga, gb + WT / 2 + 0.8), 1.2);
    const roads = [{ pts: [...out, P(ga, gb), P(ga, courtB + 1.8)], hw: 1 }];
    const Eg = RG(E), gp = P(ga, gb), cc = P(E.a + E.w / 2, (courtB + frontIn) / 2);
    // Vallihaudan keskiviiva: pyöristetty suorakaide alkaen portin edestä (sauma jää sillan alle)
    let moatLine = null;
    if (moat) {
      const pts = [], A0 = E.a, A1 = E.a + E.w, B0 = E.b, B1 = gb, st = 0.5;
      const seg = (x0, y0, x1, y1) => { const n2 = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / st)); for (let k = 0; k < n2; k++) pts.push(P(x0 + (x1 - x0) * k / n2, y0 + (y1 - y0) * k / n2)); };
      const arc = (cx, cy, a0) => { for (let k = 0; k < 8; k++) { const a = a0 + k / 8 * Math.PI / 2; pts.push(P(cx + Math.cos(a) * md, cy + Math.sin(a) * md)); } };
      seg(ga, B1 + md, A0, B1 + md); arc(A0, B1, Math.PI / 2);
      seg(A0 - md, B1, A0 - md, B0); arc(A0, B0, Math.PI);
      seg(A0, B0 - md, A1, B0 - md); arc(A1, B0, Math.PI * 1.5);
      seg(A1 + md, B0, A1 + md, B1); arc(A1, B1, 0);
      seg(A1, B1 + md, ga, B1 + md); pts.push(P(ga, B1 + md));
      moatLine = { pts, hw: mhw };
    }
    return { ...tavernSpec(RG(T), n, wingLeft), roads, hub: cc, castle: true, E: Eg, WT, towers, cx: Eg.x + Eg.w / 2, cy: Eg.y + Eg.h / 2, moat: moatLine,
      side: [...side.map(s => ({ ...RG(s), out: s.out })), ...(wing ? [{ ...RG(wing), out: wing.out, wing: true, join: RG(wing.join),
        joinDoor: (() => { const [x, y] = P(...wing.door), [x2, y2] = P(wing.door[0], wing.door[1] + 1); return { x, y, nx: x2 - x, ny: y2 - y }; })() }] : [])], gate: { x: gp[0], y: gp[1], nx: n[0], ny: n[1], hw: ghw } };
  }
  return { roads: [], hub: [C / 2, R / 2], tav: null, castle: true, towers: [], side: [] };
}
// Muurinharja ja tornien katot (linnan yläkerros): kulkukaista muurin päällä, kaide molemmin puolin
function castleWalkClassify(CP) {
  const PT = 0.3, wt = CP.WT / 2;
  return (u, v) => {
    let ring = false;
    for (const T of CP.towers) { if (Math.abs(u - T.cx) > T.R + 0.1 || Math.abs(v - T.cy) > T.R + 0.1) continue; const d = towerDist(T, u, v); if (d < T.R - PT) return 1; if (d < T.R) ring = true; }
    const sd = Math.abs(rectSd(CP.E, u, v));
    if (sd < wt - PT) return 1;
    return ring || sd < wt ? M_MASONRY : M_AIR;
  };
}
// Päälinnan yläkerrasta ovi muurinharjalle: päälinnan seinässä kohta, jonka takana on harjan lattia.
function castleWalkDoor(m, CP) {
  const T = CP.tav, C = m.cols, walk = castleWalkClassify(CP), hw = 0.5;
  const inT = (x, y) => x > T.x - 0.35 && x < T.x + T.w + 0.35 && y > T.y - 0.35 && y < T.y + T.h + 0.35;
  const cellAt = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return inb(m, i, j) ? j * C + i : -1; };
  const stairAt = (x, y) => m.stairs.some(st => x > st.x - 0.5 && x < st.x + st.w + 0.5 && y > st.y - 0.5 && y < st.y + st.h + 0.5);
  const sides = [[0, -1, T.x, T.y, T.w], [0, 1, T.x, T.y + T.h, T.w], [-1, 0, T.x, T.y, T.h], [1, 0, T.x + T.w, T.y, T.h]];
  let best = null;
  for (const [nx, ny, x0, y0, len] of sides) for (let t = 1.5; t <= len - 1.5; t += 0.5) {
    const ex = x0 + (nx ? 0 : t), ey = y0 + (ny ? 0 : t), lat = [-hw, 0, hw];
    let reach = 0, ok = true;
    for (const q of lat) {
      const ix = ex - nx * 0.5 - ny * q, iy = ey - ny * 0.5 + nx * q, ci = cellAt(ix, iy);
      if (ci < 0 || m.grid[ci] !== BUILT || m.room[ci] < 0 || stairAt(ix, iy)) { ok = false; break; }
      let f = 0; for (let d = 0.15; d <= 2.2; d += 0.1) { const px = ex + nx * d - ny * q, py = ey + ny * d + nx * q; if (!inT(px, py) && walk(px, py) === 1) { f = d; break; } }
      if (!f) { ok = false; break; }
      const ci2 = cellAt(ex + nx * (f + 0.3) - ny * q, ey + ny * (f + 0.3) + nx * q); if (ci2 < 0 || m.grid[ci2] !== BUILT) { ok = false; break; }
      reach = Math.max(reach, f);
    }
    if (!ok) continue;
    const score = reach * 4 + Math.abs(t - len / 2) / len;
    if (!best || score < best.score) best = { score, x: ex + nx * reach / 2, y: ey + ny * reach / 2, nx, ny, hd: reach / 2 + 0.15 };
  }
  if (!best) return;
  const op = { x: best.x, y: best.y, nx: best.nx, ny: best.ny, hw, hd: best.hd, kind: 'door' };
  m.openings = m.openings.filter(o => !(o.kind === 'window' && Math.hypot(o.x - op.x, o.y - op.y) < 1.6));
  m.openings.push(op); openPassage(m, op);
}
// Kohtaamisen erikoispaikka: väijytys sillalla, kahlaamo, vuoristosola, kivikehä, telttaleiri, tienristeys, karavaani tai hautakummut. Puuttuva arvo (vanha kartta) = ei mitään.
const ENC_SITES = ['ambush', 'ford', 'pass', 'circle', 'tents', 'crossroads', 'caravan', 'barrows', 'oasis', 'chasm', 'cliff', 'lair', 'battlefield', 'grove', 'wreck', 'gallows', 'farm', 'spiders', 'bog', 'falls', 'ferry'];
// Vanhassa kartassa (ei encMore) Satunnainen arpoo vain ensimmäisistä paikoista, joten se pysyy ennallaan
const ENC_130 = ENC_SITES.slice(0, 18), ENC_OLD = ENC_SITES.slice(0, 13), ENC_120 = ENC_SITES.slice(0, 9);   // enc120: versiolla 1.2.0 tehty kohtaaminen
// Ulkoasu tulee aina maastovalinnasta. Entiset aavikkopaikat (kanjoni ja aavikon kahlaamo) ovat nyt sola ja kahlaamo; oasis = lampi ja kivikehä.
const OLD_SITES = { canyon: 'pass', wadi: 'ford' }, encSiteChoice = f => OLD_SITES[f.encSite] ?? f.encSite ?? 'none';
const encSiteOf = opt => { const v = encSiteChoice(opt); return v === 'random' ? makeRng((opt.seed ^ 0x51e7e) >>> 0).pick(['none', ...(opt.encMore === 2 ? ENC_SITES : opt.encMore ? ENC_130 : opt.enc120 ? ENC_120 : ENC_OLD)]) : ENC_SITES.includes(v) ? v : 'none'; };
// Vaikeakulkuinen maasto: laikkuja, joissa liikkuminen on hitaampaa. m.rough = ruutujen laji (0 = ei mitään, muuten ROUGH-listan paikka + 1).
// Muta on aavikolla pehmeää hiekkaa ja talvella syvää lunta (roughKind).
const ROUGH = ['brush', 'mud', 'scree'];
const roughKind = (m, v) => { const k = ROUGH[v - 1]; return k !== 'mud' ? k : m.land?.terrain === 'desert' ? 'sand' : snowy(m) ? 'drift' : 'mud'; };
function roughGround(m, opt, { cx, cy, clearR, fire, ruins, anchors, roadDist, wDist, blockD }) {
  const q = makeRng((opt.seed ^ 0x5b0c7) >>> 0), pick = opt.encRough === 'random' ? q.pick(['none', 'mix', ...ROUGH]) : opt.encRough ?? 'none', special = opt.encSpecial && opt.encSpecial !== 'none'; if (pick !== 'mix' && !ROUGH.includes(pick) && !special && !m.bog) return;
  const C = m.cols, R = m.rows, S = Math.min(C, R), N = makeNoise((opt.seed ^ 0x61d3) >>> 0), cells = new Uint8Array(C * R), want = clamp(Math.round(C * R / 260), 4, 12);
  const ok = (x, y) => m.grid[Math.floor(y) * C + Math.floor(x)] === OUT && !m.wet?.[Math.floor(y) * C + Math.floor(x)] && m.classify(x, y) === M_GROUND && roadDist(x, y) > 0.4 && wDist(x, y) > 0.3 && blockD(x, y) > 0.4 && !(fire && Math.hypot(fire[0] - x, fire[1] - y) < 2.8)
    && !ruins.some(r => Math.hypot(r.x - x, r.y - y) < r.ext + 0.4) && !anchors.some(s => rectDist(s, x, y) < 0.9) && !m.features.some(f => f.prop && Math.hypot(f.x - x, f.y - y) < f.r + 0.3);
  if (pick === 'mix' || ROUGH.includes(pick)) for (let n = 0, at = 0; n < want && at < 900; at++) {
    const w = 0.5 + at / 450, x = cx + q.rf(-w, w) * clearR * 1.5 * C / S, y = cy + q.rf(-w, w) * clearR * 1.5, r = q.rf(1.7, 3.3), v = pick === 'mix' ? q.ri(1, 3) : ROUGH.indexOf(pick) + 1, hit = [];
    if (x < 1 || y < 1 || x > C - 1 || y > R - 1) continue;
    for (let j = Math.max(0, Math.floor(y - r)); j <= Math.min(R - 1, y + r); j++) for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(C - 1, x + r); i++) { const u = i + 0.5, t = j + 0.5; if (!cells[j * C + i] && Math.hypot(u - x, t - y) < r * (0.7 + 0.5 * N.v(u * 0.6, t * 0.6)) && ok(u, t)) hit.push(j * C + i); }
    if (hit.length < 6) continue;
    for (const k of hit) cells[k] = v; n++;
  }
  if (m.bog) {
    // Suo: mutaa pitkospuiden ulkopuolella, muutama kuiva mätäs ja matalia lammikoita (talvella sohjoa)
    const b = makeRng((opt.seed ^ 0x4b06) >>> 0), dry = Array.from({ length: 5 }, () => [cx + b.rf(-1, 1) * clearR * C / S, cy + b.rf(-1, 1) * clearR, b.rf(1, 1.8)]), pools = [];
    for (let k = 0; k < cells.length; k++) { const x = k % C + 0.5, y = Math.floor(k / C) + 0.5; if (m.bog(x, y) < 0 && ok(x, y) && !dry.some(([u, v, r]) => Math.hypot(u - x, v - y) < r)) cells[k] = 2; }
    const wet = (x, y) => x > 0 && y > 0 && x < C && y < R && cells[Math.floor(y) * C + Math.floor(x)] === 2 && m.bog(x, y) < -0.5 && roadDist(x, y) > 0.9 && !m.trees.some(t => Math.hypot(t.x - x, t.y - y) < 1) && !m.features.some(f => Math.hypot(f.x - x, f.y - y) < (f.r ?? 1) + 0.5);
    for (let at = 0, want = clamp(Math.round(C * R / 220), 5, 14); at < 700 && pools.length < want; at++) {
      const x = cx + b.rf(-1.3, 1.3) * clearR * C / S, y = cy + b.rf(-1.3, 1.3) * clearR, r = b.rf(1.3, 2.6), hit = []; for (let j = Math.floor(y - r); j <= y + r; j++) for (let i = Math.floor(x - r); i <= x + r; i++) if (Math.hypot(i + 0.5 - x, j + 0.5 - y) < r * (0.75 + 0.4 * N.v(i * 0.7, j * 0.7)) && wet(i + 0.5, j + 0.5)) hit.push([i, j]);
      if (hit.length < 4) continue; for (const [i, j] of hit) cells[j * C + i] = 0; pools.push({ kind: 'shallows', x, y, r, s: b.ri(1, 1e9), label: -1, cells: hit });
    }
    if (pools.length) m.difficult = pools;
  }
  if (cells.some(v => v)) m.rough = cells;
  if (special) m.wildFree = { cx, cy, clearR, free: ok };   // erikoismaasto sijoitetaan, kun muu kartta on valmis (clutter)
}
function drawRough(ctx, m, P) {
  ctx.save(); ctx.strokeStyle = INK; ctx.fillStyle = INK; ctx.lineCap = ctx.lineJoin = 'round'; const C = m.cols, thin = Math.max(0.6, P * 0.026);
  m.rough.forEach((v, k) => { if (!v) return; const q = makeRng(k * 7919 + 13), x0 = k % C, y0 = Math.floor(k / C), kind = roughKind(m, v), spot = () => [(x0 + q.rf(0.1, 0.9)) * P, (y0 + q.rf(0.12, 0.9)) * P]; ctx.lineWidth = thin; ctx.beginPath();
    if (kind === 'brush') for (let n = 0; n < 3; n++) { const [x, y] = spot(), h = q.rf(0.16, 0.26) * P; for (const a of [-0.8, -0.35, 0.05, 0.45, 0.9]) { ctx.moveTo(x, y); ctx.quadraticCurveTo(x + Math.sin(a) * h * 0.4, y - h * 0.7, x + Math.sin(a) * h, y - Math.cos(a) * h); } }
    else if (kind === 'scree') for (let n = 0; n < 4; n++) { const [x, y] = spot(), r = q.rf(0.07, 0.17) * P, ph = q.f() * TAU; for (let i = 0; i <= 5; i++) { const a = ph + i / 5 * TAU, d = r * (i % 2 ? 0.8 : 1); i ? ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d) : ctx.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d); } }
    else if (kind === 'mud') { for (let n = 0; n < 2; n++) { const [x, y] = spot(), w = q.rf(0.14, 0.28) * P; ctx.moveTo(x - w, y); ctx.quadraticCurveTo(x - w / 2, y - w * 0.35, x, y); ctx.quadraticCurveTo(x + w / 2, y + w * 0.35, x + w, y); } const [x, y] = spot(); ctx.moveTo(x + P * 0.07, y); ctx.arc(x, y, P * 0.07, 0, TAU); }
    else for (let n = 0; n < (kind === 'sand' ? 2 : 1); n++) { const [x, y] = spot(), w = q.rf(0.2, 0.38) * P; ctx.moveTo(x - w, y); ctx.quadraticCurveTo(x, y - w * 0.7, x + w, y); }
    ctx.stroke(); if (kind === 'sand' || kind === 'mud') { ctx.beginPath(); for (let n = 0; n < 4; n++) { const [x, y] = spot(); ctx.moveTo(x + thin, y); ctx.arc(x, y, thin, 0, TAU); } ctx.fill(); } });
  ctx.restore();
}
const ROUGH_TONE = { brush: 'rgba(84,122,54,0.5)', mud: 'rgba(112,80,48,0.6)', scree: 'rgba(168,164,158,0.75)', sand: 'rgba(206,166,104,0.6)', drift: 'rgba(206,222,240,0.9)' };
// Talvella lähes lumen sävyä, aavikolla kuivaa ruohoa
const ROUGH_SNOW = { brush: 'rgba(188,200,188,0.5)', scree: 'rgba(200,203,206,0.6)' }, ROUGH_DRY = { brush: 'rgba(160,146,78,0.5)' };
function tintRough(x, m, Q) {
  for (let v = 1; v <= ROUGH.length; v++) { x.beginPath(); m.rough.forEach((w, k) => { if (w !== v) return; const a = (k % m.cols + 0.5) * Q, b = (Math.floor(k / m.cols) + 0.5) * Q; x.moveTo(a + 0.74 * Q, b); x.arc(a, b, 0.74 * Q, 0, TAU); }); const kind = roughKind(m, v); x.fillStyle = (snowy(m) ? ROUGH_SNOW : m.land?.terrain === 'desert' ? ROUGH_DRY : {})[kind] ?? ROUGH_TONE[kind]; x.save(); x.filter = `blur(${(Q * 0.16).toFixed(1)}px)`; x.fill(); x.restore(); }
}
// ---------- Sää ----------
// Foundryn omat säätehosteet. Satunnainen arpoo vuodenaikaan ja maastoon sopivan sään; maanalaisissa kartoissa säätä ei ole.
const WEATHERS = { clear: '', rain: 'rain', storm: 'rainStorm', fog: 'fog', leaves: 'leaves', snow: 'snow', blizzard: 'blizzard' };
function weatherOf(opt) {
  const w = opt.weather; if (w !== 'random') return Object.hasOwn(WEATHERS, w ?? '') ? w : 'clear';
  const L = landOf(opt), fits = L.terrain === 'desert' ? ['clear', 'fog'] : L.season === 'winter' ? ['clear', 'snow', 'blizzard', 'fog'] : ['clear', 'rain', 'storm', 'fog', ...(L.season === 'autumn' ? ['leaves'] : [])];
  return makeRng(((opt.zoneSeed ?? opt.stairSeed ?? opt.seed) ^ 0x2e6a5) >>> 0).pick(fits);
}
// Katetut ruudut, joihin ei sada [x, y, w, h]. Avotaivas: tornien katot, muurinharjat, laivojen kannet, rauniot ja katottomat talot.
function dryRects(m, opt) {
  const C = m.cols, R = m.rows; if ((opt.floorLevel ?? 0) < 0 || opt.part === 'cellar') return [[0, 0, C, R]];
  if (m.orientOf) { const { m: L, X } = m.orientOf; return dryRects(L, opt).map(([x, y, w, h]) => { const r = X.rect({ x, y, w, h }); return [r.x, r.y, r.w, r.h]; }); }   // käännetty satama
  if (m.battlements) return [];
  const kinds = new Map(), dry = new Uint8Array(C * R), walk = m.outside === 'air' && ['fortress', 'castle'].includes(opt.type), ship = opt.type === 'ship' || opt.type === 'harbor';
  for (const l of m.labels) if (l.anchor) { const id = m.room[l.anchor[1] * C + l.anchor[0]]; if (id >= 0) kinds.set(id, l.kind); }
  for (let k = 0; k < C * R; k++) {
    if (m.encounter) { if (m.encCave && m.grid[k] === CAVE) dry[k] = 1; continue; }
    if (m.grid[k] !== BUILT && m.grid[k] !== CAVE) continue;
    const id = m.room[k], kind = kinds.get(id), x = k % C + 0.5, y = Math.floor(k / C) + 0.5;
    if (kind ? ['roof', 'moored'].includes(kind) : ship || walk) continue;
    if (m.houses?.some(h => h.noRoof && x > h.x && x < h.x + h.w && y > h.y && y < h.y + h.h)) continue;
    dry[k] = 1;
  }
  // Kallio, muurit ja seinät katetun huoneen vieressä
  const edge = dry.slice(); for (let k = 0; k < C * R; k++) if (!dry[k] && ![OUT, AIR, BUILT].includes(m.grid[k])) { const x = k % C, y = (k / C) | 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (x + a >= 0 && x + a < C && y + b >= 0 && y + b < R && dry[(y + b) * C + x + a]) edge[k] = 1; }
  return waterRuns({ cols: C, rows: R, wet: edge }).map(([x, y, w]) => [x, y, w, 1]);
}
// Etäisyys suorakulmioon ja janaan
const rectDist = (r, x, y) => { const dx = Math.max(r.x - x, x - r.x - r.w), dy = Math.max(r.y - y, y - r.y - r.h); return dx > 0 || dy > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) : Math.max(dx, dy); };
function planSite({ m, site, C, R, S, sr, anchors, cx, cy, clearR, shore, roadDist, wDist, blocks, blockD, prop, ferry }) {
  const ok = (x, y, r) => x > r + 0.8 && y > r + 0.8 && x < C - r - 0.8 && y < R - r - 0.8 && roadDist(x, y) > r + 0.3 && wDist(x, y) > r + 0.3 && blockD(x, y) > r + 1 && !anchors.some(s => rectDist(s, x, y) < r + 1.2);
  // Väljin paikka läheltä aukiota; ahtaalla kartalla kohde pienenee
  const spot = (r, least) => { for (let at = 0; at < 3000; at++) { const k = at / 3000, q = r + (least - r) * k, w = 0.3 + k * 2.2, x = cx + sr.rf(-w, w) * clearR * C / S, y = cy + sr.rf(-w, w) * clearR; if (ok(x, y, q)) return [x, y, q]; } return null; };
  const tree = (x, y, r, o = {}) => ({ x, y, r, s: sr.ri(1, 1e6), keep: true, ...o });
  if (site === 'ferry') {
    // Lautturin mökki lähellä laituria, suu joelle päin ja seinät ruutujen mukaan
    for (let at = 0; at < 3000; at++) {
      const [ex, ey] = ferry.ends[at % 2], d = sr.rf(3.5, 6 + at / 200), t = sr.f() * TAU, side = sr.ri(0, 3), a = side * Math.PI / 2, lie = side % 2, x = lie ? Math.floor(ex + Math.cos(t) * d) + 0.5 : Math.round(ex + Math.cos(t) * d), y = lie ? Math.round(ey + Math.sin(t) * d) : Math.floor(ey + Math.sin(t) * d) + 0.5;
      if (!ok(x, y, 2.5) || (at < 2000 && Math.cos(a) * (ex - x) + Math.sin(a) * (ey - y) < d * 0.6)) continue;
      prop('hut', x, y, 4, 3, a); blocks.push((u, v) => Math.hypot(u - x, v - y) - 2.6); break;
    }
    return null;
  }
  if (site === 'grove') {
    // Ikipuu, sen juurella alttarikivi, ympärillä tasainen puukehä, josta puuttuu sisäänkäynnin puu
    const q = spot(clamp(S * 0.19, 5, 7.2), 4); if (!q) return null;
    const [x, y, rad] = q, n = Math.round(rad * 1.9), gate = Math.atan2(cy - y, cx - x) + sr.rf(-0.3, 0.3), ring = rad - 0.7, trees = [tree(x, y, rad * 0.38, { big: true })];
    for (let k = 1; k < n; k++) { const a = gate + k / n * TAU; trees.push(tree(x + Math.cos(a) * ring, y + Math.sin(a) * ring, sr.rf(0.95, 1.2))); }
    m.features.push({ kind: 'slab', x: x + Math.cos(gate) * rad * 0.56, y: y + Math.sin(gate) * rad * 0.56, r: 0.7, a: gate, s: sr.ri(1, 1e9) });
    blocks.push((u, v) => Math.hypot(u - x, v - y) - rad - 0.5); m.grove = [x, y, rad]; return { trees, grove: [x, y, rad - 1.6] };
  }
  if (site === 'wreck') {
    // Hylky rantahiekalla kahtena kappaleena: katkenneista päistä pääsee sisään
    for (let at = 0; at < 3000; at++) {
      const k = at / 3000, L = clamp(S * 0.34, 9, 13) * (1 - 0.3 * k), W = clamp(L * 0.3, 2.8, 3.7), [x, y] = shore.put(shore.along * sr.rf(0.25, 0.75), shore.depth + W / 2 + sr.rf(0.8, 2 + 4 * k)), [dx, dy] = shore.put(1, 0).map((v, i) => v - shore.put(0, 0)[i]), a = Math.atan2(dy, dx) + sr.rf(-0.3, 0.3) + (sr.f() < 0.5 ? Math.PI : 0), c = Math.cos(a), s = Math.sin(a);
      if (![-0.5, -0.25, 0, 0.25, 0.5].every(t => ok(x + c * t * L, y + s * t * L, W / 2))) continue;
      const len = L * 0.41, off = L / 2 - len / 2;
      prop('bow', x + c * off, y + s * off, len, W, a + sr.rf(-0.12, 0.12)); prop('stern', x - c * off, y - s * off, len, W, a + sr.rf(-0.12, 0.12));
      blocks.push((u, v) => { const t = clamp((u - x) * c + (v - y) * s, -L / 2, L / 2); return Math.hypot(u - x - c * t, v - y - s * t) - W / 2 - 0.4; });
      const e = a + Math.PI / 2 * (sr.f() < 0.5 ? 1 : -1) + sr.rf(-0.4, 0.4); return { hull: [x, y, L], mast: [x + Math.cos(e) * 0.6, y + Math.sin(e) * 0.6, e] };
    }
    return null;
  }
  if (site === 'gallows') {
    const g = spot(2.6, 2); if (!g) return null; const a = sr.pick([0, Math.PI / 2, Math.PI, -Math.PI / 2]) + sr.rf(-0.2, 0.2), out = { gallows: g, trees: [] };
    prop('gallows', g[0], g[1], 2.4, 3.4, a); blocks.push((u, v) => Math.hypot(u - g[0], v - g[1]) - 2.1);
    for (let at = 0; at < 1500; at++) { const t = sr.f() * TAU, d = sr.rf(4.5, 6 + at / 250), x = g[0] + Math.cos(t) * d, y = g[1] + Math.sin(t) * d; if (!ok(x, y, 2)) continue; out.trees.push(tree(x, y, 2.3, { big: true, dead: true, look: 'bare' })); blocks.push((u, v) => Math.hypot(u - x, v - y) - 2.2); m.debris ??= []; for (let k = 0; k < 3; k++) { const b = k / 3 * TAU + t; m.debris.push({ t: 'noose', x: x + Math.cos(b) * 1.35, y: y + Math.sin(b) * 1.35, a: b, c: 0 }); } break; }
    for (let at = 0; at < 800; at++) { const t = sr.f() * TAU, d = sr.rf(3, 4.5 + at / 200), x = g[0] + Math.cos(t) * d, y = g[1] + Math.sin(t) * d; if (!ok(x, y, 0.5)) continue; prop('gibbet', x, y, 0.9, 0.9, sr.f() * TAU); blocks.push((u, v) => Math.hypot(u - x, v - y) - 0.7); break; }
    return out;
  }
  if (site === 'farm') {
    const fields = [], fences = [], want = C * R > 3000 ? 3 : 2;
    for (let at = 0; at < 4000 && fields.length < want; at++) {
      const k = at / 4000, w = Math.round(sr.rf(8, 13) - 4 * k), h = Math.round(sr.rf(6, 9) - 2.5 * k), u = 0.5 + k * 1.8, f = { x: cx + sr.rf(-u, u) * clearR * C / S - w / 2, y: cy + sr.rf(-u, u) * clearR - h / 2, w, h, vert: sr.f() < 0.5 };
      const pad = fields.length ? 0.3 : 1; let fine = true;
      for (let i = 0; i <= w && fine; i++) for (let j = 0; j <= h && fine; j++) fine = ok(f.x + i, f.y + j, pad);
      if (!fine) continue;
      fields.push(f); blocks.push((a, b) => rectDist(f, a, b) - pad);
      // Ensimmäisellä pellolla aita, jossa on portin aukko aukion puolella; keskellä variksenpelätin
      if (fields.length === 1) { const p = 0.6, x0 = f.x - p, y0 = f.y - p, x1 = f.x + w + p, y1 = f.y + h + p, mx = f.x + w / 2, my = f.y + h / 2, side = Math.abs(cx - mx) / w > Math.abs(cy - my) / h ? (cx > mx ? 1 : 3) : cy > my ? 2 : 0;
        [[x0, y0, x1, y0], [x1, y0, x1, y1], [x0, y1, x1, y1], [x0, y0, x0, y1]].forEach(([a, b, c, d], i) => { if (i !== side) { fences.push([a, b, c, d]); return; } const qx = (a + c) / 2, qy = (b + d) / 2, ux = a === c ? 0 : 1, uy = 1 - ux; fences.push([a, b, qx - ux, qy - uy], [qx + ux, qy + uy, c, d]); });
        m.debris ??= []; m.debris.push({ t: 'scarecrow', x: mx, y: my, a: sr.rf(-0.4, 0.4), c: sr.ri(0, 4) }); }
    }
    return fields.length ? { fields, fences, farm: [fields[0].x + fields[0].w / 2, fields[0].y + fields[0].h / 2] } : null;
  }
  return null;
}
// Hämähäkkien metsä: verkkoja puunrungosta runkoon, maassa suuri verkko, koteloita ja luita
function spinWebs({ m, C, R, S, sr, cx, cy, fire, anchors, trees, roadDist, wDist, ruinSd, prop, clearOf, litter }) {
  const webs = m.webs = [], pairs = [], want = clamp(Math.round(C * R / 85), 10, 34), inMap = t => t.x > 0.5 && t.y > 0.5 && t.x < C - 0.5 && t.y < R - 0.5;
  for (let i = 0; i < trees.length; i++) for (let j = i + 1; j < trees.length; j++) { const a = trees[i], b = trees[j], d = Math.hypot(a.x - b.x, a.y - b.y); if (d > 2 && d < 5 && inMap(a) && inMap(b)) pairs.push([a, b, d + Math.hypot((a.x + b.x) / 2 - cx, (a.y + b.y) / 2 - cy) * 0.12 + sr.f() * 3]); }
  const cross = (p, q, r, s) => { const t = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); return t(p, q, r) * t(p, q, s) < 0 && t(r, s, p) * t(r, s, q) < 0; };
  for (const [a, b] of pairs.sort((p, q) => p[2] - q[2])) {
    if (webs.length >= want) break; let ok = true;
    for (let k = 0; k <= 8 && ok; k++) { const x = a.x + (b.x - a.x) * k / 8, y = a.y + (b.y - a.y) * k / 8; ok = roadDist(x, y) > 0.3 && wDist(x, y) > 0.2 && ruinSd(x, y) > 1 && !(fire && Math.hypot(fire[0] - x, fire[1] - y) < 3) && !anchors.some(s => rectDist(s, x, y) < 1.2); }
    if (!ok || webs.some(w => cross(a, b, w.a, w.b)) || webs.filter(w => [w.a, w.b].includes(a) || [w.a, w.b].includes(b)).length > 2) continue;
    a.keep = b.keep = true; webs.push({ a, b, s: sr.ri(1, 1e6) });
  }
  for (let at = 0, n = 0; at < 900 && n < 7; at++) { const a = sr.f() * TAU, d = sr.rf(1, 4 + at / 70), x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d; if (!clearOf(x, y, 0.8) || trees.some(t => Math.hypot(t.x - x, t.y - y) < t.r + 0.9)) continue; prop('cocoon', x, y, 1.5, 0.65, sr.f() * TAU); n++; }
  for (let at = 0; at < 500; at++) { const w = 0.4 + at / 300, x = cx + sr.rf(-w, w) * 6, y = cy + sr.rf(-w, w) * 6; if (roadDist(x, y) < 2.3 || wDist(x, y) < 2.3 || ruinSd(x, y) < 3 || x < 3 || y < 3 || x > C - 3 || y > R - 3 || (fire && Math.hypot(fire[0] - x, fire[1] - y) < 4) || anchors.some(s => rectDist(s, x, y) < 2.6)) continue; (m.debris ??= []).push({ t: 'web', x, y, a: sr.f() * TAU, c: 0 }); break; }
  litter(['bones'], 9, cx, cy, S * 0.3);
}
// Etäisyysfunktio taulukkona (neljännesruutu), kun sitä kysytään joka pikselille
function gridFn(C, R, f) {
  const W = C * 4 + 9, H = R * 4 + 9, t = Float32Array.from({ length: W * H }, (_, k) => f((k % W) / 4 - 1, Math.floor(k / W) / 4 - 1));
  return (x, y) => { const u = clamp((x + 1) * 4, 0, W - 1.001), v = clamp((y + 1) * 4, 0, H - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * W + i; return (t[k] * (1 - a) + t[k + 1] * a) * (1 - b) + (t[k + W] * (1 - a) + t[k + W + 1] * a) * b; };
}
// Rotko (riippusilta tien kohdalla) ja jyrkänne (paikoin loiva kohta, josta pääsee ylös): kulkukelvoton kaista kartan poikki, yli näkee.
// Luolan suu: kalliomassiivi kartan laidalla ja sen sisällä kolme kammiota.
function planDrop(kind, sr, N, C, R, horiz, anchors, withRoad) {
  const Q = horiz ? (a, b) => [a, b] : (a, b) => [b, a], LA = horiz ? C : R, LB = horiz ? R : C, snap = v => Math.floor(v) + 0.5;
  const a0 = snap(LA * sr.rf(0.42, 0.58)), b0 = snap(LB * sr.rf(0.4, 0.6)), [cx, cy] = Q(a0, b0);
  const road = withRoad ? { pts: [...wavyRoad(sr, Q(-1.5, LB * sr.rf(0.3, 0.7)), Q(a0 - 5, b0), 2), ...wavyRoad(sr, Q(a0 + 5, b0), Q(LA + 1.5, LB * sr.rf(0.3, 0.7)), 2)], hw: sr.rf(1, 1.3) } : null;
  const pts = [...wavyRoad(sr, Q(a0 + LA * sr.rf(-0.2, 0.2), -1.5), Q(a0, b0 - 2.5), 2), ...wavyRoad(sr, Q(a0, b0 + 2.5), Q(a0 + LA * sr.rf(-0.2, 0.2), LB + 1.5), 2)];
  const chasm = kind === 'chasm', hw = chasm ? sr.rf(1.7, 2.5) : 0.8, gaps = chasm ? [] : [[cx, cy, 1.95]], want = sr.ri(2, 3);
  if (!chasm) for (let at = 0; at < 200 && gaps.length < want; at++) { const [x, y] = sr.pick(pts); if (x > 4 && y > 4 && x < C - 4 && y < R - 4 && gaps.every(g => Math.hypot(g[0] - x, g[1] - y) > 7)) gaps.push([x, y, 1.9]); }
  const holes = [...gaps, ...anchors.map(s => [s.x + s.w / 2, s.y + s.h / 2, 3])];
  const f = gridFn(C, R, (x, y) => { let d = polyDist(pts, x, y) - hw + (N.fbm(x * 0.5 + 3, y * 0.5 + 8) - 0.5) * (chasm ? 1.6 : 0.5); for (const [a, b, r] of holes) d = Math.max(d, r - Math.hypot(x - a, y - b)); return d; });
  const hs = sr.f() < 0.5 ? 1 : -1;   // kumpi puoli on ylhäällä
  const high = (x, y) => { let best = Infinity, s = 1; for (let i = 0; i + 1 < pts.length; i++) { const [ax, ay] = pts[i], ex = pts[i + 1][0] - ax, ey = pts[i + 1][1] - ay, h = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1), 0, 1), d = Math.hypot(x - ax - ex * h, y - ay - ey * h); if (d < best) { best = d; s = ex * (y - ay) - ey * (x - ax); } } return s * hs > 0; };
  return { kind, pts, f, gaps, high, cx, cy, road, bridge: chasm ? (x, y) => polyDist(road.pts, x, y) < 0.95 : () => false };
}
function planLair(sr, N, C, R, anchors, withRoad) {
  const horiz = C >= R, Q = horiz ? (a, b) => [a, b] : (a, b) => [b, a], LA = horiz ? C : R, LB = horiz ? R : C, low = sr.f() < 0.5, toB = t => low ? t : LB - t;
  const D = clamp(LB * sr.rf(0.43, 0.5), 11.5, 19), a0 = Math.floor(LA * sr.rf(0.38, 0.62)) + 0.5, open = LB - D, s = sr.f() < 0.5 ? 1 : -1;
  const [cx, cy] = Q(a0, toB(D + open * 0.38)), rb = () => toB(D + open * sr.rf(0.5, 0.75));
  const road = withRoad ? { pts: wavyRoad(sr, Q(-1.5, rb()), Q(LA + 1.5, rb()), 1.5), hw: sr.rf(1, 1.3) } : null;
  const at = (a, t, r) => { const [x, y] = Q(clamp(a, r + 1.5, LA - r - 1.5), toB(Math.max(t, r + 1.3))); return { x, y, r }; };
  const A = at(a0, D - 5, 3.1), B = at(a0 + s * sr.rf(6.5, 8.5), sr.rf(3.5, D - 6), 2.7), E = at(a0 - s * sr.rf(6.5, 8.5), sr.rf(3.5, D - 6), 2.5), mouth = Q(a0, toB(D + 2.5)), tubes = [[A, B], [A, E]];
  const cave = (x, y) => { const n = (N.fbm(x * 0.5 + 13, y * 0.5 + 29) - 0.5) * 1.2; let d = polyDist([[A.x, A.y], mouth], x, y) - 1.35; for (const c of [A, B, E]) d = Math.min(d, Math.hypot(x - c.x, y - c.y) - c.r + n); for (const [p, q] of tubes) d = Math.min(d, polyDist([[p.x, p.y], [q.x, q.y]], x, y) - 1.35); return d; };
  const holes = anchors.flatMap(q => { const x = q.x + q.w / 2, y = q.y + q.h / 2, n = Math.ceil(Math.hypot(cx - x, cy - y) / 1.5); return Array.from({ length: n + 1 }, (_, k) => [x + (cx - x) * k / (n || 1), y + (cy - y) * k / (n || 1), k ? 2 : 3.2]); });
  const rock = (x, y) => { const a = horiz ? x : y, b = horiz ? y : x, t = low ? b : LB - b; let d = t - D * (1 - 0.35 * ((a - a0) / LA * 2) ** 2) - (N.fbm(x * 0.2 + 9, y * 0.2 + 5) - 0.5) * 4; for (const [p, q, r] of holes) d = Math.max(d, r - Math.hypot(x - p, y - q)); return d; };
  return { rock, cave, chambers: [A, B, E], mouth, cx, cy, road, clearR: open * 0.55 };
}
// Taistelukentän jäänteet: kilpiä, keihäitä, miekkoja, nuolia, luita ja viirejä (vain kuvassa, eivät estä liikkumista)
const DEBRIS = ['shield', 'shield', 'spear', 'spear', 'spear', 'sword', 'sword', 'arrows', 'arrows', 'bones', 'bones', 'helmet', 'banner'];
// Kohtaaminen: ulkoalue taisteluun. Valinnat: metsä, tie, vesi (joki/lampi), raunio (torni tai talo), leiripaikka.
function genEncounter(m, rng, opt) {
  const C = m.cols, R = m.rows, N = makeNoise((opt.seed ^ 0xe7c0) >>> 0);
  let anchors = (opt.anchors || []).filter(s => !s.fixed);
  const on = k => opt[k] !== false, S = Math.min(C, R);
  m.outside = 'ground'; m.encounter = true;
  const named = encSiteOf(opt), site = named === 'oasis' ? 'circle' : named, sr = makeRng((opt.seed ^ 0x3c0e5) >>> 0), cross = site === 'ambush' || site === 'ford' || site === 'ferry'; m.encSite = named === 'none' ? null : named;
  let cx = C / 2 + rng.rf(-0.08, 0.08) * C, cy = R / 2 + rng.rf(-0.08, 0.08) * R, clearR = S * rng.rf(0.27, 0.34);
  const hz = rng.f() < 0.5, horiz = site === 'pass' ? C >= R : hz;   // sola pitkän sivun suuntaan
  // Tie reunasta reunaan aukion halki
  const roads = [];
  if (on('encRoad') || cross || site === 'crossroads' || site === 'caravan' || site === 'bog') {
    const a = horiz ? [-1.5, R * rng.rf(0.3, 0.7)] : [C * rng.rf(0.3, 0.7), -1.5], b = horiz ? [C + 1.5, R * rng.rf(0.3, 0.7)] : [C * rng.rf(0.3, 0.7), R + 1.5];
    roads.push({ pts: wavyRoad(rng, a, b, 3), hw: rng.rf(1, 1.3) });
  }
  // Tienristeys: toinen tie poikki, aukio risteykseen
  if (site === 'crossroads') {
    const a = horiz ? [C * sr.rf(0.35, 0.65), -1.5] : [-1.5, R * sr.rf(0.35, 0.65)], b = horiz ? [C * sr.rf(0.35, 0.65), R + 1.5] : [C + 1.5, R * sr.rf(0.35, 0.65)];
    roads.push({ pts: wavyRoad(sr, a, b, 2), hw: sr.rf(0.8, 1.1) });
    let best = Infinity; for (const [x, y] of roads[1].pts) { const d = polyDist(roads[0].pts, x, y); if (d < best) { best = d; [cx, cy] = [x, y]; } }
  }
  const drop = site === 'chasm' || site === 'cliff' ? planDrop(site, sr, N, C, R, horiz, anchors, site === 'chasm' || on('encRoad')) : null, lair = site === 'lair' ? planLair(sr, N, C, R, anchors, on('encRoad')) : site === 'falls' ? planFalls(sr, N, C, R, anchors, on('encRoad'), { polyDist, wavyRoad, smoothLine }) : null;
  if (site === 'bog') roads[0].hw = 0.7;   // kapea polku, suolla pitkospuut
  if (drop ?? lair) { const q = drop ?? lair; roads.length = 0; if (q.road) roads.push(q.road); cx = q.cx; cy = q.cy; if (lair) clearR = lair.clearR; }
  if (site === 'battlefield') clearR *= 1.25;
  if (site === 'spiders') clearR *= 0.7;
  // Haaksirikko: ranta kartan reunalla (leveä "lampi", jonka keskiviiva on kartan ulkopuolella), tie pois vedestä
  let shore = null;
  if (site === 'wreck') {
    const across = horiz ? R : C, along = horiz ? C : R, gap = s => Math.min(...anchors.map(q => { const a = horiz ? q.y : q.x, b = a + (horiz ? q.h : q.w); return s ? across - b : a; }), Infinity);
    const far = gap(0) === gap(1) ? sr.f() < 0.5 : gap(1) > gap(0), depth = clamp(Math.min(across * sr.rf(0.24, 0.3), gap(far ? 1 : 0) - 3), 2, 99), hw = depth + 6;
    const put = (a, d) => { const c = far ? across - d : d; return horiz ? [a, c] : [c, a]; };
    shore = { put, depth, along, across, pts: smoothLine(Array.from({ length: 11 }, (_, k) => put(-28 + (along + 56) * k / 10, depth - hw + sr.rf(-1.7, 1.2))), 3), hw };
    if (roads.length) { const d = () => across * sr.rf(0.74, 0.84); roads.length = 0; roads.push({ pts: wavyRoad(sr, put(-1.5, d()), put(along + 1.5, d()), 3), hw: 1.1 }); }
    [cx, cy] = put(along * sr.rf(0.42, 0.58), depth + across * 0.2);
  }
  m.drop = drop; m.encCave = lair;
  const roadDist = (x, y) => { let d = Infinity; for (const r of roads) d = Math.min(d, polyDist(r.pts, x, y) - r.hw); return d; };
  m.roads = roads; m.roadDist = roadDist;
  // Vesi: joki poikittain tiehen nähden (silta risteyksessä) tai lampi aukion laidalla
  let water = opt.encWater ?? 'random';
  if (water === 'random') water = rng.pick(['none', 'river', 'lake']);
  if (cross) water = 'river'; else if (site === 'pass' || drop || lair) water = 'none'; else if (site === 'crossroads' && water === 'river') water = 'lake'; else if (named === 'oasis') water = 'lake'; else if (shore) water = 'shore';
  let stream = shore && { pts: shore.pts, hw: shore.hw, lake: true, shore: true };
  if (lair?.stream) { stream = lair.stream; m.fall = lair.fall; }
  if (water === 'river') {
    const a = horiz ? [C * rng.rf(0.2, 0.8), -1.5] : [-1.5, R * rng.rf(0.2, 0.8)], b = horiz ? [C * rng.rf(0.2, 0.8), R + 1.5] : [C + 1.5, R * rng.rf(0.2, 0.8)];
    stream = { pts: wavyRoad(rng, a, b, 4), hw: rng.rf(1.2, 1.9) };
  } else if (water === 'lake') {
    for (let at = 0; at < (named === 'oasis' ? 4000 : 200) && !stream; at++) {
      const ang = rng.f() * TAU, d = S * rng.rf(0.22, 0.36), lx = cx + Math.cos(ang) * d * C / S, ly = cy + Math.sin(ang) * d * R / S, hw = rng.rf(2.4, 3.6);
      const t = ang + Math.PI / 2 + rng.rf(-0.5, 0.5), len = rng.rf(3, 6), bend = rng.rf(-1.5, 1.5);
      const pts = smoothLine([[lx - Math.cos(t) * len, ly - Math.sin(t) * len], [lx + Math.cos(ang) * bend, ly + Math.sin(ang) * bend], [lx + Math.cos(t) * len, ly + Math.sin(t) * len]], 3);
      if (pts.some(([x, y]) => x < hw + 1 || y < hw + 1 || x > C - hw - 1 || y > R - hw - 1)) continue;
      if (pts.some(([x, y]) => roadDist(x, y) < hw + 1.5) || anchors.some(s => polyDist(pts, s.x + 1, s.y + 1) < hw + 2)) continue;
      stream = { pts, hw, lake: true };
    }
  }
  if (site === 'ferry') stream = ferryRiver(sr, C, R, horiz, anchors, { polyDist, wavyRoad });
  const wDist = stream ? (x, y) => polyDist(stream.pts, x, y) - stream.hw : drop ? drop.f : () => Infinity;
  m.stream = stream; m.streamDist = stream ? wDist : null; m.ford = site === 'ford'; m.noBridge = site === 'falls' || site === 'ferry';
  // Taistelu käydään ylityspaikalla: aukio joen ja tien risteykseen
  if (cross) {
    let best = Infinity; const [a, b] = [roads[0].pts, stream.pts];
    for (let k = 0; k + 1 < a.length; k++) for (let t = 0; t < 1; t += 0.1) { const x = a[k][0] + (a[k + 1][0] - a[k][0]) * t, y = a[k][1] + (a[k + 1][1] - a[k][1]) * t, d = polyDist(b, x, y); if (d < best) { best = d; [cx, cy] = [x, y]; } }
    if (site === 'ambush') clearR *= 0.75;
    m.crossing = [cx, cy];
  }
  const ferry = site === 'ferry' ? planFerry(m, sr, roads[0], cx, cy, wDist) : null;
  // Suo aukion kohdalla; mutaruudut, lammikot ja kuolleet puut lisätään, kun muu kartta on valmis
  if (site === 'bog') { const rb = clearR * 1.4; m.bog = (x, y) => Math.hypot((x - cx) * S / C, (y - cy) * S / R) - rb + (N.fbm(x * 0.16 + 3, y * 0.16 + 17) - 0.5) * 9; }
  // Sola: kallioseinämät tien (tai solan pohjan) molemmin puolin, levein kohta aukiolla
  const spine = site !== 'pass' ? null : roads[0]?.pts ?? wavyRoad(sr, horiz ? [-1.5, cy] : [cx, -1.5], horiz ? [C + 1.5, cy] : [cx, R + 1.5], 3);
  const passW = clamp(S * sr.rf(0.13, 0.17), 4, 6.5), bowls = [];
  const cliffRaw = lair ? lair.rock : !spine ? () => Infinity : (x, y) => { let d = passW + 4 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (clearR * clearR * 0.6)) + (N.fbm(x * 0.22 + 9, y * 0.22 + 5) - 0.5) * 5 - polyDist(spine, x, y); for (const b of bowls) d = Math.max(d, b[2] + (N.fbm(x * 0.35 + 31, y * 0.35 + 7) - 0.4) * 3 - Math.hypot(x - b[0], y - b[1])); return d; };
  if (spine) for (const s of anchors) bowls.push([s.x + s.w / 2, s.y + s.h / 2, 4]);
  const props = [], prop = (kind, x, y, w, h, a) => { const f = { kind, prop: true, x, y, w, h, a, r: kind === 'mound' || kind === 'pavilion' || kind === 'haystack' ? w / 2 : Math.hypot(w, h) / 2, s: sr.ri(1, 1e9) }; props.push(f); m.features.push(f); return f; };
  // Paikan pääkohde ennen raunioita: lehto, hylky, hirttopaikka tai pellot. blocks = etäisyydet, joita muut väistävät.
  const blocks = [], blockD = (x, y) => { let d = Infinity; for (const f of blocks) d = Math.min(d, f(x, y)); return d; };
  const site2 = planSite({ m, site, C, R, S, sr, anchors, cx, cy, clearR, shore, roadDist, wDist, blocks, blockD, prop, ferry });
  const offPass = (x, y, ext) => blockD(x, y) < ext + 1 ? true : lair ? lair.rock(x, y) < ext + 0.6 : spine && polyDist(spine, x, y) > passW + ext * 0.6;   // raunio kiinni solan pohjassa
  // Raunio: sortunut torni tai talo aukion laidalla
  let ruin = null;
  if (on('encRuin')) {
    for (let at = 0; at < 400 && !ruin; at++) {
      const round = rng.f() < 0.5, ang = rng.f() * TAU, d = rng.rf(clearR * 0.45, clearR * 0.95);
      const x = cx + Math.cos(ang) * d, y = cy + Math.sin(ang) * d;
      const q = round ? { round, x, y, ri: rng.rf(2.4, 3.3), t: 0.8 } : { round, x, y, w: rng.ri(7, 10), h: rng.ri(5, 7), t: 0.55 };
      const ext = round ? q.ri + q.t : Math.hypot(q.w, q.h) / 2 + q.t;
      if (x < ext + 2 || y < ext + 2 || x > C - ext - 2 || y > R - ext - 2) continue;
      if (offPass(x, y, ext) || roadDist(x, y) < ext + 1.2 || wDist(x, y) < ext + 1.5 || anchors.some(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) < ext + 2)) continue;
      if (!round) { q.x0 = Math.round(x - q.w / 2); q.y0 = Math.round(y - q.h / 2); q.x = q.x0 + q.w / 2; q.y = q.y0 + q.h / 2; }
      q.ext = ext; ruin = q;
    }
  }
  // Ahdas kartta: haetaan koko kartalta, yhä pienempi raunio ja väljyys
  if (on('encRuin') && !ruin) {
    const r2 = makeRng((opt.seed ^ 0x2b1d) >>> 0);
    for (let at = 0; at < 3000 && !ruin; at++) {
      const k = at / 3000, ri = r2.rf(2.4, 3.3) - 0.8 * k, ext = ri + 0.8, x = r2.rf(ext + 1.5, C - ext - 1.5), y = r2.rf(ext + 1.5, R - ext - 1.5), gap = 1.3 - 0.8 * k;
      if (offPass(x, y, ext + 3 * k) || roadDist(x, y) < ext + gap || wDist(x, y) < ext + gap || anchors.some(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) < ext + 2)) continue;
      ruin = { round: true, x, y, ri, t: 0.8, ext };
    }
  }
  // Lisää raunioita: oma satunnaisuus, ensimmäinen pysyy paikallaan
  const ruins = ruin ? [ruin] : [], nRuin = opt.encRuins === 'random' ? sr.pick([1, 1, 2, 2, 3]) : clamp(Number(opt.encRuins) || 1, 1, 3);
  if (ruin) for (let at = 0; at < 1500 && ruins.length < nRuin; at++) {
    const round = sr.f() < 0.4, q = round ? { round, ri: sr.rf(1.8, 2.8), t: 0.8 } : { round, w: sr.ri(5, 8), h: sr.ri(4, 6), t: 0.55 }, ext = round ? q.ri + q.t : Math.hypot(q.w, q.h) / 2 + q.t;
    let x = sr.rf(ext + 1.5, C - ext - 1.5), y = sr.rf(ext + 1.5, R - ext - 1.5);
    if (!round) { q.x0 = Math.round(x - q.w / 2); q.y0 = Math.round(y - q.h / 2); x = q.x0 + q.w / 2; y = q.y0 + q.h / 2; }
    if (offPass(x, y, ext) || roadDist(x, y) < ext + 1 || wDist(x, y) < ext + 1.2 || ruins.some(o => Math.hypot(o.x - x, o.y - y) < o.ext + ext + 3) || anchors.some(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) < ext + 2)) continue;
    ruins.push({ ...q, x, y, ext });
  }
  // Tornin yläkerta vaatii pyöreän raunion: talon tilalle torni samaan paikkaan
  if (opt.ruinTower && ruins.length && !ruins.some(q => q.round)) { const q = ruins[0]; ruins[0] = ruin = { round: true, x: q.x, y: q.y, ri: Math.min(3.2, q.ext - 0.8), t: 0.8, ext: Math.min(4, q.ext) }; }
  if (opt.ruinTower) { const q = ruins.filter(q => q.round).sort((a, b) => b.ri - a.ri)[0]; if (q && q.ri < 2.3) { q.ri = 2.3; q.ext = q.ri + q.t; } }   // kierreportaat mahtuvat aina
  if (spine) for (const q of ruins) bowls.push([q.x, q.y, q.ext + 2.2]);
  const rocky = spine || lair, cliff = rocky ? gridFn(C, R, cliffRaw) : cliffRaw;
  m.cliff = rocky ? cliff : null;
  const sdOf = q => q.round ? (u, v) => Math.hypot(u - q.x, v - q.y) - q.ri
    : (u, v) => { const dx = Math.max(q.x0 - u, u - q.x0 - q.w), dy = Math.max(q.y0 - v, v - q.y0 - q.h); return dx > 0 || dy > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) : Math.max(dx, dy); };
  const sds = ruins.map(q => [sdOf(q), q.t]), ruinSd = (u, v) => { let d = blockD(u, v) + 0.6; for (const [f] of sds) d = Math.min(d, f(u, v)); return d; };
  m.classify = (u, v) => { for (const [f, t] of sds) { const d = f(u, v); if (d < 0) return 1; if (d < t) return M_MASONRY; } if (drop && drop.f(u, v) < 0 && !drop.bridge(u, v)) return M_AIR; return cliff(u, v) < 0 ? lair && lair.cave(u, v) < 0 ? 2 : 0 : M_GROUND; };
  if (drop) m.wallTypeAt = (x, y) => drop.f(x, y) < 0.3 ? 'rail' : 'wall';   // rotkon ja jyrkänteen yli näkee
  fillGrid(m);
  anchors = opt.anchors || []; placeAnchors(m, anchors);
  const mainRng = rng;
  for (const ruin of ruins) {
    const rng = ruin === ruins[0] ? mainRng : sr;
    // Oviaukko aukion puolelle
    const ang = Math.atan2(cy - ruin.y, cx - ruin.x);
    let op;
    if (ruin.round) for (let k = 0; k < 40; k++) {
      const a = ang + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.05, nx = Math.cos(a), ny = Math.sin(a), o = { x: ruin.x + nx * (ruin.ri + ruin.t / 2), y: ruin.y + ny * (ruin.ri + ruin.t / 2), nx, ny };
      op ??= o; if (laneOpen({ ...o, hw: 0.6 }, ruin.t / 2)) { op = o; break; }
    }
    else { const ax = Math.abs(Math.cos(ang)) * ruin.h > Math.abs(Math.sin(ang)) * ruin.w;
      op = ax ? { x: Math.cos(ang) > 0 ? ruin.x0 + ruin.w + ruin.t / 2 : ruin.x0 - ruin.t / 2, y: Math.floor(ruin.y) + 0.5, nx: Math.sign(Math.cos(ang)), ny: 0 }
        : { x: Math.floor(ruin.x) + 0.5, y: Math.sin(ang) > 0 ? ruin.y0 + ruin.h + ruin.t / 2 : ruin.y0 - ruin.t / 2, nx: 0, ny: Math.sign(Math.sin(ang)) }; }
    Object.assign(op, { hw: 0.6, hd: ruin.t / 2 + 0.2, kind: 'door', broken: true });
    m.openings.push(op); openPassage(m, op);
    // Kivikasoja raunion ympärillä
    for (let k = 0, at = 0; k < rng.ri(3, 6) && at < 80; at++) {
      const a = rng.f() * TAU, d = ruin.ext + rng.rf(0.4, 2.2), x = ruin.x + Math.cos(a) * d, y = ruin.y + Math.sin(a) * d;
      if (roadDist(x, y) < 0.8 || wDist(x, y) < 0.8 || cliff(x, y) < 1 || blockD(x, y) < 1 || Math.hypot(x - op.x, y - op.y) < 1.5) continue;
      m.rubble.push({ x, y, r: rng.rf(0.5, 0.9), n: rng.ri(8, 16), seed: rng.ri(1, 1e9) }); k++;
    }
    m.encRuin ??= ruin;
  }
  m.encRuins = ruins;
  const stone = (kind, x, y, r, a = 0) => m.features.push({ kind, x, y, r, a, s: sr.ri(1, 1e9) });
  const clearOf = (x, y, r) => x > r + 0.5 && y > r + 0.5 && x < C - r - 0.5 && y < R - r - 0.5 && roadDist(x, y) > r + 0.25 && wDist(x, y) > r + 0.25 && ruinSd(x, y) > r + 1.6 && cliff(x, y) > r + 0.3
    && !anchors.some(s => x > s.x - r - 1 && x < s.x + s.w + r + 1 && y > s.y - r - 1 && y < s.y + s.h + r + 1) && !m.openings.some(o => Math.hypot(o.x - x, o.y - y) < r + 1.4) && !m.features.some(f => Math.hypot(f.x - x, f.y - y) < r + (f.r ?? (f.kind === 'campfire' ? 2.4 : 1.6)) + 0.25) && !m.rubble.some(b => Math.hypot(b.x - x, b.y - y) < r + b.r);
  // Leiripaikka: nuotio ja istuinpölkyt aukiolla
  let fire = null;
  // Telttaleiri: nuotio sinne, minne sen ympärille mahtuu eniten telttoja
  if (site === 'tents') {
    let bs = -1;
    for (let at = 0; at < 250; at++) {
      const w = 0.3 + at / 250, x = cx + sr.rf(-w, w) * clearR * C / S, y = cy + sr.rf(-w, w) * clearR; if (!clearOf(x, y, 2.4)) continue;
      let fit = 0; for (let k = 0; k < 12; k++) if (clearOf(x + Math.cos(k / 12 * TAU) * 5, y + Math.sin(k / 12 * TAU) * 5, 1.6)) fit++;
      if (fit > bs) { bs = fit; fire = [x, y]; }
    }
  }
  if (on('encCamp') || site === 'tents') {
    for (let at = 0; at < 300 && !fire; at++) {
      const x = cx + rng.rf(-0.5, 0.5) * clearR, y = cy + rng.rf(-0.5, 0.5) * clearR;
      if (roadDist(x, y) < 3.4 || wDist(x, y) < 3.6 || ruinSd(x, y) < 4.2 || cliff(x, y) < 2.5 || anchors.some(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) < 4.5)) continue;
      fire = [x, y];
    }
    if (site !== 'none') for (let at = 0; at < 1500 && !fire; at++) {
      const w = 0.6 + at / 1500, x = cx + sr.rf(-w, w) * clearR * 1.3, y = cy + sr.rf(-w, w) * clearR * 1.3; if (x < 3 || y < 3 || x > C - 3 || y > R - 3) continue;
      if (roadDist(x, y) < 2.6 || wDist(x, y) < 2.8 || ruinSd(x, y) < 3.6 || cliff(x, y) < 1.8 || anchors.some(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) < 4.5)) continue;
      fire = [x, y];
    }
    // Ahdas kartta: väljin paikka mistä tahansa, jotta valittu leiri ei jää pois
    if (!fire) { let best = 0; for (let y = 3; y <= R - 3; y += 0.5) for (let x = 3; x <= C - 3; x += 0.5) {
      const v = Math.min(roadDist(x, y) / 2.4, wDist(x, y) / 2.4, ruinSd(x, y) / 3, cliff(x, y) / 1.8, ...anchors.map(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) / 4.5), 1.5) - Math.hypot(x - cx, y - cy) * 0.004;
      if (v > best && v > 0.75) { best = v; fire = [x, y]; } } }
    if (fire) { m.features.push({ kind: 'campfire', x: fire[0], y: fire[1] }); m.lights.push({ kind: 'bonfire', x: fire[0], y: fire[1] }); }
  }
  // Suo: pitkospuut haarautuvat raunioille ja leiriin
  if (m.bog) for (const [x0, y0, me] of [...m.openings.map(o => [o.x + o.nx * 1.1, o.y + o.ny * 1.1, o]), ...(fire ? [[fire[0], fire[1], null]] : [])]) {
    let to = null, bd = Infinity; for (const p of roads[0].pts) { const d = Math.hypot(p[0] - x0, p[1] - y0); if (d < bd && p[0] > 1 && p[1] > 1 && p[0] < C - 1 && p[1] < R - 1) { bd = d; to = p; } }
    if (!to || bd > S * 0.6) continue; const ux = (to[0] - x0) / bd, uy = (to[1] - y0) / bd, t0 = me ? 0 : 2.9, line = []; if (bd < t0 + 1.5) continue;
    for (let t = t0; t <= bd; t += 0.5) line.push([x0 + ux * t, y0 + uy * t]); line.push(to);
    if (line.some(([x, y], k) => wDist(x, y) < 0.9 || sds.some(([f, t], n) => f(x, y) < t + (me && k < 3 ? 0.05 : 0.8)) || (me && fire && Math.hypot(fire[0] - x, fire[1] - y) < 2.9) || anchors.some(s => rectDist(s, x, y) < 0.9)) || !line.some(([x, y]) => m.bog(x, y) < 0)) continue;
    roads.push({ pts: line, hw: 0.7 });
  }
  if (m.bog) m.rubble = m.rubble.filter(b => roadDist(b.x, b.y) > b.r + 0.1);
  // Kivikehä: pystykivet renkaana, keskellä alttarikivi (tai nuotio)
  let ring = null;
  if (site === 'circle') {
    let bs = -Infinity;
    const far = named === 'oasis';   // keidas vie tilaa: kehä saa olla kauempana ja hieman pienempi
    for (let at = 0; at < (far ? 900 : 400); at++) {
      const rad = far ? clamp(S * sr.rf(0.1, 0.17), 3, 6.5) : clamp(S * sr.rf(0.12, 0.17), 3.6, 6.5), x = far ? sr.rf(0, C) : cx + sr.rf(-1, 1) * clearR, y = far ? sr.rf(0, R) : cy + sr.rf(-1, 1) * clearR; if (x < rad + 1.5 || y < rad + 1.5 || x > C - rad - 1.5 || y > R - rad - 1.5) continue;
      const score = Math.min(0, roadDist(x, y) - rad - 0.8) + Math.min(0, wDist(x, y) - rad - 0.8) + Math.min(0, ruinSd(x, y) - rad - 2) + rad * 0.15 - Math.hypot(x - cx, y - cy) * 0.03;
      let fit = 0; for (let k = 0; k < 12; k++) if (clearOf(x + Math.cos(k / 12 * TAU) * rad, y + Math.sin(k / 12 * TAU) * rad, 0.5)) fit++;
      if (score + fit * 2 > bs) { bs = score + fit * 2; ring = [x, y, rad]; }
    }
    if (ring) { const n = sr.ri(8, 12), ph = sr.f() * TAU;
      for (let k = 0; k < n; k++) { const a = ph + k / n * TAU, x = ring[0] + Math.cos(a) * ring[2], y = ring[1] + Math.sin(a) * ring[2]; if (sr.f() < 0.9 && clearOf(x, y, 0.45)) stone('menhir', x, y, sr.rf(0.45, 0.6), a); }
      if (clearOf(ring[0], ring[1], 0.8)) stone('slab', ring[0], ring[1], 0.8, ph); }
  }
  // Teltat, vaunut, laatikot, kummut ja viitta (f.prop): esineitä, joita väki, puut ja ansat väistävät
  const crates = (n, x, y, far) => { for (let k = 0, q = 0; k < n && q < 60; q++) { const a = sr.f() * TAU, d = sr.rf(far * 0.6, far), u = x + Math.cos(a) * d, v = y + Math.sin(a) * d, w = sr.rf(0.55, 0.8); if (!clearOf(u, v, w * 0.7)) continue; prop('crate', u, v, w, w, sr.f() * TAU); k++; } };
  if (site === 'tents' && fire) {
    const want = clamp(Math.round(C * R / 260), 4, 12);
    // Päällikön pyöreä teltta, sitten tavalliset teltat kehiksi suu nuotioon päin
    for (let at = 0, big = false; at < 900 && (props.length < want || !big); at++) {
      const pav = !big && at < 300, a = sr.f() * TAU, d = pav ? sr.rf(5, 8) : sr.rf(4, 5.5 + at / 90), x = fire[0] + Math.cos(a) * d, y = fire[1] + Math.sin(a) * d, w = pav ? sr.rf(3.4, 4) : sr.rf(2.2, 2.9), h = pav ? w : sr.rf(1.8, 2.2);
      if (at >= 300) big = true;
      if (!clearOf(x, y, pav ? w / 2 : Math.hypot(w, h) / 2)) continue;
      prop(pav ? 'pavilion' : 'tent', x, y, w, h, a + Math.PI + (pav ? 0 : sr.rf(-0.25, 0.25))); if (pav) big = true;
    }
    for (const f of props.slice(0, 3)) crates(2, f.x, f.y, f.r + 1);
  }
  if (site === 'crossroads') for (let at = 0; at < 400; at++) {
    const a = sr.f() * TAU, d = 1.6 + at / 60, x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d; if (clearOf(x, y, 0.3)) { prop('signpost', x, y, 0.4, 0.4, sr.f() * TAU); break; }
  }
  if (site === 'caravan') {
    // Vaunut peräkkäin tiellä, yksi kaatuneena tien vieressä
    const T = []; let L = 0; const q = roads[0].pts;
    for (let k = 0; k + 1 < q.length; k++) { const l = Math.hypot(q[k + 1][0] - q[k][0], q[k + 1][1] - q[k][1]); for (let t = 0; t < 1; t += 0.1) T.push([q[k][0] + (q[k + 1][0] - q[k][0]) * t, q[k][1] + (q[k + 1][1] - q[k][1]) * t, Math.atan2(q[k + 1][1] - q[k][1], q[k + 1][0] - q[k][0]), L + l * t]); L += l; }
    const okRoad = ([x, y]) => x > 2.5 && y > 2.5 && x < C - 2.5 && y < R - 2.5 && wDist(x, y) > 1.8 && !anchors.some(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) < 3.5), n = clamp(Math.round(S / 11), 2, 4);
    const spots = T.filter(okRoad).sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
    for (const t of spots) { if (props.length >= n) break; if (props.some(f => Math.hypot(f.x - t[0], f.y - t[1]) < 4.6)) continue; prop('wagon', t[0], t[1], 2.7, 1.5, t[2] + sr.rf(-0.15, 0.15)); }
    if (props[0]) { cx = props[0].x; cy = props[0].y; }
    for (let at = 0; at < 600; at++) { const a = sr.f() * TAU, d = 3 + at / 90, x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d; if (clearOf(x, y, 1.55)) { const f = prop('wagon', x, y, 2.7, 1.5, sr.f() * TAU); f.wreck = true; crates(5, x, y, 3); break; } }
    if (props[0]) crates(3, props[0].x, props[0].y, 3.4);
  }
  if (site === 'barrows') {
    const want = clamp(Math.round(C * R / 330), 3, 8);
    for (let at = 0; at < 1500 && props.length < want; at++) {
      const k = at / 1500, w = 2 * (sr.rf(2, 3.1) - 0.7 * k), u = 0.9 + k, x = cx + sr.rf(-u, u) * clearR * C / S, y = cy + sr.rf(-u, u) * clearR; if (!clearOf(x, y, w / 2 + 0.4 - 0.3 * k)) continue;
      prop('mound', x, y, w, w, Math.atan2(cy - y, cx - x) + sr.rf(-0.5, 0.5));
    }
  }
  if (site === 'battlefield') {
    const near = (n, r, span, make) => { for (let k = 0, at = 0; k < n && at < 900; at++) { const w = span * (0.3 + at / 900), x = cx + sr.rf(-w, w) * C / S, y = cy + sr.rf(-w, w) * R / S; if (!clearOf(x, y, r)) continue; make(x, y); k++; } }, size = C * R;
    near(clamp(Math.round(size / 900), 2, 4), 1.55, clearR, (x, y) => { prop('wagon', x, y, 2.7, 1.5, sr.f() * TAU).wreck = true; crates(2, x, y, 2.6); });
    if (sr.f() < 0.5) near(1, 1.7, clearR * 1.2, (x, y) => prop('catapult', x, y, 2.8, 1.7, Math.atan2(cy - y, cx - x)));
    const face = sr.f() * TAU; near(clamp(Math.round(size / 420), 3, 7), 1.15, clearR, (x, y) => prop('barricade', x, y, 0.6, 2.2, face + sr.rf(-0.3, 0.3)));
    m.debris = []; const gs = () => sr.f() + sr.f() - 1;
    for (let at = 0, want = clamp(Math.round(size / 22), 36, 150); at < want * 12 && m.debris.length < want; at++) {
      const x = cx + gs() * clearR * 1.5 * C / S, y = cy + gs() * clearR * 1.5 * R / S; if (x < 1 || y < 1 || x > C - 1 || y > R - 1) continue;
      if (wDist(x, y) < 0.6 || ruinSd(x, y) < 1.4 || props.some(f => Math.hypot(f.x - x, f.y - y) < f.r + 0.5) || m.features.some(f => !f.prop && Math.hypot(f.x - x, f.y - y) < 2) || m.debris.some(q => Math.hypot(q.x - x, q.y - y) < 0.75) || anchors.some(s => x > s.x - 1 && x < s.x + s.w + 1 && y > s.y - 1 && y < s.y + s.h + 1)) continue;
      m.debris.push({ t: sr.pick(DEBRIS), x, y, a: sr.f() * TAU, c: sr.ri(0, 4) });
    }
  }
  const litter = (kinds, want, x0, y0, span, gap = 0.4) => { m.debris ??= []; for (let at = 0, n = 0; n < want && at < want * 20; at++) { const a = sr.f() * TAU, d = Math.sqrt(sr.f()) * span, x = x0 + Math.cos(a) * d, y = y0 + Math.sin(a) * d;
    if (x < 1 || y < 1 || x > C - 1 || y > R - 1 || roadDist(x, y) < 0.3 || wDist(x, y) < 0.3 || ruins.some(q => Math.hypot(q.x - x, q.y - y) < q.ext + 0.5) || m.features.some(f => Math.hypot(f.x - x, f.y - y) < (f.r ?? 2) + gap) || m.debris.some(q => Math.hypot(q.x - x, q.y - y) < (q.t === 'grave' || kinds[0] === 'grave' ? 1.5 : 0.8)) || anchors.some(s => x > s.x - 1 && x < s.x + s.w + 1 && y > s.y - 1 && y < s.y + s.h + 1)) continue;
    m.debris.push({ t: sr.pick(kinds), x, y, a: kinds[0] === 'grave' ? sr.rf(-0.15, 0.15) : sr.f() * TAU, c: sr.ri(0, 4) }); n++; } };
  const free2 = (n, x0, y0, span, r, make) => { for (let at = 0, k = 0; k < n && at < 700; at++) { const d = span * (0.4 + at / 700), x = x0 + sr.rf(-d, d), y = y0 + sr.rf(-d, d); if (!clearOf(x, y, r)) continue; make(x, y); k++; } };
  if (site2?.grove) litter(['flowers'], 22, ...site2.grove);
  if (site2?.hull) { const [x, y, L] = site2.hull; crates(4, x, y, L * 0.75); litter(['plank', 'plank', 'plank', 'sail', 'bones'], 14, x, y, L * 0.95, -0.4); m.debris.push({ t: 'mast', x: site2.mast[0], y: site2.mast[1], a: site2.mast[2], c: 0 }); }
  if (site2?.gallows) { const [x, y] = site2.gallows; litter(['grave'], sr.ri(4, 7), x, y, 8.5, 0.9); litter(['bones'], 5, x, y, 7); }
  if (site2?.farm) { const [x, y] = site2.farm; free2(sr.ri(3, 5), x, y, 9, 1, (u, v) => prop('haystack', u, v, sr.rf(1.5, 2), 1.7, sr.f() * TAU)); free2(1, x, y, 9, 1.55, (u, v) => prop('wagon', u, v, 2.7, 1.5, sr.f() * TAU)); crates(3, x, y, 9); }
  if (m.bog) { litter(['reeds'], clamp(Math.round(C * R / 45), 20, 70), cx, cy, clearR * 1.5 * (C / S + 1) / 2, 0.2); litter(['bones'], 3, cx, cy, clearR); }
  // Metsä: tiheä puusto aukion ympärillä (tiheys säätää määrää); ilman metsää muutama yksittäinen puu
  const trees = site2?.trees ?? [], forest = on('encForest') || site === 'spiders';
  if (m.bog) for (let at = 0, n = 0; at < 600 && n < 9; at++) { const w = clearR * 1.3, x = cx + sr.rf(-w, w) * C / S, y = cy + sr.rf(-w, w), r = sr.rf(0.9, 1.5); if (m.bog(x, y) > -0.5 || !clearOf(x, y, r * 0.7) || trees.some(t => Math.hypot(t.x - x, t.y - y) < 3)) continue; trees.push({ x, y, r, s: sr.ri(1, 1e6), keep: true, dead: true, look: 'bare' }); n++; }
  const nT = forest ? Math.round(C * R / (7 + (5 - (opt.density ?? 5)) * 4)) : rng.ri(3, 7);
  const inClear = (x, y) => Math.hypot((x - cx) * S / C, (y - cy) * S / R) < clearR * (0.85 + 0.35 * N.v(x * 0.25, y * 0.25));
  for (let at = 0; at < nT * 14 && trees.length < nT; at++) {
    const r = rng.rf(0.7, 1.45), x = rng.rf(0.3, C - 0.3), y = rng.rf(0.3, R - 0.3);
    if (inClear(x, y) || roadDist(x, y) < r + 0.4 || wDist(x, y) < r * 0.6 + 0.3 || ruinSd(x, y) < r + 0.9 || cliff(x, y) < r * 0.7 || (ring && Math.hypot(x - ring[0], y - ring[1]) < ring[2] + r + 0.8) || (fire && Math.hypot(x - fire[0], y - fire[1]) < r + 3.2)
      || anchors.some(s => x > s.x - r - 0.8 && x < s.x + s.w + r + 0.8 && y > s.y - r - 0.8 && y < s.y + s.h + r + 0.8)
      || props.some(f => Math.hypot(f.x - x, f.y - y) < f.r + r * 0.9 + 0.3) || trees.some(t => Math.hypot(t.x - x, t.y - y) < (t.r + r) * (forest ? 0.72 : 1.5))) continue;
    trees.push({ x, y, r, s: rng.ri(1, 1e6) });
  }
  // Lampi ja kivikehä: puita (aavikolla palmuja) veden partaalla (keep: aavikon harvennus ei koske näitä)
  if (named === 'oasis' && stream) for (let k = 0, at = 0; k < 16 && at < 700; at++) {
    const [px, py] = sr.pick(stream.pts), a = sr.f() * TAU, d = stream.hw + sr.rf(0.6, 3), x = px + Math.cos(a) * d, y = py + Math.sin(a) * d, r = sr.rf(0.8, 1.4);
    if (x < 0.5 || y < 0.5 || x > C - 0.5 || y > R - 0.5 || wDist(x, y) < 0.45 || !clearOf(x, y, 0.4) || (ring && Math.hypot(x - ring[0], y - ring[1]) < ring[2] + 0.6) || trees.some(t => Math.hypot(t.x - x, t.y - y) < (t.keep ? 1.3 : 0.9))) continue;
    trees.push({ x, y, r, s: sr.ri(1, 1e6), keep: true }); k++;
  }
  m.trees = trees; m.fields = site2?.fields ?? []; m.fences = site2?.fences ?? []; m.fenceRects = [];
  if (site === 'spiders') spinWebs({ m, C, R, S, sr, cx, cy, fire, anchors, trees, roadDist, wDist, ruinSd, prop, clearOf, litter });
  // Suojaa: siirtolohkareita (estävät liikkumisen) ja pensaita (estävät näkyvyyden läpi)
  const bushes = m.bushes = [], openTo = (x, y, r) => clearOf(x, y, r) && !trees.some(t => Math.hypot(t.x - x, t.y - y) < r + t.r * 0.8) && !bushes.some(b => Math.hypot(b.x - x, b.y - y) < r + b.r);
  if (opt.encCover) {
    const area = C * R, at = (near, far) => { const a = sr.f() * TAU, d = sr.rf(near, far); return [cx + Math.cos(a) * d * C / S, cy + Math.sin(a) * d * R / S]; };
    const put = (n, f, r0, r1, make) => { for (let k = 0, q = 0; k < n && q < n * 25; q++) { const [x, y] = f(), r = sr.rf(r0, r1); if (!openTo(x, y, r)) continue; make(x, y, r); k++; } };
    const bush = (x, y, r) => bushes.push({ x, y, r, s: sr.ri(1, 1e6) }), rock = (x, y, r) => stone('boulder', x, y, r);
    // Väijyjien suoja: tiheästi ylityspaikan molemmin puolin
    if (cross) { put(6, () => at(3, 7), 0.6, 1, bush); put(4, () => at(3, 7), 0.55, 0.9, rock); }
    if (spine) put(clamp(Math.round(area / 260), 4, 12), () => at(1, S * 0.9), 0.6, 1.2, rock);
    put(clamp(Math.round(area / 230), 5, 18), () => at(clearR * 0.35, clearR * 1.35), 0.55, 1.05, bush);
    put(clamp(Math.round(area / 330), 3, 12), () => at(clearR * 0.2, clearR * 1.2), 0.5, 1, rock);
  }
  // Astinkivet putouksen alapuolella: kiveltä kivelle pääsee hidastumatta
  if (lair?.stream) { const cells = steppingStones(C, R, lair.line, wDist, polyDist, k => m.grid[k] === OUT); if (cells.length > 2) m.crossings = [{ kind: 'stones', cells }]; }
  const firm = new Set((m.crossings ?? []).flatMap(c => c.cells.map(([x, y]) => y * C + x)));
  // Vesi Foundryyn vesialueena (silta pois)
  if (stream) { m.wet = new Uint8Array(C * R); for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) if (wDist(i + 0.5, j + 0.5) < 0 && (m.ford || m.noBridge || roadDist(i + 0.5, j + 0.5) > 0.2) && !firm.has(j * C + i) && !m.deckAt?.(i + 0.5, j + 0.5) && m.grid[j * C + i] === OUT) m.wet[j * C + i] = 1; }
  roughGround(m, opt, { cx, cy, clearR, fire, ruins, anchors, roadDist, wDist, blockD });
}
function genCastle(m, rng, opt) {
  const C = m.cols, R = m.rows, BT = 0.3, anchors = opt.anchors || [];
  const CP = opt.castle || castlePlan(C, R, opt.seed);
  if (CP.tav && opt.part === 'upper') {
    genTavernUpper(m, rng, { ...opt, village: CP, innRooms: 'private', hasAttic: false, outerClassify: castleWalkClassify(CP) });
    const T = CP.tav; m.wallTypeAt = (x, y) => x > T.x - 0.6 && x < T.x + T.w + 0.6 && y > T.y - 0.6 && y < T.y + T.h + 0.6 ? 'wall' : 'rail';
    castleWalkDoor(m, CP);
    m.castleTowers = CP.towers; return;
  }
  if (CP.tav && opt.part === 'attic') return genTavernUpper(m, rng, { ...opt, village: CP, innRooms: 'private' });
  if (CP.tav && opt.part === 'cellar') return genTavernCellar(m, rng, { ...opt, village: CP });
  m.outside = 'ground'; m.village = true; m.castle = true; m.castleTowers = CP.towers;
  const roads = CP.roads.map(r => ({ pts: r.pts.map(p => p.slice()), hw: r.hw }));
  m.roads = roads;
  const roadDist = (x, y) => { let d = Infinity; for (const r of roads) d = Math.min(d, polyDist(r.pts, x, y) - r.hw); return d; };
  m.roadDist = roadDist; m.streamDist = null;
  // Vallihauta piirretään puron tavoin (vesi, rantaviivat; portin tie ylittää sen nostosiltana)
  if (CP.moat) { m.stream = CP.moat; m.streamDist = (x, y) => polyDist(CP.moat.pts, x, y) - CP.moat.hw; m.moat = true; }
  const moatD = m.streamDist || (() => Infinity);
  const E = CP.E, WT = CP.WT ?? 2, Ts = CP.towers, B = [...(CP.tav ? [{ ...CP.tav, tavern: true }] : []), ...CP.side.map(s => ({ ...s }))];
  const sdE = E ? (u, v) => rectSd(E, u, v) : () => 99, inCourt = (x, y) => sdE(x, y) < -WT / 2 - 0.1;
  const J = B.filter(b => b.join).map(b => b.join);
  m.classify = (u, v) => {
    for (const j of J) if (u >= j.x && u < j.x + j.w && v >= j.y && v < j.y + j.h) return M_MASONRY;
    for (const b of B) if (u >= b.x && u < b.x + b.w && v >= b.y && v < b.y + b.h) return 1;
    for (const T of Ts) { if (Math.abs(u - T.cx) > T.R + 0.1 || Math.abs(v - T.cy) > T.R + 0.1) continue; const d = towerDist(T, u, v); if (d < T.ri) return 1; if (d < T.R) return M_MASONRY; }
    for (const b of B) if (u > b.x - BT && u < b.x + b.w + BT && v > b.y - BT && v < b.y + b.h + BT) return M_MASONRY;
    return Math.abs(sdE(u, v)) < WT / 2 ? M_MASONRY : M_GROUND;
  };
  fillGrid(m);
  placeAnchors(m, anchors);
  const groundAt = (x, y) => m.classify(x, y) === M_GROUND;
  if (CP.gate) { const G = CP.gate; m.openings.push({ x: G.x, y: G.y, nx: G.nx, ny: G.ny, hw: G.hw, hd: WT / 2 + 0.05, kind: 'gate' });
    for (const s of [-1, 1]) { const x = G.x - G.nx * (WT / 2 + 0.5) - G.ny * s * (G.hw + 0.4), y = G.y - G.ny * (WT / 2 + 0.5) + G.nx * s * (G.hw + 0.4); m.features.push({ kind: 'torch', x, y }); m.lights.push({ kind: 'torch', x, y }); } }
  if (CP.tav) tavernGround(m, rng, opt, CP, BT);
  houseInteriors(m, rng, opt, B.filter(b => !b.tavern), BT, (x, y) => Math.hypot(x - CP.cx, y - CP.cy) - 4);
  // L-siiven ja päälinnan välinen ovi (siirretään sivuun, jos kohdalla on portaat)
  for (const b of B.filter(q => q.wing)) {
    const D = b.joinDoor, tx = -D.ny, ty = D.nx, C2 = m.cols;
    const okAt = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return inb(m, i, j) && m.grid[j * C2 + i] === BUILT && !m.stairs.some(st => i >= st.x - 1 && i <= st.x + st.w && j >= st.y - 1 && j <= st.y + st.h); };
    for (const o of [0, 1, -1, 2, -2]) {
      const x = D.x + tx * o, y = D.y + ty * o;
      if (!okAt(x - D.nx * 0.8, y - D.ny * 0.8) || !okAt(x + D.nx * 0.8, y + D.ny * 0.8)) continue;
      const op = { x, y, nx: D.nx, ny: D.ny, hw: 0.5, hd: 0.5, kind: 'door' }; m.openings.push(op); openPassage(m, op); break;
    }
  }
  // Tornit: yksi huone, ovi pihalle (tai muurin vierelle), ampuma-aukko ulos
  const cellsWhere = f => { const out = []; for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) if (m.grid[j * C + i] === BUILT && f(i + 0.5, j + 0.5)) out.push([i, j]); return out; };
  for (const T of Ts) {
    const inner = cellsWhere((u, v) => Math.abs(u - T.cx) < T.R && Math.abs(v - T.cy) < T.R && towerDist(T, u, v) < T.ri);
    if (!inner.length) continue;
    const xs = inner.map(c => c[0]), ys = inner.map(c => c[1]);
    const rr = { id: m.rooms.length, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1, shape: 'tower', cells: inner };
    for (const [i, j] of inner) m.room[j * C + i] = rr.id;
    m.rooms.push(rr);
    const toward = Math.atan2(CP.cy - T.cy, CP.cx - T.cx), dmid = (T.ri + T.R) / 2;
    let spare = null;   // huonosti osuva ovi vain, jos mikään suunta ei kelpaa
    for (const [kind, base, test] of [['door', toward, (x, y) => groundAt(x, y) && inCourt(x, y)], ['door', toward, (x, y) => groundAt(x, y)], ['slit', toward + Math.PI, (x, y) => groundAt(x, y) && sdE(x, y) > 0]]) {
      const hasDoor = m.openings.some(o => o.kind === 'door' && towerDist(T, o.x, o.y) < T.R + 0.1);
      if (kind === 'door' && hasDoor) continue;
      if (kind === 'slit' && !hasDoor && spare) m.openings.push(spare);
      search: for (const hw of kind === 'door' ? [0.5, 0.4, 0.32] : [0.14]) for (let k = 0; k < 180; k++) {
        const a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * TAU / 180;
        const px = T.cx + Math.cos(a) * T.R, py = T.cy + Math.sin(a) * T.R, [nx, ny] = towerNormal(T, px, py);
        const rx = px - T.cx, ry = py - T.cy, dot = rx * nx + ry * ny;
        const op = { x: T.cx + rx - nx * dot + nx * dmid, y: T.cy + ry - ny * dot + ny * dmid, nx, ny, hw, hd: T.t / 2 + 0.25, kind };
        const at = (s, t) => m.classify(op.x + nx * s - ny * t, op.y + ny * s + nx * t);
        if (at(-(op.hd + 0.3), 0) !== 1 || !test(op.x + nx * (op.hd + 0.6), op.y + ny * (op.hd + 0.6))) continue;
        if (at(0, hw + 0.15) !== M_MASONRY || at(0, -hw - 0.15) !== M_MASONRY || at(-(op.hd + 0.3), hw) !== 1 || at(-(op.hd + 0.3), -hw) !== 1) continue;
        if (kind === 'door' && Math.abs(nx) > 0.25 && Math.abs(ny) > 0.25) for (const w of [0.78, 0.66]) {
          if (at(0, w + 0.15) === M_MASONRY && at(0, -w - 0.15) === M_MASONRY && at(-(op.hd + 0.3), w) === 1 && at(-(op.hd + 0.3), -w) === 1
            && test(op.x + nx * (op.hd + 0.6) - ny * w * 0.7, op.y + ny * (op.hd + 0.6) + nx * w * 0.7) && test(op.x + nx * (op.hd + 0.6) + ny * w * 0.7, op.y + ny * (op.hd + 0.6) - nx * w * 0.7)) { op.hw = w; break; } }
        if (kind === 'door' && !(laneOpen(op, T.t / 2) && laneClear(m, op))) { spare ??= op; continue; }   // ruutujen väliin osuva vain, jos parempaa ei löydy
        m.openings.push(op); break search;
      }
    }
    const lc = inner.reduce((a, c) => Math.hypot(c[0] + 0.5 - T.cx, c[1] + 0.5 - T.cy) < Math.hypot(a[0] + 0.5 - T.cx, a[1] + 0.5 - T.cy) ? c : a);
    m.labels.push({ x: lc[0] + 0.5, y: lc[1] + 0.5, anchor: lc });
  }
  // Kaivo pihalle, soihdut pihan reunoille
  const nearB = (x, y, pad) => B.some(b => x > b.x - pad && x < b.x + b.w + pad && y > b.y - pad && y < b.y + b.h + pad);
  for (let at = 0; at < 300; at++) {
    const x = CP.cx + rng.rf(-6, 6), y = (CP.hub?.[1] ?? CP.cy) + rng.rf(-3, 3);
    if (roadDist(x, y) < 1 || nearB(x, y, 1.6) || !inCourt(x, y) || sdE(x, y) > -WT / 2 - 1.5) continue;
    m.features.push({ kind: 'well', x, y }); m.well = [x, y]; break;
  }
  // Puut muurin ulkopuolella
  const trees = [], nT = Math.round(C * R / 70 * rng.rf(0.7, 1.2));
  for (let at = 0; at < nT * 12 && trees.length < nT; at++) {
    const r = rng.rf(0.7, 1.3), x = rng.rf(1, C - 1), y = rng.rf(1, R - 1);
    if (sdE(x, y) < r + 1.8 || roadDist(x, y) < r + 0.4 || moatD(x, y) < r + 0.5 || Ts.some(T => Math.hypot(x - T.cx, y - T.cy) < T.R + r + 1) || trees.some(t => Math.hypot(t.x - x, t.y - y) < (t.r + r) * 0.85)) continue;
    trees.push({ x, y, r, s: rng.ri(1, 1e6) });
  }
  m.trees = trees; m.fields = []; m.fences = []; m.fenceRects = [];
  // Vallihauta Foundryyn vesialueena (nostosilta pois)
  if (m.moat) { m.wet = new Uint8Array(C * R); for (let jj = 0; jj < R; jj++) for (let ii = 0; ii < C; ii++) if (moatD(ii + 0.5, jj + 0.5) < 0 && roadDist(ii + 0.5, jj + 0.5) > 0.2) m.wet[jj * C + ii] = 1; }
  m.houses = B.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h, inn: false, tavern: !!b.tavern, mill: false, out: b.out }));
  for (const o of m.openings) if (o.kind === 'door') openPassage(m, o);
  const e = roads[0]?.pts[0] ?? [C / 2, R - 1];
  m.entrance = [clamp(Math.floor(e[0]), 0, C - 1), clamp(Math.floor(e[1]), 0, R - 1)];
  numberLabels(m, m.entrance);
}
// Suunnitelman kapakkapohja (satama tai kylä); kaikki kerrokset käyttävät samaa.
function designTavernPlan(design, cols, rows) {
  // Katutason tyyppi ratkaisee (yläkerta ja kellari seuraavat sitä).
  const gf = design.floors.find(f => TAVERN_TYPES.includes(f.type) && harborRole(f) === 'ground');
  if (gf ? gf.type === 'inn' : design.floors.some(f => f.type === 'inn')) return innPlan(cols, rows, design.stairSeed, (gf ?? design.floors.find(f => f.type === 'inn')).innShape, design.tavernShape);
  if (gf ? gf.type === 'mansion' : design.floors.some(f => f.type === 'mansion')) return mansionPlan(cols, rows, design.stairSeed);
  if (gf ? gf.type === 'castle' : design.floors.some(f => f.type === 'castle')) { const cg = gf ?? design.floors.find(f => f.type === 'castle'); return castlePlan(cols, rows, design.stairSeed, castleMoatOf(cg), castleKeepOf(cg)); }
  if (gf ? gf.type === 'harbor' : design.floors.some(f => f.type === 'harbor')) return harborPlan(cols, rows, design.stairSeed, design.tavernShape);
  const cf = gf ? (gf.type === 'city' ? gf : null) : design.floors.find(f => f.type === 'city');
  if (cf) return cityPlan(cols, rows, design.stairSeed, cf.density, design.tavernShape, cf.river, cf.riverLife, cf.cityMark, cf.cityStreets);
  const vf = gf || design.floors.find(f => f.type === 'village');
  return vf ? villagePlan(cols, rows, design.stairSeed, vf.density, design.tavernShape) : null;
}
// Sataman yhteinen pohja kaikille kerroksille: laituriviiva, kadut ja kapakka (sisätila kokonaisina ruutuina).
// Kapakan päädyssä on palvelusiipi: edessä eteinen portaineen, takana keittiö (ja varasto). Muu osa on tupa ja oleskeluhuone.
const harborCache = new Map();
function harborPlan(cols, rows, seed, shape) {
  const key = cols + 'x' + rows + ':' + seed + ':' + (shape || '');
  if (!harborCache.has(key)) { if (harborCache.size > 50) harborCache.clear(); harborCache.set(key, makeHarborPlan(cols, rows, seed, shape)); }
  return harborCache.get(key);
}
function makeHarborPlan(C, R, seed, shape) {
  const hr = makeRng((seed ^ 0x7a3b5) >>> 0), Q = harborQ(R), qy = Q - 4, narrow = tavernNarrow(shape, seed);
  const h0 = hr.ri(9, 11), f0 = hr.rf(1.8, 2.1);
  const H = narrow ? clamp(Math.min(Math.floor(qy - 5.4), h0 + 3), 7, 14) : clamp(Math.min(Math.floor(qy - 5.4), h0), 7, 11);
  const W = narrow ? clamp(Math.round(H * (f0 - 1.1)), 10, 11) : clamp(Math.round(H * f0), 12, Math.min(22, Math.floor(C * 0.45)));
  const tav = { x: hr.ri(4, C - 4 - W), y: Math.floor(qy - 2.2 - H), w: W, h: H };
  const spec = tavernSpec(tav, [0, 1], hr.f() < 0.5);
  const roads = [{ pts: [[-1, qy], [C + 1, qy]], hw: 1.2 }];
  const clearTav = pts => { for (let k = 0; k <= 40; k++) { const y = tav.y - 1 + (tav.h + 1) * k / 40;
    for (const x of [tav.x - 0.9, tav.x + tav.w + 0.9]) if (polyDist(pts, x, y) < 1.0) return false; } return true; };
  const upRoad = rx => {
    for (let at = 0; at < 6; at++) { const pts = wavyRoad(hr, [rx + hr.rf(-3, 3), -1], [rx, qy], Math.min(C, R) * 0.05); if (clearTav(pts)) return pts; }
    return [[rx, -1], [rx, qy]];
  };
  // Katu kapakan viereen (sille puolelle, jolla on tilaa), toinen katu isossa kartassa kauemmas
  const left = tav.x - 2.6, right = tav.x + W + 2.6, sides = [left, right].filter(x => x >= 3 && x <= C - 3);
  const r0 = sides.length === 2 ? (hr.f() < 0.5 ? left : right) : sides[0] ?? left;
  roads.push({ pts: upRoad(r0), hw: 1.0 });
  if (C > 60) {
    const far = tav.x + W / 2 < C / 2 ? hr.rf(C * 0.68, C * 0.85) : hr.rf(C * 0.15, C * 0.32);
    roads.push({ pts: upRoad(far), hw: 1.0 });
  }
  return { Q, qy, roads, narrow, ...spec };
}
// Satamasuunnitelman portaat: kapakan eteiseen (katutason, yläkerran ja kellarin väliset), kellarista alas kapakan alle.
function harborStairs(design, cols, rows, HP) {
  const n = design.floors.length, roles = design.floors.map(harborRole);
  const rng = makeRng((design.stairSeed ^ 0x3c5a7) >>> 0), placed = [], links = [], T = HP.tav, hall = HP.hall;
  const inner = new Set((HP.hallInner || []).map(c => c.join()));
  // Muut portaat: talo rakennetaan niiden ympärille, joten ei tielle eikä kapakan viereen.
  const roadOk = s => !HP.roads || HP.roads.every(r => polyDist(r.pts, s.x + s.w / 2, s.y + s.h / 2) - r.hw > 3.4);
  // Majatalon pihan rakennukset ja muuri eivät saa jäädä muiden portaiden alle
  const innOk = s => !HP.inn || ([...(HP.built ?? [])].every(b => !(s.x < b.x + b.w + 3 && b.x < s.x + s.w + 3 && s.y < b.y + b.h + 3 && b.y < s.y + s.h + 3)) && (!HP.estate || Math.abs(rectSd(HP.estate, s.x + s.w / 2, s.y + s.h / 2)) > 4));
  const tavOk = s => !innOk(s) ? false : !T || !(s.x < T.x + T.w + 3 && T.x < s.x + s.w + 3 && s.y < T.y + T.h + 3 && T.y < s.y + s.h + 3);
  // Vain samassa kerroksessa olevat portaat (viereiset yhteydet) ovat toistensa tiellä
  const near = s => placed.filter(p => Math.abs(p.link - s.link) <= 1);
  const clearOf = s => avoidOk(s) && near(s).every(p => !(s.x < p.x + p.w + 1 && p.x < s.x + s.w + 1 && s.y < p.y + p.h + 1 && p.y < s.y + s.h + 1));
  for (let l = 0; l < n - 1; l++) {
    const rs = [roles[l], roles[l + 1]], list = [], inHall = !!T && (rs.includes('upper') || rs.includes('ground')), inTav = !!T && !inHall && rs.includes('cellar');
    const want = inHall ? 1 : design.stairsPerLink || 1;
    for (let k = 0; k < want; k++) {
      const cands = [];
      if (inHall || inTav) {
        const Z = inHall ? hall : { x: T.x + 1, y: T.y + 1, w: T.w - 2, h: T.h - 2 };
        for (const horiz of [true, false]) {
          const w = horiz ? 2 : 1, h = horiz ? 1 : 2;
          for (let y = Z.y; y + h <= Z.y + Z.h; y++) for (let x = Z.x; x + w <= Z.x + Z.w; x++) {
            const s = { x, y, w, h, link: l };
            // Eteisessä portaat seinän vierelle; tuvan puoleinen sarake jää vapaaksi (ovi ja kulku)
            if (inHall && [[x, y], [x + w - 1, y + h - 1]].some(c => inner.has(c.join()))) continue;
            if (inHall && !(x === Z.x || x + w === Z.x + Z.w || y === Z.y || y + h === Z.y + Z.h)) continue;
            if (clearOf(s)) cands.push(s);
          }
        }
      } else {
        for (let at = 0; at < 600 && cands.length < 40; at++) {
          const horiz = rng.f() < 0.5, s = { x: rng.ri(6, cols - 8), y: rng.ri(6, rows - 8), w: horiz ? 2 : 1, h: horiz ? 1 : 2, link: l };
          if (clearOf(s) && roadOk(s) && tavOk(s) && placed.every(p => Math.hypot(p.x - s.x, p.y - s.y) >= 5)) cands.push(s);
        }
      }
      if (!cands.length) break;
      // Kauimmas jo sijoitetuista portaista (eteisessä ylös- ja alasportaat eri päihin)
      const scored = cands.map(s => { const nb = near(s); return [s, (nb.length ? Math.min(...nb.map(p => Math.hypot(p.x - s.x, p.y - s.y))) : 0) + rng.f() * 1.5]; });
      const best = l => l.reduce((a, b) => b[1] > a[1] ? b : a)[0];
      let s = best(scored);
      // Linnan L-siiven seinä ulottuu päälinnan reunaruutuihin: portaat pois siiven vierestä
      const W = HP.castle ? HP.side.find(b => b.wing) : null, inWing = (s, px, py) => s.x < W.x + W.w + px && W.x < s.x + s.w + px && s.y < W.y + W.h + py && W.y < s.y + s.h + py,
        byWing = s => !!W && (inWing(s, 0.5, 0) || inWing(s, 0, 0.5));
      if (byWing(s)) { const ok = scored.filter(q => !byWing(q[0])); if (ok.length) s = best(ok); }
      s.dir = s.w === 2 ? (rng.f() < 0.5 ? 'e' : 'w') : (rng.f() < 0.5 ? 'n' : 's');
      placed.push(s); list.push(s);
    }
    // Kaupungissa kauppahuoneen omat portaat katutasolta yläkertaan ja kellariin (takaseinän vierelle)
    const MG = merchRect(HP);
    if (MG && rs.includes('ground') && (rs.includes('upper') || rs.includes('cellar'))) {
      const cands = [];
      for (const horiz of [true, false]) { const w = horiz ? 2 : 1, h = horiz ? 1 : 2;
        for (let y = MG.y + 1; y + h <= MG.y + MG.h - 1; y++) for (let x = MG.x + 1; x + w <= MG.x + MG.w - 1; x++) {
          if (!(x === MG.x + 1 || x + w === MG.x + MG.w - 1 || y === MG.y + 1 || y + h === MG.y + MG.h - 1)) continue;
          const st = { x, y, w, h, link: l }; if (!clearOf(st)) continue;
          const rd = HP.roads ? Math.min(...HP.roads.map(r => polyDist(r.pts, x + w / 2, y + h / 2) - r.hw)) : 0;
          cands.push([st, rd + rng.f() * 0.5]); } }
      if (cands.length) { const st = cands.reduce((a, b) => b[1] > a[1] ? b : a)[0]; st.dir = st.w === 2 ? (rng.f() < 0.5 ? 'e' : 'w') : (rng.f() < 0.5 ? 'n' : 's'); placed.push(st); list.push(st); }
    }
    // Linnassa kierreportaat muurin torneista muurinharjalle (pohjakerros ↔ yläkerta)
    if (HP.castle && HP.towers && rs.includes('ground') && rs.includes('upper')) for (const st of wallTowerStairs(HP, l)) { placed.push(st); list.push(st); }
    // Katutason ja kellarin välillä lisäksi laivojen portaat kannelta ruumaan
    if (rs.includes('ground') && rs.includes('cellar') && HP.Q) {
      const gf = design.floors.find(f => harborRole(f) === 'ground');
      if (gf) for (const S of harborShips(makeRng((gf.seed ^ 0x4a1b0) >>> 0), cols, rows, HP.Q).ships) { const st = shipHatchStair(S); if (st) list.push({ ...st, link: l }); }
    }
    links.push(list);
  }
  // Kellarien alla olevat luolastot: vain viereisten kerrosvälien portaat ovat tiellä
  const free = s => [design.floors[s.link], design.floors[s.link + 1]].every(f => ['dungeon', 'cave', 'sewer', 'mine'].includes(f.type));
  return fillEmptyLinks(links, cols, rows, design.stairSeed, [[free, 1, false]]);
}
// Kaupungin kauppahuone maailman koordinaatteina (vain kaupungin pohjassa)
function merchRect(HP) { return HP && HP.city && HP.merch ? HP.rectG(HP.merch.a0, HP.merch.b0, HP.merch.a1, HP.merch.b1) : null; }
// Kauppahuone ylä- tai kellarikerroksessa: vain jos sinne johtavat portaat
function merchOn(HP, anchors) {
  const G = merchRect(HP); if (!G) return null;
  return (anchors || []).some(s => s.x >= G.x && s.y >= G.y && s.x + s.w <= G.x + G.w && s.y + s.h <= G.y + G.h) ? G : null;
}
function merchClassify(m, G, BT, empty) {
  const base = m.classify;
  m.classify = (u, v) => { const c = base(u, v); if (c !== empty) return c;
    return u >= G.x && u < G.x + G.w && v >= G.y && v < G.y + G.h ? 1 : u > G.x - BT && u < G.x + G.w + BT && v > G.y - BT && v < G.y + G.h + BT ? M_MASONRY : empty; };
}
function merchInterior(m, rng, opt, G, kinds, BT, windows) {
  const C = m.cols, inner = [];
  for (let j = G.y; j < G.y + G.h; j++) for (let i = G.x; i < G.x + G.w; i++) if (m.grid[j * C + i] === BUILT) inner.push([i, j]);
  if (!inner.length) return;
  const L = layoutInterior(m, rng, { ...opt, loops: 0 }, inner, { cx: G.x + G.w / 2, cy: G.y + G.h / 2, size: 3, layout: 'rooms',
    target: clamp(Math.round(inner.length / 18), 2, 4), floorAt: (u, v) => u > G.x && u < G.x + G.w && v > G.y && v < G.y + G.h, doorType: () => 'door' });
  const rs = L.rooms.filter(r => !r.corridor).sort((a, b) => b.cells.length - a.cells.length);
  rs.forEach((r, k) => { r.tkind = kinds[Math.min(k, kinds.length - 1)]; });
  if (windows) for (const r of rs) {
    const cand = [];
    for (const [i, j] of r.cells) { if (L.stairCell.has(j * C + i) || L.doorCell.has(j * C + i)) continue;
      for (const [nx, ny] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) { const on = nx < 0 ? i === G.x : nx > 0 ? i === G.x + G.w - 1 : ny < 0 ? j === G.y : j === G.y + G.h - 1;
        if (on) cand.push([i + 0.5 + nx * (0.5 + BT / 2), j + 0.5 + ny * (0.5 + BT / 2), nx, ny]); } }
    if (!cand.length) continue;
    const [x, y, nx, ny] = cand[Math.floor(cand.length / 2)];
    m.openings.push({ x, y, nx, ny, hw: 0.4, hd: BT / 2 + 0.2, kind: 'window' });
  }
  const big = rs[0]; if (big) { const c = big.cells.filter(([i, j]) => !L.stairCell.has(j * C + i))[Math.floor(big.cells.length / 2)]; if (c) { m.features.push({ kind: 'lantern', x: c[0] + 0.5, y: c[1] + 0.5 }); m.lights.push({ kind: 'lantern', x: c[0] + 0.5, y: c[1] + 0.5 }); } }
  areaLabels(m, rs, L.stairCell);
  m.merchFloor = G;
}
// Kapakan suorakaiteet: eteinen, keittiö, varasto, oleskeluhuone; tupa on loput.
function tavernRects(HP) {
  const F = tavFrame(HP.tav, HP.front), { Wl, Hl } = F, { wingLeft, sw, hd } = HP, backH = Hl - hd, wa = wingLeft ? 0 : Wl - sw;
  let store, kitchen;
  if (backH >= 7) { store = { a: wa, b: 0, w: sw, h: 3 }; kitchen = { a: wa, b: 3, w: sw, h: backH - 3 }; }
  else { kitchen = { a: wa, b: 0, w: sw, h: backH }; store = { a: wingLeft ? sw : Wl - sw - 4, b: 0, w: 4, h: 3 }; }
  const main = Wl - sw, cw = main >= 9 ? clamp(Math.round(main * 0.4), 4, Math.min(7, main - 5)) : 0;
  const commons = cw ? { a: wingLeft ? Wl - cw : 0, b: 0, w: cw, h: Hl } : null;
  return { entry: HP.hall, kitchen: F.rectG(kitchen), store: F.rectG(store), commons: F.rectG(commons) };
}
const inRectC = (r, i, j) => !!r && i >= r.x && i < r.x + r.w && j >= r.y && j < r.y + r.h;
// Kapakan katutaso: tupa (ydin), eteinen portaineen, keittiö, varasto, oleskeluhuone; ovet, ikkunat, tulisijat, lyhdyt.
function tavernGround(m, rng, opt, HP, BT) {
  const C = m.cols, T = HP.tav, RC = tavernRects(HP), groups = { taproom: [], entry: [], kitchen: [], store: [], commons: [] };
  for (let j = T.y; j < T.y + T.h; j++) for (let i = T.x; i < T.x + T.w; i++) {
    if (m.grid[j * C + i] !== BUILT) continue;
    const k = ['entry', 'kitchen', 'store', 'commons'].find(q => inRectC(RC[q], i, j)) || 'taproom';
    groups[k].push([i, j]);
  }
  const parts = [{ cells: groups.taproom, core: true, kind: 'taproom' }, ...['entry', 'kitchen', 'store', 'commons'].filter(k => groups[k].length).map(k => ({ cells: groups[k], kind: k }))];
  const inner = parts.flatMap(p => p.cells);
  const L = layoutInterior(m, rng, { ...opt, loops: 0 }, inner, { cx: T.x + T.w / 2, cy: T.y + T.h / 2, size: 3, layout: 'hall', parts,
    floorAt: (u, v) => u > T.x && u < T.x + T.w && v > T.y && v < T.y + T.h,
    doorType: (a, b) => [a.tkind, b.tkind].includes('commons') && [a.tkind, b.tkind].includes('taproom') ? 'open' : 'door' });
  const kindAt = (i, j) => m.rooms[m.room[j * C + i]]?.tkind;
  const used = new Set(), sides = tavernSides(T, BT);
  const groundAt = (x, y) => m.classify(x, y) === M_GROUND;
  const free = c => !L.doorCell.has(c[1] * C + c[0]) && !L.stairCell.has(c[1] * C + c[0]) && !used.has(c.join());
  const opening = (side, c, kind) => { const p = side.face(c); m.openings.push({ x: p[0], y: p[1], nx: side.n[0], ny: side.n[1], hw: kind === 'door' ? 0.5 : 0.4, hd: BT / 2 + 0.2, kind }); used.add(c.join()); return p; };
  const outOk = (side, c) => { const p = side.face(c); return groundAt(p[0] + side.n[0] * (BT / 2 + 0.6), p[1] + side.n[1] * (BT / 2 + 0.6)); };
  // Pääovi tupaan rantakadun puolelta, keskeltä tupaa; lyhdyt molemmin puolin
  const fn = HP.front, front = sides.find(s => s.n[0] === fn[0] && s.n[1] === fn[1]), fc = front.cells.filter(c => kindAt(...c) === 'taproom' && free(c) && outOk(front, c));
  const ax = fn[0] ? 1 : 0, mid = fc.length ? (fc[0][ax] + fc[fc.length - 1][ax]) / 2 : 0;
  fc.sort((a, b) => Math.abs(a[ax] - mid) - Math.abs(b[ax] - mid));
  let door = null;
  if (fc.length) { const p = opening(front, fc[0], 'door'); door = { x: p[0], y: p[1], n: front.n };
    for (const s of [-1, 1]) { const tx = p[0] + fn[0] * 0.45 - fn[1] * s * 0.85, ty = p[1] + fn[1] * 0.45 + fn[0] * s * 0.85; m.features.push({ kind: 'lantern', x: tx, y: ty }); m.lights.push({ kind: 'lantern', x: tx, y: ty }); } }
  // Takaovi keittiöstä pihalle (takaseinä tai pääty)
  for (const s of shuffled(rng, sides)) {
    if (s === front) continue;
    const kc = s.cells.filter(c => kindAt(...c) === 'kitchen' && free(c) && outOk(s, c));
    if (kc.length) { opening(s, kc[Math.floor(kc.length / 2)], 'door'); break; }
  }
  // Oleskeluhuoneelle oma ovi päädystä joskus
  if (RC.commons && rng.f() < 0.5) for (const s of sides) {
    if (s.n[0] * fn[0] + s.n[1] * fn[1] !== 0) continue;
    const cc = s.cells.filter(c => kindAt(...c) === 'commons' && free(c) && outOk(s, c));
    if (cc.length) { opening(s, cc[Math.floor(cc.length / 2)], 'door'); break; }
  }
  // Ikkunat: tupa, oleskeluhuone, eteinen ja keittiö, noin joka kolmas ruutu
  for (const s of sides) s.cells.forEach((c, k) => {
    const kd = kindAt(...c); if (!kd || kd === 'store' || k % 3 !== 1 || !free(c) || !outOk(s, c)) return;
    const p = s.face(c); if (m.openings.some(o => o.kind === 'door' && Math.hypot(o.x - p[0], o.y - p[1]) < 1.5)) return;
    opening(s, c, 'window');
  });
  // Tulisijat tupaan, oleskeluhuoneeseen ja keittiöön
  const faceOf = (i, j) => { for (const s of sides) for (const c of s.cells) if (c[0] === i && c[1] === j && !used.has(c.join())) { const p = s.face(c); return [p[0] - s.n[0] * BT / 2, p[1] - s.n[1] * BT / 2, s.n[0], s.n[1]]; } return null; };
  for (const r of L.rooms) if (['taproom', 'commons', 'kitchen'].includes(r.tkind)) addHearth(m, rng, { ...L, rooms: [r] }, faceOf);
  areaLabels(m, L.rooms.filter(r => !r.corridor), L.stairCell);
  return door;
}
// Suorakaiteen ulkoseinät: normaali, seinän solut ja solun ulkopinnan kohta.
function tavernSides(T, BT) {
  const mk = (n, cells) => ({ n, cells, face: ([i, j]) => [i + 0.5 + n[0] * (0.5 + BT / 2), j + 0.5 + n[1] * (0.5 + BT / 2)] });
  const xs = [], ys = []; for (let i = T.x; i < T.x + T.w; i++) xs.push(i); for (let j = T.y; j < T.y + T.h; j++) ys.push(j);
  return [mk([0, 1], xs.map(i => [i, T.y + T.h - 1])), mk([0, -1], xs.map(i => [i, T.y])), mk([-1, 0], ys.map(j => [T.x, j])), mk([1, 0], ys.map(j => [T.x + T.w - 1, j]))];
}
// Kapakan yläkerta: käytävä (portaiden tasanne siiven päässä) ja majoitushuoneet molemmin puolin; ympärillä tyhjää.
function genTavernUpper(m, rng, opt) {
  const HP = opt.harbor || opt.village, T = HP.tav, C = m.cols, BT = 0.3, F = tavFrame(T, HP.front), { Wl, Hl } = F;
  const attic = opt.part === 'attic';
  m.outside = 'air'; m.tavernFloor = attic ? 'attic' : 'upper';
  // Ullakon kattolappeet: harja pitkittäin, räystäiden puolella matala katto (polvipuu noin 1,2 ruudun päässä seinästä)
  if (attic) { const p0 = F.toG(0, 0), pa = F.toG(1, 0), pb = F.toG(0, 1); m.attic = { c0: [p0[0] + 0.5, p0[1] + 0.5], ea: [pa[0] - p0[0], pa[1] - p0[1]], eb: [pb[0] - p0[0], pb[1] - p0[1]], Wl, Hl }; }
  m.classify = (u, v) => u >= T.x && u < T.x + T.w && v >= T.y && v < T.y + T.h ? 1 : u > T.x - BT && u < T.x + T.w + BT && v > T.y - BT && v < T.y + T.h + BT ? M_MASONRY : opt.outerClassify ? opt.outerClassify(u, v) : M_AIR;
  const MG = attic ? null : merchOn(HP, opt.anchors);
  if (MG) merchClassify(m, MG, BT, M_AIR);
  fillGrid(m);
  placeAnchors(m, opt.anchors || []);
  const cw = Hl >= 8 ? 2 : 1, cr = Math.floor((Hl - cw) / 2), hall = HP.hall, hallA = HP.wingLeft ? 0 : Wl - HP.sw;
  // Tasanne vain portaiden kohdalle (paikallinen a-väli), muu siiven osa huoneiksi
  const sa = []; for (const s of (opt.anchors || []).filter(s => inRectC(hall, s.x, s.y))) for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) sa.push(F.toL(i, j)[0]);
  const la0 = sa.length ? Math.max(hallA, Math.min(...sa) - 1) : hallA, la1 = sa.length ? Math.min(hallA + HP.sw, Math.max(...sa) + 2) : hallA + 3;
  const land = { a: la0, b: cr, w: Math.max(3, la1 - la0), h: Hl - cr };
  const inL = (r, a, b) => a >= r.a && a < r.a + r.w && b >= r.b && b < r.b + r.h;
  // Huonerivit: leveys 3–4 ruutua; kaukaisin pää on isännän huone (leveämpi)
  const strip = (a0, a1, b0, b1) => {
    const out = [], total = a1 - a0; if (total < 3 || b1 <= b0) return out;
    const n = Math.max(1, Math.round(total / 3.6)), base = Math.floor(total / n); let extra = total - base * n, a = a0;
    for (let k = 0; k < n; k++) { const w = base + (extra-- > 0 ? 1 : 0); out.push({ a, b: b0, w, h: b1 - b0 }); a += w; }
    return out;
  };
  const aboveR = strip(0, Wl, 0, cr), belowR = strip(0, land.a, cr + cw, Hl).concat(strip(land.a + land.w, Wl, cr + cw, Hl));
  const rooms = aboveR.concat(belowR);
  const farIdx = HP.wingLeft ? aboveR.length - 1 : 0;
  if (aboveR.length >= 3 && aboveR[farIdx].w < 5) { const nb = HP.wingLeft ? farIdx - 1 : farIdx + 1, a = aboveR[farIdx], b = aboveR[nb];
    a.a = Math.min(a.a, b.a); a.w = a.w + b.w; rooms.splice(rooms.indexOf(b), 1); }
  const inner = [], cor = [], byRoom = new Map(rooms.map(r => [r, []]));
  for (let b = 0; b < Hl; b++) for (let a = 0; a < Wl; a++) {
    const [i, j] = F.toG(a, b); if (!inb(m, i, j) || m.grid[j * C + i] !== BUILT) continue;
    inner.push([i, j]);
    if ((b >= cr && b < cr + cw) || inL(land, a, b)) { cor.push([i, j]); continue; }
    const r = rooms.find(q => inL(q, a, b)); if (r) byRoom.get(r).push([i, j]); else cor.push([i, j]);
  }
  const keeper = aboveR[farIdx] && rooms.includes(aboveR[farIdx]) ? aboveR[farIdx] : null;
  // Huoneiden tyypit: yläkerrassa vierashuoneet (isännän huone, ellei ullakkoa ole), yhteismakuusaleissa takarivi
  // yhdistetään 1–2 saliksi. Ullakolla isännän kamari ja työhuone takarivissä, palvelijoiden kamarit ja päätyjen vinttikomerot.
  const kindOf = new Map();
  // Kun isäntä asuu ullakolla, yläkerran päätyhuonekin voi kuulua yhteismakuusaliin
  const back = aboveR.filter(r => rooms.includes(r) && (r !== keeper || (!attic && opt.hasAttic))).sort((a, b) => a.a - b.a);
  if (attic) {
    if (keeper) kindOf.set(keeper, 'innkeeper');
    const nearK = back.slice().sort((a, b) => Math.abs(a.a - (keeper?.a ?? 0)) - Math.abs(b.a - (keeper?.a ?? 0)))[0];
    if (nearK) kindOf.set(nearK, 'study');
    for (const r of rooms) if (!kindOf.has(r)) kindOf.set(r, r.a === 0 || r.a + r.w === Wl ? 'store' : 'bedroom');
  } else {
    if (keeper) kindOf.set(keeper, opt.hasAttic ? 'guestroom' : 'innkeeper');
    const style = opt.innRooms === 'dorm' || opt.innRooms === 'private' ? opt.innRooms : opt.innRooms === 'random' ? (makeRng((opt.seed ^ 0xd02a1) >>> 0).f() < 0.5 ? 'dorm' : 'private') : 'private';
    if (style === 'dorm' && back.length >= 2) {
      const groups = back.length >= 4 ? [back.slice(0, Math.ceil(back.length / 2)), back.slice(Math.ceil(back.length / 2))] : [back];
      for (const g of groups) {
        const d = { a: g[0].a, b: g[0].b, w: g[g.length - 1].a + g[g.length - 1].w - g[0].a, h: g[0].h };
        for (const r of g) { byRoom.get(r).forEach(c => (byRoom.get(d) || byRoom.set(d, []).get(d)).push(c)); rooms.splice(rooms.indexOf(r), 1); }
        rooms.push(d); kindOf.set(d, 'dormitory');
      }
      m.innRooms = 'dorm';
    }
    for (const r of rooms) if (!kindOf.has(r)) kindOf.set(r, 'guestroom');
  }
  const parts = [{ cells: cor, core: true, corridor: true }, ...rooms.filter(r => byRoom.get(r)?.length).map(r => ({ cells: byRoom.get(r), kind: kindOf.get(r) }))];
  const L = layoutInterior(m, rng, { ...opt, loops: 0 }, inner, { cx: T.x + T.w / 2, cy: T.y + T.h / 2, size: 3, layout: 'corridor', parts,
    floorAt: (u, v) => u > T.x && u < T.x + T.w && v > T.y && v < T.y + T.h, doorType: () => 'door' });
  // Ikkuna jokaiseen huoneeseen ulkoseinälle, käytävän päihin myös
  const sides = tavernSides(T, BT), used = new Set(), fn = HP.front;
  for (const r of L.rooms) {
    const cand = [];
    for (const s of sides) for (const c of s.cells) if (m.room[c[1] * C + c[0]] === r.id && !L.stairCell.has(c[1] * C + c[0]) && !L.doorCell.has(c[1] * C + c[0])) cand.push([s, c]);
    if (!cand.length) continue;
    const picks = r.corridor ? cand.filter(([s]) => s.n[0] * fn[0] + s.n[1] * fn[1] === 0) : [cand[Math.floor(cand.length / 2)]];
    for (const [s, c] of picks.slice(0, 2)) { if (used.has(c.join())) continue; const p = s.face(c); m.openings.push({ x: p[0], y: p[1], nx: s.n[0], ny: s.n[1], hw: 0.4, hd: BT / 2 + 0.2, kind: 'window' }); used.add(c.join()); }
  }
  const corR = L.rooms.find(r => r.corridor);
  if (corR) { const c = corR.cells.filter(([i, j]) => !L.stairCell.has(j * C + i))[Math.floor(corR.cells.length / 2)]; if (c) m.lights.push({ kind: 'lantern', x: c[0] + 0.5, y: c[1] + 0.5 }); }
  areaLabels(m, L.rooms.filter(r => !r.corridor), L.stairCell);
  if (MG) merchInterior(m, rng, opt, MG, ['bedroom', 'study', 'bedroom', 'store'], BT, true);
  m.houses = [];
  numberLabels(m, m.stairs[0] ? [m.stairs[0].x, m.stairs[0].y] : centerCell(m.rooms[0]));
}
// Kapakan kellari: kapakan pohjan kokoinen, kallion ympäröimä; olut- ja viinikellari sekä varastot.
const SMUGGLERS = ['cave', 'tunnel', 'none'];
function genTavernCellar(m, rng, opt) {
  const HP = opt.harbor || opt.village, T = HP.tav, C = m.cols, BT = 0.4;
  m.outside = 'rock'; m.tavernFloor = 'cellar';
  // Satamassa salakuljettajien tunneli kellarista suoraan alas veden suuntaan (kartan reunaan), salaovi kellariin.
  let tun = null;
  if (opt.harbor && HP.front && HP.front[1] === 1) {
    const stairX = new Set((opt.anchors || []).flatMap(s => Array.from({ length: s.w }, (_, k) => s.x + k)));
    const xs = []; for (let x = T.x + 1; x < T.x + T.w - 1; x++) if (!stairX.has(x)) xs.push(x);
    if (xs.length) tun = { x: xs[Math.floor(rng.f() * xs.length)], y0: T.y + T.h };
  }
  // Salakuljettajien reitti: meriluola laitureineen, pelkkä tunneli rantaan tai ei reittiä
  const smug = opt.smugglers === 'random' ? SMUGGLERS[Math.floor(makeRng((Math.imul(opt.seed, 0x9e3779b1) ^ 0x50a66) >>> 0).f() * 3)] : opt.smugglers ?? 'cave';
  if (smug === 'none') tun = null;
  // Satamassa laiturin edessä vettä; laivojen ruumat niiden kohdalla, joihin katutasolta johtavat portaat.
  const Q = opt.harbor ? HP.Q : null, anchors = opt.anchors || [];
  const holds = Q && opt.groundSeed != null ? harborShips(makeRng((opt.groundSeed ^ 0x4a1b0) >>> 0), C, m.rows, Q).ships
    .filter(S => anchors.some(a => a.x + a.w > S.bx0 && a.x < S.bx1 && a.y + a.h > S.by0 && a.y < S.by1)) : [];
  // Meriluola: tunneli päättyy rantakallion alle luolaan. Luolan alaosa on allas (vettä, uitavissa), josta kapea suu
  // johtaa merelle; puulaituri altaaseen ja lyhty. Luola on kokonaan rantaviivan yläpuolella.
  let sea = null;
  if (tun && Q != null && smug === 'cave') {
    const sr = makeRng((opt.seed ^ 0x5eac0) >>> 0), nz = makeNoise((opt.seed ^ 0x5eac1) >>> 0);
    const rx = sr.rf(4.5, 6), room = Q - (T.y + T.h) - 0.8, ry = Math.min(sr.rf(2.3, 2.9), (room - 0.4) / 2.25);
    const cx = clamp(tun.x + 0.5 + sr.rf(-2.5, 2.5), rx + 1.5, C - rx - 1.5), cy = Q - ry - 0.35, mx = cx + sr.rf(-1.5, 1.5);
    const blob = (u, v) => Math.hypot((u - cx) / rx, (v - cy) / ry) < 1 + (nz.fbm(u * 0.45, v * 0.45, 2) - 0.5) * 0.4;
    const blocked = holds.some(S => S.bx1 > cx - rx - 1 && S.bx0 < cx + rx + 1 && S.by0 < Q + 1);
    if (!blocked && ry >= 1.8) {
      const waterV = cy + ry * 0.05, px = Math.round(cx + sr.rf(-2, 2)) - 1;
      const inside = (u, v) => v < Q && ((blob(u, v) && v < Q - 0.5) || (Math.abs(u - mx) < 1.4 && v > waterV));
      const pier = { x: px, y: Math.floor(cy - 0.6), w: 2, h: Math.max(2, Math.round(Q - 0.9 - Math.floor(cy - 0.6))) };
      sea = { cx, cy, rx, ry, mx, inside, waterV, pier, Q };
    }
  }
  let tunEnd = Q ?? m.rows;
  if (sea) { let v = tun.y0; while (v < Q && !sea.inside(tun.x + 0.5, v + 0.5)) v++; tunEnd = Math.min(Q, v + 1); }
  const inTun = (u, v) => tun && u >= tun.x && u < tun.x + 1 && v >= tun.y0 - 0.5 && v < tunEnd;
  const inPier = (u, v) => sea && u >= sea.pier.x && u < sea.pier.x + sea.pier.w && v >= sea.pier.y && v < sea.pier.y + sea.pier.h;
  m.classify = (u, v) => {
    for (const S of holds) if (u > S.bx0 && u < S.bx1 && v > S.by0 && v < S.by1) { const d = S.sd(u, v); if (d < -0.22) return 1; if (d < 0) return M_MASONRY; }
    if (inPier(u, v) && sea.inside(u, v)) return 1;
    if (sea && sea.inside(u, v)) return 2;
    if (inTun(u, v)) return 1;
    if (u >= T.x && u < T.x + T.w && v >= T.y && v < T.y + T.h) return 1;
    if (u > T.x - BT && u < T.x + T.w + BT && v > T.y - BT && v < T.y + T.h + BT) return M_MASONRY;
    return Q != null && v >= Q ? M_AIR : 0;
  };
  if (Q != null) {
    m.woodRects = holds.map(S => ({ x0: S.bx0, y0: S.by0, x1: S.bx1, y1: S.by1 })).concat(sea ? [{ x0: sea.pier.x, y0: sea.pier.y, x1: sea.pier.x + sea.pier.w, y1: sea.pier.y + sea.pier.h }] : []);
    m.isWater = (u, v) => m.classify(u, v) === M_AIR; m.waterBelow = true;
    // Rantaviiva (luolan reuna veteen, laiturin reunat) on Foundryssa kaide: estää kulun, ei näkyvyyttä
    m.wallTypeAt = (x, y) => [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]].some(([a, b]) => m.isWater(x + a, y + b)) ? 'rail' : 'wall';
  }
  const MGc = merchOn(HP, anchors); if (MGc) merchClassify(m, MGc, BT, 0);
  fillGrid(m);
  placeAnchors(m, anchors);
  // Tunneli ei ulotu ruumien alueelle; kapakan kellari jaetaan vain omista soluistaan
  const inTav = (i, j) => i >= T.x && i < T.x + T.w && j >= T.y && j < T.y + T.h;
  const inner = []; for (let j = T.y; j < T.y + T.h; j++) for (let i = T.x; i < T.x + T.w; i++) if (m.grid[j * C + i] === BUILT) inner.push([i, j]);
  void inTav;
  const L = layoutInterior(m, rng, { ...opt, loops: Math.min(opt.loops, 0.3) }, inner, { cx: T.x + T.w / 2, cy: T.y + T.h / 2, size: 3, layout: 'rooms',
    target: clamp(Math.round(inner.length / 24), 2, 5), floorAt: (u, v) => u > T.x && u < T.x + T.w && v > T.y && v < T.y + T.h });
  const rs = L.rooms.filter(r => !r.corridor).sort((a, b) => b.cells.length - a.cells.length);
  rs.forEach((r, k) => { r.tkind = k === 0 ? 'cellar' : k === 1 ? 'store' : rng.pick(['cellar', 'store']); });
  if (tun) {
    const cells = []; for (let y = tun.y0; y < tunEnd; y++) cells.push([tun.x, y]);
    const r = { id: m.rooms.length, cells, corridor: true, tkind: 'tunnel' }; m.rooms.push(r);
    for (const [x, y] of cells) { m.grid[y * C + x] = BUILT; m.room[y * C + x] = r.id; }
    m.doors.push({ rx: tun.x, ry: tun.y0 - 1, dx: 0, dy: 1, type: 'secret' });
    m.smuggler = { x: tun.x + 0.5, y: tunEnd - 0.5 };
  }
  if (sea) {
    const cells = []; for (let j = 0; j < m.rows; j++) for (let i = 0; i < C; i++) { const k = j * C + i; if (m.room[k] >= 0) continue; if (m.grid[k] === CAVE || (m.grid[k] === BUILT && inPier(i + 0.5, j + 0.5))) cells.push([i, j]); }
    if (cells.length >= 4) {
      const xs = cells.map(c => c[0]), ys = cells.map(c => c[1]);
      const r = { id: m.rooms.length, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1, shape: 'cave', cells, tkind: 'seacave' };
      for (const [i, j] of cells) m.room[j * C + i] = r.id; m.rooms.push(r);
      const lx = sea.pier.x + 1, ly = sea.pier.y + sea.pier.h - 0.5; m.features.push({ kind: 'lantern', x: lx, y: ly }); m.lights.push({ kind: 'lantern', x: lx, y: ly });
      const dry = cells.filter(([i, j]) => m.grid[j * C + i] === CAVE && j + 0.5 < sea.waterV).sort((a, b) => Math.hypot(a[0] + 0.5 - sea.cx, a[1] + 0.5 - sea.cy + 1) - Math.hypot(b[0] + 0.5 - sea.cx, b[1] + 0.5 - sea.cy + 1));
      const [li, lj] = dry[0] || cells[0]; m.labels.push({ x: li + 0.5, y: lj + 0.5, anchor: [li, lj] });
      m.seaCave = sea;
      // Altaan vesi (aaltoviivat ja Foundryn vesialue): luolan lattia alaosassa, ei laituria
      m.seaWater = (u, v) => v >= sea.waterV && sea.inside(u, v) && !inPier(u, v);
    }
  }
  if (Q != null) m.cliffQ = Q;
  areaLabels(m, rs, L.stairCell);
  // Laivojen ruumat: isossa laivassa perässä varasto ja keulassa miehistön tilat, keskellä ruuma portaineen
  for (const S of holds) {
    const cells = [];
    for (let j = Math.floor(S.by0); j <= S.by1; j++) for (let i = Math.floor(S.bx0); i <= S.bx1; i++) if (inb(m, i, j) && m.grid[j * C + i] === BUILT && S.sd(i + 0.5, j + 0.5) < -0.22) cells.push([i, j]);
    if (cells.length < 4) continue;
    const sOf = j => (j + 0.5 - S.cy) * S.bowDir, big = S.Ls >= 11;
    const aftCut = (Math.round(S.Y(-S.Ls / 2 + Math.max(2, S.Ls * 0.22))) - S.cy) * S.bowDir, foreCut = S.Ls >= 14 ? (Math.round(S.Y(S.Ls / 2 - Math.max(3, S.Ls * 0.25))) - S.cy) * S.bowDir : null;
    const zoneOf = ([, j]) => big && sOf(j) < aftCut ? 'store' : foreCut != null && sOf(j) > foreCut ? 'crew' : 'hold';
    const stairs = m.stairs.filter(st => st.x + st.w > S.bx0 && st.x < S.bx1 && st.y + st.h > S.by0 && st.y < S.by1);
    const zone = new Map(cells.map(c => [c[1] * C + c[0], zoneOf(c)]));
    for (const st of stairs) { const z = zone.get(st.y * C + st.x) || 'hold'; for (let j = st.y; j < st.y + st.h; j++) for (let i = st.x; i < st.x + st.w; i++) if (zone.has(j * C + i)) zone.set(j * C + i, z); }
    const groups = {}; for (const c of cells) (groups[zone.get(c[1] * C + c[0])] ||= []).push(c);
    // Liian pieni pääty ruumaan
    for (const z of ['store', 'crew']) if (groups[z] && groups[z].length < 5) { (groups.hold ||= []).push(...groups[z]); delete groups[z]; }
    const parts = ['hold', 'store', 'crew'].filter(z => groups[z]?.length).map(z => ({ cells: groups[z], kind: z }));
    const HL = layoutInterior(m, rng, { ...opt, loops: 0 }, cells, { cx: S.cx, cy: S.cy, size: 2, layout: 'rooms', parts, doorType: () => 'door',
      floorAt: (u, v) => S.sd(u, v) < -0.22 });
    const hr0 = HL.rooms.find(r => r.tkind === 'hold');
    if (hr0) { const c = hr0.cells.filter(([i, j]) => !HL.stairCell.has(j * C + i) && !HL.doorCell.has(j * C + i)); if (c.length) { const [i, j] = c[Math.floor(c.length / 2)]; m.features.push({ kind: 'lantern', x: i + 0.5, y: j + 0.5 }); m.lights.push({ kind: 'lantern', x: i + 0.5, y: j + 0.5 }); } }
    areaLabels(m, HL.rooms, HL.stairCell);
  }
  if (MGc) merchInterior(m, rng, opt, MGc, ['store', 'cellar', 'store'], BT, false);
  m.houses = [];
  numberLabels(m, m.stairs[0] ? [m.stairs[0].x, m.stairs[0].y] : centerCell(m.rooms[0]));
}
function harborShip(cx, cy, Ls, B, bowDir, C, R) {
  const aft = -Ls / 2, bow = Ls / 2, sternW = B * 0.8, tStern = Ls * 0.2, bowStart = Ls * 0.05;
  const halfW = s => {
    if (s < aft || s > bow) return 0;
    if (s < aft + tStern) { const q = (s - aft) / tStern; return sternW + (B - sternW) * (1 - (1 - q) * (1 - q)); }
    if (s < bowStart) return B;
    const q = (s - bowStart) / (bow - bowStart); return B * Math.pow(Math.max(0, 1 - Math.pow(q, 1.8)), 0.8);
  };
  const up = [], lo = [];
  for (let k = 0; k <= 40; k++) { const s = aft + (bow - aft) * k / 40, w = halfW(s); up.push([cx + w, cy + bowDir * s]); lo.push([cx - w, cy + bowDir * s]); }
  const poly = up.concat(lo.reverse().slice(1));
  const Y = s => cy + bowDir * s;
  return { cx, cy, Ls, B, bowDir, halfW, poly, Y, sd: polySdf(poly, C, R), bx0: cx - B - 0.1, bx1: cx + B + 0.1, by0: cy - Ls / 2 - 0.1, by1: cy + Ls / 2 + 0.1 };
}
// Laiturit ja niihin kiinnitetyt laivat (katutason siemenestä). Sama arvonta katutasolle, kellarin ruumille ja portaille.
function harborShips(hr, C, R, Q) {
  // Laiturit
  const piers = [], nP = clamp(Math.round(C / 22) + hr.ri(0, 1), 2, 5);
  for (let at = 0; at < 300 && piers.length < nP; at++) {
    const w = hr.f() < 0.6 ? 2 : 3, x = hr.ri(4, C - 4 - w), len = hr.ri(Math.round((R - Q) * 0.5), R - Q - 3);
    if (piers.some(p => x < p.x + p.w + 9 && p.x < x + w + 9)) continue;
    const head = len >= 7 && hr.f() < 0.35 ? hr.ri(2, 3) : 0;
    piers.push({ x, y: Q, w, h: len, head });
  }
  const pierRects = piers.flatMap(p => [{ x: p.x, y: p.y - 0.5, w: p.w, h: p.h + 0.5 }].concat(p.head ? [{ x: p.x - p.head, y: p.y + p.h - 2, w: p.w + 2 * p.head, h: 2, head: true }] : []));
  const inRect = (r, u, v) => u >= r.x && u < r.x + r.w && v >= r.y && v < r.y + r.h;
  const boxHit = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
  // Laivat laiturin kylkeen
  const ships = [], nS = Math.min(piers.length * 2, hr.ri(1, 3) + (C > 60 ? 1 : 0));
  const tries = shuffled(hr, piers.flatMap(p => [[p, -1], [p, 1]]));
  for (const [p, side] of tries) {
    if (ships.length >= nS) break;
    const B = hr.rf(1.6, 2.3), bowDir = hr.f() < 0.7 ? 1 : -1, maxL = Math.min(18, R - Q - 1.7 - (bowDir < 0 ? 3 : 0));
    if (maxL < 8) continue;
    const cap = Math.min(maxL, p.head ? p.h - 3.6 : maxL); if (cap < 8) continue;
    const Ls = hr.rf(8, cap), cx = side < 0 ? p.x - 0.45 - B : p.x + p.w + 0.45 + B, y0 = Q + 1.2 + (bowDir < 0 ? 3 : 0), cy = y0 + Ls / 2;
    const box = { x: cx - B - 0.3, y: y0 - 0.2, w: 2 * B + 0.6, h: Ls + 0.4 };
    if (box.x < 0.5 || box.x + box.w > C - 0.5 || pierRects.some(r => boxHit(box, r, 0.15) && !(r === pierRects.find(q => q.x === p.x && !q.head))) || ships.some(s => boxHit(box, s.box, 0.8))) continue;
    if (p.head && boxHit(box, pierRects.find(r => r.head && r.x === p.x - p.head), 0.3)) continue;
    const S = harborShip(cx, cy, Ls, B, bowDir, C, R);
    // Mastot, luukku ja laskusilta kastellien väliin (avokannelle)
    const big = Ls >= 13, fr = big ? { gang: 0.03, masts: [-0.12, 0.17], hatch: 0.03 } : { gang: -0.1, masts: [0.16], hatch: Ls >= 10 ? 0 : null };
    const yg = Math.floor(S.Y(fr.gang * Ls)) + 0.5;
    if (yg < Q + 0.8 || yg > Q + p.h - (p.head ? 2.6 : 0.6)) continue;
    const ex = side < 0 ? p.x + 0.3 : p.x + p.w - 0.3;
    S.gang = { x: Math.min(ex, cx), y: yg - 0.5, w: Math.abs(ex - cx), h: 1 };
    S.box = box; S.side = side; S.pier = p; S.fr = fr;
    // Kastellit: peräkastelli (hytti) aina, isossa laivassa keulakastelli (miehistö). Etuseinät ruudukon viivoille.
    const snapS = s => (Math.round(S.Y(s)) - cy) * bowDir, gs = fr.gang * Ls;
    for (let lc = Math.max(2, Ls * 0.24); lc >= 1.5 && S.sc == null; lc -= 0.5) { const sc = snapS(-Ls / 2 + lc); if (sc - (-Ls / 2) >= 1.4 && sc < gs - 0.9) S.sc = sc; }
    if (big) { const fo = snapS(Ls / 2 - Math.max(2.5, Ls * 0.22)); if (fo > fr.masts[1] * Ls + 0.9 && fo > gs + 0.9 && Ls / 2 - fo >= 2) S.fore = fo; }
    ships.push(S);
  }
  return { piers, pierRects, ships };
}
// Satamalaivan portaat kannelta ruumaan: avokannelle keskilinjalle luukun kohdalle, ei mastoihin eikä kastelleihin.
// Ensin pystyssä laskusillasta erillään, sitten laskusillan vieressä, lopuksi poikittain.
function shipHatchStair(S) {
  const lo = S.sc != null ? S.sc + 0.3 : -S.Ls / 2 + 1, hi = S.fore != null ? S.fore - 0.3 : S.Ls / 2 - 2.5, s0 = (S.fr.hatch ?? 0) * S.Ls;
  const inHull = (x, y) => S.sd(x, y) < -0.3, gy0 = S.gang.y, gy1 = S.gang.y + S.gang.h;
  const sOfY = y => (y - S.cy) * S.bowDir;
  for (const tier of [0, 1, 2, 3]) for (const off of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 2.5, -2.5, 3, -3, 4, -4, 5, -5, 6, 7]) {
    const vert = tier !== 2, w = vert ? 1 : 2, h = vert ? 2 : 1, mr = tier === 3 ? 0.2 : 0.5;
    const x = vert ? Math.floor(S.cx) : Math.round(S.cx) - 1, y = Math.round(S.Y(s0 + off) - h / 2);
    const sa = sOfY(y), sb = sOfY(y + h);
    if (Math.min(sa, sb) < lo || Math.max(sa, sb) > (tier === 3 && S.fore == null ? S.Ls / 2 - 1 : hi)) continue;
    if (tier === 0 && y + h > gy0 - 0.1 && y < gy1 + 0.1) continue;
    if (tier > 0 && !vert && y + h > gy0 - 0.1 && y < gy1 + 0.1) continue;
    if (S.fr.masts.some(f => { const ym = S.Y(f * S.Ls); return ym > y - mr && ym < y + h + mr; })) continue;
    if (![[x, y], [x + w, y], [x, y + h], [x + w, y + h]].every(([a, b]) => inHull(a, b))) continue;
    return { x, y, w, h, dir: vert ? (S.bowDir > 0 ? 's' : 'n') : 'e' };
  }
  return null;
}
function genHarbor(m, rng, opt) {
  if (opt.part === 'upper' || opt.part === 'attic') return genTavernUpper(m, rng, opt);
  if (opt.part === 'cellar') return genTavernCellar(m, rng, opt);
  const C = m.cols, R = m.rows, BT = 0.3, anchors = opt.anchors || [], hr = makeRng((opt.seed ^ 0x4a1b0) >>> 0);
  const HP = opt.harbor || harborPlan(C, R, opt.seed, opt.tavernShape), Q = HP.Q, qy = HP.qy;
  m.outside = 'ground'; m.harbor = { Q, piers: [], ships: [] }; const HB = m.harbor;
  // Kadut (rantakatu ja 1–2 katua yläreunasta) ja kapakka tulevat suunnitelmasta, jotta kerrokset osuvat kohdalleen.
  const roads = HP.roads.map(r => ({ pts: r.pts.map(p => p.slice()), hw: r.hw }));
  m.roads = roads;
  const roadDist = (x, y) => { let d = Infinity; for (const r of roads) d = Math.min(d, polyDist(r.pts, x, y) - r.hw); return d; };
  m.roadDist = roadDist;
  const { piers, pierRects, ships } = harborShips(hr, C, R, Q);
  HB.piers = piers; HB.pierRects = pierRects; HB.ships = ships;
  // Puiset alueet (värit): laiturit ja laivat
  m.woodRects = pierRects.map(r => ({ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h })).concat(ships.map(S => ({ x0: S.bx0, y0: S.by0, x1: S.bx1, y1: S.by1 })));
  const inRect = (r, u, v) => u >= r.x && u < r.x + r.w && v >= r.y && v < r.y + r.h;
  const boxHit = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
  // Rakennukset
  const houses = [];
  const inMap = (b, pad) => b.x - pad >= 1.5 && b.y - pad >= 1.5 && b.x + b.w + pad <= C - 1.5;
  const edgePts = (b, pad) => { const pts = []; for (let k = 0; k <= 8; k++) { const x = b.x - pad + (b.w + 2 * pad) * k / 8, y = b.y - pad + (b.h + 2 * pad) * k / 8; pts.push([x, b.y - pad], [x, b.y + b.h + pad], [b.x - pad, y], [b.x + b.w + pad, y]); } return pts; };
  // Talojen väli: tiheys 5 = seinät lähes kiinni (1 ruutu), 4 = kapea kuja, muuten väljästi
  const dens = opt.density, G0 = dens >= 5 ? 1 : dens >= 4 ? 1.5 : 2;
  const fits = (b, near = 3.5, gap = G0) => inMap(b, 0.8) && b.y + b.h + 0.9 < qy - 1.2 && !houses.some(o => boxHit(b, o, Math.max(gap, o.tavern || b.tavern ? 1.5 : 0))) && edgePts(b, 0.7).every(([x, y]) => roadDist(x, y) > 0) &&
    roadDist(b.x + b.w / 2, b.y + b.h / 2) <= Math.max(b.w, b.h) / 2 + near;
  // Kapakka (aina): suunnitelman paikalla rantakadun varressa
  houses.push({ ...HP.tav, inn: true, kind: 'inn', tavern: true });
  const messy = m.messy = messyOf(opt) && dens > 0;
  void anchors;
  const front = (w, h, x) => ({ x: Math.round(x - w / 2), y: Math.floor(qy - 1.2 - 1.0 - h), w, h });
  const nW = dens === 0 ? 0 : clamp(Math.round(C / 30) + hr.ri(0, 1), 1, 3);   // tiheys 0: vain kapakka
  if (messy) {
    // Sikin sokin: makasiinit rannassa hieman vinossa, talot vapaasti eri kokoisina ja osa vinossa; väliin jää aina kulkutila
    const put = (w, h, a, x, y, o) => { const [bw, bh] = a ? tiltSize(w, h, a) : [w, h], b = { x: Math.round(x - bw / 2), y: y == null ? Math.floor(qy - 2.2 - bh) - hr.ri(0, 2) : Math.round(y - bh / 2), w: bw, h: bh, ...o }; if (a) b.tilt = { cx: b.x + bw / 2, cy: b.y + bh / 2, w, h, a }; return b; };
    for (let n = 0, at = 0; n < nW && at < 300; at++) { const b = put(hr.ri(8, 11), hr.ri(5, 6), hr.f() < 0.65 ? tiltAngle(hr, 4, 13) : 0, hr.rf(6, C - 6), null, { hall: true, kind: 'warehouse' }); if (fits(b, 6, 2)) { houses.push(b); n++; } }
    for (let at = 0; at < 100; at++) { const b = put(hr.ri(5, 6), hr.ri(4, 5), 0, hr.rf(5, C - 5), null, { kind: 'office' }); if (fits(b, 6, 2)) { houses.push(b); break; } }
    const want = dens < 1 ? lowMin(3, dens) : Math.round(C * (qy - 4) * dens / 150);
    const clear = new Uint8Array(C * R); for (let y = 0; y < qy; y++) for (let x = 0; x < C; x++) clear[y * C + x] = roadDist(x + 0.5, y + 0.5) > 0.3 ? 1 : 0;
    packHouses(hr, want, 0.65, (w, h, a) => {
      const spots = [], [bw, bh] = a ? tiltSize(w, h, a) : [w, h], g = dens >= 4 && (a || hr.f() < 0.5) ? 1 : 2;
      for (let y = 2; y + bh < qy - 2; y++) for (let x = 2; x + bw < C - 1; x++) { if (!clear[y * C + x] || !clear[y * C + x + bw - 1] || !clear[(y + bh - 1) * C + x] || !clear[(y + bh - 1) * C + x + bw - 1]) continue; const b = { x, y, w: bw, h: bh, kind: 'home' }; if (fits(b, dens >= 4 ? Infinity : 6, g)) spots.push(b); }
      if (!spots.length) return 0;
      const b = hr.pick(spots); if (a) b.tilt = { cx: b.x + bw / 2, cy: b.y + bh / 2, w, h, a }; houses.push(b); return 1;
    });
  } else {
  for (let n = 0, at = 0; n < nW && at < 200; at++) {
    const w = hr.ri(8, 11), h = hr.ri(5, 6), b = { ...front(w, h, hr.rf(w / 2 + 2, C - w / 2 - 2)), hall: true, kind: 'warehouse' };
    if (fits(b)) { houses.push(b); n++; }
  }
  for (let at = 0; at < (dens === 0 ? 0 : 100); at++) { const w = hr.ri(5, 6), h = hr.ri(4, 5), b = { ...front(w, h, hr.rf(w / 2 + 2, C - w / 2 - 2)), kind: 'office' }; if (fits(b)) { houses.push(b); break; } }
  // Tiheä satama: talorivit rantakadun varteen ja sen taakse, väleissä vain kapea rako tai kuja
  if (dens >= 4) {
    // Rivit alhaalta ylös; seuraava rivi alkaa edellisen korkeimman talon takaa kujan (2 ruutua) jälkeen.
    let yb = Math.floor(qy - 2.2);
    for (let row = 0; row < 6 && yb - 3 >= 2; row++) {
      let x = 2 + hr.ri(0, 1), top = yb;
      while (x < C - 4) {
        let placed = null;
        for (const w of [hr.ri(4, 7), 4, 3]) { const h = clamp(row === 0 ? hr.ri(4, 6) : hr.ri(3, 5), 3, yb - 2), b = { x, y: yb - h, w, h, kind: 'home' };
          if (h >= 3 && fits(b, Infinity, 1)) { placed = b; break; } }
        if (placed) { houses.push(placed); top = Math.min(top, placed.y); x += placed.w + (dens >= 5 ? (hr.f() < 0.25 ? 2 : 1) : (hr.f() < 0.5 ? 2 : 1)); }
        else x += 1;
      }
      // Makasiinit voivat olla rivin korkeimmat (kapakan ohi rivit jatkuvat sen takana)
      for (const o of houses) if (!o.tavern && o.y + o.h <= yb + 0.5 && o.y + o.h > yb - 7 && o.y < top) top = Math.min(top, o.y);
      yb = top - (dens >= 5 ? 2 : 3);
    }
  }
  // Muut talot katujen varsille
  const upPts = roads.slice(1).flatMap(r => r.pts.filter(p => p[1] > 1 && p[1] < qy - 3));
  const nH = dens < 1 ? lowMin(3, dens) : clamp(Math.round((2 + 1.5 * opt.density) * clamp(Math.sqrt(C * R / 2240), 0.7, 1.5)), 2, dens >= 4 ? 24 : 12);
  for (let n = 0; n < nH; n++) for (let at = 0; at < 150; at++) {
    let b;
    if (hr.f() < 0.5 && upPts.length) {
      const p = hr.pick(upPts), w = hr.ri(3, 5), h = hr.ri(4, 6), s = hr.f() < 0.5 ? -1 : 1;
      b = { x: Math.round(p[0] + s * (1.0 + hr.rf(0.9, 2) + w / 2) - w / 2), y: Math.round(p[1] - h / 2), w, h, kind: 'home' };
    } else { const w = hr.ri(4, 7), h = hr.ri(3, 5); b = { ...front(w, h, hr.rf(w / 2 + 2, C - w / 2 - 2)), kind: 'home' }; b.y -= hr.f() < 0.4 ? h + 3 : 0; }
    if (fits(b, b.y + b.h < qy - 4 ? 3.5 : 3.5)) { houses.push(b); break; }
  }
  }
  const cellH = new Array(C * R);
  houses.forEach((b, hi) => { for (let j = Math.floor(b.y - 1); j <= b.y + b.h; j++) for (let i = Math.floor(b.x - 1); i <= b.x + b.w; i++) if (inb(m, i, j)) (cellH[j * C + i] ||= []).push(hi); });
  m.classify = (u, v) => {
    for (const S of ships) {
      if (inRect(S.gang, u, v)) return 1;
      if (u > S.bx0 && u < S.bx1 && v > S.by0 && v < S.by1) {
        const d = S.sd(u, v); if (d >= 0) continue; if (d >= -0.22) return M_MASONRY;
        const s = (v - S.cy) * S.bowDir;
        if ((S.sc != null && Math.abs(s - S.sc) < 0.15) || (S.fore != null && Math.abs(s - S.fore) < 0.15)) return M_MASONRY;
        return 1;
      }
    }
    if (v >= Q) { for (const r of pierRects) if (inRect(r, u, v)) return 1; if (HB.mole && inRect(HB.mole, u, v)) return 1; return M_AIR; }
    if (v >= Q - 0.5) return 1;   // kivetty laiturinreuna
    const i = Math.floor(u), j = Math.floor(v);
    if (i >= 0 && j >= 0 && i < C && j < R) {
      for (const hi of cellH[j * C + i] || []) { const b = houses[hi]; if (b.tilt) { const d = tiltSd(b.tilt, u, v); if (d < 0) return 1; if (d < BT) return M_MASONRY; continue; } if (u >= b.x && u < b.x + b.w && v >= b.y && v < b.y + b.h) return 1; if (u > b.x - BT && u < b.x + b.w + BT && v > b.y - BT && v < b.y + b.h + BT) return M_MASONRY; }
    }
    return M_GROUND;
  };
  m.isWater = (u, v) => m.classify(u, v) === M_AIR;
  // Avokannen laidat kaiteita, kastellien seinät ja laidat oikeita seiniä
  m.wallTypeAt = (x, y) => {
    for (const S of ships) if (x > S.bx0 - 0.3 && x < S.bx1 + 0.3 && y > S.by0 - 0.3 && y < S.by1 + 0.3) {
      const s = (y - S.cy) * S.bowDir;
      return (S.sc == null || s > S.sc + 0.3) && (S.fore == null || s < S.fore - 0.3) ? 'rail' : 'wall';
    }
    return y > Q - 1.2 ? 'rail' : 'wall';
  };
  fillGrid(m);
  placeAnchors(m, anchors);
  tavernGround(m, rng, opt, HP, BT);
  houseInteriors(m, rng, opt, houses.filter(b => !b.tavern), BT, roadDist);
  // Laivojen kannet: avokansi (mastot, luukku), peräkastellin hytti, isossa laivassa keulakastelli; ovet ja ikkunat kannelle
  for (const S of ships) {
    const all = [], sOfC = j => (j + 0.5 - S.cy) * S.bowDir;
    for (let j = Math.floor(S.by0); j <= S.by1; j++) for (let i = Math.floor(S.bx0); i <= S.bx1; i++) if (inb(m, i, j) && m.grid[j * C + i] === BUILT && S.sd(i + 0.5, j + 0.5) < -0.22) all.push([i, j]);
    const part = c => S.sc != null && sOfC(c[1]) < S.sc ? 'stern' : S.fore != null && sOfC(c[1]) > S.fore ? 'fore' : 'deck';
    const cells = all.filter(c => part(c) === 'deck');
    if (!cells.length) continue;
    const mkRoom = (cs, shape) => {
      const xs = cs.map(c => c[0]), ys = cs.map(c => c[1]);
      const r = { id: m.rooms.length, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1, shape, cells: cs };
      for (const [i, j] of cs) m.room[j * C + i] = r.id;
      m.rooms.push(r); return r;
    };
    const r = mkRoom(cells, 'deck'); S.room = r.id; S.labels = [];
    for (const [name, wallS] of [['stern', S.sc], ['fore', S.fore]]) {
      if (wallS == null) continue;
      const cs = all.filter(c => part(c) === name); if (!cs.length) continue;
      const cr = mkRoom(cs, 'tower'); cr.tkind = name === 'fore' ? 'crew' : cs.length >= 10 ? 'captain' : 'cabin';
      // Etuseinä on vaakaviivalla yl; ovi keskilinjan läheltä, ikkuna sivummalle
      const yl = Math.round(S.Y(wallS)), toDeck = name === 'stern' ? S.bowDir : -S.bowDir;
      const jIn = toDeck > 0 ? yl - 1 : yl, jDeck = toDeck > 0 ? yl : yl - 1;
      const cols = [...new Set(cs.filter(c => c[1] === jIn).map(c => c[0]))].filter(i => m.room[jDeck * C + i] === r.id).sort((a, b) => Math.abs(a + 0.5 - S.cx) - Math.abs(b + 0.5 - S.cx));
      const door = cols[0];
      if (door != null) m.openings.push({ x: door + 0.5, y: yl, nx: 0, ny: toDeck, hw: 0.5, hd: 0.35, kind: 'door' });
      const win = cols.find(i => Math.abs(i - door) >= 2);
      if (win != null) m.openings.push({ x: win + 0.5, y: yl, nx: 0, ny: toDeck, hw: 0.4, hd: 0.35, kind: 'window' });
      for (const i of cols.concat(cs.filter(c => c[1] === jIn).map(c => c[0]))) if (i !== door) { const a = jIn * C + i, b = jDeck * C + i; m.blocked.add(a + '|' + b); m.blocked.add(b + '|' + a); }
      const [li, lj] = centerCell(cr);
      const lab = { x: li + 0.5, y: lj + 0.5, anchor: [li, lj] }; m.labels.push(lab); S.labels.push(lab);
    }
    for (const f of S.fr.masts) m.features.push({ kind: 'mast', x: S.cx, y: S.Y(f * S.Ls), yard: S.halfW(f * S.Ls) - 0.3, yardX: true });
    const hs = m.stairs.find(st => st.x + st.w > S.bx0 && st.x < S.bx1 && st.y + st.h > S.by0 && st.y < S.by1);
    if (S.fr.hatch != null && !hs) m.features.push({ kind: 'hatch', x: S.cx, y: S.Y(S.fr.hatch * S.Ls), w: 2, h: 2 });
    const lx = S.cx, ly = S.Y(-0.42 * S.Ls); m.features.push({ kind: 'lantern', x: lx, y: ly }); m.lights.push({ kind: 'lantern', x: lx, y: ly });
    if (S.sc != null) { const mx = S.cx + 0.6, my = S.Y(S.fr.masts[0] * S.Ls) + S.bowDir * 0.7; if (!hs || !(mx > hs.x - 0.3 && mx < hs.x + hs.w + 0.3 && my > hs.y - 0.3 && my < hs.y + hs.h + 0.3)) { m.features.push({ kind: 'lantern', x: mx, y: my }); m.lights.push({ kind: 'lantern', x: mx, y: my }); } }
    // Numero kannen ulkolaidalle laskusillan kohdalle
    let li = Math.floor(S.cx - S.side * (S.B - 1)), lj = Math.floor(S.gang.y + 0.5);
    if (!(inb(m, li, lj) && m.room[lj * C + li] === r.id)) [li, lj] = centerCell(r);
    { const lab = { x: li + 0.5, y: lj + 0.5, anchor: [li, lj] }; m.labels.push(lab); S.labels.unshift(lab); }
  }
  // Laiturialue: nosturi, lastipinot, lyhdyt
  const busy = [];
  const free = (x, y, r) => busy.every(([a, b, rr]) => Math.hypot(a - x, b - y) > r + rr) && roadDist(x, y) > r + 0.2 && m.classify(x, y) !== M_AIR &&
    !ships.some(S => inRect({ x: S.gang.x - 0.6, y: S.gang.y - 0.6, w: S.gang.w + 1.2, h: S.gang.h + 1.2 }, x, y));
  const lantern = (x, y) => { m.features.push({ kind: 'lantern', x, y }); m.lights.push({ kind: 'lantern', x, y }); busy.push([x, y, 0.5]); };
  for (const p of piers) lantern(p.x + p.w / 2, Q + p.h - 0.6);
  if (HB.mole) { const b = HB.mole, end = b.x < 0 ? b.x + b.w - 0.7 : b.x + 0.7; m.features.push({ kind: 'lantern', x: end, y: b.y + b.h / 2 }); m.lights.push({ kind: 'torch', x: end, y: b.y + b.h / 2 }); }
  for (let x = hr.rf(3, 8); x < C - 2; x += hr.rf(11, 15)) if (free(x, Q - 1.1, 0.4)) lantern(x, Q - 1.1);
  if (piers.length) {
    const p = hr.pick(piers), s = hr.f() < 0.5 ? -1 : 1, x = s < 0 ? p.x - 1.4 : p.x + p.w + 1.4, y = Q - 1.4;
    if (x > 1.5 && x < C - 1.5 && free(x, y, 0.7)) { m.features.push({ kind: 'crane', x, y, a: Math.PI / 2 + s * 0.5 }); busy.push([x, y, 0.9]); }
  }
  const nCargo = hr.ri(3, 5) + opt.density + Math.round(C / 25);
  for (let n = 0, at = 0; n < nCargo && at < 400; at++) {
    const onPier = hr.f() < 0.35 && piers.length, p = onPier ? hr.pick(piers) : null;
    const x = onPier ? p.x + (hr.f() < 0.5 ? 0.45 : p.w - 0.45) : hr.rf(1.5, C - 1.5), y = onPier ? hr.rf(Q + 1, Q + p.h - 1.5) : hr.rf(qy + 1.6, Q - 0.9);
    if (!free(x, y, 0.5)) continue;
    const k = hr.ri(1, 3), horiz = !onPier;
    for (let q = 0; q < k; q++) {
      const xx = x + (horiz ? q * 0.62 : 0), yy = y + (horiz ? 0 : q * 0.62);
      if (!free(xx, yy, 0.32) || m.classify(xx, yy) === M_AIR) break;
      m.features.push(hr.f() < 0.5 ? { kind: 'barrel', x: xx, y: yy } : { kind: 'crate', x: xx, y: yy, rot: hr.rf(-0.3, 0.3) });
      busy.push([xx, yy, 0.3]);
    }
    n++;
  }
  // Puita kartan yläosaan
  const trees = [], nT = Math.round(C * qy / 60 * hr.rf(0.6, 1.2) * (dens >= 5 ? 0.3 : dens >= 4 ? 0.6 : 1));
  for (let at = 0; at < nT * 10 && trees.length < nT; at++) {
    const r = hr.rf(0.6, 1.2), x = hr.rf(0.5, C - 0.5), y = hr.rf(0.5, qy - 3);
    if (roadDist(x, y) < r + 0.3 || houses.some(b => x > b.x - r - 0.7 && x < b.x + b.w + r + 0.7 && y > b.y - r - 0.7 && y < b.y + b.h + r + 0.7) ||
      m.stairs.some(s => x > s.x - r && x < s.x + s.w + r && y > s.y - r && y < s.y + s.h + r) || trees.some(o => Math.hypot(o.x - x, o.y - y) < (o.r + r) * 0.8)) continue;
    trees.push({ x, y, r, s: hr.ri(1, 1e6) });
  }
  m.trees = trees; m.fields = []; m.fences = [];
  m.houses = houses.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h, inn: !!b.inn, kind: b.kind, tavern: !!b.tavern, ...(b.tilt ? { tilt: b.tilt } : {}) }));
  for (const o of m.openings) if (o.kind === 'door') openPassage(m, o);
  const e = roads[1].pts.find(p => p[1] >= 0) || roads[1].pts[0];
  m.entrance = [clamp(Math.floor(e[0]), 0, C - 1), 0];
  numberLabels(m, m.entrance);
}
// Satama: laiturinreunan kivet, laiturit lankkuineen ja paaluineen, laivojen kannet, keulapuu, laskusillat ja köydet.
function drawHarbor(ctx, m, P) {
  const HB = m.harbor, C = m.cols, Q = HB.Q, ink = INK;
  ctx.save(); ctx.strokeStyle = ink; ctx.lineCap = 'butt';
  const roots = HB.piers.map(p => [p.x, p.x + p.w]);
  const offRoot = x => roots.every(([a, b]) => x < a || x > b);
  // Laiturinreuna: kaksi kivikertaa
  ctx.fillStyle = '#fff'; ctx.fillRect(0, (Q - 0.5) * P, C * P, 0.5 * P);
  ctx.lineWidth = Math.max(0.8, P * 0.03); ctx.beginPath();
  ctx.moveTo(0, (Q - 0.5) * P); ctx.lineTo(C * P, (Q - 0.5) * P); ctx.moveTo(0, (Q - 0.25) * P); ctx.lineTo(C * P, (Q - 0.25) * P);
  for (let x = 0; x < C; x += 0.8) { ctx.moveTo(x * P, (Q - 0.5) * P); ctx.lineTo(x * P, (Q - 0.25) * P); ctx.moveTo((x + 0.4) * P, (Q - 0.25) * P); ctx.lineTo((x + 0.4) * P, Q * P); }
  ctx.stroke();
  ctx.lineWidth = Math.max(1.5, P * 0.08); ctx.beginPath();
  for (let x = 0; x < C; x += 0.1) if (offRoot(x) && offRoot(x + 0.1)) { ctx.moveTo(x * P, Q * P); ctx.lineTo((x + 0.1) * P, Q * P); }
  ctx.stroke();
  // Aallonmurtaja: lohkokivet
  if (HB.mole) {
    const b = HB.mole, x0 = Math.max(0, b.x), x1 = Math.min(C, b.x + b.w);
    ctx.fillStyle = '#fff'; ctx.fillRect(x0 * P, b.y * P, (x1 - x0) * P, b.h * P);
    ctx.lineWidth = Math.max(0.7, P * 0.025); ctx.beginPath();
    for (let k = 1; k < 3; k++) { ctx.moveTo(x0 * P, (b.y + b.h * k / 3) * P); ctx.lineTo(x1 * P, (b.y + b.h * k / 3) * P); }
    for (let k = 0; k < 3; k++) for (let x = x0 + (k % 2) * 0.45; x < x1; x += 0.9) { ctx.moveTo(x * P, (b.y + b.h * k / 3) * P); ctx.lineTo(x * P, (b.y + b.h * (k + 1) / 3) * P); }
    ctx.stroke();
    ctx.lineWidth = Math.max(1.5, P * 0.08); ctx.strokeRect(x0 * P, b.y * P, (x1 - x0) * P, b.h * P);
  }
  // Laiturit
  for (const r of HB.pierRects.slice().sort((a, b) => !!b.head - !!a.head)) {
    const y0 = Math.max(r.y, Q), x0 = r.x * P, y = y0 * P, w = r.w * P, h = (r.y + r.h - y0) * P;
    ctx.fillStyle = '#fff'; ctx.fillRect(x0, y, w, h);
    ctx.strokeStyle = 'rgba(26,24,22,0.45)'; ctx.lineWidth = Math.max(0.6, P * 0.018); ctx.beginPath();
    if (r.head) for (let x = x0 + P / 3; x < x0 + w - 1; x += P / 3) { ctx.moveTo(x, y); ctx.lineTo(x, y + h); }
    else for (let yy = y + P / 3; yy < y + h - 1; yy += P / 3) { ctx.moveTo(x0, yy); ctx.lineTo(x0 + w, yy); }
    ctx.stroke();
    ctx.strokeStyle = ink; ctx.lineWidth = Math.max(1, P * 0.05); ctx.beginPath();
    ctx.moveTo(x0, y); ctx.lineTo(x0, y + h); ctx.lineTo(x0 + w, y + h); ctx.lineTo(x0 + w, y); if (r.head) ctx.lineTo(x0, y);
    ctx.stroke();
    // Paalut reunoilla
    ctx.fillStyle = ink; const pp = Math.max(2, P * 0.17);
    if (r.head) { for (let x = r.x; x <= r.x + r.w + 0.01; x += r.w / Math.max(1, Math.round(r.w / 1.6))) for (const yy of [y0, r.y + r.h]) if (yy > Q + 0.1) ctx.fillRect(x * P - pp / 2, yy * P - pp / 2, pp, pp); }
    else for (let yy = Q + 1.4; yy <= r.y + r.h + 0.01; yy += 1.6) for (const x of [r.x, r.x + r.w]) ctx.fillRect(x * P - pp / 2, yy * P - pp / 2, pp, pp);
  }
  // Laivat: kansilankut pituussuunnassa, keulapuu, peräsin, laskusilta ja köydet
  for (const S of HB.ships) {
    ctx.save(); ctx.beginPath(); S.poly.forEach(([x, y], k) => k ? ctx.lineTo(x * P, y * P) : ctx.moveTo(x * P, y * P)); ctx.closePath(); ctx.clip();
    ctx.strokeStyle = 'rgba(26,24,22,0.35)'; ctx.lineWidth = Math.max(0.5, P * 0.012); ctx.beginPath();
    for (let x = S.cx - S.B; x < S.cx + S.B; x += 1 / 3) { ctx.moveTo(x * P, S.by0 * P); ctx.lineTo(x * P, S.by1 * P); }
    ctx.stroke(); ctx.restore();
    ctx.strokeStyle = ink; ctx.lineCap = 'round';
    const b0 = S.Y(S.Ls / 2 - 0.6), b1 = S.Y(S.Ls / 2 + Math.min(3, S.Ls * 0.15));
    ctx.lineWidth = P * 0.2; ctx.beginPath(); ctx.moveTo(S.cx * P, b0 * P); ctx.lineTo(S.cx * P, b1 * P); ctx.stroke();
    ctx.lineWidth = Math.max(1, P * 0.035); ctx.beginPath();
    for (const sd of [-1, 1]) { ctx.moveTo(S.cx * P, b1 * P); ctx.lineTo((S.cx + sd * S.halfW(S.Ls / 2 - 3) * 0.8) * P, S.Y(S.Ls / 2 - 3) * P); }
    ctx.stroke();
    const r0 = S.Y(-S.Ls / 2), r1 = S.Y(-S.Ls / 2 - 1);
    ctx.fillStyle = ink; ctx.fillRect((S.cx - 0.17) * P, Math.min(r0, r1) * P, 0.34 * P, Math.abs(r1 - r0) * P);
    // Köydet keulasta ja perästä laiturin pollareihin
    const pe = S.side < 0 ? S.pier.x : S.pier.x + S.pier.w, bx = pe + (S.side < 0 ? 0.25 : -0.25), bolls = [];
    ctx.lineWidth = Math.max(0.8, P * 0.03); ctx.beginPath();
    for (const f of [-0.38, 0.3]) {
      const yh = S.Y(f * S.Ls), hx = S.cx + (S.side < 0 ? 1 : -1) * (S.halfW(f * S.Ls) - 0.1);
      const yb = clamp(yh + Math.sign(f) * S.bowDir * 1.2, Q + 0.6, Q + S.pier.h - 0.4);
      ctx.moveTo(hx * P, yh * P); ctx.lineTo(bx * P, yb * P); bolls.push([bx, yb]);
    }
    ctx.stroke();
    ctx.fillStyle = ink; for (const [x, y] of bolls) { ctx.beginPath(); ctx.arc(x * P, y * P, P * 0.12, 0, TAU); ctx.fill(); }
    // Laskusilta
    const g = S.gang; ctx.fillStyle = '#fff'; ctx.fillRect(g.x * P, (g.y + 0.1) * P, g.w * P, (g.h - 0.2) * P);
    ctx.lineWidth = Math.max(1, P * 0.04); ctx.strokeRect(g.x * P, (g.y + 0.1) * P, g.w * P, (g.h - 0.2) * P);
    ctx.lineWidth = Math.max(0.6, P * 0.02); ctx.beginPath();
    for (let x = g.x + 0.25; x < g.x + g.w; x += 0.25) { ctx.moveTo(x * P, (g.y + 0.1) * P); ctx.lineTo(x * P, (g.y + g.h - 0.1) * P); }
    ctx.stroke();
  }
  ctx.restore();
}

// ---------- Leiri ----------
// Paaluvarustus (kohinainen ellipsi) 1–2 portilla, polut porteilta keskusaukiolle ja kartan reunaan,
// pyöreät olkikattoiset majat (ovi aukiota kohti, tulisija keskellä), päällikön maja, nuotio aukiolla, puita ulkona.
// Paaluvarustus estää Foundryssa näkyvyyden; majojen seinät eivät (katot peittävät sisätilat), kuten kylässä.
const campCache = new Map();
function campPlan(cols, rows, seed) {
  const key = cols + 'x' + rows + ':' + seed;
  if (!campCache.has(key)) { if (campCache.size > 50) campCache.clear(); campCache.set(key, makeCampPlan(cols, rows, seed)); }
  return campCache.get(key);
}
function makeCampPlan(C, R, seed) {
  const rng = makeRng((seed ^ 0x0ca3b5) >>> 0);
  const cx = C / 2 + rng.rf(-0.04, 0.04) * C, cy = R / 2 + rng.rf(-0.04, 0.04) * R;
  const rx = (C / 2 - 3.5) * rng.rf(0.74, 0.88), ry = (R / 2 - 3.5) * rng.rf(0.74, 0.88);
  const ph = [rng.f() * TAU, rng.f() * TAU, rng.f() * TAU], amp = [rng.rf(0.03, 0.07), rng.rf(0.02, 0.05), rng.rf(0.01, 0.03)];
  const N = 96, poly = [];
  for (let k = 0; k < N; k++) {
    const a = k / N * TAU, s = 1 + amp[0] * Math.sin(2 * a + ph[0]) + amp[1] * Math.sin(3 * a + ph[1]) + amp[2] * Math.sin(5 * a + ph[2]);
    poly.push([cx + Math.cos(a) * rx * s, cy + Math.sin(a) * ry * s]);
  }
  const nG = rng.f() < 0.35 ? 2 : 1, a0 = rng.f() * TAU, gates = [], paths = [];
  for (let g = 0; g < nG; g++) {
    const a = a0 + g * Math.PI + rng.rf(-0.3, 0.3), k = Math.round((((a % TAU) + TAU) % TAU) / TAU * N) % N;
    const [x, y] = poly[k], [px, py] = poly[(k + N - 1) % N], [qx, qy] = poly[(k + 1) % N], el = Math.hypot(qx - px, qy - py) || 1;
    let nx = (qy - py) / el, ny = -(qx - px) / el; if (nx * (x - cx) + ny * (y - cy) < 0) { nx = -nx; ny = -ny; }
    gates.push({ x, y, nx, ny });
    paths.push({ pts: wavyRoad(rng, [x - nx * 0.6, y - ny * 0.6], [cx + (x - cx) * 0.2, cy + (y - cy) * 0.2], 1.2), hw: 0.7 });
    let s = 1; while (s < 400) { const ex = x + nx * s, ey = y + ny * s; if (ex < -1 || ey < -1 || ex > C + 1 || ey > R + 1) break; s += 0.5; }
    paths.push({ pts: wavyRoad(rng, [x + nx * 0.6, y + ny * 0.6], [x + nx * s, y + ny * s], 1.5), hw: 0.7 });
  }
  // Vartiotornit: porttien molemmin puolin ja muutama muualle varustukseen
  const towers = [];
  const inward = (x, y, tx, ty) => { let nx = ty, ny = -tx; if (nx * (x - cx) + ny * (y - cy) > 0) { nx = -nx; ny = -ny; } return [nx, ny]; };
  for (const G of gates) {
    const tx = -G.ny, ty = G.nx;
    for (const s of [-1, 1]) towers.push({ x: G.x + tx * s * 2.6 - G.nx * 0.55, y: G.y + ty * s * 2.6 - G.ny * 0.55, a: Math.atan2(ty, tx), s: 1.7 });
  }
  const nT = rng.ri(2, 4), b0 = rng.f() * TAU;
  for (let q = 0; q < nT; q++) {
    const k = Math.round(((((b0 + q * TAU / nT) % TAU) + TAU) % TAU) / TAU * N) % N, [x, y] = poly[k], [px, py] = poly[(k + N - 1) % N], [qx, qy] = poly[(k + 1) % N];
    const l = Math.hypot(qx - px, qy - py) || 1, tx = (qx - px) / l, ty = (qy - py) / l, [nx, ny] = inward(x, y, tx, ty);
    const T = { x: x + nx * 0.55, y: y + ny * 0.55, a: Math.atan2(ty, tx), s: 1.7 };
    if (gates.some(G => Math.hypot(G.x - T.x, G.y - T.y) < 6) || towers.some(o => Math.hypot(o.x - T.x, o.y - T.y) < 6)) continue;
    towers.push(T);
  }
  return { poly, t: 0.5, cx, cy, rx, ry, gates, paths, plazaR: 3.2, towers };
}
function genCamp(m, rng, opt) {
  const K = opt.camp, C = m.cols, R = m.rows, anchors = opt.anchors || [], HT = 0.35, PT = K.t / 2;
  m.outside = 'ground'; m.camp = K;
  const roadDist = (x, y) => { let d = Infinity; for (const r of K.paths) d = Math.min(d, polyDist(r.pts, x, y) - r.hw); return d; };
  m.roads = K.paths; m.roadDist = roadDist;
  // Etäisyys paaluvarustukseen: ruutukohtainen arvo, tarkka laskenta vain varustuksen lähellä.
  const sdc = new Float32Array(C * R);
  for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) sdc[j * C + i] = sdPoly(K.poly, i + 0.5, j + 0.5);
  const sdAt = (u, v) => { const i = clamp(Math.floor(u), 0, C - 1), j = clamp(Math.floor(v), 0, R - 1), c = sdc[j * C + i]; return Math.abs(c) > 1.6 ? c : sdPoly(K.poly, u, v); };
  m.sdPal = sdAt;
  const huts = [];
  const clearHut = (x, y, r) => K.towers.every(T => Math.hypot(T.x - x, T.y - y) > r + HT + 1.8) && sdAt(x, y) < -(r + HT + 1.1) && roadDist(x, y) > r + HT + 0.7 && Math.hypot(x - K.cx, y - K.cy) > r + HT + K.plazaR + 0.6 &&
    huts.every(h => Math.hypot(h.x - x, h.y - y) > h.r + r + 2 * HT + 1.2);
  // Portaat (muista kerroksista) majan sisään
  for (const s of anchors) huts.push({ x: s.x + s.w / 2, y: s.y + s.h / 2, r: Math.max(2, Math.hypot(s.w, s.h) / 2 + 1.1), anchor: true });
  for (let at = 0; at < 600; at++) {
    const r = rng.rf(2.8, 3.4), a = rng.f() * TAU, d = rng.rf(K.plazaR + r + 1.2, K.plazaR + r + 5), x = K.cx + Math.cos(a) * d, y = K.cy + Math.sin(a) * d;
    if (clearHut(x, y, r)) { huts.push({ x, y, r, chief: true }); break; }
  }
  const nH = opt.density < 1 ? lowMin(4, opt.density) : clamp(Math.round((3 + 1.6 * opt.density) * clamp(Math.sqrt(C * R / 2240), 0.7, 1.5)), 4, 16);   // tiheys 0: vain päällikön maja
  for (let n = 0, at = 0; n < nH && at < 4000; at++) {
    const r = rng.rf(1.5, at > 2500 ? 1.8 : 2.3), x = rng.rf(2, C - 2), y = rng.rf(2, R - 2);
    if (clearHut(x, y, r)) { huts.push({ x, y, r }); n++; }
  }
  const cellH = new Int16Array(C * R).fill(-1);
  // Ruutu kuuluu lähimmälle majalle (etäisyys seinästä); ennen myöhempi maja kirjoitti aiemman seinän päälle.
  const cellD = new Float32Array(C * R).fill(Infinity);
  huts.forEach((h, hi) => { for (let j = Math.floor(h.y - h.r - 1); j <= h.y + h.r + 1; j++) for (let i = Math.floor(h.x - h.r - 1); i <= h.x + h.r + 1; i++) if (inb(m, i, j)) {
    const dd = Math.hypot(i + 0.5 - h.x, j + 0.5 - h.y) - h.r; if (dd < cellD[j * C + i]) { cellD[j * C + i] = dd; cellH[j * C + i] = hi; } } });
  m.classify = (u, v) => {
    const i = Math.floor(u), j = Math.floor(v);
    if (i >= 0 && j >= 0 && i < C && j < R) { const hi = cellH[j * C + i]; if (hi >= 0) { const h = huts[hi], d = Math.hypot(u - h.x, v - h.y); if (d < h.r) return 1; if (d < h.r + HT) return M_MASONRY; } }
    return Math.abs(sdAt(u, v)) < PT ? M_MASONRY : M_GROUND;
  };
  m.solidAt = (x, y) => Math.abs(sdAt(x, y)) < PT + 0.45;
  fillGrid(m);
  placeAnchors(m, anchors);
  const inStair = (x, y) => m.stairs.some(s => x > s.x - 0.2 && x < s.x + s.w + 0.2 && y > s.y - 0.2 && y < s.y + s.h + 0.2);
  // Portit ja soihdut niiden sisäpuolelle
  for (const G of K.gates) {
    m.openings.push({ x: G.x, y: G.y, nx: G.nx, ny: G.ny, hw: 1, hd: PT + 0.25, kind: 'gate' });
    for (const s of [-1, 1]) {
      const x = G.x - G.nx * 0.9 - G.ny * s * 1.5, y = G.y - G.ny * 0.9 + G.nx * s * 1.5;
      m.features.push({ kind: 'torch', x, y }); m.lights.push({ kind: 'torch', x, y });
    }
  }
  // Majat: huone, ovi aukiota kohti (tai lähin vapaa suunta), tulisija keskellä
  const excl = new Set();
  for (const s of m.stairs) for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) excl.add(j * C + i);
  for (const h of huts) {
    const r = { id: m.rooms.length, x: Math.floor(h.x - h.r), y: Math.floor(h.y - h.r), w: Math.ceil(2 * h.r) + 1, h: Math.ceil(2 * h.r) + 1, shape: 'hut', cells: [] };
    for (let j = Math.floor(h.y - h.r); j <= h.y + h.r; j++) for (let i = Math.floor(h.x - h.r); i <= h.x + h.r; i++)
      if (inb(m, i, j) && m.grid[j * C + i] === BUILT && Math.hypot(i + 0.5 - h.x, j + 0.5 - h.y) < h.r) { m.room[j * C + i] = r.id; r.cells.push([i, j]); }
    if (!r.cells.length) continue;
    m.rooms.push(r); h.room = r.id;
    const a0 = Math.atan2(K.cy - h.y, K.cx - h.x) + rng.rf(-0.4, 0.4);
    let hutDoor = null;
    for (let k = 0; k < 72; k++) {
      const a = a0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.09, nx = Math.cos(a), ny = Math.sin(a), x = h.x + nx * (h.r + HT / 2), y = h.y + ny * (h.r + HT / 2);
      if (m.classify(x + nx * (HT / 2 + 0.6), y + ny * (HT / 2 + 0.6)) !== M_GROUND || inStair(x - nx * (HT / 2 + 0.5), y - ny * (HT / 2 + 0.5))) continue;
      // Viisto ovi leveämmäksi (Foundryssa vaaka- ja pystysiirroilla läpi), jos maja on tarpeeksi iso
      const diag = Math.min(Math.abs(nx), Math.abs(ny)) >= 0.25, hw = diag ? clamp(h.r * 0.55, 0.5, 0.78) : 0.5;
      const op = { x, y, nx, ny, hw, hd: HT / 2 + 0.2, kind: 'door' }, lane = laneOpen(op, HT / 2);
      if (lane || !hutDoor) hutDoor = op;
      if (lane) break;
    }
    if (hutDoor) { m.openings.push(hutDoor); h.door = [hutDoor.x, hutDoor.y]; }
    if (h.r >= 1.4 && !m.stairs.some(s => Math.hypot(s.x + s.w / 2 - h.x, s.y + s.h / 2 - h.y) < h.r)) {
      m.features.push({ kind: 'firepit', x: h.x, y: h.y }); m.lights.push({ kind: 'hearth', x: h.x, y: h.y });
      const ci = Math.floor(h.x), cj = Math.floor(h.y);
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) excl.add((cj + b) * C + ci + a);
    }
    areaLabels(m, [r], excl);
  }
  // Nuotio aukiolla
  m.features.push({ kind: 'campfire', x: K.cx, y: K.cy }); m.lights.push({ kind: 'bonfire', x: K.cx, y: K.cy });
  // Puita varustuksen ulkopuolella
  const trees = [], nT = Math.round(C * R / 45 * rng.rf(0.7, 1.3));
  for (let at = 0; at < nT * 10 && trees.length < nT; at++) {
    const r = rng.rf(0.6, 1.25), x = rng.rf(0.5, C - 0.5), y = rng.rf(0.5, R - 0.5);
    if (sdAt(x, y) < r + 0.9 || roadDist(x, y) < r + 0.3 || inStair(x, y) || huts.some(h => Math.hypot(h.x - x, h.y - y) < h.r + r + 0.8) ||
      trees.some(o => Math.hypot(o.x - x, o.y - y) < (o.r + r) * 0.8)) continue;
    trees.push({ x, y, r, s: rng.ri(1, 1e6) });
  }
  m.trees = trees; m.fields = [];
  m.huts = huts.filter(h => h.room !== undefined).map(h => ({ x: h.x, y: h.y, r: h.r, chief: !!h.chief, room: h.room }));
  m.houses = m.huts.map(h => ({ x: h.x - h.r - HT, y: h.y - h.r - HT, w: 2 * (h.r + HT), h: 2 * (h.r + HT), round: true, cx: h.x, cy: h.y, R: h.r + HT }));
  for (const o of m.openings) if (o.kind === 'door' || o.kind === 'gate') openPassage(m, o);
  const G = K.gates[0];
  m.entrance = [clamp(Math.floor(G.x + G.nx * 1.6), 0, C - 1), clamp(Math.floor(G.y + G.ny * 1.6), 0, R - 1)];
  numberLabels(m, m.entrance);
}

// ---------- Laiva ----------
// Pohja (yhteinen kaikille kansille): rungon ääriviiva, peräkastellin ja keulakastellin rajat, mastot.
// Laiva on aina kartan pituussuunnassa; dir = 1 → keula oikealla, -1 → vasemmalla.
// Paikalliset koordinaatit: s = pituussuunta (perä negatiivinen, keula positiivinen), w = poikittain keskilinjasta.
const shipCache = new Map();
function shipPlan(cols, rows, seed) {
  const key = cols + 'x' + rows + ':' + seed;
  if (!shipCache.has(key)) { if (shipCache.size > 50) shipCache.clear(); shipCache.set(key, makeShipPlan(cols, rows, seed)); }
  return shipCache.get(key);
}
function makeShipPlan(cols, rows, seed) {
  const rng = makeRng((seed ^ 0x5b1d7e55) >>> 0);
  const dir = rng.f() < 0.5 ? 1 : -1, cx = Math.round(cols / 2), cy = Math.round(rows / 2);
  const L = Math.round((cols - 10) * rng.rf(0.84, 0.98)), B = Math.min(L * rng.rf(0.15, 0.19), rows / 2 - 3.5);
  const aft = -L / 2, bow = L / 2, sternW = B * rng.rf(0.72, 0.86), tStern = L * 0.2, bowStart = L * rng.rf(-0.02, 0.1);
  const pw = rng.rf(1.6, 2.1);
  const halfW = s => {
    if (s < aft || s > bow) return 0;
    if (s < aft + tStern) { const t = (s - aft) / tStern; return sternW + (B - sternW) * (1 - (1 - t) * (1 - t)); }
    if (s < bowStart) return B;
    const t = (s - bowStart) / (bow - bowStart); return B * Math.pow(Math.max(0, 1 - Math.pow(t, pw)), 0.8);
  };
  const X = s => cx + dir * s;
  const upper = [], lower = [];
  for (let k = 0; k <= 60; k++) { const s = aft + (bow - aft) * k / 60, w = halfW(s); upper.push([X(s), cy - w]); lower.push([X(s), cy + w]); }
  // Peräpeili suoraksi: alareunan peräpiste mukaan (vain keulan kärki on kahdesti)
  const poly = upper.concat(lower.reverse().slice(1));
  // Kastellien etuseinät ruudukon viivoille
  const snap = s => (Math.round(X(s)) - cx) * dir;
  const sc = snap(aft + L * rng.rf(0.2, 0.27));
  const fore = rng.f() < 0.65 ? snap(bow - L * rng.rf(0.17, 0.22)) : null;
  const deckEnd = fore ?? bow - 2;
  const nm = L > 36 ? 3 : L > 24 ? 2 : 1, masts = [];
  for (let k = 0; k < nm; k++) masts.push(sc + 2.5 + (deckEnd - sc - 5) * (nm === 1 ? 0.45 : k / (nm - 1)) + rng.rf(-0.5, 0.5));
  return { dir, cx, cy, L, B, aft, bow, sternW, halfW, poly, sc, fore, masts, X };
}
// Laivan kerroksen rooli: kerroksen oma valinta, vanhoissa tallennuksissa päätellään järjestyksestä.
const shipDeckKind = (deck, lv) => ['deck', 'below', 'castle'].includes(deck) ? deck : lv > 0 ? 'castle' : lv < 0 ? 'below' : 'deck';
const shipLocal = (S, u, v) => [S.dir * (u - S.cx), v - S.cy];
// Portaat: ylöspäin peräkastellin sisälle, alaspäin avokannelle (luukku) mastojen väliin.
function shipFits(S, up) {
  return st => {
    for (let j = st.y; j < st.y + st.h; j++) for (let i = st.x; i < st.x + st.w; i++) {
      const [s, w] = shipLocal(S, i + 0.5, j + 0.5);
      if (Math.abs(w) > S.halfW(s) - 1.6) return false;
      if (up === 'any' ? (s < S.aft + 1.6 || s > S.bow - 4) : up ? (s < S.aft + 1.6 || s > S.sc - 1.2) : (s < S.sc + 1.5 || s > (S.fore ?? S.bow - 3) - 1.5)) return false;
      if (S.masts.some(ms => Math.hypot(s - ms, w) < 1.6)) return false;
    }
    return true;
  };
}
// Portaat keulaan ja perään: pääkannelta alas avokannen kumpaankin päähän (kastellien eteen),
// kannenalaisten kerrosten välillä rungon kumpaankin päähän. Peräkannelle yhdet portaat peräkastellista.
function shipEndStairs(S, kinds, seed, pick) {
  const rng = makeRng((seed ^ 0x57a1e5) >>> 0), placed = [], links = [];
  const deckEnd = S.fore ?? S.bow - 3;
  for (let l = 0; l < kinds.length - 1; l++) {
    const a = kinds[l], b = kinds[l + 1], fits = pick(l), list = [];
    const zones = a === 'castle' || b === 'castle' ? [[S.aft + 1.6, S.sc - 1.2]]
      : a === 'deck' || b === 'deck' ? [[S.sc + 1.5, S.sc + 5.5], [deckEnd - 5.5, deckEnd - 1.5]]
      : [[S.aft + 1.6, S.aft + 7], [S.bow - 11, S.bow - 4]];
    for (const [s0, s1] of zones) {
      for (let at = 0; at < 600; at++) {
        const relax = at > 400, horiz = rng.f() < 0.7, s = rng.rf(relax ? s0 - 3 : s0, relax ? s1 + 3 : s1), w = rng.rf(-1, 1) * Math.max(0, S.halfW(s) - 2.2);
        const x = Math.round(S.X(s)) - (horiz ? 1 : 0), y = Math.round(S.cy + w) - (horiz ? 0 : 1);
        const st = { x, y, w: horiz ? 2 : 1, h: horiz ? 1 : 2, dir: horiz ? (S.X(s) < S.cx ? 'w' : 'e') : (w < 0 ? 'n' : 's'), link: l };
        if (!fits(st) || placed.some(p => x < p.x + p.w + 1 && p.x < x + st.w + 1 && y < p.y + p.h + 1 && p.y < y + st.h + 1)) continue;
        placed.push(st); list.push(st); break;
      }
    }
    // Varalla: jos päihin ei mahtunut, yhdet portaat mihin tahansa sopivaan kohtaan
    for (let at = 0; at < 3000 && !list.length; at++) {
      const horiz = rng.f() < 0.5, x = rng.ri(2, Math.round(S.cx * 2) - 4), y = rng.ri(2, Math.round(S.cy * 2) - 4);
      const st = { x, y, w: horiz ? 2 : 1, h: horiz ? 1 : 2, dir: horiz ? 'e' : 's', link: l };
      if (!fits(st) || placed.some(p => x < p.x + p.w + 1 && p.x < x + st.w + 1 && y < p.y + p.h + 1 && p.y < y + st.h + 1)) continue;
      placed.push(st); list.push(st);
    }
    links.push(list);
  }
  return links;
}// Monikulmion etäisyys ruudukon kulmista välimuistiin; tarkka laskenta vain reunan lähellä.
function polySdf(poly, C, R) {
  const sdC = new Float32Array((C + 1) * (R + 1));
  for (let j = 0; j <= R; j++) for (let i = 0; i <= C; i++) sdC[j * (C + 1) + i] = sdPoly(poly, i, j);
  return (u, v) => {
    const i = clamp(Math.floor(u), 0, C - 1), j = clamp(Math.floor(v), 0, R - 1), fx = u - i, fy = v - j, k = j * (C + 1) + i;
    const a = sdC[k] + (sdC[k + 1] - sdC[k]) * fx, b = sdC[k + C + 1] + (sdC[k + C + 2] - sdC[k + C + 1]) * fx, e = a + (b - a) * fy;
    return Math.abs(e) > 1.5 ? e : sdPoly(poly, u, v);
  };
}

// Matkustajalaiva kannen alla: keskilinjalla käytävä keulasta perään, hytit molemmin puolin,
// perässä ruokasali (salonki), keulassa kabyysi ja miehistön tilat. Palauttaa layoutInteriorin osat.
function shipCabinParts(m, rng, S, cells) {
  const C = m.cols, sOf = i => S.dir * (i + 0.5 - S.cx), cy = Math.round(S.cy);
  const snap = s => (Math.round(S.X(s)) - S.cx) * S.dir;
  const sA = snap(S.aft + S.L * rng.rf(0.15, 0.2)), sF = snap(S.bow - S.L * rng.rf(0.2, 0.25));
  const sG = snap((sF + S.bow) / 2 - 1), cabW = S.L > 34 ? rng.ri(2, 3) : 2;
  const inSet = new Set(cells.map(([i, j]) => j * C + i));
  const zone = ([i, j]) => { const s = sOf(i); return s < sA ? 'aft' : s >= sF ? (s < sG ? 'galley' : 'crew') : null; };
  // Leveässä rungossa kaksi käytävää: ulkohytit kylkeä vasten, sisähytit selät vastakkain keskilinjalla.
  const H = S.B - 0.55, k0 = H >= 9 ? Math.max(3, Math.round((H - 2) / 2)) : 0;
  const coreRows = k0 ? [cy - k0 - 2, cy - k0 - 1, cy + k0, cy + k0 + 1] : [cy - 1, cy];
  const band = j => coreRows.includes(j) ? 'core' : !k0 ? (j < cy ? 'n' : 's') : j < cy - k0 - 2 ? 'no' : j < cy ? 'ni' : j <= cy + k0 + 1 ? 'si' : 'so';
  const label = new Map();
  for (const c of cells) {
    const z = zone(c), k = c[1] * C + c[0], b = band(c[1]);
    // Kahden käytävän pohjassa poikkikäytävä sisähyttien kummassakin päässä (käytävät renkaaksi)
    const sc = sOf(c[0]), cross = k0 && (b === 'ni' || b === 'si') && (sc < sA + 1 || sc > sF - 1);
    label.set(k, z || (b === 'core' || cross ? 'core' : b + Math.floor((sc - sA) / cabW)));
  }
  // Portaat ehjinä yhteen tilaan; hyttien kohdalla portaat ja kulku niiltä käytävään kuuluvat käytävään.
  for (const st of m.stairs) {
    const ks = []; for (let j = st.y; j < st.y + st.h; j++) for (let i = st.x; i < st.x + st.w; i++) if (inSet.has(j * C + i)) ks.push(j * C + i);
    if (!ks.length) continue;
    const zs = new Set(ks.map(k => label.get(k)));
    if (zs.size === 1 && ['aft', 'galley', 'crew'].includes([...zs][0])) continue;
    if ([...zs].every(z => ['aft', 'galley', 'crew'].includes(z))) { const z0 = label.get(ks[0]); ks.forEach(k => label.set(k, z0)); continue; }
    ks.forEach(k => label.set(k, 'core'));
    // Kulku lähimmälle käytäväriville
    const near = coreRows.slice().sort((p, q) => Math.min(Math.abs(p - st.y), Math.abs(p - st.y - st.h + 1)) - Math.min(Math.abs(q - st.y), Math.abs(q - st.y - st.h + 1)))[0];
    const [a, b] = near < st.y ? [near + 1, st.y - 1] : near > st.y + st.h - 1 ? [st.y + st.h, near - 1] : [1, 0];
    for (let i = st.x; i < st.x + st.w; i++) for (let j = a; j <= b; j++) { const k = j * C + i; if (inSet.has(k) && !['aft', 'galley', 'crew'].includes(label.get(k))) label.set(k, 'core'); }
  }
  const groups = new Map();
  for (const c of cells) { const z = label.get(c[1] * C + c[0]); if (!groups.has(z)) groups.set(z, []); groups.get(z).push(c); }
  const comps = list => {
    const left = new Map(list.map(c => [c[1] * C + c[0], c])), out = [];
    while (left.size) {
      const [k0, c0] = left.entries().next().value, comp = [c0], q = [k0]; left.delete(k0);
      while (q.length) { const k = q.pop(), x = k % C; for (const nk of [k + 1, k - 1, k + C, k - C]) { if (Math.abs((nk % C) - x) > 1) continue; const c = left.get(nk); if (c) { left.delete(nk); comp.push(c); q.push(nk); } } }
      out.push(comp);
    }
    return out;
  };
  const core = groups.get('core') || [], pieces = [];
  const kindOf = z => z === 'aft' ? 'dining' : z === 'galley' ? 'galley' : z === 'crew' ? 'crew' : 'cabin';
  for (const [z, list] of groups) if (z !== 'core') for (const cs of comps(list)) pieces.push({ cells: cs, kind: kindOf(z) });
  // Liian pienet palat (rungon kaarteessa, portaiden kulun vieressä) naapurihyttiin tai käytävään
  for (let guard = 0; guard < 80; guard++) {
    const small = pieces.find(p => p.cells.length < (p.kind === 'cabin' ? 4 : 6)); if (!small) break;
    const ks = new Set(small.cells.map(([i, j]) => j * C + i)), touches = p => p.cells.some(([i, j]) => [1, -1, C, -C].some(d => ks.has(j * C + i + d)));
    const nb = pieces.filter(p => p !== small && touches(p)).sort((a, b) => (a.kind === small.kind ? 0 : 1) - (b.kind === small.kind ? 0 : 1) || a.cells.length - b.cells.length)[0];
    pieces.splice(pieces.indexOf(small), 1);
    if (nb) nb.cells.push(...small.cells); else core.push(...small.cells);
  }
  return [{ cells: core, core: true, corridor: true }].concat(pieces);
}

function genShip(m, rng, opt) {
  const S = opt.ship, C = m.cols, R = m.rows, dir = S.dir;
  const kind = shipDeckKind(opt.deck, opt.floorLevel ?? -opt.floorIndex);
  const t = kind === 'below' ? 0.55 : 0.35, WT = 0.15;
  const sdAt = polySdf(S.poly, C, R), loc = (u, v) => shipLocal(S, u, v);
  m.outside = 'water'; m.ship = S; m.shipKind = kind; m.isWater = (u, v) => sdAt(u, v) > 0;
  m.classify = (u, v) => {
    const d = sdAt(u, v); if (d > 0) return M_AIR;
    const [s] = loc(u, v);
    if (kind === 'castle' && s > S.sc + WT) return M_AIR;            // peräkannen (kastellin katon) ulkopuolella tyhjää
    if (d > -t) return M_MASONRY;
    if (kind === 'castle' && s > S.sc - 0.2) return M_MASONRY;        // peräkannen etukaide
    if (kind === 'deck' && (Math.abs(s - S.sc) < WT || (S.fore != null && Math.abs(s - S.fore) < WT))) return M_MASONRY;
    return 1;
  };
  // Avokannen kaiteet eivät estä näkyvyyttä eivätkä valoa (Foundryssa "kaide"), kastellien seinät estävät.
  m.wallTypeAt = (x, y) => {
    if (kind === 'below') return 'wall';
    const [s] = loc(x, y);
    if (kind === 'castle') return 'rail';
    return s > S.sc + 0.35 && (S.fore == null || s < S.fore - 0.35) ? 'rail' : 'wall';
  };
  fillGrid(m);
  // Yksikerroksinen laiva: portaat muihin (kuvaamattomiin) kansiin samoilla säännöillä kuin monikerroksisessa:
  // pääkannelta alas, ruumasta ylös, peräkannelta alas peräkastelliin.
  let anchors = opt.anchors || [];
  if (!anchors.length) {
    const kinds = kind === 'castle' ? ['castle', 'deck'] : ['deck', 'below'], upper = kind !== 'below';
    const fits = kind === 'castle' ? shipFits(S, true) : shipFits(S, false);
    const list = shipEndStairs(S, kinds, opt.seed, () => fits)[0] || [];
    anchors = (opt.shipStairs === 'random' ? list.slice(0, 1) : list).map(s => ({ ...s, dir: upper ? s.dir : REV_DIR[s.dir], goes: upper ? 'down' : 'up' }));
  }
  placeAnchors(m, anchors);
  const cellsWhere = f => { const out = []; for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) if (m.grid[j * C + i] === BUILT && f(...loc(i + 0.5, j + 0.5))) out.push([i, j]); return out; };
  const floorAt = (u, v) => m.classify(u, v) === 1;
  const lantern = (x, y) => { m.features.push({ kind: 'lantern', x, y }); m.lights.push({ kind: 'lantern', x, y }); };
  const stairCells = new Set(m.stairs.flatMap(s => { const o = []; for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) o.push(j * C + i); return o; }));
  // Yksi avoin alue (kansi) yhdeksi huoneeksi
  const openRoom = cells => {
    const xs = cells.map(c => c[0]), ys = cells.map(c => c[1]);
    const r = { id: m.rooms.length, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1, shape: 'deck', cells };
    for (const [i, j] of cells) m.room[j * C + i] = r.id;
    m.rooms.push(r); return r;
  };
  // Kastellin seinään ovi tai ikkuna rivillä j (seinä on pystyviivalla s = sw, aukko kohti kantta = nx)
  const wallOpening = (sw, j, kind2, toDeck) => {
    const x = S.X(sw), y = j + 0.5, a = floorAt(x - 0.5, y), b = floorAt(x + 0.5, y);
    if (!a || !b || stairCells.has(j * C + Math.floor(x - 0.5)) || stairCells.has(j * C + Math.floor(x + 0.5))) return null;
    const op = { x, y, nx: toDeck, ny: 0, hw: kind2 === 'door' ? 0.5 : 0.4, hd: WT + 0.2, kind: kind2 };
    m.openings.push(op); return op;
  };
  const rowsAt = sw => { const out = []; for (let j = 0; j < R; j++) if (Math.abs(j + 0.5 - S.cy) < S.halfW(sw) - t - 0.8) out.push(j); return out; };
  const byCenter = js => js.slice().sort((a, b) => Math.abs(a + 0.5 - S.cy) - Math.abs(b + 0.5 - S.cy));

  // Matkustajalaiva: valittuna aina, satunnaisessa pohjassa noin joka viides (oma arpa, ei muuta muuta karttaa)
  const cabinsPick = opt.layout === 'cabins' || (!['rooms', 'corridor', 'hall', 'mixed', 'ring'].includes(opt.layout) && makeRng((opt.seed ^ 0xcab175) >>> 0).f() < 0.2);
  if (kind === 'deck' || kind === 'below') {
    // Kastellit (vain pääkannella) jaetaan hyteiksi; kannen alla koko runko jaetaan tiloiksi.
    const parts = kind === 'deck'
      ? [{ cells: cellsWhere(s => s < S.sc), wall: S.sc, toDeck: dir, name: 'stern' }].concat(S.fore != null ? [{ cells: cellsWhere(s => s > S.fore), wall: S.fore, toDeck: -dir, name: 'fore' }] : [])
      : [{ cells: cellsWhere(() => true) }];
    const interiors = [];
    for (const p of parts) {
      if (!p.cells.length) continue;
      const cxp = p.cells.reduce((a, c) => a + c[0] + 0.5, 0) / p.cells.length, cyp = p.cells.reduce((a, c) => a + c[1] + 0.5, 0) / p.cells.length;
      const target = kind === 'below' ? clamp(Math.round(p.cells.length / (75 - 9 * opt.density)), 2, 14) : clamp(Math.round(p.cells.length / rng.rf(14, 22)), 1, p.name === 'fore' ? 2 : 3);
      const cabins = kind === 'below' && cabinsPick;
      const L = layoutInterior(m, rng, cabins ? { ...opt, loops: 0 } : opt, p.cells, { cx: cxp, cy: cyp, size: kind === 'below' ? S.B : 3, layout: cabins ? 'corridor' : kind === 'below' ? opt.layout : 'rooms', noRing: true, target,
        ...(cabins ? { parts: shipCabinParts(m, rng, S, p.cells), doorType: () => 'door' } : {}),
        floorAt: (u, v) => floorAt(u, v) && (p.wall == null || (p.name === 'stern' ? loc(u, v)[0] < S.sc : loc(u, v)[0] > S.fore)) });
      if (cabins) m.shipCabins = true;
      L.stairCell.forEach(k => stairCells.add(k));
      interiors.push({ ...p, L });
      if (p.wall != null) {
        // Ovi kannelle keskilinjan läheltä, 1–2 ikkunaa kannelle päin
        const js = byCenter(rowsAt(p.wall));
        let door = null; for (const j of js) if ((door = wallOpening(p.wall, j, 'door', p.toDeck))) break;
        if (door) lantern(door.x + door.nx * 0.45, door.y + (door.y < S.cy ? 0.85 : -0.85));
        let nw = p.name === 'stern' ? rng.ri(1, 2) : rng.ri(0, 1);
        for (const j of js.slice().reverse()) { if (nw <= 0) break; if (door && Math.abs(j + 0.5 - door.y) < 2) continue; if (wallOpening(p.wall, j, 'window', p.toDeck)) nw--; }
      }
      // Valo: kannen alla noin puoleen tiloista, hyteissä suurimpaan
      let rooms = L.rooms.filter(r => !r.corridor).sort((a, b) => b.cells.length - a.cells.length);
      const nl = kind === 'below' ? Math.ceil(rooms.length / 2) : 1;
      if (m.shipCabins && kind === 'below') {
        // Matkustajalaivassa lyhdyt käytävään noin kuuden ruudun välein, lisäksi salonkiin, kabyysiin ja miehistön tiloihin.
        const cor = L.rooms.find(r => r.corridor), cy = Math.round(S.cy);
        if (cor) {
          const ys = [...new Set(cor.cells.map(c => c[1]))].sort((a, b) => a - b).filter((y, n, a) => a.includes(y + 1) && !a.includes(y - 1));
          for (const y of ys) {
            const row = cor.cells.filter(([i, j]) => j === y && !L.stairCell.has(j * C + i) && !L.doorCell.has(j * C + i)).sort((a, b) => a[0] - b[0]);
            let last = -1e9; for (const [i] of row) if (i - last >= 6) { lantern(i + 1, y + 1); last = i; }
          }
        }
        rooms = rooms.filter(r => r.tkind && r.tkind !== 'cabin');
      }
      for (const r of rooms.slice(0, m.shipCabins && kind === 'below' ? rooms.length : nl)) {
        const c = r.cells.filter(([i, j]) => !L.stairCell.has(j * C + i) && !L.doorCell.has(j * C + i) && DX4.every((_, d) => m.room[(j + DY4[d]) * C + i + DX4[d]] === r.id));
        if (!c.length) continue;
        const [i, j] = c[Math.floor(c.length * 0.25)];
        lantern(i + 0.5, j + 0.5);
      }
      areaLabels(m, L.rooms, L.stairCell);
    }
    // Peräikkunat (peräpeiliin) kapteenin hyttiin
    if (kind === 'deck') {
      const sx = S.aft + t / 2, js = rowsAt(S.aft + 1).filter(j => Math.abs(j + 0.5 - S.cy) < S.sternW - 1.2);
      let nw = rng.ri(2, 3); const used = [];
      for (const j of steadySort(js, () => rng.f() - 0.5)) {
        if (nw <= 0) break; if (used.some(u => Math.abs(u - j) < 2)) continue;
        if (!floorAt(S.X(S.aft + t + 0.4), j + 0.5)) continue;
        m.openings.push({ x: S.X(sx), y: j + 0.5, nx: -dir, ny: 0, hw: 0.4, hd: t / 2 + 0.2, kind: 'window' }); used.push(j); nw--;
      }
    }
    if (kind === 'deck') {
      // Avokansi: mastot, luukut, lasti, lyhdyt
      const deckCells = cellsWhere(s => s > S.sc && (S.fore == null || s < S.fore));
      const deck = openRoom(deckCells);
      const busy = (x, y, r) => m.stairs.some(st => x > st.x - r && x < st.x + st.w + r && y > st.y - r && y < st.y + st.h + r) ||
        m.features.some(f => Math.hypot(f.x - x, f.y - y) < r + (f.kind === 'hatch' ? Math.max(f.w, f.h) / 2 : 0.4)) ||
        m.openings.some(o => Math.hypot(o.x - x, o.y - y) < r + 1);
      for (const ms of S.masts) {
        const x = S.X(ms), y = S.cy;
        m.features.push({ kind: 'mast', x, y, yard: S.halfW(ms) - 0.3 });
      }
      const ml = S.masts[Math.floor(S.masts.length / 2)];
      lantern(S.X(ml) + dir * 0.75, S.cy + 0.6);
      // Lastiluukku (koriste) mastojen välissä, jos portaat eivät jo ole siinä
      for (let at = 0; at < 40; at++) {
        const s = rng.rf(S.sc + 2, (S.fore ?? S.bow - 3) - 2), w = rng.ri(2, 3), h = 2, x = Math.round(S.X(s)) - (dir > 0 ? 0 : w), y = S.cy - 1;
        if (busy(x + w / 2, y + h / 2, 1.2) || S.masts.some(ms => Math.abs(S.X(ms) - (x + w / 2)) < w / 2 + 0.8)) continue;
        let okc = true; for (let jj = y; jj < y + h; jj++) for (let ii = x; ii < x + w; ii++) if (!floorAt(ii + 0.5, jj + 0.5) || stairCells.has(jj * C + ii)) okc = false;
        if (!okc) continue;
        m.features.push({ kind: 'hatch', x: x + w / 2, y: y + h / 2, w, h }); break;
      }
      // Tynnyreitä ja laatikoita kaiteiden vierelle
      const nc = rng.ri(2, 4) + opt.density;
      for (let at = 0, n = 0; at < 200 && n < nc; at++) {
        const s = rng.rf(S.sc + 1, (S.fore ?? S.bow - 3) - 1), side = rng.f() < 0.5 ? -1 : 1, hw = S.halfW(s) - t - 0.45;
        const x = S.X(s), y = S.cy + side * hw;
        if (!floorAt(x, y) || busy(x, y, 0.6)) continue;
        const k = rng.ri(1, 3);
        for (let q = 0; q < k; q++) {
          const xx = x + dir * q * 0.62, yy = y;
          if (!floorAt(xx, yy) || busy(xx, yy, 0.35)) break;
          m.features.push(rng.f() < 0.55 ? { kind: 'barrel', x: xx, y: yy } : { kind: 'crate', x: xx, y: yy, rot: rng.rf(-0.3, 0.3) });
        }
        n++;
      }
      const mid = (S.sc + (S.fore ?? S.bow - 3)) / 2, lx = Math.floor(S.X(mid)), ly = Math.floor(S.cy + Math.max(1, (S.halfW(mid) - t) / 2));
      m.labels.push({ x: lx + 0.5, y: ly + 0.5, anchor: [lx, ly] });
      // Laivaan noustaan kyljestä keskeltä avokantta
      const ms = (S.sc + (S.fore ?? S.bow - 3)) / 2, ey = Math.floor(S.cy + S.halfW(ms) - t - 1.3);
      m.entrance = [Math.floor(S.X(ms)), ey];
      if (m.room[ey * C + m.entrance[0]] !== deck.id) m.entrance = deckCells[0];
    }
  } else {
    // Peräkansi (kastellin katto): ruori ja perälyhty
    const cells = cellsWhere(() => true);
    if (cells.length) {
      const room = openRoom(cells);
      const ws = S.aft + 2.2, wx = S.X(ws), wy = S.cy;
      if (floorAt(wx, wy)) m.features.push({ kind: 'wheel', x: wx, y: wy });
      lantern(S.X(S.aft + t + 0.5), S.cy);
      areaLabels(m, [room], stairCells);
    }
  }
  // Kastellin ohut seinä ruudukon viivalla: kulku vain oven kohdalta (numerointi)
  if (kind === 'deck') for (const sw of [S.sc, S.fore]) {
    if (sw == null) continue;
    const x = S.X(sw);
    for (let j = 0; j < R; j++) {
      if (m.openings.some(o => o.kind === 'door' && o.x === x && Math.floor(o.y) === j)) continue;
      const a = j * C + x - 1, b = j * C + x; m.blocked.add(a + '|' + b); m.blocked.add(b + '|' + a);
    }
  }
  for (const o of m.openings) if (o.kind === 'door') openPassage(m, o);
  const start = m.entrance || (m.stairs[0] ? [m.stairs[0].x, m.stairs[0].y] : null) || (m.rooms[0] ? centerCell(m.rooms[0]) : [S.cx, S.cy]);
  numberLabels(m, start);
}

const SIZES = { s: [40, 28], m: [56, 40], l: [76, 54] };

// ================= Kunto: rapistunut ja raunio =================
// Rapistunut: osa ovista rikki, kivikasoja ja halkeamia, kalusteita vähemmän.
// Raunio: lisäksi sortuneita seinänkohtia (aukko kivikasoineen), väliseiniin aukkoja, ei valoja.
// Piiritetty: murtumia piirittäjien puolella, palojälkiä, barrikadeja ja piirittäjien leiri muurien ulkopuolella; väki, valot ja useimmat ovet tallella.
const CONDITION_TYPES = ['inn', 'dungeon', 'mixed', 'sewer', 'mine', 'tower', 'fortress', 'village', 'camp', 'harbor', 'temple', 'city', 'mansion', 'castle', 'ship', 'barrow', 'encounter'];
const CONDITION_LIST = ['intact', 'worn', 'siege', 'ruin'];
// Satunnainen kunto arvotaan perussiemenestä, jotta kaikki kerrokset ovat samassa kunnossa.
const conditionOf = (design, i = 0) => design.floors[i].type === 'encounter' && ['random', 'siege'].includes(design.condition) ? 'intact' : design.condition === 'random' ? makeRng(((design.floors.length > 1 ? design.stairSeed : design.floors[i].seed) ^ 0x5d2c7) >>> 0).pick(CONDITION_LIST) : design.condition;
function applyCondition(m, opt) {
  const cond = opt.condition;
  if (!['worn', 'ruin', 'siege'].includes(cond) || !CONDITION_TYPES.includes(opt.type)) return;
  const ruin = cond === 'ruin', siege = cond === 'siege', rng = makeRng((opt.seed ^ 0x7a11c0d) >>> 0), C = m.cols, R = m.rows, g = m.grid;
  m.condition = cond;
  const prot = new Uint8Array(C * R), pm = (i, j) => { if (inb(m, i, j)) prot[j * C + i] = 1; };
  for (const s of m.stairs) for (let j = s.y - 1; j <= s.y + s.h; j++) for (let i = s.x - 1; i <= s.x + s.w; i++) pm(i, j);
  for (const l of m.labels) for (const a of [-1, 0, 1]) pm(Math.floor(l.x) + a, Math.floor(l.y));
  if (m.entrance) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) pm(m.entrance[0] + a, m.entrance[1] + b);
  const doorNear = new Uint8Array(C * R);
  for (const d of m.doors) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const i = d.rx + a, j = d.ry + b; if (inb(m, i, j)) doorNear[j * C + i] = 1; }
  const pillar = new Set((m.pillars || []).map(([x, y]) => y * C + x));
  const nearOpening = (x, y, pad) => m.openings.some(o => Math.hypot(o.x - x, o.y - y) < o.hw + pad);
  const pile = (x, y, r) => m.rubble.push({ x, y, r, n: Math.round(r * 16) + rng.ri(2, 6), seed: rng.ri(1, 1e9) });
  // Piirittäjien leiri ennen murtumia: muurit ovat vielä ehjät, joten ulkopuoli erottuu sisäpihasta
  const foe = siege ? siegeCamp(m, opt) ?? [m.entrance?.[0] ?? C / 2, m.entrance?.[1] ?? 0] : null; m.falls = m.tunnel ? 1 : 0;
  // 1) Rikotut ovet (salaovet ja pääportit säilyvät)
  const pBreak = ruin ? 0.5 : siege ? 0.2 : 0.25;
  for (const d of m.doors) if (d.type === 'door' && !d.gate && rng.f() < pBreak) { d.type = 'open'; d.broken = true; }
  for (const o of m.openings) if (o.kind === 'door' && rng.f() < pBreak) o.broken = true;
  // 2) Sortuneet seinät
  if (ruin || siege) {
    const near = a => a.sort((p, q) => Math.hypot(p.x - foe[0], p.y - foe[1]) - Math.hypot(q.x - foe[0], q.y - foe[1]));
    const done = [], far = (x, y) => done.every(([a, b]) => Math.hypot(a - x, b - y) > (m.encounter ? 2.5 : 6));
    if (!m.classify) {
      const want = clamp(Math.round(m.rooms.filter(r => !r.corridor).length / (siege ? 8 : 4)), siege ? 1 : 2, siege ? 3 : 9), cand = [];
      for (let j = 2; j < R - 2; j++) for (let i = 2; i < C - 2; i++) for (const [dx, dy] of [[1, 0], [0, 1]]) for (const th of [1, 2]) {
        const cells = []; let ok = true;
        for (let s = 0; s < th; s++) { const x = i + dx * s, y = j + dy * s, k = y * C + x; if (!inb(m, x, y) || g[k] !== ROCK || prot[k] || doorNear[k]) { ok = false; break; } cells.push([x, y]); }
        if (!ok) continue;
        const ax = i - dx, ay = j - dy, bx = i + dx * th, by = j + dy * th;
        if (!inb(m, bx, by)) continue;
        const ka = ay * C + ax, kb = by * C + bx;
        if (g[ka] !== BUILT || g[kb] !== BUILT || m.room[ka] === m.room[kb] || prot[ka] || prot[kb] || pillar.has(ka) || pillar.has(kb)) continue;
        cand.push({ cells, x: (ax + bx) / 2 + 0.5, y: (ay + by) / 2 + 0.5 });
      }
      for (const c of shuffled(rng, cand)) {
        if (done.length >= want) break;
        if (!far(c.x, c.y) || c.cells.some(([x, y]) => g[y * C + x] !== ROCK)) continue;
        for (const [x, y] of c.cells) { g[y * C + x] = BUILT; m.room[y * C + x] = -1; }
        done.push([c.x, c.y]); pile(c.x, c.y, rng.rf(0.7, 1.0));
      }
    } else {
      const airOk = m.outside === 'air' || !!m.ship, isFloor = v => v === BUILT || v === OUT, cand = [];
      const want = siege ? rng.ri(1, 2) + (m.city || m.castle ? 1 : 0) : m.encounter ? rng.ri(3, 5) : m.fortress || m.houses ? rng.ri(2, 5) : rng.ri(1, 3);
      for (let j = 2; j < R - 2; j++) for (let i = 2; i < C - 2; i++) {
        const k = j * C + i; if (g[k] !== WALL || prot[k]) continue;
        for (const [dx, dy] of [[1, 0], [0, 1]]) {
          const side = sg => { for (let s = 1; s <= 3; s++) { const v = get(m, i + sg * dx * s, j + sg * dy * s); if (v === WALL) continue; return isFloor(v) || (airOk && v === AIR) ? [s, v] : null; } return null; };
          const A = side(-1), B = side(1);
          if (!A || !B || (A[1] === AIR && B[1] === AIR) || A[0] + B[0] > 4) continue;
          if (get(m, i + dy, j + dx) !== WALL && get(m, i - dy, j - dx) !== WALL) continue;   // poikki seinän, ei sen suuntaisesti
          const x = i + 0.5 + dx * (B[0] - A[0]) / 2, y = j + 0.5 + dy * (B[0] - A[0]) / 2;
          if (nearOpening(x, y, m.encounter ? 1.4 : 2.2) || m.stairs.some(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) < 3.5)) continue;
          const air = A[1] === AIR || B[1] === AIR;
          cand.push({ x, y, air, v: air ? M_AIR : A[1] === BUILT && B[1] === BUILT ? 1 : M_GROUND, in: A[1] === AIR ? [dx, dy] : [-dx, -dy] });
        }
      }
      // Ohuet seinät (temppeli, kartanon muuri): seinä kulkee ruutujen rajalla, joten ruudukossa ei ole seinäruutuja
      if ((!cand.length && !m.houses) || m.mansion || m.inn) for (let j = 2; j < R - 2; j++) for (let i = 2; i < C - 2; i++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const A = get(m, i, j), B = get(m, i + dx, j + dy); if (![BUILT, OUT].includes(A) || ![BUILT, OUT].includes(B) || (A === BUILT && B === BUILT)) continue;
        const x = i + (dx ? 1 : 0.5), y = j + (dy ? 1 : 0.5); if (![-0.3, -0.15, 0, 0.15, 0.3].some(t => m.classify(x + dx * t, y + dy * t) === M_MASONRY)) continue;
        if (nearOpening(x, y, 2) || m.stairs.some(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) < 3.5) || m.labels.some(l => Math.hypot(l.x - x, l.y - y) < 1.5)) continue;
        cand.push({ x, y, air: false, thin: true, v: M_GROUND });
      }
      const br = [];
      for (const c of siege ? near(cand.filter(q => q.v !== 1)) : shuffled(rng, cand)) { if (br.length >= want) break; if (!far(c.x, c.y)) continue; done.push([c.x, c.y]); br.push({ ...c, r: siege ? rng.rf(1.15, 1.5) : rng.rf(0.85, 1.2) }); }
      if (br.length) {
        const base = m.classify;
        m.classify = (u, v) => { const c = base(u, v); if (c !== M_MASONRY) return c; for (const b of br) if ((u - b.x) ** 2 + (v - b.y) ** 2 < b.r * b.r) return b.thin ? get(m, Math.floor(u), Math.floor(v)) === BUILT ? 1 : M_GROUND : b.v; return c; };
        for (const b of br) {
          for (let j = Math.floor(b.y - b.r - 1); j <= b.y + b.r + 1; j++) for (let i = Math.floor(b.x - b.r - 1); i <= b.x + b.r + 1; i++) {
            if (!inb(m, i, j) || g[j * C + i] !== WALL) continue;
            const v = m.classify(i + 0.5, j + 0.5); if (v === M_MASONRY) continue;
            g[j * C + i] = v === 1 ? BUILT : v === M_GROUND ? OUT : AIR;
          }
          if (b.air) pile(b.x + b.in[0] * (b.r * 0.6 + 0.6), b.y + b.in[1] * (b.r * 0.6 + 0.6), rng.rf(0.6, 0.9));
          else pile(b.x, b.y, b.r + rng.rf(0.1, 0.4));
        }
        const air = br.filter(b => b.air);
        if (air.length) { const prev = m.wallTypeAt; m.wallTypeAt = (x, y) => air.some(b => Math.hypot(x - b.x, y - b.y) < b.r + 0.6) ? 'rail' : prev ? prev(x, y) : 'wall'; }
        m.breaches = br;
      }
    }
    // Kylän talot ja leirin majat: ohuisiin seiniin sortumia (ruudukossa ei ole seinäruutuja)
    if (m.houses) {
      const hb = [];
      for (const h of m.houses) {
        if (rng.f() > (siege ? 0.15 : 0.45) && !(ruin && h.tavern && (m.mansion || m.castle))) continue;
        for (let at = 0; at < 12; at++) {
          let x, y, inside;
          if (h.round) {
            const a = rng.f() * TAU; x = h.cx + Math.cos(a) * (h.R - 0.17); y = h.cy + Math.sin(a) * (h.R - 0.17);
            inside = (u, v) => Math.hypot(u - h.cx, v - h.cy) < h.R - 0.35;
          } else if (h.tilt) {
            const T = h.tilt, [c, s] = [Math.cos(T.a), Math.sin(T.a)], flip = rng.f() < 0.5, sg = rng.f() < 0.5 ? -1 : 1, len = flip ? T.w : T.h, q = rng.rf(-1, 1) * Math.max(0, len / 2 - 1), e = sg * ((flip ? T.h : T.w) / 2 + 0.15), [u0, v0] = flip ? [q, e] : [e, q];
            x = T.cx + u0 * c - v0 * s; y = T.cy + u0 * s + v0 * c; inside = (u, v) => tiltSd(T, u, v) < 0;
          } else {
            const side = rng.ri(0, 3), along = side < 2, len = along ? h.w : h.h; if (len < 3) break;
            const q = rng.rf(1.2, len - 1.2);
            x = along ? h.x + q : side === 2 ? h.x - 0.15 : h.x + h.w + 0.15; y = along ? (side === 0 ? h.y - 0.15 : h.y + h.h + 0.15) : h.y + q;   // talon suorakaide = sisätila, seinä sen ulkopuolella
            inside = (u, v) => u > h.x && u < h.x + h.w && v > h.y && v < h.y + h.h;
          }
          if (nearOpening(x, y, 1.3) || m.stairs.some(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) < 3) || m.labels.some(l => Math.hypot(l.x - x, l.y - y) < 1.2)) continue;
          hb.push({ x, y, r: rng.rf(0.65, 0.95), inside }); break;
        }
      }
      if (hb.length) {
        const base = m.classify;
        m.classify = (u, v) => { const c = base(u, v); if (c !== M_MASONRY) return c; for (const b of hb) if ((u - b.x) ** 2 + (v - b.y) ** 2 < b.r * b.r) return b.inside(u, v) ? 1 : M_GROUND; return c; };
        for (const b of hb) pile(b.x, b.y, b.r * 0.8);
        m.falls += hb.length;
        m.breaches = (m.breaches || []).concat(hb.map(({ x, y, r }) => ({ x, y, r })));
      }
    }
    m.falls += done.length;
    // Kaivos: tukipuita on pettänyt, ja tunneliin on valunut kiviä (kulku säilyy)
    if (m.mine) {
      const hit = shuffled(rng, m.props.slice()).slice(0, clamp(Math.round(m.props.length / (ruin ? 4 : 9)), 1, ruin ? 9 : 3));
      m.props = m.props.filter(p => !hit.includes(p)); for (const p of hit) pile(p.mid[0], p.mid[1], rng.rf(0.9, 1.3)); m.caveins = hit.length; m.falls += hit.length;
    }
    // Väliseiniin aukkoja
    if (m.edges.length) {
      const keep = [];
      for (const e of m.edges) {
        const [x0, y0, x1, y1] = e, vert = x0 === x1, A = Math.min(vert ? y0 : x0, vert ? y1 : x1), B = Math.max(vert ? y0 : x0, vert ? y1 : x1), L = vert ? x0 : y0;
        const cellsAt = q => vert ? [[L - 1, q], [L, q]] : [[q, L - 1], [q, L]];
        const opts = [];
        for (let q = Math.ceil(A) + 1; q <= Math.floor(B) - 2; q++) if (cellsAt(q).every(([i, j]) => inb(m, i, j) && !prot[j * C + i] && !doorNear[j * C + i] && walkable(g[j * C + i]))) opts.push(q);
        if (!opts.length || rng.f() > (siege ? 0.1 : 0.35)) { keep.push(e); continue; }
        const q = rng.pick(opts), [[ai, aj], [bi, bj]] = cellsAt(q), ka = aj * C + ai, kb = bj * C + bi;
        if (vert) keep.push([L, A, L, q], [L, q + 1, L, B]); else keep.push([A, L, q, L], [q + 1, L, B, L]);
        m.blocked.delete(ka + '|' + kb); m.blocked.delete(kb + '|' + ka);
        pile(vert ? L : q + 0.5, vert ? q + 0.5 : L, rng.rf(0.45, 0.65));
      }
      m.edges = keep;
    }
    // Kylä ja leiri: osasta rakennuksista puuttuu katto (ja sortuneista aina). Kattottoman rakennuksen seinät estävät näkyvyyden.
    if (m.houses) {
      for (const h of m.houses) if (rng.f() < (siege ? m.city ? 0.03 : 0.1 : 0.25) || (m.breaches || []).some(b => b.x > h.x - 0.5 && b.x < h.x + h.w + 0.5 && b.y > h.y - 0.5 && b.y < h.y + h.h + 0.5)) h.noRoof = true;
      const open = m.houses.filter(h => h.noRoof);
      if (open.length) { const prev = m.solidAt; m.solidAt = (x, y) => !!(prev && prev(x, y)) || open.some(h => x > h.x - 0.6 && x < h.x + h.w + 0.6 && y > h.y - 0.6 && y < h.y + h.h + 0.6); }
    }
  }
  // 3) Kivikasat lattioille, mieluiten seinän viereen; eivät peitä portaita, numeroita eikä ovia.
  const rooms = m.rooms.filter(r => !r.corridor && r.cells?.length);
  const cells = [];
  for (let j = 1; j < R - 1; j++) for (let i = 1; i < C - 1; i++) {
    const k = j * C + i;
    if (!(g[k] === BUILT || (ruin && g[k] === OUT && (m.fortress || m.castle))) || prot[k] || doorNear[k] || pillar.has(k) || (m.wet && m.wet[k]) || nearOpening(i + 0.5, j + 0.5, 1.5)) continue;
    let wn = 0; for (let d = 0; d < 4; d++) if (!walkable(get(m, i + DX4[d], j + DY4[d]))) wn++;
    cells.push([i, j, wn]);
  }
  const clearOf = (x, y, r) => m.labels.every(l => Math.hypot(l.x - x, l.y - y) > r + 0.7) && m.stairs.every(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) > r + 1.4)
    && m.rubble.every(o => Math.hypot(o.x - x, o.y - y) > r + o.r + 0.6);
  const nPiles = ruin ? Math.round(rooms.length * 0.8) + 2 : Math.max(1, Math.round(rooms.length * 0.3));
  for (let q = 0, tries = 0; q < nPiles && tries < 600 && cells.length; tries++) {
    const [i, j, wn] = rng.pick(cells); if (!wn && rng.f() < 0.75) continue;
    const r = ruin ? rng.rf(0.6, 1.2) : rng.rf(0.45, 0.75);
    if (!clearOf(i + 0.5, j + 0.5, r)) continue;
    pile(i + 0.5, j + 0.5, r); q++;
  }
  // 4) Halkeamat lattiassa
  m.cracks = [];
  const nC = Math.round(rooms.length * (ruin ? 1.2 : 0.6)) + 1;
  for (let q = 0, tries = 0; q < nC && tries < 300 && cells.length; tries++) {
    const [i, j] = rng.pick(cells); let x = i + rng.f(), y = j + rng.f(), a = rng.f() * TAU;
    const pts = [[x, y]], steps = rng.ri(4, 9);
    for (let s = 0; s < steps; s++) {
      a += rng.rf(-0.8, 0.8); const nx = x + Math.cos(a) * 0.3, ny = y + Math.sin(a) * 0.3, ci = Math.floor(nx), cj = Math.floor(ny);
      if (!inb(m, ci, cj) || g[cj * C + ci] !== BUILT || prot[cj * C + ci]) break;
      x = nx; y = ny; pts.push([x, y]);
    }
    if (pts.length >= 3) { m.cracks.push(pts); q++; }
  }
  // 5) Raunio on hylätty: ei valoja
  if (ruin) m.lights = [];
  if (siege) siegeScars(m, opt, foe);
}
// Vapaa kohta käveltävällä pinnalla (ei seinää, vettä, portaita eikä numeroa)
function siegeFree(m) {
  const C = m.cols, R = m.rows, posts = new Set((m.pillars ?? []).map(([i, j]) => j * C + i));
  return (x, y) => { const k = Math.floor(y) * C + Math.floor(x); if (x < 0.5 || y < 0.5 || x > C - 0.5 || y > R - 0.5 || !walkable(m.grid[k]) || posts.has(k) || m.wet?.[k] || (m.streamDist && m.streamDist(x, y) < 0.3) || m.isWater?.(x, y)) return false;
    if (m.classify) { const c = m.classify(x, y); if (c === M_MASONRY || c === 0 || c === M_AIR) return false; } return true; };
}
const siegeProp = (m, q, kind, x, y, w, h, a) => { const f = { kind, prop: true, x, y, w, h, a, r: kind === 'pavilion' ? w / 2 : Math.hypot(w, h) / 2, s: q.ri(1, 1e9) }; m.features.push(f); return f; };
// Pääseekö ruudun keskeltä naapuriruudun keskelle (ohuet seinät, väliseinät ja barrikadit huomioon)
function siegeStep(m, ok) {
  const C = m.cols;
  return (i, j, a, b, bars) => {
    if (m.blocked.has((j * C + i) + '|' + (b * C + a)) || m.blocked.has((b * C + a) + '|' + (j * C + i))) return false;
    for (let t = 0; t <= 1.001; t += 0.1) { const x = i + 0.5 + (a - i) * t, y = j + 0.5 + (b - j) * t; if (!ok(x, y)) return false;
      for (const f of bars) { const dx = x - f.x, dy = y - f.y, c = Math.cos(f.a), s = Math.sin(f.a); if (Math.abs(dx * c + dy * s) < f.w / 2 + 0.06 && Math.abs(dy * c - dx * s) < f.h / 2 + 0.06) return false; } }
    return true;
  };
}
// Piirittäjien leiri: nuotio, teltat, katapultti ja suojakilvet muurien ulkopuolella. Palauttaa leirin paikan tai null, jos tilaa ei ole.
function siegeCamp(m, opt) {
  if (m.outside !== 'ground' || (opt.floorLevel ?? 0) !== 0 || ['dungeon', 'mixed', 'sewer', 'mine'].includes(opt.type)) return null;
  const C = m.cols, R = m.rows, g = m.grid, q = makeRng((opt.seed ^ 0x51e6e) >>> 0), ok = siegeFree(m);
  const gateNear = k => m.openings.some(o => o.kind !== 'window' && Math.hypot(o.x - k % C - 0.5, o.y - ((k / C) | 0) - 0.5) < o.hw + 1);
  // Ulkopuoli: kartan reunasta maata pitkin, ei porttien läpi
  const out = new Uint8Array(C * R), qu = []; const add = k => { if (!out[k] && g[k] === OUT && !gateNear(k)) { out[k] = 1; qu.push(k); } };
  for (let i = 0; i < C; i++) { add(i); add((R - 1) * C + i); } for (let j = 0; j < R; j++) { add(j * C); add(j * C + C - 1); }
  const thin = (x, y, a, b) => { if (m.classify) for (let t = 0; t <= 1.001; t += 0.1) if (m.classify(x + 0.5 + (a - x) * t, y + 0.5 + (b - y) * t) === M_MASONRY) return true; return false; };
  while (qu.length) { const k = qu.pop(), x = k % C, y = (k / C) | 0; for (let d = 0; d < 4; d++) { const a = x + DX4[d], b = y + DY4[d]; if (a >= 0 && b >= 0 && a < C && b < R && !out[b * C + a] && !thin(x, y, a, b)) add(b * C + a); } }
  const rects = [...(m.fields ?? []), ...(m.fenceRects ?? [])], free = new Uint8Array(C * R);
  for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) {
    const k = j * C + i, x = i + 0.5, y = j + 0.5; if (!out[k] || !ok(x, y) || (m.roadDist && m.roadDist(x, y) < 0.5)) continue;
    if (m.road) { const dx = x - m.road.x, dy = y - m.road.y; if (dx * m.road.dx + dy * m.road.dy > -1 && Math.abs(dx * m.road.dy - dy * m.road.dx) < m.road.hw + 0.5) continue; }
    if (rects.some(f => x > f.x - 0.4 && x < f.x + f.w + 0.4 && y > f.y - 0.4 && y < f.y + f.h + 0.4) || m.stairs.some(s => x > s.x - 1.5 && x < s.x + s.w + 1.5 && y > s.y - 1.5 && y < s.y + s.h + 1.5) || m.labels.some(l => Math.hypot(l.x - x, l.y - y) < 1.5)) continue;
    let near = false; for (let b = -2; b <= 2 && !near; b++) for (let a = -2; a <= 2; a++) { const v = get(m, i + a, j + b); if (inb(m, i + a, j + b) && v !== OUT) { near = true; break; } }
    for (let b = 0; b <= 5 && !near; b++) for (let a = 0; a <= 5; a++) if (!ok(clamp(i + a / 5, 0.5, C - 0.5), clamp(j + b / 5, 0.5, R - 0.5))) { near = true; break; }
    if (!near) free[k] = 1;
  }
  const all = []; for (let k = 0; k < free.length; k++) if (free[k]) all.push(k); if (all.length < 20) return null;
  const mine = [], fits = (x, y, r) => { if (x - r < 0.2 || y - r < 0.2 || x + r > C - 0.2 || y + r > R - 0.2) return false; for (let j = Math.floor(y - r); j <= y + r; j++) for (let i = Math.floor(x - r); i <= x + r; i++) if (!free[j * C + i] && Math.hypot(clamp(x, i, i + 1) - x, clamp(y, j, j + 1) - y) < r) return false;
    return mine.every(f => Math.hypot(f.x - x, f.y - y) > f.r + r + 0.3) && m.features.every(f => Math.hypot(f.x - x, f.y - y) > r + (f.r ?? 1)); };
  const E = m.entrance ? [m.entrance[0] + 0.5, m.entrance[1] + 0.5] : [C / 2, R / 2]; let best = null, bs = -Infinity;
  for (let n = 0; n < 260; n++) { const k = q.pick(all), x = k % C + 0.5, y = ((k / C) | 0) + 0.5; if (!fits(x, y, 1.2)) continue; let c = 0; for (let b = -5; b <= 5; b++) for (let a = -5; a <= 5; a++) if (Math.hypot(a, b) <= 5.5 && inb(m, Math.floor(x) + a, Math.floor(y) + b) && free[(Math.floor(y) + b) * C + Math.floor(x) + a]) c++;
    const s = c - Math.hypot(x - E[0], y - E[1]) * 0.8; if (s > bs) { bs = s; best = [x, y, c]; } }
  if (!best || best[2] < 18) return null;
  const [fx, fy] = best, put = (kind, x, y, w, h, a) => { const r = kind === 'pavilion' ? w / 2 : Math.hypot(w, h) / 2; if (!fits(x, y, r)) return false; mine.push(siegeProp(m, q, kind, x, y, w, h, a)); return true; };
  mine.push({ x: fx, y: fy, r: 1.5 }); m.features.push({ kind: 'campfire', x: fx, y: fy }); m.lights.push({ kind: 'bonfire', x: fx, y: fy });
  const to = Math.atan2(R / 2 - fy, C / 2 - fx);
  for (let n = 0; n < 200; n++) { const a = to + q.rf(-1, 1) * (0.5 + n / 100), d = q.rf(3, 9); if (put('catapult', fx + Math.cos(a) * d, fy + Math.sin(a) * d, 2.6, 1.5, Math.atan2(R / 2 - fy - Math.sin(a) * d, C / 2 - fx - Math.cos(a) * d))) break; }
  const want = clamp(Math.round(all.length / 60), 3, 7); let n = 0;
  for (let at = 0; at < 700 && n < want; at++) { const a = q.f() * TAU, d = q.rf(3, 4.5 + at / 90), pav = !n && at < 150, w = pav ? 3.4 : q.rf(2.2, 2.8), h = pav ? w : q.rf(1.8, 2.1); if (put(pav ? 'pavilion' : 'tent', fx + Math.cos(a) * d, fy + Math.sin(a) * d, w, h, a + Math.PI)) n++; }
  if (!n) { m.features = m.features.filter(f => !mine.includes(f) && !(f.kind === 'campfire' && f.x === fx && f.y === fy)); m.lights = m.lights.filter(l => l.x !== fx || l.y !== fy); return [fx, fy]; }   // teltoille ei tilaa: ei leiriä
  for (let at = 0, k = 0; at < 250 && k < 3; at++) { const a = to + q.rf(-1.3, 1.3), d = q.rf(3, 9); if (put('barricade', fx + Math.cos(a) * d, fy + Math.sin(a) * d, 0.6, 2.2, to)) k++; }
  for (let at = 0, k = 0; at < 120 && k < 4; at++) { const a = q.f() * TAU, d = q.rf(2.4, 6), w = q.rf(0.55, 0.8); if (put('crate', fx + Math.cos(a) * d, fy + Math.sin(a) * d, w, w, q.f() * TAU)) k++; }
  // Leirin tieltä kaadetut puut
  if (m.trees) m.trees = m.trees.filter(t => mine.every(f => Math.hypot(f.x - t.x, f.y - t.y) > f.r + t.r * 0.8 + 0.2));
  m.siegeCamp = { x: fx, y: fy };
  return [fx, fy];
}
// Palojäljet ja puolustajien barrikadit: murtumien ja portin taakse sekä sinne tänne
function siegeScars(m, opt, foe) {
  const C = m.cols, R = m.rows, q = makeRng((opt.seed ^ 0x5ca25) >>> 0), ok = siegeFree(m), marks = m.scorch = [];
  const burn = (x, y, r) => marks.push({ x, y, r, s: q.ri(1, 1e9) });
  for (const b of m.breaches ?? []) burn(b.x + q.rf(-0.6, 0.6), b.y + q.rf(-0.6, 0.6), b.r + q.rf(0.6, 1.2));
  for (const h of m.houses ?? []) if (h.noRoof) burn(h.x + h.w * q.rf(0.3, 0.7), h.y + h.h * q.rf(0.3, 0.7), Math.min(h.w, h.h) * 0.5);
  const cells = []; for (let k = 0; k < m.grid.length; k++) { const x = k % C + 0.5, y = ((k / C) | 0) + 0.5; if (ok(x, y) && (m.grid[k] === BUILT || Math.hypot(x - C / 2, y - R / 2) < Math.min(C, R) * 0.45)) cells.push([x, y]); }
  if (!cells.length) return;
  const n = clamp(Math.round(m.rooms.length * 0.25) + 3, 3, 14); for (let k = 0; k < n; k++) { const [x, y] = q.pick(cells); burn(x, y, q.rf(0.6, 1.4)); }
  // Barrikadi mahtuu vain, jos sen ohi pääsee ainakin toiselta puolelta
  const step = siegeStep(m, ok);
  // Lähiseudun ruudut, jotka olivat yhteydessä toisiinsa, ovat yhteydessä myös barrikadin jälkeen
  const passable = bar => {
    const x0 = Math.max(0, Math.floor(bar.x) - 4), x1 = Math.min(C - 1, x0 + 8), y0 = Math.max(0, Math.floor(bar.y) - 4), y1 = Math.min(R - 1, y0 + 8), old = m.features.filter(f => f.kind === 'barricade');
    const zones = bars => { const id = new Map(); let n = 0; for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) { if (id.has(j * C + i)) continue; const s = [[i, j]]; id.set(j * C + i, ++n);
      while (s.length) { const [p, r] = s.pop(); for (let d = 0; d < 4; d++) { const a = p + DX4[d], b = r + DY4[d]; if (a < x0 || b < y0 || a > x1 || b > y1 || id.has(b * C + a) || !step(p, r, a, b, bars)) continue; id.set(b * C + a, n); s.push([a, b]); } } } return id; };
    const A = zones(old), B = zones([...old, bar]), to = new Map(), under = (x, y) => Math.abs((x - bar.x) * Math.cos(bar.a) + (y - bar.y) * Math.sin(bar.a)) < 0.4 && Math.abs((y - bar.y) * Math.cos(bar.a) - (x - bar.x) * Math.sin(bar.a)) < 1.2;
    for (const [k, z] of A) { if (under(k % C + 0.5, ((k / C) | 0) + 0.5)) continue; if (!to.has(z)) to.set(z, B.get(k)); else if (to.get(z) !== B.get(k)) return false; }
    return true;
  };
  const wall = (x, y, a, tight) => {
    const u = -Math.sin(a), v = Math.cos(a), L = 1.1;
    for (let t = -1.1; t <= 1.11; t += 0.1) for (const d of [-0.4, -0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3, 0.4]) { const p = x + u * L * t + Math.cos(a) * d, r = y + v * L * t + Math.sin(a) * d; if (!ok(p, r) || m.edges.some(([ax, ay, bx, by]) => Math.hypot(clamp(p, Math.min(ax, bx), Math.max(ax, bx)) - p, clamp(r, Math.min(ay, by), Math.max(ay, by)) - r) < 0.12)) return false; }
    for (const t of [-1, 1]) for (const d of [-0.45, 0.45]) if (!ok(x + u * L * t + Math.cos(a) * d, y + v * L * t + Math.sin(a) * d)) return false;
    if (![-1, 1].some(s => [1.5, 2].every(e => [-0.4, 0.4].every(d => ok(x + u * s * e + Math.cos(a) * d, y + v * s * e + Math.sin(a) * d))))) return false;
    if (m.features.some(f => Math.hypot(f.x - x, f.y - y) < (f.r ?? 0.8) + 1.3) || m.rubble.some(b => Math.hypot(b.x - x, b.y - y) < b.r + 0.6) || m.labels.some(l => Math.hypot(l.x - x, l.y - y) < 2.1) || m.stairs.some(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) < 2.8)) return false;
    if (m.trees?.some(t => Math.hypot(t.x - x, t.y - y) < t.r + 0.9) || (tight && m.openings.some(o => Math.hypot(o.x - x, o.y - y) < o.hw + 1.5)) || m.doors.some(d => Math.hypot(d.rx + 0.5 - x, d.ry + 0.5 - y) < 2.2)) return false;
    if (!passable({ x, y, w: 0.6, h: 2.2, a })) return false;
    siegeProp(m, q, 'barricade', x, y, 0.6, 2.2, a); return true;
  };
  const guard = (x, y) => { const a0 = Math.atan2(R / 2 - y, C / 2 - x); for (let t = 0; t < 60; t++) { const a = a0 + q.rf(-1, 1) * (0.3 + t / 50), d = q.rf(1.9, 3.6); if (wall(x + Math.cos(a) * d, y + Math.sin(a) * d, a + Math.PI)) return; } };
  for (const b of (m.breaches ?? []).slice(0, 5)) guard(b.x, b.y);
  for (const o of m.openings) if (o.kind === 'gate') guard(o.x, o.y);
  const more = clamp(Math.round(m.rooms.length / 6), 1, 5); for (let k = 0, t = 0; k < more && t < 200; t++) { const [x, y] = q.pick(cells); if (wall(x, y, Math.atan2(foe[1] - y, foe[0] - x), true)) k++; }
}
// Kasvillisuus: raunioon köynnöksiä, ruohoa ja sammalta, maan alle sieniä; rapistuneeseen vain seinustoille. Pelkkä koriste.
function overgrow(m, opt) {
  if (!['worn', 'ruin'].includes(m.condition) || m.ship) return;
  const C = m.cols, R = m.rows, q = makeRng((opt.seed ^ 0x96a55) >>> 0), ruin = m.condition === 'ruin', deep = m.outside === 'rock' || ['dungeon', 'mixed', 'sewer', 'mine'].includes(opt.type), ok = siegeFree(m), cells = [];
  if (deep && !ruin) return;
  const seats = new Set(); for (const f of m.furniture ?? []) for (let j = Math.floor(f.y); j < f.y + f.h; j++) for (let i = Math.floor(f.x); i < f.x + f.w; i++) seats.add(j * C + i);
  for (let j = 1; j < R - 1; j++) for (let i = 1; i < C - 1; i++) {
    const k = j * C + i, v = m.grid[k], x = i + 0.5, y = j + 0.5; if ((v !== BUILT && v !== OUT) || (v === BUILT && !ruin) || seats.has(k) || !ok(x, y)) continue;
    let edge = false; for (let d = 0; d < 4; d++) { const o = m.grid[(j + DY4[d]) * C + i + DX4[d]]; if (o !== v && o !== AIR) edge = true; } if (!edge && v === OUT) continue;
    if ((m.roadDist && m.roadDist(x, y) < 0.6) || m.openings.some(o => Math.hypot(o.x - x, o.y - y) < o.hw + 0.9) || m.doors.some(d => Math.hypot(d.rx + 0.5 - x, d.ry + 0.5 - y) < 1.6) || m.labels.some(l => Math.hypot(l.x - x, l.y - y) < 1.3) || m.stairs.some(s => x > s.x - 0.8 && x < s.x + s.w + 0.8 && y > s.y - 0.8 && y < s.y + s.h + 0.8) || m.features.some(f => Math.hypot(f.x - x, f.y - y) < (f.r ?? 0.7) + 0.6)) continue;
    cells.push([x, y, edge]);
  }
  const G = m.growth = [], dry = m.land?.terrain === 'desert' ? 0.35 : 1, want = Math.min(160, Math.round(cells.length * (ruin ? deep ? 0.05 : 0.13 : 0.06) * dry));
  for (let n = 0, t = 0; n < want && t < want * 8; t++) {
    const [x, y, edge] = q.pick(cells), e = q.f(), kind = deep ? e < 0.5 ? 'moss' : 'mushroom' : e < 0.4 && edge ? 'ivy' : e < 0.75 ? 'tuft' : 'moss', r = kind === 'moss' ? q.rf(0.5, 1) : kind === 'ivy' ? q.rf(0.35, 0.7) : q.rf(0.25, 0.4), u = x + q.rf(-0.25, 0.25), v = y + q.rf(-0.25, 0.25);
    if (G.some(o => Math.hypot(o.x - u, o.y - v) < (o.r + r) * 0.8)) continue; G.push({ kind, x: u, y: v, r, s: q.ri(1, 1e6) }); n++;
  }
}
// Paaluvarustus: musta nauha, jonka poikki ohuet valkoiset saumat (paalut) ja ulkoreunaan terävät kärjet.
function drawPalisade(ctx, m, P, mask, pix) {
  const K = m.camp, N = K.poly.length, half = K.t / 2;
  ctx.save(); ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(0.8, P * 0.035); ctx.beginPath();
  const tips = new Path2D();
  for (let k = 0; k < N; k++) {
    const [ax, ay] = K.poly[k], [bx, by] = K.poly[(k + 1) % N], L = Math.hypot(bx - ax, by - ay), tx = (bx - ax) / L, ty = (by - ay) / L;
    let nx = ty, ny = -tx; if (nx * (ax - K.cx) + ny * (ay - K.cy) < 0) { nx = -nx; ny = -ny; }
    for (let s = 0; s < L; s += 0.3) {
      const x = ax + tx * s, y = ay + ty * s;
      if (x < 0 || y < 0 || x >= m.cols || y >= m.rows || mask[pix(x, y)] !== M_MASONRY) continue;
      ctx.moveTo((x - nx * half * 0.85) * P, (y - ny * half * 0.85) * P); ctx.lineTo((x + nx * half * 0.85) * P, (y + ny * half * 0.85) * P);
      const mx = x + tx * 0.15, my = y + ty * 0.15;
      tips.moveTo((mx + nx * half - tx * 0.13) * P, (my + ny * half - ty * 0.13) * P); tips.lineTo((mx + nx * (half + 0.16)) * P, (my + ny * (half + 0.16)) * P); tips.lineTo((mx + nx * half + tx * 0.13) * P, (my + ny * half + ty * 0.13) * P);
    }
  }
  ctx.stroke(); ctx.fillStyle = INK; ctx.fill(tips);
  // Vartiotornit: lankkulava, kulmapaalut
  for (const T of K.towers || []) {
    ctx.save(); ctx.translate(T.x * P, T.y * P); ctx.rotate(T.a); const h = T.s / 2 * P;
    ctx.fillStyle = '#fff'; ctx.fillRect(-h, -h, 2 * h, 2 * h);
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.6, P * 0.022); ctx.beginPath();
    for (let s = -h + P * 0.28; s < h - P * 0.05; s += P * 0.28) { ctx.moveTo(-h, s); ctx.lineTo(h, s); }
    ctx.stroke();
    ctx.lineWidth = Math.max(1.5, P * 0.08); ctx.strokeRect(-h, -h, 2 * h, 2 * h);
    const p = P * 0.24; ctx.fillStyle = INK;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) ctx.fillRect(sx < 0 ? -h : h - p, sy < 0 ? -h : h - p, p, p);
    ctx.restore();
  }
  ctx.restore();
}
// Hylyn lautapirstaleet kivikasan sijaan
function drawSplinters(ctx, rb, P, on) {
  const q = makeRng(rb.seed); ctx.save(); ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.8, P * 0.03);
  for (let n = 0; n < Math.min(rb.n, 14); n++) { const a = q.f() * TAU, d = Math.sqrt(q.f()) * rb.r, u = rb.x + Math.cos(a) * d, v = rb.y + Math.sin(a) * d, t = q.f() * TAU, l = q.rf(0.25, 0.6), w = q.rf(0.07, 0.13); if (!on(u, v)) continue;
    ctx.save(); ctx.translate(u * P, v * P); ctx.rotate(t); ctx.beginPath(); ctx.moveTo(-l * P, -w * P); ctx.lineTo(l * 0.7 * P, -w * P); ctx.lineTo(l * P, 0); ctx.lineTo(l * 0.6 * P, w * P); ctx.lineTo(-l * 0.8 * P, w * P); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore(); }
  ctx.restore();
}
// Palojälkien nokipisteet ja raunion kasvit
function drawScars(ctx, m, P) {
  const ok = siegeFree(m); ctx.save(); ctx.fillStyle = INK; ctx.strokeStyle = INK; ctx.lineCap = ctx.lineJoin = 'round';
  for (const b of m.scorch ?? []) { const q = makeRng(b.s); for (let n = 0; n < b.r * b.r * 70; n++) { const a = q.f() * TAU, d = b.r * Math.pow(q.f(), 0.7), x = b.x + Math.cos(a) * d, y = b.y + Math.sin(a) * d; if (!ok(x, y)) continue; ctx.beginPath(); ctx.arc(x * P, y * P, Math.max(0.5, P * q.rf(0.015, 0.045)), 0, TAU); ctx.fill(); } }
  const thin = Math.max(0.6, P * 0.028);
  for (const f of m.growth ?? []) {
    const q = makeRng(f.s ^ 0x91), x = f.x * P, y = f.y * P;
    if (f.kind === 'ivy') { bushPath(ctx, f, P); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = Math.max(0.8, P * 0.035); ctx.stroke(); ctx.lineWidth = thin; ctx.beginPath(); for (let n = 0; n < 4; n++) { const a = q.f() * TAU, d = f.r * 0.45 * P, u = x + Math.cos(a) * d, v = y + Math.sin(a) * d, w = 0.08 * P; ctx.moveTo(u - w, v); ctx.quadraticCurveTo(u, v - w * 1.6, u + w, v); } ctx.stroke(); }
    else if (f.kind === 'tuft') { ctx.lineWidth = thin; ctx.beginPath(); for (let n = 0; n < 7; n++) { const u = x + q.rf(-1, 1) * f.r * P, v = y + q.rf(-0.5, 0.5) * f.r * P, a = q.rf(-0.5, 0.5), l = P * q.rf(0.14, 0.28); ctx.moveTo(u, v); ctx.lineTo(u + Math.sin(a) * l, v - Math.cos(a) * l); } ctx.stroke(); }
    else if (f.kind === 'mushroom') { ctx.lineWidth = thin; for (let n = 0; n < 4; n++) { const u = x + q.rf(-1, 1) * f.r * P, v = y + q.rf(-1, 1) * f.r * P, r = P * q.rf(0.06, 0.13); ctx.beginPath(); ctx.arc(u, v, r, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.arc(u, v, r * 0.35, 0, TAU); ctx.fillStyle = INK; ctx.fill(); } }
    else { ctx.fillStyle = INK; for (let n = 0; n < 9; n++) { const a = q.f() * TAU, d = f.r * q.f() * P; ctx.beginPath(); ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, Math.max(0.4, P * 0.016), 0, TAU); ctx.fill(); } }
  }
  ctx.restore();
}
function tintScars(x, m, Q) {
  const snow = snowy(m), ok = siegeFree(m), blob = (f, col) => { const g = x.createRadialGradient(f.x * Q, f.y * Q, 0, f.x * Q, f.y * Q, f.r * Q); g.addColorStop(0, `rgba(${col},0.62)`); g.addColorStop(0.55, `rgba(${col},0.4)`); g.addColorStop(1, `rgba(${col},0)`); x.fillStyle = g; x.fillRect((f.x - f.r) * Q, (f.y - f.r) * Q, 2 * f.r * Q, 2 * f.r * Q); };
  for (const b of m.scorch ?? []) blob(b, '52,44,40');
  for (const f of m.growth ?? []) {
    if (f.kind === 'ivy') { const [lt, dk] = snow ? [[236, 242, 244], [150, 172, 150]] : m.land?.terrain === 'desert' ? [[206, 200, 134], [150, 142, 84]] : treeTones({}, m.land, Math.abs(Math.sin(f.x * 57.3 + f.y * 31.1))); x.fillStyle = rgb(blend(lt, dk, 0.5)); bushPath(x, f, Q); x.fill(); }
    else blob({ ...f, r: f.r * 1.3 }, f.kind === 'mushroom' ? '190,140,110' : snow ? '225,234,242' : '138,172,92');
  }
  if (!m.encounter && m.features.some(f => f.prop)) tintProps(x, m, Q, snow);
  if (m.difficult) drawDifficult(x, m, Q, true); if (m.cover) drawCover(x, m, Q, true);
}
function drawCracks(ctx, m, P) {
  ctx.save(); ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.7, P * 0.028); ctx.lineJoin = 'miter'; ctx.beginPath();
  for (const pts of m.cracks) pts.forEach(([x, y], k) => k ? ctx.lineTo(x * P, y * P) : ctx.moveTo(x * P, y * P));
  ctx.stroke(); ctx.restore();
}
// Kaatunut, haljennut ovenlehti ja muutama sälö (koordinaatit nykyisessä muunnoksessa, pikseleinä).
function fallenLeaf(ctx, x, y, ang, len, P, seed) {
  const r = makeRng((seed >>> 0) || 1), th = P * 0.2, cut = r.rf(-0.15, 0.15) * len;
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.045);
  ctx.beginPath(); ctx.rect(-len / 2, -th / 2, len / 2 + cut, th); ctx.fill(); ctx.stroke();
  ctx.save(); ctx.translate(cut + P * 0.05, 0); ctx.rotate(r.rf(0.2, 0.45) * (r.f() < 0.5 ? -1 : 1));
  ctx.beginPath(); ctx.rect(0, -th / 2, len / 2 - cut, th); ctx.fill(); ctx.stroke(); ctx.restore();
  ctx.lineWidth = Math.max(0.7, P * 0.025); ctx.beginPath();
  for (let k = 0; k < 3; k++) { const sx = r.rf(-len / 2, len / 2), sy = r.rf(th, th * 2.2) * (r.f() < 0.5 ? -1 : 1), a = r.f() * TAU, sl = P * r.rf(0.1, 0.2); ctx.moveTo(sx, sy); ctx.lineTo(sx + Math.cos(a) * sl, sy + Math.sin(a) * sl); }
  ctx.stroke(); ctx.restore();
}
function drawBrokenDoor(ctx, d, P) {
  const ex = d.rx + 0.5 + d.dx * 0.5, ey = d.ry + 0.5 + d.dy * 0.5, s = ((d.rx * 7 + d.ry * 13) & 1) ? 1 : -1;
  const ang = (d.dx !== 0 ? Math.PI / 2 : 0) + (((d.rx * 3 + d.ry * 5) % 7) - 3) * 0.12;
  fallenLeaf(ctx, (ex + d.dx * s * 0.42) * P, (ey + d.dy * s * 0.42) * P, ang, P * 0.8, P, d.rx * 92821 + d.ry * 68917);
}
// Vallituksen hammaskivet: harjamuurin ulkoreunaan tasavälein lovet.
function drawBattlements(ctx, m, P) {
  // Soikealla tornilla ääriviiva = ympyrä siirrettynä keskijanan päihin (suorat sivut syntyvät hypyistä)
  const T = m.tower, ox = T.ox || 0, oy = T.oy || 0, U = { shape: T.shape === 'oval' ? 'round' : T.shape, cx: 0, cy: 0 }, N = 720, dirs = [];
  for (let k = 0; k <= N; k++) { const a = k / N * TAU, dx = Math.cos(a), dy = Math.sin(a), f = towerDist(U, dx, dy); dirs.push([dx / f, dy / f]); }
  const Pt = (k, lvl) => [dirs[k][0] * lvl + Math.sign(dirs[k][0]) * ox, dirs[k][1] * lvl + Math.sign(dirs[k][1]) * oy];
  const cum = [0];
  for (let k = 1; k <= N; k++) { const a = Pt(k - 1, T.R), b = Pt(k, T.R); cum.push(cum[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const total = cum[N], n = Math.max(8, 2 * Math.round(total / 1.7)), seg = total / n;
  const at = (s, lvl) => {
    let k = 1; while (k < N && cum[k] < s) k++;
    const f = (s - cum[k - 1]) / ((cum[k] - cum[k - 1]) || 1), a = Pt(k - 1, lvl), b = Pt(k, lvl);
    return [(T.cx + a[0] + (b[0] - a[0]) * f) * P, (T.cy + a[1] + (b[1] - a[1]) * f) * P];
  };
  const inner = T.ri + (T.R - T.ri) * 0.45, outer = T.R + 0.1;
  ctx.save(); ctx.fillStyle = '#fff';
  for (let q = 0; q < n; q += 2) {
    const s0 = q * seg, s1 = (q + 1) * seg; ctx.beginPath();
    for (let i = 0; i <= 6; i++) { const [x, y] = at(s0 + (s1 - s0) * i / 6, outer); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    for (let i = 6; i >= 0; i--) { const [x, y] = at(s0 + (s1 - s0) * i / 6, inner); ctx.lineTo(x, y); }
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}
// ================= Huonetyypit ja kalusteet =================
// Huoneen tyyppi päätellään kartan tyypistä, kerroksesta sekä huoneen koosta ja muodosta. Tyyppi menee journalin
// sivun nimeen ja ohjaa kalusteita. Tyypit ja kalusteet arvotaan omilla satunnaisluvuillaan, joten kalusteiden
// kytkeminen päälle tai pois ei muuta muuta karttaa.
const ctrOf = cells => { let sx = 0, sy = 0; for (const [i, j] of cells) { sx += i + 0.5; sy += j + 0.5; } return [sx / cells.length, sy / cells.length]; };
function shuffled(rng, arr) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const k = Math.floor(rng.f() * (i + 1)); [a[i], a[k]] = [a[k], a[i]]; } return a; }
// Arpapussi: jokainen vaihtoehto tulee kerran ennen kuin pussi täytetään uudelleen (vähemmän toistoa).
const bagOf = (rng, arr) => { let b = []; return () => { if (!b.length) b = shuffled(rng, arr); return b.pop(); }; };

function assignRoomKinds(m, opt) {
  const rng = makeRng((opt.seed ^ 0x6b1d5) >>> 0), C = m.cols;
  const cellsOf = new Map();
  for (let k = 0; k < m.room.length; k++) { const id = m.room[k]; if (id < 0) continue; if (!cellsOf.has(id)) cellsOf.set(id, []); cellsOf.get(id).push([k % C, (k / C) | 0]); }
  const items = [];
  for (const l of m.labels) {
    const id = l.anchor ? m.room[l.anchor[1] * C + l.anchor[0]] : -1, r = id >= 0 ? m.rooms[id] : null;
    if (!r || r.corridor || !cellsOf.has(id)) continue;
    const cells = cellsOf.get(id);
    items.push({ l, r, cells, n: cells.length, c: ctrOf(cells) });
  }
  m.roomKinds = [];
  if (!items.length) return;
  // Valtaistuinsali korkeintaan kerran kartassa
  let throne = false;
  const set = (it, k) => { if (k === 'throne') { if (throne) k = 'hall'; throne = true; } if (it.l) it.l.kind = k; it.kind = k; };
  const big = arr => arr.slice().sort((a, b) => b.n - a.n);
  const entId = m.entrance ? m.room[m.entrance[1] * C + m.entrance[0]] : -1;
  const entIt = items.find(it => it.r.id === entId);
  const t = opt.type;
  if (m.battlements) { for (const it of items) set(it, 'roof'); m.roomKinds = items.filter(it => it.kind); return; }
  if (t === 'temple' || t === 'barrow' || t === 'sewer' || t === 'mine') { for (const it of items) set(it, it.r.tkind || (t === 'barrow' ? 'crypt' : t === 'sewer' ? 'maintenance' : t === 'mine' ? 'toolroom' : 'chapel')); m.roomKinds = items.filter(it => it.kind); return; }
  if (t === 'dungeon' || t === 'mixed') {
    const mid = bagOf(rng, ['guard', 'barracks', 'store', 'armory', 'library', 'dining', 'bedroom', 'study', 'kitchen']);
    const small = bagOf(rng, ['store', 'store', 'bedroom', 'shrine', 'cellar']);
    for (const it of items) {
      const r = it.r;
      if (r.cell) set(it, 'cell');
      else if (r.hall) set(it, r.shape === 'rect' ? rng.pick(['hall', 'hall', 'throne', 'dining']) : rng.pick(['shrine', 'hall', 'throne']));
      else if (r.shape === 'round' || r.shape === 'oct') set(it, rng.pick(['shrine', 'shrine', 'library', 'guard']));
      else if (it.n <= 12) set(it, small());
      else set(it, mid());
    }
    const first = entIt || items.find(it => it.l.text === '1');
    if (first && opt.entrance && !first.r.hall && !first.r.cell) set(first, 'guard');
  } else if (t === 'tower' || t === 'fortress') {
    const F = m.fortress, out = m.outside, keep = [], towers = [], blds = [];
    for (const it of items) {
      if (!F || towerDist(F.keep, it.c[0], it.c[1]) < F.keep.ri) keep.push(it);
      else if (F.towers.some(T => towerDist(T, it.c[0], it.c[1]) < T.ri)) towers.push(it);
      else blds.push(it);
    }
    const bag = bagOf(rng, out === 'rock' ? ['store', 'cellar', 'cellar', 'cell'] : out === 'air' ? ['bedroom', 'bedroom', 'study', 'library', 'store', 'shrine', 'armory'] : ['store', 'kitchen', 'guard', 'barracks', 'armory', 'dining']);
    big(keep).forEach((it, k) => set(it, it.r.core ? (out === 'rock' ? 'cellar' : 'hall') : k === 0 && out === 'air' && it.n >= 30 ? rng.pick(['hall', 'dining', 'library']) : bag()));
    if (entIt && out === 'ground' && !entIt.r.core && keep.includes(entIt)) set(entIt, 'guard');
    for (const it of towers) set(it, rng.pick(['guard', 'guard', 'store', 'armory']));
    const bb = bagOf(rng, ['barracks', 'barracks', 'store', 'kitchen', 'smithy', 'armory', 'stable']);
    for (const it of blds) set(it, bb());
  } else if (t === 'village' || t === 'inn') {
    // Talon muut huoneet eivät saa numeroa, mutta kalusteet niihinkin
    const seen = new Set(items.map(it => it.r.id));
    for (const [id, cells] of cellsOf) if (!seen.has(id) && !m.rooms[id]?.corridor) items.push({ l: null, r: m.rooms[id], cells, n: cells.length, c: ctrOf(cells) });
    for (const it of items) if (it.r.tkind) set(it, it.r.tkind);
    for (const h of m.houses || []) {
      if (h.tavern) continue;
      const its = big(items.filter(it => it.c[0] > h.x && it.c[0] < h.x + h.w && it.c[1] > h.y && it.c[1] < h.y + h.h));
      if (h.out) { its.forEach((it, k) => set(it, h.out === 'cottage' ? (k === 0 ? 'living' : 'bedroom') : k === 0 ? h.out : 'store')); continue; }
      const smith = !h.inn && !h.mill && rng.f() < 0.12;
      its.forEach((it, k) => set(it, h.inn ? (k === 0 ? 'taproom' : k === 1 && its.length > 2 ? 'kitchen' : 'guestroom')
        : h.mill ? (k === 0 ? 'mill' : k === 1 ? 'store' : 'living')
        : k === 0 ? (smith ? 'smithy' : 'living') : rng.pick(['bedroom', 'bedroom', 'store'])));
    }
  } else if (t === 'city') {
    const seen = new Set(items.map(it => it.r.id));
    for (const [id, cells] of cellsOf) if (!seen.has(id) && !m.rooms[id]?.corridor) items.push({ l: null, r: m.rooms[id], cells, n: cells.length, c: ctrOf(cells) });
    for (const it of items) if (it.r.tkind) set(it, it.r.tkind);
    for (const h of m.houses || []) {
      if (h.tavern || h.kind === 'temple') continue;
      const its = big(items.filter(it => it.c[0] > h.x && it.c[0] < h.x + h.w && it.c[1] > h.y && it.c[1] < h.y + h.h));
      its.forEach((it, k) => set(it, h.kind === 'keep' ? ['throne', 'lord', 'kitchen'][k] ?? 'bedroom' : h.kind === 'barracks' ? (k === 0 ? 'barracks' : 'armory') : h.kind === 'merchant' ? (k === 0 ? 'hall' : k === 1 ? 'study' : 'store')
        : h.kind === 'alehouse' ? (k === 0 ? 'taproom' : k === 1 ? 'kitchen' : 'store')
        : h.kind === 'shop' ? (k === 0 ? 'shop' : rng.pick(['living', 'bedroom', 'store']))
        : h.kind === 'smithy' ? (k === 0 ? 'smithy' : 'living')
        : k === 0 ? 'living' : rng.pick(['bedroom', 'bedroom', 'store'])));
    }
  } else if (t === 'castle') {
    // Linna: suuri sali (valtaistuinsali), ruokasali, herran kamari; kappeli ja palvelusiipi; tornit vartiohuoneina; kellarissa tyrmä
    const seen = new Set(items.map(it => it.r.id));
    for (const [id, cells] of cellsOf) if (!seen.has(id) && !m.rooms[id]?.corridor) items.push({ l: null, r: m.rooms[id], cells, n: cells.length, c: ctrOf(cells) });
    if (m.tavernFloor === 'cellar') big(items).forEach((it, k) => set(it, k === 0 ? 'cellar' : k % 3 === 2 ? 'store' : 'cell'));
    else {
      const MAP = { taproom: 'throne', commons: 'dining', guestroom: 'bedroom', dormitory: 'bedroom', innkeeper: m.tavernFloor === 'attic' ? 'bedroom' : 'lord' };
      for (const it of items) if (it.r.tkind) set(it, MAP[it.r.tkind] ?? it.r.tkind);
      for (const h of m.houses || []) {
        if (h.tavern) continue;
        const its = big(items.filter(it => it.c[0] > h.x && it.c[0] < h.x + h.w && it.c[1] > h.y && it.c[1] < h.y + h.h));
        its.forEach((it, k) => set(it, h.out === 'chapel' ? (k === 0 ? 'chapel' : 'vestry') : k === 0 ? 'barracks' : rng.pick(['store', 'armory', 'kitchen'])));
      }
      const tb = bagOf(rng, ['guard', 'guard', 'armory', 'store']);
      for (const it of items) if (!it.kind && (m.castleTowers || []).some(T => towerDist(T, it.c[0], it.c[1]) < T.ri)) set(it, tb());
    }
  } else if (t === 'mansion') {
    // Kartano: kapakan pohjan tilat kartanon nimillä; ulkorakennukset talliksi, vaunuvajaksi ja palvelijoiden mökiksi
    const seen = new Set(items.map(it => it.r.id));
    for (const [id, cells] of cellsOf) if (!seen.has(id) && !m.rooms[id]?.corridor) items.push({ l: null, r: m.rooms[id], cells, n: cells.length, c: ctrOf(cells) });
    const MAP = { taproom: 'hall', commons: m.mansionCommons || 'library', guestroom: 'bedroom', dormitory: 'bedroom', innkeeper: m.tavernFloor === 'attic' ? 'bedroom' : 'lord' };
    for (const it of items) if (it.r.tkind) set(it, MAP[it.r.tkind] ?? it.r.tkind);
    for (const h of m.houses || []) {
      if (h.tavern) continue;
      const its = big(items.filter(it => it.c[0] > h.x && it.c[0] < h.x + h.w && it.c[1] > h.y && it.c[1] < h.y + h.h));
      its.forEach((it, k) => set(it, h.out === 'stable' ? (k === 0 ? 'stable' : 'store') : h.out === 'cottage' ? (k === 0 ? 'living' : 'bedroom') : 'store'));
    }
  } else if (t === 'harbor') {
    const seen = new Set(items.map(it => it.r.id));
    for (const [id, cells] of cellsOf) if (!seen.has(id) && !m.rooms[id]?.corridor && m.rooms[id]?.shape !== 'deck') items.push({ l: null, r: m.rooms[id], cells, n: cells.length, c: ctrOf(cells) });
    for (const it of items) if (it.r.shape === 'deck') set(it, 'moored'); else if (it.r.tkind) set(it, it.r.tkind);
    for (const h of m.houses || []) {
      if (h.tavern) continue;
      const its = big(items.filter(it => it.r.shape !== 'deck' && it.c[0] > h.x && it.c[0] < h.x + h.w && it.c[1] > h.y && it.c[1] < h.y + h.h));
      its.forEach((it, k) => set(it, h.inn ? (k === 0 ? 'taproom' : k === 1 && its.length > 2 ? 'kitchen' : 'guestroom')
        : h.kind === 'warehouse' ? 'warehouse' : h.kind === 'office' ? (k === 0 ? 'office' : 'store')
        : k === 0 ? rng.pick(['living', 'living', 'netshed']) : rng.pick(['bedroom', 'bedroom', 'store'])));
    }
  } else if (t === 'camp') {
    const bag = bagOf(rng, ['hut', 'hut', 'hut', 'store', 'hut', 'smithy']);
    for (const it of items) { const h = (m.huts || []).find(o => o.room === it.r.id); set(it, h?.chief ? 'chief' : bag()); }
  } else if (t === 'ship') {
    const S = m.ship;
    if (m.shipKind === 'deck') {
      const cab = items.filter(it => it.r.shape !== 'deck');
      const stern = big(cab.filter(it => shipLocal(S, ...it.c)[0] < S.sc)), fore = big(cab.filter(it => !stern.includes(it)));
      stern.forEach((it, k) => set(it, k === 0 ? 'captain' : 'cabin'));
      fore.forEach((it, k) => set(it, k === 0 ? 'crew' : 'store'));
    } else if (m.shipKind === 'below' && m.shipCabins) {
      for (const it of items) set(it, it.r.tkind || 'cabin');
    } else if (m.shipKind === 'below') {
      const bag = bagOf(rng, ['hold', 'crew', 'galley', 'store', 'cabin', 'hold', 'crew']);
      big(items).forEach((it, k) => set(it, k === 0 ? 'hold' : bag()));
    }
  }
  m.roomKinds = items.filter(it => it.kind);
}

// ================= Asukkaat =================
// Kerroksen asujat muuttavat huonetyyppejä (ja niiden kautta kalusteita ja kuvauksia), eivät seiniä, ovia tai portaita.
// l.folk = { n, leader, prisoners, state }: montako huoneessa on ja mitä he tekevät. Omat satunnaisluvut.
const INHABITANTS = ['locals', 'orcs', 'bandits', 'cult', 'soldiers', 'undead', 'beasts', 'abandoned'];
const FOLK_TYPES = ['inn', 'dungeon', 'cave', 'mixed', 'sewer', 'mine', 'tower', 'fortress', 'temple', 'camp', 'village', 'harbor', 'city', 'mansion', 'castle', 'ship', 'barrow', 'encounter'];
// Näissä rakennuksen tiloilla on oma käyttönsä (kapakka, valtaistuinsali, ruuma): asujat vaihtavat vain asuintilat
const HOMES = ['inn', 'village', 'harbor', 'city', 'mansion', 'castle', 'ship'], HOME_ROOMS = ['living', 'bedroom', 'guestroom', 'dormitory', 'commons', 'study', 'cabin'];
const inhabitantsOf = opt => { const v = opt.inhabitants ?? 'none'; if (!FOLK_TYPES.includes(opt.type)) return null;
  return v === 'random' ? makeRng((opt.seed ^ 0x7f01c) >>> 0).pick(INHABITANTS) : INHABITANTS.includes(v) ? v : null; };
// rooms = tavalliset huoneet, halls = suuret salit, camp = leirin majat, cave = luolan kammiot
// house = kylän, kaupungin, kartanon, linnan ja laivan asuintilat
const HOUSE = {
  orcs: ['den', 'loot', 'den', 'empty', 'den'], bandits: ['barracks', 'loot', 'store', 'barracks', 'empty'], cult: ['bedroom', 'shrine', 'bedroom', 'study', 'empty'],
  soldiers: ['barracks', 'store', 'barracks', 'armory', 'empty'], undead: ['ossuary', 'empty', 'empty', 'ossuary', 'empty'], beasts: ['lair', 'empty', 'empty', 'empty'],
};
// Tavallinen väki (locals) ei muuta huoneita. Ihmiset valitaan huoneen mukaan: f.roles = tokenin tyyppi jokaiselle.
const VILLAGERS = ['townsman', 'townswoman'], GUESTS = ['merchant', 'townsman', 'townswoman', 'ranger', 'townsman', 'dwarf', 'townswoman', 'halfling', 'merchant', 'elf'];
function localRoles(m, opt) {
  const kinds = new Map(m.roomKinds.filter(it => it.l).map(it => [it.l, it.kind])), noble = ['castle', 'mansion'].includes(opt.type), sea = ['harbor', 'ship'].includes(opt.type);
  // Kapakan keittiössä on kokki, kun sali on auki: yksi siirtyy salista, kokonaismäärä ei muutu
  if (timeOf(opt) !== 'night') for (const h of m.houses ?? []) {
    const here = k => m.labels.find(l => (l.kind ?? kinds.get(l)) === k && l.folk && l.x > h.x && l.x < h.x + h.w && l.y > h.y && l.y < h.y + h.h), bar = here('taproom'), kitchen = here('kitchen');
    if (bar?.folk.n >= 3 && kitchen && !kitchen.folk.n) { bar.folk.n--; kitchen.folk.n = 1; kitchen.folk.state = 'work'; }
  }
  [...m.labels, ...(m.bands ?? [])].forEach((l, i) => {
    const f = l.folk; if (!f?.n) return;
    const rng = makeRng((opt.seed ^ Math.imul(i + 1, 0x27d4eb2f) ^ Math.imul(opt.folkSeed ?? 0, 0x9e3779b1)) >>> 0), k = l.kind ?? kinds.get(l) ?? (l.band ? 'band' : opt.type === 'ship' ? 'moored' : 'cave');
    // [ensimmäinen, muut]
    const guests = sea ? ['sailor', 'sailor', ...GUESTS] : GUESTS, crowd = noble ? ['noble', 'soldier', 'noble', 'townswoman'] : VILLAGERS;
    const [first, rest] = {
      taproom: ['innkeeper', guests], kitchen: ['cook', VILLAGERS], innkeeper: ['innkeeper', VILLAGERS], commons: [null, guests], guestroom: [null, guests], dormitory: [null, guests], cabin: [null, guests],
      shop: ['merchant', VILLAGERS], office: ['merchant', ['sailor', 'merchant']], warehouse: ['merchant', VILLAGERS], loot: ['merchant', VILLAGERS],
      ...Object.fromEntries(['stope', 'face', 'pillarhall', 'hoisthall', 'toolroom'].map(q => [q, [null, ['dwarf', 'townsman', 'dwarf']]])),
      netshed: [null, ['sailor']], moored: [null, ['sailor']], crew: [null, ['sailor']], captain: ['sailor', ['sailor']], hold: [null, ['sailor']], galley: ['cook', ['sailor']], seacave: [null, ['sailor']],
      throne: ['noble', crowd], lord: ['noble', ['noble', 'townswoman']], hall: [noble ? 'noble' : null, crowd], dining: [noble ? 'noble' : null, crowd], bedroom: [null, noble ? ['noble', 'townswoman', 'townsman'] : VILLAGERS], study: [noble ? 'noble' : 'merchant', VILLAGERS],
      library: ['priest', VILLAGERS], chapel: ['priest', VILLAGERS], nave: ['priest', VILLAGERS], sanctum: ['priest', ['priest']], shrine: ['priest', VILLAGERS], vestry: ['priest', ['priest']], narthex: [null, ['priest', ...VILLAGERS]],
      guard: [null, ['soldier']], barracks: [null, ['soldier']], armory: [null, ['soldier']], roof: [null, ['soldier']], entry: [null, noble ? ['soldier'] : VILLAGERS], chief: ['noble', ['soldier', ...VILLAGERS]],
      band: [l.band === 'ruin' ? 'ranger' : 'merchant', ['ranger', 'soldier', ...VILLAGERS]],
    }[k] ?? [null, VILLAGERS];
    if (l.out) { const calm = VILLAGERS, [a, b] = f.state === 'watch' ? ['soldier', ['soldier']] : { market: ['merchant', ['merchant', ...calm, ...calm]], pier: ['sailor', ['sailor', 'sailor', 'townsman']], yard: [null, noble ? ['soldier', 'noble', ...calm] : calm], outside: [null, opt.type === 'temple' ? ['priest', ...calm] : calm], road: [null, [...calm, ...calm, 'merchant', 'ranger']], street: [null, [...calm, ...calm, ...calm, 'merchant', 'soldier', 'dwarf', 'halfling']] }[l.band] ?? [null, calm];
      f.roles = Array.from({ length: f.n }, (_, q) => q === 0 && a ? a : rng.pick(b)); return; }
    f.roles = Array.from({ length: f.n }, (_, q) => q === 0 && first ? first : rng.pick(rest));
    if (k === 'taproom') for (let q = 1; q < f.n && q <= (f.n >= 12 ? 2 : 1) && f.n >= 4; q++) f.roles[q] = 'server';
  });
}
const FOLK = {
  orcs: { rooms: ['den', 'den', 'armory', 'cell', 'loot', 'den', 'kitchen', 'store'], halls: ['den', 'dining'], camp: ['hut', 'hut', 'loot', 'hut', 'armory', 'cell'], cave: ['den', 'den', 'loot', 'empty', 'cell', 'den'], guards: 2 },
  bandits: { rooms: ['barracks', 'loot', 'store', 'barracks', 'dining', 'armory', 'kitchen', 'cell'], halls: ['dining', 'hall'], camp: ['hut', 'hut', 'loot', 'hut', 'store', 'armory'], cave: ['den', 'loot', 'store', 'den', 'empty'], guards: 2 },
  cult: { rooms: ['shrine', 'bedroom', 'library', 'cell', 'bedroom', 'store', 'study', 'dining'], halls: ['shrine'], camp: ['hut', 'shrine', 'hut', 'store', 'cell'], cave: ['shrine', 'den', 'cell', 'empty', 'store'], guards: 1 },
  soldiers: { rooms: ['barracks', 'armory', 'barracks', 'store', 'kitchen', 'dining', 'study', 'barracks'], halls: ['dining', 'barracks'], camp: ['barracks', 'barracks', 'armory', 'store', 'kitchen'], cave: ['den', 'store', 'den', 'empty'], guards: 2 },
  undead: { rooms: ['crypt', 'empty', 'crypt', 'ossuary', 'empty', 'shrine', 'crypt'], halls: ['crypt'], camp: ['empty', 'ossuary', 'hut', 'empty'], cave: ['ossuary', 'empty', 'crypt', 'empty'], guards: 0, leader: 'crypt' },
  beasts: { rooms: ['lair', 'empty', 'lair', 'empty', 'empty'], halls: ['lair'], camp: ['lair', 'empty', 'empty'], cave: ['lair', 'empty', 'lair', 'empty'], guards: 0, leader: 'lair' },
};
// Tilat, joiden käyttö ei vaihdu asujien mukana (temppelin sali, vallitus…)
const FOLK_KEEP = ['nave', 'sanctum', 'narthex', 'roof', 'chief', 'stable', 'smithy', 'kingtomb', 'basin', 'cistern', 'collapse'];
function settle(m, opt) {
  const who = m.inhabitants = inhabitantsOf(opt); if (!who) return;
  if (['abandoned', 'undead', 'beasts'].includes(who)) m.lights = [];   // kukaan ei pidä tulia yllä
  if (who === 'abandoned') return;
  const locals = who === 'locals', rng = makeRng((opt.seed ^ 0x3a9d7) >>> 0), G = FOLK[who] ?? {}, C = m.cols, living = !['undead', 'beasts'].includes(who);
  const access = m.stairs.map(s => [s.x + s.w / 2, s.y + s.h / 2]); if (m.entrance) access.push([m.entrance[0] + 0.5, m.entrance[1] + 0.5]);
  const far = c => access.length ? Math.min(...access.map(([x, y]) => Math.hypot(x - c[0], y - c[1]))) : 0;
  const home = HOMES.includes(opt.type), camp = opt.type === 'camp', of = new Map(m.roomKinds.filter(it => it.l).map(it => [it.l, it])), spots = [];
  for (const l of m.labels) {
    const it = of.get(l);
    if (it) spots.push({ l, it, n: it.n, c: it.c, keep: locals || home ? locals || !HOME_ROOMS.includes(it.kind) : FOLK_KEEP.includes(it.kind) || (it.r.cell && living) });
    else if (home && l.anchor && !l.kind) spots.push({ l, deck: true, keep: true, n: 40, c: [l.anchor[0] + 0.5, l.anchor[1] + 0.5] });   // laivan kansi
    else if (l.anchor && m.grid[l.anchor[1] * C + l.anchor[0]] === CAVE) { const c = [l.anchor[0] + 0.5, l.anchor[1] + 0.5], ch = (m.chambers || []).find(q => Math.hypot(q.x - c[0], q.y - c[1]) < q.r + 1.5); spots.push({ l, cave: true, keep: locals, n: ch ? Math.round(Math.PI * ch.r * ch.r) : 12, c }); }
  }
  // Kohtaamisessa ei ole huoneita: väki nuotiolla tai aukiolla, tiellä ja rauniolla
  if (m.encounter) {
    const fire = m.features.find(f => f.kind === 'campfire'), R = m.rows, add = (band, x, y) => m.bands.push({ band, text: '', x, y, anchor: [clamp(Math.floor(x), 1, C - 2), clamp(Math.floor(y), 1, R - 2)] });
    m.bands = []; if (m.encCave && who !== 'locals') add('cave', m.encCave.chambers[1].x, m.encCave.chambers[1].y); if (fire) add('camp', fire.x, fire.y); else if (m.encCave) add('clearing', m.encCave.cx, m.encCave.cy); else add('clearing', C / 2, R / 2);
    const road = m.roads?.[0]?.pts; if (road) { const p = road[Math.floor(road.length * (rng.f() < 0.5 ? 0.25 : 0.75))]; add('road', p[0], p[1]); }
    if (m.encRuin) add('ruin', m.encRuin.x, m.encRuin.y);
    for (const l of m.bands) spots.push({ l, band: l.band, keep: true, n: 40, c: [l.x, l.y] });
  }
  const put = (s, k) => { s.kind = s.l.kind = k; if (s.it) s.it.kind = k; };
  const open = spots.filter(s => !s.keep).sort((a, b) => b.n - a.n);
  // Johtaja: suurimmista huoneista se, joka on kauimpana sisäänkäynnistä. Vartijat lähinnä sisäänkäyntiä.
  let boss = locals ? null : spots.find(s => s.it?.kind === 'chief' || (s.it?.kind === 'kingtomb' && who === 'undead') || (s.band && s === spots[0])) ?? null;
  if (home && !locals) for (const k of ['throne', 'lord', 'captain', 'innkeeper', 'hall', 'taproom']) boss ??= spots.find(s => s.it?.kind === k) ?? null;
  if (!boss && open.length > 2) { boss = open.slice(0, Math.min(4, open.length - 1)).reduce((a, b) => far(b.c) > far(a.c) ? b : a); put(boss, home && who === 'undead' ? 'ossuary' : G.leader ?? 'leader'); }
  const guards = open.filter(s => s !== boss).sort((a, b) => far(a.c) - far(b.c)).slice(0, open.length > 3 && !home ? G.guards : 0);
  for (const s of guards) put(s, 'guard');
  const bags = { rooms: bagOf(rng, G.rooms), halls: bagOf(rng, G.halls), camp: bagOf(rng, G.camp), cave: bagOf(rng, G.cave), house: bagOf(rng, HOUSE[who]) };
  for (const s of open) if (s !== boss && !guards.includes(s)) put(s, bags[home ? 'house' : camp ? 'camp' : s.cave ? 'cave' : s.it.r.hall || s.it.r.core ? 'halls' : 'rooms']());
  const people = (s, rng) => {
    const k0 = s.deck ? 'moored' : s.l.kind ?? s.it?.kind, some = (a, b, div = 7) => clamp(Math.round(s.n / div) + rng.ri(-1, 1), a, b), roll = rng.f();
    const f = { n: 0, state: 'idle' };
    // Rakennusten omat tilat rinnastetaan tavallisiin
    const k = !home ? k0 : { crew: 'den', cabin: 'bedroom', galley: 'kitchen', taproom: 'dining', throne: 'dining', entry: G.guards ? 'guard' : 'empty', moored: G.guards ? 'guard' : 'empty', cellar: 'store', hold: 'store', warehouse: 'store', captain: 'bedroom', lord: 'bedroom', innkeeper: 'bedroom' }[k0] ?? k0;
    if (locals) {
      const has = (p, n, ...st) => { if (roll < p) Object.assign(f, { n, state: rng.pick(st) }); };
      if (s.band) has(s.band === 'ruin' ? 0.4 : 1, s.band === 'camp' || s.band === 'clearing' ? rng.ri(2, 5) : rng.ri(1, 3), ...(s.band === 'camp' ? ['eat', 'sleep', 'idle'] : ['idle']));
      else if (k0 === 'cell') { if (roll < 0.4) f.prisoners = 1; }
      else if (k0 === 'taproom') has(1, some(3, 8, 9), 'eat', 'gamble');
      else if (['guard', 'roof'].includes(k0) || (k0 === 'entry' && ['castle', 'mansion'].includes(opt.type))) has(0.85, rng.ri(1, 2), 'watch');
      else if (['smithy', 'kitchen', 'galley', 'shop', 'office', 'warehouse', 'mill', 'netshed', 'stable', 'brewhouse', 'moored', 'library', 'study'].includes(k0)) has(0.75, rng.ri(1, 2), 'work');
      else if (['throne', 'hall', 'dining', 'commons'].includes(k0)) has(0.75, some(2, 6, 10), 'eat', 'idle');
      else if (['chapel', 'nave', 'sanctum', 'shrine', 'vestry'].includes(k0)) has(0.7, some(1, 5, 14), 'pray');
      else if (k0 === 'living') has(0.7, rng.ri(1, 3), 'idle', 'eat', 'work', 'sleep');
      else if (['barracks', 'crew', 'hut', 'chief', 'dormitory'].includes(k0)) has(0.8, some(1, 4, 8), 'sleep', 'gamble', 'idle');
      else if (['bedroom', 'guestroom', 'cabin', 'captain', 'lord', 'innkeeper'].includes(k0)) has(0.5, rng.ri(1, 2), 'sleep', 'idle');
      else if (m.mine && ['stope', 'face', 'pillarhall', 'hoisthall', 'toolroom'].includes(k0)) has(0.85, k0 === 'pillarhall' ? rng.ri(4, 7) : rng.ri(1, 4), 'work');
      else has(s.cave ? 0.35 : 0.12, 1, 'idle');
    } else if (s.band) {
      const den = ['camp', 'clearing', 'cave'].includes(s.band);
      if (who === 'undead') Object.assign(f, s.band === 'ruin' ? { n: rng.ri(2, 4), state: 'still' } : { n: rng.ri(1, 3), state: 'wander' });
      else if (who === 'beasts') Object.assign(f, { n: den ? rng.ri(2, 4) : roll < 0.6 ? rng.ri(1, 2) : 0, state: den ? rng.pick(['eat', 'alert']) : 'alert' });
      else Object.assign(f, den ? { n: rng.ri(3, 6), state: rng.pick(['sleep', 'eat', 'gamble', { orcs: 'quarrel', cult: 'pray', soldiers: 'gear', bandits: 'gamble' }[who]]) } : { n: rng.ri(1, 2), state: 'watch' });
      if (den && living && rng.f() < 0.35) f.prisoners = 1;
    } else if (who === 'beasts') { if (k === 'lair') Object.assign(f, { n: some(1, 4, 16), state: rng.pick(['sleep', 'eat', 'alert']) }); }
    else if (who === 'undead') { if (['crypt', 'ossuary'].includes(k)) Object.assign(f, { n: some(1, 5, 9), state: rng.pick(['still', 'still', 'wander']) }); else if (roll < 0.25) Object.assign(f, { n: 1, state: 'wander' }); }
    else if (['den', 'barracks', 'hut', 'bedroom'].includes(k)) { if (roll < 0.8) Object.assign(f, { n: some(1, k === 'bedroom' ? 2 : 7), state: rng.pick(['sleep', 'sleep', ...{ orcs: ['gamble', 'quarrel'], bandits: ['gamble', 'gamble'], cult: ['whisper', 'pray'], soldiers: ['gear', 'gamble'] }[who]]) }); }
    else if (k === 'guard' || k === 'roof') Object.assign(f, { n: rng.ri(1, 3), state: 'watch' });
    else if (k === 'dining' || k === 'hall') { if (roll < 0.7) Object.assign(f, { n: some(2, 6, 10), state: 'eat' }); }
    else if (k === 'kitchen' || k === 'smithy' || k === 'stable') { if (roll < 0.7) Object.assign(f, { n: rng.ri(1, 2), state: 'work' }); }
    else if (['shrine', 'chapel', 'nave', 'sanctum'].includes(k)) { if (roll < (who === 'cult' ? 0.85 : 0.2)) Object.assign(f, { n: who === 'cult' ? some(1, 6, 12) : 1, state: who === 'cult' ? 'pray' : 'idle' }); }
    else if (k === 'cell') { if (roll < 0.6) f.prisoners = rng.ri(1, 2); }
    else if (k !== 'empty' && s !== boss && roll < 0.2) f.n = 1;
    if (s === boss) { f.leader = true; if (s.band) f.n = Math.max(1, f.n - 1); else if (living) Object.assign(f, { n: rng.ri(0, 2), state: 'counsel' }); else f.n = Math.max(0, f.n - 1); }
    return f;
  };
  for (const s of spots) s.l.folk = people(s, rng);
  // Pienessäkin kerroksessa on aina joku kotona
  if (spots.length && !spots.some(s => s.l.folk.n || s.l.folk.leader)) {
    const s = open[0] ?? spots[0]; if (open[0]) put(s, G[camp ? 'camp' : s.cave ? 'cave' : 'rooms'][0]);
    s.l.folk = { n: rng.ri(1, 3), state: { undead: 'still', beasts: 'alert', locals: 'idle' }[who] ?? 'watch' };
  }
  // Asukkaiden noppa (folkSeed) ja määrä (folkAmount): väki uusiin huoneisiin tai väkeä lisää tai vähemmän. Kutsutaan vasta, kun kalusteet,
  // lukot, ansat ja aarteet on sijoitettu, joten mikään muu ei muutu. Johtaja pysyy omassa huoneessaan ja on pienimmällä määrällä ainoa asukas.
  const regroup = () => {
    const mixSeed = opt.folkSeed ? Math.imul(opt.folkSeed, 0x9e3779b1) : 0, r2 = makeRng((opt.seed ^ mixSeed ^ 0x41c6d) >>> 0), r3 = makeRng((opt.seed ^ mixSeed ^ 0x2b7f1) >>> 0);
    const old = spots.map(s => s.l.folk), sum = (fs, k) => fs.reduce((a, f) => a + (f[k] ?? 0), 0), kind = s => s.l.kind ?? s.it?.kind;
    const now = opt.folkSeed ? spots.map(s => people(s, r2)) : old.map(f => ({ ...f })), spare = { undead: 'wander', beasts: 'alert' }[who] ?? 'idle';
    const amount = folkAmountOf(opt), lead = old.some(f => f.leader) ? 1 : 0, all = sum(old, 'n') + lead;
    const want = amount < 5 ? Math.round(1 + (all - 1) * amount / 5) : Math.round(all * (1 + (amount - 5) * 0.6));
    const level = (k, goal, homes, max) => {
      if (!homes.length) return;
      for (let d = goal - sum(now, k), guard = 0; d && guard < 9000; guard++) {
        const i = r3.pick(homes), f = now[i], roomy = (f[k] ?? 0) < max(spots[i]) || (guard > 4500 && goal - d < sum(old, k)); if (d > 0 ? !roomy : !f[k]) continue;
        if (d > 0 && k === 'n' && !f.n && !f.leader) f.state = kind(spots[i]) === 'guard' ? 'watch' : spare;
        f[k] = (f[k] ?? 0) + Math.sign(d); d -= Math.sign(d);
        if (k === 'n' && !f.n && !f.leader) f.state = 'idle';
      }
    };
    const idx = now.map((_, i) => i), lived = idx.filter(i => now[i].n), homes = idx.filter(i => kind(spots[i]) !== 'cell');
    level('n', want - lead, amount > 5 || !lived.length ? (homes.length ? homes : idx) : lived, s => clamp(Math.floor(s.n / 3), 1, s.n < 18 ? 3 : 30));
    level('prisoners', Math.round(sum(old, 'prisoners') * amount / 5), idx.filter(i => kind(spots[i]) === 'cell' || (living && !locals && ['camp', 'clearing'].includes(spots[i].band))), () => 4);
    spots.forEach((s, i) => { s.l.folk = now[i]; });
  };
  return () => { if (opt.folkSeed || folkAmountOf(opt) !== 5) regroup(); dayRhythm(m, opt, spots, who); };
}

// Vuorokauden rytmi: sama väki, mutta osa siirtyy ulos, kapakkaan tai nukkumaan. Kutsutaan viimeisenä, joten kartta ei muutu.
const OUT_SHARE = {   // ulkona olevien osuus
  locals: { day: 0.5, evening: 0.15, night: 0.06 }, soldiers: { day: 0.4, evening: 0.2, night: 0.15 }, orcs: { day: 0.1, evening: 0.3, night: 0.6 },
  bandits: { day: 0, evening: 0.3, night: 0.35 }, cult: { day: 0, evening: 0.25, night: 0.3 }, undead: { day: 0, evening: 0.25, night: 0.6 }, beasts: { day: 0.4, evening: 0.6, night: 0.7 },
};
const BED_ROOMS = ['living', 'bedroom', 'guestroom', 'dormitory', 'commons', 'cabin', 'captain', 'lord', 'innkeeper', 'crew', 'barracks', 'den', 'hut', 'chief', 'leader', 'cave'];
const WATCH_ROOMS = ['guard', 'roof', 'entry', 'moored'];
// Ulkona seisottava ruutu: maata tai laituria, ei rakennuksessa, muurissa eikä vedessä
const outdoorCell = (m, k) => {
  const x = k % m.cols, y = (k / m.cols) | 0; if (x < 1 || y < 1 || x >= m.cols - 1 || y >= m.rows - 1 || ![OUT, BUILT].includes(m.grid[k]) || m.room[k] >= 0 || m.wet?.[k]) return false;
  const c = m.classify ? m.classify(x + 0.5, y + 0.5) : M_GROUND; return !(c === M_MASONRY || c === 0 || c === M_AIR);
};
function outdoorBands(m, opt, rng, day) {
  if (m.encounter || opt.type === 'ship' || opt.outside !== 'ground' || (opt.floorLevel ?? 0) !== 0) return [];
  const C = m.cols, R = m.rows, ok = []; for (let k = 0; k < m.grid.length; k++) if (outdoorCell(m, k)) ok.push(k);
  const out = [], add = (band, x, y, reach = 3, gap = 5) => {
    let best = -1, bd = reach; for (const k of ok) { const d = Math.hypot(k % C + 0.5 - x, ((k / C) | 0) + 0.5 - y); if (d < bd) { bd = d; best = k; } }
    if (best < 0) return; const ax = best % C, ay = (best / C) | 0; if (out.some(b => Math.hypot(b.x - ax - 0.5, b.y - ay - 0.5) < gap)) return;
    const room = ok.filter(k => Math.hypot(k % C - ax, ((k / C) | 0) - ay) < 4).length;
    out.push({ band, out: true, text: '', x: ax + 0.5, y: ay + 0.5, anchor: [ax, ay], cap: clamp(Math.floor(room / 4), 1, 9), big: ['market', 'pier', 'yard', 'camp'].includes(band) });
  };
  const of = kind => m.features.filter(f => f.kind === kind), stalls = of('stall');
  if (stalls.length) add('market', stalls.reduce((a, f) => a + f.x, 0) / stalls.length, stalls.reduce((a, f) => a + f.y, 0) / stalls.length, 6);
  for (const f of of('campfire')) add('camp', f.x, f.y);
  if (m.cityCastle) add('yard', m.cityCastle.x + m.cityCastle.w / 2, m.cityCastle.y + m.cityCastle.h / 2, 5);
  for (const p of m.harbor?.piers ?? m.jetties ?? []) add('pier', p.x + p.w / 2, p.y + p.h / 2);
  for (const f of of('well')) add('well', f.x, f.y);
  if (['camp', 'castle', 'fortress', 'mansion', 'inn', 'tower', 'temple', 'barrow'].includes(opt.type)) add(['tower', 'temple', 'barrow'].includes(opt.type) ? 'outside' : 'yard', C / 2, R / 2, Infinity);
  if (day) for (const f of (m.fields ?? []).slice(0, 3)) add('field', f.x + f.w / 2, f.y + f.h / 2);
  const pts = shuffled(rng, (m.roads ?? []).flatMap(r => r.pts ?? []));
  const most = opt.type === 'city' ? 12 : 5; let n = 0;
  for (const p of pts) { if (n >= most) break; const had = out.length; add(opt.type === 'city' ? 'street' : 'road', p[0], p[1], 2, 7); if (out.length > had) n++; }
  return out;
}
function dayRhythm(m, opt, spots, who) {
  const time = opt.time ?? 'day', rng = makeRng((opt.seed ^ Math.imul(opt.folkSeed ?? 0, 0x9e3779b1) ^ 0x7d3a5) >>> 0), locals = who === 'locals', living = !['undead', 'beasts'].includes(who);
  const kind = s => s.deck ? 'moored' : s.band ? s.band : s.l.kind ?? s.it?.kind ?? 'cave', F = s => s.l.folk, cap = s => clamp(Math.floor(s.n / 3), 1, s.n < 18 ? 3 : 30);
  const inside = spots.filter(s => !s.band && kind(s) !== 'cell'), watch = s => WATCH_ROOMS.includes(kind(s)) || (F(s).state === 'watch' && !s.band);
  // Ulos
  const total = spots.reduce((a, s) => a + F(s).n, 0), bands = outdoorBands(m, opt, rng, time === 'day' && locals), share = OUT_SHARE[who]?.[time] ?? 0;
  const pickOne = (list, stay = () => 0) => { const from = list.filter(s => F(s).n > stay(s)); if (!from.length) return false; let r = rng.f() * from.reduce((a, s) => a + F(s).n, 0); const s = from.find(q => (r -= F(q).n) < 0) ?? from[0]; F(s).n--; return true; };
  const leavers = inside.filter(s => !watch(s)), stay = s => kind(s) === 'taproom' ? (locals ? 2 : 1) : 0;
  for (const b of bands) b.folk = { n: 0, state: 'idle' };
  let left = Math.round(total * share); if (share && !left && total >= 6) left = 1;
  for (let guard = 0; left > 0 && guard < 500; guard++) {
    const open = bands.filter(b => b.folk.n < b.cap); if (!open.length) break;
    const big = open.filter(b => b.big), b = rng.pick(big.length && rng.f() < 0.45 ? big : open);
    for (let g = b.big ? rng.ri(2, 4) : rng.ri(1, 3); g > 0 && left > 0 && b.folk.n < b.cap; g--) { if (!pickOne(leavers, stay)) { left = 0; break; } b.folk.n++; left--; }
  }
  const guarded = ['city', 'castle', 'fortress', 'harbor', 'mansion'].includes(opt.type);
  for (const b of bands) if (b.folk.n) b.folk.state = locals ? (time === 'night' ? (guarded ? 'watch' : 'stroll') : time === 'evening' ? rng.pick(['stroll', 'idle']) : b.band === 'market' ? 'trade' : ['field', 'pier'].includes(b.band) ? 'work' : rng.pick(['stroll', 'stroll', 'idle']))
    : who === 'soldiers' ? (time === 'day' && b.big ? 'drill' : 'watch') : who === 'orcs' ? (time === 'day' ? 'watch' : rng.pick(['stroll', 'quarrel', 'stroll']))
    : who === 'bandits' ? 'lurk' : who === 'cult' ? rng.pick(['pray', 'stroll']) : who === 'undead' ? 'wander' : time === 'day' ? 'alert' : 'hunt';
  if (bands.some(b => b.folk.n)) m.bands = bands.filter(b => b.folk.n);
  // Sisällä
  const move = (from, to, n) => { for (; n > 0; n--) { const free = to.filter(s => F(s).n < cap(s)); if (!free.length || !pickOne(from)) return; F(rng.pick(free)).n++; } };
  const asleep = living && (who === 'orcs' ? time === 'day' : time === 'night');
  if (asleep) {
    const beds = inside.filter(s => BED_ROOMS.includes(kind(s)) && !watch(s)), up = inside.filter(s => !watch(s) && !beds.includes(s));
    // Lähes kaikki vuoteisiin; laivan kannelle ja eteiseen jää yksi vartioon
    move(up, beds, Math.round(up.reduce((a, s) => a + F(s).n, 0) * 0.9));
    for (const s of inside) if (watch(s) && F(s).n > 1 && ['moored', 'entry'].includes(kind(s))) { const n = F(s).n - 1, rest = { l: { folk: { n } } }; F(s).n = 1; move([rest], beds, n); F(s).n += rest.l.folk.n; }
    for (const s of spots) { const f = F(s), k = kind(s); if (!f.n) continue; if (watch(s)) f.state = 'watch'; else if (beds.includes(s) || ['camp', 'clearing'].includes(k)) f.state = 'sleep'; else if (!s.band) f.state = ['shrine', 'chapel', 'nave', 'sanctum'].includes(k) ? 'pray' : rng.f() < 0.75 ? 'sleep' : 'idle'; }
  } else {
    if (locals && time === 'evening') { const taps = inside.filter(s => kind(s) === 'taproom'), rest = inside.filter(s => !taps.includes(s) && !watch(s)); if (taps.length) move(rest, taps, Math.round(rest.reduce((a, s) => a + F(s).n, 0) * 0.45)); }
    const awake = { locals: time === 'day' ? ['work', 'idle'] : ['eat', 'idle'], soldiers: time === 'day' ? ['gear', 'idle'] : ['eat', 'gamble'], orcs: ['eat', 'quarrel', 'gamble'], bandits: ['gamble', 'idle'], cult: ['whisper', 'pray'] }[who];
    for (const s of spots) { const f = F(s), k = kind(s); if (!f.n) continue;
      if (awake && f.state === 'sleep') f.state = rng.pick(awake);
      if (locals && time === 'evening' && f.state === 'work' && !['kitchen', 'galley', 'stable', 'moored'].includes(k)) f.state = 'idle';
      if (k === 'taproom' && locals) f.state = rng.pick(['eat', 'eat', 'gamble']);
      if (who === 'undead') f.state = time === 'day' ? 'still' : time === 'night' ? 'wander' : f.state;
      if (who === 'beasts' && time !== 'day' && f.state === 'sleep') f.state = 'alert'; }
  }
  for (const s of spots) if (!F(s).n && !F(s).leader) F(s).state = 'idle';
}
const folkAmountOf = opt => { const v = Number(opt.folkAmount ?? 5); return Number.isFinite(v) ? clamp(v, 0, 10) : 5; };   // 0 = yksi asukas, 5 = tavallinen määrä, 10 = nelinkertainen, jos tilaa on

// ================= Ansat, lukot ja aarteet =================
// m.hidden = { traps, treasure, keys }: vain pelinjohtajalle (esikatselu, karttamerkit, journal); ei koskaan kartan kuvaan.
// Lukittu ovi saa merkinnän locked, joka viedään Foundryn oveen.
const LOCK_ODDS = { loot: 0.8, armory: 0.7, leader: 0.5, cell: 0.4, crypt: 0.2, library: 0.2, study: 0.2, corridor: 0 };
function conceal(m, opt) {
  const level = opt.traps ?? 'none', nTraps = { few: 8, many: 4 }[level] ?? 0;
  if (!FOLK_TYPES.includes(opt.type) || !(nTraps || opt.locks || opt.treasure)) return;
  const rng = makeRng((opt.seed ^ 0x6e2b1) >>> 0), C = m.cols, who = m.inhabitants, H = m.hidden = { traps: [], treasure: [], keys: -1 };
  const idAt = (x, y) => m.room[Math.floor(y) * C + Math.floor(x)];
  const labelId = m.labels.map(l => l.anchor ? m.room[l.anchor[1] * C + l.anchor[0]] : -1);
  // Kohdan numero: saman huoneen numero tai luolassa lähin; near = lähin numero, vaikka kohta olisi käytävällä
  const nearest = (x, y, max) => m.labels.reduce((a, l, k) => { const [i, j] = l.anchor ?? [l.x, l.y], d = Math.hypot(i + 0.5 - x, j + 0.5 - y); return d < a.d ? { d, k } : a; }, { d: max, k: -1 }).k;
  const spot = (x, y) => { const id = idAt(x, y), k = id >= 0 ? labelId.indexOf(id) : m.grid[Math.floor(y) * C + Math.floor(x)] === CAVE ? nearest(x, y, 9) : -1; return { x, y, label: k, near: k >= 0 ? k : nearest(x, y, Infinity) }; };
  const kindOf = new Map(m.roomKinds.map(it => [it.r.id, it.kind])), stairIds = new Set(m.stairs.flatMap(s => [idAt(s.x, s.y), idAt(s.x + s.w - 1, s.y + s.h - 1)]));
  if (m.entrance) stairIds.add(idAt(m.entrance[0], m.entrance[1]));
  if (opt.locks) {
    const shut = new Set();
    for (const d of m.doors) {
      if (d.type !== 'door' || d.gate) continue;
      const ids = [m.room[d.ry * C + d.rx], m.room[(d.ry + d.dy) * C + d.rx + d.dx]].filter(id => id >= 0 && !m.rooms[id]?.corridor && !stairIds.has(id));
      const odds = Math.max(0, ...ids.map(id => LOCK_ODDS[kindOf.get(id)] ?? 0.05)), roll = rng.f();
      if (roll < odds) { d.locked = true; for (const id of ids) shut.add(id); }
    }
    // Avaimet: johtajalla, vartijoilla tai muussa huoneessa, joka ei itse ole lukossa
    if (shut.size) {
      // Mihin pääsee sisäänkäynniltä ja portailta avaamatta lukkoja tai löytämättä salaovia
      const seen = new Set(stairIds); for (const o of m.openings) if (o.kind === 'door') for (const s of [-1, 1]) { const id = idAt(o.x + o.nx * s * (o.hd + 0.55), o.y + o.ny * s * (o.hd + 0.55)); if (id >= 0) seen.add(id); }
      for (let grew = true; grew;) { grew = false; for (const d of m.doors) { if (d.locked || d.type === 'secret') continue; const a = m.room[d.ry * C + d.rx], b = m.room[(d.ry + d.dy) * C + d.rx + d.dx]; if (seen.has(a) !== seen.has(b)) { seen.add(a); seen.add(b); grew = true; } } }
      const all = m.labels.map((l, k) => k).filter(k => m.labels[k].text && !shut.has(labelId[k])), near = all.filter(k => seen.has(labelId[k])), free = near.length ? near : all;
      H.keys = free.find(k => m.labels[k].folk?.leader) ?? free.find(k => m.labels[k].kind === 'guard') ?? (free.length ? rng.pick(free) : -1);
    }
  }
  const busy = new Set(), block = (x, y, w = 1, h = 1) => { for (let j = Math.floor(y); j < y + h; j++) for (let i = Math.floor(x); i < x + w; i++) busy.add(j * C + i); };
  for (const f of m.furniture ?? []) if (f.t !== 'rug') block(f.x, f.y, f.w, f.h);
  for (const [x, y] of m.pillars || []) block(x, y);
  // Lattiaruutu, joka on kokonaan vapaa eikä portaiden, sisäänkäynnin, numeron tai asukkaiden vieressä
  const folkIds = new Set(m.labels.flatMap((l, k) => l.folk?.n && labelId[k] >= 0 ? [labelId[k]] : []));
  const wild = !!m.encounter;   // kohtaamisessa ansat ovat maastossa
  const okAt = (k, loose = false) => {
    const gap = loose ? 1 : 2;
    const i = k % C, j = (k / C) | 0, x = i + 0.5, y = j + 0.5, id = m.room[k];
    if (busy.has(k) || m.wet?.[k] || (wild ? ![BUILT, OUT].includes(m.grid[k]) || Math.hypot((x - C / 2) / C, (y - m.rows / 2) / m.rows) > 0.36 || m.trees?.some(t => Math.hypot(t.x - x, t.y - y) < 0.9) : !(m.grid[k] === BUILT ? id >= 0 : m.grid[k] === CAVE)) || (!loose && folkIds.has(id))) return false;
    if (m.classify) for (const a of [0.1, 0.5, 0.9]) for (const b of [0.1, 0.5, 0.9]) { const c = m.classify(i + a, j + b); if (c === M_MASONRY || c === 0 || c === M_AIR || (c === M_GROUND && !wild)) return false; }
    if (m.stairs.some(s => x > s.x - gap && x < s.x + s.w + gap && y > s.y - gap && y < s.y + s.h + gap)) return false;
    if (m.entrance && Math.hypot(m.entrance[0] + 0.5 - x, m.entrance[1] + 0.5 - y) < gap * 2) return false;
    if (m.features.some(f => Math.hypot(f.x - x, f.y - y) < Math.max((f.r ?? 0) + 0.5, loose ? 1 : 1.5)) || m.rubble.some(b => Math.hypot(b.x - x, b.y - y) < b.r + 0.6)) return false;
    return m.labels.every(l => Math.hypot(l.x - x, l.y - y) > (loose ? 0.9 : 1.3) && !(!loose && l.folk?.n && m.grid[k] === CAVE && l.anchor && Math.hypot(l.anchor[0] + 0.5 - x, l.anchor[1] + 0.5 - y) < 4));
  };
  // Ahtaassa kerroksessa tingitään väljyydestä
  let cells = []; for (let k = 0; k < m.grid.length; k++) if (okAt(k)) cells.push(k);
  if (cells.length < 6) { cells = []; for (let k = 0; k < m.grid.length; k++) if (okAt(k, true)) cells.push(k); }
  if (nTraps && cells.length) {
    const want = clamp(Math.round((wild ? 16 : m.labels.length) / nTraps), level === 'few' ? 1 : 2, level === 'few' ? 5 : 12), made = !['beasts', 'undead', 'abandoned'].includes(who);
    const halls = cells.filter(k => m.room[k] >= 0 && m.rooms[m.room[k]]?.corridor);
    const KINDS = { cave: ['rockfall', 'pit', ...(made ? ['snare', 'alarm', 'net'] : [])], built: ['pit', 'darts', 'stone', 'blade', 'gas', ...(made ? ['alarm', 'net'] : []), ...(['cult', 'undead'].includes(who) || ['temple', 'barrow'].includes(opt.type) ? ['rune', 'rune'] : [])] };
    if (opt.type === 'camp') KINDS.built = ['alarm', 'pit'];
    if (wild) KINDS.built = made ? ['leafpit', 'snare', 'alarm'] : ['leafpit', 'snare'];
    // Laivan kannessa ja yläkerran lattiassa ei ole kuoppaa
    if (opt.type === 'ship' || (HOMES.includes(opt.type) && ['upper', 'attic'].includes(opt.part))) KINDS.built = KINDS.built.filter(k => k !== 'pit' && k !== 'stone');
    const bags = { cave: bagOf(rng, KINDS.cave), built: bagOf(rng, KINDS.built) };
    for (let at = 0; at < 400 && H.traps.length < want; at++) {
      const k = rng.pick(halls.length && rng.f() < 0.65 ? halls : cells), x = k % C + 0.5, y = ((k / C) | 0) + 0.5;
      if (H.traps.some(t => Math.hypot(t.x - x, t.y - y) < (at < 200 ? 6 : 3))) continue;
      H.traps.push({ ...spot(x, y), kind: bags[m.grid[k] === CAVE ? 'cave' : 'built']() });
    }
    // Numerot lukujärjestyksessä
    H.traps.sort((a, b) => Math.floor(a.y / 3) - Math.floor(b.y / 3) || a.x - b.x);
  }
  if (opt.treasure) {
    const cap = clamp(Math.round(m.labels.length / 3), 1, 10), rich = ['leader', 'loot', 'throne', 'chief', 'lord', 'kingtomb', 'treasury'];
    const boxes = (m.furniture ?? []).filter(f => f.t === 'chest' || f.t === 'tomb').map(f => { const s = spot(f.x + f.w / 2, f.y + f.h / 2), k = m.labels[s.label]?.kind; return { ...s, where: f.t, fine: rich.includes(k), sort: rng.f() + (rich.includes(k) ? 0 : 0.6) }; })
      .filter(b => b.label >= 0).sort((a, b) => a.sort - b.sort);
    const per = {};
    for (const b of boxes) {
      if (H.treasure.length >= cap || (per[b.label] = (per[b.label] ?? 0) + 1) > 2) continue;
      const chest = b.where === 'chest';
      H.treasure.push({ x: b.x, y: b.y, label: b.label, near: b.near, where: b.where, loot: chest ? (b.fine ? 'fine' : 'common') : 'grave', locked: chest && rng.f() < 0.5, trap: chest && nTraps && rng.f() < (level === 'many' ? 0.5 : 0.3) ? rng.pick(['needle', 'spring', 'powder']) : null });
    }
    // Kätköt vapaalle lattialle tyhjiin nurkkiin; pienessäkin kerroksessa on aina jotain löydettävää
    const quiet = wild ? cells.filter(k => { const x = k % C + 0.5, y = ((k / C) | 0) + 0.5; return !H.traps.some(t => Math.hypot(t.x - x, t.y - y) < 2) && (m.grid[k] === BUILT || m.trees?.some(t => Math.hypot(t.x - x, t.y - y) < 2.5) || m.rubble.some(b => Math.hypot(b.x - x, b.y - y) < 2.5)); }) : cells.filter(k => (m.grid[k] === CAVE || !m.rooms[m.room[k]]?.corridor) && !H.traps.some(t => Math.hypot(t.x - k % C - 0.5, t.y - ((k / C) | 0) - 0.5) < 2) && [0, 1, 2, 3].some(d => !walkable(m.grid[k + DX4[d] + DY4[d] * C] ?? 0) || m.room[k + DX4[d] + DY4[d] * C] !== m.room[k]));
    const n = Math.max(H.treasure.length ? 0 : 1, m.labels.length >= 8 ? 1 : 0) + (m.labels.length >= 20 ? 1 : 0);
    for (let q = 0; q < n && quiet.length; q++) { const k = rng.pick(quiet); H.treasure.push({ ...spot(k % C + 0.5, ((k / C) | 0) + 0.5), where: 'cache', loot: 'cache', locked: false, trap: null }); }
  }
}
// ================= Aloituspaikat =================
// m.start = { party: {x, y} | null, folk: [{ x, y, label, kind: 'leader' | 'guard' | 'folk' | 'prisoner', n, state, cells }] }.
// cells = oma vapaa ruutu jokaiselle (tokeneita varten); x, y = ryhmän merkin paikka. Ei muuta karttaa.
// ================= Kohtaamisen lähtöasetelma =================
// Ryhmittelee kohtaamisen väen uudelleen ja valitsee pelaajien paikan. Kartta ja väen määrä eivät muutu, joten asetelman voi vaihtaa vapaasti.
const ENC_SETUPS = ['ambush', 'camp', 'chase', 'meeting'];
const encSetupOf = opt => { const v = opt.encSetup ?? 'none'; return v === 'random' ? makeRng((opt.seed ^ 0x7a31d) >>> 0).pick(['none', ...ENC_SETUPS]) : ENC_SETUPS.includes(v) ? v : 'none'; };
function stageEncounter(m, opt) {
  let kind = encSetupOf(opt); if (!m.encounter || kind === 'none') return;
  const C = m.cols, R = m.rows, who = m.inhabitants, locals = who === 'locals', rng = makeRng((opt.seed ^ 0x6e2b9) >>> 0), jr = makeRng((opt.seed ^ Math.imul(opt.folkSeed || 1, 0x9e3779b1) ^ 0x35a7) >>> 0);
  if (locals && (kind === 'ambush' || kind === 'chase')) kind = 'meeting';   // tavallinen väki ei väijy eikä aja takaa
  const X = k => k % C + 0.5, Y = k => ((k / C) | 0) + 0.5, far = (k, x, y) => Math.hypot(X(k) - x, Y(k) - y);
  const solid = (x, y) => { const c = m.classify ? m.classify(x, y) : M_GROUND; return c === M_MASONRY || c === 0 || c === M_AIR; };
  const open = k => [BUILT, CAVE, OUT].includes(m.grid[k]) && !(m.grid[k] !== CAVE && solid(X(k), Y(k)));
  // Foundryn seinät (myös puunrungot ja kivet): token ei saa aloittaa paikasta, josta ei pääse suoraan eteenpäin
  const near = new Map(), shut = new Set(), turn = (ax, ay, bx, by, cx, cy) => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
  for (const w of foundryGeometry(m, opt, 100)) { if (['door', 'secret', 'grate'].includes(w.type) || (m.fall && w.type === 'bush')) continue; const c = w.c.map(v => v / 100);
    for (let y = Math.floor(Math.min(c[1], c[3])) - 1; y <= Math.max(c[1], c[3]); y++) for (let x = Math.floor(Math.min(c[0], c[2])) - 1; x <= Math.max(c[0], c[2]); x++) { const k = y * C + x; if (x < 0 || y < 0 || x >= C || y >= R) continue; if (!near.has(k)) near.set(k, []); near.get(k).push(c); } }
  for (const [k, list] of near) for (const e of [0, 1]) { const dx = e ? 0 : 1, dy = e;
    if (list.some(c => [-0.03, 0.03].some(o => { const ax = X(k) + o * dy, ay = Y(k) + o * dx, bx = ax + dx, by = ay + dy; return turn(ax, ay, bx, by, c[0], c[1]) * turn(ax, ay, bx, by, c[2], c[3]) <= 0 && turn(c[0], c[1], c[2], c[3], ax, ay) * turn(c[0], c[1], c[2], c[3], bx, by) <= 0; }))) shut.add(k * 2 + e); }
  const cut = (k, n) => shut.has(Math.min(k, n) * 2 + (Math.abs(k - n) === 1 ? 0 : 1));
  // Suurin yhtenäinen alue: kummankin osapuolen on päästävä toistensa luo (vedessä voi kahlata)
  const part = new Int32Array(C * R).fill(-1); let main = -1, most = 0;
  for (let s = 0; s < part.length; s++) { if (part[s] >= 0 || !open(s)) continue; const q = [s]; part[s] = s;
    for (const k of q) for (let e = 0; e < 4; e++) { const x = k % C + DX4[e], y = ((k / C) | 0) + DY4[e], n = y * C + x; if (x < 0 || y < 0 || x >= C || y >= R || part[n] >= 0 || !open(n) || cut(k, n)) continue; part[n] = s; q.push(n); }
    if (q.length > most) { most = q.length; main = s; } }
  const props = m.features.filter(f => f.r), ground = [];
  for (let k = 0; k < part.length; k++) { const x = k % C, y = (k / C) | 0; if (part[k] === main && !m.wet?.[k] && x > 0 && y > 0 && x < C - 1 && y < R - 1 && props.every(f => far(k, f.x, f.y) > f.r + 0.4)) ground.push(k); }
  const outside = ground.filter(k => m.grid[k] !== CAVE); if (outside.length < 30) return;
  const nearest = (x, y, list = outside) => list.reduce((a, k) => far(k, x, y) < far(a, x, y) ? k : a);
  // Kulkureitti kartan poikki ruudun välein: tie tai suora linja
  const wide = C >= R, line = m.roads?.[0]?.pts ?? (wide ? [[0, R / 2], [C, R / 2]] : [[C / 2, 0], [C / 2, R]]), way = [], okay = new Set(outside);
  for (let i = 0; i + 1 < line.length; i++) { const [ax, ay] = line[i], [bx, by] = line[i + 1], n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) * 2));
    for (let t = 0; t < n; t++) { const k = Math.floor(ay + (by - ay) * t / n) * C + Math.floor(ax + (bx - ax) * t / n); if (okay.has(k) && !way.includes(k)) way.push(k); } }
  if (way.length < 8 || Math.hypot(X(way[0]) - X(way.at(-1)), Y(way[0]) - Y(way.at(-1))) < Math.max(C, R) * 0.45) { way.length = 0; way.push(...outside.filter(k => Math.abs(wide ? Y(k) - R / 2 : X(k) - C / 2) < 1.5).sort((a, b) => wide ? X(a) - X(b) : Y(a) - Y(b))); } if (way.length < 2) return;
  if (rng.f() < 0.5) way.reverse();
  const step = (i, cells) => { const [x, y] = [X(way[i]), Y(way[i])], dir = Math.sign(cells); let j = i; while (way[j + dir] !== undefined && far(way[j], x, y) < Math.abs(cells)) j += dir;
    // Reitin katkos (järvi, rotko) voi viedä liian kauas: silloin lähin paikka oikealla etäisyydellä
    const d = far(way[j], x, y), r = Math.abs(cells); return d < r + 2.5 ? way[j] : nearest(x + (X(way[j]) - x) * r / d, y + (Y(way[j]) - y) * r / d); };
  const midway = way.reduce((a, k, i) => far(k, C / 2, R / 2) < far(way[a], C / 2, R / 2) ? i : a, 0);
  // Väki yhteen: johtaja, muut ja vangit
  const old = [...m.labels, ...(m.bands ?? [])].map(l => l.folk).filter(Boolean), total = old.reduce((a, f) => a + (f.n ?? 0), 0), leader = old.some(f => f.leader), held = old.reduce((a, f) => a + (f.prisoners ?? 0), 0);
  const bands = [], band = (name, x, y, folk, pool, want) => { if (!(folk.n || folk.leader || folk.prisoners) || !pool.length) return false;
    bands.push({ band: name, text: '', x, y, anchor: [Math.floor(x), Math.floor(y)], folk, pool, want: new Map(pool.map(k => [k, want(k) + jr.f() * 0.8])) }); return true; };
  const calm = { undead: 'still', beasts: 'alert' }[who];
  const cover = [...(m.trees ?? []), ...(m.bushes ?? []), ...m.features.filter(f => f.r || ['menhir', 'slab', 'boulder'].includes(f.kind))], hide = k => Math.min(6, ...cover.map(c => Math.abs(far(k, c.x, c.y) - (c.r && c.kind ? c.r + 0.8 : 1.2))));
  let party;
  if (kind === 'meeting' || kind === 'chase') {
    const reach = Math.min(24, Math.hypot(X(way[0]) - X(way.at(-1)), Y(way[0]) - Y(way.at(-1))) * 0.7), from = kind === 'meeting' ? step(midway, -reach / 2) : way[midway], foe = kind === 'meeting' ? step(midway, reach / 2) : step(midway, -Math.min(10, reach / 2));
    party = from; const [fx, fy] = [X(foe), Y(foe)], pool = outside.filter(k => far(k, fx, fy) < 7 && far(k, X(party), Y(party)) > 4);
    band(kind === 'chase' ? 'behind' : locals ? 'road' : 'facing', fx, fy, { n: total, leader, prisoners: kind === 'meeting' ? held : 0, state: kind === 'chase' ? 'hunt' : locals ? 'stroll' : calm ?? 'alert' }, pool, k => far(k, fx, fy));
  } else if (kind === 'ambush') {
    party = step(midway, -3); const [cx, cy] = [X(way[midway]), Y(way[midway])], a = way[Math.max(0, midway - 3)], b = way[Math.min(way.length - 1, midway + 3)], tx = X(b) - X(a), ty = Y(b) - Y(a);
    const off = new Map(outside.map(k => [k, Math.min(...way.map(w => far(k, X(w), Y(w))))])), pools = [1, -1].map(s => outside.filter(k => s * (tx * (Y(k) - cy) - ty * (X(k) - cx)) > 0 && off.get(k) > 2.5 && off.get(k) < 8 && far(k, cx, cy) < 10 && far(k, X(party), Y(party)) > 4.3));
    const sides = pools.filter(p => p.length >= 6); if (!sides.length) sides.push(outside.filter(k => far(k, X(party), Y(party)) > 4.3 && far(k, cx, cy) < 12));
    sides.forEach((p, i) => { const n = sides.length < 2 ? total : i ? Math.floor(total / 2) : Math.ceil(total / 2), want = k => hide(k) * 1.4 + Math.abs(off.get(k) - 4.5) * 0.5 + far(k, cx, cy) * 0.15, k0 = p.reduce((u, k) => want(k) < want(u) ? k : u, p[0]); if (k0 !== undefined) band('cover', X(k0), Y(k0), { n, leader: leader && !i, prisoners: 0, state: 'lurk' }, p, want); });
  } else {
    const fire = m.features.find(f => f.kind === 'campfire'), den = !fire && m.encCave && !locals ? m.encCave.chambers[1] : null, at = nearest(...(fire ? [fire.x, fire.y] : den ? [den.x, den.y] : [C / 2, R / 2]), den ? ground : outside), [fx, fy] = fire ? [fire.x, fire.y] : [X(at), Y(at)];
    const gone = Math.min(13, Math.max(C, R) * 0.4), spot = k => Math.abs(far(k, fx, fy) - gone) + hide(k) * 0.5; party = outside.reduce((a, k) => spot(k) < spot(a) ? k : a);
    const watch = calm || locals ? 0 : Math.min(total - 1, total >= 7 ? 2 : total >= 3 ? 1 : 0), ang = Math.atan2(Y(party) - fy, X(party) - fx) + (rng.f() < 0.5 ? 0.9 : -0.9), night = timeOf(opt) === 'night', rest = calm ?? (night ? 'sleep' : rng.pick(['eat', 'gamble', 'idle']));
    band('camp', fx, fy, { n: total - Math.max(0, watch), leader, prisoners: held, state: locals ? (night ? 'sleep' : 'eat') : rest }, ground.filter(k => far(k, fx, fy) < 5.5 && (!den || m.grid[k] === CAVE)), k => Math.abs(far(k, fx, fy) - 2.2));
    for (let i = 0; i < watch; i++) { const q = ang + i * 2.6, [gx, gy] = [fx + Math.cos(q) * 6, fy + Math.sin(q) * 6], k0 = nearest(gx, gy); band('sentry', X(k0), Y(k0), { n: 1, state: 'watch' }, outside.filter(k => far(k, X(k0), Y(k0)) < 4 && far(k, X(party), Y(party)) > 3.5), k => far(k, X(k0), Y(k0))); }
  }
  m.setup = { kind, party: { x: X(party), y: Y(party) }, ground: new Set(outside) };
  if (who && who !== 'abandoned') { for (const l of m.labels) if (l.folk) l.folk = { n: 0, state: 'idle' }; m.bands = bands; }
}

const startsOf = opt => opt.starts === true ? 'all' : ['npc', 'all'].includes(opt.starts) ? opt.starts : 'none';   // ei mitään, asukkaat, asukkaat ja pelaajat
function startSpots(m, opt) {
  const C = m.cols, R = m.rows, rng = makeRng((opt.seed ^ 0x5c4d3) >>> 0), S = m.start = { party: null, folk: [] };
  const mid = k => [k % C + 0.5, ((k / C) | 0) + 0.5], dist = (k, x, y) => Math.hypot(mid(k)[0] - x, mid(k)[1] - y);
  const taken = new Set(), block = f => { for (let j = Math.floor(f.y); j < f.y + f.h; j++) for (let i = Math.floor(f.x); i < f.x + f.w; i++) taken.add(j * C + i); };
  for (const f of m.furniture ?? []) if (f.t !== 'rug') block(f);
  for (const [x, y] of m.pillars || []) block({ x, y, w: 1, h: 1 });
  for (const s of m.stairs) block(s);
  for (const c of [...(m.coverWas ?? []), ...(m.cover ?? [])]) for (const [x, y] of c.cells) taken.add(y * C + x);
  for (const t of [...(m.hidden?.traps ?? []), ...(m.hidden?.treasure ?? [])]) block({ x: t.x, y: t.y, w: 0.01, h: 0.01 });
  // Ruutu, jossa voi seistä: lattiaa tai maata, ei seinässä, vedessä eikä puun juurella
  const solid = (x, y) => { const c = m.classify ? m.classify(x, y) : M_GROUND; return c === M_MASONRY || c === 0 || c === M_AIR; };
  const pass = k => [BUILT, CAVE, OUT].includes(m.grid[k]) && !m.wet?.[k] && !(m.classify && m.grid[k] !== CAVE && solid(...mid(k)));
  const trees = new Set((m.trees ?? []).map(t => Math.floor(t.y) * C + Math.floor(t.x)));
  const free = (k, loose) => {
    if (!pass(k) || taken.has(k) || trees.has(k)) return false;
    const [x, y] = mid(k), e = loose ? 0.3 : 0.42;
    if (m.classify && m.grid[k] !== CAVE) for (const a of [-e, e]) for (const b of [-e, e]) if (solid(x + a, y + b)) return false;
    return m.features.every(f => Math.hypot(f.x - x, f.y - y) > (f.r ? f.r + 0.35 : loose === 2 ? 0.6 : loose ? 0.8 : 1.2)) && m.rubble.every(b => Math.hypot(b.x - x, b.y - y) > b.r + 0.3) && m.labels.every(l => Math.hypot(l.x - x, l.y - y) > (loose === 2 ? 0 : loose ? 0.7 : 1.3));
  };
  const spread = (from, ok, max = Infinity) => {   // ruudut lähimmästä alkaen, vain kuljettavaa reittiä
    const seen = new Set(from), q = from.map(k => [k, 0]), out = [];
    for (let h = 0; h < q.length; h++) { const [k, d] = q[h]; out.push(k); if (d >= max) continue; for (let e = 0; e < 4; e++) { const x = k % C + DX4[e], y = ((k / C) | 0) + DY4[e], j = y * C + x; if (x < 0 || y < 0 || x >= C || y >= R || seen.has(j) || !ok(j)) continue; seen.add(j); q.push([j, d + 1]); } }
    return out;
  };
  // Pelaajat: pääkerroksen sisäänkäynti, tien pää, kartan reuna tai portaat ulos
  if (m.setup || (startsOf(opt) === 'all' && (opt.floorLevel ?? 0) === 0)) {
    let from = [];
    const cell = (x, y) => clamp(Math.floor(y), 0, R - 1) * C + clamp(Math.floor(x), 0, C - 1);
    // Rakennuksen sisäänkäynti: ulkopuolelle, linnoituksessa muurin portin eteen
    const outer = () => {
      if (m.road) for (const s of [3, 2, 1]) for (const e of [1, -1]) { const x = m.road.x + m.road.dx * s * e, y = m.road.y + m.road.dy * s * e; if (Math.hypot(x - C / 2, y - R / 2) > Math.hypot(m.road.x - C / 2, m.road.y - R / 2) && pass(cell(x, y))) return cell(x, y); }
      if (m.grid[cell(...m.entrance)] !== BUILT) return -1;
      const [ex, ey] = [m.entrance[0] + 0.5, m.entrance[1] + 0.5];
      const near = m.openings.filter(o => o.kind === 'door' && Math.hypot(o.x - ex, o.y - ey) < 4).sort((a, b) => Math.hypot(a.x - ex, a.y - ey) - Math.hypot(b.x - ex, b.y - ey));
      for (const o of near) for (const s of [1, -1]) { const k = cell(o.x + o.nx * s * (o.hd + 1.5), o.y + o.ny * s * (o.hd + 1.5)); if (m.grid[k] === OUT && pass(k)) return k; }
      // Luolaan rakennettu temppeli: tunnelin suu kartan reunassa
      for (let k = 0; k < m.grid.length; k++) { const x = k % C, y = (k / C) | 0; if (m.grid[k] === CAVE && (!x || !y || x === C - 1 || y === R - 1) && pass(k)) return k; }
      return -1;
    };
    if (m.setup) from = [cell(m.setup.party.x, m.setup.party.y)];
    else if (m.entrance) { const k = outer(); from = [k >= 0 ? k : cell(...m.entrance)]; }
    else if (m.encounter) { const r = m.roads?.[0], end = r && (rng.f() < 0.5 ? r.pts[0] : r.pts[r.pts.length - 1]), side = rng.ri(0, 3), t = rng.rf(0.3, 0.7); from = [end ? cell(...end) : side < 2 ? cell(side ? C - 1 : 0, t * R) : cell(t * C, side === 2 ? 0 : R - 1)]; }
    else { const s = m.stairs.find(q => q.goes === 'up') ?? m.stairs[0]; if (s) for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++) from.push(j * C + i); }
    if (from.length) {
      const inner = k => { const x = k % C, y = (k / C) | 0; return x > 0 && y > 0 && x < C - 1 && y < R - 1; }, near = m.setup ? [...m.setup.ground].sort((a, b) => dist(a, m.setup.party.x, m.setup.party.y) - dist(b, m.setup.party.x, m.setup.party.y)).slice(0, 40) : spread(from, pass);
      const k = near.find(q => inner(q) && free(q)) ?? near.find(q => inner(q) && free(q, true)) ?? near.find(q => pass(q) && inner(q));
      if (k !== undefined) { const [x, y] = mid(k); S.party = { x, y }; taken.add(k); }
    }
  }
  if (startsOf(opt) === 'none' && !opt.tokens) return;   // vain lähtöasetelman saapumispaikka
  // Asukkaat: kukin omassa huoneessaan
  const roomCells = new Map(); for (let k = 0; k < m.room.length; k++) if (m.room[k] >= 0) { if (!roomCells.has(m.room[k])) roomCells.set(m.room[k], []); roomCells.get(m.room[k]).push(k); }
  const doors = [...m.doors.map(d => [d.rx + 0.5 + d.dx / 2, d.ry + 0.5 + d.dy / 2]), ...m.openings.filter(o => o.kind === 'door').map(o => [o.x, o.y])];
  const ways = [...m.stairs.map(s => [s.x + s.w / 2, s.y + s.h / 2]), ...(m.entrance ? [[m.entrance[0] + 0.5, m.entrance[1] + 0.5]] : [])];
  const SEAT = { sleep: /bed|bunk|straw|cot|nest/, eat: /table|cauldron|bones/, gamble: /table/, pray: /altar|shrine/, work: /hearth|oven|forge|table/, counsel: /table|desk|throne/ };
  [...m.labels, ...(m.bands ?? [])].forEach((l, label) => {
    const f = l.folk; if (!f || !l.anchor || !(f.n || f.leader || f.prisoners)) return;
    let a = l.anchor[1] * C + l.anchor[0];
    if (l.band && !pass(a)) { let best = Infinity; for (let k = 0; k < m.grid.length; k++) if (pass(k)) { const d = dist(k, l.x, l.y); if (d < best) { best = d; a = k; } } }
    const id = l.band ? -1 : m.room[a];
    const cells = l.pool ?? (l.band ? spread([a], l.out ? k => outdoorCell(m, k) : pass, l.out ? 9 : 5) : id >= 0 ? roomCells.get(id) : spread([a], k => m.grid[k] === CAVE && !m.wet?.[k], 6).filter(k => !m.labels.some(o => o !== l && o.anchor && dist(k, o.anchor[0] + 0.5, o.anchor[1] + 0.5) < dist(k, l.anchor[0] + 0.5, l.anchor[1] + 0.5))));
    const inRoom = new Set(cells), gates = (id >= 0 ? doors.filter(([x, y]) => cells.some(k => dist(k, x, y) < 1.2)) : ways), toGate = k => Math.min(99, ...gates.map(([x, y]) => dist(k, x, y)));
    const marks = [];
    // Majatalon pitäjä seisoo tiskin takana: tiskin ja takahyllyn välissä, tynnyrien vieressä
    const barSpot = () => {
      const b = f.roles?.[0] === 'innkeeper' && f.state !== 'sleep' && (m.furniture ?? []).find(q => q.t === 'bar' && inRoom.has(Math.floor(q.y + q.h / 2) * C + Math.floor(q.x + q.w / 2))); if (!b) return -1;
      const wx = DX4[b.d], wy = DY4[b.d], L = wx ? b.h : b.w, D = wx ? b.w : b.h, s = 1.5 - L / 2;
      return Math.floor(b.y + b.h / 2 + wx * s + wy * (D / 2 - 0.5)) * C + Math.floor(b.x + b.w / 2 - wy * s + wx * (D / 2 - 0.5));
    };
    const place = (kind, n, score) => {
      if (l.want) score = k => l.want.get(k) + (kind === 'prisoner' ? 0.5 : 0);   // lähtöasetelman paikat
      const got = [], at = kind === 'folk' ? barSpot() : -1; if (at >= 0 && inRoom.has(at)) { got.push(at); marks.push(mid(at)); }
      for (const loose of [0, 1, 2]) {   // ahtaassa huoneessa tingitään väljyydestä
        const list = cells.filter(k => free(k, loose)).map(k => [k, score(k)]).sort((p, q) => p[1] - q[1]);
        // Ryhmän ensimmäinen ruutu irti huoneen muista merkeistä
        if (!got.length && list.length) { const at = list.findIndex(([k]) => marks.every(([x, y]) => dist(k, x, y) > 1.6)); if (at > 0) list.unshift(...list.splice(at, 1)); }
        for (const [k] of list) { if (got.length >= n) break; got.push(k); taken.add(k); }
        if (got.length >= n) break;
      }
      // Täynnä oleva huone: merkki numeron viereen
      const [x, y] = got.length ? mid(got[0]) : [l.x, l.y + 0.9]; marks.push([x, y]);
      S.folk.push({ x, y, label, ...(f.roles && kind !== 'prisoner' ? { roles: f.roles } : {}), ...(l.band ? { band: l.band } : {}), kind, n, state: f.state, cells: got.map(mid) });
    };
    const seat = SEAT[f.state], seats = seat ? (m.furniture ?? []).filter(q => seat.test(q.t) && inRoom.has(Math.floor(q.y + q.h / 2) * C + Math.floor(q.x + q.w / 2))).map(q => [q.x + q.w / 2, q.y + q.h / 2]) : [];
    // Asukkaiden noppa siirtää väkeä myös huoneen sisällä
    const jr = opt.folkSeed ? makeRng((opt.seed ^ Math.imul(opt.folkSeed, 0x9e3779b1) ^ label * 0x1f3d) >>> 0) : rng, wide = opt.folkSeed ? 3 : 1, jitter = new Map(cells.map(k => [k, jr.f() * wide]));
    if (f.leader) place('leader', 1, k => -Math.min(toGate(k), 12) + jitter.get(k));
    if (f.n) place(f.state === 'watch' ? 'guard' : 'folk', f.n, f.state === 'watch' ? k => Math.abs(toGate(k) - 1.5) + jitter.get(k) * 0.3 : seats.length ? k => Math.min(...seats.map(([x, y]) => dist(k, x, y))) + jitter.get(k) * 0.5 : k => jitter.get(k));
    if (f.prisoners) place('prisoner', f.prisoners, k => -Math.min(toGate(k), 12) + jitter.get(k));
  });
}
// Pelinjohtajan merkit editorin esikatseluun (ei vietävään kuvaan)
function drawHidden(ctx, m, P, code = 'A') {
  const H = m.hidden ?? { traps: [], treasure: [] }; const shut = doorList(planOf(m)).filter(d => d.locked); if (!m.hidden && !m.start && !shut.length) return;
  const r = Math.max(7, P * 0.55); ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = Math.max(1, P * 0.07); ctx.strokeStyle = '#fff';
  const mark = (x, y, col, s) => { ctx.beginPath(); ctx.arc(x * P, y * P, r, 0, TAU); ctx.fillStyle = col; ctx.fill(); ctx.stroke(); ctx.fillStyle = '#fff'; ctx.font = `bold ${Math.round(r * 1.05)}px sans-serif`; ctx.fillText(s, x * P, y * P); };
  for (const d of shut) { const at = doorMid(d), [x, y] = m.orientOf ? m.orientOf.X.p(...at) : at, w = r * 0.7; ctx.fillStyle = '#5a5f6e'; ctx.fillRect(x * P - w, y * P - w * 0.7, w * 2, w * 1.6); ctx.beginPath(); ctx.arc(x * P, y * P - w * 0.7, w * 0.6, Math.PI, 0); ctx.save(); ctx.strokeStyle = '#5a5f6e'; ctx.lineWidth = w * 0.4; ctx.stroke(); ctx.restore(); }
  for (const t of H.treasure) mark(t.x, t.y, '#b8860b', '★');
  H.traps.forEach((t, k) => mark(t.x, t.y, '#c0282d', `${code}${k + 1}`));
  for (const s of m.start?.folk ?? []) mark(s.x, s.y, { leader: '#7b1fa2', guard: '#2e7d32', folk: '#8d5524', prisoner: '#5a5f6e' }[s.kind], s.kind === 'leader' ? '♛' : String(s.n));
  if (m.start?.party) mark(m.start.party.x, m.start.party.y, '#1565c0', '⚑');
  ctx.restore();
}

// only = { items, rng, block }: kalustetaan vain nämä huoneet (yhden huoneen noppa), muiden kalusteet jäävät ennalleen
function furnish(m, opt, only = null) {
  const rng = only?.rng ?? makeRng((opt.seed ^ 0x2f1e7) >>> 0), C = m.cols, R = m.rows;
  if (!only) m.furniture = [];
  if (!m.roomKinds?.length) return;
  // Varatut ruudut: portaat ympäristöineen, ovien edustat, numerot, pylväät, vesi, tulisijat ym. kohteet.
  const busy = new Uint8Array(C * R), doorPts = [];
  const mark = (x, y) => { const i = Math.floor(x), j = Math.floor(y); if (inb(m, i, j)) busy[j * C + i] = 1; };
  for (const s of m.stairs) { for (let j = s.y - 1; j <= s.y + s.h; j++) for (let i = s.x - 1; i <= s.x + s.w; i++) mark(i, j); doorPts.push([s.x + s.w / 2, s.y + s.h / 2]); }
  for (const d of m.doors) {
    for (const k of [-1, 0, 1, 2]) mark(d.rx + d.dx * k, d.ry + d.dy * k);
    doorPts.push([d.rx + 0.5 + d.dx / 2, d.ry + 0.5 + d.dy / 2]);
  }
  for (const o of m.openings) {
    if (o.kind !== 'door') continue;
    for (const s of [-o.hw + 0.05, 0, o.hw - 0.05]) for (const dd of [0.5, 1.5]) mark(o.x - o.nx * (o.hd + dd) - o.ny * s, o.y - o.ny * (o.hd + dd) + o.nx * s);
    doorPts.push([o.x - o.nx * (o.hd + 0.5), o.y - o.ny * (o.hd + 0.5)]);
  }
  for (const l of m.labels) for (const dx of [-0.7, 0, 0.7]) for (const dy of [-0.35, 0.35]) mark(l.x + dx, l.y + dy);
  for (const [x, y] of m.pillars || []) mark(x, y);
  for (const f of m.features) for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) mark(f.x + dx * 0.7, f.y + dy * 0.7);
  for (const f of m.features) if (f.prop) for (let y = f.y - f.r; y <= f.y + f.r + 0.5; y++) for (let x = f.x - f.r; x <= f.x + f.r + 0.5; x++) mark(x, y);
  for (const rb of m.rubble) for (let j = Math.floor(rb.y - rb.r); j <= rb.y + rb.r; j++) for (let i = Math.floor(rb.x - rb.r); i <= rb.x + rb.r; i++) mark(i, j);
  if (m.entrance) { for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) mark(m.entrance[0] + dx, m.entrance[1] + dy); doorPts.push([m.entrance[0] + 0.5, m.entrance[1] + 0.5]); }
  for (const s of m.mouths ?? []) { for (let j = s.y - 1; j <= s.y + s.h; j++) mark(s.x - 1, j), mark(s.x + s.w, j); for (let i = s.x; i < s.x + s.w; i++) mark(i, s.y - 1), mark(i, s.y + s.h); }
  if (m.wet) for (let k = 0; k < m.wet.length; k++) if (m.wet[k]) busy[k] = 1;
  for (const k of only?.block ?? []) busy[k] = 1;

  for (const it of only?.items ?? m.roomKinds) {
    const id = it.r.id, inRoom = new Set(it.cells.map(([i, j]) => j * C + i));
    // Ruutu kelpaa kalusteelle vain, jos se on kokonaan lattiaa (pyöreän tai vinon seinän reunaruudut jäävät pois).
    const whole = k => { if (!m.classify) return true; const i = k % C, j = (k / C) | 0;
      for (const a of [0.1, 0.5, 0.9]) for (const b of [0.1, 0.5, 0.9]) { const c = m.classify(i + a, j + b); if (c === M_MASONRY || c === 0 || c === M_AIR) return false; } return true; };
    const free = new Set([...inRoom].filter(k => !busy[k] && walkable(m.grid[k]) && whole(k))), used = new Set();
    // Seinä suunnassa d: ruudun naapuri ei ole lattiaa, tai rakennetussa kartassa se kuuluu toiseen huoneeseen.
    const wallSide = (i, j, d) => {
      const ni = i + DX4[d], nj = j + DY4[d]; if (!inb(m, ni, nj)) return true;
      const k = nj * C + ni; if (!walkable(m.grid[k])) return true;
      return !!m.classify && m.room[k] !== id;
    };
    const myDoors = doorPts.filter(([x, y]) => inRoom.has(Math.floor(y) * C + Math.floor(x)) || it.cells.some(([i, j]) => Math.abs(i + 0.5 - x) <= 1 && Math.abs(j + 0.5 - y) <= 1));
    const doorDist = (x, y) => myDoors.length ? Math.min(...myDoors.map(([a, b]) => Math.hypot(a - x, b - y))) : 0;
    const take = (type, cells, extra) => {
      for (const k of cells) { free.delete(k); used.add(k); }
      const xs = cells.map(k => k % C), ys = cells.map(k => (k / C) | 0), x = Math.min(...xs), y = Math.min(...ys);
      m.furniture.push({ t: type, x, y, w: Math.max(...xs) - x + 1, h: Math.max(...ys) - y + 1, ...extra });
    };
    // Seinänvieruspaikat: L ruutua seinän suuntaisesti, D ruutua huoneeseen päin.
    const spots = (L, D) => {
      const out = [];
      for (const k of free) {
        const i = k % C, j = (k / C) | 0;
        for (let d = 0; d < 4; d++) {
          if (!wallSide(i, j, d)) continue;
          const tx = DX4[d] ? 0 : 1, ty = DX4[d] ? 1 : 0, cells = [];
          let good = true;
          for (let a = 0; a < L && good; a++) for (let b = 0; b < D; b++) {
            const ci = i + tx * a - DX4[d] * b, cj = j + ty * a - DY4[d] * b, ck = cj * C + ci;
            if (!inb(m, ci, cj) || !free.has(ck) || (b === 0 && !wallSide(ci, cj, d))) { good = false; break; }
            cells.push(ck);
          }
          if (good) out.push({ d, cells, x: i + tx * L / 2 - DX4[d] * D / 2, y: j + ty * L / 2 - DY4[d] * D / 2 });
        }
      }
      return out;
    };
    // how: 'far' = kauimpana ovista (alttari, valtaistuin), 'near' = lähellä edellistä (esim. hiillosastiat)
    const wall = (type, L, D, n = 1, how = 'any', gap = false) => {
      let made = 0;
      for (let q = 0; q < n; q++) {
        const cand = spots(L, D); if (!cand.length) break;
        const s = how === 'far' ? cand.reduce((a, b) => doorDist(b.x + 0.5, b.y + 0.5) + rng.f() * 0.5 > doorDist(a.x + 0.5, a.y + 0.5) ? b : a) : rng.pick(cand);
        take(type, s.cells, { d: s.d }); made++;
        if (gap) {   // väli seuraavaan (esim. sängyt eivät aivan kiinni toisissaan)
          const tx = DX4[s.d] ? 0 : 1, ty = DX4[s.d] ? 1 : 0;
          for (const k of s.cells) for (const g of [-1, 1]) { const i = k % C + tx * g, j = ((k / C) | 0) + ty * g; free.delete(j * C + i); }
        }
      }
      return made;
    };
    // Keskelle: w×h (pitkä sivu vaaka- tai pystysuuntaan), ympärillä 'margin' ruutua vapaata lattiaa.
    const center = (type, w, h, margin = 1, consume = true) => {
      const [cx, cy] = it.c; let best = null, bs = Infinity;
      for (const [W, H] of w === h ? [[w, h]] : [[w, h], [h, w]]) for (const k of free) {
        const x = k % C, y = (k / C) | 0;
        let good = true;
        for (let j = y - margin; j < y + H + margin && good; j++) for (let i = x - margin; i < x + W + margin; i++) {
          const kk = j * C + i, inside = i >= x && i < x + W && j >= y && j < y + H;
          if (!inb(m, i, j) || !inRoom.has(kk) || used.has(kk) || (inside && !free.has(kk))) { good = false; break; }
        }
        if (!good) continue;
        const s = Math.hypot(x + W / 2 - cx, y + H / 2 - cy) + rng.f() * 0.4;
        if (s < bs) { bs = s; best = { x, y, w: W, h: H }; }
      }
      if (!best) return null;
      if (consume) for (let j = best.y; j < best.y + best.h; j++) for (let i = best.x; i < best.x + best.w; i++) { free.delete(j * C + i); used.add(j * C + i); }
      m.furniture.push({ t: type, ...best }); return best;
    };
    const rug = (w, h) => center('rug', w, h, 1, false);
    const tableGrid = (type, cap) => {
      const x0 = Math.min(...it.cells.map(c => c[0])), y0 = Math.min(...it.cells.map(c => c[1]));
      const ok = (x, y) => [0, 1].every(a => [0, 1].every(b => free.has((y + b) * C + x + a)));
      let best = [];
      for (let ox = 0; ox < 3; ox++) for (let oy = 0; oy < 3; oy++) {
        const got = []; for (const k of free) { const x = k % C, y = (k / C) | 0; if ((x - x0) % 3 === ox && (y - y0) % 3 === oy && ok(x, y)) got.push([x, y]); }
        if (got.length > best.length) best = got;
      }
      const cx = it.c[0], cy = it.c[1]; best.sort((a, b) => Math.hypot(a[0] + 1 - cx, a[1] + 1 - cy) - Math.hypot(b[0] + 1 - cx, b[1] + 1 - cy));
      for (const [x, y] of best.slice(0, cap)) take(typeof type === 'function' ? type() : type, [y * C + x, y * C + x + 1, (y + 1) * C + x, (y + 1) * C + x + 1]);
      return Math.min(best.length, cap);
    };
    // Tavarakasat: 2×2 laatikko-, tynnyri- ja säkkipinoja riveissä, väleissä yhden ruudun kulkuväylät
    const piles = cap => tableGrid(() => rng.pick(['crates', 'crates', 'barrels', 'sackpile']), cap);
    // Täytetään seinänvierustaa, kunnes noin osuus 'frac' seinänvierusruuduista on käytetty.
    const fill = (types, frac) => {
      let left = Math.round([...free].filter(k => [0, 1, 2, 3].some(d => wallSide(k % C, (k / C) | 0, d))).length * frac);
      for (let guard = 0; left > 0 && guard < 60; guard++) { const [ty, L] = rng.pick(types); if (wall(ty, L, 1)) left -= L; }
    };
    const n = it.n, xs = it.cells.map(c => c[0]), ys = it.cells.map(c => c[1]);
    const longSide = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 1;
    const STORE = [['barrel', 2], ['barrel', 1], ['crate', 1], ['crate', 2], ['sacks', 1]];
    switch (it.kind) {
      case 'cell': wall('pallet', 1, 2) || wall('pallet', 1, 1); wall('bucket', 1, 1); break;
      case 'nave': { const xs2 = it.cells.map(c => c[0]), ys2 = it.cells.map(c => c[1]), lw2 = Math.max(...xs2) - Math.min(...xs2) + 1, lh2 = Math.max(...ys2) - Math.min(...ys2) + 1;
        const along = Math.max(lw2, lh2), across = Math.min(lw2, lh2), D = clamp(across - (across >= 7 ? 5 : 2), 2, 9);
        for (const [pl, pd] of [[along - 4, D], [along - 6, D], [along - 4, D - 1], [along - 6, D - 1], [along - 8, D - 1], [along - 8, 2]]) if (pd >= 2 && pl >= 3 && center('pews', pl, pd, 0)) break; wall('brazier', 1, 1, 2); break; }
      case 'sanctum': {
        // Koroke takaseinän keskelle ja iso alttari sen päälle; hiillosastiat korokkeen eteen, matto laivan puolelle
        const vt = m.cityTemple?.vert, zs = vt ? xs : ys, dB = m.cityTemple ? m.cityTemple.back : m.temple ? (m.temple.front[0] > 0 ? 2 : 0) : -1, mid = (Math.min(...zs) + Math.max(...zs) + 1) / 2;
        const back = (L, D) => spots(L, D).filter(s => s.d === dB).sort((a, b) => Math.abs((vt ? a.x : a.y) - mid) - Math.abs((vt ? b.x : b.y) - mid))[0];
        const span = Math.max(...zs) - Math.min(...zs) + 1;
        let dais = null; for (const dl of [clamp(span - 2, 3, 6), 4, 3]) { dais = back(dl, 2); if (dais) break; }
        if (dais) { take('stage', dais.cells, { d: dais.d }); for (const k of dais.cells) { free.add(k); used.delete(k); } }
        let al = null; for (const L of [3, 2, 1]) { al = back(L, 1); if (al) break; }
        if (al) take('altar', al.cells, { d: al.d });
        if (dais) for (const k of dais.cells) free.delete(k);
        wall('brazier', 1, 1, 2, 'far'); rug(2, 3); break;
      }
      case 'chapel': wall('altar', 1, 1, 1, 'far'); wall('brazier', 1, 1, 1); break;
      case 'vestry': wall('shelf', 2, 1); wall('chest', 1, 1); if (n >= 12) wall('desk', 2, 2); break;
      case 'narthex': wall('brazier', 1, 1, 2); if (n >= 15) rug(2, 3); break;
      case 'tombhall': wall('tomb', 1, 2, clamp(Math.floor(n / 9), 2, 8), 'any', true); wall('brazier', 1, 1, 2); wall('bones', 1, 1); break;
      case 'crypt': wall('tomb', 1, 2, clamp(Math.floor(n / 7), 1, 6), 'any', true) || wall('tomb', 1, 1); break;
      case 'kingtomb': center('tomb', 2, 3) || center('tomb', 1, 2) || wall('tomb', 1, 2); wall('brazier', 1, 1, 2); wall('chest', 1, 1, 2); wall('rack', 2, 1); break;
      case 'treasury': wall('chest', 1, 1, clamp(Math.floor(n / 5), 1, 3)); wall('barrel', 1, 1, 2); if (n >= 12) wall('rack', 2, 1); break;
      case 'antechamber': wall('altar', 1, 1); wall('brazier', 1, 1, 2); wall('bones', 1, 1); break;
      case 'maintenance': wall('rack', 2, 1); wall('barrel', 1, 1, 2); wall('crate', 1, 1, 2); if (n >= 12) wall('table', 2, 1); break;
      case 'sluice': wall('rack', 2, 1); wall('crate', 1, 1); break;
      case 'smugglers': if (n >= 20) piles(1); wall('chest', 1, 1, clamp(Math.floor(n / 8), 1, 3)); wall('pallet', 1, 2, 2); fill([['crate', 1], ['barrel', 1], ['sacks', 1]], 0.25); break;
      case 'shaft': case 'minestair': wall('barrel', 1, 1); break;
      case 'toolroom': wall('rack', 2, 1, 2) || wall('rack', 1, 1); wall('crate', 1, 1, 2); wall('barrel', 1, 1); if (n >= 12) wall('table', 2, 1); break;
      case 'stash': wall('chest', 1, 1, 2); wall('orepile', 1, 1, 2); wall('pallet', 1, 2); break;
      case 'ossuary': wall('tomb', 1, 2, 2, 'any', true); fill([['shelf', 2], ['shelf', 3]], 0.5); break;
      case 'den': wall('pallet', 1, 2, clamp(Math.floor(n / 6), 2, 9)) || wall('pallet', 1, 1, 2); if (n >= 24) center('campsite', 2, 2); wall('bones', 1, 1, rng.ri(1, 2)); wall('barrel', 1, 1); break;
      case 'loot': if (n >= 20) piles(Math.floor(n / 16)); wall('chest', 1, 1, clamp(Math.floor(n / 8), 2, 5)); if (n >= 16) rug(2, 2); fill([['crate', 1], ['sacks', 1], ['barrel', 1]], 0.25); break;
      case 'leader': rug(2, 3) || rug(2, 2); wall('bed', 1, 2, 1, 'far'); wall('desk', 2, 2) || wall('table', 2, 1); wall('chest', 1, 1, 2); wall('rack', 2, 1); break;
      case 'lair': wall('bones', 1, 1, clamp(Math.floor(n / 9), 2, 6)); center('bones', 1, 1); break;
      case 'empty': if (rng.f() < 0.4) wall('bones', 1, 1); if (rng.f() < 0.3) wall('crate', 1, 1); break;
      case 'hut': wall('pallet', 1, 2, rng.ri(1, 3), 'any', true) || wall('pallet', 1, 1); wall('chest', 1, 1); if (n >= 14) wall('barrel', 1, 1); break;
      case 'chief': rug(2, 3); wall('bed', 1, 2); wall('chest', 1, 1, 2); wall('rack', 2, 1); break;
      case 'roof': wall('brazier', 1, 1, rng.ri(1, 2)); if (n >= 40) { wall('crate', 1, 1); wall('barrel', 1, 1); } break;
      case 'store': if (n >= 20) piles(Math.floor(n / 12)); fill(STORE, 0.45); break;
      case 'cellar': fill([['cask', 2], ['barrel', 2], ['barrel', 1], ['crate', 1], ['cask', 2]], 0.55); if (n >= 30) center('barrels', 2, 2); break;
      case 'hold': piles(Math.max(1, Math.floor(n / 7))); fill(STORE, 0.4); break;
      case 'guard':
        if (rng.f() < 0.5) center('roundtable', 3, 3) || center('table', 2, 3); else center('table', 2, 3) || center('roundtable', 3, 3);
        wall('rack', 2, 1); wall('chest', 1, 1); if (n >= 24) wall('bunk', 1, 2, 2, 'any', true);
        break;
      case 'barracks':
        if (n >= 40) center('tableb', 2, 3);
        wall('bed', 1, 2, clamp(Math.floor(n / 6), 2, 12)); wall('chest', 1, 1, 2);
        break;
      case 'armory': wall('rack', 2, 1, clamp(Math.floor(n / 10), 2, 5)); wall('rack', 1, 1); wall('chest', 1, 1); if (n >= 30) center('crates', 2, 2); fill([['crate', 1], ['barrel', 1]], 0.15); break;
      case 'library':
        rug(3, 4) || rug(2, 3); wall('shelf', 3, 1, clamp(Math.floor(n / 9), 2, 6)); wall('shelf', 2, 1, clamp(Math.floor(n / 14), 1, 4));
        center('table', 2, 3); break;
      case 'study': rug(2, 3); wall('desk', 2, 2); wall('shelf', 2, 1, 2); wall('chest', 1, 1); break;
      case 'shrine':
        if (!(n >= 24 && (center('pews', clamp(longSide - 4, 3, 6), 3, 1) || center('pews', clamp(longSide - 3, 3, 5), 2, 0)))) rug(2, clamp(longSide - 3, 3, 5)) || rug(2, 3);
        wall('altar', 2, 1, 1, 'far') || wall('altar', 1, 1, 1, 'far'); wall('brazier', 1, 1, 2, 'far');
        break;
      case 'hall': case 'dining': {
        const L = clamp(longSide - 4, 2, 8);
        if (it.kind === 'hall') rug(Math.min(L + 2, longSide - 2), 3);
        center(it.kind === 'hall' ? 'tableb' : 'table', L, 3) || center('table', 2, 3);
        if (n >= 70) center('tableb', L, 3);
        wall('brazier', 1, 1, it.kind === 'hall' ? 2 : 0); wall('shelf', 2, 1); wall('barrel', 1, 1);
        break;
      }
      case 'throne':
        rug(2, clamp(longSide - 3, 3, 6)) || rug(2, 3);
        wall('throne', 3, 2, 1, 'far') || wall('throne', 1, 1, 1, 'far'); wall('brazier', 1, 1, 2, 'far');
        break;
      case 'kitchen':
        wall('cauldron', 1, 1); wall('counter', 2, 1, 2); center('worktable', 2, 1);
        fill([['barrel', 1], ['sacks', 1], ['crate', 1]], 0.2); break;
      case 'living':
        center('tableb', 2, 3) || center('worktable', 2, 1) || center('worktable', 2, 1, 0);
        wall('chest', 1, 1); wall('shelf', 2, 1); wall('barrel', 1, 1);
        if (n >= 16 && rng.f() < 0.6) wall('bed', 1, 2);
        break;
      case 'bedroom':
        if (n >= 16) rug(2, 2);
        wall('bed', 1, 2, n >= 22 ? 2 : 1, 'any', true); wall('chest', 1, 1); if (n >= 14) wall('shelf', 2, 1);
        if (n >= 18 && rng.f() < 0.35 && ['tower', 'fortress', 'dungeon', 'village'].includes(opt.type)) wall('tub', 2, 1);
        break;
      case 'guestroom': wall('bed', 1, 2, clamp(Math.floor(n / 8), 1, 3), 'any', true); wall('chest', 1, 1); break;
      case 'dormitory': wall('bed', 1, 2, clamp(Math.floor(n / 4), 3, 12), 'any', true); wall('chest', 1, 1, clamp(Math.floor(n / 12), 1, 3)); break;
      case 'taproom': if (it.r.tkind) {
        // Iso satamakapakka: pitkä tiski, paljon pöytiä, tynnyrit tiskin taakse
        wall('bar', Math.min(5, Math.max(3, longSide - 5)), 2, 1, 'far') || wall('bar', 3, 2) || wall('bar', 2, 2);
        wall('barrel', 2, 1, 2);
        if (n >= 60 && rng.f() < 0.4) wall('stage', 3, 2, 1, 'far');
        if (n >= 50) center('roundtable', 3, 3, 1);
        tableGrid('smalltable', 16);
        break;
      }
        wall('bar', Math.min(4, Math.max(3, longSide - 4)), 2) || wall('bar', 2, 2);
        for (let q = 0; q < clamp(Math.floor(n / 22), 1, 4); q++) center('roundtable', 3, 3);
        center('tableb', 2, 3); wall('barrel', 2, 1);
        if (n >= 20 && rng.f() < 0.5) wall('stage', 3, 2, 1, 'far') || wall('stage', 2, 2, 1, 'far');
        break;
      case 'commons': {
        if (n >= 30) rug(3, 4) || rug(2, 3);
        const L = clamp(longSide - 3, 3, 6);
        for (let q = 0; q < clamp(Math.floor(n / 24), 1, 3); q++) center('tableb', 2, L, 1) || center('tableb', 2, 3, 0);
        wall('shelf', 2, 1); wall('barrel', 1, 1);
        tableGrid('smalltable', 8);
        break;
      }
      case 'entry': if (n >= 9) rug(2, 2); wall('chest', 1, 1); wall('shelf', 2, 1) || wall('shelf', 1, 1); break;
      case 'innkeeper': case 'lord': if (n >= 14) rug(2, 2); wall('bed', 1, 2); wall('desk', 2, 2) || wall('desk', 1, 1); wall('chest', 1, 1, 2); wall('shelf', 2, 1); break;
      case 'warehouse': piles(Math.max(1, Math.floor(n / 6))); fill(STORE, 0.35); break;
      case 'office': rug(2, 3); wall('desk', 2, 2); wall('shelf', 2, 1, 2); wall('chest', 1, 1); break;
      case 'netshed': wall('nets', 2, 1, 2); wall('rack', 2, 1); wall('barrel', 1, 1); fill([['crate', 1], ['sacks', 1]], 0.15); break;
      case 'brewhouse': wall('hearth', 2, 1); wall('barrel', 1, 1, clamp(Math.floor(n / 4), 3, 7)); wall('sacks', 1, 1, 2); fill([['barrel', 1]], 0.12); break;
      case 'stable': wall('stall', 2, 2, clamp(Math.floor(n / 8), 2, 6)); wall('trough', 2, 1); fill([['sacks', 1], ['barrel', 1]], 0.1); break;
      case 'shop': wall('counter', 3, 1); wall('shelf', 2, 1, 2); wall('crate', 1, 1); fill([['barrel', 1], ['crate', 1]], 0.12); break;
      case 'mill': center('millstone', 2, 2) || wall('millstone', 2, 2); wall('sacks', 2, 1, clamp(Math.floor(n / 8), 2, 4)); wall('crate', 1, 1); break;
      case 'smithy': wall('forge', 2, 1); center('anvil', 1, 1) || wall('anvil', 1, 1); wall('rack', 2, 1); wall('barrel', 1, 1); fill([['crate', 1]], 0.1); break;
      case 'crew': wall('bunk', 1, 2, clamp(Math.floor(n / 5), 2, 12)); wall('chest', 1, 1, 2); break;
      case 'captain': rug(2, 3); wall('bed', 1, 2); wall('desk', 2, 2); wall('chest', 1, 1); break;
      case 'cabin': wall('bunk', 1, 2); wall('chest', 1, 1); break;
      case 'galley': wall('cauldron', 1, 1); wall('counter', 2, 1); fill([['barrel', 1], ['sacks', 1], ['crate', 1]], 0.4); break;
    }
  }
}

// Luolat: leiripaikkoja (nuotio ja makuualusta) ja luita luolakammioiden numeroiden lähelle.
function caveDecor(m, opt, only = null) {
  const rng = only?.rng ?? makeRng((opt.seed ^ 0xb0e5) >>> 0), C = m.cols; m.furniture = m.furniture || [];
  const taken = new Set(only?.block ?? []);
  for (const f of m.furniture) for (let j = f.y; j < f.y + f.h; j++) for (let i = f.x; i < f.x + f.w; i++) taken.add(j * C + i);
  for (const r of m.rails ?? []) for (const [x, y] of r.line) for (const a of [-0.3, 0.3]) for (const b of [-0.3, 0.3]) taken.add(Math.floor(y + b) * C + Math.floor(x + a));
  const okCell = (i, j) => inb(m, i, j) && m.grid[j * C + i] === CAVE && !(m.wet && m.wet[j * C + i]) && !taken.has(j * C + i);
  const clear = (x, y, r) => m.labels.every(l => Math.hypot(l.x - x, l.y - y) > r + 0.9) && m.stairs.every(s => Math.hypot(s.x + s.w / 2 - x, s.y + s.h / 2 - y) > r + 1.8)
    && (!m.entrance || Math.hypot(m.entrance[0] + 0.5 - x, m.entrance[1] + 0.5 - y) > r + 1.5) && m.rubble.every(b => Math.hypot(b.x - x, b.y - y) > b.r + r + 0.3)
    && m.features.every(f => Math.hypot(f.x - x, f.y - y) > r + 1) && (m.pillars || []).every(([a, b]) => Math.hypot(a + 0.5 - x, b + 0.5 - y) > r + 0.8);
  const place = (l, t, s, extra) => {
    for (let at = 0; at < 90; at++) {
      const a = rng.f() * TAU, d = rng.rf(1.4, 4.8), x = Math.floor(l.x + Math.cos(a) * d - s / 2 + 0.5), y = Math.floor(l.y + Math.sin(a) * d - s / 2 + 0.5);
      let ok = true;
      for (let j = y; j < y + s && ok; j++) for (let i = x; i < x + s; i++) if (!okCell(i, j)) { ok = false; break; }
      if (!ok || !clear(x + s / 2, y + s / 2, s / 2)) continue;
      m.furniture.push({ t, x, y, w: s, h: s, ...extra }); for (let j = y; j < y + s; j++) for (let i = x; i < x + s; i++) taken.add(j * C + i);
      return;
    }
  };
  // Luolan suu (kohtaaminen): luita etukammiossa, makuusija ja saalis perällä
  if (m.encCave) { m.encCave.chambers.forEach((c, k) => { for (const t of [['bones', 'bones'], ['campsite', 'pallet'], ['bones', 'chest', 'sacks']][k]) place({ x: c.x - 0.5, y: c.y - 0.5 }, t, t === 'campsite' ? 2 : 1, ['campsite', 'bones'].includes(t) ? { rot: rng.f() * TAU } : { d: 3 }); }); return; }
  // Asutussa luolassa esineet tulevat kammion käytön mukaan
  const THINGS = CAVE_THINGS;
  const settled = m.inhabitants && !['abandoned', 'locals'].includes(m.inhabitants);
  for (const l of only?.labels ?? m.labels) {
    if (!l.anchor || m.grid[l.anchor[1] * C + l.anchor[0]] !== CAVE) continue;
    if (settled || m.mine || only?.own) { for (const t of THINGS[l.kind] ?? []) place(l, t, t === 'campsite' || t === 'hoist' ? 2 : 1, ['campsite', 'bones'].includes(t) ? { rot: rng.f() * TAU } : { d: 3 }); continue; }
    const roll = rng.f(), t = roll < 0.3 ? 'campsite' : roll < 0.6 ? 'bones' : null; if (!t) continue;
    const s = t === 'campsite' ? 2 : 1;
    for (let at = 0; at < 90; at++) {
      const a = rng.f() * TAU, d = rng.rf(1.4, 4.8), x = Math.floor(l.x + Math.cos(a) * d - s / 2 + 0.5), y = Math.floor(l.y + Math.sin(a) * d - s / 2 + 0.5);
      let ok = true;
      for (let j = y - 1; j < y + s + 1 && ok; j++) for (let i = x - 1; i < x + s + 1; i++) if (!okCell(i, j)) { ok = false; break; }
      if (!ok || !clear(x + s / 2, y + s / 2, s / 2)) continue;
      m.furniture.push({ t, x, y, w: s, h: s, rot: rng.f() * TAU });
      for (let j = y - 1; j < y + s + 1; j++) for (let i = x - 1; i < x + s + 1; i++) taken.add(j * C + i);
      break;
    }
  }
}

// Kalusteiden piirto: valkoinen täyttö ja musteääriviiva. Paikallinen koordinaatisto: x seinän suuntaisesti,
// seinä yläreunassa (y = -D/2). Keskelle sijoitetuilla pitkä sivu on x-akselilla.
function drawFurniture(ctx, m, P, adv = false, paint = adv) {
  let cur = '#fff';
  const u = P, lw = Math.max(1, P * 0.05), thin = Math.max(0.6, P * 0.025);
  const list = m.furniture.filter(f => !m.looseOut?.items.has(f)).sort((a, b) => (b.t === 'rug') - (a.t === 'rug'));
  const box = (x0, y0, x1, y1, fill = 'F', w = lw) => { ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); if (fill) { ctx.fillStyle = fill === 'F' ? cur : fill; ctx.fill(); } ctx.lineWidth = w; ctx.strokeStyle = INK; ctx.stroke(); };
  const circ = (x, y, r, fill = 'F', w = lw) => { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); if (fill) { ctx.fillStyle = fill === 'F' ? cur : fill; ctx.fill(); } if (w) { ctx.lineWidth = w; ctx.strokeStyle = INK; ctx.stroke(); } };
  const line = (x0, y0, x1, y1, w = thin) => { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineWidth = w; ctx.strokeStyle = INK; ctx.stroke(); };
  // Tuoli: istuin ja selkänoja poispäin pöydästä (back = selkänojan puoli, -1 ylös / 1 alas)
  const chair = (x, y, back) => { box(x - 0.19 * u, y - 0.19 * u, x + 0.19 * u, y + 0.19 * u); box(x - 0.22 * u, y + back * 0.15 * u - 0.06 * u, x + 0.22 * u, y + back * 0.15 * u + 0.06 * u, INK, thin); };
  const barrel = (x, y, r = 0.33) => { circ(x, y, r * u); circ(x, y, r * 0.6 * u, null, thin); };
  const crate = (x, y, s = 0.34) => { box(x - s * u, y - s * u, x + s * u, y + s * u); line(x - s * u, y - s * u, x + s * u, y + s * u); line(x - s * u, y + s * u, x + s * u, y - s * u); };
  const grain = (x0, x1, ys) => { for (const y of ys) line(x0, y, x1, y, thin * 0.8); };
  ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  let fk = 0;
  for (const f of list) {
    cur = adv ? furnColor(f, f.ci ?? fk++) : '#fff';
    let a, L, D;
    if (f.d !== undefined) { const along = DX4[f.d] === 0; a = Math.atan2(DX4[f.d], -DY4[f.d]); L = along ? f.w : f.h; D = along ? f.h : f.w; }
    else { const hz = f.w >= f.h; a = hz ? 0 : Math.PI / 2; L = hz ? f.w : f.h; D = hz ? f.h : f.w; }
    const Lp = L * u, Dp = D * u, T = -Dp / 2, B = Dp / 2, X0 = -Lp / 2, X1 = Lp / 2;
    const cellX = k => X0 + (k + 0.5) * u;
    ctx.save(); ctx.translate((f.x + f.w / 2) * P, (f.y + f.h / 2) * P); ctx.rotate(a);
    switch (f.t) {
      case 'bed':
        box(X0 + 0.14 * u, T + 0.06 * u, X1 - 0.14 * u, B - 0.12 * u);
        box(X0 + 0.22 * u, T + 0.14 * u, X1 - 0.22 * u, T + 0.42 * u, '#fff', thin);
        line(X0 + 0.14 * u, T + 0.62 * u, X1 - 0.14 * u, T + 0.62 * u, lw * 0.8); line(X0 + 0.14 * u, T + 0.72 * u, X1 - 0.14 * u, T + 0.72 * u);
        break;
      case 'bunk':
        box(X0 + 0.2 * u, T + 0.06 * u, X1 - 0.2 * u, B - 0.1 * u); box(X0 + 0.28 * u, T + 0.14 * u, X1 - 0.28 * u, B - 0.18 * u, null, thin);
        box(X0 + 0.3 * u, T + 0.18 * u, X1 - 0.3 * u, T + 0.4 * u, '#fff', thin);
        break;
      case 'tomb': box(X0 + 0.14 * u, T + 0.1 * u, X1 - 0.14 * u, B - 0.1 * u); box(X0 + 0.24 * u, T + 0.2 * u, X1 - 0.24 * u, B - 0.2 * u, null, thin);
        line(0, T + 0.32 * u, 0, B - 0.32 * u, thin); line(X0 + 0.32 * u, T + Dp * 0.36, X1 - 0.32 * u, T + Dp * 0.36, thin); break;
      case 'pallet': {
        box(X0 + 0.16 * u, T + 0.1 * u, X1 - 0.16 * u, B - 0.2 * u, paint ? '#dcc27c' : '#fff', thin);
        ctx.save(); ctx.beginPath(); ctx.rect(X0 + 0.16 * u, T + 0.1 * u, Lp - 0.32 * u, Dp - 0.3 * u); ctx.clip();
        for (let s = -Dp; s < Lp + Dp; s += 0.13 * u) line(X0 + s, T, X0 + s - Dp * 0.6, B, thin * 0.8);
        ctx.restore(); break;
      }
      case 'stall': {
        const e = 0.05 * u; line(X0 + e, T + e, X1 - e, T + e, lw); line(X0 + e, T + e, X0 + e, B - 0.15 * u, lw); line(X1 - e, T + e, X1 - e, B - 0.15 * u, lw);
        const r = makeRng((f.x * 97 + f.y * 31) >>> 0);
        for (let k = 0; k < 18 * L; k++) { const x = X0 + (0.2 + r.f() * (L - 0.4)) * u, y = T + (0.2 + r.f() * (D - 0.5)) * u, q = r.f() * Math.PI; line(x, y, x + Math.cos(q) * 0.14 * u, y + Math.sin(q) * 0.14 * u, thin * 0.8); }
        break;
      }
      case 'nets': {
        const x0 = X0 + 0.08 * u, x1 = X1 - 0.08 * u, y0 = T + 0.06 * u, y1 = T + 0.55 * u;
        box(x0, y0, x1, y1, cur, thin);
        ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
        for (let s = -(y1 - y0); s < x1 - x0 + (y1 - y0); s += 0.14 * u) { line(x0 + s, y0, x0 + s + (y1 - y0), y1, thin * 0.6); line(x0 + s, y1, x0 + s + (y1 - y0), y0, thin * 0.6); }
        ctx.restore(); break;
      }
      case 'trough': box(X0 + 0.1 * u, T + 0.08 * u, X1 - 0.1 * u, T + 0.45 * u); box(X0 + 0.18 * u, T + 0.15 * u, X1 - 0.18 * u, T + 0.38 * u, null, thin); break;
      case 'tub':
        ctx.beginPath(); ctx.roundRect(X0 + 0.12 * u, T + 0.1 * u, Lp - 0.24 * u, 0.75 * u, 0.3 * u); ctx.fillStyle = cur; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = INK; ctx.stroke();
        ctx.beginPath(); ctx.roundRect(X0 + 0.22 * u, T + 0.2 * u, Lp - 0.44 * u, 0.55 * u, 0.22 * u); ctx.lineWidth = thin; ctx.stroke(); break;
      case 'stage':
        box(X0 + 0.05 * u, T + 0.05 * u, X1 - 0.05 * u, B - 0.05 * u); grain(X0 + 0.12 * u, X1 - 0.12 * u, [0.45, 0.85, 1.25, 1.65].map(v => T + v * u).filter(y => y < B - 0.15 * u));
        line(X0 + 0.05 * u, B - 0.05 * u, X1 - 0.05 * u, B - 0.05 * u, lw * 1.8); break;
      case 'pews': {
        const gap = D >= 3;
        for (let k = 0; k < L; k++) { const x = cellX(k); if (gap) { box(x - 0.14 * u, T + 0.12 * u, x + 0.14 * u, -0.3 * u); box(x - 0.14 * u, 0.3 * u, x + 0.14 * u, B - 0.12 * u); } else box(x - 0.14 * u, T + 0.12 * u, x + 0.14 * u, B - 0.12 * u); }
        break;
      }
      case 'campsite': {
        if (paint) { const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, 0.32 * u); gr.addColorStop(0, '#ffe278'); gr.addColorStop(0.55, '#f6a854'); gr.addColorStop(1, '#cd7850'); circ(0, 0, 0.32 * u, gr, 0); }
        for (let k = 0; k < 7; k++) { const q = k / 7 * TAU; circ(Math.cos(q) * 0.32 * u, Math.sin(q) * 0.32 * u, 0.08 * u, paint ? '#a9a59c' : '#fff', thin); }
        line(-0.2 * u, -0.1 * u, 0.2 * u, 0.1 * u, lw); line(-0.2 * u, 0.1 * u, 0.2 * u, -0.1 * u, lw);
        ctx.rotate(f.rot || 0); ctx.translate(0.88 * u, 0);
        ctx.beginPath(); ctx.roundRect(-0.18 * u, -0.5 * u, 0.36 * u, 1.0 * u, 0.15 * u); ctx.fillStyle = adv ? cur : paint ? '#c89c68' : '#fff'; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = INK; ctx.stroke();
        line(-0.18 * u, -0.28 * u, 0.18 * u, -0.28 * u); break;
      }
      case 'bones':
        ctx.rotate(f.rot || 0);
        for (const [x0, y0, x1, y1] of [[0.0, -0.22, 0.32, 0.18], [-0.05, 0.14, 0.35, -0.12], [-0.28, 0.3, 0.1, 0.33]]) drawBone(ctx, x0 * u, y0 * u, x1 * u, y1 * u, 0.065 * u, { fill: paint ? '#ece2c4' : '#fff', ink: INK, lw: thin });
        drawSkull(ctx, -0.2 * u, -0.06 * u, 0.18 * u, -0.15, { fill: paint ? '#ece2c4' : '#fff', ink: INK, lw: thin });
        break;
      case 'orepile': {
        const q = makeRng((f.x * 131 + f.y * 17 + 5) >>> 0);
        for (let k = 0; k < 9; k++) { const a = k / 8 * TAU, d = k === 8 ? 0 : q.rf(0.18, 0.3), r = q.rf(0.11, 0.17); ctx.beginPath(); for (let t = 0; t < 5; t++) { const b = t / 5 * TAU + k, e = r * q.rf(0.8, 1.15); const x = (Math.cos(a) * d + Math.cos(b) * e) * u, y = (Math.sin(a) * d + Math.sin(b) * e) * u; t ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.closePath(); ctx.fillStyle = cur; ctx.fill(); ctx.lineWidth = thin * 1.4; ctx.strokeStyle = INK; ctx.stroke(); }
        break;
      }
      case 'minecart': {
        ctx.rotate(f.rot || 0); box(-0.46 * u, -0.3 * u, 0.46 * u, 0.3 * u); box(-0.38 * u, -0.22 * u, 0.38 * u, 0.22 * u, adv ? '#6b5c50' : '#fff', thin);
        if (f.full) for (const [x, y, r] of [[-0.22, -0.06, 0.12], [0.02, 0.07, 0.13], [0.22, -0.05, 0.12], [-0.06, -0.11, 0.09], [0.2, 0.12, 0.08], [-0.24, 0.12, 0.08]]) circ(x * u, y * u, r * u, adv && f.ore ? rgb(ORE_COL[f.ore]) : '#fff', thin * 1.4);
        break;
      }
      case 'hoist': {
        // Nostokuilu: musta aukko puukehyksessä, vintturi ja köysi
        box(-0.92 * u, -0.92 * u, 0.92 * u, 0.92 * u); box(-0.68 * u, -0.68 * u, 0.68 * u, 0.68 * u, '#2a2522', thin);
        box(-0.98 * u, -0.1 * u, 0.98 * u, 0.1 * u); for (let x = -0.2; x <= 0.21; x += 0.1) line(x * u, -0.1 * u, x * u, 0.1 * u, thin); circ(-0.98 * u, 0, 0.14 * u); circ(0.98 * u, 0, 0.14 * u); break;
      }
      case 'bucket': circ(0, T + 0.35 * u, 0.17 * u); circ(0, T + 0.35 * u, 0.1 * u, null, thin); break;
      case 'chest':
        box(-0.32 * u, T + 0.08 * u, 0.32 * u, T + 0.52 * u);
        line(-0.16 * u, T + 0.08 * u, -0.16 * u, T + 0.52 * u); line(0.16 * u, T + 0.08 * u, 0.16 * u, T + 0.52 * u);
        circ(0, T + 0.52 * u, 0.05 * u, INK, 0); break;
      case 'shelf':
        box(X0 + 0.06 * u, T + 0.05 * u, X1 - 0.06 * u, T + 0.36 * u);
        for (let x = X0 + 0.2 * u; x < X1 - 0.1 * u; x += 0.2 * u) line(x, T + 0.08 * u, x, T + 0.33 * u, thin * 0.8);
        break;
      case 'rack':
        box(X0 + 0.12 * u, T + 0.06 * u, X1 - 0.12 * u, T + 0.2 * u, INK, thin);
        for (let x = X0 + 0.25 * u; x < X1 - 0.15 * u; x += 0.25 * u) { line(x, T + 0.2 * u, x, T + 0.62 * u); line(x - 0.06 * u, T + 0.55 * u, x, T + 0.66 * u); line(x + 0.06 * u, T + 0.55 * u, x, T + 0.66 * u); }
        break;
      case 'barrel': for (let k = 0; k < L; k++) barrel(cellX(k), 0); break;
      case 'barrels': for (const [x, y] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) barrel(x * u, y * u, 0.38); break;
      case 'crate': for (let k = 0; k < L; k++) crate(cellX(k), 0); break;
      case 'crates': for (const [x, y] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) crate(x * u, y * u, 0.4); break;
      case 'sackpile':
        for (const [x, y, r] of [[-0.5, -0.55, 0.3], [0.45, -0.5, -0.5], [-0.55, 0.1, -0.2], [0.5, 0.15, 0.6], [-0.1, 0.6, 0.1], [0, -0.05, -0.3], [0.55, 0.62, -0.1], [-0.55, 0.65, 0.4]]) {
          ctx.beginPath(); ctx.ellipse(x * u, y * u, 0.36 * u, 0.26 * u, r, 0, TAU); ctx.fillStyle = cur; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = INK; ctx.stroke();
          ctx.beginPath(); ctx.moveTo((x - 0.08) * u, y * u); ctx.lineTo((x + 0.08) * u, y * u); ctx.lineWidth = thin; ctx.stroke();
        }
        break;
      case 'millstone':
        circ(0, 0, 0.88 * u, cur, lw * 1.4); circ(0, 0, 0.7 * u, null, thin); circ(0, 0, 0.12 * u, INK, 0);
        for (let k = 0; k < 10; k++) { const q = k / 10 * TAU; line(Math.cos(q) * 0.2 * u, Math.sin(q) * 0.2 * u, Math.cos(q + 0.35) * 0.66 * u, Math.sin(q + 0.35) * 0.66 * u); }
        break;
      case 'sacks':
        for (let k = 0; k < L; k++) for (const [ox, oy, r] of [[-0.14, 0.02, 0.5], [0.16, -0.06, -0.4]]) {
          ctx.beginPath(); ctx.ellipse(cellX(k) + ox * u, oy * u, 0.2 * u, 0.15 * u, r, 0, TAU); ctx.fillStyle = cur; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = INK; ctx.stroke();
        }
        break;
      case 'cask':
        ctx.beginPath(); ctx.roundRect(X0 + 0.1 * u, -0.32 * u, Lp - 0.2 * u, 0.64 * u, 0.28 * u); ctx.fillStyle = cur; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = INK; ctx.stroke();
        for (const x of [-0.55, -0.4, 0.4, 0.55]) line(x * u * L / 2, -0.3 * u, x * u * L / 2, 0.3 * u);
        break;
      case 'altar':
        box(X0 + 0.15 * u, T + 0.1 * u, X1 - 0.15 * u, T + 0.72 * u); box(X0 + 0.24 * u, T + 0.19 * u, X1 - 0.24 * u, T + 0.63 * u, null, thin);
        circ(X0 + 0.34 * u, T + 0.29 * u, 0.06 * u, INK, 0); circ(X1 - 0.34 * u, T + 0.29 * u, 0.06 * u, INK, 0);
        break;
      case 'throne': {
        if (L >= 3) { box(X0 + 0.1 * u, T + 0.05 * u, X1 - 0.1 * u, B - 0.1 * u); box(X0 + 0.25 * u, T + 0.05 * u, X1 - 0.25 * u, B - 0.25 * u, null, thin); }
        const s = L >= 3 ? 1 : 0.7, y0 = T + 0.15 * u;
        box(-0.38 * s * u, y0 + 0.15 * s * u, 0.38 * s * u, y0 + 0.85 * s * u);
        box(-0.46 * s * u, y0, 0.46 * s * u, y0 + 0.18 * s * u, INK, thin);
        box(-0.46 * s * u, y0 + 0.15 * s * u, -0.32 * s * u, y0 + 0.8 * s * u, cur, thin); box(0.32 * s * u, y0 + 0.15 * s * u, 0.46 * s * u, y0 + 0.8 * s * u, cur, thin);
        break;
      }
      case 'brazier': circ(0, 0, 0.3 * u); circ(0, 0, 0.14 * u, INK, 0); for (let k = 0; k < 6; k++) { const q = k / 6 * TAU; line(Math.cos(q) * 0.18 * u, Math.sin(q) * 0.18 * u, Math.cos(q) * 0.26 * u, Math.sin(q) * 0.26 * u); } break;
      case 'forge': {
        box(X0 + 0.08 * u, T + 0.05 * u, X1 - 0.08 * u, T + 0.82 * u); box(X0 + 0.25 * u, T + 0.2 * u, X1 - 0.25 * u, T + 0.62 * u, paint ? '#d9875c' : '#fff', thin);
        const r = makeRng((f.x * 73 + f.y * 151) >>> 0);
        for (let k = 0; k < 14 * L; k++) circ(X0 + (0.3 + r.f() * (L - 0.6)) * u, T + (0.25 + r.f() * 0.32) * u, 0.035 * u, INK, 0);
        break;
      }
      case 'anvil':
        ctx.beginPath(); ctx.moveTo(-0.3 * u, -0.14 * u); ctx.lineTo(0.12 * u, -0.14 * u); ctx.quadraticCurveTo(0.3 * u, -0.12 * u, 0.42 * u, 0);
        ctx.quadraticCurveTo(0.3 * u, 0.12 * u, 0.12 * u, 0.14 * u); ctx.lineTo(-0.3 * u, 0.14 * u); ctx.closePath(); ctx.fillStyle = INK; ctx.fill();
        break;
      case 'cauldron': circ(0, T + 0.45 * u, 0.33 * u, cur, lw * 1.6); circ(0, T + 0.45 * u, 0.2 * u, null, thin); break;
      case 'counter': box(X0 + 0.06 * u, T + 0.06 * u, X1 - 0.06 * u, T + 0.62 * u); grain(X0 + 0.15 * u, X1 - 0.15 * u, [T + 0.34 * u]); break;
      case 'bar':
        box(X0 + 0.06 * u, T + 0.05 * u, X1 - 0.06 * u, T + 0.28 * u);
        for (let k = 0; k < L; k += 2) barrel(cellX(k), T + 0.62 * u, 0.2);
        box(X0 + 0.06 * u, T + 1.15 * u, X1 - 0.45 * u, T + 1.72 * u); grain(X0 + 0.15 * u, X1 - 0.55 * u, [T + 1.35 * u, T + 1.52 * u]);
        break;
      case 'desk':
        box(X0 + 0.12 * u, T + 0.1 * u, X1 - 0.12 * u, T + 0.75 * u); grain(X0 + 0.2 * u, X1 - 0.2 * u, [T + 0.3 * u]);
        ctx.save(); ctx.translate(0.25 * u, T + 0.45 * u); ctx.rotate(0.2); box(-0.16 * u, -0.12 * u, 0.16 * u, 0.12 * u, '#fff', thin); ctx.restore();
        chair(0, T + 1.3 * u, 1); break;
      case 'table': case 'tableb': case 'worktable': {
        const ty = f.t === 'worktable' ? 0.35 : 0.38;
        box(X0 + 0.1 * u, -ty * u, X1 - 0.1 * u, ty * u); grain(X0 + 0.2 * u, X1 - 0.2 * u, [-0.13 * u, 0.13 * u]);
        if (f.t === 'table') for (let k = 0; k < L; k++) { chair(cellX(k), -0.95 * u, -1); chair(cellX(k), 0.95 * u, 1); }
        if (f.t === 'tableb') { box(X0 + 0.2 * u, -1.08 * u, X1 - 0.2 * u, -0.8 * u); box(X0 + 0.2 * u, 0.8 * u, X1 - 0.2 * u, 1.08 * u); }
        break;
      }
      case 'smalltable': circ(0, 0, 0.34 * u); circ(0, 0, 0.22 * u, null, thin * 0.8); for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) circ(x * 0.68 * u, y * 0.68 * u, 0.13 * u); break;
      case 'roundtable': circ(0, 0, 0.5 * u); circ(0, 0, 0.36 * u, null, thin * 0.8); for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) circ(x * 0.95 * u, y * 0.95 * u, 0.17 * u); break;
      case 'rug': {
        const x0 = X0 + 0.2 * u, x1 = X1 - 0.2 * u, y0 = T + 0.2 * u, y1 = B - 0.2 * u;
        box(x0, y0, x1, y1, cur, thin * 1.4); box(x0 + 0.16 * u, y0 + 0.16 * u, x1 - 0.16 * u, y1 - 0.16 * u, null, thin);
        ctx.save(); ctx.beginPath(); ctx.rect(x0 + 0.16 * u, y0 + 0.16 * u, x1 - x0 - 0.32 * u, y1 - y0 - 0.32 * u); ctx.clip();
        const st = 0.5 * u;
        for (let s = -(y1 - y0); s < x1 - x0 + (y1 - y0); s += st) { line(x0 + s, y0, x0 + s + (y1 - y0), y1, thin * 0.6); line(x0 + s, y1, x0 + s + (y1 - y0), y0, thin * 0.6); }
        ctx.restore();
        for (let y = y0 + 0.06 * u; y < y1; y += 0.12 * u) { line(x0, y, x0 - 0.1 * u, y, thin * 0.7); line(x1, y, x1 + 0.1 * u, y, thin * 0.7); }
        break;
      }
    }
    ctx.restore();
  }
  ctx.restore();
}

// Aluekartta: maasto, paikat ja tiet area.mjs:stä. Ei huoneita eikä seiniä; paikat ovat nimettyjä kohteita (journal).
const AREA_AMOUNTS = { none: 0, few: 0.25, some: 0.5, many: 0.85 }, AREA_COASTS = ['none', 'n', 's', 'e', 'w', ...AREA_ISLES], AREA_RIVERS = ['none', 'river'], AREA_DELTAS = ['none', 'delta'];
const AREA_SCALES = ['1mi', '2mi', '5mi', '10mi', '20mi', '2km', '5km', '10km', '20km', '50km'], AREA_GRIDS = ['none', 'hex', 'square'], AREA_NAMES = ['main', 'all', 'none'];
const areaScaleOf = f => { const s = AREA_SCALES.includes(f.areaScale) ? f.areaScale : '2mi'; return [parseInt(s), s.replace(/\d/g, '')]; };
function genArea(opt) {
  const [cols, rows] = opt.dims || SIZES[opt.size], m = makeMap(cols, rows), [cell, unit] = areaScaleOf(opt);
  // Jokaisella valinnalla on oma arpansa: yhden muuttaminen ei vaihda muita
  const roll = (key, list, n) => list.includes(opt[key]) ? opt[key] : makeRng((opt.seed ^ (0x6a09e667 + n * 0x1f35)) >>> 0).pick(list), amount = (key, n) => AREA_AMOUNTS[roll(key, Object.keys(AREA_AMOUNTS), n)];
  // Vanhassa kartassa (ei areaIsles) Satunnainen arpoo meren vain reunoille, joten se pysyy ennallaan
  const coasts = opt.areaIsles ? AREA_COASTS : AREA_COASTS.filter(v => !AREA_ISLES.includes(v) || v === opt.areaCoast);
  m.grid.fill(OUT);
  const T = m.area = areaTerrain({ seed: opt.seed, w: cols * AREA_K, h: rows * AREA_K, coast: roll('areaCoast', coasts, 1), river: roll('areaRiver', AREA_RIVERS, 2) === 'river', delta: !!opt.areaDelta && roll('areaDelta', AREA_DELTAS, 9) === 'delta', mountains: amount('areaMountains', 3), hills: amount('areaHills', 4),
    forest: amount('areaForest', 5), marsh: amount('areaMarsh', 6), settle: amount('areaSettle', 7), names: AREA_NAMES.includes(opt.areaNames) ? opt.areaNames : 'main', title: opt.areaTitle ?? opt.title, hideTitle: opt.hideTitle, cell, unit, nameSeed: opt.nameSeed || 0, renames: opt.renames?.seed === opt.seed ? opt.renames.names : null });   // vaihdetut nimet koskevat vain sitä siementä, jolle ne annettiin
  m.labels = T.places.map(p => ({ text: p.name, kind: `area_${p.kind}`, x: p.x / AREA_K, y: p.y / AREA_K, place: p }));
  return m;
}
function renderArea(m, opt, P) {
  const cv = drawArea(m.area, P / AREA_K); if (opt.colors !== false && opt.colors !== 'off') return cv;
  const g = document.createElement('canvas'); g.width = cv.width; g.height = cv.height; const x = g.getContext('2d'); x.filter = 'grayscale(1)'; x.drawImage(cv, 0, 0); return g;
}

function buildMap(opt) {
  if (opt.type === 'area') return genArea(opt);
  const m = buildMapLocal(opt);
  return opt.orient && opt.orient !== 'bottom' ? orientMap(m, opt.orient) : m;
}
function buildMapLocal(opt) {
  const [cols, rows] = opt.dims || SIZES[opt.size], m = makeMap(cols, rows);
  const rng = makeRng(opt.seed), noise = makeNoise(opt.seed * 7 + 1);
  if (sketched(opt)) genSketch(m, rng, noise, opt);
  else if (opt.type === 'dungeon') genDungeon(m, rng, opt);
  else if (opt.type === 'mixed') genMixed(m, rng, noise, opt);
  else if (opt.type === 'tower') genTower(m, rng, { ...opt, tower: opt.tower || towerShape(cols, rows, opt.seed, opt.towerShape) });
  else if (opt.type === 'ship') genShip(m, rng, { ...opt, ship: opt.ship || shipPlan(cols, rows, opt.seed) });
  else if (opt.type === 'village') genVillage(m, rng, opt);
  else if (opt.type === 'inn') genInn(m, rng, opt);
  else if (opt.type === 'mansion') genMansion(m, rng, opt);
  else if (opt.type === 'castle') genCastle(m, rng, opt);
  else if (opt.type === 'encounter') genEncounter(m, rng, opt);
  else if (opt.type === 'barrow') genBarrow(m, rng, opt);
  else if (opt.type === 'sewer') genSewer(m, rng, opt);
  else if (opt.type === 'mine') genMine(m, rng, noise, opt);
  else if (opt.type === 'city') genCity(m, rng, opt);
  else if (opt.type === 'harbor') genHarbor(m, rng, opt);
  else if (opt.type === 'temple') genTemple(m, rng, { ...opt, temple: opt.temple || templePlan(cols, rows, opt.seed, opt.templeShape) });
  else if (opt.type === 'camp') genCamp(m, rng, { ...opt, camp: opt.camp || campPlan(cols, rows, opt.seed) });
  else if (opt.type === 'fortress') genFortress(m, rng, { ...opt, fortress: opt.fortress || fortressPlan(cols, rows, opt.seed, opt.fortShape, opt.wallTowers, opt.keepShape) });
  else genCaveMap(m, rng, noise, opt);
  m.planSign = planSign(m);
  applyCondition(m, m.encRuin ? { ...opt, condition: 'ruin' } : opt);
  assignRoomKinds(m, opt);
  const regroup = settle(m, opt);
  if (opt.letters && ['village', 'harbor', 'city'].includes(opt.type) && m.houses?.length) letterLabels(m);
  nudgeLabels(m);
  if (opt.furniture !== false) furnish(m, opt);
  if (opt.furniture !== false && (m.encCave || ['cave', 'mixed', 'mine'].includes(opt.type))) caveDecor(m, opt);
  if (opt.furniture !== false && m.mine) mineCarts(m, opt);
  if (m.furniture?.length && !m.encCave) m.furniture = wornFurniture(m, m.furniture, makeRng((opt.seed ^ 0x51ab) >>> 0), makeRng((opt.seed ^ 0x1ab3) >>> 0));
  dressLand(m, opt);
  overgrow(m, opt);
  conceal(m, opt);
  regroup?.();
  rerollRooms(m, opt);
  arrangeItems(m, opt);
  addGrates(m, opt);
  clutter(m, opt);
  changeStairs(m, opt.stairChange);
  stageEncounter(m, opt);
  if (m.inhabitants === 'locals') localRoles(m, opt);
  if (startsOf(opt) !== 'none' || opt.tokens || m.setup) startSpots(m, opt);
  nightLights(m, opt);
  addFires(m, opt);
  applyDoors(m, opt);
  if ((m.cover || m.difficult) && opt.doorEdits) clearDoors(m, doorList(m).map(doorMid));
  return m;
}
// Vaikea maasto ja suojat sisätiloihin; kohtaamisella on omat asetuksensa
function clutter(m, opt) {
  if (m.bog && snowy(m)) for (const q of m.difficult ?? []) q.kind = 'slush';
  if (m.wildFree) { placeSpecial(m, opt, m.wildFree, snowy(m)); delete m.wildFree; }
  const floorAt = (x, y) => { if (!m.classify) return true; const c = m.classify(x, y); return c !== 0 && c !== M_MASONRY && c !== M_AIR && c !== M_GROUND; }, e = opt.clutEdits;
  if (!m.encounter && [opt.hazards, opt.cover].some(v => v === 'few' || v === 'many')) placeClutter(m, opt, foundryGeometryLocal(m, opt, 100), floorAt);
  arrangePieces(m, editsFit(e, m.planSign, opt.seed) ? e : null, () => foundryGeometryLocal(m, opt, 100).filter(w => w.cover === undefined), floorAt);
}

// Kalusteista osa on viety tai rikottu: kunto ja hylätty paikka
function wornFurniture(m, list, fr, ar) {
  const keep = { ruin: 0.4, siege: 0.88, worn: 0.75 }[m.condition], tomb = f => m.barrow && f.t === 'tomb';
  if (m.condition) list = list.filter(f => fr.f() < (f.t === 'rug' ? (keep ?? 0.75) * 0.6 : keep ?? 0.75) || tomb(f));
  return m.inhabitants === 'abandoned' ? list.filter(f => ar.f() < 0.45 || tomb(f)) : list;
}

// ================= Yhden huoneen noppa =================
// Kerroksen roomDice = { sign, rooms: { avain: siemen }, kinds: { avain: itse valittu käyttötarkoitus } }. Avain on huone (r<numero>) tai luolan kammio (c<ruutu>). sign on pohjan
// tunniste: jos seinät tai huoneet muuttuvat (uusi siemen, koko, tiheys…), nopat eivät enää koske mitään. Huone arvotaan vasta, kun muu
// kartta on valmis, joten muiden huoneiden sisältö, seinät, ansat ja numerot eivät muutu.
function planSign(m) {
  let h = 0x811c9dc5; const add = v => { h = Math.imul(h ^ (v + 2), 0x01000193) >>> 0; };
  for (let k = 0; k < m.grid.length; k++) { add(m.grid[k]); add(m.room[k]); }
  for (const l of m.labels) if (l.anchor) { add(l.anchor[0]); add(l.anchor[1]); }
  return h.toString(36);
}
const ROOM_FIXED = ['moored', 'roof', 'seacave', 'collapse', 'basin', 'cistern', 'shaft', 'minestair'];   // ei kalusteita, joita arpoa
// Mihin huone voi vaihtua, kun se on osa rakennuksen pohjaa. Muut tilat (kapakan sali, talli, kuori…) säilyttävät käyttönsä.
const ROOM_SWAP = {
  bedroom: ['bedroom', 'store', 'study'], store: ['store', 'bedroom', 'study'], study: ['study', 'library', 'bedroom'], library: ['library', 'study', 'commons'],
  commons: ['commons', 'library', 'dining'], dining: ['dining', 'commons', 'library'], guestroom: ['guestroom', 'dormitory', 'store'], dormitory: ['dormitory', 'guestroom', 'store'],
  guard: ['guard', 'armory', 'barracks', 'store'], armory: ['armory', 'guard', 'store'], barracks: ['barracks', 'guard', 'armory'], cellar: ['cellar', 'store'],
  chapel: ['chapel', 'vestry', 'shrine'], vestry: ['vestry', 'study', 'store'], crypt: ['crypt', 'ossuary'], ossuary: ['ossuary', 'crypt'],
  maintenance: ['maintenance', 'store', 'toolroom', 'empty'], toolroom: ['toolroom', 'store', 'smithy', 'barracks'], hut: ['hut', 'store', 'smithy', 'armory'], cabin: ['cabin', 'store', 'crew'], crew: ['crew', 'cabin', 'store'], galley: ['galley', 'store'],
};
const ROOM_SWAP_IN = {
  camp: { store: ['store', 'hut', 'smithy', 'armory'], smithy: ['smithy', 'hut', 'store'] }, mine: { store: ['store', 'toolroom', 'smithy', 'barracks'], smithy: ['smithy', 'toolroom', 'store'] },
  ship: { store: ['store', 'cabin', 'crew', 'galley'] }, sewer: { store: ['store', 'maintenance', 'empty'] }, barrow: { store: ['store'] }, temple: { store: ['store', 'vestry', 'study'] }, castle: { store: ['store', 'armory', 'bedroom', 'study'] },
};
const isCaveLabel = (m, l) => !!l.anchor && m.grid[l.anchor[1] * m.cols + l.anchor[0]] === CAVE;
// Arvottavissa oleva tila: { key, label, it, kind, cells }
function roomSpot(m, key) {
  const C = m.cols, n = Number(key.slice(1));
  if (key[0] === 'r') {
    const it = (m.roomKinds ?? []).find(q => q.r.id === n); if (!it || ROOM_FIXED.includes(it.kind)) return null;
    return { key, label: it.l ?? null, it, kind: it.kind, cells: it.cells.map(([i, j]) => j * C + i) };
  }
  const label = m.labels.find(l => isCaveLabel(m, l) && l.anchor[1] * C + l.anchor[0] === n); if (!label || ROOM_FIXED.includes(label.kind)) return null;
  // Kammio: luolan lattia numeron ympärillä siihen asti, missä toinen numero on lähempänä
  const caves = m.labels.filter(l => isCaveLabel(m, l)), seen = new Set([n]), q = [n], d2 = (k, l) => (k % C - l.anchor[0]) ** 2 + (((k / C) | 0) - l.anchor[1]) ** 2;
  for (let h = 0; h < q.length; h++) for (let d = 0; d < 4; d++) {
    const x = q[h] % C + DX4[d], y = ((q[h] / C) | 0) + DY4[d], k = y * C + x; if (!inb(m, x, y) || seen.has(k) || m.grid[k] !== CAVE) continue;
    const mine = d2(k, label); if (mine > 49 || caves.some(o => o !== label && d2(k, o) < mine)) continue; seen.add(k); q.push(k);
  }
  return { key, label, it: null, kind: label.kind, cells: q };
}
// Mitä käyttötarkoituksia huone voi saada (nykyinen mukaan lukien)
function roomPool(m, opt, s) {
  const kind = s.kind, f = s.label?.folk, who = m.inhabitants, G = FOLK[who], home = HOMES.includes(opt.type), r = s.it?.r, built = ['dungeon', 'mixed', 'tower', 'fortress'].includes(opt.type);
  if (!kind || f?.leader || f?.prisoners || r?.cell || r?.tkind === 'treasury') return [kind];
  let pool = null;
  if (G) { const own = home ? HOUSE[who] : opt.type === 'camp' ? G.camp : !r ? G.cave : r.hall || r.core ? G.halls : [...G.rooms, ...(G.guards ? ['guard'] : [])]; if (own.includes(kind)) pool = own; }
  if (!pool && r && built && !['stable', 'smithy'].includes(kind)) pool = r.core ? (kind === 'cellar' ? ['cellar', 'store'] : ['hall', 'dining', 'library'])
    : r.hall ? ['hall', 'throne', 'dining', 'shrine'] : r.shape === 'round' || r.shape === 'oct' ? ['shrine', 'library', 'guard', 'study']
    : s.cells.length <= 12 ? ['store', 'bedroom', 'shrine', 'cellar'] : m.outside === 'rock' && opt.type !== 'dungeon' && opt.type !== 'mixed' ? ['store', 'cellar', 'armory', 'guard'] : ['guard', 'barracks', 'store', 'armory', 'library', 'dining', 'bedroom', 'study', 'kitchen'];
  pool ??= ROOM_SWAP_IN[opt.type]?.[kind] ?? ROOM_SWAP[kind] ?? [kind];
  const throne = m.roomKinds?.some(q => q.kind === 'throne' && q !== s.it);
  return [...new Set([kind, ...pool])].filter(k => k === kind || !((k === 'throne' && throne) || (k === 'cell' && f?.n)));
}
// Mitä käyttötarkoituksia huoneelle voi valita itse: laajempi luettelo kuin arvonnassa
const ROOM_ANY = ['hall', 'throne', 'dining', 'kitchen', 'bedroom', 'dormitory', 'study', 'library', 'commons', 'guard', 'barracks', 'armory', 'store', 'cellar', 'loot', 'treasury', 'shrine', 'chapel', 'crypt', 'ossuary', 'smithy', 'toolroom', 'cell', 'den', 'lair', 'leader', 'empty'];
const ROOM_TOWN = ['living', 'taproom', 'guestroom', 'shop', 'office', 'warehouse', 'brewhouse', 'stable', 'mill'];
const ROOM_CHOICES = {
  ship: ['hold', 'crew', 'cabin', 'captain', 'galley', 'store', 'armory', 'guard', 'loot', 'shrine', 'cell', 'den', 'lair', 'empty'], camp: [...ROOM_ANY, 'hut', 'chief', 'stable'],
  village: [...ROOM_ANY, ...ROOM_TOWN], inn: [...ROOM_ANY, ...ROOM_TOWN], city: [...ROOM_ANY, ...ROOM_TOWN], harbor: [...ROOM_ANY, ...ROOM_TOWN, 'netshed'],
  mansion: [...ROOM_ANY, 'lord', 'living', 'stable', 'guestroom', 'brewhouse'], castle: [...ROOM_ANY, 'lord', 'living', 'stable', 'guestroom', 'brewhouse'], fortress: [...ROOM_ANY, 'lord', 'stable'],
  temple: [...ROOM_ANY, 'vestry'], barrow: [...ROOM_ANY, 'kingtomb', 'tombhall', 'antechamber'], sewer: [...ROOM_ANY, 'maintenance', 'sluice', 'smugglers'], mine: [...ROOM_ANY, 'stash'],
};
const CAVE_THINGS = {
  den: ['campsite', 'pallet', 'pallet', 'bones'], guard: ['campsite', 'crate'], loot: ['chest', 'chest', 'crate', 'barrel', 'sacks'], store: ['crate', 'crate', 'barrel', 'sacks'], leader: ['campsite', 'chest', 'chest', 'pallet'],
  lair: ['bones', 'bones', 'bones'], shrine: ['altar', 'brazier', 'brazier'], cell: ['pallet', 'bucket', 'bones'], ossuary: ['bones', 'bones', 'bones'], crypt: ['tomb', 'tomb', 'bones'], empty: [],
  stope: ['orepile', 'orepile', 'barrel'], face: ['orepile', 'bucket'], pillarhall: ['orepile', 'orepile', 'crate', 'crate', 'sacks', 'orepile'], hoisthall: ['hoist', 'crate', 'crate', 'barrel', 'sacks'], collapse: ['bones'],
};
const roomChoices = (m, opt, s) => s.it ? ROOM_CHOICES[opt.type] ?? ROOM_ANY : Object.keys(CAVE_THINGS).filter(k => !['collapse', 'hoisthall'].includes(k) && (m.mine || !['stope', 'face', 'pillarhall'].includes(k)));
const ROOM_STATE = { guard: 'watch', kitchen: 'work', smithy: 'work', toolroom: 'work', maintenance: 'work', galley: 'work', shrine: 'pray', chapel: 'pray', dining: 'eat', hall: 'eat' };
function rerollRooms(m, opt) {
  const dice = opt.roomDice; if (!dice?.rooms || dice.sign !== m.planSign) return;
  const C = m.cols, at = f => Math.floor(f.y + f.h / 2) * C + Math.floor(f.x + f.w / 2), on = opt.furniture !== false;
  for (const [key, seed] of Object.entries(dice.rooms)) {
    const s = roomSpot(m, key); if (!s) continue;
    const rng = makeRng((seed ^ 0x2c9b1) >>> 0), inside = new Set(s.cells), f = s.label?.folk;
    const re = m.rerolled ??= { base: (m.furniture ?? []).slice(), rooms: new Map() };
    if (s.it) re.rooms.set(s.it.r.id, seed);
    const rolled = rng.pick(roomPool(m, opt, s)), own = dice.kinds?.[key], kind = own && roomChoices(m, opt, s).includes(own) ? own : rolled;
    if (kind !== s.kind) {
      if (s.it) s.it.kind = kind; if (s.label) s.label.kind = kind;
      // Väki pysyy, mutta tekee huoneeseen sopivaa
      if (f?.n && !f.leader && !['undead', 'beasts'].includes(m.inhabitants) && !(f.state === 'sleep' && BED_ROOMS.includes(kind))) f.state = ROOM_STATE[kind] ?? 'idle';
    }
    if (!on) continue;
    // Muiden kalusteiden värit pysyvät, vaikka järjestys muuttuu
    if (!re.marked) { re.marked = true; [...m.furniture].sort((a, b) => (b.t === 'rug') - (a.t === 'rug')).forEach((q, k) => { q.ci = k; }); }
    const keep = q => !inside.has(at(q)) || ['minecart', 'hoist'].includes(q.t), old = m.furniture.filter(q => !keep(q)), H = m.hidden, spot = t => Math.floor(t.y) * C + Math.floor(t.x);
    m.furniture = m.furniture.filter(keep); const first = m.furniture.length;
    const boxed = (H?.treasure ?? []).filter(t => t.where !== 'cache' && old.some(q => t.x >= q.x && t.x <= q.x + q.w && t.y >= q.y && t.y <= q.y + q.h));
    const block = [...(H?.traps ?? []), ...(H?.treasure ?? []).filter(t => !boxed.includes(t))].map(spot);
    if (s.it) furnish(m, opt, { items: [s.it], rng, block }); else caveDecor(m, opt, { labels: [s.label], rng, block, own: !!kind });
    const fresh = wornFurniture(m, m.furniture.slice(first), rng, rng).map((q, k) => ({ ...q, ci: rng.ri(0, 99) + k }));
    m.furniture = [...m.furniture.slice(0, first), ...fresh];
    // Aarre seuraa uuteen arkkuun tai hautaan; jos sellaista ei ole, se jää kätköksi lattialle
    const boxes = fresh.filter(q => ['chest', 'tomb'].includes(q.t));
    for (const t of boxed) {
      const b = boxes.shift();
      if (b) { Object.assign(t, { x: b.x + b.w / 2, y: b.y + b.h / 2, where: b.t }); if (b.t === 'tomb') Object.assign(t, { loot: 'grave', locked: false, trap: null }); else if (t.loot === 'grave') t.loot = 'common'; continue; }
      const used = new Set([...block, ...fresh.filter(q => q.t !== 'rug').flatMap(q => Array.from({ length: q.w * q.h }, (_, n) => (q.y + Math.floor(n / q.w)) * C + q.x + n % q.w))]);
      const free = s.cells.filter(k => !used.has(k) && !m.wet?.[k] && !inStairs(m, k) && !(m.classify && m.grid[k] !== CAVE && [0.2, 0.8].some(a => [0.2, 0.8].some(b => [M_MASONRY, 0, M_AIR].includes(m.classify(k % C + a, ((k / C) | 0) + b))))));
      if (!free.length) { H.treasure.splice(H.treasure.indexOf(t), 1); continue; }
      const k = rng.pick(free); block.push(k); Object.assign(t, { x: k % C + 0.5, y: ((k / C) | 0) + 0.5, where: 'cache', loot: 'cache', locked: false, trap: null });
    }
  }
}
// ================= Siirretyt kalusteet =================
// Kalusteet siinä järjestyksessä ja niillä väreillä kuin kartta ne piirtää (ci = värin järjestysnumero)
function colorOrder(m) { const list = m.furniture ?? []; let fk = 0; for (const q of [...list].sort((a, b) => (b.t === 'rug') - (a.t === 'rug'))) q.ci ??= fk++; return list; }
// Mahtuuko kaluste: koko ala samaa lattiaa, ei seinässä, portailla, pylvään tai toisen kalusteen päällä. Matto voi olla muiden alla.
function itemFits(m, f, others) {
  const C = m.cols, hit = (q, a) => a.x < q.x + q.w - 0.01 && a.x + a.w > q.x + 0.01 && a.y < q.y + q.h - 0.01 && a.y + a.h > q.y + 0.01;
  if (f.t !== 'rug' && others.some(q => q !== f && q.t !== 'rug' && hit(q, f))) return false;
  if (m.stairs.some(s => hit(s, f)) || (f.t !== 'rug' && f.t !== 'pews' && (m.pillars ?? []).some(([x, y]) => hit({ x: Math.floor(x), y: Math.floor(y), w: 1, h: 1 }, f)))) return false;
  const post = new Set((m.pillars ?? []).map(([x, y]) => Math.floor(y) * C + Math.floor(x))); let room;
  const nx = Math.max(3, Math.ceil(f.w * 3)), ny = Math.max(3, Math.ceil(f.h * 3));
  for (let b = 0; b < ny; b++) for (let a = 0; a < nx; a++) {
    const x = f.x + 0.14 + (f.w - 0.28) * a / (nx - 1), y = f.y + 0.14 + (f.h - 0.28) * b / (ny - 1), i = Math.floor(x), j = Math.floor(y), k = j * C + i;
    if (!inb(m, i, j)) return false; if (post.has(k)) continue;
    if (!walkable(m.grid[k]) || (m.wet?.[k] && !m.crossings?.some(c => c.cells.some(q => q[0] === i && q[1] === j)))) return false;
    const r = m.room[k]; if (room === undefined) room = r; else if (r !== room) return false;
    if (m.classify && m.grid[k] !== CAVE) { const c = m.classify(x, y); if (c === M_MASONRY || c === 0 || c === M_AIR) return false; }
  }
  return true;
}
function arrangeItems(m, opt) {
  const e = opt.furnEdits; if (opt.furniture === false || !editsFit(e, m.planSign, opt.seed)) return;
  const base = colorOrder(m), by = new Map(base.map(f => [itemKey(f), f])), gone = new Set([...e.out, ...e.put.map(f => f.from)]), list = base.filter(f => !gone.has(itemKey(f)));
  m.beforeMoves = base; m.moves = new Map(e.out.filter(k => by.has(k)).map(k => [k, null]));
  e.put.forEach((f, n) => {
    const old = f.from && by.get(f.from); if (f.from && !old) return;   // alkuperäinen on hävinnyt, esim. huone arvottiin uudelleen
    const now = { ...f, put: n }; if (itemFits(m, now, list)) { list.push(now); if (old) m.moves.set(f.from, now); } else if (old) list.push(old);
  });
  // Arkussa tai haudassa oleva aarre kulkee mukana ja katoaa poistetun mukana
  if (m.hidden?.treasure) m.hidden.treasure = m.hidden.treasure.filter(t => { if (t.where === 'cache') return true;
    for (const [k, to] of m.moves) { const f = by.get(k); if (f.t !== t.where || t.x < f.x || t.x > f.x + f.w || t.y < f.y || t.y > f.y + f.h) continue; if (!to) return false; t.x = to.x + to.w / 2; t.y = to.y + to.h / 2; const c = Math.floor(t.y) * m.cols + Math.floor(t.x), l = m.room[c] >= 0 ? m.labels.findIndex(q => q.anchor && m.room[q.anchor[1] * m.cols + q.anchor[0]] === m.room[c]) : -1; if (l >= 0) t.label = l; break; }
    return true; });
  m.furniture = list;
}
// Editorin työkalut: piste ja kalusteet kartan omassa asennossa (satama voi olla käännetty)
const planOf = m => m.orientOf?.m ?? m;
function planPoint(m, x, y) {
  const q = m.orientOf, C = planOf(m).cols, R = planOf(m).rows;
  return !q ? [x, y] : q.X.side === 'top' ? [C - x, R - y] : q.X.side === 'left' ? [y, R - x] : q.X.side === 'right' ? [C - y, x] : [x, y];
}
function itemAt(m, x, y) { const on = colorOrder(planOf(m)).filter(f => x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h); return on.filter(f => f.t !== 'rug').pop() ?? pieceAt(planOf(m), x, y) ?? on.pop() ?? null; }
// Valittu tai raahattava kaluste esikatselun päällä; ok = mahtuuko paikalle
function drawItemMark(ctx, m, f, P, { ghost = false, ok = true, color = true } = {}) {
  ctx.save(); if (m.orientOf) ctx.transform(...m.orientOf.X.canvas(P));
  if (f.link !== undefined && ghost) { ctx.globalAlpha = 0.85; drawStairs(ctx, f, P); ctx.globalAlpha = 1; ghost = false; }
  if (f.ck) {   // suoja tai maastolaikku: merkitään sen ruudut
    const M = { ...planOf(m), cover: [f], difficult: [f], looseOut: null }, draw = f.ck[0] === 'c' ? drawCover : drawDifficult, on = new Set(f.cells.map(String));
    if (ghost) { ctx.globalAlpha = 0.85; if (color) draw(ctx, M, P, true); draw(ctx, M, P); ctx.globalAlpha = 1; }
    ctx.fillStyle = ok ? 'rgba(214,120,20,0.18)' : 'rgba(200,20,20,0.35)'; ctx.strokeStyle = ok ? 'rgba(200,90,10,0.95)' : 'rgba(190,10,10,0.95)'; ctx.lineWidth = Math.max(2, P * 0.1); ctx.beginPath();
    for (const [i, j] of f.cells) { ctx.fillRect(i * P, j * P, P, P); for (const [a, b, x0, y0, x1, y1] of [[1, 0, 1, 0, 1, 1], [-1, 0, 0, 0, 0, 1], [0, 1, 0, 1, 1, 1], [0, -1, 0, 0, 1, 0]]) if (!on.has(`${i + a},${j + b}`)) { ctx.moveTo((i + x0) * P, (j + y0) * P); ctx.lineTo((i + x1) * P, (j + y1) * P); } }
    ctx.stroke(); ctx.restore(); return;
  }
  if (ghost) { ctx.globalAlpha = 0.85; drawFurniture(ctx, { furniture: [f] }, P, color, color); ctx.globalAlpha = 1; }
  ctx.fillStyle = ok ? 'rgba(214,120,20,0.18)' : 'rgba(200,20,20,0.35)'; ctx.strokeStyle = ok ? 'rgba(200,90,10,0.95)' : 'rgba(190,10,10,0.95)'; ctx.lineWidth = Math.max(2, P * 0.1);
  ctx.fillRect(f.x * P, f.y * P, f.w * P, f.h * P); ctx.strokeRect(f.x * P, f.y * P, f.w * P, f.h * P); ctx.restore();
}

// ================= Ovien muokkaus =================
// Tehdään aivan viimeisenä, joten väki, valot ja kalusteet pysyvät paikoillaan. m.plugs = umpeen muuratut oviaukot, m.doorsGone = poistetut ovet.
const isDoorway = o => o.kind === 'door' || o.kind === 'gate';
const doorList = m => [...m.doors, ...m.openings.filter(isDoorway)];
const doorMid = d => d.rx !== undefined ? [d.rx + 0.5 + d.dx * 0.5, d.ry + 0.5 + d.dy * 0.5] : [d.x, d.y];
// Pääportin toinen puolisko: pariovia muutetaan yhdessä
const doorTwin = (m, d) => d.gate ? m.doors.find(q => q !== d && q.gate && q.dx === d.dx && q.dy === d.dy && Math.abs(q.rx - d.rx) + Math.abs(q.ry - d.ry) === 1) : null;
const doorPair = (m, d) => [d, doorTwin(m, d)].filter(Boolean);
// Ruudut, joiden kautta aukon keskilinja kulkee
function throughCells(m, o) {
  const out = []; for (let s = -o.hd - 0.5; s <= o.hd + 0.5; s += 0.1) { const i = Math.floor(o.x + o.nx * s), j = Math.floor(o.y + o.ny * s), k = j * m.cols + i; if (inb(m, i, j) && out.at(-1) !== k) out.push(k); } return out;
}
const setBlocked = (m, a, b, on) => { for (const q of [a + '|' + b, b + '|' + a]) on ? m.blocked.add(q) : m.blocked.delete(q); };
function wallUp(m, d) {
  const C = m.cols;
  if (d.rx !== undefined) {
    m.doors = m.doors.filter(q => q !== d); setBlocked(m, d.ry * C + d.rx, (d.ry + d.dy) * C + d.rx + d.dx, true);
    if (!d.partition) return void (m.plugs ??= []).push({ rx: d.rx, ry: d.ry, dx: d.dx, dy: d.dy, type: 'secret' });
    const x = d.rx + (d.dx > 0 ? 1 : 0), y = d.ry + (d.dy > 0 ? 1 : 0); m.edges.push(d.dx ? [x, d.ry, x, d.ry + 1] : [d.rx, y, d.rx + 1, y]); return;
  }
  m.openings = m.openings.filter(q => q !== d); const on = throughCells(m, d);
  on.forEach((k, n) => { if (m.grid[k] === OUT && m.classify?.(k % C + 0.5, Math.floor(k / C) + 0.5) === M_MASONRY) m.grid[k] = WALL; if (n && walkable(m.grid[k]) && walkable(m.grid[on[n - 1]])) setBlocked(m, k, on[n - 1], true); });
  for (const o of m.openings) if (isDoorway(o) && Math.hypot(o.x - d.x, o.y - d.y) < 4) openPassage(m, o);
}
// Kuvaan piirrettävät väliseinät: salaoven kohta on samaa viivaa kuin seinä sen kummallakin puolella, joten paksuus ei voi erota
export function innerWalls(m) {
  const out = m.edges.map(e => [...e]);
  for (const d of m.doors) { if (!d.partition || d.type !== 'secret') continue;
    const v = d.dx !== 0, L = v ? Math.max(d.rx, d.rx + d.dx) : Math.max(d.ry, d.ry + d.dy); let lo = v ? d.ry : d.rx, hi = lo + 1;
    for (let n = out.length - 1; n >= 0; n--) { const [x0, y0, x1, y1] = out[n]; if (v ? x0 !== L || x1 !== L : y0 !== L || y1 !== L) continue;
      const a = v ? Math.min(y0, y1) : Math.min(x0, x1), b = v ? Math.max(y0, y1) : Math.max(x0, x1); if (b < lo - 0.01 || a > hi + 0.01) continue;
      lo = Math.min(lo, a); hi = Math.max(hi, b); out.splice(n, 1); n = out.length; }
    out.push(v ? [L, lo, L, hi] : [lo, L, hi, L]); }
  return out;
}
// Väliseinän pala ruutujen a ja b välissä: seinän indeksi m.edges:issä tai -1
function edgeAt(m, d) {
  const L = d.dx ? d.rx + 1 : d.ry + 1, c = (d.dx ? d.ry : d.rx) + 0.5;
  return m.edges.findIndex(([x0, y0, x1, y1]) => d.dx ? Math.abs(x0 - L) < 0.01 && Math.abs(x1 - L) < 0.01 && Math.min(y0, y1) < c && Math.max(y0, y1) > c : Math.abs(y0 - L) < 0.01 && Math.abs(y1 - L) < 0.01 && Math.min(x0, x1) < c && Math.max(x0, x1) > c);
}
// Puhkaisee oven paikan seinään; null, jos paikka ei enää kelpaa (esim. kunto on muuttunut)
function cutDoor(m, b) {
  const C = m.cols;
  if (b.rx !== undefined) {
    const d = { ...b, type: 'door', own: true }, a = b.ry * C + b.rx;
    if (!inb(m, b.rx, b.ry) || !inb(m, b.rx + b.dx, b.ry + b.dy) || !walkable(m.grid[a])) return null;
    if (b.partition) {
      const n = edgeAt(m, b); if (n < 0) return null; const [x0, y0, x1, y1] = m.edges[n], lo = b.dx ? b.ry : b.rx;
      const ends = b.dx ? [Math.min(y0, y1), Math.max(y0, y1)] : [Math.min(x0, x1), Math.max(x0, x1)], bits = [[ends[0], lo], [lo + 1, ends[1]]].filter(([p, q]) => q - p > 0.05);
      m.edges.splice(n, 1, ...bits.map(([p, q]) => b.dx ? [x0, p, x0, q] : [p, y0, q, y0])); setBlocked(m, a, a + b.dx + b.dy * C, false); m.doors.push(d); return d;
    }
    const cells = Array.from({ length: b.len }, (_, n) => [b.rx + b.dx * (n + 1), b.ry + b.dy * (n + 1)]), end = [b.rx + b.dx * (b.len + 1), b.ry + b.dy * (b.len + 1)];
    if (m.classify || !cells.every(([i, j]) => inb(m, i, j) && m.grid[j * C + i] === ROCK) || !inb(m, ...end) || !walkable(m.grid[end[1] * C + end[0]])) return null;
    for (const [i, j] of cells) m.grid[j * C + i] = BUILT; m.doors.push(d); return d;
  }
  if (!m.classify || m.classify(b.x, b.y) !== M_MASONRY) return null;
  const o = { ...b, kind: 'door', own: true }, near = q => Math.hypot(q.x - o.x, q.y - o.y) < q.hw + o.hw + 0.15, panes = m.openings.filter(q => !isDoorway(q) && near(q));
  m.openings = m.openings.filter(q => !panes.includes(q)); m.openings.push(o); openPassage(m, o);
  if (m.glow) m.glow = m.glow.filter(l => !(l.kind === 'window' && Math.hypot(l.x - o.x, l.y - o.y) < o.hd + 1.2 && panes.length));
  const on = throughCells(m, o); on.forEach((k, n) => { if (n) setBlocked(m, k, on[n - 1], false); });
  return o;
}
function applyDoors(m, opt) {
  const e = opt.doorEdits; if (!doorsFit(e, m.planSign, opt.seed)) return;
  const by = new Map(doorList(m).map(d => [doorKey(d), d])); m.doorsGone = [];
  for (const k of e.out) { const d = by.get(k); if (!d) continue; for (const q of doorPair(m, d)) { by.delete(doorKey(q)); wallUp(m, q); } m.doorsGone.push(d); }
  for (const b of e.put) { if (by.has(doorKey(b))) continue; const d = cutDoor(m, b); if (!d) continue; by.set(doorKey(d), d);
    // Uuden oven kohdalla ollut soihtu siirtyy oven viereen
    const mid = doorMid(d), t = d.rx !== undefined ? [d.dy ? 1 : 0, d.dx ? 1 : 0] : [-d.ny, d.nx];
    for (const [x, y] of d.len ? [mid, [mid[0] + d.dx * d.len, mid[1] + d.dy * d.len]] : [mid]) for (const l of [...(m.lights ?? []), ...(m.glow ?? []), ...(m.fires ?? []).filter(f => f.wall)]) { const u = l.x - x, v = l.y - y, a = u * t[0] + v * t[1]; if (Math.hypot(u, v) >= 1 || Math.abs(a) >= 0.8) continue;
      const room = m.room[Math.floor(l.y) * m.cols + Math.floor(l.x)], to = (a < 0 ? [-0.9, 0.9] : [0.9, -0.9]).map(q => [l.x + t[0] * (q - a), l.y + t[1] * (q - a)]).find(([i, j]) => inb(m, Math.floor(i), Math.floor(j)) && m.room[Math.floor(j) * m.cols + Math.floor(i)] === room && walkable(m.grid[Math.floor(j) * m.cols + Math.floor(i)])); if (to) [l.x, l.y] = to; } }
  for (const [k, s] of Object.entries(e.set)) { const d = by.get(k); if (!d) continue;
    for (const q of doorPair(m, d)) { q.was = doorKind(q); if (s.type) setKind(q, s.type); if (s.look) q.look = s.look; if (s.turn) q.turn = s.turn; } }
  if (m.hidden && m.hidden.keys >= 0 && !doorList(m).some(d => d.locked)) m.hidden.keys = -1;
}
function doorAt(m, x, y) {
  const M = planOf(m); let best = null, far = 1.1;
  for (const d of doorList(M)) { const [a, b] = doorMid(d), q = Math.hypot(a - x, b - y) - Math.max(0, (d.hw ?? 0.5) - 0.5); if (q < far) { far = q; best = d; } }
  return best && doorTwin(M, best) && doorKey(doorTwin(M, best)) < doorKey(best) ? doorTwin(M, best) : best;
}
const doorByKey = (m, key) => doorList(planOf(m)).find(d => doorKey(d) === key) ?? null;
// Oven kahden puolen ruudut
function doorSides(m, d) {
  const C = m.cols; if (d.rx !== undefined) { const n = d.own && d.len ? d.len + 1 : 1; return [[d.ry * C + d.rx], [(d.ry + d.dy * n) * C + d.rx + d.dx * n]]; }
  return [-1, 1].map(s => [0.55, 0.9, 1.3].map(q => [Math.floor(d.x + d.nx * s * (d.hd + q)), Math.floor(d.y + d.ny * s * (d.hd + q))]).filter(([i, j]) => inb(m, i, j) && walkable(m.grid[j * C + i])).map(([i, j]) => j * C + i));
}
// Pääseekö token oven yhdeltä puolelta toiselle suorin askelin Foundryn seinillä (ovet auki)? near = vain oven vierestä
function doorWalk(map, opt, d, near = false) {
  const m = planOf(map), C = m.cols, R = m.rows, [A, B] = doorSides(m, d), [x0, y0] = doorMid(d), H = new Map(), o = (ax, ay, bx, by, cx, cy) => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)), reach = 2.3 + (d.hd ?? 0) + (d.len ?? 0);
  for (const w of foundryGeometryLocal(m, opt, 100)) { if (['door', 'secret', 'grate', 'bush'].includes(w.type)) continue; const c = w.c;
    for (let j = Math.floor(Math.min(c[1], c[3]) / 100) - 1; j <= Math.max(c[1], c[3]) / 100; j++) for (let i = Math.floor(Math.min(c[0], c[2]) / 100) - 1; i <= Math.max(c[0], c[2]) / 100; i++) { const k = j * C + i; if (!H.has(k)) H.set(k, []); H.get(k).push(c); } }
  const free = (k, dx, dy) => { const x = k % C * 100 + 50, y = Math.floor(k / C) * 100 + 50, W = [...(H.get(k) ?? []), ...(H.get(k + dx + dy * C) ?? [])];
    return [-3, 3].every(e => { const a = [x + e * Math.abs(dy), y + e * Math.abs(dx)], b = [a[0] + dx * 100, a[1] + dy * 100]; return !W.some(c => o(...a, ...b, c[0], c[1]) * o(...a, ...b, c[2], c[3]) <= 0 && o(c[0], c[1], c[2], c[3], ...a) * o(c[0], c[1], c[2], c[3], ...b) <= 0); }); };
  const seen = new Set(A), goal = new Set(B), q = [...A];
  for (const k of q) { if (goal.has(k)) return true; const i = k % C, j = Math.floor(k / C);
    for (let n = 0; n < 4; n++) { const a = i + DX4[n], b = j + DY4[n], t = b * C + a; if (!inb(m, a, b) || seen.has(t) || !walkable(m.grid[t]) || (near && Math.hypot(a + 0.5 - x0, b + 0.5 - y0) > reach) || !free(k, DX4[n], DY4[n])) continue; seen.add(t); q.push(t); } }
  return false;
}
// Paikka uudelle ovelle kohdan (x, y) lähellä: { d, back } (back = poistettu ovi palaa) tai null
function doorSpot(map, x, y) {
  const m = planOf(map), C = m.cols, all = doorList(m), got = [];
  const gone = (m.doorsGone ?? []).map(d => [Math.hypot(doorMid(d)[0] - x, doorMid(d)[1] - y), d]).sort((a, b) => a[0] - b[0])[0]; if (gone && gone[0] < 0.9) return { d: gone[1], back: true };
  const wet = (i, j) => (m.wet?.[j * C + i] && !m.crossings?.some(c => c.cells.some(q => q[0] === i && q[1] === j))) || m.isWater?.(i + 0.5, j + 0.5) || m.streamDist?.(i + 0.5, j + 0.5) < 0.2;
  const full = (i, j) => { const u = i + 0.5, v = j + 0.5, hit = f => u > f.x && u < f.x + f.w && v > f.y && v < f.y + f.h; return m.stairs.some(hit) || (m.furniture ?? []).some(f => f.t !== 'rug' && hit(f)) || (m.pillars ?? []).some(([a, b]) => Math.floor(a) === i && Math.floor(b) === j); };
  const solid = (u, v) => { const c = m.classify?.(u, v); return c === M_MASONRY || c === 0 || c === M_AIR; };
  const stand = (i, j) => inb(m, i, j) && walkable(m.grid[j * C + i]) && !wet(i, j) && !full(i, j) && !(m.classify && solid(i + 0.5, j + 0.5));
  for (let j = Math.floor(y) - 2; j <= y + 2; j++) for (let i = Math.floor(x) - 2; i <= x + 2; i++) for (let n = 0; n < 4; n++) {
    const dx = DX4[n], dy = DY4[n], far = Math.hypot(i + 0.5 + dx / 2 - x, j + 0.5 + dy / 2 - y); if (far > 1.1 || !stand(i, j)) continue;
    const k = j * C + i, t = k + dx + dy * C;
    if (dx + dy > 0 && stand(i + dx, j + dy) && m.blocked.has(k + '|' + t)) { const d = { rx: i, ry: j, dx, dy, partition: true }; if (edgeAt(m, d) >= 0) got.push([far, d]); continue; }
    // Kallioon: lyhyt käytävä huoneesta seuraavaan tilaan; sivuilla pitää olla kalliota
    const r = m.rooms[m.room[k]]; if (m.classify || m.grid[k] !== BUILT || !r || r.corridor || r.shape !== 'rect') continue;
    for (let len = 0; len <= 8; len++) { const a = i + dx * (len + 1), b = j + dy * (len + 1); if (!inb(m, a, b)) break; const q = b * C + a;
      if (m.grid[q] === ROCK) { if (get(m, a + dy, b + dx) !== ROCK || get(m, a - dy, b - dx) !== ROCK || a < 1 || b < 1 || a >= C - 1 || b >= m.rows - 1) break; continue; }
      const z = m.rooms[m.room[q]]; if (len && stand(a, b) && !(z && !z.corridor && z.shape !== 'rect')) got.push([far, { rx: i, ry: j, dx, dy, len }]); break; }
  }
  if (m.classify) {
    // Muuri kohdan läheltä: ohuin suunta on seinän normaali; suorassa seinässä ovi asettuu ruudun keskelle
    const scan = (u, v, nx, ny) => { const at = s => m.classify(u + nx * s, v + ny * s) === M_MASONRY; let s0 = null; for (let s = 0; s <= 0.7 && s0 === null; s += 0.05) { if (at(s)) s0 = s; else if (at(-s)) s0 = -s; } if (s0 === null) return null;
      let a = s0, b = s0; while (a > -4 && at(a - 0.05)) a -= 0.05; while (b < 4 && at(b + 0.05)) b += 0.05; return { t: b - a + 0.05, mid: (a + b) / 2 }; };
    let best = null;
    for (let q = 0; q < 16; q++) { const a = q * Math.PI / 16, straight = q % 8 === 0, nx = q === 8 ? 0 : Math.cos(a), ny = q === 0 ? 0 : Math.sin(a), u = straight && ny ? Math.floor(x) + 0.5 : x, v = straight && nx ? Math.floor(y) + 0.5 : y, w = scan(u, v, nx, ny); if (!w || w.t > 2.6) continue; const cost = w.t + (straight ? 0 : 0.06); if (best && cost >= best.cost) continue;
      // Nurkassa seinä ei jatku samanlaisena kohdan kummallakin puolella
      if (![-0.5, 0.5].every(s => { const z = scan(u - ny * s, v + nx * s, nx, ny); return z && Math.abs(z.mid - w.mid) < 0.25 && Math.abs(z.t - w.t) < 0.4; })) continue; if (!best || cost < best.cost) best = { cost, straight, nx, ny, t: w.t, x: u + nx * w.mid, y: v + ny * w.mid, far: Math.abs(w.mid) }; }
    if (best) {
      const out = s => m.classify(best.x + best.nx * s * (best.t / 2 + 0.6), best.y + best.ny * s * (best.t / 2 + 0.6)) === M_GROUND; if (out(-1) && !out(1)) { best.nx = -best.nx || 0; best.ny = -best.ny || 0; }
      const d = { x: best.x, y: best.y, nx: best.nx, ny: best.ny, hw: 0.5, hd: best.t / 2 + 0.2 }, ends = doorSides(m, d).map(s => s.map(k => [k % C, Math.floor(k / C)]));
      if (!best.straight) for (const hw of [0.5, 0.66, 0.78]) { d.hw = hw; if (laneOpen(d, best.t / 2)) break; }
      if (ends.every(s => s.length && s.some(c => stand(...c)) && !full(...s[0]) && !wet(...s[0]))) got.push([best.far, d]);
    }
  }
  got.sort((a, b) => a[0] - b[0]);
  for (const [, d] of got) { const [u, v] = doorMid(d); if (!all.some(q => { const [a, b] = doorMid(q); return Math.hypot(a - u, b - v) < (q.hw ?? 0.5) + (d.hw ?? 0.5) - 0.05; })) return { d: { ...d, ...(d.rx !== undefined ? { type: 'door' } : { kind: 'door' }) } }; }
  return null;
}
// Valittu tai lisättävä ovi esikatselun päällä
function drawDoorMark(ctx, map, d, P, ghost = false) {
  const m = planOf(map); ctx.save(); if (map.orientOf) ctx.transform(...map.orientOf.X.canvas(P));
  ctx.fillStyle = ghost ? 'rgba(40,140,60,0.35)' : 'rgba(214,120,20,0.28)'; ctx.strokeStyle = ghost ? 'rgba(20,110,40,0.95)' : 'rgba(200,90,10,0.95)'; ctx.lineWidth = Math.max(2, P * 0.08);
  for (const q of doorPair(m, d)) { const [x, y] = doorMid(q), [nx, ny] = q.rx !== undefined ? [q.dx, q.dy] : [q.nx, q.ny], hw = (q.hw ?? 0.5) + 0.06, hd = q.rx !== undefined ? 0.35 : Math.max(0.35, q.hd - 0.1);
    ctx.save(); ctx.translate(x * P, y * P); ctx.rotate(Math.atan2(ny, nx)); ctx.fillRect(-hd * P, -hw * P, hd * 2 * P, hw * 2 * P); ctx.strokeRect(-hd * P, -hw * P, hd * 2 * P, hw * 2 * P); if (ghost && q.len) { ctx.fillRect(0.35 * P, -0.5 * P, (q.len + 0.15) * P, P); } ctx.restore(); }
  ctx.restore();
}

const inStairs = (m, k) => { const x = k % m.cols, y = (k / m.cols) | 0; return m.stairs.some(s => x >= s.x - 1 && x <= s.x + s.w && y >= s.y - 1 && y <= s.y + s.h); };
// Editorin huonevalinta: tila kartan kohdassa (ruutuina näkyvällä kartalla) ja sen korostus
function roomAtPoint(m, x, y) {
  if (m.area || m.encounter) return null;
  const M = planOf(m), C = M.cols, R = M.rows, [u, v] = planPoint(m, x, y);
  const i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i >= C || j >= R) return null;
  const k = j * C + i; if (M.room[k] >= 0) return roomSpot(M, `r${M.room[k]}`);
  if (M.grid[k] !== CAVE) return null;
  for (const l of M.labels) if (isCaveLabel(M, l) && Math.hypot(l.anchor[0] - i, l.anchor[1] - j) <= 7.1) { const s = roomSpot(M, `c${l.anchor[1] * C + l.anchor[0]}`); if (s?.cells.includes(k)) return s; }
  return null;
}
const roomByKey = (m, key) => roomSpot(m.orientOf?.m ?? m, key);
function drawRoomMark(ctx, m, s, P) {
  const q = m.orientOf, C = (q?.m ?? m).cols, on = new Set(s.cells);
  ctx.save(); if (q) ctx.transform(...q.X.canvas(P));
  ctx.fillStyle = 'rgba(214,120,20,0.16)'; ctx.strokeStyle = 'rgba(200,90,10,0.95)'; ctx.lineWidth = Math.max(2, P * 0.14); ctx.lineCap = 'round'; ctx.beginPath();
  for (const k of s.cells) { const x = k % C, y = (k / C) | 0; ctx.fillRect(x * P, y * P, P, P);
    for (const [dk, a, b, c, d] of [[-C, 0, 0, 1, 0], [C, 0, 1, 1, 1], [-1, 0, 0, 0, 1], [1, 1, 0, 1, 1]]) if (!on.has(k + dk)) { ctx.moveTo((x + a) * P, (y + b) * P); ctx.lineTo((x + c) * P, (y + d) * P); } }
  ctx.stroke(); ctx.restore();
}

// Rautaristikot: sellien ovet, linnan ja linnoituksen portit (laskuristikko) ja noin joka kymmenes luolaston muu ovi.
// Oma satunnaisuus ja pelkkä merkintä oveen: seinät, huoneet ja kulku eivät muutu.
function addGrates(m, opt) {
  const C = m.cols, rng = makeRng((opt.seed ^ 0x64a7e) >>> 0), idAt = (x, y) => inb(m, Math.floor(x), Math.floor(y)) ? m.room[Math.floor(y) * C + Math.floor(x)] : -1;
  const cells = new Set((m.roomKinds ?? []).filter(it => it.kind === 'cell').map(it => it.r.id)), some = ['dungeon', 'mixed'].includes(opt.type);
  for (const d of m.doors) {
    if (d.type !== 'door' || d.gate) continue;
    const lucky = some && rng.f() < 0.1;
    if (lucky || cells.has(idAt(d.rx, d.ry)) || cells.has(idAt(d.rx + d.dx, d.ry + d.dy))) d.grate = true;
  }
  for (const o of m.openings) {
    if (o.kind === 'gate') { if (['castle', 'fortress'].includes(opt.type)) o.grate = true; }
    else if (o.kind === 'door' && !o.broken && [-1, 1].some(s => cells.has(idAt(o.x + o.nx * s * (o.hd + 0.55), o.y + o.ny * s * (o.hd + 0.55))))) o.grate = true;
  }
}

// ================= Yön valot =================
// m.outLit = ulkona olevat lyhdyt ja soihdut (indeksit m.lights:iin), jotka sammutetaan päiväksi. m.glow = illan ja yön lisävalot:
// ikkunoista lankeava valo, kynttilät pöydillä ja lisälyhdyt ovilla ja kaduilla. Oma satunnaisuus: muu kartta ei muutu.
const GLOW_MAX = [32, 4];   // pääkerros, muut kerrokset
function nightLights(m, opt) {
  const C = m.cols, R = m.rows, at = (x, y) => Math.floor(y) * C + Math.floor(x), inMap = (x, y) => x > 0.5 && y > 0.5 && x < C - 0.5 && y < R - 0.5;
  if (opt.outside === 'ground' && !underground({ floors: [opt] })) m.outLit = (m.lights ?? []).flatMap((l, k) => {
    if (!['lantern', 'torch'].includes(l.kind) || m.room[at(l.x, l.y)] >= 0 || (m.houses ?? []).some(h => l.x > h.x && l.x < h.x + h.w && l.y > h.y && l.y < h.y + h.h)) return [];
    return [k];
  });
  const time = timeOf(opt), who = m.inhabitants;
  if (time === 'day' || ['abandoned', 'undead', 'beasts'].includes(who) || m.condition === 'ruin' || m.encounter || m.barrow) return;
  const rng = makeRng((opt.seed ^ 0x6109) >>> 0), night = time === 'night', main = (opt.floorLevel ?? 0) === 0, glow = [], max = GLOW_MAX[main ? 0 : 1];
  const near = (x, y, r) => [...(m.lights ?? []), ...glow].some(l => ['lantern', 'torch', 'bonfire'].includes(l.kind) && Math.hypot(l.x - x, l.y - y) < r);
  const houses = m.houses?.length ? m.houses : [{ x: 0, y: 0, w: C, h: R, all: true }];
  const inside = (h, x, y, r = 0.8) => x > h.x - r && x < h.x + h.w + r && y > h.y - r && y < h.y + h.h + r;
  const out = (x, y) => inMap(x, y) && outdoorCell(m, at(x, y));
  if (main && opt.outside === 'ground' && !underground({ floors: [opt] })) {
    // Kapakan ovella on aina lyhty
    for (const h of houses) if (h.tavern) for (const o of m.openings) if (o.kind === 'door' && inside(h, o.x, o.y)) {
      const s = out(o.x + o.nx * 1.2, o.y + o.ny * 1.2) ? 1 : out(o.x - o.nx * 1.2, o.y - o.ny * 1.2) ? -1 : 0; if (!s) continue;
      const x = o.x + o.nx * s * (o.hd + 0.25) - o.ny * 0.85, y = o.y + o.ny * s * (o.hd + 0.25) + o.nx * 0.85;
      if (inMap(x, y) && !near(x, y, 4)) { glow.push({ kind: 'lantern', x, y }); break; }
    }
    // Katulyhdyt
    if (['city', 'harbor'].includes(opt.type)) for (const q of m.roads ?? []) {
      let run = 6, side = 1;
      for (let i = 0; i + 1 < q.pts.length; i++) { const [ax, ay] = q.pts[i], [bx, by] = q.pts[i + 1], L = Math.hypot(bx - ax, by - ay); if (!L) continue;
        for (let d = 0; d < L; d += 0.5) { run += 0.5; if (run < 13) continue;
          const ux = (bx - ax) / L, uy = (by - ay) / L, r = Math.max(0.4, q.hw - 0.35), x = ax + ux * d - uy * r * side, y = ay + uy * d + ux * r * side;
          if (glow.length < max / 3 && out(x, y) && !near(x, y, 9)) { glow.push({ kind: 'lantern', x, y }); run = 0; side = -side; } } }
    }
    // Ikkunat: yksi taloa kohti, kapakassa ja suurissa rakennuksissa useampi
    const wins = m.openings.filter(o => o.kind === 'window').map(o => { const s = out(o.x + o.nx * 1.1, o.y + o.ny * 1.1) ? 1 : out(o.x - o.nx * 1.1, o.y - o.ny * 1.1) ? -1 : 0; return s && { x: o.x + o.nx * s * (o.hd + 0.12), y: o.y + o.ny * s * (o.hd + 0.12), nx: o.nx * s, ny: o.ny * s }; }).filter(Boolean);
    const order = houses.map(h => ({ h, r: h.tavern ? -1 : rng.f(), lit: rng.f() })).sort((a, b) => a.r - b.r);
    for (const { h, lit } of order) {
      if (!h.tavern && !h.all && lit > (night ? (m.houses.length < 5 ? 0.6 : 0.2) : 0.85)) continue;
      const list = shuffled(rng, wins.filter(w => h.all || inside(h, w.x, w.y))), got = [];
      const want = h.tavern || h.all || h.w * h.h > 150 ? (night && !h.tavern ? 2 : 4) : 1;
      for (const w of list) { if (got.length >= want || glow.length >= max) break; if (got.some(q => Math.hypot(q.x - w.x, q.y - w.y) < 4)) continue; got.push(w); glow.push({ kind: 'window', ...w }); }
    }
  }
  // Kynttilät pöydillä huoneissa, joissa ei ole muuta valoa
  const TABLES = ['table', 'tableb', 'smalltable', 'roundtable', 'desk'], done = new Set();
  // Uudelleen arvotun huoneen kynttilä arvotaan erikseen, jotta muiden huoneiden valot eivät muutu
  const candles = (list, skip, dice) => { let n = glow.length; for (const f of list) {
    if (n >= max) break;
    const x = f.x + f.w / 2, y = f.y + f.h / 2, id = m.room[at(x, y)]; if (!TABLES.includes(f.t) || id < 0 || done.has(id)) continue;
    done.add(id); if ((m.lights ?? []).some(l => m.room[at(l.x, l.y)] === id) || dice(id) > (night ? 0.3 : 0.8)) continue;
    const to = m.moves?.has(itemKey(f)) ? m.moves.get(itemKey(f)) : f;   // siirretyn pöydän kynttilä kulkee mukana
    n++; if (to && !skip?.has(id)) { const [cx, cy] = furnSpot(to); glow.push({ kind: 'candle', x: cx, y: cy }); }
  } };
  if (!underground({ floors: [opt] })) {
    const re = m.rerolled, orig = m.beforeMoves ?? m.furniture ?? []; candles(re?.base ?? orig, re?.rooms, () => rng.f());
    if (re) { for (const id of re.rooms.keys()) done.delete(id); candles(orig.filter(f => re.rooms.has(m.room[at(f.x + f.w / 2, f.y + f.h / 2)])), null, id => makeRng((re.rooms.get(id) ^ 0x6109) >>> 0).f()); }
  }
  if (glow.length) m.glow = glow;
}
// ================= Tulet, seinäsoihdut ja pöytävalot =================
// m.fires = [{ kind, x, y, off, wall: [nx, ny] | table }]: valot, joita m.lights ja m.glow eivät kata. Jokaisella nuotiolla, tulisijalla, soihdulla ja
// kynttilällä on valo; off = sammunut (scenessä piilotettu valo, jonka pelinjohtaja voi sytyttää). Palaa, kun paikalla on väkeä.
// Valo on aina tasan merkkinsä kohdalla. Muurien soihdulla on pidempi varsi (gap), jotta valo jää kaarevallakin seinällä Foundryn seinän oikealle puolelle.
// Oma satunnaisuus huonetta kohti: muu kartta ei muutu, ja huoneen noppa vaihtaa vain oman huoneensa valot.
// Kohta, johon kalusteen pöytälevy tai tulipesä oikeasti piirtyy (drawFurniture): pöydän ruuduissa on myös tuoli tai tyhjää
function furnSpot(f) {
  const d = f.d, hz = f.w >= f.h, a = d !== undefined ? Math.atan2(DX4[d], -DY4[d]) : hz ? 0 : Math.PI / 2;
  const along = d !== undefined ? DX4[d] === 0 : hz, L = along ? f.w : f.h, T = -(along ? f.h : f.w) / 2;
  const [u, v] = f.t === 'desk' ? [L > 1 ? -0.4 : -0.2, T + 0.43] : f.t === 'counter' ? [0, T + 0.34] : f.t === 'forge' ? [0, T + 0.41] : f.t === 'cauldron' ? [0, T + 0.45] : [0, 0];
  return [f.x + f.w / 2 + u * Math.cos(a) - v * Math.sin(a), f.y + f.h / 2 + u * Math.sin(a) + v * Math.cos(a)];
}
const FIRE_FURN = { campsite: 'bonfire', brazier: 'brazier', forge: 'hearth', hearth: 'hearth', oven: 'hearth', stove: 'hearth', cauldron: 'hearth' };
const FIRE_FEAT = { campfire: 'bonfire', beacon: 'bonfire', firepit: 'hearth', hearth: 'hearth', torch: 'torch', lantern: 'lantern' };
const TORCH_TYPES = ['dungeon', 'mixed', 'mine', 'sewer', 'barrow', 'tower', 'fortress', 'castle', 'temple'], HOME_TYPES = ['tower', 'fortress', 'village', 'camp', 'harbor', 'temple', 'city', 'mansion', 'castle', 'ship', 'inn'];
const NO_TORCH = ['roof', 'stable', 'collapse', 'moored', 'deck'];
// Valot scenen luonnissa: auto = väen ja vuorokaudenajan mukaan, all = kaikki palavat, none = kaikki sammuksissa. Ennen asetus oli ruksi (true/false).
const lightMode = o => ['all', 'none'].includes(o.lightsOn) ? o.lightsOn : o.lightsOn === false ? 'none' : 'auto';
function addFires(m, opt) {
  placeFires(m, opt); const mode = lightMode(opt); if (mode !== 'auto') for (const f of m.fires) f.off = mode === 'none';
}
function placeFires(m, opt) {
  const C = m.cols, R = m.rows, at = (x, y) => Math.floor(y) * C + Math.floor(x), roomAt = (x, y) => m.room[at(x, y)] ?? -1, fires = m.fires = [];
  const who = m.inhabitants, dead = ['abandoned', 'undead', 'beasts'].includes(who), under = underground({ floors: [opt] }) || (opt.floorLevel ?? 0) < 0 || opt.part === 'cellar' || !!m.barrow || !!m.encCave, day = timeOf(opt) === 'day', ruin = m.condition === 'ruin';
  const spots = dead ? [] : [...m.labels, ...(m.bands ?? [])].filter(l => l.folk && (l.folk.n > 0 || l.folk.leader) && !['cover', 'behind'].includes(l.band)), home = !who && !ruin && HOME_TYPES.includes(opt.type);
  const busy = new Set(spots.filter(l => !l.band).map(l => roomAt(l.anchor[0] + 0.5, l.anchor[1] + 0.5)).filter(id => id >= 0));
  const people = (x, y) => { if (home) return true; const id = roomAt(x, y); return id >= 0 ? busy.has(id) : spots.some(l => Math.hypot(l.x - x, l.y - y) < 8); };
  const all = () => [...(m.lights ?? []), ...fires], near = (x, y, r) => all().some(l => Math.hypot(l.x - x, l.y - y) < r);
  const burning = id => [...(m.lights ?? []), ...fires.filter(f => !f.off)].some(l => roomAt(l.x, l.y) === id);
  // Alttarin ja käytävän valo hiilipannuun, jos sellainen on aivan vieressä
  const pans = (m.furniture ?? []).filter(f => f.t === 'brazier').map(furnSpot), held = new Set();
  const lamps = (m.features ?? []).filter(f => FIRE_FEAT[f.kind]);
  if (pans.length) m.lights = (m.lights ?? []).map(l => { if (lamps.some(q => Math.hypot(q.x - l.x, q.y - l.y) < 0.7)) return l;
    let k = -1, best = 1.3; pans.forEach(([x, y], i) => { const d = Math.hypot(x - l.x, y - l.y); if (d < best && !held.has(i) && roomAt(x, y) === roomAt(l.x, l.y)) { best = d; k = i; } });
    if (k < 0) return l; held.add(k); return { ...l, x: pans[k][0], y: pans[k][1] }; });
  // 1) Kartalla jo olevat tulet: palavat myös päivällä, jos joku kokkaa tai kuivaa varusteitaan. Ulkolyhdyt ja -soihdut vain pimeällä.
  for (const f of m.features ?? []) { const kind = FIRE_FEAT[f.kind]; if (!kind) continue;
    const s = f.kind === 'hearth' ? 0.25 : 0, x = f.x - (f.nx ?? 0) * s, y = f.y - (f.ny ?? 0) * s; if (near(x, y, 1.2)) continue;
    const lamp = kind === 'torch' || kind === 'lantern'; fires.push({ kind, x, y, off: lamp ? !((under || !day) && (people(x, y) || (spots.length > 0 && roomAt(x, y) < 0))) : !people(x, y) }); }
  for (const f of m.furniture ?? []) { const kind = FIRE_FURN[f.t]; if (!kind) continue; const [x, y] = furnSpot(f); if (!near(x, y, 0.9)) fires.push({ kind, x, y, off: !people(x, y) }); }
  if (opt.furniture === false) return;
  // 2) Seinäsoihdut rakennettuihin huoneisiin, joissa ei ole muuta tulta
  const full = new Set(); for (const f of m.furniture ?? []) if (f.t !== 'rug') for (let j = Math.floor(f.y); j < f.y + f.h; j++) for (let i = Math.floor(f.x); i < f.x + f.w; i++) full.add(j * C + i);
  for (const s of m.stairs ?? []) for (let j = Math.floor(s.y); j < s.y + s.h; j++) for (let i = Math.floor(s.x); i < s.x + s.w; i++) full.add(j * C + i);
  for (const [x, y] of m.pillars ?? []) full.add(at(x, y));
  const kindOf = new Map(m.labels.map(l => [roomAt(l.anchor[0] + 0.5, l.anchor[1] + 0.5), l.kind])), solid = (x, y) => { const c = m.classify(x, y); return c === M_MASONRY || c === 0; };
  // Seinän paikka ruudusta suuntaan d: etäisyys suoraan seinään tai null
  const wallAt = (r, i, j, d) => { const dx = DX4[d], dy = DY4[d], x = i + 0.5, y = j + 0.5;
    if (!m.classify) { const a = i + dx, b = j + dy; if (a < 0 || b < 0 || a >= C || b >= R || m.grid[b * C + a] !== 0) return null;
      return r.shape === 'rect' || !r.shape || Math.abs(dx ? y - r.y - r.h / 2 : x - r.x - r.w / 2) < 1 ? 0.5 : null; }
    const hit = o => { for (let t = 0.05; t < 1.1; t += 0.05) if (solid(x + dx * t + dy * o, y + dy * t + dx * o)) return t; return null; };
    const t = hit(0), a = hit(-0.3), b = hit(0.3); return t != null && t > 0.3 && a != null && b != null && Math.abs(a - b) < 0.3 ? t : null; };
  // Suora seinä myös vähän kauempana sivuilla? Kaarevan seinän Foundry-seinä on murtoviiva, joten soihtu tarvitsee pidemmän varren
  const flat = (i, j, d, t) => !m.classify || [-0.9, -0.6, 0.6, 0.9].every(o => { const x = i + 0.5 + DX4[d] * t + DY4[d] * o, y = j + 0.5 + DY4[d] * t + DX4[d] * o; return solid(x + DX4[d] * 0.06, y + DY4[d] * 0.06) && !solid(x - DX4[d] * 0.12, y - DY4[d] * 0.12); });
  const clear = (x, y) => !m.doors.some(d => Math.hypot(d.rx + 0.5 + d.dx / 2 - x, d.ry + 0.5 + d.dy / 2 - y) < 1.2) && !m.openings.some(o => Math.hypot(o.x - x, o.y - y) < (o.hw ?? 0.5) + 0.7);
  if (TORCH_TYPES.includes(opt.type) || (under && opt.type !== 'ship')) for (const r of m.rooms) {
    if (!(r.cells?.length >= 6) || r.corridor || NO_TORCH.includes(kindOf.get(r.id)) || (r.cells.length < 70 && all().some(l => roomAt(l.x, l.y) === r.id))) continue;
    const rng = makeRng((opt.seed ^ Math.imul(r.id + 1, 0x9e3779b1) ^ 0x70c4) >>> 0), want = clamp(Math.round(r.cells.length / 40), 1, 4), got = [];
    for (const [i, j] of shuffled(rng, r.cells)) { if (got.length >= want) break; const k = j * C + i; if (full.has(k) || m.wet?.[k] || m.sewWater?.[k] || m.room[k] !== r.id) continue;
      const x0 = i + 0.5, y0 = j + 0.5; if (got.some(q => Math.hypot(q[0] - x0, q[1] - y0) < 5) || near(x0, y0, 4)) continue;
      for (const d of shuffled(rng, [0, 1, 2, 3])) { const t = wallAt(r, i, j, d); if (t == null) continue; const gap = !m.classify ? 0.28 : flat(i, j, d, t) ? 0.36 : 0.6, x = x0 + DX4[d] * (t - gap), y = y0 + DY4[d] * (t - gap); if (roomAt(x, y) !== r.id || !clear(x0 + DX4[d] * t, y0 + DY4[d] * t)) continue; got.push([x, y, -DX4[d], -DY4[d], gap]); break; } }
    for (const [x, y, nx, ny, gap] of got) fires.push({ kind: 'torch', x, y, wall: [nx, ny], gap, off: !((under || !day || ruin) && people(x, y)) });
  }
  // 3) Kynttilä tai lyhty huoneen pöydälle. Maan päällä illan kynttilät ovat jo m.glow:ssa; muut odottavat sammuksissa.
  const done = new Set((m.glow ?? []).filter(l => l.kind === 'candle').map(l => roomAt(l.x, l.y)));
  for (const list of [['table', 'tableb', 'smalltable', 'roundtable', 'desk'], ['worktable', 'counter']]) for (const f of m.furniture ?? []) {
    const id = roomAt(f.x + f.w / 2, f.y + f.h / 2), [x, y] = furnSpot(f); if (!list.includes(f.t) || id < 0 || done.has(id) || near(x, y, 0.6)) continue;
    const kind = list.includes('desk') ? 'candle' : 'lantern'; done.add(id);
    fires.push({ kind, x, y, table: true, off: !((under || (!day && (ruin || kind === 'lantern'))) && people(x, y) && !burning(id)) });
  }
}
// Irralliset kalusteet (loose.mjs): lattian sävy esineen alla, jotta tile näyttää samalta kuin kartan kuvaan piirretty esine
function looseTint(m, opt, i, j) {
  const cm = colorMode(opt); if (!cm) return { name: 'ink', col: null };
  const inR = r => i + 0.5 > r.x0 && i + 0.5 < r.x1 && j + 0.5 > r.y0 && j + 0.5 < r.y1;
  const tex = opt.type === 'ship' || (m.woodRects ?? []).some(inR) ? 'plank' : TEX_OF[(m.roomKinds ?? []).find(r => r.cells.some(c => c[0] === i && c[1] === j))?.kind] ?? (m.grid[j * m.cols + i] === CAVE ? 'cave' : 'floor');
  const col = cm === 'simple' ? PAL_BASE[TINT_OF[tex] ?? tex] : ADV_BASE[tex === 'diamond' ? 'tile' : tex]; return { name: `${cm}-${tex}`, col: (col ?? PAL_BASE.floor).map(v => Math.round(v * (cm === 'simple' ? 1 : 0.95))) };
}
// Yksi esine omaksi läpinäkyväksi kuvakseen; seinän puoli ylhäällä, reunoilla LOOSE_PAD ruutua tyhjää
const LOOSE_PAD = 0.15;
function renderLoose(q, P, opt) {
  if (q.raft) { const cv = document.createElement('canvas'), W = q.w + LOOSE_PAD * 2, H = q.h + LOOSE_PAD * 2; cv.width = Math.round(W * P); cv.height = Math.round(H * P); const x = cv.getContext('2d'), f = { ...q.f, x: W / 2, y: H / 2, a: 0 }; if (!colorMode(opt)) { drawRaft(x, f, P); return cv; } const ink = document.createElement('canvas'); ink.width = cv.width; ink.height = cv.height; drawRaft(ink.getContext('2d'), f, P); drawRaft(x, f, P, true); x.globalCompositeOperation = 'multiply'; x.drawImage(ink, 0, 0); return cv; }
  if (q.cover) return coverPicture(q.f, q.w + LOOSE_PAD * 2, q.h + LOOSE_PAD * 2, P, !!colorMode(opt));
  const W = Math.round((q.w + LOOSE_PAD * 2) * P), H = Math.round((q.h + LOOSE_PAD * 2) * P), cv = document.createElement('canvas'); cv.width = W; cv.height = H; const ctx = cv.getContext('2d'), cm = colorMode(opt);
  const m = { features: [], lights: [], furniture: [{ t: q.f.t, x: LOOSE_PAD, y: LOOSE_PAD, w: q.w, h: q.h, ci: 0, cx: q.hue ?? 0, cy: 0, ...(q.facing ? { d: 3 } : {}) }], fires: q.lamp ? [{ kind: q.lamp.kind, table: true, x: W / P / 2 + q.lamp.dx, y: H / P / 2 + q.lamp.dy }] : [] };
  drawFurniture(ctx, m, P, cm === 'advanced', !!cm); drawFires(ctx, m, P, !!cm); return q.tint ? tintCanvas(cv, q.tint) : cv;
}

// Seinäsoihdut ja pöytävalot musteella; paint = myös värit
function drawFires(ctx, m, P, paint) {
  const ring = Math.max(0.8, P * 0.035);
  const flame = (x, y, s) => { ctx.beginPath(); ctx.moveTo(x, y - s * 1.5); ctx.quadraticCurveTo(x + s * 1.3, y - s * 0.1, x, y + s * 0.8); ctx.quadraticCurveTo(x - s * 1.3, y - s * 0.1, x, y - s * 1.5); ctx.fillStyle = paint ? '#ffb347' : '#fff'; ctx.fill(); ctx.stroke(); };
  // Keltainen kehä merkin takana, jotta valon paikka erottuu
  const halo = (x, y, r) => { if (!paint) return; const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(255,232,120,1)'); g.addColorStop(0.55, 'rgba(255,224,110,0.6)'); g.addColorStop(1, 'rgba(255,220,110,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); };
  ctx.save(); ctx.strokeStyle = INK; ctx.lineJoin = ctx.lineCap = 'round';
  // Myös valot, joilla ei ole kartalla omaa esinettä, saavat lyhdyn
  const marks = [...m.features.filter(f => FIRE_FEAT[f.kind]), ...(m.furniture ?? []).filter(f => FIRE_FURN[f.t]).map(f => { const [x, y] = furnSpot(f); return { x, y }; })];
  const bare = (m.lights ?? []).filter(l => !marks.some(q => Math.hypot(q.x - l.x, q.y - l.y) < 0.7)).map(l => ({ kind: 'lantern', x: l.x, y: l.y }));
  for (const f of [...m.features, ...(m.glow ?? []), ...bare]) if (['torch', 'lantern'].includes(f.kind)) {
    const x = f.x * P, y = f.y * P; halo(x, y, P * 0.45); ctx.lineWidth = Math.max(1, P * 0.06);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, P * 0.17, 0, TAU); ctx.fill(); ctx.stroke(); ctx.lineWidth = ring; flame(x, y + P * 0.03, P * 0.09);
  }
  for (const f of [...(m.fires ?? []), ...(m.glow ?? []).filter(l => l.kind === 'candle')]) {
    if (m.looseOut?.lamps.has(f)) continue;
    const x = f.x * P, y = f.y * P;
    if (f.wall) { const [nx, ny] = f.wall; halo(x, y, P * 0.5); ctx.lineWidth = Math.max(1, P * 0.1); ctx.beginPath(); ctx.moveTo(x - nx * P * f.gap, y - ny * P * f.gap); ctx.lineTo(x, y); ctx.stroke();
      ctx.lineWidth = ring; flame(x, y + P * 0.06, P * 0.19); }
    else if (f.table || f.kind === 'candle') { halo(x, y, P * 0.45); ctx.lineWidth = ring; ctx.beginPath(); if (f.kind === 'lantern') ctx.rect(x - P * 0.18, y - P * 0.18, P * 0.36, P * 0.36); else ctx.arc(x, y, P * 0.18, 0, TAU); ctx.fillStyle = paint ? (f.kind === 'lantern' ? '#b9b3a6' : '#f4ecd2') : '#fff'; ctx.fill(); ctx.stroke(); flame(x, y + P * 0.03, P * 0.1); }
  }
  ctx.restore();
}
// Kaikki valot: off = sammutettu päiväksi tai ilman väkeä
const allLights = (m, opt) => [...(m.lights ?? []).map((l, k) => ({ ...l, off: timeOf(opt) === 'day' && !!m.outLit?.includes(k) })), ...(m.glow ?? []), ...(m.fires ?? [])];

// ================= Vuodenaika ja maasto =================
// m.land = { season, terrain } vain, kun poiketaan kesästä ja vihreästä maasta: silloin puut saavat muodon (t.look) ja maahan tulee
// kiviä, lammikoita, kaislaa tai kaktuksia (m.scatter). Koristeita vain: eivät estä liikkumista. Rakennukset ja tiet eivät muutu.
const SEASONS = ['spring', 'summer', 'autumn', 'winter'], TERRAINS = ['green', 'marsh', 'mountain', 'desert'];
// Satunnainen maasto ja vuodenaika arvotaan perussiemenestä (yksikerroksisessa kerroksen siemenestä), jotta kaikki kerrokset saavat saman.
const seasonChoice = d => d.season === 'random' ? 'random' : landOf(d).season;
const terrainChoice = d => d.terrain === 'random' ? 'random' : landOf(d).terrain;
const landOf = opt => ({ season: opt.season === 'random' ? makeRng(((opt.zoneSeed ?? opt.stairSeed ?? opt.seed) ^ 0x3b9d1) >>> 0).pick(SEASONS) : SEASONS.includes(opt.season) ? opt.season : 'summer', terrain: opt.terrain === 'random' ? makeRng(((opt.zoneSeed ?? opt.stairSeed ?? opt.seed) ^ 0x7e44a) >>> 0).pick(TERRAINS) : TERRAINS.includes(opt.terrain) ? opt.terrain : 'green' });
// Talvella joki, lampi, vallihauta ja kaupungin joki jäätyvät. Virtaavan joen keskelle jää sula railo: lead = [[x, y, puolileveys], ...] pätkinä.
// Meri ja maanalaiset vedet eivät jäädy.
function freeze(m) {
  const st = m.stream, rv = m.iceRiver; if (!st && !rv) return null;
  const pts = st ? st.pts : rv.pts, hw = st ? st.hw : rv.hw, lead = [];
  if (!(st && (st.lake || m.moat)) && hw >= 0.8) {
    let run = [], t = pts[0][0] * 0.7 + pts[0][1] * 1.3;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], L = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(L / 0.15));
      for (let k = 0; k < n; k++) {
        t += L / n; const x = ax + (bx - ax) * k / n, y = ay + (by - ay) * k / n, w = hw * (0.2 + 0.13 * Math.sin(t * 0.45) + 0.06 * Math.sin(t * 1.7 + 2));
        if (w < hw * 0.1 || rv?.skip?.(x, y) || (m.ford && m.crossing && Math.hypot(x - m.crossing[0], y - m.crossing[1]) < hw + 2)) { if (run.length > 6) lead.push(run); run = []; } else run.push([x, y, w]);
      }
    }
    if (run.length > 6) lead.push(run);
  }
  return { lead };
}
const inLead = (m, x, y) => m.ice.lead.some(r => r.some(([a, b, w]) => Math.hypot(a - x, b - y) < w));
// Railon muoto: päällekkäisiä ympyröitä, yhtenä täyttönä
function leadPath(ctx, m, P, grow = 0) { ctx.beginPath(); for (const r of m.ice.lead) for (const [x, y, w] of r) { ctx.moveTo((x + w + grow) * P, y * P); ctx.arc(x * P, y * P, (w + grow) * P, 0, TAU); } }
// Jään halkeamat: murtoviivoja haaroineen
function iceCracks(ctx, P, rng, spots, inside) {
  ctx.lineWidth = Math.max(0.6, P * 0.022); ctx.beginPath();
  const walk = (x, y, a, n) => { ctx.moveTo(x * P, y * P); for (let k = 0; k < n; k++) { a += rng.rf(-0.7, 0.7); const l = rng.rf(0.15, 0.4); x += Math.cos(a) * l; y += Math.sin(a) * l; if (!inside(x, y)) return; ctx.lineTo(x * P, y * P); if (k && rng.f() < 0.3) { walk(x, y, a + (rng.f() < 0.5 ? 0.9 : -0.9), n - k - 1); ctx.moveTo(x * P, y * P); } } };
  for (const [x, y] of spots) if (inside(x, y)) walk(x, y, rng.rf(0, TAU), rng.ri(2, 5));
  ctx.stroke();
}
function dressLand(m, opt) {
  const L = landOf(opt); if (L.season === 'summer' && L.terrain === 'green') return;
  let open = 0; for (let k = 0; k < m.grid.length; k++) if (m.grid[k] === OUT) open++;
  if (!open || m.ship || m.outside === 'water') return;
  m.land = L;
  const C = m.cols, R = m.rows, rng = makeRng((opt.seed ^ 0x1a2d5) >>> 0), winter = L.season === 'winter' && L.terrain !== 'desert';
  const h = t => { const v = Math.sin(t.x * 127.1 + t.y * 311.7) * 43758.5453; return v - Math.floor(v); };
  // Aavikolla, vuorilla ja suolla on harvempi puusto
  const keep = { green: 1, marsh: 0.75, mountain: 0.7, desert: 0.22 }[L.terrain];
  if (keep < 1 && m.trees) m.trees = m.trees.filter(t => t.fruit || t.keep || h(t) < keep);
  for (const t of m.trees ?? []) { const v = h({ x: t.y, y: t.x }); t.look = t.dead ? 'bare' : L.terrain === 'desert' ? 'palm' : L.terrain === 'mountain' && !t.fruit ? 'fir' : winter || (L.terrain === 'marsh' && v < 0.35 && !t.fruit) ? 'bare' : 'broad'; }
  if (winter) m.ice = freeze(m);
  if (L.terrain === 'green' || m.outside !== 'ground') return;
  const S = m.scatter = [], roads = m.roads ?? [];
  const free = (x, y, r) => {
    for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
      const u = x + a * (r + 0.25), v = y + b * (r + 0.25), k = Math.floor(v) * C + Math.floor(u);
      if (u < 0 || v < 0 || u >= C || v >= R || m.grid[k] !== OUT || m.wet?.[k] || (m.classify && m.classify(u, v) !== M_GROUND)) return false;
    }
    if (roads.some(q => polyDist(q.pts, x, y) < q.hw + r + 0.3) || (m.stream && polyDist(m.stream.pts, x, y) < m.stream.hw + r + 0.3)) return false;
    if (m.road) { const dx = x - m.road.x, dy = y - m.road.y, a = dx * m.road.dx + dy * m.road.dy; if (a > -1 && Math.abs(dx * m.road.dy - dy * m.road.dx) < m.road.hw + r + 0.3) return false; }
    if ((m.fields ?? []).some(f => x > f.x - r && x < f.x + f.w + r && y > f.y - r && y < f.y + f.h + r) || m.features.some(f => Math.hypot(f.x - x, f.y - y) < r + (f.r ? f.r + 0.4 : 1.2 + (f.w ?? 0) / 2))) return false;
    if (m.rubble.some(b => Math.hypot(b.x - x, b.y - y) < r + b.r + 0.3)) return false;
    return !(m.trees ?? []).some(t => Math.hypot(t.x - x, t.y - y) < r + t.r * 0.8) && !S.some(q => Math.hypot(q.x - x, q.y - y) < r + q.r + 0.3) && !m.stairs.some(q => x > q.x - r - 0.3 && x < q.x + q.w + r + 0.3 && y > q.y - r - 0.3 && y < q.y + q.h + r + 0.3);
  };
  const sow = (kind, per, r0, r1) => { const want = Math.round(open / per); for (let n = 0, t = 0; n < want && t < want * 8; t++) { const x = rng.rf(0.5, C - 0.5), y = rng.rf(0.5, R - 0.5), r = rng.rf(r0, r1); if (free(x, y, r)) { S.push({ kind, x, y, r, s: rng.ri(1, 1e9) }); n++; } } };
  if (L.terrain === 'marsh') { sow('pool', 45, 0.7, 1.7); sow('reed', 16, 0.2, 0.35); }
  else if (L.terrain === 'mountain') { sow('rock', 60, 0.55, 1.1); sow('rock', 35, 0.2, 0.45); }
  else { sow('dune', 90, 0.9, 1.6); sow('rock', 110, 0.25, 0.6); sow('cactus', 90, 0.25, 0.4); }
}
const scatterShape = (q, n = 9) => { const r = makeRng(q.s), ph = r.f() * TAU, pts = []; for (let k = 0; k < n; k++) { const a = ph + k / n * TAU, d = q.r * r.rf(0.74, 1); pts.push([q.x + Math.cos(a) * d, q.y + Math.sin(a) * d * (q.kind === 'pool' ? 0.75 : 0.9)]); } return pts; };
function scatterPath(ctx, q, P) {
  const p = scatterShape(q, q.kind === 'pool' ? 9 : 7); ctx.beginPath();
  if (q.kind === 'pool') { const mid = (a, b) => [(a[0] + b[0]) / 2 * P, (a[1] + b[1]) / 2 * P]; ctx.moveTo(...mid(p[p.length - 1], p[0])); p.forEach((a, k) => ctx.quadraticCurveTo(a[0] * P, a[1] * P, ...mid(a, p[(k + 1) % p.length]))); }
  else p.forEach(([x, y], k) => k ? ctx.lineTo(x * P, y * P) : ctx.moveTo(x * P, y * P));
  ctx.closePath();
}
function drawScatter(ctx, m, P) {
  ctx.save(); ctx.strokeStyle = INK; ctx.lineCap = ctx.lineJoin = 'round';
  for (const q of m.scatter) {
    const x = q.x * P, y = q.y * P, r = q.r * P, rg = makeRng(q.s ^ 0x55);
    ctx.lineWidth = Math.max(0.9, P * 0.04);
    if (q.kind === 'pool') { scatterPath(ctx, q, P); ctx.stroke(); ctx.lineWidth = Math.max(0.6, P * 0.022); ctx.beginPath(); for (let k = snowy(m) ? 2 : 0; k < 2; k++) { const a = x + rg.rf(-0.35, 0.1) * r, b = y + rg.rf(-0.3, 0.3) * r; ctx.moveTo(a, b); ctx.lineTo(a + r * 0.35, b); } ctx.stroke(); }
    else if (q.kind === 'rock') { scatterPath(ctx, q, P); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke(); const p = scatterShape(q, 7); ctx.lineWidth = Math.max(0.6, P * 0.025); ctx.beginPath(); ctx.moveTo(p[1][0] * P, p[1][1] * P); ctx.lineTo(x, y); ctx.lineTo(p[4][0] * P, p[4][1] * P); ctx.moveTo(x, y); ctx.lineTo(p[6][0] * P, p[6][1] * P); ctx.stroke(); }
    else if (q.kind === 'reed') { ctx.lineWidth = Math.max(0.7, P * 0.03); ctx.beginPath(); for (let k = -2; k <= 2; k++) { ctx.moveTo(x + k * r * 0.25, y + r * 0.6); ctx.quadraticCurveTo(x + k * r * 0.3, y, x + k * r * 0.6, y - r * (1.1 - Math.abs(k) * 0.2)); } ctx.stroke(); }
    else if (q.kind === 'cactus') { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke(); ctx.lineWidth = Math.max(0.6, P * 0.025); ctx.beginPath(); for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; ctx.moveTo(x + Math.cos(a) * r * 0.25, y + Math.sin(a) * r * 0.25); ctx.lineTo(x + Math.cos(a) * r * 1.25, y + Math.sin(a) * r * 1.25); } ctx.stroke(); }
    else { ctx.lineWidth = Math.max(0.6, P * 0.025); ctx.beginPath(); for (let k = 0; k < 3; k++) { const b = y + (k - 1) * r * 0.32, w = r * (1 - k * 0.2); ctx.moveTo(x - w, b); ctx.bezierCurveTo(x - w * 0.4, b - r * 0.28, x + w * 0.3, b + r * 0.12, x + w, b - r * 0.08); } ctx.stroke(); }
  }
  ctx.restore();
}
// Puun ääriviiva: kuusi piikikäs, palmu lehdistä, lehdetön vain oksat (ei täyttöä)
function firPath(ctx, t, P, f = 1) { const r = makeRng(t.s), n = 11, ph = r.f() * TAU; ctx.beginPath(); for (let k = 0; k < n * 2; k++) { const a = ph + k / (n * 2) * TAU, d = t.r * f * (k & 1 ? 0.68 : 1) * P; k ? ctx.lineTo(t.x * P + Math.cos(a) * d, t.y * P + Math.sin(a) * d) : ctx.moveTo(t.x * P + Math.cos(a) * d, t.y * P + Math.sin(a) * d); } ctx.closePath(); }
function palmPath(ctx, t, P) {
  const r = makeRng(t.s), n = 7, ph = r.f() * TAU; ctx.beginPath();
  for (let k = 0; k < n; k++) { const a = ph + k / n * TAU, L = t.r * r.rf(0.85, 1) * P, w = 0.34, x = t.x * P, y = t.y * P; ctx.moveTo(x, y); ctx.quadraticCurveTo(x + Math.cos(a - w) * L * 0.6, y + Math.sin(a - w) * L * 0.6, x + Math.cos(a) * L, y + Math.sin(a) * L); ctx.quadraticCurveTo(x + Math.cos(a + w) * L * 0.6, y + Math.sin(a + w) * L * 0.6, x, y); }
}
function drawTreeLook(ctx, t, P) {
  const x = t.x * P, y = t.y * P, r = makeRng(t.s); ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.045); ctx.fillStyle = '#fff';
  if (t.look === 'fir') { firPath(ctx, t, P); ctx.fill(); ctx.stroke(); ctx.lineWidth = Math.max(0.7, P * 0.028); firPath(ctx, t, P, 0.55); ctx.stroke(); }
  else if (t.look === 'palm') { palmPath(ctx, t, P); ctx.fill('nonzero'); ctx.stroke(); }
  else { // lehdetön
    const n = r.ri(5, 7), ph = r.f() * TAU;
    for (let k = 0; k < n; k++) { const a = ph + k / n * TAU + r.rf(-0.2, 0.2), L = t.r * r.rf(0.75, 1) * P, bx = x + Math.cos(a) * L * 0.5, by = y + Math.sin(a) * L * 0.5;
      ctx.lineWidth = Math.max(1.1, P * 0.07); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(bx, by); ctx.stroke();
      ctx.lineWidth = Math.max(0.7, P * 0.032); ctx.beginPath(); for (const s of [-0.5, 0, 0.45]) { const e = a + s + r.rf(-0.12, 0.12), l = L * (s ? 0.42 : 0.5); ctx.moveTo(bx, by); ctx.lineTo(bx + Math.cos(e) * l, by + Math.sin(e) * l); } ctx.stroke(); }
  }
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(x, y, trunkR(t) * 0.75 * P, 0, TAU); ctx.fill();
}

// ================= Renderöijä (mustetyyli) =================
const INK = '#1a1816', INK_RGB = [26, 24, 22];

// Etäisyysmuunnos (chamfer). Yksikkö = 1/3 px. diag 4 ≈ euklidinen, diag 3 = suorakulmaiset kulmat.
function chamfer(mask, W, H, want, diag) {
  const D = new Uint16Array(W * H), INF = 65000;
  for (let i = 0; i < D.length; i++) D[i] = mask[i] === want ? 0 : INF;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; let d = D[i]; if (d === 0) continue;
    if (x > 0) d = Math.min(d, D[i - 1] + 3);
    if (y > 0) { d = Math.min(d, D[i - W] + 3); if (x > 0) d = Math.min(d, D[i - W - 1] + diag); if (x < W - 1) d = Math.min(d, D[i - W + 1] + diag); }
    D[i] = d > INF ? INF : d;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; let d = D[i]; if (d === 0) continue;
    if (x < W - 1) d = Math.min(d, D[i + 1] + 3);
    if (y < H - 1) { d = Math.min(d, D[i + W] + 3); if (x < W - 1) d = Math.min(d, D[i + W + 1] + diag); if (x > 0) d = Math.min(d, D[i + W - 1] + diag); }
    D[i] = d > INF ? INF : d;
  }
  return D;
}

let WORD_SINK = null;
function render(m, opt, P) {
  if (m.area) return renderArea(m, opt, P);
  if (m.orientOf) {
    const { m: L, X } = m.orientOf; WORD_SINK = [];
    let lc; try { lc = renderLocal(L, { ...opt, numbers: false, frame: false }, P); } finally { var words = WORD_SINK; WORD_SINK = null; }
    const W = m.cols * P, H = m.rows * P, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d'); ctx.setTransform(...X.canvas(P)); ctx.drawImage(lc, 0, 0); ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const [s, x, y] of words) { const [wx, wy] = X.p(x, y); stairWord(ctx, s, wx * P, wy * P, P); }
    drawOverlays(ctx, m, opt, P, W, H, m.rows);
    return cv;
  }
  return renderLocal(m, opt, P);
}
function renderLocal(m, opt, P) {
  const C = m.cols, R = m.rows, W = C * P, H = R * P, g = m.grid;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const noise = makeNoise((opt.seed ^ 0x2545F491) >>> 0);
  const rng = makeRng((opt.seed ^ 0x5bd1e995) >>> 0);

  // 1) Lattiamaski
  const mask = buildMask(m, opt, P, true);

  // 2) Etäisyydet lattiaan
  const dB = chamfer(mask, W, H, 1, 3);   // rakennetut seinät: suorat kulmat
  const dC = chamfer(mask, W, H, 2, 4);   // luolan reunat: pyöreät
  const pix = (u, v) => clamp((v * P) | 0, 0, H - 1) * W + clamp((u * P) | 0, 0, W - 1);
  const dnAt = (u, v) => { const i = pix(u, v); return Math.min(dB[i], dC[i]) / 3 / P; };
  return renderLayers(m, opt, P, cv, ctx, noise, rng, mask, dB, dC, pix, dnAt);
}

// Lattiamaski pikseleinä: 0 = kallio, 1 = rakennettu (terävä), 2 = luola (pehmennetty kenttä + kohina).
// Samaa maskia käytetään sekä kuvan piirtämiseen että Foundry-seinien jäljittämiseen.
// drawn = kuvaa varten: seinän salaovi on umpimuuria (Foundryn seiniä jäljitettäessä siinä on aukko)
function buildMask(m, opt, P, drawn = false) {
  const C = m.cols, R = m.rows, W = C * P, H = R * P, g = m.grid;
  const noise = makeNoise((opt.seed ^ 0x2545F491) >>> 0);
  const src = new Float32Array(C * R);
  // Liitosruutu: käytävän ruutu luolan vieressä piirretään luolana, jotta muurattu seinä päättyy siististi ruudun rajaan
  // eikä luolan kohinareuna jätä lovia tai sojottavia seinänpätkiä käytävän suulle.
  const isCor = k => g[k] === BUILT && (m.room[k] < 0 || m.rooms[m.room[k]]?.corridor);
  const junction = new Uint8Array(C * R);
  for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) {
    const k = j * C + i;
    if (g[k] === CAVE) src[k] = 1;
    else if (isCor(k)) for (let d = 0; d < 4; d++) if (get(m, i + DX4[d], j + DY4[d]) === CAVE) { src[k] = 1; junction[k] = 1; break; }
  }
  const cb = new Float32Array(C * R);
  for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) {
    let s = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= C || jj >= R) continue;
      s += src[jj * C + ii] * (a ? 1 : 2) * (b ? 1 : 2);
    }
    cb[j * C + i] = s / 16;
  }
  const special = m.rooms.map(r => r.shape === 'round' || r.shape === 'oct');
  const mask = new Uint8Array(W * H);
  if (m.classify) return structureMask(m, P, mask, drawn);
  for (let py = 0; py < H; py++) {
    const cy = Math.min(R - 1, (py / P) | 0), vv = py / P - 0.5, j0 = Math.floor(vv), fy = vv - j0;
    const ja = clamp(j0, 0, R - 1) * C, jb = clamp(j0 + 1, 0, R - 1) * C;
    for (let px = 0; px < W; px++) {
      const cx = (px / P) | 0, k = cy * C + cx;
      if (g[k] === BUILT && !junction[k]) { const r = m.room[k]; if (r < 0 || !special[r]) { mask[py * W + px] = 1; continue; } }
      const uu = px / P - 0.5, i0 = Math.floor(uu), fx = uu - i0, ia = clamp(i0, 0, C - 1), ib = clamp(i0 + 1, 0, C - 1);
      const top = cb[ja + ia] + (cb[ja + ib] - cb[ja + ia]) * fx, bot = cb[jb + ia] + (cb[jb + ib] - cb[jb + ia]) * fx;
      const val = top + (bot - top) * fy;
      if (val > 0.2) {
        const u = px / P, v = py / P;
        const n = (noise.fbm(u * 0.5, v * 0.5, 2) - 0.5) * 0.42 + (noise.v(u * 2.4 + 31, v * 2.4 + 17) - 0.5) * 0.14;
        if (val + n > 0.47) mask[py * W + px] = 2;
      }
    }
  }
  // Luolan kapeikot: vierekkäisten luolaruutujen välille vähintään puolen ruudun levyinen yhteys,
  // jottei kohinareuna katkaise käytävää (kuva ja Foundry-seinät pysyvät yhtenäisinä).
  const cav = (i, j) => i >= 0 && j >= 0 && i < C && j < R && g[j * C + i] === CAVE;
  const fillBox = (x0, y0, x1, y1) => { for (let py = Math.max(0, Math.floor(y0)); py < Math.min(H, Math.ceil(y1)); py++) for (let px = Math.max(0, Math.floor(x0)); px < Math.min(W, Math.ceil(x1)); px++) if (!mask[py * W + px]) mask[py * W + px] = 2; };
  const hw = P * 0.28, cor = (i, j) => i >= 0 && j >= 0 && i < C && j < R && g[j * C + i] === BUILT && m.room[j * C + i] < 0;
  for (let k = 0; k < C * R; k++) if (junction[k]) { const i = k % C, j = (k / C) | 0; fillBox(i * P, j * P, (i + 1) * P, (j + 1) * P); }
  for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) {
    if (!cav(i, j)) {
      // Käytävä, joka päättyy luolaan
      if (!cor(i, j)) continue;
      const x = (i + 0.5) * P, y = (j + 0.5) * P;
      if (cav(i + 1, j)) fillBox(x, y - hw, x + P, y + hw);
      if (cav(i, j + 1)) fillBox(x - hw, y, x + hw, y + P);
      if (cav(i - 1, j)) fillBox(x - P, y - hw, x, y + hw);
      if (cav(i, j - 1)) fillBox(x - hw, y - P, x + hw, y);
      continue;
    }
    const x = (i + 0.5) * P, y = (j + 0.5) * P;
    fillBox(x - hw, y - hw, x + hw, y + hw);
    if (cav(i + 1, j)) fillBox(x, y - hw, x + P, y + hw);
    if (cav(i, j + 1)) fillBox(x - hw, y, x + hw, y + P);
  }
  for (const r of m.rooms) if (special[r.id]) {
    for (let py = r.y * P; py < (r.y + r.h) * P; py++) for (let px = r.x * P; px < (r.x + r.w) * P; px++)
      if (insideShape(r, (px + 0.5) / P, (py + 0.5) / P)) mask[py * W + px] = 1;
    // Käytävän liitoskohdassa reunaruutu täyteen, ettei kaaren ja käytävän väliin jää rakoa
    for (const [x, y] of r.cells) {
      let join = false;
      for (let d = 0; d < 4; d++) { const nx = x + DX4[d], ny = y + DY4[d]; if (get(m, nx, ny) === BUILT && m.room[ny * C + nx] < 0) join = true; }
      if (join) for (let py = y * P; py < (y + 1) * P; py++) mask.fill(1, py * W + x * P, py * W + (x + 1) * P);
    }
  }
  for (const [x, y] of m.pillars || []) for (let py = y * P; py < (y + 1) * P; py++) mask.fill(0, py * W + x * P, py * W + (x + 1) * P);
  return mask;
}

// Maskin arvot rakennuksissa: 1 = lattia, 3 = maa ulkona, 4 = muuri, 5 = ilma, 6 = aukko muurissa.
const M_GROUND = 3, M_MASONRY = 4, M_AIR = 5, M_OPEN = 6;
// Yläkerroksen ulkopuoli on ilmaa: alla näkyvä maa piirretään haaleana (ei vettä, ei sataman/laivan ilmaa)
const airBelow = m => m.outside === 'air' && !(m.harbor || m.waterBelow || m.river || m.ship || m.isWater);
const maskWalkable = v => v === 1 || v === 2 || v === M_GROUND || v === M_OPEN;
function structureMask(m, P, mask, drawn = false) {
  const W = m.cols * P, H = m.rows * P, cl = m.classify;
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) mask[py * W + px] = cl((px + 0.5) / P, (py + 0.5) / P);
  for (const o of m.openings) {
    if (drawn && o.secret) continue;
    const splay = o.kind === 'slit' ? 2.4 : o.kind === 'window' && o.hd > 0.6 ? 0.7 : 0;
    const r = Math.ceil((Math.max(o.hw * (1 + splay), o.hd) + 0.2) * P), cx = o.x * P, cy = o.y * P;
    for (let py = Math.max(0, (cy - r) | 0); py < Math.min(H, cy + r); py++) for (let px = Math.max(0, (cx - r) | 0); px < Math.min(W, cx + r); px++) {
      const u = (px + 0.5) / P - o.x, v = (py + 0.5) / P - o.y;
      const along = -u * o.ny + v * o.nx, across = u * o.nx + v * o.ny, i = py * W + px;
      const hwAt = o.hw * (1 + splay * clamp((o.hd - across) / (2 * o.hd), 0, 1));   // across > 0 = ulospäin
      if (Math.abs(along) <= hwAt && Math.abs(across) <= o.hd && mask[i] === M_MASONRY) mask[i] = M_OPEN;
    }
  }
  return mask;
}

// Kylän ulkoalue: pellot, tiet (mutkittelevat, risteykset), puut ja aidat.
// Tien sillat puron, joen tai vallihaudan yli: kannen vasen ja oikea reuna 0,1 ruudun välein. Sama muoto musteelle ja väreille.
// Kansi jatkuu, kunnes sen molemmat kulmat ovat rannalla, joten vinokin silta ulottuu maasta maahan.
export function streamBridges(m, dist = m.streamDist) {
  const out = [];
  for (const r of m.roads || []) {
    const T = [], hw = Math.max(r.hw, 0.7);
    for (let i = 0; i + 1 < r.pts.length; i++) { const [ax, ay] = r.pts[i], [bx, by] = r.pts[i + 1], n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 0.1)); for (let k = 0; k < n; k++) T.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]); }
    const last = T.length - 1, nrm = T.map((_, i) => { const a = T[Math.max(0, i - 8)], b = T[Math.min(last, i + 8)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; });
    const side = (i, s) => [T[i][0] + nrm[i][0] * hw * s, T[i][1] + nrm[i][1] * hw * s], wet = i => [0, 1, -1].some(s => dist(...side(i, s)) < 0.25), most = Math.round(hw * 30), spans = [];
    for (let i = 0; i <= last; i++) {
      if (dist(...T[i]) >= 0.25) continue;
      let a = i, b = i; while (b < last && dist(...T[b + 1]) < 0.25) b++; i = b;
      for (let k = 0; k < most && a > 0 && wet(a); k++) a--; for (let k = 0; k < most && b < last && wet(b); k++) b++;
      if (spans.length && a <= spans.at(-1)[1]) spans.at(-1)[1] = b; else spans.push([a, b]);
    }
    for (const [a, b] of spans) if (b - a > 3) { const ks = Array.from({ length: b - a + 1 }, (_, k) => a + k); out.push({ L: ks.map(k => side(k, 1)), R: ks.map(k => side(k, -1)) }); }
  }
  return out;
}
// Puro: valkoinen uoma, mutkittelevat rantaviivat, virtausviivat; sillat teiden kohdalla.
function drawStream(ctx, m, P, onGround) {
  const st = m.stream, C = m.cols, R = m.rows, S = [];
  for (let i = 0; i + 1 < st.pts.length; i++) {
    const [ax, ay] = st.pts[i], [bx, by] = st.pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.15));
    for (let k = 0; k < n; k++) S.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]);
  }
  S.push(st.pts.at(-1));
  const norm = i => { const a = S[Math.max(0, i - 1)], b = S[Math.min(S.length - 1, i + 1)], tx = b[0] - a[0], ty = b[1] - a[1], tl = Math.hypot(tx, ty) || 1; return [-ty / tl, tx / tl]; };
  const wOf = (i, side) => st.hw + Math.sin(i * 0.21 + side * 1.7) * 0.09 + Math.sin(i * 0.067 + side) * 0.1;
  const bank = side => S.map((p, i) => { const [nx, ny] = norm(i), w = wOf(i, side); return [p[0] + nx * side * w, p[1] + ny * side * w]; });
  const L = bank(-1), Rr = bank(1);
  const onRoad = (x, y) => !m.noBridge && m.roadDist(x, y) < 0.05;
  ctx.save();
  // Uoma valkoiseksi (peittää maan pisteet ja tien sorat)
  ctx.fillStyle = '#fff'; ctx.beginPath();
  L.forEach(([x, y], i) => i ? ctx.lineTo(x * P, y * P) : ctx.moveTo(x * P, y * P));
  for (let i = Rr.length - 1; i >= 0; i--) ctx.lineTo(Rr[i][0] * P, Rr[i][1] * P);
  ctx.closePath(); ctx.fill();
  // Rantaviivat (katkeavat talojen ja siltojen kohdalla)
  ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.055); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const banks = new Path2D();
  for (const B of [L, Rr]) { let pen = false; for (const [x, y] of B) { if (!onGround(x, y) || onRoad(x, y)) { pen = false; continue; } pen ? banks.lineTo(x * P, y * P) : banks.moveTo(x * P, y * P); pen = true; } }
  // Lammen päät ovat pyöreät
  if (st.lake) for (const [i, a, b] of [[0, Rr[0], L[0]], [S.length - 1, L.at(-1), Rr.at(-1)]]) {
    const [x, y] = S[i], t0 = Math.atan2(a[1] - y, a[0] - x), r0 = Math.hypot(a[0] - x, a[1] - y), r1 = Math.hypot(b[0] - x, b[1] - y);
    for (let k = 0; k <= 16; k++) { const t = t0 + Math.PI * k / 16, r = r0 + (r1 - r0) * k / 16, px = x + Math.cos(t) * r, py = y + Math.sin(t) * r; k && onGround(px, py) && !onRoad(px, py) ? banks.lineTo(px * P, py * P) : banks.moveTo(px * P, py * P); }
  }
  ctx.stroke(banks);
  // Virtausviivat: lyhyitä viivoja virran suuntaan
  const fr = makeRng(Math.round(st.pts[0][0] * 977 + st.pts[0][1] * 131) >>> 0), flow = new Path2D();
  ctx.lineWidth = Math.max(0.7, P * 0.03);
  for (let i = 3; i < S.length - 6; i += 2) {
    if (fr.f() > 0.35) continue;
    const [nx, ny] = norm(i), o = fr.rf(-0.55, 0.55) * st.hw, len = fr.ri(2, 4);
    const a = [S[i][0] + nx * o, S[i][1] + ny * o], b = [S[i + len][0] + nx * o, S[i + len][1] + ny * o];
    if (m.ice && !(inLead(m, a[0], a[1]) && inLead(m, b[0], b[1]))) continue;
    if (onRoad(a[0], a[1]) || onRoad(b[0], b[1]) || a[0] < 0 || a[1] < 0 || a[0] > C || a[1] > R) continue;
    flow.moveTo(a[0] * P, a[1] * P); flow.lineTo(b[0] * P, b[1] * P);
  }
  // Ranta: laineita koko veden alueella, rannan suuntaisesti
  if (st.shore && !m.ice) { const a = Math.atan2(st.pts.at(-1)[1] - st.pts[0][1], st.pts.at(-1)[0] - st.pts[0][0]); for (let n = 0; n < C * R * 0.5; n++) { const x = fr.rf(0, C), y = fr.rf(0, R), d = m.streamDist(x, y), l = fr.rf(0.3, 0.6); if (d > -0.5 || fr.f() > 0.35) continue; const c = Math.cos(a) * l, s = Math.sin(a) * l; flow.moveTo((x - c) * P, (y - s) * P); flow.quadraticCurveTo((x + s * 0.3) * P, (y - c * 0.3) * P, (x + c) * P, (y + s) * P); } }
  ctx.stroke(flow);
  if (m.ice) {
    const cr = makeRng(Math.round(st.pts[0][0] * 613 + st.pts[0][1] * 277) >>> 0), spots = [];
    for (let i = 2; i < S.length - 2; i += 3) if (cr.f() < 0.22 * Math.min(2, st.hw)) { const [nx, ny] = norm(i), o = cr.rf(-0.85, 0.85) * st.hw; spots.push([S[i][0] + nx * o, S[i][1] + ny * o]); }
    iceCracks(ctx, P, cr, spots, (x, y) => x > 0 && y > 0 && x < C && y < R && m.streamDist(x, y) < -0.1 && !onRoad(x, y) && !inLead(m, x, y));
  }
  // Kahlaamo: matalaa vettä, astinkiviä ja väreitä
  if (m.ford && m.crossing) { drawFord(ctx, m, P); ctx.restore(); return; }
  if (m.noBridge) { ctx.restore(); return; }
  // Sillat: lankkukansi ja kaiteet tien reunoilla; kansi seuraa tien mutkaa
  for (const b of streamBridges(m)) {
    ctx.fillStyle = '#fff'; polyPath(ctx, [...b.L, ...[...b.R].reverse()], P); ctx.fill();
    ctx.lineWidth = Math.max(0.7, P * 0.025); ctx.beginPath(); for (let k = 2; k < b.L.length - 1; k += 3) { ctx.moveTo(b.L[k][0] * P, b.L[k][1] * P); ctx.lineTo(b.R[k][0] * P, b.R[k][1] * P); } ctx.stroke();
    ctx.lineWidth = Math.max(1.5, P * 0.09); ctx.beginPath(); for (const E of [b.L, b.R]) E.forEach(([x, y], k) => k ? ctx.lineTo(x * P, y * P) : ctx.moveTo(x * P, y * P)); ctx.stroke();
  }
  ctx.restore();
}
function drawFord(ctx, m, P) {
  const r = m.roads[0], T = []; for (let i = 0; i + 1 < r.pts.length; i++) { const [a, b] = [r.pts[i], r.pts[i + 1]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1)); for (let k = 0; k < n; k++) T.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); }
  const q = makeRng(Math.round(m.crossing[0] * 991 + m.crossing[1] * 137) >>> 0), wet = T.filter(([x, y]) => m.streamDist(x, y) < 0.1); if (wet.length < 2) return;
  const tx = wet.at(-1)[0] - wet[0][0], ty = wet.at(-1)[1] - wet[0][1], L = Math.hypot(tx, ty) || 1, nx = -ty / L, ny = tx / L;
  ctx.lineWidth = Math.max(0.7, P * 0.028); ctx.fillStyle = '#fff';
  for (const s of [-1, 1]) for (let d = 0.2; d < L; d += q.rf(0.5, 0.75)) { const p = wet[Math.min(wet.length - 1, Math.round(d / L * (wet.length - 1)))], o = s * r.hw * q.rf(0.75, 1.05), a = q.f() * TAU; ctx.beginPath(); ctx.ellipse((p[0] + nx * o) * P, (p[1] + ny * o) * P, q.rf(0.16, 0.26) * P, q.rf(0.12, 0.19) * P, a, 0, TAU); ctx.fill(); ctx.stroke(); }
  ctx.beginPath(); for (let k = 0; k < 9; k++) { const p = q.pick(wet), o = q.rf(-0.6, 0.6) * r.hw, x = (p[0] + nx * o) * P, y = (p[1] + ny * o) * P, w = 0.18 * P; ctx.moveTo(x - nx * w, y - ny * w); ctx.quadraticCurveTo(x + tx / L * w * 0.6, y + ty / L * w * 0.6, x + nx * w, y + ny * w); } ctx.stroke();
}
// Pystykivi, alttarikivi ja siirtolohkare: kulmikas ääriviiva ja särmät. Sama muoto Foundryn seinille.
function stoneShape(f, k = 1) {
  const q = makeRng(f.s), n = f.kind === 'boulder' ? 8 : f.kind === 'slab' ? 6 : 5, pts = [], ca = Math.cos(f.a), sa = Math.sin(f.a), [w, h] = f.kind === 'menhir' ? [0.62, 1] : f.kind === 'slab' ? [1, 0.62] : [1, 0.86];
  for (let i = 0; i < n; i++) { const a = i / n * TAU, d = f.r * k * q.rf(0.84, 1), x = Math.cos(a) * d * w, y = Math.sin(a) * d * h; pts.push([f.x + x * ca - y * sa, f.y + x * sa + y * ca]); }
  return pts;
}
const STONES = ['menhir', 'slab', 'boulder'];
const polyPath = (ctx, p, P) => { ctx.beginPath(); p.forEach(([x, y], k) => k ? ctx.lineTo(x * P, y * P) : ctx.moveTo(x * P, y * P)); ctx.closePath(); };
// Solan kallioseinän reuna: ääriviiva ja rinneviivat kallion puolelle
function drawCliffs(ctx, m, P, fn = m.cliff, o = {}) {
  const thin = new Path2D();
  const h = 0.25, W = Math.ceil(m.cols / h) + 1, H = Math.ceil(m.rows / h) + 1, v = new Float32Array(W * H), q = makeRng(0x51c1f), edge = new Path2D(), ticks = new Path2D();
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) v[j * W + i] = fn(i * h, j * h);
  for (let j = 0; j + 1 < H; j++) for (let i = 0; i + 1 < W; i++) {
    const a = v[j * W + i], b = v[j * W + i + 1], c = v[(j + 1) * W + i + 1], d = v[(j + 1) * W + i], pts = [];
    if (a * b < 0) pts.push([i + a / (a - b), j]); if (b * c < 0) pts.push([i + 1, j + b / (b - c)]); if (c * d < 0) pts.push([i + d / (d - c), j + 1]); if (d * a < 0) pts.push([i, j + a / (a - d)]);
    if (pts.length < 2 || (m.barrow && m.classify((pts[0][0] + pts[1][0]) / 2 * h, (pts[0][1] + pts[1][1]) / 2 * h) % 3 === 1)) continue;   // ei viivaa suuaukon eikä muurin yli
    const mx = (pts[0][0] + pts[1][0]) / 2 * h, my = (pts[0][1] + pts[1][1]) / 2 * h; if (o.skip?.(mx, my)) continue;
    const line = o.foot?.(mx, my) ? thin : edge; line.moveTo(pts[0][0] * h * P, pts[0][1] * h * P); line.lineTo(pts[1][0] * h * P, pts[1][1] * h * P); if (line === thin) continue;
    const gx = b + c - a - d, gy = c + d - a - b, gl = Math.hypot(gx, gy) || 1, x = (pts[0][0] + pts[1][0]) / 2 * h, y = (pts[0][1] + pts[1][1]) / 2 * h, L = q.rf(...(o.ticks ?? [0.25, 0.85]));
    ticks.moveTo((x - gx / gl * 0.08) * P, (y - gy / gl * 0.08) * P); ticks.lineTo((x - gx / gl * L) * P, (y - gy / gl * L) * P);
  }
  ctx.save(); ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1.5, P * 0.09); ctx.stroke(edge); ctx.lineWidth = Math.max(0.7, P * 0.032); ctx.stroke(ticks); ctx.stroke(thin); ctx.restore();
}
// Rotko: reuna viivoituksineen, pohja mustana, riippusilta. Jyrkänne: paksu yläreuna, viivoitus alaspäin, ohut juuri, askelmat loivissa kohdissa.
function drawDrop(ctx, m, P, mask, pix) {
  const D = m.drop, C = m.cols, R = m.rows, N = makeNoise(0x2f7d);
  ctx.save(); ctx.fillStyle = ctx.strokeStyle = INK; ctx.lineCap = ctx.lineJoin = 'round';
  if (D.kind === 'chasm') {
    for (let py = 0; py < R * P; py++) { let s = -1; for (let px = 0; px <= C * P; px++) {
      const x = (px + 0.5) / P, y = (py + 0.5) / P, on = px < C * P && D.f(x, y) < -0.5 - 0.7 * N.v(x * 2.6, y * 2.6) && mask[py * C * P + px] === M_AIR;
      if (on && s < 0) s = px; else if (!on && s >= 0) { ctx.fillRect(s, py, px - s, 1); s = -1; } } }
    drawCliffs(ctx, m, P, D.f, { ticks: [0.3, 0.8], skip: D.bridge });
    const { T, n } = bridgeLine(D), w = 0.85; ctx.fillStyle = '#fff'; polyPath(ctx, [...T.map((p, i) => [p[0] + n[i][0] * w, p[1] + n[i][1] * w]), ...T.map((p, i) => [p[0] - n[i][0] * w, p[1] - n[i][1] * w]).reverse()], P); ctx.fill();
    ctx.lineWidth = Math.max(0.8, P * 0.035); ctx.beginPath(); for (let i = 0; i < T.length; i += 3) { ctx.moveTo((T[i][0] + n[i][0] * w) * P, (T[i][1] + n[i][1] * w) * P); ctx.lineTo((T[i][0] - n[i][0] * w) * P, (T[i][1] - n[i][1] * w) * P); } ctx.stroke();
    ctx.lineWidth = Math.max(1.2, P * 0.07); for (const s of [-1, 1]) { ctx.beginPath(); T.forEach((p, i) => { const u = (p[0] + n[i][0] * s * w) * P, v = (p[1] + n[i][1] * s * w) * P; i ? ctx.lineTo(u, v) : ctx.moveTo(u, v); }); ctx.stroke(); }
    ctx.fillStyle = INK; for (const i of [0, T.length - 1]) for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc((T[i][0] + n[i][0] * s * w) * P, (T[i][1] + n[i][1] * s * w) * P, P * 0.14, 0, TAU); ctx.fill(); }
  } else {
    drawCliffs(ctx, m, P, D.f, { ticks: [0.5, 1.25], foot: (x, y) => !D.high(x, y) });
    ctx.lineWidth = Math.max(0.8, P * 0.035); ctx.beginPath();
    for (const [x, y] of D.gaps) { let b = 0, bd = Infinity; D.pts.forEach((p, i) => { const d = Math.hypot(p[0] - x, p[1] - y); if (d < bd) { bd = d; b = i; } }); const p = D.pts[Math.max(0, b - 1)], q = D.pts[Math.min(D.pts.length - 1, b + 1)], a = Math.atan2(q[1] - p[1], q[0] - p[0]), c = Math.cos(a), s = Math.sin(a);
      for (const o of [-0.75, -0.25, 0.25, 0.75]) { const l = 1.1 - Math.abs(o) * 0.25; ctx.moveTo((x - c * l - s * o) * P, (y - s * l + c * o) * P); ctx.lineTo((x + c * l - s * o) * P, (y + s * l + c * o) * P); } }
    ctx.stroke();
  }
  ctx.restore();
}
function bridgeLine(D) {
  const T = [], q = D.road.pts; for (let i = 0; i + 1 < q.length; i++) { const [a, b] = [q[i], q[i + 1]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1)); for (let k = 0; k < n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, y = a[1] + (b[1] - a[1]) * k / n; if (D.f(x, y) < 0.45) T.push([x, y]); } }
  return { T, n: T.map((_, i) => { const a = T[Math.max(0, i - 1)], b = T[Math.min(T.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; }) };
}
// Taistelukentän jäänteet; tint = väritys musteen alle
function siteDebris(ctx, q, tint, dot, path, col) {
  const shape = (pts, c) => { ctx.beginPath(); pts.forEach(([x, y], k) => k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.fillStyle = tint ? rgb(c) : '#fff'; ctx.fill(); if (!tint) ctx.stroke(); }, wood = [196, 160, 116];
  const box = (x, y, w, h, c = wood) => shape([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], c);
  if (q.t === 'flowers') { if (tint) ctx.fillStyle = rgb([[236, 120, 140], [250, 214, 96], [170, 150, 226], [250, 250, 250], [240, 160, 90]][q.c]); for (const [x, y] of [[-0.22, 0.05], [0.05, -0.16], [0.22, 0.12]]) dot(x, y, 0.075); }
  else if (q.t === 'reeds') { ctx.rotate(-q.a); if (!tint) { ctx.beginPath(); for (let k = 0; k < 6; k++) { const a = -0.55 + k * 0.22 + Math.sin(q.a * (k + 3)) * 0.1, h = 0.5 + Math.sin(q.a * 5 + k * 2) * 0.12, x = -0.14 + k * 0.055; ctx.moveTo(x, 0.1); ctx.quadraticCurveTo(x + a * 0.1, -h * 0.5, x + a * 0.45, -h); } ctx.stroke(); ctx.fillStyle = INK; for (const k of [1, 4]) { ctx.beginPath(); ctx.ellipse(-0.14 + k * 0.055 + (-0.55 + k * 0.22) * 0.4, -0.42, 0.035, 0.11, -0.55 + k * 0.22, 0, TAU); ctx.fill(); } } }
  else if (q.t === 'plank') { box(-0.7, -0.11, 1.4, 0.22); if (!tint) path([-0.5, 0.02, 0.3, 0.02]); }
  else if (q.t === 'sail') { shape([[-0.7, -0.4], [0.1, -0.55], [0.75, -0.3], [0.5, 0.1], [0.7, 0.45], [-0.1, 0.35], [-0.6, 0.55]], [236, 226, 202]); if (!tint) path([-0.45, -0.3, -0.35, 0.3], [0.15, -0.4, 0.2, 0.25]); }
  else if (q.t === 'mast') { shape([[1.2, 0.1], [2.1, -1.1], [3.5, -0.9], [3.3, 0.2], [3.7, 1.1], [2, 1.2]], [236, 226, 202]); box(0, -0.13, 4.6, 0.26); box(2.4, -1.5, 0.18, 3, [170, 134, 96]); }
  else if (q.t === 'grave') { shape([[-0.35, -0.55], [0.35, -0.55], [0.42, 0.6], [-0.42, 0.6]], [176, 146, 110]); shape([[-0.26, -0.5], [-0.26, -0.78], [-0.12, -0.92], [0.12, -0.92], [0.26, -0.78], [0.26, -0.5]], [196, 196, 192]); }
  else if (q.t === 'noose') { if (!tint) { path([-0.9, 0, 0, 0]); ctx.fillStyle = '#fff'; dot(0.16, 0, 0.16); } }
  else if (q.t === 'scarecrow') { shape([[-0.22, -0.1], [0.22, -0.1], [0.32, 0.5], [-0.32, 0.5]], col); if (!tint) { ctx.lineWidth *= 2; path([-0.75, 0, 0.75, 0]); ctx.lineWidth /= 2; } if (tint) ctx.fillStyle = rgb([232, 200, 104]); dot(0, -0.1, 0.24); }
  else { const r = 2.1, pt = (k, f) => [Math.cos(k / 12 * TAU) * r * f, Math.sin(k / 12 * TAU) * r * f]; if (tint) { ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.beginPath(); for (let k = 0; k < 12; k++) ctx.lineTo(...pt(k, 1)); ctx.fill(); }
    else { path(...Array.from({ length: 12 }, (_, k) => [0, 0, ...pt(k, 1)])); ctx.beginPath(); for (const f of [0.18, 0.36, 0.55, 0.75, 0.95]) for (let k = 0; k < 12; k++) { const a = pt(k, f), b = pt(k + 1, f), c = pt(k + 0.5, f * 0.86); ctx.moveTo(...a); ctx.quadraticCurveTo(...c, ...b); } ctx.stroke(); } }
}
function drawDebris(ctx, m, P, tint = false) {
  ctx.save(); ctx.lineCap = ctx.lineJoin = 'round'; const dot = (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); tint ? ctx.fill() : (ctx.fillStyle = '#fff', ctx.fill(), ctx.stroke()); }, path = (...l) => { ctx.beginPath(); for (const [a, b, c, d] of l) { ctx.moveTo(a, b); ctx.lineTo(c, d); } ctx.stroke(); };
  for (const q of m.debris) {
    if (q.t === 'flowers' && snowy(m)) continue;
    ctx.save(); ctx.translate(q.x * P, q.y * P); ctx.rotate(q.a); ctx.scale(P, P); ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.035, 0.8 / P);
    const col = [[176, 66, 54], [70, 104, 150], [196, 156, 72], [86, 122, 82], [150, 142, 130]][q.c]; if (tint) ctx.fillStyle = rgb(['shield', 'banner'].includes(q.t) ? col : q.t === 'bones' ? [240, 232, 212] : [168, 172, 180]);
    if (['flowers', 'plank', 'sail', 'mast', 'grave', 'noose', 'scarecrow', 'web', 'reeds'].includes(q.t)) { siteDebris(ctx, q, tint, dot, path, col); ctx.restore(); continue; }
    if (q.t === 'shield') { dot(0, 0, 0.3); if (!tint) { path([-0.3, 0, 0.3, 0], [0, -0.3, 0, 0.3]); dot(0, 0, 0.08); } }
    else if (q.t === 'helmet') { dot(0, 0, 0.17); if (!tint) path([-0.17, 0, 0.17, 0], [0.17, 0, 0.28, 0]); }
    else if (q.t === 'banner') { ctx.beginPath(); ctx.moveTo(-0.5, 0); ctx.lineTo(-0.45, 0.5); ctx.lineTo(-0.2, 0.34); ctx.lineTo(0.05, 0.5); ctx.lineTo(0.1, 0); ctx.closePath(); if (!tint) { ctx.fillStyle = '#fff'; } ctx.fill(); if (!tint) { ctx.stroke(); ctx.lineWidth *= 1.6; path([-0.6, 0, 0.8, 0]); } }
    else if (q.t === 'bones') { const look = { fill: tint ? rgb([240, 232, 212]) : '#fff', ink: tint ? null : INK, lw: ctx.lineWidth }; for (const l of [[0.18, 0.24, 0.52, 0.04], [0.16, 0.06, 0.5, 0.26], [0.22, -0.16, 0.48, -0.12]]) drawBone(ctx, ...l, 0.065, look); drawSkull(ctx, -0.02, 0, 0.17, -q.a + Math.sin(q.a * 7) * 0.4, look); }
    else if (!tint) {
      if (q.t === 'spear') { path([-0.75, 0, 0.6, 0]); ctx.fillStyle = INK; ctx.beginPath(); ctx.moveTo(0.8, 0); ctx.lineTo(0.56, 0.07); ctx.lineTo(0.56, -0.07); ctx.fill(); }
      else if (q.t === 'sword') { path([-0.3, 0, -0.12, 0], [-0.12, -0.13, -0.12, 0.13]); ctx.beginPath(); ctx.moveTo(-0.12, -0.045); ctx.lineTo(0.42, -0.035); ctx.lineTo(0.52, 0); ctx.lineTo(0.42, 0.035); ctx.lineTo(-0.12, 0.045); ctx.stroke(); }
      else path(...[[-0.2, 0.3], [0.05, -0.1], [0.3, 0.2]].flatMap(([x, y]) => [[x, y, x + 0.34, y + 0.06], [x, y, x - 0.07, y - 0.07], [x, y, x - 0.08, y + 0.05]]));
    }
    ctx.restore();
  }
  ctx.restore();
}
function drawStones(ctx, m, P) {
  ctx.save(); ctx.strokeStyle = INK; ctx.lineJoin = ctx.lineCap = 'round';
  for (const f of m.features) if (STONES.includes(f.kind)) {
    const p = stoneShape(f), c = [f.x - f.r * 0.12, f.y - f.r * 0.12]; ctx.fillStyle = '#fff'; polyPath(ctx, p, P); ctx.fill(); ctx.lineWidth = Math.max(1.2, P * (f.kind === 'menhir' ? 0.075 : 0.055)); ctx.stroke();
    ctx.lineWidth = Math.max(0.6, P * 0.025);
    if (f.kind === 'slab') { polyPath(ctx, stoneShape(f, 0.72), P); ctx.stroke(); continue; }
    ctx.beginPath(); for (const k of f.kind === 'menhir' ? [1, 3] : [1, 4, 6]) { ctx.moveTo(p[k][0] * P, p[k][1] * P); ctx.lineTo(c[0] * P, c[1] * P); } ctx.stroke();
  }
  ctx.restore();
}
// Teltat, vaunut, laatikot, kummut: paikallinen koordinaatisto (etupuoli +x) ja ääriviiva, sama Foundryn seinille
const propPoint = (f, x, y) => { const c = Math.cos(f.a), s = Math.sin(f.a); return [f.x + x * c - y * s, f.y + x * s + y * c]; };
function propShape(f) {
  if (f.kind === 'pavilion') return Array.from({ length: 12 }, (_, k) => { const a = (k + 0.5) / 12 * TAU; return propPoint(f, Math.cos(a) * f.r, Math.sin(a) * f.r); });
  if (f.kind === 'bow') { const w = f.w / 2, h = f.h / 2; return [[-w, h], [-w * 0.1, h * 0.98], [w * 0.5, h * 0.66], [w, 0], [w * 0.5, -h * 0.66], [-w * 0.1, -h * 0.98], [-w, -h]].map(([x, y]) => propPoint(f, x, y)); }
  if (f.kind === 'stern') { const w = f.w / 2, h = f.h / 2; return [[w, h], [-w * 0.5, h * 0.94], [-w, h * 0.6], [-w, -h * 0.6], [-w * 0.5, -h * 0.94], [w, -h]].map(([x, y]) => propPoint(f, x, y)); }
  if (f.kind === 'hut') { const w = f.w / 2, h = f.h / 2; return [[w, 0.55], [w, h], [-w, h], [-w, -h], [w, -h], [w, -0.55]].map(([x, y]) => propPoint(f, x, y)); }
  if (f.kind === 'cocoon' || f.kind === 'haystack' || f.kind === 'gibbet') return Array.from({ length: 10 }, (_, k) => { const a = k / 10 * TAU; return propPoint(f, Math.cos(a) * f.w / 2, Math.sin(a) * (f.kind === 'cocoon' ? f.h : f.w) / 2); });
  if (f.kind === 'mound') { const q = makeRng(f.s); return Array.from({ length: 16 }, (_, k) => { const a = (k + 0.5) / 16 * TAU, d = f.r * q.rf(0.92, 1); return propPoint(f, Math.cos(a) * d, Math.sin(a) * d); }); }
  const w = f.w / 2, h = f.h / 2; return [[w, h], [-w, h], [-w, -h], [w, -h]].map(([x, y]) => propPoint(f, x, y));
}
function drawSiteProp(ctx, f, P, line, at, q, thin, bold) {
  const w = f.w / 2, h = f.h / 2, shape = propShape(f), dot = (x, y, r, fill) => { ctx.beginPath(); ctx.arc(...at(x, y), r * P, 0, TAU); ctx.fillStyle = fill; ctx.fill(); ctx.stroke(); };
  polyPath(ctx, shape, P); ctx.fill();
  if (f.kind === 'bow' || f.kind === 'stern') {   // hylyn puolikas: kaaret, kannen lankut, rosoinen katkennut pää
    const e = f.kind === 'bow' ? -1 : 1, half = x => f.kind === 'bow' ? (x < -w * 0.1 ? h : h * (1 - ((x + w * 0.1) / (w * 1.1)) ** 1.6)) : x > -w * 0.5 ? h * 0.96 : h * (0.6 + 0.34 * (x + w) / (w * 0.5));
    ctx.save(); ctx.clip(); ctx.lineWidth = thin; ctx.beginPath(); for (let y = -h + 0.32; y < h; y += 0.32) line([-w, y, w, y]); ctx.stroke();
    ctx.lineWidth = bold * 0.8; ctx.beginPath(); for (let x = -w + 0.5; x < w - 0.4; x += 0.75) { const b = half(x); line([x, b, x, b * 0.62], [x, -b, x, -b * 0.62]); } ctx.stroke(); ctx.restore();
    ctx.lineWidth = bold * 1.7; ctx.beginPath(); shape.forEach(([x, y], k) => k ? ctx.lineTo(x * P, y * P) : ctx.moveTo(x * P, y * P)); ctx.stroke();
    ctx.lineWidth = bold * 0.8; ctx.beginPath(); for (let y = -h + 0.16; y < h; y += 0.32) { const x = e * w, d = e * q.rf(0.1, 0.55); line([x, y - 0.14, x + d, y], [x + d, y, x, y + 0.14]); } ctx.stroke(); return;
  }
  ctx.lineWidth = bold; ctx.stroke(); ctx.lineWidth = thin; ctx.beginPath();
  if (f.kind === 'gallows') {   // lava, portaat, kaksi pylvästä, orsi ja silmukat
    for (let x = -w + 0.3; x < w; x += 0.3) line([x, -h, x, h]); line([w, -0.5, w + 0.6, -0.5], [w, 0.5, w + 0.6, 0.5], [w + 0.3, -0.5, w + 0.3, 0.5], [w + 0.6, -0.5, w + 0.6, 0.5]); ctx.stroke();
    ctx.lineWidth = bold * 2.6; ctx.beginPath(); line([-0.2, -h + 0.25, -0.2, h - 0.25]); ctx.stroke(); ctx.lineWidth = bold; for (const y of [-h + 0.25, h - 0.25]) dot(-0.2, y, 0.2, INK);
    for (const y of [-0.75, 0, 0.75]) { ctx.beginPath(); line([-0.2, y, 0.25, y]); ctx.stroke(); dot(0.42, y, 0.16, '#fff'); }
  } else if (f.kind === 'gibbet') { for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI; line([Math.cos(a) * w, Math.sin(a) * w, -Math.cos(a) * w, -Math.sin(a) * w]); } ctx.stroke(); dot(0, 0, 0.13, '#fff'); }
  else if (f.kind === 'haystack') { for (let k = 0; k < 34; k++) { const a = q.f() * TAU, d = Math.sqrt(q.f()) * w * 0.85, b = a + q.rf(-0.5, 0.5); line([Math.cos(a) * d, Math.sin(a) * d, Math.cos(a) * d + Math.cos(b) * 0.2, Math.sin(a) * d + Math.sin(b) * 0.2]); } ctx.stroke(); }
  else { for (let k = -4; k <= 4; k++) { const x = k * w / 5, b = h * Math.sqrt(1 - (x / w) ** 2) * 0.95; line([x - 0.06, -b, x + 0.1, b], [x + 0.1, -b, x - 0.06, b]); } ctx.stroke(); }
}
// Hämähäkinverkko kahden rungon välissä: kuituja, jotka roikkuvat puolin ja toisin, ja poikkilangat
function drawWebs(ctx, m, P, tint = false) {
  ctx.save(); ctx.lineCap = 'round'; ctx.strokeStyle = tint ? 'rgba(255,255,255,0.95)' : INK; ctx.lineWidth = tint ? P * 0.09 : Math.max(0.6, P * 0.024);
  for (const { a, b } of m.webs) {
    const L = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, W = Math.min(0.75, L * 0.2), pt = (t, v) => { const o = v * W * Math.sin(Math.PI * t) ** 0.7; return [(a.x + ux * L * t - uy * o) * P, (a.y + uy * L * t + ux * o) * P]; };
    if (tint) { ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.beginPath(); for (const s of [-1, 1]) for (let k = 0; k <= 12; k++) ctx.lineTo(...pt(s < 0 ? k / 12 : 1 - k / 12, s)); ctx.closePath(); ctx.fill(); }
    ctx.beginPath(); for (const v of [-1, -0.5, 0, 0.5, 1]) for (let k = 0; k <= 12; k++) { const p = pt(k / 12, v); k ? ctx.lineTo(...p) : ctx.moveTo(...p); }
    const n = Math.round(L / 0.42); for (let k = 1; k < n; k++) { ctx.moveTo(...pt(k / n, -1)); for (const v of [-0.5, 0, 0.5, 1]) ctx.lineTo(...pt(k / n + (Math.abs(v) < 1 ? 0.25 / n : 0), v)); } ctx.stroke();
  }
  ctx.restore();
}
function drawProps(ctx, m, P) {
  ctx.save(); ctx.strokeStyle = INK; ctx.lineJoin = ctx.lineCap = 'round';
  const thin = Math.max(0.6, P * 0.028), bold = Math.max(1.2, P * 0.06);
  for (const f of m.features) if (f.prop) {
    const at = (x, y) => propPoint(f, x, y).map(v => v * P), line = (...l) => { for (const [a, b, c, d] of l) { ctx.moveTo(...at(a, b)); ctx.lineTo(...at(c, d)); } }, w = f.w / 2, h = f.h / 2, q = makeRng(f.s ^ 0x3d);
    ctx.fillStyle = '#fff';
    if (f.kind === 'signpost') {
      ctx.lineWidth = bold; ctx.beginPath(); for (const a of [0, 1.7, 3.6]) line([0, 0, Math.cos(a) * 0.85, Math.sin(a) * 0.85]); ctx.stroke();
      ctx.beginPath(); ctx.arc(f.x * P, f.y * P, 0.15 * P, 0, TAU); ctx.fill(); ctx.stroke(); continue;
    }
    if (f.kind === 'wagon') { ctx.lineWidth = Math.max(1.4, P * 0.1); ctx.beginPath(); for (const s of f.wreck ? [1] : [-1, 1]) line([w * 0.38, s * (h + 0.12), w * 0.86, s * (h + 0.12)], [-w * 0.86, s * (h + 0.12), -w * 0.38, s * (h + 0.12)]); ctx.stroke(); ctx.lineWidth = bold; ctx.beginPath(); line([w, 0.18, w + 0.7, 0.1], [w, -0.18, w + 0.7, -0.1]); ctx.stroke(); }
    if (f.kind === 'tent') { ctx.lineWidth = thin; ctx.beginPath(); line([w, h, w + 0.3, h + 0.3], [-w, h, -w - 0.3, h + 0.3], [-w, -h, -w - 0.3, -h - 0.3], [w, -h, w + 0.3, -h - 0.3]); ctx.stroke(); }
    if (f.kind === 'barricade') {   // ristikkäiset seipäät ja lankku
      ctx.lineWidth = Math.max(1, P * 0.075); ctx.beginPath(); for (let y = -h + 0.15; y < h; y += 0.42) line([-w - 0.1, y - 0.14, w + 0.22, y + 0.14], [-w - 0.1, y + 0.14, w + 0.22, y - 0.14]); ctx.stroke();
      polyPath(ctx, [[0.13, h], [-0.13, h], [-0.13, -h], [0.13, -h]].map(([x, y]) => propPoint(f, x, y)), P); ctx.fill(); ctx.lineWidth = thin * 1.4; ctx.stroke(); continue;
    }
    if (f.kind === 'hut') {   // mökki: lankkulattia, paksut seinät, vuode, pöytä ja arina
      const shape = propShape(f), bit = (x, y, a, b) => { polyPath(ctx, [[x, y], [x + a, y], [x + a, y + b], [x, y + b]].map(([u, v]) => propPoint(f, u, v)), P); ctx.fill(); ctx.stroke(); };
      polyPath(ctx, shape, P); ctx.fill(); ctx.lineWidth = thin * 0.8; ctx.beginPath(); for (let y = -h + 0.375; y < h - 0.1; y += 0.375) line([-w, y, w, y]); ctx.stroke(); ctx.lineWidth = bold * 0.8;
      bit(-w + 0.15, -h + 0.15, 1.7, 0.8); bit(-w + 0.2, -h + 0.22, 0.35, 0.65); bit(-w + 0.2, h - 0.95, 0.8, 0.75); bit(0.3, h - 0.8, 1, 0.6);
      ctx.lineWidth = Math.max(2.5, P * 0.2); ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.beginPath(); shape.forEach(([x, y], k) => k ? ctx.lineTo(x * P, y * P) : ctx.moveTo(x * P, y * P)); ctx.stroke(); ctx.lineJoin = ctx.lineCap = 'round'; continue;
    }
    if (['bow', 'stern', 'gallows', 'gibbet', 'haystack', 'cocoon'].includes(f.kind)) { drawSiteProp(ctx, f, P, line, at, q, thin, bold); continue; }
    if (f.kind === 'catapult') { ctx.lineWidth = Math.max(1.4, P * 0.1); ctx.beginPath(); line([w * 0.45, h + 0.1, w * 0.95, h + 0.1], [w * 0.45, -h - 0.1, w * 0.95, -h - 0.1], [-w * 0.95, h + 0.1, -w * 0.45, h + 0.1], [-w * 0.95, -h - 0.1, -w * 0.45, -h - 0.1]); ctx.stroke(); }
    polyPath(ctx, propShape(f), P); ctx.fill(); ctx.lineWidth = bold; ctx.stroke(); ctx.lineWidth = thin; ctx.beginPath();
    if (f.kind === 'tent') { line([-w, 0, w, 0]); for (let k = 1; k < 5; k++) { const x = -w + f.w * k / 5; line([x, h * 0.12, x, h * 0.55], [x, -h * 0.12, x, -h * 0.55]); } line([w, 0, w * 0.72, h * 0.6], [w, 0, w * 0.72, -h * 0.6]); }
    else if (f.kind === 'pavilion') { for (let k = 0; k < 12; k++) { const a = (k + 0.5) / 12 * TAU; line([0, 0, Math.cos(a) * f.r, Math.sin(a) * f.r]); } }
    else if (f.kind === 'crate') line([-w, -h, w, h], [-w, h, w, -h]);
    else if (f.kind === 'catapult') { line([-w, -h * 0.62, w, -h * 0.62], [-w, h * 0.62, w, h * 0.62], [w * 0.3, -h, w * 0.3, h], [w * 0.42, -h, w * 0.42, h]); ctx.stroke(); ctx.lineWidth = bold * 1.6; ctx.beginPath(); line([w * 0.36, 0, -w - 0.25, 0]); ctx.stroke(); ctx.beginPath(); ctx.arc(...at(-w - 0.35, 0), P * 0.24, 0, TAU); ctx.fill(); }
    else if (f.kind === 'wagon') { if (f.wreck) for (let k = 1; k < 6; k++) line([-w, -h + f.h * k / 6, w, -h + f.h * k / 6]); else for (let k = 1; k < 5; k++) line([-w + f.w * k / 5, -h, -w + f.w * k / 5, h]); }
    else { for (let k = 0; k < 46; k++) { const a = 0.35 + k / 45 * (TAU - 0.7), l = q.rf(0.12, 0.3); line([Math.cos(a) * f.r * 0.94, Math.sin(a) * f.r * 0.94, Math.cos(a) * f.r * (0.94 - l), Math.sin(a) * f.r * (0.94 - l)]); } }
    ctx.stroke();
    if (f.kind === 'pavilion' || f.kind === 'tent') { ctx.fillStyle = INK; polyPath(ctx, (f.kind === 'tent' ? [[w, -0.3], [w, 0.3], [w - 0.5, 0]] : [[w, -0.4], [w, 0.4], [w - 0.7, 0]]).map(([x, y]) => propPoint(f, x, y)), P); ctx.fill(); }
    if (f.kind === 'mound') { ctx.fillStyle = INK; polyPath(ctx, [[w + 0.05, -0.38], [w + 0.05, 0.38], [w - 0.75, 0.32], [w - 0.75, -0.32]].map(([x, y]) => propPoint(f, x, y)), P); ctx.fill(); ctx.fillStyle = '#fff'; ctx.lineWidth = bold; for (const s of [-1, 1]) { polyPath(ctx, [[w + 0.2, s * 0.38], [w + 0.2, s * 0.75], [w - 0.7, s * 0.68], [w - 0.7, s * 0.34]].map(([x, y]) => propPoint(f, x, y)), P); ctx.fill(); ctx.stroke(); } }
  }
  ctx.restore();
}
const CANVAS = [[226, 210, 172], [204, 132, 106], [160, 178, 132], [150, 168, 194], [232, 222, 198]];
function tintProps(x, m, Q, snow) {
  const sn = c => rgb(snow ? blend(c, [240, 244, 250], 0.5) : c);
  for (const f of m.features) if (f.prop) {
    const p = propShape(f); x.fillStyle = 'rgba(40,45,40,0.3)'; polyPath(x, p.map(([a, b]) => [a + 0.18, b + 0.22]), Q); x.fill();
    if (f.kind === 'mound') { const g = x.createRadialGradient((f.x - f.r * 0.3) * Q, (f.y - f.r * 0.3) * Q, 0, f.x * Q, f.y * Q, f.r * Q); g.addColorStop(0, 'rgba(255,255,235,0.5)'); g.addColorStop(0.65, 'rgba(255,255,235,0.12)'); g.addColorStop(1, 'rgba(30,40,20,0.22)'); x.fillStyle = g; polyPath(x, p, Q); x.fill(); continue; }
    const cloth = f.kind === 'tent' || f.kind === 'pavilion', c = cloth ? CANVAS[f.s % CANVAS.length] : f.kind === 'wagon' && !f.wreck ? CANVAS[4] : f.kind === 'haystack' ? [232, 200, 104] : f.kind === 'cocoon' ? [240, 238, 230] : f.kind === 'gibbet' ? [176, 172, 168] : f.kind === 'bow' || f.kind === 'stern' ? [186, 150, 110] : [204, 164, 112];
    x.fillStyle = sn(c); polyPath(x, p, Q); x.fill();
    if (f.kind === 'tent') { x.fillStyle = 'rgba(40,30,20,0.16)'; const w = f.w / 2, h = f.h / 2; polyPath(x, [[-w, 0], [w, 0], [w, h], [-w, h]].map(([a, b]) => propPoint(f, a, b)), Q); x.fill(); }
    if (f.kind === 'pavilion') { x.fillStyle = 'rgba(255,255,255,0.45)'; for (let k = 0; k < 12; k += 2) { polyPath(x, [[f.x, f.y], p[k], p[(k + 1) % 12]], Q); x.fill(); } }
  }
}
// Pensas: matala, tiheä ryteikkö ilman runkoa
function bushPath(ctx, b, P) {
  const q = makeRng(b.s), n = 9, ph = q.f() * TAU, pts = []; for (let k = 0; k < n; k++) { const a = ph + k / n * TAU, d = b.r * q.rf(0.72, 0.92); pts.push([(b.x + Math.cos(a) * d) * P, (b.y + Math.sin(a) * d) * P]); }
  ctx.beginPath(); ctx.moveTo(...pts[0]);
  for (let k = 0; k < n; k++) { const a = pts[k], c = pts[(k + 1) % n], mx = (a[0] + c[0]) / 2 - b.x * P, my = (a[1] + c[1]) / 2 - b.y * P; ctx.quadraticCurveTo(b.x * P + mx * 1.38, b.y * P + my * 1.38, ...c); }
  ctx.closePath();
}
function drawBushes(ctx, m, P) {
  ctx.save(); ctx.strokeStyle = INK; ctx.lineCap = ctx.lineJoin = 'round';
  for (const b of m.bushes) {
    const q = makeRng(b.s ^ 0x77); bushPath(ctx, b, P); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = Math.max(0.9, P * 0.04); ctx.stroke(); ctx.lineWidth = Math.max(0.6, P * 0.025);
    ctx.beginPath(); for (let k = 0; k < 6; k++) { const a = q.f() * TAU, d = b.r * q.rf(0.1, 0.6) * P, x = b.x * P + Math.cos(a) * d, y = b.y * P + Math.sin(a) * d, w = 0.11 * P; ctx.moveTo(x - w, y + w * 0.5); ctx.quadraticCurveTo(x - w * 0.5, y - w, x, y + w * 0.2); ctx.quadraticCurveTo(x + w * 0.5, y - w, x + w, y + w * 0.5); } ctx.stroke();
  }
  ctx.restore();
}
function drawVillageOutdoors(ctx, m, P, mask, rng, pix) {
  const C = m.cols, R = m.rows;
  const onGround = (u, v) => u < 0 || v < 0 || u >= C || v >= R || mask[pix(u, v)] === M_GROUND;
  ctx.save(); ctx.strokeStyle = INK; ctx.fillStyle = INK; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // Pellot: reunaviiva ja vaot
  for (const f of m.fields || []) {
    if (f.orchard) { ctx.lineWidth = Math.max(0.8, P * 0.03); ctx.setLineDash([P * 0.25, P * 0.15]); ctx.strokeRect(f.x * P, f.y * P, f.w * P, f.h * P); ctx.setLineDash([]); continue; }
    ctx.lineWidth = Math.max(1, P * 0.045); ctx.strokeRect(f.x * P, f.y * P, f.w * P, f.h * P);
    ctx.lineWidth = Math.max(0.7, P * 0.025); ctx.beginPath();
    const fr = makeRng(Math.round(f.x * 131 + f.y * 17));
    if (f.vert) for (let x = f.x + 0.3; x < f.x + f.w - 0.15; x += 0.33) { ctx.moveTo(x * P, (f.y + 0.2) * P); ctx.lineTo((x + fr.rf(-0.04, 0.04)) * P, (f.y + f.h - 0.2) * P); }
    else for (let y = f.y + 0.3; y < f.y + f.h - 0.15; y += 0.33) { ctx.moveTo((f.x + 0.2) * P, y * P); ctx.lineTo((f.x + f.w - 0.2) * P, (y + fr.rf(-0.04, 0.04)) * P); }
    ctx.stroke();
  }
  // Tiet: reunaviivat katkaistaan toisen tien ja talojen kohdalla; sorapisteitys
  const edges = new Path2D(), gravel = new Path2D(), gr = Math.max(0.5, P * 0.02);
  m.roads.forEach((r, ri) => {
    const S = [];
    for (let i = 0; i + 1 < r.pts.length; i++) {
      const [ax, ay] = r.pts[i], [bx, by] = r.pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.2));
      for (let k = 0; k < n; k++) S.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]);
    }
    S.push(r.pts.at(-1));
    const others = m.roads.filter((_, k) => k !== ri);
    const norm = i => { const a = S[Math.max(0, i - 1)], b = S[Math.min(S.length - 1, i + 1)], tx = b[0] - a[0], ty = b[1] - a[1], tl = Math.hypot(tx, ty) || 1; return [-ty / tl, tx / tl]; };
    for (const side of [-1, 1]) {
      let pen = false;
      for (let i = 0; i < S.length; i++) {
        const [nx, ny] = norm(i), w = r.hw + Math.sin(i * 0.18 + side * 2) * 0.07 + Math.sin(i * 0.074 + ri) * 0.08;
        const px = S[i][0] + nx * side * w, py = S[i][1] + ny * side * w;
        if (!onGround(px, py) || others.some(o => polyDist(o.pts, px, py) < o.hw - 0.02)) { pen = false; continue; }
        if (polyDist(r.pts, px, py) < w - 0.08) continue;   // jyrkän mutkan sisäkaarteessa reunaviiva ei tee silmukkaa
        if (pen) edges.lineTo(px * P, py * P); else edges.moveTo(px * P, py * P);
        pen = true;
      }
    }
    for (let i = 0; i < S.length; i++) for (let k = 0; k < 2; k++) {
      if (rng.f() < 0.55) continue;
      const [nx, ny] = norm(i), b = (rng.f() - 0.5) * 2 * r.hw * 0.85, x = S[i][0] + nx * b, y = S[i][1] + ny * b;
      if (x < 0 || y < 0 || x >= C || y >= R || !onGround(x, y)) continue;
      gravel.moveTo(x * P + gr, y * P); gravel.arc(x * P, y * P, gr, 0, TAU);
    }
  });
  ctx.lineWidth = Math.max(1, P * 0.05); ctx.stroke(edges); ctx.fill(gravel);
  if (m.stream) drawStream(ctx, m, P, onGround);
  // Puut: aaltoreunainen latvus, muutama sisäviiva ja runko
  if (m.cliff) drawCliffs(ctx, m, P, m.cliff, m.encCave ? { skip: (x, y) => m.encCave.cave(x, y) < 0 } : {});
  if (m.drop) drawDrop(ctx, m, P, mask, pix);
  if (m.fall) drawFall(ctx, m.fall, P, makeRng);
  if (m.fall && m.crossings?.length) drawSteps(ctx, m.crossings[0].cells, P, makeRng);
  if (m.rough) drawRough(ctx, m, P);
  if (m.bog) drawBoards(ctx, streamBridges(m, m.bog), P);
  if (m.landings) { drawBoards(ctx, m.landings, P); drawRope(ctx, m, P); if (!m.looseOut?.items.has(m.raft)) drawRaft(ctx, m.raft, P); }
  if (m.debris) drawDebris(ctx, m, P);
  if (m.barrow) drawStones(ctx, m, P);
  if (m.encounter) { drawStones(ctx, m, P); drawProps(ctx, m, P); if (m.bushes?.length) drawBushes(ctx, m, P); }
  for (const t of m.trees || []) {
    if (t.look && t.look !== 'broad') { drawTreeLook(ctx, t, P); continue; }
    const tr = makeRng(t.s), nb = tr.ri(7, 10), ph = tr.f() * TAU;
    ctx.beginPath();
    for (let k = 0; k <= 60; k++) {
      const a = k / 60 * TAU, rad = t.r * (0.84 + 0.16 * Math.abs(Math.sin(a * nb / 2 + ph)));
      const x = (t.x + Math.cos(a) * rad) * P, y = (t.y + Math.sin(a) * rad) * P;
      k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath(); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = Math.max(1, P * 0.05); ctx.stroke();
    ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(t.x * P, t.y * P, trunkR(t) * 0.75 * P, 0, TAU); ctx.fill();
    ctx.lineWidth = Math.max(0.7, P * 0.028); ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      const a = tr.f() * TAU, d = t.r * tr.rf(0.25, 0.5), cx = t.x + Math.cos(a) * d, cy = t.y + Math.sin(a) * d, s = tr.f() * TAU;
      ctx.moveTo((cx + Math.cos(s) * t.r * 0.22) * P, (cy + Math.sin(s) * t.r * 0.22) * P);
      ctx.arc(cx * P, cy * P, t.r * 0.22 * P, s, s + 1.8);
    }
    ctx.stroke();
    ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(t.x * P, t.y * P, Math.max(1, P * 0.07), 0, TAU); ctx.fill();
  }
  if (m.webs) drawWebs(ctx, m, P);
  // Aidat: viiva ja tolpat
  ctx.lineWidth = Math.max(1, P * 0.045); ctx.beginPath();
  for (const [x0, y0, x1, y1] of m.fences || []) { ctx.moveTo(x0 * P, y0 * P); ctx.lineTo(x1 * P, y1 * P); }
  ctx.stroke();
  ctx.fillStyle = INK; const ps = Math.max(2, P * 0.13);
  for (const [x0, y0, x1, y1] of m.fences || []) {
    const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(L / 0.9));
    for (let k = 0; k <= n; k++) { const x = x0 + (x1 - x0) * k / n, y = y0 + (y1 - y0) * k / n; ctx.fillRect(x * P - ps / 2, y * P - ps / 2, ps, ps); }
  }
  ctx.restore();
}

// Talon katto (aumakatto) Foundryn kattotiileksi: olkikattomainen viivoitus, harja ja taitteet.
// Katto peittää talon seinineen; Foundry häivyttää sen, kun hahmo menee sen alle.
const ROOF_OV = 0.42;
function advRoof(cv, b, P, seed, mat, snow = false) {
  const W = cv.width, H = cv.height, r = roofRect(b), N = makeNoise((seed ^ 0x70f1) >>> 0);
  const hsh = (a, c, k) => { let h = (Math.imul(a, 374761393) + Math.imul(c, 668265263) + Math.imul(k, 1274126177) + seed) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
  const base = mat === 'tile' ? [198, 108, 78] : [214, 180, 116], moss = [150, 160, 96];
  const x = cv.getContext('2d'), img = x.getImageData(0, 0, W, H), d = img.data;
  const horiz = r.w >= r.h, L = horiz ? r.w : r.h, S = horiz ? r.h : r.w, hs = S / 2;
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const o = (py * W + px) * 4; if (!d[o + 3]) continue;
    const gx = (px + 0.5) / P, gy = (py + 0.5) / P;
    let lit = 1, row, along;
    if (b.round) {
      const dx = gx - (b.cx - r.x), dy = gy - (b.cy - r.y), rr = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
      lit = 0.88 - 0.14 * (dx + dy) / (rr * Math.SQRT2 + 1e-6); row = (b.R + ROOF_OV) - rr; along = a * Math.max(1, rr);
    } else {
      const u = horiz ? gx : gy, v = horiz ? gy : gx;
      const dTop = v, dBot = S - v, dL = u, dR = L - u, m0 = Math.min(dTop, dBot, dL, dR);
      // Valo luoteesta: pohjoinen ja länsi valossa, etelä ja itä varjossa
      if (m0 === dTop) { row = dTop; along = u; lit = 1.0; }
      else if (m0 === dL) { row = dL; along = v; lit = 0.93; }
      else if (m0 === dR) { row = dR; along = v; lit = 0.8; }
      else { row = dBot; along = u; lit = 0.74; }
      if (!horiz && (m0 === dTop || m0 === dBot)) lit = m0 === dTop ? 0.93 : 0.8;   // pystykatossa lappeet länteen ja itään
      if (!horiz && (m0 === dL || m0 === dR)) lit = m0 === dL ? 1.0 : 0.74;
      lit *= 0.9 + 0.1 * Math.min(1, row / hs);   // räystäs hieman tummempi
    }
    let c;
    if (mat === 'tile') {
      const rr = Math.floor(row * 4), off = rr & 1 ? 0.15 : 0, k = Math.floor((along + off) / 0.3), fr = row * 4 - rr, fa = (along + off) / 0.3 - k;
      const t = (0.84 + 0.22 * hsh(rr, k, 3)) * (fr > 0.82 || fa < 0.06 ? 0.75 : 1) * (0.97 + 0.06 * N.v(along * 0.6, row * 0.6));
      c = [base[0] * t, base[1] * t, base[2] * t];
    } else {
      const t = 0.88 + 0.16 * N.v(along * 7, row * 0.7) + 0.06 * (N.fbm(along * 0.4, row * 0.4) - 0.5), mz = Math.max(0, N.fbm(along * 0.35 + 9, row * 0.35 + 3) - 0.58) * 2.2;
      c = [(base[0] + (moss[0] - base[0]) * mz) * t, (base[1] + (moss[1] - base[1]) * mz) * t, (base[2] + (moss[2] - base[2]) * mz) * t];
    }
    if (snow) { const cover = clamp(0.96 - Math.max(0, N.fbm(gx * 0.9 + 4, gy * 0.9 + 8) - 0.6) * 3 - (row < 0.12 ? 0.35 : 0), 0.45, 0.96); c = blend(c, [242, 246, 252], cover); lit = 0.45 + 0.55 * lit; }
    d[o] = clamp(d[o] * c[0] * lit / 255, 0, 255); d[o + 1] = clamp(d[o + 1] * c[1] * lit / 255, 0, 255); d[o + 2] = clamp(d[o + 2] * c[2] * lit / 255, 0, 255);
  }
  x.putImageData(img, 0, 0); return cv;
}
function roofRect(b) {
  if (b.tilt) { const t = b.tilt, c = Math.abs(Math.cos(t.a)), s = Math.abs(Math.sin(t.a)), W = t.w + 2 * ROOF_OV, H = t.h + 2 * ROOF_OV, w = W * c + H * s, h = W * s + H * c; return { x: t.cx - w / 2, y: t.cy - h / 2, w, h }; }
  return { x: b.x - ROOF_OV, y: b.y - ROOF_OV, w: b.w + 2 * ROOF_OV, h: b.h + 2 * ROOF_OV };
}
function renderRoundRoof(b, P, seed, openings) {
  const r = roofRect(b), cv = document.createElement('canvas');
  cv.width = Math.round(r.w * P); cv.height = Math.round(r.h * P);
  const ctx = cv.getContext('2d'), rng = makeRng(seed >>> 0);
  const cx = (b.cx - r.x) * P, cy = (b.cy - r.y) * P, Rr = (b.R + ROOF_OV * 0.9) * P;
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cx, cy, Rr, 0, TAU); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, Rr, 0, TAU); ctx.clip();
  ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(0.6, P * 0.022); ctx.beginPath();
  const rings = 4, ringR = q => Rr * (0.12 + q * (0.88 / rings));
  for (let q = 0; q < rings; q++) {
    const r0 = ringR(q), r1 = ringR(q + 1), n = Math.max(8, Math.round(TAU * r1 / (P * 0.17))), off = rng.f() * TAU;
    for (let k = 0; k < n; k++) { const a = off + k / n * TAU + rng.rf(-0.02, 0.02), s0 = r0 + rng.rf(0, P * 0.06); ctx.moveTo(cx + Math.cos(a) * s0, cy + Math.sin(a) * s0); ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); }
  }
  ctx.stroke();
  ctx.lineWidth = Math.max(0.8, P * 0.03);
  for (let q = 1; q < rings; q++) { ctx.beginPath(); ctx.arc(cx, cy, ringR(q), 0, TAU); ctx.stroke(); }
  ctx.restore();
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(cx, cy, ringR(0), 0, TAU); ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1.5, P * 0.08); ctx.beginPath(); ctx.arc(cx, cy, Rr - ctx.lineWidth / 2, 0, TAU); ctx.stroke();
  // Ovet räystääseen kuten suorakaidekatossa
  for (const o of openings) {
    if (o.kind !== 'door' || Math.hypot(o.x - b.cx, o.y - b.cy) > b.R + 0.6) continue;
    const a = Math.atan2(o.y - b.cy, o.x - b.cx), hw = o.hw * P, depth = (ROOF_OV + 0.3) * P;
    ctx.save(); ctx.translate(cx + Math.cos(a) * Rr, cy + Math.sin(a) * Rr); ctx.rotate(a + Math.PI / 2);   // +y sisäänpäin
    ctx.fillStyle = '#fff'; ctx.fillRect(-hw, -3, 2 * hw, depth + 3);
    ctx.lineWidth = Math.max(1, P * 0.045); ctx.beginPath(); ctx.moveTo(-hw, 0); ctx.lineTo(-hw, depth); ctx.lineTo(hw, depth); ctx.lineTo(hw, 0); ctx.stroke();
    ctx.lineWidth = Math.max(1.5, P * 0.07); ctx.beginPath(); ctx.moveTo(-hw * 0.8, depth * 0.45); ctx.lineTo(hw * 0.8, depth * 0.45); ctx.stroke();
    ctx.restore();
  }
  return cv;
}
// adv: 'tile' tai 'thatch' = edistynyt väritys (materiaalin tekstuuri ja lappeiden valo ja varjo)
// snow: talvella lumi peittää katon
function renderRoof(b, P, seed, openings = [], tint = null, adv = null, snow = false) {
  if (b.tilt) {   // vino talo: katto piirretään suorana ja käännetään
    const t = b.tilt, c = Math.cos(t.a), s = Math.sin(t.a), r = roofRect(b), out = document.createElement('canvas'), x = out.getContext('2d');
    const flat = renderRoof({ x: t.cx - t.w / 2, y: t.cy - t.h / 2, w: t.w, h: t.h }, P, seed, openings.map(o => { const [u, v] = tiltLocal(t, o.x, o.y); return { ...o, x: t.cx + u, y: t.cy + v, nx: o.nx * c + o.ny * s, ny: o.ny * c - o.nx * s }; }), tint, adv, snow);
    out.width = Math.round(r.w * P); out.height = Math.round(r.h * P); x.translate(out.width / 2, out.height / 2); x.rotate(t.a); x.drawImage(flat, -flat.width / 2, -flat.height / 2); return out;
  }
  if (adv) return advRoof(renderRoof(b, P, seed, openings), b, P, seed, adv, snow);
  if (tint) return tintCanvas(renderRoof(b, P, seed, openings), snow ? '#e9eef5' : tint);
  if (b.round) return renderRoundRoof(b, P, seed, openings);
  const r = roofRect(b), cv = document.createElement('canvas');
  cv.width = Math.round(r.w * P); cv.height = Math.round(r.h * P);
  const ctx = cv.getContext('2d'), rng = makeRng(seed >>> 0), horiz = r.w >= r.h;
  const L = horiz ? r.w : r.h, S = horiz ? r.h : r.w, hs = S / 2;
  const pt = (u, v) => horiz ? [u * P, v * P] : [v * P, u * P];
  const poly = pts => { ctx.beginPath(); pts.forEach(([u, v], k) => { const [x, y] = pt(u, v); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); };
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  const facets = [
    { pts: [[0, 0], [L, 0], [L - hs, hs], [hs, hs]], along: true },
    { pts: [[0, S], [L, S], [L - hs, hs], [hs, hs]], along: true },
    { pts: [[0, 0], [hs, hs], [0, S]], along: false },
    { pts: [[L, 0], [L - hs, hs], [L, S]], along: false },
  ];
  ctx.strokeStyle = INK; ctx.lineCap = 'round';
  for (const f of facets) {
    ctx.save(); poly(f.pts); ctx.clip();
    ctx.lineWidth = Math.max(0.6, P * 0.022); ctx.beginPath();
    // Olki: lyhyitä viivoja räystäältä harjalle, rivit hieman porrastettuina
    if (f.along) for (let u = 0.08; u < L; u += 0.17) { const j = rng.rf(-0.03, 0.03), a = rng.rf(0, 0.25); const [x0, y0] = pt(u + j, a), [x1, y1] = pt(u + j, S - rng.rf(0, 0.25)); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
    else for (let v = 0.08; v < S; v += 0.17) { const j = rng.rf(-0.03, 0.03); const [x0, y0] = pt(rng.rf(0, 0.2), v + j), [x1, y1] = pt(L - rng.rf(0, 0.2), v + j); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
    ctx.stroke(); ctx.restore();
  }
  // Harja, taitteet ja reuna
  ctx.lineWidth = Math.max(1, P * 0.05); ctx.beginPath();
  for (const [a, c] of [[[hs, hs], [L - hs, hs]], [[0, 0], [hs, hs]], [[0, S], [hs, hs]], [[L, 0], [L - hs, hs]], [[L, S], [L - hs, hs]]]) {
    const [x0, y0] = pt(...a), [x1, y1] = pt(...c); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
  }
  ctx.stroke();
  ctx.lineWidth = Math.max(1.5, P * 0.08); ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, cv.width - ctx.lineWidth, cv.height - ctx.lineWidth);
  // Ovet ja ikkunat räystääseen, jotta pelaajat näkevät ne katon päältä:
  // ovi = lovi räystäässä ja oven lehti, ikkuna = kapea aukko ja lasin viiva.
  const X = x => (x - r.x) * P, Y = y => (y - r.y) * P;
  for (const o of openings) {
    if ((o.kind !== 'door' && o.kind !== 'window') || o.secret) continue;
    if (o.x < b.x - 0.6 || o.x > b.x + b.w + 0.6 || o.y < b.y - 0.6 || o.y > b.y + b.h + 0.6) continue;
    const door = o.kind === 'door', side = Math.abs(o.nx) > Math.abs(o.ny);
    const out = side ? Math.sign(o.nx) : Math.sign(o.ny);
    const hw = (door ? o.hw : o.hw * 0.8) * P, depth = (door ? ROOF_OV + 0.3 : ROOF_OV * 0.75) * P;
    // Reuna, jolle aukko osuu, ja suunta sisäänpäin
    const ex = side ? X(out > 0 ? r.x + r.w : r.x) : X(o.x), ey = side ? Y(o.y) : Y(out > 0 ? r.y + r.h : r.y);
    const ix = side ? -out : 0, iy = side ? 0 : -out;     // sisäänpäin
    const tx = side ? 0 : 1, ty = side ? 1 : 0;           // seinän suuntaan
    const q = (a, d) => [ex + tx * a + ix * d, ey + ty * a + iy * d];
    ctx.beginPath(); [q(-hw, -2), q(hw, -2), q(hw, depth), q(-hw, depth)].forEach(([x, y], k) => k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath();
    ctx.fillStyle = '#fff'; ctx.fill();
    ctx.lineWidth = Math.max(1, P * 0.045); ctx.strokeStyle = INK;
    ctx.beginPath();
    for (const [a, c] of [[q(-hw, 0), q(-hw, depth)], [q(-hw, depth), q(hw, depth)], [q(hw, depth), q(hw, 0)]]) { ctx.moveTo(...a); ctx.lineTo(...c); }
    ctx.stroke();
    ctx.beginPath();
    if (door) { ctx.lineWidth = Math.max(1.5, P * 0.07); const [x0, y0] = q(-hw * 0.8, depth * 0.45), [x1, y1] = q(hw * 0.8, depth * 0.45); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
    else { ctx.lineWidth = Math.max(1, P * 0.03); const [x0, y0] = q(-hw, depth * 0.5), [x1, y1] = q(hw, depth * 0.5); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
    ctx.stroke();
  }
  return cv;
}

// Rakennusten yksityiskohdat: maa ja tie ulkona, väliseinät, aukot muurissa, tulisijat, soihdut ja kaivo.
function drawStructureDetails(ctx, m, opt, P, mask, pix, rng, dB) {
  const C = m.cols, R = m.rows, W = C * P, rd = m.road;
  const inField = (u, v) => (m.fields || []).some(f => u > f.x && u < f.x + f.w && v > f.y && v < f.y + f.h);
  const inRoad = (u, v) => { if (m.roadDist && (m.roadDist(u, v) < 0.15 || inField(u, v))) return true; if (!rd) return false; const a = (u - rd.x) * rd.dx + (v - rd.y) * rd.dy, b = (u - rd.x) * -rd.dy + (v - rd.y) * rd.dx; return a > -0.3 && Math.abs(b) < rd.hw + 0.25; };
  if (m.outside === 'ground') {
    // Harvaa pisteitystä ja ruohotupsuja, tiheämpää rakennusten vierellä
    ctx.fillStyle = INK; ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.8, P * 0.03); ctx.lineCap = 'round';
    const dots = new Path2D(), tufts = new Path2D();
    for (let cy = 0; cy < R; cy++) for (let cx = 0; cx < C; cx++) for (let k = 0; k < 6; k++) {
      const u = cx + rng.f(), v = cy + rng.f(), c = rng.f(), e = rng.f(), i = pix(u, v);
      if (mask[i] !== M_GROUND || inRoad(u, v) || (m.streamDist && m.streamDist(u, v) < 0.15)) continue;
      const near = Math.exp(-(dB[i] / 3 / P) / 1.2) * (m.fortress || m.village || m.camp || m.harbor ? 0.4 : 1);
      if (c < 0.06 + 0.25 * near) { const rr = Math.max(0.5, P * (0.012 + e * 0.018)); dots.moveTo(u * P + rr, v * P); dots.arc(u * P, v * P, rr, 0, TAU); }
      else if (c > 0.985) {
        const s = P * (0.14 + e * 0.08);
        for (const a of [-0.45, 0, 0.45]) { tufts.moveTo(u * P, v * P); tufts.lineTo(u * P + Math.sin(a) * s, v * P - Math.cos(a) * s); }
      }
    }
    ctx.fill(dots); ctx.stroke(tufts);
  }
  // Yläkerroksen ilma-alue: maa näkyy alhaalla haaleana (harvaa harmaata pisteitystä)
  if (airBelow(m)) {
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = Math.max(0.7, P * 0.025); ctx.lineCap = 'round';
    const dots = new Path2D(), tufts = new Path2D();
    for (let cy = 0; cy < R; cy++) for (let cx = 0; cx < C; cx++) for (let k = 0; k < 5; k++) {
      const u = cx + rng.f(), v = cy + rng.f(), c = rng.f(), e = rng.f();
      if (mask[pix(u, v)] !== M_AIR) continue;
      if (c < 0.1) { const rr = Math.max(0.5, P * (0.012 + e * 0.016)); dots.moveTo(u * P + rr, v * P); dots.arc(u * P, v * P, rr, 0, TAU); }
      else if (c > 0.99) { const sz = P * (0.12 + e * 0.06); for (const a of [-0.45, 0, 0.45]) { tufts.moveTo(u * P, v * P); tufts.lineTo(u * P + Math.sin(a) * sz, v * P - Math.cos(a) * sz); } }
    }
    ctx.fill(dots); ctx.stroke(tufts);
  }
  // Vesi: lyhyitä aaltoviivoja, tiheämmin rungon vierellä; kannella lankut
  if (m.outside === 'water' || m.harbor || m.waterBelow || m.river) {
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.8, P * 0.03); ctx.lineCap = 'round';
    const waves = new Path2D();
    for (let cy = 0; cy < R; cy++) for (let cx = 0; cx < C; cx++) for (let k = 0; k < 3; k++) {
      const u = cx + rng.f(), v = cy + rng.f(), c = rng.f(), e = rng.f(), i = pix(u, v);
      const pool = mask[i] === 2 && m.seaWater?.(u, v);
      if (!pool && (mask[i] !== M_AIR || (m.isWater && !m.isWater(u, v)))) continue;
      if (m.ice && !inLead(m, u, v)) continue;
      const near = pool ? 0.8 : Math.exp(-(dB[i] / 3 / P) / 1.5);
      if (c > (m.river ? 0.1 : 0.012) + 0.22 * near * near) continue;
      const len = P * (0.25 + e * 0.2), x = u * P, y = v * P, a = len * 0.18;
      waves.moveTo(x - len / 2, y);
      waves.quadraticCurveTo(x - len / 4, y - a * 2, x, y); waves.quadraticCurveTo(x + len / 4, y + a * 2, x + len / 2, y);
    }
    ctx.stroke(waves);
    if (m.ice) { const cr = makeRng((opt.seed ^ 0x1ce) >>> 0), spots = []; for (let n = C * R / 9 | 0; n--;) spots.push([cr.rf(0, C), cr.rf(0, R)]); iceCracks(ctx, P, cr, spots, (x, y) => x > 0 && y > 0 && x < C && y < R && m.isWater(x, y) && mask[pix(x, y)] === M_AIR && !inLead(m, x, y)); }
  }
  if (m.bridgeLines) { ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.7, P * 0.03); ctx.beginPath(); for (const [x0, y0, x1, y1] of m.bridgeLines) { ctx.moveTo(x0 * P, y0 * P); ctx.lineTo(x1 * P, y1 * P); } ctx.stroke(); }
  if (m.jetties) drawRiverLife(ctx, m, P);
  // Rantakallio kellarikerroksessa: viiva kallion ja meren rajaan; meriluolan laituri lankkuineen
  if (m.cliffQ != null) {
    const Q = m.cliffQ; ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1.5, P * 0.08); ctx.lineCap = 'butt'; ctx.beginPath();
    for (let x = 0; x < C; x += 0.1) if (mask[pix(x + 0.05, Q - 0.15)] === 0 && mask[pix(x + 0.05, Q + 0.15)] === M_AIR) { ctx.moveTo(x * P, Q * P); ctx.lineTo((x + 0.1) * P, Q * P); }
    ctx.stroke();
  }
  if (m.seaCave) {
    // Altaan ranta: viiva kuivan lattian ja veden rajaan
    { const sc = m.seaCave; ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.04); ctx.beginPath();
      for (let x = sc.cx - sc.rx * 1.3; x < sc.cx + sc.rx * 1.3; x += 0.1) for (let y = sc.cy - sc.ry * 1.3; y < sc.Q; y += 0.1) {
        if (mask[pix(x + 0.05, y)] !== 2 || m.seaWater(x + 0.05, y)) continue;
        if (m.seaWater(x + 0.05, y + 0.1)) { ctx.moveTo(x * P, (y + 0.1) * P); ctx.lineTo((x + 0.1) * P, (y + 0.1) * P); }
      }
      ctx.stroke(); }
    const pr = m.seaCave.pier, x0 = pr.x * P, y0 = pr.y * P, w = pr.w * P, h = pr.h * P;
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, w, h); ctx.clip();
    ctx.strokeStyle = 'rgba(26,24,22,0.45)'; ctx.lineWidth = Math.max(0.6, P * 0.018); ctx.beginPath();
    for (let yy = y0 + P / 3; yy < y0 + h - 1; yy += P / 3) { ctx.moveTo(x0, yy); ctx.lineTo(x0 + w, yy); }
    ctx.stroke(); ctx.restore();
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.05); ctx.beginPath();
    const wet = (x, y) => m.seaWater(x, y);
    // Reunaviiva vain veden puolelle (laiturin pää ja sivut altaan kohdalla)
    for (let yy = pr.y; yy < pr.y + pr.h; yy += 0.1) for (const [x, ox] of [[pr.x, -0.15], [pr.x + pr.w, 0.15]]) if (wet(x + ox, yy + 0.05)) { ctx.moveTo(x * P, yy * P); ctx.lineTo(x * P, (yy + 0.1) * P); }
    for (let xx = pr.x; xx < pr.x + pr.w; xx += 0.1) if (wet(xx + 0.05, pr.y + pr.h + 0.15)) { ctx.moveTo(xx * P, (pr.y + pr.h) * P); ctx.lineTo((xx + 0.1) * P, (pr.y + pr.h) * P); }
    ctx.stroke();
    ctx.fillStyle = INK; const pp = Math.max(2, P * 0.17);
    for (const [x, y] of [[pr.x, pr.y + pr.h], [pr.x + pr.w, pr.y + pr.h], [pr.x, pr.y + pr.h / 2], [pr.x + pr.w, pr.y + pr.h / 2]]) if (wet(x + (x === pr.x ? -0.2 : 0.2), y - 0.2)) ctx.fillRect(x * P - pp / 2, y * P - pp / 2, pp, pp);
  }
  if (m.ship) {
    // Lankut kulkevat laivan pituussuunnassa (vaakaan), saumoja harvakseltaan
    const step = Math.max(2, Math.round(P / 12));
    ctx.strokeStyle = 'rgba(26,24,22,0.35)'; ctx.lineWidth = Math.max(0.5, P * 0.012); ctx.beginPath();
    for (let y = P / 3; y < R * P; y += P / 3) {
      let run = -1;
      for (let x = 0; x <= C * P; x += step) {
        const on = x < C * P && mask[clamp(y | 0, 0, R * P - 1) * C * P + (x | 0)] === 1;
        if (on && run < 0) run = x;
        if (!on && run >= 0) { if (x - step - run > 2) { ctx.moveTo(run, y); ctx.lineTo(x - step, y); } run = -1; }
      }
    }
    const pr = makeRng(17);
    for (let y = P / 3; y < R * P; y += P / 3) for (let x = pr.rf(0, P * 2); x < C * P; x += P * pr.rf(1.8, 3.2)) {
      if (mask[clamp(y | 0, 0, R * P - 1) * C * P + (x | 0)] === 1 && mask[clamp((y + P / 3) | 0, 0, R * P - 1) * C * P + (x | 0)] === 1) { ctx.moveTo(x, y); ctx.lineTo(x, y + P / 3); }
    }
    ctx.stroke();
    // Pääkannella keulapuu ja peräsin; peräkannella alemman kannen ääriviiva katkoviivalla
    const S = m.ship;
    if (m.shipKind === 'castle') {
      ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.04); ctx.setLineDash([P * 0.25, P * 0.18]); ctx.beginPath();
      S.poly.forEach(([x, y], k) => k ? ctx.lineTo(x * P, y * P) : ctx.moveTo(x * P, y * P)); ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
    }
    if (m.shipKind === 'deck') {
      ctx.strokeStyle = INK; ctx.lineCap = 'round';
      const bx = S.X(S.bow - 0.6), ex = S.X(S.bow + Math.min(5, S.L * 0.14));
      ctx.lineWidth = P * 0.22; ctx.beginPath(); ctx.moveTo(bx * P, S.cy * P); ctx.lineTo(ex * P, S.cy * P); ctx.stroke();
      ctx.lineWidth = Math.max(1, P * 0.035); ctx.beginPath();
      for (const sd of [-1, 1]) { ctx.moveTo(ex * P, S.cy * P); ctx.lineTo(S.X(S.bow - 3) * P, (S.cy + sd * S.halfW(S.bow - 3) * 0.8) * P); }
      ctx.stroke();
      const rx0 = S.X(S.aft), rx1 = S.X(S.aft - 1.1);
      ctx.fillStyle = INK; ctx.beginPath(); ctx.rect(Math.min(rx0, rx1) * P, (S.cy - 0.17) * P, Math.abs(rx1 - rx0) * P, P * 0.34); ctx.fill();
    }
  }
  if (m.scatter?.length) drawScatter(ctx, m, P);
  if (m.roads) drawVillageOutdoors(ctx, m, P, mask, rng, pix);
  // Tie: kaksi hieman mutkittelevaa reunaviivaa ja harvaa sorapisteitystä
  if (rd) {
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.05); ctx.lineCap = 'round'; ctx.beginPath();
    const len = Math.hypot(C, R);
    for (const side of [-1, 1]) {
      for (let s = 0; s <= len; s += 0.25) {
        const w = rd.hw + Math.sin(s * 0.9 + side * 2) * 0.08 + Math.sin(s * 0.37) * 0.1;
        const x = (rd.x + rd.dx * s - rd.dy * side * w) * P, y = (rd.y + rd.dy * s + rd.dx * side * w) * P;
        s ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
    }
    ctx.stroke();
    ctx.fillStyle = INK; ctx.beginPath();
    for (let s = 0.3; s < len; s += 0.12) {
      const b = (rng.f() - 0.5) * 2 * rd.hw * 0.85, x = (rd.x + rd.dx * s - rd.dy * b) * P, y = (rd.y + rd.dy * s + rd.dx * b) * P;
      if (rng.f() < 0.5 || x < 0 || y < 0 || x > W || y > R * P) continue;
      const rr = Math.max(0.5, P * 0.02); ctx.moveTo(x + rr, y); ctx.arc(x, y, rr, 0, TAU);
    }
    ctx.fill();
  }
  // Väliseinät
  ctx.strokeStyle = INK; ctx.lineWidth = P * 0.2; ctx.lineCap = 'square'; ctx.beginPath();
  for (const [x0, y0, x1, y1] of innerWalls(m)) { ctx.moveTo(x0 * P, y0 * P); ctx.lineTo(x1 * P, y1 * P); }
  ctx.stroke(); ctx.lineCap = 'butt';
  // Aukot muurissa
  const swingAll = opt.doorStyle !== 'plain';
  // Pielet ja kynnysviiva oviaukon poikki seinän keskilinjassa
  const jambs = (L, wt) => { ctx.lineWidth = Math.max(1, P * 0.05); ctx.beginPath(); for (const x of [-L / 2, L / 2]) { ctx.moveTo(x, -wt); ctx.lineTo(x, wt); } ctx.stroke();
    ctx.lineWidth = Math.max(0.8, P * 0.035); ctx.beginPath(); ctx.moveTo(-L / 2, 0); ctx.lineTo(L / 2, 0); ctx.stroke(); };
  for (const o of m.openings) {
    if (o.secret) continue;
    const swing = o.look ? o.look !== 'plain' : swingAll, back = o.turn & 2 ? -1 : 1;   // back = aukeaa toiselle puolelle
    ctx.save(); ctx.translate(o.x * P, o.y * P); ctx.rotate(Math.atan2(o.nx, -o.ny));   // x-akseli seinän suuntaan
    const L = o.hw * 2 * P;
    ctx.strokeStyle = INK; ctx.fillStyle = '#fff';
    const wt = Math.max(0.08, o.hd - (o.kind === 'gate' ? 0.5 : 0.22)) * P;   // seinän puolipaksuus
    if (o.gone) jambs(L, wt);   // avoin oviaukko
    else if (o.kind === 'door' && o.broken) {
      // Rikottu ovi: pielet ja kaatunut lehti sisäpuolella
      jambs(L, wt); fallenLeaf(ctx, 0, wt + P * 0.3, ((Math.round(o.x * 5) + Math.round(o.y * 3)) % 5 - 2) * 0.15, L * 0.85, P, Math.round(o.x * 977 + o.y * 131));
    } else if (o.grate) {
      // Rautaristikko tai portin laskuristikko: pielet ja rivi tankoja
      const n = Math.max(2, Math.round(o.hw * 4)), r = P * (o.kind === 'gate' ? 0.09 : 0.07);
      jambs(L, wt); ctx.fillStyle = INK;
      for (let k = 0; k <= n; k++) { ctx.beginPath(); ctx.arc(-L / 2 + r + (L - 2 * r) * k / n, 0, Math.max(1.2, r), 0, TAU); ctx.fill(); }
    } else if (o.kind === 'door' && swing) {
      // Kääntyvä ovi: lehti ja neljänneskaari sisäpuolelle (+y)
      const s = (((Math.round(o.x * 7) + Math.round(o.y * 13)) & 1) ? 1 : -1) * (o.turn & 1 ? -1 : 1);
      jambs(L, wt); swingLeaf(ctx, s * L / 2, wt * back, 0, back, -s, 0, L * 0.92, P);
    } else if (o.kind === 'door') {
      const th = P * 0.24;
      ctx.fillRect(-L / 2, -th / 2, L, th);
      ctx.lineWidth = Math.max(1, P * 0.05); ctx.strokeRect(-L / 2, -th / 2, L, th);
    } else if (o.kind === 'gate' && swing) {
      // Pariovet: molemmat puoliskot kääntyvät sisäänpäin
      jambs(L, wt);
      for (const s of [-1, 1]) swingLeaf(ctx, s * L / 2, wt * back, 0, back, -s, 0, L / 2 * 0.96, P, true);
      ctx.lineWidth = Math.max(1, P * 0.06); ctx.setLineDash([P * 0.08, P * 0.08]); ctx.beginPath(); ctx.moveTo(-L / 2, -wt * 0.3 * back); ctx.lineTo(L / 2, -wt * 0.3 * back); ctx.stroke(); ctx.setLineDash([]);
    } else if (o.kind === 'gate') {
      // Kaksiosainen portti ja nostoristikon ura
      const th = P * 0.3;
      ctx.fillRect(-L / 2, -th / 2, L, th);
      ctx.lineWidth = Math.max(1, P * 0.06); ctx.strokeRect(-L / 2, -th / 2, L / 2, th); ctx.strokeRect(0, -th / 2, L / 2, th);
      ctx.setLineDash([P * 0.08, P * 0.08]); ctx.beginPath(); ctx.moveTo(-L / 2, P * 0.42); ctx.lineTo(L / 2, P * 0.42); ctx.stroke(); ctx.setLineDash([]);
    } else if (o.kind === 'slit') {
      // Ampuma-aukko: kapea rako ulkopinnassa (ohut poikkiviiva) ja levenevä syvennys sisään
      const wo = (o.hd - 0.25) * P, hw = o.hw * P;
      ctx.lineWidth = Math.max(0.8, P * 0.035); ctx.beginPath(); ctx.moveTo(-hw * 1.6, -wo * 0.75); ctx.lineTo(hw * 1.6, -wo * 0.75); ctx.stroke();
    } else if (o.kind === 'window') {
      // Ikkuna: pielet ja kolme ohutta lasiviivaa seinän suuntaisesti
      const ww = Math.min(wt, P * 0.16);
      ctx.lineWidth = Math.max(1, P * 0.05); ctx.beginPath();
      for (const x of [-L / 2, L / 2]) { ctx.moveTo(x, -ww); ctx.lineTo(x, ww); }
      ctx.stroke();
      ctx.lineWidth = Math.max(0.7, P * 0.025); ctx.beginPath();
      for (const s of [-0.09, 0, 0.09]) { ctx.moveTo(-L / 2, s * P); ctx.lineTo(L / 2, s * P); }
      ctx.stroke();
    }
    ctx.restore();
  }
  // Tulisijat, soihdut, kaivot
  for (const f of [...m.features, ...(m.glow || []).filter(l => l.kind === 'lantern')]) {
    if (f.kind === 'hearth') {
      ctx.save(); ctx.translate(f.x * P, f.y * P); ctx.rotate(Math.atan2(f.nx, -f.ny));
      const L = P * 0.9, D = P * 0.5;
      ctx.fillStyle = '#fff'; ctx.fillRect(-L / 2, -D / 2, L, D);
      ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.05); ctx.strokeRect(-L / 2, -D / 2, L, D);
      // Kivinen tulisija: vinoviivoitus suorakaiteen sisällä
      ctx.lineWidth = Math.max(0.8, P * 0.03);
      ctx.save(); ctx.beginPath(); ctx.rect(-L / 2, -D / 2, L, D); ctx.clip();
      ctx.beginPath(); for (let k = -3; k <= 3; k++) { ctx.moveTo(k * L / 6 - D * 0.3, D / 2); ctx.lineTo(k * L / 6 + D * 0.3, -D / 2); } ctx.stroke();
      ctx.restore(); ctx.restore();
    } else if (f.kind === 'torch' || f.kind === 'lantern') {
      ctx.fillStyle = INK; ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1, P * 0.04);
      ctx.beginPath(); ctx.arc(f.x * P, f.y * P, P * 0.13, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(f.x * P, f.y * P, P * 0.045, 0, TAU); ctx.fill();
    } else if (f.kind === 'mast') {
      // Masto ja raakapuu poikittain
      ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1, P * 0.07);
      ctx.beginPath(); if (f.yardX) { ctx.moveTo((f.x - f.yard) * P, f.y * P); ctx.lineTo((f.x + f.yard) * P, f.y * P); } else { ctx.moveTo(f.x * P, (f.y - f.yard) * P); ctx.lineTo(f.x * P, (f.y + f.yard) * P); } ctx.stroke();
      ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(f.x * P, f.y * P, P * 0.36, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1, P * 0.05); ctx.beginPath(); ctx.arc(f.x * P, f.y * P, P * 0.2, 0, TAU); ctx.stroke();
    } else if (f.kind === 'hatch') {
      const x0 = (f.x - f.w / 2) * P, y0 = (f.y - f.h / 2) * P, w = f.w * P, h = f.h * P;
      ctx.fillStyle = '#fff'; ctx.fillRect(x0, y0, w, h);
      ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.07); ctx.strokeRect(x0 + P * 0.1, y0 + P * 0.1, w - P * 0.2, h - P * 0.2);
      ctx.lineWidth = Math.max(0.8, P * 0.03); ctx.beginPath();
      for (let x = x0 + P * 0.1 + P / 4; x < x0 + w - P * 0.15; x += P / 4) { ctx.moveTo(x, y0 + P * 0.1); ctx.lineTo(x, y0 + h - P * 0.1); }
      for (let y = y0 + P * 0.1 + P / 4; y < y0 + h - P * 0.15; y += P / 4) { ctx.moveTo(x0 + P * 0.1, y); ctx.lineTo(x0 + w - P * 0.1, y); }
      ctx.stroke();
    } else if (f.kind === 'barrel') {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.05);
      ctx.beginPath(); ctx.arc(f.x * P, f.y * P, P * 0.27, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.lineWidth = Math.max(0.8, P * 0.03); ctx.beginPath(); ctx.arc(f.x * P, f.y * P, P * 0.15, 0, TAU); ctx.stroke();
    } else if (f.kind === 'crate') {
      ctx.save(); ctx.translate(f.x * P, f.y * P); ctx.rotate(f.rot || 0);
      const a = P * 0.27; ctx.fillStyle = '#fff'; ctx.fillRect(-a, -a, 2 * a, 2 * a);
      ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.05); ctx.strokeRect(-a, -a, 2 * a, 2 * a);
      ctx.lineWidth = Math.max(0.8, P * 0.03); ctx.beginPath(); ctx.moveTo(-a, -a); ctx.lineTo(a, a); ctx.moveTo(a, -a); ctx.lineTo(-a, a); ctx.stroke();
      ctx.restore();
    } else if (f.kind === 'wheel') {
      ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.05);
      ctx.beginPath(); ctx.arc(f.x * P, f.y * P, P * 0.38, 0, TAU); ctx.stroke();
      ctx.beginPath(); for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; ctx.moveTo(f.x * P, f.y * P); ctx.lineTo((f.x + Math.cos(a) * 0.5) * P, (f.y + Math.sin(a) * 0.5) * P); } ctx.stroke();
    } else if (f.kind === 'campfire' || f.kind === 'firepit' || f.kind === 'beacon') {
      // Kivikehä, ristikkäin puut ja liekit; nuotion ympärillä kolme hirsipenkkiä
      const big = f.kind !== 'firepit', rr = f.kind === 'campfire' ? 0.62 : big ? 0.5 : 0.38, ns = big ? 11 : 8, fr = makeRng(Math.round(f.x * 131 + f.y * 977));
      ctx.lineWidth = Math.max(0.8, P * 0.035); ctx.strokeStyle = INK;
      for (let k = 0; k < ns; k++) { const a = k / ns * TAU; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc((f.x + Math.cos(a) * rr) * P, (f.y + Math.sin(a) * rr) * P, P * (big ? 0.13 : 0.09), 0, TAU); ctx.fill(); ctx.stroke(); }
      ctx.lineWidth = Math.max(1, P * (big ? 0.07 : 0.05)); ctx.lineCap = 'round'; ctx.beginPath();
      for (const a of [0.5, 2.1]) { const L = rr * 0.75; ctx.moveTo((f.x - Math.cos(a) * L) * P, (f.y - Math.sin(a) * L) * P); ctx.lineTo((f.x + Math.cos(a) * L) * P, (f.y + Math.sin(a) * L) * P); }
      ctx.stroke();
      ctx.lineWidth = Math.max(0.7, P * 0.025); ctx.beginPath();
      for (let k = 0; k < 5; k++) { const a = -Math.PI / 2 + (k - 2) * 0.45, L = rr * (0.45 + (k === 2 ? 0.25 : 0)); ctx.moveTo(f.x * P, f.y * P); ctx.quadraticCurveTo((f.x + Math.cos(a) * L * 0.5 + 0.05) * P, (f.y + Math.sin(a) * L * 0.5) * P, (f.x + Math.cos(a) * L) * P, (f.y + Math.sin(a) * L) * P); }
      ctx.stroke();
      if (f.kind === 'campfire') {
        const a0 = fr.f() * TAU;
        for (let k = 0; k < 3; k++) {
          const a = a0 + k * TAU / 3, bx = f.x + Math.cos(a) * 1.9, by = f.y + Math.sin(a) * 1.9;
          ctx.save(); ctx.translate(bx * P, by * P); ctx.rotate(a + Math.PI / 2);
          const L = P * 1.3, H = P * 0.32; ctx.fillStyle = '#fff'; ctx.lineWidth = Math.max(1, P * 0.045);
          ctx.beginPath(); ctx.roundRect(-L / 2, -H / 2, L, H, H / 2); ctx.fill(); ctx.stroke();
          ctx.lineWidth = Math.max(0.6, P * 0.02); ctx.beginPath(); ctx.moveTo(-L / 2 + H, 0); ctx.lineTo(L / 2 - H, 0); ctx.stroke();
          ctx.restore();
        }
      }
      ctx.lineCap = 'butt';
    } else if (f.kind === 'crane') {
      // Satamanosturi: pyöreä jalusta, puomi veden ylle ja koukku
      ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.06);
      ctx.beginPath(); ctx.arc(f.x * P, f.y * P, P * 0.55, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.lineWidth = Math.max(0.8, P * 0.03); ctx.beginPath();
      for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; ctx.moveTo((f.x + Math.cos(a) * 0.18) * P, (f.y + Math.sin(a) * 0.18) * P); ctx.lineTo((f.x + Math.cos(a) * 0.5) * P, (f.y + Math.sin(a) * 0.5) * P); }
      ctx.stroke();
      const ex = f.x + Math.cos(f.a) * 2.6, ey = f.y + Math.sin(f.a) * 2.6;
      ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1.5, P * 0.13); ctx.beginPath(); ctx.moveTo(f.x * P, f.y * P); ctx.lineTo(ex * P, ey * P); ctx.stroke();
      ctx.lineWidth = Math.max(0.8, P * 0.035); ctx.beginPath(); ctx.arc(ex * P, (ey + 0.2) * P, P * 0.14, -0.3, Math.PI + 0.3); ctx.stroke(); ctx.lineCap = 'butt';
    } else if (f.kind === 'well') {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.08);
      ctx.beginPath(); ctx.arc(f.x * P, f.y * P, P * 0.6, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.lineWidth = Math.max(1, P * 0.04); ctx.beginPath(); ctx.arc(f.x * P, f.y * P, P * 0.38, 0, TAU); ctx.stroke();
    } else if (f.kind === 'stall') {
      // Kauppakoju: katos raidoin
      const x0 = (f.x - f.w / 2) * P, y0 = (f.y - f.h / 2) * P, w = f.w * P, h = f.h * P, along = f.w >= f.h;
      ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.05); ctx.fillRect(x0, y0, w, h); ctx.strokeRect(x0, y0, w, h);
      ctx.lineWidth = Math.max(0.7, P * 0.025); ctx.beginPath();
      if (along) for (let x = x0 + P * 0.25; x < x0 + w - 1; x += P * 0.25) { ctx.moveTo(x, y0); ctx.lineTo(x, y0 + h); }
      else for (let y = y0 + P * 0.25; y < y0 + h - 1; y += P * 0.25) { ctx.moveTo(x0, y); ctx.lineTo(x0 + w, y); }
      ctx.stroke();
    } else if (f.kind === 'waterwheel') {
      // Vesiratas ylhäältä: kapea suorakaide (pyörä), lavat poikittain, akseli seinään
      const tx = -f.ny, ty = f.nx, hl = 1.15, hw = 0.28, cx = f.x * P, cy = f.y * P;
      const pt = (a, b) => [cx + (tx * a + f.nx * b) * P, cy + (ty * a + f.ny * b) * P];
      ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.06);
      ctx.beginPath(); [pt(-hl, -hw), pt(hl, -hw), pt(hl, hw), pt(-hl, hw)].forEach(([x, y], k) => k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.lineWidth = Math.max(0.8, P * 0.035); ctx.beginPath();
      for (let a = -hl + 0.23; a < hl - 0.1; a += 0.23) { const [x0, y0] = pt(a, -hw), [x1, y1] = pt(a, hw); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
      ctx.stroke();
      ctx.lineWidth = Math.max(1.5, P * 0.1); ctx.beginPath(); const [ax, ay] = pt(0, -hw - 0.35), [bx, by] = pt(0, hw + 0.15); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
  }
}
// Lattiatekstuurit huonetyypin mukaan: tiili, laatoitus (vinoruudut), kivilaatat ja lankut.
const TEX_OF = { basin: 'flag', cistern: 'flag', sluice: 'brick', maintenance: 'brick', shaft: 'brick', smugglers: 'brick', kingtomb: 'flag', tombhall: 'flag', antechamber: 'flag', treasury: 'brick', leader: 'flag', loot: 'brick', shop: 'plank', mill: 'plank', warehouse: 'plank', office: 'plank', netshed: 'plank', kitchen: 'brick', cellar: 'brick', smithy: 'brick', galley: 'brick', store: 'brick', throne: 'diamond', shrine: 'diamond', hall: 'flag', dining: 'flag', roof: 'flag',
  living: 'plank', taproom: 'plank', guestroom: 'plank', dormitory: 'plank', bedroom: 'plank', study: 'plank', library: 'plank', captain: 'plank', cabin: 'plank', crew: 'plank' };
function drawFloorTextures(ctx, m, opt, P) {
  if (opt.type === 'camp') return;   // leirin majoissa maalattia
  const C = m.cols, skip = new Set(), wood = ['inn', 'village', 'city', 'tower', 'fortress', 'ship', 'harbor', 'mansion', 'castle'].includes(opt.type);
  // Portaat piirtävät oman valkoisen pohjansa, joten kuvio jatkuu niiden ympärille asti.
  if (m.wet) for (let k = 0; k < m.wet.length; k++) if (m.wet[k]) skip.add(k);
  for (const it of m.roomKinds || []) {
    let kind = TEX_OF[it.kind]; if (!kind || (kind === 'plank' && !wood)) continue;
    if (it.kind === 'store' && opt.type === 'ship') continue;
    const cells = it.cells.filter(([i, j]) => !skip.has(j * C + i) && walkable(m.grid[j * C + i])); if (cells.length < 2) continue;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [i, j] of cells) { x0 = Math.min(x0, i); y0 = Math.min(y0, j); x1 = Math.max(x1, i + 1); y1 = Math.max(y1, j + 1); }
    const rng = makeRng(((opt.seed ?? 1) ^ Math.imul(it.r.id + 1, 7919)) >>> 0);
    ctx.save(); ctx.beginPath(); for (const [i, j] of cells) ctx.rect(i * P, j * P, P, P); ctx.clip();
    ctx.strokeStyle = 'rgba(26,24,22,0.4)'; ctx.lineWidth = Math.max(0.6, P * 0.018); ctx.lineCap = 'butt'; ctx.beginPath();
    const L = (ax, ay, bx, by) => { ctx.moveTo(ax * P, ay * P); ctx.lineTo(bx * P, by * P); };
    if (kind === 'brick') {
      const bh = 0.25, bl = 0.5; let row = 0;
      for (let y = y0; y < y1 + 1e-6; y += bh, row++) { L(x0, y, x1, y); for (let x = x0 + (row % 2 ? bl / 2 : 0); x < x1; x += bl) L(x, y, x, y + bh); }
    } else if (kind === 'diamond') {
      const sp = 0.71, w = x1 - x0, h = y1 - y0;
      for (let k = -Math.ceil(h / sp); k * sp < w + h; k++) { L(x0 + k * sp, y0, x0 + k * sp + h, y1); L(x0 + k * sp, y1, x0 + k * sp + h, y0); }
    } else if (kind === 'flag') {
      for (let y = y0; y < y1 + 1e-6;) { const rh = rng.rf(0.42, 0.62); L(x0, y, x1, y);
        for (let x = x0 - rng.f() * 0.6; x < x1;) { x += rng.rf(0.5, 1.05); L(x, y, x, Math.min(y1, y + rh)); }
        y += rh; }
    } else {   // lankut pidemmän sivun suuntaan
      const horiz = x1 - x0 >= y1 - y0, sp = 0.25;
      if (horiz) for (let y = y0; y < y1 + 1e-6; y += sp) { L(x0, y, x1, y); for (let x = x0 + rng.f() * 2; x < x1; x += rng.rf(1.4, 2.6)) L(x, y, x, y + sp); }
      else for (let x = x0; x < x1 + 1e-6; x += sp) { L(x, y0, x, y1); for (let y = y0 + rng.f() * 2; y < y1; y += rng.rf(1.4, 2.6)) L(x, y, x + sp, y); }
    }
    ctx.stroke(); ctx.restore();
  }
}
function renderLayers(m, opt, P, cv, ctx, noise, rng, mask, dB, dC, pix, dnAt) {
  const C = m.cols, R = m.rows, W = C * P, H = R * P, g = m.grid;

  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);

  // 3) Kallion pintakuvio
  if (opt.style === 'stipple') {
    ctx.fillStyle = INK; ctx.beginPath();
    for (let cy = 0; cy < R; cy++) for (let cx = 0; cx < C; cx++) for (let k = 0; k < 60; k++) {
      const a = rng.f(), b = rng.f(), c = rng.f(), e = rng.f();
      const u = cx + a, v = cy + b, i = pix(u, v); if (mask[i]) continue;
      const dn = Math.min(dB[i], dC[i]) / 3 / P;
      let p = 0.9 * Math.exp(-dn / 1.1) + Math.max(0, noise.fbm(u * 0.12 + 9, v * 0.12 + 3, 2) - 0.52) * 0.7 + 0.008;
      if (c > p) continue;
      const rr = Math.max(0.5, P * (0.013 + e * 0.022));
      ctx.moveTo(u * P + rr, v * P); ctx.arc(u * P, v * P, rr, 0, TAU);
    }
    ctx.fill();
    // Lohkareet
    const boulders = [], bucket = new Map(), bkey = (x, y) => x + ',' + y;
    for (let cy = 0; cy < R; cy++) for (let cx = 0; cx < C; cx++) for (let k = 0; k < 4; k++) {
      const a = rng.f(), b = rng.f(), c = rng.f(), d = rng.f(), e = rng.f(), f = rng.f();
      const u = cx + a, v = cy + b, i = pix(u, v); if (mask[i]) continue;
      const nb = dB[i] / 3 / P, nc = dC[i] / 3 / P, dn = Math.min(nb, nc);
      const p = dn < 2.6 ? 0.9 * Math.exp(-(dn - 0.2) / 0.6) : 0.015;
      if (c > p) continue;
      const r = (0.1 + d * 0.19) * (dn < 1.2 ? 1.15 : 0.75);
      if (nb < r + 0.36 || nc < r + 0.1) continue;
      let clash = false;
      for (let j = -1; j <= 1 && !clash; j++) for (let ii = -1; ii <= 1 && !clash; ii++) {
        const list = bucket.get(bkey(cx + ii, cy + j)); if (!list) continue;
        for (const o of list) if (Math.hypot(o.u - u, o.v - v) < (o.r + r) * 0.95) { clash = true; break; }
      }
      if (clash) continue;
      const bo = { u, v, r, rot: e * Math.PI, sq: 0.62 + f * 0.33, s: a * 100 + b * 37 };
      boulders.push(bo); const kk = bkey(cx, cy); if (!bucket.has(kk)) bucket.set(kk, []); bucket.get(kk).push(bo);
    }
    ctx.lineWidth = Math.max(1, P * 0.045); ctx.strokeStyle = INK; ctx.fillStyle = '#fff'; ctx.lineJoin = 'round';
    for (const bo of boulders) {
      ctx.beginPath();
      for (let t = 0; t < 12; t++) {
        const ang = t / 12 * TAU, wob = 1 + (noise.v(bo.s + t * 0.7, bo.s) - 0.5) * 0.28;
        const ex = Math.cos(ang) * bo.r * wob, ey = Math.sin(ang) * bo.r * bo.sq * wob;
        const x = (bo.u + ex * Math.cos(bo.rot) - ey * Math.sin(bo.rot)) * P, y = (bo.v + ex * Math.sin(bo.rot) + ey * Math.cos(bo.rot)) * P;
        t ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  } else if (opt.style === 'hatch') {
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.8, P * 0.035); ctx.lineCap = 'round'; ctx.beginPath();
    for (let by = 0; by < R * 2; by++) for (let bx = 0; bx < C * 2; bx++) {
      const a = rng.f(), b = rng.f(), c = rng.f(), e = rng.f();
      const u = bx * 0.5 + 0.25, v = by * 0.5 + 0.25, dn = dnAt(u, v);
      const band = 0.8 + 0.5 * noise.fbm(u * 0.4, v * 0.4, 2);
      if (dn < 0.05 || dn > band) continue;
      const ang = (a < 0.5 ? Math.PI / 4 : -Math.PI / 4) + (b - 0.5) * 0.4, ca = Math.cos(ang), sa = Math.sin(ang);
      const nl = 4, sp = 0.11, len = 0.27 + c * 0.08;
      for (let l = 0; l < nl; l++) {
        const off = (l - (nl - 1) / 2) * sp + (e - 0.5) * 0.04, ox = u - sa * off, oy = v + ca * off;
        ctx.moveTo((ox - ca * len) * P, (oy - sa * len) * P); ctx.lineTo((ox + ca * len) * P, (oy + sa * len) * P);
      }
    }
    ctx.stroke();
  }

  // 4) Seinät ja lattia pikselitasolla
  const img = ctx.getImageData(0, 0, W, H), data = img.data;
  const wallT = P * 0.3, lineT = Math.max(1.3, P * 0.07);
  // Harmaa kivi: tasainen harmaa pinta, jossa hienoja tummia ja vaaleita pilkkuja ja laajoja sävyvaihteluita
  const grey = opt.style === 'grey';
  let tone = null; const sb = Math.max(1, Math.round(P / 28));
  if (grey) { tone = new Float32Array((C + 1) * (R + 1)); for (let j = 0; j <= R; j++) for (let i = 0; i <= C; i++) tone[j * (C + 1) + i] = clamp(noise.fbm(i * 0.18 + 5, j * 0.18 + 11, 2), 0, 1); }
  const greyAt = (px, py) => {
    const u = px / P, v = py / P, i0 = Math.min(C - 1, u | 0), j0 = Math.min(R - 1, v | 0), fu = u - i0, fv = v - j0, k = j0 * (C + 1) + i0;
    const tt = (tone[k] * (1 - fu) + tone[k + 1] * fu) * (1 - fv) + (tone[k + C + 1] * (1 - fu) + tone[k + C + 2] * fu) * fv;
    let h = Math.imul(Math.imul((px / sb) | 0, 374761393) ^ Math.imul((py / sb) | 0, 668265263), 1274126177); h = ((h ^ (h >>> 15)) >>> 0) / 4294967296;
    return h < 0.09 ? 95 : h > 0.94 ? 222 : 150 + tt * 50 + (h - 0.5) * 28;
  };
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    if (mask[i] === M_MASONRY) { data[o] = INK_RGB[0]; data[o + 1] = INK_RGB[1]; data[o + 2] = INK_RGB[2]; continue; }
    if (mask[i]) { data[o] = data[o + 1] = data[o + 2] = 255; continue; }
    if (grey) { const gv = greyAt(i % W, (i / W) | 0); data[o] = data[o + 1] = data[o + 2] = gv; }
    let a = 0;
    if (opt.style === 'solid') a = 1;
    else {
      const b = dB[i] / 3, c = dC[i] / 3;
      if (b < wallT * 1.2 + 1) {
        const px = i % W, py = (i / W) | 0;
        const t = wallT * (1 + 0.28 * (noise.v(px / P * 1.7, py / P * 1.7) - 0.5));
        a = clamp(t - b + 0.5, 0, 1);
      }
      if (c < lineT + 1) a = Math.max(a, clamp(lineT - c + 0.5, 0, 1));
    }
    if (a > 0) for (let ch = 0; ch < 3; ch++) data[o + ch] = data[o + ch] * (1 - a) + INK_RGB[ch] * a;
  }
  ctx.putImageData(img, 0, 0);
  if (opt.floorTex !== false && opt.type !== 'ship' && m.roomKinds?.length) drawFloorTextures(ctx, m, opt, P);
  if (m.cracks?.length) drawCracks(ctx, m, P);
  ctx.fillStyle = INK;
  for (const [x, y] of m.pillars || []) ctx.fillRect(x * P, y * P, P, P);
  if (m.water) drawWater(ctx, m, P, mask, noise, makeRng((opt.seed ^ 0x3a7e) >>> 0));
  if (m.parapets) drawParapets(ctx, m, P);
  if (m.cavePier) drawCavePier(ctx, m, P);

  // 5) Kohteet: tornin yksityiskohdat, kivikasat, portaat, ovet
  if (m.harbor) drawHarbor(ctx, m, P);
  if (m.classify) drawStructureDetails(ctx, m, opt, P, mask, pix, rng, dB);
  if (m.battlements) drawBattlements(ctx, m, P);
  if (m.camp) drawPalisade(ctx, m, P, mask, pix);
  if (m.attic) drawAtticSlopes(ctx, m, P);
  if (m.mine) drawMine(ctx, m, P);
  MINE_TINT = m.mine ? ORE_COL[m.mine.ore] : null;
  if (m.difficult) drawDifficult(ctx, m, P);
  if (m.furniture?.length) drawFurniture(ctx, m, P, colorMode(opt) === 'advanced', !!colorMode(opt));
  if (m.cover) drawCover(ctx, m, P);
  drawFires(ctx, m, P, !!colorMode(opt));
  ctx.lineJoin = 'round';
  if (m.scorch?.length || m.growth?.length) drawScars(ctx, m, P);
  if (!m.encounter && m.features.some(f => f.prop)) drawProps(ctx, m, P);
  for (const rb of m.rubble) {
    if (m.ship) { drawSplinters(ctx, rb, P, (u, v) => maskWalkable(mask[pix(u, v)])); continue; }
    const rr = makeRng(rb.seed);
    for (let n = 0; n < rb.n; n++) {
      const ang = rr.f() * TAU, dist = Math.sqrt(rr.f()) * rb.r, sz = rr.rf(0.1, 0.24), verts = rr.ri(5, 7), rot = rr.f() * TAU;
      const u = rb.x + Math.cos(ang) * dist, v = rb.y + Math.sin(ang) * dist;
      const mv = mask[pix(u, v)];
      if (m.classify ? !maskWalkable(mv) : (!mv || dnAt(u, v) > 0)) { for (let t = 0; t < verts; t++) rr.f(); continue; }
      ctx.beginPath();
      for (let t = 0; t < verts; t++) {
        const a2 = rot + t / verts * TAU, rad = sz * (0.7 + rr.f() * 0.5);
        const x = (u + Math.cos(a2) * rad) * P, y = (v + Math.sin(a2) * rad) * P;
        t ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath(); ctx.fillStyle = INK; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(0.8, P * 0.025); ctx.stroke();
    }
  }
  for (const s of m.stairs) drawStairs(ctx, s, P);
  const secretSide = new Map(secretWalls(m).map(q => [q.d, q.wall]));
  for (const d of [...(m.plugs ?? []), ...m.doors]) drawDoor(ctx, d, P, m, opt, secretSide.get(d));
  for (const d of m.doors) if (d.broken) drawBrokenDoor(ctx, d, P);
  // Pääportin käytävän suulle nuoli ulos (kartan reunalle)
  if (m.gate) {
    const G = m.gate, cx = (G.x + 0.5 + G.px * 0.5) * P, cy = (G.y + 0.5 + G.py * 0.5) * P, a = P * 0.45;
    const tip = [cx + G.dx * a, cy + G.dy * a], b1 = [cx - G.dx * a * 0.2 + G.px * a * 0.8, cy - G.dy * a * 0.2 + G.py * a * 0.8], b2 = [cx - G.dx * a * 0.2 - G.px * a * 0.8, cy - G.dy * a * 0.2 - G.py * a * 0.8];
    ctx.fillStyle = INK; ctx.beginPath(); ctx.moveTo(...tip); ctx.lineTo(...b1); ctx.lineTo(...b2); ctx.closePath(); ctx.fill();
    ctx.lineWidth = Math.max(1.5, P * 0.1); ctx.strokeStyle = INK; ctx.beginPath(); ctx.moveTo(cx - G.dx * a * 1.3, cy - G.dy * a * 1.3); ctx.lineTo(cx, cy); ctx.stroke();
  }

  // 6) Ruudukko
  if (opt.grid) {
    ctx.beginPath();
    for (let j = 0; j < R; j++) for (let i = 0; i < C; i++) if (walkable(g[j * C + i])) ctx.rect(i * P, j * P, P, P);
    ctx.strokeStyle = 'rgba(26,24,22,0.22)'; ctx.lineWidth = Math.max(0.6, P * 0.02); ctx.stroke();
  }

  // 6b) Värit (valinnainen)
  { const cm = colorMode(opt); if (cm === 'simple') colorize(ctx, m, opt, P, mask, pix); else if (cm === 'advanced') colorizeAdv(ctx, m, opt, P, mask); if (m.mine && cm) tintMine(ctx, m, P); }
  drawOverlays(ctx, m, opt, P, W, H, R);
  return cv;
}
// Numerot, kirjainkoodien selite ja kehys: piirretään aina lopullisen (käännetyn) kartan päälle.
function drawOverlays(ctx, m, opt, P, W, H, R) {
  // 7) Numerot
  if (opt.numbers) {
    ctx.font = `bold ${Math.round(P * 0.75)}px Georgia, 'Times New Roman', serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const base = Math.round(P * 0.75);
    for (const l of m.labels) {
      // Pitkät tunnukset (kirjainkoodit kuten SH1.1) pienemmällä, enintään noin puolentoista ruudun levyisiksi
      ctx.font = `bold ${base}px Georgia, 'Times New Roman', serif`;
      const w = ctx.measureText(l.text).width;
      if (w > P * 1.5) ctx.font = `bold ${Math.max(Math.round(P * 0.42), Math.floor(base * P * 1.5 / w))}px Georgia, 'Times New Roman', serif`;
      ctx.lineWidth = P * 0.2; ctx.strokeStyle = '#fff'; ctx.strokeText(l.text, l.x * P, l.y * P);
      ctx.fillStyle = INK; ctx.fillText(l.text, l.x * P, l.y * P);
    }
  }

  // 7b) Kirjainkoodien selite vasempaan alanurkkaan
  if (opt.numbers && m.legend?.length) {
    const fs = Math.round(P * 0.62), lh = fs * 1.35, names = m.legend.map(c => [c, STAIR_WORDS.legend?.[c] || LEGEND_EN[c]]);
    ctx.font = `${fs}px Georgia, 'Times New Roman', serif`;
    // Koodin sarakkeen leveys lihavoidun pisimmän koodin mukaan, nimet sen jälkeen; mittakaavan yläpuolelle, jos kehys on päällä.
    ctx.font = 'bold ' + fs + 'px Georgia, serif'; const cw = Math.max(...names.map(([c]) => ctx.measureText(c).width));
    ctx.font = fs + 'px Georgia, serif'; const nw = Math.max(...names.map(([, n]) => ctx.measureText(n).width));
    const nx = fs * 0.7 + cw + fs * 0.8, w = nx + nw + fs * 0.8, h = names.length * lh + fs;
    const x0 = P * 0.7, y0 = (opt.frame ? H - P * 2.5 : R * P - P * 1.2) - h;
    ctx.fillStyle = '#fff'; ctx.fillRect(x0, y0, w, h); ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.05); ctx.strokeRect(x0, y0, w, h);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = INK;
    names.forEach(([c, n], k) => { const y = y0 + fs * 0.5 + lh * (k + 0.5); ctx.font = `bold ${fs}px Georgia, serif`; ctx.fillText(c, x0 + fs * 0.7, y); ctx.font = `${fs}px Georgia, serif`; ctx.fillText(n, x0 + nx, y); });
  }
  // 8) Kehys, otsikko, mittakaava, kompassi
  if (opt.frame) drawFrame(ctx, opt, P, W, H);
}


// ---------- Värit ----------
// Valmis mustepiirros sävytetään alueittain kertovalla sekoituksella: mustat viivat säilyvät, valkoiset pinnat saavat värin.
const PAL = {
  rock: [214, 203, 184], floor: [224, 222, 217], plank: [230, 201, 154], brick: [192, 188, 183], stone: [209, 206, 199], tile: [200, 203, 208], cave: [233, 220, 192],
  ground: [217, 227, 180], airGround: [236, 240, 222], road: [233, 219, 181], field: [236, 223, 159], water: [185, 212, 227], tree: [185, 210, 154],
  awning: ['#e3a79a', '#a9c3de', '#e8d38f'],
};
const TINT_OF = { plank: 'plank', brick: 'brick', flag: 'stone', diamond: 'tile' };
const rgb = c => `rgb(${c[0]},${c[1]},${c[2]})`;
// Maan sävyt vuodenajan ja maaston mukaan; kesä ja vihreä maa = perusvärit
const blend = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
const LAND_TONES = {
  marsh: { grass: [152, 172, 116], dry: [172, 162, 110], dirt: [182, 160, 120], dirtEdge: [150, 134, 98], stream: [128, 158, 148], crop: [150, 172, 98] },
  mountain: { grass: [184, 190, 154], dry: [202, 194, 176], dirt: [204, 192, 170], dirtEdge: [176, 164, 142], stream: [128, 184, 208] },
  desert: { rock: [232, 176, 118], grass: [236, 212, 158], dry: [244, 226, 180], dirt: [220, 190, 140], dirtEdge: [206, 176, 124], cobble: [214, 198, 168], stream: [112, 184, 196], plowed: [204, 168, 118] },
};
function landTones(base, land) {
  if (!land) return base;
  const A = { ...base, ...(LAND_TONES[land.terrain] ?? {}) }, to = (key, col, t) => { A[key] = blend(A[key], col, t); };
  if (land.terrain !== 'desert') {
    if (land.season === 'autumn') { to('grass', [206, 190, 104], 0.7); to('dry', [220, 178, 104], 0.7); to('crop', A.plowed, 0.7); to('wheat', [214, 190, 130], 0.6); }
    if (land.season === 'spring') { to('grass', [166, 212, 122], 0.7); to('dry', [200, 220, 142], 0.7); to('wheat', [170, 204, 110], 0.7); to('plowed', [158, 122, 88], 0.4); }
    if (land.season === 'winter') { const s = land.terrain === 'mountain' ? 0.82 : land.terrain === 'marsh' ? 0.75 : 0.92;
      to('grass', [244, 248, 253], s); to('dry', [228, 236, 246], s); for (const k of ['wheat', 'crop', 'plowed']) to(k, [236, 240, 246], 0.82); to('dirt', [226, 224, 222], 0.7); to('dirtEdge', [216, 220, 228], 0.8); to('cobble', [222, 224, 230], 0.6); to('stream', [186, 214, 232], 0.6); }
  }
  return A;
}
// Puun latvuksen vaalea ja tumma sävy
function treeTones(t, land, h) {
  if (!land) return h < 0.5 ? [[200, 226, 150], [98, 140, 82]] : [[214, 222, 140], [118, 138, 72]];
  const snow = land.season === 'winter' && land.terrain !== 'desert';
  if (t.look === 'fir') return snow ? [[250, 252, 255], [122, 154, 146]] : [[152, 188, 142], [62, 104, 84]];
  if (t.look === 'palm') return [[190, 214, 130], [96, 142, 78]];
  if (land.season === 'autumn') return [[[246, 206, 108], [202, 132, 52]], [[240, 164, 96], [182, 84, 48]], [[232, 214, 120], [170, 140, 58]], [[222, 122, 92], [150, 58, 44]]][Math.floor(h * 4) % 4];
  if (land.season === 'spring') return h < 0.3 ? [[232, 240, 160], [158, 184, 88]] : [[218, 240, 158], [124, 172, 92]];
  return land.terrain === 'marsh' ? [[180, 200, 138], [90, 116, 74]] : h < 0.5 ? [[200, 226, 150], [98, 140, 82]] : [[214, 222, 140], [118, 138, 72]];
}
const SCATTER_TONE = { rock: [206, 202, 194], reed: [178, 180, 116], cactus: [156, 192, 122], dune: [228, 198, 142] };
function tintScatter(x, m, Q, water, snow) {
  if (m.drop?.kind === 'chasm') { x.strokeStyle = rgb([206, 164, 112]); x.lineWidth = 1.7 * Q; x.lineCap = 'butt'; x.beginPath(); bridgeLine(m.drop).T.forEach(([a, b], i) => i ? x.lineTo(a * Q, b * Q) : x.moveTo(a * Q, b * Q)); x.stroke(); }
  if (m.rough) tintRough(x, m, Q);
  if (m.debris) drawDebris(x, m, Q, true);
  if (m.encounter) tintProps(x, m, Q, snow);
  for (const f of m.features) if (STONES.includes(f.kind)) { x.fillStyle = 'rgba(40,45,55,0.3)'; x.beginPath(); x.ellipse((f.x + f.r * 0.3) * Q, (f.y + f.r * 0.35) * Q, f.r * Q, f.r * 0.9 * Q, 0, 0, TAU); x.fill(); x.fillStyle = rgb(snow ? [226, 231, 238] : f.kind === 'boulder' ? [200, 196, 188] : [186, 188, 190]); polyPath(x, stoneShape(f), Q); x.fill(); }
  for (const b of m.bushes ?? []) { const [lt, dk] = snow ? [[240, 244, 248], [186, 198, 196]] : m.land?.terrain === 'desert' ? [[206, 200, 134], [150, 142, 84]] : treeTones({}, m.land, Math.abs(Math.sin(b.x * 57.3 + b.y * 31.1))); x.fillStyle = 'rgba(30,50,25,0.25)'; x.beginPath(); x.ellipse((b.x + b.r * 0.2) * Q, (b.y + b.r * 0.25) * Q, b.r * Q, b.r * 0.9 * Q, 0, 0, TAU); x.fill(); x.fillStyle = rgb(blend(lt, dk, 0.55)); bushPath(x, b, Q); x.fill(); }
  for (const q of m.scatter ?? []) {
    if (q.kind === 'dune') continue;
    x.fillStyle = rgb(q.kind === 'pool' ? water : snow && q.kind === 'rock' ? [232, 236, 242] : SCATTER_TONE[q.kind]);
    if (q.kind === 'pool' || q.kind === 'rock') scatterPath(x, q, Q); else { x.beginPath(); x.arc(q.x * Q, q.y * Q, q.r * Q, 0, TAU); }
    x.fill();
  }
}
const snowy = m => m.land?.season === 'winter' && m.land.terrain !== 'desert';
const ICE = [222, 236, 245], ICE_LEAD = [140, 176, 204];
// Lumi sataman laivoilla ja laitureilla (ei kajuutoissa)
function snowOnWood(m) {
  if (!(m.harbor || m.jetties) || !snowy(m)) return null;
  const C = m.cols, R = m.rows, on = new Uint8Array(C * R);
  for (const r of m.woodRects || []) for (let j = Math.max(0, Math.floor(r.y0)); j < Math.min(R, Math.ceil(r.y1)); j++) for (let i = Math.max(0, Math.floor(r.x0)); i < Math.min(C, Math.ceil(r.x1)); i++) on[j * C + i] = 1;
  for (const it of m.roomKinds || []) if (!['deck', 'moored'].includes(it.kind)) for (const [i, j] of it.cells) on[j * C + i] = 0;
  return on;
}
const PAL_BASE = PAL;
function landPal(land) {
  if (!land) return PAL_BASE;
  const T = landTones({ grass: PAL_BASE.ground, dry: PAL_BASE.ground, dirt: PAL_BASE.road, dirtEdge: PAL_BASE.road, cobble: PAL_BASE.road, wheat: PAL_BASE.field, crop: PAL_BASE.field, plowed: PAL_BASE.field, stream: PAL_BASE.water }, land);
  return { ...PAL_BASE, ground: blend(T.grass, [255, 255, 255], 0.2), airGround: blend(T.grass, [255, 255, 255], 0.6), road: blend(T.dirt, [255, 255, 255], 0.15), field: T.wheat, stream: T.stream, ...(land.terrain === 'desert' ? { rock: [236, 196, 146] } : {}) };
}
function colorize(ctx, m, opt, P, mask, pix) {
  const PAL = landPal(m.land);
  const C = m.cols, R = m.rows, W = C * P, H = R * P;
  const tc = document.createElement('canvas'); tc.width = W; tc.height = H;
  const tx = tc.getContext('2d'), img = tx.createImageData(W, H), d = img.data;
  // Lattian väri ruuduittain huonetyypin lattiamateriaalin mukaan
  const cellCol = new Array(C * R).fill(null);
  for (const it of m.roomKinds || []) { const t = TINT_OF[TEX_OF[it.kind]]; if (t) for (const [i, j] of it.cells) cellCol[j * C + i] = PAL[t]; }
  tiltEdges(m, (k, from) => { cellCol[k] = cellCol[from]; });
  // Laivat ja laiturit aina puuta
  if (opt.type === 'ship') cellCol.fill(PAL.plank);
  for (const r of m.woodRects || []) for (let j = Math.max(0, Math.floor(r.y0)); j < Math.min(R, Math.ceil(r.y1)); j++) for (let i = Math.max(0, Math.floor(r.x0)); i < Math.min(C, Math.ceil(r.x1)); i++) cellCol[j * C + i] = PAL.plank;
  // Sillat: kääpiöhallien kivisilta kiveä, luolan silta lankkua
  for (const k of m.bridgeCells || []) cellCol[k] = PAL.stone;
  const waterAir = m.outside === 'water' || m.harbor || m.waterBelow || m.river, snowWood = snowOnWood(m), iceRiver = m.ice && m.river;
  let leadPix = null; if (iceRiver) { const lc = document.createElement('canvas'); lc.width = W; lc.height = H; const lx = lc.getContext('2d'); leadPath(lx, m, P); lx.fill(); leadPix = lx.getImageData(0, 0, W, H).data; }
  const rockCol = opt.style === 'grey' || opt.style === 'solid' ? null : PAL.rock;
  const sc = m.seaCave, Wt = m.water, dryW = Wt ? dryOverWater(m) : null, airB = airBelow(m);
  const piece = new Uint8Array(W * H); for (const q of secretPieces(m, P)) { const [x, y, w, h] = q, c = besidePiece(q, W, H, mask, k => k === 0 || k === M_MASONRY, 0) ? 2 : 1; for (let b = y; b < y + h; b++) piece.fill(c, b * W + x, b * W + x + w); }
  for (let py = 0; py < H; py++) {
    const v = (py + 0.5) / P, j = Math.min(R - 1, v | 0);
    for (let px = 0; px < W; px++) {
      const i0 = py * W + px, mv = mask[i0], u = (px + 0.5) / P, i = Math.min(C - 1, u | 0);
      let c = null;
      if (mv === 0) c = rockCol;
      else if (mv === 1 || mv === M_OPEN) c = cellCol[j * C + i] || PAL.floor;
      else if (mv === 2) c = sc && m.seaWater?.(u, v) ? PAL.water : cellCol[j * C + i] || PAL.cave;
      else if (mv === M_GROUND) c = PAL.ground;
      else if (mv === M_AIR) c = iceRiver ? (leadPix[i0 * 4 + 3] > 127 ? ICE_LEAD : ICE) : waterAir ? PAL.water : airB ? PAL.airGround : m.drop ? blend(PAL.rock, [255, 255, 255], snowy(m) ? 0.5 : 0) : null;
      if (c && Wt && mv !== M_MASONRY && mv !== 0 && !dryW[j * C + i] && waterAt(Wt, Wt.F, u, v) < 0) c = m.sewer ? SEWAGE : PAL.water;
      if (snowWood?.[j * C + i] && c && mv !== M_AIR && mv !== M_MASONRY) c = blend(c, [250, 252, 255], 0.55);
      if (piece[i0]) c = piece[i0] === 2 ? null : rockCol;
      const o = i0 * 4;
      if (c) { d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; } else d[o] = d[o + 1] = d[o + 2] = 255;
      d[o + 3] = 255;
    }
  }
  tx.putImageData(img, 0, 0);
  for (const q of m.boats ?? []) { tx.fillStyle = rgb(snowy(m) ? blend(PAL.plank, [250, 252, 255], 0.45) : PAL.plank); polyPath(tx, boatHull(q), P); tx.fill(); }
  // Maan päällä: tiet ja tori, pellot, puro, puut, kauppakojujen katokset (vain maan kohdalle)
  const ground = document.createElement('canvas'); ground.width = W; ground.height = H;
  const gx = ground.getContext('2d'); gx.lineCap = 'round'; gx.lineJoin = 'round';
  if (m.stream) { gx.strokeStyle = rgb(m.ice ? ICE : PAL.stream ?? PAL.water); gx.lineWidth = m.stream.hw * 2 * P; gx.beginPath(); m.stream.pts.forEach(([x, y], k) => k ? gx.lineTo(x * P, y * P) : gx.moveTo(x * P, y * P)); gx.stroke(); }
  if (m.ice && m.stream) { gx.fillStyle = rgb(ICE_LEAD); leadPath(gx, m, P); gx.fill(); }
  for (const r of m.roads || []) { gx.strokeStyle = rgb(PAL.road); gx.lineWidth = r.hw * 2 * P; gx.beginPath(); r.pts.forEach(([x, y], k) => k ? gx.lineTo(x * P, y * P) : gx.moveTo(x * P, y * P)); gx.stroke(); }
  if (m.noBridge) { gx.strokeStyle = rgb(m.ice ? ICE : PAL.stream ?? PAL.water); gx.lineWidth = m.stream.hw * 2 * P; gx.beginPath(); m.stream.pts.forEach(([x, y], k) => k ? gx.lineTo(x * P, y * P) : gx.moveTo(x * P, y * P)); gx.stroke(); if (m.ice) { gx.fillStyle = rgb(ICE_LEAD); leadPath(gx, m, P); gx.fill(); } }
  if (m.ford) { gx.strokeStyle = rgb(blend(m.ice ? ICE : PAL.stream ?? PAL.water, PAL.road, m.ice ? 0.15 : 0.3)); gx.lineWidth = m.stream.hw * 2 * P; gx.beginPath(); m.stream.pts.forEach(([x, y], k) => k ? gx.lineTo(x * P, y * P) : gx.moveTo(x * P, y * P)); gx.stroke(); }
  if (m.road) { const rd = m.road, L = Math.hypot(C, R) * 2; gx.strokeStyle = rgb(PAL.road); gx.lineWidth = rd.hw * 2 * P; gx.lineCap = 'butt'; gx.beginPath(); gx.moveTo(rd.x * P, rd.y * P); gx.lineTo((rd.x + rd.dx * L) * P, (rd.y + rd.dy * L) * P); gx.stroke(); gx.lineCap = 'round'; }
  gx.fillStyle = rgb(PAL.field); for (const f of m.fields || []) if (!f.orchard) gx.fillRect(f.x * P, f.y * P, f.w * P, f.h * P);
  tintScatter(gx, m, P, snowy(m) ? ICE : PAL.water, snowy(m));
  gx.fillStyle = rgb(PAL.tree); for (const t of m.trees || []) {
    if (t.look === 'bare') continue;
    if (m.land) { const [a, b] = treeTones(t, m.land, Math.abs(Math.sin(t.x * 91.7 + t.y * 47.3))); gx.fillStyle = rgb(blend(a, b, 0.3)); }
    if (t.look === 'fir') firPath(gx, t, P); else if (t.look === 'palm') palmPath(gx, t, P); else { gx.beginPath(); gx.arc(t.x * P, t.y * P, t.r * 0.95 * P, 0, TAU); } gx.fill(); }
  if (m.webs) drawWebs(gx, m, P, true);
  let k = 0; for (const f of m.features) if (f.kind === 'stall') { gx.fillStyle = PAL.awning[k++ % 3]; gx.fillRect((f.x - f.w / 2) * P, (f.y - f.h / 2) * P, f.w * P, f.h * P); }
  // Rajataan maahan: kerrotaan maski (maan kohdalla läpinäkymätön)
  const gm = gx.getImageData(0, 0, W, H), gd = gm.data;
  for (let q = 0; q < W * H; q++) if (mask[q] !== M_GROUND) gd[q * 4 + 3] = 0;
  gx.putImageData(gm, 0, 0);
  tx.drawImage(ground, 0, 0);
  if (m.fall) tintFall(tx, m.fall, P, m.ice ? ICE : PAL.stream ?? PAL.water);
  tintBridges(tx, m, P); tintScars(tx, m, P);
  ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.drawImage(tc, 0, 0); ctx.restore();
}
// Katon sävytys (olki tai tiili)
function tintCanvas(cv, col) {
  const c = typeof col === 'string' ? [parseInt(col.slice(1, 3), 16), parseInt(col.slice(3, 5), 16), parseInt(col.slice(5, 7), 16)] : col;
  const x = cv.getContext('2d'), im = x.getImageData(0, 0, cv.width, cv.height), d = im.data;
  for (let o = 0; o < d.length; o += 4) if (d[o + 3]) { d[o] = d[o] * c[0] / 255; d[o + 1] = d[o + 1] * c[1] / 255; d[o + 2] = d[o + 2] * c[2] / 255; }
  x.putImageData(im, 0, 0); return cv;
}

// ---------- Edistynyt väritys ----------
// Materiaalit tekstuureineen (lankut, laatat, tiilet, ruoho, multa, vesi syvyyden mukaan), seinien varjot,
// kulmien varjostus, puiden varjot ja valojen lämmin hehku. Lasketaan kevyemmällä tarkkuudella ja kerrotaan mustepiirroksen päälle.
const colorMode = opt => opt.colors === 'simple' ? 'simple' : opt.colors === 'advanced' || opt.colors === true ? 'advanced' : null;
let MINE_TINT = null;   // piirrettävän kaivoksen malmin väri
const FURN_COL = {
  minecart: '#a89684', hoist: '#c49a66',
  table: '#dcb57f', tableb: '#dcb57f', worktable: '#d3a971', smalltable: '#dcb57f', roundtable: '#dcb57f', stage: '#d8b27c', pews: '#d3a971',
  desk: '#c99a62', shelf: '#c99a62', chest: '#c48f55', bar: '#c08a52', counter: '#c99a62', rack: '#d3a971', trough: '#cfa46c', tub: '#cfa46c', bucket: '#cfa46c',
  barrel: '#cf9f66', barrels: '#cf9f66', cask: '#cf9f66', crate: '#e0c28c', crates: '#e0c28c', sacks: '#ecdcb2', sackpile: '#ecdcb2', nets: '#dcd2aa', stall: '#dcbf8e',
  tomb: '#cfccc5', altar: '#d8d2c4', millstone: '#c9c6bf', forge: '#a9a29a', anvil: '#8f8a85', cauldron: '#8f8a85', brazier: '#9a948c', throne: '#c9a24a', bones: '#f1ebdc',
};
const RUG_COLS = ['#cf7464', '#6d93bd', '#c49656', '#9a78b5', '#5f9a86'], BLANKET_COLS = ['#c46a5e', '#6a8db5', '#87a768', '#cfa555', '#a77fb0'];
function furnColor(f, k) {
  if (f.cx !== undefined) f = { t: f.t, x: f.cx, y: f.cy };   // siirretty kaluste säilyttää värinsä
  if (f.t === 'rug') return RUG_COLS[(k * 7 + (f.x | 0) * 3 + (f.y | 0)) % RUG_COLS.length];
  if (f.t === 'bed' || f.t === 'bunk' || f.t === 'pallet' || f.t === 'campsite') return BLANKET_COLS[(k * 5 + (f.x | 0) + (f.y | 0) * 3) % BLANKET_COLS.length];
  if (f.t === 'orepile') return rgb(MINE_TINT ?? [190, 180, 168]);
  return FURN_COL[f.t] || '#e2cba3';
}
const SEWAGE = [170, 194, 188];   // viemärin samea vesi
const ADV = {
  plank: [210, 163, 108], flag: [206, 202, 193], flagW: [214, 202, 182], tile: [204, 208, 216], tile2: [174, 182, 196], brick: [190, 181, 172],
  haze: [246, 246, 240], floor: [216, 213, 206], cave: [214, 196, 162], rock: [198, 186, 162], grass: [168, 198, 118], dry: [210, 208, 142],
  dirt: [214, 190, 146], dirtEdge: [186, 160, 118], cobble: [200, 192, 176], shallow: [150, 208, 210], deep: [62, 112, 166], foam: [236, 246, 246],
  wheat: [230, 204, 112], crop: [164, 192, 98], plowed: [178, 142, 104], stream: [118, 178, 204],
};
const ADV_BASE = ADV;
// Salaovien muuripalat pikseleinä (sama kohta kuin drawDoor piirtää), jotta ne saavat seinän eivätkä lattian sävyn
function secretPieces(m, P) {
  return secretWalls(m).map(({ d, wall }) => { const v = d.dx !== 0, wt = Math.round(SECRET_WALL * P), low = (wall === 1) === ((v ? d.dx : d.dy) > 0), e = (v ? Math.max(d.rx, d.rx + d.dx) : Math.max(d.ry, d.ry + d.dy)) * P - (low ? wt : 0), c = (v ? d.ry : d.rx) * P;
    return v ? [e, c, wt, P] : [c, e, P, wt]; });
}
// Viereisen seinän arvo palan jommassakummassa päässä: kalliota tai muurattua seinää
function besidePiece([x, y, w, h], W, H, at, solid, other) {
  const v = h > w, mx = x + (w >> 1), my = y + (h >> 1);
  for (const [a, b] of v ? [[mx, y - 1], [mx, y + h]] : [[x - 1, my], [x + w, my]]) if (a >= 0 && b >= 0 && a < W && b < H && solid(at[b * W + a])) return at[b * W + a];
  return other;
}
// Kallioon tehty salaovi on varjoille ja valolle umpiseinä kummaltakin puolelta katsottuna.
// lo ja hi = pikselit, joissa seinä alkaa ylä- tai vasemmalta ja ala- tai oikealta puolelta tultaessa.
export function secretVeil(m, Q) {
  const C = m.cols, shut = new Set(), near = new Map(), list = [];
  for (const { d, wall } of secretWalls(m)) {
    const a = d.ry * C + d.rx, b = (d.ry + d.dy) * C + d.rx + d.dx; shut.add(`${a}|${b}`); shut.add(`${b}|${a}`);
    const v = d.dx !== 0, up = (v ? d.dx : d.dy) > 0, e = (v ? Math.max(d.rx, d.rx + d.dx) : Math.max(d.ry, d.ry + d.dy)) * Q, side = wall ? (wall === 1) === up ? 'lo' : 'hi' : '', w = SECRET_WALL * Q;
    const o = { v, a, b, lo: side === 'lo' ? e - w : e, hi: side === 'hi' ? e + w : e, e, c0: (v ? d.ry : d.rx) * Q }; list.push(o);
    for (const k of [a, b]) for (const t of [-1, 0, 1]) { const n = k + t * (v ? C : 1); (near.get(n) ?? near.set(n, []).get(n)).push(o); }
  }
  const cell = (x, y) => Math.floor(y / Q) * C + Math.floor(x / Q);
  return { shut, near,
    // Etäisyys seinään (chamfer 3/4) lasketaan myös oven linjasta
    shade(D, W, H) {
      const r = Math.ceil(1.5 * Q);
      for (const o of list) for (let c = o.c0 - r; c < o.c0 + Q + r; c++) for (let p = Math.floor(o.e - 2 * r); p < o.e + 2 * r; p++) {
        const x = o.v ? p : c, y = o.v ? c : p; if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const u = Math.max(1, Math.ceil(p < o.e ? o.lo - p : p + 1 - o.hi)), t = c < o.c0 ? o.c0 - c : c >= o.c0 + Q ? c - o.c0 - Q + 1 : 0, q = y * W + x;
        D[q] = Math.min(D[q], 3 * Math.max(u, t) + Math.min(u, t));
      }
    },
    // Onko (qx, qy) oven takana pikselistä (px, py) katsottuna
    hides(at, px, py, qx, qy) {
      if (qx < 0 || qy < 0) return false;
      const kp = cell(px, py), kq = cell(qx, qy);
      return at.some(o => { const p = o.v ? px : py, q = o.v ? qx : qy; return (p < o.e ? q >= o.lo : q < o.hi) && (kp === o.a || kp === o.b || kq === o.a || kq === o.b); });
    } };
}

function colorizeAdv(ctx, m, opt, P, maskP) {
  const ADV = landTones(m.barrow ? { ...ADV_BASE, rock: [196, 166, 124] } : m.sewer ? { ...ADV_BASE, shallow: [134, 160, 152], deep: [58, 88, 92], foam: [192, 206, 196] } : ADV_BASE, m.land);
  const C = m.cols, R = m.rows, Q = Math.min(P, 28), W = C * Q, H = R * Q, NP = W * H;
  const mask = Q === P ? maskP : buildMask(m, opt, Q, true);
  const N = makeNoise((opt.seed ^ 0xc0107) >>> 0), sd = opt.seed | 0;
  // Kierretty, pehmeä kohina (arvokohinan ruudukko ei näy)
  const nv = (x, y) => N.fbm(x * 0.8 + y * 0.6 + 17.3, y * 0.8 - x * 0.6 + 5.1, 2);
  const hsh = (a, b, c = 0) => { let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 1274126177) + sd) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
  // Lattiamateriaali ja lankkujen suunta ruuduittain
  const mat = new Array(C * R).fill(null), vert = new Uint8Array(C * R);
  for (const it of m.roomKinds || []) { const t = TEX_OF[it.kind]; if (t) for (const [i, j] of it.cells) mat[j * C + i] = t; }
  tiltEdges(m, (k, from) => { mat[k] = mat[from]; });
  if (opt.type === 'ship') mat.fill('plank');
  for (const r of m.woodRects || []) { const v = r.y1 - r.y0 > r.x1 - r.x0 ? 1 : 0; for (let j = Math.max(0, Math.floor(r.y0)); j < Math.min(R, Math.ceil(r.y1)); j++) for (let i = Math.max(0, Math.floor(r.x0)); i < Math.min(C, Math.ceil(r.x1)); i++) { mat[j * C + i] = 'plank'; vert[j * C + i] = v; } }
  const bridgeK = new Uint8Array(C * R);
  for (const k of m.bridgeCells || []) { mat[k] = 'flag'; bridgeK[k] = 1; }
  const waterAir = m.outside === 'water' || m.harbor || m.waterBelow || m.river;
  const snowWood = snowOnWood(m);
  const rockOn = !(opt.style === 'grey' || opt.style === 'solid');
  const sc = m.seaCave, Wt = m.water, dryW = Wt ? dryOverWater(m) : null, airB = airBelow(m);
  let boatPix = null; if (m.boats?.length) { const bc = document.createElement('canvas'); bc.width = W; bc.height = H; const bx = bc.getContext('2d'); for (const q of m.boats) { polyPath(bx, boatHull(q), Q); bx.fill(); } boatPix = bx.getImageData(0, 0, W, H).data; }
  // Luokat: 0 ei väriä, 1 kallio, 2 lattia, 3 luola, 4 maa, 5 vesi, 6 seinä, 7 maa alhaalla (yläkerroksen ilma)
  const cls = new Uint8Array(NP);
  for (let py = 0; py < H; py++) { const v = (py + 0.5) / Q; for (let px = 0; px < W; px++) {
    const q = py * W + px, mv = mask[q], u = (px + 0.5) / Q; let c = 0;
    if (mv === 0) c = rockOn ? 1 : 0; else if (mv === 1 || mv === M_OPEN) c = 2; else if (mv === 2) c = sc && m.seaWater?.(u, v) ? 5 : 3;
    else if (mv === M_GROUND) c = 4; else if (mv === M_AIR) c = waterAir ? 5 : airB ? 7 : m.drop ? 8 : 0; else if (mv === M_MASONRY) c = 6;
    if (c === 3 && bridgeK[Math.min(R - 1, v | 0) * C + Math.min(C - 1, u | 0)]) c = 2;
    if ((c === 2 || c === 3 || c === 4) && Wt && !dryW[Math.min(m.rows - 1, v | 0) * m.cols + Math.min(m.cols - 1, u | 0)] && waterAt(Wt, Wt.F, u, v) < 0) c = 5;
    if (c === 5 && boatPix && boatPix[q * 4 + 3] > 127) c = 2;
    cls[q] = c;
  } }
  // Maan päälliset: tiet (R: reuna 100, keskus 255), pellot (G: numero), puro (B)
  const idc = document.createElement('canvas'); idc.width = W; idc.height = H;
  const ix = idc.getContext('2d'); ix.lineCap = 'round'; ix.lineJoin = 'round';
  const path = (pts, w, col) => { ix.strokeStyle = col; ix.lineWidth = w; ix.beginPath(); pts.forEach(([x, y], k) => k ? ix.lineTo(x * Q, y * Q) : ix.moveTo(x * Q, y * Q)); ix.stroke(); };
  const roadLine = (rd, w, col) => { const L = Math.hypot(C, R) * 2; ix.lineCap = 'butt'; path([[rd.x, rd.y], [rd.x + rd.dx * L, rd.y + rd.dy * L]], w, col); ix.lineCap = 'round'; };
  ix.globalCompositeOperation = 'lighter';
  for (const r of m.roads || []) path(r.pts, (r.hw * 2 + 0.3) * Q, 'rgb(100,0,0)');
  if (m.road) roadLine(m.road, (m.road.hw * 2 + 0.3) * Q, 'rgb(100,0,0)');
  ix.globalCompositeOperation = 'source-over';
  for (const r of m.roads || []) path(r.pts, r.hw * 2 * Q, 'rgb(255,0,0)');
  if (m.road) roadLine(m.road, m.road.hw * 2 * Q, 'rgb(255,0,0)');
  (m.fields || []).forEach((f, k) => { ix.fillStyle = `rgb(0,${k + 1},0)`; ix.fillRect(Math.round(f.x * Q), Math.round(f.y * Q), Math.round(f.w * Q), Math.round(f.h * Q)); });
  if (m.stream) path(m.stream.pts, m.stream.hw * 2 * Q, 'rgb(0,0,255)');
  if (m.ice) { ix.fillStyle = 'rgb(0,255,255)'; leadPath(ix, m, Q); ix.fill(); }
  const idd = ix.getImageData(0, 0, W, H).data;
  // Etäisyydet: seinistä/kalliosta (kulmavarjo) ja rannasta (veden syvyys)
  const src = new Uint8Array(NP);
  for (let q = 0; q < NP; q++) src[q] = cls[q] === 6 || cls[q] === 1 || (cls[q] === 0 && mask[q] === 0) ? 1 : 0;
  const dWall = chamfer(src, W, H, 1, 4), veil = secretVeil(m, Q);
  veil.shade(dWall, W, H);
  for (const q of secretPieces(m, Q)) { const [x, y, w, h] = q, c = besidePiece(q, W, H, cls, k => k === 0 || k === 1 || k === 6, rockOn ? 1 : 0); for (let b = y; b < y + h; b++) cls.fill(c, b * W + x, b * W + x + w); }
  for (let q = 0; q < NP; q++) src[q] = cls[q] === 5 ? 0 : 1;
  const dShore = chamfer(src, W, H, 1, 4);
  const blockAt = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return false; const c = cls[y * W + x]; return c === 6 || (c === 1); };
  // Valot: leviävät käveltäviä ruutuja pitkin (eivät seinien läpi)
  const light = new Float32Array(NP), g = m.grid;
  const RAD = { window: 2.2, candle: 2.2, lantern: 3.6, torch: 3.2, hearth: 5, firepit: 5, campfire: 5.5, bonfire: 6, beacon: 6, brazier: 4 };
  for (const L of [...(m.lights || []), ...(m.glow || []), ...(m.fires || []).filter(f => !f.off)]) {
    const r = RAD[L.kind] || 3.5, i0 = clamp(Math.floor(L.x), 0, C - 1), j0 = clamp(Math.floor(L.y), 0, R - 1);
    const reach = new Map(); const qu = [[i0, j0, 0]]; reach.set(j0 * C + i0, 0);
    while (qu.length) { const [i, j, s] = qu.shift(); if (s >= r + 1) continue;
      for (let d = 0; d < 4; d++) { const a = i + DX4[d], b = j + DY4[d]; if (a < 0 || b < 0 || a >= C || b >= R) continue; const k = b * C + a;
        if (reach.has(k) || !walkable(g[k]) || veil.shut.has(`${j * C + i}|${k}`)) continue; reach.set(k, s + 1); qu.push([a, b, s + 1]); } }
    const x0 = Math.max(0, Math.floor((L.x - r) * Q)), x1 = Math.min(W - 1, Math.ceil((L.x + r) * Q)), y0 = Math.max(0, Math.floor((L.y - r) * Q)), y1 = Math.min(H - 1, Math.ceil((L.y + r) * Q));
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
      const d = Math.hypot((px + 0.5) / Q - L.x, (py + 0.5) / Q - L.y); if (d >= r) continue;
      const k = Math.min(R - 1, (py / Q) | 0) * C + Math.min(C - 1, (px / Q) | 0); if (!reach.has(k)) continue;
      const w = 1 - d / r; light[py * W + px] += w * w;
    }
  }
  const lit = (m.lights || []).length + (m.glow || []).length > 0 || !!m.fires?.some(f => !f.off), dark = (opt.darkness ?? 0) >= 1;
  const AMB = dark ? [0.86, 0.87, 0.93] : opt.darkness ? [0.93, 0.9, 0.93] : [0.95, 0.95, 0.98], WARM = [1.07, 0.98, 0.8];
  const tc = document.createElement('canvas'); tc.width = W; tc.height = H;
  const tx = tc.getContext('2d'), img = tx.createImageData(W, H), d = img.data;
  const casts = rockOn || (m.classify && !m.cliff);   // harmaassa ja täysmustassa tyylissä kallio ei heitä suuntavarjoa, joten ei salaovikaan
  const dark3 = (px, py, t, near) => blockAt(px - t, py - t) || (near && veil.hides(near, px, py, px - t, py - t));
  const isCity = opt.type === 'city', shOut = Math.round(0.45 * Q), shIn = Math.round(0.2 * Q);
  for (let py = 0; py < H; py++) {
    const v = (py + 0.5) / Q, j = Math.min(R - 1, v | 0);
    for (let px = 0; px < W; px++) {
      const q = py * W + px, o = q * 4, c = cls[q];
      if (c === 0 || c === 6) { d[o] = d[o + 1] = d[o + 2] = 255; d[o + 3] = 255; continue; }
      const u = (px + 0.5) / Q, i = Math.min(C - 1, u | 0);
      let r = 255, gg = 255, b = 255, tone = 1;
      const set = (col, t = 1) => { r = col[0] * t; gg = col[1] * t; b = col[2] * t; };
      const iceAt = () => { if (idd[o + 1] > 140 && idd[o + 2] > 140) { set(ICE_LEAD, 0.94 + 0.1 * nv(u * 3, v * 3)); return; } const s = clamp((N.fbm(u * 0.7 + 11, v * 0.7 + 3) - 0.34) * 2.6, 0, 1); set(mix([198, 220, 234], [242, 247, 252], s), 0.98 + 0.03 * nv(u * 5, v * 5)); };
      const mix = (A, B, t) => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t];
      if (c === 1) { set(ADV.rock, 0.9 + 0.2 * N.fbm(u * 0.45, v * 0.45) + 0.06 * (nv(u * 3, v * 3) - 0.5)); }
      else if (c === 5 && m.ice) iceAt();
      else if (c === 5) {
        const dep = dShore[q] / 3 / Q, t = 1 - Math.exp(-dep / 2.2);
        let col = mix(ADV.shallow, ADV.deep, t);
        const rip = 0.96 + 0.08 * nv(u * 2.2 + v * 0.6, v * 5.5);
        if (dep < 0.13) col = mix(ADV.foam, col, dep / 0.13);
        set(col, rip);
      }
      else if (c === 4) {
        const id = idd[o], fid = idd[o + 1], st = idd[o + 2];
        if (st > 140 && m.ice && m.stream) iceAt();
        else if (st > 140 && m.stream) set(ADV.stream, 0.96 + 0.08 * nv(u * 3, v * 3));
        else if (id > 160) { const base = isCity ? ADV.cobble : ADV.dirt; set(base, 0.92 + 0.14 * N.fbm(u * 1.3, v * 1.3) + (isCity ? 0.08 * (hsh(Math.floor(u * 3), Math.floor(v * 3), 5) - 0.5) : 0)); }
        else if (id > 50) set(isCity ? mix(ADV.cobble, ADV.grass, 0.5) : ADV.dirtEdge, 0.95 + 0.1 * nv(u * 2, v * 2));
        else if (fid > 0 && m.fields?.[fid - 1]) {
          const f = m.fields[fid - 1];
          if (f.orchard) { const g1 = nv(u * 0.8, v * 0.8); set(mix(ADV.grass, ADV.crop, 0.35), 0.95 + 0.1 * g1); }
          else { const kind = Math.floor(hsh(fid, 9, 3) * 3), along = f.vert ? u : v, row = along * 2 - Math.floor(along * 2);
          const base = kind === 0 ? ADV.wheat : kind === 1 ? ADV.crop : ADV.plowed;
          set(base, (row < 0.5 ? 0.9 : 1.02) * (0.95 + 0.1 * nv(u * 1.5, v * 1.5))); }
        }
        else { const g1 = N.fbm(u * 0.22 + 31, v * 0.22 + 7), g2 = nv(u * 1.7, v * 1.7); set(mix(ADV.grass, ADV.dry, clamp((g1 - 0.38) * 2.2, 0, 1)), 0.94 + 0.12 * g2); }
      }
      else if (c === 7) { const g1 = N.fbm(u * 0.22 + 31, v * 0.22 + 7), g2 = nv(u * 1.7, v * 1.7); set(mix(mix(ADV.grass, ADV.dry, clamp((g1 - 0.38) * 2.2, 0, 1)), ADV.haze, 0.58), 0.97 + 0.06 * g2); }
      else if (c === 8) set(snowy(m) ? blend(ADV.rock, [240, 244, 250], 0.55) : ADV.rock, 0.88 + 0.24 * N.fbm(u * 0.9, v * 0.9));
      else if (c === 3) {
        const t = boatPix && boatPix[q * 4 + 3] > 127 ? 'plank' : mat[j * C + i];
        if (t === 'plank') { const vv = vert[j * C + i]; plankAt(vv ? v : u, vv ? u : v); }
        else set(ADV.cave, 0.88 + 0.18 * N.fbm(u * 0.6, v * 0.6) + 0.06 * (nv(u * 4, v * 4) - 0.5));
      }
      else { // rakennettu lattia
        const t = boatPix && boatPix[q * 4 + 3] > 127 ? 'plank' : mat[j * C + i];
        if (t === 'plank') { const vv = vert[j * C + i]; plankAt(vv ? v : u, vv ? u : v); }
        else if (t === 'brick') {
          const row = Math.floor(v * 4), off = row & 1 ? 0.25 : 0, bi = Math.floor((u + off) * 2), fr = v * 4 - row, fu = (u + off) * 2 - bi;
          set(ADV.brick, (0.88 + 0.2 * hsh(bi, row, 11)) * (fr < 0.1 || fu < 0.05 ? 0.86 : 1));
        }
        else if (t === 'diamond') { const a = Math.floor(u + v), bb = Math.floor(u - v); set((a + bb) & 1 ? ADV.tile2 : ADV.tile, 0.96 + 0.06 * nv(u * 2, v * 2)); }
        else if (t === 'flag') { const h = hsh(i, j, 21); set(mix(ADV.flag, ADV.flagW, hsh(i, j, 22)), 0.9 + 0.14 * h + 0.06 * (nv(u * 2.5, v * 2.5) - 0.5)); }
        else set(ADV.floor, 0.93 + 0.1 * N.fbm(u * 0.5, v * 0.5) + 0.04 * (hsh(i, j, 31) - 0.5));
      }
      function plankAt(a, bcr) {
        const row = Math.floor(bcr * 3), fr = bcr * 3 - row, off = hsh(row, 77, 1) * 4, k = Math.floor((a + off) / 2.4), fa = (a + off) / 2.4 - k;
        tone = (0.86 + 0.2 * hsh(row, k, 2)) * (0.93 + 0.12 * N.v(a * 0.9 + row * 17.3, bcr * 22)) * (fr < 0.08 || fa < 0.015 ? 0.8 : 1);
        set(ADV.plank, tone);
      }
      if (c === 2 && snowWood?.[j * C + i]) { const s = clamp((N.fbm(u * 0.8 + 5, v * 0.8 + 19) - 0.3) * 2.6, 0.12, 0.9), A = mix([r, gg, b], [246, 249, 254], s); r = A[0]; gg = A[1]; b = A[2]; }
      // Kulmavarjo seinien vieressä ja varjo valosta (luoteesta) poispäin
      const dw = dWall[q] / 3 / Q;
      let f = 1 - 0.24 * Math.exp(-dw / 0.28);
      const s = c === 4 || c === 5 || c === 7 ? shOut : shIn;
      const near = casts && veil.near.get(j * C + i);
      if (s > 0 && (dark3(px, py, s / 3 | 0, near) || dark3(px, py, 2 * s / 3 | 0, near) || dark3(px, py, s, near))) f *= c === 7 ? 0.88 : c === 4 || c === 5 ? 0.72 : 0.8;
      // Valo: sisätiloissa hämärä, valojen ympärillä lämmin
      let fr = f, fg = f, fb = f;
      if (c === 2 || c === 3) { const L = lit ? Math.min(1, light[q] * 1.3) : 0; fr *= AMB[0] + (WARM[0] - AMB[0]) * L; fg *= AMB[1] + (WARM[1] - AMB[1]) * L; fb *= AMB[2] + (WARM[2] - AMB[2]) * L; }
      else if (lit && light[q] > 0) { const L = Math.min(1, light[q]) * 0.6; fr *= 1 + (WARM[0] - 1) * L; fg *= 1 + (WARM[1] - 1) * L; fb *= 1 + (WARM[2] - 1) * L; }
      d[o] = clamp(r * fr, 0, 255); d[o + 1] = clamp(gg * fg, 0, 255); d[o + 2] = clamp(b * fb, 0, 255); d[o + 3] = 255;
    }
  }
  tx.putImageData(img, 0, 0);
  // Puut ja kauppakojujen katokset maan päälle
  const ov = document.createElement('canvas'); ov.width = W; ov.height = H;
  const ox = ov.getContext('2d');
  tintScatter(ox, m, Q, snowy(m) ? ICE : m.land?.terrain === 'marsh' ? landTones(ADV_BASE, m.land).stream : ADV.stream, snowy(m));
  // Syksyllä lehtiä puiden alla
  if (m.land?.season === 'autumn' && m.land.terrain !== 'desert') for (const t of m.trees || []) { if (t.look === 'fir') continue; for (let q = 0; q < 14; q++) { const a = hsh(q, Math.round(t.x * 10), 51) * TAU, dd = t.r * (0.95 + 0.75 * hsh(q, Math.round(t.y * 10), 52)); ox.fillStyle = ['#d98c3a', '#c4573a', '#d9b24a'][q % 3]; ox.beginPath(); ox.arc((t.x + Math.cos(a) * dd) * Q, (t.y + Math.sin(a) * dd) * Q, Math.max(0.7, Q * 0.055), 0, TAU); ox.fill(); } }
  for (const t of m.trees || []) { if (t.look === 'bare') continue; ox.fillStyle = m.land?.season === 'winter' ? 'rgba(70,90,120,0.28)' : 'rgba(30,50,25,0.32)'; ox.beginPath(); ox.ellipse((t.x + t.r * 0.35) * Q, (t.y + t.r * 0.4) * Q, t.r * 1.0 * Q, t.r * 0.9 * Q, 0, 0, TAU); ox.fill(); }
  for (const t of m.trees || []) {
    const h = hsh(Math.round(t.x * 10), Math.round(t.y * 10), 41), x = t.x * Q, y = t.y * Q, rr = t.r * 0.97 * Q;
    const gr = ox.createRadialGradient(x - rr * 0.35, y - rr * 0.35, rr * 0.1, x, y, rr);
    if (t.look === 'bare') continue;
    const [lt, dk] = treeTones(t, m.land, h);
    gr.addColorStop(0, rgb(lt)); gr.addColorStop(1, rgb(dk)); ox.fillStyle = gr; if (t.look === 'fir') firPath(ox, t, Q); else if (t.look === 'palm') palmPath(ox, t, Q); else { ox.beginPath(); ox.arc(x, y, rr, 0, TAU); } ox.fill();
    if (t.fruit && t.look !== 'palm' && m.land?.season !== 'spring') { ox.fillStyle = h < 0.5 ? '#c8483a' : '#e0a030'; for (let q = 0; q < 5; q++) { const a = hsh(q, Math.round(t.x * 10), 43) * TAU, dd = rr * (0.25 + 0.5 * hsh(q, Math.round(t.y * 10), 44)); ox.beginPath(); ox.arc(x + Math.cos(a) * dd, y + Math.sin(a) * dd, Math.max(1, rr * 0.1), 0, TAU); ox.fill(); } }
  }
  if (m.webs) drawWebs(ox, m, Q, true);
  let k = 0;
  for (const f of m.features) if (f.kind === 'stall') {
    const col = PAL.awning[k++ % 3], x0 = (f.x - f.w / 2) * Q, y0 = (f.y - f.h / 2) * Q, w = f.w * Q, h = f.h * Q;
    ox.fillStyle = col; ox.fillRect(x0, y0, w, h); ox.fillStyle = 'rgba(255,255,255,0.7)';
    const n = Math.max(2, Math.round(Math.max(f.w, f.h) * 3));
    for (let s = 0; s < n; s += 2) if (f.w >= f.h) ox.fillRect(x0 + s * w / n, y0, w / n, h); else ox.fillRect(x0, y0 + s * h / n, w, h / n);
  }
  const om = ox.getImageData(0, 0, W, H), od = om.data;
  for (let q = 0; q < NP; q++) if (cls[q] !== 4) od[q * 4 + 3] = 0;
  ox.putImageData(om, 0, 0);
  tx.drawImage(ov, 0, 0);
  if (m.fall) tintFall(tx, m.fall, Q, m.ice ? ICE : ADV.stream);
  tintBridges(tx, m, Q); tintScars(tx, m, Q);
  ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(tc, 0, 0, C * P, R * P); ctx.restore();
}

// Ylös/alas-sanat portaisiin (moduuli asettaa ne käyttäjän kielellä)
let STAIR_WORDS = { up: 'up', down: 'down', legend: {} };
// Kirjainkoodit kylään ja satamaan: rakennuksen tyyppi koodiksi, useita samaa tyyppiä numeroituna (H1, H2…).
// Rakennuksen muut huoneet saavat saman koodin juoksevalla numerolla (T1 tupa, T2 keittiö…). Selite piirretään nurkkaan.
const LEGEND_EN = { T: 'Tavern', I: 'Inn', MH: 'Merchant house', TE: 'Temple', KE: 'Keep', BK: 'Barracks', SP: 'Shop', WH: 'Warehouse', HM: 'Harbourmaster', N: 'Net shed', BS: 'Smithy', MI: 'Watermill', H: 'House', SH: 'Ship' };
function letterLabels(m) {
  const inH = (l, h) => l.x > h.x && l.x < h.x + h.w && l.y > h.y && l.y < h.y + h.h;
  const groups = [];
  for (const h of m.houses) {
    const ls = m.labels.filter(l => inH(l, h)); if (!ls.length) continue;
    const ks = new Set(ls.map(l => l.kind));
    const code = h.tavern ? 'T' : h.inn ? 'I' : h.mill ? 'MI' : h.kind === 'temple' ? 'TE' : h.kind === 'keep' ? 'KE' : h.kind === 'barracks' ? 'BK' : h.kind === 'merchant' ? 'MH' : h.kind === 'shop' ? 'SP' : ks.has('warehouse') ? 'WH' : ks.has('office') ? 'HM' : ks.has('netshed') ? 'N' : ks.has('smithy') ? 'BS' : ks.has('mill') ? 'MI' : 'H';
    groups.push({ code, ls });
  }
  // Laivan kansi ja kastellit samaan ryhmään (SH1.1 kansi, SH1.2 hytti…)
  for (const S of m.harbor?.ships || []) { const ls = (S.labels || []).filter(l => m.labels.includes(l)); if (ls.length) groups.push({ code: 'SH', ls }); }
  const rest = m.labels.filter(l => !groups.some(g => g.ls.includes(l)));
  for (const l of rest) groups.push({ code: l.kind === 'moored' ? 'SH' : 'H', ls: [l] });
  // Numerointi lukujärjestyksessä: ylhäältä alas, vasemmalta oikealle (noin kolmen ruudun riveinä)
  const pos = g => { const l = g.ls.reduce((p, q) => (q.y < p.y ? q : p)); return Math.floor(l.y / 3) * 1000 + l.x; };
  groups.sort((a, b) => pos(a) - pos(b));
  const count = {}; for (const g of groups) count[g.code] = (count[g.code] || 0) + 1;
  const idx = {};
  for (const g of groups) {
    const n = (idx[g.code] = (idx[g.code] || 0) + 1), base = count[g.code] > 1 ? g.code + n : g.code;
    if (g.ls.length === 1) g.ls[0].text = base;
    else g.ls.forEach((l, k) => { l.text = (count[g.code] > 1 ? base + '.' : g.code) + (k + 1); });
  }
  m.legend = Object.keys(LEGEND_EN).filter(c => count[c]);
}
function setStairWords(w) { STAIR_WORDS = { ...STAIR_WORDS, ...w }; }
function stairWord(ctx, s, x, y, P) {
  const w = s.goes && STAIR_WORDS[s.goes]; if (!w) return;
  if (WORD_SINK) { WORD_SINK.push([s, x / P, y / P]); return; }
  ctx.font = `bold ${Math.round(P * 0.3)}px Georgia, 'Times New Roman', serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  ctx.lineWidth = P * 0.12; ctx.strokeStyle = '#fff'; ctx.strokeText(w, x, y); ctx.fillStyle = INK; ctx.fillText(w, x, y);
}
// Kääntyvän oven lehti: sarana (hx, hy), lehti suuntaan (lx, ly), suljettuna suuntaan (cx, cy), pituus len.
function swingLeaf(ctx, hx, hy, lx, ly, cx, cy, len, P, heavy = false) {
  const a0 = Math.atan2(ly, lx), a1 = Math.atan2(cy, cx);
  let d = a1 - a0; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU;
  ctx.strokeStyle = INK; ctx.lineCap = 'butt';
  ctx.lineWidth = Math.max(0.7, P * 0.025); ctx.beginPath(); ctx.arc(hx, hy, len, a0, a1, d < 0); ctx.stroke();
  const th = P * (heavy ? 0.13 : 0.08), px = -ly * th / 2, py = lx * th / 2;
  ctx.beginPath(); ctx.moveTo(hx + px, hy + py); ctx.lineTo(hx + lx * len + px, hy + ly * len + py); ctx.lineTo(hx + lx * len - px, hy + ly * len - py); ctx.lineTo(hx - px, hy - py); ctx.closePath();
  ctx.fillStyle = heavy ? INK : '#fff'; ctx.fill(); ctx.lineWidth = Math.max(1, P * 0.04); ctx.stroke();
}
function drawSpiral(ctx, s, P) {
  const cx = (s.x + s.w / 2) * P, cy = (s.y + s.h / 2) * P, R = Math.min(s.w, s.h) * P * 0.46, lw = Math.max(1, P * 0.05);
  const a0 = { n: -Math.PI / 2, e: 0, s: Math.PI / 2, w: Math.PI }[s.dir] ?? 0;
  const up = s.goes === 'up', down = s.goes === 'down', dash = [P * 0.12, P * 0.08], aCut = a0 + 5.5 * TAU / 12;
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = lw * 1.3;
  // Ylös: kehä yhtenäisenä katkoviivaan asti, jatko katkoviivoin
  if (up) { ctx.beginPath(); ctx.arc(cx, cy, R, aCut, a0 + TAU); ctx.stroke(); ctx.setLineDash(dash); ctx.beginPath(); ctx.arc(cx, cy, R, a0, aCut); ctx.stroke(); ctx.setLineDash([]); }
  else ctx.stroke();
  // Askelmat säteittäin noin 300 asteen matkalla; ylätasanne jää tyhjäksi
  ctx.lineWidth = Math.max(0.7, P * 0.03);
  for (let k = 0; k <= 10; k++) { const a = a0 + k * TAU / 12; ctx.setLineDash(up && k > 5 ? dash : []); ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * R * 0.16, cy + Math.sin(a) * R * 0.16); ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.stroke(); }
  ctx.setLineDash([]);
  if (up) { // katkoviiva säteen suuntaan, keskellä siksak
    const ux = Math.cos(aCut), uy = Math.sin(aCut), vx = -uy, vy = ux, q = P * 0.1, at = (r0, o) => [cx + ux * r0 + vx * o, cy + uy * r0 + vy * o];
    const pts = [at(R * 0.16, 0), at(R * 0.5, q * 0.3), at(R * 0.56, q * 1.1), at(R * 0.64, -q * 1.1), at(R * 0.7, -q * 0.3), at(R, 0)];
    ctx.lineWidth = lw * 1.1; ctx.beginPath(); pts.forEach(([a, b], k) => k ? ctx.lineTo(a, b) : ctx.moveTo(a, b)); ctx.stroke();
  }
  if (down) { ctx.setLineDash(dash); ctx.lineWidth = Math.max(0.8, lw * 0.8); ctx.beginPath(); ctx.arc(cx, cy, R + P * 0.14, 0, TAU); ctx.stroke(); ctx.setLineDash([]); }
  ctx.lineWidth = lw * 1.2; ctx.beginPath(); ctx.moveTo(cx + Math.cos(a0) * R * 0.16, cy + Math.sin(a0) * R * 0.16); ctx.lineTo(cx + Math.cos(a0) * R, cy + Math.sin(a0) * R); ctx.stroke();
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(cx, cy, R * 0.16, 0, TAU); ctx.fill();
  // Kulkusuunta: kaari ja nuolenkärki
  const r = R * 0.62, a1 = a0 + TAU * 0.7;
  ctx.lineWidth = Math.max(1, P * 0.05); ctx.beginPath(); ctx.arc(cx, cy, r, a0 + 0.35, a1); ctx.stroke();
  const hx = cx + Math.cos(a1) * r, hy = cy + Math.sin(a1) * r, tx = -Math.sin(a1), ty = Math.cos(a1), nx = Math.cos(a1), ny = Math.sin(a1), hs = P * 0.17;
  ctx.beginPath(); ctx.moveTo(hx + tx * hs, hy + ty * hs); ctx.lineTo(hx - tx * hs * 0.3 + nx * hs * 0.6, hy - ty * hs * 0.3 + ny * hs * 0.6); ctx.lineTo(hx - tx * hs * 0.3 - nx * hs * 0.6, hy - ty * hs * 0.3 - ny * hs * 0.6); ctx.closePath(); ctx.fill();
  stairWord(ctx, s, cx + Math.cos(a0 + Math.PI) * R * 0.0, cy + R * 0.5 * (s.dir === 's' ? -1 : 1), P);
}
function drawStairs(ctx, s, P) {
  if (s.spiral) return drawSpiral(ctx, s, P);
  const x = s.x * P, y = s.y * P, w = s.w * P, h = s.h * P, lw = Math.max(1, P * 0.045);
  const horiz = s.dir === 'n' || s.dir === 's', n = Math.round((horiz ? h : w) / (P * 0.17));
  const [ax, ay] = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[s.dir];
  // Katkoviivamerkintä: ylös nousevat portaat katkeavat puolivälissä (katkoviiva), jatko katkoviivoin;
  // alas menevien portaiden ympärillä katkoviivoitettu lattia-aukon reuna.
  const up = s.goes === 'up', down = s.goes === 'down', dash = [P * 0.12, P * 0.08];
  ctx.fillStyle = '#fff'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = INK; ctx.lineWidth = lw;
  const seg = (x0, y0, x1, y1, dashed) => { ctx.setLineDash(dashed ? dash : []); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); };
  const X0 = x + lw / 2, Y0 = y + lw / 2, X1 = x + w - lw / 2, Y1 = y + h - lw / 2;
  if (!up) ctx.strokeRect(X0, Y0, X1 - X0, Y1 - Y0);
  else if (horiz) { const my = y + h / 2, farTop = ay < 0;
    seg(X0, farTop ? Y1 : Y0, X1, farTop ? Y1 : Y0, false); seg(X0, Y0, X1, Y0, farTop); seg(X0, Y1, X1, Y1, !farTop);
    seg(X0, farTop ? my : Y0, X0, farTop ? Y1 : my, false); seg(X1, farTop ? my : Y0, X1, farTop ? Y1 : my, false);
    seg(X0, farTop ? Y0 : my, X0, farTop ? my : Y1, true); seg(X1, farTop ? Y0 : my, X1, farTop ? my : Y1, true); }
  else { const mx = x + w / 2, farLeft = ax < 0;
    seg(X0, Y0, X0, Y1, farLeft); seg(X1, Y0, X1, Y1, !farLeft);
    seg(farLeft ? mx : X0, Y0, farLeft ? X1 : mx, Y0, false); seg(farLeft ? mx : X0, Y1, farLeft ? X1 : mx, Y1, false);
    seg(farLeft ? X0 : mx, Y0, farLeft ? mx : X1, Y0, true); seg(farLeft ? X0 : mx, Y1, farLeft ? mx : X1, Y1, true); }
  ctx.setLineDash([]);
  for (let i = 1; i < n; i++) {
    const far = (i / n - 0.5) * (horiz ? ay : ax) > 0.02;
    if (horiz) { const yy = y + h * i / n; seg(x, yy, x + w, yy, up && far); }
    else { const xx = x + w * i / n; seg(xx, y, xx, y + h, up && far); }
  }
  ctx.setLineDash([]);
  if (up) {
    // Katkoviiva (vino, keskellä pieni siksak) portaiden puolivälissä
    const mx = x + w / 2, my = y + h / 2, q = P * 0.12, half = (horiz ? w : h) / 2;
    const pt = (t, o) => horiz ? [mx + t, my + o] : [mx + o, my + t];
    const pts = [pt(-half, q), pt(-q * 0.6, q * 0.25), pt(-q * 0.2, q * 1.1), pt(q * 0.2, -q * 1.1), pt(q * 0.6, -q * 0.25), pt(half, -q)];
    ctx.fillStyle = '#fff'; ctx.lineWidth = lw * 1.1; ctx.beginPath(); pts.forEach(([a, b], k) => k ? ctx.lineTo(a, b) : ctx.moveTo(a, b)); ctx.stroke();
  }
  if (down) {
    const o = P * 0.12; ctx.setLineDash(dash); ctx.lineWidth = Math.max(0.8, lw * 0.8);
    ctx.strokeRect(x - o, y - o, w + 2 * o, h + 2 * o); ctx.setLineDash([]);
  }
  ctx.lineWidth = lw;
  const len = horiz ? h : w, word = s.goes && STAIR_WORDS[s.goes], hs = P * 0.2;
  const cx = x + w / 2 + (word ? ax * len * 0.12 : 0), cy = y + h / 2 + (word ? ay * len * 0.12 : 0), L = len * (word ? 0.2 : 0.3);
  ctx.lineWidth = Math.max(1.2, P * 0.07); ctx.beginPath(); ctx.moveTo(cx - ax * L, cy - ay * L); ctx.lineTo(cx + ax * L, cy + ay * L); ctx.stroke();
  const hx = cx + ax * L, hy = cy + ay * L;
  ctx.fillStyle = INK; ctx.beginPath();
  ctx.moveTo(hx + ax * hs * 0.6, hy + ay * hs * 0.6);
  ctx.lineTo(hx - ax * hs * 0.4 - ay * hs * 0.5, hy - ay * hs * 0.4 + ax * hs * 0.5);
  ctx.lineTo(hx - ax * hs * 0.4 + ay * hs * 0.5, hy - ay * hs * 0.4 - ax * hs * 0.5);
  ctx.closePath(); ctx.fill();
  if (word) stairWord(ctx, s, x + w / 2 - ax * len * 0.27, y + h / 2 - ay * len * 0.27, P);
}

const SECRET_WALL = 0.32;   // salaoven muuripalan paksuus
function drawDoor(ctx, d, P, m, opt = {}, wall = 2) {
  if (d.type === 'open') return;
  const ex = d.rx + 0.5 + d.dx * 0.5, ey = d.ry + 0.5 + d.dy * 0.5, vertical = d.dx !== 0;
  if (d.partition && d.type === 'secret') return;   // väliseinän salaovi piirtyy osana seinää (innerWalls)
  if (d.grate && d.type === 'door') {
    // Rautaristikko: aukko seinässä ja siinä rivi tankoja
    const cx = ex * P, cy = ey * P, tx = d.dy !== 0 ? 1 : 0, ty = 1 - tx, h = P * 0.5, t = P * (d.partition ? 0.11 : 0.2);
    ctx.fillStyle = '#fff'; ctx.fillRect(cx - (tx ? h : t), cy - (tx ? t : h), (tx ? h : t) * 2, (tx ? t : h) * 2);
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.05); ctx.beginPath(); ctx.moveTo(cx - tx * h, cy - ty * h); ctx.lineTo(cx + tx * h, cy + ty * h); ctx.stroke();
    ctx.fillStyle = INK; for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.arc(cx + tx * k * P * 0.2, cy + ty * k * P * 0.2, Math.max(1.2, P * 0.07), 0, TAU); ctx.fill(); }
    return;
  }
  const swing = (d.look ?? opt.doorStyle) !== 'plain' && m && (d.type === 'door');
  if (swing) {
    // Ovi aukeaa huoneen puolelle (käytävästä huoneeseen); kahden huoneen välissä sarana ja suunta arvotaan paikasta.
    const C = m.cols, ra = m.room[d.ry * C + d.rx], bx = d.rx + d.dx, by = d.ry + d.dy, rb = inb(m, bx, by) ? m.room[by * C + bx] : -1;
    const isRoom = id => id >= 0 && !m.rooms[id]?.corridor;
    const sg = (isRoom(ra) && !isRoom(rb) ? -1 : isRoom(rb) && !isRoom(ra) ? 1 : ((d.rx * 7 + d.ry * 13) & 2) ? 1 : -1) * (d.turn & 2 ? -1 : 1);
    const sh = d.partition ? 0 : 0.15, ht = d.partition ? 0.11 : 0.2, tx = d.dy !== 0 ? 1 : 0, ty = d.dx !== 0 ? 1 : 0;
    const gx = ex + d.dx * sh, gy = ey + d.dy * sh;
    let hs = (((d.rx * 5 + d.ry * 11) & 1) ? 0.46 : -0.46) * (d.turn & 1 ? -1 : 1), len = 0.88, heavy = false;
    if (d.gate) {   // pariovet: sarana ulkoreunassa (poispäin toisesta puoliskosta)
      const o = m.doors.find(q => q !== d && q.gate && q.dx === d.dx && q.dy === d.dy && Math.abs(q.rx - d.rx) + Math.abs(q.ry - d.ry) === 1);
      if (o) hs = ((d.rx - o.rx) * tx + (d.ry - o.ry) * ty) > 0 ? 0.5 : -0.5;
      len = 0.94; heavy = true;
    }
    // Aukko seinään ja pielet
    ctx.fillStyle = '#fff';
    const half = 0.5, x0 = (gx - tx * half - d.dx * ht) * P, y0 = (gy - ty * half - d.dy * ht) * P;
    ctx.fillRect(Math.min(x0, (gx + tx * half + d.dx * ht) * P), Math.min(y0, (gy + ty * half + d.dy * ht) * P), Math.abs((tx * 2 * half + Math.abs(d.dx) * 2 * ht)) * P, Math.abs((ty * 2 * half + Math.abs(d.dy) * 2 * ht)) * P);
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * (heavy ? 0.08 : 0.05)); ctx.beginPath();
    for (const e of [-half, half]) { ctx.moveTo((gx + tx * e - d.dx * ht) * P, (gy + ty * e - d.dy * ht) * P); ctx.lineTo((gx + tx * e + d.dx * ht) * P, (gy + ty * e + d.dy * ht) * P); }
    ctx.stroke();
    // Kynnysviiva oviaukon poikki
    ctx.lineWidth = Math.max(0.8, P * 0.035); ctx.beginPath(); ctx.moveTo((gx - tx * half) * P, (gy - ty * half) * P); ctx.lineTo((gx + tx * half) * P, (gy + ty * half) * P); ctx.stroke();
    const fx = gx + d.dx * sg * ht, fy = gy + d.dy * sg * ht;   // seinän pinta huoneen puolella
    swingLeaf(ctx, (fx + tx * hs) * P, (fy + ty * hs) * P, d.dx * sg, d.dy * sg, -tx * Math.sign(hs), -ty * Math.sign(hs), len * P, P, heavy);
    return;
  }
  if (d.gate) {
    // Pääportin ovenpuolisko: leveämpi, raskaampi ovi rautavanteineen ja pielipylväät päissä
    const cx = (ex + d.dx * 0.12) * P, cy = (ey + d.dy * 0.12) * P, len = P, th = P * 0.34;
    const w = vertical ? th : len, h = vertical ? len : th;
    ctx.fillStyle = '#fff'; ctx.fillRect(cx - w / 2, cy - h / 2, w, h);
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1.5, P * 0.08); ctx.strokeRect(cx - w / 2, cy - h / 2, w, h);
    ctx.lineWidth = Math.max(1, P * 0.04); ctx.beginPath();
    for (const t of [-0.25, 0.25]) { if (vertical) { ctx.moveTo(cx - w / 2, cy + t * P); ctx.lineTo(cx + w / 2, cy + t * P); } else { ctx.moveTo(cx + t * P, cy - h / 2); ctx.lineTo(cx + t * P, cy + h / 2); } }
    ctx.stroke();
    const ps = P * 0.22; ctx.fillStyle = INK;
    for (const t of [-0.5, 0.5]) { const px = vertical ? cx : cx + t * P, py = vertical ? cy + t * P : cy; ctx.fillRect(px - ps / 2, py - ps / 2, ps, ps); }
    return;
  }
  if (d.type === 'door') {
    const sh = d.partition ? 0 : 0.15;
    const cx = (ex + d.dx * sh) * P, cy = (ey + d.dy * sh) * P, len = P, th = P * 0.22;
    const w = vertical ? th : len, h = vertical ? len : th;
    ctx.fillStyle = '#fff'; ctx.fillRect(cx - w / 2, cy - h / 2, w, h);
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1, P * 0.05); ctx.strokeRect(cx - w / 2, cy - h / 2, w, h);
  } else {
    // Salaovi: seinän paksuinen muuripala käytävän puolella (ks. secretWalls). Huoneen puoli on tarkalleen seinän tasalla kokonaisissa pikseleissä.
    const wt = Math.round(SECRET_WALL * P), low = (wall === 1) === ((vertical ? d.dx : d.dy) > 0), edge = Math.round((vertical ? ex : ey) * P) - (low ? wt : 0), c0 = Math.round((vertical ? d.ry : d.rx) * P), len = Math.round(P);
    ctx.fillStyle = INK; if (vertical) ctx.fillRect(edge, c0, wt, len); else ctx.fillRect(c0, edge, len, wt);
  }
}

function drawFrame(ctx, opt, P, W, H) {
  const lw = Math.max(2, P * 0.16);
  ctx.strokeStyle = INK; ctx.lineWidth = lw; ctx.strokeRect(lw / 2, lw / 2, W - lw, H - lw);
  const box = (x, y, w, h) => { ctx.fillStyle = '#fff'; ctx.fillRect(x, y, w, h); ctx.lineWidth = Math.max(1, P * 0.06); ctx.strokeStyle = INK; ctx.strokeRect(x, y, w, h); };
  // Otsikko
  if (opt.title) {
    ctx.font = `bold ${Math.round(P * 0.78)}px Georgia, 'Times New Roman', serif`;
    const t = opt.title.toUpperCase(), tw = ctx.measureText(t).width;
    box(lw, lw, tw + P * 0.9, P * 1.3);
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(t, lw + P * 0.45, lw + P * 0.67);
  }
  // Mittakaava
  const sc = { '5ft': [5, 'ft'], '10ft': [10, 'ft'], '1.5m': [1.5, 'm'], '3m': [3, 'm'] }[opt.scale];
  const fmt = n => { const v = Math.round(n * 10) / 10; return sc[1] === 'ft' ? v + '′' : v.toLocaleString(globalThis.game?.i18n?.lang ?? 'fi') + ' m'; };
  const segs = 4, bx = P * 1.2, by = H - P * 1.25, bw = P * 4, bh = P * 0.22;
  box(bx - P * 0.5, by - P * 0.85, bw + P * 1.4, P * 1.5);
  ctx.lineWidth = Math.max(1, P * 0.04); ctx.strokeStyle = INK;
  for (let s = 0; s < segs * 2; s++) {
    const x = bx + s * bw / (segs * 2);
    ctx.fillStyle = s % 2 ? '#fff' : INK; ctx.fillRect(x, by, bw / (segs * 2), bh);
  }
  ctx.strokeRect(bx, by, bw, bh);
  ctx.font = `${Math.round(P * 0.38)}px Georgia, serif`; ctx.fillStyle = INK; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  for (let s = 0; s <= 2; s++) ctx.fillText(fmt(s * 2 * sc[0]), bx + s * bw / 2, by - P * 0.08);
  // Kompassi
  const cx = W - P * 1.4, cy = P * 1.7;
  box(cx - P * 0.7, cy - P * 1.05, P * 1.4, P * 1.9);
  ctx.fillStyle = INK; ctx.beginPath();
  ctx.moveTo(cx, cy - P * 0.35); ctx.lineTo(cx + P * 0.28, cy + P * 0.65); ctx.lineTo(cx, cy + P * 0.45); ctx.lineTo(cx - P * 0.28, cy + P * 0.65); ctx.closePath(); ctx.fill();
  ctx.font = `bold ${Math.round(P * 0.5)}px Georgia, serif`; ctx.textBaseline = 'middle'; ctx.fillText('N', cx, cy - P * 0.68);
}

// ================= Foundry VTT: seinät ja ovet =================
// Seinät jäljitetään lattiamaskin reunasta, joten ne toimivat kaikille karttatyypeille
// (suorat salit, pyöreät tornihuoneet, luolan kaarevat reunat) ilman tyyppikohtaista koodia.
const WALL_PX = 20;                       // jäljitystarkkuus (px per ruutu)
const SENSE = { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30 };
const DOOR = { NONE: 0, DOOR: 1, SECRET: 2 };
const WALL_TYPES = {
  wall:   { move: 20, sight: SENSE.NORMAL, light: SENSE.NORMAL, sound: SENSE.NORMAL, door: DOOR.NONE },
  door:   { move: 20, sight: SENSE.NORMAL, light: SENSE.NORMAL, sound: SENSE.NORMAL, door: DOOR.DOOR },
  secret: { move: 20, sight: SENSE.NORMAL, light: SENSE.NORMAL, sound: SENSE.NORMAL, door: DOOR.SECRET },
  // Rautaristikko: ovi, jonka läpi näkee
  grate:  { move: 20, sight: SENSE.NONE, light: SENSE.NONE, sound: SENSE.NONE, door: DOOR.DOOR },
  // Sama kuin Foundryn oma ikkunatyökalu: näkyy läpi lähietäisyydeltä, kynnys 2 ruutua
  window: { move: 20, sight: SENSE.PROXIMITY, light: SENSE.PROXIMITY, sound: SENSE.NORMAL, door: DOOR.NONE },
  // Laivan kaide: estää liikkumisen, ei näkyvyyttä, valoa eikä ääntä
  rail:   { move: 20, sight: SENSE.NONE, light: SENSE.NONE, sound: SENSE.NONE, door: DOOR.NONE },
  // Pensas: läpi voi kulkea ja sisältä näkee ulos, mutta sen toiselle puolelle ei näe
  bush:   { move: 0, sight: SENSE.LIMITED, light: SENSE.NONE, sound: SENSE.NONE, door: DOOR.NONE },
};

function dpSimplify(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(), [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    let md = -1, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Palauttaa suljetut murtoviivat (pikselikoordinaatit tarkkuudella WALL_PX).
function traceContours(m, opt) {
  const P = WALL_PX, W = m.cols * P, H = m.rows * P, mask = buildMask(m, opt, P), VW = W + 1;
  const fl = (x, y) => x >= 0 && y >= 0 && x < W && y < H && maskWalkable(mask[y * W + x]);
  const out = new Map(), key = (x, y) => y * VW + x;
  const add = (x0, y0, x1, y1) => { const k = key(x0, y0); let a = out.get(k); if (!a) out.set(k, a = []); a.push(key(x1, y1)); };
  // Suunnatut reunat niin, että lattia on aina samalla puolella → reunat ketjuuntuvat silmukoiksi.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!fl(x, y)) continue;
    if (!fl(x, y - 1)) add(x + 1, y, x, y);
    if (!fl(x, y + 1)) add(x, y + 1, x + 1, y + 1);
    if (!fl(x - 1, y)) add(x, y, x, y + 1);
    if (!fl(x + 1, y)) add(x + 1, y + 1, x + 1, y);
  }
  const loops = [];
  for (const [start, arr] of out) while (arr.length) {
    const pts = [start]; let cur = arr.pop();
    while (cur !== start) { pts.push(cur); const nx = out.get(cur); if (!nx || !nx.length) break; cur = nx.pop(); }
    const p = pts.map(k => [k % VW, (k / VW) | 0]);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (Math.max(x1 - x0, y1 - y0) < P * 0.35) continue;      // pienet roskapisteet pois
    // Sulje silmukka: jaa kahtia kaukaisimmasta pisteestä ja yksinkertaista puolikkaat
    let fi = 0, fd = -1;
    for (let i = 0; i < p.length; i++) { const d = (p[i][0] - p[0][0]) ** 2 + (p[i][1] - p[0][1]) ** 2; if (d > fd) { fd = d; fi = i; } }
    const A = dpSimplify(p.slice(0, fi + 1), 1.5), B = dpSimplify(p.slice(fi).concat([p[0]]), 1.5);
    loops.push(A.concat(B.slice(1)));
  }
  return loops;
}

// Kaikki seinät ja ovet Foundryn koordinaatteina (px), kun kuva viedään P px/ruutu.
function foundryGeometry(m, opt, P) {
  if (m.area) return [];
  if (m.orientOf) { const { m: L, X } = m.orientOf, xf = (x, y) => X.p(x / P, y / P).map(v => v * P);
    return foundryGeometry(L, opt, P).map(w => ({ ...w, c: [...xf(w.c[0], w.c[1]), ...xf(w.c[2], w.c[3])] })); }
  return foundryGeometryLocal(m, opt, P);
}
const trunkR = t => t.big ? clamp(t.r * 0.24, 0.45, 0.75) : clamp(t.r * 0.2, 0.16, 0.28);
function foundryGeometryLocal(m, opt, P) {
  const s = P / WALL_PX, walls = [];
  const push = (type, x0, y0, x1, y1, solid = false, locked = false) => walls.push({ type, c: [x0, y0, x1, y1].map(v => Math.round(v)), solid, ...(locked ? { locked } : {}) });
  for (const loop of traceContours(m, opt)) {
    for (let i = 0; i + 1 < loop.length; i++) {
      const type = m.wallTypeAt ? m.wallTypeAt((loop[i][0] + loop[i + 1][0]) / 2 / WALL_PX, (loop[i][1] + loop[i + 1][1]) / 2 / WALL_PX) : 'wall';
      push(type, loop[i][0] * s, loop[i][1] * s, loop[i + 1][0] * s, loop[i + 1][1] * s, !!m.solidAt?.((loop[i][0] + loop[i + 1][0]) / 2 / WALL_PX, (loop[i][1] + loop[i + 1][1]) / 2 / WALL_PX));
    }
  }
  for (const d of m.doors) {
    if (d.type === 'open') continue;
    const ex = d.rx + 0.5 + d.dx * 0.5, ey = d.ry + 0.5 + d.dy * 0.5;
    const dt = d.grate && d.type === 'door' ? 'grate' : d.type;
    if (d.dx !== 0) push(dt, ex * P, d.ry * P, ex * P, (d.ry + 1) * P, false, d.locked);
    else push(dt, d.rx * P, ey * P, (d.rx + 1) * P, ey * P, false, d.locked);
  }
  for (const d of m.plugs ?? []) { const ex = d.rx + 0.5 + d.dx * 0.5, ey = d.ry + 0.5 + d.dy * 0.5; push('wall', ...(d.dx ? [ex, d.ry, ex, d.ry + 1] : [d.rx, ey, d.rx + 1, ey]).map(v => v * P)); }
  for (const w of m.windows || []) push('window', w.x0 * P, w.y0 * P, w.x1 * P, w.y1 * P);
  // Tornin väliseinät ja muurin aukot (ovi tai ikkuna aukon keskellä, hieman aukkoa leveämpänä)
  for (const [x0, y0, x1, y1] of m.edges) push('wall', x0 * P, y0 * P, x1 * P, y1 * P);
  for (const [x0, y0, x1, y1] of m.fences || []) push('rail', x0 * P, y0 * P, x1 * P, y1 * P);
  for (const [x0, y0, x1, y1] of m.parapets || []) push('rail', x0 * P, y0 * P, x1 * P, y1 * P);
  // Puunrungot: pieni kuusikulmio puun keskellä (lehvistö ei estä); estää liikkeen, näkyvyyden ja valon
  if (opt.treeWalls !== false) for (const t of m.trees || []) {
    if (t.x < 0 || t.y < 0 || t.x > m.cols || t.y > m.rows) continue;
    const r = trunkR(t);
    for (let k = 0; k < 6; k++) { const a0 = (k + 0.5) / 6 * TAU, a1 = (k + 1.5) / 6 * TAU; push('wall', (t.x + Math.cos(a0) * r) * P, (t.y + Math.sin(a0) * r) * P, (t.x + Math.cos(a1) * r) * P, (t.y + Math.sin(a1) * r) * P, true); }
  }
  // Kivet: pystykivi peittää myös näkyvyyden, lohkareen ja alttarikiven yli näkee
  const ringOf = (type, p) => p.forEach(([x, y], k) => { const [a, b] = p[(k + 1) % p.length]; push(type, x * P, y * P, a * P, b * P, true); });
  for (const f of m.features) if (STONES.includes(f.kind)) ringOf(f.kind === 'menhir' ? 'wall' : 'rail', stoneShape(f));
  (m.cover ?? []).forEach((f, k) => { const n = walls.length; ringOf('rail', coverShape(f)); for (const w of walls.slice(n)) w.cover = k; });
  // Teltan suu on auki; vaunut peittävät näkyvyyden, laatikoiden yli näkee; kummun yli voi kulkea, mutta sen taakse ei näe
  for (const f of m.features) if (f.prop && f.kind !== 'signpost') {
    const p = propShape(f), n = p.length;
    if (['tent', 'pavilion', 'bow', 'stern', 'hut'].includes(f.kind)) p.forEach(([x, y], k) => { if (k === n - 1) return; const [a, b] = p[k + 1]; push('wall', x * P, y * P, a * P, b * P, true); });
    else ringOf(f.kind === 'mound' ? 'bush' : ['crate', 'barricade', 'catapult', 'gallows', 'gibbet', 'cocoon'].includes(f.kind) ? 'rail' : 'wall', p);
  }
  if (m.fall) push('bush', ...m.fall.veil.map(v => v * P), true);   // vesiverho: läpi pääsee, taakse ei näe
  if (opt.treeWalls !== false) for (const { a, b } of m.webs || []) { const L = Math.hypot(b.x - a.x, b.y - a.y), q = trunkR(a) / L, e = 1 - trunkR(b) / L, at = t => [(a.x + (b.x - a.x) * t) * P, (a.y + (b.y - a.y) * t) * P]; push('bush', ...at(q), ...at(e), true); }   // verkon läpi voi kulkea, mutta sen taakse ei näe
  if (opt.treeWalls !== false) for (const b of m.bushes || []) ringOf('bush', Array.from({ length: 6 }, (_, k) => [b.x + Math.cos(k / 6 * TAU) * b.r * 0.85, b.y + Math.sin(k / 6 * TAU) * b.r * 0.85]));
  for (const o of m.openings) {
    if ((o.kind === 'door' && o.broken) || o.gone) continue;
    const tx = -o.ny, ty = o.nx, hw = o.hw + 0.06;
    push(o.secret ? 'secret' : o.grate ? 'grate' : o.kind === 'door' || o.kind === 'gate' ? 'door' : o.kind === 'window' && m.wallTypeAt && m.wallTypeAt(o.x, o.y) === 'rail' ? 'rail' : 'window', (o.x - tx * hw) * P, (o.y - ty * hw) * P, (o.x + tx * hw) * P, (o.y + ty * hw) * P, !!m.solidAt?.(o.x, o.y), o.locked);
  }
  return walls;
}

// Kerroksen lattia tapahtumia varten (events.mjs), aina kartan lopullisessa asennossa: avoimet ruudut, vesi, portaat, numerot,
// lattiamaski (Q px ruutua kohden) ja kulku ruudusta toiseen Foundryn seinillä (ovet auki, salaovet kiinni).
function eventGround(m, opt, Q = 20) {
  const L = m.orientOf?.m ?? m, X = m.orientOf?.X, C = m.cols, R = m.rows, p = (u, v) => X ? X.p(u, v) : [u, v], posts = new Set((L.pillars ?? []).map(([i, j]) => j * L.cols + i));
  const open = new Uint8Array(C * R), wet = new Uint8Array(C * R), stairs = new Uint8Array(C * R), mask = new Uint8Array(C * Q * R * Q), solid = v => v === 0 || v === M_MASONRY || v === M_AIR;
  for (let j = 0; j < L.rows; j++) for (let i = 0; i < L.cols; i++) {
    const k = j * L.cols + i, [x, y] = p(i + 0.5, j + 0.5), w = Math.floor(y) * C + Math.floor(x);
    if (L.wet?.[k] || L.isWater?.(i + 0.5, j + 0.5) || (L.streamDist && L.streamDist(i + 0.5, j + 0.5) < 0)) wet[w] = 1;
    if (walkable(L.grid[k]) && !posts.has(k) && !(L.classify && solid(L.classify(i + 0.5, j + 0.5)))) open[w] = 1;
  }
  for (const s of m.stairs ?? []) for (let j = Math.floor(s.y) - 1; j <= s.y + s.h; j++) for (let i = Math.floor(s.x) - 1; i <= s.x + s.w; i++) if (i >= 0 && j >= 0 && i < C && j < R) stairs[j * C + i] = 1;
  const afloat = new Uint8Array(C * R); if (opt.type === 'harbor') for (const it of L.roomKinds ?? []) if (it.r?.shape === 'deck') for (const [i, j] of it.cells) { const [x, y] = p(i + 0.5, j + 0.5); afloat[Math.floor(y) * C + Math.floor(x)] = 1; }
  const raw = buildMask(L, opt, Q), LW = L.cols * Q;
  for (let k = 0; k < raw.length; k++) { if (solid(raw[k])) continue; const [x, y] = p((k % LW + 0.5) / Q, (Math.floor(k / LW) + 0.5) / Q); mask[Math.floor(y * Q) * C * Q + Math.floor(x * Q)] = 1; }
  const near = new Map(), side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (const w of foundryGeometry(m, opt, 100)) { if (['door', 'grate', 'bush'].includes(w.type)) continue; const c = w.c;
    for (let j = Math.floor(Math.min(c[1], c[3]) / 100) - 1; j <= Math.max(c[1], c[3]) / 100; j++) for (let i = Math.floor(Math.min(c[0], c[2]) / 100) - 1; i <= Math.max(c[0], c[2]) / 100; i++) { if (i < 0 || j < 0 || i >= C || j >= R) continue; const k = j * C + i; if (!near.has(k)) near.set(k, []); near.get(k).push(w); } }
  const memo = new Map();
  const cross = (k, dx, dy, walk) => { const a = [k % C * 100 + 50, Math.floor(k / C) * 100 + 50], b = [a[0] + dx * 100, a[1] + dy * 100];
    return [...(near.get(k) ?? []), ...(near.get(k + dx + dy * C) ?? [])].some(({ c, type }) => { if (type === 'rail' && !walk) return false; const s = [c[0], c[1]], e = [c[2], c[3]], u = side(a, b, s), v = side(a, b, e); return (u || v) && u * v <= 0 && side(s, e, a) * side(s, e, b) <= 0; }); };
  // walk: myös kaiteet ja kivet estävät (tuli ja vesi pääsevät niiden ohi)
  const step = (k, dx, dy, walk = false) => { const x = k % C + dx, y = Math.floor(k / C) + dy; if (x < 0 || y < 0 || x >= C || y >= R || !open[y * C + x]) return false;
    const id = k * 8 + (dx > 0 ? 0 : dx < 0 ? 1 : dy > 0 ? 2 : 3) * 2 + (walk ? 1 : 0); let v = memo.get(id); if (v === undefined) memo.set(id, v = !cross(k, dx, dy, walk)); return v; };
  return { C, R, Q, open, wet, stairs, afloat, mask, step, walls: foundryGeometry(m, opt, 100).map(w => ({ type: w.type, c: w.c.map(v => v / 100) })), labels: (m.labels ?? []).map(l => ({ text: l.text, k: Math.floor(l.y) * C + Math.floor(l.x) })) };
}

const SCALES = { '5ft': [5, 'ft'], '10ft': [10, 'ft'], '1.5m': [1.5, 'm'], '3m': [3, 'm'] };
function exportFileName(opt, P) { return `kartta-${opt.type}-${opt.seed}-${P}px`; }

function randomId() {
  const c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = ''; for (let i = 0; i < 16; i++) s += c[Math.floor(Math.random() * c.length)]; return s;
}

// Scenen data Foundry v14:n muodossa. Jokainen kerros on oma taso (level), jolla on oma taustakuva
// ja korkeus. Seinät ja ovet sidotaan oman kerroksensa tasoon. Portaista tehdään alue (region),
// joka kattaa molemmat kerrokset ja jolla on Foundryn "Change Level" -toiminto.
// floors = [{ m, opt, src }] kerrosjärjestyksessä; design = koko kartan asetukset.
const SCENE_NAMES_FI = { sceneDefault: seed => `Kartta ${seed}`, stairs: 'Portaat', changeLevel: 'Kerroksen vaihto', water: 'Vesi', waterBehavior: 'Vesi (hidas liike)' };
// levelIds: olemassa olevan scenen tasojen tunnukset (päivitys), jotta tokenit pysyvät tasoillaan.
function foundryScene(floors, design, P, names = {}, levelIds = []) {
  const N = { ...SCENE_NAMES_FI, ...names };
  const area = design.floors[0].type === 'area' ? design.floors[0] : null, [dist, units] = area ? areaScaleOf(area) : SCALES[design.scale], h = design.floorHeight || 10, up = design.direction === 'up';
  const { cols, rows } = floors[0].m, ids = floors.map((_, i) => levelIds[i] || randomId());
  const GEN = { stonequill: { gen: true } };      // Stonequillin tekemät osat tunnistetaan päivityksessä
  // Laivassa pääkansi on korkeudella 0 ja aloitustaso; peräkansi sen yllä, ruumat alla.
  const base = mainIndex(design);
  const name = design.title || N.sceneDefault(design.floors[0].seed);
  const levels = floors.map((f, i) => {
    const bottom = levelOf(design, i) * h;
    return { _id: ids[i], name: (!area && f.opt.floorName) || name, sort: i, elevation: { bottom, top: bottom + h },
      background: { src: f.src, color: '#ffffff' } };
  });
  // Katot (kylä): seinät estävät liikkumisen ja valon mutta eivät näkyvyyttä; katto peittää sisätilat.
  const roofed = f => f.m.houses && design.roofs !== false;
  // Irrallisen suojan seinät tunnistetaan avaimesta: ne kulkevat tilen mukana (loose.mjs)
  const coverKey = (f, i, w) => { const q = w.cover !== undefined && (f.loose ?? []).find(q => q.cover && q.f === planOf(f.m).cover[w.cover]); return q ? { stonequill: { gen: true, cover: `${ids[i]}|${q.key}` } } : GEN; };
  const walls = floors.flatMap((f, i) => foundryGeometry(f.m, f.opt, P).map(w => ({
    c: w.c, ...WALL_TYPES[w.type], ...(roofed(f) && !w.solid ? { sight: SENSE.NONE } : {}), ds: w.locked ? 2 : 0, dir: 0, levels: [ids[i]], flags: coverKey(f, i, w),
    ...(w.type === 'window' ? { threshold: { light: 2 * dist, sight: 2 * dist, attenuation: true } } : {}),
  })));
  const sd = harborSideOf(design), LX = sd !== 'bottom' ? orientXf(sd, ...designDims(design)) : null;
  const links = finalLinks(design).map(list => list.map(s => LX ? { ...s, ...LX.rect(s) } : s));
  const regions = links.flatMap((list, l) => list.map((s, k) => ({
    name: `${N.stairs}: ${floors[l].opt.floorName} ↔ ${floors[l + 1].opt.floorName}${list.length > 1 ? ` (${k + 1})` : ''}`,
    color: '#c8902e',
    shapes: [{ type: 'rectangle', x: s.x * P, y: s.y * P, width: s.w * P, height: s.h * P, rotation: 0, hole: false }],
    levels: [ids[l], ids[l + 1]],
    behaviors: [{ name: N.changeLevel, type: 'changeLevel', system: {} }], flags: GEN,
  })));
  // Vesi: alue, jossa liikkuminen on hitaampaa
  floors.forEach((f, i) => {
    const runs = waterRects(f.m); if (!runs.length) return;
    if (f.m.ice) {
      const { cols, rows, wet, ice } = f.m, open = wet.map((w, k) => w && ice.lead.length && inLead(f.m, k % cols + 0.5, Math.floor(k / cols) + 0.5) ? 1 : 0);
      for (const [cells, title, label, color, walk] of [[wet.map((w, k) => w && !open[k] ? 1 : 0), N.ice ?? 'Ice', N.iceBehavior ?? 'Ice', '#bcd9ea', 2], [open, N.lead ?? 'Open water', N.leadBehavior ?? 'Open water', '#3a7bd5', 4]]) {
        const list = waterRuns({ cols, rows, wet: cells }); if (!list.length) continue;
        regions.push({ name: `${title}: ${f.opt.floorName || name}`, color, levels: [ids[i]], shapes: list.map(([x, y, w]) => ({ type: 'rectangle', x: x * P, y: y * P, width: w * P, height: P, rotation: 0, hole: false })),
          behaviors: [{ name: label, type: 'modifyMovementCost', system: { difficulties: { walk } } }], flags: GEN });
      }
      return;
    }
    regions.push({ name: `${N.water}: ${f.opt.floorName || name}`, color: '#3a7bd5', levels: [ids[i]],
      shapes: runs.map(([x, y, w, h]) => ({ type: 'rectangle', x: x * P, y: y * P, width: w * P, height: h * P, rotation: 0, hole: false })),
      behaviors: [{ name: N.waterBehavior, type: 'modifyMovementCost', system: { difficulties: { walk: 2 } } }], flags: GEN });
  });
  // Irrallinen lautta: sen lähtöpaikka on vettä, ja lautan kohdalla on aukko, joka kulkee lautan mukana (raft.mjs)
  floors.forEach((f, i) => { const q = (f.loose ?? []).find(q => q.raft); if (!q) return; const r = { w: Math.round(q.w * P), h: Math.round(q.h * P) }, hole = raftHole(r, { x: Math.round(q.x * P), y: Math.round(q.y * P), rotation: q.rot });
    for (const w of regions) if (w.levels.length === 1 && w.levels[0] === ids[i] && ['#3a7bd5', '#bcd9ea'].includes(w.color)) { w.shapes.push({ ...hole, hole: false }, hole); w.flags = { stonequill: { gen: true, raft: true } }; } });
  // Vaikeakulkuinen maasto kohtaamisessa
  floors.forEach((f, i) => { if (!f.m.rough) return; for (let v = 1; v <= ROUGH.length; v++) {
    const list = waterRuns({ cols: f.m.cols, rows: f.m.rows, wet: f.m.rough.map(w => w === v ? 1 : 0) }); if (!list.length) continue; const label = N.rough?.(roughKind(f.m, v)) ?? roughKind(f.m, v);
    regions.push({ name: `${label}: ${f.opt.floorName || name}`, color: '#8a6a3a', levels: [ids[i]], shapes: list.map(([x, y, w]) => ({ type: 'rectangle', x: x * P, y: y * P, width: w * P, height: P, rotation: 0, hole: false })),
      behaviors: [{ name: label, type: 'modifyMovementCost', system: { difficulties: { walk: 2 } } }], flags: GEN });
  } });
  // Sisätilojen vaikea maasto: yksi alue lajia kohden, laji myös flagissa muita moduuleja varten
  floors.forEach((f, i) => { const kinds = [...new Set((f.m.difficult ?? []).map(q => q.kind))]; for (const kind of kinds) {
    const wet = new Uint8Array(cols * rows); for (const q of f.m.difficult) if (q.kind === kind) for (const [x, y] of q.cells) wet[y * cols + x] = 1; const label = N.rough?.(kind) ?? kind;
    regions.push({ name: `${label}: ${f.opt.floorName || name}`, color: '#8a6a3a', levels: [ids[i]], shapes: waterRuns({ cols, rows, wet }).map(([x, y, w]) => ({ type: 'rectangle', x: x * P, y: y * P, width: w * P, height: P, rotation: 0, hole: false })),
      behaviors: [{ name: label, type: 'modifyMovementCost', system: { difficulties: { walk: 2 } } }], flags: { stonequill: { gen: true, difficult: kind } } });
  } });
  // Sää ei ulotu sisätiloihin
  const weather = area || underground(design) ? '' : WEATHERS[weatherOf(floors[base].opt)];
  if (weather) floors.forEach((f, i) => { const list = dryRects(f.m, f.opt); if (list.length) regions.push({ name: `${N.dry ?? 'Shelter'}: ${f.opt.floorName || name}`, color: '#9aa4ae', levels: [ids[i]],
    shapes: list.map(([x, y, w, h]) => ({ type: 'rectangle', x: x * P, y: y * P, width: w * P, height: h * P, rotation: 0, hole: false })), behaviors: [{ name: N.dry ?? 'Shelter', type: 'suppressWeather', system: {} }], flags: GEN }); });
  // Hautakummun sisällä on pimeää myös päivällä
  const tombs = darknessOf(design) < 1 ? floors.map((f, i) => [f.m, i, f.opt]).filter(([m]) => m.barrow || m.encCave) : [];
  for (const [m, i, o] of tombs) regions.push({ name: `${N.dark ?? 'Darkness'}: ${o.floorName || name}`, color: '#222233', levels: [ids[i]],
    shapes: darkRects(m).map(([x, y, w, h]) => ({ type: 'rectangle', x: x * P, y: y * P, width: w * P, height: h * P, rotation: 0, hole: false })),
    behaviors: [{ name: N.dark ?? 'Darkness', type: 'adjustDarknessLevel', system: { mode: 0, modifier: 1 } }], flags: GEN });
  // Valot (linnoitus jne.): luodaan vain, jos asetus on päällä; "päällä oletuksena" = ei sammutettu (hidden).
  const lights = design.lights === false ? [] : floors.flatMap((f, i) => allLights(f.m, f.opt).map(l => ({
    x: Math.round(l.x * P), y: Math.round(l.y * P), elevation: levels[i].elevation.bottom, levels: [ids[i]],
    walls: true, hidden: lightMode(design) === 'none' || !!l.off, config: lightConfig(l.kind, units), flags: GEN,
    ...(l.kind === 'window' ? { rotation: (Math.round(Math.atan2(l.ny, l.nx) * 180 / Math.PI) + 270) % 360 } : {}),   // 0 = etelään
  })));
  const tiles = floors.flatMap((f, i) => roofed(f) ? (f.roofs || []).filter(r => !r.none).map(r => ({
    texture: { src: r.src, anchorX: 0.5, anchorY: 0.5, fit: 'fill', alphaThreshold: 0.75 },
    // v14: x/y on ankkuripiste (tässä keskipiste), ei vasen yläkulma
    x: Math.round((r.x + r.w / 2) * P), y: Math.round((r.y + r.h / 2) * P), width: Math.round(r.w * P), height: Math.round(r.h * P),
    elevation: levels[i].elevation.top, levels: [ids[i]], sort: 0,
    restrictions: { light: true, weather: true }, occlusion: { modes: [1], alpha: 0 },
    flags: { stonequill: { roof: true, gen: true } },
  })) : []);
  const looseKeys = [];
  floors.forEach((f, i) => { for (const q of f.loose ?? []) { const key = `${ids[i]}|${q.key}`; looseKeys.push(key);
    const lamp = q.lamp && design.lights !== false ? { dx: q.lamp.dx, dy: q.lamp.dy, light: { walls: true, hidden: lightMode(design) === 'none' || !!q.lamp.src.off, config: lightConfig(q.lamp.kind, units), flags: GEN } } : null;
    const size = [q.w + LOOSE_PAD * 2, q.h + LOOSE_PAD * 2], block = q.cover ? coverShape({ ...q.f, x: 0, y: 0, a: 0 }).map((c, d) => c.map((v, e) => Math.round(v / size[e] * 1e4) / 1e4)) : null;   // suojan ääriviiva tilen koon osina
    tiles.push({ name: q.cover ? N.cover?.(q.f.kind) ?? q.f.kind : N.item?.(q.f.t) ?? q.f.t, texture: { src: q.src, anchorX: 0.5, anchorY: 0.5, fit: 'fill' }, x: Math.round(q.x * P), y: Math.round(q.y * P), width: Math.round((q.w + LOOSE_PAD * 2) * P), height: Math.round((q.h + LOOSE_PAD * 2) * P), rotation: q.rot,
      elevation: levels[i].elevation.bottom, levels: [ids[i]], sort: 0, flags: { stonequill: { gen: true, loose: { key, ...(lamp ? { lamp } : {}), ...(block ? { block } : {}), ...(q.raft ? { raft: { w: Math.round(q.w * P), h: Math.round(q.h * P), ends: q.f.ends.map(e => e.map(v => Math.round(v * P))) } } : {}) } } } }); } });
  return {
    name, width: cols * P, height: rows * P, padding: 0, tiles,
    levels, initialLevel: ids[base],
    grid: { type: area ? { hex: 2, square: 1 }[area.areaGrid] ?? 0 : 1, size: P, distance: dist, units },   // 0 = ei ruudukkoa, 2 = kuusikulmiot riveittäin
    tokenVision: !area, weather,
    environment: area ? { darknessLevel: 0, globalLight: { enabled: true } } : { darknessLevel: darknessOf(design), globalLight: { enabled: darknessOf(design) < 1, ...(tombs.length ? { darkness: { min: 0, max: 0.75 } } : {}) } },
    walls, regions, lights,
    flags: { stonequill: { version: 3, design: structuredClone(design), gridPx: P, ...(looseKeys.length ? { loose: looseKeys } : {}),
      // Vaikea maasto ja suojat muille moduuleille: laji ja ruudut [x, y]
      ...(floors.some(f => f.m.difficult || f.m.cover) ? { clutter: floors.map((f, i) => ({ level: ids[i], difficult: (f.m.difficult ?? []).map(q => ({ kind: q.kind, cells: q.cells })), cover: (f.m.cover ?? []).map(q => ({ kind: q.kind, cells: q.cells })) })) } : {}) } },
  };
}

// Valojen asetukset; säteet jalkoina (kirkas / himmeä), metreissä 5 jalkaa = 1,5 m.
function lightConfig(kind, units) {
  const L = {
    candle: { bright: 5, dim: 10, color: '#ffb45e', alpha: 0.3, animation: { type: null } },
    window: { bright: 5, dim: 10, angle: 110, color: '#ffbe6a', alpha: 0.35, animation: { type: null } },
    torch:  { bright: 20, dim: 40, color: '#ffa04a', alpha: 0.35, animation: { type: 'torch', speed: 3, intensity: 3 } },
    lantern: { bright: 25, dim: 50, color: '#ffc46a', alpha: 0.3, animation: { type: 'torch', speed: 2, intensity: 1 } },
    hearth: { bright: 20, dim: 45, color: '#ff8a30', alpha: 0.4, animation: { type: 'flame', speed: 2, intensity: 3 } },
    brazier: { bright: 20, dim: 40, color: '#ff8a30', alpha: 0.4, animation: { type: 'flame', speed: 2, intensity: 3 } },
    bonfire: { bright: 30, dim: 65, color: '#ff8a30', alpha: 0.45, animation: { type: 'flame', speed: 3, intensity: 4 } },
  }[kind] ?? { bright: 20, dim: 40, color: '#ffb060', alpha: 0.35, animation: { type: null } };
  const u = units === 'm' ? 0.3 : 1, r = v => Math.round(v * u * 10) / 10;
  return { ...L, attenuation: 1, bright: r(L.bright), dim: r(L.dim) };
}

// Esikatselun päälle: punainen = seinä, sininen = ovi, violetti = salaovi, turkoosi = ikkuna, keltainen = valo.
function drawFoundryOverlay(ctx, m, opt, P) {
  const walls = foundryGeometry(m, opt, P);
  const col = { wall: '#e0262b', door: '#1f6fe0', grate: '#1f6fe0', secret: '#9b30d9', window: '#13a89e', rail: '#e08a26', bush: '#5a9e2f' };
  ctx.save(); ctx.lineCap = 'round';
  for (const w of walls) {
    ctx.strokeStyle = col[w.type]; ctx.lineWidth = w.type === 'wall' || w.type === 'rail' ? Math.max(1.5, P * 0.07) : Math.max(3, P * 0.16);
    ctx.beginPath(); ctx.moveTo(w.c[0], w.c[1]); ctx.lineTo(w.c[2], w.c[3]); ctx.stroke();
  }
  ctx.fillStyle = '#e0262b';
  for (const w of walls) if (w.type === 'wall' || w.type === 'rail') { ctx.fillRect(w.c[0] - 1.5, w.c[1] - 1.5, 3, 3); }
  const [sq, un] = SCALES[opt.scale] ?? SCALES['5ft'];
  if (opt.lights !== false) for (const l of allLights(m, opt)) {
    if (l.off) continue;
    const r = lightConfig(l.kind, un).bright / sq * P, a = l.kind === 'window' ? Math.atan2(l.ny, l.nx) : 0, w = l.kind === 'window' ? 55 * Math.PI / 180 : Math.PI;
    ctx.fillStyle = 'rgba(255,190,40,0.18)'; ctx.beginPath(); if (l.kind === 'window') ctx.moveTo(l.x * P, l.y * P); ctx.arc(l.x * P, l.y * P, r, a - w, a + w); ctx.fill();
    ctx.fillStyle = '#f0a000'; ctx.beginPath(); ctx.arc(l.x * P, l.y * P, Math.max(3, P * 0.18), 0, TAU); ctx.fill();
  }
  ctx.restore();
  return walls;
}

export { finalLinks, stairFits, furnSpot, colorOrder, looseTint, renderLoose, buildMask, doorList, doorAt, doorByKey, doorSpot, doorWalk, doorPair, drawDoorMark, planOf, planPoint, itemAt, itemFits, drawItemMark, eventGround, makeRng, makeNoise, lightConfig, ROUGH, roughKind, WEATHERS, weatherOf, dryRects, underground, HOUSE_PLANS, messyOf, SMUGGLERS, tiltSd, CITY_STREETS, CITY_MARKS, RIVER_LIFE, boatHull, ENC_SETUPS, encSetupOf, roomChoices, roomAtPoint, roomByKey, drawRoomMark, roomPool, drawAreaGrid, AREA_AMOUNTS, AREA_COASTS, AREA_RIVERS, AREA_DELTAS, AREA_SCALES, AREA_GRIDS, AREA_NAMES, areaScaleOf, INN_SHAPES, ACCESS_OK, MINE_SHAPES, MINE_ORES, SEWER_SHAPES, BARROW_SHAPES, barrowPlan, CONDITION_LIST, CONDITION_TYPES, conditionOf, ENC_SITES, encSiteOf, encSiteChoice, allLights, SEASONS, TERRAINS, terrainChoice, seasonChoice, landOf, snowy, TIMES, timeOf, darknessOf, mainIndex, levelOf, topLevel, floorAccess, setStairWords, renderRoof, roofRect, fortressPlan, shipPlan, SIZES, SCALES, MAX_FLOORS, MAP_GENERATION, INHABITANTS, FOLK_TYPES, drawHidden, buildMap, render, foundryGeometry, foundryScene, drawFoundryOverlay, exportFileName,
  floorOptions, planStairs, designLinks };