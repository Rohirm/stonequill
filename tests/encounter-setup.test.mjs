// Starting situations: both sides stand where the situation says, can walk to each other, and the map itself stays the same.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, SIZES, design, build, translator } from './helpers.mjs';
import { parts } from './walk.mjs';
import { describeFloor } from '../scripts/describe.mjs';
const test = parallel(import.meta.url);
const make = (encSetup, seed, size, f = {}, o = {}) => build(design([{ type: 'encounter', density: 5, encSite: 'random', encRuins: 'random', encCover: true, encSetup, seed, inhabitants: 'orcs', ...f }], { size, tokens: true, ...o }));
const at = (m, x, y) => Math.floor(y) * m.cols + Math.floor(x), everyone = m => m.start.folk.flatMap(s => s.cells), sum = m => m.bands.reduce((n, b) => n + b.folk.n + (b.folk.leader ? 1 : 0), 0);
const print = m => JSON.stringify([[...m.grid], m.features, m.trees, m.furniture, m.stairs, m.roads]);
for (const size of SIZES) for (const kind of g.ENC_SETUPS) test(`${size}: ${kind}`, () => {
  for (let seed = 1; seed <= (size === 'l' ? 6 : 14); seed++) for (const f of [{}, { encRoad: false, encCamp: false }]) {
    const { m, opt } = make(kind, seed, size, f), free = make('none', seed, size, f).m, tag = `${kind} ${size} ${seed} ${m.encSite} ${f.encRoad ?? ''}`, comp = parts(m, opt), p = m.start.party;
    assert.equal(print(m), print(free), `${tag}: same map`); assert.equal(sum(m), sum(free), `${tag}: same number of people`); assert.equal(m.setup.kind, kind); assert.ok(p, `${tag}: players`);
    const all = everyone(m), d = all.map(([x, y]) => Math.hypot(x - p.x, y - p.y)); assert.ok(all.length >= sum(m), `${tag}: everyone placed ${all.length}/${sum(m)}`); assert.equal(new Set(all.map(String)).size, all.length, tag);
    for (const [x, y] of all) assert.equal(comp[at(m, x, y)], comp[at(m, p.x, p.y)], `${tag}: can reach each other`);
    assert.ok(Math.min(...d) > 2.9, `${tag}: nobody starts on top of the players ${Math.min(...d)}`); const mean = d.reduce((a, b) => a + b, 0) / d.length, bands = new Set(m.bands.map(b => b.band));
    if (kind === 'ambush') { assert.deepEqual([...bands], ['cover'], tag); assert.ok(mean < 14, `${tag}: close by ${mean}`); assert.ok(m.bands.every(b => b.folk.state === 'lurk')); }
    if (kind === 'chase') { assert.deepEqual([...bands], ['behind'], tag); assert.ok(mean < 15, `${tag}: on their heels ${mean}`); }
    if (kind === 'meeting') assert.ok(mean > 7.5, `${tag}: apart ${mean}`);
    if (kind === 'camp') { assert.ok(bands.has('camp') && mean > 5, `${tag}: ${mean}`); if (sum(m) > 4) assert.ok(bands.has('sentry'), `${tag}: a guard`); }
  }
});
test('the players are marked even without people, and nothing changes without a situation', () => {
  for (const inhabitants of [undefined, 'abandoned']) { const { m } = make('ambush', 3, 'm', { inhabitants }, { tokens: false }); assert.ok(m.start.party); assert.equal(m.start.folk.length, 0); }
  assert.equal(make('none', 3, 'm', {}, { tokens: false }).m.start, undefined); assert.equal(make(undefined, 3, 'm').m.setup, undefined);
  assert.equal(make('ambush', 3, 'm', { inhabitants: 'locals' }).m.setup.kind, 'meeting'); for (const who of ['undead', 'beasts', 'locals', 'bandits', 'soldiers', 'cult']) for (const kind of g.ENC_SETUPS) assert.ok(everyone(make(kind, 4, 'm', { inhabitants: who }).m).length, `${who} ${kind}`);
  const seen = new Set(); for (let seed = 1; seed <= 60; seed++) seen.add(g.encSetupOf({ encSetup: 'random', seed })); assert.deepEqual([...seen].sort(), ['none', ...g.ENC_SETUPS].sort());
});
test('the journal tells the situation in both languages', () => {
  for (const lang of ['fi', 'en']) for (const kind of g.ENC_SETUPS) { const d = design([{ type: 'encounter', density: 5, seed: 5, encSetup: kind, inhabitants: 'orcs' }]), { m, opt } = build(d), q = describeFloor(m, opt, d, 0, translator(lang), () => 'F'); assert.doesNotMatch(q.overview, /STONEQUILL|undefined/); assert.ok(q.marks.some(k => k.kind === 'party')); assert.match(q.overview, lang === 'fi' ? /Lähtöasetelma/ : /Starting situation/); }
});
