// The inhabitants' own dice: people move, nothing else does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { g, design, buildAll } from './helpers.mjs';
import { encodeDesign, decodeDesign } from '../scripts/mapcode.mjs';
const all = m => [...m.labels, ...(m.bands ?? [])];
const make = (type, who, seed, folkSeed, folkAmount) => buildAll(design([{ type, seed, inhabitants: who, ...(folkSeed ? { folkSeed } : {}), ...(folkAmount !== undefined ? { folkAmount } : {}) }], { starts: 'all', traps: 'many', locks: true, treasure: true }))[0].m;
// Everything in the map except who is where and which fires they keep burning
const rest = m => { const seen = new WeakSet(); return JSON.stringify(m, (k, v) => { if (k === 'folk' || typeof v === 'function') return undefined; if (k === 'fires' && v) return v.map(({ off, ...f }) => f); if (k === 'bands' && v) { const b = v.filter(q => !q.out); return b.length ? b : undefined; } if (v && typeof v === 'object') { if (seen.has(v)) return 0; seen.add(v); if (ArrayBuffer.isView(v)) return Array.from(v); } return v; }); };
const people = m => m.start.folk.flatMap(s => s.cells.map(c => `${s.kind} ${c}`)).sort().join('|');
const count = (m, k) => all(m).reduce((a, l) => a + (l.folk?.[k] ?? 0), 0);
for (const type of g.FOLK_TYPES) test(`${type}: only the inhabitants move`, () => {
  let moved = 0, rolls = 0;
  for (const who of g.INHABITANTS.filter(w => w !== 'abandoned')) for (let seed = 1; seed <= 4; seed++) {
    const a = make(type, who, seed), base = rest(a), places = new Set([people(a)]);
    for (const fs of [1, 77, 4e9]) {
      const b = make(type, who, seed, fs), at = `${who} ${seed} ${fs}`;
      assert.equal(rest(b), base, at);
      assert.equal(count(b, 'n'), count(a, 'n'), at); assert.equal(count(b, 'prisoners'), count(a, 'prisoners'), at);
      assert.deepEqual(all(b).filter(l => !l.out).map(l => !!l.folk?.leader), all(a).filter(l => !l.out).map(l => !!l.folk?.leader), at);
      for (const l of all(b)) if (l.folk) assert.ok(l.folk.n >= 0 && (!l.folk.n || l.folk.state), at);
      places.add(people(b)); rolls++;
    }
    moved += places.size - 1;
  }
  assert.ok(moved / rolls > (type === 'mansion' ? 0.75 : 0.9), `${moved}/${rolls} rolls gave a new arrangement`);
});
test('the same roll gives the same arrangement, also through a map code', async () => {
  assert.equal(people(make('dungeon', 'orcs', 3, 9)), people(make('dungeon', 'orcs', 3, 9)));
  const d = design([{ type: 'dungeon', seed: 3, inhabitants: 'orcs', folkSeed: 9 }], { starts: 'all' });
  assert.equal(people(buildAll((await decodeDesign(await encodeDesign(d))).design)[0].m), people(buildAll(d)[0].m));
});
