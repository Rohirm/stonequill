// Events on a finished scene: fire, smoke, flood, collapse, a wall breach and a floor that gives way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, TYPES, design, build } from './helpers.mjs';
import { EVENTS, FADES, eventPlan, eventDocs, randomSpot, randomWall, breachWalls, debrisPlan, applyEvent, endEvent, endEvents, activeEvents } from '../scripts/events.mjs';
const ground = (f, o = {}) => { const b = build(design([{ density: 5, ...f }], { size: 's', ...o })); return { ...b, G: g.eventGround(b.m, b.opt) }; };
const spot = (G, seed) => { const [x, y] = randomSpot(G, seed); return { x, y, seed }; };
const count = (p, z) => p.zone.reduce((n, v) => n + (v === z), 0), cross = (a, b, c, d) => { const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); const u = o(a, b, c), v = o(a, b, d); return !!(u || v) && u * v <= 0 && o(c, d, a) * o(c, d, b) <= 0; };

for (const type of TYPES) test(`${type}: events stay on the floor and grow stage by stage`, () => {
  for (let seed = 1; seed <= 3; seed++) for (const harborSide of type === 'harbor' ? ['bottom', 'left'] : ['bottom']) {
    const { G } = ground({ type, seed, harborSide }), s = spot(G, seed);
    for (const kind of EVENTS.filter(k => k !== 'breach')) { let last = 0; for (const stage of [1, 2, 3]) {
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
  for (const kind of FADES) { const d = eventDocs(eventPlan(G, { ...s, kind, stage: 2, over: true }), { P: 100, units: 'ft', level: 'a', name: 'x' }); assert.equal(d.Region.length + d.Wall.length + d.AmbientLight.length, 0); } });

// A small stand-in for a Foundry scene
function fakeScene(data) {
  let id = 0; const coll = list => { const c = list.map(x => ({ id: x.id ?? `o${id++}`, hidden: false, ...structuredClone(x) })); c.get = i => c.find(x => x.id === i); return c; };
  const key = { Region: 'regions', Wall: 'walls', AmbientLight: 'lights', Tile: 'tiles' }, s = { flags: { stonequill: {} } };
  for (const k of Object.values(key)) s[k] = coll(data[k] ?? []);
  s.createEmbeddedDocuments = async (t, l) => { for (const x of l) s[key[t]].push({ id: x._id ?? `n${id++}`, hidden: false, ...structuredClone(x) }); };
  s.deleteEmbeddedDocuments = async (t, ids) => { const c = s[key[t]]; for (const i of ids) c.splice(c.findIndex(x => x.id === i), 1); };
  s.updateEmbeddedDocuments = async (t, l) => { for (const u of l) { const { _id, ...x } = u; Object.assign(s[key[t]].get(_id), x); } };
  s.setFlag = async (_, k, v) => { s.flags.stonequill[k] = { ...s.flags.stonequill[k], ...v }; }; s.uuid = 'Scene.x'; return s;
}
test('a scene is back to what it was when its events are undone', async () => {
  const d = design([{ type: 'village', part: 'ground', density: 7, seed: 5 }], { size: 's', time: 'night', roofs: true }), b = build(d), roofs = b.m.houses.map(h => ({ ...g.roofRect(h), src: 'r.webp' }));
  const data = g.foundryScene([{ ...b, roofs }], d, 100), scene = fakeScene(data), level = data.levels[0]._id, G = g.eventGround(b.m, b.opt); if (scene.lights[1]) scene.lights[1].hidden = true;
  const shot = () => JSON.stringify([scene.regions, scene.walls, scene.lights, scene.tiles]), before = shot(), env = { P: 100, units: 'ft', level, elevation: 0, name: 'x' }; let burnt = 0, out = 0;
  const wallAt = randomWall(G, 3), h = b.m.houses[0], at = { x: Math.floor(h.x + h.w / 2), y: Math.floor(h.y + h.h / 2), seed: 4 };
  for (const [kind, stage, over] of [['fire', 1], ['fire', 3], ['flood', 3], ['collapse', 2], ['fire', 3, true], ['fire', 2], ['smoke', 3], ['smoke', 1], ['breach', 1], ['breach', 3], ['breach', 2], ['fall', 1], ['fall', 3]]) {
    const q = { ...at, ...(kind === 'breach' ? { x: wallAt[0], y: wallAt[1] } : {}), kind, stage, over: !!over }; await applyEvent(scene, eventPlan(G, q), q, 'e.webp', env); assert.equal(scene.tiles.filter(x => x.flags.stonequill.event === kind).length, 1, 'one picture per event');
    burnt = Math.max(burnt, scene.tiles.filter(x => x.hidden).length); out = Math.max(out, scene.lights.filter(x => x.hidden).length);
  }
  assert.ok(burnt > 0, 'a burnt house loses its roof'); assert.ok(out > 1, 'water puts out fires'); assert.deepEqual(activeEvents(scene), EVENTS);
  await endEvent(scene, 'flood'); assert.deepEqual(activeEvents(scene), EVENTS.filter(k => k !== 'flood')); await endEvents(scene); assert.equal(shot(), before); assert.deepEqual(activeEvents(scene), []);
});

// Foundry's walls of one floor as scene documents, and whether anything of a kind blocks the way from a to b (grid units)
const wallDocs = ({ m, opt }) => { const n = g.foundryGeometry(m, opt, 100).map((w, i) => ({ id: `w${i}`, c: w.c, door: ['door', 'secret', 'grate'].includes(w.type) ? 1 : 0, move: w.type === 'window' || w.type !== 'none' ? 20 : 0, sight: 20, light: 20, sound: 20, levels: ['a'], flags: { stonequill: { gen: true } } })); return n; };
const after = (walls, b) => [...walls.filter(w => !b.off.some(o => o._id === w.id)), ...b.add], barred = (walls, side, a, b) => walls.some(w => w[side] && cross(a, b, [w.c[0] / 100, w.c[1] / 100], [w.c[2] / 100, w.c[3] / 100]));
for (const type of TYPES) test(`${type}: a breach lets a token through and nothing leaks beside it`, () => {
  let found = 0, tried = 0;
  for (let seed = 1; seed <= 4; seed++) { const b = ground({ type, seed }), G = b.G, walls = wallDocs(b);
    for (let n = 1; n <= 3; n++) { tried++; const at = randomWall(G, seed * 10 + n); if (!at) continue; found++;
      for (const stage of [1, 2, 3]) { const p = eventPlan(G, { kind: 'breach', stage, x: at[0], y: at[1], seed: n }); assert.ok(p, `${seed}/${n}/${stage}`); const q = p.gap, now = after(walls, breachWalls(p, { walls }, 100, 'a')), P = (u, v) => [q.x + q.nx * u - q.ny * v, q.y + q.ny * u + q.nx * v], name = `${seed}/${n}/${stage} at ${q.x.toFixed(2)},${q.y.toFixed(2)}`;
        for (const v of stage === 1 ? [0] : [-0.4, 0, 0.4]) { assert.ok(barred(walls, 'move', P(q.a - 0.3, v), P(q.b + 0.3, v)), `${name}: no wall there at all`); assert.equal(barred(now, 'move', P(q.a - 0.3, v), P(q.b + 0.3, v)), stage === 1, `${name}: walking through at ${v}`); }
        assert.equal(barred(now, 'sight', P(q.a - 0.3, 0.01), P(q.b + 0.3, 0.01)), false, `${name}: seeing through`);
        for (const v of [-1, 1]) { const o = v * (q.hw + 0.06), A = P(q.a - 0.3, o), B = P(q.b + 0.3, o); if (barred(walls, 'move', A, B)) assert.ok(barred(now, 'move', A, B), `${name}: leaks beside the gap`); }
        if (q.b - q.a > 0.05 && stage > 1) for (const v of [-1, 1]) if ([0.02, 0.1, 0.3].every(e => { const [x, y] = P((q.a + q.b) / 2, v * (q.hw + e)); return !G.mask[Math.floor(y * G.Q) * G.C * G.Q + Math.floor(x * G.Q)]; })) assert.ok(barred(now, 'move', P((q.a + q.b) / 2, 0), P((q.a + q.b) / 2, v * (q.hw + 0.3))), `${name}: the passage has no side`); } } }
  assert.ok(found > 0, `no wall to break in ${tried} tries`);
});
test('smoke: one ring can be seen through, two cannot, and it does not stop anyone', () => { const { G } = ground({ type: 'dungeon', seed: 3 }, { size: 'm' }), p = eventPlan(G, { ...spot(G, 2), kind: 'smoke', stage: 3 }), d = eventDocs(p, { P: 100, units: 'ft', level: 'a', name: 'x' });
  assert.ok(d.Wall.length > 4); for (const w of d.Wall) assert.deepEqual([w.move, w.sight, w.light], [0, 10, 0]); assert.equal(d.Region.length, 0); });
test('a hole opens only over floor, not under stairs, and drops to the same spot below', () => {
  const d = design([{ type: 'tower', part: 'tower', seed: 4, direction: 'up' }, { type: 'tower', part: 'tower', seed: 5, direction: 'up' }], { size: 's' }), [lo, hi] = [0, 1].map(i => { const b = build(d, i); return g.eventGround(b.m, b.opt); }); let holes = 0;
  for (let seed = 1; seed <= 12; seed++) for (const stage of [1, 2, 3]) { const p = eventPlan(hi, { ...spot(hi, seed), kind: 'fall', stage }, undefined, lo); if (!p) continue; const n = count(p, 2); if (stage === 1) { assert.equal(n, 0, 'cracks are not a hole yet'); continue; } holes += n;
    p.zone.forEach((z, k) => { if (z === 2) assert.ok(lo.open[k] && hi.open[k] && !hi.stairs[k]); });
    const o = eventDocs(p, { P: 100, units: 'ft', level: 'hi', name: 'x', below: { level: 'lo' }, scene: 'Scene.x' }), from = o.Region.find(r => r.behaviors[0]?.type === 'teleportToken'), to = o.Region.find(r => r.levels[0] === 'lo'); if (!n) continue;
    assert.deepEqual(from.behaviors[0].system.destinations, [`Scene.x.Region.${to._id}`]); assert.deepEqual(from.shapes, to.shapes); assert.deepEqual(from.levels, ['hi']); assert.ok(count(debrisPlan(p, lo), 1) > 0); }
  assert.ok(holes > 0);
});
