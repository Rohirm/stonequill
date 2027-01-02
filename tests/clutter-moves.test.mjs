// Moving, turning and removing cover and terrain patches in the editor: nothing else changes, and everyone still gets everywhere.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, design, build, loadApp } from './helpers.mjs';
import { stuck } from './walk.mjs';
import { shiftPiece, editPiece, cleanPieces, pieceAt } from '../scripts/clutter.mjs';
import { encodeDesign, decodeDesign } from '../scripts/mapcode.mjs';

const test = parallel(import.meta.url);
const TYPES = ['dungeon', 'mixed', 'cave', 'tower', 'fortress', 'village', 'camp', 'harbor', 'temple', 'city', 'mansion', 'castle', 'ship', 'barrow', 'sewer', 'mine', 'inn'];
const pieces = m => [...(m.cover ?? []), ...(m.difficult ?? [])], sig = f => `${f.kind}|${f.x}|${f.y}|${f.cells.join(';')}`;
const spot = (M, f) => { for (const q of [0, 1, 2, 3]) for (let d = 1; d < 14; d++) for (let dx = -d; dx <= d; dx++) for (const dy of [-d, 0, d, dx]) { const to = shiftPiece(f, dx, dy, q); if ((dx || dy) && M.pieceFits(to)) return to; } return null; };
const rest = m => JSON.stringify([...m.grid, m.labels, m.doors, m.stairs, m.furniture, m.hidden, m.rooms.map(r => r.id)]);
const empty = (M, d) => ({ sign: M.planSign, seed: g.floorOptions(d, 0).seed, out: [], put: [] });
for (const type of TYPES) test(`indoor pieces: ${type}`, () => {
  let n = 0;
  for (let seed = 1; seed <= 3; seed++) {
    const d = design([{ type, seed, inhabitants: 'orcs' }], { size: 'm', hazards: 'many', cover: 'many', treasure: true, tokens: true }), was = build(d), M = g.planOf(was.m), before = stuck(was.m, was.opt).length;
    for (const list of [M.cover, M.difficult]) { const a = list?.find(f => spot(M, f)), b = list?.filter(f => f !== a).at(-1); if (!a || !b) continue; n++;
      const to = spot(M, a), e = editPiece(editPiece(empty(M, d), a, to), b, null); d.floors[0].clutEdits = e; const now = build(d), N = g.planOf(now.m), got = new Set(pieces(N).map(sig)), tag = `${type} ${seed} ${a.ck}`;
      assert.ok(got.has(sig(to)), `${tag} moved`); assert.ok(!pieces(N).some(f => f.ck === b.ck), `${tag} removed`); assert.equal(pieces(N).length, pieces(M).length - 1, tag);
      for (const f of pieces(M)) if (f !== a && f !== b) assert.ok(got.has(sig(f)), `${tag}: ${f.ck} stays`);
      assert.equal(rest(N), rest(M), `${tag}: map`); assert.ok(stuck(now.m, now.opt).length <= before, `${tag}: walkable`);
      const doors = [...(N.doors ?? []).map(q => [q.rx + 0.5 + q.dx / 2, q.ry + 0.5 + q.dy / 2])]; for (const [i, j] of to.cells) for (const [x, y] of doors) assert.ok(Math.hypot(i + 0.5 - x, j + 0.5 - y) > 1.1, `${tag}: doorway`);
      // Moving it again and back to where it started leaves no edit behind
      const moved = pieces(N).find(f => f.ck === a.ck), home = shiftPiece(moved, -moved.by.dx, -moved.by.dy, (4 - moved.by.q) % 4); assert.equal(sig(home), sig(a)); assert.equal(editPiece(e, moved, home).put.length, 0);
    }
  }
  assert.ok(n > 0 || ['ship', 'camp', 'city', 'village', 'harbor'].includes(type), `${type}: ${n}`);
});
test('encounter patches move, and a bog pool leaves mud behind', () => {
  let n = 0;
  for (const [encSite, encSpecial] of [['clearing', 'mix'], ['bog', 'none'], ['falls', 'bones'], ['ferry', 'litter']]) for (let seed = 1; seed <= 4; seed++) {
    const d = design([{ type: 'encounter', seed, encSite, encSpecial, encCover: true }]), { m } = build(d); for (const f of (m.difficult ?? []).slice(0, 2)) { const to = spot(m, f); if (!to) continue; n++;
      d.floors[0].clutEdits = editPiece(empty(m, d), f, to); const N = build(d).m; assert.ok(pieces(N).some(q => sig(q) === sig(to))); assert.deepEqual(N.trees, m.trees); assert.deepEqual(N.features, m.features);
      for (const [i, j] of to.cells) { assert.ok(!N.rough?.[j * N.cols + i]); assert.ok(!N.wet?.[j * N.cols + i]); } if (encSite === 'bog') { const on = new Set(to.cells.map(String)); for (const c of f.cells) if (!on.has(String(c))) assert.equal(N.rough[c[1] * N.cols + c[0]], 2); } }
  }
  assert.ok(n > 15, `${n}`);
});
test('moving furniture leaves the other pieces alone, and furniture never ends up on cover', () => {
  const d = design([{ type: 'dungeon', seed: 4 }], { hazards: 'many', cover: 'many' }), { m, opt } = build(d), c = m.cover[0], [i, j] = c.cells[0];
  d.floors[0].furnEdits = { sign: m.planSign, seed: opt.seed, out: [], put: [{ t: 'chest', x: i, y: j, w: 1, h: 1, d: 3 }] }; const N = build(d).m; assert.ok(!N.cover.some(f => f.ck === c.ck)); assert.deepEqual(N.cover.map(sig), m.cover.slice(1).map(sig));
});
test('edits for another map are ignored, and a map code carries them', () => {
  const d = design([{ type: 'dungeon', seed: 4 }], { hazards: 'many', cover: 'many' }), { m } = build(d), f = m.cover[0], e = editPiece(empty(m, d), f, null);
  assert.equal(pieceAt(m, f.cells[0][0] + 0.5, f.cells[0][1] + 0.5), f); d.floors[0].clutEdits = { ...e, sign: 'zzz' }; assert.equal(build(d).m.cover.length, m.cover.length);
  d.floors[0].clutEdits = e; return Promise.resolve(encodeDesign(d)).then(decodeDesign).then(({ design: q }) => { assert.deepEqual(q.floors[0].clutEdits, e); assert.equal(build(q).m.cover.length, m.cover.length - 1); });
});
test('broken edits are dropped', () => {
  const ok = { sign: 'ab1', seed: 3, out: ['c@4.5,6.5'], put: [{ k: 'r@3.5,2.5', dx: 1, dy: -2, q: 1 }] }; assert.deepEqual(cleanPieces(ok), ok);
  for (const bad of [null, 5, { ...ok, sign: '<b>' }, { ...ok, out: 'x' }, { ...ok, out: ['constructor'], put: [{ k: 'r@1,1', dx: 0.5, dy: 0, q: 0 }] }]) assert.equal(cleanPieces(bad), null);
});
test('a turned harbour moves pieces in the plan, not on the page', () => {
  let n = 0; for (let seed = 1; seed < 8; seed++) { const d = design([{ type: 'harbor', seed, harborSide: 'left' }], { hazards: 'many', cover: 'many', size: 'm' }), { m } = build(d), M = g.planOf(m), f = pieces(M).find(f => spot(M, f)); if (!f) continue; n++; const to = spot(M, f); d.floors[0].clutEdits = editPiece(empty(M, d), f, to); const N = g.planOf(build(d).m); assert.ok(pieces(N).some(q => sig(q) === sig(to))); } assert.ok(n > 2, `${n}`);
});
