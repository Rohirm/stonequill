// Updating the viewed scene: new regions wait until the map has been redrawn, and stray white region highlights are removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './helpers.mjs';
const A = await loadApp();
const fakeScene = log => { const none = []; return { id: 's', flags: { stonequill: { version: 9, design: {} } }, walls: none, regions: none, lights: none, tiles: none, tokens: none, levels: [{ id: 'L' }],
  createEmbeddedDocuments: async type => { log.push([type, !!globalThis.canvas.loading]); }, updateEmbeddedDocuments: async () => {}, deleteEmbeddedDocuments: async () => {},
  update: async () => { canvas.loading = true; setTimeout(() => { canvas.loading = false; setTimeout(() => { canvas.loading = true; setTimeout(() => { canvas.loading = false; }, 150); }, 20); }, 200); } }; };
const data = { levels: [{ _id: 'L' }], flags: { stonequill: {} }, walls: [{}], regions: [{}], lights: [{}], tiles: [{}] };
test('regions are created after every queued redraw has finished', async () => {
  const log = [], scene = fakeScene(log); globalThis.canvas = { scene, loading: false }; await A.replaceSceneContent(scene, data);
  assert.deepEqual(log.map(x => x[0]), ['Wall', 'Region', 'AmbientLight', 'Tile']); assert.ok(log.every(x => !x[1]), 'created during a redraw');
});
test('a scene that is not on screen is updated without waiting', async () => { const log = [], scene = fakeScene(log); scene.update = async () => {}; globalThis.canvas = { scene: { id: 'other' }, loading: true }; const t = Date.now(); await A.replaceSceneContent(scene, data); assert.equal(log.length, 4); assert.ok(Date.now() - t < 200); });
test('only highlights of regions that are gone are removed', () => {
  const layer = { _highlights: { children: [] } }, add = (name, region) => { const mesh = { name, region, destroy() { layer._highlights.children = layer._highlights.children.filter(x => x !== this); } }; layer._highlights.children.push(mesh); };
  const live = { document: {} }; live.document._object = live; const old = { document: { _object: live } }; add('live', live); add('gone', { destroyed: true, document: {} }); add('replaced', old); add('preview', { isPreview: true, document: { _object: live } });
  assert.equal(A.clearStrayRegions(layer), 2); assert.deepEqual(layer._highlights.children.map(c => c.name), ['live', 'preview']); assert.equal(A.clearStrayRegions(undefined), 0);
});
