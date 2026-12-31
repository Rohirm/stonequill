import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { g, TYPES, buildAll, stairMismatch, loadApp } from './helpers.mjs';
const A = await loadApp();
const fresh = (type, size, k) => {
  const d = { ...A.DEFAULT_DESIGN(), ...A.defaultStack(type), size, stairSeed: 900 + k };
  d.floors.forEach((f, i) => { f.seed = 500 + k * 7 + i; });
  return d;
};

for (const type of TYPES) test(`${type}: default floors have matching stairs`, () => {
  for (let k = 0; k < 8; k++) { const d = fresh(type, ['m', 'l'][k % 2], k); assert.deepEqual(stairMismatch(d, buildAll(d).map(f => f.m)), [], `seed ${k}`); }
});

test('a dungeon can grow to seven floors and no further', () => {
  const d = fresh('dungeon', 'm', 1);
  for (let r = 0; r < 12; r++) A.addFloorTo(d, 'down');
  assert.equal(d.floors.length, 7);
});

test('Foundry scene: main floor is at elevation 0 and opens first', () => {
  for (const type of TYPES) {
    const d = fresh(type, 'm', 1), S = g.foundryScene(buildAll(d), d, 100), main = S.levels[g.mainIndex(d)];
    assert.equal(main.elevation.bottom, 0, type);
    assert.equal(S.initialLevel, main._id, type);
    assert.equal(S.levels.length, d.floors.length, type);
    if (d.floors.length > 1) assert.ok(S.regions.some(r => r.behaviors.some(b => b.type === 'changeLevel')), `${type}: no stair regions`);
  }
});

test('English and Finnish have the same translation keys', () => {
  const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => typeof v === 'object' ? keys(v, p + k + '.') : [p + k]).sort();
  const load = l => keys(JSON.parse(readFileSync(new URL(`../lang/${l}.json`, import.meta.url), 'utf8')));
  assert.deepEqual(load('fi'), load('en'));
});
