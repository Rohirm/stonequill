// Tavern staff: the innkeeper behind the bar, a cook in the kitchen, servers in the taproom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, design, buildAll, loadApp } from './helpers.mjs';
for (const type of ['village', 'harbor', 'city']) test(`${type}: the tavern has its staff in place`, () => {
  let bars = 0;
  for (const size of ['s', 'm', 'l']) for (let seed = 1; seed <= 6; seed++) for (const folkSeed of [0, 7]) {
    const { m } = buildAll(design([{ type, seed, inhabitants: 'locals', folkSeed }], { size, time: 'evening', tokens: true }))[0], h = m.houses.find(q => q.tavern), at = `${size} ${seed} ${folkSeed}`;
    const inn = (x, y) => x > h.x && x < h.x + h.w && y > h.y && y < h.y + h.h, folk = m.start.folk.filter(s => inn(s.x, s.y)), who = r => folk.filter(s => s.roles?.includes(r));
    assert.equal(who('innkeeper').length, 1, at); assert.ok(who('cook').length >= 1, `${at}: cook`); assert.ok(who('server').length >= 1, `${at}: server`);
    const s = who('innkeeper')[0], bar = m.furniture.find(f => f.t === 'bar' && inn(f.x + f.w / 2, f.y + f.h / 2)); if (!bar) continue; bars++;
    const [x, y] = s.cells[0]; assert.equal(s.roles[0], 'innkeeper'); assert.ok(x > bar.x && x < bar.x + bar.w && y > bar.y && y < bar.y + bar.h, `${at}: behind the bar`);
    // Next to the wall, on the far side of the counter
    const id = m.room[Math.floor(y) * m.cols + Math.floor(x)], [dx, dy] = [[1, 0], [0, 1], [-1, 0], [0, -1]].find(([a, b]) => m.room[Math.floor(y + b) * m.cols + Math.floor(x + a)] !== id) ?? [0, 0]; assert.ok(dx || dy, `${at}: at the wall`);
  }
  assert.ok(bars > 20);
});
test('new designs create tokens, designs saved earlier are left as they were', async () => {
  const app = await loadApp(); assert.equal(app.DEFAULT_DESIGN().tokens, true);
  const old = app.DEFAULT_DESIGN(); delete old.tokens; assert.equal(app.loadDesign(old).tokens, false); assert.equal(app.loadDesign({ ...old, tokens: true }).tokens, true); assert.equal(app.loadDesign(null).tokens, true);
});
