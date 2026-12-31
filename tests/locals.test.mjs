// Ordinary folk: the right people in the right rooms, and an untouched map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TYPES, design, buildAll, translator } from './helpers.mjs';
import { residents } from '../scripts/actors.mjs';
import { TOKEN_KINDS } from '../scripts/tokens.mjs';
import { describeFloor } from '../scripts/describe.mjs';
const furn = m => JSON.stringify([m.furniture, m.labels.map(l => [l.text, l.kind]), m.lights, m.doors]);
for (const type of TYPES) test(`${type}: ordinary folk change nothing on the map`, () => {
  for (let seed = 1; seed <= 6; seed++) for (const o of [{}, { folkSeed: 5 }, { folkAmount: 9 }]) {
    const f = { type, seed, inhabitants: 'locals', ...o }, d = design([f], { starts: 'npc' }), [{ m, opt }] = buildAll(d), at = `${type} ${seed} ${JSON.stringify(o)}`;
    assert.equal(furn(m), furn(buildAll(design([{ type, seed }]))[0].m), at);
    const r = residents(m, opt); assert.ok(r.length, at); assert.ok(r.every(q => TOKEN_KINDS.includes(q.key) && q.calm), at);
    for (const l of [...m.labels, ...(m.bands ?? [])]) if (l.folk?.n) assert.equal(l.folk.roles.length, l.folk.n, at);
    for (const s of m.start.folk) assert.notEqual(s.kind, 'leader', at);
  }
});
test('every tavern has its innkeeper, castles nobles and ships sailors', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const at = (type, kind) => buildAll(design([{ type, seed, inhabitants: 'locals' }], { starts: 'npc' }))[0].m.labels.filter(l => l.kind === kind && l.folk?.n).map(l => l.folk.roles[0]);
    for (const t of ['village', 'harbor', 'city']) { const k = at(t, 'taproom'); assert.ok(k.length && k.every(r => r === 'innkeeper'), t); }
    assert.ok(at('castle', 'throne').every(r => r === 'noble')); assert.ok(at('ship', 'crew').every(r => r === 'sailor')); assert.ok(at('city', 'shop').every(r => r === 'merchant'));
  }
});
test('the journal names them by trade', () => {
  const d = design([{ type: 'village', seed: 3, inhabitants: 'locals' }], { starts: 'npc' }), [{ m, opt }] = buildAll(d);
  assert.match(describeFloor(m, opt, d, 0, translator('fi'), () => 'F').rooms.join(), /Majatalon pitäjä/); assert.match(describeFloor(m, opt, d, 0, translator('en'), () => 'F').rooms.join(), /The innkeeper/);
});
