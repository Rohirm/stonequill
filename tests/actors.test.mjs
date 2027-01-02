// Actors and tokens against a small stand-in for Foundry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, design, buildAll, translator } from './helpers.mjs';
import { placeTokens, ensureActors, residents, actorName, creatureType, LIBRARY } from '../scripts/actors.mjs';
import { TOKEN_KINDS } from '../scripts/tokens.mjs';
import * as D from '../scripts/describe.mjs';
let lang = 'fi'; const tr = (k, d) => translator(lang)(k.replace('STONEQUILL.', ''), d);
globalThis.CONST = { TOKEN_DISPOSITIONS: { HOSTILE: -1, NEUTRAL: 0 }, TOKEN_DISPLAY_MODES: { OWNER_HOVER: 20 } };
// Drawing is checked by eye in a browser; here a canvas only has to accept every call.
const grad = { addColorStop() {} }, ctx = new Proxy({}, { get: (o, k) => k in o ? o[k] : String(k).startsWith('create') ? () => grad : () => {}, set: (o, k, v) => { if (typeof v === 'number') assert.ok(Number.isFinite(v)); o[k] = v; return true; } });
globalThis.Path2D = class { constructor() { return new Proxy(this, { get: () => (...a) => a.forEach(v => typeof v === 'number' && assert.ok(Number.isFinite(v), 'bad coordinate')) }); } };
globalThis.DOMMatrix = class { translate() { return this; } };
globalThis.document = { createElement: () => ({ getContext: () => ctx, toBlob: (f, type) => f(new Blob(['x'], { type })) }) };
function world() {
  let n = 0; const files = [], actors = [], folders = [], doc = d => ({ ...structuredClone(d), id: `a${n++}`, getFlag(_, k) { return this.flags?.stonequill?.[k]; } });
  globalThis.game = { i18n: { localize: tr, format: tr }, actors, folders, documentTypes: { Actor: ['base', 'Character', 'Creature', 'Loot'] } };
  globalThis.foundry = { applications: { apps: { FilePicker: { implementation: { upload: async (_, dir, f) => { files.push(`${dir}/${f.name}`); return { path: `${dir}/${f.name}` }; } } } } } };
  globalThis.Folder = { create: async d => { const f = doc(d); folders.push(f); return f; } };
  globalThis.Actor = { create: async d => { const a = doc(d); a.getTokenDocument = async (data, o) => { assert.ok(o.parent); return { toObject: () => ({ _id: 'x', actorId: a.id, ...structuredClone(a.prototypeToken), ...data }) }; }; actors.push(a); return a; } };
  const flags = {}, tokens = [], scene = { getFlag: (_, k) => flags[k], setFlag: async (_, k, v) => { flags[k] = v; }, createEmbeddedDocuments: async (type, a) => { assert.equal(type, 'Token'); tokens.push(...a); } };
  const place = (d, sc = scene) => { const floors = buildAll(d); return placeTokens(sc, { levels: floors.map((_, i) => ({ _id: `L${i}`, elevation: { bottom: i ? -10 * i : 0 } })) }, floors, 100, 'w/tokens', d.hideFoes); };
  return { files, actors, folders, tokens, scene, place, fresh: () => { const f = {}, tk = []; return { tokens: tk, scene: { ...scene, getFlag: (_, k) => f[k], setFlag: async (_, k, v) => { f[k] = v; }, createEmbeddedDocuments: async (_, a) => tk.push(...a) } }; } };
}
const map = (inhabitants, o = {}) => design([{ type: 'dungeon', seed: 3, inhabitants }, { type: 'dungeon', seed: 4, inhabitants: 'undead' }], { stairSeed: 5, tokens: true, ...o });

