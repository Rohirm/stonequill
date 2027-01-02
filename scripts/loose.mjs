// Irralliset kalusteet: siirrettävät esineet (pöydät, tynnyrit, arkut, sängyt, hyllyt…) omina tileinään, joita pelinjohtaja siirtää kesken pelin.
// Suojat (clutter.mjs) ovat mukana: niiden seinät kulkevat tilen mukana.
// Kartan kuvaan ne jäävät piirtämättä. Samanlaiset esineet käyttävät samaa kuvaa. Pöydän kynttilän valo kulkee pöydän mukana.
import { floatShapes } from './raft.mjs';
import { planOf, furnSpot, colorOrder, looseTint } from './generator.mjs';

const ID = 'stonequill';
export const LOOSE_MAX = 150;   // enintään koko scenessä; loput jäävät kartan kuvaan
export const LOOSE_TYPES = new Set(['table', 'tableb', 'smalltable', 'roundtable', 'worktable', 'desk', 'chest', 'barrel', 'barrels', 'crate', 'crates', 'sacks', 'sackpile', 'cask', 'bucket', 'bed', 'bunk', 'pallet', 'shelf']);
const LAST = new Set(['bed', 'bunk', 'pallet', 'shelf']), BEDS = new Set(['bed', 'bunk', 'pallet']);   // LAST jää ensimmäisenä kartan kuvaan, kun raja tulee vastaan
const PUBLIC = /tap|hall|common|kitchen|barrack|guard|mess|cellar/i;
const DEG = 180 / Math.PI, turn = (x, y, deg) => { const a = deg / DEG, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };

/** Kerroksen irralliset esineet kartan ruutuina: { f, x, y, w, h, rot, lamp, tint, key, img }. */
export function looseOf(map, opt) {
  if (map.area) return [];
  const m = planOf(map), X = map.orientOf?.X, C = m.cols, spun = X ? Math.round(Math.atan2(X.n(1, 0)[1], X.n(1, 0)[0]) * DEG) : 0;
  // Suojat ensin: niiden seinät kulkevat tilen mukana
  const covers = (m.cover ?? []).map(f => { const [x, y] = X ? X.p(f.x, f.y) : [f.x, f.y], [w, h] = f.kind === 'boulder' ? [f.r * 2, f.r * 2] : [f.w, f.h]; return { f, cover: true, x, y, w, h, rot: Math.round(((f.a * DEG + spun) % 360 + 360) % 360 * 100) / 100, facing: false, lamp: null, tint: null, key: `${m.planSign}:${opt.seed}|cover,${f.kind},${f.x},${f.y}`, img: `cover-${f.kind}-${f.s}-${opt.colors && opt.colors !== 'off' ? 'colour' : 'ink'}`, room: -1 }; });
  if (m.raft) { const f = m.raft; covers.push({ f, raft: true, x: f.x, y: f.y, w: f.w, h: f.h, rot: Math.round(((f.a * DEG) % 360 + 360) % 360 * 100) / 100, facing: false, lamp: null, tint: null, key: `${m.planSign}:${opt.seed}|raft`, img: `raft-${f.s}-${Math.round(f.w * 100)}-${opt.colors && opt.colors !== 'off' ? 'colour' : 'ink'}`, room: -1 }); }
  if (opt.furniture === false) return covers;
  const lamps = [...(m.fires ?? []).filter(l => l.table), ...(m.glow ?? []).filter(l => l.kind === 'candle')], fixed = [...(m.lights ?? []), ...(m.glow ?? []).filter(l => l.kind !== 'candle')];
  const room = new Map(); (m.roomKinds ?? []).forEach((r, k) => { for (const [i, j] of r.cells) room.set(j * C + i, k); });
  const out = [];
  for (const f of colorOrder(m)) {
    if (!LOOSE_TYPES.has(f.t)) continue;
    const inside = l => l.x > f.x && l.x < f.x + f.w && l.y > f.y && l.y < f.y + f.h; if (fixed.some(inside)) continue;   // kiinteä lyhty pöydällä: pöytä jää kuvaan
    const along = f.d !== undefined ? f.d % 2 === 1 : f.w >= f.h, w = along ? f.w : f.h, h = along ? f.h : f.w;
    const own = f.d !== undefined ? [90, 180, 270, 0][f.d] : along ? 0 : 90, cx = f.x + f.w / 2, cy = f.y + f.h / 2;
    const [sx, sy] = furnSpot(f), l = lamps.find(q => Math.hypot(q.x - sx, q.y - sy) < 0.3), [dx, dy] = l ? turn(l.x - cx, l.y - cy, -own) : [0, 0];
    const lamp = l ? { src: l, kind: l.kind, dx: Math.round(dx * 1000) / 1000, dy: Math.round(dy * 1000) / 1000 } : null, tint = looseTint(m, opt, Math.floor(cx), Math.floor(cy)), hue = BEDS.has(f.t) ? (Math.floor(f.cx ?? f.x) + Math.floor(f.cy ?? f.y) * 3) % 5 : 0, [x, y] = X ? X.p(cx, cy) : [cx, cy];
    out.push({ f, x, y, w, h, rot: ((own + spun) % 360 + 360) % 360, facing: f.d !== undefined, lamp, hue, tint: tint.col, key: `${m.planSign}:${opt.seed}|${f.t},${f.x},${f.y}`,
      img: [f.t, `${w}x${h}`, f.d !== undefined ? 'd' : 'k', tint.name, ...(BEDS.has(f.t) ? [`v${hue}`] : []), ...(lamp ? [lamp.kind] : [])].join('-'), room: room.get(Math.floor(cy) * C + Math.floor(cx)) ?? -1 });
  }
  const pub = k => k < 0 ? 2 : PUBLIC.test(m.roomKinds[k].kind) ? 0 : 1;
  return [...covers, ...out.sort((a, b) => pub(a.room) - pub(b.room) || a.room - b.room)];
}
/** Jakaa enimmäismäärän kerroksille pääkerroksesta alkaen, huone kerrallaan: osa huoneen kalusteista ei jää kiinteiksi. */
export function pickLoose(lists, main = 0, max = LOOSE_MAX) {
  let left = max; const got = lists.map(() => []);
  for (const late of [false, true]) for (const i of [main, ...lists.keys()].filter((v, k, a) => a.indexOf(v) === k)) {
    const rooms = new Map(); lists[i].filter(q => LAST.has(q.f.t) === late).forEach(q => { const k = q.room < 0 ? q.key : q.room; rooms.set(k, [...(rooms.get(k) ?? []), q]); });
    for (const r of rooms.values()) if (r.length <= left) { got[i].push(...r); left -= r.length; }
  }
  return got;
}
/** Merkitsee esineet niin, että render() jättää ne pois kartan kuvasta. */
export function liftLoose(map, list) { planOf(map).looseOut = list.length ? { items: new Set(list.map(q => q.f)), lamps: new Set(list.filter(q => q.lamp).map(q => q.lamp.src)) } : null; }

