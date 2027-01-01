import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, SIZES, FLOOR, design, build, buildAll, stairMismatch, inWall, flood } from './helpers.mjs';

const TAVERN = ['village', 'harbor', 'city', 'mansion', 'castle', 'inn'];
const ground = t => TAVERN.includes(t) ? { part: 'ground' } : {};

test('density 0 leaves one building', () => {
  for (const type of ['village', 'harbor', 'city', 'mansion', 'inn', 'camp']) for (let k = 0; k < 6; k++) {
    const { m } = build(design([{ type, ...ground(type), density: 0, seed: 500 + k }]));
    assert.equal((m.houses ?? m.huts).length, 1, `${type}/${k}`);
  }
});

test('furniture stays out of walls in towers of every shape', () => {
  for (const towerShape of ['round', 'oval', 'square', 'oct', 'tri', 'twin']) for (const size of SIZES) for (let k = 1; k <= 6; k++) {
    const { m } = build(design([{ type: 'tower', towerShape, seed: 100 + k }], { size }));
    for (const f of m.furniture ?? []) assert.ok(!inWall(m, f, 0.1), `${towerShape} ${size} ${k}: ${f.t} in wall`);
  }
});

for (const type of ['mansion', 'castle', 'inn']) test(`${type}: attic, upper floor, ground floor and cellar fit together`, () => {
  for (const size of SIZES) for (let k = 1; k <= 8; k++) {
    const d = design(['attic', 'upper', 'ground', 'cellar'].map((part, i) => ({ type, part, seed: 5 + 2 * i + k })), { size, stairSeed: 500 + k * 13 });
    const maps = buildAll(d).map(f => f.m);
    assert.ok(maps[2].houses.some(h => h.tavern), `${size}/${k}: main building missing`);
    assert.deepEqual(stairMismatch(d, maps), [], `${size}/${k}`);
  }
});

test('castle: the wall walk can be reached from the upper floor', () => {
  for (const size of SIZES) for (let k = 0; k < 10; k++) {
    const d = design(['upper', 'ground', 'cellar'].map((part, i) => ({ type: 'castle', part, seed: k + i })), { size, stairSeed: 500 + k, main: 1 });
    const { m, opt } = build(d, 0), T = opt.castle.tav;
    const seen = flood(m, m.stairs.filter(s => !s.wallTower).map(s => [s.x, s.y]), i => m.grid[i] === FLOOR || m.grid[i] === 3);
    const out = seen.some((v, i) => { const x = i % m.cols, y = (i / m.cols) | 0; return v && !(x >= T.x - 1 && x < T.x + T.w + 1 && y >= T.y - 1 && y < T.y + T.h + 1); });
    assert.ok(out, `${size}/${k}`);
  }
});

test('castle moat: water, a drawbridge and no trees in it', () => {
  let moats = 0;
  for (const size of ['m', 'l']) for (let k = 0; k < 10; k++) {
    const { m } = build(design([{ type: 'castle', part: 'ground', moat: 'moat', seed: k + 1 }], { size }));
    if (!m.moat) continue;
    moats++;
    assert.ok(m.wet.some(Boolean), 'no water region');
    assert.ok(!m.trees.some(t => m.streamDist(t.x, t.y) < t.r * 0.5), 'tree in the moat');
    const crosses = m.roads[0].pts.some(([x, y], i, p) => i && Array.from({ length: 21 }, (_, q) => q / 20).some(t => m.streamDist(p[i - 1][0] + (x - p[i - 1][0]) * t, p[i - 1][1] + (y - p[i - 1][1]) * t) < 0));
    assert.ok(crosses, 'road does not cross the moat');
  }
  assert.ok(moats >= 18, `only ${moats} of 20 castles got a moat`);
});

test('camp: huts have complete walls', () => {
  for (const size of SIZES) for (const density of [1, 5]) for (let k = 1; k <= 8; k++) {
    const { m } = build(design([{ type: 'camp', density, seed: 500 + k }], { size }));
    for (const r of m.rooms.filter(r => r.shape === 'hut')) {
      const n = r.cells.length, cx = r.cells.reduce((a, c) => a + c[0] + 0.5, 0) / n, cy = r.cells.reduce((a, c) => a + c[1] + 0.5, 0) / n;
      const rad = Math.max(...r.cells.map(c => Math.hypot(c[0] + 0.5 - cx, c[1] + 0.5 - cy)));
      let gaps = 0;
      for (let a = 0; a < 64; a++) {
        const nx = Math.cos(a / 64 * 2 * Math.PI), ny = Math.sin(a / 64 * 2 * Math.PI); let hit = false;
        for (let t = 0.5; t < rad + 2.5 && !hit; t += 0.05) { const v = m.classify(cx + nx * t, cy + ny * t); if (v === 4) hit = true; else if (v === 3) break; }
        const x = cx + nx * (rad + 0.6), y = cy + ny * (rad + 0.6);
        if (!hit && !m.openings.some(o => Math.hypot(o.x - x, o.y - y) < o.hw + 1.2)) gaps++;
      }
      assert.ok(gaps <= 2, `${size}/${density}/${k}: hut wall has a gap`);
    }
  }
});

test('encounter: switches add and remove their elements', () => {
  for (const size of SIZES) for (let k = 0; k < 16; k++) {
    const on = { encRoad: !!(k & 1), encRuin: !!(k & 2), encCamp: !!(k & 4), encForest: !!(k & 8), encWater: ['none', 'river'][k % 2] };
    const { m } = build(design([{ type: 'encounter', density: 5, seed: 100 + k, ...on }], { size })), at = `${size}/${k}`;
    assert.equal(m.roads.length > 0, on.encRoad, `road ${at}`);
    assert.equal(!!m.encRuin, on.encRuin, `ruin ${at}`);
    if (!on.encCamp) assert.ok(!m.features.some(f => f.kind === 'campfire'), `campfire ${at}`);
    assert.equal(!!m.stream, on.encWater === 'river', `river ${at}`);
    assert.equal(m.trees.length > 20, on.encForest, `forest ${at}`);
    assert.ok(!m.trees.some(t => m.roadDist(t.x, t.y) < 0 || (m.stream && m.streamDist(t.x, t.y) < 0)), `tree on road or in water ${at}`);
  }
});

test('encounter: a small map always gets its ruin', () => {
  for (let k = 0; k < 60; k++) assert.ok(build(design([{ type: 'encounter', density: 5, seed: 100 + k }], { size: 's' })).m.encRuin, `seed ${100 + k}`);
});

test('tree trunks become walls only when the option is on', () => {
  const count = treeWalls => { const { m, opt } = build(design([{ type: 'encounter', density: 5, seed: 101 }], { treeWalls })); return g.foundryGeometry(m, opt, 100).length; };
  assert.ok(count(true) > count(false) + 500);
});
