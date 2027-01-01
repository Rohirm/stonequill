// Quick check for the release workflow: the package is whole and every map type works. Takes seconds.
// The full suite (node --test tests/*.test.mjs) is run on the developer's computer before a version tag is pushed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { g, TYPES, design, buildAll, loadApp } from './helpers.mjs';
const root = new URL('../', import.meta.url), read = p => readFileSync(new URL(p, root), 'utf8'), info = JSON.parse(read('module.json'));
test('every file the module needs is in the package', () => {
  for (const p of [...info.esmodules, ...info.styles, ...info.languages.map(l => l.path), 'README.md', 'LICENSE', 'CHANGELOG.md']) assert.ok(existsSync(new URL(p, root)), p);
  for (const f of readdirSync(new URL('scripts/', root))) {
    const src = read(`scripts/${f}`);
    for (const [, p] of src.matchAll(/from '(\.\/[^']+)'/g)) assert.ok(existsSync(new URL(`scripts/${p}`, root)), `${f} imports ${p}`);
    for (const [, p] of src.matchAll(/modules\/stonequill\/([\w./-]+\.\w+)/g)) assert.ok(existsSync(new URL(p, root)), `${f} uses ${p}`);
  }
});
test('the module starts', async () => {
  const hooks = []; globalThis.Hooks = { on: n => hooks.push(n), once: n => hooks.push(n) };
  const app = await loadApp(); assert.equal(typeof app.StonequillApp.open, 'function');
  await import('../scripts/main.mjs'); assert.ok(hooks.includes('init') && hooks.includes('renderSceneDirectory'));
});
test('both languages have the same texts', () => {
  const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => typeof v === 'object' ? keys(v, `${p}${k}.`) : [p + k]).sort();
  const [en, fi] = ['en', 'fi'].map(l => keys(JSON.parse(read(`lang/${l}.json`)))); assert.ok(en.length > 500); assert.deepEqual(fi, en);
});
for (const type of [...TYPES, 'area']) test(`${type}: the default map becomes a scene`, async () => {
  const app = await loadApp(), d = { ...design([{ type }]), ...app.defaultStack(type), size: 's' }; d.floors.forEach((f, i) => { f.seed = 7 + i; });
  const all = buildAll(d), s = g.foundryScene(all.map(f => ({ ...f, src: 'x.webp' })), d, 100);
  assert.equal(s.levels.length, d.floors.length); assert.ok(s.width > 0 && s.height > 0); if (type !== 'area') assert.ok(s.walls.length > 0);
  assert.doesNotMatch(JSON.stringify(s), /NaN|undefined/);
});