// ---------- Scenen päivitys ----------
const flag = t => t.flags?.[ID]?.loose;
const spot = (t, lamp, size) => { const [x, y] = turn(lamp.dx * size, lamp.dy * size, t.rotation ?? 0); return [t.x + x, t.y + y]; };
const lightAt = (lights, t, lamp, size) => { const [x, y] = spot(t, lamp, size), lv = [...(t.levels ?? [])]; return lights.find(l => l.flags?.[ID]?.gen && Math.hypot(l.x - x, l.y - y) < 4 && (!lv.length || [...(l.levels ?? [])].some(q => lv.includes(q)))); };
// Suojan seinät: tilen paikka, koko ja kulma kertovat, missä ne ovat. Piilotettu suoja ei estä kulkua.
const wallsOf = (t, block) => { const p = block.map(([a, b]) => { const [x, y] = turn(a * t.width, b * t.height, t.rotation ?? 0); return [Math.round(t.x + x), Math.round(t.y + y)]; }); return p.map((a, k) => [...a, ...p[(k + 1) % p.length]]); };
const coverOf = w => w.flags?.[ID]?.cover, MOVE = 20;
/** Päivitys säilyttää pelissä siirretyt ja poistetut esineet, kun kartta on sama: muuttaa uuden datan tilet ja valot. */
export function keepLoose(scene, data) {
  const was = scene.flags?.[ID] ?? {}, known = new Set(was.loose ?? []), size = data.grid?.size, k = size / (was.gridPx || size); if (!known.size) return data;
  const have = new Map(scene.tiles.filter(flag).map(t => [flag(t).key, t])), gone = new Set(), moved = new Map(), lights = [...(data.lights ?? [])], covers = new Map();
  const tiles = data.tiles.flatMap(t => {
    const q = flag(t); if (!q || !known.has(q.key)) return [t];
    const old = have.get(q.key), l = q.lamp && lightAt(lights, t, q.lamp, size); if (!old) { if (l) gone.add(l); if (q.block) covers.set(q.key, []); return []; }
    const now = { ...t, x: Math.round(old.x * k), y: Math.round(old.y * k), rotation: old.rotation, hidden: !!old.hidden, locked: !!old.locked };
    if (l) { const [x, y] = spot(now, q.lamp, size); moved.set(l, { ...l, x: Math.round(x), y: Math.round(y) }); }
    if (q.block) covers.set(q.key, wallsOf(now, q.block).map(c => ({ c, move: now.hidden ? 0 : MOVE })));
    return [now];
  });
  const nth = new Map(), walls = (data.walls ?? []).flatMap(w => { const k = coverOf(w), list = k && covers.get(k); if (!list) return [w]; const n = nth.get(k) ?? 0; nth.set(k, n + 1); return list[n] ? [{ ...w, ...list[n] }] : []; });
  const raft = tiles.find(t => flag(t)?.raft), regions = raft && data.regions?.map(r => r.flags?.[ID]?.raft ? { ...r, shapes: floatShapes(r.shapes, flag(raft).raft, raft) } : r);
  return { ...data, ...(regions ? { regions } : {}), tiles, ...(data.walls ? { walls } : {}), lights: lights.filter(l => !gone.has(l)).map(l => moved.get(l) ?? l) };
}

