// Condition of a place: worn, besieged and ruined versions of the same map.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, SIZES, design, build, buildAll, stairMismatch, translator } from './helpers.mjs';
import { describeFloor } from '../scripts/describe.mjs';
const test = parallel(import.meta.url);
const BUILT = g.CONDITION_TYPES.filter(t => t !== 'encounter'), CAMP = ['tower', 'fortress', 'village', 'camp', 'harbor', 'temple', 'mansion', 'castle', 'inn'];
const make = (type, seed, condition, size = 'm', f = {}) => build(design([{ type, seed, ...f }], { condition, size }));
// Cells a token can reach, stepping from cell centre to cell centre; doors count as open.
function reach(m, walls) {
  const C = m.cols, R = m.rows, cut = new Set(), hit = (ax, ay, bx, by, [x0, y0, x1, y1]) => { const s = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
    return s(ax, ay, bx, by, x0, y0) * s(ax, ay, bx, by, x1, y1) < 0 && s(x0, y0, x1, y1, ax, ay) * s(x0, y0, x1, y1, bx, by) < 0; };
  for (const w of walls) { if (['bush', 'door', 'gate', 'secret', 'window'].includes(w.type) && w.type !== 'window') continue; const c = w.c.map(v => v / 100 + 0.0007);
    for (let j = Math.max(0, Math.floor(Math.min(c[1], c[3])) - 1); j <= Math.min(R - 1, Math.max(c[1], c[3]) + 1); j++) for (let i = Math.max(0, Math.floor(Math.min(c[0], c[2])) - 1); i <= Math.min(C - 1, Math.max(c[0], c[2]) + 1); i++)
      for (const [d, dx, dy] of [[0, 1, 0], [1, 0, 1]]) if (hit(i + 0.5, j + 0.5, i + 0.5 + dx, j + 0.5 + dy, c)) cut.add((j * C + i) * 2 + d); }
  const s = m.stairs[0], st = m.labels.find(l => l.text) ?? { x: s.x, y: s.y }, seen = new Set(), q = [Math.floor(st.y) * C + Math.floor(st.x)];
  while (q.length) { const k = q.pop(); if (seen.has(k)) continue; seen.add(k); const x = k % C, y = (k / C) | 0;
    if (x + 1 < C && !cut.has(k * 2)) q.push(k + 1); if (x && !cut.has((k - 1) * 2)) q.push(k - 1); if (y + 1 < R && !cut.has(k * 2 + 1)) q.push(k + C); if (y && !cut.has((k - C) * 2 + 1)) q.push(k - C); }
  return seen;
}
for (const type of BUILT) test(`condition: ${type}`, () => {
  let fallen = 0, camps = 0, n = 0;
  for (const size of SIZES) for (let seed = 1; seed <= 6; seed++) {
    const tag = `${type} ${size} ${seed}`, base = make(type, seed, 'intact', size).m, ruin = make(type, seed, 'ruin', size).m, { m, opt } = make(type, seed, 'siege', size); n++;
    for (const o of [m, ruin]) { assert.deepEqual(o.stairs, base.stairs, `${tag}: stairs moved`); assert.equal(o.rooms.length, base.rooms.length, tag); assert.equal(o.labels.length, base.labels.length, tag); }
    assert.equal(ruin.lights.length, 0, `${tag}: lit ruin`); assert.ok(type === 'ship' || ruin.growth.length, `${tag}: no growth`); if (base.lights.length) assert.ok(m.lights.length, `${tag}: dark siege`);
    if (ruin.falls && m.falls) fallen++; if (m.siegeCamp) { camps++; assert.ok(m.features.some(f => ['tent', 'pavilion'].includes(f.kind)), `${tag}: camp without tents`); }
    const props = m.features.filter(f => f.prop);
    for (const f of props) { const c = m.classify?.(f.x, f.y); assert.ok(c !== 4 && c !== 0 && !m.isWater?.(f.x, f.y), `${tag}: ${f.kind} in a wall or water`); assert.ok(m.stairs.every(s => Math.hypot(s.x + s.w / 2 - f.x, s.y + s.h / 2 - f.y) > 1.5), `${tag}: ${f.kind} on stairs`); }
    // Barricades slow people down but never cut a room off
    const bare = { ...m, features: m.features.filter(f => !f.prop) }, a = reach(bare, g.foundryGeometry(bare, opt, 100)), b = reach(m, g.foundryGeometry(m, opt, 100));
    for (const l of m.labels) { const k = Math.floor(l.y) * m.cols + Math.floor(l.x); assert.ok(!a.has(k) || b.has(k), `${tag}: room ${l.text} cut off`); }
  }
  assert.ok(fallen >= n * 0.5, `${type}: walls fell only on ${fallen}/${n}`); if (CAMP.includes(type)) assert.ok(camps >= n * 0.6, `${type}: camp only on ${camps}/${n}`);
});
test('condition: stacks keep their stairs and one shared random condition', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 24; seed++) { const d = design([{ type: 'castle', seed }, { type: 'castle', part: 'upper', seed: seed + 50 }, { type: 'dungeon', seed: seed + 90 }], { condition: 'random', stairSeed: seed, direction: 'down' }), all = d.floors.map((_, i) => g.floorOptions(d, i).condition); assert.equal(new Set(all).size, 1); seen.add(all[0]); }
  assert.deepEqual([...seen].sort(), [...g.CONDITION_LIST].sort());
  for (const condition of ['worn', 'siege', 'ruin']) for (let seed = 1; seed <= 6; seed++) { const d = design([{ type: 'fortress', seed }, { type: 'dungeon', seed: seed + 9 }], { condition, stairSeed: seed }); assert.deepEqual(stairMismatch(d, buildAll(d).map(f => f.m)), [], `${condition} ${seed}`); }
  assert.equal(g.floorOptions(design([{ type: 'encounter' }], { condition: 'siege' }), 0).condition, 'intact');
});
test('condition: people, tokens and the journal', () => {
  for (const type of ['castle', 'village', 'city', 'ship']) for (let seed = 1; seed <= 4; seed++) {
    const d = design([{ type, seed, inhabitants: 'soldiers' }], { condition: 'siege', tokens: true, starts: 'all' }), { m, opt } = build(d);
    for (const [x, y] of (m.start?.folk ?? []).flatMap(f => f.cells ?? [])) assert.ok(m.features.every(f => !f.prop || Math.hypot(f.x - x, f.y - y) > 0.5), `${type} ${seed}: inside a prop`);
    for (const lang of ['fi', 'en']) { const o = describeFloor(m, opt, d, 0, translator(lang), () => 'F').overview; assert.match(o, lang === 'fi' ? /Vauriot/ : /Damage/); assert.doesNotMatch(o, /STONEQUILL|undefined|\{\w+\}/); }
  }
});
