// The city river's island, jetties and boats: everything on foot can be walked to, boats float, older cities stay as they were.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SIZES, g, design, build, buildAll, loadApp, translator } from './helpers.mjs';
import { parts, stuck } from './walk.mjs';
import { describeFloor } from '../scripts/describe.mjs';
import { decodeDesign, encodeDesign } from '../scripts/mapcode.mjs';
const A = await loadApp(), floor = f => ({ type: 'city', part: 'ground', density: 5, river: 'river', ...f });
const check = (m, opt, id) => {
  const C = m.cols, comp = parts(m, opt), home = comp[m.entrance[1] * C + m.entrance[0]], at = (x, y) => comp[Math.floor(y) * C + Math.floor(x)];
  assert.ok(home >= 0, id); assert.equal(stuck(m, opt).length, 0, `${id}: cut-off rooms`);
  for (const r of m.jetties ?? []) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) assert.equal(at(x, y), home, `${id}: jetty cut off at ${x},${y}`);
  const I = opt.city.isle; if (I) { let n = 0; for (let y = 0; y < m.rows; y++) for (let x = 0; x < C; x++) { const [a, b] = opt.city.toC(x + 0.5, y + 0.5), d = Math.hypot(a - Math.min(I.a1 - I.h, Math.max(I.a0 + I.h, a)), b - I.b) - I.h; if (d < -1 && m.grid[y * C + x] === 3 && !m.trees.some(t => Math.hypot(t.x - x - 0.5, t.y - y - 0.5) < 0.75)) { n++; assert.equal(at(x, y), home, `${id}: island cut off at ${x},${y}`); } } assert.ok(n > 8 || n === 0, id); }
  for (const q of m.boats ?? []) for (const [x, y] of g.boatHull(q)) assert.ok(m.isWater(x, y), `${id}: a boat on land`);
  for (const t of m.trees) assert.ok(!m.isWater?.(t.x, t.y), `${id}: a tree in the river`);
};
for (const size of SIZES) test(`city ${size}: island and jetties are on foot, boats in the water`, () => {
  let isles = 0, jetties = 0, boats = 0;
  for (const riverLife of ['piers', 'island', 'both']) for (let seed = 1; seed <= (size === 'l' ? 5 : 12); seed++) for (const density of [0, 5]) {
    const { m, opt } = build(design([floor({ seed, riverLife, density })], { size })); check(m, opt, `${size}/${riverLife}/${seed}/${density}`);
    if (!m.river) continue; isles += !!m.isle; jetties += m.jetties?.length ?? 0; boats += m.boats?.length ?? 0;
    if (riverLife === 'island') assert.ok(!m.jetties && !m.boats); if (riverLife === 'piers') assert.ok(!m.isle); if (size !== 's' && riverLife !== 'piers') assert.ok(m.isle, `${size}/${seed}: no island`);
  }
  assert.ok(isles > 3 && jetties > 10 && boats > 10, `${isles} ${jetties} ${boats}`);
});
test('city river: taverns, cellars and sewers still line up with an island', () => {
  for (const size of SIZES) for (let k = 1; k <= 3; k++) { const d = design([{ part: 'upper' }, {}, { part: 'cellar' }].map((f, i) => floor({ seed: k * 10 + i, riverLife: 'both', ...f })), { size, stairSeed: k }); buildAll(d).forEach(({ m, opt }, i) => { if (i === 1) check(m, opt, `${size}/${k}`); assert.equal(stuck(m, opt, true).length, 0, `${size}/${k}/${i}`); }); }
});
test('city river: an island never costs the city its river, and old cities get none', () => {
  for (const size of SIZES) for (let seed = 1; seed <= 12; seed++) for (const river of ['river', 'random']) { const has = f => !!build(design([floor({ seed, river, ...f })], { size })).m.river; assert.equal(has({ riverLife: 'both' }), has({}), `${size}/${seed}/${river}`); }
  const m = build(design([floor({ seed: 3 })])).m; assert.ok(!m.isle && !m.jetties && !m.boats);
});
test('city river: random covers every choice; editor, map code and journal know it', async () => {
  const seen = new Set(); for (let seed = 1; seed <= 60; seed++) { const { m } = build(design([floor({ seed, riverLife: 'random' })])); seen.add(`${!!m.isle}/${!!m.jetties}`); } assert.equal(seen.size, 4);
  assert.equal(A.defaultStack('city').floors.find(f => (f.part ?? 'ground') === 'ground').riverLife, 'random');
  assert.equal((await decodeDesign(await encodeDesign(design([floor({ seed: 5, riverLife: 'both' })])))).design.floors[0].riverLife, 'both');
  for (const lang of ['fi', 'en']) { const d = design([floor({ seed: 5, riverLife: 'both' })]), { m, opt } = build(d), q = describeFloor(m, opt, d, 0, translator(lang), () => 'F').overview; assert.match(q, lang === 'fi' ? /saari joen keskellä.*laitureita/ : /an island in the river.*jetties/); assert.doesNotMatch(q, /STONEQUILL|undefined/); }
});
