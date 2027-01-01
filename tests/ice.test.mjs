// In winter rivers, ponds and moats freeze: the ice can be crossed slowly, and a flowing river keeps a lead of open water.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, buildAll } from './helpers.mjs';
const regions = d => g.foundryScene(buildAll(d).map(f => ({ ...f, src: 'x' })), d, 100).regions;
const cost = r => r.behaviors[0].system.difficulties?.walk, area = rs => rs.flatMap(r => r.shapes).reduce((s, q) => s + q.width * q.height, 0);
const CASES = [['encounter', { encWater: 'river', encSite: 'none' }], ['encounter', { encSite: 'ford' }], ['encounter', { encWater: 'lake', encSite: 'none' }], ['village', {}], ['castle', { moat: 'moat' }], ['city', { river: 'river' }], ['harbor', {}]];
test('frozen water covers the same cells as open water, in winter only', () => {
  let ice = 0, leads = 0;
  for (const [type, o] of CASES) for (let seed = 1; seed <= 4; seed++) {
    const at = `${type} ${JSON.stringify(o)} ${seed}`, d = season => design([{ type, seed, ...o }], { season }), sum = buildAll(d('summer'))[0].m, m = buildAll(d('winter'))[0].m;
    assert.ok(!sum.ice && !buildAll(design([{ type, seed, ...o }], { season: 'winter', terrain: 'desert' }))[0].m.ice, at); assert.deepEqual(m.wet, sum.wet, at);
    if (type === 'harbor') { assert.ok(!m.ice, 'the sea does not freeze'); continue; }
    assert.equal(!!m.ice, !!(m.stream || m.river), at); if (!m.ice) continue; ice++;
    if (m.stream?.lake || m.moat) assert.equal(m.ice.lead.length, 0, at); if (m.ice.lead.length) leads++;
    for (const [x, y, w] of m.ice.lead.flat()) { assert.ok(w > 0 && w < (m.stream ?? m.iceRiver).hw * 0.5, at); if (m.ford) assert.ok(Math.hypot(x - m.crossing[0], y - m.crossing[1]) > w + 1, `${at}: the ford is clear`); }
    if (!m.wet) continue;
    const A = regions(d('summer')).filter(r => cost(r) === 2), B = regions(d('winter')).filter(r => cost(r) >= 2); assert.equal(area(A), area(B), at);
  }
  assert.ok(ice > 10 && leads > 4, `${ice} ${leads}`);
});
