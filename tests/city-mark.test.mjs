// A temple or castle inside the city: every room and the castle yard can be walked to, nothing overlaps, older cities stay as they were.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { SIZES, g, design, build, buildAll, loadApp, translator } from './helpers.mjs';
import { parts, stuck } from './walk.mjs';
import { describeFloor } from '../scripts/describe.mjs';
import { decodeDesign, encodeDesign } from '../scripts/mapcode.mjs';
const test = parallel(import.meta.url);
const A = await loadApp(), floor = f => ({ type: 'city', part: 'ground', density: 5, ...f });
const check = (m, opt, id) => {
  const C = m.cols, comp = parts(m, opt), home = comp[m.entrance[1] * C + m.entrance[0]], at = (x, y) => comp[Math.floor(y) * C + Math.floor(x)];
  assert.equal(stuck(m, opt).length, 0, `${id}: cut-off rooms`);
  const kinds = h => new Set((m.roomKinds ?? []).filter(it => it.cells.some(([x, y]) => x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h)).map(it => it.kind)), by = k => m.houses.find(h => h.kind === k);
  if (m.cityTemple) { const h = by('temple'), k = kinds(h); for (const q of ['nave', 'sanctum', 'narthex']) assert.ok(k.has(q), `${id}: temple without ${q}`); assert.equal(m.openings.filter(o => o.kind === 'door' && o.x > h.x - 0.5 && o.x < h.x + h.w + 0.5 && o.y > h.y - 0.5 && o.y < h.y + h.h + 0.5).length, 1, `${id}: temple door`);
    const nave = m.rooms.find(r => r.tkind === 'nave'); assert.equal(at(...nave.cells[0].map(v => v + 0.5)), home, `${id}: temple cut off from the street`); }
  if (m.cityCastle) { assert.ok(kinds(by('keep')).has('throne'), `${id}: keep without a hall`); const q = m.cityCastle; let yard = 0; for (let y = q.y + 1; y < q.y + q.h - 1; y++) for (let x = q.x + 1; x < q.x + q.w - 1; x++) if (m.classify(x + 0.5, y + 0.5) === 3 && at(x, y) === home) yard++; assert.ok(yard >= 12, `${id}: castle yard ${yard}`); const r = by('keep'); assert.equal(at(...m.rooms.find(s => s.cells?.some(([x, y]) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h)).cells[0].map(v => v + 0.5)), home, `${id}: keep cut off`); }
  m.houses.forEach((a, i) => m.houses.slice(i + 1).forEach(b => assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${id}: ${a.kind} and ${b.kind} overlap`)));
};
for (const size of SIZES) test(`city ${size}: temple and castle`, () => {
  const n = { temple: 0, castle: 0 }, N = size === 'l' ? 4 : 9;
  for (const cityMark of ['temple', 'castle', 'both']) for (let seed = 1; seed <= N; seed++) for (const river of ['none', 'river']) for (const density of seed < 3 ? [0, 5] : [5]) {
    const { m, opt } = build(design([floor({ seed, river, riverLife: 'random', cityMark, density })], { size })); check(m, opt, `${size}/${cityMark}/${seed}/${river}/${density}`);
    if (cityMark === 'temple') assert.ok(!m.cityCastle); if (cityMark === 'castle') assert.ok(!m.cityTemple);
    n.temple += !!m.cityTemple; n.castle += !!m.cityCastle; if (size === 'l') assert.ok((cityMark === 'castle' || m.cityTemple) && (cityMark === 'temple' || m.cityCastle), `${seed}: nothing fitted`);
  }
  assert.ok(n.temple > 2 && n.castle > 2, JSON.stringify(n));
});
test('city landmarks: floors above and below, sewers, ruin and siege', () => {
  for (const size of SIZES) for (let k = 1; k <= 3; k++) for (const below of [{ part: 'cellar' }, { type: 'sewer' }]) buildAll(design([{ part: 'upper' }, {}, below].map((f, i) => floor({ seed: k * 10 + i, river: 'random', riverLife: 'random', cityMark: 'both', ...f })), { size, stairSeed: k })).forEach(({ m, opt }, i) => { if (i === 1) check(m, opt, `${size}/${k}/${below.type ?? below.part}`); assert.equal(stuck(m, opt, true).length, 0, `${size}/${k}/${i}`); });
  for (const condition of ['worn', 'ruin', 'siege']) for (let seed = 1; seed <= 3; seed++) assert.ok(build(design([floor({ seed, cityMark: 'both' })], { condition })).m.cityTemple);
});
test('city landmarks: random covers every choice, old cities get none, editor, map code and texts know them', async () => {
  const seen = new Set(); for (let seed = 1; seed <= 40; seed++) { const { m } = build(design([floor({ seed, cityMark: 'random' })])); seen.add(`${!!m.cityTemple}/${!!m.cityCastle}`); } assert.equal(seen.size, 4);
  const old = build(design([floor({ seed: 3 })])).m; assert.ok(!old.cityTemple && !old.cityCastle);
  assert.equal(A.defaultStack('city').floors.find(f => (f.part ?? 'ground') === 'ground').cityMark, 'random');
  assert.equal((await decodeDesign(await encodeDesign(design([floor({ seed: 5, cityMark: 'castle' })])))).design.floors[0].cityMark, 'castle');
  for (const lang of ['fi', 'en']) { const d = design([floor({ seed: 3, cityMark: 'both', inhabitants: 'locals' })]), { m, opt } = build(d), q = describeFloor(m, opt, d, 0, translator(lang), () => 'F'); assert.match(q.overview, lang === 'fi' ? /temppeli kaupungissa.*linna kaupungissa/i : /a temple in the city.*a castle in the city/i); assert.doesNotMatch(q.overview + q.rooms.join(''), /STONEQUILL|undefined|NaN/); }
  const codes = new Set(build(design([floor({ seed: 3, cityMark: 'both' })], { letters: true })).m.labels.map(l => l.text.replace(/[\d.]/g, ''))); for (const c of ['TE', 'KE', 'BK']) assert.ok(codes.has(c), c);
});
