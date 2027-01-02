// Area map: places stand on dry land, roads reach the settlements, names are legible and every choice has an effect.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, design, build, loadApp, translator } from './helpers.mjs';
import { openSea, riverPath, seaAt } from '../scripts/area.mjs';
import { describeFloor } from '../scripts/describe.mjs';
import { decodeDesign, encodeDesign } from '../scripts/mapcode.mjs';
import { textWidth } from '../scripts/lettering.mjs';

const test = parallel(import.meta.url);

const A = await loadApp(), area = (f = {}, extra = {}) => design([{ type: 'area', ...f }], extra);
const at = (T, f, p) => f[Math.round(p.y / 5) * T.C + Math.round(p.x / 5)];
const SETTLED = ['city', 'town', 'harbor', 'castle', 'village', 'inn'];

for (const size of ['s', 'm', 'l']) test(`area ${size}: places are on dry land, apart from each other and reachable`, () => {
  for (let seed = 1; seed <= (size === 'l' ? 5 : 10); seed++) {
    const { m } = build(area({ seed }, { size })), T = m.area, id = `${size}/${seed}`;
    assert.ok(T.places.length >= 3, `${id}: ${T.places.length} places`);
    assert.equal(new Set(T.places.map(p => p.name)).size, T.places.length, `${id}: names repeat`);
    assert.equal(m.labels.length, T.places.length);
    for (const p of T.places) {
      assert.ok(at(T, T.sea, p) > 4, `${id}: ${p.kind} in the sea`);
      assert.ok(at(T, T.riverDist, p) > at(T, T.riverW, p) / 2, `${id}: ${p.kind} in a river`);
      assert.ok(at(T, T.forest, p) <= 0, `${id}: ${p.kind} under trees`);
      for (const q of T.places) if (q !== p) assert.ok(Math.hypot(q.x - p.x, q.y - p.y) > 24, `${id}: ${p.kind} on ${q.kind}`);
    }
    const mainland = T.places.filter(p => SETTLED.includes(p.kind));
    assert.ok(mainland.filter(p => p.road).length >= mainland.length * 0.8, `${id}: settlements without a road`);
    for (const r of T.roads) for (const [x, y] of r.pts) assert.ok(Number.isFinite(x + y) && at(T, T.sea, { x: Math.min(T.W - 1, Math.max(0, x)), y: Math.min(T.H - 1, Math.max(0, y)) }) > -6, `${id}: road in the sea`);
    for (const t of T.texts) for (const u of [0, textWidth(t.text, t.size)]) { const [x, y] = t.at(u); assert.ok(x > 0 && y > 0 && x < T.W && y < T.H, `${id}: ${t.text} runs off the map`); }
  }
});

test('area: random covers every choice, and a choice changes only its own subject', () => {
  const coasts = new Set(), rivers = new Set(), amounts = new Set();
  for (let seed = 1; seed <= 90; seed++) { const o = build(area({ seed, areaIsles: true }, { size: 's' })).m.area.o; coasts.add(o.coast); rivers.add(o.river); amounts.add(o.mountains); }
  assert.deepEqual([...coasts].sort(), [...g.AREA_COASTS].sort()); assert.equal(rivers.size, 2); assert.equal(amounts.size, 4);
  const a = build(area({ seed: 4 })).m.area.o, b = build(area({ seed: 4, areaForest: 'many' })).m.area.o;
  assert.deepEqual({ ...a, forest: 0 }, { ...b, forest: 0 }); assert.equal(b.forest, 0.85);
  const share = (k, f, v) => { const T = build(area({ seed: 6, [k]: v })).m.area; return T[f].reduce((n, q) => n + (q > 0.3 ? 1 : 0), 0) / T[f].length; };
  assert.equal(share('areaMountains', 'mt', 'none'), 0); assert.ok(share('areaMountains', 'mt', 'many') > share('areaMountains', 'mt', 'few'));
  assert.ok(share('areaForest', 'forest', 'none') < 0.01); assert.ok(share('areaMarsh', 'marsh', 'none') < 0.01);
  const wild = build(area({ seed: 6, areaSettle: 'none' })).m.area; assert.ok(!wild.places.some(p => SETTLED.includes(p.kind))); assert.equal(wild.roads.length, 0);
});

test('area: names, scale and grid do not move the places', () => {
  const sig = f => JSON.stringify(build(area({ seed: 9, ...f })).m.labels.map(l => [l.text, l.x, l.y]));
  for (const f of [{ areaNames: 'none' }, { areaNames: 'all' }, { areaScale: '10km' }, { areaGrid: 'hex' }]) assert.equal(sig(f), sig({}));
  assert.ok(build(area({ seed: 9 }, { title: 'Oma maa' })).m.area.texts.some(t => t.text === 'Oma maa'));
});

test('area: the scene is open, bright and measured in miles or kilometres', () => {
  for (const [areaGrid, type] of [['none', 0], ['hex', 2], ['square', 1]]) {
    const d = area({ seed: 2, areaGrid, areaScale: '5km' }, { time: 'night', tokens: true, traps: 'many', lights: true }), s = g.foundryScene([build(d)], d, 50);
    assert.deepEqual([s.grid.type, s.grid.distance, s.grid.units], [type, 5, 'km']);
    assert.deepEqual([s.walls.length, s.lights.length, s.regions.length, s.tiles.length, s.tokenVision, s.environment.darknessLevel], [0, 0, 0, 0, false, 0]);
  }
});

