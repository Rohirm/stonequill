// Loose furniture: items become tiles the GM can move, and updating the scene keeps the moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build, TYPES, translator } from './helpers.mjs';
import { looseOf, pickLoose, keepLoose, registerLoose, LOOSE_MAX } from '../scripts/loose.mjs';
const beds = q => ['bed', 'bunk', 'pallet', 'shelf'].includes(q.f.t);
const P = 100, N = { sceneDefault: () => 'x', stairs: 's', changeLevel: 'c', water: 'w', waterBehavior: 'wb', item: k => k };
const scene = (d, ids) => { const floors = d.floors.map((_, i) => build(d, i)), all = floors.map(f => looseOf(f.m, f.opt)), got = pickLoose(all, 0); floors.forEach((f, i) => { f.loose = got[i].map(q => ({ ...q, src: `${q.img}.webp` })); });
  return { data: g.foundryScene(floors, d, P, N, ids), floors, got }; };
const loose = data => data.tiles.filter(t => t.flags.stonequill.loose), lampOf = (t, lights) => { const l = t.flags.stonequill.loose.lamp; if (!l) return null; const a = t.rotation * Math.PI / 180, x = t.x + (l.dx * Math.cos(a) - l.dy * Math.sin(a)) * P, y = t.y + (l.dx * Math.sin(a) + l.dy * Math.cos(a)) * P; return lights.filter(q => Math.hypot(q.x - x, q.y - y) < 4); };
const asScene = data => ({ flags: structuredClone(data.flags), tiles: structuredClone(data.tiles), grid: { size: P } });

