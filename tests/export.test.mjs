// The export against stand-ins for the canvas and Foundry's upload: which pictures are stored, and where the scene points.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as settle } from 'node:timers/promises';
import { design, loadApp } from './helpers.mjs';

const roofPattern = new RegExp(readFileSync(new URL('../scripts/main.mjs', import.meta.url), 'utf8').match(/\/(-katto-[^/]+)\//)[1]);

// A canvas only has to accept every drawing call. Its picture is its serial number and the size it had when encoded.
let serial = 0;
function canvas() {
  const id = serial++, size = { width: 300, height: 150 };
  const gradient = { addColorStop() {} };
  const context = new Proxy({}, {
    get: (state, key) => key in state ? state[key]
      : key === 'measureText' ? text => ({ width: String(text).length * 5, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 2 })
      : key === 'getImageData' || key === 'createImageData' ? (a, b, w = a, h = b) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) })
      : key === 'getTransform' ? () => new DOMMatrix()
      : String(key).startsWith('create') ? () => gradient : () => {},
    set: (state, key, value) => { state[key] = value; return true; },
  });
  return Object.assign(size, { style: {}, getContext: () => context, toBlob: (done, type) => { const picture = `${id} ${size.width}x${size.height}`; setImmediate(done, new Blob([picture], { type })); } });
}
globalThis.document = { createElement: canvas };
globalThis.Path2D = class { constructor() { return new Proxy(this, { get: () => () => {} }); } };
globalThis.DOMMatrix = class { translate() { return this; } scale() { return this; } rotate() { return this; } };

async function run(d, { fail = () => false } = {}) {
  const { StonequillApp } = await loadApp(), stored = new Map(), target = { innerHTML: '' };
  let running = 0, most = 0, uploads = 0;
  const upload = async (_, dir, file) => {
    const turn = uploads++;
    most = Math.max(most, ++running);
    for (let i = 0; i < 3 - turn % 3; i++) await settle(); // later uploads may finish first
    running--;
    if (fail(file.name)) return {};
    const path = `${dir}/${file.name}`;
    stored.set(path, await file.text());
    return { path };
  };
  foundry.applications.apps = { FilePicker: { implementation: { upload, browse: async () => ({}), createDirectory: async () => {} } } };
  game.settings = { get: () => 'maps' }; game.world = { id: 'w' };
  globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
  const build = () => new StonequillApp().buildFloors(d, 50, target);
  return { build, stored, target, most: () => most };
}

test('every floor, roof and loose item points at its own stored picture', async () => {
  const d = design([{ type: 'village', seed: 5 }, { type: 'dungeon', seed: 3 }], { looseItems: true });
  const { build, stored, most } = await run(d), floors = await build();
  assert.deepEqual(floors.map(f => f.opt.type), ['village', 'dungeon']);
  floors.forEach((f, i) => assert.match(f.src, new RegExp(`-k${i + 1}-\\w+\\.webp$`)));
  const roofs = floors[0].roofs, items = floors.flatMap(f => f.loose);
  assert.equal(roofs.length, floors[0].m.houses.filter(h => !h.noRoof).length);
  assert.ok(roofs.length && items.length);
  roofs.forEach(r => assert.match(r.src, roofPattern));
  items.forEach(q => assert.match(q.src, new RegExp(`/furniture/${q.img}-50-\\w+\\.webp$`)));
  const used = [...floors.map(f => f.src), ...roofs.map(r => r.src), ...new Set(items.map(q => q.src))];
  assert.deepEqual([...stored.keys()].sort(), used.sort());
  assert.equal(new Set(stored.values()).size, stored.size);
  for (const picture of stored.values()) assert.doesNotMatch(picture, / 0x0$/);
  assert.ok(most() > 1 && most() <= 4, `${most()} uploads at once`);
});

test('a picture Foundry did not store stops the export', async () => {
  const { build } = await run(design([{ type: 'village', seed: 5 }]), { fail: name => name.includes('-katto-2-') });
  await assert.rejects(build(), /SaveFailed/);
});
