// Saved scenes store only seeds and options, so a generator change can silently redraw old maps.
// This compares every map type with a stored fingerprint. If a change is intended:
//   node tests/update-snapshots.mjs
// Skipped on CI: another Node version may round trigonometry differently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fingerprints } from './fingerprints.mjs';
import { steadySort } from '../scripts/generator.mjs';
test('saved maps are redrawn the same', { skip: !!process.env.CI }, () => {
  const old = JSON.parse(readFileSync(new URL('./snapshots.json', import.meta.url), 'utf8')), now = fingerprints();
  assert.deepEqual(Object.keys(now).filter(k => now[k] !== old[k]), [], 'these maps changed');
});
// The order and the calls are those of Node 24, whose maps the stored fingerprints hold.
test('a sort with random comparisons takes the same steps on every engine', () => {
  const calls = [], answers = [-1, 1, 1, -1, 1, -1, -1, 1];
  const sorted = steadySort([0, 1, 2, 3, 4, 5], (a, b) => { calls.push(`${a}${b}`); return answers[calls.length % 8]; });
  assert.equal(`${sorted.join('')} ${calls.join(' ')}`, '015432 10 21 32 31 32 43 41 54 51');
});
