// Winding city streets: everything can be walked to, houses stay off the streets, older cities stay straight.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { SIZES, g, design, build, buildAll, loadApp, translator } from './helpers.mjs';
import { parts, stuck } from './walk.mjs';
import { describeFloor } from '../scripts/describe.mjs';
import { decodeDesign, encodeDesign } from '../scripts/mapcode.mjs';

const test = parallel(import.meta.url);
const A = await loadApp(), floor = f => ({ type: 'city', part: 'ground', density: 5, cityStreets: 'winding', ...f });
// The last road is the square, whose rounded ends reach over its houses in the distance measure, so it is left out.
const streetDist = (m, x, y) => Math.min(...m.roads.slice(0, -1).map(r => Math.min(...r.pts.slice(1).map(([c, e], i) => { const [a, b] = r.pts[i], t = Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (e - b)) / ((c - a) ** 2 + (e - b) ** 2))); return Math.hypot(x - a - t * (c - a), y - b - t * (e - b)); })) - r.hw));
const bends = m => m.roads.filter(r => { const [a, b] = [r.pts[0], r.pts.at(-1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]); return r.pts.some(p => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / L > 0.4); }).length;
const check = (m, opt, id) => {
  const C = m.cols, comp = parts(m, opt), home = comp[m.entrance[1] * C + m.entrance[0]];
  assert.equal(stuck(m, opt).length, 0, `${id}: cut-off rooms`);
  m.houses.forEach((h, i) => { m.houses.slice(i + 1).forEach(b => assert.ok(h.x + h.w <= b.x || b.x + b.w <= h.x || h.y + h.h <= b.y || b.y + b.h <= h.y, `${id}: houses overlap`));
    for (let y = h.y; y < h.y + h.h; y++) for (let x = h.x; x < h.x + h.w; x++) assert.ok(streetDist(m, x + 0.5, y + 0.5) > 0.2, `${id}: ${h.kind} on a street`); });
  // every street can be walked from end to end
  for (const r of m.roads) { let n = 0, ok = 0; for (const [x, y] of r.pts) { if (x < 1 || y < 1 || x > C - 1 || y > m.rows - 1 || m.classify(x, y) !== 3) continue; n++; if (comp[Math.floor(y) * C + Math.floor(x)] === home) ok++; } assert.ok(ok >= n * 0.9, `${id}: street blocked ${ok}/${n}`); }
};
for (const size of SIZES) test(`city ${size}: winding streets`, () => {
  let bent = 0, all = 0, houses = [0, 0];
  for (const river of ['none', 'river']) for (const cityMark of ['none', 'both']) for (let seed = 1; seed <= (size === 'l' ? 4 : 10); seed++) for (const density of seed < 3 ? [1, 5] : [5]) {
    const f = floor({ seed, river, riverLife: 'random', cityMark, density }), { m, opt } = build(design([f], { size })); check(m, opt, `${size}/${seed}/${river}/${cityMark}/${density}`); all++; bent += !!m.winding; if (m.winding) assert.ok(bends(m) > 0, 'called winding but straight');
    houses[0] += m.houses.length; houses[1] += build(design([{ ...f, cityStreets: 'straight' }], { size })).m.houses.length;
  }
  console.log(size, `bent ${bent}/${all}`, `houses ${houses[0]} vs ${houses[1]}`); assert.ok(bent > all * 0.7, `${size}: ${bent}/${all} bent`); assert.ok(houses[0] > houses[1] * 0.75, houses.join());
});
test('winding streets: floors above and below and sewers line up', () => {
  for (const size of SIZES) for (let k = 1; k <= 3; k++) for (const below of [{ part: 'cellar' }, { type: 'sewer' }]) buildAll(design([{ part: 'upper' }, {}, below].map((f, i) => floor({ seed: k * 10 + i, river: 'random', cityMark: 'random', ...f })), { size, stairSeed: k })).forEach(({ m, opt }, i) => { if (i === 1) check(m, opt, `${size}/${k}`); assert.equal(stuck(m, opt, true).length, 0, `${size}/${k}/${i}`); });
});
test('winding streets: random, old cities, editor, map code and texts', async () => {
  const seen = new Set(); for (let seed = 1; seed <= 20; seed++) seen.add(build(design([floor({ seed, cityStreets: 'random' })])).m.winding); assert.equal(seen.size, 2);
  const { cityStreets, ...old } = floor({ seed: 3 }); assert.ok(!build(design([old])).m.winding); assert.equal(bends(build(design([old])).m), 0);
  assert.equal(A.defaultStack('city').floors.find(f => (f.part ?? 'ground') === 'ground').cityStreets, 'random'); assert.deepEqual(g.CITY_STREETS, ['straight', 'winding']);
  assert.equal((await decodeDesign(await encodeDesign(design([floor({ seed: 5 })])))).design.floors[0].cityStreets, 'winding');
  for (const [l, w] of [['fi', /mutkittelevia katuja/i], ['en', /winding streets/i]]) { const d = design([floor({ seed: 1 })]), { m, opt } = build(d); assert.match(describeFloor(m, opt, d, 0, translator(l), () => 'F').overview, w); }
});
