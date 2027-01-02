// A changed picture gets a new file name, so Foundry, its thumbnail and other scenes never show or lose the wrong one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadApp } from './helpers.mjs';
const A = await loadApp(), mark = b => A.contentMark(new Blob([b]));
test('image names follow the content', async () => {
  const a = new Uint8Array(200000).map((_, i) => i * 31), b = a.slice(); b[199999] ^= 1;
  assert.equal(await mark(a), await mark(a.slice())); assert.notEqual(await mark(a), await mark(b)); assert.match(await mark(a), /^[a-z0-9]{6,12}$/);
  const seen = new Set(); for (let k = 0; k < 3000; k++) { const c = a.slice(0, 500); c[k % 500] ^= 1 + (k / 500 | 0); seen.add(await mark(c)); } assert.equal(seen.size, 3000);
});
test('floors and roofs are saved under marked names, and roofs are still recognised', () => {
  const app = readFileSync(new URL('../scripts/app.mjs', import.meta.url), 'utf8'), main = readFileSync(new URL('../scripts/main.mjs', import.meta.url), 'utf8');
  assert.match(app, /upload\(blob, folder, `\$\{base\}-\$\{await contentMark\(blob\)\}`\)/); assert.match(app, /katto-\$\{k \+ 1\}-\$\{await contentMark\(rb\)\}/);
  const re = new RegExp(main.match(/\/(-katto-[^/]+)\//)[1]); for (const n of ['kartta-city-5-100px-katto-12.webp', 'kartta-city-5-100px-k2-katto-3-a1b2c3.webp']) assert.match(n, re);
});
