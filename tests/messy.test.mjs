// Haphazard houses in harbours and cities, and the smugglers' route in the harbour cellar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SIZES, g, design, build, buildAll, loadApp, translator } from './helpers.mjs';
import { parts, stuck } from './walk.mjs';
import { describeFloor } from '../scripts/describe.mjs';
import { decodeDesign, encodeDesign } from '../scripts/mapcode.mjs';
const A = await loadApp(), floor = (type, f) => ({ type, part: 'ground', density: 5, housePlan: 'messy', ...(type === 'village' ? { villageHouses: f.housePlan ?? 'messy' } : {}), ...f });
const gap = (h, b) => Math.max(b.x - h.x - h.w, h.x - b.x - b.w, b.y - h.y - h.h, h.y - b.y - b.h);
const check = (m, opt, id) => {
  const bad = stuck(m, opt), C = m.cols; assert.equal(bad.length, 0, `${id}: cut-off rooms at ${bad.map(r => `${r.x},${r.y}`).join('; ')}`);
  const comp = parts(m, opt), home = comp[m.entrance ? m.entrance[1] * C + m.entrance[0] : m.rooms[0].cells[0][1] * C + m.rooms[0].cells[0][0]];
  m.houses.forEach((h, i) => {
    m.houses.slice(i + 1).forEach(b => assert.ok(gap(h, b) >= (m.city ? 0 : 1), `${id}: houses overlap`));
    if (!h.tilt) return;
    const T = h.tilt; assert.ok(T.w >= 3 && T.h >= 3, id);
    assert.ok(m.openings.some(o => o.kind === 'door' && Math.abs(g.tiltSd(T, o.x, o.y) - 0.15) < 0.02), `${id}: tilted house without a door`);
    for (let y = h.y; y < h.y + h.h; y++) for (let x = h.x; x < h.x + h.w; x++) if (g.tiltSd(T, x + 0.5, y + 0.5) < -0.3) assert.equal(comp[y * C + x], home, `${id}: square ${x},${y} of a tilted house cannot be walked to`);
  });
  // The city's last road is the square, whose end points lie outside it.
  for (const r of m.city ? m.roads.slice(0, -1) : m.roads) for (const [x, y] of r.pts) for (const h of m.houses) if (h.tilt) assert.ok(g.tiltSd(h.tilt, x, y) > 0.3, `${id}: house on a street`);
};
for (const type of ['harbor', 'city', 'village']) for (const size of SIZES) test(`${type} ${size}: haphazard houses can be walked to`, () => {
  let tilted = 0, n = 0, rows = 0;
  for (let seed = 1; seed <= (size === 'l' ? 4 : 10); seed++) for (const density of seed < 4 ? [1, 3, 5] : [5]) {
    const f = floor(type, { seed, density, ...(type === 'city' ? { river: 'random', riverLife: 'random', cityMark: 'random', cityStreets: 'random', alehouse: 'random' } : type === 'village' ? { stream: 'random' } : {}) }), { m, opt } = build(design([f], { size }));
    check(m, opt, `${type}/${size}/${seed}/${density}`); tilted += m.houses.filter(h => h.tilt).length; n += m.houses.length; rows += build(design([{ ...f, housePlan: 'rows', ...(type === 'village' ? { villageHouses: 'rows' } : {}) }], { size })).m.houses.length;
  }
  console.log(type, size, `houses ${n}, tilted ${tilted}, in rows ${rows}`); assert.ok(tilted > n * (size === 's' ? 0.12 : 0.25), `${tilted}/${n}`); assert.ok(n > rows * 0.5, `${n} vs ${rows}`);
});
test('haphazard houses: furniture stays inside the slanted walls', () => {
  let n = 0; for (const type of ['harbor', 'city', 'village']) for (let seed = 1; seed <= 8; seed++) { const { m } = build(design([floor(type, { seed })]));
    for (const f of m.furniture ?? []) { const x = f.x + f.w / 2, y = f.y + f.h / 2, h = m.houses.find(h => h.tilt && g.tiltSd(h.tilt, x, y) < 0.3); if (!h) continue; n++;
      for (const [u, v] of [[0.15, 0.15], [f.w - 0.15, 0.15], [0.15, f.h - 0.15], [f.w - 0.15, f.h - 0.15]]) assert.ok(g.tiltSd(h.tilt, f.x + u, f.y + v) < 0.1, `${type}/${seed}: ${f.t} in a wall`); } }
  assert.ok(n > 40, String(n));
});
test('haphazard houses: turned harbours, floor stacks, condition and roofs', () => {
  for (const harborSide of ['top', 'left', 'right']) for (let seed = 1; seed <= 3; seed++) { const { m } = build(design([floor('harbor', { seed, harborSide })])), M = m.orientOf.m, T = m.houses.filter(h => h.tilt); assert.equal(T.length, M.houses.filter(h => h.tilt).length);
    for (const h of T) { assert.ok(m.openings.some(o => o.kind === 'door' && Math.abs(g.tiltSd(h.tilt, o.x, o.y) - 0.15) < 0.02), `${harborSide}/${seed}: door off its turned house`); const r = g.roofRect(h); assert.ok(r.x < h.tilt.cx && Math.abs(r.x + r.w / 2 - h.tilt.cx) < 1e-6); } }
  for (const type of ['harbor', 'city', 'village']) for (const condition of ['worn', 'siege', 'ruin']) for (let seed = 1; seed <= 2; seed++) { const { m, opt } = build(design([floor(type, { seed, condition })], { condition })); assert.equal(stuck(m, opt).length, 0, `${type}/${condition}/${seed}`); }
  for (const size of SIZES) for (const type of ['harbor', 'city', 'village']) for (let k = 1; k <= 2; k++) for (const below of [{ part: 'cellar', smugglers: 'random' }, { type: 'sewer' }]) buildAll(design([{ part: 'upper' }, {}, below].map((f, i) => floor(type, { seed: k * 10 + i, ...f })), { size, stairSeed: k })).forEach(({ m, opt }, i) => assert.equal(stuck(m, opt, true).length, 0, `${size}/${type}/${k}/${i}`));
});
test("smugglers' route: cave and pier, tunnel only or none", () => {
  const make = (seed, smugglers, size = 'm', harborSide = 'bottom') => buildAll(design([floor('harbor', { seed, housePlan: 'rows', harborSide }), { type: 'harbor', part: 'cellar', density: 5, seed: seed + 50, ...(smugglers ? { smugglers } : {}) }], { size, stairSeed: seed }))[1];
  let caves = 0; const seen = new Set();
  for (const size of SIZES) for (let seed = 1; seed <= 6; seed++) {
    const [old, cave, tunnel, none] = [null, 'cave', 'tunnel', 'none'].map(q => make(seed, q, size)), id = `${size}/${seed}`, has = ({ m }) => m.rooms.some(r => r.tkind === 'tunnel');
    assert.deepEqual([...old.m.grid], [...cave.m.grid], `${id}: older cellars changed`); caves += !!cave.m.seaCave;
    assert.ok(has(tunnel) && !tunnel.m.seaCave, `${id}: tunnel only`); assert.ok(!has(none) && !none.m.seaCave && !none.m.rooms.some(r => r.tkind === 'seacave'), `${id}: no route`);
    const secret = q => q.m.doors.filter(d => d.type === 'secret').length; assert.equal(secret(none), secret(tunnel) - 1, `${id}: secret door without a route`);
    for (const q of [cave, tunnel, none]) assert.equal(stuck(q.m, q.opt, true).length, 0, `${id}: cut-off rooms`);
    const r = make(seed, 'random', size); seen.add(has(r) ? r.m.seaCave ? 'cave' : 'tunnel' : 'none');
  }
  assert.ok(caves > 3, String(caves)); assert.equal(seen.size, 3); const turned = make(2, 'tunnel', 'm', 'left'); assert.equal(stuck(turned.m.orientOf.m, turned.opt, true).length, 0);
});
test('haphazard houses: random, old maps, defaults, map code and texts', async () => {
  for (const type of ['harbor', 'city']) {
    const seen = new Set(); for (let seed = 1; seed <= 20; seed++) seen.add(!!build(design([floor(type, { seed, housePlan: 'random' })], { size: 's' })).m.messy); assert.equal(seen.size, 2);
    const { housePlan, ...old } = floor(type, { seed: 3 }); const m = build(design([old])).m; assert.ok(!m.messy && !m.houses.some(h => h.tilt));
    assert.equal(A.defaultStack(type).floors.find(f => f.part === 'ground').housePlan, 'random');
    assert.equal((await decodeDesign(await encodeDesign(design([floor(type, { seed: 5 })])))).design.floors[0].housePlan, 'messy');
    for (const [l, w] of [['fi', /sikin sokin/i], ['en', /haphazardly/i]]) { const d = design([floor(type, { seed: 1 })]), { m, opt } = build(d); assert.match(describeFloor(m, opt, d, 0, translator(l), () => 'F').overview, w); }
  }
  assert.equal((await decodeDesign(await encodeDesign(design([{ type: 'harbor', part: 'cellar', seed: 5, smugglers: 'none' }])))).design.floors[0].smugglers, 'none');
});

