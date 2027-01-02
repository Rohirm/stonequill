// Island maps: sea on every edge, every island can be reached, ships stay at sea, and older maps never turn into islands.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { SIZES, g, design, build, loadApp, translator } from './helpers.mjs';
import { seaAt, AREA_ISLES } from '../scripts/area.mjs';
import { describeFloor } from '../scripts/describe.mjs';
import { decodeDesign, encodeDesign } from '../scripts/mapcode.mjs';
const test = parallel(import.meta.url);
const A = await loadApp(), floor = f => design([{ type: 'area', areaSettle: 'some', ...f }]), make = (f, size = 's') => build(design([{ type: 'area', areaSettle: 'some', ...f }], { size })).m.area;
const isleOf = (T, p) => T.land[Math.round(p.y / 5) * T.C + Math.round(p.x / 5)], SETTLED = ['city', 'town', 'harbor', 'castle', 'village', 'inn'];
for (const size of SIZES) for (const areaCoast of AREA_ISLES) test(`area ${size}: ${areaCoast}`, () => {
  for (let seed = 1; seed <= (size === 'l' ? 4 : 10); seed++) for (const areaDelta of ['none', 'delta']) {
    const T = make({ seed, areaCoast, areaDelta }, size), id = `${areaCoast}/${size}/${seed}/${areaDelta}`, edge = [];
    for (let i = 0; i < T.C; i++) edge.push(T.sea[i], T.sea[(T.R - 1) * T.C + i]); for (let j = 0; j < T.R; j++) edge.push(T.sea[j * T.C], T.sea[j * T.C + T.C - 1]); assert.ok(edge.every(v => v <= 0), `${id}: land runs off the map`);
    assert.ok(T.isles.length >= 1, id); assert.ok(T.isles[0].n > 2500, `${id}: the largest island is tiny`);
    for (const p of T.places) assert.ok(seaAt(T, p.x, p.y) > 0, `${id}: ${p.kind} in the sea`);
    assert.equal(new Set(T.names.map(q => q.key)).size, T.names.length, `${id}: names repeat`); assert.ok(T.names.every(q => /^[A-Za-z]{1,30}$/.test(q.key)), id);
    // Every island with people is joined to the others by sea
    const home = new Set(T.places.filter(p => ['city', 'town', 'harbor'].includes(p.kind)).map(p => isleOf(T, p))), joined = new Set([isleOf(T, T.lanes[0].a)]); for (let t = 0; t < 12; t++) for (const q of T.lanes) if (q.b && (joined.has(isleOf(T, q.a)) || joined.has(isleOf(T, q.b)))) { joined.add(isleOf(T, q.a)); joined.add(isleOf(T, q.b)); }
    for (const z of T.isles) if (home.has(z.id)) assert.ok(joined.has(z.id), `${id}: no ship to ${z.name}`); assert.equal(T.lanes.filter(q => !q.b).length, 1, `${id}: no ship off the map`);
    for (const q of T.lanes) { assert.ok(q.len > 0 && q.pts.length > 3, id); for (const [x, y] of q.pts) assert.ok(seaAt(T, x, y) < 0, `${id}: a ship on land`); }
    const folk = T.places.filter(p => SETTLED.includes(p.kind)); assert.ok(folk.filter(p => p.road).length >= folk.length * 0.7, `${id}: settlements without a road`);
  }
});
test('area: island choices in old and new maps', async () => {
  const coast = f => build(floor(f)).m.area.o.coast, seen = [new Set(), new Set()];
  for (let seed = 1; seed <= 90; seed++) { seen[0].add(coast({ seed })); seen[1].add(coast({ seed, areaIsles: true })); }
  assert.deepEqual([...seen[0]].sort(), ['e', 'n', 'none', 's', 'w']); assert.deepEqual([...seen[1]].sort(), [...g.AREA_COASTS].sort());
  assert.equal(coast({ seed: 2, areaCoast: 'isles' }), 'isles'); assert.equal(A.newFloor(1, { type: 'area' }).areaIsles, true); assert.equal(A.defaultStack('area').floors[0].areaIsles, true);
  const back = (await decodeDesign(await encodeDesign(floor({ seed: 5, areaIsles: true })))).design; assert.equal(back.floors[0].areaIsles, true);
});
test('area: islands without people have no ships, and the journal tells of both', () => {
  for (const areaCoast of AREA_ISLES) { const T = make({ seed: 3, areaCoast, areaSettle: 'none' }); assert.equal(T.lanes, undefined); assert.equal(T.roads.length, 0); }
  for (const lang of ['fi', 'en']) for (const areaCoast of AREA_ISLES) for (const areaSettle of ['none', 'some']) for (const areaNames of ['main', 'none']) { const d = floor({ seed: 4, areaCoast, areaSettle, areaNames }), { m, opt } = build(d), q = describeFloor(m, opt, d, 0, translator(lang), () => 'F'); assert.doesNotMatch(q.overview + q.rooms.join(''), /STONEQUILL|undefined|NaN|\{\w+\}/); if (areaSettle === 'some') assert.match(q.rooms.join(''), lang === 'fi' ? /Laivareitit/ : /Sea routes/); }
});
