// Every map type builds in all sizes and densities. Split into several test files so that they run at the same time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, SIZES, design, build } from './helpers.mjs';
const TAVERN = ['village', 'harbor', 'city', 'mansion', 'castle', 'inn'];
const ground = t => TAVERN.includes(t) ? { part: 'ground' } : {};

export function buildTests(types) {
  for (const type of types) test(`${type}: builds in every size and exports walls`, () => {
    for (const size of SIZES) for (let k = 1; k <= 10; k++) {
      const { m, opt } = build(design([{ type, ...ground(type), seed: 40 + k }], { size, stairSeed: 900 + k }));
      const walls = g.foundryGeometry(m, opt, 100);
      assert.ok(type === 'encounter' || walls.length > 0, `${size}/${k}: no walls`);
      assert.ok(walls.every(w => w.c.every(Number.isFinite)), `${size}/${k}: broken wall coordinate`);
    }
  });

  for (const type of types) test(`${type}: works at every density step`, () => {
    for (let density = 0; density <= 5; density += 0.25) build(design([{ type, ...ground(type), density, seed: 600 }]));
  });
}
