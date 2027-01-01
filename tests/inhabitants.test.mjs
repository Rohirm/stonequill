import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, TYPES, SIZES, design, build, inWall, translator } from './helpers.mjs';
import { describeFloor } from '../scripts/describe.mjs';

// A cell that comes with the inhabitants gets an iron grate: the same door in the same place, so the mark is left out
const plainDoor = ({ grate, ...d }) => d;
const shell = m => JSON.stringify([Buffer.from(m.grid).toString('base64'), m.doors.map(plainDoor), m.openings.map(plainDoor), m.stairs, m.labels.map(l => [l.x, l.y, l.text])]);
for (const type of g.FOLK_TYPES) test(`${type}: every group settles without touching walls, doors, stairs or numbers`, () => {
  for (const size of SIZES) for (const seed of [21, 22]) {
    const base = shell(build(design([{ type, seed }], { size })).m);
    for (const inhabitants of g.INHABITANTS) {
      const at = `${type} ${size} ${seed} ${inhabitants}`, d = design([{ type, seed, inhabitants }], { size }), { m, opt } = build(d);
      assert.equal(shell(m), base, at);
      assert.equal(m.inhabitants, inhabitants, at);
      for (const f of m.furniture ?? []) assert.ok(f.x >= 0 && f.y >= 0 && f.x + f.w <= m.cols && f.y + f.h <= m.rows, at);
      const folk = [...m.labels, ...(m.bands ?? [])].reduce((n, l) => n + (l.folk?.n ?? 0) + (l.folk?.leader ? 1 : 0), 0);
      if (inhabitants === 'abandoned') assert.equal(folk, 0, at); else assert.ok(folk > 0, `${at}: nobody home`);
      if (['abandoned', 'undead', 'beasts'].includes(inhabitants)) assert.equal(m.lights.length, 0, at);
      for (const lang of ['fi', 'en']) {
        const r = describeFloor(m, opt, d, 0, translator(lang), () => 'F');
        for (const h of [r.overview, ...r.rooms.filter((_, k) => m.labels[k].text)]) assert.doesNotMatch(h, /STONEQUILL|Desc\.|undefined|NaN|[{}|]/, `${at}: ${h}`);
        assert.match(r.overview, lang === 'fi' ? /Asukkaat:/ : /Inhabitants:/, at);
      }
    }
  }
});

test('random reaches every group, and unset maps stay as they were', () => {
  const seen = new Set(); for (let seed = 1; seed <= 80; seed++) seen.add(build(design([{ type: 'camp', seed, inhabitants: 'random' }], { size: 's' })).m.inhabitants);
  assert.deepEqual([...seen].sort(), [...g.INHABITANTS].sort());
  assert.equal(JSON.stringify(build(design([{ type: 'dungeon', seed: 5, inhabitants: 'none' }])).m.furniture), JSON.stringify(build(design([{ type: 'dungeon', seed: 5 }])).m.furniture));
  assert.deepEqual([...g.FOLK_TYPES].sort(), [...TYPES].sort());   // every map type has the same choices
});

test('every floor can have its own inhabitants', () => {
  const d = design([{ type: 'tower', seed: 3, inhabitants: 'bandits' }, { type: 'dungeon', seed: 4, inhabitants: 'undead' }], { stairSeed: 5 });
  assert.equal(build(d, 0).m.inhabitants, 'bandits'); assert.equal(build(d, 1).m.inhabitants, 'undead');
});

test('every room kind has a name and a mood in both languages', () => {
  for (const lang of ['fi', 'en']) for (const k of ['den', 'loot', 'leader', 'lair', 'empty']) for (const key of [`RoomKind.${k}`, `Desc.Mood.${k}`]) assert.doesNotMatch(translator(lang)(key), /STONEQUILL/);
});
