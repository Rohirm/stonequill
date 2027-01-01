// Siirretyt, poistetut ja lisätyt kalusteet
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build } from './helpers.mjs';
import { stuck } from './walk.mjs';
import { ITEM_KINDS, itemKey, itemId, editItem, addItem, newItem, turnItem, cleanEdits, editsUsed } from '../scripts/items.mjs';
import { encodeDesign, decodeDesign } from '../scripts/mapcode.mjs';

const TYPES = ['dungeon', 'mixed', 'cave', 'tower', 'fortress', 'village', 'camp', 'harbor', 'temple', 'city', 'mansion', 'castle', 'ship', 'barrow', 'sewer', 'mine', 'inn', 'encounter'];
const bare = f => ({ t: f.t, x: f.x, y: f.y, w: f.w, h: f.h, d: f.d });
const rest = m => JSON.stringify([...m.grid, m.labels, m.doors, m.stairs, m.rooms.map(r => r.id)]);
// Vapaa paikka kalusteelle samasta kartasta
function place(M, f, from = 0) { for (let k = from; k < M.grid.length; k++) { const to = { ...f, x: k % M.cols, y: Math.floor(k / M.cols) }; if ((to.x !== f.x || to.y !== f.y) && g.itemFits(M, to, M.furniture.filter(q => q !== f))) return to; } return null; }

test('moving, removing and adding changes only those items, in every map type', () => {
  let n = 0;
  for (const type of TYPES) for (let seed = 1; seed <= 4; seed++) {
    const d = design([{ type, seed }], { size: 'm', treasure: true }), was = build(d), before = stuck(was.m, was.opt).length, M = g.planOf(was.m), list = M.furniture ?? []; if (list.length < 3) continue;
    const a = list.find(f => place(M, f)), b = list.filter(f => f !== a).at(-1); if (!a) continue; n++;
    let e = { sign: M.planSign, seed: M.seed ?? g.floorOptions(d, 0).seed, out: [], put: [] };
    const to = place(M, a); e = editItem(editItem(e, a, to), b, null); d.floors[0].furnEdits = e;
    const N = g.planOf(build(d).m), keys = new Set(N.furniture.map(itemKey));
    assert.ok(keys.has(itemKey(to)), `${type}/${seed} moved`); assert.ok(!keys.has(itemKey(b)) || itemKey(b) === itemKey(to)); assert.equal(N.furniture.length, list.length - 1);
    for (const f of list) if (f !== a && f !== b) assert.ok(keys.has(itemKey(f)), `${type}/${seed} ${itemKey(f)} stays`);
    assert.equal(rest(N), rest(M), `${type}/${seed} plan`); const after = build(d); assert.equal(stuck(after.m, after.opt).length, before, `${type}/${seed} walkable`);
  }
  assert.ok(n > 45, `${n} maps`);
});

test('every addable item can be placed and turned, and is drawn with a name', () => {
  const d = design([{ type: 'dungeon', seed: 3 }], { size: 'l' }), { m, opt } = build(d), e0 = { sign: m.planSign, seed: opt.seed, out: m.furniture.map(itemKey), put: [] };
  d.floors[0].furnEdits = e0; const empty = build(d).m; assert.equal(empty.furniture.length, 0);
  for (const t of Object.keys(ITEM_KINDS)) {
    let f = newItem(t, 10, 10); const to = place(empty, f); assert.ok(to, t); d.floors[0].furnEdits = addItem(e0, to);
    const got = build(d).m.furniture; assert.deepEqual(got.map(bare), [bare(to)]); assert.equal(itemId(got[0]), 'put:0');
    for (let k = 0; k < 4; k++) f = turnItem(f); assert.equal(f.d, newItem(t, 10, 10).d); assert.deepEqual([f.w, f.h], [newItem(t, 10, 10).w, newItem(t, 10, 10).h]);
    assert.ok(Math.abs(f.x - newItem(t, 10, 10).x) <= 1 && Math.abs(f.y - newItem(t, 10, 10).y) <= 1, `${t} stays put when turned`);
  }
});

test('items cannot go into walls, stairs, pillars, water or each other', () => {
  for (const type of ['dungeon', 'cave', 'village', 'tower']) {
    const { m } = build(design([{ type, seed: 5 }], { size: 'm' })); let inWall = 0;
    for (let k = 0; k < m.grid.length; k++) { const f = { t: 'chest', x: k % m.cols, y: Math.floor(k / m.cols), w: 1, h: 1, d: 3 }; if (!g.itemFits(m, f, m.furniture)) { inWall++; continue; } assert.ok([1, 2, 3].includes(m.grid[k])); assert.ok(!m.wet?.[k] || m.crossings.length); assert.ok(!m.furniture.some(q => q.t !== 'rug' && f.x >= q.x && f.x < q.x + q.w && f.y >= q.y && f.y < q.y + q.h)); }
    assert.ok(inWall > 0);
  }
});

