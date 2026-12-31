// Inhabitants on every floor of the default stacks, also in a harbor turned to another side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, TYPES, buildAll, loadApp, translator } from './helpers.mjs';
import { residents } from '../scripts/actors.mjs';
import { describeFloor } from '../scripts/describe.mjs';
const A = await loadApp();
const sides = { harbor: ['bottom', 'top', 'left', 'right'] };
for (const type of TYPES) test(`${type}: people, traps and tokens on every floor`, () => {
  for (const side of sides[type] ?? [undefined]) for (const who of ['orcs', 'beasts']) for (let s = 1; s <= 2; s++) {
    const d = { ...A.DEFAULT_DESIGN(), ...A.defaultStack(type), size: 'm', stairSeed: s, starts: 'all', traps: 'many', locks: true, treasure: true };
    d.floors.forEach((f, i) => { Object.assign(f, { seed: s * 10 + i, inhabitants: who }); if (side) f.harborSide = side; });
    buildAll(d).forEach(({ m, opt }, i) => {
      const at = `${type} ${side} ${who} ${s} floor ${i}`, L = m.orientOf?.m ?? m, X = m.orientOf?.X, r = residents(m, opt); assert.ok(r.length, at);
      const local = L.start.folk.flatMap(q => q.cells), ok = new Set(local.map(([x, y]) => (X ? X.p(x, y) : [x, y]).join()));
      for (const q of r) { assert.ok(ok.has([q.x, q.y].join()), at); assert.ok(q.x > 0 && q.y > 0 && q.x < m.cols && q.y < m.rows, at); }
      for (const [x, y] of local) { const k = Math.floor(y) * L.cols + Math.floor(x); assert.ok([1, 2, 3].includes(L.grid[k]) && !L.wet?.[k], `${at}: standing in water or a wall`); }
      L.hidden.traps.forEach((t, k) => assert.deepEqual([m.hidden.traps[k].x, m.hidden.traps[k].y], X ? X.p(t.x, t.y) : [t.x, t.y], at));
      for (const lang of ['fi', 'en']) { const q = describeFloor(m, opt, d, i, translator(lang), () => 'F'); for (const h of [q.overview, ...q.rooms, ...q.marks.map(z => z.text)]) assert.doesNotMatch(h, /STONEQUILL|Desc\.|undefined|NaN|[{}|]/, `${at}: ${h}`); }
    });
  }
});
