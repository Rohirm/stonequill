// Split into several test files so that they run at the same time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SIZES, design, buildAll, stairMismatch, inWall } from './helpers.mjs';
export const stairTests = types => { for (const type of types) test(`${type}: stairs line up and are never in a wall`, () => {
  for (const size of SIZES) for (const direction of ['up', 'down']) for (const stairsPerLink of [1, 3]) for (let k = 1; k <= 3; k++) {
    const towerShape = ['random', 'round', 'oval', 'square', 'oct'][k % 5];
    const d = design([0, 1, 2].map(n => ({ type: type === 'fortress' && n ? 'tower' : type, seed: 400 + k * 3 + n, towerShape })), { size, direction, stairsPerLink, stairSeed: 600 + k });
    const maps = buildAll(d);
    assert.deepEqual(stairMismatch(d, maps.map(f => f.m)), [], `${type} ${size} ${direction} ${k}`);
    for (const { m } of maps) for (const s of m.stairs) assert.ok(!inWall(m, s), `${type} ${size} ${direction} ${k}: stairs in wall at ${s.x},${s.y}`);
  }
}); };
