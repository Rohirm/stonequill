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

test('no form field hides a property of the window element', async () => {
  // The window is a <form>: a field called "style" would replace form.style, and Foundry could no longer move or resize the window.
  const { readFileSync } = await import('node:fs'), html = readFileSync(new URL('../templates/stonequill.hbs', import.meta.url), 'utf8');
  const taken = new Set('style title id name hidden dir lang action method target elements length attributes children parentElement parentNode ownerDocument classList className dataset tabIndex offsetWidth offsetHeight clientWidth clientHeight scrollTop scrollLeft innerHTML innerText textContent isConnected closest matches remove append prepend before after animate focus blur click submit reset contains autocomplete noValidate enctype rel slot part role draggable translate nonce popover inert'.split(' '));
  const names = [...html.matchAll(/\s(?:name|id)="([^"{]+)"/g)].map(m => m[1]); assert.ok(names.length > 20);
  assert.deepEqual(names.filter(n => taken.has(n)), []);
});