test('haphazard villages: own setting, turned fences, defaults, old maps and texts', async () => {
  const seen = new Set(); let turned = 0;
  for (let seed = 1; seed <= 20; seed++) { const { m } = build(design([floor('village', { seed, villageHouses: 'random' })], { size: 's' })); seen.add(!!m.messy); }
  assert.equal(seen.size, 2);
  for (let seed = 1; seed <= 12; seed++) { const { m } = build(design([floor('village', { seed })]));
    for (const [x0, y0, x1, y1] of m.fences) { if (Math.abs(x0 - x1) > 0.01 && Math.abs(y0 - y1) > 0.01) turned++;
      for (let k = 0; k <= 20; k++) { const x = x0 + (x1 - x0) * k / 20, y = y0 + (y1 - y0) * k / 20; assert.ok(m.roadDist(x, y) > 0 && x > 0 && y > 0 && x < m.cols && y < m.rows, `${seed}: fence on a road`);
        for (const h of m.houses) assert.ok(h.tilt ? g.tiltSd(h.tilt, x, y) > -0.05 : !(x > h.x + 0.05 && x < h.x + h.w - 0.05 && y > h.y + 0.05 && y < h.y + h.h - 0.05), `${seed}: fence through a house`); } } }
  assert.ok(turned > 10, String(turned));
  // Villages saved by 1.6.0 carry housePlan, which must not change them.
  const old = { type: 'village', part: 'ground', density: 5, seed: 4 }, a = build(design([old])).m, b = build(design([{ ...old, housePlan: 'messy' }])).m; assert.deepEqual([...a.grid], [...b.grid]); assert.ok(!b.messy);
  assert.equal(A.defaultStack('village').floors.find(f => f.part === 'ground').villageHouses, 'random');
  assert.equal((await decodeDesign(await encodeDesign(design([floor('village', { seed: 5 })])))).design.floors[0].villageHouses, 'messy');
  for (const [l, w] of [['fi', /sikin sokin/i], ['en', /haphazardly/i]]) { const d = design([floor('village', { seed: 1 })]), { m, opt } = build(d); assert.match(describeFloor(m, opt, d, 0, translator(l), () => 'F').overview, w); }
});