test('treasure follows its chest and goes with a removed one', () => {
  let n = 0;
  for (let seed = 1; seed <= 12 && n < 5; seed++) {
    const d = design([{ type: 'dungeon', seed }], { size: 'm', treasure: true }), { m, opt } = build(d), t = m.hidden?.treasure?.find(q => q.where === 'chest'); if (!t) continue;
    const f = m.furniture.find(q => q.t === 'chest' && t.x > q.x && t.x < q.x + q.w && t.y > q.y && t.y < q.y + q.h), to = place(m, f, 400), e = { sign: m.planSign, seed: opt.seed, out: [], put: [] }; n++;
    d.floors[0].furnEdits = editItem(e, f, to); let h = build(d).m.hidden.treasure; assert.equal(h.length, m.hidden.treasure.length); assert.ok(h.some(q => q.x === to.x + 0.5 && q.y === to.y + 0.5));
    d.floors[0].furnEdits = editItem(e, f, null); h = build(d).m.hidden.treasure; assert.equal(h.length, m.hidden.treasure.length - 1);
  }
  assert.ok(n >= 3);
});

test('edits stop applying when the map changes, and survive a rerolled room', () => {
  const d = design([{ type: 'dungeon', seed: 4 }], { size: 'm' }), { m, opt } = build(d), f = m.furniture[0], e = editItem({ sign: m.planSign, seed: opt.seed, out: [], put: [] }, f, null);
  d.floors[0].furnEdits = e; assert.equal(build(d).m.furniture.length, m.furniture.length - 1);
  d.floors[0].seed = 5; const other = build(d).m; delete d.floors[0].furnEdits; assert.equal(other.furniture.length, build(d).m.furniture.length);
  d.floors[0].seed = 4; const moved = place(m, f); d.floors[0].furnEdits = editItem({ ...e, out: [] }, f, moved); d.floors[0].roomDice = { sign: m.planSign, rooms: { [`r${m.room[Math.floor(f.y) * m.cols + Math.floor(f.x)]}`]: 99 } };
  const again = build(d).m; for (const q of again.furniture) assert.ok(again.furniture.filter(x => x !== q && x.t !== 'rug' && q.t !== 'rug' && x.x < q.x + q.w && x.x + x.w > q.x && x.y < q.y + q.h && x.y + x.h > q.y).length === 0, 'nothing overlaps');
});

test('editing twice keeps the item and its origin', () => {
  const { m, opt } = build(design([{ type: 'dungeon', seed: 4 }], { size: 'm' })), f = m.furniture[0]; let e = { sign: m.planSign, seed: opt.seed, out: [], put: [] };
  e = editItem(e, f, { ...f, x: f.x + 1 }); assert.equal(e.put[0].from, itemKey(f)); e = editItem(e, { ...e.put[0], put: 0 }, { ...e.put[0], x: f.x + 2 }); assert.equal(e.put.length, 1); assert.equal(e.put[0].from, itemKey(f));
  e = editItem(e, { ...e.put[0], put: 0 }, null); assert.deepEqual([e.out, e.put], [[itemKey(f)], []]); assert.ok(editsUsed(e));
});

test('map codes carry edits and drop anything unknown', async () => {
  const e = { sign: 'abc12', seed: 7, out: ['bed@3,4', '<b>@1,1'], put: [{ t: 'chest', x: 3.5, y: 4, w: 1, h: 1, d: 2, ci: 4, cx: 3, cy: 4, evil: 'x' }, { t: 'evil', x: 1, y: 1, w: 1, h: 1 }, { t: 'bed', x: 1e9, y: 1, w: 1, h: 2 }] };
  const d = design([{ type: 'dungeon', seed: 7, furnEdits: e }]), back = (await decodeDesign(await encodeDesign(d))).design.floors[0].furnEdits;
  assert.deepEqual(back, { sign: 'abc12', seed: 7, out: ['bed@3,4'], put: [{ t: 'chest', x: 3.5, y: 4, w: 1, h: 1, d: 2, ci: 4, cx: 3, cy: 4 }] });
  for (const bad of [null, 'x', {}, { ...e, sign: '<b>' }, { ...e, out: 1 }, { ...e, put: [], out: [] }]) assert.equal(cleanEdits(bad), null);
});