for (const lang of ['fi', 'en']) test(`area: journal texts are complete (${lang})`, () => {
  const tr = translator(lang), kinds = new Set();
  for (let seed = 1; seed <= 12; seed++) {
    const d = area({ seed }), { m, opt } = build(d), r = describeFloor(m, opt, d, 0, tr, () => 'x'); m.labels.forEach(l => kinds.add(l.kind));
    assert.equal(r.rooms.length, m.labels.length); assert.ok(r.rooms.every(Boolean));
    assert.doesNotMatch(r.overview + r.rooms.join(''), /STONEQUILL|undefined|NaN|\{\w+\}/);
  }
  assert.equal(kinds.size, 12); for (const k of kinds) assert.doesNotMatch(tr(`RoomKind.${k}`), /STONEQUILL/);
  for (const k of ['Coast', 'Mountains', 'Hills', 'Forest', 'Marsh', 'River', 'Settle', 'Names', 'Scale', 'Grid']) for (const e of ['', 'Tip']) assert.doesNotMatch(tr(`Area${k}${e}`), /STONEQUILL/);
  for (const [k, l] of [['Coast', g.AREA_COASTS], ['Amount', Object.keys(g.AREA_AMOUNTS)], ['River', g.AREA_RIVERS], ['Names', g.AREA_NAMES], ['Scale', g.AREA_SCALES], ['Grid', g.AREA_GRIDS]]) for (const v of l) assert.doesNotMatch(tr(`Area${k}Choice.${v}`), /STONEQUILL/);
});

test('area: one floor only, also in map codes', async () => {
  const d = { ...A.DEFAULT_DESIGN(), ...A.defaultStack('area') }; assert.equal(d.floors.length, 1);
  assert.equal(A.addFloorTo(d, 'up'), false); assert.equal(A.addFloorTo(d, 'down'), false);
  const back = (await decodeDesign(await encodeDesign(d))).design; assert.equal(back.floors[0].type, 'area'); assert.equal(back.floors[0].seed, d.floors[0].seed);
  d.floors.push({ ...d.floors[0] }); await assert.rejects(decodeDesign(await encodeDesign(d)));
});

test('area: every river that ends at the coast is drawn out into the sea', () => {
  let n = 0;
  for (const areaCoast of ['n', 's', 'e', 'w']) for (let seed = 1; seed <= 20; seed++) {
    const T = build(area({ seed, areaCoast })).m.area, sea = ([x, y]) => seaAt(T, x, y);
    for (const s of T.rivers.filter(q => q.mouth)) { const p = riverPath(T, s), id = `${areaCoast}/${seed}`; n++; assert.ok(p.every(q => q.every(Number.isFinite)), id); const k = p.indexOf(p.at); assert.ok(k > 0 && sea(p[k - 1]) <= 0, `${id}: the river stops on land`); assert.deepEqual(p[p.length - 1].slice(0, 2), s[s.length - 1].slice(0, 2), id); }
  }
  assert.ok(n > 250, `only ${n} mouths`);
});

test('the title can be left off the map, on every floor', () => {
  for (const showTitle of [true, false]) {
    const d = design([{ type: 'dungeon', seed: 1 }, { type: 'dungeon', seed: 2 }], { title: 'Oma', showTitle });
    for (const i of [0, 1]) assert.equal(!!g.floorOptions(d, i).title, showTitle);
    assert.equal(build(area({ seed: 9 }, { title: 'Oma maa', showTitle })).m.area.texts.some(t => t.text === 'Oma maa'), showTitle);
  }
  assert.ok(g.floorOptions(design([{ type: 'dungeon', seed: 1 }], { title: 'Oma' }), 0).title, 'old maps keep their title');
  const words = showTitle => build(area({ seed: 9 }, { title: 'Oma maa', showTitle })).m.area, shown = words(true), hidden = words(false);
  assert.deepEqual(hidden.names, shown.names, 'hiding the title changed other names'); assert.deepEqual(hidden.places.map(p => p.name), shown.places.map(p => p.name));
});

test('area: a great river runs to the open sea, not into a pond by the shore', () => {
  let n = 0;
  for (const [areaCoast, seeds] of [['n', [19, 25, 1, 2]], ['e', [17, 24, 1, 2]], ['w', [14, 1, 2, 3]], ['s', [1, 2, 3, 4]]]) for (const seed of seeds) {
    const T = build(area({ seed, areaCoast, areaRiver: 'river', areaSettle: 'none' }, { size: 's' })).m.area, open = openSea(T);
    for (const s of T.rivers) { if (!s.mouth || s[0][2] < 9) continue; n++; const p = riverPath(T, s); let hit = false; for (const [x, y] of p.slice(0, 25)) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (open[(Math.round(y / 5) + b) * T.C + Math.round(x / 5) + a]) hit = true; assert.ok(hit, `${areaCoast}/${seed}`); }
  }
  assert.ok(n >= 10, `only ${n} great rivers`);
});
