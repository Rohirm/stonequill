// Barrows: every shape, size and density has a tomb you can walk to, a hidden chamber and working stairs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build, buildAll, SIZES, loadApp } from './helpers.mjs';

const make = (f, o) => build(design([{ type: 'barrow', ...f }], o));
// Rooms reached from outside; secret doors count as walls when secrets are not known
function reached(m, secrets) {
  const C = m.cols, shut = new Set(m.doors.filter(d => d.type === 'secret' && !secrets).flatMap(d => { const a = d.ry * C + d.rx, b = (d.ry + d.dy) * C + d.rx + d.dx; return [a + '|' + b, b + '|' + a]; }));
  const start = m.grid.findIndex((c, k) => c === 3 && m.roadDist(k % C + 0.5, Math.floor(k / C) + 0.5) < 0), seen = new Set([start]), q = [start];
  for (const k of q) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = k % C + dx, y = Math.floor(k / C) + dy, n = y * C + x; if (x < 0 || y < 0 || x >= C || y >= m.rows || seen.has(n) || ![1, 3].includes(m.grid[n]) || shut.has(k + '|' + n)) continue; seen.add(n); q.push(n); }
  return seen;
}
for (const barrowShape of Object.keys(g.BARROW_SHAPES)) test(`${barrowShape}: rooms, secrets and entrances`, () => {
  for (const size of SIZES) for (const density of [0, 2, 5]) for (let seed = 1; seed <= 12; seed++) {
    const { m } = make({ barrowShape, density, seed }, { size }), at = `${size}/${density}/${seed}`, all = reached(m, true), open = reached(m, false);
    assert.ok(m.labels.length >= 2, `${at}: ${m.labels.length} rooms`);
    for (const l of m.labels) assert.ok(all.has(l.anchor[1] * m.cols + l.anchor[0]), `${at}: room ${l.text} cut off`);
    const secret = m.doors.filter(d => d.type === 'secret').length;
    if (density >= 2 && m.labels.length > 2 || density === 5) { assert.ok(secret, `${at}: no secret door`); assert.ok(m.labels.some(l => !open.has(l.anchor[1] * m.cols + l.anchor[0])), `${at}: nothing hidden`); }
    assert.ok(m.furniture.some(f => f.t === 'tomb'), `${at}: no tomb`);
    for (const f of m.features) if (f.r) assert.ok(Number.isFinite(f.a), `${at}: stone without angle`);
    for (const f of m.furniture) if (f.t !== 'rug') for (const s of m.mouths) for (let j = f.y; j < f.y + f.h; j++) for (let i = f.x; i < f.x + f.w; i++) assert.ok(!(i >= s.x && i < s.x + s.w && j >= s.y && j < s.y + s.h) , `${at}: ${f.t} in a passage`);
  }
});
test('density adds chambers, random gives every shape', () => {
  const n = density => { let s = 0; for (let seed = 1; seed <= 20; seed++) s += make({ barrowShape: 'long', density, seed }).m.labels.length; return s; };
  assert.ok(n(0) < n(2.5) && n(2.5) < n(5));
  const seen = new Set(); for (let seed = 1; seed <= 60; seed++) seen.add(make({ seed }).m.barrow.variant); assert.deepEqual([...seen].sort(), Object.keys(g.BARROW_SHAPES).sort());
});
test('stairs of a stack start in the main chamber', () => {
  for (const size of SIZES) for (const barrowShape of Object.keys(g.BARROW_SHAPES)) for (let k = 1; k <= 8; k++) {
    const all = buildAll(design([{ type: 'barrow', barrowShape, seed: k }, { type: 'dungeon', seed: k + 50 }], { size, stairSeed: k })), m = all[0].m, M = m.barrow.main;
    assert.ok(m.stairs.length, `${size}/${barrowShape}/${k}: no stairs`);
    for (const s of m.stairs) assert.ok(s.x >= M.x && s.y >= M.y && s.x + s.w <= M.x + M.w && s.y + s.h <= M.y + M.h, `${size}/${barrowShape}/${k}: stairs outside`);
  }
});
test('tombs below the barrow have their own plan around the stairs', () => {
  let same = 0, off = 0, n = 0; const kinds = new Set();
  for (const size of SIZES) for (const direction of ['down', 'up']) for (const stairsPerLink of [1, 2]) for (let k = 1; k <= 8; k++) {
    const fl = [0, 1, 2].map(q => ({ type: 'barrow', seed: k * 10 + q })), at = `${size}/${direction}/${stairsPerLink}/${k}`, d = design(direction === 'up' ? fl.reverse() : fl, { size, direction, stairsPerLink, stairSeed: k, main: direction === 'up' ? 2 : 0 });
    const all = buildAll(d), lo = all.filter(f => f.opt.floorLevel < 0), top = all.find(f => f.opt.floorLevel === 0); assert.equal(lo.length, 2, at);
    for (const { m } of lo) { n++; kinds.add(m.barrow.variant); if (JSON.stringify(m.barrow.shapes) === JSON.stringify(top.m.barrow.shapes)) same++; const M = m.barrow.main;
      assert.ok(m.stairs.length, `${at}: no stairs`); assert.equal(m.openings.length, 0, `${at}: a doorway to nowhere`);
      if (m.stairs.some(s => s.x < M.x || s.y < M.y || s.x + s.w > M.x + M.w || s.y + s.h > M.y + M.h)) off++;
      const C = m.cols, q = [m.stairs[0].y * C + m.stairs[0].x], seen = new Set(q); for (const c of q) for (const s of [1, -1, C, -C]) if (!seen.has(c + s) && m.grid[c + s] === 1) { seen.add(c + s); q.push(c + s); }
      for (const l of m.labels) assert.ok(seen.has(l.anchor[1] * C + l.anchor[0]), `${at}: room ${l.text} cut off`); }
  }
  assert.equal(same, 0); assert.ok(off <= n * 0.05, `${off}/${n} stairs outside the main chamber`); assert.equal(kinds.size, 3);
});
test('robbers dig into a ruined barrow without moving anything', () => {
  let dug = 0, n = 0;
  for (const size of SIZES) for (let seed = 1; seed <= 15; seed++) {
    const a = make({ seed }, { size }).m, b = make({ seed }, { size, condition: 'ruin' }).m; n++;
    assert.deepEqual(b.labels.map(l => [l.text, ...l.anchor]), a.labels.map(l => [l.text, ...l.anchor]));
    assert.ok(b.furniture.filter(f => f.t === 'tomb').length >= 1, `${size}/${seed}: tombs gone`);
    if (b.tunnel) { dug++; assert.ok(b.grid.includes(2), `${size}/${seed}: no tunnel cells`); }
  }
  assert.ok(dug > n * 0.8, `${dug}/${n}`);
});
test('the tomb is dark by day, the undead lord rests in it', async () => {
  const scene = time => { const d = design([{ type: 'barrow', seed: 4, inhabitants: 'undead' }], { time }), fl = buildAll(d); return { m: fl[0].m, s: g.foundryScene(fl.map(x => ({ ...x, src: 'x' })), d, 100) }; };
  const dark = s => s.regions.filter(r => r.behaviors[0].type === 'adjustDarknessLevel');
  const day = scene('day'); assert.equal(dark(day.s).length, 1); assert.equal(day.s.environment.darknessLevel, 0); assert.ok(day.s.environment.globalLight.darkness.max < 1);
  assert.equal(dark(scene('night').s).length, 0);
  for (let seed = 1; seed <= 20; seed++) { const { m } = make({ seed, inhabitants: 'undead' }); if (m.labels.some(l => l.kind === 'kingtomb')) assert.equal(m.labels.find(l => l.folk?.leader)?.kind, 'kingtomb'); }
  const A = await loadApp(); const D = A.defaultStack('barrow'); assert.equal(D.floors[0].barrowShape, 'random'); assert.deepEqual(D.floors.map(f => f.type), ['barrow', 'barrow']);
});
