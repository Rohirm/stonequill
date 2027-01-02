// Moving, turning, adding and removing stairs: both floors change together, the maps stay the same, and every staircase can be walked to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build, buildAll } from './helpers.mjs';
import { parts } from './walk.mjs';
import { stairKey, stairSign, editStair, addStair, newStair, turnStair, cleanStairs } from '../scripts/stairs.mjs';
import { encodeDesign, decodeDesign } from '../scripts/mapcode.mjs';
const T = { type: 'tower' }, STACKS = { dungeon: [{ type: 'dungeon' }, { type: 'dungeon' }], caves: [{ type: 'cave' }, { type: 'mixed' }, { type: 'mine' }], tower: [T, T, { type: 'dungeon' }], encounter: [{ ...T, condition: 'ruin' }, { type: 'encounter', encCover: true, encMore: 2, encSite: 'lair', caveStairs: true }, { type: 'dungeon' }], fortress: [T, { type: 'fortress' }, { type: 'dungeon' }], temple: [{ type: 'temple' }, { type: 'temple' }], castle: [{ type: 'castle' }, { type: 'dungeon' }], village: [{ type: 'village', part: 'ground' }, { type: 'village', part: 'cellar' }], ship: [{ type: 'ship' }, { type: 'ship' }], barrow: [{ type: 'barrow' }, { type: 'barrow' }], sewer: [{ type: 'city', part: 'ground' }, { type: 'sewer' }] };
const make = (name, seed, direction = 'down', o = {}) => { const f = STACKS[name].map((q, i) => ({ ...q, seed: seed + i * 11 })), main = name === 'tower' || name === 'encounter' || name === 'fortress' ? 1 : 0; return design(direction === 'up' ? f.reverse() : f, { size: 'm', stairSeed: seed * 3, direction, main: direction === 'up' ? f.length - 1 - main : main, treasure: true, ...o }); };
const empty = d => ({ sign: stairSign(g.designLinks(d)), out: [], put: [] }), rest = m => JSON.stringify([...m.grid, m.labels, m.doors, m.furniture, m.trees, m.rooms.map(r => r.id)]), spot = s => `${s.link}|${s.x},${s.y},${s.w},${s.h}`;
function place(d, s, others) { const [C, R] = [g.planOf(build(d).m).cols, g.planOf(build(d).m).rows]; for (let n = 0; n < C * R; n++) { const k = (n * 397 + s.x * 31) % (C * R), to = { ...s, x: k % C, y: Math.floor(k / C) }; if ((to.x !== s.x || to.y !== s.y) && g.stairFits(d, to, others)) return to; } return null; }
const both = (B, tag) => { for (let l = 0; l + 1 < B.length; l++) { const a = [l, l + 1].map(i => g.planOf(B[i].m).stairs.filter(s => s.link === l).map(spot).sort().join()); assert.ok(a[0], tag); assert.equal(a[0], a[1], `${tag}: floors agree`); } };
for (const name of Object.keys(STACKS)) test(`stairs move, turn, are added and removed: ${name}`, () => {
  let moved = 0;
  for (let seed = 1; seed <= 3; seed++) for (const direction of seed === 1 ? ['down', 'up'] : ['down']) {
    const d = make(name, seed, direction), was = buildAll(d), all = g.finalLinks(d).flat(), tag = `${seed} ${direction}`; if (!all.length) continue;
    const cut = B => B.reduce((n, { m, opt }) => { const p = parts(m, opt); return n + m.stairs.filter(s => p[Math.floor(s.y + s.h / 2 - 0.01) * m.cols + Math.floor(s.x + s.w / 2 - 0.01)] < 0).length; }, 0), cut0 = cut(was);
    for (const s of [all[0], all.at(-1)]) {
      const to = place(d, s, all.filter(q => q !== s)); if (!to) continue; moved++; const e = editStair(empty(d), s, to), D = { ...d, stairEdits: e }, B = buildAll(D); both(B, tag);
      assert.ok(g.finalLinks(D).flat().some(q => spot(q) === spot(to)), `${tag}: moved`); assert.ok(!g.finalLinks(D).flat().some(q => stairKey(q) === stairKey(s)), tag); B.forEach((b, i) => assert.equal(rest(g.planOf(b.m)), rest(g.planOf(was[i].m)), `${tag}: map ${i}`)); assert.ok(cut(B) <= cut0, `${tag}: walkable`);
      for (const i of [s.link, s.link + 1]) { const q = g.planOf(B[i].m).stairs.find(q => spot(q) === spot(to)), up = (direction === 'up') === (i === s.link + 1); assert.equal(q.goes, up ? 'down' : 'up', tag); }
      // A second staircase on the same link, then the first one can go
      const more = place(D, newStair(s.link, 2, 2), [...g.finalLinks(D).flat(), s]); if (!more) continue; const D2 = { ...d, stairEdits: addStair(e, more) }; both(buildAll(D2), tag); assert.equal(g.finalLinks(D2)[s.link].length, all.filter(q => q.link === s.link).length + 1);
      const first = g.finalLinks(D2).flat().find(q => spot(q) === spot(to)), D3 = { ...d, stairEdits: editStair(D2.stairEdits, first, null) }; both(buildAll(D3), tag); assert.ok(!g.finalLinks(D3).flat().some(q => spot(q) === spot(to) || stairKey(q) === stairKey(s)), `${tag}: removed`);
    }
  }
  assert.ok(moved > 0 || name === 'ship', `${name}: ${moved}`);
});
test('the last staircase cannot disappear, and stairs never go into walls, water or furniture', () => {
  const d = make('dungeon', 4), s = g.finalLinks(d)[0][0], e = editStair(empty(d), s, null); both(buildAll({ ...d, stairEdits: e }), 'last'); let n = 0;
  const B = buildAll(d); for (let y = 0; y < B[0].m.rows - 2; y++) for (let x = 0; x < B[0].m.cols - 1; x++) if (g.stairFits(d, newStair(0, x + 0.5, y + 1), [])) { n++; for (const { m } of B) for (const j of [y, y + 1]) { assert.ok([1, 2].includes(m.grid[j * m.cols + x])); assert.ok(!(m.furniture ?? []).some(f => f.t !== 'rug' && x < f.x + f.w && f.x < x + 1 && j < f.y + f.h && f.y < j + 1)); } } assert.ok(n > 5, `${n}`);
  const bad = { ...empty(d), put: [{ l: 0, x: 0, y: 0, w: 1, h: 2, dir: 's', from: stairKey(s) }] }; assert.deepEqual(g.finalLinks({ ...d, stairEdits: bad })[0].map(spot), [spot(s)]);
});
test('other stairs, turned stairs, map codes and the scene', async () => {
  const d = make('dungeon', 2), s = g.finalLinks(d)[0][0], to = place(d, s, []), e = editStair(empty(d), s, to); let q = s; for (let k = 0; k < 4; k++) q = turnStair(q); assert.deepEqual([q.dir, q.w, q.h], [s.dir, s.w, s.h]);
  assert.deepEqual(g.finalLinks({ ...d, stairEdits: { ...e, sign: 'zz' } }), g.designLinks(d)); const back = (await decodeDesign(await encodeDesign({ ...d, stairEdits: e }))).design; assert.deepEqual(back.stairEdits, e); assert.equal(cleanStairs({ ...e, put: [{ ...e.put[0], w: 9 }] }), null); assert.equal(cleanStairs('x'), null);
});
