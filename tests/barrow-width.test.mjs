// Tokens must fit through every barrow passage. Tracing walls is slow, so this runs in its own file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, buildAll, SIZES } from './helpers.mjs';

// A token walks through the middle of a cell and needs room on both sides; only doors may stand in the way
test('every passage is open across its whole width', () => {
  const cross = (a, b, c, d) => { const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0; };
  for (const size of SIZES) for (const condition of ['intact', 'ruin']) for (const barrowShape of Object.keys(g.BARROW_SHAPES)) for (let k = 1; k <= (condition === 'ruin' ? 1 : barrowShape === 'passage' ? 5 : 2); k++) {
    const fl = buildAll(design([{ type: 'barrow', barrowShape, seed: k, density: 5 }, { type: 'barrow', barrowShape: barrowShape === 'field' ? 'random' : barrowShape, seed: k + 40, density: 5 }], { size, stairSeed: k, condition }));
    fl.forEach(({ m, opt }, i) => {
      const walls = g.foundryGeometry(m, opt, 100).filter(w => w.type === 'wall').map(w => [[w.c[0], w.c[1]], [w.c[2], w.c[3]]]), C = m.cols;
      for (const s of m.barrow.shapes.filter(q => q.corridor)) for (let y = s.y; y < s.y + s.h; y++) for (let x = s.x; x < s.x + s.w; x++) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (m.grid[(y + dy) * C + x + dx] !== 1) continue;
        for (const o of [-0.35, 0.02, 0.35]) { const a = [(x + 0.5 + o * Math.abs(dy)) * 100, (y + 0.5 + o * Math.abs(dx)) * 100], b = [a[0] + dx * 100, a[1] + dy * 100];
          assert.ok(!walls.some(([c, d]) => cross(a, b, c, d)), `${size}/${condition}/${barrowShape}/${k}/${i}: wall in the way at ${x},${y} towards ${dx},${dy}`); }
      }
    });
  }
});
