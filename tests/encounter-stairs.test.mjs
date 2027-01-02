// Encounter stairs: down from the cave or the ruin, up inside the ruined tower. Adding floors does not move the map, and old maps stay as they were.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, design, buildAll, build, loadApp } from './helpers.mjs';
import { parts } from './walk.mjs';

const test = parallel(import.meta.url);
const enc = (seed, encSite, f = {}) => ({ type: 'encounter', seed, encSite, encCover: true, encMore: 2, caveStairs: true, ...f }), at = (m, s) => Math.floor(s.y + s.h / 2 - 0.01) * m.cols + Math.floor(s.x + s.w / 2 - 0.01);
const mainOf = p => { const n = {}; for (const v of p) if (v >= 0) n[v] = (n[v] ?? 0) + 1; return +Object.entries(n).sort((a, b) => b[1] - a[1])[0][0]; }, mid = s => [s.x + s.w / 2, s.y + s.h / 2];
const walk = (B, main, tag) => B.forEach(({ m, opt }, i) => { const p = parts(m, opt), big = mainOf(p); for (const s of m.stairs) { if (i === main) assert.equal(p[at(m, s)], big, `${tag}: stairs cut off`); else assert.ok(p[at(m, s)] >= 0, tag); assert.ok(!m.wet?.[at(m, s)], `${tag}: wet`); } });
const shared = (B, tag) => { for (let l = 0; l + 1 < B.length; l++) { const a = B.slice(l, l + 2).map(b => b.m.stairs.filter(s => s.link === l).map(s => `${s.x},${s.y},${s.w}`).sort().join()); assert.ok(a[0], `${tag}: no stairs`); assert.equal(a[0], a[1], tag); } };
for (const site of ['lair', 'falls']) for (const size of ['s', 'm', 'l']) test(`stairs down start in the cave, and in the tower with two: ${site} ${size}`, () => {
  for (const below of ['dungeon', 'cave', 'mine']) for (const n of [1, 2]) for (let seed = 1; seed <= (size === 'l' ? 2 : 5); seed++) for (const direction of ['down', 'up']) {
    const fl = [enc(seed, site), { type: below, seed: seed + 9 }]; if (direction === 'up') fl.reverse(); const main = direction === 'up' ? 1 : 0, B = buildAll(design(fl, { size, stairSeed: seed * 7, stairsPerLink: n, direction, main })), m = B[main].m, tag = `${below} ${n} ${seed} ${direction}`;
    assert.equal(m.stairs.length, n, tag); assert.ok(m.stairs.some(s => m.encCave.cave(...mid(s)) < 0), `${tag}: cave`); if (n === 2) assert.ok(m.stairs.some(s => m.classify(...mid(s)) === 1), `${tag}: ruin`); assert.ok(m.stairs.every(s => s.goes === 'down')); shared(B, tag); walk(B, main, tag);
  }
});
test('a ruined tower has an upper floor in the same place, in every site', () => {
  for (const encSite of ['none', ...g.ENC_SITES]) for (let seed = 1; seed <= 3; seed++) for (const size of ['s', 'm']) {
    const fl = [{ type: 'tower', seed: seed + 3, condition: 'ruin' }, enc(seed, encSite), { type: 'dungeon', seed: seed + 9 }], B = buildAll(design(fl, { size, stairSeed: seed, main: 1 })), T = B[0].m.tower, m = B[1].m, tag = `${encSite} ${seed} ${size}`;
    assert.ok(m.encRuins.some(q => q.round && q.x === T.cx && q.y === T.cy && q.ri === T.ri), `${tag}: same tower`); const up = m.stairs.filter(s => s.goes === 'up'); assert.equal(up.length, 1, tag); assert.ok(Math.hypot(mid(up[0])[0] - T.cx, mid(up[0])[1] - T.cy) < T.ri - 1, tag); shared(B, tag); walk(B, 1, tag);
  }
});
test('adding a floor leaves the ground as it was', () => {
  for (const encSite of ['lair', 'falls', 'clearing', 'ferry', 'pass']) for (let seed = 1; seed <= 6; seed++) { const a = build(design([enc(seed, encSite)])).m, b = buildAll(design([enc(seed, encSite), { type: 'dungeon', seed: 5 }], { stairSeed: seed }))[0].m;
    assert.deepEqual(b.encRuins, a.encRuins); assert.deepEqual(b.roads, a.roads); assert.deepEqual(b.stream?.pts, a.stream?.pts); assert.deepEqual(b.encCave?.chambers, a.encCave?.chambers); }
});
test('maps saved before keep their stairs outdoors', () => { let out = 0; for (let seed = 1; seed <= 12; seed++) { const m = buildAll(design([enc(seed, 'lair', { caveStairs: undefined }), { type: 'dungeon', seed: 5 }], { stairSeed: seed }))[0].m; out += m.stairs.every(s => m.classify(...mid(s)) === 3); } assert.equal(out, 12); });
