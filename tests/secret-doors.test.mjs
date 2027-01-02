// Secret doors in rock walls must not show in the picture on a side players can reach without finding them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build } from './helpers.mjs';
import { secretWalls } from '../scripts/player.mjs';

const one = (type, seed, size = 'm') => build(design([{ type, seed, density: 5 }], { size })).m;
const ends = (m, d) => [d.ry * m.cols + d.rx, (d.ry + d.dy) * m.cols + d.rx + d.dx];

for (const type of ['dungeon', 'mixed', 'mine', 'barrow', 'sewer']) test(`${type}: the piece of wall is in the passage, not in a room`, () => {
  let n = 0;
  for (let seed = 1; seed <= 12; seed++) { const m = one(type, seed), room = k => m.room[k] >= 0 && !m.rooms[m.room[k]].corridor, list = secretWalls(m);
    assert.equal(list.length, m.doors.filter(d => d.type === 'secret' && !d.partition).length);
    for (const { d, wall } of list) { const [a, b] = ends(m, d); assert.ok(wall === 1 || wall === 2); if (room(a) !== room(b)) { assert.ok(!room(wall === 1 ? a : b), `${type} ${seed}`); n++; } } }
  assert.ok(n >= 3, `only ${n}`);
});

test('shadow and light stop at a secret door', () => {
  let n = 0;
  for (let seed = 1; seed <= 8; seed++) { const m = one('dungeon', seed, 's'), Q = 10, v = g.secretVeil(m, Q);
    for (const { d, wall } of secretWalls(m)) { const [a, b] = ends(m, d); assert.ok(v.shut.has(`${a}|${b}`) && v.shut.has(`${b}|${a}`));
      const D = new Uint16Array(m.cols * Q * m.rows * Q).fill(60000); v.shade(D, m.cols * Q, m.rows * Q);
      for (const [k, sg, piece] of [[a, 1, wall === 1], [b, -1, wall === 2]]) { if (piece) continue;
        const cx = (k % m.cols + 0.5) * Q, cy = (Math.floor(k / m.cols) + 0.5) * Q, x = Math.floor(cx + d.dx * sg * (Q / 2 - 0.5)), y = Math.floor(cy + d.dy * sg * (Q / 2 - 0.5));
        assert.equal(D[y * m.cols * Q + x], 3, 'the pixel next to the door is next to a wall');
        assert.ok(v.hides(v.near.get(k), x, y, x + d.dx * sg * 2, y + d.dy * sg * 2)); assert.ok(!v.hides(v.near.get(k), x, y, x - d.dx * sg * 2, y - d.dy * sg * 2)); n++; } } }
  assert.ok(n > 10);
});

test('an inner wall runs on as one line through a secret door', () => {
  let n = 0;
  for (const type of ['tower', 'fortress']) for (let seed = 1; seed <= 12; seed++) { const m = one(type, seed), W = g.innerWalls(m);
    for (const d of m.doors) { if (!d.partition || d.type !== 'secret') continue; n++; const v = d.dx !== 0, L = Math.max(v ? d.rx : d.ry, v ? d.rx + d.dx : d.ry + d.dy), c = v ? d.ry : d.rx;
      const at = ([x0, y0, x1, y1]) => v ? [x0 === L && x1 === L, Math.min(y0, y1), Math.max(y0, y1)] : [y0 === L && y1 === L, Math.min(x0, x1), Math.max(x0, x1)];
      assert.equal(W.filter(e => { const [on, a, b] = at(e); return on && a <= c && b >= c + 1; }).length, 1);
      assert.ok(!W.some(e => { const [on, a, b] = at(e); return on && (Math.abs(b - c) < 0.01 || Math.abs(a - c - 1) < 0.01); }), `${type} ${seed}: a seam at the door`); } }
  assert.ok(n > 2, `only ${n}`);
});
