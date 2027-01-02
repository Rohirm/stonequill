// Difficult terrain and cover indoors: free floor only, doorways and a way through stay clear, and nothing else on the map changes.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, TYPES, SIZES, design, build, buildAll, inWall, translator } from './helpers.mjs';
import { stuck, parts } from './walk.mjs';
import { DIFFICULT, COVER } from '../scripts/clutter.mjs';
import { hideSecrets, secretCells } from '../scripts/player.mjs';
import { describeFloor } from '../scripts/describe.mjs';

const test = parallel(import.meta.url);

const MANY = { hazards: 'many', cover: 'many' }, INSIDE = TYPES.filter(t => t !== 'encounter');
const bare = m => JSON.stringify([Buffer.from(m.grid).toString('base64'), m.doors, m.openings, m.stairs, m.labels, m.furniture, m.lights, m.hidden]);
const all = m => [...(m.difficult ?? []), ...(m.cover ?? [])];
for (const type of INSIDE) test(`${type}: terrain and cover keep the map walkable`, () => {
  let found = 0, few = 0;
  for (const size of SIZES) for (let seed = 1; seed <= (size === 'l' ? 2 : 4); seed++) {
    const floors = [{ type, seed, density: 5, inhabitants: 'orcs' }], o = { size, traps: 'many', treasure: true }, at = `${size}/${seed}`, a = build(design(floors, o)).m, { m, opt } = build(design(floors, { ...o, ...MANY })), C = m.cols;
    assert.equal(bare(m), bare(a), at); assert.ok(!a.difficult && !a.cover, at); found += all(m).length; few += all(build(design(floors, { ...o, hazards: 'few', cover: 'few' })).m).length;
    assert.deepEqual(stuck(m, opt).map(r => r.id), stuck(a, opt).map(r => r.id), `${at}: cut-off rooms`);
    const used = new Set(), doors = g.foundryGeometry(m, opt, 100).filter(w => ['door', 'secret', 'grate'].includes(w.type)).map(w => [(w.c[0] + w.c[2]) / 200, (w.c[1] + w.c[3]) / 200]);
    for (const q of all(m)) { assert.ok([...DIFFICULT, ...COVER].includes(q.kind)); for (const [i, j] of q.cells) { const k = j * C + i, p = `${at}: ${q.kind} at ${i},${j}`;
      assert.ok(!used.has(k), `${p} twice`); used.add(k); assert.ok([1, 2].includes(m.grid[k]) && !m.wet?.[k], `${p} not on floor`); if (m.grid[k] === 1) assert.ok(!inWall(m, { x: i, y: j, w: 1, h: 1 }, 0.1), `${p} in a wall`);
      assert.ok(!(m.furniture ?? []).some(f => f.t !== 'rug' && i + 1 > f.x && i < f.x + f.w && j + 1 > f.y && j < f.y + f.h), `${p} under furniture`);
      assert.ok(!m.stairs.some(s => i >= s.x && i < s.x + s.w && j >= s.y && j < s.y + s.h), `${p} on stairs`); assert.ok(doors.every(d => Math.hypot(d[0] - i - 0.5, d[1] - j - 0.5) > 1), `${p} in a doorway`); } }
    // Cells joined before are still joined when every patch and every piece of cover is avoided
    const before = parts(a, opt), after = parts(a, opt, used), home = new Map();
    for (let k = 0; k < before.length; k++) if (!used.has(k) && !m.wet?.[k] && after[k] >= 0) { const s = home.get(before[k]) ?? home.set(before[k], new Set()).get(before[k]); s.add(after[k]); }
    for (const s of home.values()) assert.equal(s.size, 1, `${at}: no clear way through`);
  }
  assert.ok(found > 0, 'nothing placed'); assert.ok(few < found || found < 4, `few ${few}, many ${found}`);
});
test('each die rolls only its own things', () => { for (const type of ['dungeon', 'cave', 'castle']) { let moved = [0, 0]; for (let seed = 1; seed <= 4; seed++) { const mk = o => build(design([{ type, seed, ...o }], MANY)), a = mk({}).m, h = mk({ hazardSeed: 77 }), c = mk({ coverSeed: 77 });
  for (const { m, opt } of [h, c]) { assert.equal(bare(m), bare(a)); assert.deepEqual(stuck(m, opt).length, stuck(a, opt).length); } assert.deepEqual(h.m.cover, a.cover); moved[0] += JSON.stringify(h.m.difficult) !== JSON.stringify(a.difficult); moved[1] += JSON.stringify(c.m.cover) !== JSON.stringify(a.cover); } assert.ok(moved.every(n => n >= 3), `${type} ${moved}`); } });
