// Season and terrain: only the look of the land changes, never the buildings, roads or water.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, TYPES, design, buildAll, translator } from './helpers.mjs';
import { describeFloor } from '../scripts/describe.mjs';
const make = (f, o = {}) => buildAll(design([f], { starts: 'all', ...o }))[0];
const fixed = m => JSON.stringify([Array.from(m.grid), m.rooms.length, m.labels.map(l => [l.text, l.kind, l.x, l.y]), m.furniture, m.lights, m.doors, m.features, m.stairs, m.roads, m.fields, m.stream?.pts]);
const under = ['dungeon', 'cave', 'mixed', 'ship', 'sewer', 'mine'];
for (const type of TYPES) test(`${type}: season and terrain leave the buildings alone`, () => {
  for (let seed = 1; seed <= 2; seed++) {
    const base = make({ type, seed }).m; assert.equal(make({ type, seed }, { season: 'summer', terrain: 'green' }).m.land, undefined); assert.equal(base.land, undefined); assert.ok(!base.scatter && !(base.trees ?? []).some(t => t.look));
    for (const terrain of g.TERRAINS) for (const season of g.SEASONS) {
      const { m, opt } = make({ type, seed }, { season, terrain }), at = `${type} ${seed} ${season} ${terrain}`; assert.equal(fixed(m), fixed(base), at);
      if (under.includes(type)) { assert.equal(m.land, undefined, at); continue; }
      if (season === 'summer' && terrain === 'green') continue;
      assert.deepEqual(m.land, { season, terrain }); assert.ok((m.trees ?? []).length <= (base.trees ?? []).length);
      if (terrain !== 'green') assert.ok(m.scatter.length > 3, at);
      for (const q of m.scatter ?? []) { const k = Math.floor(q.y) * m.cols + Math.floor(q.x); assert.ok(m.grid[k] === 3 && !m.wet?.[k], at); }
    }
  }
});
test('the journal mentions the season and the terrain', () => {
  const text = o => { const d = design([{ type: 'village', seed: 2 }], o), [{ m, opt }] = buildAll(d); return ['fi', 'en'].map(l => describeFloor(m, opt, d, 0, translator(l), () => 'F').overview).join(); };
  assert.match(text({ season: 'winter', terrain: 'mountain' }), /Vuoristoa, lunta.*Mountains, snow/s); assert.doesNotMatch(text({ season: 'winter', terrain: 'desert' }), /lunta|snow/); assert.doesNotMatch(text({}), /kesä|summer/);
});
test('random terrain and season draw every combination, the same on every floor, and stay random in the editor', () => {
  const seen = new Set(), of = (d, i) => Object.values(g.landOf(g.floorOptions(d, i))).join(), both = { terrain: 'random', season: 'random' };
  for (let seed = 1; seed <= 200; seed++) {
    seen.add(of(design([{ type: 'encounter', seed }], both), 0));
    const d = design([{ type: 'tower', seed }, { type: 'tower', seed: seed + 500 }, { type: 'tower', seed: seed + 900 }], { ...both, stairSeed: seed, direction: 'up' });
    assert.equal(new Set(d.floors.map((_, i) => of(d, i))).size, 1, `seed ${seed}`);
  }
  assert.equal(seen.size, g.TERRAINS.length * g.SEASONS.length); assert.equal(g.seasonChoice({ season: 'random' }), 'random'); assert.equal(g.seasonChoice({}), 'summer'); assert.equal(g.terrainChoice({ terrain: 'random' }), 'random'); assert.equal(g.terrainChoice({}), 'green');
});
