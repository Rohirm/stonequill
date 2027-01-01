// Maps of the places on an area map: the right type, water and terrain, always the same map, and the journal link.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build, buildAll, stairMismatch, loadApp } from './helpers.mjs';
import { findPlace } from '../scripts/places.mjs';
import { decodeDesign, encodeDesign } from '../scripts/mapcode.mjs';

const A = await loadApp(), area = f => build(design([{ type: 'area', ...f }])).m.area;
const TYPE = { city: ['city'], town: ['city'], harbor: ['harbor'], castle: ['castle'], village: ['village'], inn: ['inn'], tower: ['tower'], mine: ['mine'], cave: ['cave'], temple: ['temple'], barrow: ['barrow'], ruin: ['tower', 'castle', 'temple', 'fortress', 'village'] };

for (const kind of Object.keys(TYPE)) test(`${kind}: its own map builds and is always the same`, () => {
  let n = 0;
  for (let seed = 1; seed <= 12 && n < (kind === 'ruin' ? 8 : 4); seed++) {
    const T = area({ seed }); for (const p of T.places.filter(q => q.kind === kind).slice(0, 2)) {
      const d = A.placeDesign(T, p), again = A.placeDesign(T, p), id = `${kind} ${p.name}/${seed}`; n++;
      assert.ok(TYPE[kind].includes(d.floors[g.mainIndex(d)].type), id); assert.equal(d.title, p.name);
      assert.deepEqual({ ...d }, { ...again }, `${id}: not repeatable`);
      const maps = buildAll(d).map(f => f.m); assert.deepEqual(stairMismatch(d, maps), [], id);
      assert.equal(d.condition === 'ruin', kind === 'ruin'); assert.equal(d.floors[0].inhabitants, ['city', 'town', 'harbor', 'castle', 'village', 'inn'].includes(kind) ? 'locals' : undefined);
    }
  }
  assert.ok(n >= 3, `only ${n} places checked`);
});

test('a port has its water on the side where the sea is', () => {
  const side = { n: 'top', s: 'bottom', e: 'right', w: 'left' }; let hit = 0, all = 0;
  for (const [c, want] of Object.entries(side)) for (let seed = 1; seed <= 4; seed++) { const T = area({ seed, areaCoast: c, areaSettle: 'many' }); for (const p of T.places.filter(q => q.kind === 'harbor')) { all++; if (A.placeDesign(T, p).floors.find(f => f.part === 'ground').harborSide === want) hit++; } }
  assert.ok(all > 20 && hit / all > 0.6, `${hit}/${all}`);   // bays and islands may turn a single port
});

test('own names show on the map, keep the place and travel in the map code', async () => {
  const T = area({ seed: 5 }), p = T.places[0], names = { [p.key]: 'Oma Kylä' }, f = { type: 'area', seed: 5, renames: { seed: 5, names } }, U = area(f);
  assert.equal(U.places[0].name, 'Oma Kylä'); assert.equal(U.places[0].key, p.key); assert.deepEqual(U.places.map(q => [q.x, q.y]), T.places.map(q => [q.x, q.y]));
  assert.equal(A.placeDesign(U, U.places[0]).floors[0].seed, A.placeDesign(T, p).floors[0].seed);
  assert.ok(area({ ...f, seed: 6 }).places.every(q => q.name !== 'Oma Kylä'), 'names belong to one seed');
  const d = { ...A.DEFAULT_DESIGN(), ...A.defaultStack('area') }; Object.assign(d.floors[0], f);
  assert.deepEqual((await decodeDesign(await encodeDesign(d))).design.floors[0].renames, f.renames);
  d.floors[0].renames = { seed: 5, names: { ok: 'x'.repeat(99), 'bad key': 'y', n: 3 } }; assert.deepEqual((await decodeDesign(await encodeDesign(d))).design.floors[0].renames.names, { ok: 'x'.repeat(40) });
  assert.equal(findPlace(T, { key: p.key }), p); assert.equal(findPlace(T, { name: `${p.name} – Kylä` }), p); assert.equal(findPlace(T, { name: 'Nowhere' }), null);
});

test('the journal page opens the place in the editor and remembers its scene', async () => {
  const d = { ...A.DEFAULT_DESIGN(), ...A.defaultStack('area') }; d.floors[0].seed = 8; const T = build(d).m.area, p = T.places[2];
  const scene = { id: 'S', flags: { stonequill: { design: d } } }, page = { uuid: 'P', name: 'renamed by hand', flags: { stonequill: { auto: 'x', place: p.key } }, parent: { flags: { stonequill: { scene: 'S' } } }, setFlag: async (_, k, v) => { page.flags.stonequill[k] = v; } };
  let saved; game.scenes = { get: id => id === 'S' ? scene : undefined }; game.settings = { get: () => ({}), set: (_, k, v) => { saved = v; } }; foundry.utils = { deepClone: structuredClone }; globalThis.fromUuid = async u => u === 'P' ? page : null;
  A.StonequillApp.prototype.render = function () { return this; };
  assert.equal(A.StonequillApp.areaSceneOf(page), scene); A.StonequillApp.openPlace(page); assert.equal(saved.title, p.name);
  assert.equal(A.StonequillApp.areaSceneOf({ ...page, flags: { stonequill: { auto: 'x', overview: 'L' } } }), null);
  assert.equal(A.StonequillApp.areaSceneOf({ ...page, flags: {} }), null);
  await A.linkPlace('P', { id: 'NEW' }); assert.equal(page.flags.stonequill.placeScene, 'NEW'); await A.linkPlace('gone', { id: 'NEW' });
});

test('the name dice changes every random name and nothing else', () => {
  const T = area({ seed: 5 }), p = T.places[1], f = { seed: 5, nameSeed: 77, renames: { seed: 5, names: { [T.places[0].key]: 'Oma' } } }, U = area(f);
  const shape = Q => Q.places.map(q => [q.kind, q.x, q.y, q.key]); assert.deepEqual(shape(U), shape(T)); assert.deepEqual(U.roads, T.roads);
  assert.equal(U.places[0].name, 'Oma'); assert.ok(U.places.filter((q, i) => q.name === T.places[i].name).length <= 2);
  assert.equal(new Set(U.places.map(q => q.name)).size, U.places.length);
  assert.equal(A.placeDesign(U, U.places[1]).floors[0].seed, A.placeDesign(T, p).floors[0].seed, 'the place keeps its own map');
  assert.notEqual(area({ seed: 5, nameSeed: 78 }).places[1].name, U.places[1].name); assert.notEqual(area({ seed: 6, nameSeed: 77 }).places[1].name, U.places[1].name);
});
