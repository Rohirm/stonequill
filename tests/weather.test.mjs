// Difficult terrain on encounters, and Foundry weather that stays out of rooms and cellars.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, SIZES, design, build, buildAll, translator, loadApp } from './helpers.mjs';
import { describeFloor } from '../scripts/describe.mjs';
import { encodeDesign, decodeDesign } from '../scripts/mapcode.mjs';
const scene = (d, all = buildAll(d)) => g.foundryScene(all.map(f => ({ ...f, src: 'x' })), d, 100), covers = (r, x, y) => r.shapes.some(s => x * 100 >= s.x && x * 100 < s.x + s.width && y * 100 >= s.y && y * 100 < s.y + s.height);
const dryOf = s => s.regions.filter(r => r.behaviors[0].type === 'suppressWeather'), enc = (f, o) => design([{ type: 'encounter', density: 5, encCover: true, encMore: true, encSite: 'random', ...f }], o);
test('difficult patches slow movement and keep off the road, the fire, water and props', () => {
  for (const size of SIZES) for (const encRough of ['mix', ...g.ROUGH]) for (let seed = 1; seed <= 12; seed++) {
    const d = enc({ seed, encRough }, { size }), all = buildAll(d), { m } = all[0], tag = `${size} ${encRough} ${seed} ${m.encSite}`; assert.ok(m.rough, `${tag}: no patches`);
    m.rough.forEach((v, k) => { if (!v) return; const x = k % m.cols + 0.5, y = Math.floor(k / m.cols) + 0.5; assert.equal(m.grid[k], 3, tag); assert.ok(!m.wet?.[k] && m.roadDist(x, y) > 0, `${tag}: on road or water`); for (const f of m.features) if (f.prop || f.kind === 'campfire') assert.ok(Math.hypot(f.x - x, f.y - y) > (f.r ?? 2), `${tag}: on ${f.kind}`); if (encRough !== 'mix') assert.equal(v, g.ROUGH.indexOf(encRough) + 1); });
    const own = scene(d, all).regions.filter(r => r.color === '#8a6a3a'); assert.equal(own.length, new Set(m.rough.filter(v => v)).size, tag); for (const r of own) assert.equal(r.behaviors[0].system.difficulties.walk, 2);
    m.rough.forEach((v, k) => assert.equal(own.some(r => covers(r, k % m.cols + 0.5, Math.floor(k / m.cols) + 0.5)), !!v, `${tag}: region matches the picture`));
  }
});
test('patches are the only change, and old encounters have none', async () => {
  for (let seed = 1; seed <= 10; seed++) { const a = build(enc({ seed })).m, b = build(enc({ seed, encRough: 'mix' })).m; assert.equal(a.rough, undefined); assert.deepEqual([a.trees, a.features, a.bushes, [...a.grid]], [b.trees, b.features, b.bushes, [...b.grid]]); }
  const seen = new Set(); for (let seed = 1; seed <= 80; seed++) { const r = build(enc({ seed, encRough: 'random' }, { size: 's' })).m.rough; const k = new Set((r ?? []).filter(v => v)); seen.add(k.size > 1 ? 'mix' : [...k][0] ?? 'none'); } assert.equal(seen.size, 5);
  const A = await loadApp(); assert.equal(A.newFloor(1, { type: 'encounter' }).encRough, 'random');
  const k = (o) => { const { m } = build(enc({ seed: 3, encRough: 'mud' }, o)); return g.roughKind(m, 2); }; assert.deepEqual([k({}), k({ terrain: 'desert' }), k({ season: 'winter' }), k({ season: 'winter', terrain: 'desert' })], ['mud', 'sand', 'drift', 'sand']);
});
test('weather: Foundry effect, none underground, rooms and cellars stay dry', async () => {
  const A = await loadApp();
  for (const type of ['tower', 'fortress', 'village', 'camp', 'harbor', 'temple', 'city', 'mansion', 'castle', 'ship', 'barrow', 'inn', 'encounter']) for (let seed = 1; seed <= 3; seed++) {
    const d = { ...design([{ type }]), ...A.defaultStack(type), weather: 'rain', stairSeed: seed }; d.floors.forEach((f, i) => { f.seed = seed * 10 + i; if (f.type === 'temple') f.templeSite = 'ground'; });
    const all = buildAll(d), s = scene(d, all), dry = dryOf(s); assert.equal(s.weather, 'rain', type);
    all.forEach(({ m, opt }, i) => {
      const mine = dry.filter(r => r.levels.includes(s.levels[i]._id)), at = (x, y) => mine.some(r => covers(r, x, y)), tag = `${type} ${seed} floor ${i}`;
      if (opt.floorLevel < 0) { assert.ok(at(0.5, 0.5) && at(m.cols - 0.5, m.rows - 0.5), `${tag}: cellar`); return; }
      for (const l of m.labels) if (l.anchor && l.kind) { const q = { x: l.anchor[0], y: l.anchor[1], w: 1, h: 1 }, c = m.orientOf ? m.orientOf.X.rect(q) : q; assert.equal(at(c.x + 0.5, c.y + 0.5), !['roof', 'moored'].includes(l.kind), `${tag}: ${l.kind}`); }
      const L = m.orientOf?.m ?? m; let open = 0; // a turned harbor keeps its cells unturned
      L.grid.forEach((v, k) => { if (v !== 3 && v !== 5) return; const q = { x: k % L.cols, y: Math.floor(k / L.cols), w: 1, h: 1 }, c = m.orientOf ? m.orientOf.X.rect(q) : q; open++; assert.ok(!at(c.x + 0.5, c.y + 0.5), `${tag}: dry ground outside`); }); assert.ok(open > 50, tag);
    });
  }
  for (const type of ['dungeon', 'cave', 'mixed', 'sewer', 'mine']) { const s = scene(design([{ type, seed: 2 }], { weather: 'storm' })); assert.equal(s.weather, '', type); assert.equal(dryOf(s).length, 0); }
  const plain = scene(design([{ type: 'village', seed: 2 }])); assert.equal(plain.weather, ''); assert.equal(dryOf(plain).length, 0);
});
test('random weather suits the season and reaches every choice', () => {
  const all = new Set(), of = (season, terrain = 'green') => { const s = new Set(); for (let seed = 1; seed <= 60; seed++) s.add(g.weatherOf({ seed, season, terrain, weather: 'random' })); for (const w of s) all.add(w); return s; };
  for (const s of ['spring', 'summer', 'autumn']) assert.ok(!of(s).has('snow') && !of(s).has('blizzard')); assert.ok(!of('winter').has('rain')); assert.ok(!of('summer', 'desert').has('rain'));
  assert.deepEqual([...all].sort(), Object.keys(g.WEATHERS).sort());
});
test('battlements and the map code', async () => {
  const d = design([{ type: 'tower', seed: 1, battlements: true }, { type: 'tower', seed: 2 }], { weather: 'fog' }), all = buildAll(d); if (all[0].m.battlements) assert.equal(dryOf(scene(d, all)).filter(r => r.levels.includes(scene(d, all).levels[0]._id)).length, 0);
  const back = (await decodeDesign(await encodeDesign(enc({ seed: 5, encRough: 'scree' }, { weather: 'blizzard' })))).design; assert.equal(back.weather, 'blizzard'); assert.equal(back.floors[0].encRough, 'scree');
});
test('the journal tells the weather and the slow ground in both languages', () => {
  for (const weather of Object.keys(g.WEATHERS).slice(1)) for (const [l, word] of [['fi', /Sää/], ['en', /Weather/]]) for (const o of [{}, { terrain: 'desert' }, { season: 'winter' }]) { const d = enc({ seed: 4, encRough: 'mix' }, { weather, ...o }), { m, opt } = buildAll(d)[0], s = describeFloor(m, opt, d, 0, translator(l), () => 'F').overview; assert.match(s, word); assert.match(s, l === 'fi' ? /hidas kulkea/ : /slows? movement/); assert.doesNotMatch(s, /STONEQUILL|undefined/); }
  const d = enc({ seed: 4 }), { m, opt } = buildAll(d)[0]; assert.doesNotMatch(describeFloor(m, opt, d, 0, translator('fi'), () => 'F').overview, /Sää/);
});