test('every inhabitant becomes one hidden token in the middle of its own cell', async () => {
  const w = world(), d = map('orcs'), floors = buildAll(d); await w.place(d);
  const want = floors.flatMap(({ m }, i) => m.start.folk.flatMap(s => s.cells.map(([x, y]) => `L${i} ${x * 100 - 50} ${y * 100 - 50}`)));
  assert.deepEqual(w.tokens.map(q => `${q.level} ${q.x} ${q.y}`).sort(), want.sort());
  for (const q of w.tokens) { assert.equal(q.hidden, true); assert.equal(q._id, undefined); assert.ok(Number.isInteger(q.x) && Number.isInteger(q.y)); assert.doesNotMatch(q.texture.src, /\*/); assert.ok(w.files.includes(q.texture.src), q.texture.src); assert.equal(q.elevation, q.level === 'L0' ? 0 : -10); }
  assert.ok(w.actors.length < 8 && w.tokens.length > 20);
  assert.ok(w.actors.every(a => a.type === 'Creature'));
});
test('ordinary folk are visible at once, on the same map everyone else stays hidden', async () => {
  const w = world(); await w.place(map('locals')); const at = l => w.tokens.filter(q => q.level === l);
  assert.ok(at('L0').length && at('L0').every(q => q.hidden === false && q.disposition === 0)); assert.ok(at('L1').length && at('L1').every(q => q.hidden === true));
});
test('enemies can be visible from the start', async () => {
  const w = world(); await w.place(map('orcs', { hideFoes: false })); assert.ok(w.tokens.length > 20 && w.tokens.every(q => q.hidden === false)); assert.ok(w.tokens.some(q => q.disposition !== 0), 'still enemies');
});
test('an update adds nothing, and another map reuses the same actors untouched', async () => {
  const w = world(); await w.place(map('orcs')); const n = w.tokens.length;
  assert.equal(await w.place(map('orcs')), 0); assert.equal(w.tokens.length, n);
  const orc = w.actors.find(a => a.getFlag('', 'kind') === 'orc'), made = w.actors.length; orc.name = 'Grak'; orc.prototypeToken = { ...orc.prototypeToken, name: 'Grak', randomImg: false, texture: { src: 'my/grak.png' } };
  const f = w.fresh(); await w.place(map('orcs'), f.scene);
  assert.equal(w.actors.length, made); const own = f.tokens.filter(q => q.actorId === orc.id); assert.ok(own.length && own.every(q => q.texture.src === 'my/grak.png' && q.name.startsWith('Grak ')));
});
test('all inhabitant groups are the species the journal tells about', () => {
  for (const who of g.INHABITANTS) for (let seed = 1; seed <= 9; seed++) { const [{ m, opt }] = buildAll(design([{ type: 'dungeon', seed, inhabitants: who }], { tokens: true })), r = residents(m, opt);
    if (who === 'abandoned') { assert.equal(r.length, 0); continue; } if (who === 'locals') continue; lang = 'fi';
    const told = translator('fi')(`Desc.Folk.Name.${D.speciesOf(who, seed)}`).split('|')[0], key = r.find(q => !q.key.startsWith('lead-') && q.key !== 'prisoner')?.key; if (key) assert.equal(actorName(key).toLowerCase(), told); }
});
test('the library has every actor once, with names, folders and separate images', async () => {
  for (lang of ['fi', 'en']) { const w = world(), { made } = await ensureActors(LIBRARY, 'w/tokens');
    assert.equal(made, LIBRARY.length); assert.equal((await ensureActors(LIBRARY, 'w/tokens')).made, 0);
    assert.equal(new Set(w.actors.map(a => a.name)).size, LIBRARY.length); assert.ok(w.actors.every(a => !/STONEQUILL|undefined|[{}]/.test(a.name) && a.folder)); assert.equal(w.folders.length, 7);
    assert.equal(new Set(w.files).size, TOKEN_KINDS.length * 3 + LIBRARY.length - TOKEN_KINDS.length);
    // A wildcard must only match its own three images
    for (const a of w.actors.filter(x => x.prototypeToken.randomImg)) { const [p, q] = a.prototypeToken.texture.src.split('*'); assert.equal(w.files.filter(f => f.startsWith(p) && f.endsWith(q)).length, 3, a.name); } }
});
test('the creature type of other systems', () => {
  assert.equal(creatureType(['base', 'character', 'npc', 'vehicle']), 'npc'); assert.equal(creatureType(['Loot', 'hero']), 'hero'); assert.equal(creatureType(['base', 'x.monster']), 'x.monster');
});
test('with tokens the inhabitants get no markers, the players still do', () => {
  const d = map('orcs', { starts: 'all' }), [{ m, opt }] = buildAll(d); assert.deepEqual(D.describeFloor(m, opt, d, 0, translator('fi'), () => 'F').marks.map(q => q.kind), ['party']);
});
test('art uploads run a few at a time, and a failed one stops before its actor is created', async () => {
  lang = 'en'; const w = world(), FP = foundry.applications.apps.FilePicker.implementation, save = FP.upload;
  let running = 0, most = 0;
  FP.upload = async (...a) => { most = Math.max(most, ++running); await new Promise(r => setImmediate(r)); running--; return a[2].name.startsWith('townswoman') ? { status: 'error', message: 'disk full' } : save(...a); };
  await assert.rejects(ensureActors(['townsman', 'townswoman'], 'w/tokens'), /disk full/);
  assert.equal(most, 4); assert.deepEqual(w.actors.map(a => a.getFlag('stonequill', 'kind')), ['townsman']);
});
test('a failed upload keeps the actors made before it, and a rerun makes only the rest', async () => {
  lang = 'en'; const w = world(), FP = foundry.applications.apps.FilePicker.implementation, save = FP.upload, keys = ['townsman', 'townswoman', 'innkeeper', 'cook', 'server'];
  FP.upload = async (...a) => a[2].name.startsWith('innkeeper') ? {} : save(...a);
  await assert.rejects(ensureActors(keys, 'w/tokens'), /SaveFailed|Saving the image failed/);
  assert.deepEqual(w.actors.map(a => a.getFlag('stonequill', 'kind')), ['townsman', 'townswoman']);
  FP.upload = save;
  assert.equal((await ensureActors(keys, 'w/tokens')).made, 3);
});
test('actors and folders are created one at a time, also when creating takes a while', async () => {
  lang = 'en'; const w = world(), createFolder = Folder.create, createActor = Actor.create;
  const slow = create => async d => { await new Promise(r => setImmediate(r)); return create(d); };
  Folder.create = slow(createFolder); Actor.create = slow(createActor);
  await ensureActors(LIBRARY, 'w/tokens');
  assert.equal(w.folders.length, 7); assert.equal(w.actors.length, LIBRARY.length);
});
