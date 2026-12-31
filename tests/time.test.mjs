// Time of day: people move in and out, nothing else on the map changes, and it sets the light of the scene.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, TYPES, design, buildAll } from './helpers.mjs';
const TIMES = ['day', 'evening', 'night'], all = m => [...m.labels, ...(m.bands ?? [])], total = m => all(m).reduce((a, l) => a + (l.folk ? l.folk.n + (l.folk.leader ? 1 : 0) : 0), 0);
const fixed = m => JSON.stringify([m.furniture, m.labels.map(l => [l.text, l.kind]), m.lights, m.doors, m.hidden, m.features, m.stairs, m.start.party]);
const make = (f, time, o = {}) => buildAll(design([f], { starts: 'all', traps: 'few', locks: true, treasure: true, time, ...o }))[0];
const outside = m => (m.bands ?? []).filter(b => b.out).reduce((a, b) => a + b.folk.n, 0);
for (const type of TYPES) test(`${type}: the time of day moves only people`, () => {
  for (const inhabitants of g.INHABITANTS.filter(w => w !== 'abandoned')) for (let seed = 1; seed <= 3; seed++) {
    const ms = TIMES.map(t => make({ type, seed, inhabitants }, t).m), at = `${type} ${inhabitants} ${seed}`;
    for (const m of ms) {
      assert.equal(fixed(m), fixed(ms[0]), at); assert.equal(total(m), total(ms[0]), at);
      for (const s of m.start.folk) if (s.band && !m.encounter) for (const [x, y] of s.cells) { const k = Math.floor(y) * m.cols + Math.floor(x); assert.ok(m.room[k] < 0 && !m.wet?.[k], `${at}: outdoors`); }
      const cells = m.start.folk.flatMap(s => s.cells.map(String)); assert.equal(new Set(cells).size, cells.length, `${at}: two on one square`);
    }
  }
});
test('ordinary folk are out by day, orcs by night', () => {
  for (const type of ['village', 'city', 'harbor']) { const sum = (inhabitants, t) => [1, 2, 3, 4, 5, 6].reduce((a, seed) => a + outside(make({ type, seed, inhabitants }, t).m), 0);
    assert.ok(sum('locals', 'day') > 3 * sum('locals', 'night'), type); assert.ok(sum('orcs', 'night') > 3 * sum('orcs', 'day'), type); assert.ok(sum('locals', 'night') > 0, type); }
});
test('the scene light follows the time, and it is always dark underground', () => {
  const dark = (type, o) => g.darknessOf(design([{ type, seed: 1 }], o));
  assert.deepEqual(TIMES.map(time => dark('village', { time })), [0, 0.5, 1]);
  for (const type of ['dungeon', 'cave', 'mixed']) assert.deepEqual(TIMES.map(time => dark(type, { time })), [1, 1, 1]);
  // Designs saved before the choice existed
  assert.equal(dark('village', { dark: true }), 1); assert.equal(dark('village', { dark: false }), 0); assert.equal(g.timeOf(design([{ type: 'dungeon', seed: 1 }], { dark: true })), 'day');
});
