// River delta on the area map: every arm runs from the river to the open sea without crossing another river, and places stay dry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build, loadApp } from './helpers.mjs';
import { openSea, riverPath, seaAt } from '../scripts/area.mjs';
const make = (f, size = 's') => build(design([{ type: 'area', ...f }], { size })).m.area, at = (T, f, x, y) => f[Math.round(y / 5) * T.C + Math.round(x / 5)];
for (const areaCoast of ['n', 's', 'e', 'w']) test(`area: delta on the ${areaCoast} coast`, () => {
  let n = 0;
  for (const areaRiver of ['river', 'none']) for (let seed = 1; seed <= 10; seed++) {
    const T = make({ seed, areaCoast, areaRiver, areaDelta: 'delta' }), id = `${areaCoast}/${seed}/${areaRiver}`, arms = T.rivers.filter(s => s.arm); assert.equal(arms.length, T.delta?.arms ?? 0, id); if (!T.delta) continue; n++;
    const open = openSea(T), inside = (x, y) => x > 0 && y > 0 && x < T.W && y < T.H;
    for (const s of arms) { const p = riverPath(T, s), [x, y] = p[0]; assert.ok(p.every(q => q.every(Number.isFinite) && inside(q[0], q[1])), id); assert.ok(seaAt(T, x, y) < 0 && [-1, 0, 1].some(a => [-1, 0, 1].some(b => open[(Math.round(y / 5) + b) * T.C + Math.round(x / 5) + a])), `${id}: an arm stops short of the open sea`);
      const [u, v] = s.at(-1); assert.ok(T.rivers.some(o => o !== s && o.some(q => Math.hypot(q[0] - u, q[1] - v) < q[2] / 2 + 6)), `${id}: an arm starts from nowhere`);
      const body = s.slice(0, -14); for (const o of T.rivers) if (o !== s) for (const q of o.arm ? o.slice(0, -14) : o) for (const z of body) assert.ok(Math.hypot(q[0] - z[0], q[1] - z[1]) > 3, `${id}: rivers cross`); }
    for (const p of T.places) { assert.ok(seaAt(T, p.x, p.y) > 2, `${id}: ${p.kind} in the sea`); assert.ok(at(T, T.riverDist, p.x, p.y) > at(T, T.riverW, p.x, p.y) / 2, `${id}: ${p.kind} in a river`); }
  }
  assert.ok(n >= 12, `only ${n} of 20 maps got a delta`);
});
test('area: old maps have no delta, new ones roll for it', async () => {
  const same = o => JSON.stringify([make({ seed: 4, areaCoast: 's', ...o }).rivers, make({ seed: 4, areaCoast: 's', ...o }).places]); assert.equal(same({}), same({ areaDelta: 'none' })); assert.equal(make({ seed: 4, areaCoast: 's' }).delta, undefined);
  const seen = new Set(); for (let seed = 1; seed <= 16; seed++) seen.add(!!make({ seed, areaCoast: 's', areaDelta: 'random' }).delta); assert.equal(seen.size, 2);
  assert.equal(make({ seed: 4, areaCoast: 'none', areaDelta: 'delta' }).delta, undefined); assert.equal((await loadApp()).newFloor(1, { type: 'area' }).areaDelta, 'random'); assert.ok(g.AREA_DELTAS.includes('delta'));
});