test('tokens do not start on cover', () => { for (const type of ['dungeon', 'cave', 'castle', 'ship']) for (let seed = 1; seed <= 5; seed++) { const { m } = build(design([{ type, seed, inhabitants: 'orcs' }], { ...MANY, tokens: true, starts: 'all' })), C = new Set((m.cover ?? []).flatMap(c => c.cells.map(String)));
  for (const s of [m.start.party, ...m.start.folk].filter(Boolean)) for (const [x, y] of s.cells ?? [[s.x, s.y]]) assert.ok(!C.has(`${Math.floor(x)},${Math.floor(y)}`), `${type}/${seed}`); } });
test('a turned harbour, several floors and the scene data agree', () => {
  for (const d of [design([{ type: 'harbor', seed: 2, harborSide: 'left' }], MANY), design([{ type: 'dungeon', seed: 1 }, { type: 'cave', seed: 2 }], MANY)]) {
    const floors = buildAll(d), s = g.foundryScene(floors, d, 100); let n = 0;
    floors.forEach(({ m, opt }, i) => { const regs = s.regions.filter(r => r.flags.stonequill.difficult && r.levels[0] === s.levels[i]._id); assert.equal(regs.length, new Set((m.difficult ?? []).map(q => q.kind)).size);
      for (const q of m.difficult ?? []) for (const [x, y] of q.cells) { n++; assert.ok(regs.some(r => r.flags.stonequill.difficult === q.kind && r.shapes.some(h => x * 100 >= h.x && x * 100 < h.x + h.width && y * 100 === h.y)), `${q.kind} ${x},${y}`); }
      const rails = g.foundryGeometry(m, opt, 100).filter(w => w.type === 'rail'); for (const c of m.cover ?? []) assert.ok(rails.filter(w => Math.hypot(w.c[0] / 100 - c.x, w.c[1] / 100 - c.y) < 1).length >= 4, `no walls round ${c.kind}`);
      assert.deepEqual(s.flags.stonequill.clutter[i], { level: s.levels[i]._id, difficult: (m.difficult ?? []).map(q => ({ kind: q.kind, cells: q.cells })), cover: (m.cover ?? []).map(q => ({ kind: q.kind, cells: q.cells })) }); }); assert.ok(n > 0); } });
test('secret rooms take their terrain along', () => { let n = 0; for (let seed = 1; seed <= 25; seed++) { const { m } = build(design([{ type: 'dungeon', seed, density: 5 }], MANY)), H = secretCells(m); if (!H) continue; const had = all(m).length; hideSecrets(m); n += had - all(m).length; for (const q of all(m)) for (const [x, y] of q.cells) assert.ok(!H[y * m.cols + x], `seed ${seed}`); } assert.ok(n > 0); });
test('the journal names terrain and cover in both languages', () => { for (const l of ['fi', 'en']) { const t = translator(l); for (const k of DIFFICULT) assert.ok(!/STONEQUILL|RoughKind/.test(t(`RoughKind.${k}`)), k); for (const k of [...DIFFICULT, ...COVER]) assert.ok(!/Clutter/.test(t(`Desc.Clutter.${k}`)), k);
  const d = design([{ type: 'dungeon', seed: 2 }], MANY), { m, opt } = build(d), text = JSON.stringify(describeFloor(m, opt, d, 0, t, () => 'F')); assert.ok(text.includes(t('Desc.cover')) && text.includes(t('Desc.hazards')), text.slice(0, 300)); assert.ok(!/Desc\.|undefined/.test(text)); } });
