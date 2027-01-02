// The slider for the number of inhabitants: people come and go, nothing else changes.
import { parallel } from './parallel.mjs';
import assert from 'node:assert/strict';
import { g, design, buildAll } from './helpers.mjs';
const test = parallel(import.meta.url);
const all = m => [...m.labels, ...(m.bands ?? [])];
const make = (type, who, seed, folkSeed, folkAmount) => buildAll(design([{ type, seed, inhabitants: who, ...(folkSeed ? { folkSeed } : {}), ...(folkAmount !== undefined ? { folkAmount } : {}) }], { starts: 'all', traps: 'many', locks: true, treasure: true }))[0].m;
// Everything in the map except who is where
const rest = m => { const seen = new WeakSet(); return JSON.stringify(m, (k, v) => { if (k === 'folk' || typeof v === 'function') return undefined; if (k === 'fires' && v) return v.map(({ off, ...f }) => f); if (k === 'bands' && v) { const b = v.filter(q => !q.out); return b.length ? b : undefined; } if (v && typeof v === 'object') { if (seen.has(v)) return 0; seen.add(v); if (ArrayBuffer.isView(v)) return Array.from(v); } return v; }); };
const people = m => m.start.folk.flatMap(s => s.cells.map(c => `${s.kind} ${c}`)).sort().join('|');
const count = (m, k) => all(m).reduce((a, l) => a + (l.folk?.[k] ?? 0), 0);
const total = m => all(m).reduce((a, l) => a + (l.folk ? l.folk.n + (l.folk.leader ? 1 : 0) : 0), 0);
for (const type of g.FOLK_TYPES) test(`${type}: the amount runs from one inhabitant to a crowd`, () => {
  for (const who of g.INHABITANTS.filter(w => w !== 'abandoned')) for (let seed = 1; seed <= 3; seed++) for (const fs of [undefined, 77]) {
    const usual = make(type, who, seed, fs), sum = total(usual), base = rest(usual); let last = 0;
    assert.equal(people(make(type, who, seed, fs, 5)), people(usual));
    for (const a of [0, 1.5, 3, 4.5, 5.5, 8, 10]) {
      const m = make(type, who, seed, fs, a), n = total(m), at = `${who} ${seed} ${fs} ${a}`;
      assert.equal(rest(m), base, at); assert.ok(n >= last, at); last = n;
      if (a === 0) { assert.equal(n, 1, at); assert.equal(count(m, 'prisoners'), 0, at); assert.equal(m.start.folk.length, 1, at); assert.equal(m.start.folk[0].cells.length, 1, at); }
      if (a === 10) assert.ok(n >= Math.min(sum + 1, 4 * sum) && n <= 4 * sum, `${at}: ${sum} -> ${n}`);
      // Nobody is on guard in an empty room
      for (const l of all(m)) if (l.folk && !l.folk.n && !l.folk.leader) assert.notEqual(l.folk.state, 'watch', at);
    }
  }
});
