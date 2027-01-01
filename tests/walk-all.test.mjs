// Guard: no map type may be added without a walk test (see walk.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('every map type has a walk test', () => {
  const read = f => readFileSync(new URL(f, import.meta.url), 'utf8');
  const types = [...read('../scripts/mapcode.mjs').match(/const TYPES = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const lists = readdirSync(new URL('.', import.meta.url)).filter(f => /^walk-\d+\.test\.mjs$/.test(f)).map(f => read(f)).join('\n');
  const walked = new Set([...lists.matchAll(/walkTests\(\[([^\]]*)\]/g)].flatMap(m => [...m[1].matchAll(/["']([^"'/]+)/g)].map(q => q[1])));
  assert.ok(types.length >= 14);   // the area map has no walls: tokens move freely (area.test.mjs checks that)
  assert.deepEqual(types.filter(t => t !== 'area' && !walked.has(t)), [], 'map types without a walk test');
});
