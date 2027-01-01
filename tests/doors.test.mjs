// Muutetut, poistetut ja lisätyt ovet
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build } from './helpers.mjs';
import { stuck } from './walk.mjs';
import { DOOR_KINDS, doorKey, doorKind, changeDoor, dropDoor, backDoor, addDoor, cleanDoors, doorsUsed } from '../scripts/doors.mjs';
import { encodeDesign, decodeDesign } from '../scripts/mapcode.mjs';

const TYPES = ['dungeon', 'mixed', 'tower', 'fortress', 'village', 'camp', 'harbor', 'temple', 'city', 'mansion', 'castle', 'ship', 'barrow', 'sewer', 'mine', 'inn'];
const FULL = { size: 's', tokens: true, starts: 'folk', locks: true, treasure: true, traps: 'many', timeOfDay: 'night' };
const open = (type, seed, x = {}) => { const d = design([{ type, seed, inhabitants: 'orcs' }], { ...FULL, ...x }), was = build(d), M = g.planOf(was.m); return { d, was, M, e: { sign: M.planSign, seed: was.opt.seed, set: {}, out: [], put: [] }, go: e => { d.floors[0].doorEdits = e; return build(d); } }; };
const others = m => JSON.stringify([m.start, m.furniture, m.labels, m.hidden?.treasure, m.hidden?.traps, m.lights?.length]);
const walls = ({ m, opt }) => g.foundryGeometry(m, opt, 100), count = (w, type) => w.filter(q => q.type === type).length;

for (const type of TYPES) test(`${type}: doors change, go and appear; nothing else moves and every room stays reachable`, () => {
  let added = 0, removed = 0, maps = 0;
  for (let seed = 1; seed <= 20 && maps < 2; seed++) {
    const { was, M, e, go } = open(type, seed, ['dungeon', 'mixed'].includes(type) ? { size: 'm' } : {}), base = others(M), cut = stuck(was.m, was.opt).length, list = g.doorList(M); if (list.length < 3) continue; maps++; const same = (r, what) => { assert.equal(others(g.planOf(r.m)), base, `${type}/${seed} ${what}: people, lights and furniture`); assert.ok(stuck(r.m, r.opt).length <= cut, `${type}/${seed} ${what}: cut-off rooms`); };
    let all = e; list.forEach((d, n) => { const kinds = DOOR_KINDS.filter(k => k !== 'secret' || d.kind !== 'gate'); all = changeDoor(all, d, { type: kinds[(n + seed) % kinds.length], turn: n % 4, look: n % 2 ? 'plain' : 'swing' }); });
    const r = go(all); same(r, 'types'); for (const d of g.doorList(g.planOf(r.m))) if (!d.gate && all.set[doorKey(d)]?.type) assert.equal(doorKind(d), all.set[doorKey(d)].type);
    for (const d of list.filter((_, n) => n % Math.ceil(list.length / 3) === 0)) {
      if (!g.doorWalk(was.m, was.opt, d)) continue; const q = go(dropDoor(e, d)); assert.equal(g.doorByKey(q.m, doorKey(d)), null); removed++;
      if (g.doorWalk(q.m, q.opt, d)) same(q, `without ${doorKey(d)}`);   // muuten editori ei salli poistoa
      const [x, y] = d.rx !== undefined ? [d.rx + 0.5 + d.dx / 2, d.ry + 0.5 + d.dy / 2] : [d.x, d.y]; assert.equal(g.doorSpot(q.m, x, y)?.back, true); assert.equal(doorsUsed(backDoor(dropDoor(e, d), d)), false);
    }
    let a = seed * 7919, n = 0; const rnd = () => (a = a * 48271 % 2147483647) / 2147483647;
    for (let t = 0; t < 3000 && n < 4; t++) { const s = g.doorSpot(was.m, rnd() * M.cols, rnd() * M.rows); if (!s) continue; n++; const q = go(addDoor(e, s.d)), d = g.doorByKey(q.m, doorKey(s.d)); if (!d || !g.doorWalk(q.m, q.opt, d, true)) continue; added++; same(q, `new ${doorKey(d)}`); }
  }
  assert.ok(added >= 2, `${added} doors added`); assert.ok(removed >= 2, `${removed} doors removed`);
});

