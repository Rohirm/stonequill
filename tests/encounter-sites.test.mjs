// Chasm, cliff, cave mouth and battlefield: what blocks the way, and that a token can still get everywhere.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, SIZES, design, build, buildAll } from './helpers.mjs';
import { parts } from './walk.mjs';
const test = parallel(import.meta.url);
const make = (encSite, seed, size, o = {}) => build(design([{ type: 'encounter', density: 5, encCover: true, encRuins: '2', encSite, seed, ...o }], { size }));
const at = (m, x, y) => Math.floor(y) * m.cols + Math.floor(x), inMap = (m, [x, y]) => x > 1 && y > 1 && x < m.cols - 1 && y < m.rows - 1;
for (const size of SIZES) test(`${size}: every part of the new sites can be walked to`, () => {
  for (let seed = 1; seed <= (size === 'l' ? 6 : 16); seed++) for (const site of ['chasm', 'cliff', 'lair', 'battlefield']) for (const encRoad of site === 'chasm' ? [true] : [true, false]) {
    const { m, opt } = make(site, seed, size, { encRoad }), tag = `${site} ${size} ${seed} ${encRoad}`, comp = parts(m, opt), walls = g.foundryGeometry(m, opt, 100); assert.equal(m.roads.length > 0, encRoad, tag);
    const n = {}; for (const c of comp) if (c >= 0) n[c] = (n[c] ?? 0) + 1; const main = +Object.entries(n).sort((a, b) => b[1] - a[1])[0][0];
    if (encRoad) for (const r of [m.roads[0].pts.filter(p => inMap(m, p))]) for (const p of [r[0], r.at(-1)]) assert.equal(comp[at(m, ...p)], main, `${tag}: the road goes through`);
    if (m.drop) { const sides = [0, 0]; for (let k = 0; k < comp.length; k++) if (comp[k] === main) sides[m.drop.high(k % m.cols + 0.5, Math.floor(k / m.cols) + 0.5) ? 1 : 0]++;
      assert.ok(Math.min(...sides) > comp.length * 0.1, `${tag}: both sides ${sides}`); assert.ok(walls.some(w => w.type === 'rail'), tag); assert.ok([...m.grid].filter(v => v === 5).length > 15, tag);
      for (const t of [...m.trees, ...m.bushes]) assert.ok(m.drop.f(t.x, t.y) > 0, `${tag}: nothing grows in the drop`); if (site === 'cliff') assert.ok(m.drop.gaps.length >= 2, tag); }
    if (site === 'lair') { for (const c of m.encCave.chambers) { assert.equal(m.grid[at(m, c.x, c.y)], 2, `${tag}: chamber`); assert.equal(comp[at(m, c.x, c.y)], main, `${tag}: chamber reached`); } assert.ok(m.furniture.some(f => f.t === 'chest') && m.furniture.every(f => m.grid[at(m, f.x + f.w / 2, f.y + f.h / 2)] === 2), tag); }
    if (site === 'battlefield') { const of = k => m.features.filter(f => f.kind === k).length; assert.ok(of('wagon') >= 1 && of('barricade') >= 2 && m.debris.length >= 30, `${tag}: ${of('wagon')} ${of('barricade')} ${m.debris.length}`); }
    for (const q of m.encRuins) assert.equal(comp[at(m, q.x, q.y)], main, `${tag}: ruin reached`);
  }
});
test('stairs from a cave below open onto the same ground, and the cave is dark by day', () => {
  for (const encSite of ['chasm', 'cliff', 'lair', 'battlefield']) for (let seed = 1; seed <= 6; seed++) {
    const d = design([{ type: 'encounter', seed, encSite, encCover: true, inhabitants: 'orcs' }, { type: 'cave', seed: seed + 50 }], { stairSeed: seed, tokens: true, traps: 'many', treasure: true }), all = buildAll(d), { m, opt } = all[0], comp = parts(m, opt), n = {};
    for (const c of comp) if (c >= 0) n[c] = (n[c] ?? 0) + 1; const main = +Object.entries(n).sort((a, b) => b[1] - a[1])[0][0];
    for (const s of m.stairs) assert.equal(comp[at(m, s.x, s.y)], main, `${encSite} ${seed}: stairs`); for (const s of m.start.folk) for (const [x, y] of s.cells) assert.equal(comp[at(m, x, y)], main, `${encSite} ${seed}: folk`);
    const dark = g.foundryScene(all.map(f => ({ ...f, src: 'x' })), d, 100).regions.filter(r => r.behaviors[0].type === 'adjustDarknessLevel'); assert.equal(dark.length, encSite === 'lair' ? 1 : 0, encSite);
    if (encSite === 'lair') assert.equal(m.bands[0].band, 'cave');
  }
});
