// Light buttons: who may use them, how far a character reaches, and what the GM's client accepts from a player.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFlame, inReach, onToggleQuery, registerFlames, drawFlames, LIGHT_BUTTONS } from '../scripts/flames.mjs';
import { g, design, build } from './helpers.mjs';
const tk = (x, y, o = {}) => ({ x, y, width: 1, height: 1, ...o });
const GM = { id: 'gm', isGM: true }, ANN = { id: 'ann', isGM: false };
function world({ me = GM, mode = 'all', paused = false, tokens = [], collide = false, level, dark = false, vision = true } = {}) {
  const lights = [['a', 550, 550, 360, true], ['b', 1550, 550, 360, true], ['w', 550, 560, 110, true], ['own', 560, 550, 360, false]].map(([id, x, y, angle, gen]) => ({ id, x, y, hidden: true, config: { angle }, flags: gen ? { stonequill: { gen: true } } : {}, levels: new Set(id === 'b' ? ['up'] : ['low']), async update(c) { Object.assign(this, c); } }));
  const scene = { id: 's', grid: { size: 100 }, lights, tokens: tokens.map(t => ({ ...t, isOwner: t.owner === me.id || me.isGM, testUserPermission: u => t.owner === u.id })) }; lights.get = id => lights.find(l => l.id === id); for (const l of lights) l.parent = scene;
  const hooks = {}, asked = [], warned = []; let setting;
  class Box { constructor() { this.children = []; this.h = {}; this.position = { set: (x, y) => { this.x = x; this.y = y; } }; this.anchor = { set() {} }; } addChild(c) { this.children.push(c); return c; } on(k, f) { this.h[k] = f; return this; } destroy() { this.destroyed = true; } }
  class Gfx extends Box { beginFill() { return this; } drawCircle() { return this; } endFill() { return this; } }
  globalThis.PIXI = { Container: Box, Graphics: Gfx, Sprite: Box, Circle: class {} }; globalThis.foundry = { canvas: { loadTexture: async () => ({}) } };
  globalThis.CONFIG = { queries: {}, Canvas: { polygonBackends: { sight: { testCollision: () => collide } } } }; globalThis.Hooks = { on: (k, f) => { (hooks[k] ??= []).push(f); } };
  globalThis.ui = { notifications: { warn: m => warned.push(m) } };
  globalThis.game = { user: me, paused, scenes: new Map([['s', scene]]), users: { activeGM: { query: async (q, d) => asked.push([q, d]) } }, settings: { register: (_, k, o) => { setting = o; }, get: () => mode } };
  globalThis.canvas = { ready: true, scene, level: level ? { id: level } : null, dimensions: { size: 100 }, tokens: { active: true, placeables: scene.tokens.map(document => ({ document, controlled: !!document.picked })) }, visibility: { tokenVision: vision, testVisibility: () => !dark }, controls: new Box() };
  return { scene, lights, hooks, asked, warned, setting: () => setting, buttons: () => canvas.controls.children.filter(c => !c.destroyed).flatMap(c => c.children) };
}
const press = b => b.h.pointerdown({ button: 0, stopPropagation() {} });
test('only Stonequill fires get a button', () => {
  const d = design([{ type: 'village', seed: 2, part: 'ground' }], { time: 'evening' }), { m, opt } = build(d), all = g.allLights(m, opt), { lights } = g.foundryScene([{ m, opt, src: 'x' }], d, 100);
  assert.ok(all.some(l => l.kind === 'window')); lights.forEach((l, i) => assert.equal(isFlame(l), all[i].kind !== 'window')); assert.ok(!isFlame({ flags: {}, config: {} })); assert.ok(!isFlame(undefined));
});
test('reach is two squares from the edge of the token, on the same level', () => {
  const l = { x: 550, y: 550, levels: new Set(['low']) };
  assert.ok(inReach(tk(500, 500), l, 100)); assert.ok(inReach(tk(300, 500), l, 100)); assert.ok(!inReach(tk(200, 500), l, 100)); assert.ok(inReach(tk(200, 500, { width: 2, height: 2 }), l, 100));
  assert.ok(inReach(tk(500, 500, { level: 'low' }), l, 100)); assert.ok(!inReach(tk(500, 500, { level: 'up' }), l, 100));
});
test('the GM client checks a player request', async () => {
  const near = [tk(400, 500, { owner: 'ann' })], ask = async (o, id = 'a', user = ANN) => { const w = world(o); const ok = await onToggleQuery({ scene: 's', light: id }, { user }); assert.equal(w.scene.lights.get(id)?.hidden === false, ok); return ok; };
  assert.equal(await ask({ tokens: near }), true);
  assert.equal(await ask({ tokens: [tk(400, 500, { owner: 'bob' })] }), false); assert.equal(await ask({ tokens: [tk(3000, 500, { owner: 'ann' })] }), false); assert.equal(await ask({}), false);
  // The GM's window in the background: the moving token's shown position lags behind the saved one
  assert.equal(await ask({ tokens: [tk(3000, 500, { owner: 'ann', _source: tk(400, 500) })] }), true); assert.equal(await ask({ tokens: [tk(400, 500, { owner: 'ann', _source: tk(3000, 500) })] }), false);
  assert.equal(await ask({ tokens: near, mode: 'gm' }), false); assert.equal(await ask({ tokens: near, mode: 'off' }), false); assert.equal(await ask({ tokens: near, paused: true }), false);
  assert.equal(await ask({ tokens: near }, 'w'), false); assert.equal(await ask({ tokens: near }, 'own'), false); assert.equal(await ask({ tokens: near, me: ANN }), false);
  world(); assert.equal(await onToggleQuery({}, { user: ANN }), false); assert.equal(await onToggleQuery(undefined, {}), false);
});
test('the GM sees every fire on the level and switches it directly', async () => {
  const w = world({ level: 'low' }); registerFlames(); assert.deepEqual(Object.keys(w.setting().choices), LIGHT_BUTTONS); await drawFlames();
  assert.deepEqual(w.buttons().map(b => b.light.id), ['a']); await press(w.buttons()[0]); assert.equal(w.lights[0].hidden, false); assert.equal(w.asked.length, 0);
  world({ level: 'low', dark: true }); await drawFlames(); assert.ok(canvas.controls.children.flatMap(c => c.children).every(b => !b.visible), 'looking through a token');
});
test('a player sees only fires within reach and asks the GM', async () => {
  const tokens = [tk(400, 500, { owner: 'ann' })], shown = async o => { const w = world({ me: ANN, tokens, ...o }); await drawFlames(); return [w, w.buttons().filter(b => b.visible).map(b => b.light.id)]; };
  const [w, ids] = await shown(); assert.deepEqual(ids, ['a']); await press(w.buttons()[0]); assert.deepEqual(w.asked, [['stonequill.toggleLight', { scene: 's', light: 'a' }]]); assert.equal(w.lights[0].hidden, true);
  assert.deepEqual((await shown({ collide: true }))[1], []); assert.deepEqual((await shown({ mode: 'gm' }))[1], []); assert.deepEqual((await shown({ mode: 'off' }))[1], []); assert.deepEqual((await shown({ tokens: [] }))[1], []);
  // An unseen fire never gives itself away, not even next to the character; without token vision everything is seen
  assert.deepEqual((await shown({ dark: true }))[1], []); assert.deepEqual((await shown({ dark: true, vision: false }))[1], ['a']);
  // The selected character decides, not another one of the player's tokens elsewhere on the map
  const far = tk(3000, 500, { owner: 'ann', picked: true }); assert.deepEqual((await shown({ tokens: [...tokens, far] }))[1], []); assert.deepEqual((await shown({ tokens: [...tokens, { ...far, picked: false }] }))[1], ['a']);
  const [z] = await shown(); canvas.visibility.testVisibility = () => false; await press(z.buttons()[0]); assert.equal(z.asked.length, 0);
  const [p] = await shown({ paused: true }); await press(p.buttons()[0]); assert.equal(p.asked.length, 0); assert.equal(p.warned.length, 1);
  const [n] = await shown(); game.users.activeGM = null; await press(n.buttons()[0]); assert.equal(n.warned.length, 1);
});
