// Roadside inn: every layout has an inn with its floors, and a token can walk into every room of every building.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build, buildAll, stairMismatch, SIZES } from './helpers.mjs';
import { stuck } from './walk.mjs';

const free = (m, opt, at, own) => { const bad = stuck(m, opt, own); assert.equal(bad.length, 0, `${at}: cut off at ${bad.map(r => `${r.x},${r.y}`).join('; ')}`); };
for (const innShape of Object.keys(g.INN_SHAPES)) test(`${innShape}: inn, yard and floors`, () => {
  for (const size of SIZES) for (const tavernShape of ['wide', 'narrow']) for (let seed = 1; seed <= 5; seed++) {
    const at = `${size}/${tavernShape}/${seed}`, d = design([{ type: 'inn', part: 'upper', seed: seed + 20 }, { type: 'inn', part: 'ground', seed, innShape, density: 5 }, { type: 'inn', part: 'cellar', seed: seed + 30 }], { size, tavernShape, stairSeed: seed, direction: 'down' }), all = buildAll(d), { m, opt } = all[1];
    assert.ok(m.houses.some(h => h.tavern), `${at}: no inn`); assert.ok(m.houses.some(h => h.out === 'stable'), `${at}: no stable`); assert.ok(m.features.some(f => f.kind === 'wagon'), `${at}: no wagon`);
    assert.ok(m.labels.some(l => l.kind === 'stable') && m.labels.some(l => l.kind === 'taproom'), `${at}: rooms`);
    assert.equal(m.openings.some(o => o.kind === 'gate'), innShape === 'court', `${at}: gate`);
    for (const f of m.features) if (f.prop) assert.equal(m.grid[Math.floor(f.y) * m.cols + Math.floor(f.x)], 3, `${at}: ${f.kind} in a building`);
    for (const t of m.trees) assert.ok(m.roadDist(t.x, t.y) > 0, `${at}: tree on the road`);
    assert.deepEqual(stairMismatch(d, all.map(f => f.m)), [], at); all.forEach((f, i) => free(f.m, f.opt, `${at} floor ${i}`, i !== 1));
  }
});
test('random gives every yard, density 0 leaves only the inn', () => {
  const seen = new Set(); for (let seed = 1; seed <= 40; seed++) seen.add(build(design([{ type: 'inn', part: 'ground', seed }], { size: 's' })).m.inn); assert.deepEqual([...seen].sort(), Object.keys(g.INN_SHAPES).sort());
  for (let seed = 1; seed <= 8; seed++) assert.equal(build(design([{ type: 'inn', part: 'ground', seed, density: 0 }])).m.houses.length, 1);
});
