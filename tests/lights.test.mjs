// Night lights: Foundry lights with ranges in feet or metres, windows and street lanterns only after dark.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, TYPES, design, buildAll } from './helpers.mjs';
const make = (f, time, o = {}) => { const d = design([].concat(f), { time, ...o }), fl = buildAll(d); return { m: fl[0].m, fl, scene: g.foundryScene(fl.map(x => ({ ...x, src: 'x' })), d, 100) }; };
for (const type of TYPES) test(`${type}: extra lights only in the evening and at night`, () => {
  for (let seed = 1; seed <= 4; seed++) {
    const [day, eve, night] = ['day', 'evening', 'night'].map(t => make({ type, seed }, t));
    assert.equal(day.m.glow, undefined); assert.equal(day.scene.lights.length, (day.m.lights?.length ?? 0) + day.m.fires.length);
    for (const { m, scene } of [eve, night]) {
      assert.ok((m.glow?.length ?? 0) <= 32); assert.equal(scene.lights.filter(l => l.hidden).length, m.fires.filter(l => l.off).length);
      for (const l of m.glow ?? []) { const k = Math.floor(l.y) * m.cols + Math.floor(l.x);
        if (l.kind === 'candle') assert.ok(m.room[k] >= 0, 'candle indoors'); else assert.ok(m.room[Math.floor(l.y + (l.ny ?? 0) * 0.6) * m.cols + Math.floor(l.x + (l.nx ?? 0) * 0.6)] < 0, `${type} ${seed} ${l.kind} outdoors`); }
    }
    if (['dungeon', 'cave', 'mixed', 'ship'].includes(type)) assert.equal(day.scene.lights.filter(l => l.hidden).length, day.m.fires.filter(l => l.off).length);
    if (['village', 'city', 'harbor'].includes(type)) { assert.ok(day.scene.lights.some(l => l.hidden), 'lanterns out by day'); assert.ok(day.scene.lights.some(l => !l.hidden), 'hearths burn by day'); assert.ok(eve.m.glow.filter(l => l.kind === 'window').length > night.m.glow.filter(l => l.kind === 'window').length || seed > 1); }
  }
});
test('ranges are radii in feet or metres, whatever the size of a square', () => {
  const r = scale => { const { m, scene } = make({ type: 'village', seed: 3 }, 'evening', { scale }), all = [...m.lights, ...m.glow, ...m.fires]; return Object.fromEntries(scene.lights.map((l, i) => [all[i].kind, [l.config.bright, l.config.dim]])); };
  for (const s of ['5ft', '10ft']) { const q = r(s); assert.deepEqual(q.lantern, [25, 50]); assert.deepEqual(q.hearth, [20, 45]); assert.deepEqual(q.window, [5, 10]); }
  assert.deepEqual(r('1.5m').lantern, [7.5, 15]);
});
test('window light points away from the house', () => {
  for (const harborSide of ['bottom', 'left', 'top', 'right']) { const { m, scene } = make({ type: 'harbor', seed: 2 }, 'evening', { harborSide }), n = m.lights.length;
    m.glow.forEach((l, i) => { const L = scene.lights[n + i]; if (l.kind !== 'window') return; const a = (L.rotation + 90) * Math.PI / 180; assert.ok(Math.cos(a) * l.nx + Math.sin(a) * l.ny > 0.99); assert.equal(L.config.angle, 110);
      const h = m.houses.find(h => l.x > h.x - 1 && l.x < h.x + h.w + 1 && l.y > h.y - 1 && l.y < h.y + h.h + 1); assert.ok(h && !(l.x + l.nx > h.x + 0.2 && l.x + l.nx < h.x + h.w - 0.2 && l.y + l.ny > h.y + 0.2 && l.y + l.ny < h.y + h.h - 0.2)); }); }
});
test('nobody lights lamps in an abandoned place', () => { for (const inhabitants of ['abandoned', 'undead', 'beasts']) assert.equal(make({ type: 'village', seed: 2, inhabitants }, 'night').m.glow, undefined); });
