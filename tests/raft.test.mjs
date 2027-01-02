// The ferry raft: a button takes it to the other bank, and everyone standing on it goes along.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build } from './helpers.mjs';
import { looseOf } from '../scripts/loose.mjs';
import { aboard, carried, otherBank, registerRafts, drawRafts } from '../scripts/raft.mjs';
const make = (seed, size = 'm') => { const d = design([{ type: 'encounter', seed, encSite: 'ferry', encCover: true, encMore: 2 }], { size }), b = build(d); b.loose = looseOf(b.m, b.opt).map(q => ({ ...q, src: 'x' })); const data = g.foundryScene([b], d, 100), tile = data.tiles.find(t => t.flags.stonequill.loose?.raft); return { b, data, tile }; };
test('the raft knows both banks, floats at both and touches neither jetty nor land', () => {
  for (const size of ['s', 'm', 'l']) for (let seed = 1; seed <= 6; seed++) { const { b: { m }, tile } = make(seed, size), r = tile.flags.stonequill.loose.raft, tag = `${size} ${seed}`; assert.equal(r.ends.length, 2);
    assert.ok(r.ends.some(e => Math.hypot(e[0] - tile.x, e[1] - tile.y) < 2), `${tag}: starts at one bank`); assert.ok(Math.hypot(r.ends[0][0] - r.ends[1][0], r.ends[0][1] - r.ends[1][1]) > 150, `${tag}: a real trip`);
    const a = tile.rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); for (const [x, y] of r.ends) for (const u of [-0.45, 0, 0.45]) for (const v of [-0.4, 0, 0.4]) { const px = (x + u * r.w * c - v * r.h * s) / 100, py = (y + u * r.w * s + v * r.h * c) / 100; assert.ok(m.streamDist(px, py) < 0.35, `${tag}: over water`); }
    const far = otherBank(tile); assert.deepEqual(otherBank({ ...tile, x: far[0], y: far[1] }).map(v => Math.round(v / 3)), [tile.x, tile.y].map(v => Math.round(v / 3)), `${tag}: and back`); }
});
test('everyone aboard goes along, the others stay', async () => {
  const H = {}; globalThis.Hooks = { on: (k, f) => { (H[k] ??= []).push(f); } }; globalThis.game = { user: { id: 'gm', isGM: true } }; globalThis.canvas = { ready: false }; registerRafts();
  const { tile } = make(3), level = tile.levels[0], tokens = [['on', tile.x - 50, tile.y - 50, level], ['edge', tile.x - 90, tile.y - 60, level], ['shore', tile.x + 900, tile.y, level], ['below', tile.x - 50, tile.y - 50, 'other']].map(([id, x, y, level]) => ({ id, x, y, width: 1, height: 1, level })); tokens.get = id => tokens.find(t => t.id === id);
  const calls = [], scene = { tokens, grid: { size: 100 }, updateEmbeddedDocuments: async (t, l, o) => { calls.push([t, o]); for (const u of l) Object.assign(tokens.get(u._id), u); } }, doc = { ...structuredClone(tile), id: 't', parent: scene }, was = structuredClone([...tokens]);
  assert.deepEqual(aboard(doc, tokens, 100).map(t => t.id), ['on', 'edge']);
  const move = async (c, user = 'gm') => { for (const f of H.preUpdateTile) f(doc, c); Object.assign(doc, c); for (const f of H.updateTile) await f(doc, c, {}, user); }, to = otherBank(doc), dx = to[0] - doc.x, dy = to[1] - doc.y;
  await move({ x: to[0], y: to[1] }); assert.equal(calls.length, 1); assert.deepEqual(calls[0], ['Token', { animate: false }]); for (const k of [0, 1]) assert.deepEqual([tokens[k].x, tokens[k].y], [was[k].x + dx, was[k].y + dy]); assert.ok(tokens[0].action === 'displace'); for (const k of [2, 3]) assert.deepEqual({ ...tokens[k] }, was[k]);
  assert.deepEqual(aboard(doc, tokens, 100).map(t => t.id), ['on', 'edge'], 'still aboard'); await move({ hidden: true }); assert.equal(calls.length, 1); await move({ x: doc.x + 10 }, 'someone'); assert.equal(calls.length, 1, 'only the mover moves the tokens');
  const [q] = carried([{ id: 'a', x: 150, y: 50, width: 1, height: 1 }], { x: 100, y: 100, rotation: 0 }, { x: 100, y: 100, rotation: 90 }, 100); assert.deepEqual([q.x, q.y], [50, 150]);
});
test('only the GM gets the button, and it does not cover the raft', async () => {
  class Box { constructor() { this.children = []; this.h = {}; this.position = { set: (x, y) => { this.x = x; this.y = y; } }; this.anchor = { set() {} }; } addChild(c) { this.children.push(c); return c; } on(k, f) { this.h[k] = f; return this; } destroy() {} beginFill() { return this; } drawCircle() { return this; } endFill() { return this; } }
  globalThis.PIXI = { Container: Box, Graphics: Box, Sprite: Box, Circle: class {} }; globalThis.foundry = { canvas: { loadTexture: async () => ({}) } };
  const { tile } = make(2), moved = [], t = { ...tile, update: async c => moved.push(c) }, controls = new Box(); globalThis.canvas = { ready: true, scene: { tiles: [t] }, level: { id: tile.levels[0] }, dimensions: { size: 100 }, tokens: { active: true }, controls };
  game.user.isGM = false; await drawRafts(); assert.equal(controls.children.length, 0); game.user.isGM = true; await drawRafts(); const b = controls.children[0].children[0]; assert.ok(Math.hypot(b.x - tile.x, b.y - tile.y) > tile.flags.stonequill.loose.raft.h / 2 + 30);
  b.h.pointerdown({ button: 2, stopPropagation() {} }); assert.equal(moved.length, 0); b.h.pointerdown({ button: 0, stopPropagation() {} }); await 0; const [x, y] = otherBank(tile); assert.deepEqual(moved, [{ x, y }]);
});
