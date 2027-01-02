// A changed picture gets a new file name, so Foundry, its thumbnail and other scenes never show or lose the wrong one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './helpers.mjs';
const A = await loadApp(), mark = b => A.contentMark(new Blob([b]));
test('image names follow the content', async () => {
  const a = new Uint8Array(200000).map((_, i) => i * 31), b = a.slice(); b[199999] ^= 1;
  assert.equal(await mark(a), await mark(a.slice())); assert.notEqual(await mark(a), await mark(b)); assert.match(await mark(a), /^[a-z0-9]{6,12}$/);
  const seen = new Set(); for (let k = 0; k < 3000; k++) { const c = a.slice(0, 500); c[k % 500] ^= 1 + (k / 500 | 0); seen.add(await mark(c)); } assert.equal(seen.size, 3000);
});
