// The journal sync against a small stand-in for Foundry's documents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, design, buildAll, loadApp, translator } from './helpers.mjs';
const A = await loadApp(), tr = translator('en');
game.i18n = { localize: k => tr(k.replace('STONEQUILL.', '')), format: (k, d) => tr(k.replace('STONEQUILL.', ''), d) };

// Foundry adds array methods to Set.
class FSet extends Set { some(f) { return [...this].some(f); } }
let uid = 0;
class Coll extends Map { get contents() { return [...this.values()]; } filter(f) { return this.contents.filter(f); } map(f) { return this.contents.map(f); } [Symbol.iterator]() { return this.values(); } }
const merge = (a, b) => { for (const [k, v] of Object.entries(b)) if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Set)) merge(a[k] ??= {}, v); else a[k] = v; return a; };
const add = (coll, arr) => arr.map(x => { const o = { ...structuredClone(x), id: `id${uid++}` }; if (o.levels) o.levels = new FSet(o.levels); coll.set(o.id, o); return o; });
function world() {
  const journals = new Map();
  game.journal = { get: id => journals.get(id) };
  globalThis.JournalEntry = { create: async d => {
    const pages = new Coll(), e = { id: `id${uid++}`, name: d.name, pages,
      createEmbeddedDocuments: async (_, a) => add(pages, a), updateEmbeddedDocuments: async (_, a) => a.forEach(({ _id, ...u }) => merge(pages.get(_id), u)), deleteEmbeddedDocuments: async (_, ids) => ids.forEach(i => pages.delete(i)) };
    add(pages, d.pages); journals.set(e.id, e); return e;
  } };
  const notes = new Coll(), flags = {};
  const scene = { id: 'scene', name: 'Map', notes, getFlag: (_, k) => flags[k], setFlag: async (_, k, v) => { flags[k] = v; },
    updateEmbeddedDocuments: async (_, a) => a.forEach(({ _id, ...u }) => merge(notes.get(_id), u)), createEmbeddedDocuments: async (_, a) => add(notes, a), deleteEmbeddedDocuments: async (_, ids) => ids.forEach(i => notes.delete(i)) };
  const sync = async (d, ids) => { const floors = buildAll(d); return A.syncRoomNotes(scene, { levels: d.floors.map((_, i) => ({ _id: ids?.[i] ?? `L${i}`, name: `Floor ${i + 1}`, elevation: { bottom: 0 } })) }, floors, 100, d); };
  return { scene, sync, pages: () => [...journals.values()][0].pages.contents.sort((a, b) => a.sort - b.sort) };
}
const two = (o = {}) => design([{ type: 'dungeon', seed: 3 }, { type: 'dungeon', seed: 4 }], { stairSeed: 5, ...o });
const ofRoom = (w, name) => w.pages().find(p => p.name.startsWith(name));

test('a new scene gets an overview and a described page for every room', async () => {
  const w = world(), d = two(); await w.sync(d);
  const labels = buildAll(d).reduce((n, f) => n + f.m.labels.length, 0);
  assert.equal(w.pages().length, labels + 2);
  assert.equal(w.scene.notes.size, labels);
  assert.ok(w.pages().every(p => p.text.content.length > 60));
  assert.match(w.pages()[0].name, /Overview/);
  const ids = new Set(w.pages().map(p => p.id));
  assert.ok(w.scene.notes.contents.every(n => ids.has(n.pageId)));
  assert.ok(w.scene.notes.contents.every(n => w.pages().find(p => p.id === n.pageId).name === n.flags.stonequill.room), 'notes open the right page');
});

test('updating an unchanged map changes nothing', async () => {
  const w = world(); await w.sync(two());
  const before = JSON.stringify(w.pages()); await w.sync(two());
  assert.equal(JSON.stringify(w.pages()), before);
});

test('own text is kept when only the furniture changes', async () => {
  const w = world(); await w.sync(two());
  const p = w.pages().find(q => /Contents:<\/strong> (?!nothing)/.test(q.text.content) && !q.flags.stonequill.overview), edited = w.pages().find(q => q !== p && /Contents:<\/strong> (?!nothing)/.test(q.text.content) && !q.flags.stonequill.overview);
  p.text.content = p.text.content.replace('<hr><p></p>', '<hr><p>The orc has the key.</p>');
  edited.text.content = '<p>Entirely mine</p>';
  const r = await w.sync(two({ furniture: false }));
  assert.equal(r.renamed, 0);
  assert.match(p.text.content, /nothing of note.*<hr><p>The orc has the key\.<\/p>$/s);
  assert.equal(edited.text.content, '<p>Entirely mine</p>');
});

test('a changed floor drops untouched pages and keeps written ones as old', async () => {
  const w = world(); await w.sync(two());
  const p = ofRoom(w, 'Floor 2 1 '); p.text.content = p.text.content.replace('<p></p>', '<p>Mine</p>');
  const d = two(); d.floors[1].seed = 77;
  const r = await w.sync(d);
  assert.equal(r.renamed, 1);
  assert.match(p.name, /old/);
  const labels = buildAll(d).reduce((n, f) => n + f.m.labels.length, 0);
  assert.equal(w.pages().length, labels + 2 + 1);
  assert.equal(w.scene.notes.size, labels);
});

test('a removed floor also loses its overview', async () => {
  const w = world(); await w.sync(two());
  const one = design([{ type: 'dungeon', seed: 3 }]); await w.sync(one);
  assert.equal(w.pages().filter(p => p.flags.stonequill.overview).length, 1);
});

