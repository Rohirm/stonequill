// Every fire, torch and lantern on the map has a light the GM can switch, lit only where somebody is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './helpers.mjs';
import { g, TYPES, design, build } from './helpers.mjs';
const FURN = ['campsite', 'brazier', 'forge', 'hearth', 'oven', 'stove', 'cauldron'], FEAT = ['campfire', 'beacon', 'firepit', 'hearth', 'torch', 'lantern'];
const make = (f, o = {}) => { const { m, opt } = build(design([f], { time: 'day', ...o })); return { m, opt, all: g.allLights(m, opt) }; };
// The table top as it is drawn: a desk or a counter fills only the wall side of its cells, the rest is a chair or floor
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
const onTop = (m, l) => m.furniture.some(q => { if (!['table', 'tableb', 'smalltable', 'roundtable', 'desk', 'worktable', 'counter'].includes(q.t)) return false;
  const u = l.x - q.x - q.w / 2, v = l.y - q.y - q.h / 2; if (!['desk', 'counter'].includes(q.t)) return Math.hypot(u, v) < 0.01; if (Math.abs(u) > q.w / 2 || Math.abs(v) > q.h / 2) return false;
  const back = q.d !== undefined ? [DX[q.d], DY[q.d]] : q.w >= q.h ? [0, -1] : [1, 0], depth = back[0] ? q.w / 2 - u * back[0] : q.h / 2 - v * back[1]; return depth > 0.1 && depth < 0.7; });
const PARTS = { mansion: ['ground', 'upper', 'cellar'], castle: ['ground', 'upper', 'cellar'], village: ['ground'], harbor: ['ground'], city: ['ground'], inn: ['ground'] };
for (const type of TYPES) test(`${type}: every fire has a light`, () => {
  for (const part of PARTS[type] ?? [undefined]) for (const inhabitants of [undefined, 'orcs', 'locals', 'undead', 'abandoned']) for (let seed = 1; seed <= 3; seed++) for (const condition of ['intact', 'ruin']) {
    const at = `${type} ${part} ${inhabitants} ${seed} ${condition}`, { m, all } = make({ type, seed, inhabitants, condition, ...(part ? { part } : {}) }, { condition }), near = (x, y, r) => all.some(l => Math.hypot(l.x - x, l.y - y) < r);
    for (const f of m.features ?? []) if (FEAT.includes(f.kind)) assert.ok(near(f.x, f.y, 1.3), `${at}: ${f.kind}`);
    for (const f of m.furniture ?? []) if (FURN.includes(f.t)) assert.ok(near(f.x + f.w / 2, f.y + f.h / 2, 1.05), `${at}: ${f.t}`);
    if (['undead', 'abandoned'].includes(inhabitants)) assert.ok(all.every(l => l.off), `${at}: nobody tends the fires`);
    const geo = m.fires.some(f => f.wall) ? g.foundryGeometry(m, build(design([{ type, seed, inhabitants, condition, ...(part ? { part } : {}) }], { condition })).opt, 1).filter(w => w.type === 'wall') : [];
    const toWall = (x, y) => Math.min(...geo.map(({ c: [a, b, c, d] }) => { const L = (c - a) ** 2 + (d - b) ** 2 || 1, t = Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (d - b)) / L)); return Math.hypot(a + t * (c - a) - x, b + t * (d - b) - y); }));
    const behind = f => geo.some(({ c: [a, b, c, d] }) => { const p = [f.x, f.y], q = [f.x + f.wall[0] * 0.3, f.y + f.wall[1] * 0.3], o = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]), A = [a, b], B = [c, d]; return o(p, q, A) * o(p, q, B) < 0 && o(A, B, p) * o(A, B, q) < 0; });
    for (const l of [...m.lights, ...m.fires]) if (!l.wall && geo.length) { const near = m.features.find(q => q.kind === 'hearth' && Math.hypot(q.x - l.x, q.y - l.y) < 0.6); if (near) assert.ok(!behind({ ...l, wall: [-near.nx, -near.ny] }), `${at}: hearth light behind a wall`); }
    // Braziers and the like: the light is in the middle of the drawn fire, not beside it
    for (const f of m.furniture ?? []) if (f.t === 'brazier') assert.ok(near(f.x + f.w / 2, f.y + f.h / 2, 0.01), `${at}: light beside the brazier`);
    for (const f of m.fires) {
      const k = Math.floor(f.y) * m.cols + Math.floor(f.x); assert.ok(f.x > 0 && f.y > 0 && f.x < m.cols && f.y < m.rows, at);
      if (f.wall) { const d = toWall(f.x, f.y); assert.ok(m.room[k] >= 0 && d > 0.1 && d < 1, `${at}: torch ${d.toFixed(2)} from the wall at ${f.x.toFixed(1)},${f.y.toFixed(1)}`); assert.ok(!behind(f), `${at}: torch behind a wall`); }
      if (f.table) assert.ok(onTop(m, f), `${at}: ${f.kind} not on the table`);
    }
  }
});
test('a campfire burns when somebody is there, also by day', () => {
  const fire = (o, seed) => make({ type: 'encounter', encSite: 'camp', seed, ...o }).all.filter(l => l.kind === 'bonfire');
  for (let seed = 1; seed <= 4; seed++) { const empty = fire({}, seed), orcs = fire({ inhabitants: 'orcs' }, seed); assert.ok(empty.length && empty.every(l => l.off)); assert.ok(orcs.some(l => !l.off)); }
});
test('a chosen camp is never left out', () => { for (const size of ['s', 'm', 'l']) for (let seed = 1; seed <= 25; seed++) { const { m } = make({ type: 'encounter', encCamp: true, seed }, { size }); assert.ok(m.features.some(f => f.kind === 'campfire'), `${size} ${seed}`); } });
test('unlit fires are hidden lights in the scene, which the GM can switch on', () => {
  const d = design([{ type: 'village', seed: 2, part: 'ground' }], { time: 'evening' }), { m, opt } = build(d), all = g.allLights(m, opt), { lights } = g.foundryScene([{ m, opt, src: 'x' }], d, 100);
  assert.equal(lights.length, all.length); lights.forEach((l, i) => { assert.equal(l.hidden, !!all[i].off);});
});
test('no furniture, no added torches or candles', () => { const { m } = make({ type: 'dungeon', seed: 1 }, { furniture: false }); assert.ok(!m.fires.some(f => f.wall || f.table)); });
test('the light setting: by people, all lit or all out', async () => {
  const lamps = o => { const d = design([{ type: 'mine', seed: 3, ...o.floor }], o), { m, opt } = build(d); return g.foundryScene([{ m, opt, src: 'x' }], d, 100).lights.map(l => l.hidden); };
  assert.ok(lamps({}).length > 3 && lamps({}).every(h => h), 'nobody there'); assert.ok(lamps({ floor: { inhabitants: 'dwarves' } }).some(h => !h) || lamps({ floor: { inhabitants: 'orcs' } }).some(h => !h), 'people there');
  assert.ok(lamps({ lightsOn: 'all' }).every(h => !h)); assert.ok(lamps({ lightsOn: 'none', floor: { inhabitants: 'orcs' } }).every(h => h));
  assert.deepEqual(lamps({ lightsOn: true }), lamps({})); assert.ok(lamps({ lightsOn: false }).every(h => h));   // saved before the choice was a list
  const A = await loadApp(); assert.equal(A.DEFAULT_DESIGN().lightsOn, 'auto');
});
