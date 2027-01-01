// Sewers: every shape, size and density can be walked from the stairs to every room with dry feet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build, buildAll, SIZES } from './helpers.mjs';
import { stuck } from './walk.mjs';

const make = (f, o) => build(design([{ type: 'sewer', loops: 1, density: 5, ...f }], o));
function dryReach(m) {
  const C = m.cols, s = m.stairs[0], q = [s.y * C + s.x], seen = new Set(q);
  for (const k of q) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = k % C + dx, y = Math.floor(k / C) + dy, n = y * C + x; if (x < 0 || y < 0 || x >= C || y >= m.rows || seen.has(n) || m.grid[n] !== 1 || m.wet[n]) continue; seen.add(n); q.push(n); }
  return seen;
}
const check = (m, opt, at) => {
  const dry = dryReach(m);
  for (const l of m.labels) assert.ok(dry.has(l.anchor[1] * m.cols + l.anchor[0]), `${at}: room ${l.text} only through water`);
  for (const s of m.stairs) assert.ok(dry.has(s.y * m.cols + s.x), `${at}: stairs only through water`);
  assert.equal(stuck(m, opt).length, 0, `${at}: cut-off rooms`);
};
for (const sewerShape of Object.keys(g.SEWER_SHAPES)) test(`${sewerShape}: dry feet everywhere, alone and with other floors`, () => {
  for (const size of SIZES) for (const density of [0, 2, 5]) for (let seed = 1; seed <= 8; seed++) {
    const at = `${size}/${density}/${seed}`, { m, opt } = make({ sewerShape, density, seed }, { size });
    assert.ok(m.stairs.length, `${at}: no stairs`); assert.ok(m.wet.includes(1), `${at}: no water`); check(m, opt, at);
    if (density === 5) assert.equal(m.doors.filter(d => d.type === 'secret').length, 1, `${at}: no hideout`);
    for (const f of m.furniture) for (let j = f.y; j < f.y + f.h; j++) for (let i = f.x; i < f.x + f.w; i++) assert.ok(!m.wet[j * m.cols + i], `${at}: furniture in water`);
    if (seed > 4) continue;
    buildAll(design([{ type: 'dungeon', seed }, { type: 'sewer', seed, density, sewerShape }, { type: 'dungeon', seed: seed + 9 }], { size, stairSeed: seed, stairsPerLink: 2 })).forEach((f, i) => { if (i === 1) check(f.m, f.opt, `${at} in a stack`); });
  }
});
test('random gives every shape, density adds rooms, grates can be seen through', () => {
  const seen = new Set(); let grates = 0; for (let seed = 1; seed <= 40; seed++) { const { m, opt } = make({ seed }, { size: 's' }); seen.add(m.sewer.shape); grates += g.foundryGeometry(m, opt, 100).filter(w => w.type === 'grate').length; }
  assert.deepEqual([...seen].sort(), Object.keys(g.SEWER_SHAPES).sort()); assert.ok(grates > 20);
  const n = density => { let s = 0; for (let seed = 1; seed <= 12; seed++) s += make({ sewerShape: 'main', density, seed }).m.labels.length; return s; };
  assert.ok(n(0) < n(1.5) && n(1.5) < n(3.5));
});
