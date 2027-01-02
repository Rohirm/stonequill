// Traps, locked doors and treasure: only for the GM, never part of the map image.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { g, TYPES, SIZES, design, build, buildAll, inWall, flood, translator } from './helpers.mjs';
import { describeFloor } from '../scripts/describe.mjs';
const test = parallel(import.meta.url);

const ALL = { traps: 'many', locks: true, treasure: true };
const bare = m => JSON.stringify([Buffer.from(m.grid).toString('base64'), m.doors.map(({ locked, ...d }) => d), m.openings, m.stairs, m.labels, m.furniture, m.lights]);
for (const type of g.FOLK_TYPES) test(`${type}: hidden things leave the map alone and stand on free floor`, () => {
  for (const size of SIZES) for (const seed of [31, 32, 33]) for (const inhabitants of [undefined, 'orcs', 'undead']) {
    const floors = [{ type, seed, inhabitants }], at = `${type} ${size} ${seed} ${inhabitants}`;
    const base = build(design(floors, { size })).m, d = design(floors, { size, ...ALL }), { m, opt } = build(d), H = m.hidden;
    assert.equal(bare(m), bare(base), at);
    assert.equal(base.hidden, undefined);
    if (m.labels.length > 2 || type === 'encounter') assert.ok(H.traps.length >= 1, `${at}: no traps`);
    if (m.labels.length > 2 || type === 'encounter') assert.ok(H.treasure.length >= 1, `${at}: no treasure`);
    for (const t of [...H.traps, ...H.treasure.filter(q => q.where === 'cache')]) {
      const i = Math.floor(t.x), j = Math.floor(t.y);
      assert.ok([1, 2, ...(type === 'encounter' ? [3] : [])].includes(m.grid[j * m.cols + i]) && !m.wet?.[j * m.cols + i], `${at}: not on floor`);
      assert.ok(!(m.furniture ?? []).some(f => f.t !== 'rug' && i >= f.x && i < f.x + f.w && j >= f.y && j < f.y + f.h), `${at}: under furniture`);
      assert.ok(!m.stairs.some(s => t.x > s.x - 1 && t.x < s.x + s.w + 1 && t.y > s.y - 1 && t.y < s.y + s.h + 1), `${at}: on stairs`);
      assert.ok(t.near >= 0 || !m.labels.length, at);
    }
    const locked = m.doors.filter(q => q.locked);
    assert.ok(locked.every(q => q.type === 'door' && !q.gate), at);
    assert.equal(g.foundryGeometry(m, opt, 100).filter(w => w.locked).length, locked.length, at);
    // a room with stairs or the entrance can be entered without the keys
    const stairs = new Set(m.stairs.map(s => m.room[s.y * m.cols + s.x])); if (m.entrance) stairs.add(m.room[m.entrance[1] * m.cols + m.entrance[0]]);
    if (H.keys >= 0) { const l = m.labels[H.keys], id = m.room[l.anchor[1] * m.cols + l.anchor[0]]; assert.ok(id < 0 || stairs.has(id) || !locked.some(q => [m.room[q.ry * m.cols + q.rx], m.room[(q.ry + q.dy) * m.cols + q.rx + q.dx]].includes(id)), `${at}: keys behind a locked door`); }
    for (const lang of ['fi', 'en']) {
      const r = describeFloor(m, opt, d, 0, translator(lang), () => 'F');
      assert.equal(r.marks.length, H.traps.length + H.treasure.length, at);
      for (const h of [r.overview, ...r.rooms, ...r.marks.map(q => q.text)]) assert.doesNotMatch(h, /STONEQUILL|Desc\.|undefined|NaN|[{}|]|\?/, `${at}: ${h}`);
    }
  }
});

test('locked doors reach the Foundry scene, and everything is off by default', () => {
  const ds = o => { const d = design([{ type: 'dungeon', seed: 12, inhabitants: 'orcs' }], o); return g.foundryScene(buildAll(d).map(f => ({ ...f, src: 'x' })), d, 100).walls.filter(w => w.ds === 2); };
  const shut = ds({ locks: true });
  assert.ok(shut.length > 0 && shut.every(w => w.door === 1));
  assert.equal(ds({}).length, 0);
  assert.equal(build(design([{ type: 'village', seed: 5 }])).m.hidden, undefined);
});

test('few traps are fewer than many', () => {
  let few = 0, many = 0;
  for (let seed = 1; seed <= 12; seed++) { few += build(design([{ type: 'dungeon', seed }], { traps: 'few' })).m.hidden.traps.length; many += build(design([{ type: 'dungeon', seed }], { traps: 'many' })).m.hidden.traps.length; }
  assert.ok(few >= 12 && many > few * 1.5, `${few} ${many}`);
});

test('the exported picture never shows them', () => {
  // render() must not read m.hidden or locked; only the editor preview calls drawHidden.
  const src = readFileSync(new URL('../scripts/generator.mjs', import.meta.url), 'utf8'), app = readFileSync(new URL('../scripts/app.mjs', import.meta.url), 'utf8');
  const drawing = src.slice(src.indexOf('function render(m, opt, P)'), src.indexOf('// ================= Foundry VTT: seinät ja ovet'));
  assert.ok(drawing.length > 10000);
  assert.doesNotMatch(drawing, /\.hidden|\.locked|drawHidden/);
  assert.equal(app.match(/drawHidden\(/g).length, 1);
});
