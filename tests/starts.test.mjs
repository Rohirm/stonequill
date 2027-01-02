// Starting positions: GM markers for the players and the inhabitants.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, TYPES, SIZES, design, build, buildAll, loadApp, translator } from './helpers.mjs';
import { describeFloor } from '../scripts/describe.mjs';
const test = parallel(import.meta.url);
const A = await loadApp();
const plain = m => JSON.stringify([Buffer.from(m.grid).toString('base64'), m.doors, m.stairs, m.labels, m.furniture, m.hidden]);
function standable(m, x, y, at) {   // local frame of a turned harbor
  const L = m.orientOf?.m ?? m, k = Math.floor(y) * L.cols + Math.floor(x);
  assert.ok([1, 2, 3].includes(L.grid[k]) && !L.wet?.[k], `${at}: not on floor or ground`);
  if (L.classify && L.grid[k] !== 2) assert.ok(![0, 4, 5].includes(L.classify(x, y)), `${at}: in a wall`);
  assert.ok(!L.stairs.some(s => x > s.x && x < s.x + s.w && y > s.y && y < s.y + s.h), `${at}: on stairs`);
}
for (const type of TYPES) test(`${type}: the players arrive on the main floor only`, () => {
  for (const size of SIZES) for (let s = 1; s <= 5; s++) {
    const d = { ...A.DEFAULT_DESIGN(), ...A.defaultStack(type), size, stairSeed: s, starts: 'all' }; d.floors.forEach((f, i) => { f.seed = s * 10 + i; });
    buildAll(d).forEach(({ m, opt }, i) => {
      const at = `${type} ${size} ${s} floor ${i}`, main = g.levelOf(d, i) === 0;
      assert.equal(!!m.start.party, main, at);
      if (!main) return;
      const p = (m.orientOf?.m ?? m).start.party; standable(m, p.x, p.y, at);
      // Buildings are entered from outside
      if (['tower', 'fortress', 'camp', 'village', 'inn', 'castle', 'mansion', 'city', 'harbor', 'barrow', 'encounter'].includes(type)) { const L = m.orientOf?.m ?? m; assert.equal(L.grid[Math.floor(p.y) * L.cols + Math.floor(p.x)], 3, `${at}: inside`); }
      if (type === 'fortress') assert.ok(Math.hypot(p.x - m.cols / 2, p.y - m.rows / 2) > Math.hypot(m.road.x - m.cols / 2, m.road.y - m.rows / 2), `${at}: inside the walls`);
      assert.ok(m.start.party.x > 0 && m.start.party.x < m.cols && m.start.party.y > 0 && m.start.party.y < m.rows, at);
      for (const lang of ['fi', 'en']) { const r = describeFloor(m, opt, d, i, translator(lang), () => 'F'); assert.match(r.overview, /Pelaajat saapuvat|The players arrive/, at); assert.doesNotMatch(r.overview + r.marks.map(q => q.text).join(), /STONEQUILL|Desc\.|undefined|NaN|[{}|]/, at); }
    });
  }
});
for (const type of g.FOLK_TYPES) test(`${type}: every inhabitant has a place of their own`, () => {
  let short = 0, all = 0;
  for (const size of SIZES) for (const seed of [41, 42, 43]) for (const inhabitants of g.INHABITANTS) {
    const f = [{ type, seed, inhabitants }], o = { size, traps: 'many', locks: true, treasure: true }, { m, opt } = build(design(f, { ...o, starts: 'all' })), at = `${type} ${size} ${seed} ${inhabitants}`;
    const off = build(design(f, o)).m; assert.equal(plain(m), plain(off), at); assert.equal(off.start, undefined);
    const S = m.start.folk, sum = (k, v) => S.filter(q => k.includes(q.kind)).reduce((n, q) => n + v(q), 0), all2 = [...m.labels, ...(m.bands ?? [])], want = v => all2.reduce((n, l) => n + (l.folk ? v(l.folk) : 0), 0);
    assert.equal(sum(['guard', 'folk'], q => q.n), want(x => x.n ?? 0), at); assert.equal(sum(['leader'], q => q.n), want(x => x.leader ? 1 : 0), at); assert.equal(sum(['prisoner'], q => q.n), want(x => x.prisoners ?? 0), at);
    const cells = S.flatMap(q => q.cells.map(c => { standable(m, ...c, at); if (!q.band && m.labels[q.label].anchor) { const l = m.labels[q.label], r = m.room[l.anchor[1] * m.cols + l.anchor[0]]; if (r >= 0) assert.equal(m.room[Math.floor(c[1]) * m.cols + Math.floor(c[0])], r, `${at}: wrong room`); } return c.join(); }));
    assert.equal(new Set(cells).size, cells.length, `${at}: two in one cell`);
    for (const q of S) { all += q.n; short += q.n - q.cells.length; standable(m, q.x, q.y, `${at} marker`); }
    for (const lang of ['fi', 'en']) for (const q of describeFloor(m, opt, design(f), 0, translator(lang), () => 'F').marks) assert.doesNotMatch(q.text, /STONEQUILL|Desc\.|undefined|NaN|[{}|]/, `${at}: ${q.text}`);
  }
  assert.ok(short <= all * 0.03, `${short} of ${all} without a cell`);
});

test('a temple in a cave is entered through its tunnel', () => {
  for (const size of SIZES) for (let seed = 1; seed <= 10; seed++) { const { m } = build(design([{ type: 'temple', seed, templeSite: 'cave' }], { size, templeSite: 'cave', starts: 'all' })), p = m.start.party;
    if (!m.grid.includes(2)) continue; assert.equal(m.grid[Math.floor(p.y) * m.cols + Math.floor(p.x)], 2, `${size} ${seed}`); }
});

test('three choices: nothing, inhabitants, inhabitants and players', () => {
  const m = starts => build(design([{ type: 'dungeon', seed: 3, inhabitants: 'orcs' }], { starts })).m.start;
  assert.equal(m(undefined), undefined); assert.equal(m('none'), undefined);
  assert.equal(m('npc').party, null); assert.ok(m('npc').folk.length > 2); assert.ok(m('all').party && m('all').folk.length > 2);
  assert.ok(m(true).party);   // saved with the earlier checkbox
});
