// Encounter sites: bridge ambush, ford, mountain pass and stone circle, with cover and up to three ruins.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, SIZES, design, build, buildAll, flood, translator, loadApp } from './helpers.mjs';
import { describeFloor } from '../scripts/describe.mjs';
const test = parallel(import.meta.url);
const make = (f, o = {}) => build(design([{ type: 'encounter', density: 5, encCover: true, encRuins: '3', ...f }], o)), at = (m, x, y) => Math.floor(y) * m.cols + Math.floor(x);
const BASE = { oasis: 'circle' };
for (const named of g.ENC_SITES) test(`encounter: ${named}`, () => {
  const encSite = BASE[named] ?? named;
  for (const size of SIZES) for (let seed = 1; seed <= 12; seed++) {
    const { m, opt } = make({ seed, encSite: named }, { size }), tag = `${size} ${seed}`, stones = m.features.filter(f => ['menhir', 'slab', 'boulder'].includes(f.kind));
    assert.equal(m.encSite, named); assert.equal(m.land, undefined, `${tag}: green unless chosen`); for (const terrain of seed === 1 ? ['marsh', 'mountain', 'desert'] : []) assert.equal(make({ seed, encSite: named }, { size, terrain }).m.land.terrain, terrain, `${tag}: follows the terrain`); if (named === 'oasis') assert.ok(m.stream?.lake, `${tag}: oasis has water`); assert.ok(m.encRuins.length >= 1 && m.encRuins.length <= 3, tag); assert.ok(m.features.some(f => f.kind === 'campfire') || size === 's', `${tag}: camp`);
    for (const f of [...stones, ...m.bushes]) { assert.equal(m.classify(f.x, f.y), 3, `${tag}: on open ground`); assert.ok(m.roadDist(f.x, f.y) > 0 && !m.wet?.[at(m, f.x, f.y)], `${tag}: off road and water`); }
    for (const t of m.trees) assert.equal(m.classify(t.x, t.y), 3, `${tag}: tree in rock`);
    const [x, y] = m.crossing ?? [0, 0];
    if (encSite === 'ambush') { assert.ok(m.roads.length && m.stream && !m.stream.lake); assert.ok(!m.wet[at(m, x, y)], `${tag}: bridge is dry`); }
    if (encSite === 'ford') assert.ok(m.wet[at(m, x, y)], `${tag}: ford is wet`);
    if (encSite === 'circle') assert.ok(stones.filter(f => f.kind === 'menhir').length >= 5, `${tag}: stones`);
    if (encSite === 'pass') {
      assert.equal(m.stream, null); assert.ok([...m.grid].filter(v => v === 0).length > m.grid.length * 0.2, `${tag}: cliffs`);
      // The road runs open from edge to edge, and every ruin can be reached from it
      const p = m.roads[0].pts.filter(([a, b]) => a > 0.5 && b > 0.5 && a < m.cols - 0.5 && b < m.rows - 0.5); for (const [a, b] of p) assert.equal(m.grid[at(m, a, b)], 3, `${tag}: road blocked`);
      const seen = flood(m, [p[0].map(Math.floor)], k => m.grid[k] === 1 || m.grid[k] === 3), has = k => !!seen[k]; for (const q of m.encRuins) assert.ok(has(at(m, q.x, q.y)), `${tag}: ruin cut off`);
    }
    const walls = g.foundryGeometry(m, opt, 100); const of = k => m.features.filter(f => f.kind === k), props = m.features.filter(f => f.prop);
    assert.equal(walls.filter(w => w.type === 'bush').length, m.bushes.length * 6 + of('mound').length * 16 + (m.webs?.length ?? 0) + (m.fall ? 1 : 0));
    for (const f of props) { assert.equal(m.classify(f.x, f.y), 3, `${tag}: ${f.kind} on open ground`); assert.ok(!m.wet?.[at(m, f.x, f.y)], `${tag}: ${f.kind} dry`); assert.ok(!m.trees.some(t => Math.hypot(t.x - f.x, t.y - f.y) < f.r), `${tag}: tree in ${f.kind}`); if (f.kind !== 'wagon') assert.ok(m.roadDist(f.x, f.y) > 0, `${tag}: ${f.kind} off the road`); }
    for (const [k, a] of props.entries()) for (const b of props.slice(k + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > Math.max(a.r, b.r), `${tag}: ${a.kind} on ${b.kind}`);
    if (encSite === 'tents') assert.ok(of('tent').length + of('pavilion').length >= 3 && of('campfire').length === 1, `${tag}: tents`);
    if (encSite === 'crossroads') assert.ok(m.roads.length === 2 && of('signpost').length === 1, `${tag}: signpost`);
    if (encSite === 'caravan') assert.ok(of('wagon').filter(f => !f.wreck).length >= 2 && of('crate').length >= 2, `${tag}: wagons`);
    if (encSite === 'barrows') assert.ok(of('mound').length >= 2, `${tag}: mounds`);
  }
});
test('encounters saved earlier are unchanged, new ones draw every site', async () => {
  const { m } = build(design([{ type: 'encounter', density: 5, seed: 7 }])); assert.equal(m.encSite, null); assert.equal(m.bushes.length, 0); assert.equal(m.encRuins.length, 1); assert.ok(!m.features.some(f => f.r));
  const seen = new Set(), n = new Set(); for (let seed = 1; seed <= 120; seed++) { const q = make({ seed, encSite: 'random', encRuins: 'random', encMore: 2 }, { size: 'l' }).m; seen.add(q.encSite); n.add(q.encRuins.length); }
  assert.equal(seen.size, g.ENC_SITES.length + 1); assert.equal(n.size, 3);
  const f = (await loadApp()).newFloor(1, { type: 'encounter' }); assert.deepEqual([f.encSite, f.encRuins, f.encCover], ['random', 'random', true]);
});
test('sites work with stairs below, every season and the journal', () => {
  for (const encSite of g.ENC_SITES) for (const terrain of g.TERRAINS) {
    const d = design([{ type: 'encounter', seed: 3, encSite, encCover: true, encRuins: '2', inhabitants: 'orcs' }, { type: 'cave', seed: 4 }], { terrain, season: 'winter', tokens: true, traps: 'many' }), all = buildAll(d); assert.ok(all[0].m.stairs.length);
    for (const l of ['fi', 'en']) { const s = describeFloor(all[0].m, all[0].opt, d, 0, translator(l), () => 'F').overview; assert.doesNotMatch(s, /STONEQUILL|undefined/); assert.match(s, l === 'fi' ? /sillalla|ahlaamo|uoristosola|ivikehä|telttaleiri|tienristeys|karavaani|hautakumpu|kanjoni|keidas|rotko|jyrkänne|luolan suu|taistelukenttä|pyhä lehto|laivanhylky|hirttopaikka|peltoja|hämähäkinverkkoja|pitkospuut|vesiputous|lautta/i : /grove|shipwreck|execution|farm fields|spider|chasm|cliff|cave mouth|battlefield|bridge|ford|pass|circle|tent camp|crossroads|caravan|mounds|canyon|oasis|boardwalks|waterfall|ferry/i); }
    for (const s of all[0].m.start.folk) for (const [x, y] of s.cells) { assert.ok(all[0].m.grid[at(all[0].m, x, y)] !== 0); assert.ok(!all[0].m.features.some(f => f.prop && Math.hypot(f.x - x, f.y - y) < f.r), `${encSite}: someone inside a prop`); }
  }
});
test('encounter: desert sites saved earlier open as the pass and the ford', () => {
  for (const [old, now] of [['canyon', 'pass'], ['wadi', 'ford']]) { assert.equal(g.encSiteChoice({ encSite: old }), now); assert.equal(make({ seed: 2, encSite: old }).m.encSite, now); }
});
test('encounter: random terrain by default, a chosen one is kept', async () => {
  const { defaultTerrain: f } = await loadApp(); assert.deepEqual([f('encounter'), f('castle'), f('encounter', 'castle', 'desert'), f('castle', 'encounter', 'random'), f('castle', 'encounter', 'marsh')], [{ terrain: 'random' }, {}, {}, { terrain: 'green' }, {}]);
});
