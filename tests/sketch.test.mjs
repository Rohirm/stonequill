// Own sketch as the base of a map: what the user paints is there, everything can be walked to, and details follow the seed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build, buildAll, loadApp, SIZES } from './helpers.mjs';
import { stuck, parts } from './walk.mjs';
import { SK, packSketch, unpackSketch, fitSketch, paintRect, paintLine, sketchFromMap, sketchOk, sketchUsed, sketchType } from '../scripts/sketch.mjs';
import { encodeDesign, decodeDesign } from '../scripts/mapcode.mjs';

const blank = (size = 'm') => { const [cols, rows] = g.SIZES[size]; return { cols, rows, grid: new Uint8Array(cols * rows) }; };
// A scribble a person might make: some halls, caves, corridors and water anywhere, overlapping or not
export function scribble(seed, size, { halls = 4, rounds = 1, caves = 2, ways = 2, water = 1 } = {}) {
  const r = g.makeRng(seed * 7919 + 13), q = blank(size), X = () => r.ri(0, q.cols - 1), Y = () => r.ri(0, q.rows - 1);
  for (let i = 0; i < caves; i++) { let x = X(), y = Y(); const s = r.pick([2, 3, 5]); for (let k = 0; k < 4; k++) { const a = x + r.ri(-7, 7), b = y + r.ri(-6, 6); paintLine(q, x, y, a, b, SK.cave, s); x = a; y = b; } }
  for (let i = 0; i < water; i++) paintLine(q, X(), Y(), X(), Y(), SK.water, r.pick([1, 2, 3, 5]));
  for (let i = 0; i < halls; i++) { const x = X(), y = Y(); paintRect(q, x, y, x + r.ri(0, 9), y + r.ri(0, 8), SK.hall); }
  for (let i = 0; i < rounds; i++) { const x = X(), y = Y(), w = r.ri(3, 8); paintRect(q, x, y, x + w, y + (r.chance(0.5) ? w : r.ri(3, 8)), SK.round); }
  for (let i = 0; i < ways; i++) { const x = X(), y = Y(), a = X(), b = Y(); paintLine(q, x, y, a, y, SK.corridor); paintLine(q, a, y, a, b, SK.corridor); }
  return packSketch(q);
}
// Every numbered place, staircase and the entrance must belong to the same walkable whole
export function cut({ m, opt }) {
  const C = m.cols, comp = parts(m, opt), at = ([x, y]) => comp[y * C + x], all = [...m.labels.map(l => l.anchor), ...m.stairs.map(s => [s.x, s.y]), ...(m.entrance ? [m.entrance] : [])];
  const bad = stuck(m, opt).map(r => `room ${r.x},${r.y}`); for (const p of all) if (at(p) < 0 || at(p) !== at(all[0])) bad.push(`place ${p}`);
  if (m.dryReach) for (const l of m.labels) if (!m.dryReach[l.anchor[1] * C + l.anchor[0]]) bad.push(`wet feet ${l.anchor}`);
  return bad;
}
const KINDS = { mixed: {}, halls: { caves: 0, water: 0, halls: 6 }, caves: { halls: 0, rounds: 0, ways: 0, caves: 4 }, rounds: { halls: 0, caves: 0, water: 0, ways: 0, rounds: 3 }, ways: { halls: 0, rounds: 0, caves: 0, water: 0, ways: 3 }, water: { halls: 0, rounds: 0, caves: 0, ways: 0, water: 2 }, crowded: { halls: 9, rounds: 3, caves: 5, ways: 5, water: 3 } };
for (const [name, o] of Object.entries(KINDS)) test(`${name}: any scribble becomes a map where every place can be walked to`, () => {
  for (const size of SIZES) for (let seed = 1; seed <= (size === 'l' ? 4 : 10); seed++) for (const type of ['dungeon', 'cave', 'mixed']) {
    const f = { type, seed, sketch: scribble(seed, size, o), sketchFill: seed % 3 === 0, density: 4, access: seed % 4 === 1 && type === 'dungeon' ? 'gate' : undefined };
    const b = build(design([f], { size })); assert.ok(b.m.sketch); assert.ok(b.m.entrance || b.m.stairs.length, `${size}/${seed}/${type}: no way in`);
    assert.deepEqual(cut(b), [], `${size}/${seed}/${type}`);
  }
});
test('sketched floors join stacks: stairs match and every floor can be walked', () => {
  for (const size of SIZES) for (let seed = 1; seed <= 6; seed++) {
    const d = design([{ type: 'dungeon', seed }, { type: 'mixed', seed, sketch: scribble(seed, size) }, { type: 'cave', seed: seed + 3, sketch: scribble(seed + 50, size, KINDS.crowded) }], { size, stairSeed: seed, stairsPerLink: 2 }), all = buildAll(d);
    const key = s => [s.x, s.y, s.w, s.h].join(), link = (m, goes) => m.stairs.filter(s => s.link !== undefined && s.goes === goes).map(key).sort();
    for (let i = 0; i < 2; i++) { assert.ok(link(all[i].m, 'down').length); assert.deepEqual(link(all[i].m, 'down'), link(all[i + 1].m, 'up'), `${size}/${seed} ${i}`); }
    all.slice(1).forEach((b, i) => assert.deepEqual(cut(b), [], `${size}/${seed} floor ${i + 1}`));
  }
});
test('what is painted is there: halls, round halls, cave, corridor and water in place', () => {
  const q = blank(); paintRect(q, 5, 5, 12, 10, SK.hall); paintRect(q, 20, 5, 26, 11, SK.round); paintLine(q, 13, 7, 19, 7, SK.corridor); paintLine(q, 8, 28, 22, 30, SK.cave, 5); paintLine(q, 40, 0, 42, 39, SK.water, 3);
  for (let seed = 1; seed <= 8; seed++) {
    const { m } = build(design([{ type: 'dungeon', seed, sketch: packSketch(q) }])), C = m.cols, rect = m.rooms.find(r => r.shape === 'rect'), round = m.rooms.find(r => r.shape === 'round');
    assert.deepEqual([rect.x, rect.y, rect.w, rect.h], [5, 5, 8, 6]); assert.deepEqual([round.x, round.y, round.w], [20, 5, 7]);
    for (let x = 13; x < 20; x++) assert.notEqual(m.grid[7 * C + x], 0);
    for (let k = 0; k < q.grid.length; k++) if (q.grid[k] === SK.cave) assert.equal(m.grid[k], 2, `cave ${k}`);
    let wet = 0; for (let y = 0; y < 40; y++) if (m.wet[y * C + 41]) wet++; assert.ok(wet > 30, `river ${wet}`); assert.ok(m.rooms.length <= 3);
  }
});
test('the seed changes details but not the plan; an empty sketch changes nothing', () => {
  const sketch = scribble(3, 'm'), rooms = m => m.rooms.map(r => [r.x, r.y, r.w, r.h].join()).join(';'), a = build(design([{ type: 'mixed', seed: 1, sketch }])).m, b = build(design([{ type: 'mixed', seed: 2, sketch }])).m;
  assert.equal(rooms(a), rooms(b)); assert.notDeepEqual(a.furniture, b.furniture);
  const plain = build(design([{ type: 'mixed', seed: 1 }])).m, empty = build(design([{ type: 'mixed', seed: 1, sketch: packSketch(blank()) }])).m; assert.deepEqual(plain.grid, empty.grid); assert.ok(!empty.sketch);
  const tower = build(design([{ type: 'tower', seed: 1, sketch }])).m; assert.ok(!tower.sketch);
});
test('filling adds rooms by density', () => {
  const q = blank('l'); paintRect(q, 5, 5, 12, 10, SK.hall); const n = (density, sketchFill) => { let s = 0; for (let seed = 1; seed < 6; seed++) s += build(design([{ type: 'dungeon', seed, density, sketch: packSketch(q), sketchFill }], { size: 'l' })).m.rooms.length; return s; };
  assert.equal(n(5, false), 5); assert.ok(n(1, true) > 5); assert.ok(n(5, true) > n(1, true));
});
test('packing, other sizes and an L-shaped hall', () => {
  for (let s = 1; s < 20; s++) { const sk = scribble(s, 'm'); assert.ok(sketchOk(sk) && sketchUsed(sk)); assert.deepEqual(packSketch(unpackSketch(sk)), sk); }
  const q = blank('l'); paintLine(q, 3, 3, 70, 48, SK.corridor); const small = fitSketch(q, 40, 28), cells = [...small.grid].map((v, k) => v ? k : -1).filter(k => k >= 0), seen = new Set([cells[0]]), todo = [cells[0]];
  for (const k of todo) for (const n of [k + 1, k - 1, k + 40, k - 40]) if (small.grid[n] && !seen.has(n)) { seen.add(n); todo.push(n); } assert.equal(seen.size, cells.length, 'corridor broke when made smaller');
  const L = blank(); paintRect(L, 10, 10, 20, 15, SK.hall); paintRect(L, 10, 16, 14, 24, SK.hall); const { m } = build(design([{ type: 'dungeon', sketch: packSketch(L) }]));
  for (let k = 0; k < L.grid.length; k++) if (L.grid[k]) assert.equal(m.grid[k], 1); assert.equal(m.labels.length, 1);
  assert.equal(sketchType({ cells: 'h4c3' }, 'dungeon'), 'mixed'); assert.equal(sketchType({ cells: 'h4' }, 'dungeon'), 'dungeon'); assert.equal(sketchType({ cells: 'c4' }, 'cave'), 'cave');
});
test('a finished map can be turned into a sketch and back', () => {
  for (const type of ['dungeon', 'cave', 'mixed']) for (let seed = 1; seed <= 12; seed++) {
    const a = build(design([{ type, seed }], { size: 's' })).m, sketch = packSketch(sketchFromMap(a)), b = build(design([{ type, seed, sketch }], { size: 's' }));
    let same = 0, all = 0; for (let k = 0; k < a.grid.length; k++) if (a.grid[k]) { all++; if (b.m.grid[k]) same++; } assert.ok(same / all > 0.93, `${type}/${seed}: ${same}/${all}`); assert.deepEqual(cut(b), [], `${type}/${seed}`);
  }
});
test('the sketch travels in a map code, and broken ones are dropped', async () => {
  const d = design([{ type: 'mixed', sketch: scribble(4, 'm'), sketchFill: true }]), back = (await decodeDesign(await encodeDesign(d))).design; assert.deepEqual(back.floors[0].sketch, d.floors[0].sketch); assert.equal(back.floors[0].sketchFill, true);
  for (const sketch of [{ cols: 56, rows: 40, cells: '<b>' }, { cols: 1e9, rows: 40, cells: 'h3' }, 'x', { cols: 56.5, rows: 40, cells: 'h' }]) assert.equal((await decodeDesign(await encodeDesign(design([{ type: 'mixed', sketch }])))).design.floors[0].sketch, undefined);
});

test('a map used as a sketch keeps pillared halls whole', () => {
  let seen = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const { m } = build(design([{ type: 'dungeon', seed }], { size: 'm' })), q = sketchFromMap(m), C = m.cols;
    for (const [x, y] of m.pillars ?? []) { const k = Math.floor(y) * C + Math.floor(x); if (m.room[k - 1] < 0 || m.room[k - 1] !== m.room[k + 1] || m.room[k - C] !== m.room[k + C] || m.room[k - C] < 0) continue; seen++; assert.ok(q.grid[k], `seed ${seed} pillar ${x},${y}`); }
  }
  assert.ok(seen > 10, 'pillars were checked');
});
