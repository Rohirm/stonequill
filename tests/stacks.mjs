// Seven-floor stacks. Split into several test files so that they run at the same time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, SIZES, FLOOR, CAVE, buildAll, stairMismatch, inWall, loadApp } from './helpers.mjs';
export async function stackTests(types) {
  const A = await loadApp();
  for (const type of types) for (const size of SIZES) test(`${type} ${size}: floors can be added up and down to the limit`, () => {
    for (let k = 0; k < (type === 'fortress' || type === 'castle' ? 12 : 3); k++) {
      const d = { ...A.DEFAULT_DESIGN(), ...A.defaultStack(type), size, stairSeed: 900 + k };
      for (let r = 0; r < 8; r++) A.addFloorTo(d, (r + k) % 2 ? 'up' : 'down');
      d.floors.forEach((f, i) => { f.seed = 500 + k * 7 + i; });
      assert.ok(d.floors.length <= g.MAX_FLOORS);
      const maps = buildAll(d).map(f => f.m);
      assert.deepEqual(stairMismatch(d, maps), [], `seed ${k}`);
      for (const m of maps) for (const s of m.stairs) {
        if (type === 'fortress' || type === 'castle') assert.ok(!inWall(m, s), `seed ${k}: stairs in a wall at ${s.x},${s.y}`);
        if (!m.orientOf) for (let j = s.y; j < s.y + s.h; j++) for (let i = s.x; i < s.x + s.w; i++)
          assert.ok([FLOOR, CAVE].includes(m.grid[j * m.cols + i]) || (type === 'fortress' && m.grid[j * m.cols + i] === 3), `seed ${k}: stairs off the floor at ${i},${j}`);
      }
    }
  });
}
