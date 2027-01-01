// Mines: every stope, tunnel face and room can be walked to with straight token moves through Foundry's walls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build, buildAll, SIZES } from './helpers.mjs';
import { stuck } from './walk.mjs';

const make = (f, o) => build(design([{ type: 'mine', loops: 1, density: 5, ...f }], o));
// Stopes are open rock without a room of their own, so their middles are checked as small rooms
const check = (m, opt, at) => {
  const C = m.cols, spots = m.labels.filter(l => m.room[l.anchor[1] * C + l.anchor[0]] < 0).map(l => { const [x, y] = l.anchor, cells = []; for (let j = y - 1; j <= y + 1; j++) for (let i = x - 1; i <= x + 1; i++) if (m.grid[j * C + i] === 2) cells.push([i, j]); return { x, y, w: 1, h: 1, cells }; });
  if (m.entrance) spots.push({ x: m.entrance[0], y: m.entrance[1], w: 1, h: 1, cells: [m.entrance, m.entrance, m.entrance] });
  const bad = stuck({ ...m, rooms: [...m.rooms, ...spots] }, opt); assert.equal(bad.length, 0, `${at}: cut off at ${bad.map(r => `${r.x},${r.y}`).join('; ')}`);
};
for (const mineShape of Object.keys(g.MINE_SHAPES)) test(`${mineShape}: every working can be reached, alone and with other floors`, () => {
  for (const size of SIZES) for (const density of [0, 2.5, 5]) for (let seed = 1; seed <= 6; seed++) {
    const at = `${size}/${density}/${seed}`, { m, opt } = make({ mineShape, density, seed }, { size });
    assert.ok(m.entrance, `${at}: no mouth`); assert.ok(m.labels.some(l => m.room[l.anchor[1] * m.cols + l.anchor[0]] < 0), `${at}: no workings`); assert.ok(m.ore.length && m.rails.length, `${at}: no ore or rails`);
    check(m, opt, at);
    for (const v of m.ore) for (const [x, y] of v) assert.equal(m.grid[Math.floor(y) * m.cols + Math.floor(x)], 0, `${at}: ore outside rock`);
    for (const f of m.furniture) if (f.t === 'minecart') assert.ok(m.grid[Math.floor(f.y + 0.5) * m.cols + Math.floor(f.x + 0.5)] === 2, `${at}: cart in rock`);
    if (seed > 3) continue;
    buildAll(design([{ type: 'dungeon', seed }, { type: 'mine', seed, density, mineShape }, { type: 'mine', seed: seed + 9 }], { size, stairSeed: seed, stairsPerLink: 2 })).forEach((f, i) => { if (i) check(f.m, f.opt, `${at} floor ${i}`); });
  }
});
test('random gives every layout and ore, density adds workings', () => {
  const shapes = new Set(), ores = new Set(); for (let seed = 1; seed <= 60; seed++) { const { m } = make({ seed }, { size: 's' }); shapes.add(m.mine.shape); ores.add(m.mine.ore); }
  assert.deepEqual([...shapes].sort(), Object.keys(g.MINE_SHAPES).sort()); assert.deepEqual([...ores].sort(), Object.keys(g.MINE_ORES).sort());
  const n = density => { let s = 0; for (let seed = 1; seed <= 12; seed++) s += make({ mineShape: 'drift', density, seed }).m.labels.length; return s; };
  assert.ok(n(0) < n(1.5) && n(1.5) < n(3.5) && n(3.5) < n(5));
});
test('the entrance choice works on every floor', () => {
  for (const mineShape of Object.keys(g.MINE_SHAPES)) for (const size of SIZES) for (let seed = 1; seed <= 4; seed++) {
    const at = `${mineShape}/${size}/${seed}`, shut = make({ mineShape, seed, access: 'none' }, { size }); assert.equal(shut.m.entrance, null, at); assert.ok(shut.m.stairs.length, `${at}: no way in at all`); check(shut.m, shut.opt, `${at} shut`);
    const stack = (a, b) => buildAll(design([{ type: 'mine', seed, mineShape, access: a }, { type: 'mine', seed: seed + 5, access: b }], { size, stairSeed: seed }));
    assert.deepEqual(stack(undefined, undefined).map(f => !!f.m.entrance), [true, false], at);
    const both = stack('none', 'edge'); assert.deepEqual(both.map(f => !!f.m.entrance), [false, true], at); both.forEach((f, i) => check(f.m, f.opt, `${at} floor ${i}`));
  }
});