for (const type of TYPES) test(`${type}: every loose item is a tile exactly where the furniture was`, () => {
  for (const [seed, size] of [[1, 'm'], [2, 's'], [3, 'm']]) {
    const d = design([{ type, seed, density: 5, harborSide: ['left', 'top', 'right'][seed - 1] }], { size, time: 'evening', lights: true, colors: 'advanced' }), { data, floors: [f], got: [list] } = scene(d), tiles = loose(data), plan = g.planOf(f.m);
    assert.equal(tiles.length, list.length); assert.ok(list.length <= LOOSE_MAX); assert.equal(new Set(data.flags.stonequill.loose ?? []).size, list.length, 'keys are unique');
    tiles.forEach((t, k) => { const q = list[k], r = t.rotation % 180 ? [q.h, q.w] : [q.w, q.h], [u, v] = g.planPoint(f.m, t.x / P, t.y / P);
      assert.ok(Math.hypot(u - q.f.x - q.f.w / 2, v - q.f.y - q.f.h / 2) < 0.02, `${q.f.t} centre`); const spun = f.m.orientOf && ['left', 'right'].includes(f.m.orientOf.X.side); assert.deepEqual(spun ? r.reverse() : r, [q.f.w, q.f.h], `${q.f.t} size`);
      assert.equal(t.rotation % 90, 0); assert.ok(Number.isInteger(t.width) && Number.isInteger(t.x)); const l = lampOf(t, data.lights); if (l) assert.equal(l.length, 1, 'the lamp is under the tile'); });
    assert.ok(list.every(q => plan.furniture.includes(q.f)));
  }
});
test('the limit holds for a big city and whole rooms are chosen', () => {
  const d = design([{ type: 'city', seed: 1, density: 5 }], { size: 'l' }), f = build(d), all = looseOf(f.m, f.opt), [got] = pickLoose([all]); assert.ok(all.length > LOOSE_MAX); assert.ok(got.length <= LOOSE_MAX && got.length > LOOSE_MAX - 20);
  const inn = new Set(got.filter(q => q.room >= 0).map(q => q.room)); assert.ok(all.filter(q => inn.has(q.room)).every(q => got.includes(q) || beds(q))); assert.ok(!got.some(beds), 'tables and barrels come before beds');
  const t = build(design([{ type: 'tower', seed: 2, density: 5 }])), tl = looseOf(t.m, t.opt); assert.ok(pickLoose([tl])[0].some(beds), 'beds are loose when there is room');
});
test('moved, turned and removed items stay so when the scene is updated', () => {
  const d = design([{ type: 'inn', seed: 4, density: 5 }], { time: 'evening', lights: true }), { data } = scene(d, ['a']), sc = asScene(data), lit = sc.tiles.find(t => t.flags.stonequill.loose?.lamp), others = sc.tiles.filter(t => t.flags.stonequill.loose && t !== lit); assert.ok(lit && others.length > 3);
  Object.assign(lit, { x: lit.x + 300, y: lit.y + 100, rotation: (lit.rotation + 45) % 360 }); others[0].hidden = true; const dead = others[1].flags.stonequill.loose.key; sc.tiles = sc.tiles.filter(t => t !== others[1]);
  const next = keepLoose(sc, scene(d, ['a']).data), t = next.tiles.find(q => q.flags.stonequill.loose?.key === lit.flags.stonequill.loose.key);
  assert.deepEqual([t.x, t.y, t.rotation], [lit.x, lit.y, lit.rotation]); assert.equal(lampOf(t, next.lights).length, 1); assert.ok(next.tiles.some(q => q.hidden)); assert.ok(!next.tiles.some(q => q.flags.stonequill.loose?.key === dead)); assert.ok(next.flags.stonequill.loose.includes(dead), 'still remembered as removed');
  const other = scene({ ...d, floors: [{ ...d.floors[0], seed: 5 }] }, ['a']).data; assert.deepEqual(keepLoose(sc, other).tiles, other.tiles, 'a different map starts afresh');
  const big = { ...scene(d, ['a']).data, grid: { size: 200 } }, q = keepLoose(sc, big).tiles.find(z => z.flags.stonequill.loose?.key === lit.flags.stonequill.loose.key); assert.equal(q.x, lit.x * 2);
});
test('without loose items the scene is as before, and no lamp is made when lights are off', () => {
  const d = design([{ type: 'inn', seed: 4, density: 5 }], { time: 'evening', lights: false }); assert.ok(loose(scene(d).data).every(t => !t.flags.stonequill.loose.lamp));
  const plain = g.foundryScene([build(d)], d, P, N); assert.equal(loose(plain).length, 0); assert.ok(!('loose' in plain.flags.stonequill));
});
test('the candle follows its table, goes with it and comes back', async () => {
  const H = {}; globalThis.Hooks = { on: (n, f) => { H[n] = f; } }; globalThis.game = { user: { id: 'gm' } }; registerLoose();
  const d = design([{ type: 'inn', seed: 4, density: 5 }], { time: 'evening', lights: true }), { data } = scene(d, ['a']), sc = { grid: { size: P }, lights: [] }; const wrap = (l, k) => ({ ...l, id: `l${k}`, async update(c) { Object.assign(this, c); }, async delete() { sc.lights.splice(sc.lights.indexOf(this), 1); } });
  sc.lights = data.lights.map(wrap); const get = sc.lights; get.get = id => get.find(l => l.id === id); sc.createEmbeddedDocuments = async (t, l) => { l.forEach((q, k) => sc.lights.push(wrap(q, `n${k}`))); };
  const t = { ...data.tiles.find(q => q.flags.stonequill.loose?.lamp), id: 't', parent: sc }, n = sc.lights.length, move = async c => { H.preUpdateTile(t, c, {}, 'gm'); Object.assign(t, c); await H.updateTile(t, c, {}, 'gm'); };
  await move({ x: t.x + 250 }); assert.equal(lampOf(t, sc.lights).length, 1); await move({ rotation: 90 }); assert.equal(lampOf(t, sc.lights).length, 1); assert.equal(sc.lights.length, n);
  await H.deleteTile(t, {}, 'other'); assert.equal(sc.lights.length, n); await H.deleteTile(t, {}, 'gm'); assert.equal(sc.lights.length, n - 1); await H.createTile(t, {}, 'gm'); assert.equal(lampOf(t, sc.lights).length, 1); await H.createTile(t, {}, 'gm'); assert.equal(sc.lights.length, n);
});
test('every loose item has a name in both languages', async () => { const { LOOSE_TYPES } = await import('../scripts/loose.mjs'); for (const l of ['fi', 'en']) for (const k of LOOSE_TYPES) assert.ok(!translator(l)('Desc.Furn.' + k).startsWith('STONEQUILL'), l + ' ' + k); });
test('loose furniture is on for new maps and for an editor from an older version, off for scenes made before it', async () => {
  const A = await (await import('./helpers.mjs')).loadApp(), old = { type: 'inn', size: 'm', floors: [{ type: 'inn', seed: 1 }] };
  assert.equal(A.loadDesign({}).looseItems, true); assert.equal(A.loadDesign(old, true).looseItems, true); assert.equal(A.loadDesign(old).looseItems, false); assert.equal(A.loadDesign({ ...old, looseItems: true }).looseItems, true); assert.equal(A.loadDesign({ ...old, looseItems: false }, true).looseItems, false);
});
// ---------- Cover ----------
const MANY = { cover: 'many', hazards: 'many' }, covers = data => data.tiles.filter(t => t.flags.stonequill.loose?.block), key = t => t.flags.stonequill.loose.key;
const ring = (data, k) => data.walls.filter(w => w.flags.stonequill.cover === k);
const around = (t, walls, at) => { const pts = t.flags.stonequill.loose.block.map(([a, b]) => { const r = t.rotation * Math.PI / 180, x = a * t.width, y = b * t.height; return [t.x + x * Math.cos(r) - y * Math.sin(r), t.y + x * Math.sin(r) + y * Math.cos(r)]; });
  assert.equal(walls.length, pts.length, at); for (const w of walls) for (const k of [0, 2]) assert.ok(pts.some(p => Math.hypot(p[0] - w.c[k], p[1] - w.c[k + 1]) < 3), `${at}: wall off its tile`); };