test('a secret door in the wall of a building is solid in the picture but a door in Foundry', () => {
  const { was, M, e, go } = open('village', 3), d = g.doorList(M).find(q => q.hw && doorKind(q) === 'door'), r = go(changeDoor(e, d, { type: 'secret' })), at = (m, drawn) => g.buildMask(m, was.opt, 20, drawn)[Math.floor(d.y * 20) * M.cols * 20 + Math.floor(d.x * 20)];
  assert.equal(at(M, true), 6); assert.equal(at(r.m, true), 4); assert.equal(at(r.m, false), 6);
});

test('a torch does not stay in the gap of a new door', () => {
  let n = 0; for (let seed = 1; seed < 9; seed++) { const { M, e, go } = open('dungeon', seed, { size: 'm' }); for (const f of (M.fires ?? []).filter(q => q.wall)) { const s = g.doorSpot(M, f.x, f.y); if (!s?.d.len || Math.hypot(s.d.rx + 0.5 - f.x, s.d.ry + 0.5 - f.y) > 0.6) continue; n++;
    const N = go(addDoor(e, s.d)).m, x = s.d.rx + 0.5 + s.d.dx / 2, y = s.d.ry + 0.5 + s.d.dy / 2; assert.ok(!N.fires.some(q => q.wall && Math.hypot(q.x - x, q.y - y) < 0.75), `seed ${seed}`); } }
  assert.ok(n > 3, `${n} torches`);
});

test('each door type gives the right Foundry wall', () => {
  for (const [type, seed] of [['dungeon', 4], ['tower', 2], ['village', 3]]) {
    const { was, M, e, go } = open(type, seed, { locks: false }), d = g.doorList(M).find(q => doorKind(q) === 'door' && !q.gate && (type !== 'village' || q.hw)), w0 = walls(was);
    const of = kind => walls(go(changeDoor(e, d, { type: kind }))), locked = w => w.filter(q => q.locked).length;
    assert.equal(count(of('open'), 'door'), count(w0, 'door') - 1); assert.equal(of('open').length, w0.length - 1);
    assert.equal(count(of('secret'), 'secret'), count(w0, 'secret') + 1); assert.equal(count(of('grate'), 'grate'), count(w0, 'grate') + 1);
    assert.equal(locked(of('locked')), 1); assert.equal(locked(of('barred')), 1); assert.equal(count(of('barred'), 'grate'), count(w0, 'grate') + 1);
  }
});

test('changes back to the original leave nothing behind, and another seed ignores them', () => {
  const { d, M, e, go } = open('dungeon', 4), q = g.doorList(M).find(p => doorKind(p) === 'door'), r = go(changeDoor(e, q, { type: 'secret', turn: 2 })), now = g.doorByKey(r.m, doorKey(q)); assert.equal(now.was, 'door');
  assert.equal(doorsUsed(changeDoor(d.floors[0].doorEdits, now, { type: 'door', turn: 0 })), false);
  d.floors[0].seed = 5; const other = JSON.stringify(build(d).m.doors); delete d.floors[0].doorEdits; assert.equal(other, JSON.stringify(build(d).m.doors));
});

test('map codes keep door changes and drop broken ones', async () => {
  const { M, e } = open('tower', 2), list = g.doorList(M); let x = changeDoor(dropDoor(e, list[0]), list[1], { type: 'secret', look: 'plain', turn: 3 }); for (let k = 0; k < 4000 && !x.put.length; k++) { const s = g.doorSpot(M, k % M.cols + 0.5, k / M.cols); if (s) x = addDoor(x, s.d); }
  assert.ok(x.put.length); const d = design([{ type: 'tower', seed: 2, doorEdits: x }]); assert.deepEqual((await decodeDesign(await encodeDesign(d))).design.floors[0].doorEdits, x);
  assert.equal(cleanDoors({ sign: 'a', seed: 1, set: { __proto__x: { type: 'door' }, 'd1,1,1,0': { type: 'boom', turn: 9 } }, out: ['<b>'], put: [{ rx: 1, ry: 1, dx: 1, dy: 1, len: 1 }, { x: 1, y: 1, nx: 5, ny: 0, hw: 0.5, hd: 0.5 }] }), null);
  for (const bad of [null, {}, { sign: 'a', seed: 1, out: [], put: [] }, { sign: '!', seed: 1, set: {}, out: [], put: [] }]) assert.equal(cleanDoors(bad), null);
});
