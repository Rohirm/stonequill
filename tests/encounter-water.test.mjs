// Bog with boardwalks, waterfall with stepping stones, river ferry: the main piece is always there, and a token gets everywhere.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, SIZES, design, build, buildAll } from './helpers.mjs';
import { parts } from './walk.mjs';
import { looseOf } from '../scripts/loose.mjs';

const test = parallel(import.meta.url);
const NEW = ['bog', 'falls', 'ferry'];
const make = (encSite, seed, size, f = {}, o = {}) => build(design([{ type: 'encounter', density: 5, encCover: true, encRuins: '2', encSite, seed, ...f }], { size, ...o })), at = (m, x, y) => Math.floor(y) * m.cols + Math.floor(x);
const mainOf = comp => { const n = {}; for (const c of comp) if (c >= 0) n[c] = (n[c] ?? 0) + 1; return +Object.entries(n).sort((a, b) => b[1] - a[1])[0][0]; };
const slow = m => new Set([...[...(m.rough ?? [])].flatMap((v, k) => v ? [k] : []), ...[...(m.wet ?? [])].flatMap((v, k) => v ? [k] : []), ...(m.difficult ?? []).flatMap(q => q.cells.map(([x, y]) => y * m.cols + x))]);
for (const size of SIZES) for (const site of NEW) test(`${site} ${size}`, () => {
  for (let seed = 1; seed <= (size === 'l' ? 6 : 18); seed++) for (const encRoad of [true, false]) {
    const { m, opt } = make(site, seed, size, { encRoad }), tag = `${seed} ${encRoad}`, comp = parts(m, opt), main = mainOf(comp), C = m.cols, ok = (x, y, t) => assert.equal(comp[at(m, x, y)], main, `${tag}: ${t} reached`);
    for (const q of m.encRuins) ok(q.x, q.y, 'ruin'); const fast = parts(m, opt, slow(m));
    if (site === 'bog') {
      const mud = [...m.rough].filter(v => v === 2).length; assert.ok(mud > m.grid.length * 0.06, `${tag}: mud ${mud}`); assert.ok(m.difficult?.length >= 2, `${tag}: pools`);
      for (const q of m.difficult) for (const [i, j] of q.cells) { assert.ok(!m.rough[j * C + i], `${tag}: pool on mud`); assert.ok(m.roadDist(i + 0.5, j + 0.5) > 0.5, `${tag}: pool on the boards`); }
      // The path runs from edge to edge without slow cells (bridges over a stream included)
      const p = m.roads[0].pts.filter(([x, y]) => x > 0.5 && y > 0.5 && x < C - 0.5 && y < m.rows - 0.5), ids = new Set(p.map(([x, y]) => fast[at(m, x, y)])); ids.delete(-1); assert.equal(fast[at(m, ...p[0])], fast[at(m, ...p.at(-1))], `${tag}: boardwalk broken`); assert.ok(fast[at(m, ...p[0])] >= 0, tag);
      assert.ok(g.streamBridges(m, m.bog).length, `${tag}: boards`);
    }
    if (site === 'falls') {
      const s = m.crossings?.[0]?.cells; assert.ok(s?.length > 3, `${tag}: stones`); for (const [i, j] of s) assert.ok(!m.wet[j * C + i], tag); assert.equal(fast[at(m, ...s[0])], fast[at(m, ...s.at(-1))], `${tag}: stones carry across`);
      assert.ok(m.wet.reduce((a, v) => a + v, 0) > 30, `${tag}: river`); for (const c of m.encCave.chambers) { assert.equal(m.grid[at(m, c.x, c.y)], 2, tag); ok(c.x, c.y, 'cave'); }
      // Nothing outside sees into the cave except through the veil
      const V = m.fall.veil, walls = g.foundryGeometry(m, opt, 100), cut = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])), hit = (p, q, w) => { const a = [w[0] / 100, w[1] / 100], b = [w[2] / 100, w[3] / 100]; return cut(p, q, a) * cut(p, q, b) <= 0 && cut(a, b, p) * cut(a, b, q) <= 0; };
      assert.ok(walls.some(w => w.type === 'bush' && Math.abs(w.c[0] - V[0] * 100) < 1)); const c = m.encCave.chambers[0];
      for (const [k] of [...m.grid].entries()) if (m.grid[k] === 3 && k % 3 === 0) assert.ok(walls.some(w => hit([k % C + 0.5, Math.floor(k / C) + 0.5], [c.x + 0.01, c.y + 0.013], w.c)), `${tag}: cave seen from ${k % C},${Math.floor(k / C)}`);
      assert.equal(m.roads.length > 0, encRoad, tag);
    }
    if (site === 'ferry') {
      assert.ok(m.landings.length === 2 && m.raft && m.stream.hw > 3, tag); const h = m.features.filter(f => f.kind === 'hut'); assert.equal(h.length, 1, `${tag}: hut`); ok(h[0].x, h[0].y, 'hut');
      assert.ok(m.streamDist(m.raft.x, m.raft.y) < 0 && !m.wet[at(m, m.raft.x, m.raft.y)], `${tag}: raft floats`);
      for (const b of m.landings) { const c = k => [(b.L.at(k)[0] + b.R.at(k)[0]) / 2, (b.L.at(k)[1] + b.R.at(k)[1]) / 2]; assert.ok(m.streamDist(...c(0)) > 0.4, `${tag}: jetty starts on land`); assert.ok(m.streamDist(...c(-1)) < 0 && m.streamDist(...c(-1)) > -1.3, `${tag}: jetty ends at the bank`); }
      const mid = m.crossing; assert.ok(fast[at(m, ...m.roads[0].pts.find(([x, y]) => x > 1 && y > 1))] !== fast[at(m, ...[...m.roads[0].pts].reverse().find(([x, y]) => x < C - 1 && y < m.rows - 1 && x > 0 && y > 0))] || !mid, `${tag}: no dry way across`);
    }
  }
});
test('stairs below and every starting situation leave people on open ground', () => {
  for (const encSite of NEW) for (const encSetup of ['none', ...g.ENC_SETUPS]) for (let seed = 1; seed <= 4; seed++) {
    const d = design([{ type: 'encounter', seed, encSite, encSetup, encCover: true, inhabitants: 'orcs' }, { type: 'cave', seed: seed + 50 }], { stairSeed: seed, tokens: true }), { m, opt } = buildAll(d)[0], comp = parts(m, opt), main = mainOf(comp), tag = `${encSite} ${encSetup} ${seed}`;
    assert.ok(m.stairs.length, tag); for (const s of m.stairs) { assert.equal(comp[at(m, s.x, s.y)], main, `${tag}: stairs`); assert.ok(!m.wet?.[at(m, s.x, s.y)], `${tag}: stairs in water`); assert.ok(!m.fall || Math.hypot(s.x - m.fall.upper[3][0], s.y - m.fall.upper[3][1]) > 1, tag); }
    for (const s of m.start.folk) for (const [x, y] of s.cells) assert.equal(comp[at(m, x, y)], main, `${tag}: folk`);
  }
});
test('winter turns the pools to slush, and the raft is a loose tile', () => {
  const w = make('bog', 3, 'm', {}, { season: 'winter' }).m; assert.deepEqual([...new Set(w.difficult.map(q => q.kind))], ['slush']);
  const mix = make('bog', 3, 'm', { encSpecial: 'bones' }).m, seen = new Set(); for (const q of mix.difficult) for (const c of q.cells) { assert.ok(!seen.has(c.join())); seen.add(c.join()); } assert.ok(mix.difficult.some(q => q.kind === 'bones') && mix.difficult.some(q => q.kind === 'shallows'));
  for (const furniture of [true, false]) { const { m, opt } = make('ferry', 2, 'm', {}, { furniture }), r = looseOf(m, opt).filter(q => q.raft); assert.equal(r.length, 1); assert.ok(!r[0].cover && r[0].f === m.raft); }
});
test('random in encounters saved by 1.3 and 1.4 keeps their sites', () => { for (let seed = 1; seed <= 150; seed++) assert.ok(!NEW.includes(make('random', seed, 's', { encMore: true }).m.encSite)); });