for (const type of ['dungeon', 'cave', 'mine', 'castle', 'ship', 'harbor']) test(`${type}: cover tiles stand exactly inside their walls`, () => {
  let n = 0; for (const seed of [1, 2]) { const d = design([{ type, seed, density: 5, harborSide: ['left', 'top'][seed - 1] }], MANY), { data, floors: [f] } = scene(d), list = covers(data), plain = g.foundryScene([build(d)], d, P, N, [data.levels[0]._id]); n += list.length;
    assert.equal(list.length, g.planOf(f.m).cover?.length ?? 0); assert.deepEqual(data.walls.map(w => w.c), plain.walls.map(w => w.c), 'the walls are those of the fixed map'); assert.ok(!plain.walls.some(w => w.flags.stonequill.cover));
    for (const t of list) { around(t, ring(data, key(t)), `${type}/${seed}`); assert.ok(ring(data, key(t)).every(w => w.move === 20 && w.sight === 0)); } } assert.ok(n > 3);
});
test('moved, hidden and removed cover stays so when the scene is updated', () => {
  const d = design([{ type: 'dungeon', seed: 2, density: 5 }], MANY), { data } = scene(d, ['a']), sc = asScene(data), [a, b, c] = sc.tiles.filter(t => t.flags.stonequill.loose?.block);
  Object.assign(a, { x: a.x + 200, rotation: 30 }); b.hidden = true; sc.tiles = sc.tiles.filter(t => t !== c); const next = keepLoose(sc, scene(d, ['a']).data), find = k => covers(next).find(t => key(t) === k);
  assert.equal(find(key(a)).x, a.x); around(find(key(a)), ring(next, key(a)), 'moved'); assert.ok(ring(next, key(b)).length && ring(next, key(b)).every(w => w.move === 0)); assert.equal(find(key(c)), undefined); assert.equal(ring(next, key(c)).length, 0); assert.equal(next.walls.length, data.walls.length - c.flags.stonequill.loose.block.length);
  const big = keepLoose(sc, scene(d, ['a']).data); for (const t of covers(big)) around(t, ring(big, key(t)), 'every piece');
});
test('the walls follow cover when it is moved, turned, hidden, copied, deleted and restored', async () => {
  const H = {}; globalThis.Hooks = { on: (n, f) => { H[n] = f; } }; globalThis.game = { user: { id: 'gm' } }; globalThis.foundry = { ...(globalThis.foundry ?? {}), utils: { ...(globalThis.foundry?.utils ?? {}), randomID: () => 'abcd1234' } }; registerLoose();
  const d = design([{ type: 'dungeon', seed: 2, density: 5 }], MANY), { data } = scene(d, ['a']); let id = 0; const sc = { grid: { size: P }, lights: [], tiles: [], walls: data.walls.map(w => ({ ...structuredClone(w), id: `w${id++}` })) };
  sc.updateEmbeddedDocuments = async (t, l) => { for (const { _id, ...c } of l) Object.assign(sc.walls.find(w => w.id === _id), c); }; sc.deleteEmbeddedDocuments = async (t, ids) => { sc.walls = sc.walls.filter(w => !ids.includes(w.id)); }; sc.createEmbeddedDocuments = async (t, l) => { for (const w of l) sc.walls.push({ ...w, id: `w${id++}` }); };
  const t = { ...structuredClone(covers(data)[0]), id: 't', parent: sc }, n = sc.walls.length, own = q => ring(sc, key(q)), move = async c => { H.preUpdateTile(t, c, {}, 'gm'); Object.assign(t, c); await H.updateTile(t, c, {}, 'gm'); around(t, own(t), JSON.stringify(c)); }; sc.tiles.push(t);
  await move({ x: t.x + 250, y: t.y - 100 }); await move({ rotation: 77 }); await move({ width: t.width * 2 }); await move({ hidden: true }); assert.ok(own(t).every(w => w.move === 0)); await move({ hidden: false }); assert.ok(own(t).every(w => w.move === 20)); assert.equal(sc.walls.length, n);
  const was = JSON.stringify(own(t)); Object.assign(t, { x: t.x + 5 }); await H.updateTile(t, { x: t.x }, {}, 'other'); assert.equal(JSON.stringify(own(t)), was, 'only the one who moved it updates the walls'); await move({ x: t.x });
  const copy = { ...structuredClone({ ...t, parent: null }), id: 'c', parent: sc, x: t.x + 300, updateSource(c) { Object.assign(this.flags.stonequill.loose, c.flags.stonequill.loose); } }; H.preCreateTile(copy); assert.notEqual(key(copy), key(t)); sc.tiles.push(copy); await H.createTile(copy, {}, 'gm'); around(copy, own(copy), 'copy'); around(t, own(t), 'original');
  const k = own(t).length; await H.deleteTile(t, {}, 'gm'); assert.equal(own(t).length, 0); around(copy, own(copy), 'copy stays'); assert.equal(sc.walls.length, n); await H.createTile(t, {}, 'gm'); around(t, own(t), 'restored'); assert.equal(sc.walls.length, n + k);
  const len = sc.walls.length; await H.createTile(t, {}, 'gm'); assert.equal(sc.walls.length, len, 'no double walls');
});
test('cover has a tile name in both languages and stays fixed when loose furniture is off', () => { for (const l of ['fi', 'en']) for (const k of ['boulder', 'pillar', 'crates', 'table']) assert.ok(!/CoverName/.test(translator(l)('CoverName.' + k))); const d = design([{ type: 'dungeon', seed: 2 }], { ...MANY, furniture: false }), { data } = scene(d); assert.ok(covers(data).length && covers(data).length === loose(data).length); });
