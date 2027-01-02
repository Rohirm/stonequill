// Sacred grove, shipwreck, gallows, farm fields and spider wood: the main piece is always there, and a token can get everywhere.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, SIZES, design, build, buildAll, loadApp } from './helpers.mjs';
import { parts } from './walk.mjs';
const test = parallel(import.meta.url);
const NEW = ['grove', 'wreck', 'gallows', 'farm', 'spiders'];
const make = (encSite, seed, size, o = {}) => build(design([{ type: 'encounter', density: 5, encCover: true, encRuins: '2', encSite, seed, ...o }], { size })), at = (m, x, y) => Math.floor(y) * m.cols + Math.floor(x);
const mainOf = comp => { const n = {}; for (const c of comp) if (c >= 0) n[c] = (n[c] ?? 0) + 1; return +Object.entries(n).sort((a, b) => b[1] - a[1])[0][0]; };
for (const size of SIZES) for (const site of NEW) test(`${site} ${size}`, () => {
  for (let seed = 1; seed <= (size === 'l' ? 6 : 18); seed++) for (const encRoad of [true, false]) {
    const { m, opt } = make(site, seed, size, { encRoad }), tag = `${seed} ${encRoad}`, comp = parts(m, opt), main = mainOf(comp), of = k => m.features.filter(f => f.kind === k), deb = k => (m.debris ?? []).filter(q => q.t === k), ok = (x, y, t) => assert.equal(comp[at(m, x, y)], main, `${tag}: ${t} reached`);
    assert.equal(m.roads.length > 0, encRoad, tag); for (const q of m.encRuins) ok(q.x, q.y, 'ruin');
    if (site === 'grove') { const [x, y, r] = m.grove, big = m.trees.filter(t => t.big); assert.equal(big.length, 1, tag); assert.ok(of('slab').length === 1, tag); let n = 0; // every cell inside, apart from those touching the altar or a trunk
      const solid = [...of('slab').map(f => [f.x, f.y, f.r]), ...m.trees.map(t => [t.x, t.y, t.big ? 0.75 : 0.3])];
      for (let j = Math.ceil(y - r); j < y + r - 1; j++) for (let i = Math.ceil(x - r); i < x + r - 1; i++) if (Math.hypot(i + 0.5 - x, j + 0.5 - y) < r && !solid.some(([a, b, q]) => Math.hypot(a - i - 0.5, b - j - 0.5) < q + 0.75)) { ok(i + 0.5, j + 0.5, 'grove'); n++; } assert.ok(n > 15, `${tag}: room in the grove ${n}`); for (const q of m.encRuins) assert.ok(Math.hypot(q.x - x, q.y - y) > q.ext + r, `${tag}: ruin in the grove`); }
    if (site === 'wreck') { assert.ok(m.stream.shore && of('bow').length === 1 && of('stern').length === 1, tag); for (const f of [...of('bow'), ...of('stern')]) ok(f.x, f.y, f.kind);
      const wet = m.wet.reduce((a, v) => a + v, 0) / m.wet.length; assert.ok(wet > 0.08 && wet < 0.4, `${tag}: water ${wet}`); for (const r of m.roads) for (const [x, y] of r.pts) assert.ok(m.streamDist(x, y) > 1, `${tag}: road in the water`); }
    if (site === 'gallows') { const [f] = of('gallows'); assert.ok(f && of('gallows').length === 1, tag); ok(f.x + Math.cos(f.a) * 2.6, f.y + Math.sin(f.a) * 2.6, 'steps'); assert.ok(deb('grave').length >= 2 && m.trees.some(t => t.dead && t.look === 'bare'), `${tag}: graves and tree`); }
    if (site === 'farm') { assert.ok(m.fields.length >= 1 && m.fences.length === 5 && deb('scarecrow').length === 1, tag); for (const f of m.fields) ok(f.x + f.w / 2, f.y + f.h / 2, 'field'); assert.ok(of('haystack').length >= 1, tag);
      for (const t of [...m.trees, ...m.bushes, ...m.features.filter(f => f.prop || f.kind === 'campfire')]) assert.ok(!m.fields.some(f => t.x > f.x && t.x < f.x + f.w && t.y > f.y && t.y < f.y + f.h), `${tag}: ${t.kind ?? 'plant'} in the field`); }
    if (site === 'spiders') { assert.ok(m.webs.length >= 6, `${tag}: ${m.webs.length} webs`); assert.ok(of('cocoon').length >= 2, tag); assert.equal(g.foundryGeometry(m, opt, 100).filter(w => w.type === 'bush').length, m.webs.length + m.bushes.length * 6); }
  }
});
test('spider wood has webs without the forest option and in every terrain', () => {
  for (const terrain of g.TERRAINS) for (const density of [1, 5]) { const { m } = build(design([{ type: 'encounter', density, encForest: false, encSite: 'spiders', seed: 4 }], { terrain })); assert.ok(m.webs.length >= 2, `${terrain} ${density}`); for (const w of m.webs) assert.ok(m.trees.includes(w.a) && m.trees.includes(w.b), `${terrain}: web without its tree`); }
});
test('stairs below and every starting situation leave people on open ground', () => {
  for (const encSite of NEW) for (const encSetup of ['none', ...g.ENC_SETUPS]) for (let seed = 1; seed <= 3; seed++) {
    const d = design([{ type: 'encounter', seed, encSite, encSetup, encCover: true, inhabitants: 'orcs' }, { type: 'cave', seed: seed + 50 }], { stairSeed: seed, tokens: true }), { m, opt } = buildAll(d)[0], comp = parts(m, opt), main = mainOf(comp), tag = `${encSite} ${encSetup} ${seed}`;
    assert.ok(m.stairs.length, tag); for (const s of m.stairs) { assert.equal(comp[at(m, s.x, s.y)], main, `${tag}: stairs`); assert.ok(!m.wet?.[at(m, s.x, s.y)], `${tag}: stairs in water`); }
    for (const s of m.start.folk) for (const [x, y] of s.cells) assert.equal(comp[at(m, x, y)], main, `${tag}: folk`);
  }
});
test('random keeps old maps and draws the new sites for new ones', async () => {
  const seen = [new Set(), new Set()]; for (let seed = 1; seed <= 150; seed++) { seen[0].add(make('random', seed, 's').m.encSite); seen[1].add(make('random', seed, 's', { encMore: 2 }).m.encSite); }
  assert.equal(seen[1].size, g.ENC_SITES.length + 1); for (const s of NEW) assert.ok(!seen[0].has(s), s);
  const A = await loadApp(); assert.equal(A.newFloor(1, { type: 'encounter' }).encMore, 2);
  // A scene saved by 1.2.0 (no hideFoes) keeps the site it had: one of that version's nine
  const nine = ['none', 'ambush', 'ford', 'pass', 'circle', 'tents', 'crossroads', 'caravan', 'barrows', 'oasis'], got = new Set();
  for (let seed = 1; seed <= 80; seed++) { const d = A.loadDesign(JSON.parse(JSON.stringify(design([{ type: 'encounter', seed, encSite: 'random' }], { size: 's' })))); assert.equal(d.floors[0].enc120, true); const again = A.loadDesign(JSON.parse(JSON.stringify(d))); got.add(build(again).m.encSite ?? 'none'); }
  assert.deepEqual([...got].sort(), nine.sort()); assert.equal(A.loadDesign({ hideFoes: true, floors: [{ type: 'encounter', seed: 1 }] }).floors[0].enc120, undefined);
});
