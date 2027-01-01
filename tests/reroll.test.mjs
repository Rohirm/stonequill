// Single-room dice: one room changes, everything else stays. Old maps without dice are covered by the snapshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, build, design, inWall, TYPES } from './helpers.mjs';
import { encodeDesign, decodeDesign } from '../scripts/mapcode.mjs';

const keysOf = m => [...new Set([...(m.roomKinds ?? []).map(it => `r${it.r.id}`), ...m.labels.filter(l => l.anchor && m.grid[l.anchor[1] * m.cols + l.anchor[0]] === 2).map(l => `c${l.anchor[1] * m.cols + l.anchor[0]}`)])].filter(k => g.roomByKey(m, k));
const FULL = { traps: 'many', locks: true, treasure: true, tokens: true, time: 'evening' };
const strip = f => { const { ci, ...r } = f; return JSON.stringify(r); };
const outside = (m, s, list, at) => { const on = new Set(s.cells); return (list ?? []).filter(f => !on.has(at(f))); };

for (const type of TYPES.filter(t => t !== 'encounter')) test(`${type}: rerolling a room leaves the rest of the map alone`, () => {
  let changed = 0, tried = 0;
  for (const inhabitants of ['none', 'orcs', 'locals']) for (const seed of [3, 8]) {
    const d = design([{ type, seed, inhabitants, condition: seed === 8 ? 'worn' : 'intact' }], FULL), a = build(d).m, C = a.cols;
    const keys = keysOf(a); for (const key of [keys[0], keys[keys.length >> 1], keys.at(-1)]) {
      if (!key) continue; const s = g.roomByKey(a, key); tried++;
      d.floors[0].roomDice = { sign: a.planSign, rooms: { [key]: 77 + seed } };
      const b = build(d).m, at = f => Math.floor(f.y + f.h / 2) * C + Math.floor(f.x + f.w / 2), pt = t => Math.floor(t.y) * C + Math.floor(t.x);
      assert.deepEqual(b.grid, a.grid); assert.deepEqual(b.room, a.room); assert.deepEqual(b.stairs, a.stairs);
      assert.deepEqual(b.labels.map(l => [l.x, l.y, l.text]), a.labels.map(l => [l.x, l.y, l.text]));
      assert.deepEqual(outside(a, s, b.furniture, at).map(strip), outside(a, s, a.furniture, at).map(strip), 'other furniture');
      assert.deepEqual(b.hidden?.traps, a.hidden?.traps, 'traps');
      assert.deepEqual(outside(a, s, b.hidden?.treasure, pt), outside(a, s, a.hidden?.treasure, pt), 'other treasure');
      assert.deepEqual(outside(a, s, b.glow, pt), outside(a, s, a.glow, pt), 'other lights');
      assert.deepEqual(b.labels.filter(l => l !== b.labels[a.labels.indexOf(s.label)]).map(l => [l.kind, l.folk]), a.labels.filter(l => l !== s.label).map(l => [l.kind, l.folk]), 'other rooms');
      const other = m => (m.start?.folk ?? []).filter(q => q.label !== a.labels.indexOf(s.label)); assert.deepEqual(other(b), other(a), 'other people');
      const mine = b.furniture.filter(f => s.cells.includes(at(f)));
      for (const f of mine) { assert.ok(!inWall(b, f, 0.15) || s.key[0] === 'c', `${f.t} in a wall`); for (const q of b.stairs) assert.ok(f.t === 'minecart' || f.x + f.w <= q.x || f.x >= q.x + q.w || f.y + f.h <= q.y || f.y >= q.y + q.h, `${f.t} on stairs`); }
      if (JSON.stringify(mine.map(strip)) !== JSON.stringify(a.furniture.filter(f => s.cells.includes(at(f))).map(strip)) || g.roomByKey(b, key).kind !== s.kind) changed++;
      delete d.floors[0].roomDice;
    }
  }
  assert.ok(tried && changed >= tried * 0.4, `${changed}/${tried} rooms changed`);
});

test('every purpose in the pool comes up', () => {
  const d = design([{ type: 'dungeon', seed: 5 }]), { m, opt } = build(d), s = keysOf(m).map(k => g.roomByKey(m, k)).find(q => g.roomPool(m, opt, q).length === 9), got = new Set();
  for (let v = 1; v < 120; v++) { d.floors[0].roomDice = { sign: m.planSign, rooms: { [s.key]: v * 7919 } }; got.add(g.roomByKey(build(d).m, s.key).kind); }
  assert.deepEqual([...got].sort(), g.roomPool(m, opt, s).sort());
});