test('empty pages from an older version are filled in', async () => {
  const w = world(); await w.sync(two({ descriptions: false }));
  assert.ok(w.pages().every(p => p.text.content === ''));
  assert.equal(w.pages().length, w.scene.notes.size, 'no overview when descriptions are off');
  const mine = w.pages()[0]; mine.text.content = '<p>Mine</p>';
  await w.sync(two());
  assert.equal(mine.text.content, '<p>Mine</p>');
  assert.ok(w.pages().filter(p => p !== mine).every(p => p.text.content.length > 60));
});

test('an encounter without numbered rooms still gets its overview', async () => {
  const w = world(); await w.sync(design([{ type: 'encounter', seed: 5 }]));
  assert.equal(w.pages().length, 1);
  assert.equal(w.scene.notes.size, 0);
});

test('new inhabitants rename and rewrite the pages but keep own text in place', async () => {
  const w = world(); await w.sync(two());
  const before = w.pages().length, pages = w.pages().filter(p => !p.flags.stonequill.overview);
  pages[0].text.content = pages[0].text.content.replace('<p></p>', '<p>Mine</p>');
  pages[1].name = 'My own name'; pages[2].text.content = '<p>All mine</p>';
  const d = two(); d.floors.forEach(f => { f.inhabitants = 'beasts'; });
  const r = await w.sync(d);
  assert.equal(r.renamed, 0); assert.equal(w.pages().length, before);
  assert.match(pages[0].text.content, /Inhabitants:.*<hr><p>Mine<\/p>$/s);
  assert.equal(pages[1].name, 'My own name'); assert.match(pages[1].text.content, /Inhabitants:/);
  assert.equal(pages[2].text.content, '<p>All mine</p>'); assert.match(pages[2].name, /Lair|Empty/);
  for (const n of w.scene.notes.contents) { const p = w.pages().find(q => q.id === n.pageId); if (p !== pages[1]) assert.equal(p.name, n.flags.stonequill.room); }
  const again = JSON.stringify(w.pages()); await w.sync(d); assert.equal(JSON.stringify(w.pages()), again);
});

const HIDDEN = { traps: 'many', locks: true, treasure: true };
const marksOf = w => w.scene.notes.contents.filter(n => n.flags.stonequill.hidden);
test('traps and treasure get GM notes that open the overview, without duplicates', async () => {
  const w = world(), d = two(HIDDEN); await w.sync(d);
  const want = buildAll(d).reduce((n, f) => n + f.m.hidden.traps.length + f.m.hidden.treasure.length, 0);
  assert.ok(want > 4); assert.equal(marksOf(w).length, want);
  for (const n of marksOf(w)) { assert.ok(n.entryId); assert.equal(w.pages().find(p => p.id === n.pageId).flags.stonequill.overview, [...n.levels][0]); }
  const before = JSON.stringify(w.pages()); await w.sync(d);
  assert.equal(marksOf(w).length, want); assert.equal(JSON.stringify(w.pages()), before);
  await w.sync(two()); assert.equal(marksOf(w).length, 0);
  assert.ok(w.pages().every(p => !/Traps:|Sign:/.test(p.text.content)));
});

test('with room descriptions off the traps still have a page', async () => {
  const w = world(); await w.sync(two({ ...HIDDEN, descriptions: false }));
  assert.ok(marksOf(w).length > 0);
  for (const n of marksOf(w)) assert.match(w.pages().find(p => p.id === n.pageId).text.content, /Sign:|Treasure/);
  assert.ok(w.pages().filter(p => !p.flags.stonequill.overview).every(p => p.text.content === ''));
});

test('starting positions are GM notes too, and go away when turned off', async () => {
  const w = world(), d = two({ starts: 'all' }); await w.sync(d);
  const kinds = marksOf(w).map(n => n.flags.stonequill.hidden);
  assert.equal(kinds.filter(k => k === 'party').length, 1);
  for (const n of marksOf(w)) { assert.ok(n.entryId && n.pageId); assert.match(n.texture.src, /^icons\/svg\/[a-z-]+\.svg$/); }
  await w.sync(d); assert.equal(marksOf(w).length, kinds.length);
  await w.sync(two()); assert.equal(marksOf(w).length, 0);
});
test('every inhabitant marker has its own icon', async () => {
  const w = world(), d = two({ starts: 'all' }); d.floors[0].inhabitants = 'orcs'; d.floors[1].inhabitants = 'undead'; await w.sync(d);
  assert.ok(marksOf(w).length > 6); for (const n of marksOf(w)) assert.doesNotMatch(n.texture.src, /undefined/);
});

test('turning tokens on in an existing scene removes the inhabitant markers', async () => {
  const w = world(), d = o => design([{ type: 'dungeon', seed: 3, inhabitants: 'orcs' }], { starts: 'npc', ...o }), own = () => w.scene.notes.contents.filter(n => /orc/i.test(n.text ?? '')).length;
  await w.sync(d()); assert.ok(own() > 3); await w.sync(d({ tokens: true })); assert.equal(own(), 0);
});

test('area map: renaming a place renames its page, and a page with its own scene is never deleted', async () => {
  const w = world(), d = design([{ type: 'area', seed: 3 }]); await w.sync(d);
  const key = buildAll(d)[0].m.area.places[0].key, page = w.pages().find(p => p.flags.stonequill.place === key), id = page.id; assert.match(page.name, new RegExp(`^${key} – `));
  page.flags.stonequill.placeScene = 'X';
  await w.sync(design([{ type: 'area', seed: 3, renames: { seed: 3, names: { [key]: 'Oma Nimi' } } }]));
  assert.match(w.pages().find(p => p.id === id).name, /^Oma Nimi – /);
  await w.sync(design([{ type: 'area', seed: 44 }]));
  assert.ok(w.pages().find(p => p.id === id), 'the linked page is kept');
});
