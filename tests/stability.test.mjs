// Saved scenes store only seeds and options, so a generator change can silently redraw old maps.
// This compares every map type with a stored fingerprint. If a change is intended:
//   node tests/update-snapshots.mjs
// Skipped on CI: another Node version may round trigonometry differently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fingerprints } from './fingerprints.mjs';
test('saved maps are redrawn the same', { skip: !!process.env.CI }, () => {
  const old = JSON.parse(readFileSync(new URL('./snapshots.json', import.meta.url), 'utf8')), now = fingerprints();
  assert.deepEqual(Object.keys(now).filter(k => now[k] !== old[k]), [], 'these maps changed');
});