test('a purpose picked from the list is used on every map type and has a name', async () => {
  const { readFileSync } = await import('node:fs'), L = ['en', 'fi'].map(l => JSON.parse(readFileSync(new URL(`../lang/${l}.json`, import.meta.url))).STONEQUILL);
  for (const type of TYPES.filter(t => t !== 'encounter')) for (const inhabitants of ['none', 'orcs']) {
    const d = design([{ type, seed: 3, inhabitants }], FULL), { m, opt } = build(d), keys = keysOf(m), sign = m.planSign;
    for (const key of [keys[0], keys.at(-1)]) { const s = g.roomByKey(m, key), all = g.roomChoices(m, opt, s); assert.ok(all.length > 5, type);
      for (const kind of all) { for (const l of L) assert.ok(l.RoomKind[kind] && l.Desc.Mood[kind], `${kind} has texts`);
        d.floors[0].roomDice = { sign, rooms: { [key]: 41 }, kinds: { [key]: kind } }; const b = build(d).m; assert.equal(g.roomByKey(b, key)?.kind, kind, type); assert.deepEqual(b.grid, m.grid); } }
  }
});

test('a picked library gets shelves, and an unknown purpose is ignored', () => {
  const d = design([{ type: 'dungeon', seed: 5 }]), { m, opt } = build(d), s = keysOf(m).map(k => g.roomByKey(m, k)).find(q => g.roomPool(m, opt, q).length === 9), at = f => Math.floor(f.y + f.h / 2) * m.cols + Math.floor(f.x + f.w / 2);
  const roll = kind => { d.floors[0].roomDice = { sign: m.planSign, rooms: { [s.key]: 9 }, ...(kind ? { kinds: { [s.key]: kind } } : {}) }; return build(d).m; };
  assert.ok(roll('library').furniture.some(f => f.t === 'shelf' && s.cells.includes(at(f)))); assert.equal(g.roomByKey(roll('spaceport'), s.key).kind, g.roomByKey(roll(), s.key).kind);
});

test('dice only count for the plan they were rolled on', () => {
  const d = design([{ type: 'dungeon', seed: 5 }]), m = build(d).m, d2 = design([{ type: 'dungeon', seed: 6 }]), plain = build(d2).m;
  d2.floors[0].roomDice = { sign: m.planSign, rooms: { [keysOf(m)[0]]: 5 } };
  assert.deepEqual(build(d2).m.furniture, plain.furniture); assert.ok(!build(d2).m.rerolled);
});

test('map codes carry the room dice and drop anything odd in them', async () => {
  const d = design([{ type: 'dungeon', seed: 5, roomDice: { sign: 'abc12', rooms: { r4: 99, c120: 7, '__proto__x': 3, evil: 'x' }, kinds: { r4: 'library', c120: '<i>', evil: 'hall' } } }]);
  const back = (await decodeDesign(await encodeDesign(d))).design.floors[0].roomDice; assert.deepEqual(back, { sign: 'abc12', rooms: { r4: 99, c120: 7 }, kinds: { r4: 'library' } });
  d.floors[0].roomDice = { sign: '<b>', rooms: { r1: 1 } }; assert.equal((await decodeDesign(await encodeDesign(d))).design.floors[0].roomDice, undefined);
});

test('a click finds the room on turned harbors too', () => {
  for (const harborSide of ['bottom', 'top', 'left', 'right']) {
    const m = build(design([{ type: 'harbor', seed: 4, harborSide }])).m, M = m.orientOf?.m ?? m; let n = 0;
    M.labels.forEach((l, k) => { const id = l.anchor && M.room[l.anchor[1] * M.cols + l.anchor[0]]; if (!(id >= 0) || !g.roomByKey(m, `r${id}`)) return; const t = m.labels[k]; if (M.room[Math.floor(l.y) * M.cols + Math.floor(l.x)] !== id) return; n++; assert.equal(g.roomAtPoint(m, t.x, t.y)?.key, `r${id}`, harborSide); });
    assert.ok(n > 2);
  }
});
