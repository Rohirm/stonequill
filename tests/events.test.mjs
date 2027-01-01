// Events on a finished scene: fire, flood and collapse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, TYPES, design, build } from './helpers.mjs';
import { EVENTS, eventPlan, eventDocs, randomSpot, applyEvent, endEvent, endEvents, activeEvents } from '../scripts/events.mjs';
const ground = (f, o = {}) => { const b = build(design([{ density: 5, ...f }], { size: 's', ...o })); return { ...b, G: g.eventGround(b.m, b.opt) }; };
const spot = (G, seed) => { const [x, y] = randomSpot(G, seed); return { x, y, seed }; };
const count = (p, z) => p.zone.reduce((n, v) => n + (v === z), 0), cross = (a, b, c, d) => { const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); const u = o(a, b, c), v = o(a, b, d); return !!(u || v) && u * v <= 0 && o(c, d, a) * o(c, d, b) <= 0; };

for (const type of TYPES) test(`${type}: events stay on the floor and grow stage by stage`, () => {
  for (let seed = 1; seed <= 3; seed++) for (const harborSide of type === 'harbor' ? ['bottom', 'left'] : ['bottom']) {
    const { G } = ground({ type, seed, harborSide }), s = spot(G, seed);
    for (const kind of EVENTS) { let last = 0; for (const stage of [1, 2, 3]) {
      const p = eventPlan(G, { ...s, kind, stage }), n = count(p, 1) + count(p, 2); assert.ok(n >= last && n > 0, `${kind} ${seed}/${stage}: ${n} after ${last}`); last = n;
      p.zone.forEach((z, k) => { if (z) { assert.ok(G.open[k]); if (kind === 'fire') assert.ok(!G.wet[k], 'fire on water'); if (kind === 'flood') assert.ok(!G.afloat[k], 'flood on a moored ship'); } });
      assert.deepEqual([...eventPlan(G, { ...s, kind, stage }).zone], [...p.zone], 'the same event twice');
      if (kind === 'fire') assert.ok(p.lights.length > 0 && p.lights.length <= 12);
    } }
  }
});
for (const type of TYPES) test(`${type}: the rubble blocks its own cells and nothing else`, () => {
  for (let seed = 1; seed <= 4; seed++) { const { G } = ground({ type, seed }), s = spot(G, seed + 9), p = eventPlan(G, { ...s, kind: 'collapse', stage: 1 + seed % 3 });
    assert.ok(count(p, 2) > 0); const mid = k => [k % G.C + 0.5, Math.floor(k / G.C) + 0.5];
    for (let k = 0; k < G.C * G.R; k++) { if (!p.zone[k]) continue; if (p.zone[k] === 2) assert.ok(!G.stairs[k], 'rubble by the stairs');
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) { if (!G.step(k, dx, dy)) continue; const n = k + dx + dy * G.C, a = p.zone[k] === 2, b = p.zone[n] === 2; if (a && b) continue;
        const hit = p.walls.some(w => cross(mid(k), mid(n), [w[0], w[1]], [w[2], w[3]])); assert.equal(hit, a !== b, `${seed}: ${mid(k)} -> ${mid(n)}`); } } }
});
test('a token is never buried', () => { const { G } = ground({ type: 'dungeon', seed: 5 }), s = spot(G, 3), k = s.y * G.C + s.x; assert.equal(eventPlan(G, { ...s, kind: 'collapse', stage: 2 }).zone[k], 2); assert.equal(eventPlan(G, { ...s, kind: 'collapse', stage: 2 }, new Set([k])).zone[k], 1); });
test('fire and water do not pass secret doors', () => {
  let found = 0; for (let seed = 1; seed <= 40 && found < 3; seed++) { const { m, opt, G } = ground({ type: 'dungeon', seed, density: 8 }), d = m.doors.find(q => q.type === 'secret'); if (!d) continue; const a = d.ry * G.C + d.rx; if (!G.open[a]) continue; found++; assert.equal(G.step(a, d.dx, d.dy), false); }
  assert.ok(found > 0);
});
test('marks that remain have no lights and do not slow anyone', () => { const { G } = ground({ type: 'cave', seed: 4 }), s = spot(G, 2);
  for (const kind of ['fire', 'flood']) { const d = eventDocs(eventPlan(G, { ...s, kind, stage: 2, over: true }), { P: 100, units: 'ft', level: 'a', name: 'x' }); assert.equal(d.Region.length + d.Wall.length + d.AmbientLight.length, 0); } });

// A small stand-in for a Foundry scene
function fakeScene(data) {
  let id = 0; const coll = list => { const c = list.map(x => ({ id: x.id ?? `o${id++}`, hidden: false, ...structuredClone(x) })); c.get = i => c.find(x => x.id === i); return c; };
  const key = { Region: 'regions', Wall: 'walls', AmbientLight: 'lights', Tile: 'tiles' }, s = { flags: { stonequill: {} } };
  for (const k of Object.values(key)) s[k] = coll(data[k] ?? []);
  s.createEmbeddedDocuments = async (t, l) => { for (const x of l) s[key[t]].push({ id: `n${id++}`, hidden: false, ...structuredClone(x) }); };
  s.deleteEmbeddedDocuments = async (t, ids) => { const c = s[key[t]]; for (const i of ids) c.splice(c.findIndex(x => x.id === i), 1); };
  s.updateEmbeddedDocuments = async (t, l) => { for (const u of l) Object.assign(s[key[t]].get(u._id), { hidden: u.hidden }); };
  s.setFlag = async (_, k, v) => { s.flags.stonequill[k] = { ...s.flags.stonequill[k], ...v }; }; return s;
}
test('a scene is back to what it was when its events are undone', async () => {
  const d = design([{ type: 'village', part: 'ground', density: 7, seed: 5 }], { size: 's', time: 'night', roofs: true }), b = build(d), roofs = b.m.houses.map(h => ({ ...g.roofRect(h), src: 'r.webp' }));
  const data = g.foundryScene([{ ...b, roofs }], d, 100), scene = fakeScene(data), level = data.levels[0]._id, G = g.eventGround(b.m, b.opt); if (scene.lights[1]) scene.lights[1].hidden = true;
  const shot = () => JSON.stringify([scene.regions, scene.walls, scene.lights, scene.tiles]), before = shot(), env = { P: 100, units: 'ft', level, elevation: 0, name: 'x' }; let burnt = 0, out = 0;
  const h = b.m.houses[0], at = { x: Math.floor(h.x + h.w / 2), y: Math.floor(h.y + h.h / 2), seed: 4 };
  for (const [kind, stage, over] of [['fire', 1], ['fire', 3], ['flood', 3], ['collapse', 2], ['fire', 3, true], ['fire', 2]]) {
    const q = { ...at, kind, stage, over: !!over }; await applyEvent(scene, eventPlan(G, q), q, 'e.webp', env); assert.equal(scene.tiles.filter(x => x.flags.stonequill.event === kind).length, 1, 'one picture per event');
    burnt = Math.max(burnt, scene.tiles.filter(x => x.hidden).length); out = Math.max(out, scene.lights.filter(x => x.hidden).length);
  }
  assert.ok(burnt > 0, 'a burnt house loses its roof'); assert.ok(out > 1, 'water puts out fires'); assert.deepEqual(activeEvents(scene), EVENTS);
  await endEvent(scene, 'flood'); assert.deepEqual(activeEvents(scene), ['fire', 'collapse']); await endEvents(scene); assert.equal(shot(), before); assert.deepEqual(activeEvents(scene), []);
});