// ---------- Kynttilä kulkee pöydän mukana ----------
const pending = new Map();
const coverWalls = doc => [...(doc.parent?.walls ?? [])].filter(w => coverOf(w) === flag(doc).key);
async function placeCover(doc) {   // siirtää suojan seinät tilen kohdalle tai tekee puuttuvat
  const src = doc._source ?? doc, have = coverWalls(doc), levels = [...(doc.levels ?? [])], move = doc.hidden ? 0 : MOVE, want = wallsOf(src, flag(doc).block).map(c => ({ c, levels, move }));
  if (have.length) await doc.parent.updateEmbeddedDocuments('Wall', have.slice(0, want.length).map((w, k) => ({ _id: w.id, ...want[k] })));
  const extra = have.slice(want.length).map(w => w.id); if (extra.length) await doc.parent.deleteEmbeddedDocuments('Wall', extra);
  if (have.length < want.length) await doc.parent.createEmbeddedDocuments('Wall', want.slice(have.length).map(w => ({ ...w, sight: 0, light: 0, sound: 0, door: 0, ds: 0, dir: 0, flags: { [ID]: { gen: true, cover: flag(doc).key } } })));
}
export function registerLoose() {
  const mine = id => id === game.user.id, size = doc => doc.parent?.grid?.size, lights = doc => [...doc.parent.lights];
  // Kopioitu suoja saa oman avaimen ja siten omat seinät
  Hooks.on('preCreateTile', doc => { const q = flag(doc); if (q?.block && doc.parent && [...doc.parent.tiles].some(t => flag(t)?.key === q.key)) doc.updateSource({ flags: { [ID]: { loose: { key: `${q.key}#${foundry.utils.randomID(8)}` } } } }); });
  Hooks.on('preUpdateTile', (doc, change) => {
    const lamp = flag(doc)?.lamp; if (!lamp || !doc.parent || !['x', 'y', 'rotation', 'levels', 'hidden'].some(k => k in change)) return;
    const l = lightAt(lights(doc), doc, lamp, size(doc)); if (l) pending.set(doc.id, l.id); else pending.delete(doc.id);
  });
  Hooks.on('updateTile', async (doc, change, options, user) => {
    if (flag(doc)?.block) { if (mine(user) && doc.parent && ['x', 'y', 'width', 'height', 'rotation', 'levels', 'hidden'].some(k => k in change)) await placeCover(doc); return; }
    const lamp = flag(doc)?.lamp, id = pending.get(doc.id); pending.delete(doc.id); if (!lamp || !id || !mine(user)) return;
    const [x, y] = spot(doc._source ?? doc, lamp, size(doc)); await doc.parent?.lights.get(id)?.update({ x: Math.round(x), y: Math.round(y), levels: [...(doc.levels ?? [])], ...(change.hidden ? { hidden: true } : {}) });
  });
  Hooks.on('deleteTile', async (doc, options, user) => {
    if (flag(doc)?.block) { const ids = mine(user) && doc.parent ? coverWalls(doc).map(w => w.id) : []; if (ids.length) await doc.parent.deleteEmbeddedDocuments('Wall', ids); return; }
    const lamp = flag(doc)?.lamp; if (!lamp || !mine(user) || !doc.parent) return; await lightAt(lights(doc), doc, lamp, size(doc))?.delete(); });
  // Kopioitu tai poiston kumouksella palautettu pöytä saa valonsa takaisin
  Hooks.on('createTile', async (doc, options, user) => {
    if (flag(doc)?.block) { if (mine(user) && doc.parent && !coverWalls(doc).length) await placeCover(doc); return; }
    const lamp = flag(doc)?.lamp; if (!lamp?.light || !mine(user) || !doc.parent || lightAt(lights(doc), doc, lamp, size(doc))) return;
    const [x, y] = spot(doc._source ?? doc, lamp, size(doc)); await doc.parent.createEmbeddedDocuments('AmbientLight', [{ ...lamp.light, x: Math.round(x), y: Math.round(y), elevation: doc.elevation, levels: [...(doc.levels ?? [])] }]);
  });
}
