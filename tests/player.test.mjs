// Player maps: nothing of a secret room or an unknown place may be left in the picture's data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { design, buildAll, build } from './helpers.mjs';
import { secretCells, hideSecrets, hidePlaces, KNOWN_KINDS } from '../scripts/player.mjs';

const WALK = v => v >= 1 && v <= 3, one = (type, seed, extra = {}) => buildAll(design([{ type, seed, density: 5, ...extra }], { condition: extra.condition ?? 'intact' }))[0].m;

for (const type of ['dungeon', 'mixed', 'barrow', 'sewer', 'mine', 'tower', 'city']) test(`${type}: secret rooms leave no trace`, () => {
  let found = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const m = one(type, seed), H = secretCells(m); if (!H) continue; found++;
    const C = m.cols, at = (x, y) => H[Math.floor(y) * C + Math.floor(x)] === 1, before = m.labels.length, id = `${type}/${seed}`;
    const hid = m.labels.filter(l => at(...l.anchor)).length, seen = m.grid.reduce((n, v, k) => n + (WALK(v) && !H[k] ? 1 : 0), 0);
    hideSecrets(m);
    assert.equal(m.labels.length, before - hid, id);
    for (let k = 0; k < H.length; k++) if (H[k]) { assert.ok(!WALK(m.grid[k]), `${id}: floor left`); if (m.classify) for (const [a, b] of [[0.5, 0.5], [0.2, 0.8], [0.8, 0.2]]) assert.notEqual(m.classify(k % C + a, Math.floor(k / C) + b), 1, `${id}: drawn floor left`); }
    assert.equal(m.grid.reduce((n, v) => n + (WALK(v) ? 1 : 0), 0), seen, `${id}: a known room vanished`);
    for (const key of ['furniture', 'stairs']) for (const q of m[key] ?? []) assert.ok(!at(q.x + q.w / 2, q.y + q.h / 2), `${id}: ${key} left`);
    for (const key of ['rubble', 'features', 'lights', 'glow']) for (const q of m[key] ?? []) if (q.x >= 0 && q.y >= 0 && q.x < C && q.y < m.rows) assert.ok(!at(q.x, q.y), `${id}: ${key} left`);
    for (const d of m.doors) assert.ok(!at(d.rx, d.ry) && !at(d.rx + d.dx, d.ry + d.dy), `${id}: door left`);
    assert.equal(secretCells(m), null, `${id}: something is still hidden`);
  }
  if (type !== 'city') assert.ok(found >= 3, `only ${found} maps with secret rooms`);
});

test('a map without secrets is not touched', () => {
  for (const type of ['cave', 'village', 'harbor', 'castle', 'ship', 'inn']) { const m = one(type, 4), g = m.grid.slice(), n = m.labels.length; assert.equal(hideSecrets(m), 0); assert.deepEqual(m.grid, g); assert.equal(m.labels.length, n); }
});

test('area map: unknown places lose their mark, name and path', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const T = build(design([{ type: 'area', seed, areaNames: 'all' }])).m.area, known = new Set(T.places.filter(p => KNOWN_KINDS.includes(p.kind)).map(p => p.key)), gone = T.places.filter(p => !known.has(p.key)), kept = T.places.length - gone.length, main = T.roads.filter(r => ['high', 'road'].includes(r.kind)).length;
    assert.equal(hidePlaces(T, known), gone.length); assert.equal(T.places.length, kept);
    for (const p of gone) { assert.ok(!T.texts.some(q => q.style === 'place' && q.text === p.name), `${seed}: ${p.name} is still written`); }
    for (const p of T.places) if (p.labelled) assert.ok(T.texts.some(q => q.text === p.name), `${seed}: ${p.name} lost its name`);
    assert.equal(T.roads.filter(r => ['high', 'road'].includes(r.kind)).length, main);
  }
});

test('ticking the burnt corner again always moves it, and every corner comes up', async () => {
  const { nextCorner } = await import('../scripts/player.mjs'), seen = new Set(); let c = null;
  for (let i = 0; i < 200; i++) { const n = nextCorner(c); assert.ok(n >= 0 && n < 4 && n !== c); c = n; seen.add(n); }
  assert.equal(seen.size, 4);
  assert.deepEqual([0, 0.3, 0.6, 0.99].map(v => nextCorner(null, () => v)), [0, 1, 2, 3]);
});
