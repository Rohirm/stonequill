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
