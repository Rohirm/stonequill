// Every choice in the editor's menus must have its text in both languages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadApp, translator, design } from './helpers.mjs';
const src = readFileSync(new URL('../scripts/app.mjs', import.meta.url), 'utf8');
for (const lang of ['fi', 'en']) test(`menu texts exist (${lang})`, async () => {
  const t = translator(lang), ok = k => assert.ok(!t(k).includes('STONEQUILL.'), `no text for ${k}`), { startOptions } = await loadApp(); let n = 0;
  for (const [, key, list] of src.matchAll(/keyed\('(\w+)', \[([^\]]*)\]/g)) for (const [, v] of list.matchAll(/'(\w+)'/g)) { ok(`${key}.${v}`); n++; }
  assert.ok(n > 60);
  for (const tokens of [true, false]) for (const starts of ['none', 'npc', 'all']) { const list = startOptions({ ...design([{ type: 'dungeon', seed: 1 }]), tokens, starts }); assert.ok(list.some(([v]) => v === starts)); for (const [, k] of list) ok(k); }
  assert.doesNotMatch(src, /\bt\('STONEQUILL\.|, 'STONEQUILL\./);
  for (const m of readFileSync(new URL('../templates/stonequill.hbs', import.meta.url), 'utf8').matchAll(/localize ["']STONEQUILL\.([\w.]+)["']/g)) ok(m[1]);
});
