import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, TYPES, SIZES, design, buildAll, build, translator } from './helpers.mjs';
import { describeFloor, pageContent, ownText, refreshContent } from '../scripts/describe.mjs';

const TAVERN = ['village', 'harbor', 'city', 'mansion', 'castle', 'inn'];
const describe = (d, i, lang = 'fi') => { const { m, opt } = build(d, i); return { m, ...describeFloor(m, opt, d, i, translator(lang), j => `Floor ${j}`) }; };

for (const lang of ['fi', 'en']) test(`every room gets a complete text (${lang})`, () => {
  for (const type of TYPES) for (const condition of ['intact', 'worn', 'ruin']) for (const size of SIZES) {
    const floors = TAVERN.includes(type) ? ['attic', 'upper', 'ground', 'cellar'].map((part, k) => ({ type, part, seed: 60 + k })) : [{ type, seed: 60, water: 'random' }, { type, seed: 61 }];
    const d = design(floors, { size, condition, letters: true, main: TAVERN.includes(type) ? 2 : 0 });
    floors.forEach((_, i) => {
      const r = describe(d, i, lang), at = `${type} ${condition} ${size} ${i}`;
      assert.equal(r.rooms.length, r.m.labels.length, at);
      for (const h of [r.overview, ...r.rooms.filter((_, k) => r.m.labels[k].text)]) {
        assert.match(h, /^<p><em>.+<\/em><\/p><ul>.+<\/ul>$/, at);
        assert.doesNotMatch(h, /STONEQUILL|Desc\.|undefined|NaN|Infinity|[{}|]/, `${at}: ${h}`);
      }
    });
  }
});

test('all furniture has a name in both languages', () => {
  const names = new Set();
  for (const type of TYPES) for (let k = 0; k < 6; k++) for (const part of TAVERN.includes(type) ? ['attic', 'upper', 'ground', 'cellar'] : [undefined]) for (const f of build(design([{ type, part, seed: 30 + k }])).m.furniture ?? []) names.add(f.t);
  assert.ok(names.size > 25);
  for (const lang of ['fi', 'en']) for (const n of names) assert.doesNotMatch(translator(lang)(`Desc.Furn.${n}`), /STONEQUILL/, `${lang}: ${n}`);
});

test('the same map always gets the same text', () => {
  const d = design([{ type: 'dungeon', seed: 9 }]);
  assert.deepEqual(describe(d, 0).rooms, describe(d, 0).rooms);
});

test('secret doors and stairs are mentioned', () => {
  let secret = 0;
  for (let k = 0; k < 6; k++) {
    const d = design([{ type: 'dungeon', seed: 3 + k }, { type: 'dungeon', seed: 40 + k }], { stairSeed: 5 + k }), r = describe(d, 0, 'en');
    if (r.m.doors.some(o => o.type === 'secret')) { secret++; assert.match(r.overview, /Secret doors/); assert.ok(r.rooms.some(h => /secret door →/.test(h))); }
    assert.match(r.overview, /down: Floor 1/);
  }
  assert.ok(secret > 0);
});

test('own text survives a refresh, edited descriptions are left alone', () => {
  const a = '<p><em>Old.</em></p><ul><li><p><strong>Size:</strong> 5 &amp; 6</p></li></ul>', b = '<p>New.</p>';
  assert.equal(refreshContent(pageContent(a), a, b), pageContent(b));
  assert.equal(refreshContent('', '', b), pageContent(b), 'an empty page from an older version is filled');
  assert.equal(refreshContent(`${a}<hr><p>Mine</p>`, a, b), `${b}<hr><p>Mine</p>`);
  assert.equal(refreshContent(a.replace('Old.', 'My own.') + '<hr>', a, b), null);
  assert.equal(refreshContent('<p>Written by the GM</p>', '', b), null);
  const reformatted = a.replace(/></g, '>\n  <') + '\n<hr>\n<p></p>';
  assert.equal(ownText(reformatted, a), '', 'the editor may reformat the HTML');
});
