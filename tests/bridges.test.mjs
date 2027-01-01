// Plank bridges over rivers, streams and moats: the deck follows the bends of the road and reaches dry land at both ends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, SIZES, design, build } from './helpers.mjs';
const CASES = [['encounter', { encSite: 'ambush' }, 1], ['encounter', { encSite: 'battlefield', encWater: 'river', encRoad: true }, 1], ['village', { stream: 'stream' }, 0], ['castle', { part: 'ground', moat: 'moat' }, 0]];
for (const [type, o, always] of CASES) test(`${type} ${o.encSite ?? ''}: bridges fit the road and the banks`, () => {
  let n = 0, ends = 0, wetEnds = 0;
  for (const size of SIZES) for (let seed = 1; seed <= 25; seed++) {
    const { m } = build(design([{ type, seed, density: 5, ...o }], { size })), tag = `${type} ${size} ${seed}`; if (!m.stream || m.stream.lake) { assert.ok(!always, tag); continue; }
    const B = g.streamBridges(m); if (always) assert.ok(B.length >= 1, `${tag}: a bridge`); n += B.length;
    for (const b of B) {
      assert.equal(b.L.length, b.R.length);
      for (let k = 0; k < b.L.length; k++) { const [p, q] = [b.L[k], b.R[k]], mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; for (const s of [p, q, mid]) assert.ok(m.roadDist(...s) < 0.12, `${tag}: deck leaves the road by ${m.roadDist(...s).toFixed(2)}`); if (k) for (const E of [b.L, b.R]) assert.ok(Math.hypot(E[k][0] - E[k - 1][0], E[k][1] - E[k - 1][1]) < 0.4, `${tag}: smooth rail`); }
      for (const k of [0, b.L.length - 1]) for (const p of [b.L[k], b.R[k]]) if (p[0] > 0 && p[1] > 0 && p[0] < m.cols && p[1] < m.rows) { ends++; if (m.streamDist(...p) < 0.05) wetEnds++; }
    }
    // Every place where the middle of the road is over water lies on a deck
    for (const r of m.roads) for (const p of r.pts) if (m.streamDist(...p) < 0) assert.ok(B.some(b => b.L.some((l, k) => Math.hypot((l[0] + b.R[k][0]) / 2 - p[0], (l[1] + b.R[k][1]) / 2 - p[1]) < 0.15)), `${tag}: road over open water`);
  }
  assert.ok(n > 5, `${n} bridges`); assert.ok(wetEnds <= ends * 0.02, `${wetEnds}/${ends} corners in the water`);
});
